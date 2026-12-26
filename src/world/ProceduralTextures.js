/**
 * ProceduralTextures
 *
 * Canvas-based PBR texture synthesis. Every surface in the station gets a
 * real albedo + normal + roughness + (optional) metalness set generated from
 * layered value-noise, so the build has zero image dependencies while still
 * reading as a real PBR material under the HDR environment + bloom.
 *
 * All generators are memoised — a texture is only rasterised once.
 */
import * as THREE from 'three';
import { clamp, makeRNG } from '../core/Utils.js';

/* ------------------------------------------------------------------ */
/*  Noise                                                              */
/* ------------------------------------------------------------------ */

const HASH_SEED = 0x9e3779b9;

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, HASH_SEED);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967295;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Tileable value noise. `period` is the integer wrap length. */
function valueNoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const w = period | 0;
  const x0 = ((xi % w) + w) % w, x1 = (x0 + 1) % w;
  const y0 = ((yi % w) + w) % w, y1 = (y0 + 1) % w;

  const u = fade(xf), v = fade(yf);
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);

  const top = a + (b - a) * u;
  const bot = c + (d - c) * u;
  return top + (bot - top) * v;
}

/** Tileable fractal brownian motion. */
function fbm(x, y, basePeriod, octaves, seed, gain = 0.5, lacunarity = 2) {
  let sum = 0, amp = 1, norm = 0, p = basePeriod, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f, y * f, p, seed + i * 977);
    norm += amp;
    amp *= gain;
    f *= lacunarity;
    p = Math.max(1, Math.round(p * lacunarity));
  }
  return sum / norm;
}

/** Ridged variant — good for marble veins and brushed metal. */
function ridged(x, y, basePeriod, octaves, seed) {
  let sum = 0, amp = 1, norm = 0, p = basePeriod, f = 1;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise(x * f, y * f, p, seed + i * 613) * 2 - 1);
    sum += amp * n * n;
    norm += amp;
    amp *= 0.55;
    f *= 2;
    p = Math.max(1, Math.round(p * 2));
  }
  return sum / norm;
}

