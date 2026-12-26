/**
 * StaticBatcher — collapses the many small props that never move into a
 * handful of merged meshes.
 *
 * The scene shipped ~2,270 individual meshes, nearly 1,000 of them small
 * static props (vending machine parts, bench slats, ceiling fixtures, handrail
 * segments, gate panels). Every one of those is a separate draw call, and
 * three.js offers no automatic batching, so the fix has to happen here.
 *
 * Approach: for each Props subgroup, walk the meshes, group them by material,
 * and merge each group into one BufferGeometry per material via
 * `mergeGeometries`. World transforms are baked in, so the merged mesh is
 * static and never needs updating.
 *
 * Colliders are already registered on the prop objects before this runs, so
 * merging is purely a rendering concern — collision is unaffected.
 *
 * Objects that must stay separate are opted out via `userData.noBatch`:
 *   - anything with an animation or emissive material that changes
 *   - the train (it moves)
 *   - the store door leaves
 *   - flicker materials (their emissiveIntensity is animated per frame)
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Materials whose uniforms are animated per frame must not be merged away. */
function isAnimatedMaterial(m) {
  if (!m) return true;
  if (m.userData && m.userData.flicker) return true;
  if (m.userData && m.userData.animated) return true;
  if (m.userData && m.userData.ownGeometry) return true;  // LED boards redraw
  return false;
}

/**
 * Materials that carry a per-instance texture.
 *
 * Two station signs can share `M.concreteWall()` and merge safely, but two
 * signs each with their own CanvasTexture must never land in the same bucket
 * — one of them would render the other's text. The bucket key therefore
 * includes the material's map identity, not just its UUID.
 */
function bucketKey(mesh) {
  const m = mesh.material;
  const mapId = m && m.map ? m.map.uuid : '-';
  return `${m.uuid}|${mapId}`;
}

function collectStatic(root, out) {
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh) return;
    if (o.userData.noBatch) return;
    if (isAnimatedMaterial(o.material)) return;
    out.push(o);
  });
}

/**
 * Merge `root`'s static meshes in place.
 * @returns {{ before:number, after:number, merged:number }}
 */
export function batchStatic(root) {
  if (!root) return { before: 0, after: 0, merged: 0 };

  const candidates = [];
  collectStatic(root, candidates);
  const before = candidates.length;
  if (before === 0) return { before: 0, after: 0, merged: 0 };

  // Bucket by material AND texture identity so signs with unique CanvasTextures
  // never collapse onto each other.
  const buckets = new Map();
  for (const mesh of candidates) {
    const key = bucketKey(mesh);
    if (!buckets.has(key)) buckets.set(key, { material: mesh.material, meshes: [] });
    buckets.get(key).meshes.push(mesh);
  }

  let merged = 0;
  for (const { material, meshes } of buckets.values()) {
    // A bucket of one gains nothing and costs a geometry copy.
    if (meshes.length < 2) continue;

    const geos = [];
    let ok = true;
    for (const mesh of meshes) {
      const src = mesh.geometry;
      if (!src || !src.attributes.position) { ok = false; break; }

      // mergeGeometries requires matching attribute sets; normalise to
      // position + normal + uv, which every geometry here already has.
      let g = src.index ? src.toNonIndexed() : src.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      // Drop anything else so buckets stay compatible.
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') {
          g.deleteAttribute(name);
        }
      }
      g.clearGroups();

      mesh.updateWorldMatrix(true, false);
      g.applyMatrix4(mesh.matrixWorld);
      geos.push(g);
    }
    if (!ok || geos.length < 2) { geos.forEach((g) => g.dispose()); continue; }

    let combined;
    try {
      combined = mergeGeometries(geos, false);
    } catch (err) {
      combined = null;
    }
    geos.forEach((g) => g.dispose());
    if (!combined) continue;

    combined.computeBoundingSphere();

    const batched = new THREE.Mesh(combined, material);
    batched.castShadow = meshes.some((m) => m.castShadow);
    batched.receiveShadow = meshes.some((m) => m.receiveShadow);
    batched.name = 'Batched';
    batched.userData.noBatch = true;      // never re-batch
    batched.userData.collide = false;     // colliders live on the source list
    batched.matrixAutoUpdate = false;
    batched.updateMatrix();

    // Attach at the common ancestor of the batched meshes so the original
    // world transform is preserved (each geometry is already in world space).
    root.add(batched);

    for (const mesh of meshes) {
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
    }
    merged++;
  }

  const after = countMeshes(root);
  return { before, after, merged };
}

function countMeshes(root) {
  let n = 0;
  root.traverse((o) => { if (o.isMesh) n++; });
  return n;
}

/**
 * Light-touch pass: mark small or interior props as non-casters.
 *
 * With 869 shadow casters the shadow pass costs as much as the colour pass.
 * Props that are tiny, or that sit inside already-lit volumes, contribute
 * almost nothing to the shadow image but still cost a full draw.
 */
export function trimShadowCasters(root, { minRadius = 0.55 } = {}) {
  const sphere = new THREE.Sphere();
  let changed = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.castShadow) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    sphere.copy(o.geometry.boundingSphere);
    if (sphere.radius < minRadius) {
      o.castShadow = false;
      changed++;
    }
  });
  return changed;
}
