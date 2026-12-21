// ⑤ お知らせのテスト（ローカル環境専用）
// ・まとめて共有（予定のルール）で見せている相手にも、予定の変更・中止が届く
// ・シフトの変更は、入力が落ち着いてから共有している相手にまとめて1回（「予定の有無だけ」の相手には送らない）
// ・本人向け：来月のシフトの入力忘れ・来週のまとめ・雨や雪の朝（オンにした人だけ・二度送らない）
// 架空のアカウントを作り、ローカルのD1にだけテスト用の通知先（http://127.0.0.1）と天気の予報を登録する。本番では実行しない。
// 定期処理は wrangler dev の Local Explorer（/cdn-cgi/local/explorer/api/local/scheduled）で、時刻を指定して動かす。
// node tools/notices-test.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const BASE = 'http://127.0.0.1:8787';
const PORT = 9912;
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64u = (b) => Buffer.from(b).toString('base64url');
const sqlLocal = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'minimum-calendar-local', '--local', '--command', q], { cwd: '/home/user/minimum-calendar', stdio: 'pipe' });

// ---------- 通知の受け取り役（ブラウザの代わり） ----------
const keys = {};
const got = [];
function decrypt(user, body) {
  const { ecdh, auth } = keys[user];
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const shared = ecdh.computeSecret(asPub);
  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const dec = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  dec.setAuthTag(ct.subarray(ct.length - 16));
  let pt = Buffer.concat([dec.update(ct.subarray(0, ct.length - 16)), dec.final()]);
  let i = pt.length - 1;
  while (i > 0 && pt[i] === 0) i--;
  return JSON.parse(pt.subarray(0, i).toString('utf8'));
}
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const user = req.url.split('/')[2];
    try { got.push({ user, data: decrypt(user, Buffer.concat(chunks)) }); } catch (e) { got.push({ user, error: e.message }); }
    res.writeHead(201); res.end();
  });
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const take = async (ms = 1500) => { await sleep(ms); return got.splice(0); };

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p) };
}
// 定期処理を、指定した時刻として動かす
const cron = async (ms) => {
  const r = await fetch(`${BASE}/cdn-cgi/local/explorer/api/local/scheduled?worker=minimum-calendar-dev`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cron: '*/5 * * * *', scheduled_time: ms }) });
  return r.status;
};
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const jstToday = () => ymd(new Date(Date.now() + 9 * 3600e3));
const addD = (s, n) => ymd(new Date(Date.parse(s + 'T00:00:00Z') + n * 86400e3));
const jstMs = (date, h, m = 0) => Date.parse(`${date}T${pad(h)}:${pad(m)}:00+09:00`);
const dowOf = (s) => new Date(s + 'T00:00:00Z').getUTCDay();
const md = (s) => `${Number(s.slice(5, 7))}月${Number(s.slice(8, 10))}日`;

const rnd = Math.random().toString(36).slice(2, 8);
const P = client(), Q = client(), R = client();
const reg = async (cl, tag, name) => { await cl.post('/api/register', { email: `nt${tag}-${rnd}@example.com`, password: `password-${tag}`, name }); return (await cl.get('/api/me')).data.me.id; };
const pId = await reg(P, 'p', 'はるか'), qId = await reg(Q, 'q', 'けんた'), rId = await reg(R, 'r', 'ゆい');
const g1 = (await P.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const g2 = (await P.post('/api/groups', { name: '職場', kind: 'work' })).data;
const join = async (cl, g) => { const inv = (await P.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data; await cl.post('/api/invites/accept', { token: inv.url.split('/i/')[1] }); };
await join(Q, g1); await join(R, g2);
{
  const sql = [];
  for (const [tag, id] of [['p', pId], ['q', qId], ['r', rId]]) {
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    keys[tag] = { ecdh, auth };
    sql.push(`INSERT INTO push_subs (id, user_id, endpoint, p256dh, auth, created_at) VALUES ('n-${rnd}-${tag}', '${id}', 'http://127.0.0.1:${PORT}/u/${tag}', '${b64u(ecdh.getPublicKey())}', '${b64u(auth)}', ${Date.now()});`);
  }
  sqlLocal(sql.join(' '));
}
const setPrefs = async (cl, prefs) => { const st = (await cl.get('/api/sync')).data.settings || {}; return cl.put('/api/settings', { settings: { ...st, prefs: { ...(st.prefs || {}), ...prefs } } }); };
const today = jstToday();
let n;

console.log('■ まとめて共有の相手にも、予定の変更・中止が届く');
ok((await P.put('/api/event-rules', { targets: [{ type: 'user', id: qId }], level: 'full' })).status === 200, 'はるか → けんたに「予定の内容」をまとめて共有');
const E = { id: `n${rnd}ev1`, kind: 'event', title: '美容院', date: addD(today, 10), endDate: addD(today, 10), allDay: false, start: '11:00', end: '12:00', loc: '駅前', memo: '', cat: 'private', vis: 'private', groups: [], members: [], busyGroups: [], notify: [], meta: {} };
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: E }] });
await take(800);
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E, start: '13:00', end: '14:00' } }] });
n = await take();
const q1 = n.find((x) => x.user === 'q');
ok(q1 && q1.data.title === '予定が変更されました' && q1.data.body.includes('13:00'), `「自分だけ」の予定でも、まとめて共有の相手に変更が届く：${q1 && q1.data.body}`);
ok(!n.some((x) => x.user === 'r'), '共有していない人（ゆい）には届かない');
ok(!n.some((x) => x.user === 'p'), '変更した本人には届かない');
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E, start: '15:00', end: '16:00', meta: { noShare: true } } }] });
n = await take();
ok(!n.some((x) => x.user === 'q'), '「まとめて共有に含めない」にした予定は知らせない');
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E, start: '15:00', end: '16:00', meta: { hide: ['loc'] } } }] });
await take(800);
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E, start: '15:00', end: '16:00', loc: '新しいお店', meta: { hide: ['loc'] } } }] });
n = await take();
ok(!n.some((x) => x.user === 'q' && x.data.body.includes('新しいお店')), '見せていない場所は、お知らせにも書かない');
await P.post('/api/events/batch', { ops: [{ op: 'delete', id: E.id }] });
n = await take();
ok(n.some((x) => x.user === 'q' && x.data.title === '予定が中止になりました'), 'まとめて共有の相手に中止が届く');
await P.del(`/api/event-rules?type=user&id=${qId}`);

