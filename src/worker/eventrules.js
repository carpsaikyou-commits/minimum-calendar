// 予定のまとめて共有（すべての予定の内容／予定の有無だけ）
// シフトの共有ルールと同じく、予定を相手の分まで複製せず「誰に・どの範囲を」見せるかのルールだけを保存する。
// 相手が同期するたびに、本人の予定をルールと所属グループに基づいてサーバー側で判定して返す。
// ・対象：自分で登録した予定と記念日（シフトはシフトの共有ルールで扱う）
// ・対象外：ほかのカレンダーから購読・連携で取り込んだ予定、予定ごとに「まとめて共有に含めない」にした予定
// ・内容を見せる場合も、予定ごとに隠したメモ・場所は見せない（present() 側で処理）
import { fail, str } from './util.js';

export const EVENT_LEVELS = ['full', 'busy']; // ①予定の内容 ②予定の有無だけ
const MAX_RULES = 40;
const EXTERNAL = ['icsub', 'google'];

// 自分（viewer）に向けたルール：予定の持ち主ごと
export async function eventRulesForViewer(env, me, groupIds) {
  const rows = (await env.DB.prepare(
    `SELECT * FROM event_rules WHERE owner_id != ?1 AND ((target_type = 'user' AND target_id = ?1) OR (target_type = 'group' AND target_id IN (SELECT value FROM json_each(?2))))`
  ).bind(me, JSON.stringify(groupIds)).all()).results;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.owner_id)) map.set(r.owner_id, []);
    map.get(r.owner_id).push(r);
  }
  return map;
}

// まとめて共有の対象になる予定か
export function ruleTarget(ev) {
  if (!ev || ev.deleted_at || (ev.kind !== 'event' && ev.kind !== 'anniv')) return false;
  if (EXTERNAL.includes(ev.source)) return false;
  try { if (JSON.parse(ev.meta || '{}').noShare) return false; } catch {}
  return true;
}

// ある予定を、ルールに基づいて viewer が見られるか
export function eventRuleAccess(ev, circle) {
  const rules = circle.eventRules && circle.eventRules.get(ev.owner_id);
  if (!rules || !rules.length || !ruleTarget(ev)) return null;
  let full = false;
  const groups = [], members = [];
  for (const r of rules) {
    if (r.target_type === 'group') {
      const gm = circle.groupMembers.get(r.target_id);
      if (!circle.roles.has(r.target_id) || !gm || !gm.has(ev.owner_id)) continue; // 自分も持ち主も、そのグループのメンバーである必要
      groups.push(r.target_id);
    } else if (r.target_type === 'user') {
      if (r.target_id !== circle.userId || !circle.coMembers.has(ev.owner_id)) continue;
      members.push(circle.userId);
    } else continue;
    if (r.level === 'full') full = true;
  }
  if (!groups.length && !members.length) return null;
  // 予定ごとに「予定ありのみ」にしている予定は、内容を見せない
  return { level: full && ev.detail !== 'busy' ? 'view' : 'busy', groups, members: members.length ? [circle.userId] : [], byRule: true };
}

// ---------- 設定（本人） ----------
export async function listMyEventRules(env, me) {
  return (await env.DB.prepare('SELECT * FROM event_rules WHERE owner_id = ? ORDER BY created_at').bind(me).all()).results.map(ruleOut);
}
const ruleOut = (r) => ({ type: r.target_type, id: r.target_id, owner: r.owner_id, level: r.level, updatedAt: r.updated_at });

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
// ルールを変えた相手の端末は、次の同期で見える範囲を作り直す
async function bump(env, ids) {
  if (!ids.length) return;
  await env.DB.prepare(`UPDATE users SET epoch = epoch + 1 WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).run();
}

export async function saveEventRules(env, me, circle, body) {
  const targets = (Array.isArray(body.targets) ? body.targets : []).slice(0, 30).map((t) => ({ type: t && t.type === 'group' ? 'group' : 'user', id: str(t && t.id, 64) }));
  if (!targets.length) fail(400, '共有する相手を選んでください');
  for (const t of targets) {
    if (t.type === 'group' && !circle.roles.has(t.id)) fail(403, '参加しているグループだけを選べます');
    if (t.type === 'user' && (t.id === me || !circle.coMembers.has(t.id))) fail(403, '同じグループのメンバーだけを選べます');
  }
  const level = EVENT_LEVELS.includes(body.level) ? body.level : fail(400, '共有する範囲を選んでください');
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM event_rules WHERE owner_id = ?').bind(me).first();
  if ((count?.n || 0) >= MAX_RULES) fail(400, '共有先が多すぎます。使っていない共有を停止してください');
  const now = Date.now();
  await env.DB.batch(targets.map((t) => env.DB.prepare(
    `INSERT INTO event_rules (owner_id, target_type, target_id, level, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?5)
     ON CONFLICT(owner_id, target_type, target_id) DO UPDATE SET level = ?4, updated_at = ?5`
  ).bind(me, t.type, t.id, level, now)));
  await bump(env, await viewersOf(env, me, targets));
  return listMyEventRules(env, me);
}

export async function deleteEventRule(env, me, body) {
  const t = { type: body && body.type === 'group' ? 'group' : 'user', id: str(body && body.id, 64) };
  await env.DB.prepare('DELETE FROM event_rules WHERE owner_id = ? AND target_type = ? AND target_id = ?').bind(me, t.type, t.id).run();
  await bump(env, await viewersOf(env, me, [t]));
  return listMyEventRules(env, me);
}

// 自分に向けて、予定をまとめて共有している人（誰から・どの範囲で）
export function incomingEventRules(circle) {
  const out = [];
  for (const [owner, rules] of circle.eventRules || []) {
    const ok = rules.filter((r) => r.target_type === 'user' ? circle.coMembers.has(owner) : circle.roles.has(r.target_id) && circle.groupMembers.get(r.target_id)?.has(owner));
    if (!ok.length) continue;
    out.push({ owner, level: ok.some((r) => r.level === 'full') ? 'full' : 'busy', via: ok.map((r) => (r.target_type === 'group' ? r.target_id : 'me')) });
  }
  return out;
}

// グループから抜けた・外された・グループが消えたときの後片付け（共有の範囲を広げない）
export async function pruneEventRulesAfterLeave(env, userId, groupId) {
  const co = `SELECT DISTINCT b.user_id FROM members a JOIN members b ON a.group_id = b.group_id JOIN cal_groups g ON g.id = a.group_id AND g.deleted_at IS NULL WHERE a.user_id = ?1`;
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM event_rules WHERE owner_id = ? AND target_type = 'group' AND target_id = ?`).bind(userId, groupId),
    env.DB.prepare(`DELETE FROM event_rules WHERE target_type = 'user' AND owner_id = ?1 AND target_id NOT IN (${co})`).bind(userId),
    env.DB.prepare(`DELETE FROM event_rules WHERE target_type = 'user' AND target_id = ?1 AND owner_id NOT IN (${co})`).bind(userId),
  ]);
}
export async function pruneEventRulesGroup(env, groupId, userIds) {
  await env.DB.prepare(`DELETE FROM event_rules WHERE target_type = 'group' AND target_id = ?`).bind(groupId).run();
  for (const u of userIds) await pruneEventRulesAfterLeave(env, u, groupId);
}
