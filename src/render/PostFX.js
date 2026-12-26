/**
 * PostFX — the post-processing pipeline (spec §15 / §16).
 *
 *   Scene
 *     → RenderPass (HDR half-float target)
 *     → UnrealBloomPass  (LED, signage, headlights, muzzle flash)
 *     → GradePass        (filmic grade + vignette + grain + chromatic aberration
 *                         + damage/low-HP tint + hit flash + slowmo desaturation)
 *     → OutputPass       (ACES tone map + sRGB output)
 *
 * The grade pass is a single custom shader so the whole chain stays at two
 * full-screen passes on top of the bloom mip chain.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse:    { value: null },
    uTime:       { value: 0 },
    uVignette:   { value: 1.0 },
    uGrain:      { value: 0.028 },
    uAberration: { value: 0.0016 },
    uExposure:   { value: 1.0 },
    uDamage:     { value: 0.0 },   // red flash when hit
    uLowHp:      { value: 0.0 },   // persistent red edge pulse
    uHitFlash:   { value: 0.0 },   // white flash on elimination
    uDesat:      { value: 0.0 },   // slow-motion drain
    uLift:       { value: new THREE.Vector3(0.008, 0.010, 0.018) },
    uGain:       { value: new THREE.Vector3(1.04, 1.00, 0.97) },
    uSaturation: { value: 1.06 },
    uContrast:   { value: 1.07 },
  },

  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: /* glsl */`
    precision highp float;

    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uAberration;
    uniform float uExposure;
    uniform float uDamage;
    uniform float uLowHp;
    uniform float uHitFlash;
    uniform float uDesat;
    uniform vec3  uLift;
    uniform vec3  uGain;
    uniform float uSaturation;
    uniform float uContrast;

    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);

      // --- chromatic aberration, stronger toward the frame edge ---
      float ab = uAberration * (0.35 + r2 * 3.2);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ab).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ab).b;

      col *= uExposure;

      // --- lift / gain filmic grade (cool shadows, warm highlights) ---
      col = col * uGain + uLift * (1.0 - col);

      // --- contrast around mid grey ---
      col = (col - 0.5) * uContrast + 0.5;

      // --- saturation ---
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      col = mix(col, vec3(luma), uDesat);

      // --- subtle cool shadow / warm highlight split ---
      float sh = 1.0 - smoothstep(0.0, 0.42, luma);
      float hi = smoothstep(0.55, 1.0, luma);
      col += vec3(-0.012, 0.002, 0.030) * sh;
      col += vec3(0.026, 0.010, -0.014) * hi;

      // --- vignette ---
      float vig = 1.0 - uVignette * smoothstep(0.16, 0.82, r2 * 1.42);
      col *= vig;

      // --- low HP red edge ---
      if (uLowHp > 0.001) {
        float edge = smoothstep(0.06, 0.62, r2 * 1.5);
        col = mix(col, mix(col, vec3(0.62, 0.03, 0.06), 0.72), edge * uLowHp);
      }

      // --- damage flash ---
      if (uDamage > 0.001) {
        col = mix(col, vec3(0.85, 0.06, 0.10), uDamage * 0.55);
      }

      // --- kill white flash ---
      if (uHitFlash > 0.001) {
        col += uHitFlash * 0.22;
      }

      // --- film grain (animated, luma-weighted so shadows stay clean-ish) ---
      float g = hash(uv * 1024.0 + fract(uTime) * 91.7) - 0.5;
      col += g * uGrain * (0.45 + (1.0 - abs(luma - 0.5) * 2.0) * 0.75);

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

export class PostFX {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = quality;
    this.enabled = true;

    const size = renderer.getSize(new THREE.Vector2());
    const pr = renderer.getPixelRatio();

    // HDR render target so bloom sees real over-bright values.
    const rt = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, {
      type: THREE.HalfFloatType,
      samples: quality.name === 'ULTRA' ? 4 : quality.name === 'HIGH' ? 2 : 0,
    });

    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(pr);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      0.48,   // strength — restrained, per spec
      0.58,   // radius
      0.88    // threshold: only genuinely emissive things bloom
    );
    this.bloomPass.enabled = quality.bloom;
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass(GradeShader);
    this.composer.addPass(this.gradePass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Transient state driven by gameplay.
    this.damage = 0;
    this.hitFlash = 0;
    this.desat = 0;
    this.lowHp = 0;

    this.u = this.gradePass.uniforms;
  }

  setSize(w, h) {
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  setQuality(q) {
    this.quality = q;
    this.bloomPass.enabled = q.bloom;
  }

  flashDamage(amount = 1) { this.damage = Math.min(1.2, this.damage + amount); }
  flashKill() { this.hitFlash = 1; }
  setSlowmo(on) { this.desatTarget = on ? 0.55 : 0; }

  update(dt, { hp = 100, maxHp = 100, timeScale = 1 } = {}) {
    this.damage = Math.max(0, this.damage - dt * 3.2);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 5.5);
    this.desat += ((this.desatTarget || 0) - this.desat) * Math.min(1, dt * 14);

    const hpRatio = hp / maxHp;
    const lowTarget = hpRatio < 0.34 ? (0.34 - hpRatio) / 0.34 : 0;
    this.lowHp += (lowTarget - this.lowHp) * Math.min(1, dt * 4);

    const u = this.u;
    u.uTime.value += dt;
    u.uDamage.value = this.damage;
    u.uHitFlash.value = this.hitFlash;
    u.uDesat.value = this.desat;
    u.uLowHp.value = this.lowHp;
    // Slight exposure lift when very low on health — tension, not nausea.
    u.uExposure.value = 1 + this.lowHp * 0.06;
    u.uAberration.value = 0.0016 + this.lowHp * 0.004 + this.damage * 0.004;
    u.uVignette.value = 1 + this.lowHp * 0.22;
  }

  render() {
    this.composer.render();
  }

  dispose() {
    this.composer.dispose();
    this.gradePass.material.dispose();
    this.bloomPass.dispose?.();
  }
}
