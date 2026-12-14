// カレンダー表示用の計算（繰り返しの展開・月表示のレーン配置・表示範囲の絞り込み）
import { S, myId, peopleMap } from './store.js';
import { occurrences } from '../../shared/recur.js';
import { addDays, diffDays, dow, toMin, ymd, parts, daysInMonth, weekStartOf, WD, pad } from '../../shared/dates.js';
import { holidayName } from '../../shared/holidays.js';
import { pal } from './defaults.js';

export const isMine = (ev) => ev.owner === myId() || ev.owner === 'local' || !ev.owner;

// 共有されたシフトの呼び方：相手のデータはそのままで、見る人が自分の画面用に決めた名前で表示する
// 例）相手の画面では「A番」、自分の画面では「早番」
export const shiftCode = (ev) => (ev && ev.meta && ev.meta.short) || '';
export function shiftAlias(ev) {
  if (!ev || ev.kind !== 'shift' || ev.busy || isMine(ev)) return '';
  const m = S.settings.shiftNames && S.settings.shiftNames[ev.owner];
  const c = shiftCode(ev);
  return (m && c && m[c]) || '';
}
// 画面に出す予定の名前（内容を共有されていない予定は「予定あり」）
export const evTitle = (ev) => (ev.busy ? '予定あり' : shiftAlias(ev) || ev.title || '');
// 月のカレンダーで相手のシフトを小さく出すときの略した名前（早番→早、Hシフト→H、A番→A、希望休→希休、有給→有給）
export function abbrName(name) {
  const n = String(name || '').trim();
  if (!n) return '';
  const b = n.replace(/(シフト|勤務|番)$/, '') || n;
  if (b.length <= 2) return b;
  if (/休$/.test(b)) return b[0] + '休';
  return b.slice(0, 2);
}
export const shortTitle = (ev) => (ev.busy ? '予定' : ev.kind === 'shift' ? abbrName(evTitle(ev)) : evTitle(ev));

// 表示中のカレンダー（すべて／自分／グループ）に含まれるか
export function inScope(ev, scope = S.ui.scope, hide = S.ui.hideMembers) {
  if (ev.src === 'icsub' || ev.src === 'google') {
    if (scope !== 'all' && scope !== 'mine') return false;
  }
  if (scope === 'all') {
    if (hide.includes(ev.owner)) return false;
    // 職場グループだけで共有された他人の予定は「すべて」には出さない（グループを選ぶと表示）
    if (!isMine(ev) && ev.groups && ev.groups.length && ev.vis !== 'members') {
      const close = ev.groups.some((id) => { const g = S.groups.find((x) => x.id === id); return g && g.kind !== 'work'; });
      if (!close) return false;
    }
    return true;
  }
  if (scope === 'mine') return isMine(ev);
  const g = S.groups.find((x) => x.id === scope);
  if (!g) return false;
  if (hide.includes(ev.owner)) return false;
  if ((ev.groups || []).includes(scope)) return true;
  // 同じグループのメンバーが自分にだけ共有した予定
  if (!isMine(ev) && ev.vis === 'members' && g.members.some((m) => m.id === ev.owner)) return true;
  return false;
}

// 期間内の予定を展開（繰り返しを含む）。キャッシュは状態の変更ごとに作り直す
let cache = { rev: -1, key: '', list: [] };
export function occurrencesIn(from, to, filter = inScope) {
  const key = `${from}|${to}|${S.ui.scope}|${S.ui.hideMembers.join()}|${filter === inScope ? 's' : 'x'}`;
  if (filter === inScope && cache.rev === S.rev && cache.key === key) return cache.list;
  const out = [];
  for (const ev of Object.values(S.events)) {
    if (!filter(ev)) continue;
    for (const o of occurrences(ev, from, to)) out.push({ ev, date: o.date, endDate: o.endDate, key: ev.id + '@' + o.date });
  }
  out.sort(compareOcc);
  if (filter === inScope) cache = { rev: S.rev, key, list: out };
  return out;
}

