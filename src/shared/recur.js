// 繰り返し予定の展開（フロントエンドとサーバーで共用）
// rrule: { freq: 'daily'|'weekly'|'monthly'|'yearly', interval?: n, byweekday?: [0-6], until?: 'YYYY-MM-DD', count?: n }
import { toUTC, fromUTC, addDays, diffDays, dow, parts, daysInMonth, isDate, pad } from './dates.js';

const MAX_ITER = 4000;

export function validRrule(r) {
  if (!r || typeof r !== 'object') return null;
  const freq = ['daily', 'weekly', 'monthly', 'yearly'].includes(r.freq) ? r.freq : null;
  if (!freq) return null;
  const out = { freq, interval: Math.min(Math.max(parseInt(r.interval || 1, 10) || 1, 1), 99) };
  if (freq === 'weekly' && Array.isArray(r.byweekday)) {
    const w = [...new Set(r.byweekday.map(Number).filter((n) => n >= 0 && n <= 6))].sort();
    if (w.length) out.byweekday = w;
  }
  if (r.until && isDate(r.until)) out.until = r.until;
  if (r.count && Number(r.count) > 0) out.count = Math.min(Number(r.count), 999);
  if (r.clamp) out.clamp = true;
  return out;
}

// ev: { date, endDate, rrule, exdates } → [{ date, endDate }]（from〜to と重なるもの）
export function occurrences(ev, from, to) {
  const span = Math.max(0, diffDays(ev.date, ev.endDate || ev.date));
  const ex = ev.exdates && ev.exdates.length ? new Set(ev.exdates) : null;
  const out = [];
  const push = (d) => {
    const e = addDays(d, span);
    if (e < from || d > to) return;
    if (ex && ex.has(d)) return;
    out.push({ date: d, endDate: e });
  };
  const r = ev.rrule;
  if (!r) {
    push(ev.date);
    return out;
  }
  const interval = r.interval || 1;
  const until = r.until && r.until < to ? r.until : to;
  const count = r.count || Infinity;
  const start = ev.date;
  let n = 0;
  if (r.freq === 'daily') {
    let k = 0;
    if (count === Infinity) k = Math.max(0, Math.floor((diffDays(start, from) - span) / interval));
    for (let i = 0; i < MAX_ITER; i++, k++) {
      if (k >= count) break;
      const d = addDays(start, k * interval);
      if (d > until) break;
      push(d);
    }
  } else if (r.freq === 'weekly') {
    const days = r.byweekday && r.byweekday.length ? r.byweekday : [dow(start)];
    const ws = addDays(start, -dow(start));
    let w = 0;
    if (count === Infinity) w = Math.max(0, Math.floor((diffDays(ws, from) - span - 7) / (7 * interval)));
    else n = 0;
    for (let i = 0; i < MAX_ITER; i++, w++) {
      const base = addDays(ws, w * 7 * interval);
      if (base > until) break;
      let stop = false;
      for (const wd of days) {
        const d = addDays(base, wd);
        if (d < start) continue;
        if (d > until) { stop = true; break; }
        if (n >= count) { stop = true; break; }
        n++;
        push(d);
      }
      if (stop) break;
    }
  } else if (r.freq === 'monthly' || r.freq === 'yearly') {
    const [sy, sm, sd] = parts(start);
    const stepM = r.freq === 'monthly' ? interval : interval * 12;
    let k = 0;
    if (count === Infinity) {
      const [fy, fm] = parts(from);
      const monthsDiff = (fy - sy) * 12 + (fm - sm) - Math.ceil(span / 28) - 1;
      k = Math.max(0, Math.floor(monthsDiff / stepM));
    }
    for (let i = 0; i < MAX_ITER; i++, k++) {
      const t = (sy * 12 + (sm - 1)) + k * stepM;
      const y = Math.floor(t / 12), m = t % 12;
      const dim = daysInMonth(y, m);
      let day = sd;
      if (sd > dim) {
        if (!r.clamp) { if (`${y}-${pad(m + 1)}-01` > until) break; continue; }
        day = dim;
      }
      const d = `${y}-${pad(m + 1)}-${pad(day)}`;
      if (d > until) break;
      if (n >= count) break;
      n++;
      push(d);
    }
  }
  return out;
}

// 予定がある日付の一覧（from〜to の範囲内に切り詰め）
export function eachDay(a, b, from, to) {
  const s = a < from ? from : a;
  const e = b > to ? to : b;
  const out = [];
  for (let d = s; d <= e; d = addDays(d, 1)) out.push(d);
  return out;
}

export function rruleLabel(r) {
  if (!r) return '';
  const iv = r.interval || 1;
  if (r.freq === 'daily') return iv === 1 ? '毎日' : `${iv}日ごと`;
  if (r.freq === 'weekly') {
    const W = ['日', '月', '火', '水', '木', '金', '土'];
    if (r.byweekday && r.byweekday.join() === '1,2,3,4,5') return '平日';
    const w = r.byweekday && r.byweekday.length ? r.byweekday.map((x) => W[x]).join('・') : '';
    return (iv === 1 ? '毎週' : iv === 2 ? '隔週' : `${iv}週ごと`) + (w ? ` ${w}` : '');
  }
  if (r.freq === 'monthly') return iv === 1 ? '毎月' : `${iv}か月ごと`;
  if (r.freq === 'yearly') return iv === 1 ? '毎年' : `${iv}年ごと`;
  return '';
}
