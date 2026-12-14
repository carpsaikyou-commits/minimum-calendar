// 受信（/api/sync）の途中で予定を保存したとき、遅れて届いた受信結果で保存した予定が消えないかの確認
// 使い方: node tools/sync-race-test.mjs [base]   ※架空のアカウントを作り、最後に削除する
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let cookie = '';
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  let d = null; try { d = await res.json(); } catch {} return { status: res.status, data: d };
};
const r = Math.random().toString(36).slice(2, 8);
const pw = 'race-test-' + r;
const reg = await call('POST', '/api/register', { email: `race-${r}@example.com`, password: pw, name: '確認用' });
if (reg.status !== 201) { console.log('NG register', reg.status); process.exit(1); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const [k, v] = cookie.split('=');
await ctx.addCookies([{ name: k, value: v, url: BASE }]);
await ctx.addInitScript(() => {
  localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_first_shift', '1');
  if (sessionStorage.getItem('race')) { sessionStorage.removeItem('race'); const a = JSON.parse(localStorage.getItem('mc2_acct')); a.since = 0; localStorage.setItem('mc2_acct', JSON.stringify(a)); }
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const check = (ok, name, info = '') => { console.log(ok ? 'ok ' : 'NG ', name, ok ? '' : info); if (!ok) fails++; };
let delay = 0;
const syncs = [];
await page.route('**/api/sync*', async (route) => {
  // サーバーの応答はすぐ受け取り、画面に届けるのだけ遅らせる（＝保存より前の内容が後から届く）
  const t = Date.now();
  const res = await route.fetch();
  const body = await res.text();
  syncs.push(Date.now());
  const d = delay;
  if (d) await new Promise((ok) => setTimeout(ok, d));
  await route.fulfill({ response: res, body });
  if (process.env.DEBUG) console.log('sync', route.request().url().replace(BASE, ''), 'req', t % 100000, 'fetched', syncs.at(-1) % 100000, 'delivered', Date.now() % 100000, 'full', body.includes('"full":true'), 'has0215', body.includes('2027-02-15'));
});
if (process.env.DEBUG) page.on('response', (r) => { if (r.url().includes('/api/events/batch')) console.log('batch', Date.now() % 100000); });
if (process.env.DEBUG) { page.on('request', (q) => { if (q.url().includes('/api/settings')) console.log('settings req', Date.now() % 100000); }); page.on('response', (r) => { if (r.url().includes('/api/settings')) console.log('settings res', r.status(), Date.now() % 100000); }); page.on('requestfailed', (q) => console.log('failed', q.method(), q.url().replace(BASE, ''), q.failure() && q.failure().errorText)); }
const chips = () => page.evaluate(() => [...document.querySelectorAll('.schip')].map((e) => e.textContent));
try {
  await page.goto(BASE + '/');
  await page.waitForSelector('.fab');
  await page.click('nav >> text=シフト');
  await page.click('text=記号のセット（A・B・C・H・休）をまとめて追加');
  await page.waitForSelector('.sheet >> text=記号のセットを追加');
  await page.click('.sheet button.btn.primary:has-text("追加する")');
  await page.waitForTimeout(2000);
  // 次の起動では最初から全件を受信する状態にし、その受信を 5 秒遅らせる
  // （前の画面が閉じるときに端末へ書き戻すので、次の画面の読み込み前に書き換える）
  await page.evaluate(() => sessionStorage.setItem('race', '1'));
  delay = 5000;
  const n0 = syncs.length;
  await page.goto(BASE + '/?d=2027-02-15');
  await page.waitForSelector('.quick .tchip:has(.s:text-is("A"))');
  await page.waitForFunction((n) => true, n0);
  const tStart = Date.now();
  await page.click('.quick .tchip:has(.s:text-is("A"))');
  if (process.env.DEBUG) console.log('tap', tStart % 100000);
  await page.waitForResponse((res) => res.url().includes('/api/events/batch'));
  await page.waitForTimeout(300);
  check((await chips()).includes('A'), '保存直後に表示される', JSON.stringify(await chips()));
  // 遅れていた受信（保存前の内容）が届くのを待つ
  await page.waitForTimeout(Math.max(0, 5000 - (Date.now() - tStart)) + 800);
  check(syncs.length > n0, '遅れた受信（全件）が届いた', `${syncs.length} ${n0}`);
  check((await chips()).includes('A'), '遅れて届いた受信の後も表示されたまま', JSON.stringify(await chips()));
  // 追いかけの受信（保存後の内容）も届いた後
  delay = 0;
  await page.waitForTimeout(6500);
  check(syncs.length >= n0 + 2, '保存後の内容をもう一度受信した', `${syncs.length - n0}`);
  check((await chips()).includes('A'), '追いかけの受信の後も表示されたまま', JSON.stringify(await chips()));
  // 通信が遅い環境（本番など）では受信の到着が前後するので、最大10秒まで待って確かめる
  const readLs = () => page.evaluate(() => { const a = JSON.parse(localStorage.getItem('mc2_acct')); return Object.values(a.events).filter((e) => e.date === '2027-02-15' && e.kind === 'shift').map((e) => [e.start, e.end, !!e._pending]); });
  let pend = 1, ls = [];
  for (let i = 0; i < 20; i++) {
    pend = await page.evaluate(() => document.querySelectorAll('.ev.pend').length);
    ls = await readLs();
    if (pend === 0 && ls.length === 1 && !ls[0][2]) break;
    await page.waitForTimeout(500);
  }
  check(pend === 0, '未送信の印が残らない', String(pend));
  check(ls.length === 1 && ls[0][0] === '09:00' && ls[0][1] === '18:20' && !ls[0][2], '端末の保存内容も1件（9:00〜18:20）', JSON.stringify(ls));
  // 再読み込みしても重複も欠けもない
  await page.goto(BASE + '/?d=2027-02-15');
  await page.waitForSelector('.quick .tchip:has(.s:text-is("A"))');
  await page.waitForTimeout(1500);
  check(JSON.stringify(await chips()) === '["A"]', '再読み込み後も1件だけ', JSON.stringify(await chips()));
  const sv = (await call('GET', '/api/sync')).data.events.filter((e) => e.date === '2027-02-15' && e.kind === 'shift');
  check(sv.length === 1 && sv[0].start === '09:00' && sv[0].end === '18:20', 'サーバーにも1件', JSON.stringify(sv.map((e) => [e.start, e.end])));
  check(!errors.length, '画面のエラーなし', errors.join(' / '));
} catch (e) { fails++; console.log('NG', e.message.split('\n')[0]); try { await page.screenshot({ path: process.env.SHOT || '/tmp/sync-race-fail.png' }); console.log('url', page.url()); } catch {} }
await browser.close();
const del = await call('POST', '/api/account/delete', { password: pw });
console.log(fails ? `FAIL ${fails}` : 'ALL OK', 'delete', del.status);
process.exit(fails ? 1 : 0);
