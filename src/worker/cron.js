// 定期実行：通知の送信（5分ごと）、外部カレンダーの取り込み（それぞれ約15分ごと）、Google連携（30分ごと）
import { parseJ } from './util.js';
import { nowJST, addDays, toMin, jstToMs, fmtMDW, diffDays } from '../shared/dates.js';
import { occurrences } from '../shared/recur.js';
import { sendToUser } from './push.js';
import { syncAllSubs, googleSyncAll } from './external.js';
import { ensureSchema } from './schema.js';
import { eGet, ePut, pruneEphemeral } from './eph.js';
import { flushShiftChanges, runScheduledNotices } from './notices.js';

function notifText(ev, occ, m) {
  if (ev.kind === 'anniv') {
    const meta = parseJ(ev.meta, {});
    const days = Math.round(m / 1440);
    let title = ev.title;
    if (meta.baseYear) {
      const n = Number(occ.date.slice(0, 4)) - meta.baseYear;
      if (n > 0) title += meta.annivType === 'birthday' ? `（${n}歳）` : `（${n}周年）`;
    }
    return { title: days > 0 ? `${title}まで、あと${days}日` : `今日は${title}`, body: fmtMDW(occ.date) };
  }
  const time = ev.all_day ? '終日' : `${ev.start_time}〜${ev.end_time}`;
  let lead = '';
  if (!ev.all_day) {
    if (m === 0) lead = 'まもなく開始';
    else if (m < 60) lead = `${m}分後`;
    else if (m < 1440) lead = `${Math.round(m / 60)}時間後`;
    else lead = '明日';
  } else {
    const d = Math.round((m + 540) / 1440);
    lead = d <= 0 ? '今日' : d === 1 ? '明日' : `${d}日後`;
  }
  return { title: ev.title, body: `${lead}・${fmtMDW(occ.date)} ${time}${ev.location ? '・' + ev.location : ''}` };
}

export async function runNotifications(env) {
  const now = Date.now();
  // 前回の実行時刻は D1 に置く（5分ごとに KV へ書くと、無料枠の書き込み回数を使い切ってしまうため）
  const last = Number(((await eGet(env, 'cron:notify:last')) || {}).v) || now - 5 * 60000;
  const windowStart = Math.max(last, now - 30 * 60000);
  await ePut(env, 'cron:notify:last', String(now));
  const users = (await env.DB.prepare('SELECT DISTINCT user_id FROM push_subs').all()).results.map((r) => r.user_id);
  if (!users.length) return 0;
  const today = nowJST().date;
  const rows = (await env.DB.prepare(
    `SELECT * FROM events WHERE owner_id IN (SELECT value FROM json_each(?1)) AND deleted_at IS NULL AND notify IS NOT NULL AND notify != '[]'
     AND start_date <= ?3 AND (end_date >= ?2 OR rrule IS NOT NULL)`
  ).bind(JSON.stringify(users), addDays(today, -1), addDays(today, 31)).all()).results;
  let sent = 0;
  for (const ev of rows) {
    const notify = parseJ(ev.notify, []);
    const occs = occurrences({ date: ev.start_date, endDate: ev.end_date, rrule: parseJ(ev.rrule, null), exdates: parseJ(ev.exdates, []) }, addDays(today, -1), addDays(today, 30));
    for (const occ of occs) {
      for (const m of notify) {
        const startMin = ev.all_day ? 0 : toMin(ev.start_time);
        const fireAt = jstToMs(occ.date, startMin) - m * 60000;
        if (fireAt <= windowStart || fireAt > now) continue;
        const key = `${ev.id}|${occ.date}|${m}`;
        const done = await env.DB.prepare('SELECT 1 FROM notif_log WHERE key = ?').bind(key).first();
        if (done) continue;
        await env.DB.prepare('INSERT OR IGNORE INTO notif_log (key, sent_at) VALUES (?, ?)').bind(key, now).run();
        const t = notifText(ev, occ, m);
        await sendToUser(env, ev.owner_id, { ...t, url: `/?d=${occ.date}&e=${ev.id}`, tag: key });
        sent++;
        if (sent > 300) return sent;
      }
    }
  }
  if (Math.random() < 0.05) await env.DB.prepare('DELETE FROM notif_log WHERE sent_at < ?').bind(now - 40 * 86400000).run();
  void diffDays;
  return sent;
}

export async function runCron(env, event) {
  await ensureSchema(env);
  try { await runNotifications(env); } catch (e) { console.log('notify error', e && e.message); }
  const at = event && event.scheduledTime ? event.scheduledTime : Date.now();
  try { await flushShiftChanges(env, Math.max(at, Date.now())); } catch (e) { console.log('shift notice error', e && e.message); }
  try { await runScheduledNotices(env, at); } catch (e) { console.log('scheduled notice error', e && e.message); }
  const minute = new Date(at).getUTCMinutes();
  try { await syncAllSubs(env); } catch (e) { console.log('ics error', e && e.message); }
  if (minute % 30 < 5) {
    try { await googleSyncAll(env); } catch (e) { console.log('google error', e && e.message); }
  }
  if (minute < 5) {
    try { await pruneEphemeral(env); } catch (e) { console.log('prune error', e && e.message); }
  }
}
