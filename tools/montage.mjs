// 複数のスクリーンショットを1枚に並べる：node tools/montage.mjs out.png width a.png b.png ...
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [out, w, ...files] = process.argv.slice(2);
const imgs = files.map((f) => `<img src="data:image/png;base64,${readFileSync(f).toString('base64')}">`).join('');
const html = `<html><body style="margin:0;background:#F5F5F7;display:flex;gap:24px;padding:24px;align-items:flex-start;width:max-content">${imgs.replace(/<img /g, `<img style="width:${w}px;border-radius:18px;box-shadow:0 8px 30px -12px rgba(0,0,0,.3)" `)}</body></html>`;
const b = await chromium.launch();
const p = await b.newPage({ deviceScaleFactor: 1 });
await p.setContent(html);
await p.waitForTimeout(300);
const el = await p.$('body');
await el.screenshot({ path: out });
await b.close();
