// 行きたい場所・やりたいことリスト（共有グループの中だけで使う）
// ・見られるのは、そのグループの今のメンバーだけ（退出・削除されたら見られない）
// ・追加・編集・完了は「編集できる」メンバー。削除は作った人か管理者
// ・画像は1件に1枚。種類（JPEG/PNG/WebP）を中身で確かめてから保存する
import { fail, str, uuid } from './util.js';
import { isDate } from '../shared/dates.js';

export const WISH_CATS = ['cafe', 'food', 'trip', 'movie', 'shop', 'date', 'other'];
const MAX_PER_GROUP = 300;
export const MAX_IMAGE = 700 * 1024;

async function roleIn(env, groupId, me) {
  const r = await env.DB.prepare(
    `SELECT m.role FROM members m JOIN cal_groups g ON g.id = m.group_id AND g.deleted_at IS NULL WHERE m.group_id = ? AND m.user_id = ?`
  ).bind(groupId, me).first();
  return r ? r.role : null;
}
const canEdit = (role) => role === 'owner' || role === 'editor';

// http(s) のリンクだけを受け付ける
export function cleanUrl(v) {
  const s = str(v, 500);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch { return null; }
}

function present(w, names) {
  return {
    id: w.id, groupId: w.group_id, title: w.title, cat: w.cat, place: w.place || '', url: w.url || '', memo: w.memo || '',
    image: !!w.has_img, imgVer: w.img_ver || 0,
    done: !!w.done_at, doneAt: w.done_at || null, doneBy: w.done_by || null,
    eventId: w.event_id || null, eventDate: w.event_date || null,
    by: w.created_by, byName: names.get(w.created_by) || null,
    createdAt: w.created_at, updatedAt: w.updated_at,
  };
}

async function memberNames(env, groupId) {
  const rows = (await env.DB.prepare('SELECT m.user_id, u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ?').bind(groupId).all()).results;
  return new Map(rows.map((r) => [r.user_id, r.name]));
}

export async function listWishes(env, me, groupId) {
  const role = await roleIn(env, groupId, me);
  if (!role) fail(404, 'グループが見つかりません');
  const rows = (await env.DB.prepare('SELECT * FROM wishes WHERE group_id = ? ORDER BY created_at DESC').bind(groupId).all()).results;
  const names = await memberNames(env, groupId);
  return { wishes: rows.map((w) => present(w, names)), canEdit: canEdit(role) };
}

function cleanBody(b, prev) {
  const out = {};
  if (b.title !== undefined || !prev) {
    out.title = str(b.title, 60);
    if (!out.title) fail(400, 'タイトルを入力してください');
  }
  if (b.cat !== undefined || !prev) out.cat = WISH_CATS.includes(b.cat) ? b.cat : 'other';
  if (b.place !== undefined) out.place = str(b.place, 80);
  if (b.memo !== undefined) out.memo = str(b.memo, 1000);
  if (b.url !== undefined) {
    const u = cleanUrl(b.url);
    if (u === null) fail(400, 'URLは https:// から始まるものを入力してください');
    out.url = u;
  }
  return out;
}

export async function createWish(env, me, groupId, b) {
  const role = await roleIn(env, groupId, me);
  if (!role) fail(404, 'グループが見つかりません');
  if (!canEdit(role)) fail(403, 'このグループは閲覧のみです');
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM wishes WHERE group_id = ?').bind(groupId).first();
  if (n.n >= MAX_PER_GROUP) fail(400, `やりたいことは1つのグループに${MAX_PER_GROUP}件までです。完了したものを整理してください`);
  const c = cleanBody(b || {}, null);
  const id = uuid();
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO wishes (id, group_id, created_by, title, cat, place, url, memo, has_img, img_ver, created_at, updated_at, updated_by)
     VALUES (?,?,?,?,?,?,?,?,0,0,?,?,?)`
  ).bind(id, groupId, me, c.title, c.cat, c.place || '', c.url || '', c.memo || '', now, now, me).run();
  const w = await env.DB.prepare('SELECT * FROM wishes WHERE id = ?').bind(id).first();
  return { wish: present(w, await memberNames(env, groupId)) };
}

async function loadForEdit(env, me, id) {
  const w = await env.DB.prepare('SELECT * FROM wishes WHERE id = ?').bind(str(id, 64)).first();
  if (!w) fail(404, '見つかりません');
  const role = await roleIn(env, w.group_id, me);
  if (!role) fail(404, '見つかりません');
  return { w, role };
}

export async function updateWish(env, me, id, b) {
  const { w, role } = await loadForEdit(env, me, id);
  if (!canEdit(role)) fail(403, 'このグループは閲覧のみです');
  b = b || {};
  const c = cleanBody(b, w);
  const now = Date.now();
  const sets = [];
  const vals = [];
  for (const k of ['title', 'cat', 'place', 'url', 'memo']) if (k in c) { sets.push(`${k} = ?`); vals.push(c[k]); }
  if (b.done !== undefined) {
    if (b.done && !w.done_at) { sets.push('done_at = ?', 'done_by = ?'); vals.push(now, me); }
    if (!b.done && w.done_at) { sets.push('done_at = NULL', 'done_by = NULL'); }
  }
  if (b.eventId !== undefined) {
    // カレンダーの予定にしたときの印（予定そのものは通常の予定として保存される）
    const eid = b.eventId ? str(b.eventId, 64) : null;
    const ed = eid && isDate(b.eventDate) ? b.eventDate : null;
    sets.push('event_id = ?', 'event_date = ?');
    vals.push(eid, ed);
  }
  if (!sets.length) return { wish: present(w, await memberNames(env, w.group_id)) };
  sets.push('updated_at = ?', 'updated_by = ?');
  vals.push(now, me);
  await env.DB.prepare(`UPDATE wishes SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, w.id).run();
  const nw = await env.DB.prepare('SELECT * FROM wishes WHERE id = ?').bind(w.id).first();
  return { wish: present(nw, await memberNames(env, w.group_id)) };
}

