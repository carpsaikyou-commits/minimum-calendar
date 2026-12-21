// シフト表の読み取り（AI）
// ・ANTHROPIC_API_KEY が設定されていれば Claude（Anthropic）で読み取る（高精度）
// ・未設定なら Cloudflare Workers AI のビジョンモデルで読み取る（APIキー不要）
// 画像・テキストはこのリクエストの処理中だけメモリ上で扱い、保存しない。
import Anthropic from '@anthropic-ai/sdk';
import { fail } from './util.js';
import { daysInMonth, dow, pad, isTime } from '../shared/dates.js';

const CLAUDE_MODEL = 'claude-opus-5-5';
const WORKERS_AI_MODEL = '@cf/qwen/qwen3.8-27b';

export function aiProvider(env) {
  if (env.ANTHROPIC_API_KEY) return { provider: 'claude', name: 'Claude（Anthropic）', model: CLAUDE_MODEL };
  if (env.AI) return { provider: 'workers-ai', name: 'Cloudflare Workers AI', model: env.WORKERS_AI_MODEL || WORKERS_AI_MODEL };
  return null;
}

const KINDS = ['early', 'middle', 'late', 'night', 'day', 'off', 'paid_leave', 'work', 'unknown'];

// AIには「セルの文字」だけを短く返してもらい、時刻や区分はサーバー側で組み立てる（出力が短く速い）
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['year', 'month', 'days', 'weekdays', 'legend', 'people', 'notes'],
  properties: {
    year: { type: ['integer', 'null'] },
    month: { type: ['integer', 'null'] },
    days: { type: 'array', items: { type: 'integer' } },
    weekdays: { type: 'array', items: { type: 'string' } },
    legend: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['code', 'label', 'start', 'end', 'kind'],
        properties: {
          code: { type: 'string' },
          label: { type: 'string' },
          start: { type: ['string', 'null'] },
          end: { type: ['string', 'null'] },
          kind: { type: 'string', enum: KINDS },
        },
      },
    },
    people: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'cells', 'unsure'],
        properties: {
          name: { type: 'string' },
          cells: { type: 'array', items: { type: 'string' } },
          unsure: { type: 'array', items: { type: 'integer' } },
        },
      },
    },
    notes: { type: 'string' },
  },
};

// 記号の比較用（全角・半角、大文字・小文字の違いをなくす）
export const normCode = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '').toUpperCase();

// 利用者が登録しているシフト記号（例：A=早番 9:00〜18:20）
export function cleanCodes(list) {
  const out = [];
  for (const c of (Array.isArray(list) ? list : []).slice(0, 40)) {
    const code = String(c?.code || '').trim().slice(0, 4);
    if (!code) continue;
    out.push({ code, name: String(c?.name || '').trim().slice(0, 20), start: normTime(c?.start), end: normTime(c?.end), off: !!c?.off });
  }
  return out;
}

function instruction(year, month, nameHint, codes = []) {
  const codeLines = codes.map((c) => `${c.code}（${c.name || c.code}${c.off ? '・休み' : c.start && c.end ? `・${c.start}〜${c.end}` : ''}）`);
  return [
    'あなたは勤務シフト表を正確に書き写すアシスタントです。添付のシフト表（画像またはテキスト）を読み、指定のJSON形式で返してください。',
    '',
    'ルール：',
    `- year / month：表の最初の日付の年と月。表に書かれていなければ year=${year}, month=${month}。`,
    '- days：表の日付の見出しを、並んでいる順にすべて（例：[1,2,…,31]、16日始まりなら [16,17,…,31,1,…,15]）。',
    '- weekdays：days と同じ順番で、表に書かれた曜日（「月」「火」など1文字）。書かれていなければ空文字 ""。',
    '- people：表に書かれている勤務者を全員。name は表記どおり（敬称は除く）。',
    '- people[].cells：days と同じ順番・同じ個数で、その人のその日のセルに書かれた文字をそのまま（例：「早」「遅」「A」「9-18」「10:00-19:00」「休」「有」）。空欄は ""。',
    '- people[].unsure：かすれ・手書き・重なりなどで読み取りに自信がない日の日付（days の値）。なければ []。',
    '- legend：表に書かれた記号の説明（凡例）。code は記号、label は説明（例：早番）、start / end は "HH:MM"（24時間表記・分からなければ null）、kind は early(早番) / middle(中番) / late(遅番) / night(夜勤) / day(日勤) / off(休み) / paid_leave(有給) / work(勤務・区分不明) / unknown。凡例がなければ []。',
    '- 日付が行、名前が列の表でも同じ形式にしてください。テキストで1人分だけの場合は people を1人にしてください。',
    '- notes：気になった点を日本語で短く（なければ ""）。',
    nameHint ? `- 利用者本人の名前は「${nameHint}」の可能性があります。それでも全員分を返してください。` : '',
    codeLines.length ? `- 利用者がよく使う記号：${codeLines.join('、')}。表にこれらの記号があれば、そのまま書き写してください（記号を時刻や別の言葉に置き換えないでください）。` : '',
    '- 表にない情報を作らないでください。セルの文字を書き換えたり、推測で埋めたりしないでください。',
  ].filter(Boolean).join('\n');
}

