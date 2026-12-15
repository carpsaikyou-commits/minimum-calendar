// 予定：公開範囲の判定・同期・書き込み（すべてサーバー側で権限を検証）
import { fail, str, parseJ, uuid } from './util.js';
import { isDate, isTime, addDays, diffDays } from '../shared/dates.js';
import { validRrule } from '../shared/recur.js';
import { rulesForViewer, shiftRuleAccess, mergeAccess, presentShift } from './shiftshare.js';
import { eventRulesForViewer, eventRuleAccess, ruleTarget } from './eventrules.js';

const KINDS = ['event', 'shift', 'anniv'];
const VIS = ['private', 'groups', 'members'];

export function rowToEvent(r) {
  return {
    id: r.id,
    owner: r.owner_id,
    kind: r.kind,
    title: r.title,
    date: r.start_date,
    endDate: r.end_date,
    start: r.start_time || '',
    end: r.end_time || '',
    allDay: !!r.all_day,
    cat: r.category || '',
    loc: r.location || '',
    memo: r.memo || '',
    rrule: parseJ(r.rrule, null),
    exdates: parseJ(r.exdates, []),
    vis: r.visibility,
    detail: r.detail,
    notify: parseJ(r.notify, []),
    meta: parseJ(r.meta, {}),
    src: r.source,
    upd: r.updated_at,
    by: r.updated_by || r.owner_id,
  };
}

// ユーザーの所属グループと、同じグループのメンバー
export async function loadCircle(env, userId) {
  const rows = (await env.DB.prepare(
    `SELECT m.group_id, m.role, g.name FROM members m JOIN cal_groups g ON g.id = m.group_id AND g.deleted_at IS NULL WHERE m.user_id = ?`
  ).bind(userId).all()).results;
  const roles = new Map(rows.map((r) => [r.group_id, r.role]));
  const co = (await env.DB.prepare(
    `SELECT DISTINCT b.user_id, b.group_id FROM members a JOIN members b ON a.group_id = b.group_id
     JOIN cal_groups g ON g.id = a.group_id AND g.deleted_at IS NULL WHERE a.user_id = ?`
  ).bind(userId).all()).results;
  const groupMembers = new Map();
  const coMembers = new Set();
  for (const r of co) {
    if (!groupMembers.has(r.group_id)) groupMembers.set(r.group_id, new Set());
    groupMembers.get(r.group_id).add(r.user_id);
    if (r.user_id !== userId) coMembers.add(r.user_id);
  }
  // シフトの共有ルール（自分または自分のグループに向けたもの）
  const shiftRules = await rulesForViewer(env, userId, [...roles.keys()]);
  // 予定のまとめて共有（自分または自分のグループに向けたもの）
  const eventRules = await eventRulesForViewer(env, userId, [...roles.keys()]);
  return { userId, roles, groupMembers, coMembers, shiftRules, eventRules };
}

export async function sharesFor(env, ids) {
  const map = new Map();
  if (!ids.length) return map;
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const rows = (await env.DB.prepare(
      `SELECT event_id, target_type, target_id, detail FROM event_shares WHERE event_id IN (SELECT value FROM json_each(?))`
    ).bind(JSON.stringify(chunk)).all()).results;
    for (const r of rows) {
      if (!map.has(r.event_id)) map.set(r.event_id, []);
      map.get(r.event_id).push(r);
    }
  }
  return map;
}

// ある予定が viewer から見えるか（予定ごとの共有と、シフトの共有ルールの両方を見る）
export function access(ev, shares, circle) {
  const base = shareAccess(ev, shares, circle);
  if (ev.owner_id === circle.userId || ev.deleted_at) return base;
  if (ev.kind === 'shift') return mergeAccess(base, shiftRuleAccess(ev, circle));
  return mergeAccess(base, eventRuleAccess(ev, circle));
}

