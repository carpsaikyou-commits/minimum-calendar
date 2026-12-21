// ほかのカレンダーの取り込み画面と、カレンダーのスクリーンショット読み取りのテスト
// （AIの応答は架空のものに差し替え。架空のアカウント・予定のみ）
// node tools/calendar-import-test.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/calimp';
mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
let cookie = '';
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
};
const rnd = Math.random().toString(36).slice(2, 8);
await call('POST', '/api/register', { email: `ci-${rnd}@example.com`, password: 'password-ci', name: 'テスト' });
// 既存の予定：1回だけの「歯医者」と、毎週火曜の「ヨガ」（上書きされないことを確かめる）
await call('POST', '/api/events/batch', { ops: [
  { op: 'upsert', event: { id: `dent${rnd}x`, kind: 'event', title: '歯医者', date: '2026-12-29', endDate: '2026-12-29', allDay: false, start: '10:00', end: '11:00', loc: '', memo: '', cat: 'private', vis: 'private' } },
  { op: 'upsert', event: { id: `yoga${rnd}x`, kind: 'event', title: 'ヨガ', date: '2026-12-01', endDate: '2026-12-01', allDay: false, start: '19:00', end: '20:00', loc: '', memo: '', cat: 'private', vis: 'private', rrule: { freq: 'weekly', interval: 1, byweekday: [2] } } },
] });

// サーバーが返す形（照合済み）の架空の応答：週の表示（2026年12月27日〜2027年1月2日）
const FAKE = { provider: 'workers-ai', people: [], me: null, notes: '', view: 'calendar_week', header: { y: 2026, m: 12 }, dropped: 1, events: [
  { title: '歯医者', date: '2026-12-29', endDate: '2026-12-29', start: '10:30', end: '11:30', allDay: false, loc: null, memo: null, url: null, person: '', cat: null, rrule: null, with: null, unsure: [], weekday: '火', wdMismatch: false },
  { title: 'ヨガ', date: '2026-12-29', endDate: '2026-12-29', start: null, end: null, allDay: null, loc: null, memo: null, url: null, person: '', cat: null, rrule: null, with: null, unsure: [], weekday: '火', wdMismatch: false },
  { title: '初詣', date: '2027-01-02', endDate: '2027-01-02', start: null, end: null, allDay: null, loc: null, memo: null, url: null, person: '', cat: null, rrule: null, with: null, unsure: [], weekday: '土', wdMismatch: false },
  { title: '大掃除', date: '2026-12-30', endDate: '2026-12-30', start: null, end: null, allDay: null, loc: null, memo: null, url: null, person: '', cat: null, rrule: null, with: null, unsure: ['date'], weekday: '木', wdMismatch: true },
  { title: '帰省', date: '2026-12-31', endDate: '2027-01-02', start: null, end: null, allDay: true, loc: null, memo: null, url: null, person: '', cat: 'travel', rrule: null, with: null, unsure: [], weekday: '木', wdMismatch: false },
] };
const sent = [];

