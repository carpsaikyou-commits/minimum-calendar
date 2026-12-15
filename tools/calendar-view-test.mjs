// 月のカレンダー（1画面に1か月・塗りつぶしの帯・上部の天気）と、共有されたシフトの呼び方（見る人ごと）を確かめる
// 架空のアカウントと架空の予定だけを使い、最後にアカウントを削除する
// node tools/calendar-view-test.mjs <base> [outdir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/calendar-view';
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
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client();
const pwA = 'calview-pass-a', pwB = 'calview-pass-b';
await A.post('/api/register', { email: `calview-a-${rnd}@example.com`, password: pwA, name: 'はるか' });
await B.post('/api/register', { email: `calview-b-${rnd}@example.com`, password: pwB, name: 'そうた' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'editor' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });

// はるか：記号で呼ぶシフト（A番・C番）。そうた：共有されたシフトを「早番」「遅番」と呼ぶ
const T = (id, short, name, start, end, color, extra = {}) => ({ id, short, name, start, end, allDay: false, isOff: false, color, loc: '', brk: 60, notify: [], share: { vis: 'private', groups: [], busyGroups: [] }, ...extra });
const TPL = [T('ta', 'A', 'A番', '09:00', '18:20', 'yellow'), T('tc', 'C', 'C番', '11:00', '20:20', 'blue'), T('to', '●', '希望休', '', '', 'gray', { allDay: true, isOff: true, brk: 0 })];
await A.put('/api/settings', { settings: { templates: TPL, legacyChecked: true, onboarded: true, prefs: { weather: false } } });
await B.put('/api/settings', { settings: { legacyChecked: true, onboarded: true, prefs: { weather: true } } });
const d = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const shiftEv = (t, date) => ({ id: `s${rnd}${Math.random().toString(36).slice(2, 9)}`, kind: 'shift', title: t.name, date, endDate: date, allDay: !!t.allDay, start: t.allDay ? '' : t.start, end: t.allDay ? '' : t.end, cat: t.isOff ? 'holiday' : 'work', loc: '', memo: '', vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: { tpl: t.id, short: t.short, color: t.color, isOff: !!t.isOff, ...(t.allDay ? {} : { brk: 60 }) }, src: 'shift' });
const pat = { 14: 'A', 15: 'C', 16: '●', 17: 'A' };
await A.post('/api/events/batch', { ops: Object.entries(pat).map(([n, k]) => ({ op: 'upsert', event: shiftEv(TPL.find((t) => t.short === k), d(n)) })) });
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'full', from: '2026-12-01', auto: true });
const ev = (o) => ({ id: `e${rnd}${Math.random().toString(36).slice(2, 9)}`, kind: 'event', allDay: false, cat: 'work', loc: '', memo: '', rrule: null, exdates: [], vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: {}, src: 'app', ...o, endDate: o.endDate || o.date });
await B.post('/api/events/batch', { ops: [
  ev({ title: '会議テスト', date: d(15), start: '10:00', end: '11:00', cat: 'work' }),
  ev({ title: '旅行テスト', date: d(26), endDate: d(28), allDay: true, start: '', end: '', cat: 'travel' }),
  ev({ kind: 'anniv', title: '記念日テスト', date: '2024-12-20', endDate: '2024-12-20', allDay: true, start: '', end: '', cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, meta: { annivType: 'dating' } }),
].map((event) => ({ op: 'upsert', event })) });

// ---------- API：呼び方の設定は整えて保存される ----------
let r = await B.put('/api/settings', { settings: { shiftNames: { [aId]: { A: '早番', C: ' 遅番 ', X: '', Y: 'あ'.repeat(40) }, 'bad id!': { A: 'x' }, [bId]: 'oops' } } });
const sn = r.data && r.data.settings ? r.data.settings.shiftNames : (await B.get('/api/sync?since=0')).data.settings.shiftNames;
ok(sn && sn[aId] && sn[aId].A === '早番' && sn[aId].C === '遅番', '呼び方を保存（前後の空白は取り除く）');
ok(sn && !('X' in sn[aId]) && sn[aId].Y.length === 20, '空の呼び方は保存せず、長い呼び方は20文字まで');
ok(sn && !sn['bad id!'] && !sn[bId], 'おかしな形のデータは保存しない');
const aSettings = (await A.get('/api/sync?since=0')).data.settings;
ok(!aSettings.shiftNames || !aSettings.shiftNames[aId], '相手（はるか）の設定は変わらない');
const aShifts = (await A.get('/api/sync?since=0')).data.events.filter((e) => e.kind === 'shift');
ok(aShifts.some((e) => e.title === 'A番') && !aShifts.some((e) => e.title === '早番'), '相手のシフトのデータは「A番」のまま（複製しない）');

