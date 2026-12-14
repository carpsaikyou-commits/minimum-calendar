// シフトの一括共有・自動共有（ルールはサーバーに保存し、相手は本人のシフトを権限に基づいて参照する）
import { S, emit, persist, peopleMap, groupById, pull } from './store.js';
import { put, del } from './api.js';
import { kindOf } from './defaults.js';
import { addDays, parts, ymd, addMonths, daysInMonth, todayLocal } from '../../shared/dates.js';

export const LEVELS = [
  { v: 'full', l: 'シフト名・勤務時間・休日', ex: ['早番 9:00〜18:00', '休み'] },
  { v: 'time', l: '勤務時間・休日のみ', ex: ['仕事 9:00〜18:00', '休み'] },
  { v: 'off', l: '休日のみ', ex: ['休み'] },
  { v: 'busy', l: '予定あり・なしのみ', ex: ['予定あり 9:00〜18:00'] },
];
export const levelLabel = (v) => (LEVELS.find((x) => x.v === v) || LEVELS[0]).l;
export const myRules = () => (S.shiftShares && S.shiftShares.mine) || [];
export const incoming = () => (S.shiftShares && S.shiftShares.incoming) || [];
export const sharesShiftsWithMe = (owner) => incoming().find((x) => x.owner === owner) || null;

export function targetInfo(t) {
  if (t.type === 'group') {
    const g = groupById(t.id);
    return g ? { name: g.name, color: g.color || kindOf(g.kind).color, icon: kindOf(g.kind).icon, group: g } : null;
  }
  const p = peopleMap().get(t.id);
  return p ? { name: `${p.name}さん`, color: p.color, person: p } : null;
}

const md = (d) => { const [, m, dd] = parts(d); return `${m}/${dd}`; };
export function periodLabel(r) {
  if (r.auto) return r.from ? `${md(r.from)}から・今後も自動で共有` : '登録済みのすべて・今後も自動で共有';
  if (!r.from && !r.to) return '登録済みのすべて（自動共有オフ）';
  if (r.from && r.to) {
    const [fy, fm, fd] = parts(r.from), [ty, tm, td] = parts(r.to);
    if (fy === ty && fm === tm && fd === 1 && td === daysInMonth(ty, tm - 1)) return `${fm}月分`;
    return `${md(r.from)}〜${md(r.to)}`;
  }
  return r.from ? `${md(r.from)}から` : `${md(r.to)}まで`;
}

export const monthRange = (dateInMonth) => {
  const [y, m] = parts(dateInMonth);
  return { from: ymd(y, m - 1, 1), to: ymd(y, m - 1, daysInMonth(y, m - 1)) };
};
export const nextMonthStart = (d) => { const [y, m] = parts(d); const [ny, nm] = addMonths(y, m - 1, 1); return ymd(ny, nm, 1); };

// すでに同じ相手に共有している場合は、期間を広げる（狭めない）
export function mergedPeriod(prev, next) {
  if (!prev) return next;
  const from = !prev.from || !next.from ? null : prev.from < next.from ? prev.from : next.from;
  if (prev.auto || next.auto) return { from, to: null, auto: true };
  const to = !prev.to || !next.to ? null : prev.to > next.to ? prev.to : next.to;
  return { from, to, auto: false };
}

// 共有する（相手ごとに保存）。merge: 既存の期間に足す
export async function shareShifts({ targets, level, from = null, to = null, auto = false, place = false }, { merge = true } = {}) {
  const groupsBy = new Map();
  for (const t of targets) {
    const prev = merge ? myRules().find((r) => r.type === t.type && r.id === t.id) : null;
    const p = mergedPeriod(prev, { from, to: auto ? null : to, auto });
    const k = JSON.stringify(p);
    if (!groupsBy.has(k)) groupsBy.set(k, { ...p, targets: [] });
    groupsBy.get(k).targets.push({ type: t.type, id: t.id });
  }
  let mine = myRules();
  for (const g of groupsBy.values()) {
    const d = await put('/api/shift-shares', { targets: g.targets, level, from: g.from, to: g.to, auto: g.auto, place });
    mine = d.mine;
  }
  S.shiftShares = { ...S.shiftShares, mine };
  persist();
  emit();
  return mine;
}

export async function stopShare(t) {
  const d = await del(`/api/shift-shares?type=${encodeURIComponent(t.type)}&id=${encodeURIComponent(t.id)}`);
  S.shiftShares = { ...S.shiftShares, mine: d.mine };
  persist();
  emit();
}

// 共有先の候補（グループと、同じグループのメンバー）
export function candidateTargets() {
  const groups = S.groups.filter((g) => g.members.length > 1).map((g) => ({ type: 'group', id: g.id }));
  const seen = new Set();
  const people = [];
  for (const g of S.groups) for (const p of g.members) {
    if (p.id === (S.me && S.me.id) || seen.has(p.id)) continue;
    seen.add(p.id);
    people.push({ type: 'user', id: p.id });
  }
  return { groups, people };
}

// ある日付のシフトを、誰に共有しているか（AI読み取りの確認画面などで使う）
export function rulesCovering(dates) {
  return myRules().filter((r) => dates.some((d) => (!r.from || d >= r.from) && (r.auto || !r.to || d <= r.to)));
}

// 自分のシフト e が、ルールによってグループ／相手 t に共有されているか
export function ruleShares(e, t) {
  const off = !!(e.meta && e.meta.isOff);
  return myRules().some((r) => r.type === t.type && r.id === t.id
    && (!r.from || (e.endDate || e.date) >= r.from) && (r.auto || !r.to || e.date <= r.to)
    && !(r.level === 'off' && !off) && !(r.level === 'busy' && off));
}

export const refreshShares = () => pull();
void addDays; void todayLocal;