/* ------------------------------------------------------------------ */
/*  Canvas helpers                                                     */
/* ------------------------------------------------------------------ */

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function texFromCanvas(c, { srgb = true, repeat = 1, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

/**
 * Build a tangent-space normal map from a height field using Sobel.
 * `height` is a Float32Array of size*size in [0,1].
 */
function normalMapFromHeight(height, size, strength = 2.0, aniso = 8) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const at = (x, y) => height[(((y % size) + size) % size) * size + (((x % size) + size) % size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1), t = at(x, y - 1), tr = at(x + 1, y - 1);
      const l = at(x - 1, y), r = at(x + 1, y);
      const bl = at(x - 1, y + 1), b = at(x, y + 1), br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      const i = (y * size + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return texFromCanvas(c, { srgb: false, aniso });
}

/** Grayscale Float32Array -> CanvasTexture (linear space). */
function grayTexture(data, size, { repeat = 1, aniso = 4 } = {}) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = clamp(data[i], 0, 1) * 255;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return texFromCanvas(c, { srgb: false, repeat, aniso });
}

/* ------------------------------------------------------------------ */
/*  Texture generators                                                 */
/* ------------------------------------------------------------------ */

const memo = new Map();
function memoized(key, fn) {
  if (memo.has(key)) return memo.get(key);
  const v = fn();
  memo.set(key, v);
  return v;
}

let ANISO = 8;
export function setAnisotropy(v) {
  ANISO = clamp(v | 0, 1, 16);
  memo.forEach((set) => {
    for (const k of Object.keys(set)) {
      if (set[k] && set[k].isTexture) { set[k].anisotropy = ANISO; set[k].needsUpdate = true; }
    }
  });
}

/**
 * Station marble: cool grey base, warm and cool vein networks, subtle
 * per-tile tone variation. Roughness stays low-ish so the floor catches
 * the LED strips and the train headlights.
 */
export function marble(size = 512) {
  return memoized(`marble${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const rough = new Float32Array(size * size);
    const height = new Float32Array(size * size);
    const s = size / 8;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / s, v = y / s;

        // Warped veins.
        const warp = fbm(u * 0.5, v * 0.5, 8, 4, 11) * 6;
        const veinA = ridged(u * 0.9 + warp, v * 0.9 - warp, 8, 5, 23);
        const veinB = ridged(u * 2.2 - warp * 0.6, v * 2.2 + warp * 0.4, 16, 4, 71);
        const grain = fbm(u * 6, v * 6, 48, 3, 131);

        let base = 0.62 + grain * 0.08;
        base -= Math.pow(clamp(veinA - 0.55, 0, 1), 1.6) * 0.34;
        base += Math.pow(clamp(veinB - 0.68, 0, 1), 2.0) * 0.2;

        // Slight cool/warm split across the slab.
        const tint = fbm(u * 0.3, v * 0.3, 4, 2, 311);
        const r = clamp(base * (0.97 + tint * 0.06), 0, 1);
        const g = clamp(base * (0.98 + tint * 0.03), 0, 1);
        const b = clamp(base * (1.02 - tint * 0.03), 0, 1);

        const i = (y * size + x) * 4;
        d[i] = r * 255; d[i + 1] = g * 255; d[i + 2] = b * 255; d[i + 3] = 255;

        const idx = y * size + x;
        // Veins are slightly rougher; polished field is glossy.
        rough[idx] = clamp(0.2 + (1 - veinA) * 0.24 + grain * 0.1, 0, 1);
        height[idx] = clamp(base * 0.5 + veinA * 0.5, 0, 1);
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: texFromCanvas(c, { srgb: true, aniso: ANISO }),
      roughnessMap: grayTexture(rough, size, { aniso: Math.min(4, ANISO) }),
      normalMap: normalMapFromHeight(height, size, 0.55, ANISO),
    };
  });
}

/** Brushed / anodised metal: strong horizontal streaks. */
export function brushedMetal(size = 512, tint = [0.72, 0.75, 0.79]) {
  return memoized(`metal${size}_${tint.join(',')}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const rough = new Float32Array(size * size);
    const height = new Float32Array(size * size);
    const s = size / 8;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / s, v = y / s;
        // Strongly anisotropic: high frequency across X, low across Y.
        const streak = fbm(u * 34, v * 1.1, 64, 3, 401);
        const blotch = fbm(u * 1.6, v * 1.6, 8, 4, 907);
        const val = 0.58 + streak * 0.24 + blotch * 0.1;

        const i = (y * size + x) * 4;
        d[i] = clamp(val * tint[0], 0, 1) * 255;
        d[i + 1] = clamp(val * tint[1], 0, 1) * 255;
        d[i + 2] = clamp(val * tint[2], 0, 1) * 255;
        d[i + 3] = 255;

        const idx = y * size + x;
        rough[idx] = clamp(0.22 + streak * 0.36 + blotch * 0.1, 0, 1);
        height[idx] = val;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: texFromCanvas(c, { srgb: true, aniso: ANISO }),
      roughnessMap: grayTexture(rough, size, { aniso: Math.min(4, ANISO) }),
      normalMap: normalMapFromHeight(height, size, 0.9, ANISO),
    };
  });
}

/**
 * Station floor tile: 8x8 grid of large slabs with dark grout,
 * per-slab tone jitter, speckle grain and a faint wet sheen gradient.
 */