export const z2h = (s) => String(s).replace(/[０-９Ａ-Ｚａ-ｚ：－〜～]/g, (c) => ({ '：': ':', '－': '-', '〜': '-', '～': '-' }[c] || String.fromCharCode(c.charCodeAt(0) - 0xfee0)));

export function normTime(t) {
  if (t == null) return null;
  const s = z2h(String(t).trim()).replace(/^翌\s*/, '').replace(/時/, ':').replace(/分/, '');
  const m = s.match(/^(\d{1,2}):?(\d{2})?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2] || 0);
  if (h >= 24 && h < 48) h -= 24;
  if (h > 23 || mi > 59) return null;
  const r = `${pad(h)}:${pad(mi)}`;
  return isTime(r) ? r : null;
}

// 「9-18」「9:30〜18:00」「21時-翌9時」などから時刻を取り出す
export function parseRange(cell) {
  const s = z2h(cell).replace(/翌/g, '').replace(/[ー―−~]/g, '-');
  const m = s.match(/(\d{1,2})(?:[:時](\d{2})?)?\s*-\s*(\d{1,2})(?:[:時](\d{2})?)?/);
  if (!m) return null;
  const st = normTime(`${m[1]}:${m[2] || '00'}`);
  const en = normTime(`${m[3]}:${m[4] || '00'}`);
  return st && en ? { start: st, end: en } : null;
}

function guessKind(cell, times) {
  const c = z2h(cell);
  if (/有給|有休|年休|^有$/.test(c)) return 'paid_leave';
  if (/休|公|^off$|^OFF$|^[×✕xX]$/.test(c)) return 'off';
  if (/夜/.test(c)) return 'night';
  if (/^早|早番/.test(c)) return 'early';
  if (/^遅|遅番/.test(c)) return 'late';
  if (/^中|中番/.test(c)) return 'middle';
  if (/^日|日勤/.test(c)) return 'day';
  if (times) return 'work';
  return 'unknown';
}

// 「早番 9:00〜18:00」「遅番（12時〜21時）」のような文字から時刻の部分を外して、名前だけにする
export function cleanLabel(cell) {
  const s = String(cell || '').trim();
  const t = s.replace(/[（(]?\s*翌?[0-9０-９]{1,2}(?:[:：時][0-9０-９]{0,2}分?)?\s*[-ー―−~〜～–]\s*翌?[0-9０-９]{1,2}(?:[:：時][0-9０-９]{0,2}分?)?\s*[)）]?/g, '').replace(/[\s　:：、,]+$/, '').trim();
  return t || s;
}

const WDJ = ['日', '月', '火', '水', '木', '金', '土'];

