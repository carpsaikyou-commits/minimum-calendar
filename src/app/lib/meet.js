// 共有されたシフトから「共通の休み」と「仕事終わりに会える時間帯」を計算する（夜勤など日付をまたぐシフトにも対応）
import { S, myId } from './store.js';
import { isMine } from './cal.js';
import { occurrences } from '../../shared/recur.js';
import { addDays, toMin, parts } from '../../shared/dates.js';
import { incoming } from './shiftShare.js';

const DAY = 1440;
const DAY_START = 7 * 60; // 会える時間は 7:00〜24:00 の範囲で探す
const MIN_SLOT = 60;

const ownerOf = (ev) => (isMine(ev) ? myId() || 'local' : ev.owner);

// 人ごと・日ごとの情報を一度だけ作る（S.rev が変わったら作り直す）
let cache = { rev: -1, key: '', map: null };
function index(from, to) {
  const key = from + '|' + to;
  if (cache.rev === S.rev && cache.key === key) return cache.map;
  const map = new Map(); // owner -> { days: Map(date -> {work:[], busy:[], off:bool, allBusy:bool}), months:Set }
  const get = (o, d) => {
    if (!map.has(o)) map.set(o, { days: new Map(), months: new Map() });
    const p = map.get(o);
    if (!p.days.has(d)) p.days.set(d, { work: [], busy: [], off: false, allBusy: false, shift: false });
    return p.days.get(d);
  };
  for (const ev of Object.values(S.events)) {
    if (ev.kind === 'anniv') continue;
    const o = ownerOf(ev);
    const isShift = ev.kind === 'shift' || ev.shareLevel === 'busy';
    const off = !!(ev.meta && ev.meta.isOff);
    for (const oc of occurrences(ev, addDays(from, -1), to)) {
      if (isShift) {
        get(o, oc.date);
        // 月ごとに、シフトを登録している最初の日と最後の日を覚える（その間で勤務がない日を休みとみなす）
        const mk = oc.date.slice(0, 7), mr = map.get(o).months;
        const cur = mr.get(mk);
        mr.set(mk, cur ? [cur[0] < oc.date ? cur[0] : oc.date, cur[1] > oc.date ? cur[1] : oc.date] : [oc.date, oc.date]);
      }
      if (ev.allDay) {
        for (let d = oc.date; d <= oc.endDate; d = addDays(d, 1)) {
          const x = get(o, d);
          if (isShift) x.shift = true;
          if (off) x.off = true;
          else x.allBusy = true;
        }
        continue;
      }
      const s = toMin(ev.start), e = toMin(ev.end);
      const over = oc.endDate > oc.date || e <= s;
      const a = get(o, oc.date);
      const iv1 = [s, over ? DAY : Math.max(e, s + 15)];
      (isShift ? a.work : a.busy).push(iv1);
      if (isShift) a.shift = true;
      if (over) {
        // 夜勤：翌日の朝までふさがっている
        const b = get(o, addDays(oc.date, 1));
        (isShift ? b.work : b.busy).push([0, e]);
      }
    }
  }
  cache = { rev: S.rev, key, map };
  return map;
}

// その人のその日の状態。off: 休み（明示された休み、またはシフトを登録している月で勤務がない日）
export function dayInfo(owner, date, from, to) {
  const map = index(from, to);
  const p = map.get(owner);
  const x = (p && p.days.get(date)) || { work: [], busy: [], off: false, allBusy: false, shift: false };
  const level = owner === (myId() || 'local') ? 'me' : (incoming().find((i) => i.owner === owner) || {}).level;
  const mr = p && p.months.get(date.slice(0, 7));
  const hasMonth = !!(mr && date >= mr[0] && date <= mr[1]);
  const workStart = x.work.filter(([s]) => s > 0);
  const working = workStart.length > 0;
  let off = x.off && !working;
  // 「休日のみ」の共有では勤務が見えないので、明示された休みだけを使う
  if (!off && !working && hasMonth && level !== 'off' && !x.work.length) off = true;
  return { ...x, working, off, known: hasMonth || x.off || working, level };
}