console.log('■ シフトの変更：落ち着いてから、まとめて1回');
ok((await P.put('/api/shift-shares', { targets: [{ type: 'user', id: qId }], level: 'full', from: today, auto: true })).status === 200, 'はるか → けんたにシフトを共有（シフト名・時間）');
ok((await P.put('/api/shift-shares', { targets: [{ type: 'group', id: g2.id }], level: 'busy', from: today, auto: true })).status === 200, 'はるか → 職場（ゆい）には「予定の有無だけ」');
const sh = (id, date, title, start, end) => ({ id: `n${rnd}${id}`, kind: 'shift', title, date, endDate: date, allDay: false, start, end, cat: 'work', loc: '', memo: '', vis: 'private', meta: { short: title.slice(0, 1), isOff: false }, src: 'shift' });
const d1 = addD(today, 3), d2 = addD(today, 5);
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: sh('s1', d1, '早番', '09:00', '18:00') }] });
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: sh('s2', d2, '遅番', '13:00', '22:00') }] });
await take(500);
ok((await cron(Date.now())) === 200, '定期処理を動かせる（ローカル）');
n = await take();
ok(!n.some((x) => x.user === 'q' && /シフト/.test(x.data.title)), '入力した直後には送らない（続けて入力している途中かもしれないため）');
await cron(Date.now() + 11 * 60000);
n = await take();
const qs = n.filter((x) => x.user === 'q' && /シフト/.test(x.data.title));
ok(qs.length === 1 && qs[0].data.title === 'はるかさんのシフトが変わりました' && qs[0].data.body.includes(md(d1)) && qs[0].data.body.includes(md(d2)), `10分たったら、変わった日をまとめて1回：${qs[0] && qs[0].data.body}`);
ok(qs[0] && !/早番|遅番|09:00/.test(qs[0].data.body), 'お知らせには日付だけ（シフト名や時間は書かない）');
ok(!n.some((x) => x.user === 'r'), '「予定の有無だけ」の相手（ゆい）には送らない');
await cron(Date.now() + 12 * 60000);
n = await take();
ok(!n.some((x) => /シフト/.test((x.data || {}).title || '')), '同じ変更を二度送らない');
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: sh('s1', d1, '早番', '09:00', '18:00') }] });
await cron(Date.now() + 11 * 60000);
n = await take();
ok(!n.some((x) => /シフト/.test((x.data || {}).title || '')), '同じ内容で上書きしただけなら送らない');
await setPrefs(Q, { notifyTypes: { shift: false } });
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: sh('s1', d1, '早番', '10:00', '19:00') }] });
await cron(Date.now() + 11 * 60000);
n = await take();
ok(!n.some((x) => x.user === 'q'), '「シフトの変更」をオフにした人には送らない');

console.log('■ 来月のシフトの入力忘れ（オンにした人だけ）');
// 今月の次の月の25日 20:10（日本時間）。その次の月のシフトはまだない
const [ty, tm] = today.split('-').map(Number);
const nmY = tm === 12 ? ty + 1 : ty, nmM = tm === 12 ? 1 : tm + 1;
const rmdDay = `${nmY}-${pad(nmM)}-25`;
const after = nmM === 12 ? 1 : nmM + 1;
await cron(jstMs(rmdDay, 20, 10));
n = await take();
ok(!n.some((x) => x.user === 'p' && /まだ入っていません/.test(x.data.title)), '初期はオフなので送らない');
await setPrefs(P, { notifyTypes: { remind: true }, remindDay: 25 });
await cron(jstMs(rmdDay, 19, 50));
n = await take();
ok(!n.some((x) => x.user === 'p' && /まだ入っていません/.test(x.data.title)), '夜8時より前には送らない');
await cron(jstMs(rmdDay, 20, 10));
n = await take();
const rm = n.find((x) => x.user === 'p' && /まだ入っていません/.test(x.data.title));
ok(rm && rm.data.title === `${after}月のシフトがまだ入っていません`, `25日の夜8時に届く：${rm && rm.data.title}`);
await cron(jstMs(rmdDay, 20, 15));
n = await take();
ok(!n.some((x) => x.user === 'p' && /まだ入っていません/.test(x.data.title)), '同じ月の分は二度送らない');
ok(!n.some((x) => x.user === 'q' && /まだ入っていません/.test((x.data || {}).title || '')), 'オンにしていない人には送らない');

