/**
 * Enemy contact check.
 *
 * Spawns a wave, then for each living hostile reports whether it is:
 *   - within the camera frustum (actually drawable)
 *   - within a reasonable engagement distance
 *   - actually engaging (has noticed the player)
 *
 * Also frames the nearest one so the result can be confirmed visually.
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
    console.log('ERR:', parts.filter(Boolean).join(' ').slice(0, 300));
  });

  await page.goto('http://localhost:3003/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  for (let i = 0; i < 360; i++) {
    const m = await page.evaluate(() => window.__game?.mode);
    const up = await page.evaluate(() => document.getElementById('start')?.classList.contains('active'));
    if (m === 'MENU' && up) break;
    await sleep(500);
  }

  await page.evaluate(() => { window.__game.startMission(); window.__game.input.locked = true; });

  // Let the wave spawn (waits in GAME time, not wall time).
  for (let i = 0; i < 300; i++) {
    const s = await page.evaluate(() => {
      const e = window.__game.enemies;
      return e.active.filter((x) => x.alive).length;
    });
    if (s >= 4) break;
    await sleep(300);
  }
  await sleep(1500);

  const report = await page.evaluate(() => {
    const g = window.__game;
    const cam = g.camera;
    return {
      hudTargets: document.getElementById('targetsNum').textContent,
      wave: g.enemies.waveIndex,
      alive: g.enemies.aliveCount,
      list: g.enemies.active.filter((e) => e.alive).map((e) => {
        const torso = e.hitZones.find((z) => z.name === 'torso');
        const ndc = torso.center.clone().project(cam);
        const d = e.position.distanceTo(cam.position);
        return {
          type: e.type,
          dist: +d.toFixed(1),
          state: e.state,
          aware: +e.awareness.toFixed(2),
          hasLOS: e.hasLOS,
          onScreen: Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1 && ndc.z < 1,
        };
      }),
    };
  });
  console.log(JSON.stringify(report, null, 2));

  // Frame the nearest hostile from a few metres and shoot it.
  const framed = await page.evaluate(() => {
    const g = window.__game;
    let best = null, bd = 1e9;
    for (const e of g.enemies.active) {
      if (!e.alive) continue;
      const d = e.position.distanceTo(g.player.position);
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) return null;
    const torso = best.hitZones.find((z) => z.name === 'torso').center;
    // Stand 6 m away, offset, looking at the chest.
    const away = new (torso.constructor)(torso.x - g.player.position.x, 0, torso.z - g.player.position.z).normalize();
    g.player.position.set(torso.x + away.x * 6, torso.y - g.player.eyeHeight, torso.z + away.z * 6);
    g.player.velocity.set(0, 0, 0);
    const d = torso.clone().sub(
      g.player.position.clone().setY(g.player.position.y + g.player.eyeHeight)).normalize();
    g.player.yaw = Math.atan2(-d.x, -d.z);
    g.player.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
    g.rig.recoilPitch = g.rig.recoilYaw = 0;
    return { type: best.type, state: best.state, awareness: +best.awareness.toFixed(2) };
  });
  console.log('framed:', JSON.stringify(framed));
  await sleep(1500);
  await page.screenshot({ path: path.join(OUT, 'enemy-framed.png') });

  // Fire and see if it reacts.
  const shot = await page.evaluate(async () => {
    const g = window.__game;
    g.input.mouse.left = true;
    for (let i = 0; i < 25; i++) await new Promise((r) => requestAnimationFrame(r));
    g.input.mouse.left = false;
    return {
      shots: g.combat.shotsFired,
      hits: g.combat.shotsHit,
      enemyHp: g.enemies.active.filter((e) => e.alive).map((e) => Math.round(e.hp)),
    };
  });
  console.log('fired:', JSON.stringify(shot));

  await browser.close();
})();
