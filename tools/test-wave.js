const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: 'new', args: ['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--mute-audio'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR:', (e.stack||e.message).slice(0,500)));
  p.on('console', async m => { if (m.type()==='error') {
    const parts = await Promise.all(m.args().map(a => a.evaluate(v => v instanceof Error ? (v.stack||v.message) : String(v)).catch(()=>null)));
    console.log('ERR:', parts.filter(Boolean).join(' ').slice(0,600)); } });
  await p.goto('http://localhost:3003/', { waitUntil: 'networkidle2' });
  for (let i=0;i<80;i++){ const m = await p.evaluate(()=>window.__game?.mode); if (m==='MENU') break; await sleep(500); }

  // instrument: count update calls
  await p.evaluate(() => {
    const g = window.__game;
    g.__ticks = 0;
    const orig = g.enemies.update.bind(g.enemies);
    g.enemies.update = (dt, ctx) => { g.__ticks++; window.__lastDt = dt; return orig(dt, ctx); };
    g.startMission();
    g.input.locked = true;
  });
  for (const t of [500, 1500, 3000, 5000]) {
    await sleep(t === 500 ? 500 : t - 500);
    console.log(t + 'ms:', JSON.stringify(await p.evaluate(() => {
      const g = window.__game;
      return { ticks: g.__ticks, lastDt: +(window.__lastDt||0).toFixed(4),
        waveActive: g.enemies.waveActive, waveIndex: g.enemies.waveIndex,
        waveTimer: +(g.enemies.waveTimer||0).toFixed(2), queue: g.enemies.spawnQueue.length,
        alive: g.enemies.aliveCount, mode: g.mode, missionTime: +g.missionTime.toFixed(2) };
    })));
  }
  await b.close();
})();