export function floorTile(size = 512, tilesPerSide = 4) {
  return memoized(`tile${size}_${tilesPerSide}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const rough = new Float32Array(size * size);
    const height = new Float32Array(size * size);
    const cell = size / tilesPerSide;
    const grout = Math.max(2, Math.floor(size / 190));
    const rng = makeRNG(0xbeef);
    const tone = new Float32Array(tilesPerSide * tilesPerSide);
    for (let i = 0; i < tone.length; i++) tone[i] = 0.9 + rng() * 0.2;

    const s = size / 8;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const tx = Math.floor(x / cell), ty = Math.floor(y / cell);
        const inX = x - tx * cell, inY = y - ty * cell;

        const edge = Math.min(inX, inY, cell - inX, cell - inY);
        const isGrout = edge < grout;

        const u = x / s, v = y / s;
        const speck = fbm(u * 22, v * 22, 128, 2, 55);
        const mottle = fbm(u * 1.1, v * 1.1, 8, 4, 811);

        let base;
        let h, r;
        if (isGrout) {
          base = 0.24 + speck * 0.1;
          h = 0.15 + speck * 0.1;
          r = 0.86 - speck * 0.1;
        } else {
          const t = tone[ty * tilesPerSide + tx];
          base = (0.545 + mottle * 0.1) * t;
          base += speck * 0.045;
          // Chamfer highlight right at the tile edge.
          if (edge < grout + 2.5) base += 0.07;
          h = 0.72 + speck * 0.08;
          // Slightly wet looking: glossy with a broad roughness variation.
          r = clamp(0.3 + mottle * 0.22 + speck * 0.1, 0, 1);
        }

        const idx = y * size + x;
        const i = idx * 4;
        d[i] = clamp(base * 0.99, 0, 1) * 255;
        d[i + 1] = clamp(base * 1.0, 0, 1) * 255;
        d[i + 2] = clamp(base * 1.05, 0, 1) * 255;
        d[i + 3] = 255;
        rough[idx] = clamp(r, 0, 1);
        height[idx] = h;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: texFromCanvas(c, { srgb: true, aniso: ANISO }),
      roughnessMap: grayTexture(rough, size, { aniso: Math.min(4, ANISO) }),
      normalMap: normalMapFromHeight(height, size, 1.6, ANISO),
    };
  });
}

/** Poured concrete: aggregate speckle, stains, form lines. */
export function concrete(size = 512) {
  return memoized(`concrete${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const rough = new Float32Array(size * size);
    const height = new Float32Array(size * size);
    const s = size / 8;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / s, v = y / s;
        const coarse = fbm(u * 1.4, v * 1.4, 8, 5, 17);
        const fine = fbm(u * 20, v * 20, 128, 3, 233);
        const agg = ridged(u * 40, v * 40, 256, 2, 601);
        const stain = Math.pow(clamp(fbm(u * 0.6, v * 0.9, 4, 3, 1301), 0, 1), 2.2);

        let base = 0.44 + coarse * 0.16 + fine * 0.07 + agg * 0.05;
        base -= stain * 0.17;

        const i = (y * size + x) * 4;
        d[i] = clamp(base * 1.02, 0, 1) * 255;
        d[i + 1] = clamp(base * 1.0, 0, 1) * 255;
        d[i + 2] = clamp(base * 0.98, 0, 1) * 255;
        d[i + 3] = 255;

        const idx = y * size + x;
        rough[idx] = clamp(0.72 + fine * 0.2 - agg * 0.1, 0, 1);
        height[idx] = clamp(coarse * 0.4 + agg * 0.45 + fine * 0.15, 0, 1);
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: texFromCanvas(c, { srgb: true, aniso: ANISO }),
      roughnessMap: grayTexture(rough, size, { aniso: Math.min(4, ANISO) }),
      normalMap: normalMapFromHeight(height, size, 1.8, ANISO),
    };
  });
}

