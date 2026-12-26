/**
 * Station — the full environment (spec §17 / §20).
 *
 * Layout, looking down the +Z axis:
 *
 *      -Z  ┌──────────────────────────────────────────┐
 *          │  tunnel mouth / north wall               │
 *          │                                          │
 *          │        CONCOURSE  (marble, y = 0)        │
 *          │   gates · tickets · store · billboards   │
 *          │                                          │
 *    +Z   ├─────── escalator bank ───────────────────┤
 *          │  PLATFORM  (y = 1.15, tactile strip)     │
 *          │  screen doors                            │
 *          │  TRACK  (y = 0.15, rails at ±0.72)       │
 *      +Z  └──────────────────────────────────────────┘
 */
import * as THREE from 'three';
import * as M from './Materials.js';
import * as S from './Signage.js';
import { Props } from './Props.js';
import { ConvenienceStore } from './ConvenienceStore.js';
import { mesh, roundedBox, makeRNG, SURFACE } from '../core/Utils.js';
import { WORLD } from '../core/Config.js';

export class Station {
  constructor(scene, quality, lighting) {
    this.scene = scene;
    this.quality = quality;
    this.lighting = lighting;
    this.colliders = [];
    this.rng = makeRNG(0x5a7109);

    this.group = new THREE.Group();
    this.group.name = 'Station';
    scene.add(this.group);

    this.props = new Props(scene, quality, this.colliders, lighting);
    this.ledBoards = [];
    this.fog = null;

    this._buildFloor();
    this._buildWalls();
    this._buildCeiling();
    this._buildColumns();
    this._buildEscalators();
    this._buildPlatform();
    this._buildTracks();
    this._buildPlatformDoors();
    this._buildConcourseFurniture();
    this._buildDisplays();
    this._buildFog();

    this.store = new ConvenienceStore(scene, quality, this.props, lighting, this.colliders, {
      x: -13.5, z: -12.0, rotY: 0, w: 9, d: 6.4, h: 3.1,
    });
  }

  /* ---------------------------------------------------------------- */
  /*  Floor                                                            */
  /* ---------------------------------------------------------------- */

  _buildFloor() {
    const { w, d, h } = WORLD.hall;

    // Main concourse slab.
    const floor = mesh(new THREE.PlaneGeometry(w + 8, d + 10), M.floorMarble(),
      { pos: [0, 0, -3], cast: false });
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.userData.collide = false;
    floor.userData.surface = SURFACE.TILE;
    this.group.add(floor);

    // Inlaid dark stone border — a classic station detail.
    const borderMat = new THREE.MeshPhysicalMaterial({
      color: 0x2c3138, roughness: 0.24, metalness: 0.12,
      clearcoat: 0.6, envMapIntensity: 1.4,
    });
    for (let i = 0; i < 2; i++) {
      const inset = i * 1.1;
      const ring = new THREE.Shape();
      const ow = w / 2 - inset, od = d / 2 - inset;
      ring.moveTo(-ow, -od); ring.lineTo(ow, -od); ring.lineTo(ow, od); ring.lineTo(-ow, od); ring.closePath();
      const hole = new THREE.Path();
      const iw = ow - 0.34, id = od - 0.34;
      hole.moveTo(-iw, -id); hole.lineTo(-iw, id); hole.lineTo(iw, id); hole.lineTo(iw, -id); hole.closePath();
      ring.holes.push(hole);
      const geo = new THREE.ShapeGeometry(ring);
      geo.rotateX(-Math.PI / 2);
      const m = mesh(geo, borderMat, { pos: [0, 0.006 + i * 0.002, -3], cast: false });
      m.userData.collide = false;
      m.userData.surface = SURFACE.TILE;
      this.group.add(m);
    }

    // Escalator landing.
    const landing = mesh(new THREE.PlaneGeometry(30, 8), M.floorTile(),
      { pos: [0, 0.004, 12.5], cast: false });
    landing.rotation.x = -Math.PI / 2;
    landing.receiveShadow = true;
    landing.userData.collide = false;
    landing.userData.surface = SURFACE.TILE;
    this.group.add(landing);
  }

  /* ---------------------------------------------------------------- */
  /*  Walls                                                            */
  /* ---------------------------------------------------------------- */

