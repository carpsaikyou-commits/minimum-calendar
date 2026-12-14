// 日程調整のテスト（架空のアカウントのみ）：node tools/poll-test.mjs [baseUrl]
// API（権限・回答・集計・決定・招待リンク・合言葉・無効化・退出・削除）と、画面（作成→回答→決定、リンクで回答）を確かめる
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { call, get: (p, h) => call('GET', p, undefined, h), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client(), C = client(), X = client();
await A.post('/api/register', { email: `pa-${rnd}@example.com`, password: 'password-a', name: 'あおい' });
await B.post('/api/register', { email: `pb-${rnd}@example.com`, password: 'password-b', name: 'ゆうと' });
await C.post('/api/register', { email: `pc-${rnd}@example.com`, password: 'password-c', name: 'みさき' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const cId = (await C.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: '友達', kind: 'friends' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'editor' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });

console.log('■ つくる');
let r = await A.post('/api/polls', { title: '忘年会', options: [{ date: '2026-12-20', start: '18:00', end: '22:00' }, { date: '2026-12-26', start: '19:00', end: '22:00' }, { date: '2026-12-27' }, { date: 'x' }], targets: { groups: [g.id], members: [cId] }, link: true, passcode: '', memo: '駅前で', place: '渋谷' });
ok(r.status === 201 && r.data.options.length === 3, `作成（不正な日付は除外して3件）：${r.status}`);
const P = r.data;
ok(P.isOwner && P.link && /\/p\/[0-9a-f]{36}$/.test(P.link), '主催者にはリンクが見える');
ok(P.targets.members.length === 0, 'グループ外の人（みさき）は聞く相手にできない');
const o1 = P.options[0].id, o2 = P.options[1].id, o3 = P.options[2].id;
ok((await A.post('/api/polls', { title: 'x', options: [] })).status === 400, '候補なしは作れない');
ok((await A.post('/api/polls', { title: '', options: [{ date: '2026-12-20' }] })).status === 400, 'タイトルなしは作れない');

console.log('■ 見える人・見えない人');
r = await B.get(`/api/polls/${P.id}`);
ok(r.status === 200 && !r.data.isOwner && r.data.link === null, 'グループのメンバー（ゆうと）は見える／リンクは見えない');
ok((await C.get(`/api/polls/${P.id}`)).status === 404, 'グループ外（みさき）は見えない');
ok((await B.get('/api/sync')).data.polls.some((p) => p.id === P.id && !p.answered), '同期に「未回答」として入る');
ok((await C.get('/api/sync')).data.polls.every((p) => p.id !== P.id), 'グループ外の同期には入らない');

console.log('■ 答える（ワンタップ）');
r = await B.put(`/api/polls/${P.id}/answer`, { answers: { [o1]: 'yes', [o2]: 'maybe', [o3]: 'no', bogus: 'yes' }, comment: '20時からなら' });
ok(r.status === 200 && r.data.counts[o1].yes === 1 && r.data.counts[o2].maybe === 1, '回答して集計に反映');
r = await A.put(`/api/polls/${P.id}/answer`, { answers: { [o1]: 'yes', [o2]: 'no' } });
ok(r.data.best.length === 1 && r.data.best[0] === o1, `いちばん集まりやすい日＝12/20（${r.data.best}）`);
r = await B.put(`/api/polls/${P.id}/answer`, { answers: { [o1]: 'no', [o2]: 'yes' } });
ok(r.data.counts[o1].yes === 1 && r.data.counts[o1].no === 1 && r.data.voters.length === 2, '回答を変えると上書き（重複しない）');
ok((await C.put(`/api/polls/${P.id}/answer`, { answers: { [o1]: 'yes' } })).status === 404, 'グループ外は答えられない');
ok((await B.patch(`/api/polls/${P.id}`, { title: '乗っ取り' })).status === 403, '主催者以外は変更できない');
ok((await B.post(`/api/polls/${P.id}/decide`, { optionId: o1 })).status === 403, '主催者以外は決められない');

console.log('■ 招待リンク（アカウントなし）');
const token = P.link.split('/p/')[1];
r = await X.get(`/api/p/${token}`);
ok(r.status === 200 && r.data.title === '忘年会' && r.data.total === 2, 'リンクで開ける');
ok(!JSON.stringify(r.data).includes('ゆうと') && !r.data.voters, 'ほかの回答者の名前は見えない（集計のみ）');
ok(!JSON.stringify(r.data).includes('@example.com'), 'メールアドレスは見えない');
r = await X.post(`/api/p/${token}/answer`, { name: 'たなか', answers: { [o1]: 'yes', [o3]: 'maybe' }, comment: '' });
ok(r.status === 200 && r.data.key && r.data.me && r.data.me.name === 'たなか', '名前を入れて回答／変更用の鍵を受け取る');
const gkey = r.data.key;
r = await X.post(`/api/p/${token}/answer`, { name: 'たなか', answers: { [o1]: 'maybe' }, key: gkey });
ok(r.status === 200 && r.data.total === 3 && !r.data.key, '同じ鍵で回答を変更（人数は増えない）');
r = await X.get(`/api/p/${token}`, { 'x-guest-key': gkey });
ok(r.data.me && r.data.me.answers[o1] === 'maybe', '自分の回答だけは読み戻せる');
ok((await X.post(`/api/p/${token}/answer`, { name: '', answers: { [o1]: 'yes' } })).status === 400, '名前なしは回答できない');
r = await A.get(`/api/polls/${P.id}`);
ok(r.data.voters.some((v) => v.kind === 'guest' && v.name === 'たなか'), '主催者にはリンクで答えた人の名前が見える');
ok((await X.get(`/api/p/${'0'.repeat(36)}`)).status === 404, 'でたらめなリンクは開けない');

console.log('■ 合言葉・無効化・再発行');
r = await A.patch(`/api/polls/${P.id}`, { passcode: 'さくら' });
ok(r.status === 200 && r.data.passcode, '合言葉を設定');
ok((await X.get(`/api/p/${token}`)).status === 401, '合言葉なしでは開けない');
ok((await X.get(`/api/p/${token}`, { 'x-poll-pass': encodeURIComponent('もみじ') })).status === 401, '違う合言葉では開けない');
ok((await X.get(`/api/p/${token}`, { 'x-poll-pass': encodeURIComponent('さくら') })).status === 200, '正しい合言葉で開ける');
ok((await X.post(`/api/p/${token}/answer`, { name: 'すずき', answers: { [o1]: 'yes' } })).status === 401, '合言葉なしでは回答できない');
r = await A.patch(`/api/polls/${P.id}`, { link: 'renew' });
const token2 = r.data.link.split('/p/')[1];
ok(token2 !== token && (await X.get(`/api/p/${token}`)).status === 404, '新しいリンクにすると前のリンクは使えない');
r = await A.patch(`/api/polls/${P.id}`, { link: 'off' });
ok(!r.data.linkOn && (await X.get(`/api/p/${token2}`, { 'x-poll-pass': encodeURIComponent('さくら') })).status === 404, 'リンクを無効にすると開けない');

console.log('■ 候補の追加・削除・締め切り');
r = await A.patch(`/api/polls/${P.id}`, { addOptions: [{ date: '2027-01-09', start: '12:00', end: '15:00' }, { date: '2026-12-20', start: '18:00', end: '22:00' }] });
ok(r.data.options.length === 4, '候補を追加（同じ候補は重ならない）');
const o4 = r.data.options.find((o) => o.date === '2027-01-09').id;
r = await A.patch(`/api/polls/${P.id}`, { removeOptions: [o4] });
ok(r.data.options.length === 3, '候補を削除');
r = await A.patch(`/api/polls/${P.id}`, { status: 'closed' });
ok(r.data.status === 'closed' && (await B.put(`/api/polls/${P.id}/answer`, { answers: { [o1]: 'yes' } })).status === 400, '締め切ると回答できない');
await A.patch(`/api/polls/${P.id}`, { status: 'open' });

console.log('■ 決める → 予定になる');
r = await A.post(`/api/polls/${P.id}/decide`, { optionId: o2 });
ok(r.status === 200 && r.data.status === 'decided' && r.data.decided === o2 && r.data.eventId, '日程を決定');
const evId = r.data.eventId;
const evA = (await A.get('/api/sync')).data.events.find((e) => e.id === evId);
ok(evA && evA.title === '忘年会' && evA.date === '2026-12-26' && evA.start === '19:00' && evA.end === '22:00' && evA.loc === '渋谷', '主催者の予定に登録（日時・場所）');
ok(evA && evA.vis === 'groups' && evA.groups.includes(g.id), '聞いたグループに共有');
ok((await B.get('/api/sync')).data.events.some((e) => e.id === evId), 'メンバーのカレンダーにも出る');
ok(!(await C.get('/api/sync')).data.events.some((e) => e.id === evId), 'グループ外には出ない');
ok((await B.put(`/api/polls/${P.id}/answer`, { answers: { [o1]: 'yes' } })).status === 400, '決定後は回答できない');

console.log('■ 退出・削除');
const P2 = (await A.post('/api/polls', { title: 'ランチ', options: [{ date: '2027-01-10' }], targets: { groups: [g.id] } })).data;
ok((await B.get(`/api/polls/${P2.id}`)).status === 200, '退出前は見える');
await B.post(`/api/groups/${g.id}/leave`);
ok((await B.get(`/api/polls/${P2.id}`)).status === 404, 'グループから退出すると見えなくなる');
ok((await B.get('/api/sync')).data.polls.every((p) => p.id !== P2.id), '退出後は同期にも出ない');
ok((await A.del(`/api/polls/${P2.id}`)).status === 200 && (await A.get(`/api/polls/${P2.id}`)).status === 404, '主催者が削除できる');

// ---------- 画面 ----------
console.log('■ 画面：つくる→答える→決める／リンクで答える');
const D = client();
await D.post('/api/register', { email: `pd-${rnd}@example.com`, password: 'password-d', name: 'はると' });
const E = client();
await E.post('/api/register', { email: `pe-${rnd}@example.com`, password: 'password-e', name: 'さくら' });
const g2 = (await D.post('/api/groups', { name: '家族', kind: 'family' })).data;
const inv2 = (await D.post(`/api/groups/${g2.id}/invites`, { role: 'editor' })).data;
await E.post('/api/invites/accept', { token: inv2.url.split('/i/')[1] });
const browser = await chromium.launch();
const errors = [];
async function pageFor(cl) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  if (cl) { const [k, v] = cl.cookie().split('='); await ctx.addCookies([{ name: k, value: v, url: BASE }]); }
  await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(e.message));
  return pg;
}
const pd = await pageFor(D);
await pd.goto(BASE + '/');
await pd.waitForSelector('.tabbar');
await pd.evaluate(() => [...document.querySelectorAll('.tabbar button')].find((b) => b.textContent.includes('共有')).click());
await pd.waitForSelector('text=日程調整');
await pd.click('.sec:has-text("日程調整") button:has-text("つくる")');
await pd.fill('input[placeholder="例：忘年会、ごはん"]', 'お正月の集まり');
await pd.fill('input[aria-label="候補の日付"]', '2027-01-02');
await pd.click('button:has-text("候補に追加")');
await pd.fill('input[aria-label="候補の日付"]', '2027-01-03');
await pd.click('button:has-text("候補に追加")');
ok((await pd.locator('.poll-cand').count()) === 2, '候補を2件追加');
await pd.click('.chip:has-text("家族")');
await pd.locator('input[aria-label="リンクで聞く"]').check({ force: true });
ok(await pd.locator('input[aria-label="リンクで聞く"]').isChecked(), 'リンクで聞くをオン');
await pd.click('.sheet-f button:has-text("つくって聞く")');
await pd.waitForSelector('.poll-opt');
ok((await pd.locator('.poll-opt').count()) === 2, '作成後に回答画面が開く');
const linkVal = await pd.inputValue('input[aria-label="招待リンク"]');
ok(/\/p\/[0-9a-f]{36}$/.test(linkVal), '招待リンクが表示される');
await pd.locator('.poll-opt').nth(0).locator('.po-a.yes').click();
await pd.waitForTimeout(800);
ok(await pd.locator('.poll-opt').nth(0).locator('.po-a.yes').getAttribute('aria-pressed') === 'true', 'ワンタップで「参加できる」');
ok(await pd.locator('.poll-opt').nth(0).evaluate((el) => el.classList.contains('best')), 'いちばん集まりやすい日が強調される');
await pd.screenshot({ path: '/tmp/claude-0/s/329010631094/scratchpad/poll-owner.png' });

