/**
 * Sakura — trees, drifting petals, and the courtyard they grow in (spec §19).
 *
 * Petals are a single THREE.Points system with a custom ShaderMaterial
 * (spec §31: no per-particle Mesh). Each particle carries phase, fall speed,
 * sway amplitude and spin, all animated on the GPU, and respawns inside the
 * courtyard volume when it falls out.
 */
import * as THREE from 'three';
import * as M from './Materials.js';
import * as T from './ProceduralTextures.js';
import { mesh, makeRNG, randRange } from '../core/Utils.js';
import { WORLD } from '../core/Config.js';

/* ------------------------------------------------------------------ */
/*  Tree                                                               */
/* ------------------------------------------------------------------ */

/** Recursive branch builder: returns the branch tip. */
function buildBranch(rng, parent, origin, dir, len, rad, depth) {
  const end = origin.clone().addScaledVector(dir, len);
  const geo = new THREE.CylinderGeometry(rad * 0.62, rad, len, depth > 2 ? 5 : 7, 1);
  const m = new THREE.Mesh(geo, M.bark());
  m.castShadow = true;
  m.receiveShadow = false;
  m.position.copy(origin).addScaledVector(dir, len / 2);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  parent.add(m);
  return end;
}

export function buildSakuraTree(rng, scale = 1) {
  const g = new THREE.Group();
  const trunkH = 2.2 * scale;

  const trunkDir = new THREE.Vector3(randRange(rng, -0.08, 0.08), 1, randRange(rng, -0.08, 0.08)).normalize();
  let branches = [{ p: new THREE.Vector3(0, 0, 0), d: trunkDir, len: trunkH, rad: 0.16 * scale, depth: 0 }];
  const tips = [];

  // Five levels: the extra level gives fine twigs for the blossom clusters to
  // sit on, instead of a smooth canopy floating clear of the branches.
  for (let level = 0; level < 5; level++) {
    const next = [];
    for (const b of branches) {
      const end = buildBranch(rng, g, b.p, b.d, b.len, b.rad, b.depth);
      if (b.depth >= 4) { tips.push(end); continue; }

      const splits = level === 0 ? 3 : rng() < 0.45 ? 3 : 2;
      for (let i = 0; i < splits; i++) {
        const spread = level === 0 ? 0.5 : 0.78;
        const axis = new THREE.Vector3(
          randRange(rng, -1, 1), randRange(rng, -0.15, 0.25), randRange(rng, -1, 1)
        ).normalize();
        const d = b.d.clone()
          .applyAxisAngle(axis, randRange(rng, spread * 0.55, spread))
          .normalize();
        d.y = Math.abs(d.y) * 0.82 + 0.2;
        d.normalize();
        next.push({
          p: end.clone(),
          d,
          len: b.len * randRange(rng, 0.55, 0.72),
          rad: b.rad * 0.58,
          depth: b.depth + 1,
        });
      }
    }
    branches = next;
  }

  // Blossom canopy — many small clusters hugging the twig tips. Big spheres
  // read as bubbles; a dense scatter of small ones reads as blossoms.
  const canopy = new THREE.Group();
  const blossomGeo = new THREE.IcosahedronGeometry(1, 0);
  const clusters = Math.min(320, Math.max(80, Math.round(tips.length * 2.6)));
  const inst = new THREE.InstancedMesh(blossomGeo, M.sakuraBlossom(), clusters);
  inst.castShadow = true;
  inst.receiveShadow = false;

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const e = new THREE.Euler();

  for (let i = 0; i < clusters; i++) {
    const tip = tips[Math.floor(rng() * tips.length)] || new THREE.Vector3(0, trunkH, 0);
    v.set(
      tip.x + randRange(rng, -0.34, 0.34) * scale,
      tip.y + randRange(rng, -0.3, 0.3) * scale,
      tip.z + randRange(rng, -0.34, 0.34) * scale
    );
    const rad = randRange(rng, 0.16, 0.34) * scale;
    s.set(rad, rad * randRange(rng, 0.65, 0.95), rad);
    e.set(rng() * 6.28, rng() * 6.28, rng() * 6.28);
    q.setFromEuler(e);
    m4.compose(v, q, s);
    inst.setMatrixAt(i, m4);
  }
  inst.instanceMatrix.needsUpdate = true;
  canopy.add(inst);
  g.add(canopy);

  // Trunk flare.
  g.add(mesh(new THREE.CylinderGeometry(0.28 * scale, 0.42 * scale, 0.4 * scale, 10),
    M.bark(), { pos: [0, 0.18 * scale, 0] }));

  return g;
}

