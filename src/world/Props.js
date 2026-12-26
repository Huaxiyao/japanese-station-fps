/**
 * Props — vending machines, ticket machines, gates, benches, bins,
 * signage, luggage, ceiling fixtures, rails, columns.
 *
 * Collision AABBs are pushed into the shared collision list as each prop is
 * built, so the player can never walk through any of them.
 */
import * as THREE from 'three';
import * as M from './Materials.js';
import * as S from './Signage.js';
import { mesh, roundedBox, lathe, tapered, makeRNG, SURFACE } from '../core/Utils.js';

export class Props {
  constructor(scene, quality, colliders, lighting) {
    this.scene = scene;
    this.quality = quality;
    this.colliders = colliders;   // array of {min:Vector3, max:Vector3, surface:string}
    this.lighting = lighting;
    this.group = new THREE.Group();
    this.group.name = 'Props';
    scene.add(this.group);

    this.rng = makeRNG(0x1234abcd);
    this.animated = [];          // per-frame updated props
    this.flickers = [];
  }

  add(meshObj, collide = true, surface = SURFACE.METAL) {
    this.group.add(meshObj);
    if (collide && meshObj.userData.collide !== false) this._registerCollider(meshObj, surface);
    return meshObj;
  }

  _registerCollider(obj, surface) {
    obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(obj);
    if (!isFinite(box.min.x)) return;
    box.min.y = Math.min(box.min.y, obj.position.y);
    this.colliders.push({ min: box.min, max: box.max, surface });
  }

  /* ================================================================== */
  /*  Vending machine                                                    */
  /* ================================================================== */

  buildVendingMachine(x, z, rotY = 0, variant = 0) {
    const g = new THREE.Group();
    const W = 1.12, H = 1.92, D = 0.78;

    // Body.
    const body = mesh(roundedBox(W, H, D, 0.045), variant ? M.gunmetal() : M.steel(),
      { pos: [0, H / 2, 0] });
    body.userData.surface = SURFACE.METAL;
    g.add(body);

    // Illuminated front face.
    const faceMat = new THREE.MeshStandardMaterial({
      map: this._vendingFace(variant),
      emissiveMap: this._vendingFace(variant),
      emissive: 0xffffff,
      emissiveIntensity: 1.5,
      color: 0x0a0a0a,
      roughness: 0.4,
      metalness: 0.1,
    });
    const face = mesh(new THREE.PlaneGeometry(W * 0.82, H * 0.74), faceMat,
      { pos: [0, H * 0.55, D / 2 + 0.005], cast: false });
    g.add(face);

    // Product rows behind the glass.
    const rows = 4, cols = 5;
    const canGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.115, 10);
    const rng = this.rng;
    const palette = [0xd8342b, 0x2b7fe0, 0xe8a12b, 0x2fa864, 0xe85fa8, 0xf0f0f0];
    for (let r = 0; r < rows; r++) {
      const shelfY = 0.52 + r * 0.26;
      const shelf = mesh(new THREE.BoxGeometry(W * 0.78, 0.016, 0.3), M.gunmetal(),
        { pos: [0, shelfY - 0.06, D / 2 - 0.19], cast: false });
      g.add(shelf);
      for (let c = 0; c < cols; c++) {
        const cm = M.plasticWhite().clone();
        cm.color = new THREE.Color(palette[Math.floor(rng() * palette.length)]);
        const can = mesh(canGeo, cm, {
          pos: [-W * 0.3 + c * (W * 0.6 / (cols - 1)), shelfY + 0.02, D / 2 - 0.19],
          rot: [0, 0, 0], cast: false,
        });
        g.add(can);
      }
    }

    // Glass front.
    const glass = mesh(new THREE.PlaneGeometry(W * 0.8, H * 0.72), M.glass({ rough: 0.03 }),
      { pos: [0, H * 0.56, D / 2 + 0.012], cast: false, receive: false });
    glass.userData.collide = false;
    g.add(glass);

