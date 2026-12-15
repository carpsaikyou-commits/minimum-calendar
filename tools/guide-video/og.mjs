// 共有用の画像（1200×630）：ガイドのページ用と、動画ページ用
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire('/home/user/minimum-calendar/tools/x.mjs');
const { chromium } = require('playwright');
const G = '/tmp/claude-0/s/329010631094/scratchpad/guide';
const b64 = (p) => readFileSync(p).toString('base64');
const poster = `data:image/png;base64,${b64(G + '/shots/' + (process.argv[3] || 'wx1a') + '.png')}`;
// 動画の長さ（例：2分20秒）。node og.mjs 2分20秒 [画面]
const LEN = process.argv[2] || '';
const icon = `data:image/png;base64,${b64('/home/user/minimum-calendar/public/icons/icon-512.png')}`;
const page = (kind) => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@500;700;900&display=block">
<style>
*{box-sizing:border-box}body{margin:0}
.c{width:1200px;height:630px;position:relative;overflow:hidden;background:#fff;font-family:"Noto Sans JP", sans-serif;color:#36363B;
background:radial-gradient(560px 420px at 92% 0%,rgba(221,138,158,.20),transparent 70%),radial-gradient(620px 460px at 0% 100%,rgba(166,176,214,.20),transparent 70%),#fff}
.l{position:absolute;left:84px;top:0;bottom:0;width:640px;display:flex;flex-direction:column;justify-content:center}
.brand{display:flex;align-items:center;gap:18px;font-size:30px;font-weight:700;letter-spacing:.04em}
.brand img{width:68px;height:68px;border-radius:17px;box-shadow:0 0 0 1px #DCDCE2}
h1{margin:34px 0 0;font-size:86px;line-height:1.18;font-weight:900;letter-spacing:.04em}
.sub{margin:26px 0 0;font-size:31px;color:#6F6F77;font-weight:500;letter-spacing:.04em}
.tag{display:inline-flex;align-items:center;gap:10px;margin-top:30px;align-self:flex-start;padding:12px 26px;border-radius:999px;background:#36363B;color:#fff;font-size:26px;font-weight:700}
.tag svg{width:24px;height:24px;fill:#fff}
.ph{position:absolute;right:96px;top:46px;width:300px;padding:10px;border-radius:46px;background:#2E2E33;box-shadow:0 40px 70px -36px rgba(0,0,0,.5)}
.ph img{display:block;width:100%;aspect-ratio:390/700;object-fit:cover;object-position:top;border-radius:37px}
.play{position:absolute;left:50%;top:56%;transform:translate(-50%,-50%);width:112px;height:112px;border-radius:50%;background:rgba(43,43,48,.86);display:grid;place-items:center;box-shadow:0 10px 30px rgba(0,0,0,.25)}
.play svg{width:52px;height:52px;fill:#fff;margin-left:8px}
</style></head><body><div class="c">
<div class="l">
  <div class="brand"><img src="${icon}">ミニマムカレンダー</div>
  ${kind === 'video'
    ? `<h1>動画でわかる<br>使い方</h1><div class="sub">大切な人と、時間を共有する。</div><div class="tag"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>${LEN ? LEN + '・' : ''}ナレーションつき</div>`
    : `<h1>使い方ガイド</h1><div class="sub">大切な人と、時間を共有する。<br>予定・シフト・共有の使い方を、<br>動画と画面でご紹介します。</div>`}
</div>
<div class="ph"><img src="${poster}">${kind === 'video' ? '<div class="play"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg></div>' : ''}</div>
</div></body></html>`;
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
for (const k of ['guide', 'video']) {
  await p.setContent(page(k), { waitUntil: 'networkidle' });
  await p.evaluate(async () => { await document.fonts.ready; });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${G}/og/og-${k}.jpg`, type: 'jpeg', quality: 88 });
}
await b.close();
console.log('og ok');
