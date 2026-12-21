// 外部カレンダー：iCal URL の購読取り込み／Google OAuth（設定されている場合のみ）
import { fail, str, uuid, encrypt, decrypt, sha256hex } from './util.js';
import { eGet, ePut, eDel } from './eph.js';
import { parseIcs } from '../shared/ics.js';
import { nowJST, addDays, toUTC } from '../shared/dates.js';

const MAX_SUBS = 5;
const MAX_EVENTS = 3000;

function normalizeUrl(u) {
  u = String(u || '').trim();
  if (/^webcal:\/\//i.test(u)) u = 'https://' + u.slice(9);
  let url;
  try { url = new URL(u); } catch { fail(400, 'URLの形式が正しくありません'); }
  if (url.protocol !== 'https:') fail(400, 'https:// で始まるURLを入力してください');
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(url.hostname) || url.hostname.endsWith('.local')) fail(400, 'このURLは使えません');
  return url.toString();
}

export async function listSubs(env, me) {
  const rows = (await env.DB.prepare('SELECT id, name, host, category, last_sync, last_error, count, created_at FROM ics_subs WHERE user_id = ? ORDER BY created_at').bind(me).all()).results;
  return rows.map((r) => ({ id: r.id, name: r.name, host: r.host, cat: r.category, lastSync: r.last_sync, lastError: r.last_error, count: r.count }));
}

