/**
 * ConvenienceStore — the original-brand station kiosk (spec §18).
 *
 * "駅市場 / STATION MARKET" — deliberately not a real chain.
 * Warm 2900K interior lighting is the scene's colour anchor against the
 * cold 6000K platform lighting, and its emissive interior is visible from
 * across the hall through the glazing.
 */
import * as THREE from 'three';
import * as M from './Materials.js';
import * as S from './Signage.js';
import { mesh, roundedBox, makeRNG, SURFACE } from '../core/Utils.js';

const WARM = 0xffb960;

export class ConvenienceStore {
  /**
   * @param {object} opts
   *   x, z      – footprint origin
   *   rotY      – facing
   *   w, d, h   – interior size
   *   shelves   – shelf count (quality dependent)
   */
  constructor(scene, quality, props, lighting, colliders, opts = {}) {
    this.scene = scene;
    this.quality = quality;
    this.props = props;
    this.lighting = lighting;
    this.colliders = colliders;

    this.x = opts.x ?? -14;
    this.z = opts.z ?? -12.5;
    this.rotY = opts.rotY ?? 0;
    this.w = opts.w ?? 9.0;
    this.d = opts.d ?? 6.4;
    this.h = opts.h ?? 3.1;
    this.shelfCount = quality.storeShelves;

    this.group = new THREE.Group();
    this.group.name = 'ConvenienceStore';
    scene.add(this.group);

    this.rng = makeRNG(0x51e7a);
    this.openDoors = 0;

    this._build();
  }

  _build() {
    const { w, d, h } = this;

    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.rotY;

    this._shell();
    this._glazing();
    this._interior();
    this._shelves();
    this._counter();
    this._chillers();
    this._signage();
    this._doorAnimation();
  }

  /* ------------------------------ shell ------------------------------ */

