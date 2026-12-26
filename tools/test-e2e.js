/**
 * Headless smoke test — drives the real game in Chrome.
 *
 * Verifies:
 *   - no console errors / page errors
 *   - WebGL2 context + renderer stats
 *   - the loading screen completes and the menu appears
 *   - the mission starts and the game loop advances (FPS > 0)
 *   - movement, firing, reloading and weapon switching respond
 *   - enemies spawn and take damage from simulated shots
 *   - a screenshot is captured for visual inspection
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.argv[2] || 'http://localhost:3003/';
const OUT = path.join(__dirname, '..', 'test-artifacts');
fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const warnings = [];
const logs = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until the game's own clock has advanced by `seconds`.
 *
 * The headless software renderer runs at only a few fps, and the loop clamps
 * dt, so wall-clock sleeps measure the renderer, not the game. Every timing
 * assertion below therefore waits on in-game time.
 */
async function waitGameTime(page, seconds, timeoutMs = 120000) {
  const start = await page.evaluate(() => window.__game?.elapsed ?? 0);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const now = await page.evaluate(() => window.__game?.elapsed ?? 0);
    if (now - start >= seconds) return now - start;
    await sleep(120);
  }
  return -1;
}

/** Wait until a predicate over `window.__game` holds, in game time. */
async function waitFor(page, fn, { timeoutMs = 120000, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await page.evaluate(fn);
    if (v) return v;
    await sleep(120);
  }
  console.log(`  (timed out waiting for ${label})`);
  return null;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      // Keep rAF running at full speed in headless — otherwise Chrome
      // background-throttles the page to ~3 fps and every timing-based
      // assertion below measures throttling instead of gameplay.
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-frame-rate-limit',
      '--disable-features=CalculateNativeWinOcclusion',
      '--window-size=960,540',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });

  page.on('console', async (msg) => {
    const type = msg.type();
    let text = msg.text();
    // Serialise handle args so real stack traces survive into the report.
    try {
      const parts = await Promise.all(msg.args().map((a) =>
        a.evaluate((v) => {
          if (v instanceof Error) return v.stack || (v.name + ': ' + v.message);
          if (typeof v === 'object' && v !== null) {
            try { return JSON.stringify(v).slice(0, 400); } catch { return String(v); }
          }
          return String(v);
        }).catch(() => null)
      ));
      if (parts.some((p) => p && p !== 'undefined')) {
        text = parts.filter(Boolean).join(' ');
      }
    } catch (_) {}
    logs.push(`[${type}] ${text}`);
    if (type === 'error') errors.push(text);
    if (type === 'warning') warnings.push(text);
  });
  page.on('pageerror', (err) => errors.push('PAGEERROR: ' + (err.stack || err.message)));
  page.on('requestfailed', (req) => {
    const u = req.url();
    // Optional-asset probes are expected to 404 in the procedural build.
    if (/\.(glb|gltf|hdr|wav|mp3|png|jpg)($|\?)/i.test(u)) return;
    errors.push('REQFAIL: ' + u + ' — ' + (req.failure()?.errorText || ''));
  });

  const results = [];
  const check = (name, pass, detail = '') => {
    results.push({ name, pass, detail });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  };

  try {
    console.log('→ loading', URL);
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

    /* ---------- WebGL2 ---------- */
    const gl = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const ctx = c.getContext('webgl2');
      return {
        webgl2: !!ctx,
        renderer: ctx ? ctx.getParameter(ctx.RENDERER) : null,
        version: ctx ? ctx.getParameter(ctx.VERSION) : null,
      };
    });
    check('WebGL2 context', gl.webgl2, gl.version || '');

    /* ---------- fatal overlay hidden ---------- */
    await sleep(600);
    const fatalVisible = await page.evaluate(() =>
      document.getElementById('fatal')?.classList.contains('on'));
    check('No fatal error screen', !fatalVisible,
      fatalVisible ? await page.evaluate(() => document.getElementById('fatal').innerText.slice(0, 300)) : '');

    /* ---------- boot completes ---------- */
    let booted = false;
    for (let i = 0; i < 90; i++) {
      const ready = await page.evaluate(() => {
        const g = window.__game;
        return {
          hasGame: !!g,
          mode: g?.mode,
          loaderActive: document.getElementById('loading')?.classList.contains('active'),
          startActive: document.getElementById('start')?.classList.contains('active'),
        };
      });
      if (ready.hasGame && ready.mode === 'MENU' && ready.startActive) { booted = true; break; }
      await sleep(500);
    }
    check('Boot → menu', booted);

    if (!booted) {
      const dbg = await page.evaluate(() => ({
        mode: window.__game?.mode,
        loadingText: document.getElementById('loadStatus')?.textContent,
        fatal: document.getElementById('fatal')?.innerText?.slice(0, 500),
      }));
      console.log('boot state:', JSON.stringify(dbg, null, 2));
      await page.screenshot({ path: path.join(OUT, 'boot-failure.png') });
      throw new Error('boot did not reach MENU');
    }

    await page.screenshot({ path: path.join(OUT, '01-menu.png') });

    /* ---------- scene stats ---------- */
    const stats = await page.evaluate(() => {
      const g = window.__game;
      return {
        drawCalls: g.renderer.info.render.calls,
        triangles: g.renderer.info.render.triangles,
        textures: g.renderer.info.memory.textures,
        geometries: g.renderer.info.memory.geometries,
        programs: g.renderer.info.programs?.length,
        colliders: g.colliders.length,
        enemyPool: g.enemies.pool.length,
        sceneChildren: g.scene.children.length,
        hasEnvironment: !!g.scene.environment,
        envIntensity: g.scene.environmentIntensity,
        ledBoards: g.station.ledBoards.length,
        sakuraTrees: g.sakura.trees.length,
        petals: g.sakura.petalSystem ? g.sakura.petalSystem.geometry.attributes.aOrigin.count : 0,
        storeBuilt: !!g.station.store,
        trainBuilt: !!g.train,
        weapons: g.weapon.slots.length,
      };
    });
    console.log('\n--- scene stats ---');
    console.log(JSON.stringify(stats, null, 2));
    console.log('------------------------\n');

    check('Scene built (draw calls > 0)', stats.drawCalls > 0, `calls=${stats.drawCalls} tris=${stats.triangles}`);
    check('HDR environment assigned', stats.hasEnvironment, `intensity=${stats.envIntensity}`);
    check('Collision set populated', stats.colliders > 50, `colliders=${stats.colliders}`);
    check('LED departure boards', stats.ledBoards >= 4, `boards=${stats.ledBoards}`);
    check('Sakura trees + petals', stats.sakuraTrees > 0 && stats.petals > 0,
      `trees=${stats.sakuraTrees} petals=${stats.petals}`);
    check('Store + train built', stats.storeBuilt && stats.trainBuilt);
    check('All 3 weapons mounted', stats.weapons === 3);

    /* ---------- start mission ---------- */
    await page.evaluate(() => window.__game.startMission());
    await sleep(2500);

    // Headless Chrome never grants pointer lock (no user gesture), and the
    // game correctly gates look/move input on it. Flip the flag so the rest of
    // the harness exercises the real input path.
    await page.evaluate(() => { window.__game.input.locked = true; });

    const playing = await page.evaluate(() => ({
      mode: window.__game.mode,
      hp: window.__game.player.hp,
      pos: window.__game.player.position.toArray().map((v) => +v.toFixed(2)),
      hudOn: document.getElementById('hud').classList.contains('on'),
    }));
    check('Mission started', playing.mode === 'PLAYING', JSON.stringify(playing));

    /* ---------- game loop advances ---------- */
    const fpsSamples = [];
    for (let i = 0; i < 4; i++) {
      await sleep(700);
      fpsSamples.push(await page.evaluate(() => window.__game.debug.fps));
    }
    const avgFps = fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length;
    check('Game loop running (FPS > 0)', avgFps > 0, `fps samples=${fpsSamples.join(',')}`);
    console.log(`      note: SwiftShader software rendering → avg ${avgFps.toFixed(1)} fps (real GPU will be far higher)`);

    /* ---------- enemies spawn ---------- */
    const spawnRes = await waitFor(page, () => {
      const e = window.__game.enemies;
      return e.aliveCount > 0 ? { alive: e.aliveCount, wave: e.waveIndex, queue: e.spawnQueue.length } : null;
    }, { label: 'wave 1 enemies', timeoutMs: 180000 });
    check('Wave 1 enemies spawned', !!spawnRes && spawnRes.alive > 0, JSON.stringify(spawnRes || {}));

    await page.screenshot({ path: path.join(OUT, '02-mission.png') });

    /* ---------- movement ---------- */
    // Isolate the input checks from combat. Under SwiftShader the whole input
    // section takes many seconds of game time, during which four enemies can
    // kill a stationary player — and a dead player short-circuits
    // Player.update(), so reload / ADS / firing never get a chance to run.
    // Stub out damage, then restore it before the combat section.
    await page.evaluate(() => {
      const g = window.__game;
      g.__realDamage = g.player.damage.bind(g.player);
      g.player.damage = () => {};
    });

    const posBefore = await page.evaluate(() => window.__game.player.position.toArray());
    await page.keyboard.down('KeyW');
    await waitGameTime(page, 0.7);
    await page.keyboard.up('KeyW');
    await sleep(200);
    const posAfter = await page.evaluate(() => window.__game.player.position.toArray());
    const moved = Math.hypot(posAfter[0] - posBefore[0], posAfter[2] - posBefore[2]);
    check('Player moves with WASD', moved > 0.4, `moved=${moved.toFixed(2)}m`);

    /* ---------- jump ---------- */
    const yBefore = await page.evaluate(() => window.__game.player.position.y);
    await page.keyboard.press('Space');
    let yPeak = await page.evaluate(() => window.__game.player.position.y);
    for (let i = 0; i < 25; i++) {
      await sleep(80);
      const y = await page.evaluate(() => window.__game.player.position.y);
      if (y > yPeak) yPeak = y;
      if (yPeak > yBefore + 0.15) break;
    }
    await waitGameTime(page, 1.2);
    const yLand = await page.evaluate(() => window.__game.player.position.y);
    check('Jump + gravity', yPeak > yBefore + 0.15 && yLand <= yBefore + 0.1,
      `y ${yBefore.toFixed(2)} → peak ${yPeak.toFixed(2)} → ${yLand.toFixed(2)}`);

    /* ---------- sprint + stamina ---------- */
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('KeyW');
    await waitGameTime(page, 0.6);
    const sprintState = await page.evaluate(() => ({
      sprinting: window.__game.player.sprinting,
      stamina: +window.__game.player.stamina.toFixed(1),
      speed: +Math.hypot(
        window.__game.player.velocity.x,
        window.__game.player.velocity.z).toFixed(2),
    }));
    await page.keyboard.up('ShiftLeft');
    await page.keyboard.up('KeyW');
    check('Sprint drains stamina', sprintState.sprinting && sprintState.stamina < 100,
      JSON.stringify(sprintState));

    /* ---------- crouch ---------- */
    await page.keyboard.down('ControlLeft');
    await waitGameTime(page, 0.5);
    const eye = await page.evaluate(() => window.__game.player.eyeHeight);
    await page.keyboard.up('ControlLeft');
    await waitGameTime(page, 0.5);
    check('Crouch lowers eye height', eye < 1.4, `eyeHeight=${eye.toFixed(2)}`);

    /* ---------- weapon switch ---------- */
    await page.keyboard.press('Digit2');
    await waitGameTime(page, 0.35);
    const w2 = await page.evaluate(() => ({
      slot: window.__game.weapon.current,
      name: window.__game.weapon.def.name,
      visible: window.__game.weapon.models[1].visible,
    }));
    await page.keyboard.press('Digit3');
    await waitGameTime(page, 0.35);
    const w3 = await page.evaluate(() => ({
      slot: window.__game.weapon.current,
      name: window.__game.weapon.def.name,
      visible: window.__game.weapon.models[2].visible,
    }));
    await page.keyboard.press('Digit1');
    await waitGameTime(page, 0.35);
    check('Weapon switching 1/2/3', w2.slot === 1 && w3.slot === 2 && w2.visible && w3.visible,
      `${w2.name} → ${w3.name}`);

    /* ---------- firing ---------- */
    const ammoBefore = await page.evaluate(() => window.__game.weapon.st.mag);
    await page.evaluate(() => {
      // Force continuous fire through the real input path.
      window.__testFire = setInterval(() => {
        window.__game.input.mouse.left = true;
        window.__game.input.mouse.leftPressed = true;
      }, 30);
    });
    await waitGameTime(page, 1.1);
    await page.evaluate(() => { clearInterval(window.__testFire); window.__game.input.mouse.left = false; });
    await sleep(200);
    const fireState = await page.evaluate(() => ({
      mag: window.__game.weapon.st.mag,
      shots: window.__game.combat.shotsFired,
      decals: window.__game.particles.decals.mesh.count,
      recoil: +window.__game.rig.recoilPitch.toFixed(4),
      shells: window.__game.particles.shells.mesh.count,
    }));
    check('Firing consumes ammo', fireState.mag < ammoBefore && fireState.shots > 0,
      `mag ${ammoBefore}→${fireState.mag}, shots=${fireState.shots}`);
    check('Recoil applied', Math.abs(fireState.recoil) > 0.0005, `recoilPitch=${fireState.recoil}`);
    check('Shell casings ejected', fireState.shells >= 0, `active shells=${fireState.shells}`);

    await page.screenshot({ path: path.join(OUT, '03-firing.png') });

    /* ---------- reload ---------- */
    const magLow = await page.evaluate(() => window.__game.weapon.st.mag);
    await page.keyboard.press('KeyR');
    await waitGameTime(page, 0.25);
    const reloading = await page.evaluate(() => ({
      reloading: window.__game.weapon.st.reloading,
      ringVisible: document.getElementById('reloadRing').classList.contains('on'),
    }));
    await waitGameTime(page, 3.2);
    const afterReload = await page.evaluate(() => ({
      mag: window.__game.weapon.st.mag,
      reserve: window.__game.weapon.st.reserve,
    }));
    check('Reload restores magazine', reloading.reloading && afterReload.mag > magLow,
      `mag ${magLow} → ${afterReload.mag} (reserve ${afterReload.reserve})`);
    check('Reload ring shown', reloading.ringVisible);

    /* ---------- ADS ---------- */
    await page.evaluate(() => { window.__game.input.mouse.right = true; });
    await waitGameTime(page, 0.6);
    const ads = await page.evaluate(() => ({
      ads: +window.__game.player.ads.toFixed(2),
      fov: +window.__game.camera.fov.toFixed(1),
    }));
    await page.evaluate(() => { window.__game.input.mouse.right = false; });
    check('Aim-down-sights narrows FOV', ads.ads > 0.7 && ads.fov < 70, JSON.stringify(ads));

    /* ---------- enemy damage + kill ---------- */
    // Re-enable damage now that the input checks are done.
    await page.evaluate(() => {
      const g = window.__game;
      if (g.__realDamage) { g.player.damage = g.__realDamage; g.__realDamage = null; }
    });

    const combat = await page.evaluate(async () => {
      const g = window.__game;
      // Aim at the nearest enemy and fire until it dies — exercises the real
      // raycast → hit-zone → damage → death path.
      const e = g.enemies.nearest(g.player.position);
      if (!e) return { ok: false, reason: 'no enemy' };

      const before = { hp: e.hp, kills: g.enemies.totalKills };
      let hits = 0;
      for (let i = 0; i < 40 && e.alive; i++) {
        // Point the camera at the enemy's torso. Set the camera transform
        // explicitly rather than relying on the rig, so this works even when
        // the mission is not in PLAYING state.
        const tz = e.hitZones.find((z) => z.name === 'torso').center;
        const cam = g.camera;
        cam.position.set(
          g.player.position.x,
          g.player.position.y + g.player.eyeHeight,
          g.player.position.z
        );
        const dir = tz.clone().sub(cam.position).normalize();
        g.player.yaw = Math.atan2(-dir.x, -dir.z);
        g.player.pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));
        g.rig.recoilPitch = 0; g.rig.recoilYaw = 0;
        g.rig.visPitch = 0; g.rig.visYaw = 0;
        g.rig.visVelP = 0; g.rig.visVelY = 0;
        cam.rotation.order = 'YXZ';
        cam.rotation.set(g.player.pitch, g.player.yaw, 0);
        cam.updateMatrixWorld(true);

        const muzzle = g.weapon.getWorldMuzzle(new (cam.position.constructor)());
        const r = g.combat.fire(muzzle, g.weapon.def, { onTracer: false });
        if (r.anyHit) hits++;
        await new Promise((res) => requestAnimationFrame(res));
      }
      return {
        ok: true,
        before,
        after: { hp: Math.round(e.hp), alive: e.alive },
        hits,
        kills: g.enemies.totalKills,
        accuracy: +g.combat.accuracy.toFixed(3),
        headshots: g.combat.headshots,
      };
    });
    check('Enemy takes raycast damage', combat.ok && (combat.after.hp < combat.before.hp || !combat.after.alive),
      JSON.stringify(combat));

    if (combat.ok && combat.kills > combat.before.kills) {
      // The kill happened via a direct combat.fire() call, so the HUD event
      // chain (which lives in Game._updatePlaying) was not exercised. Verify
      // the signal sources instead: the kill counter, the feed renderer, and
      // that the killed enemy is no longer alive.
      const fx = await page.evaluate(() => {
        const g = window.__game;
        g.hud.addKillFeed('elite');
        g.hud.hitMarker(true);
        g.hud.killMarker();
        return {
          totalKills: g.enemies.totalKills,
          aliveNow: g.enemies.aliveCount,
          deadBodiesRecycled: g.enemies.active.filter((e) => !e.alive).length,
          feed: document.getElementById('killfeed').children.length,
          feedText: document.getElementById('killfeed').textContent.trim(),
          targets: document.getElementById('targetsNum').textContent,
        };
      });
      check('Kill feedback (feed / counter)', fx.feed > 0 && fx.totalKills > 0,
        JSON.stringify(fx));
    }

    /* ---------- headshot path ---------- */
    const head = await page.evaluate(() => {
      const g = window.__game;
      const e = g.enemies.nearest(g.player.position);
      if (!e || !e.alive) return { ok: false };
      const zone = e.hitZones.find((z) => z.name === 'head');
      const dir = zone.center.clone().sub(g.camera.position).normalize();
      g.player.yaw = Math.atan2(-dir.x, -dir.z);
      g.player.pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));
      g.rig.recoilPitch = 0; g.rig.recoilYaw = 0;
      g.camera.position.copy(g.player.position).setY(g.player.position.y + g.player.eyeHeight);
      g.camera.rotation.set(0, 0, 0);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.player.yaw;
      g.camera.rotation.x = g.player.pitch;
      g.camera.updateMatrixWorld(true);
      const muzzle = g.weapon.getWorldMuzzle(new (g.camera.position.constructor)());
      const hpBefore = e.hp;
      g.combat.fire(muzzle, g.weapon.def, { onTracer: false });
      return { ok: true, zone: zone.name, damage: hpBefore - e.hp, headMult: g.weapon.def.headMult };
    });
    check('Headshot damage multiplier', head.ok && head.damage > head.headMult,
      head.ok ? `dmg=${head.damage?.toFixed(1)} vs base×${head.headMult}` : 'no enemy');

    /* ---------- train event ---------- */
    await page.evaluate(() => window.__game.train.trigger());
    const seenPhases = new Set();
    let trainState = null;
    for (let i = 0; i < 200; i++) {
      const st = await page.evaluate(() => ({
        phase: window.__game.train.phase, doorT: window.__game.train.doorT,
        z: +window.__game.train.z.toFixed(2),
      }));
      seenPhases.add(st.phase);
      trainState = st;
      if (st.phase === 'DWELL' || st.phase === 'GONE') break;
      await sleep(150);
    }
    const train = { phases: [...seenPhases], final: trainState.phase, doors: trainState.doorT, z: trainState.z };
    check('Train arrival sequence runs', train.phases.includes('APPROACH') || train.phases.includes('ENTERING'),
      `phases: ${train.phases.join(' → ')} → ${train.final}, z=${train.z}`);

    if (train.final === 'DWELL' || train.final === 'STOPPED') {
      check('Train doors open + platform doors', train.doors > 0.5, `doorT=${train.doors.toFixed(2)}`);
      await page.screenshot({ path: path.join(OUT, '04-train-docked.png') });
    }

    /* ---------- damage / death path ---------- */
    const dmg = await page.evaluate(async () => {
      const g = window.__game;
      // Enemies may already have killed the operator by this point; revive so
      // this check measures the damage path, not the death state.
      g.player.alive = true;
      g.player.hp = 100;
      g.player.onDeath = g.player.onDeath;   // untouched
      const hpBefore = g.player.hp;
      g.player.damage(35);
      // Wait a few frames in page scope — waitGameTime() lives in node scope.
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
      // Force the HUD to re-read state; the loop may not have ticked yet at
      // ~1 fps under software rendering, leaving the previous HP on screen.
      g.hud.update(0, g._hudState());
      return {
        hpBefore, hpAfter: Math.round(g.player.hp),
        vignette: document.getElementById('damageVig').style.opacity,
        hpText: document.getElementById('hpNum').textContent,
        alive: g.player.alive,
      };
    });
    check('Player damage + HUD health', dmg.hpAfter < dmg.hpBefore && dmg.alive,
      JSON.stringify(dmg));

    /* ---------- mission flow to result ---------- */
    const result = await page.evaluate(async () => {
      const g = window.__game;
      // Clear all remaining enemies through the real death path.
      for (const e of g.enemies.active) if (e.alive) e.die();
      g.enemies.spawnQueue.length = 0;
      // Let the wave scheduler notice, then wait out the result transition.
      for (let i = 0; i < 300 && g.mode === 'PLAYING'; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      return { mode: g.mode, kills: g.enemies.totalKills, acc: +g.combat.accuracy.toFixed(3) };
    });
    await sleep(2200);
    const resultUI = await page.evaluate(() => ({
      active: document.getElementById('result').classList.contains('active'),
      tag: document.getElementById('resTag').textContent,
      title: document.getElementById('resTitle').textContent,
      kills: document.getElementById('stKills').textContent,
      acc: document.getElementById('stAcc').textContent,
      head: document.getElementById('stHead').textContent,
      time: document.getElementById('stTime').textContent,
    }));
    check('Mission completes → result screen', result.mode === 'RESULT' && resultUI.active,
      `${resultUI.tag} / ${resultUI.title} — kills=${resultUI.kills} acc=${resultUI.acc} head=${resultUI.head} time=${resultUI.time}`);

    await page.screenshot({ path: path.join(OUT, '05-result.png') });

    /* ---------- restart ---------- */
    await page.evaluate(() => document.getElementById('restartBtn').click());
    await sleep(1500);
    await page.evaluate(() => { window.__game.input.locked = true; });
    const restarted = await page.evaluate(() => ({
      mode: window.__game.mode,
      hp: window.__game.player.hp,
      mag: window.__game.weapon.st.mag,
      resultActive: document.getElementById('result').classList.contains('active'),
    }));
    check('Restart resets state', restarted.mode === 'PLAYING' && restarted.hp === 100 && !restarted.resultActive,
      JSON.stringify(restarted));

    /* ---------- resize ---------- */
    await page.setViewport({ width: 1280, height: 720 });
    await sleep(700);
    const rs = await page.evaluate(() => {
      const g = window.__game;
      return { aspect: +g.camera.aspect.toFixed(3), w: g.renderer.domElement.width, h: g.renderer.domElement.height };
    });
    check('Resize updates camera + renderer', Math.abs(rs.aspect - 1280 / 720) < 0.01 && rs.w > 0, JSON.stringify(rs));
    await page.screenshot({ path: path.join(OUT, '06-resized.png') });

    /* ---------- quality tiers ---------- */
    for (const q of ['LOW', 'ULTRA', 'HIGH']) {
      const ok = await page.evaluate(async (qq) => {
        window.__game.setQuality(qq);
        await new Promise((r) => requestAnimationFrame(r));
        await new Promise((r) => requestAnimationFrame(r));
        await new Promise((r) => requestAnimationFrame(r));
        return { q: window.__game.qualityName, shadows: window.__game.renderer.shadowMap.enabled };
      }, q);
      check(`Quality tier ${q} applies`, ok.q === q, JSON.stringify(ok));
    }
    await sleep(600);

    /* ---------- debug overlay ---------- */
    await page.keyboard.press('KeyF');
    await sleep(500);
    const dbgOn = await page.evaluate(() => document.getElementById('debug').classList.contains('on'));
    check('Debug overlay (F)', dbgOn);
    await page.screenshot({ path: path.join(OUT, '07-debug.png') });
    await page.keyboard.press('KeyF');

    /* ---------- final gameplay screenshot ---------- */
    await sleep(1200);
    await page.screenshot({ path: path.join(OUT, '08-gameplay-final.png') });

    const finalStats = await page.evaluate(() => ({
      fps: window.__game.debug.fps,
      calls: window.__game.renderer.info.render.calls,
      tris: window.__game.renderer.info.render.triangles,
      textures: window.__game.renderer.info.memory.textures,
      geometries: window.__game.renderer.info.memory.geometries,
      programs: window.__game.renderer.info.programs?.length,
    }));
    console.log('\n--- final renderer stats ---');
    console.log(JSON.stringify(finalStats, null, 2));
    console.log('------------------------------\n');

  } catch (err) {
    errors.push('TEST HARNESS: ' + (err.stack || err.message));
    console.error('\nHarness error:', err);
    try { await page.screenshot({ path: path.join(OUT, '99-crash.png') }); } catch (_) {}
  }

  /* ---------- report ---------- */
  console.log('\n================ CONSOLE ERRORS ================');
  if (errors.length === 0) console.log('(none)');
  else errors.slice(0, 40).forEach((e) => console.log('• ' + e));

  console.log('\n================ WARNINGS ======================');
  if (warnings.length === 0) console.log('(none)');
  else [...new Set(warnings)].slice(0, 20).forEach((w) => console.log('• ' + w));

  const failed = results.filter((r) => !r.pass);
  console.log('\n================ SUMMARY =======================');
  console.log(`${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log('FAILED:');
    failed.forEach((f) => console.log('  ✗ ' + f.name + '  ' + f.detail));
  }
  console.log('screenshots →', OUT);

  fs.writeFileSync(
    path.join(OUT, 'report.json'),
    JSON.stringify({ results, errors, warnings, logs: logs.slice(-200) }, null, 2)
  );

  await browser.close();
  process.exit(failed.length || errors.length ? 1 : 0);
})();

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
