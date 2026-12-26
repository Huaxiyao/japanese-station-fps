/**
 * main.js — entry point.
 *
 * Boot order:
 *   1. WebGL2 capability check with a readable failure screen.
 *   2. AssetManager probes ./assets/ for optional GLB / HDR files.
 *      Anything found is used; everything else falls back to procedural.
 *   3. Game.boot() builds the scene in staged, await-ed chunks so the
 *      loading bar is real rather than decorative.
 */
import { Game } from './Game.js';
import { AssetManager } from './core/AssetManager.js';
import { QUALITY, ASSETS } from './core/Config.js';
import { i18n, t } from './ui/i18n.js';

const fatal = document.getElementById('fatal');

function showFatal(title, detail) {
  fatal.innerHTML = '';
  const h = document.createElement('h2');
  h.textContent = title;
  const p = document.createElement('div');
  p.textContent = detail;
  fatal.appendChild(h);
  fatal.appendChild(p);
  fatal.classList.add('on');
}

window.addEventListener('error', (e) => {
  // Surface hard errors instead of failing silently behind a black screen.
  console.error(e.error || e.message);
});

async function main() {
  const canvas = document.getElementById('viewport');

  /* ---------------- WebGL2 check ---------------- */
  // Probe on a THROWAWAY canvas. Getting a context on the real canvas here
  // would permanently bind it, and three.js needs to create its own context
  // on it — a canvas can only ever hold one context.
  const probeCanvas = document.createElement('canvas');
  const probe = probeCanvas.getContext('webgl2');
  if (!probe) {
    showFatal(
      t('error.webgl2'),
      t('error.webgl2.hint') + '\n\n' +
      'Chrome/Edge → 设置 → 系统 → 打开「使用图形加速」\n' +
      'Chrome/Edge → Settings → System → "Use graphics acceleration when available"\n\n' +
      'Detected context: ' + (probeCanvas.getContext('webgl') ? 'WebGL 1 only' : 'none')
    );
    return;
  }
  // Release the probe's GPU resources; the probe canvas itself is discarded.
  probe.getExtension('WEBGL_lose_context')?.loseContext();

  /* ---------------- optional assets ---------------- */
  const assets = new AssetManager();
  assets.defineTasks(['Station', 'Train', 'Weapons', 'Enemies', 'Textures', 'HDR', 'Audio']);

  let loaded = { gltf: {}, hdr: null };
  try {
    loaded = await assets.preloadOptional();
  } catch (err) {
    // Optional assets must never block the boot (spec §46 / §51).
    console.warn('[main] Optional asset preload failed; using procedural fallback.', err);
  }

  const assetStats = loaded.gltf && Object.keys(loaded.gltf).length
    ? `${Object.keys(loaded.gltf).length} GLB loaded`
    : 'procedural geometry';

  /* ---------------- build ---------------- */
  const game = new Game(canvas);
  game.realHDR = loaded.hdr;
  game.gltf = loaded.gltf;

  window.__game = game;   // handy for debugging from the console

  await game.boot();
  // NOTE: Game.boot() already drives the loading → READY → menu hand-off.
  // Do not re-trigger it here; a second showReady() schedules a second reveal
  // timer that can re-open the menu on top of a running game.

  if (assetStats !== 'procedural geometry') {
    game.screens.toast(`Assets: ${assetStats}`, 3000);
  }
}

main().catch((err) => {
  console.error(err);
  showFatal(t('error.boot'), (err && (err.stack || err.message)) || String(err));
});