// メンバー（さくら）が答える
const pe = await pageFor(E);
await pe.goto(BASE + '/');
await pe.waitForSelector('.tabbar');
await pe.evaluate(() => [...document.querySelectorAll('.tabbar button')].find((b) => b.textContent.includes('共有')).click());
await pe.waitForSelector('.poll-todo');
ok(true, 'メンバーの共有タブに「未回答」が出る');
await pe.click('.rowi:has-text("お正月の集まり")');
await pe.waitForSelector('.poll-opt');
await pe.locator('.poll-opt').nth(1).locator('.po-a.yes').click();
await pe.locator('.poll-opt').nth(0).locator('.po-a.maybe').click();
await pe.waitForTimeout(1200);
const pid = (await D.get('/api/polls')).data.polls.find((p) => p.title === 'お正月の集まり').id;
let pv = (await D.get(`/api/polls/${pid}`)).data;
ok(pv.counts[pv.options[1].id].yes === 1 && pv.counts[pv.options[0].id].maybe === 1, 'メンバーの回答がサーバーに保存される');

// リンクで答える（ログインしていない人）
const px = await pageFor(null);
await px.goto(linkVal);
await px.waitForSelector('.poll-opt');
ok(!(await px.content()).includes('さくら') || !(await px.locator('.po-who').count()), 'リンクの画面にほかの人の名前は出ない');
await px.locator('.poll-opt').nth(1).locator('.po-a.yes').click();
await px.fill('input[autocomplete="nickname"]', 'おばあちゃん');
await px.click('.sheet-f button:has-text("回答する")');
await px.waitForSelector('text=回答しました');
ok(true, 'ログインなしで回答できる');
await px.screenshot({ path: '/tmp/claude-0/s/329010631094/scratchpad/poll-guest.png' });
await px.reload();
await px.waitForSelector('.poll-opt');
ok(await px.locator('.sheet-f button:has-text("回答を更新する")').count() === 1, 'もう一度開くと自分の回答を変更できる');

