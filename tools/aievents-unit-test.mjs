// 文章からの予定読み取り：くりかえしの始まりの日（サーバーを使わない単体テスト）
// node tools/aievents-unit-test.mjs
import { firstRepeatDate, toRrule, normalizeEvents, headerMonth } from '../src/worker/aievents.js';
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

// ---------- カレンダーのスクリーンショット：日にち・曜日・画面の年月から日付を決める（架空の予定） ----------
const N = (raw, today = '2026-12-20') => normalizeEvents(raw, today).events;
const ev = (o) => ({ title: 'x', date: null, end_date: null, day: null, month: null, weekday: '', start: null, end: null, end_estimated: false, all_day: null, location: null, memo: null, url: null, person: '', category: 'unknown', repeat: 'none', with: 'none', unsure: [], ...o });
{
  // 週の表示が月をまたぐ（2026年12月28日〜2027年1月3日）。AIが「12月2日」と誤っても、2（土）は 2027-01-02
  const r = N({ view: 'calendar_week', header_year: 2026, header_month: 12, events: [
    ev({ title: '忘年会', date: '2026-12-30', day: 30, weekday: '水', start: '19:00' }),
    ev({ title: '初詣', date: '2026-12-02', day: 2, weekday: '土' }),
    ev({ title: '天皇誕生日', date: '2026-12-23', day: 23, weekday: '水' }),
    ev({ title: '大安', date: '2026-12-24', day: 24, weekday: '木' }),
    ev({ title: '帰省', date: '2026-12-31', end_date: '2027-01-02', day: 31, weekday: '木' }),
  ] }, '2026-12-20');
  const g = (t) => r.find((e) => e.title === t);
  ok(g('忘年会').date === '2026-12-30' && g('忘年会').start === '19:00', '週の表示：30（水）→ 2026-12-30');
  ok(g('初詣').date === '2027-01-02' && !g('初詣').wdMismatch, '週の表示が月をまたぐ：2（土）→ 2027-01-02（AIの12月2日を直す）');
  ok(!g('天皇誕生日') && !g('大安'), '祝日名・六曜は予定にしない');
  ok(g('帰省').date === '2026-12-31' && g('帰省').endDate === '2027-01-02', '数日にまたがる帯の予定');
}
{
  // 月の表示（年の表示なし）：今日に近い年。前の月の薄い日も曜日で決める
  const r = N({ view: 'calendar_month', header_year: null, header_month: 1, events: [
    ev({ title: '歯医者', date: '2026-01-15', day: 15, weekday: '金' }),
    ev({ title: '前月の日', day: 28, weekday: '月' }),
    ev({ title: '曜日なし', day: 5 }),
  ] }, '2026-12-20');
  const g = (t) => r.find((e) => e.title === t);
  ok(headerMonth({ header_month: 1 }, '2026-12-20').y === 2027, '年の表示がない「1月」は、12月の今日から見て2027年');
  ok(g('歯医者').date === '2027-01-15', '月の表示：15（金）→ 2027-01-15（AIの2026年を直す）');
  ok(g('前月の日').date === '2026-12-28', '前の月の薄い日：28（月）→ 2026-12-28');
  ok(g('曜日なし').date === '2027-01-05', '曜日が分からない日は画面の月');
}
{
  // 画面の年月と曜日が合わない → 画面の月の日にして、曜日の食い違いを知らせる
  const r = N({ view: 'calendar_week', header_year: 2026, header_month: 12, events: [ev({ title: '合わない', day: 22, weekday: '金' })] });
  ok(r[0].date === '2026-12-22' && r[0].wdMismatch && r[0].unsure.includes('date'), '曜日が合わないときは確認を求める');
}
{
  // チラシなど：「2/14(日)」で年が書かれていない → 曜日が合う年に直す
  const r = N({ view: 'other', events: [ev({ title: '発表会', date: '2026-02-14', day: 14, month: 2, weekday: '日', unsure: ['year'] }), ev({ title: '説明会', date: '2026-12-23', day: 23, month: 12, weekday: '水' })] });
  ok(r[0].date === '2027-02-14' && !r[0].wdMismatch, 'チラシ：2/14(日) → 曜日が合う2027年');
  ok(r[1].date === '2026-12-23' && !r[1].wdMismatch && !r[1].unsure.includes('date'), 'チラシ：曜日が合っていればそのまま');
  const bad = N({ view: 'other', events: [ev({ title: '誤記', date: '2027-03-10', day: 10, month: 3, weekday: '月' })] });
  ok(bad[0].date === '2027-03-10' && bad[0].wdMismatch, '年が書かれていて曜日が合わない → 日付は変えずに確認を求める');
}
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
