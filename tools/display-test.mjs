// 表示の不具合（総合アップデート①）が再発していないかを、各画面サイズで確かめる
// ・横にはみ出さない（不要な横スクロールが出ない）・下のメニューに中身やボタンが隠れない
// ・週表示の気温に日付の丸がつかない・PCで「シフト」の見出しが切れない・予定を追加するボタンが重複しない
// ・英語の端末でも、日付と時刻は日本語・24時間表記・表示の切り替え（月・週・3日・日・リスト）と記憶
// 架空のアカウントと架空の予定だけを使い、最後にアカウントを削除する
// node tools/display-test.mjs <base> [outdir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/display-test';
mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('OK  ', m); } else { fail++; console.log('FAIL', m); } };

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
const pwA = 'display-pass-a', pwB = 'display-pass-b';
await A.post('/api/register', { email: `display-a-${rnd}@example.com`, password: pwA, name: 'ひなた' });
await B.post('/api/register', { email: `display-b-${rnd}@example.com`, password: pwB, name: 'れん' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'editor' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });

const T = (id, short, name, start, end, color, extra = {}) => ({ id, short, name, start, end, allDay: false, isOff: false, color, loc: '', brk: 60, notify: [], share: { vis: 'private', groups: [], busyGroups: [] }, ...extra });
const TPL_A = [T('ta', 'A', 'A番', '09:00', '18:20', 'yellow'), T('tc', 'C', 'C番', '11:00', '20:20', 'blue'), T('to', '●', '希望休', '', '', 'gray', { allDay: true, isOff: true, brk: 0 })];
const TPL_B = [T('ga', '早', '早番', '07:00', '16:00', 'orange'), T('gl', '遅', '遅番', '13:00', '22:00', 'purple'), T('gn', '夜', '夜勤', '22:00', '07:00', 'blue'), T('go', '休', '休み', '', '', 'lightgreen', { allDay: true, isOff: true, brk: 0 })];
await A.put('/api/settings', { settings: { templates: TPL_A, legacyChecked: true, onboarded: true } });
await B.put('/api/settings', { settings: { templates: TPL_B, legacyChecked: true, onboarded: true, prefs: { weather: true } } });
const d = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
const shiftEv = (t, date) => ({ id: sid(), kind: 'shift', title: t.name, date, endDate: date, allDay: !!t.allDay, start: t.allDay ? '' : t.start, end: t.allDay ? '' : t.end, cat: t.isOff ? 'holiday' : 'work', loc: '', memo: '', vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: { tpl: t.id, short: t.short, color: t.color, isOff: !!t.isOff, ...(t.allDay ? {} : { brk: 60 }) }, src: 'shift' });
const aPat = ['A', 'A', '●', 'C', 'C', '●', 'A'];
const bPat = ['早', '休', '遅', '早', '休', '休', '遅'];
const aOps = [], bOps = [];
for (let n = 1; n <= 31; n++) {
  aOps.push({ op: 'upsert', event: shiftEv(TPL_A.find((t) => t.short === aPat[n % 7]), d(n)) });
  bOps.push({ op: 'upsert', event: shiftEv(TPL_B.find((t) => t.short === bPat[n % 7]), d(n)) });
}
await A.post('/api/events/batch', { ops: aOps });
await B.post('/api/events/batch', { ops: bOps });
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'full', from: '2026-11-01', auto: true });
const ev = (o) => ({ id: `e${rnd}${Math.random().toString(36).slice(2, 9)}`, kind: 'event', allDay: false, cat: 'private', loc: '', memo: '', rrule: null, exdates: [], vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: {}, src: 'app', ...o, endDate: o.endDate || o.date });
await B.post('/api/events/batch', { ops: [
  ev({ title: '歯医者', date: d(3), start: '10:00', end: '11:00' }),
  ev({ title: '水族館デート', date: d(19), start: '13:00', end: '17:00', cat: 'date', vis: 'groups', groups: [g.id] }),
  ev({ title: 'クリスマスディナー', date: d(24), start: '19:00', end: '21:30', cat: 'date' }),
  ev({ title: '箱根旅行', date: d(26), endDate: d(28), allDay: true, start: '', end: '', cat: 'trip' }),
].map((event) => ({ op: 'upsert', event })) });

