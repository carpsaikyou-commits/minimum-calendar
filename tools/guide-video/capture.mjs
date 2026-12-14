// 使い方ガイド動画用に、架空のデータでアプリ画面を撮る（ローカルのみ・終わったらアカウントを削除）
// node capture.mjs [base] [outdir]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/home/user/minimum-calendar/tools/x.mjs');
const { chromium } = require('playwright');
const { normalize, cleanCodes } = await import('/home/user/minimum-calendar/src/worker/ai.js');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/claude-0/s/329010631094/scratchpad/guide/shots';
mkdirSync(OUT, { recursive: true });

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let d = null; try { d = await res.json(); } catch {} return { status: res.status, data: d };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client();
await A.post('/api/register', { email: `guide-a-${rnd}@example.com`, password: 'guide-pass-a', name: 'あおい' });
await B.post('/api/register', { email: `guide-b-${rnd}@example.com`, password: 'guide-pass-b', name: 'ゆうと' });
await A.patch('/api/me', { color: 'pink' }).catch(() => {});
await B.patch('/api/me', { color: 'blue' }).catch(() => {});
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'editor' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });

const T = (id, short, name, start, end, color, extra = {}) => ({ id, short, name, start, end, allDay: false, isOff: false, color, loc: '', brk: 60, notify: [], share: { vis: 'private', groups: [], busyGroups: [] }, ...extra });
const TPL = [
  T('ga', 'A', '早番', '09:00', '18:20', 'yellow'),
  T('gb', 'B', '中番', '10:30', '19:50', 'green'),
  T('gc', 'C', '遅番', '11:00', '20:20', 'blue'),
  T('gh', 'H', 'Hシフト', '10:00', '19:20', 'purple'),
  T('go', '休', '休日', '', '', 'gray', { allDay: true, isOff: true, brk: 0 }),
];
for (const c of [A, B]) await c.put('/api/settings', { settings: { templates: TPL, legacyChecked: true, onboarded: true, prefs: { weather: false } } });
const tpl = (k) => TPL.find((t) => t.short === k);
const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
const shiftEv = (k, date) => {
  const t = tpl(k);
  return { id: sid(), kind: 'shift', title: t.name, date, endDate: date, allDay: !!t.allDay, start: t.allDay ? '' : t.start, end: t.allDay ? '' : t.end, cat: t.isOff ? 'holiday' : 'work', loc: '', memo: '', vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: { tpl: t.id, short: t.short, color: t.color, isOff: !!t.isOff, ...(t.allDay ? {} : { brk: 60 }) }, src: 'shift' };
};
const d = (n) => `2026-12-${String(n).padStart(2, '0')}`;
// あおい：12月のシフト（21〜23日は、動画の中でワンタップ登録するので空けておく）
const aPat = { 1: 'A', 2: 'A', 3: '休', 4: 'C', 5: 'C', 6: '休', 7: 'B', 8: 'A', 9: 'A', 10: '休', 11: 'H', 12: 'C', 13: '休', 14: 'A', 15: 'B', 16: 'B', 17: '休', 18: 'A', 19: 'C', 20: '休', 24: 'A', 25: '休', 26: 'C', 27: 'C', 28: '休', 29: 'A', 30: 'A', 31: '休' };
const bPat = { 1: 'C', 2: '休', 3: 'C', 4: 'A', 5: '休', 6: '休', 7: 'C', 8: 'C', 9: 'B', 10: '休', 11: 'A', 12: '休', 13: 'C', 14: 'C', 15: '休', 16: 'A', 17: '休', 18: 'B', 19: 'B', 20: '休', 21: 'C', 22: '休', 23: 'A', 24: '休', 25: '休', 26: 'A', 27: 'A', 28: 'C', 29: '休', 30: 'C', 31: '休' };
await A.post('/api/events/batch', { ops: Object.entries(aPat).map(([n, k]) => ({ op: 'upsert', event: shiftEv(k, d(n)) })) });
await B.post('/api/events/batch', { ops: Object.entries(bPat).map(([n, k]) => ({ op: 'upsert', event: shiftEv(k, d(n)) })) });
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'full', from: '2026-12-01', auto: true });
await B.put('/api/shift-shares', { targets: [{ type: 'user', id: aId }], level: 'full', from: '2026-12-01', auto: true });
const ev = (o) => ({ id: `e${rnd}${Math.random().toString(36).slice(2, 9)}`, kind: 'event', allDay: false, cat: 'private', loc: '', memo: '', rrule: null, exdates: [], vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: {}, src: 'app', ...o, endDate: o.endDate || o.date });
await A.post('/api/events/batch', { ops: [
  ev({ title: 'ゆうとと夕ごはん', date: d(14), start: '19:30', end: '21:00', cat: 'date', loc: '恵比寿', vis: 'groups', groups: [g.id] }),
  ev({ title: '美容院', date: d(15), start: '19:00', end: '20:00' }),
  ev({ title: 'クリスマスディナー', date: d(24), start: '19:00', end: '21:30', cat: 'date', loc: '丸の内', vis: 'groups', groups: [g.id] }),
  ev({ title: '大掃除', date: d(28), start: '10:00', end: '12:00', cat: 'family' }),
  ev({ title: '年越しそば', date: d(31), start: '22:00', end: '23:30', cat: 'date', vis: 'groups', groups: [g.id] }),
  ev({ kind: 'anniv', title: 'つきあった記念日', date: '2023-12-20', endDate: '2023-12-20', allDay: true, start: '', end: '', cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, vis: 'groups', groups: [g.id], meta: { annivType: 'dating' } }),
] .map((event) => ({ op: 'upsert', event })) });
await B.post('/api/events/batch', { ops: [
  ev({ kind: 'anniv', title: 'ゆうとの誕生日', date: '2000-01-08', endDate: '2000-01-08', allDay: true, start: '', end: '', cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, vis: 'groups', groups: [g.id], meta: { annivType: 'birthday' } }),
].map((event) => ({ op: 'upsert', event })) });
for (const w of [
  { title: '海の見えるカフェ', cat: 'cafe', place: '鎌倉', memo: 'テラス席がおすすめ' },
  { title: '温泉旅行', cat: 'trip', place: '箱根', url: 'https://example.com/onsen' },
  { title: '映画「星のかけら」', cat: 'movie' },
  { title: '冬のイルミネーション', cat: 'date', place: '丸の内' },
]) await (w.cat === 'movie' ? B : A).post(`/api/groups/${g.id}/wishes`, w);
const done = (await A.post(`/api/groups/${g.id}/wishes`, { title: 'パンケーキのお店', cat: 'food', place: '表参道' })).data.wish;
await A.patch(`/api/wishes/${done.id}`, { done: true });

