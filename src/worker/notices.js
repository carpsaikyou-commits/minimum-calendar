// 選んだ人だけに届くお知らせ（⑤）
// ・シフトの変更：シフトを共有している相手に、まとめて1回（入力が落ち着いて10分たってから）
// ・来月のシフトが未入力：毎月、選んだ日の夜に（本人だけ・初期はオフ）
// ・翌週のまとめ：日曜の夜に、来週の予定とシフト（本人だけ・初期はオフ）
// ・雨や雪の朝：選んだ地域の今日の予報が雨・雪のときだけ（本人だけ・初期はオフ）。取得できない・古い予報では送らない
// どれも、通知をオンにした端末にだけ届く。送ったものは notif_log に記録して、同じ知らせを二度送らない。
import { parseJ } from './util.js';
import { addDays, dow, parts, daysInMonth, fmtMDW, fmtShort, isDate, pad } from '../shared/dates.js';
import { occurrences } from '../shared/recur.js';
import { sendToUser } from './push.js';
import { eGet, ePut } from './eph.js';
import { getForecast } from './weather.js';
import { wants } from './social.js';

const QUIET_MS = 10 * 60000; // 最後の変更から10分たったら送る
const SHIFT_SHOW = ['full', 'time']; // 「休日のみ」「予定の有無だけ」の相手には、変わった日を知らせない

// ---------- シフトの変更（まとめて1回） ----------
// applyOps から、本人のシフトが変わった日を受け取って貯めておく
export async function queueShiftChange(env, ownerId, dates, now = Date.now()) {
  const today = jstDate(now);
  const ds = [...new Set(dates.filter((d) => isDate(d) && d >= today))];
  if (!ds.length) return;
  // シフトを（日付が分かる範囲で）共有していなければ、何もしない
  const any = await env.DB.prepare("SELECT 1 FROM shift_shares WHERE owner_id = ? AND level IN ('full', 'time') LIMIT 1").bind(ownerId).first();
  if (!any) return;
  const k = 'shfq:' + ownerId;
  const cur = parseJ((await eGet(env, k))?.v, null) || { d: [] };
  const all = [...new Set([...cur.d, ...ds])].sort().slice(0, 62);
  await ePut(env, k, JSON.stringify({ d: all, t: now }), 3 * 86400);
}

// シフトを、変わった日に見られる相手（「シフト名・時間」「時間・休日」の範囲で共有している人）
async function shiftViewers(env, ownerId, dates) {
  const rules = (await env.DB.prepare('SELECT * FROM shift_shares WHERE owner_id = ?').bind(ownerId).all()).results.filter((r) => SHIFT_SHOW.includes(r.level));
  if (!rules.length) return [];
  const inRange = (r) => dates.some((d) => (!r.from_date || d >= r.from_date) && (r.auto || !r.to_date || d <= r.to_date));
  // 持ち主が今も入っているグループと、そのメンバー
  const ms = (await env.DB.prepare(
    `SELECT m.group_id, m.user_id FROM members m JOIN cal_groups g ON g.id = m.group_id AND g.deleted_at IS NULL
     WHERE m.group_id IN (SELECT group_id FROM members WHERE user_id = ?)`
  ).bind(ownerId).all()).results;
  const byGroup = new Map();
  for (const m of ms) { if (!byGroup.has(m.group_id)) byGroup.set(m.group_id, []); byGroup.get(m.group_id).push(m.user_id); }
  const co = new Set(ms.map((m) => m.user_id));
  const out = new Set();
  for (const r of rules) {
    if (!inRange(r)) continue;
    if (r.target_type === 'group') for (const u of byGroup.get(r.target_id) || []) out.add(u);
    else if (r.target_type === 'user' && co.has(r.target_id)) out.add(r.target_id);
  }
  out.delete(ownerId);
  return [...out];
}

