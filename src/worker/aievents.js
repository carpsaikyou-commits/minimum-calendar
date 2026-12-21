// 写真・文章・PDFから予定を読み取る（AI）
// ・読み取った内容は「候補」として返すだけで、保存は利用者が確認画面で決める
// ・書かれていない日付や時刻は推測で埋めない（null のまま返し、確認画面で入力してもらう）
// ・複数人の予定が並ぶ表では、本人の分と全員共通の分だけを返す（他の人の予定は登録しない）
// 画像・テキストはこのリクエストの処理中だけメモリ上で扱い、保存しない。
import { fail } from './util.js';
import { aiProvider, readWithClaude, readWithWorkersAi, normTime, z2h } from './ai.js';
import { isDate, addDays, diffDays, dow, parts, WD } from '../shared/dates.js';

const CATS = ['work', 'private', 'date', 'friends', 'family', 'travel', 'anniv', 'holiday', 'other'];
const FIELDS = ['title', 'date', 'end_date', 'start', 'end', 'year', 'location', 'repeat'];
const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
const WITH = ['none', 'couple', 'family', 'friends', 'work'];
// 画像の種類。カレンダーアプリの画面のスクリーンショットなら calendar_*
const VIEWS = ['calendar_month', 'calendar_week', 'calendar_day', 'calendar_list', 'other'];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['view', 'header_year', 'header_month', 'events', 'people', 'notes'],
  properties: {
    view: { type: 'string', enum: VIEWS },
    header_year: { type: ['integer', 'null'] },
    header_month: { type: ['integer', 'null'] },
    events: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'date', 'end_date', 'day', 'month', 'weekday', 'start', 'end', 'end_estimated', 'all_day', 'location', 'memo', 'url', 'person', 'category', 'repeat', 'with', 'unsure'],
        properties: {
          title: { type: 'string' },
          date: { type: ['string', 'null'] },
          day: { type: ['integer', 'null'] },
          month: { type: ['integer', 'null'] },
          weekday: { type: 'string', enum: ['', ...WD] },
          end_date: { type: ['string', 'null'] },
          start: { type: ['string', 'null'] },
          end: { type: ['string', 'null'] },
          end_estimated: { type: 'boolean' },
          all_day: { type: ['boolean', 'null'] },
          location: { type: ['string', 'null'] },
          memo: { type: ['string', 'null'] },
          url: { type: ['string', 'null'] },
          person: { type: 'string' },
          category: { type: 'string', enum: [...CATS, 'unknown'] },
          repeat: { type: 'string', enum: REPEATS },
          with: { type: 'string', enum: WITH },
          unsure: { type: 'array', items: { type: 'string', enum: FIELDS } },
        },
      },
    },
    people: { type: 'array', items: { type: 'string' } },
    notes: { type: 'string' },
  },
};

