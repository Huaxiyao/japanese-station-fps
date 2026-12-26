/**
 * Combat — the raycast shot pipeline (spec §27 / §29).
 *
 * Camera → crosshair → ray → world geometry + enemy hitboxes → damage.
 *
 * Each enemy exposes several spherical hit zones (head / torso / limbs) so
 * headshots are a real aim skill rather than a scripted event.
 */
import * as THREE from 'three';
import { randSigned, clamp } from '../core/Utils.js';
import { SURFACE } from '../core/Utils.js';

const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _point = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _tmp = new THREE.Vector3();

export class Combat {
  constructor(scene, camera, { world, enemies, particles, rig, postfx, audio, decals }) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.enemies = enemies;
    this.particles = particles;
    this.rig = rig;
    this.postfx = postfx;
    this.audio = audio;
    this.decals = decals || particles.decals;

    // Only meshes tagged as bullet-blockers are raycast against.
    this.blockers = [];
    this._raycaster = new THREE.Raycaster();
    this._raycaster.far = 300;

    this.shotsFired = 0;
    this.shotsHit = 0;
    this.headshots = 0;
    this.kills = 0;

    this.onHit = null;      // (enemy, zone, damage, point)
    this.onKill = null;     // (enemy)
  }

  /**
   * Collect the meshes a bullet can actually stop against.
   *
   * Deliberately excludes:
   *   - anything parented to the camera (the first-person weapon viewmodel —
   *     a bullet must never hit the shooter's own gun)
   *   - InstancedMesh (shell casings, tracers, decals, shelf products) —
   *     these are effects, not geometry
   *   - Points / Sprite / Line (particles, flashes, signage glow)
   *   - anything explicitly flagged userData.noRaycast
   */
  registerBlockers(root) {
    const cameraRoot = this.camera;

    root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.isInstancedMesh) return;          // decals, tracers, casings, products
      if (o.userData.noRaycast) return;

      // Walk up: if the camera is an ancestor, this is viewmodel geometry.
      let p = o;
      while (p) {
        if (p === cameraRoot) return;
        p = p.parent;
      }

      o.userData.bulletBlocker = true;
      this.blockers.push(o);
    });
  }

  get accuracy() {
    return this.shotsFired ? this.shotsHit / this.shotsFired : 0;
  }

  reset() {
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.headshots = 0;
    this.kills = 0;
    this.decals?.clear();
  }

  /**
   * Fire one shot.
   * @param {THREE.Vector3} muzzleWorld muzzle position for the tracer origin
   * @param {object} def weapon definition
   */
  fire(muzzleWorld, def, { onTracer = true } = {}) {
    this.shotsFired++;

    const camera = this.camera;
    camera.getWorldPosition(_origin);
    camera.getWorldQuaternion(_tmp2Q);

    // Base direction: straight down the camera axis, then spread.
    _dir.set(0, 0, -1).applyQuaternion(_tmp2Q);

    let anyHit = false;
    let anyKill = false;
    let headshot = false;

    for (let p = 0; p < def.pellets; p++) {
      // Per-pellet spread.
      const d = _tmp.copy(_dir);
      if (def.pellets > 1) {
        // Shotgun: uniform disc.
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * def.spread;
        const up = _tmp2V.set(0, 1, 0).applyQuaternion(_tmp2Q);
        const right = _tmp3V.set(1, 0, 0).applyQuaternion(_tmp2Q);
        d.addScaledVector(up, Math.cos(a) * r).addScaledVector(right, Math.sin(a) * r).normalize();
      } else {
        const s = def.spread;
        d.x += randSigned() * s;
        d.y += randSigned() * s;
        d.z += randSigned() * s;
        d.normalize();
      }

      const res = this._castRay(_origin, d, def.range);

      if (onTracer) {
        const end = res.hit ? _point.clone() : _origin.clone().addScaledVector(d, def.range);
        this.particles.tracer(muzzleWorld, end, {
          speed: def.id === 'shotgun' ? 190 : 320,
          len: def.id === 'shotgun' ? 2.2 : 4.2,
        });
      }

      if (!res.hit) continue;

      if (res.enemy) {
        anyHit = true;
        if (res.zone === 'head') headshot = true;
        this.shotsHit++;
        if (res.zone === 'head') this.headshots++;

        const dmg = res.zone === 'head' ? def.damage * def.headMult
          : res.zone === 'legs' ? def.damage * def.legMult
          : def.damage;

        const killed = res.enemy.takeDamage(dmg, _point, _normal, res.zone);
        this.particles.enemyHit(_point, _normal, res.zone === 'head', 1);
        this.audio?.playEnemyHit(res.zone === 'head');
        if (killed) {
          anyKill = true;
          this.kills++;
        }
        this.onHit?.(res.enemy, res.zone, dmg, _point, killed);
      } else {
        // World surface impact.
        this.particles.impact(_point, _normal, res.surface || SURFACE.CONCRETE, 1);
        this.audio?.playImpact(res.surface || SURFACE.CONCRETE, _point);
      }
    }

    if (anyHit) this.onHitAny?.(headshot, anyKill);
    return { anyHit, anyKill, headshot };
  }

  /**
   * Cast against enemies first (they are the priority target), then world.
   */
  _castRay(origin, dir, maxDist) {
    let bestT = maxDist;
    let bestEnemy = null;
    let bestZone = null;

    /* --- enemies --- */
    const list = this.enemies.active;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;

      const zones = e.hitZones;
      for (let z = 0; z < zones.length; z++) {
        const zone = zones[z];
        const t = raySphere(origin, dir, zone.center, zone.radius);
        if (t >= 0 && t < bestT) {
          bestT = t;
          bestEnemy = e;
          bestZone = zone.name;
        }
      }
    }

    if (bestEnemy) {
      _point.copy(dir).multiplyScalar(bestT).add(origin);
      _normal.subVectors(_point, bestEnemy.hitZones.find((z) => z.name === bestZone).center).normalize();
      return { hit: true, enemy: bestEnemy, zone: bestZone, point: _point };
    }

    /* --- world geometry --- */
    this._raycaster.set(origin, dir);
    this._raycaster.far = maxDist;
    const hits = this._raycaster.intersectObjects(this.blockers, false);

    if (hits.length) {
      const h = hits[0];
      _point.copy(h.point);
      if (h.face) {
        _normal.copy(h.face.normal).transformDirection(h.object.matrixWorld).normalize();
      } else {
        _normal.copy(dir).negate();
      }
      const surface = h.object.userData.surface || inferSurface(h.object);
      return { hit: true, enemy: null, zone: null, point: _point, normal: _normal, surface, object: h.object };
    }

    return { hit: false };
  }

  /** A quick "is something in front of me" query used by enemy line-of-sight. */
  hasLineOfSight(from, to, blockers = this.blockers) {
    _tmp.subVectors(to, from);
    const dist = _tmp.length();
    if (dist < 0.01) return true;
    _tmp.multiplyScalar(1 / dist);
    this._raycaster.set(from, _tmp);
    this._raycaster.far = dist - 0.35;
    const hits = this._raycaster.intersectObjects(blockers, false);
    return hits.length === 0;
  }

  /** Nearest non-dead enemy within range, ignoring line of sight. */
  nearestEnemy(pos, maxDist = Infinity) {
    let best = null, bestD = maxDist * maxDist;
    for (const e of this.enemies.active) {
      if (!e.alive) continue;
      const d = e.position.distanceToSquared(pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const _tmp2Q = new THREE.Quaternion();
const _tmp2V = new THREE.Vector3();
const _tmp3V = new THREE.Vector3();

/** Ray/sphere intersection. Returns t along the ray or -1. */
function raySphere(origin, dir, center, radius) {
  const ox = origin.x - center.x, oy = origin.y - center.y, oz = origin.z - center.z;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  if (c > 0 && b > 0) return -1;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  let t = -b - sq;
  if (t < 0) t = -b + sq;
  return t < 0 ? -1 : t;
}

/** Fallback surface classification from material name / colour. */
function inferSurface(obj) {
  const m = obj.material;
  if (!m) return SURFACE.CONCRETE;
  const name = (m.name || '').toLowerCase();
  if (name.includes('metal') || name.includes('steel') || name.includes('chrome') || name.includes('gun')) return SURFACE.METAL;
  if (name.includes('wood')) return SURFACE.WOOD;
  if (name.includes('glass')) return SURFACE.GLASS;
  return SURFACE.CONCRETE;
}
