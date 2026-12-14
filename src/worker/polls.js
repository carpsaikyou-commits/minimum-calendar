// 日程調整（候補日に「参加できる／おそらく／参加できない」で答えてもらい、主催者が決めると予定になる）
// ・グループやメンバーに向けた日程調整は、アカウントで答える
// ・アカウントのない人には招待リンク（任意で合言葉）。リンクの人には、ほかの人の名前と回答は見せず、集計だけを見せる
import { fail, str, parseJ, randomHex, sha256hex, encrypt, decrypt, uuid, timingSafeEqual } from './util.js';
import { isDate, isTime, WD, dow, parts } from '../shared/dates.js';
import { loadCircle, applyOps } from './events.js';
import { sendToUser } from './push.js';
import { wants } from './social.js';

const MAX_OPTIONS = 30;
const MAX_VOTERS = 60;
const ANSWERS = ['yes', 'maybe', 'no'];

const jpDay = (d) => { const [, m, dd] = parts(d); return `${m}月${dd}日（${WD[dow(d)]}）`; };
export const optLabel = (o) => `${jpDay(o.date)}${o.start ? ` ${o.start}${o.end ? '〜' + o.end : '〜'}` : ''}`;

function cleanOptions(list) {
  const out = [];
  const seen = new Set();
  for (const o of Array.isArray(list) ? list : []) {
    if (!o || !isDate(o.date)) continue;
    const start = isTime(o.start) ? o.start : null;
    const end = start && isTime(o.end) ? o.end : null;
    const key = `${o.date}|${start}|${end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date: o.date, start, end });
  }
  out.sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
  return out;
}

function cleanTargets(t, circle) {
  const groups = [...new Set((t && Array.isArray(t.groups) ? t.groups : []).map(String))].filter((g) => circle.roles.has(g)).slice(0, 10);
  const members = [...new Set((t && Array.isArray(t.members) ? t.members : []).map(String))].filter((u) => circle.coMembers.has(u)).slice(0, 30);
  return { groups, members };
}

// この人がこの日程調整を見られるか（主催者と自分が、今も同じグループにいることも確かめる）
function canView(poll, targets, circle) {
  if (poll.owner_id === circle.userId) return true;
  for (const t of targets) {
    if (t.target_type === 'user' && t.target_id === circle.userId && circle.coMembers.has(poll.owner_id)) return true;
    if (t.target_type === 'group') {
      const gm = circle.groupMembers.get(t.target_id);
      if (circle.roles.has(t.target_id) && gm && gm.has(poll.owner_id)) return true;
    }
  }
  return false;
}

async function loadPoll(env, id) {
  const poll = await env.DB.prepare('SELECT * FROM polls WHERE id = ?').bind(str(id, 64)).first();
  if (!poll) fail(404, '日程調整が見つかりません');
  const [options, voters, targets] = await Promise.all([
    env.DB.prepare('SELECT * FROM poll_options WHERE poll_id = ? ORDER BY pos').bind(poll.id).all().then((r) => r.results),
    env.DB.prepare('SELECT * FROM poll_voters WHERE poll_id = ? ORDER BY created_at').bind(poll.id).all().then((r) => r.results),
    env.DB.prepare('SELECT * FROM poll_targets WHERE poll_id = ?').bind(poll.id).all().then((r) => r.results),
  ]);
  return { poll, options, voters, targets };
}

// 集計と「いちばん良い日」（参加できる=2点・おそらく=1点。同点なら「参加できる」が多い方）
function tally(options, voters) {
  const counts = {};
  for (const o of options) counts[o.id] = { yes: 0, maybe: 0, no: 0 };
  for (const v of voters) {
    const a = parseJ(v.answers, {});
    for (const o of options) if (ANSWERS.includes(a[o.id])) counts[o.id][a[o.id]]++;
  }
  let best = [];
  let top = -1;
  for (const o of options) {
    const c = counts[o.id];
    const score = c.yes * 2 + c.maybe;
    if (!c.yes && !c.maybe) continue;
    const k = score * 1000 + c.yes;
    if (k > top) { top = k; best = [o.id]; } else if (k === top) best.push(o.id);
  }
  return { counts, best };
}

const optOut = (o) => ({ id: o.id, date: o.date, start: o.start_time || null, end: o.end_time || null });

async function names(env, ids) {
  if (!ids.length) return new Map();
  const rows = (await env.DB.prepare('SELECT id, name, color FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all()).results;
  return new Map(rows.map((r) => [r.id, r]));
}

async function fullView(env, data, me, origin) {
  const { poll, options, voters, targets } = data;
  const users = await names(env, [poll.owner_id, ...voters.filter((v) => v.user_id).map((v) => v.user_id)]);
  const { counts, best } = tally(options, voters);
  const owner = poll.owner_id === me;
  let link = null;
  if (owner && poll.link_enc) { try { link = `${origin}/p/${await decrypt(env, poll.link_enc)}`; } catch { link = null; } }
  return {
    id: poll.id, title: poll.title, memo: poll.memo, place: poll.place, status: poll.status,
    owner: { id: poll.owner_id, name: users.get(poll.owner_id)?.name || '', color: users.get(poll.owner_id)?.color || 'gray' }, isOwner: owner,
    options: options.map(optOut), counts, best,
    decided: poll.decided_option || null, eventId: poll.event_id || null,
    voters: voters.map((v) => ({
      id: v.id, kind: v.user_id ? 'user' : 'guest', isMe: v.user_id === me, userId: v.user_id || null,
      name: v.user_id ? users.get(v.user_id)?.name || '（退会したユーザー）' : v.name, color: v.user_id ? users.get(v.user_id)?.color || 'gray' : 'gray',
      answers: parseJ(v.answers, {}), comment: v.comment,
    })),
    targets: { groups: targets.filter((t) => t.target_type === 'group').map((t) => t.target_id), members: targets.filter((t) => t.target_type === 'user').map((t) => t.target_id) },
    link: owner ? link : null, linkOn: !!poll.link_hash, passcode: owner ? !!poll.passcode_hash : undefined,
    createdAt: poll.created_at, updatedAt: poll.updated_at,
  };
}

// ---------- 一覧（同期にも含める） ----------
export async function listPolls(env, me, circle) {
  const groups = [...circle.roles.keys()];
  const rows = (await env.DB.prepare(
    `SELECT * FROM polls WHERE (owner_id = ?1 OR id IN (SELECT poll_id FROM poll_targets WHERE (target_type = 'user' AND target_id = ?1)
       OR (target_type = 'group' AND target_id IN (SELECT value FROM json_each(?2)))))
     AND (status = 'open' OR updated_at > ?3) ORDER BY updated_at DESC LIMIT 40`
  ).bind(me, JSON.stringify(groups), Date.now() - 45 * 86400000).all()).results;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [targets, mine, opts] = await Promise.all([
    env.DB.prepare('SELECT * FROM poll_targets WHERE poll_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all().then((r) => r.results),
    env.DB.prepare('SELECT poll_id, answers FROM poll_voters WHERE user_id = ? AND poll_id IN (SELECT value FROM json_each(?))').bind(me, JSON.stringify(ids)).all().then((r) => r.results),
    env.DB.prepare('SELECT poll_id, COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last FROM poll_options WHERE poll_id IN (SELECT value FROM json_each(?)) GROUP BY poll_id').bind(JSON.stringify(ids)).all().then((r) => r.results),
  ]);
  const tBy = new Map();
  for (const t of targets) { if (!tBy.has(t.poll_id)) tBy.set(t.poll_id, []); tBy.get(t.poll_id).push(t); }
  const answered = new Set(mine.filter((m) => Object.keys(parseJ(m.answers, {})).length).map((m) => m.poll_id));
  const oBy = new Map(opts.map((o) => [o.poll_id, o]));
  const users = await names(env, [...new Set(rows.map((r) => r.owner_id))]);
  return rows.filter((p) => canView(p, tBy.get(p.id) || [], circle)).map((p) => ({
    id: p.id, title: p.title, status: p.status, isOwner: p.owner_id === me, owner: users.get(p.owner_id)?.name || '',
    answered: answered.has(p.id), options: oBy.get(p.id)?.n || 0, first: oBy.get(p.id)?.first || null, last: oBy.get(p.id)?.last || null,
    decided: !!p.decided_option, updatedAt: p.updated_at,
  }));
}

// ---------- 作成・取得・変更 ----------
export async function createPoll(env, me, body, origin) {
  const circle = await loadCircle(env, me);
  const title = str(body.title, 60);
  if (!title) fail(400, 'タイトルを入力してください');
  const options = cleanOptions(body.options);
  if (!options.length) fail(400, '候補日を1つ以上選んでください');
  if (options.length > MAX_OPTIONS) fail(400, `候補日は${MAX_OPTIONS}件までです`);
  const targets = cleanTargets(body.targets, circle);
  const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM polls WHERE owner_id = ? AND status = 'open'`).bind(me).first();
  if (count.n >= 30) fail(400, '受付中の日程調整が多すぎます。終わったものを締め切ってください');
  const id = uuid();
  const now = Date.now();
  const stmts = [];
  let token = null;
  if (body.link) token = randomHex(18);
  const pc = str(body.passcode, 20);
  stmts.push(env.DB.prepare(
    `INSERT INTO polls (id, owner_id, title, memo, place, link_hash, link_enc, passcode_hash, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?, 'open', ?, ?)`
  ).bind(id, me, title, str(body.memo, 500), str(body.place, 100), token ? await sha256hex(token) : null, token ? await encrypt(env, token) : null, pc ? await sha256hex('mc-poll:' + id + ':' + pc) : null, now, now));
  options.forEach((o, i) => stmts.push(env.DB.prepare('INSERT INTO poll_options (poll_id, id, date, start_time, end_time, pos) VALUES (?,?,?,?,?,?)').bind(id, randomHex(6), o.date, o.start, o.end, i)));
  for (const g of targets.groups) stmts.push(env.DB.prepare(`INSERT INTO poll_targets (poll_id, target_type, target_id) VALUES (?, 'group', ?)`).bind(id, g));
  for (const u of targets.members) stmts.push(env.DB.prepare(`INSERT INTO poll_targets (poll_id, target_type, target_id) VALUES (?, 'user', ?)`).bind(id, u));
  await env.DB.batch(stmts);
  // 呼びかけた相手に通知（通知をオンにしている人だけ）
  notifyTargets(env, me, circle, targets, { title: '日程調整が届きました', body: `「${title}」の都合を教えてください`, url: `/?poll=${id}` }).catch(() => {});
  return fullView(env, await loadPoll(env, id), me, origin);
}

