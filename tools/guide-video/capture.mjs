// 使い方ガイド動画（第3版）用に、架空のデータでアプリ画面を撮る（ローカルのみ・終わったらアカウントを削除）
// 第2版で増えた場面：天気、シフト表の記号をまとめて登録、給料見込み、今日の天気
// 第3版で増えた場面：文章から予定を入力（AI）、相手の画面での見え方、通知の設定
// node capture.mjs [base] [outdir]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/home/user/minimum-calendar/tools/x.mjs');
const { chromium } = require('playwright');
const { normalize, cleanCodes } = await import('/home/user/minimum-calendar/src/worker/ai.js');
const { normalizeEvents } = await import('/home/user/minimum-calendar/src/worker/aievents.js');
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
// ゆうと：自分の記号（A・B・C・H）
const TPL_B = [
  T('ga', 'A', '早番', '09:00', '18:20', 'yellow'), T('gb', 'B', '中番', '10:30', '19:50', 'green'), T('gc', 'C', '遅番', '11:00', '20:20', 'blue'),
  T('gh', 'H', 'Hシフト', '10:00', '19:20', 'pink'), T('go', '休', '休日', '', '', 'lightgreen', { allDay: true, isOff: true, brk: 0 }),
];
await B.put('/api/settings', { settings: { templates: TPL_B, legacyChecked: true, onboarded: true, prefs: { weather: false } } });
// あおい：見本のシフトのまま（動画の中で、シフト表を読み取って A・B・C・H を登録する）。天気は表示、給料見込みは時給1,200円
await A.put('/api/settings', { settings: { legacyChecked: true, onboarded: true, prefs: { weather: true }, pay: { on: true, wage: 1200, wages: {}, closeDay: 0, payDay: 25, payMonth: 1, night: true, ot: false, trans: 0 } } });

const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
const shiftEv = (t, date) => ({ id: sid(), kind: 'shift', title: t.name, date, endDate: date, allDay: !!t.allDay, start: t.allDay ? '' : t.start, end: t.allDay ? '' : t.end, cat: t.isOff ? 'holiday' : 'work', loc: '', memo: '', vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: { tpl: t.id, short: t.short, color: t.color, isOff: !!t.isOff, ...(t.allDay ? {} : { brk: t.brk || 60 }) }, src: 'shift' });
const d = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const aPat = { 1: 'A', 2: 'A', 3: '休', 4: 'C', 5: 'C', 6: '休', 7: 'B', 8: 'A', 9: 'A', 10: '休', 11: 'H', 12: 'C', 13: '休', 14: 'A', 15: 'B', 16: 'B', 17: '休', 18: 'A', 19: '休', 20: '休', 24: 'A', 25: '休', 26: '休', 27: '休', 28: '休', 29: 'A', 30: 'A', 31: '休' };
const bPat = { 1: 'C', 2: '休', 3: 'C', 4: 'A', 5: '休', 6: '休', 7: 'C', 8: 'C', 9: 'B', 10: '休', 11: 'A', 12: '休', 13: 'C', 14: 'C', 15: '休', 16: 'A', 17: '休', 18: 'B', 19: '休', 20: '休', 21: 'C', 22: '休', 23: 'A', 24: '休', 25: '休', 26: 'A', 27: 'A', 28: 'C', 29: '休', 30: 'C', 31: '休' };
await B.post('/api/events/batch', { ops: Object.entries(bPat).map(([n, k]) => ({ op: 'upsert', event: shiftEv(TPL_B.find((t) => t.short === k), d(n)) })) });
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'full', from: '2026-12-01', auto: true });
await B.put('/api/shift-shares', { targets: [{ type: 'user', id: aId }], level: 'full', from: '2026-12-01', auto: true });
const ev = (o) => ({ id: `e${rnd}${Math.random().toString(36).slice(2, 9)}`, kind: 'event', allDay: false, cat: 'private', loc: '', memo: '', rrule: null, exdates: [], vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: {}, src: 'app', ...o, endDate: o.endDate || o.date });
await A.post('/api/events/batch', { ops: [
  ev({ title: 'ゆうとと夕ごはん', date: d(14), start: '19:30', end: '21:00', cat: 'date', loc: '恵比寿', vis: 'groups', groups: [g.id] }),
  ev({ title: '美容院', date: d(15), start: '19:00', end: '20:00' }),
  ev({ title: '水族館デート', date: d(19), start: '13:00', end: '17:00', cat: 'date', loc: '横浜', vis: 'groups', groups: [g.id], meta: { geo: { n: '横浜市', lat: 35.4, lon: 139.6 } } }),
  ev({ title: 'クリスマスディナー', date: d(24), start: '19:00', end: '21:30', cat: 'date', loc: '丸の内', vis: 'groups', groups: [g.id] }),
  ev({ title: '大掃除', date: d(28), start: '10:00', end: '12:00', cat: 'family' }),
  ev({ title: '年越しそば', date: d(31), start: '22:00', end: '23:30', cat: 'date', vis: 'groups', groups: [g.id] }),
  ev({ kind: 'anniv', title: 'つきあった記念日', date: '2023-12-20', endDate: '2023-12-20', allDay: true, start: '', end: '', cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, vis: 'groups', groups: [g.id], meta: { annivType: 'dating' } }),
].map((event) => ({ op: 'upsert', event })) });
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

