// 月のカレンダー：自分のシフト・自分の予定・相手のシフト・相手の予定・共通の休みが同じ日にあっても、
// 重ならず・はみ出さず・切れずに表示されるかを、画面の幅（320〜430px・iPad・PC）と文字の大きさ（標準・大きめ・特大）ごとに確かめる。
// 日の詳細が「自分／相手ごと（シフトと予定を区別）／共通の予定」に分かれることも確かめる。
// 架空のアカウントと架空の予定だけを使い、最後にアカウントを削除する
// node tools/month-layout-test.mjs <base> [outdir]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/month-layout';
mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let d = null; try { d = await res.json(); } catch {} return { status: res.status, data: d };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client(), C = client();
const PW = { A: 'mlay-pass-a', B: 'mlay-pass-b', C: 'mlay-pass-c' };
// 架空の3人：りょう（自分）・みさき（恋人）・けんと（友だち）
await A.post('/api/register', { email: `mlay-a-${rnd}@example.com`, password: PW.A, name: 'りょう' });
await B.post('/api/register', { email: `mlay-b-${rnd}@example.com`, password: PW.B, name: 'みさき' });
await C.post('/api/register', { email: `mlay-c-${rnd}@example.com`, password: PW.C, name: 'けんと' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const cId = (await C.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
await B.post('/api/invites/accept', { token: (await A.post(`/api/groups/${g.id}/invites`, { role: 'editor' })).data.url.split('/i/')[1] });
const g2 = (await A.post('/api/groups', { name: 'ともだち', kind: 'friends' })).data;
await C.post('/api/invites/accept', { token: (await A.post(`/api/groups/${g2.id}/invites`, { role: 'editor' })).data.url.split('/i/')[1] });

const d = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const T = (id, short, name, start, end, color, extra = {}) => ({ id, short, name, start, end, allDay: false, isOff: false, color, loc: '', brk: 60, notify: [], share: { vis: 'private', groups: [], busyGroups: [] }, ...extra });
const OFF = (id, short, name, color) => T(id, short, name, '', '', color, { allDay: true, isOff: true, brk: 0 });
const shiftEv = (t, date) => ({ id: `s${rnd}${Math.random().toString(36).slice(2, 9)}`, kind: 'shift', title: t.name, date, endDate: date, allDay: !!t.allDay, start: t.allDay ? '' : t.start, end: t.allDay ? '' : t.end, cat: t.isOff ? 'holiday' : 'work', loc: '', memo: '', vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: { tpl: t.id, short: t.short, color: t.color, isOff: !!t.isOff, ...(t.allDay ? {} : { brk: 60 }) }, src: 'shift' });
const ev = (o) => ({ id: `e${rnd}${Math.random().toString(36).slice(2, 9)}`, kind: 'event', allDay: false, cat: 'private', loc: '', memo: '', rrule: null, exdates: [], vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: {}, src: 'app', ...o, endDate: o.endDate || o.date });
const batch = (cl, list) => cl.post('/api/events/batch', { ops: list.map((event) => ({ op: 'upsert', event })) });

// みさき：1か月分のシフト（添付画像と同じ並び）と、自分の予定（まとめて共有で りょう に見せる）
const BT = [T('b1', '早', '早番', '09:00', '18:20', 'yellow'), T('b2', '中', '中番', '10:30', '19:50', 'green'), T('b3', '遅', '遅番', '11:00', '20:20', 'blue'),
  T('b4', 'H', 'Hシフト', '10:00', '19:20', 'purple'), OFF('b5', '希', '希望休', 'gray'), OFF('b6', '有', '有給', 'pink')];
await B.put('/api/settings', { settings: { templates: BT, legacyChecked: true, onboarded: true } });
const bPat = 'H希遅早希遅中早希有遅早中希遅中H希遅早中希希遅遅希H希遅遅希';
const bName = { 早: '早番', 中: '中番', 遅: '遅番', H: 'Hシフト', 希: '希望休', 有: '有給' };
await batch(B, [...bPat].map((k, i) => shiftEv(BT.find((t) => t.name === bName[k]), d(i + 1))));
await B.put('/api/shift-shares', { targets: [{ type: 'user', id: aId }], level: 'full', from: '2026-12-01', auto: true });
await B.put('/api/event-rules', { targets: [{ type: 'user', id: aId }], level: 'full' });
await batch(B, [
  ev({ title: 'お買い物', date: d(26), start: '13:00', end: '15:00' }),
  ev({ title: 'まつげサロン', date: d(28), start: '14:00', end: '15:00' }),
  ev({ title: '実家に帰る', date: d(29), endDate: d(30), allDay: true, start: '', end: '' }),
  ev({ title: 'ネイル', date: d(12), start: '10:00', end: '11:00' }),
  ev({ title: '美容院', date: d(12), start: '13:00', end: '14:00' }),
  ev({ title: '映画', date: d(12), start: '18:00', end: '20:00' }),
  ev({ title: '歯医者', date: d(24), start: '09:00', end: '09:30' }),
]);
// けんと：一部の日だけシフトを共有（2人以上の相手がいても、誰のシフトか分かるか）
const CT = [T('c1', '早', '早番', '07:00', '16:00', 'yellow'), T('c2', '遅', '遅番', '13:00', '22:00', 'blue'), OFF('c3', '休', '休み', 'green')];
await C.put('/api/settings', { settings: { templates: CT, legacyChecked: true, onboarded: true } });
await batch(C, [[14, 0], [15, 1], [16, 2], [17, 0], [18, 1], [19, 2], [20, 0], [26, 1]].map(([n, i]) => shiftEv(CT[i], d(n))));
await C.put('/api/shift-shares', { targets: [{ type: 'user', id: aId }], level: 'full', from: '2026-12-01', auto: true });

// りょう（自分）：シフトと予定。26日は「自分のシフト・自分の予定・相手のシフト・相手の予定・共通の休み」がそろう日
const AT = [T('a1', '遅', '遅番', '11:00', '20:20', 'blue'), T('a2', '中', '中番', '10:00', '17:00', 'green'), OFF('a3', '休', '休み', 'gray')];
await A.put('/api/settings', { settings: { templates: AT, legacyChecked: true, onboarded: true, prefs: { weather: true } } });
await batch(A, [[16, 0], [18, 2], [22, 2], [26, 2], [29, 1], [30, 0], [31, 1]].map(([n, i]) => shiftEv(AT[i], d(n))));
await batch(A, [
  ev({ title: 'デート', date: d(14), start: '19:00', end: '21:00', cat: 'date', vis: 'members', members: [bId] }),
  ev({ title: 'お泊まり', date: d(22), allDay: true, start: '', end: '', cat: 'date', vis: 'members', members: [bId] }),
  ev({ title: 'みさきちゃんデート', date: d(23), start: '18:00', end: '22:00', cat: 'date', vis: 'members', members: [bId] }),
  ev({ title: '焼肉真柏🦞', date: d(26), start: '19:00', end: '21:00', cat: 'private' }),
  ev({ title: '広島帰省', date: d(27), endDate: d(28), allDay: true, start: '', end: '', cat: 'travel' }),
  ev({ title: '新幹線の予約', date: d(27), start: '09:00', end: '09:30', cat: 'private' }),
  ev({ title: 'デート', date: d(29), start: '21:00', end: '23:00', cat: 'date', vis: 'members', members: [bId] }),
  ev({ title: '忘年会', date: d(30), start: '19:00', end: '22:00', cat: 'work' }),
]);

// ---------- 画面 ----------
const NOW = new Date('2026-12-15T21:55:00+09:00').getTime();
const browser = await chromium.launch();
async function open(vp, textSize = 'normal') {
  await A.put('/api/settings', { settings: { prefs: { weather: true, textSize } } });
  const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: vp.w < 700, hasTouch: vp.w < 700 });
  const [ck, cv] = A.cookie().split('=');
  await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
  await ctx.addInitScript(([now]) => {
    for (const k of ['mc2_onboarded', 'mc2_first_shift', 'mc2_first_saved', 'mc2_ai_consent', 'mc2_first_ai']) localStorage.setItem(k, '1');
    localStorage.setItem('mc2_wx', JSON.stringify({ region: { mode: 'manual', name: 'テスト市', pref: '東京都', lat: 35.7, lon: 139.7, at: now }, cells: {} }));
  }, [NOW]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/weather?**', (rt) => {
    const daily = Array.from({ length: 10 }, (_, i) => ({ d: d(15 + i), code: [2, 61, 61, 3, 61, 61, 61, 61, 45, 3][i], max: 12 - (i % 4), min: 7 - (i % 3), pop: 20 + i * 5 }));
    const n = 240; const arr = (v) => Array.from({ length: n }, () => v);
    rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ current: { t: '2026-12-15T21:45', temp: 8, code: 2, day: 0 }, daily, hourly: { start: '2026-12-15T00:00', temp: arr(8), code: arr(2), pop: arr(10), wind: arr(2) }, fetchedAt: NOW - 60000, stale: false, lat: 35.7, lon: 139.7 }) });
  });
  await page.goto(BASE + '/?d=2026-12-15');
  await page.waitForSelector('.cal-head');
  await page.evaluate(() => document.fonts.ready.then(() => 0));
  // 相手のシフトと予定が届くまで待つ
  await page.waitForFunction(() => document.querySelectorAll('.orow').length > 20, null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1200);
  return { ctx, page, errors };
}