const browser = await chromium.launch();
for (const W of [390, 320]) {
  console.log(`■ 幅 ${W}px`);
  const ctx = await browser.newContext({ viewport: { width: W, height: 800 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  const [k, v] = cookie.split('=');
  await ctx.addCookies([{ name: k, value: v, url: BASE }]);
  await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_ai_consent', '1'); });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/config', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ai: { provider: 'workers-ai', name: 'Cloudflare Workers AI', model: 'x' }, google: false, mailReset: false }) }));
  await page.route('**/api/events/read', (r) => { sent.push(JSON.parse(r.request().postData() || '{}')); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FAKE) }); });
  await page.goto(BASE + '/');
  await page.waitForSelector('.fab');
  await page.waitForTimeout(800);

  // 設定 → ほかのカレンダーと連携
  await page.evaluate(() => { const b = [...document.querySelectorAll('button, a')].find((x) => /設定/.test(x.getAttribute('aria-label') || x.textContent || '')); b && b.click(); });
  await page.waitForTimeout(500);
  const link = page.locator('.set-row:has-text("ほかのカレンダーと連携")');
  if (!(await link.count())) { ok(false, '設定に「ほかのカレンダーと連携」がある'); await ctx.close(); continue; }
  await link.scrollIntoViewIfNeeded();
  ok((await link.textContent()).includes('Googleカレンダーなどの予定を自動で取り込む'), '設定の説明に「自動で取り込む」');
  await link.click();
  await page.waitForSelector('text=Googleカレンダーなどの予定を、自動で取り込む');
  const heads = await page.locator('.sheet').last().locator('.set-h').allTextContents();
  ok(heads[0].includes('自動で取り込む'), '取り込みが最初の項目');
  ok(await page.locator('text=約15分ごとに自動で取り込みます').count() === 1, '取り込みの間隔の説明');
  await page.click('summary:has-text("GoogleカレンダーのURLの調べ方")');
  ok(await page.locator('text=iCal 形式の非公開アドレス').isVisible(), 'Googleの手順を開ける');
  const sw = await page.evaluate(() => document.querySelector('.sheet-b, .sheet .body, .sheet')?.scrollWidth <= (document.querySelector('.sheet-b, .sheet .body, .sheet')?.clientWidth || 0) + 1);
  ok(sw, '横スクロールが出ない');
  await page.screenshot({ path: `${OUT}/external-${W}.png`, fullPage: false });
  await page.locator('summary:has-text("GoogleカレンダーのURLの調べ方")').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/external-steps-${W}.png` });

  if (W === 390) {
    // .ics ファイルの読み込み（架空の予定：ニューヨーク時間の毎週・第2火曜・終日）
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:ny@example.test', 'DTSTART;TZID=America/New_York:20270304T090000', 'DTEND;TZID=America/New_York:20270304T100000', 'RRULE:FREQ=WEEKLY;BYDAY=TH;COUNT=3', 'SUMMARY:海外とのオンライン会議', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:tue2@example.test', 'DTSTART;TZID=Asia/Tokyo:20261208T190000', 'DTEND;TZID=Asia/Tokyo:20261208T200000', 'RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=2', 'SUMMARY:町内会', 'END:VEVENT',
      'END:VCALENDAR', ''].join('\r\n');
    writeFileSync(`${OUT}/test.ics`, ics);
    const importOnce = async () => {
      if (!(await page.locator('input[type="file"][accept*=".ics"]').count())) { await link.click(); await page.waitForSelector('text=Googleカレンダーなどの予定を、自動で取り込む'); }
      await page.setInputFiles('input[type="file"][accept*=".ics"]', `${OUT}/test.ics`);
      await page.waitForSelector('text=件の予定を読み込みますか', { timeout: 5000 }).catch(() => {});
      const msg = await page.locator('.sheet').last().textContent().catch(() => '');
      await page.locator('.sheet').last().locator('button:has-text("読み込む")').click();
      await page.waitForTimeout(2500);
      return msg || '';
    };
    // ニューヨークの毎週（夏時間の切り替えをまたぐ3回）＝3件＋町内会（第2火曜）2回＝5件
    const msg = await importOnce();
    ok(/5件の予定を読み込みますか/.test(msg) && /新規 5件・更新 0件/.test(msg), `.icsの読み込み：3回＋2回＝5件（${msg.slice(0, 60)}）`);
    const evs = (await call('GET', '/api/sync')).data.events;
    const ny = evs.filter((e) => e.title === '海外とのオンライン会議' && !e.deleted).map((e) => `${e.date} ${e.start}-${e.end}`).sort();
    ok(ny.join() === '2027-03-04 23:00-23:59,2027-03-11 23:00-23:59,2027-03-18 22:00-23:00', `ニューヨーク9時 → 日本23時、夏時間から22時（${ny.join()}）`);
    const tn = evs.filter((e) => e.title === '町内会' && !e.deleted).map((e) => e.date).sort();
    ok(tn.join() === '2026-12-08,2027-01-12', `第2火曜（${tn.join()}）`);
    ok(evs.filter((e) => ['海外とのオンライン会議', '町内会'].includes(e.title)).every((e) => e.vis === 'private'), '読み込んだ予定は自分だけ');
    // 同じファイルをもう一度読み込んでも重複しない
    const msg2 = await importOnce();
    ok(/新規 0件・更新 5件/.test(msg2), `同じファイルの読み込みは更新のみ（${msg2.slice(0, 60)}）`);
    const evs2 = (await call('GET', '/api/sync')).data.events;
    ok(evs2.filter((e) => e.title === '海外とのオンライン会議' && !e.deleted).length === 3, '2回読み込んでも3件のまま');
    if (!(await page.locator('button:has-text("スクリーンショットから読み取る")').count())) { await link.click(); await page.waitForSelector('text=Googleカレンダーなどの予定を、自動で取り込む'); }
  }

  // スクリーンショットから読み取る（この画面のボタンから）
  await page.locator('button:has-text("スクリーンショットから読み取る")').scrollIntoViewIfNeeded();
  await page.click('button:has-text("スクリーンショットから読み取る")');
  await page.waitForSelector('.src-btn');
  ok(await page.locator('.sheet').last().locator('text=日付と曜日を照らし合わせて').count() >= 1, '読み取りの説明にカレンダーのスクショ');
  // 架空のカレンダー画面の画像（中身は使わない：AIの応答は差し替え）
  await page.setInputFiles('.src-btn:has-text("写真・スクショ") input', { name: 'cal.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAQ0lEQVR42u3PMREAAAgEIO1fWmvYwQcKkOm8kWVkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRk5H8tPgAB0lKMzQAAAABJRU5ErkJggg==', 'base64') });
  await page.waitForSelector('.sheet-f button:has-text("読み取る")');
  await page.click('.sheet-f button:has-text("読み取る")');
  await page.waitForSelector('.er-item');
  ok(await page.locator('.notice:has-text("カレンダーの画面から読み取りました")').count() === 1, 'カレンダーの画面から読み取ったと表示');
  ok(await page.locator('text=画面の「2026年12月」と').count() === 1 && await page.locator('text=（1件）は除きました').count() === 1, '画面の年月・除いた件数を表示');
  const titles = await page.$$eval('.er-item', (els) => els.map((el) => (el.querySelector('input[aria-label="タイトル"]') || {}).value));
  const row = (t) => page.locator('.er-item').nth(Math.max(0, titles.indexOf(t)));
  ok((await row('初詣').locator('.er-wd').textContent()).includes('1月2日（土）'), '日付の横に曜日（1月2日（土））');
  ok(await row('大掃除').locator('text=画像では「木曜日」ですが、この日付は水曜日です').count() === 1, '曜日の食い違いを表示');
  ok((await row('歯医者').locator('.er-dup .seg button.on').textContent()).includes('スキップ'), '似た予定：初期は「スキップ」（勝手に更新しない）');
  ok(await row('歯医者').locator('.er-dup .seg button:has-text("更新する")').count() === 1, '1回だけの予定は「更新する」も選べる');
  ok(await row('ヨガ').locator('.er-dup').count() === 1 && await row('ヨガ').locator('.er-dup .seg button:has-text("更新する")').count() === 0, '繰り返しの予定と同じ日：見つけるが「更新する」は出さない');
  if (W !== 390) {
    // 2回目（別の画面幅）は、さきほど登録した予定が「似た予定」になるので、表示の崩れだけを確かめる
    await page.screenshot({ path: `${OUT}/review-${W}.png` });
    ok(await page.evaluate(() => { const b = document.querySelector('.sheet:last-of-type .sheet-b') || document.querySelector('.sheet-b'); return !b || b.scrollWidth <= b.clientWidth + 1; }), '確認画面に横スクロールが出ない');
    ok(!errors.length, 'ページのエラーなし' + (errors.length ? '：' + errors[0] : ''));
    await ctx.close();
    continue;
  }
  const bulk = page.locator('button:has-text("まとめて終日にする")');
  ok(await bulk.count() === 1 && (await bulk.textContent()).includes('2件'), '時刻が分からない2件をまとめて終日にできる');
  await page.screenshot({ path: `${OUT}/review-${W}.png` });
  await bulk.click();
  await page.waitForTimeout(400);
  const missLeft = await page.$$eval('.er-item', (els) => els.filter((el) => [...el.querySelectorAll('.er-miss')].some((m) => m.textContent.includes('時刻が分かりませんでした'))).map((el) => (el.querySelector('input[aria-label="タイトル"]') || {}).value + ':' + el.querySelector('.er-miss').textContent));
  ok(missLeft.length === 0, 'まとめて終日にした（スキップする予定には警告を出さない）' + (missLeft.length ? '：' + missLeft.join(' / ') : ''));
  await page.click('.sheet-f button:has-text("登録する")');
  await page.waitForSelector('text=件の予定を登録');
  await page.waitForTimeout(2500);
  const evs = (await call('GET', '/api/sync')).data.events.filter((e) => !e.deleted);
  const by = (t) => evs.filter((e) => e.title === t);
  if (W === 390) {
    ok(by('初詣').length === 1 && by('初詣')[0].date === '2027-01-02' && by('初詣')[0].allDay, '初詣：2027-01-02・終日');
    ok(by('帰省').length === 1 && by('帰省')[0].endDate === '2027-01-02', '帰省：12/31〜1/2');
    ok(by('歯医者').length === 1 && by('歯医者')[0].start === '10:00', '既存の歯医者は上書きされない');
    ok(by('ヨガ').length === 1 && by('ヨガ')[0].rrule && by('ヨガ')[0].start === '19:00', '繰り返しのヨガは変わらない・重複しない');
    ok(by('大掃除').length === 1 && by('大掃除')[0].vis === 'private', '読み取った予定は自分だけ');
  } else {
    ok(by('初詣').length === 2, '（2回目の登録で初詣が2件：別の画面幅での確認のため）');
  }
  ok(!errors.length, 'ページのエラーなし' + (errors.length ? '：' + errors[0] : ''));
  await ctx.close();
}
await browser.close();
ok((await call('POST', '/api/account/delete', { password: 'password-ci' })).status === 200, 'テスト用アカウントを削除');
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