const kindRank = (o) => (o.ev.kind === 'anniv' ? 0 : o.ev.kind === 'shift' ? 1 : 2);
export function compareOcc(a, b) {
  const la = diffDays(a.date, a.endDate), lb = diffDays(b.date, b.endDate);
  const ma = a.ev.allDay || la > 0, mb = b.ev.allDay || lb > 0;
  if (ma !== mb) return ma ? -1 : 1;
  if (ma && mb && la !== lb) return lb - la;
  if (kindRank(a) !== kindRank(b)) return kindRank(a) - kindRank(b);
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const sa = a.ev.allDay ? -1 : toMin(a.ev.start), sb = b.ev.allDay ? -1 : toMin(b.ev.start);
  if (sa !== sb) return sa - sb;
  return (a.ev.title || '').localeCompare(b.ev.title || '', 'ja');
}

export function byDate(list) {
  const m = new Map();
  for (const o of list) {
    for (let d = o.date; d <= o.endDate; d = addDays(d, 1)) {
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(o);
      if (o.ev.allDay === false && d === o.date && o.endDate > o.date && toMin(o.ev.end) === 0) break;
    }
  }
  return m;
}

// 自分のシフト（その日の）
export function myShiftOn(date) {
  for (const ev of Object.values(S.events)) {
    if (ev.kind === 'shift' && isMine(ev) && ev.date === date) return ev;
  }
  return null;
}
export function myShiftsMap(from, to) {
  const m = new Map();
  for (const ev of Object.values(S.events)) {
    if (ev.kind === 'shift' && isMine(ev) && ev.date >= from && ev.date <= to) m.set(ev.date, ev);
  }
  return m;
}

// 月表示のマス目（週ごと）
export function monthWeeks(y, m0, ws = 0) {
  const first = ymd(y, m0, 1);
  const start = weekStartOf(first, ws);
  const last = ymd(y, m0, daysInMonth(y, m0));
  const weeks = [];
  for (let d = start; d <= last || weeks.length < 5; ) {
    const w = [];
    for (let i = 0; i < 7; i++) { w.push(d); d = addDays(d, 1); }
    weeks.push(w);
    if (weeks.length >= 6) break;
    if (d > last && weeks.length >= 5) break;
  }
  return weeks;
}

// 1週間分の帯（複数日にまたがる予定を横につなげる）
export function layoutWeek(week, occs, maxLanes, { skip, noMoreLane } = {}) {
  const N = week.length;
  const ws = week[0], we = week[N - 1];
  const segs = [];
  const seen = new Set();
  for (const o of occs) {
    if (o.endDate < ws || o.date > we) continue;
    if (skip && skip(o)) continue;
    if (seen.has(o.key)) continue;
    seen.add(o.key);
    // 夜勤など翌日の朝に終わる時間指定の予定は開始日にだけ表示（旅行など2日以上にわたる予定は帯でつなげる）
    const end = !o.ev.allDay && o.endDate > o.date && diffDays(o.date, o.endDate) === 1 && toMin(o.ev.end) <= toMin(o.ev.start) ? o.date : o.endDate;
    const s = o.date < ws ? ws : o.date;
    const e = end > we ? we : end;
    segs.push({ o, col: diffDays(ws, s), span: diffDays(s, e) + 1, contL: o.date < ws, contR: end > we });
  }
  segs.sort((a, b) => (b.span > 1 || b.o.ev.allDay) - (a.span > 1 || a.o.ev.allDay) || b.span - a.span || a.col - b.col || compareOcc(a.o, b.o));
  const lanes = [];
  const placed = [];
  const hidden = new Array(N).fill(0);
  for (const sg of segs) {
    let lane = 0;
    for (;; lane++) {
      if (!lanes[lane]) lanes[lane] = new Array(N).fill(false);
      let free = true;
      for (let c = sg.col; c < sg.col + sg.span; c++) if (lanes[lane][c]) { free = false; break; }
      if (free) break;
    }
    for (let c = sg.col; c < sg.col + sg.span; c++) lanes[lane][c] = true;
    if (lane < maxLanes) placed.push({ ...sg, lane });
    else for (let c = sg.col; c < sg.col + sg.span; c++) hidden[c]++;
  }
  // 「ほか◯件」を出す日は、最後のレーンを件数表示に使う（noMoreLane のときは件数だけ返す）
  if (hidden.some((n) => n > 0) && maxLanes > 0 && !noMoreLane) {
    const out = [];
    const extra = new Array(N).fill(0);
    for (const p of placed) {
      if (p.lane === maxLanes - 1) {
        let clash = false;
        for (let c = p.col; c < p.col + p.span; c++) if (hidden[c]) clash = true;
        if (clash) { for (let c = p.col; c < p.col + p.span; c++) extra[c]++; continue; }
      }
      out.push(p);
    }
    return { bars: out, more: hidden.map((n, i) => n + extra[i]) };
  }
  return { bars: placed, more: hidden };
}

