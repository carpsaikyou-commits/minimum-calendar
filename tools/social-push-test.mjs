// コメント・出欠の権限と、変更・中止・コメント・出欠のお知らせ（プッシュ通知）が届くかのテスト
// ローカル環境専用：架空のアカウントを作り、ローカルのD1にだけテスト用の通知先（http://127.0.0.1）を登録する。本番では実行しない。
// node tools/social-push-test.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const BASE = 'http://127.0.0.1:8787';
const PORT = 9911;
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64u = (b) => Buffer.from(b).toString('base64url');

// ---------- 通知の受け取り役（ブラウザの代わり） ----------
const keys = {}; // user → { ecdh, auth }
const got = []; // { user, data }
function decrypt(user, body) {
  const { ecdh, auth } = keys[user];
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const shared = ecdh.computeSecret(asPub);
  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const prkKey = hmac(auth, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const dec = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  dec.setAuthTag(ct.subarray(ct.length - 16));
  let pt = Buffer.concat([dec.update(ct.subarray(0, ct.length - 16)), dec.final()]);
  let i = pt.length - 1;
  while (i > 0 && pt[i] === 0) i--;
  pt = pt.subarray(0, i); // 区切り（0x02）を外す
  return JSON.parse(pt.toString('utf8'));
}
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const user = req.url.split('/')[2];
    try { got.push({ user, data: decrypt(user, Buffer.concat(chunks)), vapid: /^vapid t=/.test(req.headers.authorization || '') }); } catch (e) { got.push({ user, error: e.message }); }
    res.writeHead(201); res.end();
  });
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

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
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client(), C = client(), D = client();
const reg = async (cl, tag, name) => { await cl.post('/api/register', { email: `sp${tag}-${rnd}@example.com`, password: `password-${tag}`, name }); return (await cl.get('/api/me')).data.me.id; };
const aId = await reg(A, 'a', 'はるか'), bId = await reg(B, 'b', 'けんた'), cId = await reg(C, 'c', 'ゆい'), dId = await reg(D, 'd', 'そうた');
const g1 = (await A.post('/api/groups', { name: '家族', kind: 'family' })).data;
const g2 = (await A.post('/api/groups', { name: '職場', kind: 'work' })).data;
const join = async (cl, g) => { const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data; await cl.post('/api/invites/accept', { token: inv.url.split('/i/')[1] }); };
await join(B, g1); await join(C, g2);

// ローカルD1にだけ、テスト用の通知先を登録
const sql = [];
for (const [tag, id] of [['a', aId], ['b', bId], ['c', cId]]) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  keys[tag] = { ecdh, auth };
  const ep = `http://127.0.0.1:${PORT}/u/${tag}`;
  sql.push(`INSERT INTO push_subs (id, user_id, endpoint, p256dh, auth, created_at) VALUES ('t-${rnd}-${tag}', '${id}', '${ep}', '${b64u(ecdh.getPublicKey())}', '${b64u(auth)}', ${Date.now()});`);
}
execFileSync('npx', ['wrangler', 'd1', 'execute', 'minimum-calendar-local', '--local', '--command', sql.join(' ')], { cwd: '/home/user/minimum-calendar', stdio: 'pipe' });
const take = async (ms = 1500) => { await sleep(ms); const x = got.splice(0); return x; };

console.log('■ コメント・出欠の権限');
const E1 = { id: `e${rnd}one`, kind: 'event', title: 'お花見', date: '2027-04-03', endDate: '2027-04-03', allDay: false, start: '11:00', end: '15:00', loc: '上野公園', memo: '', cat: 'family', vis: 'groups', groups: [g1.id, g2.id], busyGroups: [g2.id] };
const E2 = { ...E1, id: `e${rnd}two`, title: 'ひとりの予定', vis: 'private', groups: [], busyGroups: [] };
await A.post('/api/events/batch', { ops: [E1, E2].map((event) => ({ op: 'upsert', event })) });
await take(800);
ok((await B.get(`/api/events/${E1.id}/social`)).status === 200, '詳細まで共有されたメンバー（けんた）は見られる');
ok((await C.get(`/api/events/${E1.id}/social`)).status === 404, '「予定ありのみ」の相手（ゆい）は見られない');
ok((await D.get(`/api/events/${E1.id}/social`)).status === 404, '関係のない人（そうた）は見られない');
ok((await C.post(`/api/events/${E1.id}/comments`, { text: 'のぞき見' })).status === 404, '「予定ありのみ」の相手はコメントできない');
ok((await C.put(`/api/events/${E1.id}/rsvp`, { status: 'yes' })).status === 404, '「予定ありのみ」の相手は出欠を付けられない');
ok((await A.get(`/api/events/${E2.id}/social`)).status === 400 && (await B.get(`/api/events/${E2.id}/social`)).status === 404, '共有していない予定ではコメント・出欠を使わない');

