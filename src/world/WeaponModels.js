/**
 * WeaponModels — fully procedural first-person weapon geometry.
 *
 * Spec §53 / §24: the gun is one of the most important foreground elements,
 * must have real proportions and visible parts (receiver, barrel, magazine,
 * stock, grip, trigger, sights, handguard, muzzle) and must not be a box.
 *
 * Each builder returns a THREE.Group whose origin is the grip hand position
 * and whose -Z axis points down the bore, so Weapon.js can mount it directly
 * into camera space.
 *
 * If a real GLB exists at the matching asset path it is used instead — see
 * Weapon.js. These builders are the fallback and the scale reference.
 */
import * as THREE from 'three';
import * as M from './Materials.js';
import { roundedBox, tapered, lathe, mesh } from '../core/Utils.js';

/* ------------------------------------------------------------------ */
/*  Shared sub-assemblies                                              */
/* ------------------------------------------------------------------ */

/** Picatinny-style rail: a row of small teeth. */
function addRail(group, len, { x = 0, y = 0, z = 0, teeth = null } = {}) {
  const t = teeth ?? Math.max(4, Math.round(len / 0.022));
  const rail = mesh(roundedBox(0.021, 0.008, len, 0.003), M.gunMetal(), { pos: [x, y, z], cast: false });
  group.add(rail);
  const geo = new THREE.BoxGeometry(0.024, 0.011, 0.011);
  const inst = new THREE.InstancedMesh(geo, M.gunMetal(), t);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < t; i++) {
    m4.makeTranslation(x, y + 0.009, z - len / 2 + 0.011 + i * (len / t));
    inst.setMatrixAt(i, m4);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = false;
  inst.receiveShadow = false;
  group.add(inst);
  return rail;
}

/** A simple tubular muzzle device (flash hider / brake). */
function muzzleDevice(len = 0.075, r = 0.011, slots = 3) {
  const g = new THREE.Group();
  const body = mesh(new THREE.CylinderGeometry(r, r * 1.05, len, 12), M.gunMetal(), { pos: [0, 0, -len / 2], rot: [Math.PI / 2, 0, 0] });
  g.add(body);
  for (let i = 0; i < slots; i++) {
    const ring = mesh(new THREE.TorusGeometry(r * 1.16, 0.0022, 5, 12), M.gunMetal(),
      { pos: [0, 0, -len * (0.22 + i * 0.24)], rot: [0, 0, 0] });
    ring.rotation.y = Math.PI / 2;
    g.add(ring);
  }
  // Bore.
  g.add(mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, len * 0.9, 10), M.gunRubber(),
    { pos: [0, 0, -len / 2], rot: [Math.PI / 2, 0, 0], cast: false }));
  return g;
}

/** Magwell + curved box magazine. */
function magazine({ len = 0.21, w = 0.032, thick = 0.062, curve = 0.03, mat = M.gunPolymer() }) {
  const g = new THREE.Group();
  const seg = 5;
  for (let i = 0; i < seg; i++) {
    const t = i / (seg - 1);
    const segLen = len / seg;
    const segCurve = curve * Math.pow(t, 1.7);
    const m = mesh(roundedBox(w, segLen * 0.98, thick * (1 - t * 0.14), 0.004), mat,
      { pos: [0, -segLen * (i + 0.5), segCurve * 0.5] });
    g.add(m);
  }
  // Base plate.
  g.add(mesh(roundedBox(w + 0.004, 0.008, thick + 0.004, 0.003), M.gunMetal(),
    { pos: [0, -len - 0.004, curve * 0.5], cast: false }));
  // Follower visible through the top.
  g.add(mesh(new THREE.BoxGeometry(0.004, 0.01, thick * 0.5), M.brass(),
    { pos: [w / 2 + 0.002, -0.004, curve * 0.1], cast: false }));
  return g;
}