// ---------- 表示用の文字 ----------
export const hm = (t) => (t ? `${Number(t.slice(0, 2))}:${t.slice(3, 5)}` : '');
// onDate：表示している日（途中の日・最後の日の表示に使う）／occStart：繰り返しの予定のときの、その回の開始日
export function timeRange(ev, onDate, occStart) {
  const span = ev.endDate && ev.endDate > ev.date ? diffDays(ev.date, ev.endDate) : 0;
  const start = occStart || ev.date, endD = addDays(start, span);
  const md = (d) => `${Number(parts(d)[1])}/${Number(parts(d)[2])}`;
  if (ev.allDay) return span ? `終日（${md(endD)}まで）` : '終日';
  // 日付をまたぐ予定：途中の日は「終日」、最後の日は「〜終わりの時刻」
  if (onDate && span && onDate > start) return onDate < endD ? '終日' : `〜${hm(ev.end)}`;
  if (span > 1 || (span === 1 && ev.end > ev.start)) return `${hm(ev.start)}〜${md(endD)} ${hm(ev.end)}`;
  return `${hm(ev.start)}〜${span ? '翌' : ''}${hm(ev.end)}`;
}
export const dayLabel = (d) => {
  const [, m, dd] = parts(d);
  return `${m}月${dd}日（${WD[dow(d)]}）`;
};
export const shortDay = (d) => {
  const [, m, dd] = parts(d);
  return `${m}/${dd}（${WD[dow(d)]}）`;
};
export function relDay(d, today) {
  const n = diffDays(today, d);
  if (n === 0) return '今日';
  if (n === 1) return '明日';
  if (n === 2) return 'あさって';
  if (n === -1) return '昨日';
  return null;
}
export const dayTone = (d) => (holidayName(d) || dow(d) === 0 ? 'sun' : dow(d) === 6 ? 'sat' : '');

// 予定の色
export function evColor(ev, cats) {
  if (ev.busy) return pal('gray');
  if (ev.kind === 'shift' && ev.meta && ev.meta.color) return pal(ev.meta.color);
  // 共有されたシフト（勤務時間・休日のみ など）は、その人の色で表示
  if (ev.kind === 'shift' && !isMine(ev)) { const p = people().get(ev.owner); return pal(p ? p.color : 'gray'); }
  if (ev.catInfo) return pal(ev.catInfo.color);
  const c = (cats || S.settings.categories).find((x) => x.id === ev.cat);
  return pal(c ? c.color : ev.kind === 'anniv' ? 'rose' : 'gray');
}

let pcache = { rev: -1, map: null };
const people = () => (pcache.rev === S.rev ? pcache.map : (pcache = { rev: S.rev, map: peopleMap() }).map);

// シフトの勤務時間（分）
export function shiftMinutes(ev) {
  if (!ev || ev.allDay || (ev.meta && ev.meta.isOff)) return 0;
  let m = toMin(ev.end) - toMin(ev.start);
  if (m <= 0) m += 1440;
  // 休憩時間を除いた実働
  const b = ev.meta && Number(ev.meta.brk);
  if (b > 0) m = Math.max(0, m - b);
  return m;
}

// 記念日：次の日付と、あと何日・何年目
export function nextAnniv(ev, today) {
  const [ty] = parts(today);
  const [, m, d] = parts(ev.date);
  for (const y of [ty, ty + 1]) {
    const dim = daysInMonth(y, m - 1);
    const date = ymd(y, m - 1, Math.min(d, dim));
    if (date >= today) {
      const base = ev.meta && ev.meta.baseYear;
      return { date, days: diffDays(today, date), years: base ? y - base : null };
    }
  }
  return null;
}
export function annivSuffix(ev, year) {
  const base = ev.meta && ev.meta.baseYear;
  if (!base) return '';
  const n = year - base;
  if (n <= 0) return '';
  if (ev.meta.annivType === 'birthday') return `${n}歳`;
  return `${n}周年`;
}

export function ownerOf(ev) {
  if (isMine(ev)) return null;
  return peopleMap().get(ev.owner) || { name: '？', color: 'gray' };
}

export const minutesLabel = (m) => {
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}時間${r}分` : `${h}時間`;
};
export const fmtMin = (m) => `${Math.floor(m / 60) % 24}:${pad(m % 60)}`;
