// iCalendar (.ics) の読み込み・書き出し（フロントエンドとサーバーで共用）
import { addDays, pad, nowJST } from './dates.js';
import { occurrences } from './recur.js';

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


// ==================== 読み込み ====================
// ほかのカレンダー（Google・Apple・Outlook など）の .ics を、日本時間の予定に正確に置き換える。
// ・地域（TZID）ごとの時差と夏時間を反映する（Asia/Tokyo 以外の地域・Windows の地域名・VTIMEZONE の定義にも対応）
// ・繰り返し（RRULE）は元の地域の時刻で数えてから日本時間に直す。「第2火曜」「月末」「毎年11月の第4木曜」なども正しく数える
// ・このアプリの繰り返し（毎日・毎週・毎月・毎年）でそのまま表せるものは1件の繰り返し予定のまま、
//   表せないもの（夏時間で時刻が変わる・第n曜日など）は、期間内の1回ずつの予定に分けて取り込む
// ・繰り返しの一部変更（RECURRENCE-ID）・取り消し（STATUS:CANCELLED / EXDATE）も反映する
const DAY = 86400000;
const JST = 540; // 日本時間の時差（分）
const MAX_SCAN = 40000; // 1つの繰り返しで調べる日数の上限（無限ループ防止）
const MAX_OCC = 800; // 1つの繰り返しから作る予定の上限

// 1行を「名前・パラメータ・値」に分ける。"…" の中の ; と : は区切りとして扱わない
function splitLine(line) {
  let colon = -1;
  let head;
  if (line.indexOf('"') < 0) {
    colon = line.indexOf(':');
    if (colon < 0) return null;
    head = line.slice(0, colon).split(';');
  } else {
    let q = false;
    head = [];
    let cur = '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { q = !q; cur += c; } else if (!q && c === ';') { head.push(cur); cur = ''; } else if (!q && c === ':') { colon = i; break; } else cur += c;
    }
    if (colon < 0) return null;
    head.push(cur);
  }
  const name = head[0].trim().toUpperCase();
  const params = {};
  for (let i = 1; i < head.length; i++) {
    const k = head[i].indexOf('=');
    if (k > 0) params[head[i].slice(0, k).trim().toUpperCase()] = head[i].slice(k + 1).trim().replace(/^"|"$/g, '');
  }
  return { name, params, value: line.slice(colon + 1) };
}

const MULTI = new Set(['EXDATE', 'RDATE']);
// BEGIN〜END の入れ子をそのまま木にする（VALARM の中の DESCRIPTION などが予定のメモに混ざらないように）
// skip(lines, i, j)：VEVENT（i〜j 行目）を読まずに飛ばすか。期間外の1回だけの予定を、細かく読む前に除く（大きなカレンダーを速く読むため）
function parseTree(text, limit, skip) {
  const root = { name: '', props: {}, multi: {}, children: [] };
  const stack = [root];
  let events = 0;
  const lines = String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const c0 = line.charCodeAt(0) | 32;
    if (c0 === 98 && /^BEGIN:/i.test(line)) { // b
      const name = line.slice(6).trim().toUpperCase();
      if (name === 'VEVENT' && skip) {
        let j = i + 1;
        while (j < lines.length && !/^END:VEVENT/i.test(lines[j])) j++;
        if (skip(lines, i, j)) { i = j; continue; }
      }
      const c = { name, props: {}, multi: {}, children: [] };
      stack[stack.length - 1].children.push(c);
      stack.push(c);
      continue;
    }
    if (c0 === 101 && /^END:/i.test(line)) { // e
      const n = line.slice(4).trim().toUpperCase();
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].name === n) { stack.length = k; break; }
      if (n === 'VEVENT' && ++events >= limit) break;
      continue;
    }
    const p = splitLine(line);
    if (!p) continue;
    const top = stack[stack.length - 1];
    if (MULTI.has(p.name)) (top.multi[p.name] = top.multi[p.name] || []).push(p);
    else if (!top.props[p.name]) top.props[p.name] = p;
  }
  return root;
}

// ---------- 日時 ----------
// 日付の計算は整数だけで行う（Date を作らない。大きなカレンダーでも速く読めるように）
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const dim = (y, m) => (m === 2 && leap(y) ? 29 : MDAYS[m - 1]); // m: 1-12
function civil(n) { // 1970-01-01 からの日数 → [年, 月(1-12), 日]
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}
function daysFrom(y, m, d) { // [年, 月(1-12), 日] → 1970-01-01 からの日数
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
const dayStr = (n) => { const [y, m, d] = civil(n); return `${y}-${pad(m)}-${pad(d)}`; };
const dayNum = (s) => daysFrom(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10));
const dowN = (n) => ((n % 7) + 11) % 7; // 1970-01-01 は木曜（4）
const compact = (n) => dayStr(n).replace(/-/g, '');

