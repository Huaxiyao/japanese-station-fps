/**
 * Player — first-person movement, collision, stamina, health (spec §23 / §44).
 *
 * Collision is a swept sphere against the world AABB list, resolved
 * axis-by-axis so sliding along walls feels right. No physics engine.
 */
import * as THREE from 'three';
import { PLAYER, WORLD } from '../core/Config.js';
import { clamp, lerp, damp, resolveSphereBox } from '../core/Utils.js';

const _v = new THREE.Vector3();
const _prev = new THREE.Vector3();

export class Player {
  constructor(scene, camera, colliders) {
    this.scene = scene;
    this.camera = camera;
    this.colliders = colliders;

    this.position = new THREE.Vector3(WORLD.spawn.x, 0, WORLD.spawn.z);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;

    this.grounded = true;
    this.crouching = false;
    this.sprinting = false;
    this.ads = 0;              // 0..1 aim-down-sights blend
    this.eyeHeight = PLAYER.eyeHeight;

    this.hp = PLAYER.maxHp;
    this.stamina = PLAYER.staminaMax;
    this._lastDamage = 0;
    this.alive = true;

    this.walkPhase = 0;
    this.stepAccum = 0;
    this.lastStepFoot = 1;

    // Ground plane provider (platform deck), set by the world.
    this.platform = null;

    this.onFootstep = null;
    this.onDamage = null;
    this.onDeath = null;
    this.onLand = null;

    this._coyote = 0;
    this._jumpBuffer = 0;
  }

  get eyePosition() {
    return _v.set(this.position.x, this.position.y + this.eyeHeight, this.position.z);
  }

  forwardVector(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  rightVector(out = new THREE.Vector3()) {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  addLook(dx, dy) {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - dy, -Math.PI / 2 + 0.02, Math.PI / 2 - 0.02);
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
  }

  /* ---------------------------------------------------------------- */
  /*  Update                                                           */
  /* ---------------------------------------------------------------- */

  update(dt, input, opts = {}) {
    if (!this.alive) {
      this._updateCamera(dt, 0);
      return;
    }

    const { allowInput = true, sprintHeld = false, adsHeld = false } = opts;

    /* ---------------- look ---------------- */
    if (allowInput) {
      const look = input.consumeLook();
      if (look.dx || look.dy) {
        // ADS narrows the effective sensitivity.
        const scale = lerp(1, 0.52, this.ads);
        this.addLook(look.dx * scale, look.dy * scale);
        this._lastLook = look;
      } else {
        this._lastLook = { dx: 0, dy: 0 };
      }
    }

    /* ---------------- intent ---------------- */
    let ix = 0, iz = 0;
    let jump = false;
    let wantCrouch = false;

    if (allowInput) {
      if (input.isDown('KeyW')) iz -= 1;
      if (input.isDown('KeyS')) iz += 1;
      if (input.isDown('KeyA')) ix -= 1;
      if (input.isDown('KeyD')) ix += 1;
      jump = input.wasPressed('Space');
      wantCrouch = input.isDown('ControlLeft') || input.isDown('ControlRight') || input.isDown('KeyC');
    }

    const moving = ix !== 0 || iz !== 0;
    const canSprint = sprintHeld && moving && iz < 0 && !wantCrouch && this.stamina > 0.5 && this.ads < 0.4;
    this.sprinting = canSprint;

    /* ---------------- crouch with headroom check ---------------- */
    if (wantCrouch !== this.crouching) {
      if (!wantCrouch) {
        // Only stand if there's room.
        const test = _prev.set(this.position.x, this.position.y + PLAYER.eyeHeight, this.position.z);
        const blocked = this._overlaps(test, PLAYER.radius * 0.9);
        if (!blocked) this.crouching = false;
      } else {
        this.crouching = true;
      }
    }
    this.eyeHeight = damp(this.eyeHeight,
      this.crouching ? PLAYER.crouchHeight : PLAYER.eyeHeight, 14, dt);

    /* ---------------- ADS ---------------- */
    this.ads = damp(this.ads, adsHeld && !this.sprinting && allowInput ? 1 : 0, 16, dt);

    /* ---------------- target speed ---------------- */
    let maxSpeed = this.crouching ? PLAYER.crouchSpeed
      : this.sprinting ? PLAYER.sprintSpeed
      : this.ads > 0.5 ? PLAYER.adsSpeed
      : PLAYER.walkSpeed;

    const fwd = this.forwardVector();
    const right = this.rightVector();
    const wish = new THREE.Vector3()
      .addScaledVector(fwd, -iz)
      .addScaledVector(right, ix);
    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(maxSpeed);

    /* ---------------- acceleration / friction ---------------- */
    const accel = this.grounded ? PLAYER.accelGround : PLAYER.accelAir;
    const friction = this.grounded ? PLAYER.frictionGround : 0.35;

    if (moving && allowInput) {
      this.velocity.x = damp(this.velocity.x, wish.x, accel / 6, dt);
      this.velocity.z = damp(this.velocity.z, wish.z, accel / 6, dt);
    } else {
      this.velocity.x = damp(this.velocity.x, 0, friction, dt);
      this.velocity.z = damp(this.velocity.z, 0, friction, dt);
    }

    /* ---------------- stamina ---------------- */
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - PLAYER.staminaDrain * dt);
    } else {
      const rate = PLAYER.staminaRegen * (moving && allowInput ? 0.55 : 1.2);
      this.stamina = Math.min(PLAYER.staminaMax, this.stamina + rate * dt);
    }
    if (this.stamina <= 0.01) this.sprinting = false;

