// 共有した予定のコメント・出欠と、変更・中止のお知らせ
// ・コメントと出欠は、その予定を「詳細まで」見られる人だけが読み書きできる（予定ありのみの共有では使えない）
// ・お知らせは、受け取る人の設定（種類ごとのオン・オフ）に従う。通知をオンにした端末にだけ届く
import { fail, str, parseJ, randomHex } from './util.js';
import { loadCircle, access, sharesFor } from './events.js';
import { sendToUser } from './push.js';
import { WD, dow, parts } from '../shared/dates.js';

const day = (d) => { const [, m, dd] = parts(d); return `${m}月${dd}日（${WD[dow(d)]}）`; };
const when = (date, start, allDay) => `${day(date)}${!allDay && start ? ' ' + start : ''}`;

// 受け取る人が、その種類のお知らせをオフにしていないか
export async function wants(env, ids, type) {
  if (!ids.length) return [];
  const rows = (await env.DB.prepare('SELECT id, settings FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all()).results;
  return rows.filter((r) => { const t = parseJ(r.settings, {})?.prefs?.notifyTypes || {}; return t[type] !== false; }).map((r) => r.id);
}
async function nameOf(env, id) {
  const r = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(id).first();
  return (r && r.name) || 'メンバー';
}

// 予定を詳細まで見られる人（持ち主を含む）
async function viewersOf(env, row, shares) {
  const ids = new Set([row.owner_id]);
  const groups = shares.filter((s) => s.target_type === 'group' && s.detail !== 'busy').map((s) => s.target_id);
  if (groups.length) {
    const ms = (await env.DB.prepare(
      `SELECT m.user_id, m.group_id FROM members m JOIN cal_groups g ON g.id = m.group_id AND g.deleted_at IS NULL WHERE m.group_id IN (SELECT value FROM json_each(?))`
    ).bind(JSON.stringify(groups)).all()).results;
    // 持ち主もそのグループにいる場合だけ（退出済みのグループ経由では届けない）
    const ownerIn = new Set(ms.filter((m) => m.user_id === row.owner_id).map((m) => m.group_id));
    for (const m of ms) if (ownerIn.has(m.group_id)) ids.add(m.user_id);
  }
  for (const s of shares) if (s.target_type === 'user') ids.add(s.target_id);
  return [...ids];
}

// まとめて共有（予定のルール）で「内容まで」見せている相手（持ち主が今も同じグループにいる人だけ）
async function ruleViewersOf(env, owner) {
  const rules = (await env.DB.prepare("SELECT * FROM event_rules WHERE owner_id = ? AND level = 'full'").bind(owner).all()).results;
  if (!rules.length) return [];
  const ms = (await env.DB.prepare(
    `SELECT m.group_id, m.user_id FROM members m JOIN cal_groups g ON g.id = m.group_id AND g.deleted_at IS NULL
     WHERE m.group_id IN (SELECT group_id FROM members WHERE user_id = ?)`
  ).bind(owner).all()).results;
  const co = new Set(ms.map((m) => m.user_id));
  const out = new Set();
  for (const r of rules) {
    if (r.target_type === 'group') { for (const m of ms) if (m.group_id === r.target_id) out.add(m.user_id); }
    else if (r.target_type === 'user' && co.has(r.target_id)) out.add(r.target_id);
  }
  out.delete(owner);
  return [...out];
}

// 予定の変更・中止のお知らせ（applyOps の notices を受け取る）
export async function notifyChanges(env, me, notices) {
  if (!notices || !notices.length) return;
  const actor = await nameOf(env, me);
  const byRule = new Map(); // 持ち主 → ルールで見ている相手
  for (const n of notices.slice(0, 20)) {
    const row = n.row;
    if (row.detail === 'busy') continue;
    let ids = await viewersOf(env, row, n.shares);
    if (n.rule) {
      if (!byRule.has(row.owner_id)) byRule.set(row.owner_id, await ruleViewersOf(env, row.owner_id));
      ids = [...new Set([...ids, ...byRule.get(row.owner_id)])];
    }
    const to = ids.filter((id) => id !== me).slice(0, 60);
    const ok = await wants(env, to, n.type);
    if (!ok.length) continue;
    let data;
    if (n.type === 'cancel') {
      data = { title: '予定が中止になりました', body: `${actor}さんが「${row.title}」（${day(row.start_date)}）を削除しました`, url: `/?d=${row.start_date}`, tag: 'chg-' + row.id };
    } else {
      const e = n.e;
      const before = when(row.start_date, row.start_time, !!row.all_day);
      const after = when(e.date, e.start, e.allDay);
      const parts2 = [];
      if (before !== after) parts2.push(`${before} → ${after}`);
      // 場所を見せない予定は、お知らせにも場所を書かない
      const hideLoc = Array.isArray(e.meta && e.meta.hide) && e.meta.hide.includes('loc');
      if (!hideLoc && (row.location || '') !== (e.loc || '')) parts2.push(`場所：${e.loc || 'なし'}`);
      if (row.title !== e.title) parts2.push(`「${row.title}」→「${e.title}」`);
      data = { title: '予定が変更されました', body: parts2.length ? `${actor}さんが「${e.title}」を変更：${parts2.join('、')}` : `${actor}さんが「${e.title}」を変更しました`, url: `/?d=${e.date}&e=${row.id}`, tag: 'chg-' + row.id };
    }
    for (const u of ok) { try { await sendToUser(env, u, data); } catch {} }
  }
}

// ---------- コメント・出欠 ----------
async function loadFor(env, me, id) {
  const row = await env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(str(id, 64)).first();
  if (!row || row.deleted_at) fail(404, '予定が見つかりません');
  const shares = (await sharesFor(env, [row.id])).get(row.id) || [];
  const circle = await loadCircle(env, me);
  const acc = access(row, shares, circle);
  if (!acc || acc.level === 'busy' || acc.shift) fail(404, '予定が見つかりません');
  if (row.visibility === 'private') fail(400, '共有していない予定です');
  return { row, shares };
}

export async function getSocial(env, me, id) {
  const { row } = await loadFor(env, me, id);
  const [cs, rs] = await Promise.all([
    env.DB.prepare('SELECT * FROM event_comments WHERE event_id = ? ORDER BY created_at LIMIT 200').bind(row.id).all().then((r) => r.results),
    env.DB.prepare('SELECT * FROM event_rsvp WHERE event_id = ?').bind(row.id).all().then((r) => r.results),
  ]);
  const ids = [...new Set([...cs.map((c) => c.user_id), ...rs.map((r) => r.user_id)])];
  const users = ids.length ? new Map((await env.DB.prepare('SELECT id, name, color FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all()).results.map((u) => [u.id, u])) : new Map();
  const who = (uid) => ({ id: uid, name: users.get(uid)?.name || '（退会したユーザー）', color: users.get(uid)?.color || 'gray' });
  return {
    comments: cs.map((c) => ({ id: c.id, user: who(c.user_id), text: c.text, at: c.created_at, mine: c.user_id === me, canDelete: c.user_id === me || row.owner_id === me })),
    rsvp: rs.filter((r) => users.has(r.user_id)).map((r) => ({ user: who(r.user_id), status: r.status })),
    mine: rs.find((r) => r.user_id === me)?.status || null,
    isOwner: row.owner_id === me,
  };
}

export async function addComment(env, me, id, body) {
  const { row, shares } = await loadFor(env, me, id);
  const text = str(body.text, 500);
  if (!text) fail(400, 'コメントを入力してください');
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM event_comments WHERE event_id = ?').bind(row.id).first();
  if (n.n >= 200) fail(400, 'この予定のコメントは上限です');
  await env.DB.prepare('INSERT INTO event_comments (event_id, id, user_id, text, created_at) VALUES (?,?,?,?,?)').bind(row.id, randomHex(8), me, text, Date.now()).run();
  // 持ち主と、これまでにコメントした人へ
  const prev = (await env.DB.prepare('SELECT DISTINCT user_id FROM event_comments WHERE event_id = ?').bind(row.id).all()).results.map((r) => r.user_id);
  const viewers = new Set(await viewersOf(env, row, shares));
  const to = [...new Set([row.owner_id, ...prev])].filter((u) => u !== me && viewers.has(u));
  const ok = await wants(env, to, 'comment');
  const actor = await nameOf(env, me);
  for (const u of ok.slice(0, 30)) { try { await sendToUser(env, u, { title: `「${row.title}」にコメント`, body: `${actor}：${text.slice(0, 80)}`, url: `/?d=${row.start_date}&e=${row.id}`, tag: 'cm-' + row.id }); } catch {} }
  return getSocial(env, me, id);
}

export async function deleteComment(env, me, id, cid) {
  const { row } = await loadFor(env, me, id);
  const c = await env.DB.prepare('SELECT user_id FROM event_comments WHERE event_id = ? AND id = ?').bind(row.id, str(cid, 20)).first();
  if (!c) return getSocial(env, me, id);
  if (c.user_id !== me && row.owner_id !== me) fail(403, '自分のコメントだけ削除できます');
  await env.DB.prepare('DELETE FROM event_comments WHERE event_id = ? AND id = ?').bind(row.id, str(cid, 20)).run();
  return getSocial(env, me, id);
}

const RSVP_LABEL = { yes: '参加', maybe: '未定', no: '不参加' };
export async function setRsvp(env, me, id, body) {
  const { row } = await loadFor(env, me, id);
  const st = ['yes', 'maybe', 'no'].includes(body.status) ? body.status : null;
  if (st) await env.DB.prepare('INSERT INTO event_rsvp (event_id, user_id, status, updated_at) VALUES (?1,?2,?3,?4) ON CONFLICT(event_id, user_id) DO UPDATE SET status = ?3, updated_at = ?4').bind(row.id, me, st, Date.now()).run();
  else await env.DB.prepare('DELETE FROM event_rsvp WHERE event_id = ? AND user_id = ?').bind(row.id, me).run();
  if (st && row.owner_id !== me) {
    const ok = await wants(env, [row.owner_id], 'rsvp');
    const actor = await nameOf(env, me);
    for (const u of ok) { try { await sendToUser(env, u, { title: `「${row.title}」の出欠`, body: `${actor}さん：${RSVP_LABEL[st]}`, url: `/?d=${row.start_date}&e=${row.id}`, tag: 'rv-' + row.id }); } catch {} }
  }
  return getSocial(env, me, id);
}

export async function pruneSocialForUser(env, userId) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM event_comments WHERE user_id = ? OR event_id IN (SELECT id FROM events WHERE owner_id = ?)').bind(userId, userId),
    env.DB.prepare('DELETE FROM event_rsvp WHERE user_id = ? OR event_id IN (SELECT id FROM events WHERE owner_id = ?)').bind(userId, userId),
  ]);
}
