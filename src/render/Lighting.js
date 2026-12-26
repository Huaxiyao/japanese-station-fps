/**
 * Lighting — cinematic night-station light rig (spec §14).
 *
 * Budget-aware: a small pool of dynamic point lights is re-targeted to the
 * brightest fixtures near the player each frame, so the scene can carry dozens
 * of visible light sources while only N real lights ever cost GPU time.
 * Only the key light casts shadows.
 */
import * as THREE from 'three';
import { WORLD } from '../core/Config.js';
import { clamp, damp } from '../core/Utils.js';

export class Lighting {
  constructor(scene, quality) {
    this.scene = scene;
    this.quality = quality;
    this.group = new THREE.Group();
    this.group.name = 'Lighting';
    scene.add(this.group);

    this.dynamic = [];          // pooled point lights
    this.dynamicCount = 0;
    this.emissiveMeshes = [];   // visible light sources (LED tubes etc.)
    this.flickerMats = [];
    this._sortBuf = [];

    this._buildAmbient();
    this._buildKeyLight();
    this._buildMoonFill();
    this._buildDynamicPool();
  }

  /* --------------------------- static layers --------------------------- */

  _buildAmbient() {
    // A night interior needs a modest floor of light, but not much: the read
    // should come from localised pools under the fixtures, with the volume
    // between them falling into shadow.
    this.hemi = new THREE.HemisphereLight(0x8fb0d4, 0x241c16, 0.38);
    this.hemi.position.set(0, WORLD.hall.h, 0);
    this.group.add(this.hemi);

    this.ambient = new THREE.AmbientLight(0x3a4c60, 0.14);
    this.group.add(this.ambient);
  }

  _buildKeyLight() {
    // Single shadow-casting directional light standing in for the moon plus
    // the station's high-bay LED array.
    const key = new THREE.DirectionalLight(0xcfdff5, 1.55);
    key.position.set(-26, 34, -30);
    key.target.position.set(0, 0, 4);
    key.castShadow = this.quality.shadows;

    if (key.castShadow) {
      const S = 46;
      key.shadow.mapSize.set(this.quality.shadowMap, this.quality.shadowMap);
      key.shadow.camera.left = -S;
      key.shadow.camera.right = S;
      key.shadow.camera.top = S;
      key.shadow.camera.bottom = -S;
      key.shadow.camera.near = 1;
      key.shadow.camera.far = 130;
      key.shadow.bias = -0.0008;
      key.shadow.normalBias = 0.035;
      key.shadow.radius = 2.4;
    }

    this.group.add(key);
    this.group.add(key.target);
    this.key = key;
  }

  _buildMoonFill() {
    // Cool rim from the opposite side so silhouettes read against the walls.
    const rim = new THREE.DirectionalLight(0x6e9ad8, 0.78);
    rim.position.set(34, 18, 40);
    this.group.add(rim);
    this.rim = rim;
  }

  _buildDynamicPool() {
    // PointLight.intensity is in candela (three.js physical units, r155+):
    // illuminance = intensity / distance².
    //
    // Sizing rule used throughout the world builders: a fixture ~5 m above a
    // surface at intensity I contributes I/25 of a "1.0" exposure. With
    // several fixtures overlapping, 10 cd each lands a floor around 2.0 —
    // bright but not blown. Anything higher blows out once bloom sees it.
    const n = Math.max(6, Math.min(this.quality.maxLights, 26));
    for (let i = 0; i < n; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 20, 2.0);
      l.visible = false;
      l.castShadow = false;
      this.group.add(l);
      this.dynamic.push(l);
    }
    this.dynamicCount = n;

