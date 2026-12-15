// 文章からの予定読み取り：くりかえしの始まりの日（サーバーを使わない単体テスト）
// node tools/aievents-unit-test.mjs
import { firstRepeatDate, toRrule } from '../src/worker/aievents.js';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const T = '2026-12-15'; // 火曜日
const mon = toRrule('monthly', '2027-01-25');
const wk = toRrule('weekly', '2026-12-28'); // 月曜日
ok(firstRepeatDate(mon, '2027-01-25', T, '毎月25日は給料日') === '2026-12-25', '「毎月25日」：今月25日がまだなら今月から');
ok(firstRepeatDate(mon, '2027-01-10', T, '毎月10日はジム') === '2027-01-10', '「毎月10日」：今月10日は過ぎているので来月から');
ok(firstRepeatDate(mon, '2027-01-25', T, '来月から毎月25日は給料日') === '2027-01-25', '「来月から」と書かれていればAIの日付のまま');
ok(firstRepeatDate(mon, '2027-01-25', T, '1月から毎月25日は給料日') === '2027-01-25', '「1月から」と書かれていればAIの日付のまま');
ok(firstRepeatDate(toRrule('monthly', '2026-12-31'), '2026-12-31', '2026-11-05', '毎月31日') === '2026-12-31', '11月に31日はないので、12月31日から');
ok(firstRepeatDate(wk, '2026-12-28', T, '毎週月曜はヨガ') === '2026-12-21', '「毎週月曜」：次の月曜から');
ok(firstRepeatDate(wk, '2026-12-28', T, '来週から毎週月曜はヨガ') === '2026-12-28', '「来週から」と書かれていればAIの日付のまま');
ok(firstRepeatDate(null, '2027-01-25', T, '25日に歯医者') === '2027-01-25', 'くりかえさない予定は変えない');
ok(firstRepeatDate(mon, '2026-12-25', T, '毎月25日') === '2026-12-25', 'すでに今月ならそのまま');
ok(firstRepeatDate(toRrule('yearly', '2027-03-01'), '2027-03-01', T, '毎年3月1日') === '2027-03-01', '毎年はAIの日付のまま');
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
