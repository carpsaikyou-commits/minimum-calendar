import { eIncr } from './eph.js';
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

export function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function b64encode(bytes) {
  let s = '';
  const CH = 32768;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}
export function b64decode(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const b64url = (bytes) => b64encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function b64urlDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return b64decode(s);
}
export const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const uuid = () => crypto.randomUUID();

export async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return hex(new Uint8Array(d));
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function readJson(request, maxBytes = 200000) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) fail(413, 'データが大きすぎます');
  const text = await request.text();
  if (text.length > maxBytes) fail(413, 'データが大きすぎます');
  try { return JSON.parse(text || '{}'); } catch { fail(400, 'リクエストが不正です'); }
}

export const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
export const parseJ = (s, d) => { if (!s) return d; try { return JSON.parse(s); } catch { return d; } };

// サーバー鍵（KVに保存。初回に自動生成）
let aesKeyPromise = null;
async function serverAesKey(env) {
  if (!aesKeyPromise) {
    aesKeyPromise = (async () => {
      let raw = await env.MC.get('server:aes');
      if (!raw) {
        raw = b64encode(crypto.getRandomValues(new Uint8Array(32)));
        await env.MC.put('server:aes', raw);
        const again = await env.MC.get('server:aes');
        if (again) raw = again;
      }
      return crypto.subtle.importKey('raw', b64decode(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
    })().catch((e) => { aesKeyPromise = null; throw e; });
  }
  return aesKeyPromise;
}
export async function encrypt(env, text) {
  const key = await serverAesKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return b64encode(iv) + '.' + b64encode(new Uint8Array(ct));
}
export async function decrypt(env, enc) {
  const [iv, data] = String(enc).split('.');
  const key = await serverAesKey(env);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(iv) }, key, b64decode(data));
  return new TextDecoder().decode(pt);
}

// 回数制限（D1 に数を置く）。データベースの一時的な不調で、全部の操作が止まらないようにする
export async function rateLimit(env, key, limit, ttlSec) {
  try {
    return (await eIncr(env, 'rl:' + key, ttlSec)) <= limit;
  } catch (e) {
    console.log('rateLimit', key.split(':')[0], e && e.message);
    return true;
  }
}
