// 日本の祝日（2000〜2099年）を計算で求める
import { pad, dow, addDays } from './dates.js';

const cache = new Map();

function nthMonday(y, m, n) { // m: 1-12
  const first = `${y}-${pad(m)}-01`;
  const w = dow(first);
  const offset = (8 - w) % 7; // 最初の月曜まで
  return addDays(first, offset + (n - 1) * 7);
}

function equinox(y, spring) {
  const base = spring ? 20.8431 : 23.2488;
  return Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
}

export function holidaysOf(y) {
  if (cache.has(y)) return cache.get(y);
  const h = new Map();
  const add = (m, d, name) => h.set(`${y}-${pad(m)}-${pad(d)}`, name);
  const addS = (s, name) => h.set(s, name);
  add(1, 1, '元日');
  addS(nthMonday(y, 1, 2), '成人の日');
  add(2, 11, '建国記念の日');
  if (y >= 2020) add(2, 23, '天皇誕生日');
  add(3, equinox(y, true), '春分の日');
  add(4, 29, '昭和の日');
  add(5, 3, '憲法記念日');
  add(5, 4, 'みどりの日');
  add(5, 5, 'こどもの日');
  if (y === 2020) add(7, 23, '海の日');
  else if (y === 2021) add(7, 22, '海の日');
  else addS(nthMonday(y, 7, 3), '海の日');
  if (y === 2020) add(8, 10, '山の日');
  else if (y === 2021) add(8, 8, '山の日');
  else if (y >= 2016) add(8, 11, '山の日');
  addS(nthMonday(y, 9, 3), '敬老の日');
  add(9, equinox(y, false), '秋分の日');
  if (y === 2020) add(7, 24, 'スポーツの日');
  else if (y === 2021) add(7, 23, 'スポーツの日');
  else addS(nthMonday(y, 10, 2), y >= 2020 ? 'スポーツの日' : '体育の日');
  add(11, 3, '文化の日');
  add(11, 23, '勤労感謝の日');
  // 国民の休日（祝日に挟まれた平日）
  const keys = [...h.keys()].sort();
  for (const k of keys) {
    const next = addDays(k, 2);
    const mid = addDays(k, 1);
    if (h.has(next) && !h.has(mid) && dow(mid) !== 0) h.set(mid, '国民の休日');
  }
  // 振替休日
  for (const k of [...h.keys()].sort()) {
    if (dow(k) === 0) {
      let d = addDays(k, 1);
      while (h.has(d)) d = addDays(d, 1);
      h.set(d, '振替休日');
    }
  }
  cache.set(y, h);
  return h;
}

export function holidayName(s) {
  const y = Number(s.slice(0, 4));
  if (y < 2000 || y > 2099) return '';
  return holidaysOf(y).get(s) || '';
}