// ---------- 撮影 ----------
const browser = await chromium.launch({ args: ['--lang=ja-JP'], env: { ...process.env, LANG: 'ja_JP.UTF-8', LANGUAGE: 'ja' } });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const [ck, cv] = A.cookie().split('=');
await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_first_shift', '1'); localStorage.setItem('mc2_first_saved', '1'); localStorage.setItem('mc2_ai_consent', '1'); localStorage.setItem('mc2_wx_off', '1'); });
const page = await ctx.newPage();
// 動画では、朝 8:20 の画面として撮る（今日の勤務の「開始まであと…」などが出るように）
await page.clock.setFixedTime(new Date('2026-12-14T08:20:00+09:00'));
// 読み取りの見本：AI読み取りが使える状態の画面にする（実際の読み取り結果は下の架空データ）
await page.route('**/api/config', async (r) => { const res = await r.fetch(); const d = await res.json(); d.ai = d.ai || { provider: 'workers-ai', name: 'Cloudflare Workers AI' }; r.fulfill({ response: res, json: d }); });
const RAW = { year: 2027, month: 1, days: [4, 5, 6, 7, 8, 9, 10], weekdays: ['月', '火', '水', '木', '金', '土', '日'], legend: [], notes: '',
  people: [{ name: 'あおい', cells: ['A', 'A', '休', 'C', 'C', '休', 'B'], unsure: [] }, { name: 'さくら', cells: ['B', 'C', 'A', '休', 'A', 'A', '休'], unsure: [] }, { name: 'たろう', cells: ['休', 'B', 'B', 'A', '休', 'C', 'C'], unsure: [] }] };
await page.route('**/api/shift/read', async (r) => {
  const body = JSON.parse(r.request().postData() || '{}');
  await new Promise((ok) => setTimeout(ok, 400));
  r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...normalize(RAW, body.year, body.month, cleanCodes(body.codes)), provider: 'workers-ai' }) });
});
const wait = (ms) => page.waitForTimeout(ms);
const taps = {};
const center = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } : null; };
const shot = async (name, tapSel) => {
  if (tapSel) taps[name] = await center(tapSel);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('shot', name, taps[name] ? JSON.stringify(taps[name]) : '');
};
const hideToast = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

