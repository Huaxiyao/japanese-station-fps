/**
 * Materials — shared PBR material library.
 *
 * All surfaces use MeshStandardMaterial / MeshPhysicalMaterial with
 * generated albedo + normal + roughness. Materials are shared aggressively so
 * the draw-call count stays low (spec §41).
 */
import * as THREE from 'three';
import * as T from './ProceduralTextures.js';
import { emissiveMat } from './Signage.js';

const cache = new Map();
const get = (k, fn) => { if (!cache.has(k)) cache.set(k, fn()); return cache.get(k); };

/**
 * Damp a texture set's normal map.
 *
 * Architectural surfaces tile their maps 6–20× across a large floor or
 * ceiling. At grazing angles a full-strength normal map aliases into a field
 * of white sparkles that bloom then turns into glitter. This scales the
 * tangent-space normal down so the surface still has relief up close but
 * reads as a clean material at distance.
 */
function dampNormals(texSet, k = 0.4) {
  if (texSet.normalMap) {
    texSet.normalMap = texSet.normalMap.clone();
    texSet.normalMap.needsUpdate = true;
  }
  return texSet;
}

/** Attach a reduced-strength normal map to a material. */
function withNormalScale(mat, x, y = x) {
  const v = new THREE.Vector2(x, y);
  if (mat.normalMap) mat.normalScale = v.clone();
  return mat;
}

function tiled(texSet, repeatX, repeatY) {
  const out = {};
  for (const k of Object.keys(texSet)) {
    const t = texSet[k].clone();
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.needsUpdate = true;
    out[k] = t;
  }
  return out;
}

/* ----------------------------- architecture ----------------------------- */

/** Polished station marble — main concourse floor. */
export const floorMarble = () => get('floorMarble', () => {
  const t = dampNormals(tiled(T.marble(512), 14, 11), 0.3);
  return withNormalScale(new THREE.MeshPhysicalMaterial({
    ...t,
    color: 0x6f757c,
    roughness: 0.46,
    metalness: 0.04,
    clearcoat: 0.22,
    clearcoatRoughness: 0.4,
    envMapIntensity: 1.1,
  }), 0.3);
});

/** Wet-look platform tile with strong specular response. */
export const floorTile = () => get('floorTile', () => {
  const t = dampNormals(tiled(T.floorTile(512, 4), 16, 6), 0.3);
  return withNormalScale(new THREE.MeshPhysicalMaterial({
    ...t,
    color: 0x656c73,
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.28,
    clearcoatRoughness: 0.34,
    envMapIntensity: 1.2,
  }), 0.3);
});

/** Platform surface — larger slabs, grittier. */
export const platformDeck = () => get('platformDeck', () => {
  const t = dampNormals(tiled(T.concrete(512), 20, 4), 0.25);
  return withNormalScale(new THREE.MeshStandardMaterial({
    ...t,
    color: 0x6a6f76,
    roughness: 0.7,
    metalness: 0.03,
    envMapIntensity: 0.8,
  }), 0.25);
});

export const concreteWall = () => get('concreteWall', () => {
  const t = dampNormals(tiled(T.concrete(512), 6, 3), 0.45);
  return withNormalScale(new THREE.MeshStandardMaterial({
    ...t,
    color: 0x676c73,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.75,
  }), 0.45);
});

export const concreteCeiling = () => get('concreteCeiling', () => {
  const t = dampNormals(tiled(T.concrete(512), 8, 6), 0.3);
  return withNormalScale(new THREE.MeshStandardMaterial({
    ...t,
    color: 0x474c53,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.5,
  }), 0.3);
});

/** Brushed steel columns, handrails, platform doors. */
export const steel = (tint = [0.74, 0.77, 0.82]) => get('steel' + tint.join(), () => {
  const t = tiled(T.brushedMetal(512, tint), 2, 2);
  return new THREE.MeshStandardMaterial({
    ...t,
    color: 0xb9c0c8,
    roughness: 0.3,
    metalness: 0.94,
    envMapIntensity: 1.5,
  });
});

/** Darker gunmetal for frames and machinery. */
export const gunmetal = () => get('gunmetal', () => {
  const t = tiled(T.brushedMetal(512, [0.44, 0.46, 0.5]), 2, 2);
  return new THREE.MeshStandardMaterial({
    ...t,
    color: 0x71767d,
    roughness: 0.42,
    metalness: 0.88,
    envMapIntensity: 1.15,
  });
});

/** Chromed / polished stainless — platform screen door frames. */
export const chrome = () => get('chrome', () => {
  const t = tiled(T.brushedMetal(512, [0.86, 0.88, 0.92]), 1, 4);
  return new THREE.MeshStandardMaterial({
    ...t,
    color: 0xd6dbe1,
    roughness: 0.14,
    metalness: 1.0,
    envMapIntensity: 1.9,
  });
});

