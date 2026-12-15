// 共有グループ・メンバー・招待
import { fail, str, uuid, randomHex, sha256hex, encrypt, decrypt } from './util.js';
import { unshareUserFromGroup } from './events.js';
import { pruneAfterLeave, pruneGroup } from './shiftshare.js';
import { pruneEventRulesAfterLeave, pruneEventRulesGroup } from './eventrules.js';
import { countsFor, pruneWishesForGroup } from './wishes.js';

export const GROUP_KINDS = ['couple', 'family', 'friends', 'work', 'other'];
const ROLES = ['owner', 'editor', 'viewer'];
const MAX_MEMBERS = 100;
const INVITE_DAYS = 14;

async function bumpEpoch(env, userIds) {
  if (!userIds.length) return;
  await env.DB.prepare(`UPDATE users SET epoch = epoch + 1 WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(userIds)).run();
}

async function memberIds(env, groupId) {
  return (await env.DB.prepare('SELECT user_id FROM members WHERE group_id = ?').bind(groupId).all()).results.map((r) => r.user_id);
}

export async function listGroups(env, me) {
  const groups = (await env.DB.prepare(
    `SELECT g.*, m.role AS my_role FROM members m JOIN cal_groups g ON g.id = m.group_id AND g.deleted_at IS NULL WHERE m.user_id = ? ORDER BY m.joined_at`
  ).bind(me).all()).results;
  if (!groups.length) return [];
  const mem = (await env.DB.prepare(
    `SELECT m.group_id, m.user_id, m.role, m.joined_at, u.name, u.color FROM members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id IN (SELECT value FROM json_each(?)) ORDER BY m.joined_at`
  ).bind(JSON.stringify(groups.map((g) => g.id))).all()).results;
  const wc = await countsFor(env, groups.map((g) => g.id));
  return groups.map((g) => ({
    id: g.id, name: g.name, kind: g.kind, color: g.color, ownerId: g.owner_id, defaultRole: g.default_role, myRole: g.my_role, createdAt: g.created_at,
    wishes: wc.get(g.id) || { n: 0, open: 0 },
    members: mem.filter((m) => m.group_id === g.id).map((m) => ({ id: m.user_id, name: m.name, color: m.color, role: m.role, joinedAt: m.joined_at })),
  }));
}

async function myRole(env, groupId, me) {
  const r = await env.DB.prepare(
    `SELECT m.role FROM members m JOIN cal_groups g ON g.id = m.group_id AND g.deleted_at IS NULL WHERE m.group_id = ? AND m.user_id = ?`
  ).bind(groupId, me).first();
  return r ? r.role : null;
}

export async function createGroup(env, me, body) {
  const name = str(body.name, 30);
  if (!name) fail(400, 'グループ名を入力してください');
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE user_id = ?').bind(me).first();
  if (count.n >= 30) fail(400, '参加できるグループは30個までです');
  const id = uuid();
  const now = Date.now();
  const kind = GROUP_KINDS.includes(body.kind) ? body.kind : 'other';
  const color = str(body.color, 20) || { couple: 'pink', family: 'green', friends: 'orange', work: 'blue' }[kind] || 'gray';
  // 職場グループは「メンバー（自分の予定は共有できる・他の人の予定は編集できない）」で招待するのが既定
  const defaultRole = body.defaultRole === 'viewer' || body.defaultRole === 'editor' ? body.defaultRole : kind === 'work' ? 'viewer' : 'editor';
  await env.DB.batch([
    env.DB.prepare('INSERT INTO cal_groups (id, name, kind, color, owner_id, default_role, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, name, kind, color, me, defaultRole, now, now),
    env.DB.prepare('INSERT INTO members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)').bind(id, me, 'owner', now),
  ]);
  await bumpEpoch(env, [me]);
  return { id };
}

export async function updateGroup(env, me, groupId, body) {
  const role = await myRole(env, groupId, me);
  if (role !== 'owner') fail(403, 'グループの設定を変えられるのは管理者だけです');
  const g = await env.DB.prepare('SELECT * FROM cal_groups WHERE id = ?').bind(groupId).first();
  const name = body.name != null ? str(body.name, 30) || g.name : g.name;
  const kind = GROUP_KINDS.includes(body.kind) ? body.kind : g.kind;
  const color = body.color ? str(body.color, 20) : g.color;
  const defaultRole = body.defaultRole === 'viewer' || body.defaultRole === 'editor' ? body.defaultRole : g.default_role;
  await env.DB.prepare('UPDATE cal_groups SET name = ?, kind = ?, color = ?, default_role = ?, updated_at = ? WHERE id = ?')
    .bind(name, kind, color, defaultRole, Date.now(), groupId).run();
}

export async function deleteGroup(env, me, groupId) {
  const role = await myRole(env, groupId, me);
  if (role !== 'owner') fail(403, 'グループを削除できるのは管理者だけです');
  const ids = await memberIds(env, groupId);
  const now = Date.now();
  for (const u of ids) await unshareUserFromGroup(env, u, groupId);
  await env.DB.batch([
    env.DB.prepare('UPDATE cal_groups SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(now, now, groupId),
    env.DB.prepare('DELETE FROM members WHERE group_id = ?').bind(groupId),
    env.DB.prepare('UPDATE invites SET revoked_at = ? WHERE group_id = ? AND revoked_at IS NULL').bind(now, groupId),
  ]);
  await pruneGroup(env, groupId, ids);
  await pruneEventRulesGroup(env, groupId, ids);
  await pruneWishesForGroup(env, groupId);
  await bumpEpoch(env, ids);
}

// 退出（または管理者による削除）。アクセス権はその場で失われる
export async function removeMember(env, groupId, userId) {
  const ids = await memberIds(env, groupId);
  if (!ids.includes(userId)) return;
  await unshareUserFromGroup(env, userId, groupId);
  await env.DB.prepare('DELETE FROM members WHERE group_id = ? AND user_id = ?').bind(groupId, userId).run();
  await pruneAfterLeave(env, userId, groupId);
  await pruneEventRulesAfterLeave(env, userId, groupId);
  // 本人が作った招待リンクは無効にする
  await env.DB.prepare('UPDATE invites SET revoked_at = ? WHERE group_id = ? AND created_by = ? AND revoked_at IS NULL').bind(Date.now(), groupId, userId).run();
  const rest = ids.filter((u) => u !== userId);
  if (!rest.length) {
    // メンバーがいなくなったグループは、名前や招待も含めて完全に消す（個人の情報を残さない）
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM event_shares WHERE target_type = 'group' AND target_id = ?`).bind(groupId),
      env.DB.prepare(`DELETE FROM shift_shares WHERE target_type = 'group' AND target_id = ?`).bind(groupId),
      env.DB.prepare(`DELETE FROM event_rules WHERE target_type = 'group' AND target_id = ?`).bind(groupId),
      env.DB.prepare('DELETE FROM invites WHERE group_id = ?').bind(groupId),
      env.DB.prepare('DELETE FROM cal_groups WHERE id = ?').bind(groupId),
    ]);
    await pruneWishesForGroup(env, groupId);
  } else {
    // 管理者がいなくなる場合は、いちばん古いメンバーに引き継ぐ
    const owners = await env.DB.prepare(`SELECT COUNT(*) AS n FROM members WHERE group_id = ? AND role = 'owner'`).bind(groupId).first();
    if (!owners.n) {
      const next = await env.DB.prepare(`SELECT user_id FROM members WHERE group_id = ? ORDER BY CASE role WHEN 'editor' THEN 0 ELSE 1 END, joined_at LIMIT 1`).bind(groupId).first();
      if (next) {
        await env.DB.batch([
          env.DB.prepare(`UPDATE members SET role = 'owner' WHERE group_id = ? AND user_id = ?`).bind(groupId, next.user_id),
          env.DB.prepare('UPDATE cal_groups SET owner_id = ?, updated_at = ? WHERE id = ?').bind(next.user_id, Date.now(), groupId),
        ]);
      }
    }
  }
  await bumpEpoch(env, ids);
}