// 購読用 .ics：自分の呼び方で書き出す（共有された予定も含める設定のとき）
await B.put('/api/settings', { settings: { prefs: { weather: true, feedIncludeShared: true } } });
const feed = (await B.post('/api/feed')).data;
const ics = await (await fetch(feed.url.replace(/^https?:\/\/[^/]+/, BASE))).text();
ok(ics.includes('SUMMARY:早番') && !ics.includes('SUMMARY:A番'), '購読用カレンダーにも自分の呼び方（早番）で出る');
await B.del('/api/feed');

// ---------- 画面 ----------
const NOW = new Date('2026-12-14T08:20:00+09:00').getTime();
const browser = await chromium.launch();
const settingsPuts = [];
async function open(cl, vp) {
  const ctx = await browser.newContext({ viewport: vp, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: vp.width < 700, hasTouch: vp.width < 700 });
  const [ck, cv] = cl.cookie().split('=');
  await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
  await ctx.addInitScript(([now]) => {
    for (const k of ['mc2_onboarded', 'mc2_first_shift', 'mc2_first_saved', 'mc2_ai_consent', 'mc2_first_ai']) localStorage.setItem(k, '1');
    localStorage.setItem('mc2_wx', JSON.stringify({ region: { mode: 'manual', name: 'テスト区', pref: '東京都', lat: 35.7, lon: 139.7, at: now }, cells: {} }));
  }, [NOW]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.url().includes('/api/settings') && r.request().method() === 'PUT') settingsPuts.push(r.status()); });
  await page.clock.setFixedTime(new Date(NOW));
  // 架空の予報（12/14〜12/23）
  await page.route('**/api/weather?**', async (rt) => {
    await new Promise((r) => setTimeout(r, 700)); // 予報が遅れて届く場合も確かめる
    const daily = Array.from({ length: 10 }, (_, i) => ({ d: d(14 + i), code: i === 5 ? 61 : 1, max: 10 + i, min: 2 + (i % 3), pop: i === 5 ? 80 : 10 }));
    const n = 240; const arr = (v) => Array.from({ length: n }, () => v);
    rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ current: { t: '2026-12-14T08:15', temp: 6, code: 1, day: 1 }, daily, hourly: { start: '2026-12-14T00:00', temp: arr(8), code: arr(1), pop: arr(10), wind: arr(2) }, fetchedAt: NOW - 60000, stale: false, lat: 35.7, lon: 139.7 }) });
  });
  await page.goto(BASE + '/?d=2026-12-14');
  await page.waitForSelector('.cal-head');
  await page.evaluate(() => document.fonts.ready.then(() => 0)); // 文字（Webフォント）の読み込み後の表示で確かめる
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}
const box = (page, sel) => page.locator(sel).first().boundingBox();

