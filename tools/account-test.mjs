// アカウントと同期の信頼性テスト（架空のアカウントのみ）：node tools/account-test.mjs <base> <outDir>
// 復元コードでのパスワード再設定・ほかの端末のログアウト・競合の検出・同期状態の表示・バックアップ
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/acct';
mkdirSync(OUT, { recursive: true });
const host = new URL(BASE).hostname;
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { failN++; console.log('  ✗', m); } };
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data, cookie: sc };
  };
  return { call, cookie: () => cookie, setCookie: (c) => { cookie = c; }, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}) };
}
const rnd = Math.random().toString(36).slice(2, 8);
const email = `acc-${rnd}@example.com`;

console.log('■ 登録と復元コード');
const A = client();
let r = await A.post('/api/register', { email, password: 'password-1', name: 'テスト' });
const code1 = r.data.recoveryCode;
ok(r.status === 201 && /^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/.test(code1 || ''), `登録すると復元コードが1回だけ返る（${code1 && code1.slice(0, 4)}-…）`);
ok(!!r.data.me.recoveryAt, '作成日時がわかる');
ok(!(await A.get('/api/me')).data.me.recoveryCode, '2回目以降はコードを返さない');
ok(!JSON.stringify((await A.get('/api/sync')).data).includes(code1), '同期データにもコードは含まれない');

const B = client(); // 同じ人の別の端末
await B.post('/api/login', { email, password: 'password-1' });
ok((await B.get('/api/sync')).status === 200, '別の端末でログイン');

console.log('■ 競合の防止（同じ予定を2台で編集）');
const ev = { id: `c${rnd}x1`, kind: 'event', title: '映画', date: '2026-12-24', endDate: '2026-12-24', allDay: false, start: '18:00', end: '20:00', cat: 'date', vis: 'private' };
r = await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: ev, base: null }] });
ok(r.data.results[0].status === 'ok', 'A が予定を作成');
const seenB = (await B.get('/api/sync')).data.events.find((e) => e.id === ev.id);
const seenA = (await A.get('/api/sync')).data.events.find((e) => e.id === ev.id);
r = await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...ev, title: '映画（レイト）' }, base: seenA.upd }] });
ok(r.data.results[0].status === 'ok', 'A が最新の状態から編集 → 保存できる');
r = await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...ev, title: 'カフェ' }, base: seenB.upd }] });
ok(r.data.results[0].status === 'conflict', 'B が古い状態から編集 → 競合として止める（上書きしない）');
let now = (await A.get('/api/sync')).data.events.find((e) => e.id === ev.id);
ok(now.title === '映画（レイト）', 'サーバーには A の変更が残っている');
r = await B.post('/api/events/batch', { ops: [{ op: 'delete', id: ev.id, base: seenB.upd }] });
ok(r.data.results[0].status === 'conflict', '古い状態からの削除も止める');
r = await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...ev, title: 'カフェ' }, base: seenB.upd, force: true }] });
ok(r.data.results[0].status === 'ok', '「自分の変更で上書き」を選んだ場合だけ上書き');
r = await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...ev, title: '古い端末' } }] });
ok(r.data.results[0].status === 'ok', '基準のない古い端末からの送信は従来どおり受け付ける（互換）');
r = await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: ev, base: null }, { op: 'upsert', event: ev, base: null }] });
ok(r.data.results.every((x) => x.status === 'ok') && (await A.get('/api/sync')).data.events.filter((e) => e.id === ev.id).length === 1, '同じ予定を2回送っても重複しない');