// 値 → { dateOnly, day } または { wall（その地域の壁時計の時刻を UTC とみなした ms）, utc, tzid }
function readDt(params, value) {
  const m = String(value || '').trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/i);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > dim(y, mo)) return null;
  if (m[4] == null || /^DATE$/i.test(params.VALUE || '')) return { dateOnly: true, day: Date.UTC(y, mo - 1, d) / DAY };
  const hh = +m[4], mm = +m[5];
  if (hh > 24 || mm > 59) return null;
  return { dateOnly: false, wall: Date.UTC(y, mo - 1, d, hh, mm, +(m[6] || 0)), utc: !!m[7], tzid: m[7] ? null : (params.TZID || null) };
}
const dtList = (props) => {
  const out = [];
  for (const p of props || []) {
    if (/^PERIOD$/i.test(p.params.VALUE || '')) continue;
    for (const v of p.value.split(',')) { const d = readDt(p.params, v); if (d) out.push(d); }
  }
  return out;
};

function readDuration(v) {
  const m = String(v || '').trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  return { days: sign * ((+m[2] || 0) * 7 + (+m[3] || 0)), ms: sign * (((+m[4] || 0) * 60 + (+m[5] || 0)) * 60 + (+m[6] || 0)) * 1000 };
}

// ---------- 地域（タイムゾーン） ----------
// Outlook などが使う Windows の地域名 → IANA の地域名（よく使われるもの）
const WIN_TZ = {
  'tokyo standard time': 'Asia/Tokyo', 'korea standard time': 'Asia/Seoul', 'china standard time': 'Asia/Shanghai', 'taipei standard time': 'Asia/Taipei',
  'singapore standard time': 'Asia/Singapore', 'se asia standard time': 'Asia/Bangkok', 'india standard time': 'Asia/Kolkata', 'arabian standard time': 'Asia/Dubai',
  'utc': 'UTC', 'gmt standard time': 'Europe/London', 'greenwich standard time': 'Atlantic/Reykjavik', 'w. europe standard time': 'Europe/Berlin',
  'romance standard time': 'Europe/Paris', 'central europe standard time': 'Europe/Budapest', 'central european standard time': 'Europe/Warsaw',
  'e. europe standard time': 'Europe/Chisinau', 'fle standard time': 'Europe/Kiev', 'gtb standard time': 'Europe/Bucharest', 'russian standard time': 'Europe/Moscow',
  'eastern standard time': 'America/New_York', 'central standard time': 'America/Chicago', 'mountain standard time': 'America/Denver',
  'us mountain standard time': 'America/Phoenix', 'pacific standard time': 'America/Los_Angeles', 'alaskan standard time': 'America/Anchorage',
  'hawaiian standard time': 'Pacific/Honolulu', 'atlantic standard time': 'America/Halifax', 'sa pacific standard time': 'America/Bogota',
  'e. south america standard time': 'America/Sao_Paulo', 'aus eastern standard time': 'Australia/Sydney', 'e. australia standard time': 'Australia/Brisbane',
  'w. australia standard time': 'Australia/Perth', 'cen. australia standard time': 'Australia/Adelaide', 'new zealand standard time': 'Pacific/Auckland',
  'west pacific standard time': 'Pacific/Port_Moresby', 'hong kong standard time': 'Asia/Hong_Kong', 'philippines standard time': 'Asia/Manila',
};
const FIXED = { 'asia/tokyo': JST, japan: JST, 'etc/gmt-9': JST, utc: 0, 'etc/utc': 0, gmt: 0, 'etc/gmt': 0, z: 0, zulu: 0, 'etc/zulu': 0, universal: 0, 'etc/universal': 0, 'etc/gmt0': 0, 'etc/gmt+0': 0, 'etc/gmt-0': 0, gmt0: 0 };

