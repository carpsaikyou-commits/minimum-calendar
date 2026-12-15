// 端のケース：うるう年・月末・月や年をまたぐ繰り返しと予定（サーバーを使わない単体テスト）
// node tools/edge-unit-test.mjs
import { occurrences, validRrule } from '../src/shared/recur.js';
import { isDate, daysInMonth, addDays, diffDays } from '../src/shared/dates.js';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const dates = (ev, a, b) => occurrences(ev, a, b).map((o) => o.date);

console.log('■ うるう年');
ok(isDate('2028-02-29') && !isDate('2027-02-29') && !isDate('2100-02-29') && isDate('2000-02-29'), '2/29 がある年・ない年（2100年はない・2000年はある）');
ok(daysInMonth(2028, 1) === 29 && daysInMonth(2027, 1) === 28, '2月の日数');
ok(addDays('2028-02-28', 1) === '2028-02-29' && addDays('2028-02-29', 1) === '2028-03-01' && addDays('2027-02-28', 1) === '2027-03-01', '2月末の次の日');
ok(diffDays('2028-02-01', '2028-03-01') === 29, '2028年2月は29日間');
const leapBirthday = { date: '2028-02-29', endDate: '2028-02-29', rrule: validRrule({ freq: 'yearly', clamp: true }) };
ok(JSON.stringify(dates(leapBirthday, '2028-01-01', '2032-12-31')) === JSON.stringify(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']), '2/29 の誕生日（毎年・月末に合わせる）：ない年は 2/28 に表示');
const leapNoClamp = { date: '2028-02-29', endDate: '2028-02-29', rrule: validRrule({ freq: 'yearly' }) };
ok(JSON.stringify(dates(leapNoClamp, '2028-01-01', '2032-12-31')) === JSON.stringify(['2028-02-29', '2032-02-29']), '2/29（月末に合わせない設定）：うるう年だけ');

console.log('■ 月末の繰り返し');
const pay31 = { date: '2027-01-31', endDate: '2027-01-31', rrule: validRrule({ freq: 'monthly', clamp: true }) };
ok(JSON.stringify(dates(pay31, '2027-01-01', '2027-05-31')) === JSON.stringify(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']), '毎月31日（月末に合わせる）：2月は28日・4月は30日');
const leapFeb = { date: '2028-01-31', endDate: '2028-01-31', rrule: validRrule({ freq: 'monthly', clamp: true }) };
ok(dates(leapFeb, '2028-02-01', '2028-02-29')[0] === '2028-02-29', 'うるう年の2月は29日');
const no31 = { date: '2027-01-31', endDate: '2027-01-31', rrule: validRrule({ freq: 'monthly' }) };
ok(JSON.stringify(dates(no31, '2027-01-01', '2027-05-31')) === JSON.stringify(['2027-01-31', '2027-03-31', '2027-05-31']), '毎月31日（合わせない設定）：31日がある月だけ');

console.log('■ 月・年をまたぐ');
const weekly = { date: '2026-12-28', endDate: '2026-12-28', rrule: validRrule({ freq: 'weekly', byweekday: [1] }) };
ok(JSON.stringify(dates(weekly, '2026-12-20', '2027-01-12')) === JSON.stringify(['2026-12-28', '2027-01-04', '2027-01-11']), '毎週月曜：年をまたいで続く');
const trip = { date: '2026-12-30', endDate: '2027-01-02' };
ok(occurrences(trip, '2027-01-01', '2027-01-31').length === 1 && occurrences(trip, '2026-12-01', '2026-12-31').length === 1, '12/30〜1/2 の旅行：12月にも1月にも表示');
ok(occurrences(trip, '2027-01-03', '2027-01-31').length === 0, '終わった次の日からは表示しない');
const monthEnd = { date: '2027-01-31', endDate: '2027-02-01' };
ok(occurrences(monthEnd, '2027-02-01', '2027-02-28').length === 1, '1/31〜2/1（月をまたぐ2日間）：2月にも表示');
const yearlyMultiday = { date: '2026-12-31', endDate: '2027-01-01', rrule: validRrule({ freq: 'yearly' }) };
ok(JSON.stringify(dates(yearlyMultiday, '2027-01-01', '2027-01-31')) === JSON.stringify(['2026-12-31']), '毎年の年越し（12/31〜1/1）：翌年の1月の表示にも前の年の分が出る');
ok(occurrences({ date: '2027-03-01', endDate: '2027-03-01', rrule: validRrule({ freq: 'daily', count: 3 }), exdates: ['2027-03-02'] }, '2027-02-01', '2027-03-31').length === 2, '回数つき・除外日つきの毎日');

console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