// ---------- 天気：架空の予報（動画のための見本。実際の予報ではない） ----------
const NOW = new Date('2026-12-14T08:20:00+09:00').getTime();
const DAYS = [ // 12/14〜12/23：天気コード（WMO）・最高・最低・降水確率
  [1, 13, 5, 10], [2, 12, 6, 20], [3, 11, 6, 40], [61, 10, 7, 80], [1, 12, 4, 10], [0, 14, 5, 0], [2, 13, 6, 20], [0, 12, 4, 0], [1, 11, 3, 10], [3, 10, 5, 30],
];
function forecast(lat) {
  const shift = lat < 35.5 ? 1 : 0; // 横浜は少しあたたかく
  const daily = DAYS.map(([code, max, min, pop], i) => ({ d: `2026-12-${String(14 + i).padStart(2, '0')}`, code, max: max + shift, min: min + shift, pop }));
  const temp = [], code = [], pop = [], wind = [];
  for (let i = 0; i < 240; i++) {
    const day = DAYS[Math.floor(i / 24)], h = i % 24;
    const t = day[2] + (day[1] - day[2]) * Math.max(0, Math.sin(((h - 6) / 16) * Math.PI));
    temp.push(Math.round((t + shift) * 10) / 10);
    code.push(day[0] === 61 ? (h >= 9 && h <= 20 ? 61 : 3) : h < 6 || h >= 18 ? (day[0] === 0 ? 0 : 1) : day[0]);
    pop.push(day[0] === 61 ? (h >= 9 && h <= 20 ? 80 : 40) : day[3]);
    wind.push(Math.round((2 + (h % 7) * 0.4) * 10) / 10);
  }
  return { current: { t: '2026-12-14T08:15', temp: 7.4 + shift, code: 1, day: 1 }, daily, hourly: { start: '2026-12-14T00:00', temp, code, pop, wind }, fetchedAt: NOW - 5 * 60000, stale: false, source: { name: 'Open-Meteo', url: 'https://open-meteo.com/', license: 'CC BY 4.0' } };
}

// ---------- 撮影 ----------
const browser = await chromium.launch({ args: ['--lang=ja-JP'], env: { ...process.env, LANG: 'ja_JP.UTF-8', LANGUAGE: 'ja' } });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
// 撮影用のブラウザ（ヘッドレス）は通知が常に「ブロック」になるため、ふつうの端末の初期状態（まだ選んでいない）として撮る
await ctx.addInitScript(() => { try { Object.defineProperty(Notification, 'permission', { get: () => 'default' }); } catch {} });
const [ck, cv] = A.cookie().split('=');
await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
await ctx.addInitScript(([now]) => {
  localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_first_shift', '1'); localStorage.setItem('mc2_first_saved', '1'); localStorage.setItem('mc2_ai_consent', '1'); localStorage.setItem('mc2_first_ai', '1');
  if (!localStorage.getItem('mc2_wx')) localStorage.setItem('mc2_wx', JSON.stringify({ region: { mode: 'manual', name: '渋谷区', pref: '東京都', lat: 35.7, lon: 139.7, at: now }, cells: {} }));
}, [NOW]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// 動画では、朝 8:20 の画面として撮る
await page.clock.setFixedTime(new Date(NOW));
await page.route('**/api/config', async (r) => { const res = await r.fetch(); const j = await res.json(); j.ai = j.ai || { provider: 'workers-ai', name: 'Cloudflare Workers AI' }; r.fulfill({ response: res, json: j }); });
await page.route('**/api/weather?**', (r) => {
  const u = new URL(r.request().url());
  const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon'));
  r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...forecast(lat), lat, lon }) });
});
// シフト表の読み取り：架空の表（凡例に勤務時間が書いてある表）
const RAW = { year: 2027, month: 1, days: [4, 5, 6, 7, 8, 9, 10], weekdays: ['月', '火', '水', '木', '金', '土', '日'],
  legend: [
    { code: 'A', label: '早番', start: '09:00', end: '18:20', kind: 'early' }, { code: 'B', label: '中番', start: '10:30', end: '19:50', kind: 'middle' },
    { code: 'C', label: '遅番', start: '11:00', end: '20:20', kind: 'late' }, { code: 'H', label: 'H', start: '10:00', end: '19:20', kind: 'work' },
    { code: '休', label: '休み', start: null, end: null, kind: 'off' },
  ], notes: '',
  people: [{ name: 'あおい', cells: ['A', 'B', '休', 'C', 'H', '休', 'A'], unsure: [] }, { name: 'さくら', cells: ['B', 'C', 'A', '休', 'A', 'A', '休'], unsure: [] }, { name: 'たろう', cells: ['休', 'B', 'B', 'A', '休', 'C', 'C'], unsure: [] }] };
