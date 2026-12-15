// 写真・文章から予定を入力する画面のテスト（AIの応答は架空のものに差し替え。架空のアカウントのみ）
// node tools/event-reader-test.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/er';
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
await call('POST', '/api/register', { email: `er-${rnd}@example.com`, password: 'password-er', name: 'さとう' });
const dupId = `dup${rnd}xx`;
await call('POST', '/api/events/batch', { ops: [{ op: 'upsert', event: { id: dupId, kind: 'event', title: '忘年会', date: '2026-12-20', endDate: '2026-12-20', allDay: false, start: '18:00', end: '21:00', loc: '渋谷', memo: '', cat: 'friends', vis: 'private' } }] });
// ローカル（AIなし）では 503。プレビュー・本番（AIあり）では、この確認はしない（本物のAIは scratchpad の別の確認で試す）
const hasAi = !!((await call('GET', '/api/config')).data || {}).ai;
if (hasAi) ok(true, '（AIが使える環境のため、「使えないときは 503」の確認は省略）');
else ok((await call('POST', '/api/events/read', { text: '12/20 忘年会' })).status === 503, 'AIが使えない環境では 503（使えると表示しない）');
const couple = (await call('POST', '/api/groups', { name: 'ふたり', kind: 'couple' })).data;

const FAKE1 = { provider: 'workers-ai', people: [], me: null, notes: '', events: [
  { title: '忘年会', date: '2026-12-20', endDate: '2026-12-20', start: '18:30', end: '22:00', allDay: false, loc: '渋谷ダイニング', memo: '会費5,000円', url: 'https://example.com/bonen', person: '', cat: 'friends', unsure: [] },
  { title: '歯医者', date: null, endDate: null, start: '10:00', end: '11:00', allDay: false, loc: null, memo: null, url: null, person: '', cat: null, unsure: [] },
  { title: '運動会', date: '2027-05-15', endDate: '2027-05-15', start: null, end: null, allDay: null, loc: '第一小学校', memo: 'お弁当', url: null, person: '', cat: 'family', unsure: ['year'] },
  { title: '旅行', date: '2026-12-28', endDate: '2026-12-30', start: null, end: null, allDay: true, loc: null, memo: null, url: null, person: '', cat: 'travel', unsure: [] },
] };
const FAKE2 = { provider: 'workers-ai', people: ['田中', '佐藤'], me: null, notes: '', events: [
  { title: '受付当番', date: '2027-01-11', endDate: '2027-01-11', start: '09:00', end: '12:00', allDay: false, loc: null, memo: null, url: null, person: '田中', cat: null, unsure: [] },
  { title: '受付当番', date: '2027-01-12', endDate: '2027-01-12', start: '09:00', end: '12:00', allDay: false, loc: null, memo: null, url: null, person: '佐藤', cat: null, unsure: [] },
  { title: '全体ミーティング', date: '2027-01-13', endDate: '2027-01-13', start: '17:00', end: null, allDay: false, loc: null, memo: null, url: null, person: '', cat: 'work', unsure: [] },
] };
// ひとことの文章（⑤）：くりかえし・だれと・終了時刻の目安・カテゴリ
const FAKE3 = { provider: 'workers-ai', people: [], me: null, notes: '', events: [
  { title: 'イタリアン', date: '2027-01-23', endDate: '2027-01-23', start: '19:30', end: '21:30', endGuess: true, allDay: false, loc: null, memo: null, url: null, person: '', cat: 'date', rrule: null, with: 'couple', unsure: ['end'] },
  { title: '給料日', date: '2027-01-25', endDate: '2027-01-25', start: null, end: null, endGuess: false, allDay: true, loc: null, memo: null, url: null, person: '', cat: null, rrule: { freq: 'monthly', interval: 1 }, with: null, unsure: [] },
  { title: '病院', date: '2027-01-18', endDate: '2027-01-18', start: '10:00', end: null, endGuess: false, allDay: false, loc: null, memo: null, url: null, person: '', cat: 'private', rrule: null, with: null, unsure: [] },
] };
let fake = FAKE1;
const sent = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const [k, v] = cookie.split('=');
await ctx.addCookies([{ name: k, value: v, url: BASE }]);
await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/config', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ai: { provider: 'workers-ai', name: 'Cloudflare Workers AI', model: 'x' }, google: false, mailReset: false }) }));
await page.route('**/api/events/read', (r) => { sent.push(JSON.parse(r.request().postData() || '{}')); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fake) }); });
await page.goto(BASE + '/');
await page.waitForSelector('.fab');
await page.waitForTimeout(800);