  _buildWalls() {
    const { w, d, h } = WORLD.hall;
    const wallMat = M.concreteWall();

    // North wall (behind the player spawn).
    const north = mesh(new THREE.BoxGeometry(w + 8, h, 0.6), wallMat,
      { pos: [0, h / 2, -d / 2 - 4.6] });
    this.group.add(north);
    this._wallCollider(north, SURFACE.CONCRETE);

    // Side walls.
    for (const s of [-1, 1]) {
      const wall = mesh(new THREE.BoxGeometry(0.6, h, d + 22), wallMat,
        { pos: [s * (w / 2 + 3.4), h / 2, 2] });
      this.group.add(wall);
      this._wallCollider(wall, SURFACE.CONCRETE);

      // Wall pilasters.
      for (let i = -3; i <= 5; i++) {
        const p = mesh(new THREE.BoxGeometry(0.22, h - 0.4, 0.34), M.concreteWall(),
          { pos: [s * (w / 2 + 3.0), (h - 0.4) / 2, i * 4.2 + 2] });
        this.group.add(p);
      }

      // High clerestory glazing.
      const glass = mesh(new THREE.PlaneGeometry(d + 18, 1.7), M.glassCheap(),
        { pos: [s * (w / 2 + 3.05), h - 1.4, 2], rot: [0, s > 0 ? -Math.PI / 2 : Math.PI / 2, 0], cast: false });
      glass.userData.collide = false;
      this.group.add(glass);
    }

    // South wall separating concourse from platform, with a central opening.
    const openW = 26;
    for (const s of [-1, 1]) {
      const segW = (w + 8 - openW) / 2;
      const seg = mesh(new THREE.BoxGeometry(segW, h, 0.5), wallMat,
        { pos: [s * (openW / 2 + segW / 2), h / 2, 15.6] });
      this.group.add(seg);
      this._wallCollider(seg, SURFACE.CONCRETE);
    }
    // Header above the opening.
    const header = mesh(new THREE.BoxGeometry(openW, h - 4.2, 0.5), wallMat,
      { pos: [0, 4.2 + (h - 4.2) / 2, 15.6] });
    this.group.add(header);
    this._wallCollider(header, SURFACE.CONCRETE);

    // Tunnel mouths flanking the platform.
    for (const s of [-1, 1]) {
      const tunnel = mesh(new THREE.CylinderGeometry(4.4, 4.4, 14, 20, 1, true, 0, Math.PI),
        new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.95, side: THREE.BackSide }),
        { pos: [0, 4.6, s * 62], rot: [Math.PI / 2, 0, s > 0 ? 0 : Math.PI] });
      tunnel.userData.collide = false;
      this.group.add(tunnel);

      const mouth = mesh(new THREE.RingGeometry(4.2, 4.5, 24), M.gunmetal(),
        { pos: [0, 4.6, s * 55.2], rot: [0, 0, s > 0 ? 0 : Math.PI] });
      mouth.userData.collide = false;
      this.group.add(mouth);

