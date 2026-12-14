// ガイド動画のタイムライン（画面・タップ・効果音・ナレーションの時刻）を作る
import fs from 'node:fs';
const meta = JSON.parse(fs.readFileSync('../narr/meta.json', 'utf8'));
const taps = JSON.parse(fs.readFileSync('../shots/taps.json', 'utf8'));
// shots: [名前, 画面に出る時刻（場面の先頭から）, タップする時刻 or null]
const S = [
  { id: 'intro', dur: 6.6, title: null },
  { id: 'home', dur: 7.6, title: ['はじめる前に、', 'ホーム画面へ'], sub: '共有ボタン →「ホーム画面に追加」', home: true },
  { id: 'add', dur: 9.0, title: ['予定は、', 'プラスから'], sub: 'タイトルと時間を入れて、登録するだけ', shots: [['add0', 0, 2.0], ['add1', 2.5, 5.6], ['add2', 6.1, null]] },
  { id: 'shift', dur: 9.6, title: ['シフトは、', 'ワンタップで'], sub: '記号を押すと、次の日へ進みます', shots: [['sh0', 0, 2.0], ['sh0a', 2.4, 4.0], ['sh0b', 4.4, 6.0], ['sh1', 6.4, null]] },
  { id: 'reader', dur: 11.0, title: ['シフト表は、', '写真から'], sub: '読み取って、確認してから登録', shots: [['rd0', 0, 2.4], ['rd1', 2.9, 5.6], ['rd2', 6.1, 9.6]] },
  { id: 'share', dur: 10.0, title: ['大切な人と、', '共有する'], sub: '見せる範囲は、相手ごとに選べます', shots: [['share0', 0, null], ['share1', 4.6, null]] },
  { id: 'avail', dur: 8.6, title: ['会える日が、', 'すぐわかる'], sub: '休みが合う日・仕事終わりに会える時間', shots: [['avail0', 0, 1.8], ['avail', 2.3, null], ['meet', 5.2, null]] },
  { id: 'wish', dur: 10.0, title: ['やりたいことは、', 'リストに'], sub: '日付が決まったら、そのまま予定に', shots: [['wish0', 0, 2.2], ['wish1', 2.7, 5.2], ['wish2', 5.7, 8.6]] },
  { id: 'today', dur: 8.6, title: ['今日が、', 'ひと目でわかる'], sub: '勤務・次の予定・大切な人のシフト', shots: [['today', 0, null]] },
  { id: 'outro', dur: 7.0, title: null },
];
let t = 0;
const out = { scenes: [], narr: [], sfx: [], total: 0 };
S.forEach((s, i) => {
  const sc = { ...s, start: t };
  sc.shots = (s.shots || []).map(([name, at, tap]) => ({ name, at: t + at, tap: tap == null ? null : t + tap, pos: tap == null ? null : taps[name] }));
  out.scenes.push(sc);
  const n = meta[i];
  out.narr.push({ file: `n${String(i).padStart(2, '0')}.wav`, at: t + (i === 0 ? 0.9 : 0.55), sec: n.sec, text: n.text });
  if (i > 0) out.sfx.push({ kind: 'whoosh', at: t - 0.12 });
  for (const sh of sc.shots) if (sh.tap != null) out.sfx.push({ kind: 'tap', at: sh.tap });
  if (s.home) out.sfx.push({ kind: 'pop', at: t + 2.4 });
  if (s.id === 'outro') out.sfx.push({ kind: 'chime', at: t + 0.4 });
  // ナレーションが場面より長くならないか
  const nEnd = (i === 0 ? 0.9 : 0.55) + n.sec;
  if (nEnd > s.dur - 0.6) console.warn('narration too long for', s.id, nEnd, s.dur);
  t += s.dur;
});
out.total = t;
fs.writeFileSync('timeline.json', JSON.stringify(out, null, 1));
console.log('total', t.toFixed(2), 's');