console.log('■ 入口（予定の追加から）');
await page.click('.fab');
await page.waitForSelector('.ai-chip');
ok(true, '予定の追加に「写真・文章から入力」がある');
await page.click('.ai-chip');
await page.waitForSelector('.src-btn');
await page.click('.src-btn:has-text("文章")');
await page.fill('textarea', '12月20日 18:30〜 忘年会 渋谷ダイニング');
await page.click('.sheet-f button:has-text("読み取る")');
ok(await page.locator('.err').count() === 1, '送信の説明を確認するまで読み取らない');
await page.check('.notice input[type="checkbox"]');
await page.click('.sheet-f button:has-text("読み取る")');
await page.waitForSelector('.er-item');
ok(sent.length === 1 && sent[0].text.includes('忘年会') && sent[0].today, '文章と今日の日付を送る');
ok(await page.locator('.er-item').count() === 4, '読み取った4件を確認画面に表示');

console.log('■ 分からない項目は空欄・入力するまで登録できない');
const row = (t) => page.locator('.er-item', { has: page.locator(`input[aria-label="タイトル"][value="${t}"]`) });
ok(await page.locator('.er-item').nth(1).locator('input[aria-label="日付"]').inputValue() === '', '日付が分からない予定は空欄');
ok(await page.locator('.er-item').nth(1).locator('.er-miss').count() >= 1, '「日付が分かりませんでした」と表示');
ok(await page.locator('.er-item').nth(2).locator('text=時刻が分かりませんでした').count() === 1, '時刻が分からない予定は「時刻が分かりませんでした」');
ok(await page.locator('.er-item').nth(2).locator('text=年は書かれていなかった').count() === 1, '年を推定した場合はそのことを表示');
await page.click('.sheet-f button:has-text("登録する")');
ok((await page.locator('.err').textContent()).includes('2件'), '足りない項目があると登録できない（2件）');
await page.screenshot({ path: `${OUT}/review.png` });

console.log('■ 重複：違いを表示して「更新／追加／スキップ」');
const d0 = page.locator('.er-item').nth(0);
ok(await d0.locator('.er-dup').count() === 1, '登録済みの「忘年会」を見つける');
const diffText = await d0.locator('.er-diff').textContent();
ok(diffText.includes('18:00〜21:00') && diffText.includes('18:30〜22:00') && diffText.includes('渋谷ダイニング'), '時間と場所の違いを表示');
ok((await d0.locator('.er-dup .seg button.on').textContent()).includes('更新'), '初期は「更新する」');

// 足りない項目を入れる
await page.locator('.er-item').nth(1).locator('input[aria-label="日付"]').fill('2026-12-24');
await page.locator('.er-item').nth(2).locator('.seg button:has-text("終日")').click();
await page.click('.sheet-f button:has-text("登録する")');
await page.waitForSelector('text=件の予定を登録');
ok(true, '登録完了');
await page.screenshot({ path: `${OUT}/done.png` });
await page.waitForTimeout(2500);
const ev = (await call('GET', '/api/sync')).data.events;
const byT = (t) => ev.filter((e) => e.title === t);
ok(byT('忘年会').length === 1 && byT('忘年会')[0].id === dupId, '忘年会は重複せず、既存の予定を更新');
ok(byT('忘年会')[0].start === '18:30' && byT('忘年会')[0].end === '22:00' && byT('忘年会')[0].loc === '渋谷ダイニング', '更新内容（時間・場所）');
ok(byT('忘年会')[0].meta.url === 'https://example.com/bonen' && (byT('忘年会')[0].memo || '').includes('会費'), 'URLとメモも保存');
ok(byT('歯医者').length === 1 && byT('歯医者')[0].date === '2026-12-24' && byT('歯医者')[0].start === '10:00', '入力した日付で歯医者を登録');
ok(byT('運動会').length === 1 && byT('運動会')[0].allDay, '運動会は選んだとおり終日');
ok(byT('旅行').length === 1 && byT('旅行')[0].endDate === '2026-12-30', '旅行は3日間');
ok(ev.filter((e) => e.vis !== 'private' && ['歯医者', '運動会', '旅行'].includes(e.title)).length === 0, '読み取った予定は非公開で登録');