const NOW = new Date('2026-12-14T08:20:00+09:00').getTime();
function forecast() {
  const daily = Array.from({ length: 10 }, (_, i) => ({ d: `2026-12-${String(14 + i).padStart(2, '0')}`, code: i % 3 ? 1 : 61, max: 12 + (i % 3), min: 4 + (i % 2), pop: i % 3 ? 10 : 70 }));
  const temp = [], code = [], pop = [], wind = [];
  for (let i = 0; i < 240; i++) { temp.push(8); code.push(1); pop.push(10); wind.push(2); }
  return { current: { t: '2026-12-14T08:15', temp: 7.4, code: 1, day: 1 }, daily, hourly: { start: '2026-12-14T00:00', temp, code, pop, wind }, fetchedAt: NOW - 5 * 60000, stale: false, source: { name: 'Open-Meteo', url: 'https://open-meteo.com/', license: 'CC BY 4.0' } };
}

const browser = await chromium.launch();
async function open(cl, vp, locale = 'ja-JP') {
  const mobile = vp.width < 700;
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, locale, timezoneId: 'Asia/Tokyo', isMobile: mobile, hasTouch: mobile });
  const [ck, cv] = cl.cookie().split('=');
  await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
  await ctx.addInitScript(([now]) => {
    for (const k of ['mc2_onboarded', 'mc2_first_shift', 'mc2_first_saved', 'mc2_ai_consent', 'mc2_first_ai']) localStorage.setItem(k, '1');
    if (!localStorage.getItem('mc2_wx')) localStorage.setItem('mc2_wx', JSON.stringify({ region: { mode: 'manual', name: '渋谷区', pref: '東京都', lat: 35.7, lon: 139.7, at: now }, cells: {} }));
  }, [NOW]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { fail++; console.log('FAIL pageerror', e.message); });
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/weather?**', (r) => { const u = new URL(r.request().url()); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...forecast(), lat: Number(u.searchParams.get('lat')), lon: Number(u.searchParams.get('lon')) }) }); });
  await page.goto(BASE + '/?d=2026-12-14');
  await page.waitForSelector('.cal-head', { timeout: 20000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector('.orow', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  return { ctx, page };
}
// 横のはみ出し・下のメニューとの重なりを調べる
const layout = (page) => page.evaluate(() => {
  const de = document.documentElement;
  const tab = document.querySelector('.tabbar');
  const tb = tab && getComputedStyle(tab).display !== 'none' ? tab.getBoundingClientRect() : null;
  const head = document.querySelector('.cal-head');
  const hb = head ? head.getBoundingClientRect() : null;
  let headOver = 0;
  if (head) for (const el of head.querySelectorAll('*')) { const b = el.getBoundingClientRect(); if (b.width && b.right > innerWidth + 0.5) headOver = Math.max(headOver, b.right - innerWidth); }
  const fab = document.querySelector('.fab');
  const fb = fab && getComputedStyle(fab).display !== 'none' ? fab.getBoundingClientRect() : null;
  return { sw: de.scrollWidth, iw: innerWidth, ih: innerHeight, tab: tb && { top: tb.top, bottom: tb.bottom, left: tb.left, right: tb.right }, fab: fb && { top: fb.top, bottom: fb.bottom, left: fb.left, right: fb.right }, headRight: hb && hb.right, headOver };
});
// 文字がボタンや札の枠からはみ出している数（押せる範囲を広げた透明な部分は数えない）
const textOver = (page, sel) => page.$$eval(sel, (els) => els.filter((e) => {
  const b = e.getBoundingClientRect();
  if (!b.width) return false;
  const r = document.createRange(); r.selectNodeContents(e);
  const a = r.getBoundingClientRect();
  return a.width > 0 && (a.right > b.right + 1 || a.left < b.left - 1 || a.bottom > b.bottom + 1 || a.top < b.top - 1);
}).map((e) => (e.innerText || '').trim().slice(0, 20)));
const setView = async (page, lb) => {
  if (await page.isVisible('.view-btn')) { await page.click('.view-btn'); await page.waitForTimeout(250); await page.locator('.menu button', { hasText: new RegExp('^' + lb) }).first().click(); }
  else await page.click(`.cal-head .seg button:text-is("${lb}")`);
  await page.waitForTimeout(600);
};

// ---------- スマホ・タブレット ----------
for (const [tag, vp] of [['320', { width: 320, height: 568 }], ['375', { width: 375, height: 667 }], ['390', { width: 390, height: 844 }], ['430', { width: 430, height: 932 }], ['ipad', { width: 820, height: 1180 }]]) {
  console.log(`■ ${tag}px`);
  const { ctx, page } = await open(B, vp);
  let L = await layout(page);
  ok(L.sw <= L.iw, `${tag}：月のカレンダーで横にはみ出さない（${L.sw}/${L.iw}）`);
  ok(L.headOver === 0, `${tag}：見出しのボタン（月・週の切り替えなど）が画面内に収まる`);
  ok(L.tab && L.tab.bottom <= L.ih && L.tab.top < L.ih - 40, `${tag}：下のメニューが画面内に見えている`);
  const tc0 = await textOver(page, '.tabbar button');
  ok(tc0.length === 0, `${tag}：下のメニューの文字がはみ出さない${tc0.length ? '（' + tc0.join('・') + '）' : ''}`);
  ok(L.fab && L.fab.bottom <= L.ih && (L.fab.left >= L.tab.right - 1 || L.fab.bottom <= L.tab.top), `${tag}：＋ボタンが画面内で、下のメニューと重ならない`);
  if (tag === '320' || tag === '390') await page.screenshot({ path: `${OUT}/${tag}-month.png` });
  // 月のグリッドが下のメニューに隠れない
  // 高さが十分な画面では1画面に収まる。とても小さい画面（高さ600px未満）では、スクロールすれば最後の週まで見える
  const gridBottom = await page.evaluate((short) => { if (short) window.scrollTo(0, document.documentElement.scrollHeight); return document.querySelector('.month').getBoundingClientRect().bottom; }, vp.height < 600);
  ok(gridBottom <= L.tab.top + 1, `${tag}：月のカレンダーが下のメニューに隠れない${vp.height < 600 ? '（スクロールして）' : '（1画面に収まる）'}`);
  await page.evaluate(() => window.scrollTo(0, 0));
  // 表示の切り替え
  for (const [lb, cls, n] of [['週', '.wv', 7], ['3日', '.wv', 3], ['日', '.wv', 1], ['リスト', '.lv', 0]]) {
    await setView(page, lb);
    ok(await page.isVisible(cls), `${tag}：「${lb}」の表示に切り替わる`);
    if (n) {
      const cols = await page.$$eval('.wv-head .d', (els) => els.length);
      ok(cols === n, `${tag}：「${lb}」は${n}日分（${cols}）`);
      const r = await page.evaluate(() => { const b = document.querySelector('.wv-body').getBoundingClientRect(); const t = document.querySelector('.tabbar').getBoundingClientRect(); return { b: b.bottom, t: t.top }; });
      ok(r.b <= r.t + 1, `${tag}：「${lb}」の時間割が下のメニューに隠れない（${Math.round(r.b)}/${Math.round(r.t)}）`);
    }
    L = await layout(page);
    ok(L.sw <= L.iw && L.headOver === 0, `${tag}：「${lb}」でも横にはみ出さない`);
    if (lb === '週') {
      // 週表示：日付だけに今日・選択中の丸。気温には付けない
      const st = await page.evaluate(() => {
        const t = document.querySelector('.wv-head .d.today');
        const dn = t.querySelector('.dn'), temp = t.querySelector('.wkwx .t b');
        const cs = (e) => e ? getComputedStyle(e) : null;
        return { dnBg: cs(dn).backgroundColor, tBg: temp ? cs(temp).backgroundColor : 'none', tShadow: temp ? cs(temp).boxShadow : 'none', tW: temp ? temp.getBoundingClientRect().width : 0 };
      });
      ok(st.dnBg !== 'rgba(0, 0, 0, 0)', '週：今日の日付に丸がつく');
      ok((st.tBg === 'rgba(0, 0, 0, 0)' || st.tBg === 'none') && (st.tShadow === 'none'), `週：気温には日付の丸がつかない（${st.tBg} / ${st.tShadow}）`);
      if (tag === '320') await page.screenshot({ path: `${OUT}/320-week.png` });
    }
    if (lb === 'リスト' && tag === '390') await page.screenshot({ path: `${OUT}/390-list.png` });
  }
  // 再読み込みしても、最後に使った表示（リスト）を覚えている
  await page.reload(); await page.waitForSelector('.cal-head'); await page.waitForTimeout(800);
  ok(await page.isVisible('.lv'), `${tag}：再読み込みしても最後の表示（リスト）を覚えている`);
  await setView(page, '月');
  // 予定を追加するボタンは＋ボタン1つ（日のパネルに重複しない）
  await page.locator('.dcell[aria-label^="12月20日"]').click({ position: { x: 14, y: 12 } });
  await page.waitForTimeout(500);
  const adds = await page.$$eval('.day-panel button', (els) => els.filter((b) => /^(予定を追加|＋?\s*予定|追加)$/.test((b.innerText || '').trim())).length);
  ok(adds === 0, `${tag}：日のパネルに「＋予定」の重複ボタンがない（＋ボタンだけ）`);
  // ほかのタブ
  for (const lb of ['予定', 'シフト', '共有']) {
    await page.click(`.tabbar button:has-text("${lb}")`); await page.waitForTimeout(700);
    L = await layout(page);
    ok(L.sw <= L.iw, `${tag}：「${lb}」タブで横にはみ出さない（${L.sw}/${L.iw}）`);
    // いちばん下までスクロールしても、最後のボタンが下のメニューの上に出る
    const hidden = await page.evaluate(async () => {
      window.scrollTo(0, document.documentElement.scrollHeight); await new Promise((r) => setTimeout(r, 200));
      const t = document.querySelector('.tabbar').getBoundingClientRect();
      const pal = document.querySelector('.palette');
      const pb = pal ? pal.getBoundingClientRect() : null;
      const btns = [...document.querySelectorAll('.main button, .main a')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.height && (!pal || !pal.contains(b)); });
      const last = btns.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
      const lb = last ? last.getBoundingClientRect().bottom : 0;
      return { lastHidden: lb > t.top + 1, palOver: pb ? pb.bottom > t.top + 1 : false };
    });
    ok(!hidden.lastHidden, `${tag}：「${lb}」タブの最後のボタンが下のメニューに隠れない`);
    ok(!hidden.palOver, `${tag}：「${lb}」タブのシフト入力のボタンが下のメニューと重ならない`);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.click('.tabbar button:has-text("カレンダー")'); await page.waitForTimeout(400);
  await ctx.close();
}

// ---------- パソコン ----------
for (const [tag, vp] of [['pc1280', { width: 1280, height: 800 }], ['pc1440', { width: 1440, height: 900 }]]) {
  console.log(`■ ${tag}`);
  const { ctx, page } = await open(B, vp);
  await page.waitForSelector('.day-panel .quick .lb', { timeout: 15000 }).catch(() => {});
  const L = await layout(page);
  ok(L.sw <= L.iw, `${tag}：横にはみ出さない（${L.sw}/${L.iw}）`);
  const lbl = await page.evaluate(() => { const e = document.querySelector('.day-panel .quick .lb'); if (!e) return null; const b = e.getBoundingClientRect(); const p = document.querySelector('.day-panel').getBoundingClientRect(); return { left: b.left, pl: p.left, text: e.textContent }; });
  ok(lbl && lbl.left >= lbl.pl - 0.5 && lbl.text === 'シフト', `${tag}：右の日のパネルで「シフト」の見出しが切れない`);
  const adds = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.height && /予定を追加/.test((b.innerText || '') + (b.getAttribute('aria-label') || '')); }).length);
  ok(adds === 1, `${tag}：「予定を追加」ボタンは左の1つだけ（${adds}）`);
  const sb = await page.$$eval('.side, .main, .day-panel', (els) => els.map((e) => e.scrollWidth - e.clientWidth));
  ok(sb.every((x) => x <= 1), `${tag}：左の列・中央・右のパネルに横スクロールが出ない`);
  for (const lb of ['週', '3日', '日', 'リスト', '月']) {
    await setView(page, lb);
    const L2 = await layout(page);
    ok(L2.sw <= L2.iw, `${tag}：「${lb}」で横にはみ出さない`);
  }
  if (tag === 'pc1280') await page.screenshot({ path: `${OUT}/pc1280.png` });
  await ctx.close();
}

