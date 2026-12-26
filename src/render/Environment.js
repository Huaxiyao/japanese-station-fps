/**
 * Environment — procedural HDR environment map.
 *
 * The build ships no .hdr file, so we synthesise an equirectangular
 * half-float radiance map of a night city: cool zenith, warm sodium-lit
 * horizon haze, a band of distant building silhouettes with bright windows,
 * and a dark ground hemisphere. That map is then run through
 * PMREMGenerator so it becomes a proper pre-filtered PBR environment.
 *
 * The result gives every metal and clearcoat surface in the station real,
 * directional reflections instead of a flat colour.
 */
import * as THREE from 'three';
import { clamp, makeRNG } from '../core/Utils.js';

const W = 512;
const H = 256;

/**
 * Linear-space radiance → half float.
 * Uses three's own (well-tested) conversion rather than hand-rolled bit maths.
 */
function toHalf(v) {
  // Clamp to a sane HDR ceiling; ACES handles the rest.
  return THREE.DataUtils.toHalfFloat(clamp(v, 0, 60));
}

/**
 * Generate the raw equirect radiance data.
 * Returns { data: Uint16Array, width, height }.
 */
function buildRadiance() {
  const data = new Uint16Array(W * H * 4);
  const rng = makeRNG(0x5eed17);

  // ---- distant skyline profile: height per azimuth column ----
  const towers = [];
  const towerCount = 46;
  for (let i = 0; i < towerCount; i++) {
    towers.push({
      u: i / towerCount + (rng() - 0.5) * (0.9 / towerCount),
      h: 0.018 + rng() * rng() * 0.075,     // angular height above horizon
      w: 0.4 + rng() * 0.9,                   // relative width
      lit: 0.25 + rng() * 0.75,               // window density
      hue: rng(),
    });
  }

  // A handful of bright sign/neon sources around the horizon.
  const signs = [];
  for (let i = 0; i < 16; i++) {
    signs.push({
      u: rng(),
      h: 0.03 + rng() * 0.1,
      w: 0.002 + rng() * 0.008,
      v: 0.5 + rng() * 2.6,
      hue: rng(),
    });
  }

  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    // theta: 0 = up (zenith), 0.5 = horizon, 1 = nadir.
    const theta = v * Math.PI;
    const cosT = Math.cos(theta);   // +1 up
    const sinT = Math.sin(theta);

    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const i = (y * W + x) * 4;

      let r = 0, g = 0, b = 0;

      if (cosT >= 0) {
        // ---------------- sky dome ----------------
        const h = cosT;                 // 1 at zenith → 0 at horizon
        // Deep blue-black zenith into a dusty blue horizon.
        r = 0.010 + (1 - h) * 0.030;
        g = 0.016 + (1 - h) * 0.045;
        b = 0.034 + (1 - h) * 0.070;

        // Sodium / city light haze hugging the horizon.
        const haze = Math.pow(1 - h, 7.0);
        r += haze * 0.95;
        g += haze * 0.52;
        b += haze * 0.24;

        // Cheap moon-ish cool key so metals get a defined specular highlight.
        const mu = 0.55;                        // moon direction
        const dot = h * mu + sinT * 0.84 * 0.62;
        const moon = Math.pow(clamp(dot, 0, 1), 620);
        const moonGlow = Math.pow(clamp(dot, 0, 1), 34) * 0.20;
        r += moon * 16 + moonGlow * 0.72;
        g += moon * 17 + moonGlow * 0.82;
        b += moon * 20 + moonGlow * 1.0;

        // --- buildings ---
        let towerTop = 0;
        for (let k = 0; k < towers.length; k++) {
          const t = towers[k];
          let du = Math.abs(u - t.u);
          if (du > 0.5) du = 1 - du;
          if (du < t.w / towerCount) {
            const top = t.h;
            if (top > towerTop) towerTop = top;
            // Body of the tower (dark silhouette against the glow).
            if (h < top) {
              const depth = 0.006 + t.lit * 0.004;
              r = Math.min(r, depth * 1.1);
              g = Math.min(g, depth * 1.15);
              b = Math.min(b, depth * 1.35);

              // Window grid.
              const wx = Math.floor(du * 900);
              const wy = Math.floor(h * 260);
              const cell = ((wx * 73856093) ^ (wy * 19349663)) >>> 0;
              const on = ((cell >>> 5) % 1000) / 1000 < t.lit * 0.34;
              if (on && h > 0.002) {
                const warm = cell % 3 === 0;
                const win = (0.35 + ((cell >>> 11) % 100) / 100 * 0.9);
                if (warm) { r += win * 1.5; g += win * 1.02; b += win * 0.52; }
                else { r += win * 0.62; g += win * 0.9; b += win * 1.5; }
              }
            }
          }
        }

        // --- neon signs sitting above the roofline ---
        for (let k = 0; k < signs.length; k++) {
          const s = signs[k];
          let du = Math.abs(u - s.u);
          if (du > 0.5) du = 1 - du;
          if (du < s.w && h > s.h - 0.02 && h < s.h + 0.02) {
            const fall = 1 - du / s.w;
            if (s.hue < 0.4) { r += s.v * fall; g += s.v * fall * 0.25; b += s.v * fall * 0.3; }
            else if (s.hue < 0.72) { r += s.v * fall * 0.3; g += s.v * fall * 0.55; b += s.v * fall; }
            else { r += s.v * fall; g += s.v * fall * 0.9; b += s.v * fall * 0.42; }
          }
        }
      } else {
        // ---------------- ground hemisphere ----------------
        // Dark wet asphalt with faint upward light bleed near the horizon.
        const h = -cosT;               // 0 at horizon → 1 at nadir
        const bleed = Math.pow(1 - h, 5);
        r = 0.010 + bleed * 0.14;
        g = 0.011 + bleed * 0.10;
        b = 0.014 + bleed * 0.075;
      }

      data[i] = toHalf(r);
      data[i + 1] = toHalf(g);
      data[i + 2] = toHalf(b);
      data[i + 3] = toHalf(1);
    }
  }

  return { data, width: W, height: H };
}

/**
 * Build the scene environment.
 * @returns {THREE.Texture|null} the PMREM-filtered environment texture
 */
export function createEnvironment(renderer, scene, { realHDR = null, intensity = 1.0 } = {}) {
  if (realHDR) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const rt = pmrem.fromEquirectangular(realHDR);
    scene.environment = rt.texture;
    scene.environmentIntensity = intensity;
    scene.background = null;
    pmrem.dispose();
    return rt.texture;
  }

  const { data, width, height } = buildRadiance();
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromEquirectangular(tex);

  scene.environment = rt.texture;
  scene.environmentIntensity = intensity;
  // The sky itself is drawn by the station's own geometry (skylights, tunnel
  // mouths), so the environment map is used for lighting only, per spec §7.
  scene.background = null;

  tex.dispose();
  pmrem.dispose();
  return rt.texture;
}

/**
 * A visible sky backdrop for the parts of the scene open to the outside
 * (the sakura courtyard and the tunnel mouths). Uses the same radiance data as
 * a plain background texture, blurred by mip-mapping.
 */
export function createSkyTexture() {
  const { data, width, height } = buildRadiance();
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  // RGBA16F is filterable but not colour-renderable in core WebGL2, so
  // mipmap generation on it is not portable. 512x256 without mips is cheap.
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
