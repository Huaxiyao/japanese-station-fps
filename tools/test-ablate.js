/**
 * Lighting ablation — toggles one lighting factor at a time and screenshots
 * the result, so "why is this area dark" gets answered by evidence rather than
 * by theory.
 *
 *   base      — as shipped
 *   noBloom   — post-processing bloom disabled
 *   noShadow  — key light shadow disabled
 *   hemiX3    — hemisphere + ambient tripled
 *   noDyn     — all dynamic point lights off (isolates the practicals)
 *   envX3     — scene.environmentIntensity tripled
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, '..', 'test-artifacts');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SHOTS = [
  { name: 'platform', pos: [0, 2.85, 20], look: [10, 2.2, 32] },
  { name: 'concourse', pos: [0, 1.68, -9], look: [0, 2.2, 14] },
];

const MODES = ['base', 'noBloom', 'noShadow', 'hemiX3', 'noDyn', 'envX3'];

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

  // Wait for the game to actually finish booting. The procedural texture pass
  // is slow under SwiftShader, so this can take well over a minute.
  let booted = false;
  for (let i = 0; i < 360; i++) {
    const m = await page.evaluate(() => window.__game?.mode);
    if (m === 'MENU' && await page.evaluate(() => document.getElementById('start')?.classList.contains('active'))) { booted = true; break; }
    await sleep(500);
  }
  if (!booted) {
    const st = await page.evaluate(() => ({
      mode: window.__game?.mode,
      load: document.getElementById('loadStatus')?.textContent,
      fatal: document.getElementById('fatal')?.innerText?.slice(0, 300),
    }));
    console.log('BOOT FAILED:', JSON.stringify(st));
    await browser.close();
    process.exit(1);
  }

  const started = await page.evaluate(() => {
    const g = window.__game;
    try {
      g.startMission();
      g.input.locked = true;
      document.getElementById('hud').style.display = 'none';
      window.__base = {
        hemi: g.lighting.hemi.intensity,
        ambient: g.lighting.ambient.intensity,
        env: g.scene.environmentIntensity,
        key: g.lighting.key.castShadow,
        bloom: g.postfx.bloomPass.enabled,
      };
      return { ok: true, mode: g.mode };
    } catch (err) {
      return { ok: false, err: String(err && err.stack || err) };
    }
  });
  console.log('startMission:', JSON.stringify(started));
  if (!started.ok) { await browser.close(); process.exit(1); }

  await sleep(1500);

  const apply = (mode) => page.evaluate((m) => {
    const g = window.__game;
    const b = window.__base;
    g.lighting.hemi.intensity = b.hemi;
    g.lighting.ambient.intensity = b.ambient;
    g.scene.environmentIntensity = b.env;
    g.lighting.key.castShadow = b.key;
    g.postfx.bloomPass.enabled = b.bloom;
    g.lighting.dynamic.forEach((l) => { l.userData.forceOff = false; });

    if (m === 'noBloom') g.postfx.bloomPass.enabled = false;
    if (m === 'noShadow') g.lighting.key.castShadow = false;
    if (m === 'hemiX3') {
      g.lighting.hemi.intensity = b.hemi * 3;
      g.lighting.ambient.intensity = b.ambient * 3;
    }
    if (m === 'noDyn') g.lighting.dynamic.forEach((l) => { l.userData.forceOff = true; });
    if (m === 'envX3') g.scene.environmentIntensity = b.env * 3;
  }, mode);

  for (const s of SHOTS) {
    for (const mode of MODES) {
      await apply(mode);
      await page.evaluate((shot) => {
        const g = window.__game;
        g.player.position.set(shot.pos[0], shot.pos[1] - g.player.eyeHeight, shot.pos[2]);
        g.player.velocity.set(0, 0, 0);
        g.player.yaw = Math.atan2(-(shot.look[0] - shot.pos[0]), -(shot.look[2] - shot.pos[2]));
        g.player.pitch = Math.atan2(shot.look[1] - shot.pos[1],
          Math.hypot(shot.look[0] - shot.pos[0], shot.look[2] - shot.pos[2]));
        g.rig.recoilPitch = g.rig.recoilYaw = g.rig.shake = 0;
        g.rig.visPitch = g.rig.visYaw = g.rig.dip = 0;
        g.rig.visVelP = g.rig.visVelY = g.rig.dipVel = 0;
      }, s);

      // Let the player settle onto the ground, then FREEZE the camera by
      // switching to PAUSED. Without this the player keeps simulating between
      // modes and the images are not comparable.
      await sleep(700);
      const pose = await page.evaluate(() => {
        const g = window.__game;
        g.mode = 'PAUSED';
        return { pos: g.player.position.toArray().map((v) => +v.toFixed(2)) };
      });
      await sleep(600);
      await page.screenshot({ path: path.join(OUT, `ablate-${s.name}-${mode}.png`) });
      await page.evaluate(() => { window.__game.mode = 'PLAYING'; });
      console.log('shot', s.name, mode, 'player@', JSON.stringify(pose.pos));
    }
  }

  await browser.close();
})();