export async function flushShiftChanges(env, now = Date.now()) {
  const rows = (await env.DB.prepare("SELECT k, v FROM ephemeral WHERE k LIKE 'shfq:%' AND exp > ?").bind(now).all()).results;
  let sent = 0;
  for (const row of rows) {
    const q = parseJ(row.v, null);
    if (!q || now - q.t < QUIET_MS) continue;
    // 送る前に取り出す（この間に新しい変更が来ていたら、次の回に回す）
    const del = await env.DB.prepare('DELETE FROM ephemeral WHERE k = ? AND v = ?').bind(row.k, row.v).run();
    if (!del.meta || !del.meta.changes) continue;
    const owner = row.k.slice(5);
    const today = jstDate(now);
    const dates = q.d.filter((d) => d >= today);
    if (!dates.length) continue;
    const to = await wants(env, await shiftViewers(env, owner, dates), 'shift');
    if (!to.length) continue;
    const u = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(owner).first();
    const name = (u && u.name) || 'メンバー';
    const list = dates.slice(0, 3).map(fmtMDW).join('・') + (dates.length > 3 ? ` ほか${dates.length - 3}日` : '');
    const data = { title: `${name}さんのシフトが変わりました`, body: list, url: `/?d=${dates[0]}`, tag: 'shf-' + owner };
    for (const id of to) { try { await sendToUser(env, id, data); sent++; } catch {} }
  }
  return sent;
}

// ---------- 本人向けの定期のお知らせ ----------
const jstParts = (ms) => { const d = new Date(ms + 9 * 3600000); return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
const jstDate = (ms) => jstParts(ms).date;

async function once(env, key, now) {
  const r = await env.DB.prepare('INSERT OR IGNORE INTO notif_log (key, sent_at) VALUES (?, ?)').bind(key, now).run();
  return !!(r.meta && r.meta.changes);
}

export const REMIND_DAYS = [20, 25, 'last'];
export const WX_HOURS = [6, 7, 8];

// 来月のシフトが未入力（シフトを使っている人だけ）
async function shiftRemind(env, u, prefs, now) {
  const { date, min } = jstParts(now);
  const [y, m, d] = parts(date);
  const want = REMIND_DAYS.includes(prefs.remindDay) ? prefs.remindDay : 25;
  const day = want === 'last' ? daysInMonth(y, m - 1) : want;
  if (d !== day || min < 20 * 60) return false;
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const from = `${ny}-${pad(nm)}-01`, to = `${ny}-${pad(nm)}-${pad(daysInMonth(ny, nm - 1))}`;
  const used = await env.DB.prepare(`SELECT 1 FROM events WHERE owner_id = ? AND kind = 'shift' AND deleted_at IS NULL AND start_date >= ? LIMIT 1`).bind(u.id, addDays(date, -62)).first();
  if (!used) return false;
  const has = await env.DB.prepare(`SELECT 1 FROM events WHERE owner_id = ? AND kind = 'shift' AND deleted_at IS NULL AND start_date BETWEEN ? AND ? LIMIT 1`).bind(u.id, from, to).first();
  if (has) return false;
  if (!(await once(env, `rmd:${u.id}:${from.slice(0, 7)}`, now))) return false;
  await sendToUser(env, u.id, { title: `${nm}月のシフトがまだ入っていません`, body: 'シフト表の写真から読み取って、まとめて入力することもできます', url: `/?d=${from}`, tag: 'rmd-' + u.id });
  return true;
}

// 翌週のまとめ（日曜の夜）
async function weekDigest(env, u, now) {
  const { date, min } = jstParts(now);
  if (dow(date) !== 0 || min < 20 * 60) return false;
  const from = addDays(date, 1), to = addDays(date, 7);
  const rows = (await env.DB.prepare(
    `SELECT * FROM events WHERE owner_id = ? AND deleted_at IS NULL AND kind IN ('event', 'anniv', 'shift') AND start_date <= ? AND (end_date >= ? OR rrule IS NOT NULL)`
  ).bind(u.id, to, from).all()).results;
  const items = [];
  let shiftDays = 0;
  for (const ev of rows) {
    const meta = parseJ(ev.meta, {});
    for (const o of occurrences({ date: ev.start_date, endDate: ev.end_date, rrule: parseJ(ev.rrule, null), exdates: parseJ(ev.exdates, []) }, from, to)) {
      if (ev.kind === 'shift') { if (!meta.isOff && o.date >= from) shiftDays++; continue; }
      items.push({ d: o.date < from ? from : o.date, t: ev.all_day ? '' : ev.start_time || '', title: ev.title });
    }
  }
  if (!items.length && !shiftDays) return false; // 何もない週は送らない
  if (!(await once(env, `dg:${u.id}:${from}`, now))) return false;
  items.sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t));
  const head = [items.length && `予定${items.length}件`, shiftDays && `シフト${shiftDays}日`].filter(Boolean).join('・');
  const body = items.length ? items.slice(0, 3).map((i) => `${fmtShort(i.d)}${i.t ? ' ' + i.t : ''} ${i.title}`).join('\n') + (items.length > 3 ? `\nほか${items.length - 3}件` : '') : 'シフトだけの週です';
  await sendToUser(env, u.id, { title: `来週（${fmtShort(from)}〜）：${head}`, body, url: `/?d=${from}`, tag: 'dg-' + u.id });
  return true;
}

