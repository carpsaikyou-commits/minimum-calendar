// 画面確認用のデモデータ：node tools/seed-demo.mjs [baseUrl] [outJson]
// 3人（自分・恋人・同僚）と、グループ・予定・シフト・記念日を作る
import { writeFileSync } from 'node:fs';
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || 'demo-users.json';

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const data = await res.json().catch(() => null);
    if (res.status >= 400) throw new Error(`${method} ${path} ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), cookie: () => cookie };
}
const r = Math.random().toString(36).slice(2, 7);
const A = client(), B = client(), C = client();
const users = {
  A: { email: `demo-a-${r}@example.com`, password: 'demo-pass-a', name: 'さくら' },
  B: { email: `demo-b-${r}@example.com`, password: 'demo-pass-b', name: 'はると' },
  C: { email: `demo-c-${r}@example.com`, password: 'demo-pass-c', name: 'たなか' },
};
await A.post('/api/register', users.A);
await B.post('/api/register', users.B);
await C.post('/api/register', users.C);
const aId = (await A.get('/api/me')).me.id;

const couple = await A.post('/api/groups', { name: 'ふたり', kind: 'couple' });
const family = await A.post('/api/groups', { name: '家族', kind: 'family' });
const work = await A.post('/api/groups', { name: 'カフェ駅前店', kind: 'work' });
const tok = (inv) => inv.url.split('/i/')[1];
await B.post('/api/invites/accept', { token: tok(await A.post(`/api/groups/${couple.id}/invites`, { role: 'editor' })) });
await C.post('/api/invites/accept', { token: tok(await A.post(`/api/groups/${work.id}/invites`, {})) });

const id = (p) => `${p}${Math.random().toString(36).slice(2, 12)}`;
const T = {
  early: { name: '早番', short: '早', start: '09:00', end: '18:00', color: 'yellow' },
  middle: { name: '中番', short: '中', start: '10:00', end: '19:00', color: 'green' },
  late: { name: '遅番', short: '遅', start: '12:00', end: '21:00', color: 'blue' },
  night: { name: '夜勤', short: '夜', start: '21:00', end: '09:00', color: 'purple' },
  off: { name: '休み', short: '休', allDay: true, isOff: true, color: 'lightgreen' },
};
const add = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const shift = (tpl, date, groups = []) => {
  const t = T[tpl];
  const ev = { id: id('s'), kind: 'shift', title: t.name, date, endDate: date, allDay: !!t.allDay, start: t.start || '', end: t.end || '', cat: t.isOff ? 'holiday' : 'work', vis: groups.length ? 'groups' : 'private', groups, meta: { tpl, short: t.short, color: t.color, isOff: !!t.isOff }, src: 'shift' };
  if (!t.allDay && t.end <= t.start) ev.endDate = add(date, 1);
  return { op: 'upsert', dedupeDay: true, event: ev };
};
// 12月のシフト（さくら）
const pattern = ['early', 'early', 'off', 'late', 'late', 'middle', 'off', 'early', 'night', 'off', 'late', 'middle', 'early', 'off'];
const ops = [];
for (let i = 0; i < 31; i++) {
  const d = add('2026-12-01', i);
  const p = pattern[i % pattern.length];
  ops.push(shift(p, d, [work.id]));
}
const ev = (o) => ({ op: 'upsert', event: { id: id('e'), kind: 'event', allDay: false, vis: 'private', cat: 'private', ...o, endDate: o.endDate || o.date } });
ops.push(
  ev({ title: 'はるととディナー', date: '2026-12-14', start: '19:00', end: '21:30', cat: 'date', loc: '恵比寿', vis: 'groups', groups: [couple.id] }),
  ev({ title: '歯医者', date: '2026-12-15', start: '10:00', end: '11:00', cat: 'private', loc: '駅前デンタル', vis: 'groups', groups: [couple.id, work.id], busyGroups: [work.id] }),
  ev({ title: '美容院', date: '2026-12-17', start: '13:00', end: '14:30', cat: 'private' }),
  ev({ title: '忘年会', date: '2026-12-19', start: '19:00', end: '22:00', cat: 'friends', loc: '渋谷' }),
  ev({ title: 'クリスマスデート', date: '2026-12-24', start: '17:00', end: '23:00', cat: 'date', loc: 'みなとみらい', vis: 'groups', groups: [couple.id] }),
  ev({ title: '実家に帰省', date: '2026-12-29', endDate: '2027-01-02', allDay: true, start: '', end: '', cat: 'family', vis: 'groups', groups: [family.id, couple.id] }),
  ev({ title: '大掃除', date: '2026-12-27', allDay: true, start: '', end: '', cat: 'private' }),
  ev({ title: 'ヨガ', date: '2026-12-16', start: '07:00', end: '08:00', cat: 'private', rrule: { freq: 'weekly' } }),
  ev({ title: '友達とランチ', date: '2026-12-21', start: '12:00', end: '14:00', cat: 'friends' }),
  ev({ title: '健康診断', date: '2026-12-22', start: '09:00', end: '10:30', cat: 'private' }),
  ev({ title: '年賀状を出す', date: '2026-12-20', allDay: true, start: '', end: '', cat: 'private' }),
  { op: 'upsert', event: { id: id('a'), kind: 'anniv', title: 'はるとの誕生日', date: '2000-12-26', endDate: '2000-12-26', allDay: true, cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, meta: { annivType: 'birthday' }, notify: [-540, 9540], vis: 'groups', groups: [couple.id] } },
  { op: 'upsert', event: { id: id('a'), kind: 'anniv', title: '付き合った日', date: '2024-01-08', endDate: '2024-01-08', allDay: true, cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, meta: { annivType: 'dating' }, notify: [-540], vis: 'groups', groups: [couple.id] } },
  { op: 'upsert', event: { id: id('a'), kind: 'anniv', title: 'お母さんの誕生日', date: '2000-02-03', endDate: '2000-02-03', allDay: true, cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, meta: { annivType: 'birthday' }, notify: [9540], vis: 'private' } },
);
await A.post('/api/events/batch', { ops });
// はると（恋人）の予定
const bOps = [
  ev({ title: '出張（大阪）', date: '2026-12-16', endDate: '2026-12-17', allDay: true, start: '', end: '', cat: 'work', vis: 'groups', groups: [couple.id] }),
  ev({ title: 'フットサル', date: '2026-12-20', start: '10:00', end: '12:00', cat: 'friends', vis: 'groups', groups: [couple.id] }),
  ev({ title: '飲み会', date: '2026-12-18', start: '19:00', end: '23:00', cat: 'friends', vis: 'groups', groups: [couple.id], busyGroups: [couple.id] }),
];
await B.post('/api/events/batch', { ops: bOps });
// たなか（同僚）のシフト
const cpat = ['late', 'off', 'early', 'early', 'middle', 'off', 'night'];
await C.post('/api/events/batch', { ops: Array.from({ length: 31 }, (_, i) => shift(cpat[i % cpat.length], add('2026-12-01', i), [work.id])) });
await A.put('/api/settings', { settings: { onboarded: true, confirmedMonths: ['2026-12'] } });
await B.put('/api/settings', { settings: { onboarded: true, confirmedMonths: ['2026-12'] } });

writeFileSync(OUT, JSON.stringify({ base: BASE, users, cookieA: A.cookie(), cookieB: B.cookie(), aId, groups: { couple: couple.id, family: family.id, work: work.id } }, null, 2));
console.log('seeded', OUT);