    // Dispensing tray.
    const tray = mesh(new THREE.BoxGeometry(W * 0.72, 0.2, 0.14), M.gunmetal(),
      { pos: [0, 0.2, D / 2 - 0.05], cast: false });
    g.add(tray);

    // Top sign.
    const signTex = S.finish(S.makeCanvas(256, 64));
    const sc = signTex.image.getContext('2d');
    sc.fillStyle = variant ? '#1b4f9c' : '#d8342b';
    sc.fillRect(0, 0, 256, 64);
    sc.fillStyle = '#fff';
    sc.font = `700 34px ${S.JP}`;
    sc.textAlign = 'center'; sc.textBaseline = 'middle';
    sc.fillText(variant ? '冷たい' : 'あたたかい', 128, 34);
    signTex.needsUpdate = true;

    const sign = mesh(new THREE.PlaneGeometry(W * 0.9, 0.24), S.emissiveMat(signTex, 1.4, 0x0a0a0a),
      { pos: [0, H - 0.14, D / 2 + 0.01], cast: false });
    g.add(sign);

    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    this.add(g, true, SURFACE.METAL);

    this.lighting?.registerFixture({
      position: new THREE.Vector3(x + Math.sin(rotY) * 0.6, 1.25, z + Math.cos(rotY) * 0.6),
      color: variant ? 0xbfe0ff : 0xffe0b0,
      intensity: 6,
      distance: 8,
    });