function instruction(today, nameHint) {
  return [
    'あなたは、写真・チラシ・案内文・メール・PDFなどから「カレンダーに登録する予定」を正確に書き出すアシスタントです。指定のJSON形式で返してください。',
    `今日は ${today}（${isDate(today) ? WD[dow(today)] + '曜日・' : ''}日本時間）です。「来週」は次の月曜日から始まる週です。`,
    '',
    'ルール：',
    '- events：書かれている予定を1件ずつ。title は短く分かりやすく（例：「歯医者」「〇〇小 運動会」）。',
    '- date / end_date：開始日・終了日を "YYYY-MM-DD"。1日だけの予定は end_date を date と同じに。',
    `- 年が書かれていない場合は、今日（${today}）以降でいちばん近い年にし、unsure に "year" を入れてください。`,
    '- 「明日」「来週の土曜」など、今日から決まる書き方は日付に直してかまいません。',
    '- 日付が書かれていない・読めない場合は date を null にしてください。推測で日付を作らないでください。',
    '- 「23日」のように月が書かれていない日付は、今日以降でいちばん近いその日にしてください（カレンダーの画面では、画面に表示されている年月の日にしてください）。',
    '- start："HH:MM"（24時間表記）。書かれていない開始時刻は null。開始時刻を推測で作らないでください。',
    '- end："HH:MM"。書かれていればその時刻で end_estimated は false。書かれていないときは、開始時刻があり、食事なら2時間・病院なら1時間のように一般的な長さが分かる予定に限って目安の時刻を入れ、end_estimated を true に。目安も立たなければ null（end_estimated は false）。',
    '- all_day：「終日」など一日中の予定だと書かれていれば true。給料日・締め切り・誕生日・休みのように、時刻のない性質の予定も true。時刻が書かれていれば false。どちらとも言えなければ null。',
    '- repeat：「毎週」「毎月25日」「毎年」「毎日」など、くりかえしが書かれていれば weekly / monthly / yearly / daily。そのとき date は今日以降で最初の日。書かれていなければ none。',
    '- with：だれと過ごす予定か。彼女・彼氏・恋人・パートナー・妻・夫=couple、母・父・子ども・家族・実家=family、友達・友人=friends、職場・同僚・上司・取引先=work。書かれていなければ none。',
    '- location：場所（なければ null）。url：申し込み先などのURL（なければ null）。memo：持ち物・集合場所・料金など、予定に役立つ補足を短く（なければ null）。',
    '- category：仕事=work、デート=date、友達=friends、家族=family、旅行=travel、記念日=anniv、休日=holiday、それ以外=private。分からなければ "unknown"。',
    '- unsure：読み取りに自信がない項目名（title / date / end_date / start / end / year / location / repeat）。',
    '- 複数の人の予定が並んだ表（勤務表・当番表・名簿など）の場合：people に表の人の名前を全員、person にその予定の人の名前を入れてください。全員に共通の予定は person を "" に。',
    '- 1人分の予定や、チラシ・案内文など人に関係ない予定は person を "" にし、people は []。',
    nameHint ? `- 利用者本人の名前は「${nameHint}」の可能性があります。` : '',
    '- notes：気になった点を日本語で短く（なければ ""）。',
    '- 書かれていない情報を作らないでください。',
    '',
    '日付と曜日（すべての画像・文章で）：',
    '- day：その予定の日の「日にち」の数字（例：「23日」「12/23」の23）。month：その数字のすぐそばに月が書かれていれば（例：「12/23」「1月2日」の12・1）その月、なければ null。',
    '- weekday：その日の曜日が書かれていれば（例：「(水)」「水曜日」「WED」、カレンダーの列の見出し）日〜土の1文字で。書かれていなければ ""。曜日を計算で作らないでください。',
    '',
    'カレンダーアプリの画面（Googleカレンダー・iPhoneのカレンダー・TimeTreeなど）のスクリーンショットのとき：',
    '- view：月の表示=calendar_month、週や数日の表示=calendar_week、1日の表示=calendar_day、予定の一覧=calendar_list。カレンダーの画面でなければ other。',
    '- header_year / header_month：画面の上などに表示されている年・月（例：「2026年12月」「December 2026」）。表示がなければ null。',
    '- 予定ごとに、その予定が置かれている日の day と weekday（列の見出しや日付の横の曜日）を必ず入れてください。前の月・次の月の日（薄い色の日）なら month も入れてください。',
    '- 時刻は、予定の中や横に「10:00」「10時〜」のように文字で書かれているものだけを start / end に入れてください。予定の帯の位置や長さから時刻を推測しないでください。書かれていなければ null。',
    '- 画面に表示されている祝日の名前・六曜（大安など）・天気・日付の数字そのものは予定ではありません。events に入れないでください。',
    '- いくつかの日にまたがる帯の予定は、1件にして date と end_date を入れてください。',
  ].filter(Boolean).join('\n');
}

const clip = (v, n) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, n) || null);
const normDate = (d) => {
  if (!d) return null;
  const s = z2h(String(d).trim()).replace(/[/.年月]/g, '-').replace(/日$/, '');
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const r = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isDate(r) ? r : null;
};
const normUrl = (u) => {
  if (!u) return null;
  try { const x = new URL(String(u).trim()); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href.slice(0, 500) : null; } catch { return null; }
};

