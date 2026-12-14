// 画面のスクリーンショット：node tools/shots.mjs <demo.json> <outDir> [devices]
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const demo = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const OUT = process.argv[3];
const only = (process.argv[4] || 'iphone,android,ipad,pc').split(',');
mkdirSync(OUT, { recursive: true });
const DEV = {
  iphone: { ...devices['iPhone 14'] },
  android: { ...devices['Pixel 7'] },
  ipad: { ...devices['iPad Pro 11'] },
  pc: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
};
const base = demo.base;
const host = new URL(base).hostname;
const browser = await chromium.launch();
const errors = [];
for (const name of only) {
  const ctx = await browser.newContext({ ...DEV[name], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  await ctx.addCookies([{ name: 'mc_session', value: demo.cookieA.split('=')[1], domain: host, path: '/' }]);
  await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${name}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${name}] pageerror ${e.message}`));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const shot = async (label) => { await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/${name}-${label}.png` }); };
  const tab = async (i, label) => {
    const wide = await page.$('.app.wide');
    await page.click(wide ? `.side-nav button >> nth=${i}` : `.tabbar button >> nth=${i}`);
    await shot(label);
  };
  await tab(1, '1-calendar');
  await tab(0, '2-agenda');
  await tab(2, '3-shift');
  await tab(3, '4-share');
  await tab(1, '1-calendar');
  // 予定の追加シート
  const wide = await page.$('.app.wide');
  await page.click(wide ? '.side .btn.primary' : '.fab');
  await shot('5-new-event');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  // 週表示
  await page.click('.cal-head .seg button >> nth=1').catch(() => {});
  await shot('6-week');
  await page.click('.cal-head .seg button >> nth=0').catch(() => {});
  await ctx.close();
}
await browser.close();
writeFileSync(`${OUT}/errors.txt`, errors.join('\n'));
console.log(errors.length ? errors.join('\n') : 'no console errors');