async function notifyTargets(env, me, circle, targets, data) {
  const ids = new Set(targets.members);
  for (const g of targets.groups) for (const u of circle.groupMembers.get(g) || []) ids.add(u);
  ids.delete(me);
  for (const u of await wants(env, [...ids].slice(0, 60), 'poll')) { try { await sendToUser(env, u, data); } catch {} }
}

export async function getPoll(env, me, id, origin) {
  const data = await loadPoll(env, id);
  const circle = await loadCircle(env, me);
  if (!canView(data.poll, data.targets, circle)) fail(404, '日程調整が見つかりません');
  return fullView(env, data, me, origin);
}

export async function answerPoll(env, me, id, body, origin) {
  const data = await loadPoll(env, id);
  const circle = await loadCircle(env, me);
  if (!canView(data.poll, data.targets, circle)) fail(404, '日程調整が見つかりません');
  if (data.poll.status !== 'open') fail(400, 'この日程調整は締め切られています');
  const answers = cleanAnswers(body.answers, data.options);
  const now = Date.now();
  const vid = 'u:' + me;
  const ex = data.voters.find((v) => v.id === vid);
  if (!ex && data.voters.length >= MAX_VOTERS) fail(400, '回答できる人数の上限です');
  await env.DB.prepare(
    `INSERT INTO poll_voters (poll_id, id, user_id, name, comment, answers, created_at, updated_at) VALUES (?1, ?2, ?3, '', ?4, ?5, ?6, ?6)
     ON CONFLICT(poll_id, id) DO UPDATE SET answers = ?5, comment = ?4, updated_at = ?6`
  ).bind(data.poll.id, vid, me, str(body.comment, 200), JSON.stringify(answers), now).run();
  await env.DB.prepare('UPDATE polls SET updated_at = ? WHERE id = ?').bind(now, data.poll.id).run();
  return fullView(env, await loadPoll(env, id), me, origin);
}

