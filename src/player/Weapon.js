/**
 * Weapon — viewmodel control, firing, recoil, reload, weapon switching.
 *
 * The viewmodel is parented to the camera (camera space, spec §25) and
 * animated procedurally: idle breathing, walk bob, sprint sway, fire recoil,
 * a full staged reload, and a lower/raise transition on weapon switch.
 *
 * Real GLB models are used when present; the procedural models are the
 * fallback and define the reference scale.
 */
import * as THREE from 'three';
import { WEAPONS } from '../core/Config.js';
import { buildWeapon, normalizeGLTFWeapon } from '../world/WeaponModels.js';
import { clamp, lerp, damp, rand, randSigned, TAU } from '../core/Utils.js';
import { prepareLoadedModel } from '../core/Utils.js';

const _wp = new THREE.Vector3();
const _wq = new THREE.Quaternion();
const _ws = new THREE.Vector3(1, 1, 1);
const _dir = new THREE.Vector3();

export class Weapon {
  /**
   * @param {THREE.Camera} camera
   * @param {object} deps { particles, rig, audio, colliders, world, gltf }
   */
  constructor(camera, deps) {
    this.camera = camera;
    this.deps = deps;

    this.rig = camera;                       // viewmodel mount point
    this.viewRoot = new THREE.Group();
    this.viewRoot.name = 'WeaponView';
    camera.add(this.viewRoot);

    this.slots = [0, 1, 2];
    this.current = 0;
    this.models = [];
    this.state = [];         // per-slot runtime state

    for (const id of this.slots) {
      const def = WEAPONS[id];
      const model = this._buildModel(def);
      model.visible = false;
      this.viewRoot.add(model);
      this.models[id] = model;

      /*
       * The viewmodel sits inside the camera, ~0.5 m from the near plane.
       * With shadow casting on it produced a huge, constantly-moving shadow
       * across the world (and cost a second draw of ~146 meshes). It must
       * never cast, and a GLB is batched as a unit so there is nothing to
       * gain from merging it either.
       */
      model.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
          o.frustumCulled = false;   // it is always on screen
          o.userData.noBatch = true;
        }
      });

      // Record the rest pose now so the reload choreography has a stable
      // reference instead of lazily capturing a possibly-animated value.
      const mag = model.userData.magazine;
      if (mag) mag.userData.restY = mag.position.y;
      const ch = model.userData.chargingHandle;
      if (ch) ch.userData.restZ = ch.position.z;

      this.state[id] = {
        mag: def.magSize,
        reserve: def.reserveStart,
        reloading: false,
        reloadT: 0,
        reloadDuration: 0,
        cooldown: 0,
        adsT: 0,
        switching: 0,
        lastFire: -99,
        heat: 0,
      };
    }

    // Animation clocks.
    this.time = 0;
    this.idlePhase = 0;
    this.bobPhase = 0;
    this.recoilAnim = 0;      // spring for the viewmodel kick
    this.recoilAnimVel = 0;
    this.reloadAnim = 0;
    this.triggerHeld = false;
    this.needTriggerRelease = false;

    this.firingThisFrame = false;

    this.onFire = null;
    this.onReloadStart = null;
    this.onReloadEnd = null;
    this.onAmmoChange = null;
    this.onSwitch = null;
    this.onDryFire = null;

    this._setVisible(0);
  }

  /* ---------------------------------------------------------------- */
  /*  Model construction                                               */
  /* ---------------------------------------------------------------- */

  _buildModel(def) {
    const gltf = this.deps.gltf && this.deps.gltf[def.id];
    if (gltf) {
      const scene = gltf.clone(true);
      prepareLoadedModel(scene, { cast: false, receive: false });
      normalizeGLTFWeapon(scene, 0.62);
      const wrap = new THREE.Group();
      wrap.add(scene);
      this._attachMuzzleNode(wrap, def);
      return wrap;
    }
    const model = buildWeapon(def.id);
    this._attachMuzzleNode(model, def);
    return model;
  }

  _attachMuzzleNode(model, def) {
    // A dedicated empty marks the bore exit for particles/tracers/decals.
    const mz = model.userData.muzzle || new THREE.Vector3(0, 0.05, -0.5);
    const node = new THREE.Object3D();
    node.name = 'MuzzlePoint';
    node.position.copy(mz);
    model.add(node);
    model.userData.muzzleNode = node;
  }

  /* ---------------------------------------------------------------- */
  /*  Queries                                                          */
  /* ---------------------------------------------------------------- */

  get def() { return WEAPONS[this.current]; }
  get st() { return this.state[this.current]; }
  get model() { return this.models[this.current]; }

  getWorldMuzzle(out = new THREE.Vector3()) {
    const node = this.model?.userData.muzzleNode;
    if (!node) return out.set(0, 0, 0);
    node.getWorldPosition(out);
    return out;
  }

  /* ---------------------------------------------------------------- */
  /*  Firing                                                           */
  /* ---------------------------------------------------------------- */

  /**
   * @returns {boolean} true if a shot was actually fired this frame
   */
  tryFire(timeSec, { trigger = false, ads = 0, moving = 0, grounded = true } = {}) {
    this.firingThisFrame = false;
    const def = this.def;
    const st = this.st;

    if (st.switching > 0) return false;
    if (st.reloading) return false;
    if (st.cooldown > 0) return false;

    // Semi-auto requires a fresh click.
    if (!def.auto && (this.needTriggerRelease || !trigger)) return false;
    if (def.auto && !trigger) { this.needTriggerRelease = false; return false; }
    if (!def.auto) this.needTriggerRelease = true;

    if (st.mag <= 0) {
      this.onDryFire?.();
      st.cooldown = 0.22;
      return false;
    }

    st.mag--;
    st.cooldown = 60 / def.rpm;
    st.lastFire = timeSec;
    st.heat = Math.min(1, st.heat + 0.16);
    this.firingThisFrame = true;

    /* --- recoil --- */
    const rc = def.recoil;
    const moveMul = 1 + moving * 0.42;
    this.deps.rig.addRecoil(rc.pitch * moveMul, rc.yaw * randSigned() * moveMul);
    this.deps.rig.addShake(rc.shake * 0.34);
    this.recoilAnimVel += rc.kick * 62 * (1 - ads * 0.35);
    this.recoilAnimVel += randSigned() * rc.kick * 9;

    /* --- effects --- */
    const muzzleWorld = this.getWorldMuzzle(_wp);
    this.deps.particles.muzzleFlash(muzzleWorld, def.muzzleScale);

    // Eject the casing to the right of the receiver.
    if (def.id !== 'shotgun') {
      _dir.set(1, 0.35, 0.1).applyQuaternion(this.camera.quaternion).normalize();
      const ejectPos = this.model.userData.muzzleNode.getWorldPosition(new THREE.Vector3());
      ejectPos.addScaledVector(_dir, 0.16).add(new THREE.Vector3(0, -0.02, 0));
      this.deps.particles.ejectShell(ejectPos, _dir, def.shellSize / 0.028);
    }

    this.deps.audio?.playWeaponFire(def.id, _dir);
    this.onFire?.(def);
    this.onAmmoChange?.(st.mag, st.reserve);

    return true;
  }

  startReload() {
    const def = this.def;
    const st = this.st;
    if (st.reloading || st.switching > 0) return false;
    if (st.mag >= def.magSize) return false;
    if (st.reserve <= 0) return false;

    st.reloading = true;
    st.reloadT = 0;
    st.reloadDuration = (st.mag > 0 ? def.reloadTime : def.reloadEmptyTime) * 1.0;
    this.reloadAnim = 0;
    this.onReloadStart?.(def);
    this.deps.audio?.playReload(def.id, st.mag > 0);
    return true;
  }

  _finishReload() {
    const def = this.def;
    const st = this.st;
    const need = def.magSize - st.mag;
    const take = Math.min(need, st.reserve);
    st.mag += take;
    st.reserve -= take;
    st.reloading = false;
    this.onReloadEnd?.(def);
    this.onAmmoChange?.(st.mag, st.reserve);
  }

  switchTo(slot) {
    if (slot === this.current) return false;
    if (!this.slots.includes(slot)) return false;
    const prev = this.current;
    const st = this.state[prev];
    if (st.switching > 0) return false;

    this._setVisible(prev, false);
    this.current = slot;
    this.state[slot].switching = 1;      // counts down from 1
    this._setVisible(slot, true);
    this.onSwitch?.(WEAPONS[slot], WEAPONS[prev]);
    this.deps.audio?.playWeaponSwitch();
    return true;
  }

  cycleWeapon(dir = 1) {
    const i = this.slots.indexOf(this.current);
    const n = (i + dir + this.slots.length) % this.slots.length;
    return this.switchTo(this.slots[n]);
  }

  _setVisible(slot, on) {
    const m = this.models[slot];
    if (m) m.visible = on;
  }

  addAmmo(slot, n) {
    const st = this.state[slot];
    const def = WEAPONS[slot];
    st.reserve = Math.min(def.reserveMax, st.reserve + n);
    if (slot === this.current) this.onAmmoChange?.(st.mag, st.reserve);
  }

  refillAll() {
    for (const id of this.slots) {
      const def = WEAPONS[id];
      const st = this.state[id];
      st.mag = def.magSize;
      st.reserve = def.reserveMax;
    }
    const st = this.st;
    this.onAmmoChange?.(st.mag, st.reserve);
  }

  /* ---------------------------------------------------------------- */
  /*  Per-frame                                                        */
  /* ---------------------------------------------------------------- */

  update(dt, { adsHeld = false, moveSpeed = 0, maxSpeed = 7, grounded = true, firing = false, sprinting = false } = {}) {
    this.time += dt;
    const def = this.def;
    const st = this.st;

    /* ---- timers ---- */
    if (st.cooldown > 0) st.cooldown -= dt;
    if (st.switching > 0) {
      st.switching -= dt * 3.2;
      if (st.switching <= 0) st.switching = 0;
    }
    st.heat = Math.max(0, st.heat - dt * 1.6);

    /* ---- reload ---- */
    if (st.reloading) {
      st.reloadT += dt;
      this.reloadAnim = Math.min(1, st.reloadT / st.reloadDuration);
      if (st.reloadT >= st.reloadDuration) {
        this._finishReload();
        this.reloadAnim = 0;
      }
    } else if (this.reloadAnim > 0) {
      this.reloadAnim = Math.max(0, this.reloadAnim - dt * 4);
    }

    /* ---- ADS blend ---- */
    st.adsT = damp(st.adsT, adsHeld && !sprinting ? 1 : 0, 1 / Math.max(0.02, def.adsTime), dt);
    this.deps.rig.setBaseFov(lerp(76, def.adsFov, st.adsT));

    /* ---- recoil spring for the viewmodel ---- */
    this.recoilAnimVel += (-260 * this.recoilAnim - 26 * this.recoilAnimVel) * dt;
    this.recoilAnim += this.recoilAnimVel * dt;

    /* ---- pose ---- */
    this._pose(dt, { moveSpeed, maxSpeed, grounded, sprinting, adsT: st.adsT, def, st });
  }

  _pose(dt, { moveSpeed, maxSpeed, grounded, sprinting, adsT, def, st }) {
    const model = this.model;
    if (!model) return;

    // Base position: hip or ADS.
    const base = new THREE.Vector3(
      lerp(def.viewPos.x, def.viewPosAds.x, adsT),
      lerp(def.viewPos.y, def.viewPosAds.y, adsT),
      lerp(def.viewPos.z, def.viewPosAds.z, adsT)
    );
    const rot = new THREE.Vector3(
      lerp(def.hipRot.x, def.adsRot.x, adsT),
      lerp(def.hipRot.y, def.adsRot.y, adsT),
      lerp(def.hipRot.z, def.adsRot.z, adsT)
    );

    const offs = this.deps.rig.getWeaponOffset();
    const adsScale = 1 - adsT * 0.82;

    /* ---- idle breathing ---- */
    this.idlePhase += dt * (1.15 + (sprinting ? 0.9 : 0));
    const breathe = sprinting ? 0.0016 : 0.0034;
    base.y += Math.sin(this.idlePhase) * breathe;
    base.x += Math.sin(this.idlePhase * 0.63 + 1.1) * breathe * 0.8;

    /* ---- walk bob ---- */
    const speedRatio = clamp(moveSpeed / maxSpeed, 0, 1);
    if (grounded && moveSpeed > 0.4) this.bobPhase += dt * (sprinting ? 11.5 : 7.4);
    else this.bobPhase += dt * 1.4;

    const bobAmp = speedRatio * (sprinting ? 1.0 : 0.55) * adsScale;
    base.x += Math.sin(this.bobPhase) * 0.019 * bobAmp;
    base.y += Math.abs(Math.sin(this.bobPhase)) * -0.013 * bobAmp;
    rot.z += Math.sin(this.bobPhase) * 0.03 * bobAmp;
    rot.y += Math.sin(this.bobPhase * 0.5) * 0.012 * bobAmp;

    /* ---- look sway (weapon lags the camera) ---- */
    base.x += offs.swayX * adsScale;
    base.y += offs.swayY * adsScale;
    rot.y += offs.swayX * 1.6;
    rot.x += offs.swayY * 1.2;

    /* ---- sprint pose: canted, lowered, pushed inward ---- */
    if (sprinting) {
      const s = 1 - adsT;
      base.y -= 0.035 * s;
      base.x -= 0.035 * s;
      base.z += 0.03 * s;
      rot.z += 0.34 * s;
      rot.x += 0.13 * s;
      rot.y += 0.28 * s;
    }

    /* ---- fire recoil ---- */
    const r = this.recoilAnim;
    base.z += r;
    base.y += r * 0.12;
    rot.x -= r * 3.4;
    rot.z += r * 0.5;

    /* ---- reload choreography ---- */
    if (this.reloadAnim > 0) {
      const t = this.reloadAnim;
      // Down → magazine swap → up.
      const down = Math.sin(clamp(t / 0.45, 0, 1) * Math.PI * 0.5);
      const up = Math.sin(clamp((t - 0.62) / 0.38, 0, 1) * Math.PI * 0.5);
      const amount = down - up * 0.0;

      base.y -= 0.075 * amount;
      base.x -= 0.028 * amount;
      base.z += 0.035 * amount;
      rot.x += 0.42 * amount;
      rot.y += 0.26 * amount;
      rot.z += 0.34 * amount;

      // Magazine drops out around 40%.
      const magPhase = clamp((t - 0.3) / 0.28, 0, 1);
      const mag = model.userData.magazine;
      if (mag) {
        if (t > 0.3 && t < 0.58) {
          mag.visible = false;
        } else {
          mag.visible = true;
          // New magazine comes up from below.
          if (t >= 0.58) {
            const k = clamp((t - 0.58) / 0.22, 0, 1);
            mag.position.y = (mag.userData.restY ?? mag.position.y) - (1 - k) * 0.18;
            mag.visible = k < 0.98;
          }
        }
      }
      // Charging handle on the rifle.
      const ch = model.userData.chargingHandle;
      if (ch) {
        if (t > 0.78) {
          const k = clamp((t - 0.78) / 0.14, 0, 1);
          ch.position.z = (ch.userData.restZ ?? ch.position.z) + Math.sin(k * Math.PI) * 0.045;
        } else if (ch.userData.restZ === undefined) {
          ch.userData.restZ = ch.position.z;
        }
      }
    } else {
      const mag = model.userData.magazine;
      if (mag) {
        mag.visible = true;
        if (mag.userData.restY === undefined) mag.userData.restY = mag.position.y;
        mag.position.y = mag.userData.restY;
      }
      const ch = model.userData.chargingHandle;
      if (ch && ch.userData.restZ !== undefined) ch.position.z = ch.userData.restZ;
    }

    /* ---- weapon-switch transition ---- */
    if (st.switching > 0) {
      const s = st.switching;                 // 1 → 0
      const k = 1 - s;                        // 0 → 1
      const raise = Math.sin(clamp(k, 0, 1) * Math.PI * 0.5);
      base.y -= 0.22 * (1 - raise);
      base.z += 0.09 * (1 - raise);
      rot.x += 0.5 * (1 - raise);
    }

    /* ---- shake jitter ---- */
    const sh = offs.shake;
    if (sh > 0.001) {
      base.x += randSigned() * 0.006 * sh;
      base.y += randSigned() * 0.006 * sh;
      rot.z += randSigned() * 0.02 * sh;
    }

    model.position.copy(base);
    model.rotation.set(rot.x, rot.y, rot.z);
  }

  /* ---------------------------------------------------------------- */

  reset() {
    this.refillAll();
    for (const id of this.slots) {
      const st = this.state[id];
      st.reloading = false;
      st.reloadT = 0;
      st.cooldown = 0;
      st.switching = 0;
      st.adsT = 0;
      st.heat = 0;
    }
    this.current = 0;
    this.reloadAnim = 0;
    this.recoilAnim = 0;
    this.recoilAnimVel = 0;
    this.needTriggerRelease = false;
    this._setVisible(0, true);
  }
}
