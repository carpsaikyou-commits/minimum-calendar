// 日付ユーティリティ（UTC基準で計算し、夏時間などの影響を受けないようにする）
export const pad = (n) => String(n).padStart(2, '0');
export const WD = ['日', '月', '火', '水', '木', '金', '土'];

export function toUTC(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
export function fromUTC(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
export function ymd(y, m, d) { // m: 0-11
  return fromUTC(Date.UTC(y, m, d));
}
export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return fromUTC(toUTC(s)) === s;
}
export function isTime(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
export const addDays = (s, n) => fromUTC(toUTC(s) + n * 86400000);
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000); // b - a
export const dow = (s) => new Date(toUTC(s)).getUTCDay();
export const parts = (s) => s.split('-').map(Number); // [y, m(1-12), d]
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // m: 0-11
export const monthKey = (s) => s.slice(0, 7);
export function addMonths(y, m, n) { // m: 0-11
  const t = y * 12 + m + n;
  return [Math.floor(t / 12), ((t % 12) + 12) % 12];
}
export const toMin = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 0);
export const fromMin = (n) => {
  n = ((n % 1440) + 1440) % 1440;
  return `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
};
// 端末のローカル日付
export function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
// 日本時間の現在（サーバー用）
export function nowJST() {
  const d = new Date(Date.now() + 9 * 3600000);
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
// 日本時間の日付＋分 → UNIXミリ秒
export function jstToMs(date, min) {
  return toUTC(date) + min * 60000 - 9 * 3600000;
}
export function fmtMD(s) {
  const [, m, d] = parts(s);
  return `${m}月${d}日`;
}
export function fmtMDW(s) {
  const [, m, d] = parts(s);
  return `${m}月${d}日（${WD[dow(s)]}）`;
}
export function fmtShort(s) {
  const [, m, d] = parts(s);
  return `${m}/${d}（${WD[dow(s)]}）`;
}
// 週の始まり（0=日曜, 1=月曜）に合わせた週の開始日
export function weekStartOf(s, ws = 0) {
  const w = dow(s);
  return addDays(s, -((w - ws + 7) % 7));
}
