// 天気の画面テスト：node tools/weather-test.mjs <base> <outDir>
// 位置情報：許可／拒否／取得失敗、天気API：成功／エラー／古いデータ
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/wx';
mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const browser = await chromium.launch();
const errors = [];
const FUKUOKA = { latitude: 33.5902, longitude: 130.4017 };
const newPage = async (opt = {}) => {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...opt });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const skip = await page.$('.sheet button:has-text("スキップ"), .tut button:has-text("ログインせずに使う")');
  if (skip) { await skip.click(); await page.waitForTimeout(600); }
  return { ctx, page };
};
const wait = (p, ms = 400) => p.waitForTimeout(ms);
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const tab = (p, i) => p.click(`.tabbar button >> nth=${i}`);
const jst = (d = 0) => new Date(Date.now() + 9 * 3600e3 + d * 86400e3).toISOString().slice(0, 10);

console.log('■ 位置情報を許可');
{
  const { ctx, page } = await newPage({ permissions: ['geolocation'], geolocation: FUKUOKA });
  await tab(page, 0); await wait(page);
  ok(await page.isVisible('.wx-setup'), '予定タブに「天気を表示する地域を設定」が出る（勝手に位置情報を取らない）');
  await shot(page, 'w01-setup');
  await page.click('.wx-setup'); await wait(page);
  ok(await page.isVisible('.sheet:has-text("天気の地域")'), '地域の設定を開ける');
  ok((await page.textContent('.sheet')).includes('共有グループのメンバーには公開されません'), '位置情報の扱いを説明している');
  await shot(page, 'w02-region');
  await page.click('.sheet button:has-text("現在地を使う")');
  await page.waitForSelector('.wx-today-row', { timeout: 15000 }).catch(() => {});
  await wait(page, 600);
  const t = (await page.textContent('.wx-today').catch(() => '')) || '';
  ok(/福岡市(中央|博多)区/.test(t), '現在地から地域名（福岡市の区）を表示: ' + t.slice(0, 40));
  ok(/最高/.test(t) && /最低/.test(t) && /降水/.test(t), '今日の最高・最低・降水確率を表示');
  ok(/\d+°/.test(await page.textContent('.wx-today .now').catch(() => '')), '現在の気温を表示');
  ok(await page.isVisible('.wx-today .wx-attr'), '出典（Open-Meteo）のリンクを表示');
  await page.click('.wx-today-row'); await wait(page);
  ok((await page.$$('.wx-today .wx-h')).length > 0, 'タップで時間ごとの予報がひらく');
  await shot(page, 'w03-today');
  const ls = await page.evaluate(() => localStorage.getItem('mc2_wx') || '');
  const reg = JSON.parse(ls).region || {};
  ok(/福岡市/.test(reg.name) && String(reg.lat).length <= 4 && String(reg.lon).length <= 5, `端末に保存するのは粗い位置だけ（${reg.lat}, ${reg.lon}）`);

  // 月のカレンダー
  await tab(page, 1); await wait(page, 600);
  const cells = await page.$$eval('.dcell', (els) => els.map((e) => ({ d: e.getAttribute('data-date') || '', label: e.getAttribute('aria-label') || '', wx: !!e.querySelector('.cwx') })));
  const withWx = cells.filter((c) => c.wx).length;
  ok(withWx >= 1 && withWx <= 10, `予報がある日だけ天気アイコン（${withWx}日）`);
  const todayIdx = await page.$$eval('.dcell', (els) => els.findIndex((e) => e.classList.contains('today')));
  const pastWx = cells.slice(0, Math.max(0, todayIdx)).some((c) => c.wx);
  ok(!pastWx, '過去の日には天気を表示しない');
  await shot(page, 'w04-month');
  // 日付をタップ → 1行の天気 → タップで時間ごと
  const tomorrow = await page.$('.dcell.today + .dcell');
  if (tomorrow) { await tomorrow.click(); await wait(page, 500); }
  ok(await page.isVisible('.wx-box .wx-row'), '選んだ日の天気を1行で表示');
  await page.click('.wx-box .wx-row'); await wait(page);
  ok((await page.$$('.wx-box .wx-h')).length >= 4, 'タップで時間ごとの天気・気温・降水確率・風');
  await page.evaluate(() => document.querySelector('.wx-box').scrollIntoView({ block: 'center' }));
  await shot(page, 'w05-day-open');
  // 週表示
  // スマホは「表示」ボタンのメニューから、PCは切り替えボタンから
  const setView = async (lb) => {
    if (await page.isVisible('.view-btn')) { await page.click('.view-btn'); await wait(page, 300); await page.click(`.menu button:has-text("${lb}")`); }
    else await page.click(`.cal-head .seg button:text-is("${lb}")`);
  };
  await setView('週');
  await wait(page, 600);
  const wk = await page.$$('.wv-head .wkwx:not(.empty)');
  ok(wk.length >= 1, `週表示に天気・最高/最低（${wk.length}日）`);
  await shot(page, 'w06-week');
  await setView('月'); await wait(page, 400);

  // 予定の場所の天気
  await page.click('.fab'); await wait(page, 500);
  await page.fill('.sheet input[placeholder="タイトル"]', 'イタリアン');
  await page.click('.sheet button:has-text("場所・通知")').catch(() => {}); await wait(page, 300);
  await page.fill('.sheet input[placeholder="場所を入力"]', '天神');
  await page.click('.sheet-f .btn.primary'); await wait(page, 700);
  await page.click('.day-panel .ev:has-text("イタリアン")'); await wait(page, 600);
  ok(await page.isVisible('.sheet:has-text("予定の詳細"), .sheet .ev-wx'), 'タップで予定の詳細がひらく');
  ok(await page.isVisible('.sheet a:has-text("地図で開く")'), '地図アプリで開くリンク');
  const evwx0 = await page.textContent('.sheet .ev-wx');
  ok(evwx0.includes('この予定の場所の天気を見る') || evwx0.includes('この場所の天気を見る'), '予定の場所の天気は、押したときだけ調べる');
  await page.click('.sheet .ev-wx button:has-text("この予定の場所の天気を見る"), .sheet .ev-wx button:has-text("この場所の天気を見る")');
  await page.waitForSelector('.sheet .place-item', { timeout: 12000 }).catch(() => {});
  const cands = await page.$$eval('.sheet .place-item', (els) => els.map((e) => e.textContent));
  ok(cands.length > 0 && cands[0].includes('福岡'), '候補から選べる（近い順）: ' + cands.slice(0, 3).join(' / '));
  await shot(page, 'w07-ev-candidates');
  await page.click('.sheet .place-item >> nth=0'); await wait(page, 1500);
  const evwx = await page.textContent('.sheet .ev-wx');
  ok(evwx.includes('天神') && evwx.includes('予定の場所'), '対象の地域を明記: ' + evwx.slice(0, 40));
  ok(/時ごろ/.test(evwx), '開始時刻ごろの降水確率を表示');
  await shot(page, 'w08-ev-weather');
  await page.click('.sheet-f button:has-text("編集")'); await wait(page, 600);
  ok(await page.isVisible('.sheet input[placeholder="タイトル"]'), '詳細から編集できる');
  await page.keyboard.press('Escape'); await wait(page, 500);
  await ctx.close();
}

