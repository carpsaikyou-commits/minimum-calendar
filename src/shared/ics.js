// iCalendar (.ics) の読み込み・書き出し（フロントエンドとサーバーで共用）
import { addDays, isDate, pad } from './dates.js';

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const unesc = (s) => String(s || '').replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');

function fold(line) {
  // 75オクテットで折り返す（UTF-8の途中で切らないよう文字単位で）
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > 73) { out.push(cur); cur = ' ' + ch; bytes = 1 + b; } else { cur += ch; bytes += b; }
  }
  out.push(cur);
  return out.join('\r\n');
}

const W2 = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function rruleText(r) {
  if (!r) return null;
  const p = [`FREQ=${r.freq.toUpperCase()}`];
  if (r.interval > 1) p.push(`INTERVAL=${r.interval}`);
  if (r.byweekday && r.byweekday.length) p.push(`BYDAY=${r.byweekday.map((x) => W2[x]).join(',')}`);
  if (r.until) p.push(`UNTIL=${r.until.replace(/-/g, '')}T235959Z`);
  if (r.count) p.push(`COUNT=${r.count}`);
  return p.join(';');
}

export function buildIcs(events, name = 'ミニマムカレンダー', host = 'calendar.rikutotakemoto.com') {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Minimum Calendar//JA', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + esc(name), 'X-WR-TIMEZONE:Asia/Tokyo', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Tokyo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:JST', 'END:STANDARD', 'END:VTIMEZONE'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  for (const e of events) {
    L.push('BEGIN:VEVENT', 'UID:' + e.id + '@' + host, 'DTSTAMP:' + stamp);
    if (e.allDay) {
      L.push('DTSTART;VALUE=DATE:' + e.date.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + addDays(e.endDate || e.date, 1).replace(/-/g, ''));
    } else {
      L.push('DTSTART;TZID=Asia/Tokyo:' + e.date.replace(/-/g, '') + 'T' + e.start.replace(':', '') + '00');
      L.push('DTEND;TZID=Asia/Tokyo:' + (e.endDate || e.date).replace(/-/g, '') + 'T' + e.end.replace(':', '') + '00');
    }
    L.push('SUMMARY:' + esc(e.title));
    if (e.rrule) L.push('RRULE:' + rruleText(e.rrule));
    if (e.exdates && e.exdates.length) {
      L.push(e.allDay ? 'EXDATE;VALUE=DATE:' + e.exdates.map((d) => d.replace(/-/g, '')).join(',')
        : 'EXDATE;TZID=Asia/Tokyo:' + e.exdates.map((d) => d.replace(/-/g, '') + 'T' + e.start.replace(':', '') + '00').join(','));
    }
    if (e.loc) L.push('LOCATION:' + esc(e.loc));
    if (e.memo) L.push('DESCRIPTION:' + esc(e.memo));
    if (e.busy) L.push('CLASS:PRIVATE', 'TRANSP:OPAQUE');
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

function parseDt(prop) {
  // prop: { params, value }
  const v = prop.value.trim();
  const isDateOnly = /VALUE=DATE(?!-)/i.test(prop.params) || /^\d{8}$/.test(v);
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if (!m) return null;
  let [, y, mo, d, hh, mm, , z] = m;
  if (isDateOnly || hh == null) return { date: `${y}-${mo}-${d}`, time: null };
  if (z) {
    // UTC → 日本時間
    const t = new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mm) + 9 * 3600000);
    return { date: `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`, time: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` };
  }
  return { date: `${y}-${mo}-${d}`, time: `${hh}:${mm}` };
}

function parseRrule(s) {
  const o = {};
  for (const kv of s.split(';')) {
    const [k, v] = kv.split('=');
    if (k && v) o[k.toUpperCase()] = v;
  }
  const freq = (o.FREQ || '').toLowerCase();
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(freq)) return null;
  const r = { freq, interval: Math.max(1, parseInt(o.INTERVAL || '1', 10)) };
  if (o.BYDAY && freq === 'weekly') r.byweekday = o.BYDAY.split(',').map((x) => W2.indexOf(x.slice(-2))).filter((x) => x >= 0);
  if (o.UNTIL) { const u = o.UNTIL.match(/^(\d{4})(\d{2})(\d{2})/); if (u) r.until = `${u[1]}-${u[2]}-${u[3]}`; }
  if (o.COUNT) r.count = parseInt(o.COUNT, 10);
  if (o.BYDAY && freq === 'monthly') return null; // 「第2火曜」などは非対応
  return r;
}

// .ics → [{uid, title, date, endDate, start, end, allDay, loc, memo, rrule, exdates, recurrenceId}]
export function parseIcs(text, limit = 3000) {
  const unfolded = String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const out = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { props: {} }; continue; }
    if (line === 'END:VEVENT') {
      if (cur) out.push(cur);
      cur = null;
      if (out.length >= limit) break;
      continue;
    }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const head = line.slice(0, i);
    const value = line.slice(i + 1);
    const [name, ...params] = head.split(';');
    const key = name.toUpperCase();
    if (key === 'EXDATE') { (cur.props.EXDATE = cur.props.EXDATE || []).push({ params: params.join(';'), value }); continue; }
    if (!cur.props[key]) cur.props[key] = { params: params.join(';'), value };
  }
  const events = [];
  for (const c of out) {
    const p = c.props;
    if (!p.DTSTART) continue;
    if (p.STATUS && /CANCELLED/i.test(p.STATUS.value)) continue;
    const s = parseDt(p.DTSTART);
    if (!s || !isDate(s.date)) continue;
    let e = p.DTEND ? parseDt(p.DTEND) : null;
    const allDay = !s.time;
    let endDate = s.date, start = '', end = '';
    if (allDay) {
      endDate = e && e.date > s.date ? addDays(e.date, -1) : s.date;
    } else {
      start = s.time;
      if (e && e.time) { endDate = e.date; end = e.time; } else { end = s.time; }
      if (endDate === s.date && end <= start) {
        const h = Math.min(23, Number(start.slice(0, 2)) + 1);
        end = h === 23 && start >= '23:00' ? '23:59' : `${pad(h)}:${start.slice(3)}`;
      }
    }
    const ex = [];
    for (const x of p.EXDATE || []) for (const v of x.value.split(',')) { const d = parseDt({ params: x.params, value: v }); if (d) ex.push(d.date); }
    events.push({
      uid: p.UID ? p.UID.value.slice(0, 200) : null,
      recurrenceId: p['RECURRENCE-ID'] ? parseDt(p['RECURRENCE-ID'])?.date : null,
      title: unesc(p.SUMMARY ? p.SUMMARY.value : '').slice(0, 200) || '（無題）',
      date: s.date, endDate, start, end, allDay,
      loc: unesc(p.LOCATION ? p.LOCATION.value : '').slice(0, 300),
      memo: unesc(p.DESCRIPTION ? p.DESCRIPTION.value : '').slice(0, 2000),
      rrule: p.RRULE ? parseRrule(p.RRULE.value) : null,
      exdates: ex,
    });
  }
  // 繰り返しの一部変更（RECURRENCE-ID）は、元の繰り返しから除外して単発として扱う
  const byUid = new Map();
  for (const e of events) if (e.rrule && e.uid) byUid.set(e.uid, e);
  for (const e of events) if (e.recurrenceId && e.uid && byUid.has(e.uid)) byUid.get(e.uid).exdates.push(e.recurrenceId);
  return events;
}
