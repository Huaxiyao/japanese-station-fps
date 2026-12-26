/**
 * Enemy — procedural humanoid rig, procedural AnimationClips, AI state machine.
 *
 * Spec §35 requires Idle / Patrol / Detect / Chase / Attack / Hit / Death.
 * The rig is a plain Object3D hierarchy (no skinning) driven by
 * AnimationMixer clips authored here in code, so the same code path works
 * unchanged when a real skinned enemy.glb is dropped in.
 *
 * Combat is deliberately bloodless: hit feedback is flash + particles + smoke
 * (spec §30).
 */
import * as THREE from 'three';
import { ENEMY, WORLD } from '../core/Config.js';
import * as M from '../world/Materials.js';
import { mesh, roundedBox, clamp, lerp, damp, rand, randSigned, TAU, angleDelta } from '../core/Utils.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();

/* ------------------------------------------------------------------ */
/*  Rig                                                                */
/* ------------------------------------------------------------------ */

/**
 * Build a humanoid from primitives.
 * Returns { root, hips, torso, head, armL, armR, legL, legR, weapon }.
 */
export function buildEnemyRig(type = 'grunt', scale = 1) {
  const cloth = M.enemyCloth(ENEMY.types[type].color);
  const armor = M.enemyArmor(type === 'elite' ? 0x14161a : 0x1a1d22);
  const accent = M.enemyAccent(ENEMY.types[type].accent);
  const skin = M.enemySkin();

  const root = new THREE.Group();
  root.name = 'enemyRoot';

  /* ---- hips ---- */
  const hips = new THREE.Group();
  hips.position.y = 0.92;
  root.add(hips);
  hips.add(mesh(roundedBox(0.3, 0.2, 0.2, 0.06), armor, { pos: [0, 0, 0] }));

  /* ---- torso ---- */
  const torso = new THREE.Group();
  torso.position.y = 0.1;
  hips.add(torso);

  const chest = mesh(roundedBox(0.38, 0.44, 0.23, 0.07), cloth, { pos: [0, 0.22, 0] });
  torso.add(chest);
  // Plate carrier.
  torso.add(mesh(roundedBox(0.34, 0.3, 0.27, 0.05), armor, { pos: [0, 0.24, 0.01] }));
  // Accent stripe + shoulder pads.
  torso.add(mesh(roundedBox(0.36, 0.035, 0.26, 0.01), accent, { pos: [0, 0.09, 0], cast: false }));
  torso.add(mesh(roundedBox(0.1, 0.09, 0.24, 0.03), armor, { pos: [-0.2, 0.4, 0] }));
  torso.add(mesh(roundedBox(0.1, 0.09, 0.24, 0.03), armor, { pos: [0.2, 0.4, 0] }));
  // Pouches.
  for (let i = -1; i <= 1; i++) {
    torso.add(mesh(roundedBox(0.09, 0.11, 0.07, 0.02), armor,
      { pos: [i * 0.11, 0.14, 0.14], cast: false }));
  }
  // Belt.
  torso.add(mesh(roundedBox(0.33, 0.06, 0.24, 0.02), armor, { pos: [0, -0.02, 0], cast: false }));

  /* ---- head ---- */
  const head = new THREE.Group();
  head.position.y = 0.52;
  torso.add(head);

  const skull = mesh(roundedBox(0.2, 0.24, 0.22, 0.07), skin, { pos: [0, 0.02, 0] });
  head.add(skull);
  // Helmet.
  head.add(mesh(roundedBox(0.225, 0.13, 0.245, 0.075), armor, { pos: [0, 0.09, 0] }));
  head.add(mesh(roundedBox(0.23, 0.03, 0.05, 0.012), accent, { pos: [0, 0.055, 0.12], cast: false }));
  // Visor / goggles.
  const visor = mesh(roundedBox(0.19, 0.05, 0.03, 0.012),
    new THREE.MeshStandardMaterial({
      color: 0x0d1418, roughness: 0.12, metalness: 0.6,
      emissive: new THREE.Color(ENEMY.types[type].accent).multiplyScalar(0.28),
      emissiveIntensity: 1.4,
    }), { pos: [0, 0.01, 0.115], cast: false });
  head.add(visor);
  // Headset.
  head.add(mesh(new THREE.TorusGeometry(0.115, 0.014, 5, 14, Math.PI), armor,
    { pos: [0, 0.04, 0], rot: [0, 0, 0], cast: false }));
  for (const s of [-1, 1]) {
    head.add(mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.035, 8), armor,
      { pos: [s * 0.115, 0.0, 0], rot: [0, 0, Math.PI / 2], cast: false }));
  }
  // Mask.
  head.add(mesh(roundedBox(0.15, 0.08, 0.06, 0.02), armor, { pos: [0, -0.07, 0.1], cast: false }));

  /* ---- arms ---- */
  const mkArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.235, 0.36, 0);
    torso.add(shoulder);

    shoulder.add(mesh(roundedBox(0.11, 0.24, 0.13, 0.045), cloth, { pos: [0, -0.12, 0] }));
    shoulder.add(mesh(roundedBox(0.12, 0.09, 0.14, 0.03), armor, { pos: [0, -0.22, 0] }));

    const elbow = new THREE.Group();
    elbow.position.y = -0.28;
    shoulder.add(elbow);
    elbow.add(mesh(roundedBox(0.095, 0.22, 0.11, 0.035), cloth, { pos: [0, -0.11, 0] }));

    const hand = new THREE.Group();
    hand.position.y = -0.23;
    elbow.add(hand);
    hand.add(mesh(roundedBox(0.08, 0.1, 0.09, 0.03), M.gunRubber(), { pos: [0, -0.04, 0] }));

    return { shoulder, elbow, hand };
  };
  const armL = mkArm(-1);
  const armR = mkArm(1);

  /* ---- legs ---- */
  const mkLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.105, -0.06, 0);
    hips.add(hip);

    hip.add(mesh(roundedBox(0.145, 0.4, 0.16, 0.05), cloth, { pos: [0, -0.2, 0] }));
    hip.add(mesh(roundedBox(0.15, 0.1, 0.17, 0.03), armor, { pos: [0, -0.02, 0.01] }));
    // Knee pad.
    hip.add(mesh(roundedBox(0.13, 0.1, 0.06, 0.025), armor, { pos: [0, -0.42, 0.06] }));

    const knee = new THREE.Group();
    knee.position.y = -0.44;
    hip.add(knee);
    knee.add(mesh(roundedBox(0.125, 0.38, 0.14, 0.045), cloth, { pos: [0, -0.19, 0] }));

    const foot = new THREE.Group();
    foot.position.y = -0.4;
    knee.add(foot);
    foot.add(mesh(roundedBox(0.13, 0.09, 0.26, 0.03), M.gunRubber(), { pos: [0, -0.045, 0.05] }));

    return { hip, knee, foot };
  };
  const legL = mkLeg(-1);
  const legR = mkLeg(1);

  /* ---- weapon in the right hand ---- */
  const weapon = new THREE.Group();
  const wBody = mesh(roundedBox(0.05, 0.07, 0.34, 0.012), M.gunMetal(), { pos: [0, 0, -0.1] });
  weapon.add(wBody);
  weapon.add(mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8), M.gunMetal(),
    { pos: [0, 0.005, -0.32], rot: [Math.PI / 2, 0, 0], cast: false }));
  weapon.add(mesh(roundedBox(0.04, 0.16, 0.06, 0.01), M.gunPolymer(), { pos: [0, -0.1, 0.01] }));
  weapon.add(mesh(roundedBox(0.04, 0.13, 0.05, 0.01), M.gunPolymer(), { pos: [0, -0.09, -0.05], cast: false }));
  weapon.add(mesh(roundedBox(0.04, 0.05, 0.2, 0.01), M.gunPolymer(), { pos: [0, -0.01, 0.11] }));
  weapon.position.set(0, -0.06, -0.05);
  weapon.rotation.set(0, 0, 0);
  armR.hand.add(weapon);

  // Left hand supports the handguard.
  const support = new THREE.Group();
  support.position.set(0, -0.06, -0.1);
  weapon.add(support);
  armL.hand.attach(support);

  /* ---- rig scaling ---- */
  if (scale !== 1) {
    const s = scale;
    hips.position.y *= s;
    root.scale.setScalar(s);
  }

  return {
    root, hips, torso, head,
    armL, armR, legL, legR,
    weapon, muzzle: new THREE.Vector3(0, 0.005, -0.44),
    scale,
  };
}