export async function addSub(env, me, body) {
  const url = normalizeUrl(body.url);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM ics_subs WHERE user_id = ?').bind(me).first();
  if (n.n >= MAX_SUBS) fail(400, `取り込みは${MAX_SUBS}件までです`);
  const id = uuid();
  const host = new URL(url).hostname;
  const name = str(body.name, 30) || (host.includes('google') ? 'Googleカレンダー' : host.includes('icloud') ? 'iCloudカレンダー' : '外部カレンダー');
  await env.DB.prepare('INSERT INTO ics_subs (id, user_id, name, url_enc, host, category, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(id, me, name, await encrypt(env, url), host, str(body.cat, 40) || 'private', Date.now()).run();
  const r = await syncSub(env, id);
  return { id, ...r };
}

export async function removeSub(env, me, id) {
  const sub = await env.DB.prepare('SELECT * FROM ics_subs WHERE id = ? AND user_id = ?').bind(id, me).first();
  if (!sub) fail(404, '見つかりません');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE events SET deleted_at = ?, updated_at = ? WHERE owner_id = ? AND source = 'icsub' AND source_ref LIKE ? AND deleted_at IS NULL`).bind(now, now, me, id + ':%'),
    env.DB.prepare('DELETE FROM ics_subs WHERE id = ?').bind(id),
  ]);
}

// 解析の方法を変えたら上げる（同じ内容のURLでも、次の取り込みで作り直す）
const PARSER_V = 2;

export async function syncSub(env, id) {
  const sub = await env.DB.prepare('SELECT * FROM ics_subs WHERE id = ?').bind(id).first();
  if (!sub) return { ok: false };
  const me = sub.user_id;
  const now = Date.now();
  // 試した時刻を先に残す（大きすぎて途中で止まる取り込みがあっても、ほかの取り込みが後回しにならないように）
  await env.DB.prepare('UPDATE ics_subs SET tried_at = ? WHERE id = ?').bind(now, id).run();
  let text;
  try {
    const url = await decrypt(env, sub.url_enc);
    const r = await fetch(url, { headers: { 'user-agent': 'MinimumCalendar/2.0 (+https://calendar.rikutotakemoto.com)' }, cf: { cacheTtl: 0 } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    text = await r.text();
    if (text.length > 8_000_000) throw new Error('too large');
    if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('not ics');
  } catch (e) {
    const msg = /HTTP 40[134]/.test(String(e.message)) ? 'URLにアクセスできません（非公開URLが変わった可能性があります）'
      : /too large/.test(String(e.message)) ? 'カレンダーが大きすぎて取り込めません'
        : /not ics/.test(String(e.message)) ? 'カレンダーのURLではないようです（iCal形式のURLを入れてください）' : '取り込みに失敗しました';
    await env.DB.prepare('UPDATE ics_subs SET last_error = ? WHERE id = ?').bind(msg, id).run();
    return { ok: false, error: msg };
  }
  const today = nowJST().date;
  // 前回と同じ内容で、同じ日のうちなら、作り直さない（毎回の解析を省いて、取り込みの間隔を短くできるようにする）
  const stamp = `${today}:${PARSER_V}:${(await sha256hex(text)).slice(0, 32)}`;
  if (sub.content_hash === stamp && !sub.last_error) {
    await env.DB.prepare('UPDATE ics_subs SET last_sync = ? WHERE id = ?').bind(now, id).run();
    return { ok: true, count: sub.count, unchanged: true };
  }
  const from = addDays(today, -62), to = addDays(today, 400);
  // 地域の時差・夏時間・繰り返し（第n曜日など）を反映して、日本時間の予定にする（期間外の1回だけの予定は含まれない）
  const parsed = parseIcs(text, 20000, { today, from, to });
  // 多すぎるときは、今日に近い予定を優先する
  const t0 = toUTC(today);
  const dist = (it) => (it.rrule ? -1 : Math.abs(toUTC(it.date) - t0));
  const items = parsed.length > MAX_EVENTS ? parsed.slice().sort((a, b) => dist(a) - dist(b)).slice(0, MAX_EVENTS) : parsed;
  const existing = (await env.DB.prepare(`SELECT id, source_ref, title, start_date, end_date, start_time, end_time, all_day, location, rrule, exdates, memo FROM events WHERE owner_id = ? AND source = 'icsub' AND source_ref LIKE ? AND deleted_at IS NULL`)
    .bind(me, id + ':%').all()).results;
  const exMap = new Map(existing.map((r) => [r.source_ref, r]));
  const stmts = [];
  const seen = new Set();
  for (const it of items) {
    // 1回だけの予定・繰り返しの元は、これまでと同じ番号（UID）。分けた回・変更された回は「UID＋その回」
    const ref = id + ':' + (await sha256hex((it.uid || it.title + it.date) + '|' + (it.sub || ''))).slice(0, 32);
    if (seen.has(ref)) continue;
    seen.add(ref);
    const rr = it.rrule ? JSON.stringify(it.rrule) : null;
    const ex = it.exdates.length ? JSON.stringify(it.exdates) : null;
    const prev = exMap.get(ref);
    const vals = [it.title, it.date, it.endDate, it.allDay ? null : it.start, it.allDay ? null : it.end, it.allDay ? 1 : 0, it.loc || null, rr, ex];
    if (prev) {
      const same = prev.title === vals[0] && prev.start_date === vals[1] && prev.end_date === vals[2] && prev.start_time === vals[3] && prev.end_time === vals[4] && prev.all_day === vals[5] && prev.location === vals[6] && prev.rrule === vals[7] && prev.exdates === vals[8] && (prev.memo || null) === (it.memo || null);
      if (!same) stmts.push(env.DB.prepare('UPDATE events SET title=?, start_date=?, end_date=?, start_time=?, end_time=?, all_day=?, location=?, rrule=?, exdates=?, memo=?, updated_at=? WHERE id=?').bind(...vals, it.memo || null, now, prev.id));
    } else {
      stmts.push(env.DB.prepare(`INSERT INTO events (id, owner_id, kind, title, start_date, end_date, start_time, end_time, all_day, location, rrule, exdates, memo, category, visibility, detail, meta, source, source_ref, created_at, updated_at, updated_by)
        VALUES (?, ?, 'event', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', 'full', ?, 'icsub', ?, ?, ?, ?)`)
        .bind(uuid(), me, ...vals, it.memo || null, sub.category || 'private', JSON.stringify({ subName: sub.name }), ref, now, now, me));
    }
  }
  // 元のカレンダーから消えた予定は消す。ただし、取り込む期間より前に終わった1回だけの予定は、過去の記録としてそのまま残す
  for (const r of existing) {
    if (seen.has(r.source_ref)) continue;
    if (!r.rrule && r.end_date < from) continue;
    stmts.push(env.DB.prepare('UPDATE events SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(now, now, r.id));
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  await env.DB.prepare('UPDATE ics_subs SET last_sync = ?, last_error = NULL, count = ?, content_hash = ? WHERE id = ?').bind(now, seen.size, stamp, id).run();
  return { ok: true, count: seen.size };
}

// 定期実行（5分ごと）：最後に試してから14分以上たったものを、古い順に少しずつ（1回の実行の負荷を小さくする）
export async function syncAllSubs(env, now = Date.now()) {
  const rows = (await env.DB.prepare('SELECT id FROM ics_subs WHERE COALESCE(tried_at, 0) < ? ORDER BY COALESCE(tried_at, 0) LIMIT 3').bind(now - 14 * 60000).all()).results;
  for (const r of rows) { try { await syncSub(env, r.id); } catch (e) { console.log('ics sync', e && e.message); } }
}

// ---------- Google カレンダー（OAuth。管理者が GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET を設定した場合のみ） ----------
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
export const googleConfigured = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export async function googleConnectUrl(env, me, origin) {
  const state = crypto.getRandomValues(new Uint8Array(24)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
  await ePut(env, 'gstate:' + (await sha256hex(state)), me, 600);
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  u.searchParams.set('redirect_uri', origin + '/api/google/callback');
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', GOOGLE_SCOPE);
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('state', state);
  return u.toString();
}

export async function googleCallback(env, url) {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return null;
  const key = 'gstate:' + (await sha256hex(state));
  const me = ((await eGet(env, key)) || {}).v;
  if (!me) return null;
  await eDel(env, key);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: url.origin + '/api/google/callback', grant_type: 'authorization_code' }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || !j.refresh_token) return null;
  await env.MC.put('google2:' + me, JSON.stringify({ enc: await encrypt(env, j.refresh_token), connectedAt: Date.now() }));
  try { await googleSync(env, me); } catch {}
  return me;
}

export async function googleStatus(env, me) {
  const raw = await env.MC.get('google2:' + me);
  if (!raw) return { configured: googleConfigured(env), connected: false };
  const g = JSON.parse(raw);
  return { configured: googleConfigured(env), connected: true, lastSyncAt: g.lastSyncAt || null, lastError: g.lastError || null, count: g.count || 0 };
}

export async function googleDisconnect(env, me) {
  await env.MC.delete('google2:' + me);
  const now = Date.now();
  await env.DB.prepare(`UPDATE events SET deleted_at = ?, updated_at = ? WHERE owner_id = ? AND source = 'google' AND deleted_at IS NULL`).bind(now, now, me).run();
}

function tokyoParts(iso) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600000);
  const p = (n) => String(n).padStart(2, '0');
  return { date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`, time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` };
}

