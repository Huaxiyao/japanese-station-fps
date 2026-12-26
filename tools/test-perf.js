/**
 * Render cost breakdown.
 *
 * Groups the scene's renderable objects by the subsystem that built them and
 * reports draw calls, triangles and mesh counts, so optimisation targets the
 * right thing instead of guessing.
 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle',
           '--use-angle=swiftshader', '--disable-frame-rate-limit',
           '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
           '--window-size=960,540', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 540 });
  page.on('pageerror', (e) => console.log('PAGEERR:', e.message));

  await page.goto('http://localhost:3003/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  for (let i = 0; i < 360; i++) {
    const m = await page.evaluate(() => window.__game?.mode);
    const up = await page.evaluate(() => document.getElementById('start')?.classList.contains('active'));
    if (m === 'MENU' && up) break;
    await sleep(500);
  }
  await page.evaluate(() => { window.__game.startMission(); window.__game.input.locked = true; });
  await sleep(2000);

  const report = await page.evaluate(() => {
    const g = window.__game;

    // Label every object with the subsystem that owns it by walking up to a
    // known root.
    const roots = [
      ['Station', g.station.group],
      ['Props', g.station.props.group],
      ['Store', g.station.store.group],
      ['Sakura', g.sakura.group],
      ['Train', g.train.group],
      ['Weapon(view)', g.weapon.viewRoot],
      ['Particles', null],
    ];
    const ownerOf = new Map();
    for (const [name, root] of roots) {
      if (!root) continue;
      root.traverse((o) => { if (!ownerOf.has(o)) ownerOf.set(o, name); });
    }
    // Particle + FX systems live in their own objects.
    for (const k of Object.keys(g.particles.systems)) {
      ownerOf.set(g.particles.systems[k].points, 'Particles:' + k);
    }
    ownerOf.set(g.particles.flash.sprite, 'Particles:flash');
    ownerOf.set(g.particles.flash.sprite2, 'Particles:flash');
    ownerOf.set(g.particles.shells.mesh, 'Particles:shells');
    ownerOf.set(g.particles.tracers.mesh, 'Particles:tracers');
    ownerOf.set(g.particles.decals.mesh, 'Particles:decals');
    for (const e of g.enemies.active) ownerOf.set(e.object, 'Enemies');

    const tally = {};
    const bump = (k, mesh) => {
      tally[k] = tally[k] || { meshes: 0, instanced: 0, tris: 0, uniqueMats: new Set() };
      tally[k].meshes++;
      if (mesh.isInstancedMesh) tally[k].instanced++;
      const g2 = mesh.geometry;
      if (g2) {
        const idx = g2.index ? g2.index.count : (g2.attributes.position?.count || 0);
        const inst = mesh.isInstancedMesh ? mesh.count : 1;
        tally[k].tris += (idx / 3) * inst;
      }
      if (mesh.material) tally[k].uniqueMats.add(mesh.material.uuid);
    };

    let unowned = 0;
    g.scene.traverse((o) => {
      if (!o.isMesh) return;
      let name = null;
      let p = o;
      while (p) { if (ownerOf.has(p)) { name = ownerOf.get(p); break; } p = p.parent; }
      if (!name) { unowned++; name = '(unowned)'; }
      bump(name, o);
    });

    const rows = Object.entries(tally)
      .map(([k, v]) => ({
        group: k,
        meshes: v.meshes,
        instanced: v.instanced,
        tris: Math.round(v.tris),
        materials: v.uniqueMats.size,
      }))
      .sort((a, b) => b.meshes - a.meshes);

    // Shadow pass cost: count casters.
    let casters = 0;
    g.scene.traverse((o) => { if (o.isMesh && o.castShadow) casters++; });

    // Material count actually compiled.
    const mats = new Set();
    g.scene.traverse((o) => { if (o.isMesh && o.material) mats.add(o.material.uuid); });

    return {
      rendererInfo: {
        calls: g.renderer.info.render.calls,
        triangles: g.renderer.info.render.triangles,
        programs: g.renderer.info.programs.length,
        textures: g.renderer.info.memory.textures,
        geometries: g.renderer.info.memory.geometries,
      },
      sceneMeshes: rows.reduce((a, b) => a + b.meshes, 0),
      unownedMeshes: unowned,
      shadowCasters: casters,
      uniqueSceneMaterials: mats.size,
      shadowMapSize: g.quality.shadowMap,
      pixelRatio: g.renderer.getPixelRatio(),
      rows,
    };
  });

  console.log(JSON.stringify(report, null, 2));
  await browser.close();
})();
