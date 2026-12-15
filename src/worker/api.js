import * as SS from './shiftshare.js';
import * as ER from './eventrules.js';
import { json, fail, readJson, str, parseJ, rateLimit, randomHex, sha256hex, encrypt, decrypt, HttpError } from './util.js';
import { getSession, createSession, destroySession, sessionCookie, register, login, getUser, publicMe, changePassword, verifyPassword, legacyDataFor, userForSession, USER_COLORS, renewSession, createRecoveryCode, resetWithCode, resetWithToken, requestResetMail, mailConfigured } from './auth.js';
import { loadCircle, visibleEvents, changedEvents, applyOps } from './events.js';
import * as G from './groups.js';
import * as P from './polls.js';
import * as SO from './social.js';
import * as W from './wishes.js';
import { availability } from './avail.js';
import { vapidKeys, subscribe, unsubscribe, sendToUser } from './push.js';
import { aiProvider, readShift } from './ai.js';
import { readEvents } from './aievents.js';
import { queueShiftChange } from './notices.js';
import * as X from './external.js';
import { buildIcs } from '../shared/ics.js';
import { isDate } from '../shared/dates.js';

const SESSION_MAX_AGE = 30 * 86400;

async function requireUser(env, request) {
  const s = await getSession(env, request);
  if (!s) fail(401, 'ログインしてください');
  const u = await userForSession(env, s);
  if (!u) fail(401, 'ログインしてください');
  return u;
}