const fmts = new Map();
function zoneFmt(tz) {
  if (fmts.has(tz)) return fmts.get(tz);
  let f = null;
  try {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    f.formatToParts(0);
  } catch { f = null; }
  fmts.set(tz, f);
  return f;
}
function intlOffset(f, ms) {
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  const t = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute, +o.second);
  return Math.round((t - Math.floor(ms / 1000) * 1000) / 60000);
}
const fixedZone = (off) => ({ fixed: true, offset: off, off: () => off });
function intlZone(tz, win) {
  const f = zoneFmt(tz);
  // 取り込む期間のあいだ時差が変わらない地域（夏時間がない地域）は、固定の時差として扱う
  const a = intlOffset(f, win[0]);
  let same = true;
  for (let t = win[0] + 14 * DAY; t < win[1] && same; t += 14 * DAY) same = intlOffset(f, t) === a;
  if (same && intlOffset(f, win[1]) === a) return fixedZone(a);
  const memo = new Map();
  return { fixed: false, off(ms) { const k = Math.floor(ms / 900000); let v = memo.get(k); if (v == null) { v = intlOffset(f, ms); memo.set(k, v); } return v; } };
}
function parseOffset(v) {
  const m = String(v || '').trim().match(/^([+-])(\d{2})(\d{2})(\d{2})?$/);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : null;
}
function nthWeekday(y, m, n, wd) { // m: 1-12。n: 1〜5 または -1〜-5
  const last = dim(y, m);
  if (n > 0) { const first = 1 + ((wd - dowN(Date.UTC(y, m - 1, 1) / DAY) + 7) % 7); const d = first + (n - 1) * 7; return d <= last ? d : null; }
  const lastWd = last - ((dowN(Date.UTC(y, m - 1, last) / DAY) - wd + 7) % 7); const d = lastWd + (n + 1) * 7; return d >= 1 ? d : null;
}
// VTIMEZONE の定義（標準時・夏時間の切り替え規則）から時差を求める。Intl が知らない地域名のときに使う
function vtzZone(comp) {
  const obs = [];
  for (const c of comp.children) {
    if (c.name !== 'STANDARD' && c.name !== 'DAYLIGHT') continue;
    const to = parseOffset(c.props.TZOFFSETTO && c.props.TZOFFSETTO.value);
    const from = parseOffset(c.props.TZOFFSETFROM && c.props.TZOFFSETFROM.value);
    const ds = c.props.DTSTART && readDt({}, c.props.DTSTART.value);
    if (to == null || !ds || ds.dateOnly) continue;
    obs.push({ to, from: from == null ? to : from, ds, rule: c.props.RRULE ? readRule(c.props.RRULE.value) : null, rdates: dtList(c.multi.RDATE) });
  }
  if (!obs.length) return null;
  if (obs.every((o) => o.to === obs[0].to)) return fixedZone(obs[0].to);
  const cache = new Map();
  const onsets = (y) => {
    if (cache.has(y)) return cache.get(y);
    const out = [];
    for (const o of obs) {
      const s = new Date(o.ds.wall);
      const tod = o.ds.wall - Math.floor(o.ds.wall / DAY) * DAY;
      const add = (wall) => { if (wall >= o.ds.wall && (!o.rule || !o.rule.until || o.rule.until.dateOnly || wall - o.from * 60000 <= o.rule.until.wall)) out.push({ t: wall - o.from * 60000, to: o.to }); };
      if (o.rule && o.rule.freq === 'YEARLY') {
        for (const m of o.rule.bymonth || [s.getUTCMonth() + 1]) {
          let d = null;
          const bd = o.rule.byday && o.rule.byday[0];
          if (bd && o.rule.bymonthday) d = o.rule.bymonthday.find((x) => x > 0 && x <= dim(y, m) && dowN(Date.UTC(y, m - 1, x) / DAY) === bd.wd) || null;
          else if (bd) d = nthWeekday(y, m, bd.n || 1, bd.wd);
          else d = (o.rule.bymonthday && o.rule.bymonthday[0]) || s.getUTCDate();
          if (d && d <= dim(y, m)) add(Date.UTC(y, m - 1, d) + tod);
        }
      } else if (s.getUTCFullYear() === y) add(o.ds.wall);
      for (const r of o.rdates) if (!r.dateOnly && new Date(r.wall).getUTCFullYear() === y) add(r.wall);
    }
    cache.set(y, out);
    return out;
  };
  const first = obs.slice().sort((a, b) => a.ds.wall - b.ds.wall)[0];
  return {
    fixed: false,
    off(ms) {
      const y = new Date(ms).getUTCFullYear();
      let best = null;
      for (const yy of [y - 1, y]) for (const e of onsets(yy)) if (e.t <= ms && (!best || e.t > best.t)) best = e;
      return best ? best.to : first.from;
    },
  };
}
function resolveZone(tzid, ctx) {
  const key = String(tzid).trim().replace(/^"+|"+$/g, '');
  if (ctx.zones.has(key)) return ctx.zones.get(key);
  const byName = (n) => {
    if (!n) return null;
    const fx = FIXED[n.toLowerCase()];
    if (fx != null) return fixedZone(fx);
    return zoneFmt(n) ? intlZone(n, ctx.win) : null;
  };
  let z = byName(key)
    || byName((key.match(/([A-Za-z]+\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?)$/) || [])[1])
    || byName(WIN_TZ[key.toLowerCase()]);
  if (!z && ctx.vtz.has(key)) z = vtzZone(ctx.vtz.get(key));
  if (!z) { const m = key.match(/(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i); if (m) z = fixedZone((m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0))); }
  if (!z && /tokyo|osaka|sapporo|japan/i.test(key)) z = fixedZone(JST);
  if (!z) { z = fixedZone(JST); ctx.unknownTz.add(key.slice(0, 60)); } // 分からない地域は日本時間として扱う
  ctx.zones.set(key, z);
  return z;
}
const UTC_ZONE = fixedZone(0);
const zoneOf = (dt, ctx) => (dt.utc ? UTC_ZONE : dt.tzid ? resolveZone(dt.tzid, ctx) : ctx.floating);
// 壁時計の時刻 → 実際の時刻（UTC ms）。夏時間の切り替えで存在しない時刻は、切り替え前の時差で読む（RFC 5545）
function wallToUtc(z, w) {
  if (z.fixed) return w - z.offset * 60000;
  const o1 = z.off(w);
  let t = w - o1 * 60000;
  const o2 = z.off(t);
  if (o2 !== o1) { const t2 = w - o2 * 60000; if (z.off(t2) === o2) t = t2; }
  return t;
}
const utcToWall = (z, t) => t + z.off(t) * 60000;
function jstOf(ms) {
  const x = ms + JST * 60000;
  const day = Math.floor(x / DAY);
  const min = Math.floor((x - day * DAY) / 60000);
  return { date: dayStr(day), time: `${pad(Math.floor(min / 60))}:${pad(min % 60)}` };
}
// 開始・終了（UTC ms）→ このアプリの形（日本時間）
function timedRec(s, e) {
  const a = jstOf(s);
  const b = jstOf(Math.max(e, s));
  let endDate = b.date, end = b.time;
  if (endDate > a.date && end === '00:00') { endDate = addDays(endDate, -1); end = '23:59'; } // 24時ちょうどに終わる予定は、前日の23:59まで
  if (endDate === a.date && end <= a.time) { // 終了時刻がない・0分の予定は1時間として表示（これまでと同じ）
    const h = Math.min(23, Number(a.time.slice(0, 2)) + 1);
    end = h === 23 && a.time >= '23:00' ? '23:59' : `${pad(h)}:${a.time.slice(3)}`;
  }
  return { date: a.date, endDate, start: a.time, end, allDay: false };
}
const spanOf = (r) => dayNum(r.endDate) - dayNum(r.date);

