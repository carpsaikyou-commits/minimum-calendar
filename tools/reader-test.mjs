// シフト表読み取りの画面テスト（本物のAI）：node tools/reader-test.mjs <demo.json> <outDir> <image> <name> <yyyy-mm> <期待31文字>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const [demoPath, OUT, image, name, ym, expected] = process.argv.slice(2);
const demo = JSON.parse(readFileSync(demoPath, 'utf8'));
mkdirSync(OUT, { recursive: true });
const host = new URL(demo.base).hostname;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const b = await chromium.launch();
const ctx = await b.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.addCookies([{ name: 'mc_session', value: demo.cookieA.split('=')[1], domain: host, path: '/' }]);
await ctx.addInitScript(() => localStorage.setItem('mc2_onboarded', '1'));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const wait = (ms = 400) => page.waitForTimeout(ms);
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });

async function readOnce(tag) {
  await page.goto(demo.base + '/', { waitUntil: 'networkidle' }); await wait(1000);
  await page.click('.tabbar button >> nth=2'); await wait();
  await page.click('.ai-card'); await wait(600);
  await page.fill('.sheet input[type="month"]', ym);
  const cb = await page.$('.sheet input[type="checkbox"]');
  if (cb && !(await cb.isChecked())) await cb.check();
  if (tag === 'r1') await shot('r1-source');
  await page.setInputFiles('.sheet input[type="file"][accept*="image"]:not([capture])', image);
  await wait(1200);
  const cb2 = await page.$('.sheet input[type="checkbox"]');
  if (cb2 && !(await cb2.isChecked())) await cb2.check();
  if (tag === 'r1') await shot('r1-crop');
  const t0 = Date.now();
  await page.click('.sheet-f button:has-text("読み取る")');
  await wait(1500);
  if (tag === 'r1') await shot('r1-reading');
  await page.waitForSelector('.sheet .person, .sheet .pv-row', { timeout: 170000 });
  console.log(`  読み取り ${((Date.now() - t0) / 1000).toFixed(0)}秒`);
  if (await page.$('.sheet .person')) {
    if (tag === 'r1') await shot('r1-person');
    const guess = await page.$('.sheet .person:has(.tag)');
    ok(guess && (await guess.textContent()).includes(name), `名前「${name}」が自動で選ばれている`);
    await page.click(`.sheet .person:has-text("${name}")`);
    await wait(600);
  }
}

console.log('■ 1回目の読み取り');
await readOnce('r1');
await shot('r1-preview');
const rows = await page.$$eval('.sheet .pv-row', (els) => els.length);
ok(rows === expected.length, `プレビューに${expected.length}日分（実際 ${rows}）`);
await page.click('.sheet-f button:has-text("まとめて登録")');
await wait(1500);
await shot('r1-done');
await page.click('.sheet-f button:has-text("カレンダーで見る"), .sheet button:has-text("カレンダーで見る")').catch(() => {});
await wait(2500);
await shot('r1-calendar');
const sync = await page.evaluate(async () => (await fetch('/api/sync', { headers: { 'x-mc': '1' } })).json());
const [y, m] = ym.split('-');
const mine = sync.events.filter((e) => e.kind === 'shift' && e.owner === sync.me.id && e.date.startsWith(`${y}-${m}`)).sort((a, b) => (a.date < b.date ? -1 : 1));
ok(mine.length === expected.length, `サーバーに${expected.length}件保存（実際 ${mine.length}）`);
const got = mine.map((e) => (e.meta && e.meta.short) || e.title.slice(0, 1)).join('');
const exp2 = expected.replace(/休/g, '休');
let hit = 0; for (let i = 0; i < exp2.length; i++) if (got[i] === exp2[i]) hit++;
console.log('   期待', exp2); console.log('   登録', got);
ok(hit === exp2.length, `登録内容が表と一致 ${hit}/${exp2.length}`);
const others = sync.events.filter((e) => e.date.startsWith(`${y}-${m}`) && /山田|鈴木|佐藤|高橋/.test(e.title + (e.memo || '')));
ok(others.length === 0, 'ほかの従業員の情報は保存されていない');

console.log('■ 2回目（同じ表をもう一度）');
await readOnce('r2');
await shot('r2-preview');
const txt = await page.textContent('.sheet');
ok(/同じ\s*\d+|同じ/.test(txt), '既存と同じシフトは「同じ」と表示');
const btn = await page.$('.sheet-f button:has-text("まとめて登録")');
const label = btn ? await btn.textContent() : '';
console.log('   ボタン:', label.trim());
ok(/（0件）/.test(label) || (btn && (await btn.isDisabled())), '同じ内容は再登録されない（0件）');
await page.keyboard.press('Escape');
const sync2 = await page.evaluate(async () => (await fetch('/api/sync', { headers: { 'x-mc': '1' } })).json());
const mine2 = sync2.events.filter((e) => e.kind === 'shift' && e.owner === sync2.me.id && e.date.startsWith(`${y}-${m}`));
ok(mine2.length === expected.length, `重複していない（${mine2.length}件のまま）`);
await b.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (errors.length) console.log('errors', errors);