    /*
     * Combat readability light.
     *
     * A hostile can legitimately end up in an unlit corner between two light
     * runs, and at 14-20 m a fully dark figure against a dark wall is
     * impossible to acquire. This is a dim, wide, shadowless fill that
     * follows whichever enemy is closest to the camera. It is a targeting
     * aid, not a spotlight — kept low enough not to flatten the scene's mood,
     * and faded out below ~7 m where the player's muzzle flash and the local
     * fixtures already do the job.
     */
    this.focus = new THREE.PointLight(0xcfe0ff, 0, 20, 1.7);
    this.focus.castShadow = false;
    this.group.add(this.focus);
    this._focusTarget = null;
  }

  /**
   * @param {THREE.Vector3|null} aimPoint world position to key the fill light
   */
  setFocusTarget(aimPoint) {
    this._focusTarget = aimPoint || null;
  }

  /* --------------------------- fixtures --------------------------- */

  /**
   * Register a visible, emissive light source. Nearest ones to the camera get
   * promoted to real PointLights each frame.
   */
  registerFixture({ position, color = 0xffffff, intensity = 1.0, distance = 16, mesh = null, flicker = false }) {
    this.emissiveMeshes.push({
      position: position.clone(),
      color: new THREE.Color(color),
      intensity,
      distance,
      mesh,
      flicker,
      phase: Math.random() * 10,
    });
    if (flicker && mesh && mesh.material) this.flickerMats.push(mesh.material);
    return position;
  }

  /* --------------------------- per-frame --------------------------- */

  update(dt, camera) {
    // --- flicker ---
    const t = performance.now() / 1000;
    for (const m of this.flickerMats) {
      const n = Math.sin(t * 21.3) * 0.5 + Math.sin(t * 7.7) * 0.3 + Math.sin(t * 43.1) * 0.2;
      const dip = ((t * 1.7) % 1) < 0.012 ? 0.15 : 1;
      m.emissiveIntensity = 1.7 * (0.8 + n * 0.2) * dip;
      m.opacity = 1;
    }

    // --- combat focus fill ---
    if (this.focus) {
      const ft = this._focusTarget;
      if (!ft) {
        this.focus.intensity = damp(this.focus.intensity, 0, 10, dt);
      } else {
        // Just above the chest, so it keys the torso rather than the floor.
        this.focus.position.set(ft.x, ft.y + 1.25, ft.z);
        const d = this.focus.position.distanceTo(camera.position);
        // Ramp in from 7 m (muzzle flash covers close range), hold through
        // engagement distance, fade out past 34 m.
        const near = clamp((d - 7) / 5, 0, 1);
        const far = 1 - clamp((d - 34) / 10, 0, 1);
        this.focus.intensity = damp(this.focus.intensity, 6.0 * near * far, 8, dt);
      }
    }

    // --- promote the nearest fixtures to real lights ---
    const cam = camera.position;
    const buf = this._sortBuf;
    buf.length = 0;
    for (let i = 0; i < this.emissiveMeshes.length; i++) buf.push(this.emissiveMeshes[i]);

    const maxD = 44;
    const picked = [];
    for (let i = 0; i < buf.length; i++) {
      const f = buf[i];
      const d2 = f.position.distanceToSquared(cam);
      if (d2 > maxD * maxD) continue;
      picked.push({ f, d2 });
      if (picked.length > 220) break;
    }
    picked.sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < this.dynamic.length; i++) {
      const light = this.dynamic[i];
      const pick = picked[i];
      if (!pick || light.userData.forceOff) { light.visible = false; light.intensity = 0; continue; }
      const f = pick.f;
      light.visible = true;
      light.position.copy(f.position);
      light.color.copy(f.color);
      light.distance = f.distance;
      // Fade out at the edge of the selection radius so lights never pop.
      const dist = Math.sqrt(pick.d2);
      const fade = 1 - Math.min(1, Math.max(0, (dist - maxD * 0.72) / (maxD * 0.28)));
      const flick = f.flicker ? (0.55 + 0.45 * (Math.sin(t * 19 + f.phase) * 0.5 + 0.5)) : 1;
      light.intensity = f.intensity * fade * flick;
    }
  }

  /** Keep the shadow frustum centred on the player. */
  followShadow(target) {
    if (!this.key || !this.key.castShadow) return;
    this.key.position.set(target.x - 26, 34, target.z - 30);
    this.key.target.position.set(target.x, 0, target.z + 4);
    this.key.target.updateMatrixWorld();
  }

  setQuality(q) {
    this.quality = q;
    this.key.castShadow = q.shadows;
    if (q.shadows) this.key.shadow.mapSize.set(q.shadowMap, q.shadowMap);
    if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; }
  }
}