/** Pistol grip with finger grooves and a trigger guard. */
function gripGroup({ height = 0.115, angle = -0.32, trigger = true, mat = M.gunPolymer() }) {
  const g = new THREE.Group();

  const grip = mesh(roundedBox(0.032, height, 0.05, 0.012), mat, { pos: [0, -height / 2, 0] });
  grip.rotation.x = angle;
  g.add(grip);

  // Finger grooves.
  for (let i = 0; i < 3; i++) {
    const groove = mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 0.03, 7, 1, false, 0, Math.PI), M.gunRubber(),
      { pos: [0, -height * (0.34 + i * 0.19), 0.026], rot: [0, 0, Math.PI / 2] });
    groove.rotation.x = angle;
    groove.scale.set(1, 1, 0.6);
    groove.castShadow = false;
    g.add(groove);
  }

  // Grip cap.
  const cap = mesh(roundedBox(0.034, 0.008, 0.052, 0.006), M.gunMetal(),
    { pos: [0, -height - 0.004, -Math.sin(angle) * height * 0.5], cast: false });
  cap.rotation.x = angle;
  g.add(cap);

  if (trigger) {
    // Trigger guard.
    const guard = mesh(new THREE.TorusGeometry(0.019, 0.0032, 6, 14, Math.PI * 1.25), M.gunMetal(),
      { pos: [0, -0.012, 0.032], rot: [0, Math.PI / 2, Math.PI * 0.42], cast: false });
    g.add(guard);
    // Trigger blade.
    const trig = mesh(roundedBox(0.006, 0.026, 0.008, 0.002), M.gunMetal(),
      { pos: [0, -0.022, 0.034], rot: [0.22, 0, 0], cast: false });
    g.add(trig);
    g.userData.trigger = trig;
  }

  return g;
}

/** Adjustable buttstock with a buffer tube. */
function stock({ len = 0.24, mat = M.gunPolymer() }) {
  const g = new THREE.Group();
  // Buffer tube.
  g.add(mesh(new THREE.CylinderGeometry(0.016, 0.016, len * 0.85, 10), M.gunMetal(),
    { pos: [0, 0, len * 0.42], rot: [Math.PI / 2, 0, 0], cast: false }));

  // Body.
  const body = mesh(roundedBox(0.036, 0.058, len * 0.62, 0.012), mat,
    { pos: [0, -0.004, len * 0.6] });
  g.add(body);

  // Cheek rest.
  g.add(mesh(roundedBox(0.032, 0.016, len * 0.34, 0.006), M.gunRubber(),
    { pos: [0, 0.036, len * 0.58], cast: false }));

  // Butt pad.
  g.add(mesh(roundedBox(0.038, 0.082, 0.016, 0.006), M.gunRubber(),
    { pos: [0, -0.012, len * 0.92] }));
  g.add(mesh(roundedBox(0.034, 0.07, 0.006, 0.003), M.gunMetal(),
    { pos: [0, -0.012, len * 0.9], cast: false }));

  return g;
}

/** Iron sights: front post + rear aperture. */
function ironSights(group, { frontZ, rearZ, y }) {
  // Front post + protective wings.
  const base = mesh(roundedBox(0.016, 0.008, 0.02, 0.003), M.gunMetal(),
    { pos: [0, y, frontZ], cast: false });
  group.add(base);
  const post = mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.014, 6), M.gunMetal(),
    { pos: [0, y + 0.01, frontZ], cast: false });
  group.add(post);
  for (const s of [-1, 1]) {
    group.add(mesh(roundedBox(0.003, 0.014, 0.008, 0.001), M.gunMetal(),
      { pos: [s * 0.007, y + 0.008, frontZ], cast: false }));
  }

  // Rear aperture.
  group.add(mesh(roundedBox(0.026, 0.01, 0.014, 0.003), M.gunMetal(),
    { pos: [0, y, rearZ], cast: false }));
  for (const s of [-1, 1]) {
    group.add(mesh(new THREE.TorusGeometry(0.005, 0.0016, 5, 10), M.gunMetal(),
      { pos: [s * 0.007, y + 0.008, rearZ], cast: false }));
  }
}

