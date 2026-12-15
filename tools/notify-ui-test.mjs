// ⑤ 画面のテスト：通知の設定（自分あてのお知らせ）・ログイン前の印の引き継ぎ・バックアップからの印の復元
// 架空のアカウントのみ。プレビューでも実行できる（通知の送信はしない）
// node tools/notify-ui-test.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/nui';
mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
const rnd = Math.random().toString(36).slice(2, 8);
const pad = (n) => String(n).padStart(2, '0');
const day = (n) => { const d = new Date(Date.now() + 9 * 3600e3 + n * 86400e3); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const browser = await chromium.launch();
const errors = [];
const newPage = async (init) => {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  await ctx.addInitScript(init || (() => {}));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page };
};
const api = (page, method, path, body) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json', 'x-mc': '1' }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json(); } catch {} return { status: r.status, data: d }; }, [method, path, body]);
// プレビューでは同期に数秒かかり、開いた直後の再描画で設定が閉じることがあるため、開けたことを確かめてからすすむ
const openSettings = async (page) => {
  for (let i = 0; i < 3; i++) {
    await page.click('[aria-label="設定・アカウント"]');
    if (await page.waitForSelector('.sheet .set-row', { timeout: 5000 }).then(() => true, () => false)) { await page.waitForTimeout(400); return; }
  }
};

console.log('■ ログイン前の「空き日」の印も、アカウントに移す（すでにある印は上書きしない）');
const gEv = { id: `g${rnd}e1`, kind: 'event', title: 'ログイン前の予定', date: day(4), endDate: day(4), allDay: true, start: '', end: '', cat: 'private', loc: '', memo: '', vis: 'private', groups: [], members: [], busyGroups: [], notify: [], meta: {}, src: 'app', exdates: [], rrule: null };
const marks = { [day(6)]: 'free', [day(7)]: 'busy', [day(8)]: 'free' };
const { ctx: c1, page: p1 } = await newPage(new Function(`if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_guest', JSON.stringify(${JSON.stringify({ events: { [gEv.id]: gEv }, dayMarks: marks })})); }`));
await p1.goto(BASE + '/');
await p1.waitForSelector('.fab');
const email = `nui-${rnd}@example.com`;
ok((await api(p1, 'POST', '/api/register', { email, password: 'password-nui', name: 'みお' })).status === 201, '架空のアカウントを登録');
// アカウント側に、先に1日だけ別の印を付けておく
await api(p1, 'PUT', '/api/daymarks', { dates: [day(8)], mark: 'busy' });
await p1.reload();
await p1.waitForSelector('.fab');
await p1.waitForTimeout(1500);
await openSettings(p1);
await p1.click('.set-row:has-text("ログイン前の予定")');
await p1.click('.dialog button:has-text("保存する"), .sheet button:has-text("保存する")');
await p1.waitForTimeout(3000);
const s1 = (await api(p1, 'GET', '/api/sync')).data;
ok(s1.events.some((e) => e.title === 'ログイン前の予定'), 'ログイン前の予定を移した');
ok(s1.dayMarks[day(6)] === 'free' && s1.dayMarks[day(7)] === 'busy', `ログイン前の印も移した ${JSON.stringify(s1.dayMarks)}`);
ok(s1.dayMarks[day(8)] === 'busy', 'アカウントに先にあった印は上書きしない');