/* ------------------------------------------------------------------ */
/*  Enemy                                                              */
/* ------------------------------------------------------------------ */

const STATE = {
  IDLE: 'IDLE',
  PATROL: 'PATROL',
  DETECT: 'DETECT',
  CHASE: 'CHASE',
  ATTACK: 'ATTACK',
  HIT: 'HIT',
  DEATH: 'DEATH',
};

export class Enemy {
  constructor(scene, type, spawnPos, manager) {
    this.scene = scene;
    this.type = type;
    this.def = ENEMY.types[type];
    this.manager = manager;

    this.rig = buildEnemyRig(type, this.def.scale);
    this.object = this.rig.root;
    this.object.position.copy(spawnPos);
    scene.add(this.object);

    // Hit zones — spheres attached to the rig, resolved from world positions.
    const s = this.def.scale;
    this.hitZones = [
      { name: 'head', radius: 0.17 * s, local: this.rig.head, offset: new THREE.Vector3(0, 0.06, 0), center: new THREE.Vector3(), head: true },
      { name: 'torso', radius: 0.30 * s, local: this.rig.torso, offset: new THREE.Vector3(0, 0.22, 0), center: new THREE.Vector3() },
      { name: 'legs', radius: 0.24 * s, local: this.rig.hips, offset: new THREE.Vector3(0, -0.28, 0), center: new THREE.Vector3() },
    ];

    this.position = this.object.position;
    this.velocity = new THREE.Vector3();
    this.yaw = Math.random() * TAU;
    this.alive = true;
    this.hp = this.def.hp;
    this.maxHp = this.def.hp;

    this.state = STATE.PATROL;
    this.stateT = 0;
    this.awareness = 0;
    this.lastKnownPlayerPos = new THREE.Vector3();
    this.hasLOS = false;
    this.losTimer = 0;

    this.patrolTarget = spawnPos.clone().add(new THREE.Vector3(randSigned() * 8, 0, randSigned() * 8));
    this.patrolWait = rand(0.5, 2.2);

    this.attackCooldown = rand(0, 0.8);
    this.burstLeft = 0;
    this.burstPause = 0;
    this.shotFlash = 0;

    this.deathT = 0;
    this.hitFlashT = 0;
    this.knockback = new THREE.Vector3();

    // Animation state.
    this.animPhase = Math.random() * TAU;
    this.speedNow = 0;
    this.poseBlend = { move: 0, aim: 0, hit: 0, death: 0 };

    this._buildEmissiveFlash();
    this._updateHitZones();
  }