    return g;
  }

  _vendingFace(variant) {
    const c = S.makeCanvas(256, 384);
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 384);
    g.addColorStop(0, variant ? '#dce9f5' : '#f5e8d8');
    g.addColorStop(1, variant ? '#b9cde0' : '#ddc6ae');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 384);

    ctx.fillStyle = variant ? '#1b4f9c' : '#d8342b';
    ctx.fillRect(0, 0, 256, 54);
    ctx.fillStyle = '#fff';
    ctx.font = `700 30px ${S.JP}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(variant ? '冷たい 飲料' : 'ホット 飲料', 128, 27);

    ctx.fillStyle = '#2a2f35';
    ctx.font = `600 19px ${S.JP}`;
    ctx.fillText('つめたい / あたたかい', 128, 74);

    ctx.fillStyle = '#8a9199';
    ctx.font = `600 14px ${S.MONO}`;
    ctx.fillText('¥120  ¥150', 128, 330);
    ctx.fillText('PUSH  ·  1000円札 OK', 128, 352);

    return S.finish(c);
  }

  /* ================================================================== */
  /*  Ticket machine + gate                                              */
  /* ================================================================== */

  buildTicketMachines(x, z, rotY = 0, count = 4) {
    const g = new THREE.Group();
    const faceTex = S.ticketMachineFace();
    const faceMat = S.emissiveMat(faceTex, 0.85, 0x1a1a1a);

    for (let i = 0; i < count; i++) {
      const unit = new THREE.Group();
      const W = 0.62, H = 1.75, D = 0.6;

      unit.add(mesh(roundedBox(W, H, D, 0.035), M.steel(), { pos: [0, H / 2, 0] }));
      unit.add(mesh(new THREE.PlaneGeometry(W * 0.92, H * 0.96), faceMat,
        { pos: [0, H * 0.5, D / 2 + 0.006], cast: false }));

      // Angled top plate.
      const top = mesh(roundedBox(W, 0.06, 0.3, 0.02), M.gunmetal(),
        { pos: [0, H + 0.03, -0.1], rot: [-0.3, 0, 0] });
      unit.add(top);

      unit.position.x = (i - (count - 1) / 2) * (W + 0.06);
      g.add(unit);
    }

    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    this.add(g, true, SURFACE.METAL);

    this.lighting?.registerFixture({
      position: new THREE.Vector3(x, 1.6, z + Math.cos(rotY) * 0.9),
      color: 0x9fd8ff, intensity: 6, distance: 8,
    });

    return g;
  }

  buildTurnstileGate(x, z, rotY = 0, count = 3, laneWidth = 1.1) {
    const g = new THREE.Group();
    const panelTex = S.gatePanel();
    const panelMat = new THREE.MeshStandardMaterial({
      map: panelTex, color: 0x8b939c, roughness: 0.4, metalness: 0.55, envMapIntensity: 1.2,
    });

    const W = 0.34, H = 1.05, D = 1.5;

    for (let i = 0; i < count; i++) {
      const unit = new THREE.Group();
      unit.add(mesh(roundedBox(W, H, D, 0.05), panelMat, { pos: [0, H / 2, 0] }));
      // Top cap.
      unit.add(mesh(roundedBox(W + 0.04, 0.05, D + 0.04, 0.02), M.chrome(),
        { pos: [0, H + 0.02, 0] }));
      // Reader glow.
      const reader = mesh(new THREE.CircleGeometry(0.055, 16), M.ledCyan(2.6),
        { pos: [0, 1.0, D / 2 + 0.008], rot: [-Math.PI / 2, 0, 0], cast: false });
      unit.add(reader);
      unit.position.x = i * laneWidth;
      g.add(unit);
    }

    // Flap barriers (static, slightly open).
    for (let i = 0; i < count - 1; i++) {
      for (const s of [-1, 1]) {
        const flap = mesh(new THREE.BoxGeometry(0.5, 0.5, 0.03),
          M.glassCheap(), { pos: [i * laneWidth + laneWidth / 2, 0.78, s * 0.22], cast: false });
        flap.rotation.y = s * 0.42;
        flap.userData.collide = false;
        g.add(flap);
      }
    }

    // Top light bar.
    const bar = mesh(new THREE.BoxGeometry(count * laneWidth, 0.07, 0.16), M.ledCyan(1.5),
      { pos: [(count - 1) * laneWidth / 2, 2.5, 0], cast: false });
    bar.userData.collide = false;
    g.add(bar);
    for (let i = 0; i < count; i++) {
      g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.4, 8), M.chrome(),
        { pos: [i * laneWidth, 1.8, 0] }));
    }

    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    this.add(g, true, SURFACE.METAL);

    this.lighting?.registerFixture({
      position: new THREE.Vector3(x + Math.sin(rotY) * 0.5, 2.4, z + Math.cos(rotY) * 0.5),
      color: 0x66d8ff, intensity: 5, distance: 8,
    });

    return g;
  }

  /* ================================================================== */
  /*  Bench / bin / luggage                                              */
  /* ================================================================== */

  buildBench(x, z, rotY = 0) {
    const g = new THREE.Group();
    const L = 2.3;

    // Slatted seat.
    for (let i = 0; i < 5; i++) {
      const slat = mesh(roundedBox(L, 0.045, 0.09, 0.015), M.wood(),
        { pos: [0, 0.45, -0.2 + i * 0.1] });
      g.add(slat);
    }
    // Backrest.
    for (let i = 0; i < 4; i++) {
      const slat = mesh(roundedBox(L, 0.075, 0.04, 0.014), M.wood(),
        { pos: [0, 0.66 + i * 0.11, -0.26], rot: [-0.16, 0, 0] });
      g.add(slat);
    }
    // Legs.
    for (const s of [-1, 1]) {
      g.add(mesh(roundedBox(0.07, 0.44, 0.42, 0.02), M.gunmetal(), { pos: [s * (L / 2 - 0.16), 0.22, -0.02] }));
    }
    // Arm rests.
    for (const s of [-1, 1]) {
      g.add(mesh(roundedBox(0.05, 0.05, 0.44, 0.02), M.chrome(), { pos: [s * (L / 2 - 0.05), 0.64, -0.02] }));
      g.add(mesh(roundedBox(0.04, 0.2, 0.04, 0.015), M.chrome(), { pos: [s * (L / 2 - 0.05), 0.53, -0.2] }));
    }

    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    this.add(g, true, SURFACE.WOOD);
    return g;
  }

  buildBin(x, z) {
    const g = new THREE.Group();
    const body = mesh(
      lathe([[0, 0], [0.22, 0], [0.24, 0.1], [0.26, 0.62], [0.25, 0.66], [0.21, 0.66], [0.2, 0.08], [0, 0.08]], 18),
      M.gunmetal(), { pos: [0, 0, 0] });
    g.add(body);
    // Transparent bag lip.
    const lip = mesh(new THREE.CylinderGeometry(0.245, 0.235, 0.12, 18, 1, true),
      M.glassCheap(), { pos: [0, 0.63, 0], cast: false });
    g.add(lip);
    // Recycle mark.
    const tex = S.finish(S.makeCanvas(128, 128));
    const c = tex.image.getContext('2d');
    c.fillStyle = '#1f7a3d'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#fff'; c.font = `700 44px ${S.MONO}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('あき', 64, 50);
    c.font = `600 20px ${S.MONO}`;
    c.fillText('KANJI', 64, 90);
    tex.needsUpdate = true;
    const decal = mesh(new THREE.PlaneGeometry(0.26, 0.26), M.plasticWhite().clone(),
      { pos: [0, 0.4, 0.245], cast: false });
    decal.material.map = tex;
    decal.material.color.set(0xffffff);
    decal.material.needsUpdate = true;
    g.add(decal);

    g.position.set(x, 0, z);
    this.add(g, true, SURFACE.METAL);
    return g;
  }

  buildLuggage(x, z, rotY = 0) {
    const g = new THREE.Group();
    const colors = [0x2a3f6b, 0x6b2a2a, 0x2a6b45, 0x3a3a42, 0x6b5a2a];
    const body = mesh(roundedBox(0.4, 0.56, 0.24, 0.07),
      M.plasticDark().clone(), { pos: [0, 0.3, 0] });
    body.material = body.material.clone();
    body.material.color = new THREE.Color(colors[Math.floor(this.rng() * colors.length)]);
    body.material.roughness = 0.45;
    g.add(body);

    // Ribs.
    for (let i = 0; i < 3; i++) {
      g.add(mesh(new THREE.BoxGeometry(0.34, 0.02, 0.26), M.plasticDark(),
        { pos: [0, 0.16 + i * 0.13, 0], cast: false }));
    }
    // Handle.
    g.add(mesh(new THREE.TorusGeometry(0.09, 0.014, 6, 12, Math.PI), M.chrome(),
      { pos: [0, 0.585, 0], rot: [0, 0, 0] }));
    // Wheels.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      g.add(mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.022, 8), M.gunmetal(),
        { pos: [sx * 0.15, 0.032, sz * 0.09], rot: [0, 0, Math.PI / 2] }));
    }

    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.rotation.z = (this.rng() - 0.5) * 0.12;
    this.add(g, true, SURFACE.WOOD);
    return g;
  }

  /* ================================================================== */
  /*  Structural: column, handrail, ceiling light                        */
  /* ================================================================== */

  buildColumn(x, z, height, radius = 0.28) {
    const g = new THREE.Group();
    const body = mesh(new THREE.CylinderGeometry(radius, radius * 1.08, height, 20, 1),
      M.steel(), { pos: [0, height / 2, 0] });
    g.add(body);
    // Base flare.
    g.add(mesh(new THREE.CylinderGeometry(radius * 1.3, radius * 1.45, 0.18, 20), M.gunmetal(),
      { pos: [0, 0.09, 0] }));
    // Capital.
    g.add(mesh(new THREE.CylinderGeometry(radius * 1.5, radius * 1.15, 0.3, 20), M.gunmetal(),
      { pos: [0, height - 0.15, 0] }));
    // Accent band.
    g.add(mesh(new THREE.CylinderGeometry(radius * 1.02, radius * 1.02, 0.1, 20), M.trainStripe(),
      { pos: [0, 1.05, 0] }));

    g.position.set(x, 0, z);
    this.add(g, true, SURFACE.METAL);
    return g;
  }

  buildHandrail(points, height = 1.0, material = M.chrome()) {
    const g = new THREE.Group();
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len = Math.hypot(dx, dy, dz);
      if (len < 0.01) continue;
      const bar = mesh(new THREE.CylinderGeometry(0.026, 0.026, len, 10), material,
        { pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + height, (a[2] + b[2]) / 2] });
      bar.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(dx, dy, dz).normalize()
      );
      bar.userData.collide = false;
      g.add(bar);
    }
    for (const p of points) {
      g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, height, 8), material,
        { pos: [p[0], p[1] + height / 2, p[2]], cast: false }));
    }
    this.group.add(g);
    return g;
  }

  /**
   * Long LED ceiling fixture. Registers itself as a light fixture.
   * `intensityMul` lets a caller (e.g. the platform, which is further from the
   * main fixtures) brighten its run without retuning every fixture.
   */
  buildCeilingLight(x, y, z, length = 3.2, along = 'x', color = 0xdff0ff, flicker = false, intensityMul = 1) {
    const g = new THREE.Group();
    const mat = flicker
      ? M.ledFlicker(color, 1.6)
      : new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.55) });

    const housing = mesh(roundedBox(
      along === 'x' ? length : 0.28, 0.12, along === 'x' ? 0.28 : length, 0.03),
      M.gunmetal(), { pos: [0, 0.07, 0], cast: false });
    g.add(housing);

    const tube = mesh(
      new THREE.BoxGeometry(
        along === 'x' ? length * 0.94 : 0.19, 0.05,
        along === 'x' ? 0.19 : length * 0.94),
      mat, { pos: [0, 0, 0], cast: false, receive: false });
    tube.userData.collide = false;
    g.add(tube);

    // Suspension rods.
    if (!flicker) {
      const rodCount = Math.max(2, Math.round(length / 1.6));
      for (let i = 0; i < rodCount; i++) {
        const t = (i / (rodCount - 1) - 0.5) * length * 0.86;
        g.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 6), M.gunmetal(),
          { pos: [along === 'x' ? t : 0, 0.32, along === 'x' ? 0 : t], cast: false }));
      }
    }

    g.position.set(x, y, z);
    this.group.add(g);

    this.lighting?.registerFixture({
      position: new THREE.Vector3(x, y - 0.15, z),
      color, intensity: 10 * intensityMul, distance: 17,
    });

    if (flicker) this.flickers.push(mat);
    return g;
  }

  /** Directional light shaft volume (fake god-ray box). */
  buildLightShaft(x, y, z, w = 1.2, h = 6, color = 0x9fc8ff, opacity = 0.05) {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    });
    const m = mesh(new THREE.PlaneGeometry(w, h), mat, { cast: false, receive: false });
    m.position.set(x, y - h / 2, z);
    m.userData.collide = false;
    m.renderOrder = 2;
    this.group.add(m);
    return m;
  }

  /* ================================================================== */
  /*  Wall-mounted displays & billboards                                 */
  /* ================================================================== */

  buildBillboard(x, y, z, rotY = 0, seed = 1, w = 3.4, h = 1.9) {
    const g = new THREE.Group();
    const tex = S.billboard(seed);
    const mat = S.emissiveMat(tex, 0.95, 0x050505);

    const panel = mesh(new THREE.PlaneGeometry(w, h), mat, { cast: false, receive: false });
    panel.position.set(0, 0, 0.06);
    g.add(panel);

    // Frame.
    g.add(mesh(roundedBox(w + 0.18, h + 0.18, 0.12, 0.03), M.gunmetal(), { pos: [0, 0, 0] }));
    // Back housing.
    g.add(mesh(roundedBox(w * 0.5, h * 0.5, 0.3, 0.05), M.plasticDark(), { pos: [0, 0, -0.16] }));

    g.position.set(x, y, z);
    g.rotation.y = rotY;
    this.group.add(g);   // no collision: high on the wall

    this.lighting?.registerFixture({
      position: new THREE.Vector3(
        x + Math.sin(rotY) * 0.9, y, z + Math.cos(rotY) * 0.9),
      color: 0xffffff, intensity: 4.5, distance: 9,
    });

    return g;
  }

  buildNoticeBoard(x, y, z, rotY = 0) {
    const g = new THREE.Group();
    g.add(mesh(roundedBox(1.5, 1.12, 0.09, 0.02), M.gunmetal(), { pos: [0, 0, 0] }));
    const face = mesh(new THREE.PlaneGeometry(1.4, 1.02),
      new THREE.MeshStandardMaterial({ map: S.noticeBoard(), roughness: 0.6, metalness: 0.02 }),
      { pos: [0, 0, 0.05], cast: false });
    g.add(face);
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    this.group.add(g);
    return g;
  }

  buildOverheadSign(x, y, z, rotY = 0, jp = 'のりば', en = 'Platform', arrow = '↑') {
    const g = new THREE.Group();
    const tex = S.gateSign(jp, en, arrow);
    const W = 2.6, H = 0.65;
    g.add(mesh(roundedBox(W + 0.1, H + 0.1, 0.09, 0.02), M.gunmetal(), { pos: [0, 0, -0.01] }));
    const face = mesh(new THREE.PlaneGeometry(W, H),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.05, envMapIntensity: 1.1 }),
      { pos: [0, 0, 0.045], cast: false });
    g.add(face);
    // Hanging rods.
    for (const s of [-1, 1]) {
      g.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.2, 6), M.gunmetal(),
        { pos: [s * W * 0.36, H / 2 + 0.6, 0], cast: false }));
    }
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    this.group.add(g);

    this.lighting?.registerFixture({
      position: new THREE.Vector3(x, y - 0.4, z),
      color: 0xffffff, intensity: 3.5, distance: 7,
    });
    return g;
  }

  /** Circular platform number disc. */
  buildPlatformDisc(num, x, y, z, rotY = 0) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.06, 24), M.gunmetal(),
      { pos: [0, 0, -0.04], rot: [Math.PI / 2, 0, 0] }));
    const face = mesh(new THREE.PlaneGeometry(1.1, 1.1),
      new THREE.MeshStandardMaterial({
        map: S.platformSign(num), roughness: 0.4, metalness: 0.04, envMapIntensity: 1.2,
      }), { pos: [0, 0, 0.005], cast: false });
    g.add(face);
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    this.group.add(g);
    return g;
  }

  /** Wall station name plate. */
  buildStationPlate(x, y, z, rotY = 0) {
    const g = new THREE.Group();
    g.add(mesh(roundedBox(3.2, 0.66, 0.08, 0.02), M.gunmetal(), { pos: [0, 0, -0.02] }));
    const face = mesh(new THREE.PlaneGeometry(3.1, 0.6),
      new THREE.MeshStandardMaterial({ map: S.stationPlate('桜見駅', 'Sakurami', 'JS-07'), roughness: 0.42, metalness: 0.06 }),
      { pos: [0, 0, 0.028], cast: false });
    g.add(face);
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    this.group.add(g);
    return g;
  }

  /* ================================================================== */
  /*  Tactile paving / yellow safety line                                */
  /* ================================================================== */

  buildTactileStrip(x0, x1, z, width = 0.6, y = 0) {
    const len = Math.abs(x1 - x0);
    const tex = S.tactilePaving();
    const t = tex.clone();
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(len / 1.2, width / 1.2);
    t.needsUpdate = true;

    const mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.72, metalness: 0.02 });
    const m = mesh(new THREE.PlaneGeometry(len, width), mat, { pos: [(x0 + x1) / 2, y + 0.012, z], cast: false });
    m.rotation.x = -Math.PI / 2;
    m.receiveShadow = true;
    m.userData.collide = false;
    m.userData.surface = SURFACE.CONCRETE;
    this.group.add(m);
    return m;
  }
}
