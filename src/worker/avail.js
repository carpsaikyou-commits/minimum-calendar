// みんなの空き日検索（サーバー側で計算。予定の中身は相手に渡さない）
import { fail, parseJ } from './util.js';
import { isDate, isTime, addDays, diffDays, toMin, monthKey } from '../shared/dates.js';
import { occurrences } from '../shared/recur.js';
import { loadCircle, access } from './events.js';

const DAY = 1440;

// 区間 [s,e) の配列を結合
function merge(iv) {
  iv.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const x of iv) {
    if (out.length && x[0] <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], x[1]);
    else out.push([x[0], x[1]]);
  }
  return out;
}
// window [ws,we) から busy を引いた空き区間
function freeGaps(busy, ws, we) {
  const out = [];
  let cur = ws;
  for (const [s, e] of busy) {
    if (e <= cur) continue;
    if (s >= we) break;
    if (s > cur) out.push([cur, Math.min(s, we)]);
    cur = Math.max(cur, e);
    if (cur >= we) break;
  }
  if (cur < we) out.push([cur, we]);
  return out;
}
function intersect(a, b) {
  const out = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i][0], b[j][0]);
    const e = Math.min(a[i][1], b[j][1]);
    if (s < e) out.push([s, e]);
    if (a[i][1] < b[j][1]) i++; else j++;
  }
  return out;
}

