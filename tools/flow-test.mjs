// 画面操作のテスト（iPhoneサイズ）：node tools/flow-test.mjs <demo.json> <outDir>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const demo = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const OUT = process.argv[3];
mkdirSync(OUT, { recursive: true });
const base = demo.base;
const host = new URL(base).hostname;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const browser = await chromium.launch();
const errors = [];
const newPage = async (ctxOpt = {}, cookie) => {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...ctxOpt });
  if (cookie) await ctx.addCookies([{ name: 'mc_session', value: cookie.split('=')[1], domain: host, path: '/' }]);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  return { ctx, page };
};
const wait = (p, ms = 350) => p.waitForTimeout(ms);
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });

// ---------- 1. はじめての人（ログインなし） ----------
console.log('■ はじめての人');
{
  const { ctx, page } = await newPage();
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await wait(page, 1200);
  ok(await page.isVisible('.tut'), '使い方が表示される');
  await shot(page, 'f01-tutorial');
  ok(await page.isVisible('.tut-guest'), 'ログインなしで使うときの注意（この端末だけに保存・機種変更）が出る');
  await page.click('text=次へ'); await wait(page);
  ok((await page.$$('.fs-list li')).length === 5, 'はじめにやること（5つ）が出る');
  await shot(page, 'f01b-first-steps');
  await page.click('text=ログインせずに使う'); await wait(page, 500);
  ok(!(await page.isVisible('.tut')), '使い方を閉じられる');

  // シフトをワンタップで
  await page.click('.tabbar button >> nth=2'); await wait(page);
  const sel0 = await page.textContent('.palette .pl-h .grow');
  await page.click('.palette .tchip >> nth=0'); await wait(page, 500);
  ok((await page.$$('.sday .sc')).length === 1, 'テンプレートをタップでシフトが1件入る');
  const sel1 = await page.textContent('.palette .pl-h .grow');
  ok(sel0 !== sel1, 'タップ後に次の日へ進む');
  await page.click('.palette .tchip >> nth=4'); await wait(page, 500);
  ok((await page.$$('.sday .sc')).length === 2, '続けて「休み」を登録');
  await shot(page, 'f02-shift-onetap');
  // まとめて
  await page.click('.shift-card .seg button >> nth=1'); await wait(page);
  // シフトがまだない日を3日選ぶ（今日の日付によっては、上のワンタップで入れた日と重なるため）
  const days = [];
  for (const d of (await page.$$('.sday:not(.out)')).slice(10)) { if (!(await d.$('.sc'))) days.push(d); if (days.length === 3) break; }
  await days[0].click(); await days[1].click(); await days[2].click();
  await page.click('.palette .tchip >> nth=2'); await wait(page, 500);
  ok((await page.$$('.sday .sc')).length === 5, 'まとめて3日に「遅番」');
  await shot(page, 'f03-shift-bulk');
  // 元に戻す
  const undo = await page.$('.toast button');
  if (undo) { await undo.click(); await wait(page, 400); }
  ok((await page.$$('.sday .sc')).length === 2, '「元に戻す」で3件が消える');

  // 予定を追加
  await page.click('.tabbar button >> nth=1'); await wait(page);
  await page.click('.fab'); await wait(page, 500);
  await page.fill('.sheet input.title-input, .sheet input[placeholder="タイトル"]', 'テスト予定');
  await page.click('.sheet-f .btn.primary'); await wait(page, 600);
  ok((await page.textContent('.day-panel')).includes('テスト予定'), '予定を登録すると選んだ日に表示される');
  // 長押しメニュー
  const row = await page.$('.day-panel .ev:has-text("テスト予定")');
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await wait(page, 300);
  const box = await row.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 20); await page.mouse.down(); await wait(page, 700); await page.mouse.up();
  await wait(page, 300);
  ok(await page.isVisible('.menu'), '長押しでメニュー（編集・複製・削除）');
  await shot(page, 'f04-longpress');
  await page.click('.menu button:has-text("複製")'); await wait(page, 600);
  if (await page.isVisible('.sheet-f .btn.primary')) { await page.click('.sheet-f .btn.primary'); await wait(page, 500); }
  ok((await page.$$('.day-panel .ev:has-text("テスト予定")')).length === 2, '複製できる');
  // 再読み込みしても残る（端末内保存）
  await page.reload({ waitUntil: 'networkidle' }); await wait(page, 800);
  ok((await page.textContent('.day-panel')).includes('テスト予定'), 'ログインなしでも再読み込み後に残る');

  // 登録してアップロード
  await page.click('.topbar .icon-btn[aria-label="設定・アカウント"]'); await wait(page, 500);
  await shot(page, 'f05-settings-guest');
  await page.click('.sheet button:has-text("ログイン・新規登録")'); await wait(page, 500);
  await page.click('.sheet .seg button:has-text("新規登録")').catch(() => {});
  await wait(page, 200);
  const r = Math.random().toString(36).slice(2, 7);
  await page.fill('.sheet input[autocomplete="name"], .sheet input[placeholder*="名前"]', 'テスト').catch(() => {});
  await page.fill('.sheet input[type="email"]', `flow-${r}@example.com`);
  await page.fill('.sheet input[autocomplete="new-password"], .sheet input[type="password"]', 'flow-password-1');
  await page.click('.sheet-f .btn.primary'); await wait(page, 1500);
  await shot(page, 'f06-after-register');
  const up = await page.$('.sheet-f button:text-is("保存する")');
  ok(!!up, 'この端末の予定をアカウントに移す案内が出る');
  if (up) { await up.click(); await wait(page, 1500); }
  ok(await page.$('.rc-code'), '続けて復元コード（パスワードを忘れたとき用）を表示');
  await shot(page, 'f06b-recovery');
  if (await page.$('.rc-code')) { await page.click('.sheet-f .btn.primary'); await wait(page, 600); }
  const sync = await page.evaluate(async () => (await fetch('/api/sync', { headers: { 'x-mc': '1' } })).json());
  ok(sync.events && sync.events.filter((e) => e.title === 'テスト予定').length === 2, 'ログイン前の予定がサーバーに保存される');
  ok(sync.events && sync.events.filter((e) => e.kind === 'shift').length === 2, 'ログイン前のシフトもサーバーに保存される');
  await ctx.close();
}