function cleanAnswers(inp, options) {
  const out = {};
  const ids = new Set(options.map((o) => o.id));
  for (const [k, v] of Object.entries(inp && typeof inp === 'object' ? inp : {})) if (ids.has(k) && ANSWERS.includes(v)) out[k] = v;
  return out;
}

export async function updatePoll(env, me, id, body, origin) {
  const data = await loadPoll(env, id);
  if (data.poll.owner_id !== me) fail(403, '主催者だけが変更できます');
  const p = data.poll;
  const stmts = [];
  const now = Date.now();
  const set = {};
  if (body.title != null) { set.title = str(body.title, 60) || p.title; }
  if (body.memo != null) set.memo = str(body.memo, 500);
  if (body.place != null) set.place = str(body.place, 100);
  if (body.status === 'closed' || body.status === 'open') set.status = p.decided_option && body.status === 'open' ? 'decided' : body.status;
  if (body.link === 'off') { set.link_hash = null; set.link_enc = null; }
  if (body.link === 'on' && !p.link_hash || body.link === 'renew') {
    const token = randomHex(18);
    set.link_hash = await sha256hex(token);
    set.link_enc = await encrypt(env, token);
  }
  if (body.passcode != null) { const pc = str(body.passcode, 20); set.passcode_hash = pc ? await sha256hex('mc-poll:' + p.id + ':' + pc) : null; }
  const cols = Object.keys(set);
  if (cols.length) stmts.push(env.DB.prepare(`UPDATE polls SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...cols.map((c) => set[c]), now, p.id));
  if (Array.isArray(body.removeOptions)) {
    for (const oid of body.removeOptions.slice(0, MAX_OPTIONS)) stmts.push(env.DB.prepare('DELETE FROM poll_options WHERE poll_id = ? AND id = ?').bind(p.id, str(oid, 20)));
  }
  if (Array.isArray(body.addOptions)) {
    const have = new Set(data.options.map((o) => `${o.date}|${o.start_time}|${o.end_time}`));
    const add = cleanOptions(body.addOptions).filter((o) => !have.has(`${o.date}|${o.start}|${o.end}`));
    if (data.options.length + add.length > MAX_OPTIONS) fail(400, `候補日は${MAX_OPTIONS}件までです`);
    let pos = data.options.reduce((m, o) => Math.max(m, o.pos), 0) + 1;
    for (const o of add) stmts.push(env.DB.prepare('INSERT INTO poll_options (poll_id, id, date, start_time, end_time, pos) VALUES (?,?,?,?,?,?)').bind(p.id, randomHex(6), o.date, o.start, o.end, pos++));
  }
  if (stmts.length) {
    if (!cols.length) stmts.push(env.DB.prepare('UPDATE polls SET updated_at = ? WHERE id = ?').bind(now, p.id));
    await env.DB.batch(stmts);
  }
  // 候補を並べ直す（日付順）
  return fullView(env, await loadPoll(env, id), me, origin);
}

export async function deletePoll(env, me, id) {
  const p = await env.DB.prepare('SELECT owner_id FROM polls WHERE id = ?').bind(str(id, 64)).first();
  if (!p) return;
  if (p.owner_id !== me) fail(403, '主催者だけが削除できます');
  await deletePollRows(env, [str(id, 64)]);
}

export async function deletePollRows(env, ids) {
  if (!ids.length) return;
  const j = JSON.stringify(ids);
  await env.DB.batch(['poll_options', 'poll_voters', 'poll_targets'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE poll_id IN (SELECT value FROM json_each(?))`).bind(j))
    .concat([env.DB.prepare('DELETE FROM polls WHERE id IN (SELECT value FROM json_each(?))').bind(j)]));
}

