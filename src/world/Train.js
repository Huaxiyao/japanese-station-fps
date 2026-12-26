/**
 * Train — procedural Japanese commuter EMU + the arrival event state machine
 * (spec §21 / §22).
 *
 * Timeline:
 *   APPROACH  headlights appear in the tunnel, rising rumble
 *   ENTERING  train body slides into view at speed
 *   BRAKING   decel curve, brake-screech
 *   STOPPED   doors open, chime, Japanese announcement
 *   DWELL     doors stay open
 *   CLOSING   doors slide shut, chime
 *   DEPARTING accelerates out, tail lights
 *
 * All motion is driven by a single normalised progress value along a piecewise
 * distance curve so audio and visuals stay locked together.
 */
import * as THREE from 'three';
import * as M from './Materials.js';
import * as S from './Signage.js';
import { mesh, roundedBox, clamp, lerp, makeRNG, SURFACE } from '../core/Utils.js';
import { WORLD } from '../core/Config.js';

const PHASES = {
  IDLE: 'IDLE',
  APPROACH: 'APPROACH',
  ENTERING: 'ENTERING',
  BRAKING: 'BRAKING',
  STOPPED: 'STOPPED',
  DWELL: 'DWELL',
  CLOSING: 'CLOSING',
  DEPARTING: 'DEPARTING',
  GONE: 'GONE',
};

const Z_STOP = WORLD.track.z;

function easeIn(t) { return t * t; }
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

export class Train {
  constructor(scene, quality, lighting, colliders) {
    this.scene = scene;
    this.quality = quality;
    this.lighting = lighting;
    this.colliders = colliders;

    this.rng = makeRNG(0x7a1a);

    this.group = new THREE.Group();
    this.group.name = 'Train';
    scene.add(this.group);

    this.doors = [];
    this.wheels = [];
    this.headlights = [];
    this.taillights = [];
    this.headlightBeams = [];
    this.interiorLights = [];
    this.destBoard = null;

    this.phase = PHASES.IDLE;
    this.phaseT = 0;
    this.z = 0;
    this.speed = 0;
    this.doorT = 0;
    this.onEvent = null;

    this._build();
    this._buildCollision();
    this.setPhase(PHASES.IDLE);
  }

  /* ---------------------------------------------------------------- */
  /*  Geometry                                                         */
  /* ---------------------------------------------------------------- */

  _build() {
    const W = WORLD.carWidth, H = WORLD.carHeight, L = WORLD.carLength;
    const n = WORLD.trainCars;

    for (let c = 0; c < n; c++) {
      const car = new THREE.Group();
      car.position.z = -c * (L + 0.7);
      this.group.add(car);
      this._buildCar(car, L, W, H, c === 0, c === n - 1);
    }

    /*
     * The consist is ~460 meshes and is invisible for most of the session.
     * three.js skips invisible subtrees, so parking the whole group is what
     * actually removes it from the render; do that from the very start rather
     * than waiting for the first state change.
     */
    this.group.visible = false;
    this.group.traverse((o) => {
      if (o.isMesh) {
        // Car interior and window frames are enclosed; their shadows fall on
        // nothing the player can see and cost a full extra draw each.
        o.receiveShadow = false;
      }
    });

    this.carsTotal = n * L + (n - 1) * 0.7;
  }