console.log('■ 来週のまとめ（日曜の夜）');
let sun = addD(today, 7);
while (dowOf(sun) !== 0) sun = addD(sun, 1);
const mon = addD(sun, 1);
const E2 = { ...E, id: `n${rnd}ev2`, title: '歯医者', date: mon, endDate: mon, start: '10:00', end: '11:00' };
await P.post('/api/events/batch', { ops: [{ op: 'upsert', event: E2 }, { op: 'upsert', event: sh('s3', addD(sun, 2), '早番', '09:00', '18:00') }] });
await take(500);
await setPrefs(P, { notifyTypes: { remind: true, digest: true }, remindDay: 25 });
await cron(jstMs(addD(sun, -1), 20, 10));
n = await take();
ok(!n.some((x) => x.user === 'p' && /来週/.test(x.data.title)), '土曜には送らない');
await cron(jstMs(sun, 20, 10));
n = await take();
const dg = n.find((x) => x.user === 'p' && /来週/.test(x.data.title));
ok(dg && dg.data.title.includes('予定1件') && dg.data.title.includes('シフト1日') && dg.data.body.includes('10:00 歯医者'), `日曜の夜に届く：${dg && dg.data.title} / ${dg && dg.data.body}`);
await cron(jstMs(sun, 20, 20));
n = await take();
ok(!n.some((x) => x.user === 'p' && /来週/.test(x.data.title)), '同じ週の分は二度送らない');

console.log('■ 雨や雪の朝（選んだ地域・オンにした人だけ）');
const loc = { lat: 10.0, lon: 10.0, name: 'テスト市' };
const forecast = (pop, code, hourlyPop) => JSON.stringify({ current: null, daily: [{ d: today, code, max: 12, min: 4, pop }], hourly: { start: today + 'T00:00', temp: Array(24).fill(8), code: Array(24).fill(code), pop: hourlyPop, wind: Array(24).fill(2) } });
// 予報の取得時刻：7時の通知より3時間以内で、かつ今より前にならない時刻（深夜に実行しても日付・時刻で失敗しないように）
const wxAt = () => Math.max(Date.now(), jstMs(today, 7, 0));
const putWx = (data) => sqlLocal(`INSERT INTO wx_cache (key, data, fetched_at) VALUES ('wx:10.0:10.0', '${data}', ${wxAt()}) ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at;`);
await setPrefs(P, { notifyTypes: { remind: true, digest: true, weather: true }, remindDay: 25, wxNotify: loc, wxHour: 7 });
putWx(forecast(10, 1, Array(24).fill(0)));
await cron(jstMs(today, 7, 10));
n = await take();
ok(!n.some((x) => x.user === 'p' && /予報/.test(x.data.title)), '晴れの日は送らない');
putWx(forecast(80, 61, Array.from({ length: 24 }, (_, h) => (h >= 15 ? 70 : 10))));
await cron(jstMs(today, 6, 40));
n = await take();
ok(!n.some((x) => x.user === 'p' && /予報/.test(x.data.title)), '選んだ時刻（7時）より前には送らない');
await cron(jstMs(today, 7, 10));
n = await take();
const wx = n.find((x) => x.user === 'p' && /予報/.test(x.data.title));
ok(wx && wx.data.title === '今日は雨の予報です' && wx.data.body.includes('テスト市・15時ごろから') && wx.data.body.includes('降水確率80%') && /\d\d:\d\d時点の予報/.test(wx.data.body), `雨の日の朝に、取得時刻つきで届く：${wx && wx.data.body.replace(/\n/g, ' / ')}`);
await cron(jstMs(today, 7, 30));
n = await take();
ok(!n.some((x) => x.user === 'p' && /予報/.test(x.data.title)), '同じ日に二度送らない');
ok(!n.some((x) => x.error), '通知の中身を正しく復号できる');

console.log('■ 後片付け（テスト用アカウントを削除）');
for (const [cl, tag] of [[P, 'p'], [Q, 'q'], [R, 'r']]) await cl.post('/api/account/delete', { password: `password-${tag}` });
sqlLocal(`DELETE FROM push_subs WHERE id LIKE 'n-${rnd}-%'; DELETE FROM wx_cache WHERE key = 'wx:10.0:10.0';`);
server.close();
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
