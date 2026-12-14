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
  s.key = key;
  return s; // {userId, email, exp, gen}
}

export async function createSession(env, user) {
  const token = randomHex(32);
  const exp = Date.now() + SESSION_DAYS * 86400000;
  await env.MC.put('sess:' + (await sha256hex(token)), JSON.stringify({ userId: user.id, email: user.email, exp, gen: user.sess_gen || 0 }), {
    expirationTtl: SESSION_DAYS * 86400,
  });
  return token;
}

// 使っている端末のログインを保つ：有効期限が残り20日を切ったら、30日に延ばす
export async function renewSession(env, s) {
  if (!s || !s.key || s.exp - Date.now() > 20 * 86400000) return null;
  const exp = Date.now() + SESSION_DAYS * 86400000;
  await env.MC.put(s.key, JSON.stringify({ userId: s.userId, email: s.email, exp, gen: s.gen || 0 }), { expirationTtl: SESSION_DAYS * 86400 });
  return sessionCookie(s.token, SESSION_DAYS * 86400);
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
  // パスワードを再設定すると世代が変わり、それより前のログインは無効になる
  if (u && (u.sess_gen || 0) !== (s.gen || 0)) return null;
  return u;
}

export function publicMe(u) {
  return { id: u.id, email: u.email, name: u.name, color: u.color, createdAt: u.created_at, recoveryAt: u.recovery_at || null };
}

// ---------- 復元コード（パスワードを忘れたとき用。サーバーにはハッシュだけを保存） ----------
const RC_ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 紛らわしい I O 0 1 を除いた32文字
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);
const codeHash = (userId, code) => sha256hex('mc-recovery:' + userId + ':' + normCode(code));

export async function createRecoveryCode(env, user) {
  const b = crypto.getRandomValues(new Uint8Array(20));
  let raw = '';
  for (const x of b) raw += RC_ALPH[x & 31];
  const code = raw.match(/.{4}/g).join('-'); // 20文字（約100ビット）
  const now = Date.now();
  await env.DB.prepare('UPDATE users SET recovery_hash = ?, recovery_at = ?, updated_at = ? WHERE id = ?').bind(await codeHash(user.id, code), now, now, user.id).run();
  return { code, at: now };
}

async function setPassword(env, user, password, { logoutOthers }) {
  if (password.length < 8) fail(400, '新しいパスワードは8文字以上にしてください');
  if (password.length > 200) fail(400, 'パスワードが長すぎます');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const h = await hashPassword(password, salt);
  const gen = (user.sess_gen || 0) + (logoutOthers ? 1 : 0);
  await env.DB.prepare('UPDATE users SET salt = ?, hash = ?, sess_gen = ?, updated_at = ? WHERE id = ?')
    .bind(b64encode(salt), b64encode(h), gen, Date.now(), user.id).run();
  return { ...user, sess_gen: gen };
}

// 復元コードでパスワードを再設定する。使った復元コードは無効になり、新しいコードを発行する
export async function resetWithCode(env, body) {
  const email = str(body.email, 200).toLowerCase();
  const password = String(body.password || '');
  const failKey = 'rfail:' + email;
  const fails = parseInt((await env.MC.get(failKey)) || '0', 10);
  if (fails >= 5) fail(429, '試行回数が多すぎます。1時間ほど待ってからお試しください');
  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user) user = await importLegacyUser(env, email);
  const ok = user && user.recovery_hash && timingSafeEqual(new TextEncoder().encode(await codeHash(user.id, body.code)), new TextEncoder().encode(user.recovery_hash));
  if (!ok) {
    await env.MC.put(failKey, String(fails + 1), { expirationTtl: 3600 });
    fail(401, 'メールアドレスまたは復元コードが違います');
  }
  if (password.length < 8) fail(400, '新しいパスワードは8文字以上にしてください');
  await env.MC.delete(failKey);
  await env.MC.delete('fail:' + email);
  const u2 = await setPassword(env, user, password, { logoutOthers: true });
  const rc = await createRecoveryCode(env, u2);
  return { user: { ...u2, recovery_at: rc.at }, code: rc.code };
}

// ---------- メールでの再設定（メール送信サービスを設定した場合だけ有効） ----------
export const mailConfigured = (env) => !!(env.RESEND_API_KEY && env.MAIL_FROM);

export async function requestResetMail(env, email, origin) {
  email = str(email, 200).toLowerCase();
  if (!mailConfigured(env) || !emailOk(email)) return;
  const user = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?').bind(email).first();
  if (!user) return; // 登録の有無は返さない
  const token = randomHex(32);
  await env.MC.put('reset:' + (await sha256hex(token)), JSON.stringify({ userId: user.id, exp: Date.now() + 30 * 60000 }), { expirationTtl: 1800 });
  const link = `${origin}/?reset=${token}`;
  const text = `ミニマムカレンダーのパスワード再設定のご案内です。\n\n下のリンクを開いて、新しいパスワードを設定してください（30分間有効・1回のみ）。\n${link}\n\nこのメールに心当たりがない場合は、何もせずに削除してください。パスワードは変更されません。`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [user.email], subject: 'パスワードの再設定', text }),
  });
  if (!r.ok) console.log('mail', r.status);
}

export async function resetWithToken(env, body) {
  const token = String(body.token || '');
  if (!/^[0-9a-f]{64}$/.test(token)) fail(400, 'リンクが正しくありません');
  const key = 'reset:' + (await sha256hex(token));
  const t = parseJ(await env.MC.get(key), null);
  if (!t || Date.now() > t.exp) fail(410, 'リンクの有効期限が切れています。もう一度メールを送ってください');
  const user = await getUser(env, t.userId);
  if (!user) fail(410, 'リンクの有効期限が切れています');
  const password = String(body.password || '');
  if (password.length < 8) fail(400, '新しいパスワードは8文字以上にしてください');
  await env.MC.delete(key);
  return setPassword(env, user, password, { logoutOthers: true });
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
  return setPassword(env, user, next, { logoutOthers: !!body.logoutOthers });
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