export async function leaveGroup(env, me, groupId) {
  const role = await myRole(env, groupId, me);
  if (!role) fail(404, 'グループが見つかりません');
  await removeMember(env, groupId, me);
}

export async function setMemberRole(env, me, groupId, userId, role) {
  if ((await myRole(env, groupId, me)) !== 'owner') fail(403, '権限を変えられるのは管理者だけです');
  if (!ROLES.includes(role)) fail(400, '権限が不正です');
  if (userId === me && role !== 'owner') {
    const owners = await env.DB.prepare(`SELECT COUNT(*) AS n FROM members WHERE group_id = ? AND role = 'owner'`).bind(groupId).first();
    if (owners.n <= 1) fail(400, '管理者が1人もいなくなるため変更できません');
  }
  const r = await env.DB.prepare('UPDATE members SET role = ? WHERE group_id = ? AND user_id = ?').bind(role, groupId, userId).run();
  if (!r.meta.changes) fail(404, 'メンバーが見つかりません');
  await bumpEpoch(env, await memberIds(env, groupId));
}

export async function kickMember(env, me, groupId, userId) {
  if ((await myRole(env, groupId, me)) !== 'owner') fail(403, 'メンバーを外せるのは管理者だけです');
  if (userId === me) fail(400, '自分を外すときは「退出」を使ってください');
  await removeMember(env, groupId, userId);
}