function merge(iv) {
  const a = iv.map((x) => [...x]).sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const x of a) {
    if (out.length && x[0] <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], x[1]);
    else out.push(x);
  }
  return out;
}
function gaps(busy, ws, we) {
  const out = [];
  let cur = ws;
  for (const [s, e] of merge(busy)) {
    if (e <= cur) continue;
    if (s >= we) break;
    if (s > cur) out.push([cur, Math.min(s, we)]);
    cur = Math.max(cur, e);
  }
  if (cur < we) out.push([cur, we]);
  return out;
}

// 共通の休み（自分と、表示中の相手の誰かが両方休み）
export function commonOffWith(date, from, to, owners, today) {
  if (today && date < today) return [];
  const me = dayInfo(myId() || 'local', date, from, to);
  if (!me.off || me.allBusy) return [];
  return owners.filter((o) => { const x = dayInfo(o, date, from, to); return x.off && !x.allBusy; });
}

// 仕事終わりに会える時間帯
export function meetSlots(owner, date) {
  // 月の範囲で計算する（シフトを登録している期間の判定に月全体が必要）
  const [y, m] = parts(date);
  const from = addDays(`${y}-${String(m).padStart(2, '0')}-01`, -1), to = addDays(`${y}-${String(m).padStart(2, '0')}-28`, 5);
  const me = dayInfo(myId() || 'local', date, from, to);
  const you = dayInfo(owner, date, from, to);
  if (you.level === 'off') {
    return me.off && you.off ? { allDay: true, slots: [], note: '休みの日だけ共有されています' } : null;
  }
  // 相手のその月のシフトがわからない日は、空いていると決めつけず「未確認」と伝える
  if (!you.known) return { slots: [], unknown: true };
  if (me.allBusy || you.allBusy) return { slots: [], busy: true };
  // 仕事の前後の移動時間（設定）を見込む
  const tr = Math.max(0, Math.min(120, Number(S.settings && S.settings.prefs && S.settings.prefs.travelMin) || 0));
  const pad = ([s, e]) => [Math.max(0, s - tr), Math.min(DAY, e + tr)];
  const work = [...me.work, ...you.work].map(pad);
  const busy = [...work, ...me.busy, ...you.busy];
  const ends = work.map(([, e]) => e).filter((e) => e < DAY);
  const slots = gaps(busy, DAY_START, DAY).filter(([s, e]) => e - s >= MIN_SLOT).map(([s, e]) => ({ s, e, afterWork: ends.includes(s) }))
    .sort((a, b) => b.afterWork - a.afterWork || a.s - b.s); // 仕事終わりの時間帯を先に
  const bothOff = me.off && you.off && !busy.length;
  return { slots, bothOff, afterWork: slots.some((x) => x.afterWork), meWorking: me.working, youWorking: you.working, travel: tr };
}

// 次に会えそうな日（明日から45日先まで）：共通の休みを優先し、それより前に仕事のあと2時間以上会える日があれば併せて返す。
// 相手のシフトがわからない日は候補にしない（空いていると決めつけない）
export function nextMeet(owner, from, days = 45) {
  let evening = null;
  for (let i = 1; i <= days; i++) {
    const d = addDays(from, i);
    const r = meetSlots(owner, d);
    if (!r || r.unknown || r.busy) continue;
    if (r.allDay || r.bothOff) return { off: d, evening };
    if (!evening) {
      const x = (r.slots || []).find((v) => v.afterWork && v.e - v.s >= 120);
      if (x) evening = { date: d, s: x.s, e: x.e };
    }
  }
  return evening ? { off: null, evening } : null;
}

export const minLabel = (m) => (m >= DAY ? '24:00' : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`);
export const sharedOwners = () => incoming().map((i) => i.owner).filter((o) => !S.ui.hideMembers.includes(o));
void parts;