/** Warm wood laminate for benches, counters, crates. */
export function wood(size = 512) {
  return memoized(`wood${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const rough = new Float32Array(size * size);
    const height = new Float32Array(size * size);
    const s = size / 8;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / s, v = y / s;
        // Growth rings along X, warped by noise.
        const warp = fbm(u * 0.8, v * 2.4, 8, 3, 77) * 2.6;
        const rings = Math.abs(Math.sin((v * 9.5 + warp) * Math.PI));
        const grain = fbm(u * 3, v * 46, 32, 3, 199);
        const fibre = fbm(u * 90, v * 6, 128, 2, 421);

        const t = clamp(rings * 0.55 + grain * 0.32 + fibre * 0.13, 0, 1);
        const base = 0.3 + t * 0.34;

        const i = (y * size + x) * 4;
        d[i] = clamp(base * 1.34, 0, 1) * 255;
        d[i + 1] = clamp(base * 0.94, 0, 1) * 255;
        d[i + 2] = clamp(base * 0.62, 0, 1) * 255;
        d[i + 3] = 255;

        const idx = y * size + x;
        rough[idx] = clamp(0.5 + (1 - rings) * 0.22, 0, 1);
        height[idx] = t;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: texFromCanvas(c, { srgb: true, aniso: ANISO }),
      roughnessMap: grayTexture(rough, size, { aniso: Math.min(4, ANISO) }),
      normalMap: normalMapFromHeight(height, size, 1.1, ANISO),
    };
  });
}

/** Ceiling panel: perforated acoustic grid. */
export function ceilingPanel(size = 256) {
  return memoized(`ceil${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const rough = new Float32Array(size * size);
    const height = new Float32Array(size * size);
    const step = size / 16;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const gx = (x % step) / step, gy = (y % step) / step;
        const hole = (gx > 0.28 && gx < 0.72 && gy > 0.28 && gy < 0.72) ? 1 : 0;
        const n = fbm(x / (size / 6), y / (size / 6), 32, 2, 313);
        const base = hole ? 0.1 : 0.6 + n * 0.12;

        const i = (y * size + x) * 4;
        d[i] = clamp(base, 0, 1) * 255;
        d[i + 1] = clamp(base, 0, 1) * 255;
        d[i + 2] = clamp(base * 1.03, 0, 1) * 255;
        d[i + 3] = 255;

        const idx = y * size + x;
        rough[idx] = hole ? 0.95 : 0.55 + n * 0.15;
        height[idx] = hole ? 0.05 : 0.85;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: texFromCanvas(c, { srgb: true, aniso: ANISO }),
      roughnessMap: grayTexture(rough, size, { aniso: 2 }),
      normalMap: normalMapFromHeight(height, size, 1.4, 2),
    };
  });
}

/** Railway ballast / gravel for the track bed. */
export function ballast(size = 256) {
  return memoized(`ballast${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const rough = new Float32Array(size * size);
    const height = new Float32Array(size * size);
    const s = size / 6;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / s, v = y / s;
        const stones = ridged(u * 15, v * 15, 64, 3, 97);
        const fine = fbm(u * 34, v * 34, 192, 2, 555);
        const base = 0.16 + stones * 0.42 + fine * 0.12;

        const i = (y * size + x) * 4;
        d[i] = clamp(base * 1.0, 0, 1) * 255;
        d[i + 1] = clamp(base * 0.99, 0, 1) * 255;
        d[i + 2] = clamp(base * 0.96, 0, 1) * 255;
        d[i + 3] = 255;

        const idx = y * size + x;
        rough[idx] = clamp(0.78 + fine * 0.18, 0, 1);
        height[idx] = clamp(stones, 0, 1);
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: texFromCanvas(c, { srgb: true, aniso: Math.min(4, ANISO) }),
      roughnessMap: grayTexture(rough, size, { aniso: 2 }),
      normalMap: normalMapFromHeight(height, size, 2.6, 2),
    };
  });
}

/* ------------------------------------------------------------------ */
/*  Small utility textures                                             */
/* ------------------------------------------------------------------ */

/** Soft radial sprite used for smoke / dust / flash particles. */
export function radialSprite(size = 64, hardness = 0.0) {
  return memoized(`radial${size}_${hardness}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.02, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(clamp(0.35 + hardness * 0.4, 0.05, 0.9), 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  });
}