const LEGACY_CAT = { 'g-family': 'family', 'g-friends': 'friends', 'g-girlfriend': 'date' };
async function importLegacy(env, user) {
  const st = parseJ(user.settings, {});
  if (st.legacyChecked) return st;
  st.legacyChecked = true;
  try {
    const data = await legacyDataFor(env, user.id);
    if (data) {
      const ops = [];
      // 端末側の取り込み（store.js）と同じIDにして、両方から取り込まれても重複しないようにする
      const safe = (id) => ('lg' + String(id || randomHex(8)).replace(/[^A-Za-z0-9_-]/g, '')).slice(0, 60).padEnd(8, '0');
      for (const e of data.events || []) {
        if (!e || e.source === 'google' || !isDate(e.date)) continue;
        ops.push({ op: 'upsert', event: { id: safe(e.id), title: e.title || '（無題）', date: e.date, endDate: e.date, allDay: !!e.allDay, start: e.start, end: e.end, cat: LEGACY_CAT[e.groupId] || 'private', loc: e.location, memo: e.memo, vis: 'private', src: 'legacy' } });
      }
      for (const a of data.anniversaries || []) {
        if (!a || !a.month || !a.day) continue;
        const date = `2000-${String(a.month).padStart(2, '0')}-${String(a.day).padStart(2, '0')}`;
        if (!isDate(date)) continue;
        ops.push({ op: 'upsert', event: { id: safe(a.id), kind: 'anniv', title: a.title || '記念日', date, endDate: date, allDay: true, cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, meta: { annivType: a.kind === '誕生日' ? 'birthday' : 'other' }, notify: [1440 * 7 - 540], vis: 'private', src: 'legacy' } });
      }
      // 同じIDの予定がほかの人のものとしてすでにある場合（旧版の短いIDの重なり）は、この人専用のIDにする
      const ids = ops.map((o) => o.event.id);
      const taken = new Set();
      for (let i = 0; i < ids.length; i += 300) {
        const rows = (await env.DB.prepare('SELECT id FROM events WHERE id IN (SELECT value FROM json_each(?)) AND owner_id != ?').bind(JSON.stringify(ids.slice(i, i + 300)), user.id).all()).results;
        for (const r of rows) taken.add(r.id);
      }
      for (const o of ops) if (taken.has(o.event.id)) o.event.id = ('lg' + (await sha256hex(user.id + ':' + o.event.id)).slice(0, 24));
      let okN = 0;
      for (let i = 0; i < ops.length; i += 300) {
        const res = await applyOps(env, user.id, ops.slice(i, i + 300));
        for (const r of res.results || []) {
          if (r.status === 'error') console.log('legacy import item', r.id, r.error);
          else okN++;
        }
      }
      st.legacyImported = okN;
    }
  } catch (e) { console.log('legacy import', e && e.message); }
  await env.DB.prepare('UPDATE users SET settings = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(st), Date.now(), user.id).run();
  return st;
}

function cleanSettings(inp, prev) {
  const out = { ...prev };
  for (const k of ['categories', 'templates', 'eventTemplates', 'prefs', 'confirmedMonths', 'labelMap', 'shiftName', 'onboarded']) {
    if (inp[k] !== undefined) out[k] = inp[k];
  }
  // 給料見込み（任意）：数値だけを残す
  if (inp.pay !== undefined) {
    const p = inp.pay && typeof inp.pay === 'object' ? inp.pay : {};
    const num = (v, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0; };
    const wages = {};
    if (p.wages && typeof p.wages === 'object') for (const [k, v] of Object.entries(p.wages).slice(0, 20)) { const n = num(v, 100000); if (n) wages[String(k).slice(0, 40)] = n; }
    out.pay = { on: !!p.on, wage: num(p.wage, 100000), wages, closeDay: num(p.closeDay, 28), payDay: num(p.payDay, 28), payMonth: p.payMonth ? 1 : 0, night: !!p.night, ot: !!p.ot, trans: num(p.trans, 100000) };
  }
  // 共有されたシフトの呼び方（見る人が自分の画面用に決める）：{ 相手のID: { 記号: 呼び方 } }
  if (inp.shiftNames !== undefined) {
    const src = inp.shiftNames && typeof inp.shiftNames === 'object' ? inp.shiftNames : {};
    const o = {};
    for (const [uid, m] of Object.entries(src).slice(0, 30)) {
      if (!m || typeof m !== 'object' || !/^[\w-]{1,64}$/.test(uid)) continue;
      const mm = {};
      for (const [code, name] of Object.entries(m).slice(0, 40)) {
        const c = String(code).trim().slice(0, 8), n = String(name == null ? '' : name).trim().slice(0, 20);
        if (c && n) mm[c] = n;
      }
      if (Object.keys(mm).length) o[uid] = mm;
    }
    out.shiftNames = o;
  }
  // シフトが確定した期間
  if (inp.shiftFixed !== undefined) {
    const list = Array.isArray(inp.shiftFixed) ? inp.shiftFixed : [];
    out.shiftFixed = list.filter((x) => x && isDate(x.from) && isDate(x.to) && x.from <= x.to).slice(-24).map((x) => ({ from: x.from, to: x.to }));
  }
  const s = JSON.stringify(out);
  if (s.length > 120000) fail(413, '設定が大きすぎます');
  return out;
}

export async function handleApi(request, env, url, ctx) {
  const path = url.pathname;
  const method = request.method;
  // CSRF対策：状態を変えるリクエストは同一オリジン＋独自ヘッダーのみ
  if (method !== 'GET' && method !== 'HEAD') {
    if (request.headers.get('x-mc') !== '1') fail(403, '不正なリクエストです');
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) fail(403, '不正なリクエストです');
  }
  const p = path.split('/').filter(Boolean); // ['api', ...]

  // ---------- 認証 ----------
  if (path === '/api/register' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (!(await rateLimit(env, 'reg:' + ip, 20, 3600))) fail(429, 'しばらく時間をおいてからお試しください');
    const u = await register(env, await readJson(request));
    const token = await createSession(env, u);
    // パスワードを忘れたときのための復元コード（このときだけ表示）
    const rc = await createRecoveryCode(env, u);
    return json({ me: { ...u, recoveryAt: rc.at }, recoveryCode: rc.code }, 201, { 'set-cookie': sessionCookie(token, SESSION_MAX_AGE) });
  }
  if (path === '/api/login' && method === 'POST') {
    const u = await login(env, await readJson(request));
    const token = await createSession(env, u);
    return json({ me: publicMe(u) }, 200, { 'set-cookie': sessionCookie(token, SESSION_MAX_AGE) });
  }
  if (path === '/api/password/reset' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (!(await rateLimit(env, 'pwr:' + ip, 20, 3600))) fail(429, 'しばらく時間をおいてからお試しください');
    const b = await readJson(request);
    let u, code = null;
    if (b.token) u = await resetWithToken(env, b);
    else ({ user: u, code } = await resetWithCode(env, b));
    const token = await createSession(env, u);
    return json({ me: publicMe(u), recoveryCode: code }, 200, { 'set-cookie': sessionCookie(token, SESSION_MAX_AGE) });
  }
  if (path === '/api/password/forgot' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (!mailConfigured(env)) fail(400, 'メールでの再設定は、現在ご利用いただけません');
    const b = await readJson(request);
    const email = str(b.email, 200).toLowerCase();
    if (!(await rateLimit(env, 'pwf:' + ip, 5, 3600)) || !(await rateLimit(env, 'pwfe:' + email, 3, 3600))) fail(429, 'しばらく時間をおいてからお試しください');
    await requestResetMail(env, email, url.origin);
    return json({ ok: true });
  }
  if (path === '/api/logout' && method === 'POST') {
    await destroySession(env, request);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
  }
  if (path === '/api/invites/lookup' && method === 'GET') {
    const s = await getSession(env, request);
    const u = s ? await getUser(env, s.userId) : null;
    return json(await G.lookupInvite(env, url.searchParams.get('token') || '', u?.id, u?.email));
  }
  if (path === '/api/config' && method === 'GET') {
    const ai = aiProvider(env);
    return json({ ai, google: X.googleConfigured(env), mailReset: mailConfigured(env) });
  }

  if (path === '/api/me' && method === 'GET') { // ログインしていなければ me: null
    const s = await getSession(env, request);
    const u = s ? await userForSession(env, s) : null;
    if (u) {
      const cookie = await renewSession(env, s);
      return json({ me: publicMe(u) }, 200, cookie ? { 'set-cookie': cookie } : {});
    }
    // ログインしていない、またはアカウントが見つからない古いログイン情報は、ログアウト状態として返す
    if (!s) return json({ me: null });
    await destroySession(env, request);
    return json({ me: null }, 200, { 'set-cookie': sessionCookie('', 0) });
  }
  // ---------- 日程調整の招待リンク（アカウントなしで回答できる） ----------
  if (p[1] === 'p' && p[2] && (p.length === 3 || p[3] === 'answer')) {
    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (!(await rateLimit(env, 'pl:' + ip, 120, 3600))) fail(429, 'しばらく時間をおいてからお試しください');
    const token = str(p[2], 64);
    if (p.length === 3 && method === 'GET') {
      let pass = '';
      try { pass = decodeURIComponent(request.headers.get('x-poll-pass') || ''); } catch {}
      return json(await P.linkView(env, token, pass, request.headers.get('x-guest-key') || ''), 200, { 'cache-control': 'no-store' });
    }
    if (p[3] === 'answer' && method === 'POST') {
      if (!(await rateLimit(env, 'pla:' + ip, 30, 3600))) fail(429, 'しばらく時間をおいてからお試しください');
      return json(await P.linkAnswer(env, token, await readJson(request)));
    }
  }

  const user = await requireUser(env, request);
  const me = user.id;

  if (path === '/api/me' && method === 'GET') return json({ me: publicMe(user) });
  if (path === '/api/me' && method === 'PATCH') {
    const b = await readJson(request);
    const name = b.name != null ? str(b.name, 20) || user.name : user.name;
    const color = USER_COLORS.includes(b.color) ? b.color : user.color;
    await env.DB.prepare('UPDATE users SET name = ?, color = ?, updated_at = ? WHERE id = ?').bind(name, color, Date.now(), me).run();
    return json({ me: { ...publicMe(user), name, color } });
  }
  if (path === '/api/password' && method === 'POST') {
    const b = await readJson(request);
    const u2 = await changePassword(env, user, b);
    if (!b.logoutOthers) return json({ ok: true });
    // ほかの端末をログアウトし、この端末は新しいログインに切り替える
    await destroySession(env, request);
    const token = await createSession(env, u2);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token, SESSION_MAX_AGE) });
  }
  if (path === '/api/recovery' && method === 'POST') {
    const b = await readJson(request);
    if (!(await verifyPassword(user, b.password))) fail(401, 'パスワードが違います');
    const rc = await createRecoveryCode(env, user);
    return json({ code: rc.code, at: rc.at });
  }
  if (path === '/api/account/delete' && method === 'POST') {
    const b = await readJson(request);
    if (!(await verifyPassword(user, b.password))) fail(401, 'パスワードが違います');
    const groups = (await env.DB.prepare('SELECT group_id FROM members WHERE user_id = ?').bind(me).all()).results;
    for (const g of groups) await G.removeMember(env, g.group_id, me);
    await P.pruneForUser(env, me);
    await SO.pruneSocialForUser(env, me);
    await W.pruneWishesForUser(env, me);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM event_shares WHERE event_id IN (SELECT id FROM events WHERE owner_id = ?)').bind(me),
      env.DB.prepare('DELETE FROM events WHERE owner_id = ?').bind(me),
      env.DB.prepare(`DELETE FROM shift_shares WHERE owner_id = ?1 OR (target_type = 'user' AND target_id = ?1)`).bind(me),
      env.DB.prepare(`DELETE FROM event_rules WHERE owner_id = ?1 OR (target_type = 'user' AND target_id = ?1)`).bind(me),
      env.DB.prepare('DELETE FROM day_marks WHERE user_id = ?').bind(me),
      env.DB.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(me),
      env.DB.prepare('DELETE FROM ics_subs WHERE user_id = ?').bind(me),
      env.DB.prepare('UPDATE invites SET revoked_at = ? WHERE created_by = ? AND revoked_at IS NULL').bind(Date.now(), me),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(me),
    ]);
    try { await env.MC.delete('google2:' + me); } catch (e) { console.log('kv google delete', e && e.message); }
    await destroySession(env, request);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
  }

  // ---------- 同期 ----------
  if (path === '/api/sync' && method === 'GET') {
    const settings = await importLegacy(env, user);
    const fresh = await getUser(env, me);
    const since = Number(url.searchParams.get('since') || 0);
    const epoch = Number(url.searchParams.get('epoch') || 0);
    const circle = await loadCircle(env, me);
    const now = Date.now();
    let full = !since || epoch !== fresh.epoch;
    let events, removed = [];
    if (full) events = await visibleEvents(env, circle);
    else ({ events, removed } = await changedEvents(env, circle, since - 5000));
    const marks = (await env.DB.prepare('SELECT date, mark FROM day_marks WHERE user_id = ? AND date >= ?').bind(me, new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)).all()).results;
    return json({
      me: publicMe(fresh),
      settings: parseJ(fresh.settings, settings),
      groups: await G.listGroups(env, me),
      invites: await G.pendingInvitesFor(env, me, user.email),
      dayMarks: Object.fromEntries(marks.map((m) => [m.date, m.mark])),
      events, removed, full, now, epoch: fresh.epoch,
      shiftShares: { mine: await SS.listMyRules(env, me), incoming: SS.incomingFor(circle) },
      eventRules: { mine: await ER.listMyEventRules(env, me), incoming: ER.incomingEventRules(circle) },
      polls: await P.listPolls(env, me, circle),
    });
  }
  // ---------- 日程調整 ----------
  if (path === '/api/polls' && method === 'GET') return json({ polls: await P.listPolls(env, me, await loadCircle(env, me)) });
  if (path === '/api/polls' && method === 'POST') {
    if (!(await rateLimit(env, 'poll:' + me, 40, 3600))) fail(429, '日程調整の作成が多すぎます。しばらくお待ちください');
    return json(await P.createPoll(env, me, await readJson(request), url.origin), 201);
  }
  if (p[1] === 'polls' && p[2]) {
    const pid = str(p[2], 64);
    if (p.length === 3 && method === 'GET') return json(await P.getPoll(env, me, pid, url.origin));
    if (p.length === 3 && method === 'PATCH') return json(await P.updatePoll(env, me, pid, await readJson(request), url.origin));
    if (p.length === 3 && method === 'DELETE') { await P.deletePoll(env, me, pid); return json({ ok: true }); }
    if (p[3] === 'answer' && method === 'PUT') return json(await P.answerPoll(env, me, pid, await readJson(request), url.origin));
    if (p[3] === 'decide' && method === 'POST') return json(await P.decidePoll(env, me, pid, await readJson(request), url.origin));
  }
  // ---------- シフトの共有ルール ----------
  if (path === '/api/shift-shares' && method === 'GET') {
    const circle = await loadCircle(env, me);
    return json({ mine: await SS.listMyRules(env, me), incoming: SS.incomingFor(circle) });
  }
  if (path === '/api/shift-shares' && method === 'PUT') {
    const circle = await loadCircle(env, me);
    return json({ mine: await SS.saveRules(env, me, circle, await readJson(request)) });
  }
  if (path === '/api/shift-shares' && method === 'DELETE') {
    return json({ mine: await SS.deleteRule(env, me, { type: url.searchParams.get('type'), id: url.searchParams.get('id') }) });
  }
  // ---------- 予定のまとめて共有 ----------
  if (path === '/api/event-rules' && method === 'GET') {
    const circle = await loadCircle(env, me);
    return json({ mine: await ER.listMyEventRules(env, me), incoming: ER.incomingEventRules(circle) });
  }
  if (path === '/api/event-rules' && method === 'PUT') {
    const circle = await loadCircle(env, me);
    return json({ mine: await ER.saveEventRules(env, me, circle, await readJson(request)) });
  }
  if (path === '/api/event-rules' && method === 'DELETE') {
    return json({ mine: await ER.deleteEventRule(env, me, { type: url.searchParams.get('type'), id: url.searchParams.get('id') }) });
  }
  if (path === '/api/events/batch' && method === 'POST') {
    const b = await readJson(request, 2_000_000);
    const { notices, shiftDays, ...res } = await applyOps(env, me, b.ops);
    // 共有している予定の変更・中止をメンバーに知らせる（応答は待たせない）
    if (notices && notices.length) {
      const job = SO.notifyChanges(env, me, notices).catch((e) => console.log('notify change error', e && e.message));
      if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
    }
    // シフトが変わった日を貯めておく（入力が落ち着いてから、共有している相手にまとめて1回知らせる）
    if (shiftDays && shiftDays.length) {
      const job = queueShiftChange(env, me, shiftDays).catch((e) => console.log('queue shift error', e && e.message));
      if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
    }
    return json(res);
  }
  if (p[1] === 'events' && p[2] && p[3] === 'social' && method === 'GET') return json(await SO.getSocial(env, me, p[2]));
  if (p[1] === 'events' && p[2] && p[3] === 'comments' && !p[4] && method === 'POST') {
    if (!(await rateLimit(env, 'cm:' + me, 120, 3600))) fail(429, 'コメントが多すぎます。しばらくお待ちください');
    return json(await SO.addComment(env, me, p[2], await readJson(request)));
  }
  if (p[1] === 'events' && p[2] && p[3] === 'comments' && p[4] && method === 'DELETE') return json(await SO.deleteComment(env, me, p[2], p[4]));
  if (p[1] === 'events' && p[2] && p[3] === 'rsvp' && method === 'PUT') return json(await SO.setRsvp(env, me, p[2], await readJson(request)));
  if (path === '/api/settings' && method === 'PUT') {
    const b = await readJson(request, 150000);
    const fresh = await getUser(env, me);
    const st = cleanSettings(b.settings || {}, parseJ(fresh.settings, {}));
    await env.DB.prepare('UPDATE users SET settings = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(st), Date.now(), me).run();
    return json({ ok: true });
  }
  if (path === '/api/daymarks' && method === 'PUT') {
    const b = await readJson(request);
    const dates = (Array.isArray(b.dates) ? b.dates : [b.date]).filter(isDate).slice(0, 62);
    if (!dates.length) fail(400, '日付が正しくありません');
    const stmts = dates.map((d) => (b.mark === 'free' || b.mark === 'busy')
      ? env.DB.prepare('INSERT INTO day_marks (user_id, date, mark, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id, date) DO UPDATE SET mark = ?3, updated_at = ?4').bind(me, d, b.mark, Date.now())
      : env.DB.prepare('DELETE FROM day_marks WHERE user_id = ? AND date = ?').bind(me, d));
    await env.DB.batch(stmts);
    return json({ ok: true });
  }
  if (path === '/api/availability' && method === 'POST') {
    return json(await availability(env, me, await readJson(request)));
  }

  // ---------- グループ ----------
  if (path === '/api/groups' && method === 'POST') return json(await G.createGroup(env, me, await readJson(request)));
  if (p[1] === 'groups' && p[2]) {
    const gid = str(p[2], 64);
    if (p.length === 3 && method === 'PATCH') { await G.updateGroup(env, me, gid, await readJson(request)); return json({ ok: true }); }
    if (p.length === 3 && method === 'DELETE') { await G.deleteGroup(env, me, gid); await P.pruneForGroup(env, gid); return json({ ok: true }); }
    if (p[3] === 'leave' && method === 'POST') { await G.leaveGroup(env, me, gid); return json({ ok: true }); }
    if (p[3] === 'members' && p[4] && method === 'PATCH') { await G.setMemberRole(env, me, gid, str(p[4], 64), (await readJson(request)).role); return json({ ok: true }); }
    if (p[3] === 'members' && p[4] && method === 'DELETE') { await G.kickMember(env, me, gid, str(p[4], 64)); return json({ ok: true }); }
    if (p[3] === 'wishes' && !p[4] && method === 'GET') return json(await W.listWishes(env, me, gid));
    if (p[3] === 'wishes' && !p[4] && method === 'POST') {
      if (!(await rateLimit(env, 'wish:' + me, 200, 3600))) fail(429, '追加が多すぎます。しばらくお待ちください');
      return json(await W.createWish(env, me, gid, await readJson(request)), 201);
    }
    if (p[3] === 'invites' && method === 'GET') return json({ invites: await G.listInvites(env, me, gid, url.origin) });
    if (p[3] === 'invites' && method === 'POST') {
      if (!(await rateLimit(env, 'inv:' + me, 60, 3600))) fail(429, '招待の作成が多すぎます。しばらくお待ちください');
      return json(await G.createInvite(env, me, gid, await readJson(request), url.origin));
    }
  }
  // ---------- やりたいこと ----------
  if (p[1] === 'wishes' && p[2]) {
    const wid = str(p[2], 64);
    if (p.length === 3 && method === 'PATCH') return json(await W.updateWish(env, me, wid, await readJson(request)));
    if (p.length === 3 && method === 'DELETE') { await W.deleteWish(env, me, wid); return json({ ok: true }); }
    if (p[3] === 'image' && method === 'GET') return W.getImage(env, me, wid);
    if (p[3] === 'image' && method === 'PUT') {
      if (!(await rateLimit(env, 'wimg:' + me, 60, 3600))) fail(429, '画像の追加が多すぎます。しばらくお待ちください');
      return json(await W.putImage(env, me, wid, request));
    }
    if (p[3] === 'image' && method === 'DELETE') return json(await W.deleteImage(env, me, wid));
  }
  if (path === '/api/invites/accept' && method === 'POST') {
    const b = await readJson(request);
    return json(await G.acceptInvite(env, me, user.email, String(b.token || '')));
  }
  if (p[1] === 'invites' && p[2] && p[3] === 'revoke' && method === 'POST') { await G.revokeInvite(env, me, str(p[2], 64)); return json({ ok: true }); }
  if (p[1] === 'invites' && p[2] && p[3] === 'accept' && method === 'POST') return json(await G.acceptInviteById(env, me, user.email, str(p[2], 64)));

  // ---------- カレンダー購読URL（Apple / Google カレンダーで表示） ----------
  if (path === '/api/feed' && method === 'GET') {
    if (!user.feed_enc) return json({ url: null });
    return json({ url: `${url.origin}/feed/${await decrypt(env, user.feed_enc)}.ics` });
  }
  if (path === '/api/feed' && method === 'POST') {
    const token = randomHex(24);
    await env.DB.prepare('UPDATE users SET feed_hash = ?, feed_enc = ? WHERE id = ?').bind(await sha256hex(token), await encrypt(env, token), me).run();
    return json({ url: `${url.origin}/feed/${token}.ics` });
  }
  if (path === '/api/feed' && method === 'DELETE') {
    await env.DB.prepare('UPDATE users SET feed_hash = NULL, feed_enc = NULL WHERE id = ?').bind(me).run();
    return json({ ok: true });
  }

  // ---------- 外部カレンダーの取り込み（iCal URL） ----------
  if (path === '/api/icsubs' && method === 'GET') return json({ subs: await X.listSubs(env, me) });
  if (path === '/api/icsubs' && method === 'POST') {
    if (!(await rateLimit(env, 'icsadd:' + me, 20, 3600))) fail(429, 'しばらくお待ちください');
    return json(await X.addSub(env, me, await readJson(request)));
  }
  if (p[1] === 'icsubs' && p[2] && method === 'DELETE') { await X.removeSub(env, me, str(p[2], 64)); return json({ ok: true }); }
  if (p[1] === 'icsubs' && p[2] && p[3] === 'sync' && method === 'POST') {
    const sub = await env.DB.prepare('SELECT id FROM ics_subs WHERE id = ? AND user_id = ?').bind(str(p[2], 64), me).first();
    if (!sub) fail(404, '見つかりません');
    if (!(await rateLimit(env, 'icssync:' + me, 30, 3600))) fail(429, 'しばらくお待ちください');
    return json(await X.syncSub(env, sub.id));
  }

  // ---------- 通知 ----------
  if (path === '/api/push/key' && method === 'GET') return json({ key: (await vapidKeys(env)).pub });
  if (path === '/api/push/subscribe' && method === 'POST') {
    try { await subscribe(env, me, (await readJson(request)).subscription); } catch (e) { if (e instanceof HttpError) throw e; fail(400, '通知の登録に失敗しました'); }
    return json({ ok: true });
  }
  if (path === '/api/push/unsubscribe' && method === 'POST') { await unsubscribe(env, me, (await readJson(request)).endpoint); return json({ ok: true }); }
  if (path === '/api/push/test' && method === 'POST') {
    if (!(await rateLimit(env, 'pushtest:' + me, 10, 3600))) fail(429, 'しばらくお待ちください');
    const n = await sendToUser(env, me, { title: 'ミニマムカレンダー', body: '通知の設定ができました', url: '/', tag: 'test' });
    return json({ sent: n });
  }

  // ---------- AI シフト読み取り ----------
  if (path === '/api/events/read' && method === 'POST') {
    const day = new Date().toISOString().slice(0, 10);
    if (!(await rateLimit(env, `ai:${me}:${day}`, Number(env.AI_DAILY_LIMIT || 30), 86400))) fail(429, '今日の読み取り回数の上限に達しました。明日またお試しください');
    const body = await readJson(request, 12_000_000);
    return json(await readEvents(env, body));
  }
  if (path === '/api/shift/read' && method === 'POST') {
    const day = new Date().toISOString().slice(0, 10);
    if (!(await rateLimit(env, `ai:${me}:${day}`, Number(env.AI_DAILY_LIMIT || 30), 86400))) fail(429, '今日の読み取り回数の上限に達しました。明日またお試しください');
    const body = await readJson(request, 12_000_000);
    return json(await readShift(env, body));
  }

  // ---------- Google カレンダー（OAuth） ----------
  if (path === '/api/google/status' && method === 'GET') return json(await X.googleStatus(env, me));
  if (path === '/api/google/connect' && method === 'GET') {
    if (!X.googleConfigured(env)) fail(503, 'Google連携は管理者設定が未完了です');
    return Response.redirect(await X.googleConnectUrl(env, me, url.origin), 302);
  }
  if (path === '/api/google/sync' && method === 'POST') return json(await X.googleSync(env, me));
  if (path === '/api/google/disconnect' && method === 'POST') { await X.googleDisconnect(env, me); return json({ ok: true }); }

  fail(404, 'not found');
}

