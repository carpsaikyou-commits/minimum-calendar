// ガイド動画のタイムライン（画面・タップ・効果音・ナレーションの時刻）を作る
import fs from 'node:fs';
const meta = JSON.parse(fs.readFileSync('../narr/meta.json', 'utf8'));
const taps = JSON.parse(fs.readFileSync('../shots/taps.json', 'utf8'));
// shots: [名前, 画面に出る時刻（場面の先頭から）, タップする時刻 or null]
const S = [
  { id: 'intro', dur: 7.0, title: null },
  { id: 'home', dur: 7.4, title: ['はじめる前に、', 'ホーム画面へ'], sub: '共有ボタン →「ホーム画面に追加」', home: true },
  { id: 'add', dur: 10.6, title: ['予定は、', 'プラスから'], sub: '旅行など、日付をまたぐ予定も登録できます', shots: [['add0', 0, 1.8], ['add1', 2.3, 6.6], ['add2', 7.1, null]] },
  { id: 'ai', dur: 11.0, title: ['文章からも、', '予定に'], sub: '分からないところは、保存する前に確認できます', shots: [['ai0', 0, 1.6], ['ai1', 2.1, 4.2], ['ai2', 4.7, 7.4], ['ai3', 7.9, null]] },
  { id: 'weather', dur: 10.2, title: ['天気も、', 'カレンダーで'], sub: '予定の場所の、その時間の天気がわかります', shots: [['wx0', 0, 1.9], ['wx1a', 2.4, null], ['wx1', 4.3, 5.7], ['wx2', 6.2, null]] },
  { id: 'shift', dur: 9.2, title: ['シフトは、', 'ワンタップで'], sub: '記号を押すと、次の日へ進みます', shots: [['sh0', 0, 2.0], ['sh0a', 2.4, 4.0], ['sh0b', 4.4, 6.0], ['sh1', 6.4, null]] },
  { id: 'reader', dur: 8.2, title: ['シフト表は、', '写真から'], sub: '写真・スクショ・PDFから、まとめて登録', shots: [['rd0', 0, 2.2], ['rd1', 2.7, 5.8]] },
  { id: 'codes', dur: 10.0, title: ['記号の時間は、', '一度だけ'], sub: 'A・B・Cの勤務時間と休憩が、次から自動で入ります', shots: [['rd2', 0, 2.0], ['rd3', 2.5, 6.0], ['rd4', 6.5, null]] },
  { id: 'pay', dur: 8.0, title: ['給料の見込みも、', 'わかる'], sub: '時給を入れると、シフトから計算します', shots: [['pay0', 0, 2.6], ['pay1', 3.1, null]] },
  { id: 'share', dur: 13.0, title: ['大切な人と、', '共有する'], sub: '見せる範囲と、相手の画面での見え方を確認できます', shots: [['share0', 0, null], ['share1', 3.4, null], ['share2', 6.6, 8.6], ['share3', 9.1, null]] },
  { id: 'avail', dur: 8.4, title: ['会える日が、', 'すぐわかる'], sub: '休みが合う日・仕事終わりに会える時間', shots: [['avail0', 0, 1.8], ['avail', 2.3, null], ['meet', 5.2, null]] },
  { id: 'wish', dur: 9.8, title: ['やりたいことは、', 'リストに'], sub: '日付が決まったら、そのまま予定に', shots: [['wish0', 0, 2.2], ['wish1', 2.7, 5.2], ['wish2', 5.7, 8.6]] },
  { id: 'notify', dur: 9.6, title: ['お知らせは、', '選んで受け取る'], sub: '予定の前・シフトの変更・翌週のまとめなど', shots: [['nt0', 0, 1.8], ['nt1', 2.3, null], ['nt2', 5.8, null]] },
  { id: 'today', dur: 8.2, title: ['今日が、', 'ひと目でわかる'], sub: '天気・勤務・次の予定', shots: [['today', 0, 3.4], ['today1', 3.9, null]] },
  { id: 'outro', dur: 7.0, title: null },
];
// ナレーションが長い場面は、そのぶん場面をのばす（最後の画面を長く見せる）
S.forEach((s, i) => { const lead = i === 0 ? 0.9 : 0.55; const need = lead + meta[i].sec + 0.8; if (need > s.dur) s.dur = Math.round(need * 10) / 10; });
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
