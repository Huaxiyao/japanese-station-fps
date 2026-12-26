/**
 * Language check — boots the game, screenshots the menu, HUD and result
 * screen in both languages, and dumps the text each screen actually renders
 * so translations can be verified without eyeballing glyphs.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, '..', 'test-artifacts');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DUMP = [
  '#loadStatus', '#loadList', '.tag', '.title-jp', '.title-en', '.title-sub',
  '.mc-head', '.mc-body', '.mc-desc', '.q-label', '.ctl-title', '.hint',
  '.sb-jp', '.sb-en', '.wave-label', '.targets-label', '.hp-label',
  '.wname', '#reloadRing span', '.res-tag', '.res-title', '.res-jp',
  '.s-label', '.pause-title', '.pause-jp', '.pause-note', '#resumeBtn',
];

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
  await sleep(600);

  const dump = () => page.evaluate((sels) => {
    const o = {};
    for (const s of sels) {
      const el = document.querySelector(s);
      if (el) o[s] = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    }
    o['<html lang>'] = document.documentElement.lang;
    o['<i18n.lang>'] = window.__i18nLang || '(n/a)';
    return o;
  }, DUMP);

  for (const lang of ['zh', 'en']) {
    await page.evaluate((l) => {
      localStorage.setItem('jps.language', l);
    }, lang);
    // Reload so the restore path runs, which is also what a real user hits.
    await page.reload({ waitUntil: 'domcontentloaded' });
    for (let i = 0; i < 360; i++) {
      const m = await page.evaluate(() => window.__game?.mode);
      const up = await page.evaluate(() => document.getElementById('start')?.classList.contains('active'));
      if (m === 'MENU' && up) break;
      await sleep(500);
    }
    await sleep(700);

    const menuText = await dump();
    await page.screenshot({ path: path.join(OUT, `lang-${lang}-menu.png`) });

    // Enter the mission to capture HUD strings.
    await page.evaluate(() => {
      window.__game.startMission();
      window.__game.input.locked = true;
    });
    await sleep(1500);
    const hudText = await dump();
    await page.screenshot({ path: path.join(OUT, `lang-${lang}-hud.png`) });

    // Force the result screen.
    await page.evaluate(() => {
      window.__game.endMission(true);
    });
    await sleep(1800);
    await page.screenshot({ path: path.join(OUT, `lang-${lang}-result.png`) });

    console.log(`\n================ ${lang} ================`);
    console.log(JSON.stringify(menuText, null, 2));
    console.log('--- HUD ---');
    const hudOnly = {};
    for (const k of ['.wave-label', '.targets-label', '.hp-label', '.wname', '#reloadRing span']) {
      if (hudText[k]) hudOnly[k] = hudText[k];
    }
    console.log(JSON.stringify(hudOnly, null, 2));
  }

  await browser.close();
})();