// 購読用 .ics（Apple / Google カレンダーが定期的に読みに来る）
export async function handleFeed(env, url) {
  const m = url.pathname.match(/^\/feed\/([0-9a-f]{48})\.ics$/);
  if (!m) return new Response('not found', { status: 404 });
  const u = await env.DB.prepare('SELECT * FROM users WHERE feed_hash = ?').bind(await sha256hex(m[1])).first();
  if (!u) return new Response('not found', { status: 404 });
  const st = parseJ(u.settings, {});
  const circle = await loadCircle(env, u.id);
  let events = (await visibleEvents(env, circle)).filter((e) => e.src !== 'icsub' && e.src !== 'google');
  if (!(st.prefs || {}).feedIncludeShared) events = events.filter((e) => e.owner === u.id);
  // 共有されたシフトは、自分で決めた呼び方で書き出す（例：相手の「A番」→ 自分の「早番」）
  const names = st.shiftNames || {};
  events = events.map((e) => {
    const alias = e.kind === 'shift' && e.owner !== u.id && !e.busy && e.meta && e.meta.short && names[e.owner] && names[e.owner][e.meta.short];
    return alias ? { ...e, title: alias } : e;
  });
  return new Response(buildIcs(events, 'ミニマムカレンダー', url.host), {
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=900', 'x-robots-tag': 'noindex' },
  });
}

export async function handleGoogleCallback(env, url) {
  const ok = X.googleConfigured(env) ? await X.googleCallback(env, url) : null;
  return new Response(null, { status: 302, headers: { location: '/?google=' + (ok ? 'connected' : 'error') } });
}