// 日程を決める：主催者の予定として登録し、呼びかけた相手に共有する
export async function decidePoll(env, me, id, body, origin) {
  const data = await loadPoll(env, id);
  const p = data.poll;
  if (p.owner_id !== me) fail(403, '主催者だけが日程を決められます');
  const o = data.options.find((x) => x.id === str(body.optionId, 20));
  if (!o) fail(400, '候補を選んでください');
  const circle = await loadCircle(env, me);
  const targets = cleanTargets({ groups: data.targets.filter((t) => t.target_type === 'group').map((t) => t.target_id), members: data.targets.filter((t) => t.target_type === 'user').map((t) => t.target_id) }, circle);
  const evId = 'p' + randomHex(10);
  const ev = {
    id: evId, kind: 'event', title: p.title, date: o.date, endDate: o.date, allDay: !o.start_time,
    start: o.start_time || '', end: o.start_time ? (o.end_time || addHour(o.start_time)) : '', loc: p.place, memo: p.memo,
    cat: ['date', 'family', 'friends', 'work', 'private', 'travel'].includes(body.cat) ? body.cat : 'friends',
    vis: targets.groups.length ? 'groups' : targets.members.length ? 'members' : 'private', groups: targets.groups, busyGroups: [], members: targets.members, src: 'poll',
  };
  if (ev.end && ev.end <= ev.start) ev.endDate = nextDay(o.date);
  const res = await applyOps(env, me, [{ op: 'upsert', event: ev }]);
  if (!res.results[0] || res.results[0].status !== 'ok') fail(400, (res.results[0] && res.results[0].error) || '予定を作れませんでした');
  await env.DB.prepare(`UPDATE polls SET status = 'decided', decided_option = ?, event_id = ?, updated_at = ? WHERE id = ?`).bind(o.id, evId, Date.now(), p.id).run();
  notifyTargets(env, me, circle, targets, { title: '日程が決まりました', body: `「${p.title}」は ${optLabel(optOut(o))} に決まりました`, url: `/?d=${o.date}&e=${evId}` }).catch(() => {});
  return { ...(await fullView(env, await loadPoll(env, id), me, origin)), eventId: evId };
}
const addHour = (t) => { const m = (Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const nextDay = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };

// ---------- 招待リンク（アカウントのない人） ----------
async function byLink(env, token, passcode) {
  if (!/^[0-9a-f]{36}$/.test(String(token || ''))) fail(404, 'リンクが無効です');
  const p = await env.DB.prepare('SELECT * FROM polls WHERE link_hash = ?').bind(await sha256hex(token)).first();
  if (!p) fail(404, 'このリンクは無効になっています。主催者に確認してください');
  if (p.passcode_hash) {
    const pc = str(passcode, 20);
    const ok = pc && timingSafeEqual(new TextEncoder().encode(await sha256hex('mc-poll:' + p.id + ':' + pc)), new TextEncoder().encode(p.passcode_hash));
    if (!ok) fail(401, pc ? '合言葉が違います' : '合言葉を入力してください');
  }
  return loadPoll(env, p.id);
}

function guestView(data, mine, users) {
  const { poll, options, voters } = data;
  const { counts, best } = tally(options, voters);
  return {
    title: poll.title, memo: poll.memo, place: poll.place, status: poll.status, owner: users.get(poll.owner_id)?.name || '',
    options: options.map(optOut), counts, best, decided: poll.decided_option || null, total: voters.length,
    me: mine ? { name: mine.name, answers: parseJ(mine.answers, {}), comment: mine.comment } : null,
  };
}

async function guestOf(data, key) {
  if (!key || !/^[0-9a-f]{32}$/.test(key)) return null;
  const h = await sha256hex('mc-guest:' + key);
  return data.voters.find((v) => v.guest_hash === h) || null;
}

export async function linkView(env, token, passcode, key) {
  const data = await byLink(env, token, passcode);
  const users = await names(env, [data.poll.owner_id]);
  return guestView(data, await guestOf(data, key), users);
}

export async function linkAnswer(env, token, body) {
  const data = await byLink(env, token, body.passcode);
  if (data.poll.status !== 'open') fail(400, 'この日程調整は締め切られています');
  const name = str(body.name, 20);
  if (!name) fail(400, 'お名前を入力してください');
  const answers = cleanAnswers(body.answers, data.options);
  const now = Date.now();
  let mine = await guestOf(data, body.key);
  let key = null;
  if (mine) {
    await env.DB.prepare('UPDATE poll_voters SET name = ?, answers = ?, comment = ?, updated_at = ? WHERE poll_id = ? AND id = ?')
      .bind(name, JSON.stringify(answers), str(body.comment, 200), now, data.poll.id, mine.id).run();
  } else {
    if (data.voters.length >= MAX_VOTERS) fail(400, '回答できる人数の上限です');
    key = randomHex(16);
    await env.DB.prepare('INSERT INTO poll_voters (poll_id, id, user_id, name, guest_hash, comment, answers, created_at, updated_at) VALUES (?,?,NULL,?,?,?,?,?,?)')
      .bind(data.poll.id, 'g:' + randomHex(8), name, await sha256hex('mc-guest:' + key), str(body.comment, 200), JSON.stringify(answers), now, now).run();
  }
  await env.DB.prepare('UPDATE polls SET updated_at = ? WHERE id = ?').bind(now, data.poll.id).run();
  const fresh = await loadPoll(env, data.poll.id);
  const users = await names(env, [data.poll.owner_id]);
  const view = guestView(fresh, await guestOf(fresh, key || body.key), users);
  return { ...view, key };
}

// アカウント削除・グループ削除のときの後始末
export async function pruneForUser(env, userId) {
  const own = (await env.DB.prepare('SELECT id FROM polls WHERE owner_id = ?').bind(userId).all()).results.map((r) => r.id);
  await deletePollRows(env, own);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM poll_voters WHERE user_id = ?').bind(userId),
    env.DB.prepare(`DELETE FROM poll_targets WHERE target_type = 'user' AND target_id = ?`).bind(userId),
  ]);
}
export async function pruneForGroup(env, groupId) {
  await env.DB.prepare(`DELETE FROM poll_targets WHERE target_type = 'group' AND target_id = ?`).bind(groupId).run();
}