// 予定ごとの共有（event_shares）による判定
function shareAccess(ev, shares, circle) {
  const me = circle.userId;
  if (ev.owner_id === me) {
    const gs = shares.filter((s) => s.target_type === 'group');
    return { level: 'owner', groups: gs.map((s) => s.target_id), busyGroups: gs.filter((s) => s.detail === 'busy').map((s) => s.target_id), members: shares.filter((s) => s.target_type === 'user').map((s) => s.target_id) };
  }
  if (ev.deleted_at) return null;
  if (ev.visibility === 'groups') {
    const gs = [];
    let edit = false, full = false;
    for (const s of shares) {
      if (s.target_type !== 'group') continue;
      const role = circle.roles.get(s.target_id);
      const gm = circle.groupMembers.get(s.target_id);
      if (!role || !gm || !gm.has(ev.owner_id)) continue; // 自分も持ち主も、そのグループのメンバーである必要
      gs.push(s.target_id);
      // 詳細を見せるのは「詳細も共有」にしたグループ経由のときだけ（例：恋人には詳細、職場には予定ありのみ）
      if (s.detail !== 'busy') {
        full = true;
        if (role === 'editor' || role === 'owner') edit = true;
      }
    }
    if (!gs.length) return null;
    return { level: ev.detail === 'busy' || !full ? 'busy' : edit ? 'edit' : 'view', groups: gs, members: [] };
  }
  if (ev.visibility === 'members') {
    const direct = shares.some((s) => s.target_type === 'user' && s.target_id === me);
    if (!direct || !circle.coMembers.has(ev.owner_id)) return null;
    return { level: ev.detail === 'busy' ? 'busy' : 'view', groups: [], members: [me] };
  }
  return null;
}