/** Red-dot / holographic optic with an emissive reticle. */
function optic({ len = 0.062, dia = 0.03, y = 0 }) {
  const g = new THREE.Group();

  // Mount.
  g.add(mesh(roundedBox(0.028, 0.026, 0.03, 0.005), M.gunMetal(), { pos: [0, -0.016, 0], cast: false }));

  // Housing.
  g.add(mesh(new THREE.CylinderGeometry(dia / 2, dia / 2, len, 14), M.gunMetal(),
    { pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0] }));
  // Hoods.
  g.add(mesh(new THREE.CylinderGeometry(dia / 2 * 1.08, dia / 2 * 0.94, 0.016, 14, 1, true), M.gunMetal(),
    { pos: [0, 0, -len / 2 - 0.008], rot: [Math.PI / 2, 0, 0], cast: false }));
  g.add(mesh(new THREE.CylinderGeometry(dia / 2 * 0.94, dia / 2 * 1.08, 0.016, 14, 1, true), M.gunMetal(),
    { pos: [0, 0, len / 2 + 0.008], rot: [Math.PI / 2, 0, 0], cast: false }));

  // Glass + emissive reticle dot.
  const glass = mesh(new THREE.CircleGeometry(dia / 2 * 0.94, 16), M.opticGlass(),
    { pos: [0, 0, len / 2 + 0.009], rot: [0, 0, 0], cast: false, receive: false });
  g.add(glass);

  const dot = mesh(new THREE.CircleGeometry(0.0016, 8), M.ledRed(3.2),
    { pos: [0, 0, len / 2 + 0.011], cast: false, receive: false });
  g.add(dot);

  // Battery cap + adjustment knobs.
  g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 8), M.gunMetal(),
    { pos: [dia / 2 + 0.004, 0, 0], rot: [0, 0, Math.PI / 2], cast: false }));
  g.add(mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.008, 8), M.gunMetal(),
    { pos: [0, dia / 2 + 0.003, 0.01], cast: false }));

  g.position.y = y + 0.036;
  g.userData.reticle = dot;
  return g;
}

/** Angled foregrip. */
function foregrip() {
  const g = new THREE.Group();
  const body = mesh(roundedBox(0.026, 0.082, 0.032, 0.01), M.gunPolymer(), { pos: [0, -0.041, 0] });
  body.rotation.x = -0.22;
  g.add(body);
  g.add(mesh(roundedBox(0.028, 0.006, 0.034, 0.003), M.gunMetal(),
    { pos: [0, 0.002, 0.002], cast: false }));
  return g;
}

/* ------------------------------------------------------------------ */
/*  1. AR-4 Carbine (primary)                                          */
/* ------------------------------------------------------------------ */