// ---------- 2. デモユーザー（共有） ----------
console.log('■ 共有・設定（デモユーザー）');
{
  const { ctx, page } = await newPage({}, demo.cookieA);
  await ctx.addInitScript(() => localStorage.setItem('mc2_onboarded', '1'));
  await page.goto(base + '/', { waitUntil: 'networkidle' }); await wait(page, 1000);
  // カレンダーの切り替え
  await page.click('.scope-btn'); await wait(page, 400);
  await shot(page, 'f07-scope');
  await page.click('.sheet .cal-list button:has-text("カフェ駅前店")'); await wait(page, 600);
  ok((await page.textContent('.scope-btn')).includes('カフェ駅前店'), '職場グループに切り替え');
  await shot(page, 'f08-work-scope');
  await page.click('.scope-btn'); await wait(page, 300);
  await page.click('.sheet .cal-list button:has-text("すべての予定")'); await wait(page, 400);
  // 恋人の予定の詳細
  await page.click('.dcell[aria-label^="12月16日"]', { position: { x: 12, y: 8 } }); await wait(page, 400);
  const prow = await page.$('.day-panel .ev:has-text("出張")');
  ok(!!prow, '恋人の共有予定が表示される');
  if (prow) { await prow.click(); await wait(page, 600); await shot(page, 'f09-partner-event'); await page.keyboard.press('Escape'); await wait(page, 300); }
  // 共有タブ
  await page.click('.tabbar button >> nth=3'); await wait(page, 500);
  await page.click('.group-card:has-text("ふたり")'); await wait(page, 600);
  await shot(page, 'f10-group');
  await page.click('.sheet button:has-text("メンバーを招待する")'); await wait(page, 600);
  await shot(page, 'f11-invite-create');
  const mk = await page.$('.sheet button:has-text("招待リンクをつくる")');
  if (mk) { await mk.click(); await wait(page, 1000); }
  ok(await page.isVisible('.sheet .qr svg, .sheet .qr img'), '招待のQRコードが表示される');
  await shot(page, 'f12-invite-qr');
  await page.keyboard.press('Escape'); await wait(page, 300);
  await page.keyboard.press('Escape'); await wait(page, 300);
  // 空き日検索
  await page.click('.ai-card:has-text("空き日")'); await wait(page, 600);
  await shot(page, 'f13-avail');
  await page.click('.sheet button:has-text("ふたりの全員")'); await wait(page, 200);
  const go = await page.$('.sheet button:has-text("さがす")');
  if (go) { await go.click(); await wait(page, 1500); }
  await shot(page, 'f14-avail-result');
  ok((await page.$$('.sheet .av-item')).length > 0, '空き日の候補が表示される');
  await page.keyboard.press('Escape'); await wait(page, 300);
  // 職場のシフト表
  await page.click('.tabbar button >> nth=2'); await wait(page, 500);
  const roster = await page.$('.rowi:has-text("カフェ駅前店")');
  if (roster) { await roster.click(); await wait(page, 1000); await shot(page, 'f15-roster'); await page.keyboard.press('Escape'); await wait(page, 300); }
  ok(!!roster, '職場のシフト表を開ける');
  // シフト表の読み取り（画面だけ）
  await page.click('.ai-card'); await wait(page, 600);
  await shot(page, 'f16-reader');
  const file = await page.$('.sheet input[type="file"][accept*="image"]:not([capture])');
  if (file) {
    await file.setInputFiles(process.argv[4] || `${OUT}/../shift-table.png`);
    await wait(page, 1200);
    await shot(page, 'f17-reader-crop');
  }
  ok(!!file, '写真を選んで読み取り画面へ');
  await page.keyboard.press('Escape'); await wait(page, 300);
  // 設定
  await page.click('.topbar .icon-btn[aria-label="設定・アカウント"]'); await wait(page, 500);
  await shot(page, 'f18-settings');
  await page.click('.sheet .set-row:has-text("ほかのカレンダーと連携")'); await wait(page, 500);
  await shot(page, 'f19-external');
  await ctx.close();
}

// ---------- 3. PC ----------
console.log('■ PC');
{
  const { ctx, page } = await newPage({ ...{ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, userAgent: undefined } }, demo.cookieA);
  await ctx.addInitScript(() => localStorage.setItem('mc2_onboarded', '1'));
  await page.goto(base + '/', { waitUntil: 'networkidle' }); await wait(page, 1000);
  await page.click('.cal-head .seg button >> nth=1'); await wait(page, 500);
  await shot(page, 'f20-pc-week');
  await page.click('.side-nav button >> nth=0'); await wait(page, 500);
  await shot(page, 'f21-pc-agenda');
  await ctx.close();
}
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (errors.length) console.log('console errors:\n' + [...new Set(errors)].join('\n'));
