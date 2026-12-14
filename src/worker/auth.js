// 認証（既存版と互換：PBKDF2 / KVセッション / mc_session クッキー）
import { b64encode, b64decode, sha256hex, timingSafeEqual, randomHex, fail, str, parseJ, uuid } from './util.js';

const SESSION_DAYS = 30;
const PBKDF2_ITER = 100000;
export const USER_COLORS = ['pink', 'blue', 'green', 'orange', 'purple', 'teal', 'yellow', 'navy', 'rose', 'brown'];

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

export function sessionCookie(token, maxAge) {
  return `mc_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function readToken(request) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)mc_session=([0-9a-f]{64})/);
  return m ? m[1] : null;
}

export async function getSession(env, request) {
  const token = readToken(request);
  if (!token) return null;
  const key = 'sess:' + (await sha256hex(token));
  const raw = await env.MC.get(key);
  if (!raw) return null;
  const s = JSON.parse(raw);
  if (Date.now() > s.exp) {
    await env.MC.delete(key);
    return null;
  }
  s.token = token;
  return s; // {userId, email, exp}
}

export async function createSession(env, user) {
  const token = randomHex(32);
  const exp = Date.now() + SESSION_DAYS * 86400000;
  await env.MC.put('sess:' + (await sha256hex(token)), JSON.stringify({ userId: user.id, email: user.email, exp }), {
    expirationTtl: SESSION_DAYS * 86400,
  });
  return token;
}

export async function destroySession(env, request) {
  const token = readToken(request);
  if (token) await env.MC.delete('sess:' + (await sha256hex(token)));
}

export async function getUser(env, id) {
  return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
}

// セッションのユーザーを返す。旧版（KV）だけにあるアカウントなら、ここで D1 に取り込んでログインを保つ
export async function userForSession(env, s) {
  if (!s) return null;
  let u = await getUser(env, s.userId);
  if (!u && s.email) {
    const lu = await importLegacyUser(env, String(s.email).toLowerCase());
    if (lu && lu.id === s.userId) u = lu;
  }
  return u;
}

export function publicMe(u) {
  return { id: u.id, email: u.email, name: u.name, color: u.color, createdAt: u.created_at };
}

// 旧版（KV）のアカウントを D1 に取り込む
async function importLegacyUser(env, email) {
  const raw = await env.MC.get('auth:' + email);
  if (!raw) return null;
  const lu = JSON.parse(raw);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, color, salt, hash, settings, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).bind(lu.id, email, email.split('@')[0].slice(0, 20), 'pink', lu.salt, lu.hash, '{}', Date.parse(lu.createdAt) || now, now).run();
  return env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
}

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;

export async function register(env, body) {
  const email = str(body.email, 200).toLowerCase();
  const password = String(body.password || '');
  const name = str(body.name, 20) || email.split('@')[0].slice(0, 20);
  if (!emailOk(email)) fail(400, 'メールアドレスの形式が正しくありません');
  if (password.length < 8) fail(400, 'パスワードは8文字以上にしてください');
  if (password.length > 200) fail(400, 'パスワードが長すぎます');
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (exists || (await env.MC.get('auth:' + email))) fail(409, 'このメールアドレスは登録済みです。ログインしてください');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(password, salt);
  const id = uuid();
  const now = Date.now();
  const color = USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];
  await env.DB.prepare(
    'INSERT INTO users (id, email, name, color, salt, hash, settings, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).bind(id, email, name, color, b64encode(salt), b64encode(hash), '{}', now, now).run();
  return { id, email, name, color };
}

export async function login(env, body) {
  const email = str(body.email, 200).toLowerCase();
  const password = String(body.password || '');
  const failKey = 'fail:' + email;
  const fails = parseInt((await env.MC.get(failKey)) || '0', 10);
  if (fails >= 10) fail(429, '試行回数が多すぎます。しばらく待ってからお試しください');
  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user) user = await importLegacyUser(env, email);
  const bad = async () => {
    await env.MC.put(failKey, String(fails + 1), { expirationTtl: 600 });
    fail(401, 'メールアドレスまたはパスワードが違います');
  };
  if (!user) return bad();
  const hash = await hashPassword(password, b64decode(user.salt));
  if (!timingSafeEqual(hash, b64decode(user.hash))) return bad();
  await env.MC.delete(failKey);
  return user;
}

export async function changePassword(env, user, body) {
  const cur = String(body.current || '');
  const next = String(body.next || '');
  const hash = await hashPassword(cur, b64decode(user.salt));
  if (!timingSafeEqual(hash, b64decode(user.hash))) fail(401, '現在のパスワードが違います');
  if (next.length < 8) fail(400, '新しいパスワードは8文字以上にしてください');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const h2 = await hashPassword(next, salt);
  await env.DB.prepare('UPDATE users SET salt = ?, hash = ?, updated_at = ? WHERE id = ?')
    .bind(b64encode(salt), b64encode(h2), Date.now(), user.id).run();
}

export async function verifyPassword(user, password) {
  const hash = await hashPassword(String(password || ''), b64decode(user.salt));
  return timingSafeEqual(hash, b64decode(user.hash));
}

// 旧版でサーバーに保存されていた予定（KV data:<id>）を取り込む
export async function legacyDataFor(env, userId) {
  const hid = await env.MC.get('member:' + userId);
  const raw = await env.MC.get('data:' + (hid || userId));
  if (!raw) return null;
  return parseJ(raw, null)?.data || null;
}