await page.route('**/api/shift/read', async (r) => {
  const body = JSON.parse(r.request().postData() || '{}');
  await new Promise((ok) => setTimeout(ok, 400));
  r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...normalize(RAW, body.year, body.month, cleanCodes(body.codes)), provider: 'workers-ai' }) });
});
// 文章からの予定の読み取り：動画用の見本の結果（実際のAIの出力ではない。終了時刻は目安として確認してもらう形）
await page.route('**/api/events/read', async (r) => {
  await new Promise((ok) => setTimeout(ok, 400));
  const raw = { events: [{ title: 'イタリアン', date: '2026-12-23', start: '19:30', end: '21:30', end_estimated: true, all_day: false, category: 'date', repeat: 'none', with: 'couple' }] };
  r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...normalizeEvents(raw, '2026-12-14'), provider: 'workers-ai' }) });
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
const esc = async (n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press('Escape'); await wait(350); } };

await page.goto(BASE + '/?d=2026-12-14');
await page.waitForSelector('.fab');
await page.evaluate(() => document.fonts.ready);
await wait(1500);

// ===== シフト表の読み取り（記号の時間をまとめて登録） =====
await page.click('nav >> text=シフト');
await wait(800);
await hideToast();
await page.evaluate(() => window.scrollTo(0, 0));
await page.click('.ai-card');
await page.waitForSelector('.src-btn');
await page.locator('.sheet input[type=month]').first().fill('2027-01').catch(() => {});
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await wait(400);
await shot('rd0', '.src-btn:has-text("写真・スクショ")');
await page.click('.src-btn:has-text("テキスト")');
await page.fill('textarea', 'あおい A B 休 C H 休 A\nさくら B C A 休 A A 休\nたろう 休 B B A 休 C C');
await page.click('.sheet-f button:has-text("読み取る")');
await page.waitForSelector('text=あなたはどの人？');
await wait(300);
await shot('rd1', '.person:has-text("あおい")');
await page.click('.person:has-text("あおい")');
await page.waitForSelector('.pv-row');
await wait(400);
await page.locator('.unreg').first().scrollIntoViewIfNeeded();
await wait(300);
await shot('rd2', '.unreg button.btn.primary');
await page.click('.unreg button.btn.primary');
await page.waitForSelector('.sheet >> text=記号の時間をまとめて登録');
await wait(300);
const brkSel = '.sheet label.field:has-text("休憩時間（まとめて設定）") select';
if (await page.locator(brkSel).count()) await page.selectOption(brkSel, '60');
await wait(300);
await shot('rd3', '.sheet-f button:has-text("つの記号を登録して反映")');
await page.click('.sheet-f button:has-text("つの記号を登録して反映")');
await wait(900);
await hideToast();
await page.evaluate(() => { const s = document.querySelector('.sheet .sheet-b') || document.querySelector('.sheet'); if (s) s.scrollTop = 0; });
await page.locator('.pv-row').first().scrollIntoViewIfNeeded();
await wait(300);
await shot('rd4', '.sheet-f button:has-text("まとめて登録")');
await page.click('.sheet-f button:has-text("まとめて登録")');
await page.waitForSelector('text=件のシフトを登録しました');
await wait(1200);
await hideToast();
await page.click('.sheet-f button:has-text("閉じる")').catch(() => {});
await wait(500);

