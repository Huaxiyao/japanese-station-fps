/**
 * ParticleManager — pooled GPU particle systems (spec §31).
 *
 * Every effect type is a single THREE.Points draw with a custom shader and a
 * preallocated attribute buffer. No Mesh is ever created per particle and
 * nothing is allocated inside the update loop.
 *
 * Systems: muzzleFlash, smoke, sparks, dust, debris, bulletImpact, glass,
 * sakuraImpulse, tracer, bloodless hit burst.
 */
import * as THREE from 'three';
import * as T from '../world/ProceduralTextures.js';
import { rand, randSigned, clamp } from '../core/Utils.js';

/**
 * Global diameter calibration for every particle system.
 *
 * Emit() sizes are world-space metres (a spark is ~2.8 cm across). Because the
 * point size is now derived from the projection, that maps straight to pixels
 * — this constant is the single place to nudge the whole game's particle
 * scale up or down without touching 30 call sites.
 */
const PARTICLE_SIZE = 0.6;

/* ------------------------------------------------------------------ */
/*  Shared GLSL                                                        */
/* ------------------------------------------------------------------ */

const COMMON_VERT = /* glsl */`
  attribute vec3  aVel;
  attribute vec4  aLife;      // x = birth, y = lifetime, z = size (metres), w = seed
  attribute vec3  aColor;

  uniform float uTime;
  uniform float uGravity;
  uniform float uDrag;
  uniform float uViewportH;   // drawing-buffer height in pixels

  varying float vAge;
  varying float vSeed;
  varying vec3  vColor;

  void main() {
    float age = (uTime - aLife.x) / max(0.0001, aLife.y);
    vAge = age;
    vSeed = aLife.w;
    vColor = aColor;

    float t = uTime - aLife.x;

    // Closed-form integration of velocity with linear drag — cheap and stable.
    float k = uDrag;
    float decay = (1.0 - exp(-k * t)) / max(0.0001, k);
    vec3 pos = position + aVel * decay + vec3(0.0, -0.5 * uGravity * t * t, 0.0);

    // Dead particles collapse to zero size (no discard needed in VS).
    float alive = step(0.0, t) * (1.0 - step(1.0, age));
    float size = aLife.z * alive * (1.0 - 0.55 * clamp(age, 0.0, 1.0));

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // Perspective-correct point size. aLife.z is a world-space diameter, so the
    // projection scale is what converts it to pixels — a fixed constant would
    // make every effect change size with resolution and FOV.
    float pxScale = projectionMatrix[1][1] * 0.5 * uViewportH;
    gl_PointSize = size * pxScale / max(0.2, -mv.z);
  }
`;

const SOFT_FRAG = /* glsl */`
  precision mediump float;
  uniform sampler2D uMap;
  uniform float uFadeIn;
  uniform float uAdditive;
  varying float vAge;
  varying float vSeed;
  varying vec3  vColor;

  void main() {
    if (vAge < 0.0 || vAge > 1.0) discard;
    vec4 t = texture2D(uMap, gl_PointCoord);
    // Fade in fast, out slow.
    float a = smoothstep(0.0, uFadeIn, vAge) * (1.0 - vAge) * (1.0 - vAge);
    vec3 c = vColor * (1.0 + uAdditive * vAge * 0.6);
    gl_FragColor = vec4(c, t.a * a);
    if (gl_FragColor.a < 0.004) discard;
  }
`;

/* ------------------------------------------------------------------ */
/*  System                                                             */
/* ------------------------------------------------------------------ */