console.log('■ 復元コードでパスワードを再設定');
const X = client();
r = await X.post('/api/password/reset', { email, code: 'AAAA-BBBB-CCCC-DDDD-EEEE', password: 'password-2' });
ok(r.status === 401 && /復元コード/.test(r.data.error || r.data.message || ''), '違うコードは受け付けない');
r = await X.post('/api/password/reset', { email: `none-${rnd}@example.com`, code: code1, password: 'password-2' });
ok(r.status === 401, '登録のないメールアドレスでも同じエラー（登録の有無を明かさない）');
r = await X.post('/api/password/reset', { email, code: code1.toLowerCase().replace(/-/g, ' '), password: 'short' });
ok(r.status === 400, '新しいパスワードが短いと再設定しない');
r = await X.post('/api/password/reset', { email, code: code1.toLowerCase().replace(/-/g, ' '), password: 'password-2' });
const code2 = r.data.recoveryCode;
ok(r.status === 200 && r.data.me.email === email, '正しいコードで再設定（小文字・区切りの違いは許容）');
ok(code2 && code2 !== code1, '使ったコードは無効になり、新しいコードを発行');
ok((await X.get('/api/sync')).status === 200, '再設定した端末はそのままログイン');
ok((await A.get('/api/sync')).status === 401 && (await B.get('/api/sync')).status === 401, 'ほかの端末（A・B）はログアウトされる');
ok((await A.get('/api/me')).data.me === null, 'ログアウトされた端末は「未ログイン」として扱う');
r = await client().post('/api/password/reset', { email, code: code1, password: 'password-3' });
ok(r.status === 401, '使い終わったコードはもう使えない');
ok((await client().post('/api/login', { email, password: 'password-1' })).status === 401, '古いパスワードではログインできない');
const D = client();
ok((await D.post('/api/login', { email, password: 'password-2' })).status === 200, '新しいパスワードでログインできる');
ok((await D.get('/api/sync')).data.events.some((e) => e.id === ev.id), '予定は消えていない');

console.log('■ 復元コードの作り直し・パスワード変更');
r = await D.post('/api/recovery', { password: 'wrong-pass' });
ok(r.status === 401, '作り直しにはパスワードが必要');
r = await D.post('/api/recovery', { password: 'password-2' });
const code3 = r.data.code;
ok(r.status === 200 && code3 && code3 !== code2, '新しいコードを作成');
ok((await client().post('/api/password/reset', { email, code: code2, password: 'password-9' })).status === 401, '前のコードは無効');
const E = client();
await E.post('/api/login', { email, password: 'password-2' });
r = await D.post('/api/password', { current: 'password-2', next: 'password-4', logoutOthers: true });
ok(r.status === 200 && (await D.get('/api/sync')).status === 200, 'パスワード変更（ほかの端末をログアウト）：この端末はログインのまま');
ok((await E.get('/api/sync')).status === 401, 'ほかの端末はログアウト');
const F = client();
await F.post('/api/login', { email, password: 'password-4' });
r = await D.post('/api/password', { current: 'password-4', next: 'password-5' });
ok(r.status === 200 && (await F.get('/api/sync')).status === 200, 'ログアウトを選ばなければ、ほかの端末はそのまま');

console.log('■ 総当たりの防止・メール');
const victim = client();
const vmail = `acv-${rnd}@example.com`;
await victim.post('/api/register', { email: vmail, password: 'password-v', name: 'v' });
let last;
for (let i = 0; i < 6; i++) last = await client().post('/api/password/reset', { email: vmail, code: `ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZ${i + 2}`, password: 'password-x' });
ok(last.status === 429, '同じメールアドレスへの試行は5回で止める');
r = await client().post('/api/password/forgot', { email: vmail });
const cfg = (await client().get('/api/config')).data;
ok(cfg.mailReset === false && r.status === 400, 'メール送信サービス未設定のときは、メールでの再設定を出さない');

console.log('■ 画面：登録時の復元コード・同期状態・競合・再設定・バックアップ');
const browser = await chromium.launch();
const errors = [];
const ctxOpt = { ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo', acceptDownloads: true };
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text()); });
};
const wait = (p, ms = 450) => p.waitForTimeout(ms);
const skipTut = async (page) => { const s = await page.$('.sheet button:has-text("スキップ")'); if (s) { await s.click(); await wait(page, 500); } };

