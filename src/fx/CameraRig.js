const _origin = new THREE.Vector3();

/**
 * CameraRig — recoil, camera shake, weapon sway/bob, slow motion, landing dip.
 *
 * The rig owns a stack of additive offsets applied on top of the player's
 * look direction and eye position each frame, so gameplay code never has to
 * fight over camera.rotation or camera.position.
 */
import * as THREE from 'three';
import { clamp, damp, lerp, rand, randSigned, TAU } from '../core/Utils.js';
import { GAME } from '../core/Config.js';

export class CameraRig {
  constructor(camera) {
    this.camera = camera;

    // Persistent look offsets owned by gameplay (recoil recovery target).
    this.recoilPitch = 0;
    this.recoilYaw = 0;

    // Visual-only recoil spring.
    this.visPitch = 0;
    this.visYaw = 0;
    this.visVelP = 0;
    this.visVelY = 0;

    // Shake accumulator (rotation + position).
    this.shake = 0;
    this.shakeDecay = 5.5;
    this.shakeRot = new THREE.Vector2();
    this.shakePos = new THREE.Vector3();

    // Weapon view offsets.
    this.bobPhase = 0;
    this.bobAmp = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.kickBack = 0;
    this.kickRot = 0;

    // Landing dip.
    this.dip = 0;
    this.dipVel = 0;

    // Time dilation.
    this.timeScale = 1;
    this._slowUntil = 0;
    this._slowTime = 0;

    this._baseFov = camera.fov;
    this._targetFov = camera.fov;
  }

  /* ------------------------- recoil ------------------------- */

  /**
   * @param {number} pitch  upward kick in radians
   * @param {number} yaw    lateral kick in radians
   */
  addRecoil(pitch, yaw) {
    this.recoilPitch += pitch;
    this.recoilYaw += yaw;
    this.visVelP += pitch * 26;
    this.visVelY += yaw * 22;
  }

  /** Called after the player recovers their aim, so the pattern converges. */
  applyRecovery(recovery, dt) {
    this.recoilPitch = damp(this.recoilPitch, 0, recovery, dt);
    this.recoilYaw = damp(this.recoilYaw, 0, recovery, dt);
  }

  /* ------------------------- shake ------------------------- */

  addShake(amount) {
    this.shake = Math.min(1.4, this.shake + amount);
  }

  /* ------------------------- slow motion ------------------------- */

  triggerSlowmo(duration = GAME.timeScaleKillshotTime, scale = GAME.timeScaleKillshot) {
    this.timeScale = scale;
    this._slowTime = duration;
  }

  /* ------------------------- landing ------------------------- */

  addLandingDip(strength) {
    this.dipVel -= strength;
  }

  /* ------------------------- movement ------------------------- */