console.log('■ バックアップから印を復元（印のない日だけ）');
const backup = { app: 'minimum-calendar', version: 2, events: [], settings: {}, dayMarks: { [day(10)]: 'free', [day(6)]: 'busy' } };
await p1.keyboard.press('Escape'); await p1.waitForTimeout(400);
await p1.goto(BASE + '/');
await p1.waitForSelector('.fab');
await openSettings(p1);
await p1.click('.set-row:has-text("バックアップ")');
await p1.waitForTimeout(400);
await p1.setInputFiles('input[type="file"][accept=".json,application/json"]', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
await p1.waitForSelector('text=空き日などの印1日分');
ok(true, '確認画面に「空き日などの印1日分」（印のない日の分だけ）');
await p1.click('button:has-text("復元する")');
await p1.waitForTimeout(2500);
const s2 = (await api(p1, 'GET', '/api/sync')).data;
ok(s2.dayMarks[day(10)] === 'free', 'バックアップの印を復元');
ok(s2.dayMarks[day(6)] === 'free', 'すでにある印は上書きしない');
await c1.close();

console.log('■ 通知の設定：自分あてのお知らせ（初期はオフ）');
const { ctx: c2, page: p2 } = await newPage(() => { localStorage.setItem('mc2_onboarded', '1'); });
await p2.goto(BASE + '/');
await p2.waitForSelector('.fab');
await api(p2, 'POST', '/api/login', { email, password: 'password-nui' });
await p2.reload();
await p2.waitForSelector('.fab');
await p2.waitForTimeout(1200);
await openSettings(p2);
await p2.click('.set-row:has-text("通知")');
await p2.waitForSelector('text=自分あてのお知らせ');
const sw = (label) => p2.locator(`[role="switch"][aria-label="${label}"], input[aria-label="${label}"]`).first();
const isOn = async (label) => { const el = sw(label); const a = await el.getAttribute('aria-checked'); return a != null ? a === 'true' : el.isChecked(); };
ok(await p2.locator('text=シフトの変更').count() >= 1, '共有のお知らせに「シフトの変更」がある');
ok(!(await isOn('来月のシフトの入力忘れ')) && !(await isOn('来週のまとめ')) && !(await isOn('雨や雪の日の朝')), '自分あてのお知らせは、初期はすべてオフ');
await p2.screenshot({ path: `${OUT}/notify-off.png` });
await sw('来週のまとめ').click();
await sw('来月のシフトの入力忘れ').click();
await p2.waitForTimeout(300);
await p2.click('.seg button:has-text("月末")');
// 天気の地域を選んでいないときは、地域を選ぶ画面を開く
await sw('雨や雪の日の朝').click();
await p2.waitForTimeout(600);
ok(await p2.locator('.sheet:has-text("地域")').count() >= 1, '天気の地域が未設定なら、地域を選ぶ画面を開く（勝手に現在地を使わない）');
await p2.waitForTimeout(1500);
const s3 = (await api(p2, 'GET', '/api/sync')).data.settings.prefs;
ok(s3.notifyTypes.digest === true && s3.notifyTypes.remind === true && s3.remindDay === 'last', `選んだ内容がアカウントに保存される ${JSON.stringify({ t: s3.notifyTypes, d: s3.remindDay })}`);
ok(!s3.notifyTypes.weather && !s3.wxNotify, '地域を選ぶまで、天気のお知らせはオンにならない');
await c2.close();

const { ctx: c3, page: p3 } = await newPage(() => {
  localStorage.setItem('mc2_onboarded', '1');
  localStorage.setItem('mc2_wx', JSON.stringify({ region: { mode: 'manual', name: '千代田区', pref: '東京都', lat: 35.694, lon: 139.753, at: Date.now() }, cells: {} }));
});
await p3.goto(BASE + '/');
await p3.waitForSelector('.fab');
await api(p3, 'POST', '/api/login', { email, password: 'password-nui' });
await p3.reload();
await p3.waitForSelector('.fab');
await p3.waitForTimeout(1200);
await openSettings(p3);
await p3.click('.set-row:has-text("通知")');
await p3.waitForSelector('text=自分あてのお知らせ');
await p3.locator('[aria-label="雨や雪の日の朝"]').first().click();
await p3.waitForTimeout(400);
ok(await p3.locator('text=千代田区の予報が雨・雪のときだけ').count() === 1, '天気の設定で選んだ地域を使う');
ok(await p3.locator('text=現在地を追い続けることはありません').count() >= 1, '現在地を追い続けないことを表示');
await p3.click('.seg button:has-text("6時")');
await p3.waitForTimeout(1500);
await p3.screenshot({ path: `${OUT}/notify-on.png` });
const s4 = (await api(p3, 'GET', '/api/sync')).data.settings.prefs;
ok(s4.notifyTypes.weather === true && s4.wxNotify && s4.wxNotify.lat === 35.7 && s4.wxNotify.lon === 139.8 && s4.wxHour === 6, `地域は約10km単位に丸めて保存 ${JSON.stringify(s4.wxNotify)}`);
ok(s4.notifyTypes.digest === true, 'ほかの設定はそのまま');

console.log('■ はじめにやること（設定からもう一度開ける）');
await p3.keyboard.press('Escape'); await p3.waitForTimeout(400);
await p3.goto(BASE + '/');
await p3.waitForSelector('.fab');
await openSettings(p3);
await p3.click('.set-row:has-text("はじめにやること")');
await p3.waitForSelector('.fs-list');
const done = await p3.locator('.fs-list li.done').count();
ok(done >= 2, `済んだもの（予定・天気）に印が付く：${done}件`);
ok(await p3.locator('.fs-list li:has-text("ホーム画面に追加する")').count() === 1, 'ホーム画面への追加の案内がある');
await p3.click('.fs-row:has-text("シフトを入力する")');
await p3.waitForTimeout(600);
ok(await p3.locator('.tabbar button.on:has-text("シフト")').count() === 1, '項目を押すと、その画面へ進む');
await p3.screenshot({ path: `${OUT}/after-step.png` });
await api(p3, 'POST', '/api/account/delete', { password: 'password-nui' });
await c3.close();
ok(!errors.length, `画面のエラーなし ${errors.join(' / ')}`);
await browser.close();
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
