// シフト入力（総合アップデート③）のテスト
// ・シフトを入れるボタンが横スクロールせずに折り返して並ぶ（シフト画面・カレンダーの日のパネル）
// ・お気に入り（★）のシフトが先頭に並ぶ
// ・日ごとの状態：未入力（点線の枠）・休み・未確定・確定済み（鍵）を、形と読み上げでも区別する
// ・まとめて入れるとき、すでに別のシフトがある日は勝手に置き換えない（空いている日だけ／置き換える／やめる）
// ・先月のシフトをこの月にコピー（すでにある日は上書きしない）
// 架空のアカウントと架空のシフトだけを使い、最後にアカウントを削除する
// node tools/shift-input-test.mjs <base> [outdir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/shift-input-test';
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
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client();
const pw = 'shift-input-pass';
await A.post('/api/register', { email: `shift-input-${rnd}@example.com`, password: pw, name: 'さくら' });

const T = (id, short, name, start, end, color, extra = {}) => ({ id, short, name, start, end, allDay: false, isOff: false, color, loc: '', brk: 60, notify: [], noShare: false, share: { vis: 'private', groups: [], busyGroups: [] }, ...extra });
const OFF = { allDay: true, isOff: true, brk: 0, start: '', end: '' };
// ボタンが多い人（9種類）でも横スクロールしないこと
const TPL = [
  T('ta', 'A', '早番', '09:00', '18:20', 'yellow'), T('tb', 'B', '中番', '10:30', '19:50', 'green'), T('tc', 'C', '遅番', '11:00', '20:20', 'blue'),
  T('th', 'H', 'Hシフト', '10:00', '19:20', 'purple'), T('tn', '夜', '夜勤（駅前店の長い名前）', '22:00', '07:00', 'teal'), T('tm', 'M', 'ミーティング', '13:00', '15:00', 'orange'),
  T('tk', '研', '研修', '09:00', '17:00', 'lightgreen'), T('tq', '休', '休日', '', '', 'gray', OFF), T('ty', '有', '有給', '', '', 'pink', OFF),
];
await A.put('/api/settings', { settings: { templates: TPL, legacyChecked: true, onboarded: true } });
const d = (m, n) => `2026-${String(m).padStart(2, '0')}-${String(n).padStart(2, '0')}`;
const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
const shiftEv = (t, date) => ({ id: sid(), kind: 'shift', title: t.name, date, endDate: date, allDay: !!t.allDay, start: t.allDay ? '' : t.start, end: t.allDay ? '' : t.end, cat: t.isOff ? 'holiday' : 'work', loc: '', memo: '', rrule: null, exdates: [], vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [], meta: { tpl: t.id, short: t.short, color: t.color, isOff: !!t.isOff }, src: 'shift' });
const tp = (s) => TPL.find((t) => t.short === s);
// 12月：1〜3日に A・休・C。11月：2〜4日（月火水）に A・B・休
await A.post('/api/events/batch', { ops: [
  shiftEv(tp('A'), d(12, 1)), shiftEv(tp('休'), d(12, 2)), shiftEv(tp('C'), d(12, 3)),
  shiftEv(tp('A'), d(11, 2)), shiftEv(tp('B'), d(11, 3)), shiftEv(tp('休'), d(11, 4)),
].map((event) => ({ op: 'upsert', event })) });
// 12月1〜10日を「確定」に
await A.put('/api/settings', { settings: { shiftFixed: [{ from: d(12, 1), to: d(12, 10) }] } });
const mine = async () => (await A.get('/api/sync')).data.events.filter((e) => e.kind === 'shift' && !e.deleted);

const NOW = new Date('2026-12-14T08:20:00+09:00').getTime();
const browser = await chromium.launch();
async function open(vp, path = '/') {
  const mobile = vp.width < 700;
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: mobile, hasTouch: mobile });
  const [ck, cv] = A.cookie().split('=');
  await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
  await ctx.addInitScript(() => { for (const k of ['mc2_onboarded', 'mc2_first_shift', 'mc2_first_saved', 'mc2_ai_consent', 'mc2_first_ai']) localStorage.setItem(k, '1'); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { fail++; console.log('FAIL pageerror', e.message); });
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/weather?**', (r) => r.fulfill({ status: 503, body: '{}' }));
  await page.goto(BASE + path);
  await page.waitForSelector('.tabbar, .side', { timeout: 20000 });
  await page.waitForTimeout(600);
  return { ctx, page };
}
const top = (page) => page.locator('.sheet').last();
const toShift = async (page) => { await page.click('.tabbar button:has-text("シフト"), .side button:has-text("シフト")'); await page.waitForSelector('.shift-grid'); await page.waitForTimeout(500); };
const sday = (page, n) => page.locator(`.sday:not(.out):has(.n:text-is("${n}"))`);

