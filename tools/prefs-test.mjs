// 表示設定（prefs）の一部を変えても、ほかの表示設定が消えないか：node tools/prefs-test.mjs <base>
// 架空のアカウントを作り、最後に削除する
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8787';
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { failN++; console.log('  ✗', m); } };
let cookie = '';
const call = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null) };
};
const rnd = Math.random().toString(36).slice(2, 8);
const pw = 'prefs-test-' + rnd;
await call('POST', '/api/register', { email: `prefs-${rnd}@example.com`, password: pw, name: '確認用' });
await call('PUT', '/api/settings', { settings: { onboarded: true, prefs: { weather: false, weekStart: 1, textSize: 'large' } } });
const b = await chromium.launch();
try {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  const [k, v] = cookie.split('=');
  await ctx.addCookies([{ name: k, value: v, url: base }]);
  await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_first_saved', '1'); });
  const page = await ctx.newPage();
  // 通信が遅い環境を再現：受信（/api/sync）の結果を 1.5 秒遅れて画面に届ける
  await page.route('**/api/sync*', async (route) => { const res = await route.fetch(); const body = await res.text(); await new Promise((ok) => setTimeout(ok, 1500)); await route.fulfill({ response: res, body }); });
  console.log('■ 予定を保存したあとも表示設定が残る（受信が遅い場合）');
  await page.goto(base + '/');
  await page.waitForSelector('.fab');
  await page.waitForTimeout(3500);
  await page.click('nav >> text=カレンダー');
  await page.click('.fab');
  await page.waitForTimeout(500);
  await page.locator('.sheet input').first().fill('確認用の予定');
  await page.click('.sheet-f .btn.primary');
  // 端末への書き込みは少し遅れて行われるので、記録されるまで待つ（最大10秒）
  await page.waitForFunction(() => { try { return !!JSON.parse(localStorage.getItem('mc2_acct')).settings.prefs.lastCat; } catch { return false; } }, null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('mc2_acct') || '{}').settings.prefs);
  const server = (await call('GET', '/api/sync')).data.settings.prefs;
  ok(local.weather === false && local.weekStart === 1 && local.textSize === 'large' && !!local.lastCat, `端末：ほかの表示設定が残る（${JSON.stringify(local)}）`);
  ok(server.weather === false && server.weekStart === 1 && server.textSize === 'large' && !!server.lastCat, 'サーバー：ほかの表示設定が残る');
} finally {
  await b.close();
  await call('POST', '/api/account/delete', { password: pw });
}
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
