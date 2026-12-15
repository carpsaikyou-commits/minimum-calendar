// ミニマムマネー：新しいアイコンとデータの引き継ぎのテスト（架空のデータだけを使う）
// node test-xfer.mjs <base> [api|browser|all]
import { createRequire } from 'module';
import crypto from 'node:crypto';
import fs from 'node:fs';
const require = createRequire('/home/user/minimum-calendar/package.json');
const { chromium, devices } = require('playwright');
const BASE = process.argv[2];
const MODE = process.argv[3] || 'all';
const SHOTS = process.env.SHOTS || '';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const rid = () => crypto.randomBytes(32).toString('hex');
// 端末と同じ方法で、コードから目印（id）を作る
function deriveId(code) {
  const b = crypto.pbkdf2Sync(Buffer.from(code), Buffer.from('minimum-money-transfer-v1'), 150000, 64, 'sha256');
  return b.subarray(0, 32).toString('hex');
}
const ip = () => process.env.REAL_IP ? '' : `203.0.113.${Math.floor(Math.random() * 250) + 1}`; // テスト用のアドレス（文書用の範囲）
async function x(path, id, body, extra = {}) {
  const h = { 'x-transfer-id': id };
  for (const [k, v] of Object.entries(extra)) if (v) h[k] = v; // 本物の回線では cf-connecting-ip を送らない（Cloudflare が断る）
  if (body != null) h['content-type'] = 'text/plain;charset=UTF-8';
  return fetch(BASE + path, { method: 'POST', headers: h, body });
}
function fakeSealed(n) { // 形式だけ正しい、架空の中身
  const raw = Buffer.concat([Buffer.from('MMX1'), crypto.randomBytes(Math.max(29, Math.floor(n * 3 / 4)))]);
  return raw.toString('base64');
}

