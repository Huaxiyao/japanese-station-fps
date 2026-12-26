const puppeteer = require("puppeteer-core");
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    headless: "new", args: ["--no-sandbox","--enable-unsafe-swiftshader","--use-gl=angle",
    "--use-angle=swiftshader","--disable-frame-rate-limit","--mute-audio"] });
  const p = await b.newPage();
  await p.setViewport({ width: 1280, height: 720 });
  await p.goto("http://localhost:3003/", { waitUntil: "domcontentloaded", timeout: 60000 });
  for (let i=0;i<360;i++){ const m=await p.evaluate(()=>window.__game?.mode);
    const up=await p.evaluate(()=>document.getElementById('start')?.classList.contains('active'));
    if (m==='MENU'&&up) break; await sleep(500); }
  await p.evaluate(()=>{ window.__game.startMission(); window.__game.input.locked=true; });
  for (let i=0;i<300;i++){ const n=await p.evaluate(()=>window.__game.enemies.active.filter(e=>e.alive).length); if(n>=4) break; await sleep(300); }
  await sleep(1500);
  const r = await p.evaluate(() => {
    const g = window.__game;
    const es = g.enemies.active.filter(e=>e.alive);
    const e0 = es[0];
    // Player spawn + the camera the test moved to
    const spawn = { x: g.player.position.x, z: g.player.position.z };
    const lights = g.lighting.dynamic.filter(l=>l.visible).map(l=>({
      d: +l.position.distanceTo(g.camera.position).toFixed(1), i: +l.intensity.toFixed(1)
    })).sort((a,b)=>a.d-b.d).slice(0,5);
    return { cam: g.camera.position.toArray().map(v=>+v.toFixed(1)),
             player: [+g.player.position.x.toFixed(1), +g.player.position.z.toFixed(1)],
             enemy0: e0 ? e0.position.toArray().map(v=>+v.toFixed(1)) : null,
             activeLights: g.lighting.dynamic.filter(l=>l.visible).length,
             nearest5: lights, batchStats: g.batchStats, shadowTrimmed: g.shadowTrimmed };
  });
  console.log(JSON.stringify(r,null,2));
  await b.close();
})();
