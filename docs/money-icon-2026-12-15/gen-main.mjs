// ミニマムマネーのアイコン：SVG を作り、Chromium で PNG に書き出す
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
const require = createRequire('/home/user/minimum-calendar/package.json');
const { chromium } = require('playwright');
const OUT = process.argv[2];
const SW = Number(process.argv[3] || 9.5); // 線の太さ（1024px のアートボードに対して）

// 1024 のアートボード。円の外径はアイコン幅の約53%。円と¥は同じ線の太さ
function svg({ sw = SW, R = 266, bg = "#FFFFFF", ink = "#111111", scale = Number(process.argv[4] || 1), size = 1024 } = {}) {
  const c = 512;
  const k = scale;
  const y = (v) => (c + v * k).toFixed(2), x = (v) => (c + v * k).toFixed(2);
  // ¥：上の2本の腕が中央で合わさり、縦の線に。横線2本
  const top = -146, join = -14, bar1 = 34, bar2 = 88, bottom = 150, arm = 104, half = 82;
  const d = [
    `M${x(-arm)} ${y(top)} L${x(0)} ${y(join)} L${x(arm)} ${y(top)}`,
    `M${x(0)} ${y(join)} L${x(0)} ${y(bottom)}`,
    `M${x(-half)} ${y(bar1)} L${x(half)} ${y(bar1)}`,
    `M${x(-half)} ${y(bar2)} L${x(half)} ${y(bar2)}`,
  ].join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">` +
    (bg ? `<rect width="1024" height="1024" fill="${bg}"/>` : '') +
    `<g fill="none" stroke="${ink}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
    `<circle cx="512" cy="512" r="${R}"/><path d="${d}"/></g></svg>`;
}
// タブ用（16〜32px）：小さくても見えるよう、余白を詰めて線を太く
function favicon() {
  // タブ用（16〜32px）：小さくても見えるよう、円を大きく、線を太く、横線の間を広く
  const sw = 60, R = 430, c = 512;
  const p = (dx, dy) => `${c + dx} ${c + dy}`;
  const d = `M${p(-150, -215)} L${p(0, -20)} L${p(150, -215)} M${p(0, -20)} L${p(0, 225)} M${p(-125, 45)} L${p(125, 45)} M${p(-125, 140)} L${p(125, 140)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><rect width="1024" height="1024" rx="224" fill="#FFFFFF"/><g fill="none" stroke="#111111" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><circle cx="512" cy="512" r="${R}"/><path d="${d}"/></g></svg>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function png(svgText, size, file) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svgText.replace('width="1024" height="1024"', `width="${size}" height="${size}"`).replace('viewBox="0 0 1024 1024">', `viewBox="0 0 1024 1024" width="${size}" height="${size}">`)}</body></html>`);
  await page.locator('svg').screenshot({ path: file, omitBackground: true });
}
const main = svg();
writeFileSync(`${OUT}/mm-v2.svg`, main);
writeFileSync(`${OUT}/mm-v2-favicon.svg`, favicon());
for (const s of [1024, 512, 192, 180, 146]) await png(main, s, `${OUT}/mm-v2-${s}.png`);
for (const s of [16, 32, 64]) await png(favicon(), s, `${OUT}/mm-v2-favicon-${s}.png`);
await browser.close();
console.log('ok', SW);
