// 旧版（ログインなし）で端末に保存していた予定が、新版で表示・保存されるか：node tools/legacy-ui-test.mjs <base>
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const base = process.argv[2];
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const old = { groups: [{ id: 'g-family', name: '家族', color: '#7fb77e' }, { id: 'g-girlfriend', name: '恋人', color: '#e88' }],
  events: [{ id: 'k3j2h1', groupId: 'g-girlfriend', title: '水族館', date: '2026-12-19', start: '13:00', end: '17:00', location: '品川', memo: '' },
           { id: 'p9q8r7', groupId: 'g-family', title: '大掃除', date: '2026-12-27', allDay: true }],
  anniversaries: [{ id: 'z1y2x3', groupId: 'g-family', title: '母の誕生日', kind: '誕生日', month: 12, day: 22 }] };
const b = await chromium.launch();
const ctx = await b.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.addInitScript((d) => { if (!localStorage.getItem('mc_data_v1')) localStorage.setItem('mc_data_v1', d); }, JSON.stringify(old));
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(base + '/', { waitUntil: 'networkidle' }); await page.waitForTimeout(1500);
await page.click('.tabbar button >> nth=0'); await page.waitForTimeout(800);
const txt = await page.textContent('main, .app');
ok(txt.includes('水族館') && txt.includes('大掃除'), '旧版の予定が「予定」タブに出る');
ok(txt.includes('母の誕生日'), '旧版の記念日が出る');
await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(1200);
await page.click('.tabbar button >> nth=0'); await page.waitForTimeout(800);
const n = (await page.textContent('main, .app')).split('水族館').length - 1;
ok(n === 1, '再読み込みしても重複しない');
ok(await page.evaluate(() => !!localStorage.getItem('mc_data_v1')), '旧版のデータ自体は消さずに残す');
await page.screenshot({ path: '/tmp/claude-0/s/329010631094/scratchpad/legacy-ui.png' });
ok(!errs.length, 'エラーなし ' + errs.join(' / '));
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
await b.close();
process.exit(fail ? 1 : 0);
