// シフトの登録・削除（テンプレートから）
import { S, saveEvents, deleteEvents, newId, groupById } from '../lib/store.js';
import { myShiftOn } from '../lib/cal.js';
import { addDays } from '../../shared/dates.js';
import { CHARA_OK, confirmDialog, chooseDialog } from '../ui.jsx';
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
// 並び順：お気に入り（★）を先頭に。設定で「よく使う順」がオンなら、その中で回数の多い順（同じ回数は登録順）
export function orderedTemplates(list, today) {
  const byUse = !!(S.settings.prefs && S.settings.prefs.tplByUse);
  const u = byUse ? tplUsage(today) : new Map();
  return list.map((t, i) => ({ t, i, f: t.fav ? 1 : 0, n: u.get(t.id) || 0 })).sort((a, b) => b.f - a.f || b.n - a.n || a.i - b.i).map((x) => x.t);
}
// すでにシフトがある日に、別のシフトをまとめて入れるとき：置き換えるか・空いている日だけにするかを聞く
// 戻り値：登録する日（やめたときは null）
export async function askOverwrite(t, dates) {
  const taken = dates.filter((d) => { const e = myShiftOn(d); return e && !(e.meta && e.meta.tpl === t.id); });
  if (!taken.length) return dates;
  const empty = dates.filter((d) => !myShiftOn(d));
  const list = taken.slice(0, 5).map((d) => `${shortDay(d)}（いまは${myShiftOn(d).title}）`).join('\n') + (taken.length > 5 ? `\nほか${taken.length - 5}日` : '');
  const v = await chooseDialog({
    title: 'すでにシフトがある日があります',
    message: `選んだ${dates.length}日のうち${taken.length}日には、別のシフトが入っています。\n${list}`,
    options: [
      ...(empty.length ? [{ v: 'empty', l: `空いている${empty.length}日だけ登録`, primary: true }] : []),
      { v: 'all', l: `${taken.length}日も「${t.name}」に置き換える`, primary: !empty.length },
    ],
  });
  if (v === 'empty') return empty;
  if (v === 'all') return dates;
  return null;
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
