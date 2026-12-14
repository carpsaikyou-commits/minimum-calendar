// アプリアイコンを生成（マネーと同じ：白地＋黒の線の円＋線画の記号）
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = new URL('../public/icons/', import.meta.url).pathname;
const glyph = (stroke) => `
  <rect x="34" y="38" width="60" height="54" rx="9" fill="none" stroke="${stroke}" stroke-width="8" stroke-linejoin="round"/>
  <path d="M34 55h60M50 30v14M78 30v14" fill="none" stroke="${stroke}" stroke-width="8" stroke-linecap="round"/>
  <path d="M64 84s-11-6.2-11-13.3a5.6 5.6 0 0 1 11-1.6a5.6 5.6 0 0 1 11 1.6C75 77.8 64 84 64 84z" fill="${stroke}" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round"/>`;
const svg = (size, { pad = 0, bg = '#fff', ring = true, stroke = '#2B2B30' } = {}) => {
  const s = 128 / (128 - pad * 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128">
  ${bg ? `<rect width="128" height="128" fill="${bg}"/>` : ''}
  <g transform="translate(64 64) scale(${1 / s}) translate(-64 -64)">
    ${ring ? `<circle cx="64" cy="64" r="46" fill="none" stroke="${stroke}" stroke-width="6.5"/>` : ''}
    <g transform="translate(64 64) scale(${ring ? 0.8 : 0.95}) translate(-64 -62)">${glyph(stroke)}</g>
  </g></svg>`;
};
const jobs = [
  ['icon-192.png', 192, {}], ['icon-512.png', 512, {}], ['apple-touch-icon.png', 180, {}],
  ['maskable-512.png', 512, { pad: 14 }], ['badge-96.png', 96, { bg: null, ring: false, stroke: '#fff' }],
  ['favicon-32.png', 32, {}],
];
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, opt] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, opt)}</body></html>`);
  await page.locator('svg').screenshot({ path: out + name, omitBackground: true });
}
await browser.close();
console.log('icons ok');
