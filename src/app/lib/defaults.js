// 色・カテゴリ・シフトテンプレートなどの既定値
export const PALETTE = {
  blue: { c: '#7FA3CF', bg: '#EBF2FA', ink: '#39618E', name: 'ブルー' },
  gray: { c: '#A5A5AE', bg: '#F1F1F4', ink: '#5B5B62', name: 'グレー' },
  pink: { c: '#E49AB0', bg: '#FBEDF2', ink: '#9C4760', name: 'ピンク' },
  orange: { c: '#E8A46C', bg: '#FCEFE4', ink: '#96501F', name: 'オレンジ' },
  green: { c: '#7DB596', bg: '#E8F3EC', ink: '#356C4E', name: 'グリーン' },
  purple: { c: '#A797D6', bg: '#F0EDFA', ink: '#5D4C99', name: 'パープル' },
  rose: { c: '#D98585', bg: '#FBECEC', ink: '#9A4242', name: 'ローズ' },
  lightgreen: { c: '#A7C97C', bg: '#F0F6E6', ink: '#4E7027', name: 'ライム' },
  teal: { c: '#6FB3B0', bg: '#E5F3F2', ink: '#2C6A67', name: 'ティール' },
  yellow: { c: '#D9B45A', bg: '#FAF3DF', ink: '#7D6018', name: 'イエロー' },
  navy: { c: '#7E87C4', bg: '#EEF0FA', ink: '#4B5693', name: 'ネイビー' },
  brown: { c: '#B89C83', bg: '#F5EFE9', ink: '#6E5643', name: 'ブラウン' },
};
export const COLOR_KEYS = Object.keys(PALETTE);
export const pal = (k) => PALETTE[k] || PALETTE.gray;
// シフト記号などに使う淡い色（文字色 ink とのコントラスト 4.5:1 以上。WCAG AA）
const soft = (hex, a = 0.35) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * a + 255 * (1 - a)).toString(16).padStart(2, '0')).join('');
const SOFT = {};
// 月のカレンダーの予定の帯：目にやさしい淡い色（濃い文字で読む）
const PASTEL = {};
export const pastel = (hex) => PASTEL[hex] || (PASTEL[hex] = soft(hex, 0.3));
export const colorVars = (k) => {
  const p = pal(k);
  return { '--c': p.c, '--cbg': p.bg, '--cink': p.ink, '--csoft': SOFT[p.c] || (SOFT[p.c] = soft(p.c)) };
};

export const CATEGORY_ICONS = ['briefcase', 'user', 'heart', 'users', 'home', 'plane', 'gift', 'sun', 'star', 'book', 'coffee', 'music', 'run', 'cart', 'hospital', 'tag'];

export const DEFAULT_CATEGORIES = [
  { id: 'work', name: '仕事', color: 'blue', icon: 'briefcase' },
  { id: 'private', name: 'プライベート', color: 'gray', icon: 'user' },
  { id: 'date', name: 'デート', color: 'pink', icon: 'heart' },
  { id: 'friends', name: '友達', color: 'orange', icon: 'users' },
  { id: 'family', name: '家族', color: 'green', icon: 'home' },
  { id: 'travel', name: '旅行', color: 'purple', icon: 'plane' },
  { id: 'anniv', name: '記念日', color: 'rose', icon: 'gift' },
  { id: 'holiday', name: '休日', color: 'lightgreen', icon: 'sun' },
];

// シフトテンプレート（サンプル。ユーザーが自由に編集できる）
export const DEFAULT_TEMPLATES = [
  { id: 'early', name: '早番', short: '早', start: '09:00', end: '18:00', allDay: false, isOff: false, color: 'yellow' },
  { id: 'middle', name: '中番', short: '中', start: '10:00', end: '19:00', allDay: false, isOff: false, color: 'green' },
  { id: 'late', name: '遅番', short: '遅', start: '12:00', end: '21:00', allDay: false, isOff: false, color: 'blue' },
  { id: 'night', name: '夜勤', short: '夜', start: '21:00', end: '09:00', allDay: false, isOff: false, color: 'purple' },
  { id: 'off', name: '休み', short: '休', allDay: true, isOff: true, color: 'lightgreen' },
  { id: 'paid', name: '有給', short: '有', allDay: true, isOff: true, color: 'teal' },
].map((t) => ({ loc: '', notify: [], brk: 0, share: { vis: 'private', groups: [], busyGroups: [] }, ...t }));

// 記号のセット（例：A・B・C・H・休）。全員共通の設定ではなく、追加した人の個人テンプレートとして保存する
export const SHIFT_SET_ABCH = [
  { short: 'A', name: '早番', start: '09:00', end: '18:20', color: 'yellow' },
  { short: 'B', name: '中番', start: '10:30', end: '19:50', color: 'green' },
  { short: 'C', name: '遅番', start: '11:00', end: '20:20', color: 'blue' },
  { short: 'H', name: 'Hシフト', start: '10:00', end: '19:20', color: 'purple' },
  { short: '休', name: '休日', allDay: true, isOff: true, color: 'gray' },
];

// 記号の比較用（全角・半角、大文字・小文字の違いをなくす）
export const normCode = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '').toUpperCase();