// ---------- 招待 ----------
export async function createInvite(env, me, groupId, body, origin) {
  const role = await myRole(env, groupId, me);
  if (!role) fail(404, 'グループが見つかりません');
  if (role === 'viewer') fail(403, '閲覧のみのメンバーは招待できません');
  const g = await env.DB.prepare('SELECT * FROM cal_groups WHERE id = ?').bind(groupId).first();
  const n = (await memberIds(env, groupId)).length;
  if (n >= MAX_MEMBERS) fail(400, `1つのグループに参加できるのは${MAX_MEMBERS}人までです`);
  let inviteRole = ['editor', 'viewer'].includes(body.role) ? body.role : g.default_role;
  if (role !== 'owner' && inviteRole === 'owner') inviteRole = 'editor';
  const email = body.email ? str(body.email, 200).toLowerCase() : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'メールアドレスの形式が正しくありません');
  const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM invites WHERE group_id = ? AND revoked_at IS NULL AND expires_at > ?').bind(groupId, Date.now()).first();
  if (active.n >= 30) fail(400, '有効な招待が多すぎます。使わない招待を無効にしてください');
  const token = randomHex(18);
  const id = uuid();
  const now = Date.now();
  const days = Math.min(Math.max(parseInt(body.days || INVITE_DAYS, 10) || INVITE_DAYS, 1), 30);
  await env.DB.prepare(
    'INSERT INTO invites (id, token_hash, token_enc, group_id, created_by, role, email, expires_at, max_uses, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
  ).bind(id, await sha256hex(token), await encrypt(env, token), groupId, me, inviteRole, email, now + days * 86400000, email ? 1 : null, now).run();
  return { id, token, url: `${origin}/i/${token}`, role: inviteRole, email, expiresAt: now + days * 86400000 };
}

export async function listInvites(env, me, groupId, origin) {
  const role = await myRole(env, groupId, me);
  if (!role || role === 'viewer') fail(403, '招待を見る権限がありません');
  const rows = (await env.DB.prepare(
    `SELECT i.*, u.name AS by_name FROM invites i LEFT JOIN users u ON u.id = i.created_by
     WHERE i.group_id = ? AND i.revoked_at IS NULL AND i.expires_at > ? ${role === 'owner' ? '' : 'AND i.created_by = ?'} ORDER BY i.created_at DESC`
  ).bind(...(role === 'owner' ? [groupId, Date.now()] : [groupId, Date.now(), me])).all()).results;
  const out = [];
  for (const r of rows) {
    if (r.max_uses && r.uses >= r.max_uses) continue;
    let url = null;
    try { if (r.token_enc) url = `${origin}/i/${await decrypt(env, r.token_enc)}`; } catch {}
    out.push({ id: r.id, role: r.role, email: r.email, url, uses: r.uses, expiresAt: r.expires_at, createdAt: r.created_at, byName: r.by_name, mine: r.created_by === me });
  }
  return out;
}

export async function revokeInvite(env, me, inviteId) {
  const inv = await env.DB.prepare('SELECT * FROM invites WHERE id = ?').bind(inviteId).first();
  if (!inv) fail(404, '招待が見つかりません');
  const role = await myRole(env, inv.group_id, me);
  const isTarget = inv.email && (await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(me).first())?.email === inv.email;
  if (role !== 'owner' && inv.created_by !== me && !isTarget) fail(403, 'この招待を無効にする権限がありません');
  await env.DB.prepare('UPDATE invites SET revoked_at = ? WHERE id = ?').bind(Date.now(), inviteId).run();
}