// ---------- 繰り返し（RRULE） ----------
const W2R = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function readRule(s) {
  const o = {};
  for (const kv of String(s).split(';')) { const i = kv.indexOf('='); if (i > 0) o[kv.slice(0, i).trim().toUpperCase()] = kv.slice(i + 1).trim().toUpperCase(); }
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(o.FREQ)) return null;
  const list = (v, max, neg = true) => {
    if (!v) return null;
    const a = v.split(',').map((x) => parseInt(x, 10)).filter((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) <= max && (neg || n > 0));
    return a.length ? a : null;
  };
  const r = {
    freq: o.FREQ,
    interval: Math.min(Math.max(parseInt(o.INTERVAL || '1', 10) || 1, 1), 1000),
    count: o.COUNT ? parseInt(o.COUNT, 10) || null : null,
    until: o.UNTIL ? readDt({}, o.UNTIL) : null,
    bymonth: list(o.BYMONTH, 12, false), bymonthday: list(o.BYMONTHDAY, 31), byyearday: list(o.BYYEARDAY, 366), byweekno: list(o.BYWEEKNO, 53), bysetpos: list(o.BYSETPOS, 366),
    byday: null,
    wkst: o.WKST && W2R.includes(o.WKST) ? W2R.indexOf(o.WKST) : 1,
    other: !!(o.BYHOUR || o.BYMINUTE || o.BYSECOND),
  };
  if (o.BYDAY) {
    const a = [];
    for (const x of o.BYDAY.split(',')) { const m = x.trim().match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/); if (m) a.push({ n: m[1] ? parseInt(m[1], 10) : 0, wd: W2R.indexOf(m[2]) }); }
    if (a.length) r.byday = a;
  }
  return r;
}
function isoWeek(n) { // ISO 8601 の週番号と、その年の週の数
  const wd = (dowN(n) + 6) % 7; // 月曜=0
  const thu = n - wd + 3;
  const y = new Date(thu * DAY).getUTCFullYear();
  const jan4 = Date.UTC(y, 0, 4) / DAY;
  const w1 = jan4 - ((dowN(jan4) + 6) % 7);
  const dec28 = Date.UTC(y, 11, 28) / DAY;
  return { week: Math.floor((n - w1) / 7) + 1, weeks: Math.floor((dec28 - ((dowN(dec28) + 6) % 7) - w1) / 7) + 1 };
}
// 規則に合う日（その地域の日付の通し番号）を、古い順に返す。sDay: DTSTART の日。fromDay より前は（回数指定がなければ）飛ばす
function* ruleDays(r, sDay, fromDay, lastDay) {
  const [sy, sm, sd] = civil(sDay);
  let { bymonth, bymonthday, byday } = r;
  const { byyearday, byweekno } = r;
  if (!byweekno && !byyearday && !bymonthday && !byday) {
    if (r.freq === 'YEARLY') { bymonth = bymonth || [sm]; bymonthday = [sd]; }
    else if (r.freq === 'MONTHLY') bymonthday = [sd];
    else if (r.freq === 'WEEKLY') byday = [{ n: 0, wd: dowN(sDay) }];
  }
  const rel = r.freq === 'MONTHLY' || (r.freq === 'YEARLY' && bymonth && !byweekno) ? 'month' : r.freq === 'YEARLY' && !byweekno ? 'year' : null;
  const needYmd = !!(bymonth || bymonthday || byyearday || (byday && rel));
  const ok = (n) => {
    if (byweekno) { const w = isoWeek(n); if (!byweekno.some((x) => (x > 0 ? x : w.weeks + x + 1) === w.week)) return false; }
    if (!needYmd) { if (!byday) return true; const wd = dowN(n); return byday.some((b) => b.wd === wd); }
    const [y, m, d] = civil(n);
    if (bymonth && !bymonth.includes(m)) return false;
    const last = dim(y, m);
    if (bymonthday && !bymonthday.some((x) => (x > 0 ? x : last + x + 1) === d)) return false;
    const y0 = daysFrom(y, 1, 1);
    const yd = n - y0 + 1;
    const diy = leap(y) ? 366 : 365;
    if (byyearday && !byyearday.some((x) => (x > 0 ? x : diy + x + 1) === yd)) return false;
    if (byday) {
      const wd = dowN(n);
      return byday.some((b) => {
        if (b.wd !== wd) return false;
        if (!b.n || !rel) return true;
        if (rel === 'month') return b.n === Math.floor((d - 1) / 7) + 1 || b.n === -(Math.floor((last - d) / 7) + 1);
        return b.n === Math.floor((yd - 1) / 7) + 1 || b.n === -(Math.floor((diy - yd) / 7) + 1);
      });
    }
    return true;
  };
  const iv = r.interval;
  const ws0 = sDay - ((dowN(sDay) - r.wkst + 7) % 7);
  const mi0 = sy * 12 + sm - 1;
  let k = 0;
  if (fromDay > sDay) {
    const [fy, fm] = civil(fromDay);
    if (r.freq === 'DAILY') k = Math.floor((fromDay - sDay) / iv);
    else if (r.freq === 'WEEKLY') k = Math.floor((fromDay - ws0) / (7 * iv));
    else if (r.freq === 'MONTHLY') k = Math.floor((fy * 12 + fm - 1 - mi0) / iv);
    else k = Math.floor((fy - sy) / iv);
    k = Math.max(0, k - 1);
  }
  let scanned = 0;
  for (; ; k++) {
    let a, b; // この回の期間（日の通し番号）
    if (r.freq === 'DAILY') { a = b = sDay + k * iv; }
    else if (r.freq === 'WEEKLY') { a = ws0 + k * 7 * iv; b = a + 6; }
    else if (r.freq === 'MONTHLY') { const t = mi0 + k * iv; const y = Math.floor(t / 12), m = (t % 12) + 1; a = daysFrom(y, m, 1); b = a + dim(y, m) - 1; }
    else { const y = sy + k * iv; a = daysFrom(y, 1, 1); b = daysFrom(y, 12, 31); }
    if (a > lastDay) return;
    const set = [];
    if (r.freq === 'YEARLY' && bymonth) {
      const y = civil(a)[0];
      for (const m of [...bymonth].sort((x, z) => x - z)) { const m0 = daysFrom(y, m, 1); for (let n = m0; n < m0 + dim(y, m); n++) if (ok(n)) set.push(n); }
      scanned += 31 * bymonth.length;
    } else {
      for (let n = a; n <= b; n++) if (ok(n)) set.push(n);
      scanned += b - a + 1;
    }
    let pick = set;
    if (r.bysetpos) pick = [...new Set(r.bysetpos.map((p) => set[p > 0 ? p - 1 : set.length + p]).filter((x) => x != null))].sort((x, z) => x - z);
    for (const n of pick) { if (n > lastDay) return; if (n >= sDay) yield n; }
    if (scanned > MAX_SCAN) return;
  }
}

