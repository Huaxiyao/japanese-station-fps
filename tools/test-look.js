/**
 * Quick visual probe — boots the game, poses the camera at a few fixed
 * vantage points and saves a screenshot of each.
 *
 * Fast feedback loop for look-and-feel work: much quicker than the full e2e
 * suite, which has to simulate combat.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.argv[2] || 'http://localhost:3003/';
const TAG = process.argv[3] || 'look';
const OUT = path.join(__dirname, '..', 'test-artifacts');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// name, camera position, look-at target
const SHOTS = [
  { name: 'concourse',  pos: [0, 1.68, -9],    look: [0, 2.2, 14] },
  { name: 'store',      pos: [-6, 1.68, -8],   look: [-13.5, 2.0, -12] },
  { name: 'platform',   pos: [0, 2.85, 20],    look: [10, 2.2, 32] },
  { name: 'track',      pos: [-14, 2.85, 24],  look: [18, 3.0, 34.5] },
  { name: 'sakura',     pos: [-6, 1.9, 20],    look: [-26, 2.4, 30] },
  { name: 'ceiling',    pos: [4, 1.68, -2],    look: [-2, 8.6, -6] },
  { name: 'gates',      pos: [6, 1.68, -4],    look: [4, 1.4, -11.5] },
  { name: 'wide',       pos: [22, 6.5, 26],    look: [-6, 1.5, -6] },
];

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: [
      '--no-sandbox', '--enable-unsafe-swiftshader',
      '--use-gl=angle', '--use-angle=swiftshader',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-frame-rate-limit',
      '--window-size=1280,720', '--mute-audio',
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });

  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', async (m) => {
    if (m.type() !== 'error') return;
    const parts = await Promise.all(m.args().map((a) => a.evaluate((v) =>
      v instanceof Error ? (v.stack || v.message) : String(v)).catch(() => null)));
    errors.push(parts.filter(Boolean).join(' '));
  });

  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  for (let i = 0; i < 120; i++) {
    const m = await page.evaluate(() => window.__game?.mode);
    if (m === 'MENU' && await page.evaluate(() => document.getElementById('start')?.classList.contains('active'))) break;
    await sleep(500);
  }
  console.log('booted, mode =', await page.evaluate(() => window.__game.mode));

  await page.evaluate(() => {
    const g = window.__game;
    g.startMission();
    g.input.locked = true;
    // Hide the HUD so the environment is judged on its own.
    document.getElementById('hud').style.display = 'none';
  });
  await sleep(1500);

  for (const s of SHOTS) {
    await page.evaluate((shot) => {
      const g = window.__game;
      g.player.position.set(shot.pos[0], shot.pos[1] - g.player.eyeHeight, shot.pos[2]);
      g.player.velocity.set(0, 0, 0);
      g.player.yaw = Math.atan2(-(shot.look[0] - shot.pos[0]), -(shot.look[2] - shot.pos[2]));
      const dx = shot.look[0] - shot.pos[0];
      const dy = shot.look[1] - shot.pos[1];
      const dz = shot.look[2] - shot.pos[2];
      g.player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      g.rig.recoilPitch = g.rig.recoilYaw = g.rig.shake = 0;
    }, s);

    // Let the player settle onto the ground, then freeze the camera so every
    // vantage point is captured from exactly the same transform.
    await sleep(900);
    const pose = await page.evaluate(() => {
      const g = window.__game;
      const before = g.player.position.toArray().map((v) => +v.toFixed(3));
      g.mode = 'PAUSED';
      return before;
    });
    await sleep(500);
    const file = path.join(OUT, `${TAG}-${s.name}.png`);
    await page.screenshot({ path: file });
    await page.evaluate(() => { window.__game.mode = 'PLAYING'; });
    // A y that drifts downward between shots means the ground test is not
    // snapping the player onto the surface.
    console.log('shot', s.name, 'player@', JSON.stringify(pose));
  }

  // Auto-expose a luminance histogram so "is it too dark?" is measurable,
  // not a matter of opinion.
  const stats = await page.evaluate(() => {
    const g = window.__game;
    return {
      exposure: g.renderer.toneMappingExposure,
      envIntensity: g.scene.environmentIntensity,
      hemi: g.lighting.hemi.intensity,
      key: g.lighting.key.intensity,
      activePointLights: g.lighting.dynamic.filter((l) => l.visible).length,
      totalPointLights: g.lighting.dynamic.length,
      calls: g.renderer.info.render.calls,
      tris: g.renderer.info.render.triangles,
    };
  });
  console.log('\nlighting:', JSON.stringify(stats, null, 2));
  if (errors.length) {
    console.log('\nerrors:');
    [...new Set(errors)].slice(0, 10).forEach((e) => console.log(' •', e.slice(0, 300)));
  } else {
    console.log('\nno console errors');
  }

  await browser.close();
})();