// 雨や雪の朝
const SNOW = [71, 73, 75, 77, 85, 86];
const RAIN = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99];
async function weatherAlert(env, u, prefs, now) {
  const loc = prefs.wxNotify;
  if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) return false;
  const { date, min } = jstParts(now);
  const h = WX_HOURS.includes(prefs.wxHour) ? prefs.wxHour : 7;
  if (min < h * 60 || min >= h * 60 + 120) return false;
  if (await env.DB.prepare('SELECT 1 FROM notif_log WHERE key = ?').bind(`wxn:${u.id}:${date}`).first()) return false;
  let fc;
  try { fc = await getForecast(env, { lat: Math.round(loc.lat * 10) / 10, lon: Math.round(loc.lon * 10) / 10 }); } catch { return false; }
  // 取得できなかった・古い予報のときは送らない（古い予報を今日の予報のように知らせない）
  if (!fc || fc.stale || now - fc.fetchedAt > 3 * 3600000) return false;
  const today = (fc.daily || []).find((x) => x.d === date);
  if (!today) return false;
  const snow = SNOW.includes(today.code);
  const rain = !snow && ((today.pop != null && today.pop >= 50) || (today.pop == null && RAIN.includes(today.code)));
  if (!snow && !rain) return false;
  // 雨・雪が始まりそうな時刻（今日の6時以降で、降水確率50%以上になる最初の時刻）
  let from = '';
  const H = fc.hourly || {};
  if (H.start && H.start.slice(0, 10) === date) {
    for (let i = 6; i < 24; i++) if ((H.pop[i] ?? 0) >= 50 || SNOW.includes(H.code[i])) { from = `${i}時ごろから`; break; }
  }
  if (!(await once(env, `wxn:${u.id}:${date}`, now))) return false;
  const at = jstParts(fc.fetchedAt).min;
  const what = snow ? '雪' : '雨';
  const body = [
    `${String(loc.name || '設定した地域').slice(0, 30)}${from ? '・' + from : ''}`,
    `最高${today.max}℃／最低${today.min}℃${today.pop != null ? `・降水確率${today.pop}%` : ''}`,
    `${pad(Math.floor(at / 60))}:${pad(at % 60)}時点の予報`,
  ].join('\n');
  await sendToUser(env, u.id, { title: `今日は${what}の予報です`, body, url: `/?d=${date}`, tag: 'wxn-' + u.id });
  return true;
}

export async function runScheduledNotices(env, now = Date.now()) {
  const users = (await env.DB.prepare('SELECT id, settings FROM users WHERE id IN (SELECT DISTINCT user_id FROM push_subs)').all()).results;
  let sent = 0;
  for (const u of users) {
    const prefs = parseJ(u.settings, {})?.prefs || {};
    const t = prefs.notifyTypes || {};
    try {
      if (t.remind === true && (await shiftRemind(env, u, prefs, now))) sent++;
      if (t.digest === true && (await weekDigest(env, u, now))) sent++;
      if (t.weather === true && (await weatherAlert(env, u, prefs, now))) sent++;
    } catch (e) { console.log('scheduled notice error', e && e.message); }
  }
  return sent;
}