/* ------------------------------------------------------------------ */
/*  Petal field                                                        */
/* ------------------------------------------------------------------ */

const PETAL_VERT = /* glsl */`
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSway;
  attribute float aSpin;
  attribute vec3  aOrigin;

  uniform float uTime;
  uniform float uSize;        // petal width in METRES
  uniform float uWind;
  uniform float uViewportH;   // drawing-buffer height in pixels

  varying float vAlpha;
  varying float vSpin;

  void main() {
    vec3 p = aOrigin;

    // Fall at a per-petal speed, wrapping through the column height.
    float fall = mod(uTime * aSpeed + aPhase * 37.0, 12.0);
    p.y = aOrigin.y - fall;

    // Horizontal drift: two out-of-phase sinusoids plus a global wind bias.
    float t = uTime * (0.5 + aSpeed * 0.4) + aPhase * 6.283;
    p.x += sin(t * 0.9) * aSway + uWind * (uTime * 0.8 + aPhase * 5.0);
    p.z += cos(t * 0.71) * aSway * 0.8;

    vSpin = uTime * aSpin + aPhase * 6.283;

    // Fade in at the top, out at the bottom.
    vAlpha = smoothstep(0.0, 1.2, fall) * (1.0 - smoothstep(9.0, 12.0, fall));

    vec4 mv = modelViewMatrix * vec4(p, 1.0);

    // Perspective-correct point size.
    //   projectionMatrix[1][1] == 1 / tan(fovY / 2)
    //   so this converts a world-space size into pixels at the current depth.
    // Using a fixed constant here instead makes sprites balloon at distance.
    float pxScale = projectionMatrix[1][1] * 0.5 * uViewportH;
    gl_PointSize = uSize * pxScale / max(0.25, -mv.z);

    gl_Position = projectionMatrix * mv;
  }
`;

const PETAL_FRAG = /* glsl */`
  precision mediump float;
  uniform sampler2D uMap;
  varying float vAlpha;
  varying float vSpin;

  void main() {
    if (vAlpha <= 0.001) discard;

    // Rotate the sprite inside the point quad.
    vec2 uv = gl_PointCoord - 0.5;
    float c = cos(vSpin), s = sin(vSpin);
    uv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c) + 0.5;

    vec4 tex = texture2D(uMap, uv);
    vec3 col = tex.rgb * 1.25;

    gl_FragColor = vec4(col, tex.a * vAlpha * 0.92);
    if (gl_FragColor.a < 0.01) discard;
  }
`;

export class Sakura {
  constructor(scene, quality, lighting, colliders) {
    this.scene = scene;
    this.quality = quality;
    this.lighting = lighting;
    this.colliders = colliders;

    this.group = new THREE.Group();
    this.group.name = 'Sakura';
    scene.add(this.group);

    this.rng = makeRNG(0x5a2a1a);
    this.trees = [];
    this.petalSystem = null;
    this.time = 0;
    this.wind = 0.0;

    this._buildArea();
    this._buildTrees();
    this._buildPetals();
    this._buildPlanters();
  }

  _buildArea() {
    const a = WORLD.sakuraArea;
    const w = a.x1 - a.x0, d = a.z1 - a.z0;

    // Gravel courtyard floor.
    const ground = mesh(new THREE.PlaneGeometry(w + 10, d + 10),
      new THREE.MeshStandardMaterial({
        color: 0x3a3833, roughness: 0.96, metalness: 0.0, envMapIntensity: 0.5,
      }), { pos: [(a.x0 + a.x1) / 2, 0.02, (a.z0 + a.z1) / 2], cast: false });
    ground.rotation.x = -Math.PI / 2;
    ground.userData.collide = false;
    ground.userData.surface = 'concrete';
    this.group.add(ground);

    this.area = a;
  }