{
  const { page, errors } = await open(B, { width: 390, height: 844 });
  // 共有された予定まで読み込み終わってから確かめる
  await page.waitForSelector('.member-chips'); await page.waitForSelector('.orow'); await page.waitForTimeout(800);
  // 1画面に1か月
  const grid = await box(page, '.month-wrap');
  const tab = await box(page, '.tabbar');
  ok(grid && tab && grid.y + grid.height <= tab.y + 1, `月のカレンダーが下のメニューに隠れない（下端 ${Math.round(grid.y + grid.height)} / メニュー ${Math.round(tab.y)}）`);
  ok(grid && grid.height >= 844 * 0.5, `月のカレンダーが画面の半分以上を使う（高さ ${Math.round(grid.height)}px）`);
  // 同じ週のマスは同じ高さ（予定の多い週だけ高くなることがある）
  const rows = await page.$$eval('.wrow', (els) => els.map((e) => [...e.querySelectorAll('.dcell')].map((c) => Math.round(c.getBoundingClientRect().height))));
  ok(rows.length >= 5 && rows.every((r) => new Set(r).size === 1), `同じ週のマスの高さがそろっている（${rows.map((r) => r[0]).join(',')}）`);
  // 上部の天気
  ok(await page.isVisible('.wx-strip .wx-row'), 'カレンダーの上に天気を表示');
  const strip = await page.textContent('.wx-strip .wx-row');
  ok(strip.includes('今日') && strip.includes('10°') && strip.includes('%'), `今日の天気・気温・降水確率（${strip.trim()}）`);
  ok((await page.locator('.wx-strip').evaluate((e) => e.getBoundingClientRect().top)) < grid.y, '天気はカレンダーの上');
  // 共有されたシフトは自分の呼び方で表示
  // 相手のシフトは人ごとの行に（頭文字＋略した名前）。相手の予定は別の帯。自分の予定は帯で
  const orows = await page.$$eval('.orow', (els) => els.map((e) => e.textContent));
  const bars = await page.$$eval('.bar', (els) => els.map((e) => e.textContent));
  ok(orows.some((t) => t === 'は早') && orows.some((t) => t === 'は遅'), `相手の「A番」「C番」を自分の画面では頭文字つきで「早」「遅」と小さく表示（${orows.slice(0, 4).join(' / ')}）`);
  ok(!orows.some((t) => t.includes('A')) && !bars.some((t) => t.includes('A番') || t.includes('早番')), '相手のシフトは帯にせず、「A番」とも出ない');
  ok(orows.some((t) => t.includes('希休')), '呼び方を決めていない記号は、相手の名前を略して表示（希望休→希休）');
  const ofs = await page.locator('.orow .ochip').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  ok(ofs >= 10 && ofs <= 12, `相手のシフトは控えめで、小さすぎない文字（${ofs}px）`);
  // 帯は塗りつぶしで、文字がはっきり読める
  const st = await page.locator('.bar:has-text("会議テスト")').first().evaluate((e) => { const c = getComputedStyle(e); return { bg: c.backgroundColor, fg: c.color, fs: parseFloat(c.fontSize) }; });
  const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return (r * 299 + g * 587 + b * 114) / 1000; };
  ok(st.bg !== 'rgba(0, 0, 0, 0)' && lum(st.bg) > 200 && lum(st.fg) < 80 && st.fs >= 11, `自分の予定は淡い色の帯に濃い文字（${st.bg} / 文字 ${st.fg} ${st.fs}px）`);
  const trip = await page.$$('.bar:has-text("旅行テスト")');
  ok(trip.length >= 1, '日付をまたぐ旅行は帯でつながる');
  ok(await page.isVisible('.bar.hol:has-text("元日")'), '祝日（元日）を表示');
  ok(await page.isVisible('.bar:has-text("記念日テスト")'), '記念日を帯で表示');
  await page.screenshot({ path: `${OUT}/01-month.png` });

  // 日をタップ：カレンダーを縮めて、その日の予定を下に出す
  await page.click('.dcell[aria-label^="12月15日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(500);
  ok(await page.$('.cal-layout.open'), '日をタップすると、その日の予定を下に表示');
  const dp = await box(page, '.day-panel');
  ok(dp && dp.y < 844 - 120, `その日の予定が画面の中に見える（${Math.round(dp.y)}px）`);
  ok((await page.textContent('.wx-strip .wx-row')).includes('明日'), '上の天気も選んだ日（明日）に変わる');
  ok((await page.textContent('.day-panel')).includes('遅番'), '日の予定でも自分の呼び方（遅番）');
  await page.screenshot({ path: `${OUT}/02-day.png` });
  await page.click('.dcell[aria-label^="12月15日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(500);
  ok(!(await page.$('.cal-layout.open')), 'もう一度タップすると、1か月の表示に戻る');
  await page.click('.dcell[aria-label^="12月17日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(400);
  await page.click('.dp-close');
  await page.waitForTimeout(400);
  ok(!(await page.$('.cal-layout.open')), '×ボタンでも戻る');
  // 予報のない日は今日の天気（「今日」と明記）
  await page.click('.dcell[aria-label^="12月30日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(400);
  ok((await page.textContent('.wx-strip .wx-row')).includes('今日'), '予報のない日は、今日の天気を「今日」と明記して表示');

  // 詳細から呼び方を変える → 自分の画面だけ変わる
  await page.click('.dcell[aria-label^="12月17日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(400);
  await page.click('.day-panel .ev:has-text("早番")');
  await page.waitForSelector('.sheet >> text=自分の画面での呼び方');
  ok((await page.textContent('.sheet')).includes('「A番」と表示されます'), '詳細に、相手の画面での呼び方（A番）を表示');
  await page.screenshot({ path: `${OUT}/05-name.png` });
  await page.click('.sheet .link-btn:has-text("変更")');
  await page.fill('.sheet input[aria-label="自分の画面での呼び方"]', '朝番');
  await page.click('.sheet button:has-text("保存")');
  await page.waitForTimeout(800);
  ok((await page.textContent('.sheet')).includes('朝番'), '呼び方を変更できる');
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  const rows2 = await page.$$eval('.orow', (els) => els.map((e) => e.textContent));
  ok(rows2.some((t) => t === 'は朝') && !rows2.some((t) => t === 'は早'), `カレンダーの表示も「朝」（朝番）に変わる（${rows2.slice(0, 3).join(' / ')}）`);
  // サーバーに届くまで待つ（通信が遅い環境では数秒かかる）
  let srv = null;
  for (let i = 0; i < 16; i++) {
    srv = (await B.get('/api/sync?since=0')).data.settings.shiftNames;
    if (srv && srv[aId] && srv[aId].A === '朝番') break;
    await page.waitForTimeout(500);
  }
  ok(srv && srv[aId] && srv[aId].A === '朝番', `サーバーにも保存 ${srv && srv[aId] ? '' : JSON.stringify(srv)} ${settingsPuts.join(',')}`);
  const aEv = (await A.get('/api/sync?since=0')).data.events.filter((e) => e.kind === 'shift' && e.title === 'A番');
  ok(aEv.length === 2, '相手のシフトはそのまま（A番）');
  // 元に戻す
  await page.click('.dcell[aria-label^="12月17日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(400);
  await page.click('.day-panel .ev:has-text("朝番")');
  await page.waitForSelector('.sheet >> text=同じ呼び方に戻す');
  await page.click('.sheet .link-btn:has-text("同じ呼び方に戻す")');
  await page.waitForTimeout(600);
  ok((await page.locator('.sheet .rowi:has-text("自分の画面での呼び方") .ttl').textContent()).includes('A番'), '相手と同じ呼び方（A番）に戻せる');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  ok(errors.length === 0, `画面のエラーなし ${errors.join(' / ')}`);
}

{
  // はるか（本人）：自分のシフトは記号（A）、日の予定では「A番」
  const { page, errors } = await open(A, { width: 390, height: 844 });
  await page.waitForSelector('.dcell .schip', { timeout: 20000 }).catch(() => {}); // 受信の完了を待つ（遠い場所からの確認は時間がかかる）
  await page.waitForTimeout(500);
  const chips = await page.$$eval('.dcell .schip', (els) => els.map((e) => e.textContent));
  ok(chips.includes('A') && chips.includes('C'), `本人のカレンダーには記号（${chips.join('')}）`);
  await page.click('.dcell[aria-label^="12月14日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(400);
  const t = await page.textContent('.day-panel');
  ok(t.includes('A番') && !t.includes('早番') && !t.includes('朝番'), '本人の画面では「A番」のまま（相手の呼び方は出ない）');
  ok(!(await page.$('.wx-strip')), '天気をオフにしている人には天気を出さない');
  ok(errors.length === 0, `画面のエラーなし ${errors.join(' / ')}`);
}

{
  // 小さい画面（iPhone SE）とパソコン
  const { page } = await open(B, { width: 375, height: 667 });
  await page.waitForSelector('.orow', { timeout: 20000 }).catch(() => {}); await page.waitForTimeout(500);
  const grid = await box(page, '.month-wrap');
  const tab = await box(page, '.tabbar');
  ok(grid.y + grid.height <= tab.y + 1, '小さい画面でも月のカレンダーがメニューに隠れない');
  await page.screenshot({ path: `${OUT}/03-se.png` });
  const { page: pc } = await open(B, { width: 1280, height: 800 });
  await pc.waitForSelector('.bar .tm', { timeout: 20000 }).catch(() => {}); await pc.waitForTimeout(300);
  ok(await pc.isVisible('.day-panel') && await pc.isVisible('.wx-strip'), 'パソコン：右に日の予定、上に天気');
  const tm = await pc.$$eval('.bar .tm', (els) => els.map((e) => e.textContent));
  ok(tm.includes('10:00'), 'パソコンでは時刻も表示');
  await pc.screenshot({ path: `${OUT}/04-pc.png` });
}
await browser.close();
await A.post('/api/account/delete', { password: pwA });
await B.post('/api/account/delete', { password: pwB });
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