// 1つのマスの中身（日付・天気・自分のシフト・帯・相手のシフト・件数・ハート）が重ならない・はみ出さない・切れないか
const measure = (page) => page.evaluate(() => {
  const r = (e) => e.getBoundingClientRect();
  const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const issues = [];
  const tabbar = document.querySelector('.tabbar');
  for (const row of document.querySelectorAll('.wrow')) {
    const rr = r(row);
    const bars = [...row.querySelectorAll('.bars > *')].filter((b) => getComputedStyle(b).display !== 'none');
    for (const cell of row.querySelectorAll('.dcell')) {
      const cr = r(cell);
      const label = (cell.getAttribute('aria-label') || '').split('、')[0];
      const items = [];
      for (const e of cell.querySelectorAll('.dn, .cwx, .schip, .orow .oi, .orow .ochip, .orow .ot, .co, .co-i, .dfoot .more-n')) {
        if (getComputedStyle(e).display === 'none' || getComputedStyle(e).visibility === 'hidden') continue;
        const b = r(e);
        if (b.width < 1 || b.height < 1) continue;
        items.push({ k: e.className.baseVal ?? e.className, t: e.textContent.trim(), b, el: e });
      }
      for (const bar of bars) {
        const b = r(bar);
        const l = Math.max(b.left, cr.left), rt = Math.min(b.right, cr.right);
        if (rt - l < 2) continue;
        if (b.top < rr.top - 0.5 || b.bottom > rr.bottom + 0.5) issues.push(`${label}：帯「${bar.textContent.trim()}」が週の行からはみ出す`);
        items.push({ k: 'bar', t: bar.textContent.trim(), b: { left: l, right: rt, top: b.top, bottom: b.bottom }, el: bar });
      }
      for (const it of items) {
        if (it.k === 'bar') continue;
        const b = it.b;
        if (b.left < cr.left - 0.5 || b.right > cr.right + 0.5 || b.top < cr.top - 0.5 || b.bottom > cr.bottom + 0.5) issues.push(`${label}：「${it.t || it.k}」がマスからはみ出す`);
        if (it.el.scrollWidth > it.el.clientWidth + 1 && /schip|ochip|dn|more-n/.test(it.k)) issues.push(`${label}：「${it.t}」の文字が切れる`);
      }
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        if (inter(a.b, b.b) > 1.5) issues.push(`${label}：「${a.t || a.k}」と「${b.t || b.k}」が重なる`);
      }
    }
  }
  // 相手のシフトの行のテキストが途中で切れていないか（旧：シフトと予定を1行に詰めていた）
  for (const e of document.querySelectorAll('.orow .ot')) if (e.scrollWidth > e.clientWidth + 1) issues.push(`「${e.textContent}」が見切れる`);
  const grid = document.querySelector('.month-wrap');
  const g = grid && r(grid), t = tabbar && r(tabbar);
  const heights = [...document.querySelectorAll('.wrow')].map((w) => [...w.querySelectorAll('.dcell')].map((c) => Math.round(r(c).height)));
  return { issues, sw: document.scrollingElement.scrollWidth, iw: window.innerWidth, gridBottom: g ? g.bottom + window.scrollY : 0, tabTop: t ? t.top + window.scrollY : 0, heights, rowH: heights.map((h) => h[0]) };
});