// ---------- 1. ボタンは折り返して並ぶ（横スクロールしない） ----------
for (const [tag, vp] of [['320', { width: 320, height: 568 }], ['375', { width: 375, height: 667 }], ['pc', { width: 1280, height: 800 }]]) {
  console.log(`■ ${tag}：シフトを入れるボタン`);
  const { ctx, page } = await open(vp);
  await toShift(page);
  const g = await page.evaluate(() => {
    const grid = document.querySelector('.palette .tgrid');
    const pal = document.querySelector('.palette').getBoundingClientRect();
    const btns = [...grid.querySelectorAll('.tchip')];
    const tab = document.querySelector('.tabbar');
    const tb = tab && getComputedStyle(tab).display !== 'none' ? tab.getBoundingClientRect() : null;
    return { sw: grid.scrollWidth, cw: grid.clientWidth, n: btns.length, inside: btns.every((b) => { const r = b.getBoundingClientRect(); return r.left >= pal.left - 0.5 && r.right <= pal.right + 0.5; }),
      tall: btns.every((b) => b.getBoundingClientRect().height >= 44), palBottom: pal.bottom, tabTop: tb ? tb.top : null, pageSw: document.documentElement.scrollWidth, iw: innerWidth };
  });
  ok(g.n === TPL.length + 1, `${tag}：9種類のシフトと「消す」がすべて並ぶ（${g.n}）`);
  ok(g.sw <= g.cw + 1 && g.inside, `${tag}：横スクロールせず、枠の中で折り返す（${g.sw}/${g.cw}）`);
  ok(g.tall, `${tag}：ボタンの高さは44px以上`);
  ok(g.tabTop === null || g.palBottom <= g.tabTop + 1, `${tag}：下のメニューと重ならない`);
  ok(g.pageSw <= g.iw, `${tag}：画面が横にはみ出さない`);
  if (tag === '375') await page.screenshot({ path: `${OUT}/375-shift.png` });
  await ctx.close();
}

