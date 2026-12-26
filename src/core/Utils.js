/**
 * Utils — math helpers, RNG, easing, pooling, DOM helpers.
 */
import * as THREE from 'three';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
export const smoothstep = (t) => t * t * (3 - 2 * t);
export const TAU = Math.PI * 2;

export const deg = (d) => (d * Math.PI) / 180;

/** Frame-rate independent exponential smoothing. */
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const chance = (p) => Math.random() < p;

/** Signed random in [-1,1]. */
export const randSigned = () => Math.random() * 2 - 1;

/** Mulberry32 — deterministic seedable RNG. */
export function makeRNG(seed = 1337) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const randRange = (rng, a, b) => a + rng() * (b - a);

/** Shortest signed angular difference, in radians. */
export function angleDelta(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/* --------------------------- DOM HELPERS --------------------------- */

export const $ = (sel) => document.querySelector(sel);
export const $$ = (sel) => Array.from(document.querySelectorAll(sel));

export function el(tag, className, parent) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (parent) parent.appendChild(n);
  return n;
}

/* --------------------------- OBJECT POOL --------------------------- */

export class Pool {
  constructor(factory, reset, initial = 0) {
    this.factory = factory;
    this.reset = reset;
    this.free = [];
    this.live = [];
    for (let i = 0; i < initial; i++) this.free.push(factory());
  }

  acquire() {
    const o = this.free.length ? this.free.pop() : this.factory();
    this.live.push(o);
    return o;
  }

  release(o) {
    const i = this.live.indexOf(o);
    if (i === -1) return;
    this.live.splice(i, 1);
    if (this.reset) this.reset(o);
    this.free.push(o);
  }

  releaseAll() {
    while (this.live.length) this.release(this.live[this.live.length - 1]);
  }
}

/* --------------------------- GEOMETRY HELPERS --------------------------- */

export const boxGeo = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export const planeGeo = (w, h, sw = 1, sh = 1) =>
  new THREE.PlaneGeometry(w, h, sw, sh);

/** A plane rotated to lie flat on the XZ plane. */
export function groundPlane(w, d, sw = 1, sh = 1) {
  const g = new THREE.PlaneGeometry(w, d, sw, sh);
  g.rotateX(-Math.PI / 2);
  return g;
}

/**
 * Rounded box via extrusion — gives gun/prop parts a much better
 * silhouette than raw BoxGeometry.
 */
export function roundedBox(w, h, d, r = 0.02, steps = 2) {
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  const shape = new THREE.Shape();
  const hw = w / 2 - r, hh = h / 2 - r;
  shape.moveTo(-hw - r, -hh);
  shape.lineTo(-hw - r, hh);
  shape.quadraticCurveTo(-hw - r, hh + r, -hw, hh + r);
  shape.lineTo(hw, hh + r);
  shape.quadraticCurveTo(hw + r, hh + r, hw + r, hh);
  shape.lineTo(hw + r, -hh);
  shape.quadraticCurveTo(hw + r, -hh - r, hw, -hh - r);
  shape.lineTo(-hw, -hh - r);
  shape.quadraticCurveTo(-hw - r, -hh - r, -hw - r, -hh);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d - r * 2,
    bevelEnabled: true,
    bevelSize: r,
    bevelThickness: r,
    bevelSegments: steps,
    curveSegments: 4,
  });
  geo.translate(0, 0, -(d - r * 2) / 2 - r);
  geo.computeVertexNormals();
  return geo;
}

/** Lathe-based tapered cylinder (barrels, bottles, poles). */
export function tapered(rTop, rBot, h, seg = 16, capped = true) {
  return new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, !capped);
}

/** Lathe profile helper: points = [[x,y], ...] */
export function lathe(points, seg = 20) {
  return new THREE.LatheGeometry(
    points.map(([x, y]) => new THREE.Vector2(x, y)),
    seg
  );
}

/** Quick mesh factory with shadow defaults. */
export function mesh(geo, mat, { cast = true, receive = true, pos, rot, scale, name } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  if (scale) {
    if (typeof scale === 'number') m.scale.setScalar(scale);
    else m.scale.set(scale[0], scale[1], scale[2]);
  }
  if (name) m.name = name;
  return m;
}

/** Recursively enable shadows + fix material flags on a loaded GLTF. */
export function prepareLoadedModel(root, { cast = true, receive = true } = {}) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        m.needsUpdate = true;
        // Re-mark base colour maps as sRGB in case the GLB got it wrong.
        if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
      }
    }
  });
  return root;
}

/* --------------------------- COLLISION --------------------------- */

const _v = new THREE.Vector3();

/**
 * Push a sphere out of an axis-aligned box.
 * Returns true if a correction was applied.
 */
export function resolveSphereBox(pos, radius, min, max) {
  const cx = clamp(pos.x, min.x, max.x);
  const cy = clamp(pos.y, min.y, max.y);
  const cz = clamp(pos.z, min.z, max.z);
  const dx = pos.x - cx, dy = pos.y - cy, dz = pos.z - cz;
  const d2 = dx * dx + dy * dy + dz * dz;

  if (d2 > radius * radius) return false;

  if (d2 > 1e-8) {
    // Outside corner region: push along the surface normal.
    const d = Math.sqrt(d2);
    pos.x = cx + (dx / d) * radius;
    pos.y = cy + (dy / d) * radius;
    pos.z = cz + (dz / d) * radius;
    return true;
  }

  // Centre is inside the box — escape via the nearest face.
  const ex1 = max.x - pos.x, ex2 = pos.x - min.x;
  const ey1 = max.y - pos.y, ey2 = pos.y - min.y;
  const ez1 = max.z - pos.z, ez2 = pos.z - min.z;
  let best = ex1, axis = 'x', sign = 1;
  if (ex2 < best) { best = ex2; axis = 'x'; sign = -1; }
  if (ey1 < best) { best = ey1; axis = 'y'; sign = 1; }
  if (ey2 < best) { best = ey2; axis = 'y'; sign = -1; }
  if (ez1 < best) { best = ez1; axis = 'z'; sign = 1; }
  if (ez2 < best) { best = ez2; axis = 'z'; sign = -1; }

  pos[axis] = sign > 0 ? max[axis] + radius : min[axis] - radius;
  return true;
}

/** Segment vs AABB slab test. Returns t in [0,1] or -1. */
export function raySegmentBox(origin, dir, min, max) {
  let tmin = 0, tmax = 1;
  for (const a of ['x', 'y', 'z']) {
    const d = dir[a];
    const o = origin[a];
    if (Math.abs(d) < 1e-8) {
      if (o < min[a] || o > max[a]) return -1;
    } else {
      const inv = 1 / d;
      let t1 = (min[a] - o) * inv;
      let t2 = (max[a] - o) * inv;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return -1;
    }
  }
  return tmin;
}

/* --------------------------- TIMING --------------------------- */

export class Timer {
  constructor(duration = 0) { this.duration = duration; this.t = 0; this.done = duration <= 0; }
  start(duration) { this.duration = duration; this.t = 0; this.done = duration <= 0; return this; }
  update(dt) { this.t += dt; if (this.t >= this.duration) { this.t = this.duration; this.done = true; } return this.t; }
  get progress() { return this.duration <= 0 ? 1 : clamp(this.t / this.duration, 0, 1); }
}

/* --------------------------- MISC --------------------------- */

export function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Surface type detection tag written into userData by world builders. */
export const SURFACE = {
  METAL: 'metal',
  CONCRETE: 'concrete',
  WOOD: 'wood',
  GLASS: 'glass',
  TILE: 'tile',
};
