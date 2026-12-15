// 予定のまとめて共有（参照方式）と、予定ごとのメモ・場所の非表示・相手の画面での見え方のテスト
// 架空のアカウントと架空の予定だけを使う：node tools/event-rules-test.mjs [baseUrl] [shotDir]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '';
if (OUT) fs.mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client(), C = client();
const sid = () => `r${rnd}${Math.random().toString(36).slice(2, 9)}`;
const emA = `era-${rnd}@example.com`, pwA = 'password-a';
await A.post('/api/register', { email: emA, password: pwA, name: 'はるか' });
await B.post('/api/register', { email: `erb-${rnd}@example.com`, password: 'password-b', name: 'そうた' });
await C.post('/api/register', { email: `erc-${rnd}@example.com`, password: 'password-c', name: 'ことね' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const cId = (await C.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
await B.post('/api/invites/accept', { token: (await A.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data.url.split('/i/')[1] });

// 架空の予定（A）
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const addD = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const D1 = addD(today, 2), D2 = addD(today, 3);
const ev = (title, extra = {}) => ({ id: sid(), kind: 'event', title, date: D1, endDate: D1, allDay: false, start: '19:00', end: '21:00', cat: 'private', loc: '駅前のレストラン', memo: '予約番号 1234', vis: 'private', meta: {}, src: 'app', ...extra });
const E1 = ev('ディナー');
const E2 = ev('歯医者', { date: D2, endDate: D2, start: '10:00', end: '11:00', loc: 'みどり歯科', memo: '保険証を持っていく', meta: { hide: ['memo'] } });
const E3 = ev('ひとりの時間', { meta: { noShare: true } });
const E4 = { id: sid(), kind: 'anniv', title: 'はるかの誕生日', date: '2000-05-10', endDate: '2000-05-10', allDay: true, start: '', end: '', cat: 'anniv', loc: '', memo: '', vis: 'private', meta: { annivType: 'birthday' }, rrule: { freq: 'yearly', clamp: true }, src: 'app' };
const E5 = { id: sid(), kind: 'shift', title: '早番', date: D1, endDate: D1, allDay: false, start: '09:00', end: '18:00', cat: 'work', loc: '', memo: '', vis: 'private', meta: { short: '早', color: 'blue', isOff: false }, src: 'shift' };
const put = await A.post('/api/events/batch', { ops: [E1, E2, E3, E4, E5].map((event) => ({ op: 'upsert', event })) });
ok(put.status === 200, 'A が予定を登録（予定・メモ非表示の予定・まとめて共有に含めない予定・記念日・シフト）');

let bs = await B.get('/api/sync');
const fromA = (d) => d.events.filter((e) => e.owner === aId);
ok(fromA(bs.data).length === 0, '初期状態：B から A の予定は見えない（本人の許可なく共有しない）');
let since = bs.data.now, epoch = bs.data.epoch;
const delta = async (cl) => { const r = await cl.get(`/api/sync?since=${since}&epoch=${epoch}`); since = r.data.now; epoch = r.data.epoch; return r.data; };

console.log('■ 予定の有無だけを共有');
let r = await A.put('/api/event-rules', { targets: [{ type: 'user', id: bId }], level: 'busy' });
ok(r.status === 200 && r.data.mine.length === 1 && r.data.mine[0].level === 'busy', 'ルールを保存（予定の有無だけ）');
let d = await delta(B);
ok(d.full, 'ルールの変更で B の端末は見える範囲を作り直す（フル同期）');
let list = fromA(d);
const ids = (l) => l.map((e) => e.id).sort().join(',');
ok(ids(list) === [E1.id, E2.id, E4.id].sort().join(','), `対象は自分で登録した予定と記念日だけ（シフト・含めない予定は除外）：${list.length}件`);
const b1 = list.find((e) => e.id === E1.id);
ok(b1 && b1.busy && b1.title === '予定あり' && !b1.loc && !b1.memo && b1.start === '19:00', '予定名・場所・メモは見えず、時間だけ見える');
ok(!JSON.stringify(d).includes('予約番号') && !JSON.stringify(d).includes('駅前のレストラン'), '通信データにも予定の中身が含まれない');
ok(d.eventRules && d.eventRules.incoming.some((x) => x.owner === aId && x.level === 'busy'), 'B 側で「誰から・どの範囲で」共有されているかわかる');

console.log('■ すべての予定の内容を共有');
r = await A.put('/api/event-rules', { targets: [{ type: 'user', id: bId }], level: 'full' });
ok(r.status === 200 && r.data.mine.length === 1 && r.data.mine[0].level === 'full', '同じ相手の範囲を変更（重複して増えない）');
d = await delta(B);
list = fromA(d);
const f1 = list.find((e) => e.id === E1.id), f2 = list.find((e) => e.id === E2.id);
ok(f1 && f1.title === 'ディナー' && f1.loc === '駅前のレストラン' && f1.memo === '予約番号 1234' && f1.viaRule, '予定名・場所・メモが見える（まとめて共有の印つき）');
ok(f2 && f2.title === '歯医者' && f2.loc === 'みどり歯科' && f2.memo === '', '予定ごとに隠したメモは見えない（場所は見える）');
ok(!JSON.stringify(d).includes('保険証'), '隠したメモは通信データにも含まれない');
ok(!list.some((e) => e.id === E3.id), '「まとめて共有に含めない」予定は見えない');
ok(f1 && !f1.canEdit, '閲覧のみ（相手は編集できない）');

console.log('■ 複製せずに参照する（持ち主の変更がそのまま届く）');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E1, title: 'ディナー（変更）', meta: { hide: ['loc'] } } }] });
d = await delta(B);
const u1 = fromA(d).find((e) => e.id === E1.id);
ok(u1 && u1.title === 'ディナー（変更）', 'A の変更が B に届く');
ok(u1 && u1.loc === '' && u1.memo === '予約番号 1234', 'あとから場所を隠すと、場所だけ見えなくなる');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E2, meta: { hide: ['memo'], noShare: true } } }] });
d = await delta(B);
ok(d.events.some((e) => e.id === E2.id && e.deleted) || !fromA((await B.get('/api/sync')).data).some((e) => e.id === E2.id), 'あとから「含めない」にすると B から見えなくなる');
const full = (await B.get('/api/sync')).data;
ok(fromA(full).filter((e) => e.id === E1.id).length === 1, '同じ予定が二重に届かない');
ok(full.events.filter((e) => e.owner === bId).length === 0, 'B の予定として複製されていない（A の予定を参照しているだけ）');