// 他のユーザーの設定からカテゴリ情報（名前・色・アイコン）を引く
async function ownerCats(env, ownerIds) {
  const map = new Map();
  if (!ownerIds.length) return map;
  const rows = (await env.DB.prepare(`SELECT id, settings FROM users WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(ownerIds)).all()).results;
  for (const r of rows) {
    const s = parseJ(r.settings, {});
    const cats = new Map();
    for (const c of s.categories || []) cats.set(c.id, { name: c.name, color: c.color, icon: c.icon });
    map.set(r.id, cats);
  }
  return map;
}

export function present(row, acc, cats) {
  const e = rowToEvent(row);
  if (acc.shift) return presentShift(e, acc);
  if (acc.level === 'owner') {
    e.groups = acc.groups;
    e.busyGroups = acc.busyGroups;
    e.members = acc.members;
    return e;
  }
  if (acc.level === 'busy') {
    return {
      id: e.id, owner: e.owner, kind: e.kind === 'anniv' ? 'anniv' : 'event', title: '予定あり', date: e.date, endDate: e.endDate,
      start: e.start, end: e.end, allDay: e.allDay, rrule: e.rrule, exdates: e.exdates, busy: true,
      groups: acc.groups, upd: e.upd, vis: e.vis, meta: e.kind === 'shift' ? { isOff: !!e.meta.isOff } : {},
    };
  }
  delete e.notify;
  e.groups = acc.groups;
  e.members = [];
  e.canEdit = acc.level === 'edit';
  const c = cats.get(e.owner)?.get(e.cat);
  if (c) e.catInfo = c;
  const hide = Array.isArray(e.meta && e.meta.hide) ? e.meta.hide : [];
  if (e.meta) e.meta = { tpl: undefined, short: e.meta.short, color: e.meta.color, isOff: e.meta.isOff, brk: e.meta.brk, annivType: e.meta.annivType, baseYear: e.meta.baseYear, url: e.meta.url, meet: e.meta.meet, check: e.meta.check, geo: e.meta.geo, hide: hide.length ? hide : undefined };
  // 持ち主が「見せない」にした項目は、共有相手には送らない（メモ／場所・集合場所・地域）
  if (hide.includes('memo')) e.memo = '';
  if (hide.includes('loc')) { e.loc = ''; if (e.meta) { e.meta.meet = undefined; e.meta.geo = undefined; } }
  if (acc.byRule) e.viaRule = true;
  return e;
}

// 見える予定をすべて取得（フル同期）
export async function visibleEvents(env, circle) {
  const me = circle.userId;
  const own = (await env.DB.prepare('SELECT * FROM events WHERE owner_id = ? AND deleted_at IS NULL').bind(me).all()).results;
  const groupIds = [...circle.roles.keys()];
  const shared = (await env.DB.prepare(
    `SELECT DISTINCT e.* FROM event_shares s JOIN events e ON e.id = s.event_id
     WHERE e.deleted_at IS NULL AND e.owner_id != ?1 AND (
       (s.target_type = 'group' AND e.visibility = 'groups' AND s.target_id IN (SELECT value FROM json_each(?2)))
       OR (s.target_type = 'user' AND e.visibility = 'members' AND s.target_id = ?1)
     )`
  ).bind(me, JSON.stringify(groupIds)).all()).results;
  // シフトの共有ルールで見られる相手のシフト
  if (circle.shiftRules.size) {
    const seen = new Set(shared.map((r) => r.id));
    const rows = (await env.DB.prepare(
      `SELECT * FROM events WHERE owner_id IN (SELECT value FROM json_each(?)) AND kind = 'shift' AND deleted_at IS NULL`
    ).bind(JSON.stringify([...circle.shiftRules.keys()])).all()).results;
    for (const r of rows) if (!seen.has(r.id)) shared.push(r);
  }
  // 予定のまとめて共有で見られる相手の予定（シフト以外）
  if (circle.eventRules && circle.eventRules.size) {
    const seen = new Set(shared.map((r) => r.id));
    const rows = (await env.DB.prepare(
      `SELECT * FROM events WHERE owner_id IN (SELECT value FROM json_each(?)) AND kind IN ('event', 'anniv') AND deleted_at IS NULL`
    ).bind(JSON.stringify([...circle.eventRules.keys()])).all()).results;
    for (const r of rows) if (!seen.has(r.id) && ruleTarget(r)) shared.push(r);
  }
  const all = own.concat(shared);
  const shares = await sharesFor(env, all.map((r) => r.id));
  const cats = await ownerCats(env, [...new Set(shared.map((r) => r.owner_id))]);
  const out = [];
  for (const r of all) {
    const acc = access(r, shares.get(r.id) || [], circle);
    if (acc) out.push(present(r, acc, cats));
  }
  return out;
}

// 差分同期：since 以降に変更された予定（見えなくなったものは removed）
export async function changedEvents(env, circle, since) {
  const me = circle.userId;
  const owners = [me, ...circle.coMembers];
  const rows = (await env.DB.prepare(
    `SELECT * FROM events WHERE owner_id IN (SELECT value FROM json_each(?)) AND updated_at > ?`
  ).bind(JSON.stringify(owners), since).all()).results;
  const shares = await sharesFor(env, rows.map((r) => r.id));
  const cats = await ownerCats(env, [...new Set(rows.filter((r) => r.owner_id !== me).map((r) => r.owner_id))]);
  const events = [];
  const removed = [];
  for (const r of rows) {
    if (r.owner_id === me) {
      if (r.deleted_at) removed.push(r.id);
      else events.push(present(r, access(r, shares.get(r.id) || [], circle), cats));
      continue;
    }
    // 一度も共有されていない他人の予定については何も伝えない（更新の有無も知らせない）
    const sh = shares.get(r.id) || [];
    const ruled = r.kind === 'shift' ? circle.shiftRules.has(r.owner_id) : !!(circle.eventRules && circle.eventRules.has(r.owner_id));
    if (!sh.length && !ruled) continue;
    if (r.deleted_at) { removed.push(r.id); continue; }
    const acc = access(r, sh, circle);
    if (acc) events.push(present(r, acc, cats));
    else removed.push(r.id);
  }
  return { events, removed };
}

// ---------- 書き込み ----------
function cleanEvent(inp, me) {
  const e = {};
  e.id = str(inp.id, 64) || uuid();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(e.id)) fail(400, '予定IDが不正です');
  e.kind = KINDS.includes(inp.kind) ? inp.kind : 'event';
  e.title = str(inp.title, 200);
  if (!e.title) fail(400, 'タイトルを入力してください');
  if (!isDate(inp.date)) fail(400, '日付が正しくありません');
  e.date = inp.date;
  e.allDay = !!inp.allDay;
  e.endDate = isDate(inp.endDate) && inp.endDate >= e.date ? inp.endDate : e.date;
  if (diffDays(e.date, e.endDate) > 366) fail(400, '期間が長すぎます');
  if (e.allDay) {
    e.start = null; e.end = null;
  } else {
    if (!isTime(inp.start) || !isTime(inp.end)) fail(400, '時刻が正しくありません');
    e.start = inp.start; e.end = inp.end;
    if (e.endDate === e.date && e.end <= e.start) e.endDate = addDays(e.date, 1); // 日付をまたぐ（夜勤など）
  }
  e.cat = str(inp.cat, 40) || null;
  e.loc = str(inp.loc, 300) || null;
  e.memo = str(inp.memo, 4000) || null;
  e.rrule = validRrule(inp.rrule);
  e.exdates = Array.isArray(inp.exdates) ? [...new Set(inp.exdates.filter(isDate))].slice(0, 500) : [];
  e.vis = VIS.includes(inp.vis) ? inp.vis : 'private';
  e.detail = inp.detail === 'busy' ? 'busy' : 'full';
  e.notify = Array.isArray(inp.notify) ? [...new Set(inp.notify.map(Number).filter((n) => Number.isInteger(n) && n >= -1440 && n <= 40320))].slice(0, 5) : [];
  const meta = inp.meta && typeof inp.meta === 'object' ? inp.meta : {};
  const m = {};
  for (const k of ['tpl', 'short', 'color', 'annivType', 'importId', 'icsUid']) if (meta[k] != null) m[k] = str(meta[k], 80);
  if (meta.isOff) m.isOff = true;
  // シフト：休憩（分）と、このシフトは共有しない設定
  if (meta.brk != null) { const b = Math.round(Number(meta.brk)); if (Number.isFinite(b) && b > 0 && b <= 600) m.brk = b; }
  if (meta.noShare) m.noShare = true;
  // 共有しても相手に見せない項目（メモ・場所）
  if (Array.isArray(meta.hide)) { const h = [...new Set(meta.hide.filter((k) => k === 'memo' || k === 'loc'))]; if (h.length) m.hide = h; }
  if (meta.baseYear && Number(meta.baseYear) > 1900 && Number(meta.baseYear) < 2200) m.baseYear = Number(meta.baseYear);
  // 予定の場所の地域（天気用。市区町村程度の位置）
  if (meta.geo && typeof meta.geo === 'object') {
    const lat = Number(meta.geo.lat), lon = Number(meta.geo.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) m.geo = { n: str(meta.geo.n, 80), lat: Math.round(lat * 1000) / 1000, lon: Math.round(lon * 1000) / 1000 };
  }
  // 予定の詳細：URL・集合場所・持ち物などのチェックリスト
  if (meta.url) { try { const u = new URL(String(meta.url).trim()); if (u.protocol === 'https:' || u.protocol === 'http:') m.url = u.href.slice(0, 500); } catch {} }
  if (meta.meet) m.meet = str(meta.meet, 120);
  if (Array.isArray(meta.check)) {
    const ck = meta.check.slice(0, 40).map((c) => ({ t: str(c && c.t, 80), d: !!(c && c.d) })).filter((c) => c.t);
    if (ck.length) m.check = ck;
  }
  e.meta = m;
  e.groups = Array.isArray(inp.groups) ? [...new Set(inp.groups.map((g) => str(g, 64)))].slice(0, 20) : [];
  e.busyGroups = Array.isArray(inp.busyGroups) ? inp.busyGroups.map((g) => str(g, 64)).filter((g) => e.groups.includes(g)) : [];
  e.members = Array.isArray(inp.members) ? [...new Set(inp.members.map((g) => str(g, 64)))].filter((u) => u !== me).slice(0, 50) : [];
  e.src = ['app', 'shift', 'shift-ai', 'ics', 'legacy'].includes(inp.src) ? inp.src : 'app';
  return e;
}

function upsertStatements(env, e, owner, me, now, createdAt) {
  const stmts = [];
  stmts.push(env.DB.prepare(
    `INSERT INTO events (id, owner_id, kind, title, start_date, end_date, start_time, end_time, all_day, category, location, memo, rrule, exdates, visibility, detail, notify, meta, source, created_at, updated_at, updated_by, deleted_at)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,NULL)
     ON CONFLICT(id) DO UPDATE SET kind=?3, title=?4, start_date=?5, end_date=?6, start_time=?7, end_time=?8, all_day=?9, category=?10, location=?11, memo=?12, rrule=?13, exdates=?14, visibility=?15, detail=?16, notify=?17, meta=?18, updated_at=?21, updated_by=?22, deleted_at=NULL`
  ).bind(
    e.id, owner, e.kind, e.title, e.date, e.endDate, e.start, e.end, e.allDay ? 1 : 0, e.cat, e.loc, e.memo,
    e.rrule ? JSON.stringify(e.rrule) : null, e.exdates.length ? JSON.stringify(e.exdates) : null,
    e.vis, e.detail, e.notify.length ? JSON.stringify(e.notify) : null, JSON.stringify(e.meta), e.src, createdAt || now, now, me
  ));
  return stmts;
}

function shareStatements(env, e, hadShares) {
  const stmts = [env.DB.prepare('DELETE FROM event_shares WHERE event_id = ?').bind(e.id)];
  // 以前共有していた予定を非公開にした場合、相手の端末から消せるよう印を残す
  if (hadShares || e.vis !== 'private') stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO event_shares (event_id, target_type, target_id) VALUES (?, 'gone', '-')`).bind(e.id));
  if (e.vis === 'groups') for (const g of e.groups) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO event_shares (event_id, target_type, target_id, detail) VALUES (?,?,?,?)').bind(e.id, 'group', g, e.busyGroups.includes(g) ? 'busy' : 'full'));
  if (e.vis === 'members') for (const u of e.members) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO event_shares (event_id, target_type, target_id) VALUES (?,?,?)').bind(e.id, 'user', u));
  return stmts;
}

