// ナレーション・BGM（ナレーション中は控えめに）・効果音をまとめて1本の音声にする
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const tl = JSON.parse(fs.readFileSync('timeline.json', 'utf8'));
const T = tl.total;
const args = ['-y', '-hide_banner', '-loglevel', 'error'];
const inputs = [];
const add = (f) => { inputs.push(f); return inputs.length - 1; };
const bgm = add('../sfx/bgm.wav');
const nIdx = tl.narr.map((n) => add('../narr/' + n.file));
const sfxFile = { tap: add('../sfx/tap.wav'), whoosh: add('../sfx/whoosh.wav'), pop: add('../sfx/pop.wav'), chime: add('../sfx/chime.wav') };
const sfxVol = { tap: 0.55, whoosh: 0.22, pop: 0.5, chime: 0.45 };
const f = [];
// ナレーション：48kHz ステレオにそろえて、決まった時刻に置く
tl.narr.forEach((n, i) => {
  const ms = Math.round(n.at * 1000);
  f.push(`[${nIdx[i]}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms},apad[n${i}]`);
});
f.push(`${tl.narr.map((_, i) => `[n${i}]`).join('')}amix=inputs=${tl.narr.length}:normalize=0:duration=longest,atrim=0:${T},asplit=2[narr][sc]`);
// 効果音（同じ音を何度も使うので、入力を分けてから置く）
const byKind = {};
tl.sfx.forEach((s) => { (byKind[s.kind] ||= []).push(s); });
const sfxLabels = [];
for (const [kind, list] of Object.entries(byKind)) {
  const src = sfxFile[kind];
  f.push(`[${src}:a]volume=${sfxVol[kind]},asplit=${list.length}${list.map((_, j) => `[${kind}${j}s]`).join('')}`);
  list.forEach((s, j) => { const ms = Math.max(0, Math.round(s.at * 1000)); f.push(`[${kind}${j}s]adelay=${ms}|${ms},apad[${kind}${j}]`); sfxLabels.push(`[${kind}${j}]`); });
}
f.push(`${sfxLabels.join('')}amix=inputs=${sfxLabels.length}:normalize=0:duration=longest,atrim=0:${T}[sfx]`);
// BGM：はじめと終わりはフェード、ナレーション中は自動で音量を下げる
f.push(`[${bgm}:a]atrim=0:${T},volume=0.42,afade=t=in:st=0:d=1.5,afade=t=out:st=${(T - 3.5).toFixed(2)}:d=3.5[bg]`);
f.push(`[bg][sc]sidechaincompress=threshold=0.015:ratio=5:attack=80:release=900:makeup=1[bgd]`);
f.push(`[bgd][narr][sfx]amix=inputs=3:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[out]`);
for (const i of inputs) args.push('-i', i);
args.push('-filter_complex', f.join(';'), '-map', '[out]', '-ac', '2', '-ar', '48000', '-t', String(T), 'mix.wav');
execFileSync('ffmpeg', args, { stdio: 'inherit' });
// 字幕（WebVTT）：ナレーションの文をそのまま
const ts = (s) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = (s % 60).toFixed(3).padStart(6, '0'); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x}`; };
let vtt = 'WEBVTT\n\n';
tl.narr.forEach((n, i) => { vtt += `${i + 1}\n${ts(n.at)} --> ${ts(n.at + n.sec + 0.3)}\n${n.text}\n\n`; });
fs.writeFileSync('film.vtt', vtt);
console.log('ok mix.wav, film.vtt');
