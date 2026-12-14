// stage.html を1コマずつ描いて画像にする：node render.mjs preview t1,t2,...  /  node render.mjs all
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/user/minimum-calendar/tools/x.mjs');
const { chromium } = require('playwright');
const tl = JSON.parse(fs.readFileSync('timeline.json', 'utf8'));
const mode = process.argv[2] || 'preview';
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 });
await page.goto('file://' + process.cwd() + '/stage.html');
await page.evaluate((x) => window.setup(x), tl);
await page.waitForTimeout(500);
if (mode === 'preview') {
  const ts = (process.argv[3] || '3,9,15,20,30,38,48,57,64,72,80,85').split(',').map(Number);
  fs.mkdirSync('pv', { recursive: true });
  for (const t of ts) { await page.evaluate((x) => window.seek(x), t); await page.screenshot({ path: `pv/t${String(t).replace('.', '_')}.jpg`, type: 'jpeg', quality: 85 }); }
} else {
  const fps = 30, n = Math.ceil(tl.total * fps);
  fs.rmSync('frames', { recursive: true, force: true }); fs.mkdirSync('frames');
  const from = Number(process.argv[3] || 0), to = Number(process.argv[4] || n);
  for (let i = from; i < Math.min(n, to); i++) {
    await page.evaluate((x) => window.seek(x), i / fps);
    await page.screenshot({ path: `frames/f${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 93 });
    if (i % 300 === 0) console.log('frame', i, '/', n);
  }
}
await b.close();