      // Distant tunnel glow so the train's approach reads.
      const glow = mesh(new THREE.CircleGeometry(3.9, 20),
        new THREE.MeshBasicMaterial({ color: 0x14181e }),
        { pos: [0, 4.6, s * 54.9], cast: false, receive: false });
      glow.userData.collide = false;
      this.group.add(glow);
    }
  }

  _wallCollider(obj, surface) {
    obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(obj);
    if (isFinite(box.min.x)) this.colliders.push({ min: box.min, max: box.max, surface });
  }

  /* ---------------------------------------------------------------- */
  /*  Ceiling + lighting fixtures                                      */
  /* ---------------------------------------------------------------- */

  _buildCeiling() {
    const { w, d, h } = WORLD.hall;

    // Coffered ceiling.
    const ceil = mesh(new THREE.PlaneGeometry(w + 7, d + 22), M.concreteCeiling(),
      { pos: [0, h, 2], cast: false });
    ceil.rotation.x = Math.PI / 2;
    ceil.userData.collide = false;
    this.group.add(ceil);

    // Coffer ribs.
    const ribMat = M.gunmetal();
    for (let i = -5; i <= 5; i++) {
      const rib = mesh(new THREE.BoxGeometry(0.26, 0.3, d + 20), ribMat,
        { pos: [i * 4.4, h - 0.16, 2], cast: false });
      rib.userData.collide = false;
      this.group.add(rib);
    }
    for (let i = -2; i <= 3; i++) {
      const rib = mesh(new THREE.BoxGeometry(w + 6, 0.3, 0.26), ribMat,
        { pos: [0, h - 0.16, i * 5.6 + 2], cast: false });
      rib.userData.collide = false;
      this.group.add(rib);
    }

    // Long LED runs down the hall.
    for (let i = -2; i <= 2; i++) {
      this.props.buildCeilingLight(i * 8.5, h - 0.35, -2, 14, 'z', 0xdff0ff);
    }
    // Cross runs over the seating area.
    for (let i = -2; i <= 2; i++) {
      this.props.buildCeilingLight(i * 8.0, h - 0.35, 9, 10, 'x', 0xdff0ff);
    }

    // One flickering tube over the platform approach — visual grit.
    this.props.buildCeilingLight(6.5, h - 0.4, 14.5, 5.5, 'x', 0xcfe6ff, true);
  }

  /* ---------------------------------------------------------------- */
  /*  Columns                                                          */
  /* ---------------------------------------------------------------- */

  _buildColumns() {
    const { h } = WORLD.hall;
    const positions = [];
    for (const s of [-1, 1]) {
      for (let i = -1; i <= 2; i++) {
        positions.push([s * 15.5, i * 7.2 - 4]);
      }
    }
    for (const [x, z] of positions) this.props.buildColumn(x, z, h, 0.3);

    // Colonnade lighting: a warm downlight on each pair.
    for (const [x, z] of positions) {
      this.props.buildCeilingLight(x, h - 0.45, z, 1.4, 'z', 0xffe2b0);
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Escalators                                                       */
  /* ---------------------------------------------------------------- */

  _buildEscalators() {
    const { h } = WORLD.hall;
    const P = this.props;

    const buildOne = (x, dir) => {
      const g = new THREE.Group();
      const riseH = 1.15;
      const run = 7.2;
      const width = 1.35;

      // Inclined truss.
      const angle = Math.atan2(riseH, run);
      const len = Math.hypot(riseH, run);
      const truss = mesh(roundedBox(width, 0.5, len, 0.05), M.gunmetal(), { pos: [0, 0, 0] });
      truss.rotation.x = -angle * dir;
      truss.position.set(0, riseH / 2, (run / 2) * dir);
      g.add(truss);

      // Steps (instanced).
      const stepCount = 16;
      const stepGeo = new THREE.BoxGeometry(width - 0.16, 0.1, 0.34);
      const steps = new THREE.InstancedMesh(stepGeo, M.steel(), stepCount);
      steps.castShadow = false;
      steps.receiveShadow = true;
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < stepCount; i++) {
        const t = i / (stepCount - 1);
        m4.makeTranslation(0, 0.12 + t * riseH, (t * run) * dir);
        steps.setMatrixAt(i, m4);
      }
      steps.instanceMatrix.needsUpdate = true;
      steps.userData.collide = false;
      g.add(steps);

      // Handrails.
      for (const s of [-1, 1]) {
        const railPts = [];
        for (let i = 0; i <= 6; i++) {
          const t = i / 6;
          railPts.push([s * width / 2, 0.9 + t * riseH, (t * run) * dir]);
        }
        P.buildHandrail(railPts, 0.0, M.gunmetal());
        // Balustrade panels.
        const bal = mesh(new THREE.BoxGeometry(0.06, 0.85, len), M.glassCheap(),
          { pos: [s * width / 2, riseH / 2 + 0.48, (run / 2) * dir] });
        bal.rotation.x = -angle * dir;
        bal.userData.collide = false;
        g.add(bal);
      }

      // Comb plate + skirt.
      g.add(mesh(roundedBox(width, 0.14, 0.6, 0.02), M.chrome(), { pos: [0, 0.08, 0] }));
      g.add(mesh(roundedBox(width, 0.5, 0.4, 0.02), M.gunmetal(), { pos: [0, 0.3, -0.35 * dir] }));

      g.position.set(x, 0, 9.5);
      this.group.add(g);

      // Ramp collider so the player walks up the escalator instead of through it.
      this.colliders.push({
        min: new THREE.Vector3(x - width / 2, 0, 9.5 - 0.4),
        max: new THREE.Vector3(x + width / 2, 1.4, 9.5 + run * dir),
        surface: SURFACE.METAL,
        ramp: { y0: 0.2, y1: 1.35, z0: 9.5, z1: 9.5 + run * dir },
      });

      this.lighting?.registerFixture({
        position: new THREE.Vector3(x, 1.6, 9.5 + run / 2 * dir),
        color: 0xbfd8ff, intensity: 5, distance: 9,
      });
      return g;
    };

    buildOne(-2.1, 1);
    buildOne(2.1, 1);
  }

  /* ---------------------------------------------------------------- */
  /*  Platform                                                         */
  /* ---------------------------------------------------------------- */

  _buildPlatform() {
    const { x0, x1, z0, z1, y } = WORLD.platform;
    const w = x1 - x0, d = z1 - z0;

    // Deck.
    const deck = mesh(new THREE.BoxGeometry(w, y, d), M.platformDeck(),
      { pos: [(x0 + x1) / 2, y / 2, (z0 + z1) / 2] });
    deck.receiveShadow = true;
    deck.userData.collide = false;    // floor, not a wall
    this.group.add(deck);
    this.group.userData.deck = deck;

    // Walkable surface registration for the player's ground test.
    this.platform = { x0, x1, z0, z1, y };

    // Front face (track side) with tactile strip.
    this.props.buildTactileStrip(x0 + 0.4, x1 - 0.4, z1 - 0.42, 0.62, y);

    // Yellow safety line.
    const line = mesh(new THREE.PlaneGeometry(w - 1, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xf0c419, roughness: 0.55, metalness: 0.02 }),
      { pos: [(x0 + x1) / 2, y + 0.014, z1 - 0.98], cast: false });
    line.rotation.x = -Math.PI / 2;
    line.userData.collide = false;
    line.userData.surface = SURFACE.CONCRETE;
    this.group.add(line);

    // Platform edge nosing.
    const nose = mesh(new THREE.BoxGeometry(w, 0.1, 0.12), M.gunmetal(),
      { pos: [(x0 + x1) / 2, y - 0.02, z1 - 0.05], cast: false });
    nose.userData.collide = false;
    this.group.add(nose);

    // Back wall of the platform with station plates.
    const back = mesh(new THREE.BoxGeometry(w, 6.2, 0.5), M.concreteWall(),
      { pos: [(x0 + x1) / 2, y + 3.1, z0 - 0.25] });
    this.group.add(back);
    this._wallCollider(back, SURFACE.CONCRETE);

    for (const x of [-34, 0, 34]) {
      this.props.buildStationPlate(x, y + 2.6, z0 - 0.02, 0);
    }

    // Ceiling over the platform.
    const ceil = mesh(new THREE.PlaneGeometry(w, d + 12), M.concreteCeiling(),
      { pos: [(x0 + x1) / 2, y + 6.2, (z0 + z1) / 2 + 3], cast: false });
    ceil.rotation.x = Math.PI / 2;
    ceil.userData.collide = false;
    this.group.add(ceil);

    // Platform lighting — cold, in contrast to the warm concourse.
    // Brighter than the hall runs: the deck sits 5.7 m below the fixtures and
    // would otherwise read as a black slab at night.
    for (let i = -4; i <= 4; i++) {
      this.props.buildCeilingLight(i * 10.5, y + 5.7, z0 + 5, 12, 'z', 0xcfe0ff, false, 2.1);
    }
    for (let i = -3; i <= 3; i++) {
      this.props.buildCeilingLight(i * 13, y + 5.7, z0 + 10, 8, 'x', 0xcfe0ff, false, 2.1);
    }
    // Low-level edge lighting so the tactile strip and doors read.
    for (let i = -3; i <= 3; i++) {
      this.lighting?.registerFixture({
        position: new THREE.Vector3(i * 13, y + 1.4, z1 - 2.2),
        color: 0xbcd4f0, intensity: 6, distance: 12,
      });
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Tracks                                                           */
  /* ---------------------------------------------------------------- */

  _buildTracks() {
    const { x0, x1 } = WORLD.platform;
    const zc = WORLD.track.z;
    const w = x1 - x0 + 60;

    // Ballast bed.
    const bed = mesh(new THREE.BoxGeometry(w, 0.22, 4.4), M.ballast(),
      { pos: [(x0 + x1) / 2, 0.09, zc], cast: false });
    bed.userData.collide = false;
    this.group.add(bed);

    // Concrete sleepers.
    const sleeperGeo = new THREE.BoxGeometry(0.24, 0.16, 2.6);
    const sleepers = new THREE.InstancedMesh(sleeperGeo, M.concreteWall(), 130);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < 130; i++) {
      m4.makeTranslation((x0 + x1) / 2 - w / 2 + 1.2 + i * (w - 2.4) / 129, 0.28, zc);
      sleepers.setMatrixAt(i, m4);
    }
    sleepers.instanceMatrix.needsUpdate = true;
    sleepers.castShadow = false;
    sleepers.receiveShadow = true;
    sleepers.userData.collide = false;
    this.group.add(sleepers);

    // Rails.
    for (const s of [-1, 1]) {
      const rail = mesh(new THREE.BoxGeometry(w, 0.14, 0.07), M.railSteel(),
        { pos: [(x0 + x1) / 2, 0.42, zc + s * WORLD.track.gauge / 2], cast: false });
      rail.userData.collide = false;
      this.group.add(rail);
      const web = mesh(new THREE.BoxGeometry(w, 0.09, 0.03), M.railSteel(),
        { pos: [(x0 + x1) / 2, 0.34, zc + s * WORLD.track.gauge / 2], cast: false });
      web.userData.collide = false;
      this.group.add(web);
    }

    // Third rail on the far side, with its protective cover.
    const third = mesh(new THREE.BoxGeometry(w, 0.12, 0.09), M.gunmetal(),
      { pos: [(x0 + x1) / 2, 0.5, zc + 1.9], cast: false });
    third.userData.collide = false;
    this.group.add(third);

    // Tunnel-mouth ambient glow so the approaching train silhouettes early.
    for (const s of [-1, 1]) {
      const halo = mesh(new THREE.PlaneGeometry(7, 8),
        new THREE.MeshBasicMaterial({
          color: 0x1a2430, transparent: true, opacity: 0.85,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }), { pos: [0, 4.6, s * 53], cast: false, receive: false });
      halo.userData.collide = false;
      halo.renderOrder = 1;
      this.group.add(halo);
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Platform screen doors                                            */
  /* ---------------------------------------------------------------- */

  _buildPlatformDoors() {
    const { x0, x1, z1, y } = WORLD.platform;
    this.psdDoors = [];

    const bays = 22;
    const bayW = (x1 - x0) / bays;

    for (let i = 0; i <= bays; i++) {
      const x = x0 + i * bayW;
      // Fixed post.
      const post = mesh(roundedBox(0.16, 2.7, 0.3, 0.03), M.chrome(),
        { pos: [x, y + 1.35, z1 + 0.16] });
      this.group.add(post);
      this._wallCollider(post, SURFACE.METAL);
    }

    // Sliding leaves between posts.
    for (let i = 0; i < bays; i++) {
      const cx = x0 + (i + 0.5) * bayW;
      const leafW = bayW - 0.22;

      for (const s of [-1, 1]) {
        const leaf = new THREE.Group();

        // Lower solid panel.
        leaf.add(mesh(new THREE.BoxGeometry(leafW / 2 - 0.02, 1.05, 0.07), M.gunmetal(),
          { pos: [0, 0.55, 0], cast: false }));
        // Glazed upper.
        const glass = mesh(new THREE.PlaneGeometry(leafW / 2 - 0.08, 1.35), M.glass({ rough: 0.06 }),
          { pos: [0, 1.78, 0], cast: false, receive: false });
        leaf.add(glass);
        // Frame.
        leaf.add(mesh(new THREE.BoxGeometry(leafW / 2 - 0.02, 0.08, 0.09), M.chrome(),
          { pos: [0, 1.18, 0], cast: false }));
        leaf.add(mesh(new THREE.BoxGeometry(leafW / 2 - 0.02, 0.08, 0.09), M.chrome(),
          { pos: [0, 2.44, 0], cast: false }));
        // Green door-open indicator.
        const led = mesh(new THREE.BoxGeometry(0.05, 0.05, 0.02), M.ledCyan(1.6),
          { pos: [0, 2.2, 0.05], cast: false });
        leaf.add(led);

        leaf.position.set(cx + s * leafW / 4, y, z1 + 0.16);
        leaf.userData.collide = false;
        leaf.userData.closedX = leaf.position.x;
        leaf.userData.slideDir = s;
        this.group.add(leaf);
        this.psdDoors.push(leaf);
      }
    }

    // Header beam.
    const header = mesh(new THREE.BoxGeometry(x1 - x0, 0.34, 0.42), M.gunmetal(),
      { pos: [(x0 + x1) / 2, y + 2.75, z1 + 0.16] });
    this.group.add(header);

    // Safety line LED strip along the door header.
    const strip = mesh(new THREE.BoxGeometry(x1 - x0 - 1, 0.05, 0.04), M.ledCyan(0.9),
      { pos: [(x0 + x1) / 2, y + 2.58, z1 - 0.02], cast: false });
    strip.userData.collide = false;
    this.group.add(strip);

    this.lighting?.registerFixture({
      position: new THREE.Vector3(0, y + 2.4, z1 - 0.6),
      color: 0x66d8ff, intensity: 5, distance: 12,
    });
  }

  /* ---------------------------------------------------------------- */
  /*  Concourse furniture                                              */
  /* ---------------------------------------------------------------- */

  _buildConcourseFurniture() {
    const P = this.props;

    // Ticket machines.
    P.buildTicketMachines(-19.5, -9.0, Math.PI / 2, 4);
    P.buildTicketMachines(-19.5, -4.0, Math.PI / 2, 4);

    // Turnstile gate bank.
    P.buildTurnstileGate(4.0, -11.5, 0, 4, 1.15);
    P.buildTurnstileGate(12.0, -11.5, 0, 3, 1.15);

    // Vending machines.
    P.buildVendingMachine(-8.6, -15.4, 0, 0);
    P.buildVendingMachine(-7.2, -15.4, 0, 1);
    P.buildVendingMachine(19.5, -14.0, -0.4, 0);
    P.buildVendingMachine(20.9, -14.0, -0.4, 1);

    // Benches — two facing rows in the middle of the hall.
    for (let i = 0; i < 3; i++) {
      P.buildBench(-3.2, -2.5 + i * 0, 0);
      P.buildBench(3.2, -2.5, 0);
    }
    P.buildBench(-9.0, -6.5, Math.PI / 2);
    P.buildBench(9.0, -6.5, Math.PI / 2);
    P.buildBench(0, 4.5, 0);

    // Bins.
    for (const [x, z] of [[-6.5, -6.0], [6.5, -6.0], [-11.0, 6.0], [11.0, 6.0], [0, -9.5]]) {
      P.buildBin(x, z);
    }

    // Luggage scattered about.
    for (let i = 0; i < 10; i++) {
      P.buildLuggage(
        (this.rng() - 0.5) * 34,
        -14 + this.rng() * 20,
        this.rng() * Math.PI * 2
      );
    }

    // Platform benches.
    for (const x of [-26, -8, 12, 30]) {
      P.buildBench(x, 19.5, 0);
    }
    for (const x of [-18, 4, 24]) P.buildBin(x, 19.6);

    // Notice boards.
    P.buildNoticeBoard(-20.8, 2.2, -6.5, Math.PI / 2);
    P.buildNoticeBoard(20.8, 2.2, -6.5, -Math.PI / 2);
    P.buildNoticeBoard(-6.0, 2.2, 15.2, Math.PI);

    // Overhead wayfinding signs.
    P.buildOverheadSign(-7.0, 4.3, -6.0, 0, 'のりば', 'Platform 1-3', '↑');
    P.buildOverheadSign(8.0, 4.3, -6.0, 0, '出口', 'Exit A1', '↗');
    P.buildOverheadSign(0, 4.3, 8.0, Math.PI, '中央ホーム', 'Central Platform', '↑');
    P.buildOverheadSign(-14.0, 4.3, 4.0, 0, 'きっぷ', 'Tickets', '←');

    // Platform discs.
    for (const [x, n] of [[-22, 1], [0, 2], [22, 3]]) {
      P.buildPlatformDisc(n, x, 4.2, 14.2, 0);
    }

    // Billboards.
    P.buildBillboard(-21.6, 3.6, 2.0, Math.PI / 2, 1, 4.0, 2.4);
    P.buildBillboard(21.6, 3.6, 2.0, -Math.PI / 2, 2, 4.0, 2.4);
    P.buildBillboard(-21.6, 3.6, -12.0, Math.PI / 2, 3, 4.0, 2.4);
    P.buildBillboard(21.6, 3.6, -12.0, -Math.PI / 2, 4, 4.0, 2.4);
    P.buildBillboard(9.0, 4.2, 15.2, Math.PI, 5, 3.4, 2.0);
    P.buildBillboard(-9.0, 4.2, 15.2, Math.PI, 6, 3.4, 2.0);

    // Ad frames inside the store.
    P.buildBillboard(-13.5, 2.4, -15.1, 0, 7, 2.2, 1.3);

    // Light shafts from the clerestory — subtle volumetric feel.
    for (let i = -2; i <= 2; i++) {
      P.buildLightShaft(i * 11 + 5, 9.5, 2, 1.6, 9.5, 0x9fc8ff, 0.035);
    }

    // Handrails guiding the flow toward the platform.
    P.buildHandrail([[-13.0, 0, 2.0], [-13.0, 0, 12.0]], 1.0, M.chrome());
    P.buildHandrail([[13.0, 0, 2.0], [13.0, 0, 12.0]], 1.0, M.chrome());
  }

  /* ---------------------------------------------------------------- */
  /*  Animated displays                                                */
  /* ---------------------------------------------------------------- */

  _buildDisplays() {
    // Two large departure boards flanking the gate line.
    const configs = [
      { x: -7.0, y: 3.6, z: 15.15, rotY: Math.PI },
      { x: 8.0, y: 3.6, z: 15.15, rotY: Math.PI },
      { x: 20.9, y: 3.2, z: -7.0, rotY: -Math.PI / 2 },
    ];

    for (const c of configs) {
      const board = new S.LEDBoard({ width: 1024, height: 384, rows: 5 });
      const g = new THREE.Group();

      g.add(mesh(roundedBox(6.4, 2.6, 0.16, 0.04), M.gunmetal(), { pos: [0, 0, -0.08] }));
      const screen = mesh(new THREE.PlaneGeometry(6.2, 2.34), board.material,
        { pos: [0, 0, 0.01], cast: false, receive: false });
      g.add(screen);

      g.position.set(c.x, c.y, c.z);
      g.rotation.y = c.rotY;
      this.group.add(g);

      this.ledBoards.push(board);
      this.lighting?.registerFixture({
        position: new THREE.Vector3(
          c.x + Math.sin(c.rotY) * 0.8, c.y, c.z + Math.cos(c.rotY) * 0.8),
        color: 0x9fd8ff, intensity: 4.5, distance: 9,
      });
    }

    // Small platform number LEDs.
    for (const x of [-22, 0, 22]) {
      const board = new S.LEDBoard({ width: 512, height: 192, rows: 3 });
      const g = new THREE.Group();
      g.add(mesh(roundedBox(3.2, 1.3, 0.12, 0.03), M.gunmetal(), { pos: [0, 0, -0.06] }));
      g.add(mesh(new THREE.PlaneGeometry(3.0, 1.14), board.material, { pos: [0, 0, 0.01], cast: false }));
      g.position.set(x, 3.0, 16.9);
      g.rotation.y = Math.PI;
      this.group.add(g);
      this.ledBoards.push(board);
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Fog + ground plane                                              */
  /* ---------------------------------------------------------------- */

  _buildFog() {
    this.scene.fog = new THREE.FogExp2(0x0d1420, this.quality.fogDensity);

    // Large dark ground beyond the station so nothing reads as void.
    const ground = mesh(new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.95, metalness: 0.0 }),
      { pos: [0, -0.02, 30], cast: false });
    ground.rotation.x = -Math.PI / 2;
    ground.userData.collide = false;
    this.group.add(ground);
  }

  /* ---------------------------------------------------------------- */
  /*  Runtime                                                          */
  /* ---------------------------------------------------------------- */

  setQuality(q) {
    this.quality = q;
    this.scene.fog.density = q.fogDensity;
  }

  /** Slide the platform screen doors open/closed (t in [0,1]). */
  setPlatformDoors(t) {
    for (const leaf of this.psdDoors) {
      leaf.position.x = leaf.userData.closedX + leaf.userData.slideDir * t * 0.62;
    }
  }

  update(dt) {
    for (const b of this.ledBoards) b.update(dt);
  }
}
