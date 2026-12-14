// シフトの登録・削除（テンプレートから）
import { S, saveEvents, deleteEvents, newId, groupById } from '../lib/store.js';
import { myShiftOn } from '../lib/cal.js';
import { addDays } from '../../shared/dates.js';
import { CHARA_OK } from '../ui.jsx';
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