await page.goto(BASE + '/?d=2026-12-14');
await page.waitForSelector('.fab');
await wait(1500);
await page.click('nav >> text=カレンダー');
await wait(600);
await hideToast();
await shot('cal', '.fab');
// 予定を入れる
await page.click('.dcell[aria-label^="12月26日"]').catch(() => {});
await wait(400);
await shot('add0', '.fab');
await page.click('.fab');
await wait(600);
await page.locator('.sheet input').first().fill('ランチ');
const times = page.locator('.sheet input[type=time]');
if (await times.count()) { await times.nth(0).fill('12:00'); await times.nth(1).fill('13:30'); }
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await wait(300);
await shot('add1', '.sheet-f .btn.primary');
await page.click('.sheet-f .btn.primary');
await wait(1200);
await shot('add2');
await hideToast();
// シフト
await page.click('nav >> text=シフト');
await wait(800);
await page.click('.sday:not(.out):has(.n:text-is("21"))');
await wait(300);
await shot('sh0', '.palette .tchip:has(.s:text-is("A"))');
await page.click('.palette .tchip:has(.s:text-is("A"))'); await wait(700);
await hideToast();
await shot('sh0a', '.palette .tchip:has(.s:text-is("C"))');
await page.click('.palette .tchip:has(.s:text-is("C"))'); await wait(700);
await hideToast();
await shot('sh0b', '.palette .tchip:has(.s:text-is("B"))');
await page.click('.palette .tchip:has(.s:text-is("B"))'); await wait(900);
await hideToast();
await shot('sh1');
await hideToast();
// シフト表の読み取り
await page.evaluate(() => window.scrollTo(0, 0));
await page.click('.ai-card');
await page.waitForSelector('.src-btn');
await page.locator('.sheet input[type=month]').first().fill('2027-01').catch(() => {});
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await wait(400);
await shot('rd0', '.src-btn:has-text("写真・スクショ")');
await page.click('.src-btn:has-text("テキスト")');
await page.fill('textarea', 'あおい A A 休 C C 休 B\nさくら B C A 休 A A 休\nたろう 休 B B A 休 C C');
await page.click('.sheet-f button:has-text("読み取る")');
await page.waitForSelector('text=あなたはどの人？');
await wait(300);
await shot('rd1', '.person:has-text("あおい")');
await page.click('.person:has-text("あおい")');
await page.waitForSelector('.pv-row');
await wait(400);
await shot('rd2', '.sheet-f button:has-text("まとめて登録")');
await page.keyboard.press('Escape'); await wait(300);
await page.keyboard.press('Escape'); await wait(500);
// 共有
await page.click('nav >> text=共有');
await wait(700);
await shot('share0', '.group-card');
await page.click('nav >> text=シフト'); await wait(600);
await page.click('.page-head .share-btn'); await wait(700);
await shot('share1');
await page.keyboard.press('Escape'); await wait(400);
// 空き日
await page.click('nav >> text=共有'); await wait(500);
await page.click('.ai-card'); await wait(800);
await shot('avail0', '.sheet button.btn.primary.lg:has-text("さがす")');
await page.click('.sheet button.btn.primary.lg:has-text("さがす")');
await wait(2500);
await shot('avail');
await page.keyboard.press('Escape'); await wait(400);
await page.click('nav >> text=カレンダー'); await wait(800);
await page.click('button:has-text("今日")').catch(() => {});
await wait(600);
await hideToast();
await shot('meet', '.meet');
// やりたいこと
await page.click('nav >> text=共有'); await wait(500);
await page.click('.group-card'); await wait(500);
await shot('wish0', '.sheet button:has-text("やりたいこと")');
await page.click('.sheet button:has-text("やりたいこと")');
await page.waitForSelector('.wish-list'); await wait(600);
await shot('wish1', '.wish-row:has-text("冬のイルミネーション") .wish-main');
await page.click('.wish-row:has-text("冬のイルミネーション") .wish-main'); await wait(600);
await shot('wish2', '.sheet button:has-text("日付を決めて予定にする")');
await page.keyboard.press('Escape'); await wait(300);
await page.keyboard.press('Escape'); await wait(300);
await page.keyboard.press('Escape'); await wait(400);
// 今日
await page.click('nav >> text=予定'); await wait(900);
await hideToast();
await shot('today');
console.log('prefs', await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('mc2_acct') || '{}').settings?.prefs)));
console.log('server prefs', JSON.stringify((await A.get('/api/sync')).data.settings.prefs));
writeFileSync(`${OUT}/taps.json`, JSON.stringify(taps, null, 1));
await browser.close();
for (const [c, pw] of [[A, 'guide-pass-a'], [B, 'guide-pass-b']]) await c.post('/api/account/delete', { password: pw });
console.log('done');
