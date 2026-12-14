// Phase 3 のテスト（架空のアカウントのみ）：node tools/phase3-test.mjs [baseUrl] [screenshotDir]
// やりたいことリスト（権限・画像・退出・削除・予定にする）、今日のまとめ、給料見込み、来月へのコピー、確定した期間、テンプレートの並び替え
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/phase3';
mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}, raw = false) => {
    const res = await fetch(BASE + path, { method, headers: { ...(raw ? {} : { 'content-type': 'application/json' }), 'x-mc': '1', cookie, ...headers }, body: raw ? body : body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('json')) { try { data = await res.json(); } catch {} } else { data = new Uint8Array(await res.arrayBuffer()); }
    return { status: res.status, data, type: ct };
  };
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p), raw: (m, p, bytes, type) => call(m, p, bytes, { 'content-type': type }, true), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client(), C = client(), V = client();
await A.post('/api/register', { email: `w3a-${rnd}@example.com`, password: 'password-a', name: 'あおい' });
await B.post('/api/register', { email: `w3b-${rnd}@example.com`, password: 'password-b', name: 'ゆうと' });
await C.post('/api/register', { email: `w3c-${rnd}@example.com`, password: 'password-c', name: 'みさき' });
await V.post('/api/register', { email: `w3v-${rnd}@example.com`, password: 'password-v', name: 'みるだけ' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const join = async (who, role) => { const inv = (await A.post(`/api/groups/${g.id}/invites`, { role })).data; await who.post('/api/invites/accept', { token: inv.url.split('/i/')[1] }); };
await join(B, 'editor');
await join(V, 'viewer');

// ---------- 1. やりたいこと（API） ----------
console.log('■ やりたいこと：追加と見える範囲');
let r = await A.post(`/api/groups/${g.id}/wishes`, { title: '海の見えるカフェ', cat: 'cafe', place: '鎌倉', url: 'https://example.com/cafe', memo: 'テラス席' });
ok(r.status === 201 && r.data.wish.title === '海の見えるカフェ' && r.data.wish.byName === 'あおい', `追加できる（${r.status}）`);
const W1 = r.data.wish;
ok((await A.post(`/api/groups/${g.id}/wishes`, { title: '' })).status === 400, 'タイトルなしは追加できない');
ok((await A.post(`/api/groups/${g.id}/wishes`, { title: 'x', url: 'javascript:alert(1)' })).status === 400, 'http(s) 以外のURLは受け付けない');
r = await B.post(`/api/groups/${g.id}/wishes`, { title: '映画「架空の星」', cat: 'movie' });
ok(r.status === 201, 'メンバー（ゆうと）も追加できる');
const W2 = r.data.wish;
ok((await V.post(`/api/groups/${g.id}/wishes`, { title: '閲覧のみ' })).status === 403, '閲覧のみのメンバーは追加できない');
r = await V.get(`/api/groups/${g.id}/wishes`);
ok(r.status === 200 && r.data.wishes.length === 2 && r.data.canEdit === false, '閲覧のみのメンバーは見るだけ');
ok((await C.get(`/api/groups/${g.id}/wishes`)).status === 404, 'グループ外（みさき）は見られない');
ok((await C.patch(`/api/wishes/${W1.id}`, { done: true })).status === 404, 'グループ外は変更できない');
ok((await V.patch(`/api/wishes/${W1.id}`, { done: true })).status === 403, '閲覧のみは完了にできない');
const grp = (await B.get('/api/sync')).data.groups.find((x) => x.id === g.id);
ok(grp && grp.wishes && grp.wishes.open === 2, `グループ一覧に件数（やりたい ${grp && grp.wishes && grp.wishes.open}件）`);

console.log('■ 完了・予定にする・削除の権限');
r = await B.patch(`/api/wishes/${W1.id}`, { done: true });
ok(r.status === 200 && r.data.wish.done && r.data.wish.doneBy === bId, '完了にできる（だれが完了にしたかも残る）');
r = await A.patch(`/api/wishes/${W1.id}`, { done: false, eventId: 'e-test-1', eventDate: '2027-01-10' });
ok(!r.data.wish.done && r.data.wish.eventId === 'e-test-1' && r.data.wish.eventDate === '2027-01-10', '未完了に戻す・予定にした印を付ける');
ok((await B.del(`/api/wishes/${W1.id}`)).status === 403, '人が追加したものは、管理者以外は削除できない');

console.log('■ 画像');
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(200).fill(7)]);
r = await A.raw('PUT', `/api/wishes/${W1.id}/image`, jpg, 'image/jpeg');
ok(r.status === 200 && r.data.wish.image && r.data.wish.imgVer === 1, '画像を追加できる');
r = await B.get(`/api/wishes/${W1.id}/image`);
ok(r.status === 200 && r.type.startsWith('image/jpeg') && r.data.length === jpg.length, 'メンバーは画像を見られる');
ok((await C.get(`/api/wishes/${W1.id}/image`)).status === 404, 'グループ外は画像を見られない');
ok((await A.raw('PUT', `/api/wishes/${W1.id}/image`, new TextEncoder().encode('<svg onload=alert(1)>'), 'image/jpeg')).status === 400, '画像でないもの（SVGなど）は受け付けない');
ok((await A.raw('PUT', `/api/wishes/${W1.id}/image`, new Uint8Array(800 * 1024).fill(0xff), 'image/jpeg')).status === 413, '大きすぎる画像は受け付けない');
ok((await V.raw('PUT', `/api/wishes/${W1.id}/image`, jpg, 'image/jpeg')).status === 403, '閲覧のみは画像を変えられない');
r = await A.del(`/api/wishes/${W1.id}/image`);
ok(r.status === 200 && !r.data.wish.image && (await B.get(`/api/wishes/${W1.id}/image`)).status === 404, '画像を外すと見られなくなる');