// 読み取りで登録された記号を使って、12月のシフトを入れておく（動画の他の場面用）
const sync = (await A.get('/api/sync')).data;
const tplA = sync.settings.templates;
const byCode = (k) => tplA.find((t) => (t.short || '') === k) || tplA.find((t) => t.isOff);
console.log('templates', tplA.map((t) => `${t.short}:${t.color}`).join(' '));
await A.post('/api/events/batch', { ops: Object.entries(aPat).map(([n, k]) => ({ op: 'upsert', event: shiftEv(byCode(k), d(n)) })) });
await page.goto(BASE + '/?d=2026-12-14');
await page.waitForSelector('.fab');
await wait(1800);

// ===== 予定を入れる（旅行のように日付をまたぐ予定も） =====
await page.click('nav >> text=カレンダー');
await wait(700);
await hideToast();
await page.click('.dcell[aria-label^="12月26日"]', { position: { x: 14, y: 12 }, timeout: 5000 }).catch(() => {});
await wait(400);
await shot('add0', '.fab');
await page.click('.fab');
await wait(600);
await page.locator('.sheet input').first().fill('箱根旅行');
await page.fill('.sheet input[aria-label="開始日"]', '2026-12-26');
await page.fill('.sheet input[aria-label="終了日"]', '2026-12-28');
await page.locator('.sheet label:has-text("終日") [role=switch], .sheet label:has-text("終日") button, .sheet label:has-text("終日") input').first().click();
await page.click('.sheet .chip:has-text("旅行")').catch(() => {});
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await wait(400);
await shot('add1', '.sheet-f .btn.primary');
await page.click('.sheet-f .btn.primary');
await wait(1200);
await hideToast();
await page.locator('.dcell[aria-label^="12月26日"]').scrollIntoViewIfNeeded().catch(() => {});
await wait(300);
await shot('add2');

// ===== 文章から予定を入れる（AI） =====
await page.click('.fab');
await wait(700);
await shot('ai0', '.sheet .ai-chip');
await page.click('.sheet .ai-chip');
await page.waitForSelector('.src-btn');
await wait(400);
await page.click('.src-btn:has-text("文章")');
await page.fill('.sheet textarea', '23日の19時30分から彼女とイタリアン');
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await wait(400);
await shot('ai1', '.sheet-f button:has-text("読み取る")');
await page.click('.sheet-f button:has-text("読み取る")');
await page.waitForSelector('.er-item');
await wait(600);
await page.locator('.er-share').first().scrollIntoViewIfNeeded().catch(() => {});
await wait(300);
await shot('ai2', '.er-share .chip');
await page.click('.er-share .chip');
await wait(500);
await shot('ai3');
await esc(1);
await wait(300);
await esc(1);
await page.evaluate(() => window.scrollTo(0, 0));

// ===== 天気 =====
await page.click('.dcell[aria-label^="12月14日"]', { position: { x: 14, y: 12 }, timeout: 5000 }).catch(() => {});
await wait(500);
await hideToast();
await shot('wx0', '.dcell[aria-label^="12月19日"]');
await page.click('.dcell[aria-label^="12月19日"]', { position: { x: 14, y: 12 } });
await wait(500);
await hideToast();
await shot('wx1a'); // 上の天気が、選んだ日（12/19）に変わる
// その日の予定（水族館デート）が見えるところまで下へ
await page.evaluate(() => { const e = [...document.querySelectorAll('.day-panel .ev')].find((x) => x.textContent.includes('水族館デート')); if (e) window.scrollBy(0, Math.max(0, e.getBoundingClientRect().bottom - (innerHeight - 104))); });
await wait(400);
await shot('wx1', '.day-panel .ev:has-text("水族館デート")');
await page.click('.day-panel .ev:has-text("水族館デート")');
await wait(900);
await page.locator('.ev-wx').first().scrollIntoViewIfNeeded().catch(() => {});
await wait(400);
await shot('wx2');
await esc(1);
await page.evaluate(() => window.scrollTo(0, 0));

// ===== シフト（ワンタップ） =====
await page.click('nav >> text=シフト');
await wait(800);
await page.click('.sday:not(.out):has(.n:text-is("21"))');
await wait(300);
const chip = (k) => `.palette .tchip:has(.s:text-is("${k}"))`;
await shot('sh0', chip('A'));
await page.click(chip('A')); await wait(700); await hideToast();
await shot('sh0a', chip('C'));
await page.click(chip('C')); await wait(700); await hideToast();
await shot('sh0b', chip('B'));
await page.click(chip('B')); await wait(900); await hideToast();
await shot('sh1');