    /* ---------------- jump ---------------- */
    if (jump && allowInput) this._jumpBuffer = 0.14;
    this._jumpBuffer = Math.max(0, this._jumpBuffer - dt);
    if (this.grounded) this._coyote = 0.1; else this._coyote = Math.max(0, this._coyote - dt);

    if (this._jumpBuffer > 0 && this._coyote > 0 && !this.crouching) {
      this.velocity.y = PLAYER.jumpVelocity;
      this.grounded = false;
      this._jumpBuffer = 0;
      this._coyote = 0;
    }

    this.velocity.y += -PLAYER.gravity * dt;
    if (this.velocity.y < PLAYER.maxFall) this.velocity.y = PLAYER.maxFall;

    /* ---------------- integrate + collide ---------------- */
    _prev.copy(this.position);
    this.position.addScaledVector(this.velocity, dt);

    this._resolveCollisions(_prev);

    /* ---------------- ground test ---------------- */
    const wasGrounded = this.grounded;
    this.grounded = this._testGround();

    if (!wasGrounded && this.grounded) {
      const impact = clamp(-this.velocity.y / 14, 0, 1.6);
      if (impact > 0.12) {
        this.onLand?.(impact);
      }
    }

    /* ---------------- footsteps ---------------- */
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && horizSpeed > 0.6) {
      this.walkPhase += dt * horizSpeed * (this.sprinting ? 1.35 : 1.05) * 0.62;
      this.stepAccum += horizSpeed * dt;
      const stride = this.sprinting ? 2.05 : this.crouching ? 1.15 : 1.5;
      if (this.stepAccum >= stride) {
        this.stepAccum = 0;
        this.lastStepFoot *= -1;
        this.onFootstep?.(this.lastStepFoot, this.sprinting, this.crouching);
      }
    } else {
      this.stepAccum = 0;
    }

    /* ---------------- health regen ---------------- */
    this._lastDamage += dt;
    if (this._lastDamage > PLAYER.regenDelay && this.hp < PLAYER.maxHp) {
      this.hp = Math.min(PLAYER.maxHp, this.hp + PLAYER.regenRate * dt);
    }

    this._updateCamera(dt, horizSpeed);
  }

  /* ---------------------------------------------------------------- */
  /*  Collision                                                        */
  /* ---------------------------------------------------------------- */

  _overlaps(pos, radius) {
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (c.disabled || c.ramp) continue;
      // Broad-phase reject before the sphere test.
      if (pos.x + radius < c.min.x || pos.x - radius > c.max.x) continue;
      if (pos.z + radius < c.min.z || pos.z - radius > c.max.z) continue;
      if (pos.y + radius < c.min.y || pos.y - radius > c.max.y) continue;
      if (resolveSphereBox(_v.copy(pos), radius, c.min, c.max)) return true;
    }
    return false;
  }

  _resolveCollisions(prev) {
    const r = PLAYER.radius;
    const feet = this.position.y;
    const head = this.position.y + this.eyeHeight;

    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (c.disabled) continue;

      // Broad-phase reject.
      if (this.position.x + r < c.min.x || this.position.x - r > c.max.x) continue;
      if (this.position.z + r < c.min.z || this.position.z - r > c.max.z) continue;
      if (head < c.min.y - 0.02 || feet > c.max.y + 0.02) continue;

      // Escalator ramps are climbed, not collided with.
      if (c.ramp) continue;

      const beforeX = this.position.x;
      const beforeZ = this.position.z;

      // Horizontal push-out at the capsule's mid height.
      _v.set(this.position.x, feet + 0.95, this.position.z);
      if (resolveSphereBox(_v, r, c.min, c.max)) {
        this.position.x = _v.x;
        this.position.z = _v.z;
        // Kill the velocity component going into the surface.
        const dx = this.position.x - beforeX;
        const dz = this.position.z - beforeZ;
        const len = Math.hypot(dx, dz);
        if (len > 1e-5) {
          const nx = dx / len, nz = dz / len;
          const dot = this.velocity.x * nx + this.velocity.z * nz;
          if (dot < 0) {
            this.velocity.x -= nx * dot;
            this.velocity.z -= nz * dot;
          }
        }
      }
    }
  }

  _testGround() {
    const r = PLAYER.radius;
    const feet = this.position.y;

    // Platform deck.
    if (this.platform) {
      const p = this.platform;
      if (this.position.x > p.x0 - 0.2 && this.position.x < p.x1 + 0.2 &&
          this.position.z > p.z0 - 0.2 && this.position.z < p.z1 + 0.2) {
        if (feet <= p.y + 0.06 && this.velocity.y <= 0.01) {
          // Snap, exactly like every other branch below. Without this the
          // player is reported grounded while still falling, accumulates
          // downward velocity forever, and sinks straight through the deck.
          this.position.y = p.y;
          return true;
        }
      }
    }

    // Escalator ramps.
    for (const c of this.colliders) {
      if (!c.ramp) continue;
      const ramp = c.ramp;
      const t = clamp((this.position.z - ramp.z0) / (ramp.z1 - ramp.z0), 0, 1);
      const y = lerp(ramp.y0, ramp.y1, t);
      if (Math.abs(this.position.x - (c.min.x + c.max.x) / 2) < (c.max.x - c.min.x) / 2 &&
          this.position.z > ramp.z0 - 0.4 && this.position.z < ramp.z1 + 0.4 &&
          feet <= y + 0.12 && this.velocity.y <= 0.01) {
        this.position.y = y;
        return true;
      }
    }

    // Tops of solid boxes.
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (c.disabled || c.ramp) continue;
      if (c.max.y > this.position.y + PLAYER.jumpVelocity * 0.55) continue;
      if (this.position.x + r * 0.8 < c.min.x || this.position.x - r * 0.8 > c.max.x) continue;
      if (this.position.z + r * 0.8 < c.min.z || this.position.z - r * 0.8 > c.max.z) continue;
      if (feet >= c.max.y - 0.14 && feet <= c.max.y + 0.24 && this.velocity.y <= 0.02) {
        this.position.y = c.max.y;
        return true;
      }
    }

    // Ground level (y = 0).
    if (feet <= 0.02 && this.velocity.y <= 0.02) {
      this.position.y = 0;
      return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------- */
  /*  Damage                                                           */
  /* ---------------------------------------------------------------- */

  damage(amount, fromPos = null) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - amount);
    this._lastDamage = 0;
    this.onDamage?.(amount, fromPos);
    if (this.hp <= 0) {
      this.alive = false;
      this.onDeath?.();
    }
  }

  heal(v) { this.hp = clamp(this.hp + v, 0, PLAYER.maxHp); }

  reset() {
    this.position.set(WORLD.spawn.x, 0, WORLD.spawn.z);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.hp = PLAYER.maxHp;
    this.stamina = PLAYER.staminaMax;
    this.alive = true;
    this.crouching = false;
    this.sprinting = false;
    this.ads = 0;
    this.grounded = true;
    this._lastDamage = 0;
  }

  /* ---------------------------------------------------------------- */

  /**
   * The camera transform is owned by CameraRig, which layers recoil / shake /
   * bob on top of this player's eye position and aim. Only the menu orbit
   * camera (which runs without a player) writes camera transforms directly.
   */
  _updateCamera(dt, horizSpeed) {
    // Intentionally does not touch the camera — see CameraRig.update().
  }
}