// ---------- 英語の端末 ----------
console.log('■ 英語の端末（en-US）');
{
  const { ctx, page } = await open(B, { width: 390, height: 844 }, 'en-US');
  await page.click('.fab'); await page.waitForTimeout(700);
  const fields = await page.$$eval('.sheet .dt-field', (els) => els.map((e) => e.textContent.trim()));
  ok(fields.length >= 4 && /^\d{1,2}月\d{1,2}日（[日月火水木金土]）$/.test(fields[0]), `日付は日本語で表示：${fields[0]}`);
  ok(fields.slice(2).every((t) => /^\d{1,2}:\d{2}$/.test(t)), `時刻は24時間表記：${fields.slice(2).join(' / ')}`);
  // 時刻を夜にしても AM/PM にならない
  await page.locator('.sheet input[type=time]').first().fill('19:30');
  await page.waitForTimeout(200);
  const t1 = await page.$eval('.sheet .dt-field:has(input[type=time])', (e) => e.textContent.trim());
  ok(t1 === '19:30', `夜の時刻も24時間表記：${t1}`);
  const txt = await page.textContent('body');
  ok(!/\b(AM|PM|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/.test(txt), '画面に英語の日付・曜日・午前午後が出ない');
  await page.screenshot({ path: `${OUT}/en-sheet.png` });
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  for (const lb of ['週', 'リスト']) {
    await setView(page, lb);
    const t = await page.textContent('.main');
    ok(!/\b(AM|PM|Mon|Tue|Wed|Thu|Fri|Sat|Sun|Dec|Jan)\b/.test(t), `英語の端末でも「${lb}」は日本語表記`);
  }
  await ctx.close();
}

// ---------- 文字の大きさ「特大」 ----------
// 文字を大きくしても、横にはみ出さず、下のメニューに中身が隠れず、文字が切れない
await B.put('/api/settings', { settings: { prefs: { weather: true, textSize: 'xl' } } });
for (const [tag, vp] of [['xl-320', { width: 320, height: 568 }], ['xl-375', { width: 375, height: 667 }], ['xl-390', { width: 390, height: 844 }], ['xl-pc', { width: 1280, height: 800 }]]) {
  console.log(`■ 特大 ${tag}`);
  const { ctx, page } = await open(B, vp);
  ok(await page.evaluate(() => document.documentElement.classList.contains('xl')), `${tag}：特大の文字になっている`);
  let L = await layout(page);
  ok(L.sw <= L.iw && L.headOver === 0, `${tag}：月のカレンダーで横にはみ出さない（${L.sw}/${L.iw}）`);
  if (L.tab) {
    ok(L.tab.bottom <= L.ih && L.tab.top < L.ih - 40, `${tag}：下のメニューが画面内に見えている`);
    const gb = await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return document.querySelector('.month').getBoundingClientRect().bottom; });
    ok(gb <= L.tab.top + 1, `${tag}：月のカレンダーが下のメニューに隠れない（スクロールして）`);
    await page.evaluate(() => window.scrollTo(0, 0));
    // 下のメニューの文字が切れない
    const tabClip = await textOver(page, '.tabbar button');
    ok(tabClip.length === 0, `${tag}：下のメニューの文字が切れない${tabClip.length ? '（' + tabClip.join('・') + '）' : ''}`);
  }
  if (tag === 'xl-375') await page.screenshot({ path: `${OUT}/xl-375-month.png` });
  // 月の日付セルの中で、日付の数字が切れない
  const dnClip = await page.$$eval('.dcell .dn', (els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
  ok(dnClip === 0, `${tag}：日付の数字が切れない`);
  for (const lb of ['週', 'リスト', '月']) {
    await setView(page, lb);
    L = await layout(page);
    ok(L.sw <= L.iw && L.headOver === 0, `${tag}：「${lb}」でも横にはみ出さない`);
    if (lb === '週' && L.tab) {
      const r = await page.evaluate(() => { const b = document.querySelector('.wv-body').getBoundingClientRect(); const t = document.querySelector('.tabbar').getBoundingClientRect(); return { b: b.bottom, t: t.top }; });
      ok(r.b <= r.t + 1, `${tag}：「週」の時間割が下のメニューに隠れない`);
    }
  }
  // 予定の入力画面
  await page.click(L.tab ? '.fab' : '.side button:has-text("予定を追加")'); await page.waitForTimeout(700);
  const over = await page.evaluate(() => { const s = document.querySelector('.sheet'); return s.scrollWidth - s.clientWidth; });
  const sClip = await textOver(page, '.sheet .tag, .sheet .btn, .sheet .chip');
  ok(over <= 1, `${tag}：予定の入力画面が横にはみ出さない（${over}）`);
  ok(sClip.length === 0, `${tag}：入力画面のボタンの文字が切れない${sClip.length ? '（' + sClip.join('・') + '）' : ''}`);
  if (tag === 'xl-375') await page.screenshot({ path: `${OUT}/xl-375-sheet.png` });
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  if (L.tab) {
    for (const lb of ['予定', 'シフト', '共有']) {
      await page.click(`.tabbar button:has-text("${lb}")`); await page.waitForTimeout(700);
      L = await layout(page);
      ok(L.sw <= L.iw, `${tag}：「${lb}」タブで横にはみ出さない（${L.sw}/${L.iw}）`);
      const clip = await textOver(page, '.main .tag, .main .btn, .main .chip');
      ok(clip.length === 0, `${tag}：「${lb}」タブでボタンや札の文字が切れない${clip.length ? '（' + clip.join('・') + '）' : ''}`);
      if (lb === 'シフト' && tag === 'xl-375') await page.screenshot({ path: `${OUT}/xl-375-shift.png` });
    }
  }
  await ctx.close();
}
await B.put('/api/settings', { settings: { prefs: { weather: true } } });

await browser.close();
await A.post('/api/account/delete', { password: pwA });
await B.post('/api/account/delete', { password: pwB });
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