console.log('■ 位置情報を拒否');
{
  const { ctx, page } = await newPage({ permissions: [] });
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (ok, ng) => setTimeout(() => ng({ code: 1, message: 'denied', PERMISSION_DENIED: 1 }), 50);
  });
  await tab(page, 0); await wait(page);
  await page.click('.wx-setup'); await wait(page);
  await page.click('.sheet button:has-text("現在地を使う")'); await wait(page, 800);
  const msg = await page.textContent('.sheet');
  ok(/許可|設定/.test(msg) && /検索|手動|地域/.test(msg), '拒否したときに理由と代わりの方法を表示');
  await shot(page, 'w09-denied');
  // 手動で地域を設定
  await page.fill('.sheet .place-search input', '那覇');
  await page.click('.sheet .place-search button[type=submit]');
  await page.waitForSelector('.sheet .place-item', { timeout: 12000 }).catch(() => {});
  const first = await page.textContent('.sheet .place-item >> nth=0').catch(() => '');
  ok(first.includes('那覇市'), '地域を手動で設定できる（那覇 → ' + first + '）');
  await page.click('.sheet .place-item >> nth=0'); await wait(page, 1500);
  ok((await page.textContent('.wx-today').catch(() => '')).includes('那覇'), '手動で選んだ地域の天気を表示');
  await ctx.close();
}

