/**
 * Lighting diagnostic — reports what the light rig is actually doing at a
 * given vantage point, plus measured framebuffer brightness.
 *
 * Answers "is it dark because nothing is lit, or because nothing is
 * reaching the camera?" with numbers instead of eyeballing a screenshot.
 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SHOTS = [
  { name: 'concourse', pos: [0, 1.68, -9],    look: [0, 2.2, 14] },
  { name: 'platform',  pos: [0, 2.85, 20],    look: [10, 2.2, 32] },
  { name: 'sakura',    pos: [-6, 1.9, 20],    look: [-26, 2.4, 30] },
  { name: 'store',     pos: [-6, 1.68, -8],   look: [-13.5, 2.0, -12] },
];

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
  for (let i = 0; i < 120; i++) {
    if (m === 'MENU' && await page.evaluate(() => document.getElementById('start')?.classList.contains('active'))) break;
    await sleep(500);
  }

  await page.evaluate(() => {
    window.__game.startMission();
    window.__game.input.locked = true;
    document.getElementById('hud').style.display = 'none';
  });
  await sleep(1500);

  for (const s of SHOTS) {
    await page.evaluate((shot) => {
      const g = window.__game;
      g.player.position.set(shot.pos[0], shot.pos[1] - g.player.eyeHeight, shot.pos[2]);
      g.player.velocity.set(0, 0, 0);
      g.player.yaw = Math.atan2(-(shot.look[0] - shot.pos[0]), -(shot.look[2] - shot.pos[2]));
      g.player.pitch = Math.atan2(shot.look[1] - shot.pos[1],
        Math.hypot(shot.look[0] - shot.pos[0], shot.look[2] - shot.pos[2]));
      g.rig.recoilPitch = g.rig.recoilYaw = g.rig.shake = 0;
    }, s);
    await sleep(900);

    const info = await page.evaluate(() => {
      const g = window.__game;
      const cam = g.camera.position;

      const dyn = g.lighting.dynamic
        .filter((l) => l.visible && l.intensity > 0.001)
        .map((l) => ({
          d: +l.position.distanceTo(cam).toFixed(1),
          i: +l.intensity.toFixed(2),
          dist: l.distance,
        }))
        .sort((a, b) => a.d - b.d);

      // What does the shadow map think about the ground under the camera?
      return {
        cam: [+cam.x.toFixed(2), +cam.y.toFixed(2), +cam.z.toFixed(2)],
        totalFixtures: g.lighting.emissiveMeshes.length,
        activeDyn: dyn.length,
        poolSize: g.lighting.dynamic.length,
        nearest6: dyn.slice(0, 6),
        keyIntensity: g.lighting.key.intensity,
        keyShadows: g.lighting.key.castShadow,
        keyPos: g.lighting.key.position.toArray().map((v) => +v.toFixed(1)),
        hemi: g.lighting.hemi.intensity,
        ambient: g.lighting.ambient ? g.lighting.ambient.intensity : null,
        exposure: g.renderer.toneMappingExposure,
        envIntensity: g.scene.environmentIntensity,
        bloom: g.postfx.bloomPass.enabled,
        bloomThreshold: g.postfx.bloomPass.threshold,
        bloomStrength: g.postfx.bloomPass.strength,
      };
    });

    // Measure actual rendered brightness from the canvas.
    const lum = await page.evaluate(() => {
      const src = document.getElementById('viewport');
      const c = document.createElement('canvas');
      c.width = 160; c.height = 90;
      const ctx = c.getContext('2d');
      ctx.drawImage(src, 0, 0, 160, 90);
      const d = ctx.getImageData(0, 0, 160, 90).data;
      let sum = 0, mx = 0, dark = 0;
      const hist = new Array(8).fill(0);
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        sum += l; if (l > mx) mx = l; if (l < 12) dark++;
        hist[Math.min(7, Math.floor(l / 32))]++;
      }
      const n = d.length / 4;
      return {
        meanLuma: +(sum / n).toFixed(1),
        maxLuma: +mx.toFixed(0),
        pctNearBlack: +((dark / n) * 100).toFixed(1),
        histogram: hist.map((h) => +((h / n) * 100).toFixed(1)),
      };
    });

    console.log(`\n=== ${s.name} ===`);
    console.log(JSON.stringify({ ...info, luminance: lum }, null, 2));
  }

  await browser.close();
})();