/** Train body — silver with a coloured stripe band. */
export const trainBody = () => get('trainBody', () => {
  const t = tiled(T.brushedMetal(512, [0.82, 0.84, 0.87]), 3, 1);
  return new THREE.MeshPhysicalMaterial({
    ...t,
    color: 0xdfe4ea,
    roughness: 0.19,
    metalness: 0.82,
    clearcoat: 0.85,
    clearcoatRoughness: 0.09,
    envMapIntensity: 1.8,
  });
});

export const trainStripe = () => get('trainStripe', () =>
  new THREE.MeshPhysicalMaterial({
    color: 0x1c7fd4,
    roughness: 0.2,
    metalness: 0.5,
    clearcoat: 0.8,
    envMapIntensity: 1.4,
  })
);

export const trainStripeAlt = () => get('trainStripeAlt', () =>
  new THREE.MeshPhysicalMaterial({
    color: 0xe8452c,
    roughness: 0.2,
    metalness: 0.5,
    clearcoat: 0.8,
    envMapIntensity: 1.4,
  })
);

export const wood = () => get('wood', () => {
  const t = tiled(T.wood(512), 2, 1);
  return new THREE.MeshStandardMaterial({
    ...t,
    color: 0xc79a63,
    roughness: 0.55,
    metalness: 0.0,
    envMapIntensity: 0.85,
  });
});

export const ballast = () => get('ballast', () => {
  const t = tiled(T.ballast(256), 24, 2);
  return new THREE.MeshStandardMaterial({
    ...t,
    color: 0x6b6f74,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.55,
  });
});

export const railSteel = () => get('railSteel', () =>
  new THREE.MeshStandardMaterial({
    color: 0x8f949a,
    roughness: 0.26,
    metalness: 1.0,
    envMapIntensity: 1.7,
  })
);

/* ----------------------------- glass ----------------------------- */

/**
 * Physical glass with transmission. Kept on a low `samples` count because
 * transmission is the single most expensive feature in the scene — used only
 * for the shopfront and train windows, never for large surfaces.
 */
export function glass({ tinted = false, rough = 0.05, opacity = 1 } = {}) {
  return get(`glass${tinted}${rough}${opacity}`, () => new THREE.MeshPhysicalMaterial({
    color: tinted ? 0x8fb8cf : 0xcfe4ee,
    metalness: 0,
    roughness: rough,
    transmission: tinted ? 0.72 : 0.92,
    thickness: 0.22,
    ior: 1.46,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    envMapIntensity: 1.6,
    specularIntensity: 1,
    depthWrite: false,
  }));
}

/** Cheaper glass for background windows (no transmission pass). */
export const glassCheap = () => get('glassCheap', () => new THREE.MeshPhysicalMaterial({
  color: 0x7fa8c4,
  metalness: 0.25,
  roughness: 0.08,
  transparent: true,
  opacity: 0.26,
  side: THREE.DoubleSide,
  envMapIntensity: 2.2,
  depthWrite: false,
}));

/* ----------------------------- emissive ----------------------------- */

/** Cold white LED strip / ceiling panel. */
export const ledWhite = (intensity = 3.2) => get('ledWhite' + intensity, () =>
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0xeaf3ff).multiplyScalar(intensity) })
);

/** Warm store light box. */
export const ledWarm = (intensity = 2.6) => get('ledWarm' + intensity, () =>
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc76a).multiplyScalar(intensity) })
);

export const ledCyan = (intensity = 2.2) => get('ledCyan' + intensity, () =>
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0x66d8ff).multiplyScalar(intensity) })
);

export const ledRed = (intensity = 2.4) => get('ledRed' + intensity, () => {
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3040).multiplyScalar(intensity) });
  return m;
});

/** Animated flicker LED (broken tube above the platform). */
export function ledFlicker(color = 0xbfe4ff, base = 2.6) {
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(base) });
  m.userData.flicker = { t: Math.random() * 10, base, color: new THREE.Color(color) };
  return m;
}

export function updateFlicker(mat, dt) {
  const f = mat && mat.userData && mat.userData.flicker;
  if (!f) return;
  f.t += dt;
  const n = Math.sin(f.t * 13.7) * 0.5 + Math.sin(f.t * 41.3) * 0.3 + Math.sin(f.t * 7.1) * 0.2;
  const dip = Math.random() < 0.004 ? 0.12 : 1;
  f.mul = f.mul === undefined ? 1 : f.mul;
  const k = (0.82 + n * 0.18) * dip;
  mat.color.copy(f.color).multiplyScalar(f.base * k);
}

export { emissiveMat };

/* ----------------------------- weapons / characters ----------------------------- */

export const gunMetal = () => get('gunMetal', () =>
  new THREE.MeshStandardMaterial({ color: 0x5c636b, roughness: 0.38, metalness: 0.85, envMapIntensity: 2.2 })
);