async function findInvite(env, token) {
  if (!/^[0-9a-f]{36}$/.test(token || '')) return null;
  return env.DB.prepare('SELECT * FROM invites WHERE token_hash = ?').bind(await sha256hex(token)).first();
}

function inviteState(inv) {
  if (!inv) return 'notfound';
  if (inv.revoked_at) return 'revoked';
  if (inv.expires_at < Date.now()) return 'expired';
  if (inv.max_uses && inv.uses >= inv.max_uses) return 'used';
  return 'ok';
}

export async function lookupInvite(env, token, me, myEmail) {
  const inv = await findInvite(env, token);
  const state = inviteState(inv);
  if (state === 'notfound') return { state };
  const g = await env.DB.prepare('SELECT * FROM cal_groups WHERE id = ? AND deleted_at IS NULL').bind(inv.group_id).first();
  if (!g) return { state: 'revoked' };
  const by = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(inv.created_by).first();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE group_id = ?').bind(g.id).first();
  const member = me ? await env.DB.prepare('SELECT role FROM members WHERE group_id = ? AND user_id = ?').bind(g.id, me).first() : null;
  return {
    state,
    group: { id: g.id, name: g.name, kind: g.kind, color: g.color, memberCount: count.n },
    inviter: by ? by.name : '',
    role: inv.role,
    emailBound: !!inv.email,
    emailMatches: !inv.email || (myEmail && myEmail === inv.email),
    alreadyMember: !!member,
  };
}

export async function acceptInvite(env, me, myEmail, token) {
  const inv = await findInvite(env, token);
  const state = inviteState(inv);
  if (state !== 'ok') fail(410, state === 'expired' ? '招待の有効期限が切れています' : state === 'used' ? 'この招待はすでに使われています' : 'この招待は無効になっています');
  if (inv.email && inv.email !== myEmail) fail(403, 'この招待は別のメールアドレス宛てです');
  return joinWithInvite(env, me, inv);
}

export async function acceptInviteById(env, me, myEmail, inviteId) {
  const inv = await env.DB.prepare('SELECT * FROM invites WHERE id = ?').bind(inviteId).first();
  if (!inv || !inv.email || inv.email !== myEmail) fail(404, '招待が見つかりません');
  if (inviteState(inv) !== 'ok') fail(410, 'この招待は無効になっています');
  return joinWithInvite(env, me, inv);
}

async function joinWithInvite(env, me, inv) {
  const g = await env.DB.prepare('SELECT * FROM cal_groups WHERE id = ? AND deleted_at IS NULL').bind(inv.group_id).first();
  if (!g) fail(410, 'グループが削除されています');
  const ids = await memberIds(env, g.id);
  if (ids.includes(me)) return { groupId: g.id, already: true };
  if (ids.length >= MAX_MEMBERS) fail(400, 'このグループは満員です');
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE user_id = ?').bind(me).first();
  if (count.n >= 30) fail(400, '参加できるグループは30個までです');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)').bind(g.id, me, inv.role === 'viewer' ? 'viewer' : 'editor', now),
    env.DB.prepare('UPDATE invites SET uses = uses + 1 WHERE id = ?').bind(inv.id),
  ]);
  await bumpEpoch(env, [...ids, me]);
  return { groupId: g.id };
}

// 自分のメールアドレス宛ての招待
export async function pendingInvitesFor(env, me, email) {
  const rows = (await env.DB.prepare(
    `SELECT i.id, i.role, i.group_id, g.name, g.kind, g.color, u.name AS by_name FROM invites i
     JOIN cal_groups g ON g.id = i.group_id AND g.deleted_at IS NULL LEFT JOIN users u ON u.id = i.created_by
     WHERE i.email = ? AND i.revoked_at IS NULL AND i.expires_at > ? AND (i.max_uses IS NULL OR i.uses < i.max_uses)
       AND NOT EXISTS (SELECT 1 FROM members m WHERE m.group_id = i.group_id AND m.user_id = ?)`
  ).bind(email, Date.now(), me).all()).results;
  return rows.map((r) => ({ id: r.id, role: r.role, group: { id: r.group_id, name: r.name, kind: r.kind, color: r.color }, inviter: r.by_name }));
}
