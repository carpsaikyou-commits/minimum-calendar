// シフトの登録・削除（テンプレートから）
import { S, saveEvents, deleteEvents, newId, groupById } from '../lib/store.js';
import { myShiftOn } from '../lib/cal.js';
import { addDays } from '../../shared/dates.js';
import { CHARA_OK, confirmDialog } from '../ui.jsx';
import { shortDay, hm } from '../lib/cal.js';

// テンプレートの時間の表示（例：9:00〜18:20）
export const tplTime = (t) => (t.allDay ? (t.isOff ? '休み' : '終日') : `${hm(t.start)}〜${t.end <= t.start ? '翌' : ''}${hm(t.end)}`);
// テンプレートに登録されている勤務先
export const workplaces = () => [...new Set((S.settings.templates || []).map((t) => (t.loc || '').trim()).filter(Boolean))];

export function shiftEvent(t, date, existing) {
  const share = t.share || { vis: 'private', groups: [], busyGroups: [] };
  // 「このシフトは共有しない」テンプレートは、共有ルールにもグループ共有にも乗せない
  const groups = t.noShare ? [] : (share.groups || []).filter((g) => groupById(g));
  const ev = {
    ...(existing || {}),
    id: existing ? existing.id : newId('s'),
    kind: 'shift',
    title: t.name,
    date,
    endDate: date,
    allDay: !!t.allDay,
    start: t.allDay ? '' : t.start,
    end: t.allDay ? '' : t.end,
    cat: t.isOff ? 'holiday' : 'work',
    loc: t.loc || '',
    memo: (existing && existing.memo) || '',
    rrule: null,
    exdates: [],
    vis: share.vis === 'groups' && groups.length ? 'groups' : 'private',
    groups,
    busyGroups: (share.busyGroups || []).filter((g) => groups.includes(g)),
    members: [],
    detail: 'full',
    notify: t.notify || [],
    meta: { tpl: t.id, short: t.short || t.name.slice(0, 1), color: t.color, isOff: !!t.isOff, ...(!t.allDay && t.brk > 0 ? { brk: t.brk } : {}), ...(t.noShare ? { noShare: true } : {}) },
    src: (existing && existing.src) || 'shift',
  };
  if (!ev.allDay && ev.end <= ev.start) ev.endDate = addDays(date, 1);
  return ev;
}

// シフトが確定した期間（自分で設定する。例：お店から確定版が出た月）
export const fixedPeriods = () => (Array.isArray(S.settings.shiftFixed) ? S.settings.shiftFixed : []);
export const isFixed = (d) => fixedPeriods().some((p) => d >= p.from && d <= p.to);
// 確定した期間を変えるときは、ひと声かける
export async function confirmFixed(dates) {
  const n = dates.filter(isFixed).length;
  if (!n) return true;
  return confirmDialog({ title: '確定したシフトの期間です', message: `${n > 1 ? `${n}日が` : 'この日は'}「確定」にした期間に入っています。変更してもよいですか？`, ok: '変更する' });
}
// よく使うテンプレート（最近120日に使った回数）
export function tplUsage(today) {
  const from = addDays(today, -120);
  const n = new Map();
  for (const e of Object.values(S.events)) {
    if (e.kind !== 'shift' || !e.meta || !e.meta.tpl || e.date < from) continue;
    if (e.owner && S.me && e.owner !== S.me.id && e.owner !== 'local') continue;
    n.set(e.meta.tpl, (n.get(e.meta.tpl) || 0) + 1);
  }
  return n;
}
// 並び順：設定で「よく使う順」がオンなら回数の多い順（同じ回数は登録順）
export function orderedTemplates(list, today) {
  if (!(S.settings.prefs && S.settings.prefs.tplByUse)) return list;
  const u = tplUsage(today);
  return list.map((t, i) => ({ t, i, n: u.get(t.id) || 0 })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.t);
}

export function applyTemplate(t, dates, opt = {}) {
  if (!dates.length) return;
  const evs = dates.map((d) => shiftEvent(t, d, myShiftOn(d)));
  const first = !localStorage.getItem('mc2_first_shift');
  if (first) localStorage.setItem('mc2_first_shift', '1');
  const label = first ? 'はじめてのシフトを登録しました'
    : dates.length > 1 ? `${dates.length}日に「${t.name}」を登録しました` : `${shortDay(dates[0])} ${t.name}`;
  saveEvents(evs, { label, dedupeDay: true, chara: first ? CHARA_OK : null, ...opt });
}

export function removeShift(date) {
  const ex = myShiftOn(date);
  if (ex) deleteEvents([ex.id], { label: 'シフトを消しました' });
}
export function removeShifts(dates) {
  const ids = dates.map((d) => myShiftOn(d)).filter(Boolean).map((e) => e.id);
  if (ids.length) deleteEvents(ids, { label: `${ids.length}日分のシフトを消しました` });
}