// AIの出力（セルの文字）を、日付つきのシフトに組み立てる。曜日の食い違いなどは自信度を下げる
export function normalize(raw, fallbackYear, fallbackMonth, codes = []) {
  const myCodes = new Map(codes.map((c) => [normCode(c.code), c]));
  let year = Number.isInteger(raw?.year) && raw.year > 2000 && raw.year < 2100 ? raw.year : fallbackYear;
  let month = Number.isInteger(raw?.month) && raw.month >= 1 && raw.month <= 12 ? raw.month : fallbackMonth;
  const peopleRaw = Array.isArray(raw?.people) ? raw.people.slice(0, 80) : [];
  let days = (Array.isArray(raw?.days) ? raw.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 31).slice(0, 62);
  const maxCells = Math.max(0, ...peopleRaw.map((p) => (Array.isArray(p?.cells) ? p.cells.length : 0)));
  if (!days.length && maxCells) days = Array.from({ length: Math.min(maxCells, 31) }, (_, i) => i + 1);
  const wds = Array.isArray(raw?.weekdays) ? raw.weekdays.map((w) => String(w || '').trim().slice(0, 1)) : [];
  // 列の日付（月をまたぐ表にも対応）
  const datesFor = (y, m) => {
    let prev = 0;
    return days.map((d) => {
      if (d < prev) { m++; if (m > 12) { m = 1; y++; } }
      prev = d;
      return d <= daysInMonth(y, m - 1) ? `${y}-${pad(m)}-${pad(d)}` : null;
    });
  };
  const score = (ds) => ds.reduce((n, d, i) => n + (d && WDJ.includes(wds[i]) && WDJ[dow(d)] === wds[i] ? 1 : 0), 0);
  let dates = datesFor(year, month);
  const known = wds.filter((w) => WDJ.includes(w)).length;
  if (known >= 5 && score(dates) < known * 0.6) {
    // 曜日が合わないときは、前後の月・年から曜日が合うものをさがす
    let best = { s: score(dates), y: year, m: month };
    for (const [y0, m0] of [[fallbackYear, fallbackMonth], [year, month - 1], [year, month + 1], [year + 1, month], [year - 1, month]]) {
      const yy = m0 < 1 ? y0 - 1 : m0 > 12 ? y0 + 1 : y0;
      const mm = ((m0 - 1 + 12) % 12) + 1;
      const sc = score(datesFor(yy, mm));
      if (sc > best.s) best = { s: sc, y: yy, m: mm };
    }
    year = best.y; month = best.m;
    dates = datesFor(year, month);
  }
  const legend = (Array.isArray(raw?.legend) ? raw.legend : []).slice(0, 40).map((l) => ({
    code: z2h(String(l?.code || '').trim()).slice(0, 12),
    label: String(l?.label || '').trim().slice(0, 20),
    start: normTime(l?.start), end: normTime(l?.end),
    kind: KINDS.includes(l?.kind) ? l.kind : 'unknown',
  })).filter((l) => l.code || l.label);
  const byCode = [...legend].filter((l) => l.code).sort((a, b) => b.code.length - a.code.length);
  const people = [];
  for (const p of peopleRaw) {
    const name = String(p?.name || '').trim().slice(0, 40);
    if (!name) continue;
    const cells = Array.isArray(p.cells) ? p.cells : [];
    const unsure = new Set((Array.isArray(p.unsure) ? p.unsure : []).map(Number));
    const shifts = [];
    const seen = new Set();
    for (let i = 0; i < Math.min(cells.length, dates.length); i++) {
      const date = dates[i];
      const cell = String(cells[i] ?? '').trim().slice(0, 20);
      if (!date || !cell || /^[-ー－―/／・.。　]+$/.test(cell)) continue;
      const c = z2h(cell);
      const leg = byCode.find((l) => c === l.code) || byCode.find((l) => c.startsWith(l.code));
      const times = parseRange(c);
      // 利用者が登録している記号（A・B・Cなど）と一致するセル
      const mine = !times ? myCodes.get(normCode(cleanLabel(cell))) : null;
      const start = times ? times.start : leg && leg.start ? leg.start : mine ? mine.start : null;
      const end = times ? times.end : leg && leg.end ? leg.end : mine ? mine.end : null;
      let kind = leg && leg.kind !== 'unknown' ? leg.kind : guessKind(c, times);
      if (mine && (kind === 'unknown' || kind === 'work')) kind = mine.off ? 'off' : 'work';
      let conf = 0.92;
      if (unsure.has(days[i])) conf = 0.5;
      if (WDJ.includes(wds[i]) && WDJ[dow(date)] !== wds[i]) conf = Math.min(conf, 0.4);
      if (kind === 'unknown') conf = Math.min(conf, 0.5);
      if (seen.has(date)) conf = Math.min(conf, 0.5);
      seen.add(date);
      shifts.push({ day: days[i], date, label: cleanLabel(cell), start, end, kind, confidence: conf, explicit: !!times, code: mine ? mine.code : null });
    }
    people.push({ name, shifts });
  }
  return {
    year, month, people,
    legend: legend.map((l) => ({ label: l.code ? `${l.code}${l.label && l.label !== l.code ? `（${l.label}）` : ''}` : l.label, start: l.start, end: l.end, kind: l.kind })),
    notes: String(raw?.notes || '').slice(0, 500),
  };
}