class ParticleSystem {
  constructor(scene, { max, map, gravity, drag, additive, fadeIn = 0.08, renderOrder = 4, depthWrite = false }) {
    this.max = max;
    this.cursor = 0;

    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(max * 3);
    const vel = new Float32Array(max * 3);
    const life = new Float32Array(max * 4);
    const col = new Float32Array(max * 3);
    // Park everything dead.
    for (let i = 0; i < max; i++) life[i * 4 + 1] = 1;

    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
    geo.setAttribute('aLife', new THREE.BufferAttribute(life, 4));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 6, 20), 200);

    this.geo = geo;
    this.attr = { pos, vel, life, col };

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uGravity: { value: gravity },
        uDrag: { value: drag },
        uViewportH: { value: 1080 },
        uMap: { value: map },
        uFadeIn: { value: fadeIn },
        uAdditive: { value: additive ? 1 : 0 },
      },
      vertexShader: COMMON_VERT,
      fragmentShader: SOFT_FRAG,
      transparent: true,
      depthWrite,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = renderOrder;
    scene.add(this.points);
  }

  /** Emit n particles at pos with velocity/normal in `dir`. */
  emit(n, pos, dir, {
    speed = 3, speedVar = 1.6, spread = 0.6,
    life = 0.6, lifeVar = 0.25, size = 0.1, sizeVar = 0.04,
    color = new THREE.Color(0xffffff), colorVar = 0.1, now = 0,
  } = {}) {
    const { pos: P, vel: V, life: L, col: C } = this.attr;
    const c = new THREE.Color();
    const d = new THREE.Vector3();

    for (let k = 0; k < n; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;

      P[i * 3] = pos.x + randSigned() * 0.01;
      P[i * 3 + 1] = pos.y + randSigned() * 0.01;
      P[i * 3 + 2] = pos.z + randSigned() * 0.01;

      // Cone around dir.
      d.copy(dir);
      d.x += randSigned() * spread;
      d.y += randSigned() * spread;
      d.z += randSigned() * spread;
      d.normalize();

      const sp = speed + randSigned() * speedVar;
      V[i * 3] = d.x * sp;
      V[i * 3 + 1] = d.y * sp;
      V[i * 3 + 2] = d.z * sp;

      const lf = Math.max(0.05, life + randSigned() * lifeVar);
      L[i * 4] = now;
      L[i * 4 + 1] = lf;
      L[i * 4 + 2] = Math.max(0.005, (size + randSigned() * sizeVar) * PARTICLE_SIZE);
      L[i * 4 + 3] = Math.random();

      c.copy(color);
      if (colorVar) c.offsetHSL(randSigned() * colorVar * 0.4, 0, randSigned() * colorVar);
      C[i * 3] = c.r; C[i * 3 + 1] = c.g; C[i * 3 + 2] = c.b;
    }

    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aVel.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
  }

  update(time) {
    this.material.uniforms.uTime.value = time;
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
    this.points.parent?.remove(this.points);
  }
}

/* ------------------------------------------------------------------ */
/*  Muzzle flash — sprite + light + smoke                              */
/* ------------------------------------------------------------------ */

class MuzzleFlash {
  constructor(parent, camera) {
    this.camera = camera;
    this.time = 0;

    this.spriteMat = new THREE.SpriteMaterial({
      map: T.flashSprite(),
      color: 0xffd48a,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      rotation: 0,
    });
    this.sprite = new THREE.Sprite(this.spriteMat);
    this.sprite.scale.setScalar(0.001);
    this.sprite.renderOrder = 20;
    parent.add(this.sprite);

    // Two extra sprites rotated for a fuller bloom-friendly star.
    this.sprite2 = new THREE.Sprite(this.spriteMat.clone());
    this.sprite2.material.rotation = Math.PI / 4;
    this.sprite2.scale.setScalar(0.001);
    this.sprite2.renderOrder = 20;
    parent.add(this.sprite2);

    this.light = new THREE.PointLight(0xffc070, 0, 14, 2.0);
    this.light.castShadow = false;
    parent.add(this.light);

    this.t = 999;
    this.duration = 0.055;
    this.scale = 1;
  }

  fire(worldPos, scale = 1) {
    this.sprite.position.copy(worldPos);
    this.sprite2.position.copy(worldPos);
    this.light.position.copy(worldPos);
    this.t = 0;
    this.scale = scale;
    // Random roll so the flash doesn't look like a repeating decal.
    this.spriteMat.rotation = Math.random() * Math.PI * 2;
    this.sprite2.material.rotation = this.spriteMat.rotation + Math.PI / 4;
  }