const VPS = [
  { tag: '320', w: 320, h: 568 }, { tag: '375', w: 375, h: 667 }, { tag: '390', w: 390, h: 844 }, { tag: '430', w: 430, h: 932 },
  { tag: 'ipad', w: 820, h: 1180 }, { tag: 'pc', w: 1280, h: 800 },
];
const RUNS = [...VPS.map((v) => [v, 'normal']), [VPS[1], 'large'], [VPS[1], 'xl'], [VPS[0], 'xl'], [VPS[3], 'xl']];
const report = {};
for (const [vp, size] of RUNS) {
  const tag = `${vp.tag}${size === 'normal' ? '' : '-' + size}`;
  console.log(`\n■ ${tag}`);
  const { ctx, page, errors } = await open(vp, size);
  const L = await measure(page);
  report[tag] = L;
  await page.screenshot({ path: `${OUT}/${tag}-month.png` });
  ok(L.issues.length === 0, `${tag}：マスの中で重なり・はみ出し・文字切れがない${L.issues.length ? '（' + L.issues.slice(0, 6).join(' / ') + (L.issues.length > 6 ? ` ほか${L.issues.length - 6}件` : '') + '）' : ''}`);
  ok(L.sw <= L.iw, `${tag}：横にはみ出さない（${L.sw}/${L.iw}）`);
  ok(L.heights.every((h) => new Set(h).size === 1), `${tag}：同じ週のマスの高さがそろう（${L.rowH.join(',')}）`);
  if (vp.w < 700) {
    // スクロールして、最後の週が下のメニューに隠れずに見えるか
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
    await page.waitForTimeout(200);
    const last = await page.evaluate(() => { const w = [...document.querySelectorAll('.wrow')].pop().getBoundingClientRect(); const t = document.querySelector('.tabbar').getBoundingClientRect(); return { b: w.bottom, t: t.top }; });
    ok(last.b <= last.t + 1, `${tag}：最後の週が下のメニューに隠れない（${Math.round(last.b)}/${Math.round(last.t)}）`);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  // 26日：5つの情報がすべて見える
  const c26 = await page.evaluate(() => {
    const cell = document.querySelector('.dcell[aria-label^="12月26日"]');
    const row = cell.closest('.wrow');
    const cr = cell.getBoundingClientRect();
    const bars = [...row.querySelectorAll('.bars .bar')].filter((b) => { const x = b.getBoundingClientRect(); return Math.min(x.right, cr.right) - Math.max(x.left, cr.left) > 2; }).map((b) => b.textContent.trim());
    return { myShift: (cell.querySelector('.schip') || {}).textContent || '', orows: [...cell.querySelectorAll('.orow')].map((e) => (e.dataset.who && !e.textContent.trim().startsWith(e.dataset.who) ? e.dataset.who : '') + e.textContent.trim()), bars, co: !!cell.querySelector('.co, .co-i'), label: cell.getAttribute('aria-label') };
  });
  ok(c26.myShift === '休', `${tag}：26日 自分のシフト「${c26.myShift}」`);
  ok(c26.bars.some((t) => t.includes('焼肉')), `${tag}：26日 自分の予定（焼肉）が帯で見える（${c26.bars.join('・')}）`);
  ok(c26.orows.some((t) => t.startsWith('み') && t.includes('希休')) && c26.orows.some((t) => t.startsWith('け') && t.includes('遅')), `${tag}：26日 相手のシフトが人ごとに別の行（${c26.orows.join(' / ')}）`);
  ok(c26.bars.some((t) => t.includes('お買い物') || t.includes('お買')), `${tag}：26日 相手の予定（お買い物）が独立した帯（${c26.bars.join('・')}）`);
  ok(c26.co, `${tag}：26日 共通の休み（ハート）`);
  ok(!c26.orows.some((t) => t.includes('お買')), `${tag}：26日 相手のシフトの行に予定が混ざらない`);
  // 12日：相手の予定が3件。入りきらない分は「+N件」で、シフトは省略しない
  const c12 = await page.evaluate(() => {
    const cell = document.querySelector('.dcell[aria-label^="12月12日"]');
    const row = cell.closest('.wrow');
    const cr = cell.getBoundingClientRect();
    const vis = [...row.querySelectorAll('.bars .bar')].filter((b) => { const x = b.getBoundingClientRect(); return Math.min(x.right, cr.right) - Math.max(x.left, cr.left) > 2; }).map((b) => b.textContent.trim());
    const more = [...cell.querySelectorAll('.more-n'), ...[...row.querySelectorAll('.bars .more')].filter((b) => { const x = b.getBoundingClientRect(); return Math.min(x.right, cr.right) - Math.max(x.left, cr.left) > 2; })].map((e) => e.textContent.trim());
    return { vis, more, orows: [...cell.querySelectorAll('.orow')].map((e) => (e.dataset.who && !e.textContent.trim().startsWith(e.dataset.who) ? e.dataset.who : '') + e.textContent.trim()) };
  });
  const hidden = c12.more.reduce((s, t) => s + (parseInt(t.replace(/\D/g, ''), 10) || 0), 0);
  ok(c12.vis.length + hidden >= 3, `${tag}：12日 予定3件のうち見えない分は件数で表示（帯 ${c12.vis.length}件・${c12.more.join(' ') || '省略なし'}）`);
  ok(c12.orows.some((t) => t.includes('早')), `${tag}：12日 相手のシフト（早）は件数の省略に埋もれない（${c12.orows.join(' / ')}）`);
  // 文字の大きさ：相手のシフトは小さすぎない
  const fs = await page.evaluate(() => { const e = document.querySelector('.orow .ochip, .orow .ot'); return e ? parseFloat(getComputedStyle(e).fontSize) : 0; });
  ok(fs >= 10, `${tag}：相手のシフトの文字 ${fs}px`);
  ok(errors.length === 0, `${tag}：画面のエラーなし${errors.length ? '（' + errors[0] + '）' : ''}`);

  // スマホ：日をタップして、縮めた月でも重ならないか（29日：自分・相手・共通の予定がそろう日）
  if (vp.w < 700 || vp.tag === 'pc') {
    await page.click('.dcell[aria-label^="12月29日"]', { position: { x: 10, y: 8 } });
    await page.waitForTimeout(600);
    if (vp.w < 700) {
      const L2 = await measure(page);
      ok(L2.issues.length === 0, `${tag}：日をタップして縮めた月でも重ならない${L2.issues.length ? '（' + L2.issues.slice(0, 5).join(' / ') + '）' : ''}`);
      ok(L2.heights.every((h) => new Set(h).size === 1), `${tag}：縮めた月でも同じ週の高さがそろう（${L2.rowH.join(',')}）`);
    }
    await page.screenshot({ path: `${OUT}/${tag}-open.png`, fullPage: vp.w < 700 });
    const dp = await page.evaluate(() => {
      const secs = [...document.querySelectorAll('.day-panel .dp-sec')].map((s) => ({ h: (s.querySelector('.dp-sec-h') || {}).textContent || '', rows: [...s.querySelectorAll('.ev')].map((e) => ({ t: e.querySelector('.tt').textContent.trim(), shift: e.classList.contains('shift'), tm: (e.querySelector('.tm') || {}).textContent || '' })) }));
      return secs;
    });
    const sec = (re) => dp.find((s) => re.test(s.h));
    const me = sec(/自分/), mi = sec(/みさき/), co = sec(/共通/);
    ok(me && me.rows.some((r) => r.shift && r.t.includes('中番')), `${tag}：日の詳細「自分」に自分のシフト（中番）${me ? '：' + me.rows.map((r) => r.t).join('・') : ''}`);
    ok(mi && mi.rows[0] && mi.rows[0].shift && mi.rows[0].t.includes('遅番'), `${tag}：日の詳細「みさき」の先頭に相手のシフト（遅番）${mi ? '：' + mi.rows.map((r) => r.t).join('・') : ''}`);
    ok(mi && mi.rows.some((r) => !r.shift && r.t.includes('実家')), `${tag}：日の詳細「みさき」に相手の予定（シフトと区別）`);
    ok(co && co.rows.some((r) => r.t.includes('デート')), `${tag}：日の詳細「共通の予定」にデート${co ? '（' + co.h + '）' : ''}`);
    ok(!me || !me.rows.some((r) => r.t.includes('デート')), `${tag}：共通の予定は「自分」と重複して出さない`);
    if (tag === '390') report.dayPanel = dp;
  }
  await ctx.close();
}

// 相手を非表示にすると、シフトの行・帯・ハートが消える
{
  const { ctx, page } = await open(VPS[2]);
  await page.click('.member-chips .chip:has-text("みさき")');
  await page.waitForTimeout(500);
  const left = await page.evaluate(() => ({ o: [...document.querySelectorAll('.orow')].filter((e) => e.dataset.who === 'み' || e.textContent.startsWith('み')).length, b: [...document.querySelectorAll('.bars .bar')].filter((e) => e.textContent.includes('お買い物')).length }));
  ok(left.o === 0 && left.b === 0, `みさきを非表示にすると、シフトの行と予定の帯が消える（${JSON.stringify(left)}）`);
  await ctx.close();
}

writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
await browser.close();
for (const [cl, pw] of [[A, PW.A], [B, PW.B], [C, PW.C]]) await cl.post('/api/account/delete', { password: pw });
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