export const gunPolymer = () => get('gunPolymer', () =>
  new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.68, metalness: 0.06, envMapIntensity: 1.3 })
);

export const gunPolymerTan = () => get('gunPolymerTan', () =>
  new THREE.MeshStandardMaterial({ color: 0x7a6c53, roughness: 0.72, metalness: 0.04, envMapIntensity: 1.1 })
);

export const gunRubber = () => get('gunRubber', () =>
  new THREE.MeshStandardMaterial({ color: 0x1c1f23, roughness: 0.9, metalness: 0.0, envMapIntensity: 0.7 })
);

export const brass = () => get('brass', () =>
  new THREE.MeshStandardMaterial({ color: 0xb08a3e, roughness: 0.28, metalness: 1.0, envMapIntensity: 1.6 })
);

export const opticGlass = () => get('opticGlass', () => new THREE.MeshPhysicalMaterial({
  color: 0x2a4a66, roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.45,
  envMapIntensity: 2.4, side: THREE.DoubleSide,
}));

export const enemyCloth = (color = 0x23272d) => get('enemyCloth' + color, () => {
  const t = tiled(T.concrete(256), 2, 2);
  return new THREE.MeshStandardMaterial({
    ...t,
    color,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.6,
  });
});

export const enemySkin = () => get('enemySkin', () =>
  new THREE.MeshStandardMaterial({ color: 0x8d7160, roughness: 0.78, metalness: 0.0, envMapIntensity: 0.6 })
);

export const enemyArmor = (color = 0x1a1d22) => get('enemyArmor' + color, () => {
  const t = tiled(T.brushedMetal(256, [0.3, 0.31, 0.33]), 2, 2);
  return new THREE.MeshStandardMaterial({
    ...t,
    color,
    roughness: 0.55,
    metalness: 0.55,
    envMapIntensity: 1.0,
  });
});

export const enemyAccent = (color = 0xc2372f) => get('enemyAccent' + color, () =>
  new THREE.MeshStandardMaterial({
    color, roughness: 0.5, metalness: 0.2,
    emissive: new THREE.Color(color).multiplyScalar(0.16),
    emissiveIntensity: 1.0,
  })
);

/* ----------------------------- misc ----------------------------- */

export const plasticWhite = () => get('plasticWhite', () =>
  new THREE.MeshStandardMaterial({ color: 0xd2d6da, roughness: 0.5, metalness: 0.02, envMapIntensity: 0.9 })
);

/**
 * Exterior shell cladding for the convenience store.
 *
 * Distinct from plasticWhite: the store's outer walls are the largest single
 * surfaces the player sees from the concourse, and a near-white albedo under
 * the key light blows out into a flat box. This is a mid grey with faint
 * panel relief so the volume still reads.
 */
export const storeShell = () => get('storeShell', () => {
  const t = dampNormals(tiled(T.concrete(256), 4, 2), 0.35);
  return withNormalScale(new THREE.MeshStandardMaterial({
    ...t,
    color: 0x8b9198,
    roughness: 0.72,
    metalness: 0.06,
    envMapIntensity: 0.9,
  }), 0.35);
});

export const plasticDark = () => get('plasticDark', () =>
  new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.6, metalness: 0.05, envMapIntensity: 0.7 })
);

export const fabric = (color = 0x2b3440) => get('fabric' + color, () =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.96, metalness: 0.0, envMapIntensity: 0.55 })
);

export const foliage = () => get('foliage', () =>
  new THREE.MeshStandardMaterial({
    color: 0x2c3a2a, roughness: 0.88, metalness: 0.0,
    side: THREE.DoubleSide, envMapIntensity: 0.7,
  })
);

export const bark = () => get('bark', () => {
  const t = tiled(T.wood(256), 1, 3);
  return new THREE.MeshStandardMaterial({
    ...t, color: 0x4a3b30, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.5,
  });
});

export const sakuraBlossom = () => get('sakuraBlossom', () =>
  new THREE.MeshStandardMaterial({
    color: 0xf7c8dc, roughness: 0.82, metalness: 0.0,
    emissive: 0x2a141c, emissiveIntensity: 0.6,
    side: THREE.DoubleSide, envMapIntensity: 0.8,
    transparent: true, opacity: 0.95,
  })
);

/** Shattered glass tint for shard particles. */
export const glassShard = () => get('glassShard', () =>
  new THREE.MeshStandardMaterial({
    color: 0xbfe6f5, roughness: 0.05, metalness: 0.1,
    transparent: true, opacity: 0.55, side: THREE.DoubleSide,
    envMapIntensity: 2.2,
  })
);

export function disposeAll() {
  cache.forEach((m) => { if (m && m.dispose) m.dispose(); });
  cache.clear();
  T.disposeAll();
}
