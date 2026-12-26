/**
 * EnemyManager — wave scheduling, spawning, and the bridge between enemies
 * and the rest of the game (audio, particles, line-of-sight queries).
 */
import * as THREE from 'three';
import { Enemy, ENEMY_STATE } from './Enemy.js';
import { ENEMY, WEAPONS, WORLD } from '../core/Config.js';
import { clamp, rand, randSigned, makeRNG } from '../core/Utils.js';

export class EnemyManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.deps = deps;              // { combat, audio, particles, player, rig, postfx }

    this.active = [];
    this.pool = [];
    this.rng = makeRNG(0x9a17e);

    this.waveIndex = -1;
    this.waveTimer = 0;
    this.spawnQueue = [];
    this.waveActive = false;
    this.totalKills = 0;
    this.totalSpawned = 0;

    this.playerPosition = new THREE.Vector3();
    this.playerYaw = 0;
    this.onWaveStart = null;
    this.onWaveClear = null;
    this.onKill = null;
    this.onAllClear = null;
    this.hasLineOfSightFn = () => true;
  }

  get aliveCount() {
    let n = 0;
    for (const e of this.active) if (e.alive) n++;
    return n;
  }

  get remainingInWave() {
    return this.spawnQueue.length + this.aliveCount;
  }

  /* ---------------------------------------------------------------- */
  /*  Wave control                                                     */
  /* ---------------------------------------------------------------- */

  reset() {
    for (const e of this.active) this._recycle(e);
    this.active.length = 0;
    this.spawnQueue.length = 0;
    this.waveIndex = -1;
    this.waveTimer = 0;
    this.waveActive = false;
    this.totalKills = 0;
    this.totalSpawned = 0;
  }

  start() {
    this.reset();
    this.waveIndex = -1;
    this.waveTimer = 1.4;
    this.waveActive = true;
  }

  _beginWave(i) {
    const wave = ENEMY.waves[i];
    this.waveIndex = i;
    this.spawnQueue.length = 0;

    // Interleave grunts and elites so they don't arrive in clumps.
    const order = [];
    for (let k = 0; k < wave.count; k++) order.push(k < wave.elite ? 'elite' : 'grunt');
    for (let k = order.length - 1; k > 0; k--) {
      const j = Math.floor(this.rng() * (k + 1));
      [order[k], order[j]] = [order[j], order[k]];
    }

    order.forEach((type, idx) => {
      this.spawnQueue.push({ type, delay: idx * 0.42 });
    });

    this.onWaveStart?.(i, wave);
  }

  /**
   * Pick a spawn position on a ring around the player, biased toward the
   * direction the camera is facing.
   *
   * The previous fixed-point table placed hostiles up to 40 m out — past every
   * type's hearingDistance — so they never noticed the player and idled in
   * patrol indefinitely. Spawning inside perception range is what makes
   * contacts happen.
   *
   * The result is clamped back into the playable volume, so a player standing
   * against a wall still gets hostiles in front of them rather than inside it.
   */
  _pickSpawn(type) {
    const S = ENEMY.spawn;
    const isElite = type === 'elite';
    const minR = isElite ? S.minRadiusElite : S.minRadius;
    const maxR = isElite ? S.maxRadiusElite : S.maxRadius;

    const r = this.rng() < S.edgeBias
      ? maxR * (0.82 + this.rng() * 0.18)
      : minR + this.rng() * (maxR - minR);

    // Fan out around the player's facing direction.
    //
    // Player.forwardVector() is (-sin(yaw), 0, -cos(yaw)), so a point "r metres
    // ahead" is player + (-sin, 0, -cos) * r. Getting this sign wrong spawns the
    // whole wave behind the camera: the HUD fills with targets, one enters
    // ATTACK, and the player still sees nothing.
    const base = (this.playerYaw || 0) + Math.PI;
    const a = base + (this.rng() - 0.5) * S.arc;

    const px = this.playerPosition.x;
    const pz = this.playerPosition.z;
    let x = px + Math.sin(a) * r;
    let z = pz + Math.cos(a) * r;

    // Keep inside the hall / platform footprint.
    x = clamp(x, -40, 40);
    z = clamp(z, -22, 30);

    // Nudge off walls: if clamping moved us a long way, shrink the radius.
    const moved = Math.hypot(x - px, z - pz);
    if (moved < minR * 0.6) {
      const back = minR * 0.75;
      x = clamp(px + Math.sin(a) * back, -40, 40);
      z = clamp(pz + Math.cos(a) * back, -22, 30);
    }

    return {
      x, z,
      y: z > WORLD.platform.z0 ? WORLD.platform.y : 0,
    };
  }

  /* ---------------------------------------------------------------- */
  /*  Pooling                                                          */
  /* ---------------------------------------------------------------- */

  _obtain(type, pos) {
    for (const e of this.pool) {
      if (e.type === type && !e._inUse) {
        e._inUse = true;
        return e;
      }
    }
    const e = new Enemy(this.scene, type, pos, this);
    e._inUse = true;
    return e;
  }

  _recycle(e) {
    e._inUse = false;
    e.object.visible = false;
    e.alive = false;
  }

  /* ---------------------------------------------------------------- */
  /*  Callbacks from Enemy                                             */
  /* ---------------------------------------------------------------- */

  hasLineOfSight(from, to) {
    return this.hasLineOfSightFn(from, to);
  }

  onEnemyDeath(enemy, muzzlePos) {
    this.totalKills++;
    this.deps.audio?.playEnemyDeath(muzzlePos);
    this.deps.particles?.enemyHit(
      this._chestPoint(enemy, new THREE.Vector3()),
      new THREE.Vector3(0, 1, 0),
      true, 1.4
    );
    this.onKill?.(enemy);
  }

  /** An enemy shot at the player. */
  enemyFire(muzzlePos, playerPos, accuracy, enemy) {
    const audio = this.deps.audio;
    audio?.playEnemyShot(muzzlePos);

    this.deps.particles?.muzzleFlash(muzzlePos, 0.75);

    // Muzzle tracer toward the player, then resolve the hit.
    const tracerEnd = muzzlePos.clone().lerp(
      playerPos.clone().setY(playerPos.y + 1.1), 1);
    if (Math.random() > accuracy) {
      tracerEnd.add(new THREE.Vector3(randSigned() * 1.9, randSigned() * 1.4, randSigned() * 1.9));
    }
    this.deps.particles?.tracer(muzzlePos, tracerEnd, { speed: 170, len: 2.6, color: 0xff8a5a });

    if (Math.random() < accuracy) {
      const dmg = this.def_damage(enemy) * (0.7 + Math.random() * 0.6);
      this.deps.player.damage(dmg, enemy.position);
    }
  }

  def_damage(enemy) {
    return enemy.def.attackDamage;
  }

  _chestPoint(enemy, out) {
    const z = enemy.hitZones.find((x) => x.name === 'torso');
    return out.copy(z ? z.center : enemy.position);
  }

  /* ---------------------------------------------------------------- */
  /*  Update                                                           */
  /* ---------------------------------------------------------------- */

  update(dt, ctx) {
    this.playerPosition.copy(ctx.playerPos);
    // Used to aim the spawn arc toward wherever the player is looking.
    this.playerYaw = ctx.playerYaw ?? this.playerYaw;

    /* ---- wave scheduling ---- */
    if (this.waveActive) {
      if (this.waveIndex < 0) {
        this.waveTimer -= dt;
        if (this.waveTimer <= 0) this._beginWave(0);
      } else {
        // Staggered spawning.
        for (let i = this.spawnQueue.length - 1; i >= 0; i--) {
          this.spawnQueue[i].delay -= dt;
          if (this.spawnQueue[i].delay <= 0) {
            const s = this.spawnQueue.splice(i, 1)[0];
            this._spawn(s);
          }
        }

        if (this.spawnQueue.length === 0 && this.aliveCount === 0) {
          this.onWaveClear?.(this.waveIndex);

          if (this.waveIndex + 1 >= ENEMY.waves.length) {
            this.waveActive = false;
            this.onAllClear?.();
          } else {
            this.waveTimer = ENEMY.waves[this.waveIndex + 1].delay;
            this.waveIndex++;
          }
        }
      }
    }

    /* ---- AI ---- */
    const aiCtx = {
      playerPos: ctx.playerPos,
      playerSprinting: ctx.playerSprinting,
      playerCrouched: ctx.playerCrouched,
      playerLoud: ctx.playerSprinting || ctx.playerRecentlyFired,
      enemies: this.active,
    };

    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      e.update(dt, aiCtx);

      if (!e.alive && e.deathT > 5.0) {
        this._recycle(e);
        this.active.splice(i, 1);
      }
    }
  }

  _spawn({ type, pos }) {
    const p = pos || this._pickSpawn(type);
    const spawnPos = new THREE.Vector3(p.x, p.y || 0, p.z);
    const e = this._obtain(type, spawnPos);
    e.object.visible = true;
    e.object.position.copy(spawnPos);
    e.hp = e.maxHp;
    e.alive = true;
    e.state = ENEMY_STATE.PATROL;
    e.stateT = 0;
    e.awareness = 0;
    e.hasLOS = false;
    e.deathT = 0;
    e.poseBlend.aim = 0;
    e.poseBlend.hit = 0;
    e.flashMat.opacity = 0;
    e.velocity.set(0, 0, 0);
    e.patrolTarget.set(rand(-38, 38), 0, rand(-22, 28));
    e.patrolWait = rand(0.5, 2.0);
    e._updateHitZones();

    // Rebuild the pose immediately so it doesn't pop in.
    e._animate(0.0001);

    this.active.push(e);
    this.totalSpawned++;
    this.deps.audio?.playEnemySpawn(e.position);
    return e;
  }

  /** Nearest alive enemy — used by the HUD direction indicator. */
  nearest(pos) {
    let best = null, bestD = Infinity;
    for (const e of this.active) {
      if (!e.alive) continue;
      const d = e.position.distanceToSquared(pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }
}

export { ENEMY_STATE };