export function buildRifle() {
  const g = new THREE.Group();
  g.name = 'rifle';

  const bodyMat = M.gunPolymer();
  const metal = M.gunMetal();

  /* ---- upper receiver ---- */
  const upper = mesh(roundedBox(0.036, 0.058, 0.29, 0.008), metal, { pos: [0, 0.052, -0.02] });
  g.add(upper);

  // Picatinny on top.
  addRail(g, 0.27, { y: 0.084, z: -0.02 });

  // Ejection port + charging handle.
  g.add(mesh(roundedBox(0.004, 0.024, 0.07, 0.002), M.gunMetal(), { pos: [0.019, 0.062, -0.06], cast: false }));
  const charging = mesh(roundedBox(0.012, 0.012, 0.05, 0.003), metal, { pos: [0.024, 0.062, 0.09], cast: false });
  g.add(charging);
  g.userData.chargingHandle = charging;

  /* ---- lower receiver + magwell ---- */
  const lower = mesh(roundedBox(0.034, 0.05, 0.13, 0.008), bodyMat, { pos: [0, 0.014, 0.018] });
  g.add(lower);
  g.add(mesh(roundedBox(0.031, 0.05, 0.055, 0.006), bodyMat, { pos: [0, -0.028, -0.012], cast: false }));

  // Magazine.
  const mag = magazine({ len: 0.225, w: 0.03, thick: 0.058, curve: 0.034 });
  mag.position.set(0, -0.05, -0.012);
  g.add(mag);
  g.userData.magazine = mag;

  // Trigger group.
  const gg = gripGroup({ height: 0.12, angle: -0.3 });
  gg.position.set(0, 0.008, 0.062);
  g.add(gg);
  g.userData.trigger = gg.userData.trigger;

  // Fire selector.
  g.add(mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.01, 8), metal,
    { pos: [0.019, 0.03, 0.055], rot: [0, 0, Math.PI / 2], cast: false }));

  /* ---- handguard ---- */
  const hg = mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.24, 12), M.gunPolymerTan(),
    { pos: [0, 0.052, -0.27], rot: [Math.PI / 2, 0, 0] });
  g.add(hg);
  // Heat vents.
  for (let i = 0; i < 6; i++) {
    for (const s of [-1, 1]) {
      g.add(mesh(new THREE.BoxGeometry(0.003, 0.012, 0.022), M.gunMetal(),
        { pos: [s * 0.0255, 0.052, -0.18 - i * 0.032], cast: false }));
    }
  }
  // Top rail continuation.
  addRail(g, 0.22, { y: 0.079, z: -0.27 });

  const fg = foregrip();
  fg.position.set(0, 0.03, -0.23);
  g.add(fg);
  g.userData.foregrip = fg;

  /* ---- barrel + gas system ---- */
  g.add(mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.14, 12), metal,
    { pos: [0, 0.052, -0.44], rot: [Math.PI / 2, 0, 0], cast: false }));
  // Gas block + tube.
  g.add(mesh(roundedBox(0.02, 0.026, 0.03, 0.004), metal, { pos: [0, 0.066, -0.36], cast: false }));
  g.add(mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.22, 8), metal,
    { pos: [0, 0.074, -0.28], rot: [Math.PI / 2, 0, 0], cast: false }));
  // Handguard clamp.
  g.add(mesh(new THREE.TorusGeometry(0.027, 0.0035, 6, 14), metal,
    { pos: [0, 0.052, -0.36], cast: false }));

  const muzzle = muzzleDevice(0.078, 0.0135, 3);
  muzzle.position.set(0, 0.052, -0.505);
  g.add(muzzle);
  g.userData.muzzle = new THREE.Vector3(0, 0.052, -0.55);

  /* ---- stock ---- */
  const st = stock({ len: 0.24 });
  st.position.set(0, 0.048, 0.12);
  g.add(st);
  // Buffer tube brace.
  g.add(mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.07, 10), M.gunRubber(),
    { pos: [0, 0.048, 0.3], rot: [Math.PI / 2, 0, 0], cast: false }));

  /* ---- sling swivel ---- */
  g.add(mesh(new THREE.TorusGeometry(0.008, 0.0022, 5, 10), metal,
    { pos: [0, 0.03, 0.29], rot: [Math.PI / 2, 0, 0], cast: false }));

  /* ---- optic ---- */
  const opt = optic({ len: 0.068, dia: 0.032 });
  opt.position.set(0, 0.086, -0.055);
  g.add(opt);
  g.userData.reticle = opt.userData.reticle;
  // Mount clamps.
  for (const z of [-0.085, -0.025]) {
    g.add(mesh(roundedBox(0.03, 0.022, 0.014, 0.004), metal, { pos: [0, 0.094, z], cast: false }));
  }

  /* ---- ejection port cover / dust cover detail ---- */
  g.add(mesh(roundedBox(0.004, 0.008, 0.09, 0.002), M.gunMetal(), { pos: [-0.019, 0.084, -0.05], cast: false }));

  return g;
}

/* ------------------------------------------------------------------ */
/*  2. P-9 Sidearm                                                     */
/* ------------------------------------------------------------------ */