  _shell() {
    const { w, d, h } = this;
    const t = 0.18;

    // Floor.
    const floor = mesh(new THREE.PlaneGeometry(w, d),
      new THREE.MeshPhysicalMaterial({
        color: 0xd9d2c6, roughness: 0.18, metalness: 0.04,
        clearcoat: 0.8, clearcoatRoughness: 0.12, envMapIntensity: 1.2,
      }), { pos: [0, 0.01, 0], cast: false });
    floor.rotation.x = -Math.PI / 2;
    floor.userData.collide = false;
    this.group.add(floor);

    // Walls (interior-facing boxes).
    const wallMat = M.storeShell();
    this.group.add(mesh(roundedBox(w + t * 2, h, t, 0.02), wallMat,
      { pos: [0, h / 2, -d / 2 - t / 2] }));
    this.group.add(mesh(roundedBox(t, h, d, 0.02), wallMat, { pos: [-w / 2 - t / 2, h / 2, 0] }));
    this.group.add(mesh(roundedBox(t, h, d, 0.02), wallMat, { pos: [w / 2 + t / 2, h / 2, 0] }));

    // Ceiling — recessed warm panels.
    this.group.add(mesh(new THREE.BoxGeometry(w + t * 2, t, d + t * 2), M.storeShell(),
      { pos: [0, h + t / 2, 0] }));

    const panelGeo = new THREE.PlaneGeometry(1.9, 0.9);
    const panelMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xfff0d2).multiplyScalar(1.5),
    });
    this.ceilPanels = [];
    for (let ix = -1; ix <= 1; ix++) {
      for (let iz = -1; iz <= 1; iz++) {
        const p = mesh(panelGeo, panelMat, {
          pos: [ix * (w / 3.3), h - 0.012, iz * (d / 3.2)], rot: [Math.PI / 2, 0, 0],
          cast: false, receive: false,
        });
        p.userData.collide = false;
        this.group.add(p);
        this.ceilPanels.push(p);
        this.lighting?.registerFixture({
          position: new THREE.Vector3(
            this.x + p.position.x * Math.cos(this.rotY) + p.position.z * Math.sin(this.rotY),
            h - 0.2,
            this.z - p.position.x * Math.sin(this.rotY) + p.position.z * Math.cos(this.rotY)),
          color: WARM, intensity: 7, distance: 8,
        });
      }
    }

    // Exterior fascia box.
    const fascia = mesh(roundedBox(w + 0.5, 0.9, d * 0.5, 0.06), M.storeShell(),
      { pos: [0, h + 0.55, -d * 0.16] });
    this.group.add(fascia);
  }

  /* ------------------------------ glazing ------------------------------ */

  _glazing() {
    const { w, d, h } = this;
    const sillH = 1.0;
    const glassH = h - sillH - 0.42;

    // Front window band (either side of the automatic doors).
    const doorW = 2.6;
    const sideW = (w - doorW) / 2;
    for (const s of [-1, 1]) {
      const cx = s * (doorW / 2 + sideW / 2);
      const pane = mesh(new THREE.PlaneGeometry(sideW, glassH),
        M.glass({ rough: 0.02, tinted: false }),
        { pos: [cx, sillH + glassH / 2, d / 2], cast: false, receive: false });
      pane.userData.collide = false;
      this.group.add(pane);
      // Mullions.
      const mull = Math.max(1, Math.round(sideW / 1.3));
      for (let i = 0; i <= mull; i++) {
        this.group.add(mesh(roundedBox(0.05, glassH, 0.08, 0.01), M.chrome(),
          { pos: [cx - sideW / 2 + (sideW / mull) * i, sillH + glassH / 2, d / 2], cast: false }));
      }
      // Sill + header.
      this.group.add(mesh(roundedBox(sideW, sillH, 0.1, 0.02), M.plasticWhite(),
        { pos: [cx, sillH / 2, d / 2], cast: false }));
      this.group.add(mesh(roundedBox(sideW, 0.16, 0.12, 0.02), M.gunmetal(),
        { pos: [cx, sillH + glassH + 0.06, d / 2], cast: false }));
    }

    // Automatic sliding doors.
    this.doorL = mesh(new THREE.PlaneGeometry(doorW / 2 - 0.04, h - 0.5),
      M.glass({ rough: 0.02 }), { pos: [-doorW / 4, (h - 0.5) / 2, d / 2], cast: false, receive: false });
    this.doorR = mesh(new THREE.PlaneGeometry(doorW / 2 - 0.04, h - 0.5),
      M.glass({ rough: 0.02 }), { pos: [doorW / 4, (h - 0.5) / 2, d / 2], cast: false, receive: false });
    this.doorL.userData.collide = false;
    this.doorR.userData.collide = false;
    this.group.add(this.doorL, this.doorR);

    // Door frame + threshold light.
    this.group.add(mesh(roundedBox(0.08, h, 0.14, 0.02), M.chrome(),
      { pos: [0, h / 2, d / 2], cast: false }));
    this.group.add(mesh(new THREE.BoxGeometry(doorW, 0.03, 0.14), M.ledWarm(1.0),
      { pos: [0, h - 0.24, d / 2], cast: false }));

    // Half-height side walls (exterior), keeping the interior partially visible.
    for (const s of [-1, 1]) {
      this.group.add(mesh(roundedBox(0.14, sillH, d, 0.02), M.storeShell(),
        { pos: [s * (w / 2 + 0.07), sillH / 2, 0] }));
    }
  }

  /* ------------------------------ interior ------------------------------ */

  _interior() {
    const { w, d, h } = this;
    const rng = this.rng;

    // Back wall warm accent band.
    const band = mesh(new THREE.PlaneGeometry(w * 0.9, 0.5),
      new THREE.MeshStandardMaterial({
        color: 0xd8342b, roughness: 0.5, metalness: 0.05,
        emissive: 0x2a0806, emissiveIntensity: 1,
      }), { pos: [0, h - 1.1, -d / 2 + 0.02], cast: false });
    this.group.add(band);

    // Aisle strip lights along the ceiling centre.
    for (let i = -1; i <= 1; i++) {
      this.group.add(mesh(new THREE.BoxGeometry(0.14, 0.03, d * 0.8), M.ledWarm(1.2),
        { pos: [i * 1.9, h - 0.03, 0], cast: false }));
    }
  }

  /* ------------------------------ shelving ------------------------------ */

  _shelves() {
    const { w, d, h } = this;
    const rng = this.rng;
    const n = this.shelfCount;
    const wallX = w / 2 - 0.75;

    const shelfBody = mesh(roundedBox(0.55, 1.75, 4.6, 0.03), M.plasticWhite(),
      { pos: [-wallX, 0.875, -0.4] });
    this.group.add(shelfBody);

    // Product rows: instanced boxes for cheapness.
    const prodGeo = new THREE.BoxGeometry(0.1, 0.19, 0.08);
    const count = Math.min(900, n * 5 * 14);
    const prodMat = M.plasticWhite().clone();
    prodMat.vertexColors = false;

    const inst = new THREE.InstancedMesh(prodGeo, M.plasticWhite(), count);
    inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    inst.castShadow = false;
    inst.receiveShadow = true;

    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    let k = 0;
    const rows = 5, perRow = 14;

    for (const side of [-1, 1]) {
      for (let r = 0; r < rows; r++) {
        const y = 0.42 + r * 0.31;
        // Shelf plate.
        this.group.add(mesh(new THREE.BoxGeometry(0.58, 0.02, 4.6), M.plasticWhite(),
          { pos: [side * wallX, y, -0.4], cast: false }));
        // Price rail.
        this.group.add(mesh(new THREE.PlaneGeometry(4.5, 0.05),
          new THREE.MeshStandardMaterial({
            color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.6,
            map: S.shelfLabel('¥120', r * 3 + side + 5, 128, 24), roughness: 0.6,
          }), { pos: [side * wallX, y + 0.015, -0.4], rot: [0, side > 0 ? -Math.PI / 2 : Math.PI / 2, 0], cast: false }));

        for (let c = 0; c < perRow && k < count; c++) {
          const z = -2.5 + (c / (perRow - 1)) * 4.2;
          m4.makeTranslation(
            side * (wallX - 0.06 + (rng() - 0.5) * 0.06),
            y + 0.11,
            z + (rng() - 0.5) * 0.04
          );
          inst.setMatrixAt(k, m4);
          col.setHSL(rng(), 0.62, 0.42 + rng() * 0.22);
          inst.setColorAt(k, col);
          k++;
        }
      }
    }
    inst.count = k;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.userData.collide = false;
    this.group.add(inst);

    // Wire backing.
    this.group.add(mesh(new THREE.PlaneGeometry(4.6, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x9aa2aa, roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide }),
      { pos: [-wallX - 0.29, 1.05, -0.4], cast: false }));
    this.group.add(mesh(new THREE.PlaneGeometry(4.6, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x9aa2aa, roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide }),
      { pos: [wallX + 0.29, 1.05, -0.4], cast: false }));

    // Aisle shelving unit in the middle.
    const mid = mesh(roundedBox(1.1, 1.5, 3.4, 0.04), M.plasticWhite(), { pos: [0, 0.75, 0.5] });
    this.group.add(mid);
    for (let r = 0; r < 4; r++) {
      this.group.add(mesh(new THREE.BoxGeometry(1.16, 0.02, 3.4), M.plasticWhite(),
        { pos: [0, 0.4 + r * 0.36, 0.5], cast: false }));
    }
    const midProd = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.22, 0.1), M.plasticWhite(), 240);
    midProd.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(240 * 3), 3);
    let mk = 0;
    for (let r = 0; r < 4; r++) {
      for (let s = -1; s <= 1; s += 2) {
        for (let c = 0; c < 15 && mk < 240; c++) {
          m4.makeTranslation(s * 0.3, 0.4 + r * 0.36 + 0.12, -1.0 + c * 0.22);
          midProd.setMatrixAt(mk, m4);
          col.setHSL(rng(), 0.6, 0.4 + rng() * 0.24);
          midProd.setColorAt(mk, col);
          mk++;
        }
      }
    }
    midProd.count = mk;
    midProd.instanceMatrix.needsUpdate = true;
    if (midProd.instanceColor) midProd.instanceColor.needsUpdate = true;
    midProd.userData.collide = false;
    this.group.add(midProd);
  }

  /* ------------------------------ counter ------------------------------ */

  _counter() {
    const { w, d, h } = this;
    const z = d / 2 - 1.5;
    const cw = 2.6;

    // Cabinet.
    const cab = mesh(roundedBox(cw, 0.95, 0.7, 0.04),
      M.wood(), { pos: [-w / 4, 0.475, z] });
    this.group.add(cab);
    // Counter top.
    this.group.add(mesh(roundedBox(cw + 0.16, 0.07, 0.86, 0.02), M.gunmetal(),
      { pos: [-w / 4, 0.985, z] }));
    // Back counter + shelves.
    this.group.add(mesh(roundedBox(cw, 1.5, 0.5, 0.04), M.plasticWhite(),
      { pos: [-w / 4, 0.75, z - 1.4] }));
    for (let i = 0; i < 3; i++) {
      this.group.add(mesh(new THREE.BoxGeometry(cw, 0.03, 0.34), M.plasticWhite(),
        { pos: [-w / 4, 1.2 + i * 0.36, z - 1.22], cast: false }));
    }

    // Register.
    this.group.add(mesh(roundedBox(0.4, 0.32, 0.3, 0.04), M.plasticDark(),
      { pos: [-w / 4 + 0.5, 1.19, z + 0.05] }));
    const regScreen = mesh(new THREE.PlaneGeometry(0.32, 0.2),
      new THREE.MeshBasicMaterial({ color: 0x2a6a8a }), { pos: [-w / 4 + 0.5, 1.32, z - 0.1], rot: [-0.4, 0, 0], cast: false });
    this.group.add(regScreen);

    // Coffee machine + hot food case.
    this.group.add(mesh(roundedBox(0.7, 0.6, 0.5, 0.05), M.gunmetal(),
      { pos: [-w / 4 - 0.8, 1.3, z - 1.1] }));
    this.group.add(mesh(roundedBox(0.6, 0.55, 0.45, 0.05), M.gunmetal(),
      { pos: [w / 4 - 0.9, 1.28, z - 1.2] }));
    this.group.add(mesh(new THREE.PlaneGeometry(0.5, 0.4), M.ledWarm(1.1),
      { pos: [w / 4 - 0.9, 1.3, z - 0.96], cast: false }));

    // Basket stack.
    for (let i = 0; i < 5; i++) {
      this.group.add(mesh(roundedBox(0.42, 0.11, 0.3, 0.03),
        i % 2 ? M.plasticDark() : M.gunmetal(),
        { pos: [w / 4 - 1.7, 1.08 + i * 0.1, z + 0.2], cast: false }));
    }

    // Collision volumes in world space.
    this._registerWorldCollider(cab, SURFACE.WOOD);
  }

  /* ------------------------------ chillers ------------------------------ */

  _chillers() {
    const { w, d, h } = this;
    const z = -d / 2 + 0.55;

    for (let i = 0; i < 3; i++) {
      const cx = -w / 2 + 1.3 + i * ((w - 2.6) / 2);
      const body = mesh(roundedBox(1.9, 2.0, 0.72, 0.05), M.plasticWhite(),
        { pos: [cx, 1.0, z] });
      this.group.add(body);

      // Glass doors with cold blue interior glow.
      for (const s of [-1, 1]) {
        const gz = z + 0.37;
        const pane = mesh(new THREE.PlaneGeometry(0.86, 1.5),
          M.glass({ rough: 0.06, tinted: true }), { pos: [cx + s * 0.47, 1.15, gz], cast: false, receive: false });
        pane.userData.collide = false;
        this.group.add(pane);
      }
      const inner = mesh(new THREE.PlaneGeometry(1.78, 1.52),
        new THREE.MeshBasicMaterial({ color: 0x9fd8e8 }),
        { pos: [cx, 1.15, z - 0.33], cast: false, receive: false });
      this.group.add(inner);

      // Drink bottles behind the glass.
      const rng = this.rng;
      const bottleGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.19, 7);
      const inst = new THREE.InstancedMesh(bottleGeo, M.plasticWhite(), 96);
      inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(96 * 3), 3);
      const m4 = new THREE.Matrix4(); const col = new THREE.Color();
      let k = 0;
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 12; c++) {
          m4.makeTranslation(cx - 0.78 + c * 0.142, 0.62 + r * 0.32, z - 0.3 + (rng() - 0.5) * 0.06);
          inst.setMatrixAt(k, m4);
          col.setHSL(0.5 + rng() * 0.14, 0.68, 0.42 + rng() * 0.2);
          inst.setColorAt(k, col);
          k++;
        }
      }
      inst.count = k;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.userData.collide = false;
      this.group.add(inst);

      // Header sign.
      this.group.add(mesh(new THREE.PlaneGeometry(1.86, 0.22),
        new THREE.MeshBasicMaterial({ color: 0xd8f0ff }), { pos: [cx, 2.12, z + 0.37], cast: false }));

      this.lighting?.registerFixture({
        position: this._world(cx, 1.3, z + 0.6),
        color: 0x9fd8ff, intensity: 4, distance: 6,
      });
    }
  }

  /* ------------------------------ signage ------------------------------ */

  _signage() {
    const { w, d, h } = this;
    const fascia = mesh(new THREE.PlaneGeometry(w * 0.92, 0.74),
      S.emissiveMat(S.storeFascia(), 1.25, 0x0a0a0a),
      { pos: [0, h + 0.55, d * -0.16 + 0.19], cast: false });
    this.group.add(fascia);

    // Hanging blade sign over the entrance.
    const blade = new THREE.Group();
    blade.add(mesh(roundedBox(2.2, 0.62, 0.08, 0.02), M.gunmetal(), { pos: [0, 0, 0] }));
    for (const s of [-1, 1]) {
      blade.add(mesh(new THREE.PlaneGeometry(2.1, 0.54),
        S.emissiveMat(S.storeFascia(), 1.1, 0x0a0a0a), { pos: [0, 0, s * 0.045], cast: false }));
    }
    blade.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.9, 6), M.gunmetal(),
      { pos: [0, 0.76, 0], cast: false }));
    blade.position.set(0, h - 0.55, d / 2 - 0.35);
    blade.userData.collide = false;
    this.group.add(blade);

    this.lighting?.registerFixture({
      position: this._world(0, h + 0.55, d / 2 + 0.4),
      color: WARM, intensity: 6, distance: 9,
    });
  }

  /* ------------------------------ helpers ------------------------------ */

  _world(lx, ly, lz) {
    const c = Math.cos(this.rotY), s = Math.sin(this.rotY);
    return new THREE.Vector3(
      this.x + lx * c + lz * s,
      ly,
      this.z - lx * s + lz * c
    );
  }

  _registerWorldCollider(obj, surface) {
    obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(obj);
    if (isFinite(box.min.x)) this.colliders.push({ min: box.min, max: box.max, surface });
  }

  _doorAnimation() {
    // Doors are posed statically at ~70% open; the class exposes a setter so
    // gameplay can nudge them (e.g. when the player pushes through).
    this.setDoorOpen(0.7);
  }

  setDoorOpen(t) {
    this.openDoors = t;
    const w = this.doorL.geometry.parameters.width;
    this.doorL.position.x = -w / 2 - w / 2 * t + 0.02;
    this.doorR.position.x = w / 2 + w / 2 * t - 0.02;
  }
}