function extractJson(text) {
  if (!text) return null;
  const t = String(text).replace(/<think>[\s\S]*?<\/think>/g, '');
  try { return JSON.parse(t); } catch {}
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

export async function readWithClaude(env, images, text, prompt, schema = SCHEMA, label = 'シフト表') {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const content = [];
  for (const img of images) content.push({ type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } });
  if (text) content.push({ type: 'text', text: `${label}（テキスト）:\n` + text });
  content.push({ type: 'text', text: prompt });
  let res;
  try {
    res = await client.beta.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: env.AI_EFFORT || 'high', format: { type: 'json_schema', schema } },
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) fail(429, '読み取りが混み合っています。少し待ってからお試しください');
    if (e instanceof Anthropic.BadRequestError) fail(400, '画像を読み取れませんでした。別の画像でお試しください');
    if (e instanceof Anthropic.AuthenticationError) fail(503, 'AI読み取りの設定に問題があります（管理者設定）');
    if (e instanceof Anthropic.APIError) fail(502, 'AIでの読み取りに失敗しました。もう一度お試しください');
    throw e;
  }
  if (res.stop_reason === 'refusal') fail(422, 'この画像は読み取れませんでした');
  if (res.stop_reason === 'max_tokens') fail(422, '表が大きすぎて読み取りきれませんでした。範囲を切り取ってお試しください');
  const out = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return extractJson(out);
}

export async function readWithWorkersAi(env, images, text, prompt, model, schema = SCHEMA, label = 'シフト表', key = 'people') {
  const content = [{ type: 'text', text: prompt + '\n\n出力は次のJSONスキーマに従う1つのJSONオブジェクトのみ：\n' + JSON.stringify(schema) }];
  if (text) content.push({ type: 'text', text: `${label}（テキスト）:\n` + text });
  for (const img of images) content.push({ type: 'image_url', image_url: { url: `data:${img.type};base64,${img.data}` } });
  let r;
  try {
    r = await env.AI.run(model, {
      messages: [{ role: 'user', content }],
      max_completion_tokens: 6000,
      response_format: { type: 'json_schema', json_schema: { name: 'result', schema, strict: true } },
      chat_template_kwargs: { enable_thinking: false },
    });
  } catch (e) {
    const m = String(e && e.message || e);
    console.log('workers-ai error', m.slice(0, 300));
    // 1日の無料枠（アカウント全体で共有）を使い切ったとき：何度試しても同じなので、理由をそのまま伝える
    if (/\b4006\b|daily free allocation/i.test(m)) fail(503, 'AI読み取りの1日の利用上限に達したため、いまは読み取れません。時間をおいて（翌朝9時以降に）もう一度お試しください。');
    fail(502, 'AIでの読み取りに失敗しました。少し時間をおいてお試しください');
  }
  const msg = r?.choices?.[0]?.message;
  const raw = msg?.content ?? r?.response ?? r;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw[key]) return raw;
  return extractJson(typeof raw === 'string' ? raw : JSON.stringify(raw));
}

export async function readShift(env, body) {
  const p = aiProvider(env);
  if (!p) fail(503, 'AI読み取りは現在利用できません');
  const year = Number(body.year) || new Date().getFullYear();
  const month = Number(body.month) || new Date().getMonth() + 1;
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4).map((i) => ({
    type: ['image/jpeg', 'image/png', 'image/webp'].includes(i?.type) ? i.type : 'image/jpeg',
    data: String(i?.data || ''),
  })).filter((i) => i.data.length > 100);
  const text = String(body.text || '').slice(0, 20000);
  if (!images.length && !text.trim()) fail(400, 'シフト表の画像かテキストを選んでください');
  let total = 0;
  for (const i of images) { total += i.data.length; if (!/^[A-Za-z0-9+/=]+$/.test(i.data)) fail(400, '画像の形式が正しくありません'); }
  if (total > 9_000_000) fail(413, '画像が大きすぎます');
  const codes = cleanCodes(body.codes);
  const prompt = instruction(year, month, String(body.nameHint || '').slice(0, 40), codes);
  const raw = p.provider === 'claude' ? await readWithClaude(env, images, text, prompt) : await readWithWorkersAi(env, images, text, prompt, p.model);
  if (!raw) fail(422, 'シフト表を読み取れませんでした。明るい場所で、表全体がまっすぐ写るように撮影してください');
  const result = normalize(raw, year, month, codes);
  if (!result.people.length || !result.people.some((x) => x.shifts.length)) fail(422, 'シフトが見つかりませんでした。表の部分だけを切り取ってお試しください');
  return { ...result, provider: p.provider };
}