console.log('■ 退出・アカウント削除・グループ削除');
await V.post(`/api/groups/${g.id}/leave`);
ok((await V.get(`/api/groups/${g.id}/wishes`)).status === 404, '退出したら見られない');
const W3 = (await B.post(`/api/groups/${g.id}/wishes`, { title: 'ゆうとの追加' })).data.wish;
await B.raw('PUT', `/api/wishes/${W3.id}/image`, jpg, 'image/jpeg');
ok((await A.del(`/api/wishes/${W2.id}`)).status === 200, '管理者は削除できる');
const g2 = (await A.post('/api/groups', { name: '消すグループ', kind: 'friends' })).data;
const W4 = (await A.post(`/api/groups/${g2.id}/wishes`, { title: '消える予定のもの' })).data.wish;
await A.del(`/api/groups/${g2.id}`);
ok((await A.patch(`/api/wishes/${W4.id}`, { done: true })).status === 404, 'グループを削除すると、リストも消える');

// ---------- 2. 画面の準備（予定・シフト・共有） ----------
const pad = (n) => String(n).padStart(2, '0');
const jst = new Date(Date.now() + 9 * 3600000);
const today = `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())}`;
const addD = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
const ev = (o) => ({ id: sid(), kind: 'event', title: '', date: today, endDate: today, allDay: false, start: '10:00', end: '11:00', cat: 'private', loc: '', memo: '', vis: 'private', meta: {}, src: 'app', ...o });
const shifts = [
  ev({ kind: 'shift', title: '通し', date: today, endDate: today, start: '00:00', end: '23:55', cat: 'work', meta: { short: '通', color: 'yellow', isOff: false }, src: 'shift' }),
  ev({ title: '美容院', date: addD(today, 1), endDate: addD(today, 1), start: '10:00', end: '11:00' }),
  ev({ kind: 'shift', title: '早番', date: '2027-01-05', endDate: '2027-01-05', start: '09:00', end: '18:20', cat: 'work', loc: '駅前店', meta: { short: 'A', color: 'yellow', isOff: false, brk: 60 }, src: 'shift' }),
  ev({ kind: 'shift', title: '夜勤', date: '2027-01-06', endDate: '2027-01-07', start: '22:00', end: '07:00', cat: 'work', meta: { short: '夜', color: 'purple', isOff: false, brk: 60 }, src: 'shift' }),
  ev({ kind: 'shift', title: '休日', date: '2027-01-07', endDate: '2027-01-07', allDay: true, start: '', end: '', cat: 'holiday', meta: { short: '休', color: 'gray', isOff: true }, src: 'shift' }),
];
await A.post('/api/events/batch', { ops: shifts.map((event) => ({ op: 'upsert', event })) });
await A.put('/api/settings', { settings: { pay: { on: true, wage: 1000, wages: { '駅前店': 1200 }, closeDay: 0, payDay: 25, payMonth: 1, night: true, ot: true, trans: 500 } } });
// ゆうと → あおい にシフトを共有して、今日のシフトを入れる
await B.put('/api/shift-shares', { targets: [{ type: 'user', id: aId }], level: 'full', from: addD(today, -7), auto: true });
await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: ev({ kind: 'shift', title: '遅番', date: today, endDate: today, start: '13:00', end: '22:00', cat: 'work', meta: { short: 'C', color: 'blue', isOff: false }, src: 'shift' }) }] });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const [ck, cv] = A.cookie().split('=');
await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_first_shift', '1'); localStorage.setItem('mc2_first_saved', '1'); });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
if (process.env.DEBUG) page.on('request', (r) => { if (/\/api\//.test(r.url())) console.log('   [req]', r.method(), r.url().replace(/^https?:\/\/[^/]+/, '')); });
if (process.env.DEBUG) page.on('response', async (r) => { if (/\/api\/(wishes|groups)/.test(r.url())) console.log('   [res]', r.request().method(), r.url().replace(/^https?:\/\/[^/]+/, ''), r.status(), r.status() >= 400 ? await r.text().catch(() => '') : ''); });
const wait = (ms) => page.waitForTimeout(ms);
const top = () => page.locator('.sheet:not(.leaving)').last();
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });

try {
  // ---------- 3. 今日のまとめ ----------
  console.log('■ 今日のまとめ（予定タブ）');
  await page.goto(BASE + '/');
  await page.waitForSelector('.fab');
  await page.click('nav >> text=予定');
  await page.waitForSelector('.today-brief', { timeout: 15000 });
  await wait(800);
  const brief = await page.textContent('.today-brief');
  ok(/通し/.test(brief) && /(勤務中・終了まであと|おつかれさまでした)/.test(brief), '自分の今日の勤務と残り時間');
  ok(/美容院/.test(brief) && /次の予定・明日 10:00/.test(brief), '次の予定（明日 10:00）');
  ok(/ゆうとさん/.test(brief) && /遅番・13:00〜22:00/.test(brief), '共有されている大切な人の今日の勤務');
  const todayCard = await page.textContent('.agenda-grid .card');
  ok(!/通し/.test(todayCard), '今日のシフトは「今日の予定」に重ねて出さない');
  ok(!(await page.isVisible('text=次のシフト')) || !(await page.textContent('.agenda-grid')).includes('次のシフト通し'), '「次のシフト」に今日の分を重ねない');
  await shot('p3-01-today');

  // ---------- 4. 給料見込み ----------
  console.log('■ 給料見込み');
  await page.goto(BASE + '/?d=2027-01-05');
  await page.waitForSelector('.fab');
  await page.click('nav >> text=シフト');
  await page.waitForSelector('.pay-line');
  const pl = await page.textContent('.pay-line');
  ok(pl.includes('¥20,850') && pl.includes('推定'), `1月の見込み ¥20,850（推定と表示）：${pl.replace(/\s+/g, ' ').slice(0, 60)}`);
  ok(pl.includes('1/1〜1/31') && pl.includes('2/25支給予定'), '期間と支給予定日');
  await page.click('.pay-line');
  await wait(400);
  let ps = await top().textContent();
  ok(ps.includes('税金・社会保険料などは引いておらず') && ps.includes('手取り'), '手取りや給与明細とは違うことを明記');
  ok(ps.includes('¥18,000') && ps.includes('¥1,750') && ps.includes('¥100') && ps.includes('¥1,000'), '内訳（基本・深夜・8時間超・交通費）');
  ok(ps.includes('駅前店の時給'), 'シフトの勤務先ごとに時給を入れられる');
  await shot('p3-02-pay');
  await top().locator('label.field:has-text("締日") select').selectOption('15');
  await wait(300);
  ps = await top().textContent();
  ok(ps.includes('12/16〜1/15の勤務'), '締日を15日にすると 12/16〜1/15');
  await top().locator('label.field:has-text("締日") select').selectOption('0');
  await page.keyboard.press('Escape');
  await wait(400);

  // ---------- 5. 来月にコピー ----------
  console.log('■ 来月にコピー');
  await page.click('.shift-tools .chip:has-text("シフトをコピー")');
  await wait(400);
  ok((await top().textContent()).includes('3日分をコピー'), '1月の3日分（休みも含む）をコピーできる');
  await shot('p3-03-copy');
  await top().locator('.sheet-f .btn.primary').click();
  await wait(1800);
  const feb = (await A.get('/api/sync')).data.events.filter((e) => e.kind === 'shift' && e.date >= '2027-02-01' && e.date <= '2027-02-28').map((e) => `${e.date}:${e.title}${e.endDate !== e.date ? '>' + e.endDate : ''}`).sort();
  ok(JSON.stringify(feb) === JSON.stringify(['2027-02-02:早番', '2027-02-03:夜勤>2027-02-04', '2027-02-04:休日']), `曜日どおり（第1火→第1火）：${feb.join(', ')}`);

  // ---------- 6. 確定した期間 ----------
  console.log('■ 確定した期間・未入力の日');
  await page.click('.shift-tools .chip:has-text("確定にする")');
  await wait(400);
  await top().locator('button:has-text("この期間を確定にする")').click();
  await wait(300);
  await page.keyboard.press('Escape');
  await wait(400);
  ok(await page.isVisible('.fx-badge'), '月に「確定」の印');
  await page.click('.sday:not(.out):has(.n:text-is("12"))');
  await page.click('.palette .tchip:has(.s:text-is("早"))');
  await wait(400);
  ok((await top().textContent()).includes('確定したシフトの期間です'), '確定した期間に登録しようとすると確認が出る');
  await top().locator('.sheet-f button:has-text("キャンセル")').click();
  await wait(1200);
  const jan12 = (await A.get('/api/sync')).data.events.filter((e) => e.date === '2027-01-12' && e.kind === 'shift');
  ok(jan12.length === 0, 'キャンセルすると登録しない');
  const un = await page.textContent('.shift-tools .chip:has-text("未入力の日")');
  ok(/未入力の日 28日/.test(un), `未入力の日を数える（${un.trim()}）`);
  await page.click('.shift-tools .chip:has-text("未入力の日")');
  await wait(300);
  ok((await page.textContent('.pl-h')).includes('28日を選択中'), '未入力の日をまとめて選べる');
  await page.click('.pl-h button:has-text("選択を解除")');

  // ---------- 7. 並び替え ----------
  console.log('■ テンプレートの並び替え・よく使う順');
  const before = (await A.get('/api/sync')).data.settings.templates.map((t) => t.name);
  await page.click('.sec:has-text("テンプレート") button:has-text("並び替え")');
  await wait(300);
  await page.click(`button[aria-label="${before[1]}を上へ"]`);
  await wait(1500);
  const after = (await A.get('/api/sync')).data.settings.templates.map((t) => t.name);
  ok(after[0] === before[1] && after[1] === before[0], `上へ移動（${after.slice(0, 2).join('・')}）`);
  await page.click('label:has-text("よく使うものを先頭に表示") .switch, label:has-text("よく使うものを先頭に表示") input');
  await wait(1500);
  ok((await A.get('/api/sync')).data.settings.prefs.tplByUse === true, '「よく使う順」を保存');
  await shot('p3-04-reorder');
  await page.click('.sec:has-text("テンプレート") button:has-text("完了")');

  // ---------- 8. やりたいことの画面 ----------
  console.log('■ やりたいこと（画面）');
  await page.click('nav >> text=共有');
  await page.waitForSelector('.group-card');
  ok((await page.textContent('.group-card')).includes('やりたいこと'), 'グループのカードに件数');
  await page.click('.group-card');
  await wait(400);
  await top().locator('button:has-text("やりたいこと")').click();
  await page.waitForSelector('.wish-list');
  await wait(300);
  ok((await top().textContent()).includes('海の見えるカフェ') && (await top().textContent()).includes('ゆうとの追加'), 'グループのリストが見える');
  await top().locator('.sheet-f button:has-text("追加する")').click();
  await wait(300);
  await top().locator('input[placeholder^="例：海の見える"]').fill('ラーメン屋「架空軒」');
  await top().locator('.chip:has-text("ごはん")').click();
  await top().locator('input[placeholder^="例：鎌倉"]').fill('渋谷');
  await top().locator('input[type=url]').fill('example.com/ramen');
  await top().locator('input[type=file]').setInputFiles('public/icons/icon-192.png');
  await wait(800);
  ok(await top().locator('.wish-imgedit img').isVisible(), '画像を選ぶとプレビュー');
  await top().locator('.sheet-f .btn.primary').click();
  await page.waitForSelector('.wish-row:has-text("架空軒") img.wish-thumb', { timeout: 15000 });
  ok(true, '追加すると一覧に出る（画像つき）');
  await shot('p3-05-wishes');
  await top().locator('.wish-row:has-text("映画") .wish-check').count().then((n) => ok(n === 0, '削除したものは出ない'));
  await top().locator('.wish-row:has-text("架空軒") .wish-main').click();
  await wait(500);
  const dt = await top().textContent();
  ok(dt.includes('渋谷') && dt.includes('example.com/ramen') && dt.includes('あおいさんが追加'), '詳細：場所・URL・追加した人');
  await top().locator('button:has-text("日付を決めて予定にする")').click();
  await wait(500);
  const titleIn = await top().locator('input').first().inputValue();
  ok(titleIn === 'ラーメン屋「架空軒」', `予定の画面にタイトルが入る（${titleIn}）`);
  await top().locator('.sheet-f .btn.primary:has-text("登録する")').click();
  await page.waitForFunction(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s && s.textContent.includes('に予定があります'); }, null, { timeout: 10000 }).catch(() => {});
  ok((await top().textContent()).includes('に予定があります'), '予定にすると「予定があります」と表示');
  await shot('p3-06-wish-event');
  const evs = (await A.get('/api/sync')).data.events.filter((e) => e.title === 'ラーメン屋「架空軒」');
  ok(evs.length === 1 && evs[0].groups.includes(g.id) && evs[0].loc === '渋谷' && evs[0].meta.url === 'https://example.com/ramen', '予定はこのグループに共有・場所とURLつき');
  const wl = (await B.get(`/api/groups/${g.id}/wishes`)).data.wishes.find((w) => w.title === 'ラーメン屋「架空軒」');
  ok(wl && wl.image && wl.eventId === evs[0].id, 'ゆうとからも画像つき・予定ありで見える');
  ok((await B.get('/api/sync')).data.events.some((e) => e.id === evs[0].id), 'ゆうとのカレンダーにも予定が見える');
  await top().locator('.sheet-f button:has-text("完了にする")').click();
  await wait(800);
  if (process.env.DEBUG) await shot('p3-06b-done');
  await page.keyboard.press('Escape');
  await wait(400);
  ok(await page.isVisible('.wish-list'), 'Esc で閉じるのは、いちばん上のシートだけ');
  await top().locator('.seg button:has-text("完了")').click();
  await wait(300);
  ok((await top().textContent()).includes('架空軒'), '完了にすると「完了」に移る');
} catch (e) { failN++; console.log('  ✗ 例外:', e.message.split('\n')[0]); await shot('p3-error').catch(() => {}); }
ok(!errors.length, `画面のエラーなし ${errors.slice(0, 2).join(' / ')}`);
await browser.close();

console.log('■ アカウント削除');
const wB = (await B.get(`/api/groups/${g.id}/wishes`)).data.wishes.filter((w) => w.by === bId).map((w) => w.id);
await B.post('/api/account/delete', { password: 'password-b' });
const left = (await A.get(`/api/groups/${g.id}/wishes`)).data.wishes;
ok(wB.length > 0 && !left.some((w) => wB.includes(w.id)), '削除したアカウントが追加したもの（画像も）は消える');
for (const [who, pw] of [[A, 'password-a'], [C, 'password-c'], [V, 'password-v']]) await who.post('/api/account/delete', { password: pw });
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