// 別の端末・別のメンバーが先に変更していたか（base：端末が編集を始めた時点のサーバーの更新時刻）
const isConflict = (o, row) => !o.force && o.base != null && Number.isFinite(Number(o.base)) && Number(row.updated_at) > Number(o.base);

// ops: [{op:'upsert', event, dedupeDay?, base?, force?} | {op:'delete', id, base?, force?}]
export async function applyOps(env, me, ops) {
  if (!Array.isArray(ops) || !ops.length) fail(400, '操作がありません');
  if (ops.length > 400) fail(400, '一度に登録できるのは400件までです');
  const circle = await loadCircle(env, me);
  const ids = ops.map((o) => (o.op === 'delete' ? str(o.id, 64) : str(o.event && o.event.id, 64))).filter(Boolean);
  const existing = new Map();
  for (let i = 0; i < ids.length; i += 400) {
    const rows = (await env.DB.prepare('SELECT * FROM events WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids.slice(i, i + 400))).all()).results;
    for (const r of rows) existing.set(r.id, r);
  }
  const shares = await sharesFor(env, [...existing.keys()]);
  // シフトの重複防止：同じ日に自分のシフトがあれば、それを更新する
  const shiftDates = ops.filter((o) => o.op === 'upsert' && o.dedupeDay && o.event && o.event.kind === 'shift' && !existing.has(o.event.id)).map((o) => o.event.date);
  const shiftByDate = new Map();
  if (shiftDates.length) {
    const rows = (await env.DB.prepare(
      `SELECT * FROM events WHERE owner_id = ? AND kind = 'shift' AND deleted_at IS NULL AND start_date IN (SELECT value FROM json_each(?))`
    ).bind(me, JSON.stringify(shiftDates)).all()).results;
    for (const r of rows) if (!shiftByDate.has(r.start_date)) shiftByDate.set(r.start_date, r);
  }
  const now = Date.now();
  const stmts = [];
  const results = [];
  const notices = []; // 共有している予定の変更・中止（メンバーへのお知らせ用）
  const shiftDays = []; // 本人のシフトが変わった日（シフトを共有している相手へのお知らせ用）
  for (const o of ops) {
    try {
      if (o.op === 'delete') {
        const id = str(o.id, 64);
        const row = existing.get(id);
        if (!row) { results.push({ id, status: 'ok' }); continue; }
        if (row.owner_id !== me) fail(403, '他の人の予定は削除できません');
        if (row.source === 'icsub' || row.source === 'google') fail(403, '外部カレンダーの予定はここでは削除できません');
        if (row.deleted_at) { results.push({ id, status: 'ok' }); continue; }
        if (isConflict(o, row)) { results.push({ id, status: 'conflict' }); continue; }
        stmts.push(env.DB.prepare('UPDATE events SET deleted_at = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(now, now, me, id));
        results.push({ id, status: 'ok' });
        // まとめて共有（予定のルール）で見せていた予定も、中止を知らせる
        const byRule = ruleTarget(row);
        if (row.kind !== 'shift' && (liveShares(shares.get(id)).length || byRule)) notices.push({ type: 'cancel', row, shares: liveShares(shares.get(id)), rule: byRule });
        if (row.kind === 'shift' && !parseJ(row.meta, {}).noShare) shiftDays.push(row.start_date);
        continue;
      }
      if (o.op !== 'upsert' || !o.event) fail(400, '操作が不正です');
      const e = cleanEvent(o.event, me);
      let row = existing.get(e.id);
      if (row && isConflict(o, row)) { results.push({ id: e.id, status: 'conflict' }); continue; }
      if (!row && o.dedupeDay && e.kind === 'shift' && shiftByDate.has(e.date)) {
        const prev = shiftByDate.get(e.date);
        const same = prev.title === e.title && (prev.start_time || null) === e.start && (prev.end_time || null) === e.end && !!prev.all_day === e.allDay;
        if (same) { results.push({ id: e.id, status: 'skipped', mappedId: prev.id }); continue; }
        results.push({ id: e.id, status: 'ok', mappedId: prev.id });
        e.id = prev.id;
        row = prev;
        existing.set(prev.id, prev);
      } else {
        results.push({ id: e.id, status: 'ok' });
      }
      if (row && row.owner_id !== me) {
        // 他の人の予定の編集：編集権限のあるグループに共有されている場合のみ。共有範囲は変えられない
        const acc = access(row, shares.get(row.id) || [], circle);
        if (!acc || acc.level !== 'edit') fail(403, 'この予定を編集する権限がありません');
        if (row.source === 'icsub' || row.source === 'google') fail(403, '外部カレンダーの予定は編集できません');
        e.kind = row.kind;
        e.vis = row.visibility;
        e.detail = row.detail;
        e.notify = parseJ(row.notify, []);
        // 編集できるメンバーは、URL・集合場所・持ち物リストも変えられる（それ以外の付加情報は持ち主のまま）
        const own = parseJ(row.meta, {});
        const hidden = Array.isArray(own.hide) ? own.hide : [];
        if (row.kind !== 'shift') for (const k of ['url', 'meet', 'check']) {
          if (k === 'meet' && hidden.includes('loc')) continue; // 見せていない集合場所は、持ち主の内容のまま
          if (e.meta[k] !== undefined) own[k] = e.meta[k]; else delete own[k];
        }
        e.meta = own;
        // 見せていないメモ・場所は、編集した人には見えていないので、持ち主の内容をそのまま残す
        if (hidden.includes('memo')) e.memo = row.memo || null;
        if (hidden.includes('loc')) e.loc = row.location || null;
        e.src = row.source;
        stmts.push(...upsertStatements(env, e, row.owner_id, me, now, row.created_at));
        if (row.kind !== 'shift' && !row.deleted_at && changedWhen(row, e)) notices.push({ type: 'change', row, e, shares: liveShares(shares.get(row.id)) });
        continue;
      }
      if (row && (row.source === 'icsub' || row.source === 'google')) fail(403, '外部カレンダーの予定は編集できません');
      // 共有先の検証（自分が参加しているグループ／同じグループのメンバーだけ）
      // 自分の予定はどのメンバーでも共有できる。権限（編集・閲覧）は「他の人の予定を編集できるか」だけを決める
      if (e.vis === 'groups') {
        e.groups = e.groups.filter((g) => circle.roles.has(g));
        e.busyGroups = e.busyGroups.filter((g) => e.groups.includes(g));
        if (!e.groups.length) e.vis = 'private';
      }
      if (e.vis === 'members') {
        e.members = e.members.filter((u) => circle.coMembers.has(u));
        if (!e.members.length) e.vis = 'private';
      }
      if (e.vis === 'private') { e.groups = []; e.busyGroups = []; e.members = []; }
      stmts.push(...upsertStatements(env, e, me, me, now, row ? row.created_at : now));
      stmts.push(...shareStatements(env, e, row ? (shares.get(row.id) || []).length > 0 : false));
      // 共有していた予定の日時・場所・タイトルが変わった（共有をやめた相手には知らせない）
      if (row && !row.deleted_at && row.kind !== 'shift' && changedWhen(row, e)) {
        const before = liveShares(shares.get(row.id));
        const after = new Set([...(e.vis === 'groups' ? e.groups.map((g) => 'group:' + g) : []), ...(e.vis === 'members' ? e.members.map((u) => 'user:' + u) : [])]);
        const keep = e.vis === 'private' ? [] : before.filter((x) => after.has(x.target_type + ':' + x.target_id)).map((x) => ({ ...x, detail: x.target_type === 'group' && e.busyGroups.includes(x.target_id) ? 'busy' : x.detail }));
        // まとめて共有の対象のままなら、ルールで見ている相手にも知らせる
        const byRule = ruleTarget(row) && (e.kind === 'event' || e.kind === 'anniv') && !(e.meta && e.meta.noShare);
        if ((keep.length || byRule) && e.detail !== 'busy') notices.push({ type: 'change', row, e, shares: keep, rule: byRule });
      }
      // 本人のシフトの追加・変更（同じ内容の上書きは除く）
      if (e.kind === 'shift' && !(e.meta && e.meta.noShare)) {
        const changed = !row || row.deleted_at || row.start_date !== e.date || row.title !== e.title || (row.start_time || null) !== (e.start || null)
          || (row.end_time || null) !== (e.end || null) || !!row.all_day !== !!e.allDay;
        if (changed) { shiftDays.push(e.date); if (row && !row.deleted_at && row.start_date !== e.date) shiftDays.push(row.start_date); }
      }
    } catch (err) {
      const r = results.length && results[results.length - 1].id === (o.event && o.event.id) ? results.pop() : null;
      results.push({ id: (o.event && o.event.id) || o.id, status: 'error', error: err.message || 'エラー', code: err.status || 400 });
      void r;
    }
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  return { results, now, notices, shiftDays };
}

const liveShares = (list) => (list || []).filter((x) => (x.target_type === 'group' || x.target_type === 'user') && x.detail !== 'busy');
// 日時・場所・タイトルのどれかが変わったか
function changedWhen(row, e) {
  return row.start_date !== e.date || row.end_date !== e.endDate || (row.start_time || null) !== (e.start || null) || (row.end_time || null) !== (e.end || null)
    || !!row.all_day !== !!e.allDay || (row.location || null) !== (e.loc || null) || row.title !== e.title;
}

// 退出・削除時：そのグループへの自分の予定の共有を外す
export async function unshareUserFromGroup(env, userId, groupId) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE events SET updated_at = ? WHERE owner_id = ? AND id IN (SELECT event_id FROM event_shares WHERE target_type = 'group' AND target_id = ?)`).bind(now, userId, groupId),
    env.DB.prepare(`INSERT OR IGNORE INTO event_shares (event_id, target_type, target_id) SELECT event_id, 'gone', '-' FROM event_shares WHERE target_type = 'group' AND target_id = ? AND event_id IN (SELECT id FROM events WHERE owner_id = ?)`).bind(groupId, userId),
    env.DB.prepare(`DELETE FROM event_shares WHERE target_type = 'group' AND target_id = ? AND event_id IN (SELECT id FROM events WHERE owner_id = ?)`).bind(groupId, userId),
  ]);
}