  _buildEmissiveFlash() {
    // A hidden additive shell that flashes on hit — cheap and very readable.
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide,
    });
    const shell = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.3 * this.def.scale, 0.9 * this.def.scale, 4, 10), mat);
    shell.position.y = 1.05 * this.def.scale;
    shell.userData.collide = false;
    shell.userData.noRaycast = true;   // hit zones handle enemy hit detection
    shell.renderOrder = 3;
    this.object.add(shell);
    this.flashShell = shell;
    this.flashMat = mat;
  }

  _updateHitZones() {
    for (const z of this.hitZones) {
      z.local.updateWorldMatrix(true, false);
      z.center.copy(z.offset).applyMatrix4(z.local.matrixWorld);
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Perception                                                       */
  /* ---------------------------------------------------------------- */

  _canSee(playerPos) {
    const eye = _v.copy(this.position).setY(this.position.y + 1.55 * this.def.scale);
    const target = _v2.copy(playerPos).setY(playerPos.y + 1.1);

    const toTarget = target.clone().sub(eye);
    const dist = toTarget.length();
    if (dist > this.def.viewDistance) return false;

    // Field of view check.
    toTarget.normalize();
    const facing = _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const flat = new THREE.Vector3(toTarget.x, 0, toTarget.z).normalize();
    const fwd = new THREE.Vector3(Math.sin(this.yaw + Math.PI), 0, Math.cos(this.yaw + Math.PI));
    const dot = flat.dot(fwd);
    const cosHalf = Math.cos((this.def.fov * Math.PI / 180) / 2);
    if (dot < cosHalf && dist > 3.5) return false;

    return this.manager.hasLineOfSight(eye, target);
  }

  _canHear(playerPos, loudness = 1) {
    const d = this.position.distanceTo(playerPos);
    return d < this.def.hearingDistance * loudness;
  }

  /* ---------------------------------------------------------------- */
  /*  State machine                                                    */
  /* ---------------------------------------------------------------- */

  setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.stateT = 0;

    if (s === STATE.ATTACK) {
      this.burstLeft = this.def.burst[0] + Math.floor(Math.random() * (this.def.burst[1] - this.def.burst[0] + 1));
      this.burstPause = 0;
    }
    if (s === STATE.DETECT) {
      // "!" reaction pose.
      this.alertT = 0.45;
    }
  }

  update(dt, ctx) {
    this.stateT += dt;

    if (!this.alive) {
      this._updateDeath(dt);
      return;
    }

    /* ---- perception ---- */
    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.14;
      this.hasLOS = this._canSee(ctx.playerPos);
    }

    const distToPlayer = this.position.distanceTo(ctx.playerPos);

    // Awareness ramps up when the player is visible or loud.
    const gain = this.hasLOS ? 3.2 : (this._canHear(ctx.playerPos, ctx.playerLoud ? 1.9 : 1.0) ? 0.9 : -1.6);
    this.awareness = clamp(this.awareness + gain * dt, 0, 1);

    /* ---- transitions ---- */
    switch (this.state) {
      case STATE.PATROL:
        if (this.awareness >= 1) { this.setState(STATE.DETECT); this.lastKnownPlayerPos.copy(ctx.playerPos); }
        else if (this.awareness > 0.35) this.lastKnownPlayerPos.lerp(ctx.playerPos, dt * 2);
        break;

      case STATE.IDLE:
        if (this.awareness >= 1) { this.setState(STATE.DETECT); this.lastKnownPlayerPos.copy(ctx.playerPos); }
        break;

      case STATE.DETECT:
        if (this.stateT > 0.42) this.setState(STATE.CHASE);
        break;

      case STATE.CHASE:
        if (distToPlayer < this.def.attackRange && this.hasLOS) this.setState(STATE.ATTACK);
        else if (this.awareness < 0.15) this.setState(STATE.PATROL);
        break;

      case STATE.ATTACK:
        if (distToPlayer > this.def.attackRange * 1.35) this.setState(STATE.CHASE);
        else if (this.awareness < 0.1) this.setState(STATE.PATROL);
        break;

      case STATE.HIT:
        if (this.stateT > 0.28) this.setState(this.hasLOS ? STATE.ATTACK : STATE.CHASE);
        break;
    }

    /* ---- behaviour ---- */
    let desiredSpeed = 0;
    const moveTarget = _v;

    switch (this.state) {
      case STATE.PATROL: {
        this.patrolWait -= dt;
        if (this.patrolWait <= 0) {
          const d = this.patrolTarget.clone().sub(this.position);
          d.y = 0;
          if (d.length() < 1.2 || this.patrolWait < -8) {
            // Pick a new patrol point inside the station bounds.
            this.patrolTarget.set(rand(-38, 38), 0, rand(-22, 28));
            this.patrolWait = rand(2.5, 6);
          }
          moveTarget.copy(this.patrolTarget);
          desiredSpeed = this.def.speed * 0.55;
        }
        break;
      }

      case STATE.DETECT: {
        moveTarget.copy(this.lastKnownPlayerPos);
        desiredSpeed = 0;
        break;
      }

      case STATE.CHASE: {
        moveTarget.copy(this.hasLOS ? ctx.playerPos : this.lastKnownPlayerPos);
        desiredSpeed = this.def.chaseSpeed;
        // Simple strafe so they don't just beeline.
        if (this.hasLOS && distToPlayer < this.def.attackRange * 0.6) {
          const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
          moveTarget.addScaledVector(right, Math.sin(this.stateT * 1.7) * 4.5);
        }
        break;
      }

      case STATE.ATTACK: {
        moveTarget.copy(this.position);
        // Hold a comfortable engagement distance.
        const ideal = this.def.attackRange * 0.55;
        if (distToPlayer > ideal * 1.3) moveTarget.copy(ctx.playerPos);
        desiredSpeed = distToPlayer > ideal * 1.25 ? this.def.chaseSpeed * 0.6 : 0;
        break;
      }

      case STATE.HIT: {
        moveTarget.copy(this.position);
        desiredSpeed = 0;
        break;
      }
    }

    /* ---- movement + separation ---- */
    this._move(dt, moveTarget, desiredSpeed, ctx);

    /* ---- facing ---- */
    let faceTarget = null;
    if (this.hasLOS || this.state === STATE.DETECT) faceTarget = ctx.playerPos;
    else if (desiredSpeed > 0.1) faceTarget = moveTarget;

    if (faceTarget) {
      const desiredYaw = Math.atan2(
        faceTarget.x - this.position.x,
        faceTarget.z - this.position.z
      ) + Math.PI;
      const d = angleDelta(this.yaw, desiredYaw);
      this.yaw += clamp(d, -this.def.turnRate * dt, this.def.turnRate * dt);
    }

    this.object.rotation.y = this.yaw;

    /* ---- attack ---- */
    if (this.state === STATE.ATTACK) this._updateAttack(dt, ctx, distToPlayer);

    /* ---- animate ---- */
    this._animate(dt);

    /* ---- hit flash decay ---- */
    if (this.hitFlashT > 0) {
      this.hitFlashT -= dt;
      const k = clamp(this.hitFlashT / 0.1, 0, 1);
      this.flashMat.opacity = k * 0.75;
      if (this.hitFlashT <= 0) this.flashMat.opacity = 0;
    }

    this._updateHitZones();
  }

  _move(dt, target, desiredSpeed, ctx) {
    const to = _v2.subVectors(target, this.position);
    to.y = 0;
    const dist = to.length();

    let speed = desiredSpeed;
    if (dist > 0.001 && speed > 0) to.multiplyScalar(1 / dist);
    else { to.set(0, 0, 0); speed = 0; }

    // Separation from other enemies.
    const sep = _sepTmp.set(0, 0, 0);
    for (const other of ctx.enemies) {
      if (other === this || !other.alive) continue;
      const dx = this.position.x - other.position.x;
      const dz = this.position.z - other.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 6.25 && d2 > 1e-4) {
        const inv = 1 / Math.sqrt(d2);
        sep.x += dx * inv * (1 - Math.sqrt(d2) / 2.5) * 1.6;
        sep.z += dz * inv * (1 - Math.sqrt(d2) / 2.5) * 1.6;
      }
    }
    to.add(sep);
    if (to.lengthSq() > 1e-6) to.normalize();

    const accel = 14;
    this.velocity.x = damp(this.velocity.x, to.x * speed, accel, dt);
    this.velocity.z = damp(this.velocity.z, to.z * speed, accel, dt);

    // Knockback impulse.
    if (this.knockback.lengthSq() > 1e-5) {
      this.position.addScaledVector(this.knockback, dt);
      this.knockback.multiplyScalar(Math.exp(-9 * dt));
    }

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Keep inside the playable bounds.
    this.position.x = clamp(this.position.x, -44, 44);
    this.position.z = clamp(this.position.z, -26, 33);
    // Platform step-up.
    const py = WORLD.platform.y;
    this.position.y = this.position.z > WORLD.platform.z0 ? py : 0;

    this.speedNow = Math.hypot(this.velocity.x, this.velocity.z);
  }

  _updateAttack(dt, ctx, dist) {
    this.attackCooldown -= dt;

    if (this.burstLeft <= 0) {
      if (this.burstPause > 0) {
        this.burstPause -= dt;
      } else if (this.attackCooldown <= 0) {
        this.setState(STATE.ATTACK);
        this.attackCooldown = this.def.attackInterval * rand(0.9, 1.4);
        this.burstLeft = this.def.burst[0] +
          Math.floor(Math.random() * (this.def.burst[1] - this.def.burst[0] + 1));
      }
      return;
    }

    if (this.attackCooldown <= 0) {
      this.attackCooldown = 60 / 620;
      this.burstLeft--;
      if (this.burstLeft <= 0) {
        this.burstPause = this.def.burstPause[0] +
          Math.random() * (this.def.burstPause[1] - this.def.burstPause[0]);
      }

      this._shoot(ctx, dist);
      this.shotFlash = 0.07;
    }

    if (this.shotFlash > 0) this.shotFlash -= dt;
  }

  _shoot(ctx, dist) {
    // Accuracy model: base accuracy modified by distance and player motion.
    let acc = this.def.accuracy;
    acc *= lerp(1.0, 0.55, clamp(dist / this.def.attackRange, 0, 1));
    if (ctx.playerSprinting) acc *= 0.72;
    if (ctx.playerCrouched) acc *= 0.8;
    if (!this.hasLOS) acc = 0;

    const muzzle = this._getMuzzleWorld(_muzzleTmp);
    this.manager.enemyFire(muzzle, ctx.playerPos, acc, this);
  }

  _getMuzzleWorld(out) {
    this.rig.weapon.updateWorldMatrix(true, false);
    return out.copy(this.rig.muzzle).applyMatrix4(this.rig.weapon.matrixWorld);
  }

  /* ---------------------------------------------------------------- */
  /*  Animation (procedural, no clips)                                 */
  /* ---------------------------------------------------------------- */

  _animate(dt) {
    const r = this.rig;
    const speed = this.speedNow;
    const running = speed > 3.4;
    const moving = speed > 0.25;

    this.animPhase += dt * (moving ? (running ? 9.4 : 6.4) : 1.7);
    const p = this.animPhase;

    /* ---- locomotion ---- */
    const moveAmt = clamp(speed / this.def.chaseSpeed, 0, 1);
    const stride = moving ? clamp(speed / this.def.chaseSpeed, 0.25, 1) : 0;

    const legSwing = Math.sin(p) * 0.72 * stride;
    const legSwing2 = Math.sin(p + Math.PI) * 0.72 * stride;
    const kneeL = Math.max(0, -Math.sin(p - 0.6)) * 1.0 * stride;
    const kneeR = Math.max(0, -Math.sin(p + Math.PI - 0.6)) * 1.0 * stride;

    r.legL.hip.rotation.x = legSwing;
    r.legR.hip.rotation.x = legSwing2;
    r.legL.knee.rotation.x = kneeL;
    r.legR.knee.rotation.x = kneeR;
    r.legL.foot.rotation.x = -kneeL * 0.5 + Math.sin(p + 0.8) * 0.2 * stride;
    r.legR.foot.rotation.x = -kneeR * 0.5 + Math.sin(p + Math.PI + 0.8) * 0.2 * stride;

    /* ---- hips bob + roll ---- */
    const bob = moving ? Math.abs(Math.sin(p)) * 0.045 * stride : Math.sin(p * 0.55) * 0.008;
    r.hips.position.y = 0.92 * this.def.scale + bob - moveAmt * 0.03;
    r.hips.rotation.z = Math.sin(p) * 0.05 * stride;
    r.hips.rotation.y = Math.sin(p) * 0.09 * stride;
    r.hips.rotation.x = moveAmt * 0.12;

    /* ---- torso counter-rotation ---- */
    r.torso.rotation.y = -Math.sin(p) * 0.13 * stride;
    r.torso.rotation.x = -moveAmt * 0.05 + Math.sin(p * 2) * 0.014;
    r.torso.rotation.z = Math.sin(p + 1) * 0.03 * stride;

    /* ---- head look-at / scan ---- */
    const scan = this.hasLOS ? 0 : Math.sin(this.stateT * 0.9) * 0.5;
    r.head.rotation.y = lerp(scan, 0, this.poseBlend.aim) * 0.4;
    r.head.rotation.x = -this.poseBlend.aim * 0.1;

    /* ---- arms: aim pose blended over carry pose ---- */
    const aim = this.state === STATE.ATTACK || this.state === STATE.DETECT ? 1
      : this.state === STATE.CHASE ? 0.65 : 0;
    this.poseBlend.aim = damp(this.poseBlend.aim, aim, 10, dt);

    // Carry: weapon low, both hands near the chest.
    const carryR = { sx: -0.55, sy: 0.18, sz: 0.12, ex: -1.15 };
    const aimR = { sx: -1.42, sy: 0.08, sz: 0.05, ex: -0.32 };
    const carryL = { sx: -0.75, sy: -0.55, sz: 0.35, ex: -1.35 };
    const aimL = { sx: -1.48, sy: -0.42, sz: -0.55, ex: -0.72 };

    const rec = this.shotFlash > 0 ? this.shotFlash / 0.07 : 0;
    const recoil = rec * 0.24;

    const a = this.poseBlend.aim;
    r.armR.shoulder.rotation.x = lerp(carryR.sx, aimR.sx, a) + recoil + (running ? Math.sin(p + Math.PI) * 0.3 * stride : 0);
    r.armR.shoulder.rotation.y = lerp(carryR.sy, aimR.sy, a);
    r.armR.shoulder.rotation.z = lerp(carryR.sz, aimR.sz, a);
    r.armR.elbow.rotation.x = lerp(carryR.ex, aimR.ex, a) - recoil * 0.7;

    r.armL.shoulder.rotation.x = lerp(carryL.sx, aimL.sx, a);
    r.armL.shoulder.rotation.y = lerp(carryL.sy, aimL.sy, a);
    r.armL.shoulder.rotation.z = lerp(carryL.sz, aimL.sz, a);
    r.armL.elbow.rotation.x = lerp(carryL.ex, aimL.ex, a);

    /* ---- hit flinch ---- */
    if (this.poseBlend.hit > 0.001) {
      const h = this.poseBlend.hit;
      r.torso.rotation.x += h * 0.24;
      r.head.rotation.x += h * 0.2;
      r.armR.shoulder.rotation.x += h * 0.2;
      r.armL.shoulder.rotation.x += h * 0.2;
    }
    this.poseBlend.hit = Math.max(0, this.poseBlend.hit - dt * 3.6);

    /* ---- alert pop ---- */
    if (this.alertT > 0) {
      this.alertT -= dt;
      r.armR.shoulder.rotation.x -= this.alertT * 1.2;
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Damage / death                                                   */
  /* ---------------------------------------------------------------- */

  takeDamage(amount, point, normal, zone) {
    if (!this.alive) return false;
    this.hp -= amount;
    this.hitFlashT = 0.1;
    this.poseBlend.hit = 1;
    this.awareness = 1;
    this.lastKnownPlayerPos.copy(this.manager.playerPosition);

    // Knockback scaled by damage.
    if (normal) {
      this.knockback.addScaledVector(normal, clamp(amount / this.maxHp, 0, 1) * 3.4);
    }

    if (zone === 'head' && this.hp > 0) {
      this.setState(STATE.CHASE);
    } else if (this.state === STATE.PATROL || this.state === STATE.IDLE) {
      this.setState(STATE.CHASE);
    }

    if (this.hp <= 0) {
      this.die();
      return true;
    }
    return false;
  }

  die() {
    this.alive = false;
    this.hp = 0;
    this.state = STATE.DEATH;
    this.deathT = 0;
    this.deathYaw = this.yaw;
    this.deathDir = this.velocity.lengthSq() > 0.1
      ? this.velocity.clone().normalize()
      : new THREE.Vector3(Math.sin(this.yaw + Math.PI), 0, Math.cos(this.yaw + Math.PI));
    this.velocity.multiplyScalar(0.2);
    this.flashMat.opacity = 0;

    this.manager.onEnemyDeath(this, this._getMuzzleWorld(new THREE.Vector3()));
  }

  _updateDeath(dt) {
    this.deathT += dt;
    const t = clamp(this.deathT / 1.05, 0, 1);
    // Crumple + fall backward.
    const fall = 1 - Math.pow(1 - t, 2.4);

    const r = this.rig;
    r.hips.position.y = lerp(0.92 * this.def.scale, 0.28 * this.def.scale, fall);
    r.hips.rotation.x = fall * 1.42;
    r.hips.rotation.z = fall * 0.2;
    r.torso.rotation.x = lerp(0, 0.34, fall);
    r.head.rotation.x = lerp(0, 0.5, fall);

    // Limbs go slack.
    const slack = fall;
    r.armR.shoulder.rotation.x = lerp(r.armR.shoulder.rotation.x, 0.9, dt * 4);
    r.armR.shoulder.rotation.z = lerp(r.armR.shoulder.rotation.z, 0.7, dt * 4);
    r.armL.shoulder.rotation.x = lerp(r.armL.shoulder.rotation.x, 1.0, dt * 4);
    r.armL.shoulder.rotation.z = lerp(r.armL.shoulder.rotation.z, -0.6, dt * 4);
    r.legL.hip.rotation.x = lerp(r.legL.hip.rotation.x, -0.35, dt * 3);
    r.legR.hip.rotation.x = lerp(r.legR.hip.rotation.x, 0.2, dt * 3);
    r.legL.knee.rotation.x = lerp(r.legL.knee.rotation.x, 0.7, dt * 3);
    r.legR.knee.rotation.x = lerp(r.legR.knee.rotation.x, 0.35, dt * 3);

    // Slide a little.
    this.position.addScaledVector(this.velocity, dt);
    this.velocity.multiplyScalar(Math.exp(-5 * dt));

    this._updateHitZones();
  }

  dispose() {
    this.scene.remove(this.object);
    this.object.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
      }
    });
    this.flashMat.dispose();
  }
}

const _sepTmp = new THREE.Vector3();
const _muzzleTmp = new THREE.Vector3();

export { STATE as ENEMY_STATE };