/** Star-burst sprite for the muzzle flash core. */
export function flashSprite(size = 128) {
  return memoized(`flash${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx * 0.42);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,238,190,0.9)');
    g.addColorStop(0.7, 'rgba(255,168,60,0.35)');
    g.addColorStop(1, 'rgba(255,120,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const len = i % 2 === 0 ? size * 0.48 : size * 0.3;
      ctx.save();
      ctx.translate(cx, cx);
      ctx.rotate(a);
      const lg = ctx.createLinearGradient(0, 0, len, 0);
      lg.addColorStop(0, 'rgba(255,236,180,0.95)');
      lg.addColorStop(1, 'rgba(255,150,40,0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.028);
      ctx.lineTo(len, 0);
      ctx.lineTo(0, size * 0.028);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  });
}

/** Sakura petal: heart-notched pink petal. */
export function petalSprite(size = 64) {
  return memoized(`petal${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2, cy = size / 2;

    const g = ctx.createRadialGradient(cx, cy * 1.1, size * 0.05, cx, cy, size * 0.46);
    g.addColorStop(0, 'rgba(255,236,242,1)');
    g.addColorStop(0.55, 'rgba(255,186,208,0.96)');
    g.addColorStop(1, 'rgba(246,140,176,0.0)');

    ctx.fillStyle = g;
    ctx.beginPath();
    // Petal body with a notch at the tip.
    ctx.moveTo(cx, size * 0.95);
    ctx.bezierCurveTo(size * 0.06, size * 0.62, size * 0.1, size * 0.16, cx, size * 0.14);
    ctx.bezierCurveTo(size * 0.14, size * 0.09, cx - size * 0.14, size * 0.09, cx, size * 0.14);
    ctx.bezierCurveTo(size * 0.9, size * 0.16, size * 0.94, size * 0.62, cx, size * 0.95);
    ctx.closePath();
    ctx.fill();

    // Vein hint.
    ctx.strokeStyle = 'rgba(214,120,158,0.42)';
    ctx.lineWidth = Math.max(1, size / 48);
    ctx.beginPath();
    ctx.moveTo(cx, size * 0.9);
    ctx.lineTo(cx, size * 0.22);
    ctx.stroke();

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  });
}

/** Bullet hole decal (RGBA with soft edges). */
export function bulletHole(size = 64) {
  return memoized(`hole${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const cx = size / 2;
    ctx.clearRect(0, 0, size, size);

    // Scorch halo.
    const g = ctx.createRadialGradient(cx, cx, size * 0.08, cx, cx, size * 0.48);
    g.addColorStop(0, 'rgba(14,12,11,0.95)');
    g.addColorStop(0.4, 'rgba(28,25,23,0.6)');
    g.addColorStop(1, 'rgba(40,36,34,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cx, size * 0.48, 0, Math.PI * 2);
    ctx.fill();

    // Irregular core.
    const rng = makeRNG(4242);
    ctx.fillStyle = 'rgba(6,5,5,0.97)';
    ctx.beginPath();
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const r = size * (0.1 + rng() * 0.075);
      const x = cx + Math.cos(a) * r, y = cx + Math.sin(a) * r;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();

    // Radial cracks.
    ctx.strokeStyle = 'rgba(10,9,8,0.5)';
    ctx.lineWidth = Math.max(1, size / 56);
    for (let i = 0; i < 7; i++) {
      const a = rng() * Math.PI * 2;
      const r1 = size * 0.12, r2 = size * (0.22 + rng() * 0.2);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cx + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cx + Math.sin(a) * r2);
      ctx.stroke();
    }

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  });
}

/** Small round highlight used for tracers and sparks. */
export function sparkSprite(size = 32) {
  return memoized(`spark${size}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,226,150,0.85)');
    g.addColorStop(0.6, 'rgba(255,150,50,0.28)');
    g.addColorStop(1, 'rgba(255,110,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  });
}

/** Simple gradient strip used for LED / signage emissive strips. */
export function gradientStrip(w = 64, h = 8, top = '#ffffff', bottom = '#223040') {
  return memoized(`grad${w}_${h}_${top}_${bottom}`, () => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  });
}

export function disposeAll() {
  memo.forEach((set) => {
    if (set && set.isTexture) set.dispose();
    else if (set) for (const k of Object.keys(set)) set[k] && set[k].dispose && set[k].dispose();
  });
  memo.clear();
}