// 休憩時間の表示
export const brkLabel = (m) => (!m ? 'なし' : m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}`);

export const GROUP_KINDS = [
  { id: 'couple', name: '恋人', icon: 'heart', color: 'pink' },
  { id: 'family', name: '家族', icon: 'home', color: 'green' },
  { id: 'friends', name: '友達', icon: 'users', color: 'orange' },
  { id: 'work', name: '職場', icon: 'briefcase', color: 'blue' },
  { id: 'other', name: 'その他', icon: 'tag', color: 'gray' },
];
export const kindOf = (id) => GROUP_KINDS.find((k) => k.id === id) || GROUP_KINDS[4];

// 権限：自分の予定はどのメンバーも共有できる。違いは「他の人の予定を編集できるか」と「招待・管理」
export const ROLES = {
  owner: { name: '管理者', desc: 'メンバーや招待を管理できます' },
  editor: { name: '編集メンバー', desc: 'みんなの共有予定を編集できます' },
  viewer: { name: 'メンバー', desc: '自分の予定を共有できます（他の人の予定は見るだけ）' },
};

export const ANNIV_TYPES = [
  { id: 'birthday', name: '誕生日', icon: 'cake' },
  { id: 'dating', name: '交際記念日', icon: 'heart' },
  { id: 'wedding', name: '結婚記念日', icon: 'ring' },
  { id: 'other', name: 'その他', icon: 'star' },
];
export const annivType = (id) => ANNIV_TYPES.find((t) => t.id === id) || ANNIV_TYPES[3];

// 通知（分前。終日の予定は当日0:00からの相対）
export const NOTIFY_TIMED = [
  { v: 0, l: '開始時' }, { v: 10, l: '10分前' }, { v: 30, l: '30分前' }, { v: 60, l: '1時間前' }, { v: 180, l: '3時間前' }, { v: 1440, l: '前日' },
];
export const NOTIFY_ALLDAY = [
  { v: -540, l: '当日 9:00' }, { v: 180, l: '前日 21:00' }, { v: 3780, l: '3日前' }, { v: 9540, l: '1週間前' },
];
export const notifyLabel = (v, allDay) => {
  const f = (allDay ? NOTIFY_ALLDAY : NOTIFY_TIMED).find((x) => x.v === v);
  if (f) return f.l;
  if (v < 0) return `当日 ${Math.floor(-v / 60)}:${String(-v % 60).padStart(2, '0')}`;
  if (v % 1440 === 0) return `${v / 1440}日前`;
  if (v % 60 === 0) return `${v / 60}時間前`;
  return `${v}分前`;
};

export const REPEATS = [
  { id: '', l: 'しない', r: null },
  { id: 'daily', l: '毎日', r: { freq: 'daily' } },
  { id: 'weekday', l: '平日', r: { freq: 'weekly', byweekday: [1, 2, 3, 4, 5] } },
  { id: 'weekly', l: '毎週', r: { freq: 'weekly' } },
  { id: 'biweekly', l: '隔週', r: { freq: 'weekly', interval: 2 } },
  { id: 'monthly', l: '毎月', r: { freq: 'monthly', clamp: true } },
  { id: 'yearly', l: '毎年', r: { freq: 'yearly', clamp: true } },
];
export function repeatId(r) {
  if (!r) return '';
  if (r.freq === 'daily') return 'daily';
  if (r.freq === 'weekly') {
    if ((r.byweekday || []).join() === '1,2,3,4,5') return 'weekday';
    return (r.interval || 1) === 2 ? 'biweekly' : 'weekly';
  }
  return r.freq;
}

export const USER_COLORS = ['pink', 'blue', 'green', 'orange', 'purple', 'teal', 'yellow', 'navy', 'rose', 'brown'];

export function defaultSettings() {
  return {
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    templates: DEFAULT_TEMPLATES.map((t) => ({ ...t, share: { ...t.share } })),
    eventTemplates: [],
    prefs: { weekStart: 0, startTab: 'calendar', textSize: 'normal', availPrivate: 'close', defaultNotify: [], feedIncludeShared: false },
    confirmedMonths: [],
    labelMap: {},
    shiftName: '',
    onboarded: false,
  };
}

export function normalizeSettings(s) {
  const d = defaultSettings();
  const out = { ...d, ...(s || {}) };
  out.prefs = { ...d.prefs, ...((s && s.prefs) || {}) };
  if (!Array.isArray(out.categories) || !out.categories.length) out.categories = d.categories;
  if (!Array.isArray(out.templates)) out.templates = d.templates;
  out.templates = out.templates.map((t) => ({ loc: '', notify: [], brk: 0, ...t, share: { vis: 'private', groups: [], busyGroups: [], ...(t.share || {}) } }));
  if (!Array.isArray(out.eventTemplates)) out.eventTemplates = [];
  if (!Array.isArray(out.confirmedMonths)) out.confirmedMonths = [];
  if (!out.labelMap || typeof out.labelMap !== 'object') out.labelMap = {};
  // 共有されたシフトの呼び方：使ったことがなければ送らない（古い画面から保存しても消えないように）
  if (out.shiftNames !== undefined && (!out.shiftNames || typeof out.shiftNames !== 'object')) delete out.shiftNames;
  return out;
}