// くりかえし（毎週・毎月など）を、アプリの繰り返しの形にする。日付が分からなければ繰り返さない
export function toRrule(rep, date) {
  if (!REPEATS.includes(rep) || rep === 'none' || !isDate(date)) return null;
  if (rep === 'weekly') return { freq: 'weekly', interval: 1, byweekday: [dow(date)] };
  if (rep === 'monthly') return parts(date)[2] > 28 ? { freq: 'monthly', interval: 1, clamp: true } : { freq: 'monthly', interval: 1 };
  if (rep === 'yearly') return { freq: 'yearly', interval: 1, clamp: true };
  return { freq: 'daily', interval: 1 };
}

// 「毎月25日」「毎週月曜」のように、いつからかが書かれていない繰り返しは、今日以降でいちばん近い日から始める。
// AIが来月・来週から始めてしまうことがあるため。文章に「来月」「1月」などがあるときは、AIの日付のままにする
const MONTH_WORD = /(\d{1,2}|[０-９]{1,2}|[一二三四五六七八九十]{1,3})\s*月|来月|再来月|今月/;
const WEEK_WORD = /来週|再来週|今週/;
export function firstRepeatDate(rrule, date, today, text = '') {
  if (!rrule || !isDate(date) || !isDate(today) || date <= today || MONTH_WORD.test(text)) return date;
  if (rrule.freq === 'weekly') {
    if (WEEK_WORD.test(text)) return date;
    const d = addDays(today, (dow(date) - dow(today) + 7) % 7);
    return d < date ? d : date;
  }
  if (rrule.freq === 'monthly') {
    const [y, m] = parts(today);
    const day = parts(date)[2];
    for (const [yy, mm] of [[y, m], m === 12 ? [y + 1, 1] : [y, m + 1]]) {
      const c = `${yy}-${String(mm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (isDate(c) && c >= today) return c < date ? c : date;
    }
  }
  return date;
}

// ---------- 日付と曜日の照合 ----------
// AIが返した「日にち・曜日・画面の年月」から、正しい日付をこちらで決める（AIの日付の計算を信用しない）。
// ・カレンダーの画面：画面の年月とその前後の月から、日にちと曜日が合う日を選ぶ（週の表示が月をまたぐときも正しくなる）
// ・チラシなど：「12/23(水)」の曜日と日付が合わなければ、曜日が合う年に直す（年が書かれていないとき）か、確認を求める
const HOLIDAYS = /^(元日|元旦|成人の日|建国記念の日|建国記念日|天皇誕生日|春分の日|昭和の日|憲法記念日|みどりの日|こどもの日|海の日|山の日|敬老の日|秋分の日|スポーツの日|体育の日|文化の日|勤労感謝の日|振替休日|国民の休日|祝日|休日|大安|仏滅|先勝|友引|先負|赤口)$/;
const ymKey = (y, m) => y * 12 + m - 1;
const fromKey = (k) => [Math.floor(k / 12), (k % 12) + 1];
const dateOf = (y, m, d) => { const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return isDate(s) ? s : null; };
const intIn = (v, a, b) => (Number.isInteger(v) && v >= a && v <= b ? v : null);

// 画面の年月（年が出ていなければ、今日にいちばん近い年）
export function headerMonth(raw, today) {
  const m = intIn(raw && raw.header_month, 1, 12);
  if (!m) return null;
  let y = intIn(raw && raw.header_year, 2000, 2100);
  if (!y) {
    const [ty, tm] = parts(today);
    y = [ty, ty + 1, ty - 1].sort((a, b) => Math.abs(ymKey(a, m) - ymKey(ty, tm)) - Math.abs(ymKey(b, m) - ymKey(ty, tm)))[0];
  }
  return { y, m };
}

// 1件の予定の日付を決める。e: { date, day, month, weekday, unsure }。戻り値 { date, unsure, wdMismatch }
export function resolveDate(e, hdr, today, isCal) {
  const day = intIn(e.day, 1, 31);
  const mon = intIn(e.month, 1, 12);
  const wd = WD.includes(e.weekday) ? e.weekday : '';
  const matchWd = (d) => !wd || WD[dow(d)] === wd;
  const unsure = new Set(e.unsure || []);
  if (day && (isCal || !e.date)) {
    const [ty, tm] = parts(today);
    const base = hdr ? ymKey(hdr.y, hdr.m) : ymKey(ty, tm);
    let keys;
    if (mon) {
      // 月が書かれている：画面（または今日）の年月にいちばん近い、その月
      const y0 = Math.floor(base / 12);
      keys = [y0 - 1, y0, y0 + 1].map((y) => ymKey(y, mon)).sort((a, b) => Math.abs(a - base) - Math.abs(b - base));
    } else if (hdr) keys = [base, base + 1, base - 1]; // 画面の月 → 次の月 → 前の月（週の表示が月をまたぐとき・前後の月の薄い日）
    else keys = [base, base + 1, base - 1, base + 2]; // 年月の表示がない：今日の月の近く
    // 画面の月の前後の月は、カレンダーの画面に実際に出る日だけ（前の月は最後の1週間、次の月は最初の2週間まで）
    const shown = (k) => {
      if (!hdr || mon || k === base) return true;
      const [y, m] = fromKey(k);
      return k === base - 1 ? day >= new Date(Date.UTC(y, m, 0)).getUTCDate() - 6 : k === base + 1 ? day <= 14 : false;
    };
    const cands = keys.filter(shown).map((k) => { const [y, m] = fromKey(k); return dateOf(y, m, day); }).filter(Boolean);
    const fit = cands.filter(matchWd);
    if (fit.length) {
      // 曜日が合う日。複数あるときは AI の日付と同じものか、画面の月を優先し、確認を求める
      const pick = (e.date && fit.includes(e.date)) ? e.date : fit[0];
      if (fit.length > 1 && !wd) unsure.add('date');
      if (fit.length > 1 && wd && !(e.date && fit.includes(e.date))) unsure.add('date');
      if (!hdr && !mon) unsure.add('year');
      else unsure.delete('year');
      if (wd) unsure.delete('date');
      return { date: pick, unsure: [...unsure], wdMismatch: false };
    }
    // 曜日が合う日がない：画面の月の日にして、確認を求める
    const d = cands[0] || e.date || null;
    if (d) unsure.add('date');
    return { date: d, unsure: [...unsure], wdMismatch: !!(d && wd) };
  }
  if (e.date && wd && !matchWd(e.date)) {
    // 年が書かれていない日付で曜日が合わない → 曜日が合う年（今日に近い順）に直す
    if (unsure.has('year')) {
      const [y, m, d] = parts(e.date);
      const [ty] = parts(today);
      const alt = [ty, ty + 1, ty - 1, ty + 2].map((yy) => dateOf(yy, m, d)).filter((x) => x && matchWd(x) && x >= addDays(today, -60));
      if (alt.length) return { date: alt[0], unsure: [...unsure], wdMismatch: false };
    }
    unsure.add('date');
    return { date: e.date, unsure: [...unsure], wdMismatch: true };
  }
  return { date: e.date, unsure: [...unsure], wdMismatch: false };
}

// AIの出力を、確認画面で使う形に整える（不明な日付・時刻は null のまま）
export function normalizeEvents(raw, today, nameHint = '') {
  const list = Array.isArray(raw?.events) ? raw.events.slice(0, 80) : [];
  const view = VIEWS.includes(raw?.view) ? raw.view : 'other';
  const isCal = view !== 'other';
  const hdr = isDate(today) ? headerMonth(raw, today) : null;
  let dropped = 0;
  const people = [...new Set((Array.isArray(raw?.people) ? raw.people : []).map((p) => clip(p, 40)).filter(Boolean))].slice(0, 60);
  const out = [];
  for (const e of list) {
    const title = clip(e?.title, 80);
    if (!title) continue;
    // カレンダーの画面に出ている祝日名・六曜は予定ではない
    if (isCal && HOLIDAYS.test(title.replace(/\s/g, ''))) { dropped++; continue; }
    let date = normDate(e.date);
    let endDate = normDate(e.end_date);
    const span = date && endDate && endDate >= date ? diffDays(date, endDate) : 0;
    let wdMismatch = false;
    let unsure0 = Array.isArray(e.unsure) ? e.unsure : [];
    const weekday = WD.includes(e.weekday) ? e.weekday : '';
    if (isDate(today)) {
      const r = resolveDate({ date, day: e.day, month: e.month, weekday, unsure: unsure0 }, hdr, today, isCal);
      if (r.date !== date) { date = r.date; endDate = date && span ? addDays(date, span) : date; }
      unsure0 = r.unsure;
      wdMismatch = r.wdMismatch;
    }
    if (!date || !endDate || endDate < date || diffDays(date, endDate) > 60) endDate = date;
    const start = normTime(e.start);
    let end = start ? normTime(e.end) : null;
    if (end && end === start) end = null;
    const allDay = e.all_day === true && !start ? true : start ? false : null; // null＝時刻が分からない
    const unsure = [...new Set(unsure0.filter((f) => FIELDS.includes(f)))];
    if (date && today && date < addDays(today, -400)) unsure.push('date');
    // 終了時刻の目安（書かれていない）は、確定せず「目安」として確認してもらう
    const endGuess = !!(end && e.end_estimated === true);
    if (endGuess && !unsure.includes('end')) unsure.push('end');
    out.push({
      title, date, endDate, start, end, endGuess, allDay,
      loc: clip(e.location, 120), memo: clip(e.memo, 400), url: normUrl(e.url),
      person: clip(e.person, 40) || '',
      cat: CATS.includes(e.category) && e.category !== 'other' ? e.category : null,
      rrule: date ? toRrule(e.repeat, date) : null,
      with: WITH.includes(e.with) && e.with !== 'none' ? e.with : null,
      unsure,
      weekday, wdMismatch,
    });
  }
  // 複数人の表：本人の名前が分かれば、本人と全員共通の分だけを残す（他の人の予定は返さない）
  let me = null;
  if (people.length > 1 && nameHint) {
    const h = nameHint.replace(/\s/g, '');
    me = people.find((p) => p.replace(/\s/g, '') === h) || people.find((p) => p.includes(h) || h.includes(p)) || null;
  }
  const events = me ? out.filter((e) => !e.person || e.person === me) : out;
  return { events, people: people.length > 1 ? people : [], me, notes: clip(raw?.notes, 400) || '', view, header: hdr, dropped };
}

export async function readEvents(env, body) {
  const p = aiProvider(env);
  if (!p) fail(503, 'AI読み取りは現在利用できません');
  const today = isDate(body.today) ? body.today : new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4).map((i) => ({
    type: ['image/jpeg', 'image/png', 'image/webp'].includes(i?.type) ? i.type : 'image/jpeg',
    data: String(i?.data || ''),
  })).filter((i) => i.data.length > 100);
  const text = String(body.text || '').slice(0, 20000);
  if (!images.length && !text.trim()) fail(400, '画像かテキストを選んでください');
  let total = 0;
  for (const i of images) { total += i.data.length; if (!/^[A-Za-z0-9+/=]+$/.test(i.data)) fail(400, '画像の形式が正しくありません'); }
  if (total > 9_000_000) fail(413, '画像が大きすぎます');
  const nameHint = String(body.nameHint || '').slice(0, 40);
  const prompt = instruction(today, nameHint);
  const raw = p.provider === 'claude'
    ? await readWithClaude(env, images, text, prompt, SCHEMA, '予定の情報')
    : await readWithWorkersAi(env, images, text, prompt, p.model, SCHEMA, '予定の情報', 'events');
  if (!raw) fail(422, '予定を読み取れませんでした。文字がはっきり写るように撮影してください');
  const r = normalizeEvents(raw, today, nameHint);
  // 文章だけのとき：くりかえしの始まりを、今日以降でいちばん近い日に（写真は書き方が分からないので、AIの日付のまま）
  if (!images.length) {
    for (const e of r.events) {
      const d = firstRepeatDate(e.rrule, e.date, today, text);
      if (d !== e.date) { e.endDate = addDays(d, diffDays(e.date, e.endDate || e.date)); e.date = d; e.unsure = e.unsure.filter((f) => f !== 'year' && f !== 'date'); }
    }
  }
  if (!r.events.length) fail(422, '予定が見つかりませんでした。日付や予定が書かれた部分だけを切り取ってお試しください');
  return { ...r, provider: p.provider };
}