async function apiTests() {
  console.log('■ アイコンと manifest');
  const html = await (await fetch(BASE + '/')).text();
  ok(html.includes('<link rel="apple-touch-icon" sizes="180x180" href="/icons/mm-v2-180.png">'), 'HTML：apple-touch-icon が新しいアイコン');
  ok(html.includes('<link rel="manifest" href="/manifest-v2.webmanifest">'), 'HTML：manifest が新しいもの');
  ok(html.includes('href="/icons/mm-v2-mark.svg"') && html.includes('href="/icons/mm-v2-mark-32.png"'), 'HTML：タブのアイコン（SVG と 32px）');
  ok(!/<link rel="(icon|apple-touch-icon|manifest)"[^>]*href="data:/.test(html), 'HTML：古い埋めこみアイコンが残っていない');
  ok(html.includes('id="xferAcc"') && html.includes('id="wlXfer"'), 'HTML：引き継ぎの欄と案内のボタン');
  const want = {
    '/icons/mm-v2-180.png': ['image/png', 'immutable', 180], '/icons/mm-v2-192.png': ['image/png', 'immutable', 192], '/icons/mm-v2-512.png': ['image/png', 'immutable', 512],
    '/icons/mm-v2-mark-32.png': ['image/png', 'immutable', 32], '/icons/mm-v2-small-192.png': ['image/png', 'immutable', 192],
    '/icons/mm-v2.svg': ['image/svg+xml', 'immutable'], '/icons/mm-v2-mark.svg': ['image/svg+xml', 'immutable'], '/icons/mm-v2-small.svg': ['image/svg+xml', 'immutable'],
    '/apple-touch-icon.png': ['image/png', 'max-age=3600', 180], '/apple-touch-icon-precomposed.png': ['image/png', 'max-age=3600', 180],
    '/favicon.ico': ['image/png', 'max-age=86400', 32], '/guide/icon.png': ['image/png', 'max-age=3600', 192],
  };
  for (const [p, [type, cache, size]] of Object.entries(want)) {
    const r = await fetch(BASE + p); const b = Buffer.from(await r.arrayBuffer());
    let good = r.status === 200 && (r.headers.get('content-type') || '').startsWith(type) && (r.headers.get('cache-control') || '').includes(cache);
    if (size) good = good && b.subarray(1, 4).toString() === 'PNG' && b.readUInt32BE(16) === size && b.readUInt32BE(20) === size;
    else good = good && b.toString().startsWith('<svg') && b.toString().includes('stroke');
    ok(good, `${p}（${type}${size ? ' ' + size + 'px' : ''}・${cache}）`);
  }
  const svg = await (await fetch(BASE + '/icons/mm-v2.svg')).text();
  ok(svg.includes('stroke-width="8.5"') && !/filter|gradient|shadow|opacity/i.test(svg), 'ホーム画面のアイコン：線の太さ 8.5（1024px）・影やグラデーションなし');
  let r = await fetch(BASE + '/manifest-v2.webmanifest');
  let man = null; try { man = await r.json(); } catch {}
  ok(r.status === 200 && (r.headers.get('content-type') || '').includes('manifest+json') && man && man.name === 'ミニマムマネー' && man.display === 'standalone' && man.start_url === '/', 'manifest：名前・表示方法・開くページ');
  if (man) for (const ic of man.icons) { const q = await fetch(BASE + ic.src); ok(q.status === 200, `manifest のアイコン ${ic.src}（${ic.purpose}）が取れる`); }
  r = await fetch(BASE + '/guide/'); ok(r.status === 200 || r.status === 404, '使い方ガイドの経路はそのまま（手元では動画なし）');
  r = await fetch(BASE + '/ogp.png'); ok(r.status === 200 || r.status === 404, 'OGP 画像の経路はそのまま');

  console.log('■ 引き継ぎ：預ける・受けとる・消す');
  const ipA = ip();
  r = await x('/api/transfer/put', 'xyz', fakeSealed(100), { 'cf-connecting-ip': ipA }); ok(r.status === 400, '目印の形が正しくなければ断る');
  r = await x('/api/transfer/put', rid(), 'hello', { 'cf-connecting-ip': ipA }); ok(r.status === 400, '形式の正しくない中身は断る');
  r = await x('/api/transfer/put', rid(), 'TU1YM' + '!'.repeat(60), { 'cf-connecting-ip': ipA }); ok(r.status === 400, 'base64 でない中身は断る');
  r = await fetch(BASE + '/api/transfer/get', { method: 'GET', headers: { 'x-transfer-id': rid() } }); ok(r.status === 404, 'GET では受けとれない（POST だけ）');
  const id1 = rid(), body1 = fakeSealed(2000);
  r = await x('/api/transfer/put', id1, body1, { 'cf-connecting-ip': ipA }); let j = await r.json();
  ok(r.status === 200 && j.ok && Math.abs(new Date(j.expiresAt) - Date.now() - 24 * 3600e3) < 120e3, '預けられる（有効期限は24時間）');
  r = await x('/api/transfer/put', id1, fakeSealed(500), { 'cf-connecting-ip': ipA }); ok(r.status === 409, '同じ目印には上書きしない');
  r = await x('/api/transfer/get', id1, null, { 'cf-connecting-ip': ipA }); let t = await r.text();
  ok(r.status === 200 && t === body1 && (r.headers.get('cache-control') || '').includes('no-store'), '受けとれる（中身がそのまま・キャッシュしない）');
  r = await x('/api/transfer/get', id1, null, { 'cf-connecting-ip': ipA }); ok(r.status === 200, '消すまでは、もう一度受けとれる（失敗したときのやり直し用）');
  r = await x('/api/transfer/delete', id1, null, { 'cf-connecting-ip': ipA }); ok(r.status === 200, '消せる');
  r = await x('/api/transfer/get', id1, null, { 'cf-connecting-ip': ipA }); ok(r.status === 404, '消したあとは受けとれない');
  // 大きな記録（写真が多い）：何行かに分けて保存し、つなげて返す
  const idBig = rid(), big = fakeSealed(9_000_000);
  r = await x('/api/transfer/put', idBig, big, { 'cf-connecting-ip': ipA }); ok(r.status === 200, `大きな記録（${(big.length / 1e6).toFixed(1)}MB）を預けられる`);
  r = await x('/api/transfer/get', idBig, null, { 'cf-connecting-ip': ipA }); t = await r.text(); ok(r.status === 200 && t === big, '大きな記録も、つなげて元どおりに受けとれる');
  await x('/api/transfer/delete', idBig, null, { 'cf-connecting-ip': ipA });
  r = await x('/api/transfer/put', rid(), 'TU1YM' + 'A'.repeat(16_000_000), { 'cf-connecting-ip': ipA }); ok(r.status === 413, '大きすぎる記録（16MB超）は断る');

  console.log('■ 引き継ぎ：回数の制限');
  if (process.env.REAL_IP) { // 本物の回線（Cloudflare が送り元を決める）：上限に達すると断ることだけを確かめる
    let st = 0, n = 0; for (; n < 25; n++) { st = (await x('/api/transfer/get', rid())).status; if (st === 429) break; }
    ok(st === 429, `読みこみの失敗が続くと、しばらく断る（${n + 1}回目で 429）`);
    const ids2 = []; st = 0; n = 0;
    for (; n < 25; n++) { const id = rid(); ids2.push(id); st = (await x('/api/transfer/put', id, fakeSealed(100))).status; if (st === 429) break; }
    ok(st === 429, `発行が続くと、しばらく断る（${n + 1}回目で 429）`);
    for (const id of ids2) await x('/api/transfer/delete', id, null);
  } else {
  const ipB = ip();
  let last = 0;
  for (let i = 0; i < 21; i++) { r = await x('/api/transfer/get', rid(), null, { 'cf-connecting-ip': ipB }); last = r.status; if (i === 19) ok(r.status === 404, '20回目までは「見つかりません」'); }
  ok(last === 429, '読みこみの失敗が1時間に20回を超えると、しばらく断る');
  const ipC = ip();
  r = await x('/api/transfer/get', rid(), null, { 'cf-connecting-ip': ipC }); ok(r.status === 404, '別の回線には影響しない');
  const ipD = ip(); const ids = [];
  for (let i = 0; i < 21; i++) { const id = rid(); ids.push(id); r = await x('/api/transfer/put', id, fakeSealed(100), { 'cf-connecting-ip': ipD }); last = r.status; }
  ok(last === 429, '発行が1時間に20回を超えると、しばらく断る');
  for (const id of ids) await x('/api/transfer/delete', id, null, { 'cf-connecting-ip': ipD });
  }

  console.log('■ これまでの機能（アカウント・同期）はそのまま');
  const rnd = crypto.randomBytes(3).toString('hex');
  let cookie = '';
  const call = async (method, path, body) => {
    const q = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = q.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let d = null; try { d = await q.json(); } catch {} return { status: q.status, data: d };
  };
  r = await call('POST', '/api/register', { email: `money-icon-${rnd}@example.com`, password: 'icon-test-' + rnd }); ok(r.status === 201, '架空のアカウントで登録');
  r = await call('PUT', '/api/data', { data: { entries: [{ id: 1, date: '2026-12-15', amount: 300, memo: 'テスト（架空）' }] } }); ok(r.status === 200, '家計簿を保存');
  r = await call('GET', '/api/data'); ok(r.status === 200 && r.data.data.entries[0].memo === 'テスト（架空）', '保存した内容を読める');
  r = await call('PUT', '/api/data', { data: { entries: [] } }); ok(r.status === 409, '空の記録で上書きしない');
  r = await call('POST', '/api/household/create'); ok(r.status === 200 && r.data.code, '家族の共有スペースを作れる');
  r = await call('POST', '/api/logout'); ok(r.status === 200, 'ログアウト');
}

// ---- 画面での引き継ぎ（古いアイコン → 新しいアイコン）----
function fakeData(tag, n, withPhotos) {
  const px = 'data:image/jpeg;base64,' + crypto.randomBytes(6000).toString('base64');
  const entries = [];
  for (let i = 1; i <= n; i++) entries.push({ id: i, date: `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}`, type: i % 9 ? 'out' : 'in', cat: i % 9 ? '食費' : '給料', sub: '', amount: 100 + i, memo: `${tag} ${i}（架空）`, pay: '', photo: withPhotos && i % 10 === 0 ? px : null });
  return { v: 1, savedAt: '2026-12-14T10:00:00.000Z', entries, seq: n, recurring: [{ id: n + 1, name: '家賃（架空）', cat: '住まい', amount: 50000, day: 27, auto: false }], autoApplied: {}, closingDay: 25, accounts: [{ id: n + 2, name: '財布', balance: 12345 }], goals: [], annuals: [], fixedReviews: [], letgo: [] };
}
async function openXfer(page) {
  await page.evaluate(() => {
    const acc = document.getElementById('xferAcc');
    for (let el = acc; el; el = el.parentElement) {
      if (el.classList && el.classList.contains('acc')) { const h = el.firstElementChild; if (h && h.nextElementSibling && h.nextElementSibling.hidden) h.click(); }
    }
  });
  await page.locator('#xferAcc').scrollIntoViewIfNeeded();
}
const LS = 'simple-money-v1';
async function browserTests() {
  const browser = await chromium.launch();
  const iphone = devices['iPhone 13'];
  const mk = async (init) => {
    const ctx = await browser.newContext({ ...iphone, permissions: ['clipboard-read', 'clipboard-write'] });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    return { ctx, page, errors };
  };
  console.log('■ 古いアイコン（記録あり）でコードを発行');
  const oldData = fakeData('古いアイコン', 240, true);
  const A = await mk();
  await A.page.goto(BASE + '/');
  await A.page.evaluate(([k, d]) => { localStorage.setItem(k, d); localStorage.setItem(k + '-backup', d); localStorage.setItem('mm-text-size', 'large'); localStorage.setItem('mm-onboarded', '1'); }, [LS, JSON.stringify(oldData)]);
  await A.page.reload(); await A.page.waitForTimeout(800);
  const before = await A.page.evaluate((k) => localStorage.getItem(k), LS);
  ok(await A.page.locator('#appIcon').evaluate((i) => i.complete && i.naturalWidth === 192 && i.getAttribute('src') === '/icons/mm-v2-small-192.png'), '画面上部のロゴが新しいアイコン（小さくても見える版）');
  await openXfer(A.page);
  ok(await A.page.locator('#xfIssue').isVisible(), '「その他の機能・設定」→「データの引き継ぎ」に発行ボタン');
  await A.page.click('#xfIssue');
  await A.page.waitForSelector('#xfOut:not([hidden])', { timeout: 20000 });
  const shown = (await A.page.textContent('#xfCode')).trim();
  ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(shown) && shown.replace(/-/g, '').split('').every((c) => ALPHA.includes(c)), `コードが出る（${shown.slice(0, 4)}-…）`);
  const note = await A.page.textContent('#xfOutNote');
  ok(note.includes('明細 240件') && note.includes('写真 24枚') && note.includes('有効期限'), '何を引き継ぐか・有効期限が出る');
  await A.page.click('#xfCopy'); await A.page.waitForTimeout(300);
  let clip = ''; try { clip = await A.page.evaluate(() => navigator.clipboard.readText()); } catch {}
  ok(clip === shown, 'コードをコピーできる');
  const after = await A.page.evaluate((k) => localStorage.getItem(k), LS);
  ok(JSON.stringify(JSON.parse(after).entries) === JSON.stringify(JSON.parse(before).entries), '発行しても、古いアイコンの記録は変わらない');
  if (SHOTS) await A.page.screenshot({ path: SHOTS + '/xf-issue.png', fullPage: false });
  ok(A.errors.length === 0, '古いアイコン：画面のエラーなし' + (A.errors.length ? ' ' + A.errors.join(' / ') : ''));

  console.log('■ 新しいアイコン（空）でコードを読みこむ');
  const B = await mk();
  const delLog = [];
  B.page.on('requestfinished', async (q) => { if (q.url().includes('/api/transfer/delete')) { const rs = await q.response(); delLog.push(rs ? rs.status() : 'none'); } });
  B.page.on('requestfailed', (q) => { if (q.url().includes('/api/transfer/')) delLog.push('failed:' + q.url().split('/').pop() + ':' + (q.failure() || {}).errorText); });
  await B.page.goto(BASE + '/'); await B.page.waitForTimeout(600);
  ok(await B.page.locator('#welcome').isVisible() && await B.page.locator('#wlXfer').isVisible(), 'はじめての案内に「引き継ぎコードで読みこむ」');
  if (SHOTS) await B.page.screenshot({ path: SHOTS + '/xf-welcome.png' });
  await B.page.click('#wlXfer'); await B.page.waitForTimeout(900);
  ok(await B.page.locator('#xfInput').isVisible(), '押すと、引き継ぎの欄がひらく');
  if (SHOTS) await B.page.screenshot({ path: SHOTS + '/xf-claim.png' });
  // 入力ちがい
  await B.page.fill('#xfInput', 'ABCD-EFGH'); await B.page.click('#xfForm button[type=submit]');
  ok((await B.page.textContent('#xfError')).includes('12文字'), '短いコードは、その場で知らせる');
  const wrong = shown.slice(0, -1) + (shown.endsWith('A') ? 'B' : 'A');
  await B.page.fill('#xfInput', wrong); await B.page.click('#xfForm button[type=submit]');
  await B.page.waitForFunction(() => document.getElementById('xfError').textContent.length > 0, null, { timeout: 20000 });
  ok((await B.page.textContent('#xfError')).includes('見つかりません'), 'ちがうコードは「見つかりません」');
  ok(await B.page.evaluate((k) => localStorage.getItem(k), LS) === null, 'ちがうコードでは何も書きこまない');
  // 正しいコード（小文字・全角・空白まじりでも読める）
  const messy = ' ' + shown.toLowerCase().replace(/-/g, ' ').replace(/[a-z]/, (c) => String.fromCharCode(c.toUpperCase().charCodeAt(0) + 0xFEE0)) + ' ';
  await B.page.fill('#xfInput', messy);
  await Promise.all([B.page.waitForEvent('load', { timeout: 30000 }), B.page.click('#xfForm button[type=submit]')]);
  await B.page.waitForTimeout(900);
  const got = JSON.parse(await B.page.evaluate((k) => localStorage.getItem(k), LS) || 'null');
  ok(got && JSON.stringify(got.entries) === JSON.stringify(oldData.entries), '明細 240件（写真つき）が元どおりに入る');
  ok(got && JSON.stringify(got.recurring) === JSON.stringify(oldData.recurring) && got.closingDay === 25 && got.accounts[0].balance === 12345, '固定費・締め日・口座残高も入る');
  ok(await B.page.evaluate(() => localStorage.getItem('mm-text-size') === 'large' && document.documentElement.classList.contains('large')), '文字の大きさの設定も引き継ぐ');
  ok(!(await B.page.locator('#welcome').isVisible()), '引き継いだあとは、はじめての案内を出さない');
  const listText = await B.page.evaluate(() => (document.getElementById('kbList') || {}).innerText || '');
  ok(listText.includes('古いアイコン'), '画面に引き継いだ記録が出る' + (listText.includes('古いアイコン') ? '' : '：' + listText.slice(0, 120)));
  const t = await B.page.textContent('#toast'); ok(t.includes('引き継ぎました'), `読みこみ直したあとに知らせる（${t.trim()}）`);
  let r = await x('/api/transfer/get', deriveId(shown.replace(/-/g, '')), null, { 'cf-connecting-ip': ip() });
  ok(r.status === 404, '読みこみが終わると、預けた記録はサーバーから消える' + (r.status === 404 ? '' : `（${r.status}・削除の要求 ${JSON.stringify(delLog)}）`));
  ok(B.errors.length === 0, '新しいアイコン：画面のエラーなし' + (B.errors.length ? ' ' + B.errors.join(' / ') : ''));

  console.log('■ すでに記録がある端末では、置きかえる前に確かめる');
  await openXfer(A.page); await A.page.click('#xfIssue');
  await A.page.waitForFunction((prev) => { const c = document.getElementById('xfCode').textContent; return c && c !== prev; }, shown, { timeout: 20000 });
  const code2 = (await A.page.textContent('#xfCode')).trim();
  const C = await mk();
  const other = fakeData('別の端末', 3, false);
  await C.page.goto(BASE + '/');
  await C.page.evaluate(([k, d]) => { localStorage.setItem(k, d); localStorage.setItem(k + '-backup', d); }, [LS, JSON.stringify(other)]);
  await C.page.reload(); await C.page.waitForTimeout(600);
  await openXfer(C.page);
  let msg = '';
  C.page.once('dialog', async (d) => { msg = d.message(); await d.dismiss(); });
  await C.page.fill('#xfInput', code2); await C.page.click('#xfForm button[type=submit]');
  await C.page.waitForFunction(() => document.getElementById('xfStatus').textContent.includes('やめました'), null, { timeout: 20000 });
  ok(msg.includes('この端末：明細 3件') && msg.includes('引き継ぐ記録：明細 240件'), '確認の文に、両方の件数が出る');
  let cur = JSON.parse(await C.page.evaluate((k) => localStorage.getItem(k), LS));
  ok(cur.entries.length === 3 && cur.entries[0].memo.includes('別の端末'), '「キャンセル」なら、この端末の記録はそのまま');
  C.page.once('dialog', (d) => d.accept());
  await Promise.all([C.page.waitForEvent('load', { timeout: 30000 }), C.page.click('#xfForm button[type=submit]')]);
  await C.page.waitForTimeout(600);
  cur = JSON.parse(await C.page.evaluate((k) => localStorage.getItem(k), LS));
  ok(cur.entries.length === 240, '「OK」なら置きかわる');
  const keep = JSON.parse(await C.page.evaluate(() => localStorage.getItem('mm-before-transfer')) || 'null');
  ok(keep && keep.entries.length === 3 && keep.replacedAt, '置きかえる前の記録を、控えとして残す');
  ok(C.errors.length === 0, '画面のエラーなし');

  console.log('■ 見た目（はみ出しなし）');
  for (const w of [320, 390, 430]) {
    for (const large of [false, true]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const p = await ctx.newPage();
      await p.goto(BASE + '/');
      await p.evaluate(([k, d, lg]) => { localStorage.setItem(k, d); localStorage.setItem('mm-text-size', lg ? 'large' : 'normal'); }, [LS, JSON.stringify(fakeData('見た目', 5, false)), large]);
      await p.reload(); await p.waitForTimeout(500);
      await openXfer(p);
      await p.evaluate(() => { document.getElementById('xfCode').textContent = 'ABCD-EFGH-JKMN'; document.getElementById('xfOutNote').textContent = '明細 240件（写真 24枚）・いちばん新しい明細 2026年12月15日。有効期限：12月16日 21:30まで'; document.getElementById('xfOut').hidden = false; });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const box = await p.locator('#xferAcc').boundingBox();
      ok(over <= 0 && box.x >= 0 && box.x + box.width <= w + 0.5, `${w}px${large ? '・大きい文字' : ''}：横にはみ出さない`);
      if (SHOTS && (w === 390 || (w === 320 && large))) await p.locator('#xferAcc').screenshot({ path: `${SHOTS}/xf-acc-${w}${large ? '-l' : ''}.png` });
      if (SHOTS && w === 390 && !large) { await p.evaluate(() => window.scrollTo(0, 0)); await p.screenshot({ path: `${SHOTS}/top-390.png`, clip: { x: 0, y: 0, width: 390, height: 120 } }); }
      await ctx.close();
    }
  }
  await browser.close();
}

if (MODE === 'api' || MODE === 'all') await apiTests();
if (MODE === 'browser' || MODE === 'all') await browserTests();
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