console.log('■ コメント・出欠のお知らせ');
let r = await B.post(`/api/events/${E1.id}/comments`, { text: 'お弁当もっていくね' });
ok(r.status === 200 && r.data.comments.length === 1 && r.data.comments[0].user.name === 'けんた', 'けんたがコメント');
let n = await take();
ok(n.some((x) => x.user === 'a' && x.vapid && x.data && x.data.title.includes('コメント') && x.data.body.includes('お弁当')), `持ち主（はるか）にコメントのお知らせが届く（暗号化・VAPID署名つき）`);
ok(!n.some((x) => x.user === 'c'), '「予定ありのみ」の相手には届かない');
ok(!n.some((x) => x.error), `通知の中身を正しく復号できる ${n.filter((x) => x.error).map((x) => x.error).join(' ')}`);
r = await B.put(`/api/events/${E1.id}/rsvp`, { status: 'yes' });
ok(r.status === 200 && r.data.mine === 'yes', 'けんたが「参加」');
n = await take();
ok(n.some((x) => x.user === 'a' && x.data.body.includes('参加')), 'はるかに出欠のお知らせが届く');
const s1 = (await A.get(`/api/events/${E1.id}/social`)).data;
ok(s1.rsvp.length === 1 && s1.rsvp[0].status === 'yes' && s1.comments[0].canDelete, 'はるかは出欠を確認でき、コメントを消せる');
ok((await B.del(`/api/events/${E1.id}/comments/${s1.comments[0].id}`)).status === 200, 'コメントした本人も消せる');

console.log('■ 変更・中止のお知らせ');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E1, start: '12:00', end: '16:00' } }] });
n = await take();
const chB = n.find((x) => x.user === 'b');
ok(chB && chB.data.title === '予定が変更されました' && chB.data.body.includes('11:00 → ') && chB.data.body.includes('12:00'), `けんたに変更のお知らせ：${chB && chB.data.body}`);
ok(!n.some((x) => x.user === 'c'), '「予定ありのみ」の相手（ゆい）には内容を送らない');
ok(!n.some((x) => x.user === 'a'), '変更した本人には送らない');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E1, start: '12:00', end: '16:00', memo: 'レジャーシート' } }] });
n = await take();
ok(!n.length, 'メモだけの変更ではお知らせしない');
// けんたが「変更」のお知らせをオフにする
const bs = (await B.get('/api/sync')).data.settings;
await B.put('/api/settings', { settings: { ...bs, prefs: { ...(bs.prefs || {}), notifyTypes: { change: false } } } });
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E1, start: '13:00', end: '16:00', memo: 'レジャーシート' } }] });
n = await take();
ok(!n.some((x) => x.user === 'b'), '「変更」をオフにした人には届かない');
await A.post('/api/events/batch', { ops: [{ op: 'delete', id: E1.id }] });
n = await take();
const cB = n.find((x) => x.user === 'b');
ok(cB && cB.data.title === '予定が中止になりました' && cB.data.body.includes('お花見'), '「中止」はオンのままなので届く');

console.log('■ グループから退出したあと');
const E3 = { ...E1, id: `e${rnd}three`, title: '花火大会', groups: [g1.id], busyGroups: [] };
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: E3 }] });
await take(800);
ok((await B.get(`/api/events/${E3.id}/social`)).status === 200, '退出前は見られる');
await B.post(`/api/groups/${g1.id}/leave`);
ok((await B.get(`/api/events/${E3.id}/social`)).status === 404, '退出したら見られない');
ok((await B.post(`/api/events/${E3.id}/comments`, { text: 'test' })).status === 404, '退出したらコメントできない');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...E3, start: '19:00', end: '21:00' } }] });
n = await take();
ok(!n.some((x) => x.user === 'b'), '退出した人には変更のお知らせを送らない');

// 後片付け：テスト用の通知先を消す（ローカルのみ）
execFileSync('npx', ['wrangler', 'd1', 'execute', 'minimum-calendar-local', '--local', '--command', `DELETE FROM push_subs WHERE id LIKE 't-${rnd}-%';`], { cwd: '/home/user/minimum-calendar', stdio: 'pipe' });
server.close();
console.log(`\n結果：${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
