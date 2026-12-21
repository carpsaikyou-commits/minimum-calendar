// .ics 読み込み（ほかのカレンダーの自動取り込み）の単体テスト。架空の予定だけを使う
// 実行: node tools/ics-unit-test.mjs
import { parseIcs, icsKey, buildIcs } from '../src/shared/ics.js';
import { occurrences } from '../src/shared/recur.js';

let fail = 0, pass = 0;
const ok = (cond, msg, extra) => { if (cond) pass++; else { fail++; console.log('NG', msg, extra !== undefined ? JSON.stringify(extra) : ''); } };
const cal = (body, head = '') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//JA\r\n${head}${body}END:VCALENDAR\r\n`;
const ev = (lines) => `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;
const OPT = { today: '2026-12-20' };
const one = (ics, opt = OPT) => parseIcs(ics, 3000, opt);
const pick = (list, title) => list.filter((e) => e.title === title);
const occ = (e, from, to) => occurrences({ date: e.date, endDate: e.endDate, rrule: e.rrule, exdates: e.exdates }, from, to).map((o) => o.date);

// 1. UTC（Z）→ 日本時間
{
  const r = one(cal(ev(['UID:u1@example.test', 'DTSTART:20261220T231500Z', 'DTEND:20261221T003000Z', 'SUMMARY:UTCの予定'])));
  ok(r.length === 1 && r[0].date === '2026-12-21' && r[0].start === '08:15' && r[0].end === '09:30', 'UTC→JST（日付をまたぐ）', r[0]);
  ok(r[0].key === 'u1@example.test' && r[0].sub === '', '1回だけの予定の番号はUIDのまま');
}
// 2. Windows の地域名・引用符つきの地域名・mozilla 形式
{
  const vtz = 'BEGIN:VTIMEZONE\r\nTZID:Tokyo Standard Time\r\nBEGIN:STANDARD\r\nDTSTART:16010101T000000\r\nTZOFFSETFROM:+0900\r\nTZOFFSETTO:+0900\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n';
  const r = one(cal(
    ev(['UID:w1', 'DTSTART;TZID=Tokyo Standard Time:20261222T100000', 'DTEND;TZID=Tokyo Standard Time:20261222T110000', 'SUMMARY:Outlookの予定'])
    + ev(['UID:w2', 'DTSTART;TZID="(UTC+09:00) Osaka, Sapporo, Tokyo":20261222T130000', 'DTEND;TZID="(UTC+09:00) Osaka, Sapporo, Tokyo":20261222T140000', 'SUMMARY:引用符の地域'])
    + ev(['UID:w3', 'DTSTART;TZID=/mozilla.org/20070129_1/Europe/Berlin:20261222T090000', 'DTEND;TZID=/mozilla.org/20070129_1/Europe/Berlin:20261222T100000', 'SUMMARY:ベルリン'])
    + ev(['UID:w4', 'DTSTART;TZID=Pacific Standard Time:20270715T090000', 'DTEND;TZID=Pacific Standard Time:20270715T100000', 'SUMMARY:ロサンゼルス夏']),
    vtz));
  const t = (x) => pick(r, x)[0];
  ok(t('Outlookの予定').start === '10:00', 'Windowsの地域名（東京）', t('Outlookの予定'));
  ok(t('引用符の地域').start === '13:00' && t('引用符の地域').end === '14:00', '引用符の中の : を区切りにしない', t('引用符の地域'));
  ok(t('ベルリン').start === '17:00' && t('ベルリン').date === '2026-12-22', 'mozilla形式の地域名（冬時間 +1）', t('ベルリン'));
  ok(t('ロサンゼルス夏').date === '2027-07-16' && t('ロサンゼルス夏').start === '01:00', 'Windowsの地域名（太平洋・夏時間 -7）', t('ロサンゼルス夏'));
}
// 3. VTIMEZONE だけで定義された地域（夏時間の規則つき）
{
  const vtz = ['BEGIN:VTIMEZONE', 'TZID:Custom Eastern', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD',
    'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'END:DAYLIGHT', 'END:VTIMEZONE', ''].join('\r\n');
  const r = one(cal(
    ev(['UID:c1', 'DTSTART;TZID=Custom Eastern:20270115T090000', 'DTEND;TZID=Custom Eastern:20270115T100000', 'SUMMARY:冬'])
    + ev(['UID:c2', 'DTSTART;TZID=Custom Eastern:20270615T090000', 'DTEND;TZID=Custom Eastern:20270615T100000', 'SUMMARY:夏'])
    + ev(['UID:c3', 'DTSTART;TZID=Custom Eastern:20270314T090000', 'DTEND;TZID=Custom Eastern:20270314T100000', 'SUMMARY:切り替え日']), vtz));
  ok(pick(r, '冬')[0].start === '23:00', 'VTIMEZONEの標準時（-5）', pick(r, '冬')[0]);
  ok(pick(r, '夏')[0].start === '22:00', 'VTIMEZONEの夏時間（-4）', pick(r, '夏')[0]);
  ok(pick(r, '切り替え日')[0].start === '22:00', 'VTIMEZONEの切り替え当日（2027-03-14 は第2日曜）', pick(r, '切り替え日')[0]);
}
// 4. 夏時間のある地域の毎週の予定 → 時刻が変わるので1回ずつに分ける
{
  const r = one(cal(ev(['UID:ny1', 'DTSTART;TZID=America/New_York:20261105T090000', 'DTEND;TZID=America/New_York:20261105T100000', 'RRULE:FREQ=WEEKLY;BYDAY=TH', 'SUMMARY:NY定例'])));
  ok(r.every((e) => !e.rrule) && r.length > 50, '夏時間の地域の繰り返しは1回ずつ', r.length);
  const jan = r.find((e) => e.date === '2027-01-07'), jul = r.find((e) => e.date === '2027-07-08');
  ok(jan && jan.start === '23:00' && jan.end === '24:00'.replace('24:00', '23:59') || (jan && jan.end === '23:59'), 'NY冬 9:00 → 日本 23:00（終わりは23:59）', jan);
  ok(jul && jul.start === '22:00' && jul.end === '23:00', 'NY夏 9:00 → 日本 22:00', jul);
  ok(new Set(r.map((e) => e.key)).size === r.length && r.every((e) => e.key.startsWith('ny1|o:')), '分けた回の番号は重ならない');
}
// 5. 日本時間の毎週の予定 → 1件の繰り返しのまま。EXDATE・変更・取り消しを反映
{
  const r = one(cal(
    ev(['UID:jp1', 'DTSTART;TZID=Asia/Tokyo:20261201T190000', 'DTEND;TZID=Asia/Tokyo:20261201T200000', 'RRULE:FREQ=WEEKLY;WKST=SU;BYDAY=TU', 'EXDATE;TZID=Asia/Tokyo:20261215T190000', 'SUMMARY:レッスン'])
    + ev(['UID:jp1', 'RECURRENCE-ID;TZID=Asia/Tokyo:20261222T190000', 'DTSTART;TZID=Asia/Tokyo:20261223T180000', 'DTEND;TZID=Asia/Tokyo:20261223T190000', 'SUMMARY:レッスン（振替）'])
    + ev(['UID:jp1', 'RECURRENCE-ID;TZID=Asia/Tokyo:20261229T190000', 'STATUS:CANCELLED', 'DTSTART;TZID=Asia/Tokyo:20261229T190000', 'SUMMARY:レッスン'])));
  const m = r.find((e) => e.rrule);
  ok(m && m.rrule.freq === 'weekly' && m.rrule.byweekday.join() === '2' && m.start === '19:00', '日本時間の毎週はまとめて保存', m);
  ok(m && m.exdates.join() === '2026-12-15,2026-12-22,2026-12-29', 'EXDATE・変更・取り消しを除外', m && m.exdates);
  const mv = pick(r, 'レッスン（振替）')[0];
  ok(mv && mv.date === '2026-12-23' && mv.start === '18:00' && mv.recurrenceId === '2026-12-22' && mv.key.startsWith('jp1|r:'), '変更された回は別の予定として取り込む', mv);
  ok(m && occ(m, '2026-12-01', '2027-01-12').join() === '2026-12-01,2026-12-08,2027-01-05,2027-01-12', 'まとめた繰り返しの表示', m && occ(m, '2026-12-01', '2027-01-12'));
}
// 6. 第2火曜・月末・BYSETPOS・毎年第4木曜
{
  const r = one(cal(
    ev(['UID:m1', 'DTSTART;TZID=Asia/Tokyo:20261208T100000', 'DURATION:PT90M', 'RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=4', 'SUMMARY:第2火曜'])
    + ev(['UID:m2', 'DTSTART;VALUE=DATE:20261231', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3', 'SUMMARY:月末'])
    + ev(['UID:m3', 'DTSTART;TZID=Asia/Tokyo:20261231T170000', 'DTEND;TZID=Asia/Tokyo:20261231T173000', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3', 'SUMMARY:最終平日'])
    + ev(['UID:m4', 'DTSTART;VALUE=DATE:20261126', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'SUMMARY:第4木曜'])));
  ok(pick(r, '第2火曜').map((e) => e.date + ' ' + e.start + '-' + e.end).join() === '2026-12-08 10:00-11:30,2027-01-12 10:00-11:30,2027-02-09 10:00-11:30,2027-03-09 10:00-11:30', '第2火曜（DURATION）', pick(r, '第2火曜').map((e) => e.date));
  ok(pick(r, '月末').map((e) => e.date).join() === '2026-12-31,2027-01-31,2027-02-28', '月末', pick(r, '月末').map((e) => e.date));
  ok(pick(r, '最終平日').map((e) => e.date).join() === '2026-12-31,2027-01-29,2027-02-26', '最終平日（BYSETPOS=-1）', pick(r, '最終平日').map((e) => e.date));
  ok(pick(r, '第4木曜').map((e) => e.date).join() === '2026-11-26,2027-11-25', '毎年11月の第4木曜', pick(r, '第4木曜').map((e) => e.date));
}
// 7. 終日：DURATION・複数日・UNTIL が日時（Apple 形式）・EXDATE が日付
{
  const r = one(cal(
    ev(['UID:a1', 'DTSTART;VALUE=DATE:20261224', 'DURATION:P2D', 'SUMMARY:旅行'])
    + ev(['UID:a2', 'DTSTART;VALUE=DATE:20261201', 'DTEND;VALUE=DATE:20261202', 'RRULE:FREQ=WEEKLY;UNTIL=20270105T145959Z', 'EXDATE;VALUE=DATE:20261208', 'SUMMARY:ゴミの日'])));
  const t = pick(r, '旅行')[0];
  ok(t.allDay && t.date === '2026-12-24' && t.endDate === '2026-12-25', '終日2日（DURATION）', t);
  const g = pick(r, 'ゴミの日')[0];
  ok(g.rrule && g.rrule.until === '2027-01-05' && g.exdates.join() === '2026-12-08', '終日の毎週（UNTILは日本時間の日付）', g);
  ok(occ(g, '2026-12-01', '2027-02-01').join() === '2026-12-01,2026-12-15,2026-12-22,2026-12-29,2027-01-05', '終日の毎週の表示', occ(g, '2026-12-01', '2027-02-01'));
}
// 8. UTCの繰り返しが日本時間で翌日になる → 曜日がずれないよう1回ずつ
{
  const r = one(cal(ev(['UID:x1', 'DTSTART:20261201T200000Z', 'DTEND:20261201T210000Z', 'RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=3', 'SUMMARY:深夜'])));
  ok(r.map((e) => e.date + ' ' + e.start).join() === '2026-12-02 05:00,2026-12-09 05:00,2026-12-16 05:00', 'UTC火曜20時 → 日本の水曜5時', r.map((e) => e.date + ' ' + e.start));
}
// 9. 浮動時刻（地域なし）：X-WR-TIMEZONE があればその地域、なければ日本時間
{
  const a = one(cal(ev(['UID:f1', 'DTSTART:20270110T090000', 'DTEND:20270110T100000', 'SUMMARY:浮動']), 'X-WR-TIMEZONE:America/New_York\r\n'));
  const b = one(cal(ev(['UID:f2', 'DTSTART:20270110T090000', 'DTEND:20270110T100000', 'SUMMARY:浮動'])));
  ok(a[0].start === '23:00', '浮動時刻＋X-WR-TIMEZONE', a[0]);
  ok(b[0].start === '09:00', '浮動時刻は日本時間', b[0]);
}
// 10. 取り消し・24時終わり・UIDなし・RDATE・アラームの文が混ざらない・特殊文字
{
  const r = one(cal(
    ev(['UID:s1', 'STATUS:CANCELLED', 'DTSTART:20261222T010000Z', 'SUMMARY:取り消し'])
    + ev(['UID:s2', 'DTSTART;TZID=Asia/Tokyo:20261222T220000', 'DTEND;TZID=Asia/Tokyo:20261223T000000', 'SUMMARY:24時まで'])
    + ev(['DTSTART;TZID=Asia/Tokyo:20261223T100000', 'DTEND;TZID=Asia/Tokyo:20261223T110000', 'SUMMARY:UIDなし'])
    + ev(['UID:s4', 'DTSTART;TZID=Asia/Tokyo:20261224T100000', 'DTEND;TZID=Asia/Tokyo:20261224T110000', 'RDATE;TZID=Asia/Tokyo:20261226T100000,20261228T100000', 'SUMMARY:追加日'])
    + 'BEGIN:VEVENT\r\nUID:s5\r\nDTSTART;TZID=Asia/Tokyo:20261225T100000\r\nDTEND;TZID=Asia/Tokyo:20261225T110000\r\nSUMMARY:メモ\\, 改行\\nあり\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\nEND:VEVENT\r\n'));
  ok(!pick(r, '取り消し').length, '取り消された予定は取り込まない');
  const z = pick(r, '24時まで')[0];
  ok(z && z.date === '2026-12-22' && z.endDate === '2026-12-22' && z.end === '23:59', '24時終わりは23:59', z);
  const n = pick(r, 'UIDなし')[0];
  ok(n && n.uid === null && n.key === null, 'UIDのない予定', n);
  ok(pick(r, '追加日').map((e) => e.date).join() === '2026-12-24,2026-12-26,2026-12-28', 'RDATE', pick(r, '追加日').map((e) => e.date));
  const m = r.find((e) => e.uid === 's5');
  ok(m && m.title === 'メモ, 改行\nあり' && m.memo === '', 'アラームの文がメモに混ざらない・特殊文字', m);
}
// 11. 知らない地域名は日本時間として扱い、記録する
{
  const r = one(cal(ev(['UID:u9', 'DTSTART;TZID=Mars/Olympus:20261222T100000', 'DTEND;TZID=Mars/Olympus:20261222T110000', 'SUMMARY:不明'])));
  ok(r[0].start === '10:00' && r.unknownTz.includes('Mars/Olympus'), '不明な地域', r.unknownTz);
}
// 12. 期間：期間外の1回だけの予定は含めない。期間の指定がなければ 今日-62日〜+400日
{
  const r = one(cal(ev(['UID:p1', 'DTSTART;VALUE=DATE:20250101', 'SUMMARY:昔']) + ev(['UID:p2', 'DTSTART;VALUE=DATE:20301231', 'SUMMARY:先'])));
  ok(r.length === 0, '期間外は含めない');
  const r2 = parseIcs(cal(ev(['UID:p1', 'DTSTART;VALUE=DATE:20250101', 'SUMMARY:昔'])), 3000, { today: '2026-12-20', from: '1970-01-01' });
  ok(r2.length === 1, 'ファイル読み込みでは過去も含められる');
}
// 13. 書き出し → 読み込みで元に戻る（このアプリ同士）
{
  const evs = [
    { id: 'e1', title: '会議', date: '2026-12-21', endDate: '2026-12-21', start: '09:30', end: '10:45', allDay: false },
    { id: 'e2', title: '毎週', date: '2026-12-01', endDate: '2026-12-01', start: '19:00', end: '20:00', allDay: false, rrule: { freq: 'weekly', interval: 1, byweekday: [2] }, exdates: ['2026-12-15'] },
    { id: 'e3', title: '連休', date: '2026-12-29', endDate: '2027-01-03', allDay: true },
  ];
  const back = one(buildIcs(evs, 'テスト', 'example.test'));
  const g = (t) => back.find((e) => e.title === t);
  ok(g('会議').start === '09:30' && g('会議').end === '10:45', '往復：時刻');
  ok(g('毎週').rrule && g('毎週').rrule.byweekday.join() === '2' && g('毎週').exdates.join() === '2026-12-15', '往復：毎週', g('毎週'));
  ok(g('連休').endDate === '2027-01-03', '往復：複数日の終日', g('連休'));
}
// 14. 番号（icsKey）
{
  ok(icsKey({ uid: 'abc', sub: '' }) === 'abc', 'icsKey：1回だけ');
  ok(icsKey({ uid: 'x'.repeat(120), sub: '' }) === 'x'.repeat(80), 'icsKey：これまでと互換（先頭80文字）');
  const k1 = icsKey({ uid: 'y'.repeat(120), sub: 'o:20261201' }), k2 = icsKey({ uid: 'y'.repeat(120), sub: 'o:20261208' });
  ok(k1.length <= 80 && k2.length <= 80 && k1 !== k2, 'icsKey：長いUIDの分けた回も見分けられる', [k1, k2]);
}
// 15. 大きなカレンダーの速さ（架空の予定 3000件：1回だけ 2600・毎週 300・第n曜日 100）
{
  const parts = [];
  for (let i = 0; i < 2600; i++) { const d = new Date(Date.UTC(2026, 0, 1) + i * 0.4 * 86400000); const s = d.toISOString().replace(/[-:]|\.\d+/g, '').slice(0, 15) + 'Z'; parts.push(ev([`UID:big${i}@example.test`, `DTSTART:${s}`, `DTEND:${s}`, `SUMMARY:予定${i}`, 'DESCRIPTION:架空のメモです'])); }
  for (let i = 0; i < 300; i++) parts.push(ev([`UID:wk${i}@example.test`, 'DTSTART;TZID=Asia/Tokyo:20250106T100000', 'DTEND;TZID=Asia/Tokyo:20250106T110000', 'RRULE:FREQ=WEEKLY;BYDAY=MO', `SUMMARY:毎週${i}`]));
  for (let i = 0; i < 100; i++) parts.push(ev([`UID:nth${i}@example.test`, 'DTSTART;TZID=Asia/Tokyo:20250114T100000', 'DTEND;TZID=Asia/Tokyo:20250114T110000', 'RRULE:FREQ=MONTHLY;BYDAY=2TU', `SUMMARY:第2火曜${i}`]));
  const big = cal(parts.join(''));
  const t0 = performance.now();
  const r = parseIcs(big, 20000, OPT);
  const ms = performance.now() - t0;
  console.log(`  大きなカレンダー: ${(big.length / 1024).toFixed(0)}KB → ${r.length}件、${ms.toFixed(0)}ms`);
  ok(r.length > 1000, '大きなカレンダーを読める');
}

console.log(`ics-unit-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
