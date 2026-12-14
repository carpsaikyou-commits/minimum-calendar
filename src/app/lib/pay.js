// 給料見込み（任意の機能）：登録したシフトから、時給をもとに「推定額」を計算する
// ・税金・社会保険料などは引かない（手取りや給与明細とは別もの）
// ・休憩時間は勤務時間から除く。深夜（22時〜翌5時）と、1日8時間を超えた分の割増は、それぞれオンにしたときだけ足す
import { S } from './store.js';
import { isMine, shiftMinutes } from './cal.js';
import { addDays, parts, ymd, addMonths, daysInMonth, toMin } from '../../shared/dates.js';

export const DEFAULT_PAY = { on: false, wage: 0, wages: {}, closeDay: 0, payDay: 25, payMonth: 1, night: true, ot: false, trans: 0 };
export const payConf = () => ({ ...DEFAULT_PAY, ...(S.settings.pay || {}), wages: { ...((S.settings.pay && S.settings.pay.wages) || {}) } });

const lastDay = (y, m0) => daysInMonth(y, m0);
// 締日（0は末日）で区切った期間のうち、monthKey（YYYY-MM）の月に締める期間
export function payPeriod(monthKey, closeDay) {
  const y = Number(monthKey.slice(0, 4)), m0 = Number(monthKey.slice(5, 7)) - 1;
  if (!closeDay) return { from: ymd(y, m0, 1), to: ymd(y, m0, lastDay(y, m0)) };
  const cd = Math.min(closeDay, lastDay(y, m0));
  const [py, pm0] = addMonths(y, m0, -1);
  const pcd = Math.min(closeDay, lastDay(py, pm0));
  return { from: addDays(ymd(py, pm0, pcd), 1), to: ymd(y, m0, cd) };
}
// 給料日（payMonth：0 当月・1 翌月、payDay：0 は末日）
export function payDate(monthKey, conf) {
  const y = Number(monthKey.slice(0, 4)), m0 = Number(monthKey.slice(5, 7)) - 1;
  const [py, pm0] = addMonths(y, m0, conf.payMonth ? 1 : 0);
  const d = conf.payDay ? Math.min(conf.payDay, lastDay(py, pm0)) : lastDay(py, pm0);
  return ymd(py, pm0, d);
}
// 今日を含む期間が締まる月
export function currentPayMonth(today, closeDay) {
  const [y, m, d] = parts(today);
  const key = `${y}-${String(m).padStart(2, '0')}`;
  if (!closeDay || d <= Math.min(closeDay, lastDay(y, m - 1))) return key;
  const [ny, nm0] = addMonths(y, m - 1, 1);
  return `${ny}-${String(nm0 + 1).padStart(2, '0')}`;
}

// 深夜（22:00〜翌5:00）にかかる分数
export function nightMinutes(start, end) {
  const st = toMin(start);
  let en = toMin(end);
  if (en <= st) en += 1440;
  let n = 0;
  for (const [a, b] of [[0, 300], [1320, 1740], [2760, 3180]]) n += Math.max(0, Math.min(en, b) - Math.max(st, a));
  return n;
}

export function wageFor(ev, conf) {
  const loc = (ev.loc || '').trim();
  const w = loc && Number(conf.wages[loc]) > 0 ? Number(conf.wages[loc]) : Number(conf.wage) || 0;
  return w > 0 ? w : 0;
}

// 期間内の自分のシフトから見込みを計算する
export function estimate(from, to, conf = payConf()) {
  const r = { days: 0, min: 0, nightMin: 0, otMin: 0, base: 0, nightPay: 0, otPay: 0, trans: 0, total: 0, noWage: 0, byWp: new Map() };
  for (const ev of Object.values(S.events)) {
    if (ev.kind !== 'shift' || !isMine(ev) || ev.date < from || ev.date > to) continue;
    if (ev.allDay || (ev.meta && ev.meta.isOff)) continue;
    const work = shiftMinutes(ev);
    if (!work) continue;
    const wage = wageFor(ev, conf);
    r.days++;
    r.min += work;
    if (!wage) { r.noWage++; const k0 = (ev.loc || '').trim(); if (k0 && !r.byWp.has(k0)) r.byWp.set(k0, { days: 0, min: 0, pay: 0, wage: 0 }); continue; }
    const night = conf.night ? Math.min(nightMinutes(ev.start, ev.end), work) : 0;
    const ot = conf.ot ? Math.max(0, work - 480) : 0;
    const base = (wage * work) / 60;
    const np = (wage * 0.25 * night) / 60;
    const op = (wage * 0.25 * ot) / 60;
    r.nightMin += night;
    r.otMin += ot;
    r.base += base;
    r.nightPay += np;
    r.otPay += op;
    r.trans += Number(conf.trans) > 0 ? Number(conf.trans) : 0;
    const k = (ev.loc || '').trim();
    const b = r.byWp.get(k) || { days: 0, min: 0, pay: 0, wage };
    b.days++; b.min += work; b.pay += base + np + op;
    r.byWp.set(k, b);
  }
  r.base = Math.floor(r.base);
  r.nightPay = Math.floor(r.nightPay);
  r.otPay = Math.floor(r.otPay);
  r.total = r.base + r.nightPay + r.otPay + r.trans;
  return r;
}

export const yen = (n) => '¥' + Math.round(n).toLocaleString('ja-JP');