  _buildTrees() {
    const a = this.area;
    const n = this.quality.sakuraTrees;
    const spots = [
      [a.x0 + 2.5, a.z0 + 2.0], [a.x1 - 2.5, a.z0 + 2.0],
      [a.x0 + 2.5, a.z1 - 2.0], [a.x1 - 2.5, a.z1 - 2.0],
      [(a.x0 + a.x1) / 2, a.z0 + 4.0], [a.x0 + 5.5, (a.z0 + a.z1) / 2],
      [a.x1 - 5.5, (a.z0 + a.z1) / 2], [(a.x0 + a.x1) / 2, a.z1 - 3.0],
    ];

    for (let i = 0; i < n; i++) {
      const [x, z] = spots[i % spots.length];
      const scale = 0.85 + this.rng() * 0.55;
      const tree = buildSakuraTree(this.rng, scale);
      tree.position.set(x, 0, z);
      tree.rotation.y = this.rng() * Math.PI * 2;
      this.group.add(tree);
      this.trees.push(tree);

      // Trunk collider.
      this.colliders.push({
        min: new THREE.Vector3(x - 0.34, 0, z - 0.34),
        max: new THREE.Vector3(x + 0.34, 3.0, z + 0.34),
        surface: 'wood',
      });

      // Pink uplight at the base of each tree.
      this.lighting?.registerFixture({
        position: new THREE.Vector3(x, 0.35, z),
        color: 0xff9ec4, intensity: 9, distance: 10,
      });
    }
  }

  _buildPetals() {
    const n = this.quality.petals;
    if (n <= 0) return;

    const a = this.area;
    const geo = new THREE.BufferGeometry();

    const origin = new Float32Array(n * 3);
    const phase = new Float32Array(n);
    const speed = new Float32Array(n);
    const sway = new Float32Array(n);
    const spin = new Float32Array(n);

    const padX = 16, padZ = 14;
    for (let i = 0; i < n; i++) {
      origin[i * 3] = a.x0 - padX + this.rng() * (a.x1 - a.x0 + padX * 2);
      origin[i * 3 + 1] = 1.0 + this.rng() * 11.0;
      origin[i * 3 + 2] = a.z0 - padZ + this.rng() * (a.z1 - a.z0 + padZ * 2);
      phase[i] = this.rng();
      speed[i] = 0.35 + this.rng() * 0.75;
      sway[i] = 0.5 + this.rng() * 2.4;
      spin[i] = (this.rng() - 0.5) * 2.4;
    }

    geo.setAttribute('position', new THREE.BufferAttribute(origin.slice(), 3));
    geo.setAttribute('aOrigin', new THREE.BufferAttribute(origin, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    geo.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
    geo.setAttribute('aSpin', new THREE.BufferAttribute(spin, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3((a.x0 + a.x1) / 2, 6, (a.z0 + a.z1) / 2), 46);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSize: { value: 0.085 },        // metres — a cherry petal is ~8 cm
        uWind: { value: 0.12 },
        uViewportH: { value: 1080 },
        uMap: { value: T.petalSprite() },
      },
      vertexShader: PETAL_VERT,
      fragmentShader: PETAL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.group.add(points);
    this.petalSystem = points;
  }

  _buildPlanters() {
    const a = this.area;
    // Low stone kerb around the courtyard; the -X side is left open so the
    // player can walk in from the hall.
    const kerbMat = new THREE.MeshStandardMaterial({
      color: 0x555c63, roughness: 0.9, metalness: 0.02,
    });
    const kw = a.x1 - a.x0 + 8, kd = a.z1 - a.z0 + 8;
    const cx = (a.x0 + a.x1) / 2, cz = (a.z0 + a.z1) / 2;

    for (const s of [-1, 1]) {
      const kx = mesh(new THREE.BoxGeometry(kw, 0.34, 0.3), kerbMat,
        { pos: [cx, 0.17, cz + s * kd / 2], cast: true });
      this.group.add(kx);
      this.colliders.push({
        min: new THREE.Vector3(cx - kw / 2, 0, cz + s * kd / 2 - 0.15),
        max: new THREE.Vector3(cx + kw / 2, 0.34, cz + s * kd / 2 + 0.15),
        surface: 'concrete',
      });
    }
  }

  update(dt) {
    this.time += dt;
    if (this.petalSystem) {
      const u = this.petalSystem.material.uniforms;
      u.uTime.value = this.time;
      // Slow gust cycle.
      this.wind = 0.1 + Math.sin(this.time * 0.17) * 0.09 + Math.sin(this.time * 0.061) * 0.05;
      u.uWind.value = this.wind;
    }
  }

  /** Keep the perspective-correct point size accurate across resolutions. */
  setViewportHeight(h) {
    if (this.petalSystem) this.petalSystem.material.uniforms.uViewportH.value = h;
  }

  setQuality(q) {
    this.quality = q;
    if (this.petalSystem) {
      const n = Math.min(this.petalSystem.geometry.attributes.aOrigin.count, q.petals);
      this.petalSystem.geometry.setDrawRange(0, n);
    }
  }
}
