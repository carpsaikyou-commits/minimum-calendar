// ヘッダー（30px）・ガイド用の小さいアイコン：ホーム画面のアイコンと同じ形で、小さくても見えるよう線を太く・横線の間を広く
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
const require = createRequire('/home/user/minimum-calendar/package.json');
const { chromium } = require('playwright');
const OUT = process.argv[2];
const R = Number(process.argv[3] || 360), SW = Number(process.argv[4] || 52);
function small() {
  const k = R / 430, c = 512;
  const p = (dx, dy) => `${(c + dx * k).toFixed(1)} ${(c + dy * k).toFixed(1)}`;
  const d = `M${p(-150, -215)} L${p(0, -20)} L${p(150, -215)} M${p(0, -20)} L${p(0, 225)} M${p(-125, 45)} L${p(125, 45)} M${p(-125, 140)} L${p(125, 140)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><rect width="1024" height="1024" fill="#FFFFFF"/><g fill="none" stroke="#111111" stroke-width="${SW}" stroke-linecap="round" stroke-linejoin="round"><circle cx="512" cy="512" r="${R}"/><path d="${d}"/></g></svg>`;
}
const s = small();
writeFileSync(`${OUT}/mm-v2-small.svg`, s);
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const size of [192, 90]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0">${s.replace('width="1024" height="1024"', `width="${size}" height="${size}"`)}</body></html>`);
  await page.locator('svg').screenshot({ path: `${OUT}/mm-v2-small-${size}.png` });
}
await browser.close();
console.log('ok');
