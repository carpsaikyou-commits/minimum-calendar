// シフトの一括共有・自動共有
// シフトを相手の分まで複製せず、「誰に・どの範囲を・どの期間」見せるかのルールだけを保存する。
// 相手が同期するたびに、本人のシフトをルールと所属グループに基づいてサーバー側で判定して返す。
import { fail, str } from './util.js';
import { isDate } from '../shared/dates.js';

export const SHIFT_LEVELS = ['full', 'time', 'off', 'busy']; // ①シフト名・時間・休日 ②時間・休日 ③休日のみ ④予定あり・なし
const RANK = { busy: 1, off: 2, time: 3, full: 4 };
const MAX_RULES = 40;

// 自分（viewer）に向けたルール：シフトの持ち主ごと
export async function rulesForViewer(env, me, groupIds) {
  const rows = (await env.DB.prepare(
    `SELECT * FROM shift_shares WHERE owner_id != ?1 AND ((target_type = 'user' AND target_id = ?1) OR (target_type = 'group' AND target_id IN (SELECT value FROM json_each(?2))))`
  ).bind(me, JSON.stringify(groupIds)).all()).results;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.owner_id)) map.set(r.owner_id, []);
    map.get(r.owner_id).push(r);
  }
  return map;
}

// あるシフトを、ルールに基づいて viewer が見られるか
export function shiftRuleAccess(ev, circle) {
  const rules = circle.shiftRules && circle.shiftRules.get(ev.owner_id);
  if (!rules || !rules.length || ev.kind !== 'shift' || ev.deleted_at) return null;
  let off = false;
  try {
    const meta = JSON.parse(ev.meta || '{}');
    if (meta.noShare) return null; // テンプレートで「共有しない」にしたシフト
    off = !!meta.isOff;
  } catch {}
  let best = null;
  const groups = [], members = [];
  for (const r of rules) {
    // 期間：夜勤のように翌日に終わるシフトは、開始日・終了日のどちらかが期間内なら対象
    if (r.from_date && ev.end_date < r.from_date) continue;
    if (!r.auto && r.to_date && ev.start_date > r.to_date) continue;
    if (r.target_type === 'group') {
      const gm = circle.groupMembers.get(r.target_id);
      if (!circle.roles.has(r.target_id) || !gm || !gm.has(ev.owner_id)) continue; // 自分も持ち主も、そのグループのメンバーである必要
    } else if (r.target_type === 'user') {
      if (r.target_id !== circle.userId || !circle.coMembers.has(ev.owner_id)) continue;
    } else continue;
    // 「休日のみ」は勤務のシフトを見せない。「予定あり・なし」は休みを見せない（予定なし扱い）
    if (r.level === 'off' && !off) continue;
    if (r.level === 'busy' && off) continue;
    if (r.target_type === 'group') groups.push(r.target_id); else members.push(circle.userId);
    if (!best || RANK[r.level] > RANK[best.level] || (r.level === best.level && r.place && !best.place)) best = r;
  }
  if (!best) return null;
  return { level: best.level === 'busy' ? 'busy' : 'view', shift: best.level, place: !!best.place && best.level === 'full', groups, members: members.length ? [circle.userId] : [] };
}

// 予定の共有（event_shares）とシフトの共有ルールのうち、詳しく見られる方を使う
export function mergeAccess(base, rule) {
  if (!rule) return base;
  if (!base) return rule;
  if (base.level === 'edit' || base.level === 'view') return { ...base, groups: [...new Set([...base.groups, ...rule.groups])] };
  // base は「予定ありのみ」
  if (rule.shift === 'busy') return base;
  return { ...rule, groups: [...new Set([...base.groups, ...rule.groups])] };
}

// ルールに基づいて相手に見せる形
export function presentShift(e, acc) {
  const off = !!(e.meta && e.meta.isOff);
  const out = {
    id: e.id, owner: e.owner, kind: 'shift', date: e.date, endDate: e.endDate, start: e.start, end: e.end, allDay: e.allDay,
    rrule: e.rrule, exdates: e.exdates, upd: e.upd, groups: acc.groups, members: acc.members,
    vis: acc.groups.length ? 'groups' : 'members', canEdit: false, shareLevel: acc.shift, cat: '', loc: '', memo: '',
  };
  if (acc.shift === 'busy') {
    return { ...out, kind: 'event', title: '予定あり', busy: true, meta: { isOff: false } };
  }
  if (acc.shift === 'full') {
    out.title = e.title;
    out.meta = { short: e.meta.short, color: e.meta.color, isOff: off, brk: e.meta.brk };
    if (acc.place && e.loc) out.loc = e.loc;
  } else {
    out.title = off ? '休み' : '仕事';
    out.meta = { short: off ? '休' : '仕', isOff: off };
  }
  if (acc.shift === 'off') { out.allDay = true; out.start = ''; out.end = ''; out.endDate = out.date; }
  return out;
}

// ---------- 設定（本人） ----------
export async function listMyRules(env, me) {
  return (await env.DB.prepare('SELECT * FROM shift_shares WHERE owner_id = ? ORDER BY created_at').bind(me).all()).results.map(ruleOut);
}
export function ruleOut(r) {
  return { type: r.target_type, id: r.target_id, owner: r.owner_id, level: r.level, from: r.from_date || null, to: r.auto ? null : r.to_date || null, auto: !!r.auto, place: !!r.place, updatedAt: r.updated_at };
}