export async function googleSync(env, me) {
  const raw = await env.MC.get('google2:' + me);
  if (!raw || !googleConfigured(env)) return { ok: false };
  const g = JSON.parse(raw);
  const tr = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: await decrypt(env, g.enc), grant_type: 'refresh_token' }),
  });
  const tj = await tr.json().catch(() => null);
  if (!tr.ok || !tj?.access_token) {
    g.lastError = '再連携が必要です';
    await env.MC.put('google2:' + me, JSON.stringify(g));
    return { ok: false, error: g.lastError };
  }
  const H = { authorization: 'Bearer ' + tj.access_token };
  const cals = await (await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=50', { headers: H })).json();
  const timeMin = new Date(Date.now() - 31 * 86400000).toISOString();
  const timeMax = new Date(Date.now() + 183 * 86400000).toISOString();
  const items = [];
  for (const c of cals.items || []) {
    if (c.deleted) continue;
    const u = new URL('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(c.id) + '/events');
    u.searchParams.set('timeMin', timeMin); u.searchParams.set('timeMax', timeMax);
    u.searchParams.set('singleEvents', 'true'); u.searchParams.set('maxResults', '1000');
    const j = await (await fetch(u, { headers: H })).json();
    for (const ev of j.items || []) {
      if (ev.status === 'cancelled') continue;
      let date, endDate, start = null, end = null, allDay = false;
      if (ev.start?.date) { allDay = true; date = ev.start.date; endDate = ev.end?.date ? addDays(ev.end.date, -1) : date; if (endDate < date) endDate = date; }
      else if (ev.start?.dateTime) { const s = tokyoParts(ev.start.dateTime); const e = tokyoParts(ev.end?.dateTime || ev.start.dateTime); date = s.date; start = s.time; endDate = e.date; end = e.time; if (endDate === date && end <= start) end = start === '23:59' ? '23:59' : start; }
      else continue;
      items.push({ ref: 'g:' + (await sha256hex(c.id + '|' + ev.id)).slice(0, 32), title: (ev.summary || '（無題）').slice(0, 200), date, endDate, start, end, allDay, loc: (ev.location || '').slice(0, 300) });
      if (items.length >= MAX_EVENTS) break;
    }
  }
  const now = Date.now();
  const existing = (await env.DB.prepare(`SELECT id, source_ref FROM events WHERE owner_id = ? AND source = 'google' AND deleted_at IS NULL`).bind(me).all()).results;
  const exMap = new Map(existing.map((r) => [r.source_ref, r.id]));
  const stmts = [];
  const seen = new Set();
  for (const it of items) {
    seen.add(it.ref);
    const id = exMap.get(it.ref);
    if (id) stmts.push(env.DB.prepare('UPDATE events SET title=?, start_date=?, end_date=?, start_time=?, end_time=?, all_day=?, location=?, updated_at=? WHERE id=?').bind(it.title, it.date, it.endDate, it.start, it.end, it.allDay ? 1 : 0, it.loc || null, now, id));
    else stmts.push(env.DB.prepare(`INSERT INTO events (id, owner_id, kind, title, start_date, end_date, start_time, end_time, all_day, location, category, visibility, detail, meta, source, source_ref, created_at, updated_at, updated_by) VALUES (?, ?, 'event', ?, ?, ?, ?, ?, ?, ?, 'private', 'private', 'full', '{"subName":"Google"}', 'google', ?, ?, ?, ?)`)
      .bind(uuid(), me, it.title, it.date, it.endDate, it.start, it.end, it.allDay ? 1 : 0, it.loc || null, it.ref, now, now, me));
  }
  for (const r of existing) if (!seen.has(r.source_ref)) stmts.push(env.DB.prepare('UPDATE events SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(now, now, r.id));
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  g.lastSyncAt = now; g.lastError = null; g.count = items.length;
  await env.MC.put('google2:' + me, JSON.stringify(g));
  return { ok: true, count: items.length };
}

export async function googleSyncAll(env) {
  if (!googleConfigured(env)) return;
  const list = await env.MC.list({ prefix: 'google2:' });
  for (const k of list.keys) { try { await googleSync(env, k.name.slice(8)); } catch {} }
}
