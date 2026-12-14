// 表示設定（prefs）の一部を変えても、ほかの表示設定が消えないか：node tools/prefs-test.mjs <base>
// 架空のアカウントを作り、最後に削除する
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8787';
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { failN++; console.log('  ✗', m); } };
const keep = (p) => !!p && p.weather === false && p.weekStart === 1 && p.textSize === 'large' && !!p.lastCat;

async function scenario(title, { syncDelay, waitAfterFab }) {
  console.log('■ ' + title);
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
    // 通信が遅い環境を再現：受信（/api/sync）の結果を遅れて画面に届ける
    await page.route('**/api/sync*', async (route) => { try { const res = await route.fetch(); const body = await res.text(); await new Promise((r) => setTimeout(r, syncDelay)); await route.fulfill({ response: res, body }); } catch { /* テスト終了で閉じた後の通信は無視 */ } });
    await page.goto(base + '/');
    await page.waitForSelector('.fab');
    await page.waitForTimeout(waitAfterFab);
    await page.click('nav >> text=カレンダー');
    await page.click('.fab');
    await page.waitForTimeout(500);
    await page.locator('.sheet input').first().fill('確認用の予定');
    await page.click('.sheet-f .btn.primary');
    // 端末とサーバーの両方に、ほかの表示設定と lastCat がそろうまで待つ（最大 受信の遅れ＋15秒）
    const until = Date.now() + syncDelay + 15000;
    let local = null, server = null;
    while (Date.now() < until) {
      local = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('mc2_acct')).settings.prefs; } catch { return null; } });
      server = (await call('GET', '/api/sync')).data?.settings?.prefs;
      if (keep(local) && keep(server)) break;
      await page.waitForTimeout(1000);
    }
    ok(keep(local), `端末：ほかの表示設定が残る（${JSON.stringify(local)}）`);
    ok(keep(server), `サーバー：ほかの表示設定が残る（${JSON.stringify(server)}）`);
    // 画面にも反映されている（週の始まりが月曜）
    const head = await page.evaluate(() => { const e = document.querySelector('.wk-head div'); return e ? e.textContent : ''; });
    ok(head === '月', `画面：週の始まりが月曜のまま（${head}）`);
  } finally {
    for (const c of b.contexts()) for (const p of c.pages()) await p.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await b.close();
    await call('POST', '/api/account/delete', { password: pw });
  }
}

await scenario('受信が少し遅い：受信のあとで予定を保存', { syncDelay: 1500, waitAfterFab: 3500 });
await scenario('受信がとても遅い：受信が終わる前に予定を保存', { syncDelay: 6000, waitAfterFab: 300 });
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