export async function availability(env, me, body) {
  const from = body.from, to = body.to;
  if (!isDate(from) || !isDate(to) || to < from) fail(400, '期間が正しくありません');
  if (diffDays(from, to) > 92) fail(400, '期間は3か月以内にしてください');
  const circle = await loadCircle(env, me);
  const memberIds = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))].slice(0, 30);
  if (!memberIds.includes(me)) memberIds.unshift(me);
  for (const u of memberIds) if (u !== me && !circle.coMembers.has(u)) fail(403, '同じグループのメンバーだけを選べます');
  const mode = body.mode === 'time' ? 'time' : 'day';
  let ws = 0, we = DAY;
  if (mode === 'time') {
    if (!isTime(body.start) || !isTime(body.end)) fail(400, '時間帯が正しくありません');
    ws = toMin(body.start);
    we = toMin(body.end);
    if (we <= ws) we += DAY;
  }
  const minMin = Math.min(Math.max(parseInt(body.minMinutes || 0, 10) || 0, 0), DAY);
  const need = mode === 'time' ? Math.max(minMin, 30) : minMin;

  const users = (await env.DB.prepare(`SELECT id, name, settings FROM users WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(memberIds)).all()).results;
  const uMap = new Map(users.map((u) => [u.id, { name: u.name, settings: parseJ(u.settings, {}) }]));
  const rows = (await env.DB.prepare(
    `SELECT * FROM events WHERE owner_id IN (SELECT value FROM json_each(?1)) AND deleted_at IS NULL AND kind != 'anniv'
     AND start_date <= ?3 AND (end_date >= ?2 OR rrule IS NOT NULL)`
  ).bind(JSON.stringify(memberIds), addDays(from, -1), addDays(to, 1)).all()).results;
  const shareRows = rows.length ? (await env.DB.prepare(`SELECT event_id, target_type, target_id FROM event_shares WHERE event_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(rows.map((r) => r.id))).all()).results : [];
  const sharesBy = new Map();
  for (const s of shareRows) { if (!sharesBy.has(s.event_id)) sharesBy.set(s.event_id, []); sharesBy.get(s.event_id).push(s); }
  const marks = (await env.DB.prepare(`SELECT user_id, date, mark FROM day_marks WHERE user_id IN (SELECT value FROM json_each(?)) AND date BETWEEN ? AND ?`)
    .bind(JSON.stringify(memberIds), from, to).all()).results;

  // 共通グループの種類（職場だけでつながっている相手には、共有していない予定を空き判定に使わない）
  const kindRows = (await env.DB.prepare(
    `SELECT DISTINCT b.user_id, g.kind FROM members a JOIN members b ON a.group_id = b.group_id
     JOIN cal_groups g ON g.id = a.group_id AND g.deleted_at IS NULL WHERE a.user_id = ?`
  ).bind(me).all()).results;
  const close = new Set(kindRows.filter((r) => r.kind !== 'work').map((r) => r.user_id));
  const privPolicy = (u) => {
    const pr = uMap.get(u)?.settings?.prefs || {};
    if (pr.availIncludePrivate === false) return 'none';
    return ['all', 'close', 'none'].includes(pr.availPrivate) ? pr.availPrivate : 'close';
  };
  const includePriv = new Map(memberIds.map((u) => {
    const pol = privPolicy(u);
    return [u, u === me || pol === 'all' || (pol === 'close' && close.has(u))];
  }));

  const base = from;
  const nDays = diffDays(from, to) + 1;
  const per = new Map();
  for (const u of memberIds) per.set(u, { busy: [], off: new Set(), known: new Set(), hidden: new Set(), markFree: new Set(), markBusy: new Set() });
  for (const m of marks) {
    const p = per.get(m.user_id);
    if (m.mark === 'free') p.markFree.add(m.date); else if (m.mark === 'busy') p.markBusy.add(m.date);
  }
  for (const r of rows) {
    const owner = r.owner_id;
    const p = per.get(owner);
    const meta = parseJ(r.meta, {});
    const ev = { date: r.start_date, endDate: r.end_date, rrule: parseJ(r.rrule, null), exdates: parseJ(r.exdates, []) };
    if (owner !== me && !includePriv.get(owner) && !access(r, sharesBy.get(r.id) || [], circle)) {
      // 見せない予定がある日は「空き」と言い切らず「未確認」にする
      for (const o of occurrences(ev, addDays(from, -1), addDays(to, 1))) {
        for (let d = o.date; d <= o.endDate; d = addDays(d, 1)) if (d >= from && d <= to) p.hidden.add(d);
      }
      continue;
    }
    const isOff = (r.kind === 'shift' && meta.isOff) || (r.all_day && r.category === 'holiday');
    for (const o of occurrences(ev, addDays(from, -1), addDays(to, 1))) {
      if (r.all_day) {
        for (let d = o.date; d <= o.endDate; d = addDays(d, 1)) {
          if (d < from || d > to) continue;
          p.known.add(d);
          if (isOff) p.off.add(d);
          else p.busy.push([diffDays(base, d) * DAY, (diffDays(base, d) + 1) * DAY]);
        }
      } else {
        const s = diffDays(base, o.date) * DAY + toMin(r.start_time);
        const e = diffDays(base, o.endDate) * DAY + toMin(r.end_time);
        if (e > s) p.busy.push([s, e]);
        for (let d = o.date; d <= o.endDate; d = addDays(d, 1)) if (d >= from && d <= to) p.known.add(d);
      }
    }
  }
  for (const [, p] of per) p.busy = merge(p.busy);

  const days = [];
  for (let i = 0; i < nDays; i++) {
    const date = addDays(from, i);
    const w0 = i * DAY + ws, w1 = i * DAY + we;
    const res = {};
    let common = [[w0, w1]];
    let allFree = true, anyUnknown = false;
    for (const u of memberIds) {
      const p = per.get(u);
      const st = uMap.get(u)?.settings || {};
      const confirmed = p.known.has(date) || p.markFree.has(date) || p.markBusy.has(date) || (st.confirmedMonths || []).includes(monthKey(date));
      let gaps = p.markBusy.has(date) ? [] : freeGaps(p.busy, w0, w1);
      const fullyFree = gaps.length === 1 && gaps[0][0] === w0 && gaps[0][1] === w1;
      let s;
      if (p.off.has(date) && fullyFree) s = 'off';
      else if (fullyFree) s = confirmed ? 'free' : 'unknown';
      else if (gaps.some(([a, b]) => b - a >= Math.max(need, 30))) s = 'partial';
      else s = 'busy';
      if (p.hidden.has(date) && s !== 'busy') s = 'unknown';
      const rel = gaps.map(([a, b]) => [a - i * DAY, b - i * DAY]);
      res[u] = { s, free: s === 'busy' ? [] : rel };
      if (s === 'unknown') anyUnknown = true;
      if (s === 'busy') allFree = false;
      if (s === 'partial' && mode === 'day') allFree = false;
      common = intersect(common, gaps.length ? gaps : []);
    }
    const commonRel = common.filter(([a, b]) => b - a >= Math.max(need, 1)).map(([a, b]) => [a - i * DAY, b - i * DAY]);
    let level = 'none';
    if (mode === 'day') {
      if (allFree) level = anyUnknown ? 'maybe' : 'all';
    } else if (commonRel.length && Object.values(res).every((x) => x.s !== 'busy')) {
      level = anyUnknown ? 'maybe' : 'all';
    }
    days.push({ date, level, members: res, common: commonRel });
  }
  // 連休（全員が空いている日が続く期間）
  const runs = [];
  const minRun = Math.min(Math.max(parseInt(body.minDays || 2, 10) || 2, 2), 14);
  let start = null, len = 0, maybe = false;
  const flush = () => { if (start && len >= minRun) runs.push({ from: start, to: addDays(start, len - 1), days: len, maybe }); start = null; len = 0; maybe = false; };
  for (const d of days) {
    if (d.level === 'all' || (d.level === 'maybe' && body.includeUnknown)) {
      if (!start) start = d.date;
      len++;
      if (d.level === 'maybe') maybe = true;
    } else flush();
  }
  flush();
  return {
    members: memberIds.map((u) => ({ id: u, name: uMap.get(u)?.name || '' })),
    mode, from, to, window: mode === 'time' ? [ws, we] : null, days, runs,
  };
}