// 1) 登録すると復元コードが表示される
let ctx = await browser.newContext(ctxOpt);
let page = await ctx.newPage(); watch(page);
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await wait(page, 1000); await skipTut(page);
await page.click('button[aria-label="設定・アカウント"]'); await wait(page);
await page.click('.sheet button:has-text("ログイン・新規登録")'); await wait(page);
await page.click('.sheet .seg button:has-text("新規登録")'); await wait(page, 250);
const uiMail = `acu-${rnd}@example.com`;
await page.fill('.sheet input[autocomplete="nickname"]', 'はると');
await page.fill('.sheet input[type="email"]', uiMail);
await page.fill('.sheet input[autocomplete="new-password"]', 'password-u1');
await page.click('.sheet .btn.primary:has-text("登録する")');
await page.waitForSelector('.rc-code', { timeout: 8000 }).catch(() => {});
const uiCode = (await page.textContent('.rc-code').catch(() => '') || '').trim();
ok(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/.test(uiCode), '登録すると復元コードの画面が出る');
await page.screenshot({ path: `${OUT}/a01-recovery.png` });
const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
await page.click('.rc-code + .row button:has-text("ファイルに保存")');
const dlf = await dl;
ok(dlf && /recovery/.test(dlf.suggestedFilename()), '復元コードをファイルに保存できる');
await page.click('.sheet .btn.primary:has-text("保存しました")'); await wait(page, 600);
const closeAll = async (pg) => { for (let i = 0; i < 4 && (await pg.$('.sheet')); i++) { await pg.click('.sheet >> nth=-1 >> button[aria-label="閉じる"]').catch(() => {}); await wait(pg, 450); } };
await closeAll(page);

// 2) 同期状態：予定を作ると「保存済み」、オフラインでは「オフライン」と未送信件数
const addEvent = async (pg, title) => {
  await pg.click('.fab'); await wait(pg, 600);
  await pg.fill('.sheet input.title-input, .sheet input[placeholder="タイトル"]', title);
  await pg.click('.sheet-f .btn.primary'); await wait(pg, 300);
};
await addEvent(page, 'テスト予定1');
await page.waitForSelector('.sync-pill.s-saved', { timeout: 6000 }).catch(() => {});
ok(await page.$('.sync-pill.s-saved'), '送信が終わると「保存済み」を表示');
await page.waitForTimeout(3200);
ok(!(await page.$('.sync-pill')), '「保存済み」はしばらくすると消える（常設しない）');
await ctx.setOffline(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await wait(page, 300);
await addEvent(page, 'オフラインの予定');
await wait(page, 600);
const offTxt = await page.textContent('.sync-pill').catch(() => '');
ok(/オフライン/.test(offTxt) && /1/.test(offTxt), `オフラインと未送信件数を表示（${offTxt.trim()}）`);
await page.screenshot({ path: `${OUT}/a02-offline.png` });
await ctx.setOffline(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForSelector('.sync-pill.s-saved', { timeout: 8000 }).catch(() => {});
ok(await page.$('.sync-pill.s-saved'), 'つながると自動で送信して「保存済み」');
const U = client();
await U.post('/api/login', { email: uiMail, password: 'password-u1' });
ok((await U.get('/api/sync')).data.events.some((e) => e.title === 'オフラインの予定'), 'オフライン中の予定もサーバーに届いた');

// 3) 競合：別の端末（API）で先に変更 → この端末の変更は止まり、上書きを選べる
const target = (await U.get('/api/sync')).data.events.find((e) => e.title === 'テスト予定1');
await U.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...target, title: 'ほかの端末で変更' }, base: target.upd }] });
await page.click('.day-panel .ev:has-text("テスト予定1")').catch(() => {}); // 画面は古いまま
await wait(page, 600);
const editBtn = await page.$('.sheet button:has-text("編集")');
if (editBtn) { await editBtn.click(); await wait(page, 500); }
await page.fill('.sheet input.title-input, .sheet input[placeholder="タイトル"]', 'この端末で変更');
await page.click('.sheet-f .btn.primary');
await page.waitForSelector('.toast button:has-text("自分の変更で上書き")', { timeout: 8000 }).catch(() => {});
ok(await page.$('.toast button:has-text("自分の変更で上書き")'), '競合を知らせ、「自分の変更で上書き」を選べる');
await page.screenshot({ path: `${OUT}/a03-conflict.png` });
let srv = (await U.get('/api/sync')).data.events.find((e) => e.id === target.id);
ok(srv.title === 'ほかの端末で変更', '選ぶまでは、先に保存された変更を残す');
await wait(page, 1500);
ok(await page.$(`text=ほかの端末で変更`), '画面は最新の内容に更新');
await page.click('.toast button:has-text("自分の変更で上書き")');
await wait(page, 2500);
srv = (await U.get('/api/sync')).data.events.find((e) => e.id === target.id);
ok(srv.title === 'この端末で変更', '上書きを選ぶと、この端末の内容で保存');