// ---------- 2. 日ごとの状態 ----------
console.log('■ 未入力・休み・未確定・確定済みの区別');
{
  const { ctx, page } = await open({ width: 390, height: 844 });
  await toShift(page);
  const st = await page.evaluate(() => {
    const cell = (n) => [...document.querySelectorAll('.sday:not(.out)')].find((e) => e.querySelector('.n').textContent === String(n));
    const info = (n) => { const c = cell(n); return { label: c.getAttribute('aria-label'), none: !!c.querySelector('.sc-none'), lock: !!c.querySelector('.fx-i'), sc: !!c.querySelector('.sc') }; };
    return { d1: info(1), d2: info(2), d5: info(5), d20: info(20), legend: (document.querySelector('.sday-legend') || {}).textContent || '' };
  });
  ok(st.d1.sc && st.d1.lock && /確定済み/.test(st.d1.label), `確定した日のシフトに鍵の印・読み上げ「確定済み」（${st.d1.label}）`);
  ok(/休み/.test(st.d2.label), `休みの日は読み上げに「休み」（${st.d2.label}）`);
  ok(st.d5.none && st.d5.lock && /未入力/.test(st.d5.label), `未入力の日は点線の枠と「未入力」（${st.d5.label}）`);
  ok(st.d20.none && !st.d20.lock, '確定していない未入力の日に鍵はつかない');
  ok(/未入力/.test(st.legend) && /確定済み/.test(st.legend) && /未確定/.test(st.legend), `凡例が出る（${st.legend}）`);
  // 未確定のシフト：1日ずつで 20日に A
  await sday(page, 20).click();
  await page.click('.palette .tchip:has(.s:text-is("A"))');
  await page.waitForTimeout(600);
  const l20 = await sday(page, 20).getAttribute('aria-label');
  ok(/早番・未確定/.test(l20), `確定していない日のシフトは「未確定」（${l20}）`);
  ok((await sday(page, 21).getAttribute('aria-pressed')) === 'true', '入れたあとは次の日（21日）に進む');
  await page.screenshot({ path: `${OUT}/states.png` });

  // ---------- 3. お気に入り ----------
  console.log('■ お気に入り（★）');
  await page.click('.rowi.tpl-row:has-text("研修")');
  await page.waitForTimeout(500);
  await top(page).locator('.fav-row .switch').click();
  await top(page).locator('.sheet-f .btn.primary').click();
  await page.waitForTimeout(1500);
  const firstBtn = await page.$eval('.palette .tgrid .tchip', (b) => ({ text: b.textContent, star: !!b.querySelector('.fav-i'), label: b.getAttribute('aria-label') }));
  ok(/研修/.test(firstBtn.text) && firstBtn.star, `★をつけた「研修」が先頭に並ぶ（${firstBtn.text}）`);
  ok(/お気に入り/.test(firstBtn.label), 'お気に入りは読み上げでもわかる');
  const tplK = (((await A.get('/api/sync?since=0')).data.settings || {}).templates || []).find((t) => t.id === 'tk');
  ok(tplK && tplK.fav === true, 'お気に入りはサーバーに保存される');
  // 並び替え画面の★でも外せる
  await page.click('.sec button:has-text("並び替え")');
  await page.waitForTimeout(300);
  await page.click('.fav-btn[aria-label="研修をお気に入りにする"]');
  await page.waitForTimeout(800);
  const first2 = await page.$eval('.palette .tgrid .tchip', (b) => b.textContent);
  ok(/早番/.test(first2), `★を外すと、元の順番に戻る（${first2}）`);
  await page.click('.sec button:has-text("完了")');

  // ---------- 4. まとめて入れるときは勝手に置き換えない ----------
  console.log('■ まとめて入れるとき、すでにある日を置き換えない');
  await page.click('.shift-card .seg button:has-text("まとめて")');
  for (const n of [3, 4, 22]) await sday(page, n).click();   // 3日は「遅番」（確定）、4日・22日は空き
  await page.click('.palette .tchip:has(.s:text-is("H"))');
  await page.waitForTimeout(500);
  // 確定した期間の確認 → 変更する
  if (await top(page).locator('button:has-text("変更する")').isVisible().catch(() => false)) { await top(page).locator('button:has-text("変更する")').click(); await page.waitForTimeout(500); }
  const dlg = await top(page).textContent();
  ok(/すでにシフトがある日があります/.test(dlg) && /遅番/.test(dlg), '別のシフトがある日を知らせる');
  await page.screenshot({ path: `${OUT}/overwrite.png` });
  await top(page).locator('button:has-text("空いている2日だけ登録")').click();
  await page.waitForTimeout(1500);
  let ss = await mine();
  const on = (date) => ss.find((e) => e.date === date);
  ok(on(d(12, 3)).title === '遅番', '「空いている日だけ」：すでにある遅番はそのまま');
  ok(on(d(12, 4)).title === 'Hシフト' && on(d(12, 22)).title === 'Hシフト', '「空いている日だけ」：空いている日に H が入る');
  // やめる → 何も変わらない
  for (const n of [3, 23]) await sday(page, n).click();
  await page.click('.palette .tchip:has(.s:text-is("M"))');
  await page.waitForTimeout(500);
  if (await top(page).locator('button:has-text("変更する")').isVisible().catch(() => false)) { await top(page).locator('button:has-text("変更する")').click(); await page.waitForTimeout(500); }
  await top(page).locator('.sheet-f button:has-text("やめる")').click();
  await page.waitForTimeout(1200);
  ss = await mine();
  ok(on(d(12, 3)).title === '遅番' && !on(d(12, 23)), '「やめる」：何も登録しない');
  // 置き換える（やめたときは、選んだ日はそのまま残る）
  ok((await page.$$eval('.sday.multi', (els) => els.length)) === 2, '「やめる」のあとも、選んだ日はそのまま');
  await page.click('.palette .tchip:has(.s:text-is("M"))');
  await page.waitForTimeout(500);
  if (await top(page).locator('button:has-text("変更する")').isVisible().catch(() => false)) { await top(page).locator('button:has-text("変更する")').click(); await page.waitForTimeout(500); }
  await top(page).locator('button:has-text("置き換える")').click();
  await page.waitForTimeout(1500);
  ss = await mine();
  ok(on(d(12, 3)).title === 'ミーティング' && on(d(12, 23)).title === 'ミーティング', '「置き換える」を選んだときだけ置き換える');
  ok(ss.filter((e) => e.date === d(12, 3)).length === 1, '同じ日にシフトが2つにならない');
  // 同じシフトをもう一度入れるときは聞かない
  for (const n of [23, 24]) await sday(page, n).click();
  await page.click('.palette .tchip:has(.s:text-is("M"))');
  await page.waitForTimeout(1200);
  ok(!(await page.locator('.sheet:has-text("すでにシフトがある日があります")').isVisible().catch(() => false)), '同じシフトの日しかないときは、確認を出さない');

  // ---------- 5. 先月のシフトをコピー ----------
  console.log('■ 先月のシフトをこの月にコピー');
  await page.click('.shift-card .seg button:has-text("1日ずつ")');
  await page.click('.shift-card [aria-label="次の月"]');   // 2027年1月（シフトなし）
  await page.waitForTimeout(500);
  await page.click('.shift-tools .chip:has-text("シフトをコピー")');
  await page.waitForTimeout(500);
  const sh = await top(page).textContent();
  ok(/先月 → 1月/.test(sh) && (await top(page).locator('.seg button[aria-checked="true"]').first().textContent()).includes('先月'), 'この月にシフトがなければ「先月 → この月」から始まる');
  ok(/12月のシフトを、1月に写します/.test(sh), `12月 → 1月（${sh.match(/\d+月のシフトを、\d+月に写します/)?.[0]}）`);
  await top(page).locator('.seg button:has-text("1月 → 来月")').click();
  await page.waitForTimeout(300);
  ok(/コピーできる日がありません/.test(await top(page).textContent()), '「1月 → 来月」に切り替えられる（1月はまだ空）');
  await top(page).locator('.seg button:has-text("先月 → 1月")').click();
  await page.waitForTimeout(300);
  await top(page).locator('.seg button:has-text("日付どおり")').click();
  await page.waitForTimeout(300);
  await top(page).locator('.sheet-f .btn.primary').click();
  await page.waitForTimeout(1500);
  ss = await mine();
  const jan = ss.filter((e) => e.date >= '2027-01-01' && e.date <= '2027-01-31');
  const dec = ss.filter((e) => e.date >= d(12, 1) && e.date <= d(12, 31));
  ok(jan.length === dec.length && jan.some((e) => e.date === '2027-01-01' && e.title === '早番'), `日付どおりに12月の${dec.length}日分を1月にコピー（${jan.length}）`);
  // もう一度コピーしても上書き・重複しない
  await page.click('.shift-tools .chip:has-text("シフトをコピー")');
  await page.waitForTimeout(500);
  await top(page).locator('.seg button:has-text("先月 → 1月")').click();
  await page.waitForTimeout(300);
  await top(page).locator('.seg button:has-text("日付どおり")').click();
  await page.waitForTimeout(300);
  const again = await top(page).textContent();
  ok(/コピーできる日がありません/.test(again) && /すでにシフトがあるためコピーしません/.test(again), 'すでにシフトがある日は上書きしない');
  await page.keyboard.press('Escape');
  await ctx.close();
}

