// Web Push（RFC 8291 aes128gcm + VAPID RFC 8292）
import { b64url, b64urlDecode, sha256hex } from './util.js';

let vapidPromise = null;
export async function vapidKeys(env) {
  if (!vapidPromise) {
    vapidPromise = (async () => {
      let raw = await env.MC.get('server:vapid');
      if (!raw) {
        const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
        const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
        raw = JSON.stringify({ jwk, pub: b64url(pub) });
        await env.MC.put('server:vapid', raw);
        raw = (await env.MC.get('server:vapid')) || raw;
      }
      const v = JSON.parse(raw);
      const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      return { key, pub: v.pub };
    })().catch((e) => { vapidPromise = null; throw e; });
  }
  return vapidPromise;
}

async function vapidAuth(env, endpoint) {
  const { key, pub } = await vapidKeys(env);
  const aud = new URL(endpoint).origin;
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://calendar.rikutotakemoto.com/' });
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned)));
  return `vapid t=${unsigned}.${b64url(sig)}, k=${pub}`;
}

async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}
const cat = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};

async function encryptPayload(sub, payload) {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const te = new TextEncoder();
  const ikm = await hkdf(authSecret, shared, cat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = cat(te.encode(payload), new Uint8Array([2]));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return cat(header, asPublic, ct);
}

// 送信。購読が無効になっていたら削除する
export async function sendPush(env, sub, data) {
  const body = await encryptPayload(sub, JSON.stringify(data));
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      authorization: await vapidAuth(env, sub.endpoint),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: '86400',
      urgency: 'normal',
    },
    body,
  });
  if (r.status === 404 || r.status === 410) {
    await env.DB.prepare('DELETE FROM push_subs WHERE id = ?').bind(sub.id).run();
    return false;
  }
  return r.ok;
}

export async function sendToUser(env, userId, data) {
  const subs = (await env.DB.prepare('SELECT * FROM push_subs WHERE user_id = ?').bind(userId).all()).results;
  let ok = 0;
  for (const s of subs) { try { if (await sendPush(env, s, data)) ok++; } catch {} }
  return ok;
}

export async function subscribe(env, me, sub) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw new Error('bad subscription');
  const id = await sha256hex(sub.endpoint);
  await env.DB.prepare('INSERT INTO push_subs (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET user_id = ?2, p256dh = ?4, auth = ?5')
    .bind(id, me, sub.endpoint.slice(0, 1000), String(sub.keys.p256dh).slice(0, 200), String(sub.keys.auth).slice(0, 100), Date.now()).run();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').bind(me).first();
  if (n.n > 10) await env.DB.prepare('DELETE FROM push_subs WHERE id IN (SELECT id FROM push_subs WHERE user_id = ? ORDER BY created_at LIMIT ?)').bind(me, n.n - 10).run();
}

export async function unsubscribe(env, me, endpoint) {
  await env.DB.prepare('DELETE FROM push_subs WHERE user_id = ? AND id = ?').bind(me, await sha256hex(String(endpoint || ''))).run();
}