// 主催者が決める
await pd.reload();
await pd.waitForSelector('.tabbar');
await pd.evaluate(() => [...document.querySelectorAll('.tabbar button')].find((b) => b.textContent.includes('共有')).click());
await pd.click('.rowi:has-text("お正月の集まり")');
await pd.waitForSelector('.poll-opt');
ok(await pd.locator('.poll-opt').nth(1).evaluate((el) => el.classList.contains('best')), '回答が集まった日（1/3）が強調に変わる');
ok((await pd.locator('.po-who').nth(1).textContent()).includes('おばあちゃん（リンク）'), '主催者にはリンクで答えた人の名前が見える');
await pd.locator('.poll-opt').nth(1).locator('button:has-text("この日に決める")').click();
await pd.click('.sheet-f button:has-text("この日に決める")');
await pd.waitForSelector('text=に決まりました');
ok(true, '決定すると「決まりました」と表示');
pv = (await E.get('/api/sync')).data;
ok(pv.events.some((e) => e.title === 'お正月の集まり' && e.date === '2027-01-03'), 'メンバーのカレンダーに予定が入る');
await pd.screenshot({ path: '/tmp/claude-0/s/329010631094/scratchpad/poll-decided.png' });
ok(!errors.length, `画面のエラーなし ${errors.join(' / ')}`);
await browser.close();

// 後始末（テスト用アカウントを削除）
for (const [cl, pw] of [[A, 'password-a'], [B, 'password-b'], [C, 'password-c'], [D, 'password-d'], [E, 'password-e']]) await cl.post('/api/account/delete', { password: pw });
console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