// 4) バックアップの保存
await page.click('button[aria-label="設定・アカウント"]'); await wait(page);
ok(await page.$('.sheet .set-row:has-text("復元コード")'), '設定に「復元コード」がある');
await page.click('.sheet .set-row:has-text("バックアップ")'); await wait(page);
const dl2 = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
await page.click('.sheet .set-row:has-text("自分の予定")');
const bk = await dl2;
let backupPath = null;
if (bk) { backupPath = `${OUT}/backup.json`; await bk.saveAs(backupPath); }
const bj = backupPath ? JSON.parse(readFileSync(backupPath, 'utf8')) : null;
ok(bj && bj.app === 'minimum-calendar' && bj.events.some((e) => e.title === 'オフラインの予定'), 'バックアップに自分の予定が入っている');
ok(bj && !JSON.stringify(bj).includes('_pending') && !JSON.stringify(bj).includes(uiMail), 'バックアップに内部情報・メールアドレスは入れない');
await ctx.close();

// 5) ログインしていない端末に復元 → 予定が戻る（既存の予定は変えない）
ctx = await browser.newContext(ctxOpt);
page = await ctx.newPage(); watch(page);
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await wait(page, 1000); await skipTut(page);
await page.click('button[aria-label="設定・アカウント"]'); await wait(page);
await page.click('.sheet .set-row:has-text("バックアップ")'); await wait(page);
if (backupPath) await page.setInputFiles('.sheet input[type="file"][accept*="json"]', backupPath);
await wait(page, 600);
const msg = await page.textContent('.sheet:last-of-type').catch(() => '');
ok(/予定\d+件/.test(msg || ''), '復元の確認画面に件数を表示');
await page.click('.sheet .btn:has-text("復元する")').catch(() => {});
await wait(page, 800);
const restored = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('mc2_guest') || '{}').events || {}).map((e) => e.title));
ok(restored.includes('オフラインの予定'), 'ログインしていない端末にも復元できる');
await ctx.close();

// 6) パスワードを忘れた場合（画面）
ctx = await browser.newContext(ctxOpt);
page = await ctx.newPage(); watch(page);
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await wait(page, 1000); await skipTut(page);
await page.click('button[aria-label="設定・アカウント"]'); await wait(page);
await page.click('.sheet button:has-text("ログイン・新規登録")'); await wait(page);
await page.click('.sheet button:has-text("パスワードを忘れた場合")'); await wait(page, 700);
await page.fill('.sheet input[type="email"]', uiMail);
await page.fill('.sheet input[placeholder^="XXXX"]', uiCode);
await page.fill('.sheet input[autocomplete="new-password"]', 'password-u2');
await page.screenshot({ path: `${OUT}/a04-forgot.png` });
await page.click('.sheet .btn.primary:has-text("パスワードを再設定")');
await page.waitForSelector('.rc-code', { timeout: 8000 }).catch(() => {});
const uiCode2 = (await page.textContent('.rc-code').catch(() => '') || '').trim();
ok(uiCode2 && uiCode2 !== uiCode, '再設定するとログインし、新しい復元コードを表示');
await page.click('.sheet .btn.primary').catch(() => {});
await wait(page, 600);
ok((await U.get('/api/sync')).status === 401, '再設定前にログインしていた端末はログアウト');
ok((await client().post('/api/login', { email: uiMail, password: 'password-u2' })).status === 200, '新しいパスワードでログインできる');
await ctx.close();
await browser.close();

ok(errors.length === 0, `画面のエラーなし${errors.length ? '：' + errors.slice(0, 3).join(' / ') : ''}`);
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