console.log('■ 位置情報の取得に失敗');
{
  const { ctx, page } = await newPage();
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (ok, ng) => setTimeout(() => ng({ code: 3, message: 'timeout', TIMEOUT: 3 }), 50);
  });
  await tab(page, 0); await wait(page);
  await page.click('.wx-setup'); await wait(page);
  await page.click('.sheet button:has-text("現在地を使う")'); await wait(page, 800);
  ok(await page.isVisible('.sheet p.small'), '失敗したときにメッセージを表示: ' + ((await page.textContent('.sheet p.small').catch(() => '')) || '').slice(0, 40));
  await ctx.close();
}

console.log('■ 天気APIのエラー・古いデータ');
{
  const { ctx, page } = await newPage({ permissions: ['geolocation'], geolocation: FUKUOKA });
  // 1回目：正常に取得
  await tab(page, 0); await wait(page);
  await page.click('.wx-setup'); await wait(page);
  await page.click('.sheet button:has-text("現在地を使う")');
  await page.waitForSelector('.wx-today-row', { timeout: 15000 }).catch(() => {});
  // 取得時刻を5時間前にして、APIをエラーにする
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('mc2_wx'));
    for (const k in s.cells) { s.cells[k].at = Date.now() - 5 * 3600e3; s.cells[k].data.fetchedAt = Date.now() - 5 * 3600e3; }
    localStorage.setItem('mc2_wx', JSON.stringify(s));
  });
  await page.route('**/api/weather**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: '天気を取得できませんでした' }) }));
  await page.reload({ waitUntil: 'networkidle' }); await wait(page, 1500);
  await tab(page, 0); await wait(page, 800);
  const t = (await page.textContent('.wx-today').catch(() => '')) || '';
  ok(/時点の予報です/.test(t), '古いデータは「〇時点の予報です」と明記: ' + t.replace(/\s+/g, ' ').slice(0, 70));
  ok(!(await page.isVisible('.wx-today .now')), '古いときは「現在の気温」を出さない');
  await shot(page, 'w10-stale');
  // キャッシュもない状態でエラー
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('mc2_wx')); s.cells = {}; localStorage.setItem('mc2_wx', JSON.stringify(s)); });
  await page.reload({ waitUntil: 'networkidle' }); await wait(page, 1500);
  await tab(page, 0); await wait(page, 800);
  ok(((await page.textContent('.wx-today').catch(() => '')) || '').includes('取得できませんでした'), 'エラーのときは「取得できませんでした」と再読み込みボタン');
  await shot(page, 'w11-error');
  // 天気をオフ
  await page.unroute('**/api/weather**');
  await ctx.close();
}

console.log('■ 天気をオフにする・地域を削除');
{
  const { ctx, page } = await newPage({ permissions: ['geolocation'], geolocation: FUKUOKA });
  await tab(page, 0); await wait(page);
  await page.click('.wx-setup'); await wait(page);
  await page.click('.sheet button:has-text("現在地を使う")');
  await page.waitForSelector('.wx-today-row', { timeout: 15000 }).catch(() => {});
  await page.click('.wx-today-row'); await wait(page);
  await page.click('.wx-today button:has-text("地域を変更")'); await wait(page);
  await page.click('.sheet button:has-text("位置情報の利用をやめる")'); await wait(page, 600);
  ok(!(await page.evaluate(() => (localStorage.getItem('mc2_wx') || '').includes('福岡'))), '地域を削除すると端末からも消える');
  ok(await page.isVisible('.wx-setup'), '削除後は設定ボタンに戻る');
  await page.click('.wx-setup'); await wait(page);
  await page.click('.sheet .switch input'); await wait(page, 400);
  await page.keyboard.press('Escape'); await wait(page, 400);
  ok(!(await page.isVisible('.wx-setup')) && !(await page.isVisible('.wx-today')), 'オフにすると天気を表示しない');
  await tab(page, 1); await wait(page);
  ok((await page.$$('.cwx')).length === 0, 'オフのとき月のカレンダーにもアイコンなし');
  await ctx.close();
}

console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
console.log('コンソールエラー:', errors.length ? errors : 'なし');
await browser.close();
process.exit(fail ? 1 : 0);