export function buildPistol() {
  const g = new THREE.Group();
  g.name = 'pistol';

  const metal = M.gunMetal();
  const bodyMat = M.gunPolymer();

  /* ---- slide ---- */
  const slide = mesh(roundedBox(0.028, 0.038, 0.185, 0.007), metal, { pos: [0, 0.048, -0.018] });
  g.add(slide);
  // Slide serrations.
  for (let i = 0; i < 7; i++) {
    for (const s of [-1, 1]) {
      g.add(mesh(new THREE.BoxGeometry(0.003, 0.026, 0.005), M.gunMetal(),
        { pos: [s * 0.0145, 0.048, 0.038 + i * 0.008], cast: false }));
    }
  }
  // Front/rear sights.
  g.add(mesh(roundedBox(0.006, 0.008, 0.006, 0.001), metal, { pos: [0, 0.07, -0.098], cast: false }));
  g.add(mesh(new THREE.BoxGeometry(0.02, 0.008, 0.008), metal, { pos: [0, 0.07, 0.058], cast: false }));
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.005, 0.007, 0.006), metal, { pos: [s * 0.007, 0.074, 0.058], cast: false }));
  }
  // Ejection port.
  g.add(mesh(roundedBox(0.003, 0.016, 0.042, 0.0015), M.gunMetal(), { pos: [0.0145, 0.052, -0.006], cast: false }));

  /* ---- barrel / muzzle ---- */
  g.add(mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.03, 10), metal,
    { pos: [0, 0.048, -0.112], rot: [Math.PI / 2, 0, 0], cast: false }));
  g.userData.muzzle = new THREE.Vector3(0, 0.048, -0.125);

  /* ---- frame ---- */
  const frame = mesh(roundedBox(0.026, 0.03, 0.14, 0.006), bodyMat, { pos: [0, 0.014, 0.0] });
  g.add(frame);
  // Accessory rail.
  for (let i = 0; i < 5; i++) {
    g.add(mesh(new THREE.BoxGeometry(0.028, 0.005, 0.007), M.gunMetal(),
      { pos: [0, -0.004, -0.05 + i * 0.016], cast: false }));
  }
  // Trigger guard.
  const gg = gripGroup({ height: 0.115, angle: -0.28, mat: bodyMat });
  gg.position.set(0, 0.012, 0.03);
  g.add(gg);
  g.userData.trigger = gg.userData.trigger;

  /* ---- magazine in the grip ---- */
  const mag = mesh(roundedBox(0.022, 0.115, 0.032, 0.004), M.gunMetal(),
    { pos: [0, -0.045, 0.036] });
  mag.rotation.x = -0.28;
  g.add(mag);
  // Base plate.
  const bp = mesh(roundedBox(0.026, 0.007, 0.038, 0.003), M.gunPolymer(),
    { pos: [0, -0.102, 0.052] });
  bp.rotation.x = -0.28;
  g.add(bp);
  g.userData.magazine = mag;

  // Trigger shoe.
  g.add(mesh(roundedBox(0.018, 0.008, 0.03, 0.003), M.gunMetal(), { pos: [0, -0.008, 0.016], cast: false }));

  // Laser + accessory under the barrel.
  g.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 8), M.gunMetal(),
    { pos: [0, -0.012, -0.03], rot: [Math.PI / 2, 0, 0], cast: false }));
  g.add(mesh(new THREE.CircleGeometry(0.004, 8), M.ledRed(1.8),
    { pos: [0, -0.012, -0.046], cast: false }));

  return g;
}

/* ------------------------------------------------------------------ */
/*  3. SG-12 Breaching shotgun                                         */
/* ------------------------------------------------------------------ */