console.log('■ 権限のない相手・停止');
r = await A.put('/api/event-rules', { targets: [{ type: 'user', id: cId }], level: 'full' });
ok(r.status === 403, '同じグループにいない人には共有できない');
ok(fromA((await C.get('/api/sync')).data).length === 0, 'C からは A の予定が見えない');
r = await A.del(`/api/event-rules?type=user&id=${bId}`);
ok(r.status === 200 && r.data.mine.length === 0, '共有を停止');
d = await delta(B);
ok(d.full && fromA(d).length === 0, '停止するとすぐに B から見えなくなる');

console.log('■ グループに共有 → グループから退出');
const g2 = (await A.post('/api/groups', { name: '家族', kind: 'family' })).data;
await C.post('/api/invites/accept', { token: (await A.post(`/api/groups/${g2.id}/invites`, { role: 'viewer' })).data.url.split('/i/')[1] });
r = await A.put('/api/event-rules', { targets: [{ type: 'group', id: g2.id }], level: 'busy' });
ok(r.status === 200, '「家族」グループに予定の有無を共有');
ok(fromA((await C.get('/api/sync')).data).filter((e) => e.busy).length >= 2, 'C から A の予定（予定ありのみ）が見える');
ok(fromA((await B.get('/api/sync')).data).length === 0, '「家族」にいない B からは見えない');
r = await A.put('/api/event-rules', { targets: [{ type: 'group', id: g.id }], level: 'full' });
ok(fromA((await B.get('/api/sync')).data).some((e) => e.id === E1.id && e.title === 'ディナー（変更）'), '「ふたり」グループに内容を共有すると B に見える');
ok((await C.post(`/api/groups/${g2.id}/leave`)).status === 200, 'C が「家族」から退出');
ok(fromA((await C.get('/api/sync')).data).length === 0, '退出した C からは見えなくなる');
const mine = (await A.get('/api/event-rules')).data.mine;
ok(mine.some((x) => x.type === 'group' && x.id === g.id), '「ふたり」への共有は残る');

console.log('■ 編集できる相手でも、隠したメモ・場所は書き換えられない');
const g3 = (await A.post('/api/groups', { name: 'ふたり（編集）', kind: 'couple' })).data;
await B.post('/api/invites/accept', { token: (await A.post(`/api/groups/${g3.id}/invites`, { role: 'editor' })).data.url.split('/i/')[1] });
const E7 = ev('旅行の準備', { vis: 'groups', groups: [g3.id], memo: '秘密のメモ', loc: '自宅', meta: { hide: ['memo', 'loc'] } });
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: E7 }] });
const b7 = (await B.get('/api/sync')).data.events.find((e) => e.id === E7.id);
ok(b7 && b7.canEdit && b7.memo === '' && b7.loc === '', '編集できる B にも、隠したメモ・場所は見えない');
await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...b7, title: '旅行の準備（B が編集）', memo: '', loc: '' } }] });
const a7 = (await A.get('/api/sync')).data.events.find((e) => e.id === E7.id);
ok(a7 && a7.title === '旅行の準備（B が編集）' && a7.memo === '秘密のメモ' && a7.loc === '自宅', 'B が編集しても A のメモ・場所は消えない');