console.log('■ 複数人の表：自分の分と共通の分だけ');
fake = FAKE2;
await page.click('.sheet-f button:has-text("閉じる")');
await page.waitForTimeout(400);
await page.click('.fab');
await page.click('.ai-chip');
await page.click('.src-btn:has-text("文章")');
await page.fill('textarea', '当番表');
await page.click('.sheet-f button:has-text("読み取る")');
await page.waitForSelector('text=あなたの名前を選んでください');
ok(true, '複数人の表では「あなたはどの人？」');
await page.click('.chip:has-text("佐藤")');
await page.waitForSelector('.er-item');
const titles = await page.locator('.er-item input[aria-label="日付"]').evaluateAll((els) => els.map((e) => e.value));
ok(titles.length === 2 && titles.includes('2027-01-12') && titles.includes('2027-01-13') && !titles.includes('2027-01-11'), 'ほかの人（田中）の予定は出さない');
await page.click('.sheet-f button:has-text("登録する")');
await page.waitForSelector('text=件の予定を登録');
await page.waitForTimeout(2500);
const ev2 = (await call('GET', '/api/sync')).data.events;
ok(!ev2.some((e) => e.date === '2027-01-11'), 'ほかの人の予定は保存されない');
ok(ev2.some((e) => e.title === '全体ミーティング' && e.start === '17:00' && e.end === '18:00'), '終了時刻がない場合は1時間の予定');

console.log('■ ひとことの文章から（くりかえし・共有先の候補・終了時刻の目安・カテゴリ）');
fake = FAKE3;
await page.click('.sheet-f button:has-text("閉じる")');
await page.waitForTimeout(400);
await page.click('.fab');
await page.click('.ai-chip');
await page.click('.src-btn:has-text("文章")');
ok((await page.getAttribute('textarea', 'placeholder')).includes('毎月25日は給料日'), '入力例に、ひとことの書き方がある');
await page.fill('textarea', '23日の19時30分から彼女とイタリアン\n来週月曜日の10時から病院\n毎月25日は給料日');
await page.click('.sheet-f button:has-text("読み取る")');
await page.waitForSelector('.er-item');
const it = page.locator('.er-item').nth(0), pay = page.locator('.er-item').nth(1), hosp = page.locator('.er-item').nth(2);
ok(await it.locator('text=目安（21:30）を入れています').count() === 1, '書かれていない終了時刻は「目安」と表示して確認してもらう');
ok(await it.locator('.dt-field.unsure:has(input[aria-label="終了時刻"])').count() === 1, '目安の終了時刻は黄色で目立たせる');
ok(await it.locator('.er-share .chip:has-text("ふたりと共有")').count() === 1, '恋人との予定には「ふたりと共有」の候補が出る');
ok(await it.locator('.er-share .chip.on').count() === 0, '候補は出すだけで、初期は共有しない');
ok((await it.locator('.er-cats .chip.on').textContent()).includes('デート'), 'カテゴリはAIの判断（デート）が選ばれている');
await it.locator('.er-share .chip:has-text("ふたりと共有")').click();
ok(await pay.locator('.er-opt:has-text("くりかえす")').count() === 1 && (await pay.locator('.er-opt').textContent()).includes('毎月 25日'), '「毎月25日」はくりかえしとして表示');
ok(await pay.locator('.er-cats .chip.on').count() === 0 && await pay.locator('text=カテゴリが分からなかったため').count() === 1, 'カテゴリが分からないときは、そのことを表示');
await pay.locator('.er-cats .chip:has-text("仕事")').click();
ok((await pay.locator('.er-cats .chip.on').textContent()).includes('仕事'), 'カテゴリを選び直せる');
ok(await hosp.locator('text=空欄なら1時間の予定にします').count() === 1, '目安も立たない終了時刻は空欄（1時間の予定にすると表示）');
await page.screenshot({ path: `${OUT}/review-short.png` });
await page.click('.sheet-f button:has-text("登録する")');
await page.waitForSelector('text=件の予定を登録');
await page.waitForTimeout(2500);
const ev3 = (await call('GET', '/api/sync')).data.events;
const it3 = ev3.find((e) => e.title === 'イタリアン'), pay3 = ev3.find((e) => e.title === '給料日'), hosp3 = ev3.find((e) => e.title === '病院');
ok(it3 && it3.end === '21:30' && it3.cat === 'date' && it3.vis === 'groups' && it3.groups.includes(couple.id), `イタリアン：目安の終了時刻・デート・選んだ「ふたり」と共有 ${it3 && JSON.stringify({ end: it3.end, vis: it3.vis })}`);
ok(pay3 && pay3.rrule && pay3.rrule.freq === 'monthly' && pay3.allDay && pay3.cat === 'work' && pay3.vis === 'private', '給料日：毎月くりかえし・終日・選び直したカテゴリ・自分だけ');
ok(hosp3 && hosp3.start === '10:00' && hosp3.end === '11:00' && !hosp3.rrule, '病院：1時間の予定・くりかえさない');
ok(!errors.length, `画面のエラーなし ${errors.join(' / ')}`);
await browser.close();
await call('POST', '/api/account/delete', { password: 'password-er' });
console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