export function buildShotgun() {
  const g = new THREE.Group();
  g.name = 'shotgun';

  const metal = M.gunMetal();
  const bodyMat = M.gunPolymer();
  const woodMat = M.gunPolymerTan();

  /* ---- receiver ---- */
  const rec = mesh(roundedBox(0.04, 0.062, 0.2, 0.01), metal, { pos: [0, 0.048, -0.01] });
  g.add(rec);
  // Loading port.
  g.add(mesh(roundedBox(0.03, 0.034, 0.01, 0.003), M.gunMetal(), { pos: [0, 0.05, -0.105], cast: false }));
  // Ejection port.
  g.add(mesh(roundedBox(0.004, 0.026, 0.08, 0.002), M.gunMetal(), { pos: [0.021, 0.056, -0.01], cast: false }));

  /* ---- barrel + magazine tube ---- */
  g.add(mesh(new THREE.CylinderGeometry(0.0135, 0.0145, 0.42, 14), metal,
    { pos: [0, 0.062, -0.32], rot: [Math.PI / 2, 0, 0], cast: false }));

  const tube = mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.3, 12), metal,
    { pos: [0, 0.028, -0.26], rot: [Math.PI / 2, 0, 0], cast: false });
  g.add(tube);
  // Tube end cap.
  g.add(mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.026, 12), M.gunMetal(),
    { pos: [0, 0.028, -0.42], rot: [Math.PI / 2, 0, 0], cast: false }));

  const muzzle = muzzleDevice(0.07, 0.017, 2);
  muzzle.position.set(0, 0.062, -0.52);
  g.add(muzzle);
  g.userData.muzzle = new THREE.Vector3(0, 0.062, -0.56);

  // Heat shield over the barrel.
  for (let i = 0; i < 4; i++) {
    g.add(mesh(new THREE.TorusGeometry(0.019, 0.003, 6, 12), metal,
      { pos: [0, 0.062, -0.24 - i * 0.06], cast: false }));
  }
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.003, 0.008, 0.2), metal,
      { pos: [s * 0.019, 0.076, -0.33], cast: false }));
  }

  /* ---- shell carrier on the receiver ---- */
  for (let i = 0; i < 5; i++) {
    const shell = mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.058, 10), i < 4 ? M.gunMetal() : M.brass(),
      { pos: [0, 0.084, 0.028 - i * 0.021], rot: [Math.PI / 2, 0, 0], cast: false });
    g.add(shell);
  }

  /* ---- grip + trigger ---- */
  const gg = gripGroup({ height: 0.115, angle: -0.3, mat: woodMat });
  gg.position.set(0, 0.012, 0.06);
  g.add(gg);
  g.userData.trigger = gg.userData.trigger;

  /* ---- stock ---- */
  const st = new THREE.Group();
  // Comb + wrist in wood-look polymer.
  st.add(mesh(roundedBox(0.042, 0.05, 0.16, 0.012), woodMat, { pos: [0, 0.01, 0.09] }));
  st.add(mesh(roundedBox(0.046, 0.09, 0.13, 0.014), woodMat, { pos: [0, -0.012, 0.2] }));
  st.add(mesh(roundedBox(0.044, 0.1, 0.018, 0.006), M.gunRubber(), { pos: [0, -0.014, 0.268] }));
  // Vent rib.
  st.add(mesh(roundedBox(0.018, 0.012, 0.12, 0.004), woodMat, { pos: [0, 0.04, 0.19] }));
  st.position.set(0, 0.04, 0.09);
  g.add(st);

  // Cheek riser.
  g.add(mesh(roundedBox(0.036, 0.014, 0.11, 0.005), M.gunRubber(), { pos: [0, 0.076, 0.2], cast: false }));

  /* ---- ghost ring sight ---- */
  g.add(mesh(new THREE.TorusGeometry(0.008, 0.002, 5, 14), M.gunMetal(),
    { pos: [0, 0.086, 0.086], rot: [Math.PI / 2, 0, 0], cast: false }));
  const bead = mesh(new THREE.SphereGeometry(0.0022, 8, 6), M.ledCyan(1.6),
    { pos: [0, 0.086, 0.086], cast: false });
  g.add(bead);
  g.add(mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.012, 6), M.gunMetal(),
    { pos: [0, 0.08, -0.4], cast: false }));

  /* ---- shell loop on the trigger guard ---- */
  g.add(mesh(new THREE.TorusGeometry(0.009, 0.0018, 5, 12), M.gunMetal(),
    { pos: [0.02, -0.01, 0.03], cast: false }));

  /* ---- side saddle shells on the stock ---- */
  for (let i = 0; i < 4; i++) {
    g.add(mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.056, 10), i % 2 ? M.gunMetal() : M.brass(),
      { pos: [-0.03, 0.05 + i * 0.021, 0.19], rot: [Math.PI / 2, 0, 0], cast: false }));
  }

  g.userData.magazine = null;
  return g;
}

/* ------------------------------------------------------------------ */
/*  Dispatch                                                           */
/* ------------------------------------------------------------------ */

const BUILDERS = { rifle: buildRifle, pistol: buildPistol, shotgun: buildShotgun };

export function buildWeapon(id) {
  const fn = BUILDERS[id];
  if (!fn) throw new Error(`Unknown weapon id: ${id}`);
  return fn();
}

/**
 * Scale a loaded GLB so it fills roughly the same screen area as the
 * procedural models, and normalise it onto the -Z bore axis.
 */
export function normalizeGLTFWeapon(scene, targetLength = 0.62) {
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const len = Math.max(size.x, size.y, size.z) || 1;
  const s = targetLength / len;
  scene.scale.setScalar(s);

  const box2 = new THREE.Box3().setFromObject(scene);
  const c = box2.getCenter(new THREE.Vector3());
  scene.position.x -= c.x;
  scene.position.y -= c.y - 0.05;
  return scene;
}