console.log('■ 画面：予定ごとの設定と相手の画面での見え方');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
const ck = A.cookie().split('=');
await ctx.addCookies([{ name: ck[0], value: ck.slice(1).join('='), url: BASE }]);
await ctx.addInitScript(() => { for (const k of ['mc2_onboarded', 'mc2_first_shift', 'mc2_first_saved', 'mc2_ai_consent', 'mc2_first_ai']) localStorage.setItem(k, '1'); });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
await page.route('**/api/weather?**', (rt) => rt.fulfill({ status: 503, body: '{}' }));
await page.goto(BASE + '/');
await page.waitForSelector('.tabbar', { timeout: 20000 });
await page.waitForTimeout(800);
// 共有タブ：まとめて共有
await page.locator('.tabbar button', { hasText: '共有' }).click();
await page.waitForSelector('.bulk-share', { timeout: 10000 });
const bulk = await page.locator('.bulk-share').innerText();
ok(/予定/.test(bulk) && /ふたり/.test(bulk) && /すべての予定の内容/.test(bulk), `共有タブに「まとめて共有」の状態が出る：${bulk.replace(/\s+/g, ' ').slice(0, 60)}`);
ok(/シフト/.test(bulk), 'シフトのまとめて共有にも同じ場所から行ける');
await page.locator('.bulk-share .rowi').first().click();
await page.waitForSelector('.sheet .pv-card', { timeout: 10000 });
ok(await page.locator('.sheet .pv-card').count() > 0, 'まとめて共有の画面に「相手の画面での見え方」が出る');
if (OUT) await page.screenshot({ path: `${OUT}/bulk-sheet.png` });
const noOver = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
ok(noOver, '横にはみ出さない（390px）');
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
// 予定の編集：まとめて共有に含める・メモ／場所を見せる・プレビュー
await page.locator('.tabbar button', { hasText: '予定' }).click();
await page.waitForTimeout(500);
const row = page.locator('.ev', { hasText: 'ディナー（変更）' }).first();
if (await row.count()) {
  await row.click();
  await page.waitForSelector('.sheet', { timeout: 8000 });
  const det = await page.locator('.sheet').innerText();
  ok(/まとめて共有：.*ふたり/.test(det) && /場所は見せない/.test(det), `詳細に共有の状態と隠した項目が出る`);
  await page.locator('.sheet button', { hasText: '編集' }).click();
  await page.waitForTimeout(500);
  const sw = page.locator('.share-privacy');
  await sw.scrollIntoViewIfNeeded().catch(() => {});
  ok(await sw.count() === 1, '編集画面に共有の細かい設定が出る');
  const txt = (await sw.innerText()).replace(/\s+/g, ' ');
  ok(/まとめて共有に含める/.test(txt) && /「自分だけ」でも、この相手には見えます/.test(txt) && /ふたり（内容まで）/.test(txt), '「自分だけ」でもまとめて共有で見えることを伝える');
  ok(/メモを見せる/.test(txt) && /場所を見せる/.test(txt), 'メモ・場所を見せるかを選べる');
  const pv = await page.locator('.share-privacy .pv-card').innerText();
  ok(/場所は見せません/.test(pv) && /予約番号/.test(pv), `プレビュー：場所は隠れ、メモは見える`);
  await page.locator('.share-privacy [aria-label="メモを見せる"]').click({ force: true });
  await page.waitForTimeout(200);
  ok(/メモは見せません/.test(await page.locator('.share-privacy .pv-card').innerText()), 'メモを隠すとプレビューがすぐ変わる');
  await page.locator('.share-privacy [aria-label="まとめて共有に含める"]').click({ force: true });
  await page.waitForTimeout(200);
  ok(await page.locator('.share-privacy .pv-card').count() === 0, '含めない・自分だけにすると、相手に見せるプレビューは出ない');
  if (OUT) await page.screenshot({ path: `${OUT}/event-privacy.png` });
  await page.locator('.sheet button.btn.primary', { hasText: '保存する' }).last().click();
  await page.waitForTimeout(2500);
  const ae = (await A.get('/api/sync')).data.events.find((e) => e.id === E1.id);
  ok(ae && ae.meta.noShare === true && ae.meta.hide.includes('memo') && ae.meta.hide.includes('loc'), '保存すると設定がサーバーに残る');
  const bv = fromA((await B.get('/api/sync')).data);
  ok(!bv.some((e) => e.id === E1.id), '保存後、B から見えなくなる');
} else ok(false, '予定の一覧に共有した予定が出る');
ok(!errs.length, `画面のエラーなし ${errs.join(' / ')}`);
await browser.close();

console.log('■ アカウント削除で共有ルールも消える');
r = await A.put('/api/event-rules', { targets: [{ type: 'user', id: bId }], level: 'busy' });
ok(r.status === 200 && r.data.mine.some((x) => x.type === 'user' && x.id === bId), 'B への共有を保存');
ok((await B.post('/api/account/delete', { password: 'password-b' })).status === 200, 'B がアカウントを削除');
ok(!(await A.get('/api/event-rules')).data.mine.some((x) => x.type === 'user' && x.id === bId), '削除した人への共有ルールは残らない');
ok((await A.post('/api/account/delete', { password: pwA })).status === 200, 'A を削除（後片付け）');
await C.post('/api/account/delete', { password: 'password-c' });

console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