export async function deleteWish(env, me, id) {
  const { w, role } = await loadForEdit(env, me, id);
  if (!(w.created_by === me && canEdit(role)) && role !== 'owner') fail(403, '削除できるのは追加した人か管理者だけです');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM wish_images WHERE wish_id = ?').bind(w.id),
    env.DB.prepare('DELETE FROM wishes WHERE id = ?').bind(w.id),
  ]);
}

// 画像の種類を、ファイルの中身（先頭のバイト）で確かめる
export function sniffImage(u8) {
  if (u8.length > 3 && u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image/jpeg';
  if (u8.length > 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return 'image/png';
  if (u8.length > 12 && String.fromCharCode(...u8.slice(0, 4)) === 'RIFF' && String.fromCharCode(...u8.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

export async function putImage(env, me, id, request) {
  const { w, role } = await loadForEdit(env, me, id);
  if (!canEdit(role)) fail(403, 'このグループは閲覧のみです');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_IMAGE) fail(413, '画像が大きすぎます');
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) fail(400, '画像がありません');
  if (buf.length > MAX_IMAGE) fail(413, '画像が大きすぎます');
  const type = sniffImage(buf);
  if (!type) fail(400, 'JPEG・PNG・WebP の画像を選んでください');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO wish_images (wish_id, type, data, updated_at) VALUES (?,?,?,?) ON CONFLICT(wish_id) DO UPDATE SET type = ?2, data = ?3, updated_at = ?4').bind(w.id, type, buf, now),
    env.DB.prepare('UPDATE wishes SET has_img = 1, img_ver = img_ver + 1, updated_at = ?, updated_by = ? WHERE id = ?').bind(now, me, w.id),
  ]);
  const nw = await env.DB.prepare('SELECT * FROM wishes WHERE id = ?').bind(w.id).first();
  return { wish: present(nw, await memberNames(env, w.group_id)) };
}

export async function deleteImage(env, me, id) {
  const { w, role } = await loadForEdit(env, me, id);
  if (!canEdit(role)) fail(403, 'このグループは閲覧のみです');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM wish_images WHERE wish_id = ?').bind(w.id),
    env.DB.prepare('UPDATE wishes SET has_img = 0, updated_at = ?, updated_by = ? WHERE id = ?').bind(now, me, w.id),
  ]);
  const nw = await env.DB.prepare('SELECT * FROM wishes WHERE id = ?').bind(w.id).first();
  return { wish: present(nw, await memberNames(env, w.group_id)) };
}

export async function getImage(env, me, id) {
  const { w } = await loadForEdit(env, me, id);
  const img = await env.DB.prepare('SELECT type, data FROM wish_images WHERE wish_id = ?').bind(w.id).first();
  if (!img) fail(404, '画像がありません');
  const body = img.data instanceof ArrayBuffer ? img.data : new Uint8Array(img.data);
  return new Response(body, {
    headers: {
      'content-type': img.type,
      'cache-control': 'private, max-age=600',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'content-disposition': 'inline',
    },
  });
}

// グループごとの件数（グループ一覧に出す）
export async function countsFor(env, groupIds) {
  if (!groupIds.length) return new Map();
  const rows = (await env.DB.prepare(
    `SELECT group_id, COUNT(*) AS n, SUM(CASE WHEN done_at IS NULL THEN 1 ELSE 0 END) AS open FROM wishes WHERE group_id IN (SELECT value FROM json_each(?)) GROUP BY group_id`
  ).bind(JSON.stringify(groupIds)).all()).results;
  return new Map(rows.map((r) => [r.group_id, { n: r.n, open: r.open || 0 }]));
}

// グループが消えたとき：リストと画像をすべて消す
export async function pruneWishesForGroup(env, groupId) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM wish_images WHERE wish_id IN (SELECT id FROM wishes WHERE group_id = ?)').bind(groupId),
    env.DB.prepare('DELETE FROM wishes WHERE group_id = ?').bind(groupId),
  ]);
}

// アカウント削除：本人が追加したものと画像を消す（ほかの人が追加したものは残る）
export async function pruneWishesForUser(env, userId) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM wish_images WHERE wish_id IN (SELECT id FROM wishes WHERE created_by = ?)').bind(userId),
    env.DB.prepare('DELETE FROM wishes WHERE created_by = ?').bind(userId),
    env.DB.prepare('UPDATE wishes SET done_by = NULL WHERE done_by = ?').bind(userId),
  ]);
}
