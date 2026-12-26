const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.argv[2] || 'http://localhost:3003/';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio'],
  });
  const page = await browser.newPage();

  const bad = [];
  page.on('response', (res) => {
    if (res.status() >= 400) bad.push(`${res.status()}  ${res.url()}`);
  });
  page.on('requestfailed', (r) => bad.push(`FAILED(${r.failure()?.errorText})  ${r.url()}`));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('CONSOLE-ERR:', m.text().slice(0, 200));
  });
  page.on('pageerror', (e) => console.log('PAGEERR:', (e.stack || e.message).slice(0, 400)));

  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 8000));

  const mode = await page.evaluate(() => window.__game?.mode);
  console.log('\n--- non-2xx / failed requests ---');
  if (!bad.length) console.log('(none)');
  bad.forEach((b) => console.log(b));
  console.log('\ngame mode:', mode);
  console.log('bad request count:', bad.length);

  await browser.close();
})();