  /**
   * Compose the final camera transform.
   *
   * The rig never owns the player's transform: it receives `basePos` / `yaw` /
   * `pitch` from the Player and layers its own additive offsets (recoil,
   * shake, bob, landing dip) on top. Writing an absolute position here would
   * silently discard where the player actually is.
   */
  update(dt, {
    basePos, yaw = 0, pitch = 0,
    speed = 0, maxSpeed = 7, grounded = true, sprinting = false,
    crouching = false, ads = 0, lookDelta = { dx: 0, dy: 0 },
    moving = true, timeScale = 1,
  } = {}) {
    /* --- time dilation --- */
    this._slowTime -= dt * timeScale;
    if (this._slowTime <= 0 && this.timeScale < 1) {
      this.timeScale = damp(this.timeScale, 1, 12, dt);
      if (this.timeScale > 0.995) this.timeScale = 1;
    }

    /* --- visual recoil spring --- */
    const k = 190, c = 22;
    this.visVelP += (-k * this.visPitch - c * this.visVelP) * dt;
    this.visVelY += (-k * this.visYaw - c * this.visVelY) * dt;
    this.visPitch += this.visVelP * dt;
    this.visYaw += this.visVelY * dt;

    /* --- weapon bob --- */
    const speedRatio = clamp(speed / maxSpeed, 0, 1);
    const targetAmp = grounded ? speedRatio * (sprinting ? 1.0 : 0.62) : 0;
    this.bobAmp = damp(this.bobAmp, targetAmp, 9, dt);

    const freq = sprinting ? 11.5 : 7.4;
    if (moving && grounded && speed > 0.4) this.bobPhase += dt * freq;
    else this.bobPhase += dt * 1.6;

    const bobY = Math.sin(this.bobPhase * 2) * 0.016 * this.bobAmp;
    const bobX = Math.sin(this.bobPhase) * 0.022 * this.bobAmp * (sprinting ? 1.5 : 1);
    const bobRoll = Math.sin(this.bobPhase) * 0.022 * this.bobAmp;

    /* --- sway: the weapon lags behind the look direction --- */
    this.swayX = damp(this.swayX, clamp(-lookDelta.dx * 5.5, -0.06, 0.06), 12, dt);
    this.swayY = damp(this.swayY, clamp(-lookDelta.dy * 5.5, -0.06, 0.06), 12, dt);

    /* --- ADS dampens both --- */
    const adsScale = 1 - ads * 0.78;

    /* --- kick spring --- */
    this.kickBack = damp(this.kickBack, 0, 13, dt);
    this.kickRot = damp(this.kickRot, 0, 11, dt);

    /* --- landing dip --- */
    this.dipVel += (-140 * this.dip - 15 * this.dipVel) * dt;
    this.dip += this.dipVel * dt;
    this.dip = clamp(this.dip, -0.14, 0.06);

    /* --- shake decay --- */
    this.shake = Math.max(0, this.shake - this.shakeDecay * dt * (0.6 + this.shake));
    const s = this.shake * this.shake;
    this.shakeRot.set(randSigned() * s * 0.05, randSigned() * s * 0.05);
    this.shakePos.set(randSigned() * s * 0.11, randSigned() * s * 0.11, randSigned() * s * 0.05);

    /* --- compose rotation: player aim + additive offsets --- */
    const cam = this.camera;
    cam.rotation.order = 'YXZ';
    cam.rotation.x = pitch + this.recoilPitch + this.visPitch + this.shakeRot.x + this.dip;
    cam.rotation.y = yaw + this.recoilYaw + this.visYaw + this.shakeRot.y;
    cam.rotation.z = bobRoll * adsScale + this.shakeRot.y * 0.6;

    /* --- compose position: player eye + additive offsets --- */
    const p = basePos || _origin;
    cam.position.set(
      p.x + this.shakePos.x + bobX * adsScale,
      p.y + this.shakePos.y + bobY * adsScale,
      p.z + this.shakePos.z
    );

    /* --- FOV: sprint widens, ADS narrows (set via setBaseFov) --- */
    const sprintFov = sprinting ? 6 : 0;
    this._targetFov = this._baseFov + sprintFov;
    cam.fov = damp(cam.fov, this._targetFov, 8, dt);
    cam.updateProjectionMatrix();
  }

  setBaseFov(f) { this._baseFov = f; }

  /** Weapon viewmodel transform for this frame. */
  getWeaponOffset() {
    return {
      bobY: Math.sin(this.bobPhase * 2) * 0.016 * this.bobAmp,
      bobX: Math.sin(this.bobPhase) * 0.022 * this.bobAmp,
      swayX: this.swayX,
      swayY: this.swayY,
      kick: this.kickBack,
      kickRot: this.kickRot,
      shake: this.shake,
    };
  }

  reset() {
    this.recoilPitch = this.recoilYaw = 0;
    this.visPitch = this.visYaw = 0;
    this.visVelP = this.visVelY = 0;
    this.shake = 0;
    this.dip = 0;
    this.dipVel = 0;
    this.timeScale = 1;
    this._slowTime = 0;
  }
}