// ---------- 6. カレンダーの日のパネル ----------
console.log('■ カレンダーの日のパネル');
for (const [tag, vp] of [['375', { width: 375, height: 667 }], ['pc', { width: 1280, height: 800 }]]) {
  const { ctx, page } = await open(vp, '/?d=2026-12-14');
  await page.waitForSelector('.cal-head');
  if (vp.width < 700) { await page.locator('.dcell[aria-label^="12月16日"]').click({ position: { x: 14, y: 12 } }); await page.waitForTimeout(500); }
  await page.waitForSelector('.day-panel .quick', { timeout: 15000 });
  // 新しいブラウザでは最初の同期が終わるまで初期のシフトが出るので、登録したシフトがそろうまで待つ
  await page.waitForFunction((n) => document.querySelectorAll('.day-panel .quick .tchip').length >= n, TPL.length, { timeout: 15000 }).catch(() => {});
  const q = await page.evaluate(() => {
    const el = document.querySelector('.day-panel .quick');
    const p = document.querySelector('.day-panel').getBoundingClientRect();
    const btns = [...el.querySelectorAll('.tchip')];
    return { sw: el.scrollWidth, cw: el.clientWidth, n: btns.length, inside: btns.every((b) => { const r = b.getBoundingClientRect(); return r.left >= p.left - 0.5 && r.right <= p.right + 0.5; }), arrow: !!document.querySelector('.day-panel .hs-arrow') };
  });
  ok(q.n === TPL.length && q.sw <= q.cw + 1 && q.inside && !q.arrow, `${tag}：日のパネルのシフトのボタンも折り返して並ぶ（${q.n}個・${q.sw}/${q.cw}）`);
  if (tag === '375') await page.screenshot({ path: `${OUT}/375-daypanel.png` });
  await ctx.close();
}

await browser.close();
await A.post('/api/account/delete', { password: pw });
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
