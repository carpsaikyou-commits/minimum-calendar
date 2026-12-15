// 使い方ガイド（/guide/）の確認：node tools/guide-test.mjs <base>
// ページ・動画の範囲指定・設定とはじめの説明からの入口・オフライン用の仕組み（Service Worker）がガイドを置きかえないこと
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8787';
const M = JSON.parse(readFileSync(new URL('../src/worker/guide-media.json', import.meta.url), 'utf8'));
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { failN++; console.log('  ✗', m); } };

console.log('■ ページと素材');
let r = await fetch(base + '/guide', { redirect: 'manual' });
ok(r.status === 301 && /\/guide\/$/.test(r.headers.get('location') || ''), '/guide は /guide/ へ移動');
r = await fetch(base + '/guide/');
const html = await r.text();
ok(r.status === 200 && html.includes('使い方ガイド'), 'ガイドのページが開ける');
ok((r.headers.get('content-security-policy') || '').includes("media-src 'self'"), 'セキュリティの設定（CSP）がある');
ok(!html.includes('<script>') && html.includes('src="/guide/guide.js'), 'ページ内に直接スクリプトを書いていない');
ok(html.includes(`/guide/m/${M.film}`) && html.includes(`/guide/m/${M.poster}`), '動画とポスターの場所がある');
r = await fetch(`${base}/guide/m/${M.film}`, { headers: { range: 'bytes=0-1' } });
const size = Number((r.headers.get('content-range') || '').split('/')[1]);
ok(r.status === 206 && (await r.arrayBuffer()).byteLength === 2 && size > 1000000, `動画は範囲指定で返る（iPhone の再生に必要）：${size} バイト`);
r = await fetch(`${base}/guide/m/${M.film}`, { headers: { range: 'bytes=999990-1000020' } });
ok(r.status === 206 && (await r.arrayBuffer()).byteLength === 31, '断片の境目をまたぐ範囲も返る');
r = await fetch(`${base}/guide/m/${M.film}`, { headers: { range: `bytes=${size + 5}-` } });
ok(r.status === 416, '範囲外は 416');
r = await fetch(`${base}/guide/m/${M.film}`, { method: 'HEAD' });
ok(r.status === 200 && Number(r.headers.get('content-length')) === size && r.headers.get('content-type') === 'video/mp4', 'HEAD で大きさと種類がわかる');
r = await fetch(`${base}/guide/m/${M.vtt}`);
ok(r.status === 200 && (await r.text()).startsWith('WEBVTT'), '字幕が読める');
for (const [k, name] of Object.entries(M.img || {})) {
  r = await fetch(`${base}/guide/m/${name}`);
  ok(r.status === 200 && r.headers.get('content-type') === 'image/webp', `画面の画像：${k}`);
}
console.log('■ 友だちに送る（動画のページ・共有用の画像）');
const ogImg = (h) => (h.match(/<meta property="og:image" content="([^"]+)"/) || [])[1] || '';
const og1 = ogImg(html);
ok(og1.startsWith(base + '/guide/m/og-guide-') && html.includes('summary_large_image'), `ガイドに共有用の画像（サムネイル）がある：${og1.replace(base, '')}`);
r = await fetch(og1);
ok(r.status === 200 && r.headers.get('content-type') === 'image/jpeg', '共有用の画像が読める（ガイド）');
const lineHref = (h) => decodeURIComponent(((h.match(/href="https:\/\/line\.me\/R\/share\?text=([^"]+)"/) || [])[1]) || '');
const lt = lineHref(html);
ok(lt.includes(base + '/guide/video') && lt.includes(base + '/guide/'), '「LINEで送る」に動画とガイドの両方のリンクが入る');
r = await fetch(base + '/guide/video');
const vh = await r.text();
ok(r.status === 200 && vh.includes('動画でわかる') && vh.includes(`/guide/m/${M.film}`) && vh.includes('href="/guide/"'), '動画だけのページが開ける（ガイドへのリンクつき）');
ok((r.headers.get('content-security-policy') || '').includes("media-src 'self'") && !vh.includes('<script>'), '動画のページにも CSP があり、直接スクリプトを書いていない');
const og2 = ogImg(vh);
ok(og2.startsWith(base + '/guide/m/og-video-') && vh.includes(`og:url" content="${base}/guide/video"`), `動画のページに共有用の画像とURLがある：${og2.replace(base, '')}`);
r = await fetch(og2);
ok(r.status === 200 && r.headers.get('content-type') === 'image/jpeg', '共有用の画像が読める（動画）');
ok(lineHref(vh).includes(base + '/guide/video') && lineHref(vh).includes(base + '/guide/'), '動画のページからも、両方のリンクを送れる');
r = await fetch(base + '/guide/video/', { redirect: 'manual' });
ok(r.status === 301 && /\/guide\/video$/.test(r.headers.get('location') || ''), '/guide/video/ は /guide/video へ移動');
r = await fetch(`${base}/guide/m/Bad%20Name%27.mp4`);
ok(r.status === 404, 'おかしな名前は返さない');
r = await fetch(`${base}/guide/m/nothing-here.mp4`);
ok(r.status === 404, 'ない素材は 404');

const b = await chromium.launch();
try {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  console.log('■ 動画のページ（友だちが開く）');
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await page.goto(base + '/guide/video');
  await page.click('#filmPlay');
  await page.waitForTimeout(800);
  ok((await page.$eval('#filmV', (v) => v.currentSrc)).includes(M.film), '動画のページで再生できる');
  const hasShare = await page.evaluate(() => !!navigator.share);
  if (!hasShare) {
    await page.click('button[data-share]');
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    ok(clip.includes(base + '/guide/video') && clip.includes(base + '/guide/') && await page.isVisible('text=リンクをコピーしました'), '「ほかの方法で送る」で、動画とガイドのリンクをコピー');
  } else ok(true, '（この端末は共有シートで送る）');
  await page.click('.ctas a.pill:has-text("使い方ガイド")');
  await page.waitForURL('**/guide/');
  ok(await page.isVisible('.sharebar .share.line'), 'ガイドにも「LINEで送る」がある');
  console.log('■ はじめの説明から');
  await page.goto(base + '/');
  await page.waitForSelector('.tut', { timeout: 10000 });
  ok(await page.isVisible('.tut-guide'), 'はじめの説明に「動画で見る」がある');
  await page.click('.tut-guide');
  await page.waitForURL('**/guide/');
  ok((await page.title()).includes('使い方ガイド'), 'ガイドが開く');
  const broken = await page.$$eval('img', (els) => els.filter((e) => e.complete && !e.naturalWidth && !e.loading).length);
  ok(broken === 0, '画像が欠けていない');
  await page.click('#filmPlay');
  await page.waitForTimeout(800);
  ok((await page.$eval('#filmV', (v) => v.currentSrc)).includes(M.film), '「再生する」で動画を読み込む（開いただけでは読み込まない）');
  await page.click('.lnav .pill');
  await page.waitForSelector('.fab');
  ok(!(await page.isVisible('.tut')), 'アプリに戻ったとき、はじめの説明はもう出ない');
  console.log('■ 設定から（何度でも）');
  await page.click('[aria-label="設定・アカウント"]');
  await page.waitForSelector('a.set-row[href="/guide/"]');
  ok(true, '設定に「使い方ガイド（動画）」がある');
  ok(await page.isVisible('.set-row:has-text("はじめにやること")'), '設定から、はじめにやること（初回の案内）も見直せる');
  // オフライン用の仕組みが動いたあとでも、ガイドがアプリの画面に置きかわらない
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready);
  await page.waitForTimeout(500);
  await page.locator('a.set-row[href="/guide/"]').click();
  await page.waitForURL('**/guide/');
  ok((await page.title()).includes('使い方ガイド') && await page.isVisible('.hero'), 'Service Worker が動いていてもガイドが開く');
  await page.reload();
  ok((await page.title()).includes('使い方ガイド'), '再読み込みしてもガイドのまま');
  ok(errors.length === 0, `画面のエラーなし ${errors.join(' / ')}`);
} finally {
  await b.close();
}
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
