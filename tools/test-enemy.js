/**
 * Enemy visibility diagnostic.
 *
 * Answers: is the enemy missing from the scene graph, present but not
 * rendered (material / culling / scale / position), or simply elsewhere?
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, '..', 'test-artifacts');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle',
           '--use-angle=swiftshader', '--disable-frame-rate-limit',
           '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
           '--window-size=1280,720', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (e) => console.log('PAGEERR:', e.message));
  page.on('console', async (m) => {
    if (m.type() !== 'error') return;
    const parts = await Promise.all(m.args().map((a) => a.evaluate((v) =>
      v instanceof Error ? (v.stack || v.message) : String(v)).catch(() => null)));
    console.log('ERR:', parts.filter(Boolean).join(' ').slice(0, 400));
  });

  await page.goto('http://localhost:3003/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  for (let i = 0; i < 360; i++) {
    const m = await page.evaluate(() => window.__game?.mode);
    const up = await page.evaluate(() => document.getElementById('start')?.classList.contains('active'));
    if (m === 'MENU' && up) break;
    await sleep(500);
  }
  await sleep(500);

  await page.evaluate(() => { window.__game.startMission(); window.__game.input.locked = true; });

  // Wait for enemies using in-game time (software rendering is ~1 fps).
  for (let i = 0; i < 200; i++) {
    const n = await page.evaluate(() => window.__game.enemies.aliveCount);
    if (n > 0) break;
    await sleep(200);
  }
  await sleep(800);

  const diag = await page.evaluate(() => {
    const g = window.__game;
    const cam = g.camera;
    const out = { enemies: [], camPos: cam.position.toArray().map((v) => +v.toFixed(2)) };

    for (const e of g.enemies.active) {
      let meshes = 0, visibleMeshes = 0, frustumCulled = 0, mats = new Set();
      const bb = new (window.THREE_BOX3 || Object)();
      e.object.traverse((o) => {
        if (o.isMesh) {
          meshes++;
          if (o.visible) visibleMeshes++;
          if (o.frustumCulled) frustumCulled++;
          if (o.material) mats.add(o.material.type + ':' + (o.material.color?.getHexString?.() || '?'));
        }
      });

      // Project the torso to NDC to see where it lands on screen.
      const torso = e.hitZones.find((z) => z.name === 'torso');
      const ndc = torso ? torso.center.clone().project(cam) : null;
      const dist = e.position.distanceTo(cam.position);

      // Is the enemy's object actually attached to the scene?
      let inScene = false;
      g.scene.traverse((o) => { if (o === e.object) inScene = true; });

      out.enemies.push({
        type: e.type,
        alive: e.alive,
        state: e.state,
        inScene,
        objVisible: e.object.visible,
        pos: e.position.toArray().map((v) => +v.toFixed(2)),
        dist: +dist.toFixed(2),
        worldScale: e.object.scale.toArray().map((v) => +v.toFixed(3)),
        meshes, visibleMeshes, frustumCulled,
        materials: [...mats].slice(0, 8),
        ndc: ndc ? [+ndc.x.toFixed(3), +ndc.y.toFixed(3), +ndc.z.toFixed(3)] : null,
        onScreen: ndc ? (Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1 && ndc.z > -1 && ndc.z < 1) : false,
        hp: Math.round(e.hp),
      });
    }

    out.count = g.enemies.active.length;
    out.alive = g.enemies.aliveCount;
    out.hudTargets = document.getElementById('targetsNum').textContent;
    return out;
  });

  console.log(JSON.stringify(diag, null, 2));

  // Frame the nearest enemy and screenshot.
  const framed = await page.evaluate(() => {
    const g = window.__game;
    const e = g.enemies.nearest(g.player.position);
    if (!e) return null;
    const torso = e.hitZones.find((z) => z.name === 'torso').center;
    // Stand 4 m from the enemy, at eye level, looking at its chest.
    const dir = new (torso.constructor)(0, 0, 1);
    g.player.position.set(torso.x + 0.5, torso.y - g.player.eyeHeight, torso.z + 4);
    g.player.velocity.set(0, 0, 0);
    const d = torso.clone().sub(g.camera.position).normalize();
    g.player.yaw = Math.atan2(-d.x, -d.z);
    g.player.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
    return { type: e.type, dist: +torso.distanceTo(g.camera.position).toFixed(2) };
  });
  console.log('framed:', JSON.stringify(framed));
  await sleep(1200);
  await page.screenshot({ path: path.join(OUT, 'enemy-check.png') });

  await browser.close();
})();
