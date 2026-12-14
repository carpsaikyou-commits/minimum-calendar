// 日付をまたぐ予定（旅行など）：入力画面で終了日を選んで登録できる・カレンダーで帯につながる
// 架空のアカウント・架空の予定のみを使い、最後にアカウントを削除する。
// node tools/multiday-test.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/md';
mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client();
const pw = 'multiday-' + rnd;
await A.post('/api/register', { email: `md-${rnd}@example.com`, password: pw, name: 'りお' });
const browser = await chromium.launch({ args: ['--lang=ja-JP'], env: { ...process.env, LANG: 'ja_JP.UTF-8', LANGUAGE: 'ja' } });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const [ck, cv] = A.cookie().split('=');
await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_first_saved', '1'); });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const events = async () => (await A.get('/api/sync')).data.events.filter((e) => e.kind === 'event');
try {
  await Promise.all([page.waitForResponse((r) => r.url().includes('/api/me') && r.status() === 200), page.goto(BASE + '/?d=2027-02-03')]);
  await page.waitForSelector('.fab');
  await page.waitForTimeout(500);
  await page.click('nav >> text=カレンダー').catch(() => {});
  await page.waitForTimeout(400);

  console.log('■ 終日の旅行（2/3〜2/7）');
  await page.click('.fab');
  await page.waitForSelector('.sheet input[aria-label="終了日"]');
  ok(await page.isVisible('.sheet input[aria-label="終了日"]'), '時間指定のままでも終了日を選べる');
  await page.locator('.sheet input').first().fill('東京旅行');
  await page.fill('.sheet input[aria-label="開始日"]', '2027-02-03');
  await page.fill('.sheet input[aria-label="終了日"]', '2027-02-07');
  await page.locator('.sheet label:has-text("終日") [role=switch], .sheet label:has-text("終日") button, .sheet label:has-text("終日") input').first().click();
  await page.waitForTimeout(300);
  ok(await page.isVisible('.sheet >> text=5日間'), '「5日間」と表示される');
  await page.screenshot({ path: `${OUT}/01-allday.png` });
  await page.click('.sheet-f .btn.primary');
  await page.waitForTimeout(1500);
  let evs = await events();
  const trip = evs.find((e) => e.title === '東京旅行');
  ok(trip && trip.date === '2027-02-03' && trip.endDate === '2027-02-07' && trip.allDay, `保存：${trip && trip.date}〜${trip && trip.endDate}・終日`);

  console.log('■ 時間指定で日付をまたぐ（2/10 10:00〜2/12 18:00）');
  await page.click('.fab');
  await page.waitForSelector('.sheet input[aria-label="終了日"]');
  await page.locator('.sheet input').first().fill('出張');
  await page.fill('.sheet input[aria-label="開始日"]', '2027-02-10');
  await page.fill('.sheet input[aria-label="開始時刻"]', '10:00');
  await page.fill('.sheet input[aria-label="終了時刻"]', '18:00');
  await page.fill('.sheet input[aria-label="終了日"]', '2027-02-12');
  await page.waitForTimeout(300);
  ok(await page.isVisible('.sheet >> text=10:00 〜 2/12（金） 18:00（3日間）'), '「2/10（水） 10:00 〜 2/12（金） 18:00（3日間）」と確認できる');
  await page.screenshot({ path: `${OUT}/02-timed.png` });
  await page.click('.sheet-f .btn.primary');
  await page.waitForTimeout(1500);
  evs = await events();
  const biz = evs.find((e) => e.title === '出張');
  ok(biz && biz.date === '2027-02-10' && biz.endDate === '2027-02-12' && biz.start === '10:00' && biz.end === '18:00' && !biz.allDay, `保存：${biz && `${biz.date} ${biz.start}〜${biz.endDate} ${biz.end}`}`);

  console.log('■ 開始日を動かすと、終了日も同じ長さで動く／終了日は開始日より前にならない');
  await page.click('.fab');
  await page.waitForSelector('.sheet input[aria-label="終了日"]');
  await page.fill('.sheet input[aria-label="開始日"]', '2027-02-20');
  await page.fill('.sheet input[aria-label="終了日"]', '2027-02-22');
  await page.fill('.sheet input[aria-label="開始日"]', '2027-02-24');
  ok(await page.inputValue('.sheet input[aria-label="終了日"]') === '2027-02-26', '開始日を 2/24 にすると終了日は 2/26');
  await page.fill('.sheet input[aria-label="終了日"]', '2027-02-01');
  ok(await page.inputValue('.sheet input[aria-label="終了日"]') >= '2027-02-24', '開始日より前の終了日にはならない');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  if (await page.isVisible('text=破棄')) await page.click('text=破棄').catch(() => {});
  await page.waitForTimeout(300);

  console.log('■ 夜勤のような翌朝までの予定は、これまでどおり');
  await page.click('.fab');
  await page.waitForSelector('.sheet input[aria-label="終了日"]');
  await page.locator('.sheet input').first().fill('夜のドライブ');
  await page.fill('.sheet input[aria-label="開始日"]', '2027-02-15');
  await page.fill('.sheet input[aria-label="開始時刻"]', '22:00');
  await page.fill('.sheet input[aria-label="終了時刻"]', '02:00');
  await page.waitForTimeout(200);
  ok(await page.isVisible('.sheet >> text=翌日の 2:00 に終わる予定として登録します'), '翌日に終わる案内');
  await page.click('.sheet-f .btn.primary');
  await page.waitForTimeout(1500);
  evs = await events();
  const nd = evs.find((e) => e.title === '夜のドライブ');
  ok(nd && nd.date === '2027-02-15' && nd.endDate === '2027-02-16', `保存：${nd && nd.date}〜${nd && nd.endDate}`);

  console.log('■ カレンダーの表示');
  await page.goto(BASE + '/?d=2027-02-03');
  await page.waitForSelector('.fab');
  await page.click('nav >> text=カレンダー').catch(() => {});
  await page.waitForTimeout(900);
  const bars = await page.$$eval('.bar', (els) => els.map((e) => ({ t: e.textContent, w: e.getBoundingClientRect().width })));
  const tb = bars.filter((b) => b.t.includes('東京旅行'));
  ok(tb.length >= 1 && tb.some((b) => b.w > 150), `旅行が帯でつながる（幅 ${tb.map((b) => Math.round(b.w)).join(',')}）`);
  const bb = bars.filter((b) => b.t.includes('出張'));
  ok(bb.length >= 1 && bb.some((b) => b.w > 100), `時間指定の出張も帯でつながる（幅 ${bb.map((b) => Math.round(b.w)).join(',')}）`);
  const nb = bars.filter((b) => b.t.includes('夜のドライブ'));
  ok(nb.length === 1 && nb[0].w < 80, '翌朝までの予定は開始日だけに表示');
  await page.screenshot({ path: `${OUT}/03-month.png` });
  await page.click('.dcell[aria-label^="2月11日"]', { position: { x: 12, y: 8 } });
  await page.waitForTimeout(500);
  const mid = await page.locator('.day-panel .ev:has-text("出張")').first().textContent().catch(() => '');
  ok(/出張/.test(mid), `途中の日（2/11）にも出張が出る：${mid.replace(/\s+/g, ' ').slice(0, 40)}`);
  await page.locator('.day-panel .ev:has-text("出張")').first().click();
  await page.waitForTimeout(700);
  const detail = await page.locator('.sheet').last().textContent();
  ok(/2月10日（水） 〜 2月12日（金）/.test(detail) && /10:00〜2\/12 18:00/.test(detail), '詳細：2月10日（水）〜2月12日（金）・10:00〜2/12 18:00');
  await page.screenshot({ path: `${OUT}/04-detail.png` });
  ok(errors.length === 0, '画面のエラーなし ' + errors.join(' / '));
} catch (e) {
  failN++; console.log('  ✗ 途中で止まりました：', e.message.split('\n')[0]);
  await page.screenshot({ path: `${OUT}/fail.png` }).catch(() => {});
}
await browser.close();
await A.post('/api/account/delete', { password: pw });
console.log(`\n結果：${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