// ルールを変えた相手の端末は、次の同期で見える範囲を作り直す
async function viewersOf(env, me, targets) {
  const ids = new Set();
  for (const t of targets) {
    if (t.type === 'user') ids.add(t.id);
    else {
      const rows = (await env.DB.prepare('SELECT user_id FROM members WHERE group_id = ?').bind(t.id).all()).results;
      for (const r of rows) if (r.user_id !== me) ids.add(r.user_id);
    }
  }
  return [...ids];
}
async function bump(env, ids) {
  if (!ids.length) return;
  await env.DB.prepare(`UPDATE users SET epoch = epoch + 1 WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).run();
}

export async function saveRules(env, me, circle, body) {
  const targets = (Array.isArray(body.targets) ? body.targets : []).slice(0, 30).map((t) => ({ type: t && t.type === 'group' ? 'group' : 'user', id: str(t && t.id, 64) }));
  if (!targets.length) fail(400, '共有する相手を選んでください');
  for (const t of targets) {
    if (t.type === 'group' && !circle.roles.has(t.id)) fail(403, '参加しているグループだけを選べます');
    if (t.type === 'user' && (t.id === me || !circle.coMembers.has(t.id))) fail(403, '同じグループのメンバーだけを選べます');
  }
  const level = SHIFT_LEVELS.includes(body.level) ? body.level : 'full';
  const auto = !!body.auto;
  const from = body.from == null || body.from === '' ? null : isDate(body.from) ? body.from : fail(400, '期間が正しくありません');
  let to = auto || body.to == null || body.to === '' ? null : isDate(body.to) ? body.to : fail(400, '期間が正しくありません');
  if (from && to && to < from) fail(400, '期間が正しくありません');
  if (!auto && !to && !from) to = null; // 「登録済みのすべて」：期間の制限なし（自動共有はオフ）
  const place = level === 'full' && !!body.place;
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM shift_shares WHERE owner_id = ?').bind(me).first();
  if ((count?.n || 0) >= MAX_RULES) fail(400, '共有先が多すぎます。使っていない共有を停止してください');
  const now = Date.now();
  await env.DB.batch(targets.map((t) => env.DB.prepare(
    `INSERT INTO shift_shares (owner_id, target_type, target_id, level, from_date, to_date, auto, place, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?9)
     ON CONFLICT(owner_id, target_type, target_id) DO UPDATE SET level = ?4, from_date = ?5, to_date = ?6, auto = ?7, place = ?8, updated_at = ?9`
  ).bind(me, t.type, t.id, level, from, to, auto ? 1 : 0, place ? 1 : 0, now)));
  await bump(env, await viewersOf(env, me, targets));
  return listMyRules(env, me);
}

export async function deleteRule(env, me, body) {
  const t = { type: body && body.type === 'group' ? 'group' : 'user', id: str(body && body.id, 64) };
  await env.DB.prepare('DELETE FROM shift_shares WHERE owner_id = ? AND target_type = ? AND target_id = ?').bind(me, t.type, t.id).run();
  await bump(env, await viewersOf(env, me, [t]));
  return listMyRules(env, me);
}

// 自分に共有されているシフト（誰から・どの範囲で）
export function incomingFor(circle) {
  const out = [];
  for (const [owner, rules] of circle.shiftRules || []) {
    const ok = rules.filter((r) => r.target_type === 'user' ? circle.coMembers.has(owner) : circle.roles.has(r.target_id) && circle.groupMembers.get(r.target_id)?.has(owner));
    if (!ok.length) continue;
    const best = ok.reduce((a, b) => (RANK[b.level] > RANK[a.level] ? b : a));
    out.push({ owner, level: best.level, auto: ok.some((r) => r.auto), via: ok.map((r) => (r.target_type === 'group' ? r.target_id : 'me')) });
  }
  return out;
}

// グループから抜けた・外された・グループが消えたときの後片付け（共有の範囲を広げない）
export async function pruneAfterLeave(env, userId, groupId) {
  const co = `SELECT DISTINCT b.user_id FROM members a JOIN members b ON a.group_id = b.group_id JOIN cal_groups g ON g.id = a.group_id AND g.deleted_at IS NULL WHERE a.user_id = ?1`;
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM shift_shares WHERE owner_id = ? AND target_type = 'group' AND target_id = ?`).bind(userId, groupId),
    env.DB.prepare(`DELETE FROM shift_shares WHERE target_type = 'user' AND owner_id = ?1 AND target_id NOT IN (${co})`).bind(userId),
    env.DB.prepare(`DELETE FROM shift_shares WHERE target_type = 'user' AND target_id = ?1 AND owner_id NOT IN (${co})`).bind(userId),
  ]);
}
export async function pruneGroup(env, groupId, userIds) {
  await env.DB.prepare(`DELETE FROM shift_shares WHERE target_type = 'group' AND target_id = ?`).bind(groupId).run();
  for (const u of userIds) await pruneAfterLeave(env, u, groupId);
}