// このアプリの繰り返し（recur.js）でそのまま表せる形にできるか。できなければ null
function simpleRule(r, sDay, untilDate) {
  if (!r || r.other || r.bysetpos || r.byweekno || r.byyearday) return null;
  const s = new Date(sDay * DAY);
  if (r.bymonthday && !(r.bymonthday.length === 1 && r.bymonthday[0] === s.getUTCDate())) return null;
  if (r.bymonth && !(r.freq === 'YEARLY' && r.bymonth.length === 1 && r.bymonth[0] === s.getUTCMonth() + 1)) return null;
  if (r.freq === 'YEARLY' && r.bymonthday && !r.bymonth) return null;
  if (r.count && r.count > 999) return null;
  const out = { freq: r.freq.toLowerCase(), interval: r.interval };
  if (out.interval > 99) return null;
  if (r.byday) {
    if (r.byday.some((b) => b.n)) return null;
    const w = [...new Set(r.byday.map((b) => b.wd))].sort();
    if (!w.includes(dowN(sDay))) return null;
    if (r.freq === 'DAILY' && r.interval === 1) out.freq = 'weekly';
    else if (r.freq !== 'WEEKLY') return null;
    if (out.interval > 1 && w.length > 1 && r.wkst !== 0) return null; // 隔週の週の区切りが日曜でないと、数え方がずれる
    out.byweekday = w;
  }
  if (r.count) out.count = r.count;
  if (untilDate) out.until = untilDate;
  return out;
}

