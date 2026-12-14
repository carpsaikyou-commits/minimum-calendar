// AI読み取りの確認画面から共有するテスト（AIの応答は架空のデータで置き換え）：node tools/reader-share-test.mjs <base> <outDir>
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/rs';
mkdirSync(OUT, { recursive: true });
const host = new URL(BASE).hostname;
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { failN++; console.log('  ✗', m); } };
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { call, cookie: () => cookie, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}) };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client();
await A.post('/api/register', { email: `rsa-${rnd}@example.com`, password: 'password-a', name: 'あおい' });
await B.post('/api/register', { email: `rsb-${rnd}@example.com`, password: 'password-b', name: 'ゆうと' });
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });
const bId = (await B.get('/api/me')).data.me.id;

const fake = {
  year: 2027, month: 1, legend: [], notes: '',
  people: [
    { name: 'あおい', shifts: [
      { day: 4, date: '2027-01-04', label: '早番', start: '09:00', end: '18:00', kind: 'early', confidence: 0.92 },
      { day: 5, date: '2027-01-05', label: '休み', start: null, end: null, kind: 'off', confidence: 0.92 },
      { day: 6, date: '2027-01-06', label: '夜勤', start: '22:00', end: '07:00', kind: 'night', confidence: 0.92 },
    ] },
    { name: '佐藤', shifts: [{ day: 4, date: '2027-01-04', label: '遅番', start: '13:00', end: '22:00', kind: 'late', confidence: 0.92 }] },
  ],
};
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.addCookies([{ name: 'mc_session', value: A.cookie().split('=')[1], domain: host, path: '/' }]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/config', async (r) => { const res = await r.fetch(); const j = await res.json(); r.fulfill({ response: res, json: { ...j, ai: j.ai || { provider: 'workers', name: 'Workers AI' } } }); });
await page.route('**/api/shift/read', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fake) }));
await page.goto(BASE + '/', { waitUntil: 'networkidle' }); await page.waitForTimeout(1200);
const skip = await page.$('.sheet button:has-text("スキップ")'); if (skip) { await skip.click(); await page.waitForTimeout(500); }
await page.click('.tabbar button >> nth=2'); await page.waitForTimeout(500);
await page.click('.ai-card'); await page.waitForTimeout(500);
await page.click('.sheet .src-btn:has-text("テキスト")'); await page.waitForTimeout(300);
await page.fill('.sheet textarea', '1/4 早番 9-18\n1/5 休み\n1/6 夜勤 22-7');
const consent = await page.$('.sheet .notice input[type=checkbox]'); if (consent && !(await consent.isChecked())) await consent.check();
await page.click('.sheet-f .btn.primary'); await page.waitForTimeout(1500);
if (await page.isVisible('.sheet .person')) { await page.click('.sheet .person:has-text("あおい")'); await page.waitForTimeout(600); }
ok(await page.isVisible('.sheet .reader-share'), '確認画面に「共有」の欄');
ok(!(await page.isVisible('.sheet .reader-share .chip.on')), '共有先は最初は選ばれていない');
await page.click('.sheet .reader-share .chip:has-text("ゆうと")'); await page.waitForTimeout(300);
ok(await page.isVisible('.sheet .reader-share select'), '共有する情報を選べる');
await page.evaluate(() => document.querySelector('.sheet .reader-share').scrollIntoView({ block: 'center' }));
await page.screenshot({ path: `${OUT}/r01-confirm.png` });
await page.click('.sheet-f .btn.primary'); await page.waitForTimeout(2500);
ok(((await page.textContent('.sheet')) || '').includes('ゆうとさんにも共有されています'), '登録完了画面に共有先を表示');
await page.screenshot({ path: `${OUT}/r02-done.png` });
const sb = (await B.get('/api/sync')).data;
const got = sb.events.filter((e) => e.kind === 'shift' && e.owner !== bId).map((e) => e.date).sort();
ok(got.join() === '2027-01-04,2027-01-05,2027-01-06', '相手（ゆうと）から読み取ったシフト3件が見える: ' + got.join());
ok(!JSON.stringify(sb).includes('佐藤'), '表のほかの人（佐藤）の情報は保存・共有しない');
await ctx.close(); await browser.close();
await A.post('/api/account/delete', { password: 'password-a' });
await B.post('/api/account/delete', { password: 'password-b' });
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
console.log('ページエラー:', errors.length ? errors : 'なし');
process.exit(failN ? 1 : 0);