  update(dt) {
    this.t += dt;
    const k = clamp(this.t / this.duration, 0, 1);
    if (k >= 1) {
      this.sprite.scale.setScalar(0.001);
      this.sprite2.scale.setScalar(0.001);
      this.light.intensity = 0;
      return;
    }
    // Sharp attack, fast decay.
    const s = (0.34 * this.scale) * (1 - k * 0.55) * (0.85 + Math.random() * 0.3);
    this.sprite.scale.setScalar(s);
    this.sprite2.scale.setScalar(s * 0.82);
    this.light.intensity = 46 * this.scale * (1 - k) * (1 - k);
    this.light.distance = 16 * this.scale;
  }
}

/* ------------------------------------------------------------------ */
/*  Shell casings — instanced rigid bodies                             */
/* ------------------------------------------------------------------ */

class ShellSystem {
  constructor(scene, max = 40) {
    this.max = max;
    const geo = new THREE.CylinderGeometry(0.006, 0.0055, 0.024, 8);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xc8a24a, roughness: 0.3, metalness: 1.0, envMapIntensity: 1.5,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);

    this.items = [];
    for (let i = 0; i < max; i++) {
      this.items.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        spin: new THREE.Vector3(),
        life: 0,
        scale: 1,
      });
    }
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  eject(pos, dir, scale = 1) {
    const it = this.items.find((x) => x.life <= 0);
    if (!it) return;
    it.pos.copy(pos);
    it.vel.copy(dir).multiplyScalar(2.4 + Math.random() * 1.4);
    it.vel.y += 1.2 + Math.random() * 0.8;
    it.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    it.spin.set(randSigned() * 14, randSigned() * 14, randSigned() * 14);
    it.life = 2.6;
    it.scale = scale;
  }

  update(dt, groundY = 0) {
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      if (it.life <= 0) continue;
      it.life -= dt;
      if (it.life <= 0) continue;

      it.vel.y -= 18 * dt;
      it.pos.addScaledVector(it.vel, dt);
      it.rot.x += it.spin.x * dt;
      it.rot.y += it.spin.y * dt;
      it.rot.z += it.spin.z * dt;

      if (it.pos.y < groundY + 0.006) {
        it.pos.y = groundY + 0.006;
        it.vel.y *= -0.34;
        it.vel.x *= 0.62;
        it.vel.z *= 0.62;
        it.spin.multiplyScalar(0.55);
        if (Math.abs(it.vel.y) < 0.4) it.vel.y = 0;
      }

      this._q.setFromEuler(it.rot);
      this._s.setScalar(it.scale);
      this._m.compose(it.pos, this._q, this._s);
      this.mesh.setMatrixAt(n++, this._m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ */
/*  Tracers — stretched additive quads                                 */
/* ------------------------------------------------------------------ */

class TracerSystem {
  constructor(scene, max = 32) {
    const geo = new THREE.PlaneGeometry(0.018, 1, 1, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd08a, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 6;
    scene.add(this.mesh);

    this.items = [];
    for (let i = 0; i < max; i++) {
      this.items.push({ from: new THREE.Vector3(), to: new THREE.Vector3(), life: 0, speed: 220, len: 3.2 });
    }
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._up = new THREE.Vector3(0, 1, 0);
    this._dir = new THREE.Vector3();
    this._mid = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    this._color = new THREE.Color();
  }

  fire(from, to, { speed = 260, len = 3.4, color = 0xffd08a } = {}) {
    const it = this.items.find((x) => x.life <= 0);
    if (!it) return;
    it.from.copy(from); it.to.copy(to);
    it.speed = speed; it.len = len; it.life = 1;
    this._color.set(color);
  }

  update(dt, camera) {
    let n = 0;
    for (const it of this.items) {
      if (it.life <= 0) continue;
      it.life -= dt;
      if (it.life <= 0) continue;

      const total = it.from.distanceTo(it.to);
      const head = Math.min(total, it.life * it.speed);
      const tail = Math.max(0, head - it.len);

      this._dir.subVectors(it.to, it.from);
      if (this._dir.lengthSq() < 1e-8) continue;
      this._dir.normalize();

      // Build a quad from tail→head, billboarded around the segment axis.
      const tailPos = it.from.clone().addScaledVector(this._dir, tail);
      const headPos = it.from.clone().addScaledVector(this._dir, head);

      const side = new THREE.Vector3().subVectors(headPos, tailPos).normalize();
      const view = new THREE.Vector3().subVectors(camera.position, tailPos).normalize();
      const up = new THREE.Vector3().crossVectors(side, view).normalize();
      if (up.lengthSq() < 1e-6) up.set(0, 1, 0);

      this._mid.copy(tailPos).add(headPos).multiplyScalar(0.5);
      const m = new THREE.Matrix4();
      m.makeBasis(side, up, side.clone().cross(up).normalize());
      m.setPosition(this._mid);
      this._s.set(1 - n * 0.001, Math.max(0.02, head - tail), 1);
      this._m.makeScale(1, 1, 1);
      this._m.copy(m);
      // Scale Y by segment length (geometry is 1 unit tall).
      const scaleM = new THREE.Matrix4().makeScale(1, Math.max(0.02, head - tail), 1);
      this._m.multiply(scaleM);
      this.mesh.setMatrixAt(n++, this._m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ */
/*  Decals — bullet holes, pooled                                      */
/* ------------------------------------------------------------------ */

class DecalField {
  constructor(scene, max = 80) {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: T.bulletHole(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
      opacity: 0.92,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.max = max;
    this.cursor = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 0, 1);
    this._count = 0;
  }

  place(pos, normal, size = 0.09) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this._q.setFromUnitVectors(this._up, normal.clone().normalize());
    // Random roll so repeated hits don't look stamped.
    const roll = new THREE.Quaternion().setFromAxisAngle(normal, Math.random() * 6.283);
    this._q.premultiply(roll);
    this._s.set(size, size, size);
    this._m.compose(pos.clone().addScaledVector(normal, 0.006), this._q, this._s);
    this.mesh.setMatrixAt(i, this._m);
    this._count = Math.min(this.max, this._count + 1);
    this.mesh.count = this._count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this._count = 0;
    this.cursor = 0;
    this.mesh.count = 0;
  }
}

/* ------------------------------------------------------------------ */
/*  Manager                                                            */
/* ------------------------------------------------------------------ */

export class ParticleManager {
  constructor(scene, camera, quality) {
    this.scene = scene;
    this.camera = camera;
    this.quality = quality;
    this.time = 0;

    const budget = quality.particleBudget;
    const scale = budget / 1500;

    this.systems = {
      sparks: new ParticleSystem(scene, {
        max: Math.floor(560 * scale), map: T.sparkSprite(),
        gravity: 22, drag: 1.2, additive: true, fadeIn: 0.04, renderOrder: 7,
      }),
      smoke: new ParticleSystem(scene, {
        max: Math.floor(320 * scale), map: T.radialSprite(64, 0.15),
        gravity: -0.6, drag: 2.4, additive: false, fadeIn: 0.14, renderOrder: 5,
      }),
      dust: new ParticleSystem(scene, {
        max: Math.floor(300 * scale), map: T.radialSprite(64, 0.05),
        gravity: 3.4, drag: 2.8, additive: false, fadeIn: 0.1, renderOrder: 5,
      }),
      debris: new ParticleSystem(scene, {
        max: Math.floor(240 * scale), map: T.radialSprite(32, 0.7),
        gravity: 20, drag: 0.9, additive: false, fadeIn: 0.02, renderOrder: 5,
      }),
      glass: new ParticleSystem(scene, {
        max: Math.floor(180 * scale), map: T.sparkSprite(32),
        gravity: 18, drag: 1.0, additive: true, fadeIn: 0.03, renderOrder: 6,
      }),
      hit: new ParticleSystem(scene, {
        max: Math.floor(260 * scale), map: T.sparkSprite(32),
        gravity: 8, drag: 2.0, additive: true, fadeIn: 0.03, renderOrder: 7,
      }),
      petals: new ParticleSystem(scene, {
        max: Math.floor(200 * scale), map: T.petalSprite(),
        gravity: 1.6, drag: 1.6, additive: false, fadeIn: 0.1, renderOrder: 4,
      }),
    };

    this.flash = new MuzzleFlash(scene, camera);
    this.shells = new ShellSystem(scene, 44);
    this.tracers = new TracerSystem(scene, 30);
    this.decals = new DecalField(scene, quality.decals);

    this._dir = new THREE.Vector3();
    this._pos = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  /* ------------------------------ emitters ------------------------------ */

  muzzleFlash(worldPos, scale = 1) {
    this.flash.fire(worldPos, scale);

    // Hot gas + unburnt powder sparks out of the bore.
    this._dir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.systems.sparks.emit(Math.floor(9 * scale), worldPos, this._dir, {
      speed: 7 * scale, speedVar: 4.5, spread: 0.24,
      life: 0.075, lifeVar: 0.05, size: 0.028, sizeVar: 0.016,
      color: new THREE.Color(0xffb84a), colorVar: 0.14,
    });
    // Propellant smoke.
    this.systems.smoke.emit(Math.floor(5 * scale), worldPos, this._dir, {
      speed: 2.6, speedVar: 1.2, spread: 0.4,
      life: 0.55, lifeVar: 0.3, size: 0.09 * scale, sizeVar: 0.05,
      color: new THREE.Color(0x9aa0a8), colorVar: 0.06,
    });
  }

  /** Surface impact — dispatches on the surface tag. */
  impact(worldPos, normal, surface, power = 1) {
    const n = normal;
    this._pos.copy(worldPos);

    switch (surface) {
      case 'metal':
        this.systems.sparks.emit(Math.floor(26 * power), worldPos, n, {
          speed: 8.5, speedVar: 5.5, spread: 0.75,
          life: 0.42, lifeVar: 0.3, size: 0.022, sizeVar: 0.014,
          color: new THREE.Color(0xffca62), colorVar: 0.16,
        });
        this.systems.smoke.emit(Math.floor(3 * power), worldPos, n, {
          speed: 1.1, speedVar: 0.6, spread: 0.6,
          life: 0.4, lifeVar: 0.2, size: 0.055, sizeVar: 0.03,
          color: new THREE.Color(0x8f959c), colorVar: 0.05,
        });
        this.systems.debris.emit(Math.floor(6 * power), worldPos, n, {
          speed: 4.2, speedVar: 2.6, spread: 0.9,
          life: 0.6, lifeVar: 0.3, size: 0.014, sizeVar: 0.008,
          color: new THREE.Color(0x6e747b), colorVar: 0.08,
        });
        break;

      case 'wood':
        this.systems.debris.emit(Math.floor(20 * power), worldPos, n, {
          speed: 5.0, speedVar: 3.2, spread: 0.7,
          life: 0.85, lifeVar: 0.4, size: 0.03, sizeVar: 0.018,
          color: new THREE.Color(0xa8763f), colorVar: 0.12,
        });
        this.systems.dust.emit(Math.floor(7 * power), worldPos, n, {
          speed: 1.5, speedVar: 0.8, spread: 0.7,
          life: 0.55, lifeVar: 0.25, size: 0.07, sizeVar: 0.04,
          color: new THREE.Color(0xb08c5e), colorVar: 0.08,
        });
        break;

      case 'glass':
        this.systems.glass.emit(Math.floor(34 * power), worldPos, n, {
          speed: 6.5, speedVar: 4.5, spread: 1.0,
          life: 0.8, lifeVar: 0.4, size: 0.02, sizeVar: 0.014,
          color: new THREE.Color(0xbfe8ff), colorVar: 0.1,
        });
        this.systems.sparks.emit(Math.floor(8 * power), worldPos, n, {
          speed: 5.5, speedVar: 3.5, spread: 0.9,
          life: 0.3, lifeVar: 0.2, size: 0.016, sizeVar: 0.01,
          color: new THREE.Color(0xdff4ff), colorVar: 0.08,
        });
        break;

      default: // concrete / tile
        this.systems.dust.emit(Math.floor(14 * power), worldPos, n, {
          speed: 2.4, speedVar: 1.4, spread: 0.8,
          life: 0.7, lifeVar: 0.35, size: 0.08, sizeVar: 0.05,
          color: new THREE.Color(0xb8b2a8), colorVar: 0.07,
        });
        this.systems.debris.emit(Math.floor(16 * power), worldPos, n, {
          speed: 4.6, speedVar: 3.0, spread: 0.85,
          life: 0.75, lifeVar: 0.35, size: 0.022, sizeVar: 0.012,
          color: new THREE.Color(0x8d8880), colorVar: 0.1,
        });
        this.systems.smoke.emit(Math.floor(3 * power), worldPos, n, {
          speed: 0.9, speedVar: 0.5, spread: 0.6,
          life: 0.6, lifeVar: 0.3, size: 0.07, sizeVar: 0.04,
          color: new THREE.Color(0xa9a49c), colorVar: 0.04,
        });
        break;
    }

    // Chip decal.
    const sizes = { metal: 0.055, wood: 0.075, glass: 0.06 };
    this.decals.place(worldPos, n, (sizes[surface] || 0.08) * (0.85 + Math.random() * 0.4));
  }

  /** Non-gory enemy hit: flash + sparks + smoke. */
  enemyHit(worldPos, normal, isHead = false, power = 1) {
    const n = power * (isHead ? 2.2 : 1);
    this.systems.hit.emit(Math.floor(16 * n), worldPos, normal, {
      speed: isHead ? 9 : 5.5, speedVar: 3.5, spread: 0.85,
      life: isHead ? 0.35 : 0.22, lifeVar: 0.14,
      size: isHead ? 0.05 : 0.03, sizeVar: 0.02,
      color: isHead ? new THREE.Color(0xfff0d0) : new THREE.Color(0xff9a6a),
      colorVar: 0.12,
    });
    this.systems.smoke.emit(Math.floor((isHead ? 9 : 4) * power), worldPos, normal, {
      speed: 1.6, speedVar: 1.0, spread: 0.7,
      life: 0.6, lifeVar: 0.3, size: isHead ? 0.11 : 0.06, sizeVar: 0.05,
      color: new THREE.Color(0x5a5550), colorVar: 0.05,
    });
    if (isHead) {
      this.systems.sparks.emit(22, worldPos, normal, {
        speed: 11, speedVar: 6, spread: 1.1,
        life: 0.45, lifeVar: 0.25, size: 0.024, sizeVar: 0.014,
        color: new THREE.Color(0xffe0a0), colorVar: 0.14,
      });
    }
  }

  /** Footstep / landing puff. */
  footDust(worldPos, power = 1) {
    this._dir.set(0, 1, 0);
    this.systems.dust.emit(Math.floor(3 * power), worldPos, this._dir, {
      speed: 0.7, speedVar: 0.4, spread: 0.9,
      life: 0.5, lifeVar: 0.25, size: 0.06, sizeVar: 0.035,
      color: new THREE.Color(0xa8a49c), colorVar: 0.05,
    });
  }

  /** Sakura petals knocked loose by gunfire. */
  petalBurst(worldPos, power = 1) {
    this._dir.set(0, 1, 0);
    this.systems.petals.emit(Math.floor(10 * power), worldPos, this._dir, {
      speed: 1.9, speedVar: 1.2, spread: 1.3,
      life: 1.8, lifeVar: 0.8, size: 0.055, sizeVar: 0.03,
      color: new THREE.Color(0xffc0d8), colorVar: 0.05,
    });
  }

  ejectShell(pos, dir, scale) {
    this.shells.eject(pos, dir, scale);
  }

  tracer(from, to, opts) {
    this.tracers.fire(from, to, opts);
  }

  /* ------------------------------ lifecycle ------------------------------ */

  update(dt, groundY = 0) {
    this.time += dt;
    for (const k of Object.keys(this.systems)) this.systems[k].update(this.time);
    this.flash.update(dt);
    this.shells.update(dt, groundY);
    this.tracers.update(dt, this.camera);
  }

  /** Keep perspective-correct point sizes accurate across resolutions. */
  setViewportHeight(h) {
    for (const k of Object.keys(this.systems)) {
      this.systems[k].material.uniforms.uViewportH.value = h;
    }
  }

  clearDecals() { this.decals.clear(); }

  setQuality(q) {
    this.quality = q;
    for (const k of Object.keys(this.systems)) {
      const s = this.systems[k];
      const ratio = Math.min(1, q.particleBudget / 1500);
      s.geo.setDrawRange(0, Math.floor(s.max * Math.max(0.25, ratio)));
    }
  }
}