function text(p) { return unesc(p ? p.value : ''); }

// .icsファイルの読み込みで、同じ予定を見分けるための番号（これまでの「UIDの先頭80文字」と互換。分けた回は短くまとめる）
export function icsKey(it) {
  if (!it.uid) return null;
  if (!it.sub) return String(it.uid).slice(0, 80);
  const k = it.uid + '|' + it.sub;
  if (k.length <= 80) return k;
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < k.length; i++) { const c = k.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); }
  return k.slice(0, 60) + '#' + (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

// .ics → [{ uid, key, sub, title, date, endDate, start, end, allDay, loc, memo, rrule, exdates, recurrenceId }]
// opts: { today, from, to }（YYYY-MM-DD）。期間外の1回だけの予定は含めない。繰り返しは期間内を正しく数える
export function parseIcs(input, limit = 3000, opts = {}) {
  const today = opts.today || nowJST().date;
  const from = opts.from || addDays(today, -62);
  const to = opts.to || addDays(today, 400);
  const fromN = dayNum(from), toN = dayNum(to);
  // 繰り返しでない予定で、開始・終了がどちらも期間の外（前後2日の余裕つき）なら、細かく読まない
  const rawDay = (line) => { const m = line.match(/:(\d{4})(\d{2})(\d{2})/); return m ? daysFrom(+m[1], +m[2], +m[3]) : null; };
  const skip = (lines, i, j) => {
    let st = null, en = null, dur = false;
    for (let k = i + 1; k < j; k++) {
      const l = lines[k];
      const c = l.charCodeAt(0) | 32;
      if (c === 114 && /^(RRULE|RDATE|RECURRENCE-ID)[;:]/i.test(l)) return false; // r
      if (c === 100) { // d
        if (st == null && /^DTSTART[;:]/i.test(l)) st = rawDay(l);
        else if (en == null && /^DTEND[;:]/i.test(l)) en = rawDay(l);
        else if (/^DURATION[;:]/i.test(l)) dur = true;
      } else if (c === 98 && /^BEGIN:/i.test(l)) break; // b：VALARM などの中は見ない
    }
    if (st == null) return false;
    if (st > toN + 2) return true;
    if (st < fromN - 2) return dur && en == null ? false : (en == null || en < fromN - 2);
    return false;
  };
  const root = parseTree(input, limit, skip);
  const cals = root.children.filter((c) => c.name === 'VCALENDAR');
  const comps = cals.length ? cals.flatMap((c) => c.children) : root.children;
  const ctx = { zones: new Map(), vtz: new Map(), unknownTz: new Set(), win: [(fromN - 40) * DAY, (toN + 40) * DAY], floating: fixedZone(JST) };
  for (const c of comps) if (c.name === 'VTIMEZONE' && c.props.TZID) ctx.vtz.set(c.props.TZID.value.trim(), c);
  const calTz = cals.map((c) => c.props['X-WR-TIMEZONE']).find(Boolean);
  if (calTz && calTz.value.trim()) ctx.floating = resolveZone(calTz.value, ctx);

  const vevents = comps.filter((c) => c.name === 'VEVENT' && c.props.DTSTART);
  const groups = new Map();
  const singles = [];
  for (const c of vevents) {
    const uid = c.props.UID ? c.props.UID.value.trim().slice(0, 200) : '';
    if (!uid) { singles.push({ master: c, overrides: [] }); continue; }
    let g = groups.get(uid);
    if (!g) groups.set(uid, (g = { uid, master: null, extra: [], overrides: [] }));
    if (c.props['RECURRENCE-ID']) g.overrides.push(c);
    else if (!g.master) g.master = c;
    else g.extra.push(c);
  }
  const out = [];
  const base = (c) => ({
    title: text(c.props.SUMMARY).trim().slice(0, 200) || '（無題）',
    loc: text(c.props.LOCATION).slice(0, 300),
    memo: text(c.props.DESCRIPTION).slice(0, 2000),
  });
  const cancelled = (c) => c.props.STATUS && /CANCELLED/i.test(c.props.STATUS.value);
  const inWin = (r) => r.endDate >= from && r.date <= to;

  // 1件の VEVENT の開始〜終了を、指定した「その地域の開始時刻」について求める
  const timing = (c) => {
    const s = readDt(c.props.DTSTART.params, c.props.DTSTART.value);
    if (!s) return null;
    const e = c.props.DTEND ? readDt(c.props.DTEND.params, c.props.DTEND.value) : null;
    const dur = !e && c.props.DURATION ? readDuration(c.props.DURATION.value) : null;
    if (s.dateOnly) {
      let span = 0;
      if (e) span = (e.dateOnly ? e.day : Math.floor(e.wall / DAY)) - s.day - 1;
      else if (dur) span = dur.days + Math.ceil(dur.ms / DAY) - 1;
      span = Math.min(Math.max(span, 0), 366);
      return { allDay: true, sDay: s.day, span, at: (day) => ({ date: dayStr(day), endDate: dayStr(day + span), start: '', end: '', allDay: true }) };
    }
    const z = zoneOf(s, ctx);
    const sInst = wallToUtc(z, s.wall);
    let endAt;
    if (e && !e.dateOnly) {
      const ez = zoneOf(e, ctx);
      if (ez === z) { const dw = e.wall - s.wall; endAt = (w, t) => wallToUtc(z, w + dw); } // 同じ地域なら壁時計の長さを保つ
      else { const d = wallToUtc(ez, e.wall) - sInst; endAt = (w, t) => t + d; }
    } else if (e && e.dateOnly) { const dw = e.day * DAY - s.wall; endAt = (w) => wallToUtc(z, w + dw); }
    else if (dur) endAt = (w, t) => (dur.days ? wallToUtc(z, w + dur.days * DAY) : t) + dur.ms;
    else endAt = (w, t) => t;
    const sDay = Math.floor(s.wall / DAY);
    const tod = s.wall - sDay * DAY;
    return {
      allDay: false, z, sDay, tod, sInst,
      at: (day) => { const w = day * DAY + tod; const t = wallToUtc(z, w); return { ...timedRec(t, endAt(w, t)), inst: t }; },
    };
  };
  // EXDATE・RECURRENCE-ID → 元の地域での日付（このアプリの繰り返しは1日1回なので、日付で照合する）
  const localDays = (list, tm) => list.map((d) => (d.dateOnly ? d.day : tm.allDay ? Math.floor(d.wall / DAY) : Math.floor(utcToWall(tm.z, d.utc ? d.wall : wallToUtc(zoneOf(d, ctx), d.wall)) / DAY)));

  const emitSingle = (c, uid, sub, extra = {}) => {
    const tm = timing(c);
    if (!tm) return;
    const r = tm.at(tm.sDay);
    if (!inWin(r)) return;
    delete r.inst;
    out.push({ uid: uid || null, key: uid ? (sub ? uid + '|' + sub : uid) : null, sub, ...base(c), ...r, rrule: null, exdates: [], recurrenceId: null, ...extra });
  };

  const handle = (g) => {
    const c = g.master;
    const uid = g.uid || '';
    // 一部変更された回（取り消された回は除外だけ）
    const ovDays = [];
    for (const o of g.overrides) {
      const rid = readDt(o.props['RECURRENCE-ID'].params, o.props['RECURRENCE-ID'].value);
      if (!rid) continue;
      ovDays.push(rid);
      if (cancelled(o)) continue;
      const ridKey = rid.dateOnly ? compact(rid.day) : new Date(rid.wall).toISOString().replace(/[-:]|\.\d+/g, '').slice(0, 15) + (rid.utc ? 'Z' : '');
      const ridJst = rid.dateOnly ? dayStr(rid.day) : jstOf(rid.utc ? rid.wall : wallToUtc(zoneOf(rid, ctx), rid.wall)).date;
      emitSingle(o, uid, 'r:' + ridKey, { recurrenceId: ridJst });
    }
    if (!c || cancelled(c)) return;
    const tm = timing(c);
    if (!tm) return;
    const rule = c.props.RRULE ? readRule(c.props.RRULE.value) : null;
    const rdates = dtList(c.multi.RDATE);
    if (!rule && !rdates.length) { emitSingle(c, uid, ''); return; }
    const exDays = new Set([...localDays(dtList(c.multi.EXDATE), tm), ...localDays(ovDays, tm)]);
    // 終わりの日（UNTIL）：日付なら日付で、日時なら実際の時刻で比べる
    const until = rule && rule.until;
    const beforeUntil = (day, inst) => {
      if (!until) return true;
      if (until.dateOnly) return day <= until.day;
      if (tm.allDay) return day * DAY <= until.wall;
      return until.utc ? inst <= until.wall : day * DAY + tm.tod <= until.wall;
    };
    const lastDay = Math.min(toN + 2, until ? (until.dateOnly ? until.day : Math.floor(until.wall / DAY)) + 1 : Infinity);
    const occ = []; // 期間内の回（除外する前）
    let n = 0;
    const take = (day) => {
      const r = tm.at(day);
      if (!beforeUntil(day, r.inst)) return false;
      n++;
      if (inWin(r)) occ.push({ day, r });
      return true;
    };
    take(tm.sDay); // DTSTART は常に1回目
    if (rule) {
      const span = tm.allDay ? tm.span : 2;
      const fromDay = rule.count ? tm.sDay : fromN - span - 3;
      for (const day of ruleDays(rule, tm.sDay, fromDay, lastDay)) {
        if (day === tm.sDay) continue;
        if (rule.count && n >= rule.count) break;
        if (!take(day) && until) break;
        if (occ.length > MAX_OCC * 2) break;
      }
    }
    const extraDays = localDays(rdates.filter((d) => d.dateOnly === tm.allDay), tm).filter((d) => d !== tm.sDay && !occ.some((o) => o.day === d));
    for (const d of extraDays) { const r = tm.at(d); if (inWin(r)) occ.push({ day: d, r }); }

    // このアプリの繰り返しのまま保存できるか（期間内のすべての回が、同じ時刻・同じ日付で再現できるか確かめる）
    const first = tm.at(tm.sDay);
    let untilDate = null;
    if (until) {
      if (until.dateOnly) untilDate = dayStr(until.day);
      else if (tm.allDay) untilDate = dayStr(Math.floor(until.wall / DAY));
      else { const u = until.utc ? jstOf(until.wall) : jstOf(wallToUtc(tm.z, until.wall)); untilDate = u.time < first.start ? addDays(u.date, -1) : u.date; }
    }
    const simple = !extraDays.length && rule ? simpleRule(rule, tm.sDay, untilDate) : null;
    let useRule = false;
    if (simple && first.date === dayStr(tm.sDay)) {
      const fs = spanOf(first);
      const same = occ.every(({ day, r }) => r.start === first.start && r.end === first.end && r.date === dayStr(day) && (r.date === r.endDate ? fs === 0 : spanOf(r) === fs));
      if (same) {
        const want = occurrences({ date: first.date, endDate: first.endDate, rrule: simple, exdates: [] }, from, to).map((o) => o.date);
        const got = occ.map((o) => o.r.date).sort();
        useRule = want.length === got.length && want.every((d, i) => d === got[i]);
      }
    }
    if (useRule) {
      delete first.inst;
      const exdates = [...exDays].sort((a, b) => a - b).map(dayStr).slice(-500);
      out.push({ uid: uid || null, key: uid || null, sub: '', ...base(c), ...first, rrule: simple, exdates, recurrenceId: null });
      return;
    }
    // 1回ずつの予定に分ける（今日に近いものを優先）
    const todayN = dayNum(today);
    let list = occ.filter((o) => !exDays.has(o.day));
    if (list.length > MAX_OCC) list = list.sort((a, b) => Math.abs(a.day - todayN) - Math.abs(b.day - todayN)).slice(0, MAX_OCC);
    for (const { day, r } of list) {
      delete r.inst;
      const sub = 'o:' + compact(day);
      out.push({ uid: uid || null, key: uid ? uid + '|' + sub : null, sub, ...base(c), ...r, rrule: null, exdates: [], recurrenceId: null, series: true });
    }
  };
  for (const g of groups.values()) {
    handle(g);
    for (const x of g.extra) handle({ uid: g.uid, master: x, overrides: [] });
  }
  for (const s of singles) handle({ uid: '', master: s.master, overrides: [] });
  Object.defineProperty(out, 'unknownTz', { value: [...ctx.unknownTz], enumerable: false });
  return out;
}