// ===== 給料見込み =====
await page.locator('.pay-line').first().scrollIntoViewIfNeeded();
await page.evaluate(() => window.scrollBy(0, 120));
await wait(400);
await hideToast();
await shot('pay0', '.pay-line');
await page.click('.pay-line');
await wait(800);
await shot('pay1');
await esc(1);
await page.evaluate(() => window.scrollTo(0, 0));

// ===== 共有 =====
await page.click('nav >> text=共有');
await wait(700);
await shot('share0', '.group-card');
await page.click('nav >> text=シフト'); await wait(600);
await page.click('.page-head .share-btn'); await wait(700);
await shot('share1');
await esc(1);
// 予定のまとめて共有：相手の画面での見え方
await page.click('nav >> text=共有'); await wait(600);
await page.click('.rowi[aria-label^="予定をまとめて共有"]'); await wait(700);
await page.click('.share-form .chip:has-text("ふたり")'); await wait(400);
await page.evaluate(() => { const p = document.querySelector('.share-form .opts'); if (p) p.scrollIntoView({ block: 'start' }); });
await wait(400);
await shot('share2', '.share-form .opt >> nth=0');
await page.locator('.share-form .opt').nth(0).click(); await wait(600);
await shot('share3');
await esc(1);
// ===== 会える日 =====
await page.click('nav >> text=共有'); await wait(500);
await page.click('.ai-card'); await wait(800);
await shot('avail0', '.sheet button.btn.primary.lg:has-text("さがす")');
await page.click('.sheet button.btn.primary.lg:has-text("さがす")');
await wait(2500);
await shot('avail');
await esc(1);
await page.click('nav >> text=カレンダー'); await wait(800);
// 今日をタップすると、下に「会える時間」が出る
await page.click('.dcell[aria-label^="12月14日"]', { position: { x: 14, y: 12 } }).catch(() => {});
await wait(600);
await hideToast();
await shot('meet', '.meet');
// ===== やりたいこと =====
await page.click('nav >> text=共有'); await wait(500);
await page.click('.group-card'); await wait(500);
await shot('wish0', '.sheet button:has-text("やりたいこと")');
await page.click('.sheet button:has-text("やりたいこと")');
await page.waitForSelector('.wish-list'); await wait(600);
await shot('wish1', '.wish-row:has-text("冬のイルミネーション") .wish-main');
await page.click('.wish-row:has-text("冬のイルミネーション") .wish-main'); await wait(600);
await shot('wish2', '.sheet button:has-text("日付を決めて予定にする")');
await esc(3);
// ===== 通知の設定 =====
await page.click('[aria-label="設定・アカウント"]'); await wait(600);
await page.locator('.sheet .set-row:has-text("通知")').first().scrollIntoViewIfNeeded(); await page.evaluate(() => { const s = document.querySelector('.sheet .sheet-b'); if (s) s.scrollTop += 160; });
await wait(400);
await shot('nt0', '.sheet .set-row:has-text("通知")');
await page.click('.set-row:has-text("通知")');
await page.waitForSelector('text=自分あてのお知らせ'); await wait(500);
await page.evaluate(() => { const h = [...document.querySelectorAll('.sheet .set-h')].find((x) => x.textContent.includes('共有')) || [...document.querySelectorAll('.sheet .set-h')][1]; if (h) h.scrollIntoView({ block: 'start' }); });
await wait(400);
await shot('nt1');
await page.evaluate(() => { const h = [...document.querySelectorAll('.sheet .set-h')].find((x) => x.textContent.includes('自分あて')); if (h) h.scrollIntoView({ block: 'start' }); });
await wait(400);
await shot('nt2');
await esc(2);
// ===== 今日（天気・勤務・次の予定） =====
await page.click('nav >> text=予定'); await wait(900);
await hideToast();
await page.evaluate(() => window.scrollTo(0, 0));
await shot('today', '.wx-today-row');
await page.click('.wx-today-row'); await wait(600);
await shot('today1');

writeFileSync(`${OUT}/taps.json`, JSON.stringify(taps, null, 1));
console.log('page errors', JSON.stringify(errors));
await browser.close();
for (const [c, pw] of [[A, 'guide-pass-a'], [B, 'guide-pass-b']]) await c.post('/api/account/delete', { password: pw });
console.log('done');