  _buildCar(car, L, W, H, isLead, isTail) {
    const bodyMat = M.trainBody();
    const halfL = L / 2;

    /* ---- main shell: rounded slab ---- */
    car.add(mesh(roundedBox(W, H * 0.82, L, 0.14, 3), bodyMat, { pos: [0, H * 0.52, 0] }));

    // Roof cap.
    car.add(mesh(roundedBox(W * 0.92, 0.28, L - 0.3, 0.14, 3), M.plasticWhite(),
      { pos: [0, H - 0.16, 0] }));

    // Skirt.
    car.add(mesh(roundedBox(W * 0.94, 0.42, L - 0.6, 0.05), M.gunmetal(),
      { pos: [0, 0.34, 0] }));

    /* ---- livery bands ---- */
    for (const s of [-1, 1]) {
      car.add(mesh(new THREE.BoxGeometry(0.02, 0.2, L - 0.4),
        s > 0 ? M.trainStripe() : M.trainStripeAlt(),
        { pos: [s * (W / 2 + 0.005), 1.42, 0], cast: false }));
      car.add(mesh(new THREE.BoxGeometry(0.02, 0.09, L - 0.4), M.gunmetal(),
        { pos: [s * (W / 2 + 0.005), 1.24, 0], cast: false }));
    }

    /* ---- windows ---- */
    const winCount = 7;
    const winGeo = roundedBox(0.05, 0.86, 1.28, 0.03);
    const winMat = new THREE.MeshPhysicalMaterial({
      color: 0x1c2a36, roughness: 0.05, metalness: 0.1,
      transparent: true, opacity: 0.62,
      envMapIntensity: 2.4, side: THREE.DoubleSide, depthWrite: false,
    });
    for (let i = 0; i < winCount; i++) {
      const z = -halfL + 1.9 + i * ((L - 3.8) / (winCount - 1));
      for (const s of [-1, 1]) {
        car.add(mesh(winGeo, winMat, { pos: [s * (W / 2 + 0.002), 2.16, z], cast: false, receive: false }));
        car.add(mesh(roundedBox(0.03, 0.98, 1.4, 0.03), M.gunmetal(),
          { pos: [s * (W / 2 - 0.01), 2.16, z], cast: false }));
      }
    }

    /* ---- lit interior so the car reads as occupied space ---- */
    const innerLight = mesh(new THREE.BoxGeometry(W * 0.7, 0.05, L - 2.4), M.ledWarm(1.2),
      { pos: [0, H - 0.42, 0], cast: false, receive: false });
    car.add(innerLight);
    this.interiorLights.push(innerLight);
    this.lighting?.registerFixture({
      position: new THREE.Vector3(0, H - 0.5, 0),
      color: 0xffd39a, intensity: 6, distance: 9,
    });

    const seatMat = M.fabric(0x2f4a6b);
    for (const s of [-1, 1]) {
      car.add(mesh(roundedBox(0.42, 0.5, L - 3.2, 0.06), seatMat,
        { pos: [s * (W / 2 - 0.36), 1.6, 0], cast: false, receive: false }));
    }
    // Grab poles.
    for (let i = 0; i < 4; i++) {
      const z = -halfL + 2.6 + i * ((L - 5.2) / 3);
      for (const s of [-1, 1]) {
        car.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, H - 0.9, 8), M.chrome(),
          { pos: [s * (W / 2 - 0.55), (H - 0.9) / 2 + 0.85, z], cast: false }));
      }
    }

    /* ---- doors (4 per side) ---- */
    const doorZ = [-halfL + 3.2, -halfL + 8.0, halfL - 8.0, halfL - 3.2];
    for (const s of [-1, 1]) {
      for (const dz of doorZ) {
        const doorGroup = new THREE.Group();
        doorGroup.add(mesh(roundedBox(0.05, 2.05, 1.5, 0.03), M.gunmetal(),
          { pos: [0, 1.28, 0], cast: false }));

        const leaves = [];
        for (const ls of [-1, 1]) {
          const leaf = new THREE.Group();
          leaf.add(mesh(new THREE.BoxGeometry(0.045, 0.82, 0.66), M.plasticWhite(),
            { pos: [0, 1.78, 0], cast: false }));
          leaf.add(mesh(new THREE.PlaneGeometry(0.6, 0.72), winMat,
            { pos: [ls * 0.026, 1.78, 0], rot: [0, ls > 0 ? Math.PI / 2 : -Math.PI / 2, 0], cast: false, receive: false }));
          leaf.add(mesh(roundedBox(0.05, 1.18, 0.66, 0.02), M.plasticWhite(),
            { pos: [0, 0.88, 0], cast: false }));
          leaf.add(mesh(new THREE.BoxGeometry(0.055, 0.09, 0.66),
            s > 0 ? M.trainStripe() : M.trainStripeAlt(),
            { pos: [0, 1.5, 0], cast: false }));

          leaf.position.set(ls * 0.33, 0, 0);
          doorGroup.add(leaf);
          leaves.push({ obj: leaf, dir: ls });
        }

        const lamp = mesh(new THREE.BoxGeometry(0.06, 0.06, 0.7), M.ledCyan(1.2),
          { pos: [0, 2.36, 0], cast: false });
        doorGroup.add(lamp);

        doorGroup.position.set(s * (W / 2 + 0.03), 0, dz);
        car.add(doorGroup);
        this.doors.push({ group: doorGroup, leaves, lamp, open: 0, x: doorGroup.position.x, z: dz, side: s });
      }
    }

    /* ---- bogies + wheels ---- */
    for (const bz of [-halfL + 3.4, halfL - 3.4]) {
      const bogie = new THREE.Group();
      bogie.add(mesh(roundedBox(1.9, 0.42, 2.5, 0.06), M.gunmetal(), { pos: [0, 0.52, 0] }));
      for (const ws of [-1, 1]) {
        for (const wz of [-0.85, 0.85]) {
          const wheel = mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.11, 16), M.gunmetal(),
            { pos: [ws * 0.72, 0.42, wz], rot: [0, 0, Math.PI / 2] });
          bogie.add(wheel);
          this.wheels.push(wheel);
          bogie.add(mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.03, 16), M.railSteel(),
            { pos: [ws * 0.78, 0.42, wz], rot: [0, 0, Math.PI / 2], cast: false }));
        }
      }
      bogie.position.z = bz;
      car.add(bogie);
    }

    /* ---- headlights + tail lights ---- */
    if (isLead) {
      const front = -halfL - 0.02;
      for (const s of [-1, 1]) {
        car.add(mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.16, 14), M.gunmetal(),
          { pos: [s * 0.78, 0.98, front], rot: [Math.PI / 2, 0, 0] }));

        const lens = mesh(new THREE.CircleGeometry(0.165, 14), M.ledWhite(2.4),
          { pos: [s * 0.78, 0.98, front - 0.09], rot: [0, Math.PI, 0], cast: false, receive: false });
        car.add(lens);
        this.headlights.push(lens);

        const pl = new THREE.PointLight(0xdfeaff, 0, 26, 2.0);
        pl.position.set(s * 0.78, 1.0, front - 0.4);
        car.add(pl);
        this.headlights.push(pl);

        const beam = mesh(new THREE.ConeGeometry(1.5, 17, 14, 1, true),
          new THREE.MeshBasicMaterial({
            color: 0xa8c8ff, transparent: true, opacity: 0.05,
            blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }), { pos: [s * 0.78, 1.0, front - 8.6], rot: [-Math.PI / 2, 0, 0], cast: false, receive: false });
        beam.userData.collide = false;
        beam.renderOrder = 2;
        car.add(beam);
        this.headlightBeams.push(beam);

        car.add(mesh(new THREE.CircleGeometry(0.075, 12), M.ledRed(1.6),
          { pos: [s * 1.06, 1.28, front - 0.09], rot: [0, Math.PI, 0], cast: false }));
      }

      // Cab windscreen + destination board.
      car.add(mesh(new THREE.BoxGeometry(W * 0.82, 0.72, 0.06), winMat,
        { pos: [0, 2.5, front + 0.04], cast: false, receive: false }));

      this.destBoard = new S.LEDBoard({ width: 512, height: 192, mode: 'destination' });
      this.destBoard.setTrainInfo('京成空港', 5731);
      car.add(mesh(roundedBox(1.24, 0.52, 0.05, 0.02), M.gunmetal(), { pos: [0, 2.94, front + 0.01] }));
      car.add(mesh(new THREE.PlaneGeometry(1.15, 0.43), this.destBoard.material,
        { pos: [0, 2.94, front - 0.02], rot: [0, Math.PI, 0], cast: false }));

      car.add(mesh(roundedBox(0.9, 0.55, 0.3, 0.06), M.gunmetal(), { pos: [0, 0.62, front - 0.08] }));
    }

    if (isTail) {
      const back = halfL + 0.02;
      for (const s of [-1, 1]) {
        const lens = mesh(new THREE.CircleGeometry(0.13, 12), M.ledRed(1.8),
          { pos: [s * 0.82, 1.05, back + 0.06], cast: false, receive: false });
        car.add(lens);
        this.taillights.push(lens);
      }
      car.add(mesh(roundedBox(0.9, 0.55, 0.3, 0.06), M.gunmetal(), { pos: [0, 0.62, back + 0.08] }));
    }

    /* ---- underfloor equipment ---- */
    for (let i = 0; i < 3; i++) {
      car.add(mesh(roundedBox(W * 0.6, 0.32, 1.5, 0.05), M.gunmetal(),
        { pos: [0, 0.4, -halfL + 4 + i * ((L - 8) / 2)] }));
    }

    /* ---- car number decal ---- */
    const numTex = S.finish(S.makeCanvas(128, 64));
    const nc = numTex.image.getContext('2d');
    nc.fillStyle = '#0f1216'; nc.fillRect(0, 0, 128, 64);
    nc.fillStyle = '#c8d2dc';
    nc.font = `700 26px ${S.MONO}`;
    nc.textAlign = 'center'; nc.textBaseline = 'middle';
    nc.fillText(`モハ${100 + Math.floor(this.rng() * 800)}`, 64, 32);
    numTex.needsUpdate = true;
    const numMat = new THREE.MeshStandardMaterial({ map: numTex, roughness: 0.5, metalness: 0.1 });
    for (const s of [-1, 1]) {
      car.add(mesh(new THREE.PlaneGeometry(0.52, 0.26), numMat,
        { pos: [s * (W / 2 + 0.008), 1.02, -halfL + 2.2], cast: false }));
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Collision — the train is a moving wall                            */
  /* ---------------------------------------------------------------- */

  _buildCollision() {
    this.collisionBoxes = [];
    const W = WORLD.carWidth, L = WORLD.carLength;
    for (let c = 0; c < WORLD.trainCars; c++) {
      this.collisionBoxes.push({
        min: new THREE.Vector3(-W / 2, 0, -c * (L + 0.7) - L / 2),
        max: new THREE.Vector3(W / 2, WORLD.carHeight, -c * (L + 0.7) + L / 2),
        surface: SURFACE.METAL,
        train: true,
      });
    }
  }

  /** World-space AABBs for the consist at its current position. */
  getCollisionBoxes(out = []) {
    out.length = 0;
    const zBase = this.group.position.z + this.z;
    for (const b of this.collisionBoxes) {
      out.push({
        min: new THREE.Vector3(this.group.position.x + b.min.x, b.min.y, zBase + b.min.z),
        max: new THREE.Vector3(this.group.position.x + b.max.x, b.max.y, zBase + b.max.z),
        surface: b.surface,
        train: true,
      });
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /*  State machine                                                    */
  /* ---------------------------------------------------------------- */

  setPhase(p) {
    const prev = this.phase;
    this.phase = p;
    this.phaseT = 0;
    if (this.onEvent) this.onEvent(p, prev);
  }

  trigger() {
    if (this.phase === PHASES.IDLE || this.phase === PHASES.GONE) {
      this.setPhase(PHASES.APPROACH);
      if (this.destBoard) this.destBoard.setTrainInfo('京成空港', 4000 + Math.floor(Math.random() * 4000));
      return true;
    }
    return false;
  }

  update(dt, station) {
    this.phaseT += dt;
    const T = this.phaseT;

    switch (this.phase) {
      case PHASES.IDLE:
        this.z = 999;
        this.speed = 0;
        break;

      case PHASES.APPROACH: {
        const t = clamp(T / 6.5, 0, 1);
        this.z = lerp(120, 62, easeIn(t));
        this.speed = 22 + t * 12;
        if (T >= 6.5) this.setPhase(PHASES.ENTERING);
        break;
      }

      case PHASES.ENTERING: {
        const t = clamp(T / 3.4, 0, 1);
        this.z = lerp(62, 26, t);
        this.speed = lerp(34, 16, t);
        if (T >= 3.4) this.setPhase(PHASES.BRAKING);
        break;
      }

      case PHASES.BRAKING: {
        const t = clamp(T / 3.2, 0, 1);
        const z0 = 26, z1 = 0;
        this.z = z0 + (z1 - z0) * easeOutCubic(t);
        this.speed = 16 * (1 - t) * (1 - t * 0.3);
        if (T >= 3.2) {
          this.z = 0;
          this.speed = 0;
          this.setPhase(PHASES.STOPPED);
          station?.setPlatformDoors(0);
        }
        break;
      }

      case PHASES.STOPPED: {
        this.z = 0;
        this.speed = 0;
        this.doorT = clamp(T / 1.4, 0, 1);
        station?.setPlatformDoors(this.doorT);
        if (T >= 1.4) this.setPhase(PHASES.DWELL);
        break;
      }

      case PHASES.DWELL: {
        this.doorT = 1;
        station?.setPlatformDoors(1);
        if (T >= 7.0) this.setPhase(PHASES.CLOSING);
        break;
      }

      case PHASES.CLOSING: {
        this.doorT = 1 - clamp(T / 1.6, 0, 1);
        station?.setPlatformDoors(this.doorT);
        if (T >= 1.6) this.setPhase(PHASES.DEPARTING);
        break;
      }

      case PHASES.DEPARTING: {
        const t = clamp(T / 5.0, 0, 1);
        this.z = lerp(0, -120, easeIn(t) * 0.9 + t * 0.1);
        this.speed = 26 * Math.pow(t, 0.6);
        if (T >= 5.0) this.setPhase(PHASES.GONE);
        break;
      }

      case PHASES.GONE:
        this.z = -999;
        this.speed = 0;
        break;
    }

    this._applyTransform(dt);
  }

  _applyTransform(dt) {
    this.group.position.z = Z_STOP + this.z;
    this.group.visible = this.phase !== PHASES.GONE && this.phase !== PHASES.IDLE;

    // Headlights only face forward while approaching.
    const forward = this.phase === PHASES.APPROACH || this.phase === PHASES.ENTERING || this.phase === PHASES.BRAKING;
    for (const l of this.headlights) {
      if (l.isLight) l.intensity = forward ? 14 : 0;
    }
    for (const b of this.headlightBeams) {
      b.material.opacity = forward ? 0.055 : 0;
      b.visible = forward;
    }

    // Brake lights while decelerating and stopped.
    const braking = this.phase === PHASES.BRAKING || this.phase === PHASES.STOPPED || this.phase === PHASES.DWELL;
    for (const l of this.taillights) {
      l.material = braking ? M.ledRed(2.2) : M.ledRed(1.0);
    }

    // Doors.
    for (const d of this.doors) {
      d.open = this.doorT;
      for (const l of d.leaves) l.obj.position.x = l.dir * (0.33 + this.doorT * 0.62);
      d.lamp.material = this.doorT > 0.05 ? M.ledCyan(1.8) : M.ledRed(1.4);
    }

    // Wheel spin from travelled distance.
    if (this.wheels.length) {
      const spin = (this.speed * dt) / 0.42;
      for (const w of this.wheels) w.rotation.x -= spin;
    }

    if (this.destBoard) this.destBoard.update(dt);
  }

  /** 0 = far away, 1 = at the platform. Drives spatial audio gain. */
  get proximity() {
    if (this.phase === PHASES.IDLE || this.phase === PHASES.GONE) return 0;
    return clamp(1 - Math.abs(this.z) / 80, 0, 1);
  }

  get isDocked() {
    return this.phase === PHASES.STOPPED || this.phase === PHASES.DWELL || this.phase === PHASES.CLOSING;
  }
}

export { PHASES };
