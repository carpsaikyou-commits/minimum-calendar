// シフトの一括共有・自動共有のテスト（架空のアカウントのみ）：node tools/shift-share-test.mjs [baseUrl]
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p) };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client(), C = client();
const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
await A.post('/api/register', { email: `ssa-${rnd}@example.com`, password: 'password-a', name: 'あおい' });
await B.post('/api/register', { email: `ssb-${rnd}@example.com`, password: 'password-b', name: 'ゆうと' });
await C.post('/api/register', { email: `ssc-${rnd}@example.com`, password: 'password-c', name: 'みさき' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const cId = (await C.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });

// A のシフト
const shift = (date, title, start, end, extra = {}) => ({ id: sid(), kind: 'shift', title, date, endDate: date, allDay: !start, start: start || '', end: end || '', cat: 'work', loc: '駅前店', memo: '店長に連絡', vis: 'private', meta: { short: title.slice(0, 1), color: 'blue', isOff: false }, src: 'shift', ...extra });
const S1 = shift('2026-12-01', '早番', '09:00', '18:00');
const S2 = shift('2026-12-02', '休み', null, null, { cat: 'holiday', meta: { short: '休', color: 'gray', isOff: true } });
const S3 = shift('2026-12-03', '夜勤', '22:00', '07:00');
const S4 = shift('2027-01-05', '早番', '09:00', '18:00');
const S0 = shift('2026-11-20', '遅番', '13:00', '22:00');
const put = await A.post('/api/events/batch', { ops: [S0, S1, S2, S3, S4].map((event) => ({ op: 'upsert', event })) });
ok(put.status === 200 && put.data.results.every((r) => r.status === 'ok'), 'A がシフトを5件登録');

let bs = await B.get('/api/sync');
const fromA = (d) => d.events.filter((e) => e.owner === aId);
ok(fromA(bs.data).length === 0, '初期状態：B から A のシフトは見えない（非公開）');
let since = bs.data.now, epoch = bs.data.epoch;
const delta = async (cl) => { const r = await cl.get(`/api/sync?since=${since}&epoch=${epoch}`); since = r.data.now; epoch = r.data.epoch; return r.data; };

console.log('■ 一括共有（12月から・今後も自動・シフト名/時間/休日）');
let r = await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'full', from: '2026-12-01', auto: true });
ok(r.status === 200 && r.data.mine.length === 1 && r.data.mine[0].auto, 'ルールを保存（1件）');
let d = await delta(B);
ok(d.full, '共有ルールの変更で B の端末は作り直し（フル同期）');
let ev = fromA(d);
ok(ev.length === 4, `12月以降のシフト4件が見える（11月は見えない）：${ev.length}件`);
const e1 = ev.find((e) => e.id === S1.id);
ok(e1 && e1.title === '早番' && e1.start === '09:00' && e1.end === '18:00', 'シフト名と勤務時間が見える');
ok(e1 && !e1.loc && !e1.memo, '勤務先・メモは共有しない（初期設定）');
const e3 = ev.find((e) => e.id === S3.id);
ok(e3 && e3.endDate === '2026-12-04', '夜勤は翌日にまたがる（終了日 12/4）');
ok(ev.some((e) => e.id === S4.id), '翌月（1月）のシフトも自動で共有');
ok((await B.get('/api/shift-shares')).data.incoming.some((x) => x.owner === aId && x.level === 'full'), 'B 側で「誰から共有されているか」がわかる');
ok(!JSON.stringify(d.events).includes('ssa-'), 'メールアドレスは渡さない');

console.log('■ 自動反映（追加・変更・削除）');
const S5 = shift('2026-12-10', '中番', '11:00', '20:00');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: S5 }] });
d = await delta(B);
ok(fromA(d).some((e) => e.id === S5.id), '新しく登録したシフトが自動で共有される');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...S1, title: '遅番', start: '13:00', end: '22:00' } }] });
d = await delta(B);
ok(fromA(d).some((e) => e.id === S1.id && e.title === '遅番' && e.start === '13:00'), 'シフトの変更が自動で反映される');
await A.post('/api/events/batch', { ops: [{ op: 'delete', id: S5.id }] });
d = await delta(B);
ok((d.removed || []).includes(S5.id), 'シフトの削除が自動で反映される');
const dup = await B.get('/api/sync');
const ids = fromA(dup.data).map((e) => e.id);
ok(ids.length === new Set(ids).size, '重複なし（同じシフトは1件だけ）');

console.log('■ 共有範囲の変更');
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'time', from: '2026-12-01', auto: true });
d = await delta(B); ev = fromA(d);
ok(ev.find((e) => e.id === S1.id)?.title === '仕事' && ev.find((e) => e.id === S2.id)?.title === '休み', '②勤務時間・休日のみ：「仕事」「休み」と表示');
ok(ev.find((e) => e.id === S1.id)?.start === '13:00', '②でも勤務時間は見える');
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'off', from: '2026-12-01', auto: true });
d = await delta(B); ev = fromA(d);
ok(ev.length === 1 && ev[0].id === S2.id && ev[0].title === '休み' && !ev[0].start, '③休日のみ：休みの日だけが見える（時間もなし）');
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'busy', from: '2026-12-01', auto: true });
d = await delta(B); ev = fromA(d);
ok(ev.length === 3 && ev.every((e) => e.busy && e.title === '予定あり'), '④予定あり・なしのみ：勤務は「予定あり」、休みは出さない');
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'full', from: '2026-12-01', to: '2026-12-31', auto: false, place: true });
d = await delta(B); ev = fromA(d);
ok(ev.length === 3 && !ev.some((e) => e.id === S4.id), '期間指定（12月分・自動オフ）：1月は見えない');
ok(ev.find((e) => e.id === S1.id)?.loc === '駅前店', '勤務先は本人がオンにしたときだけ共有');
ok(!ev.some((e) => e.memo), 'メモは共有しない');

console.log('■ 権限（サーバー側の検証）');
ok((await A.put('/api/shift-shares', { targets: [{ type: 'user', id: cId }], level: 'full', auto: true })).status === 403, '同じグループでない人には共有できない');
ok((await C.put('/api/shift-shares', { targets: [{ type: 'group', id: g.id }], level: 'full', auto: true })).status === 403, '参加していないグループには共有できない');
ok(fromA((await C.get('/api/sync')).data).length === 0, '関係のない人からは見えない');
ok((await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'all' })).status === 200, '不正な範囲は「シフト名・時間・休日」に丸める（エラーにしない）');
ok((await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...S2, title: '書き換え' } }] })).data.results[0].status === 'error', '共有された相手はシフトを編集できない');

console.log('■ グループ単位の共有と、退出');
await A.del(`/api/shift-shares?type=user&id=${bId}`);
d = await delta(B);
ok(fromA(d).length === 0, '共有を停止すると、すぐに見えなくなる');
await A.put('/api/shift-shares', { targets: [{ type: 'group', id: g.id }], level: 'full', auto: true });
d = await delta(B);
ok(fromA(d).length === 5, `グループに共有（期間なし・自動）：${fromA(d).length}件`);
ok(fromA(d).every((e) => (e.groups || []).includes(g.id)), 'どのグループ経由かがわかる（グループの表示切替に使う）');
await B.post(`/api/groups/${g.id}/leave`);
d = await delta(B);
ok(fromA(d).length === 0, 'グループから退出すると見えなくなる');
const rulesAfter = (await A.get('/api/shift-shares')).data.mine;
ok(rulesAfter.length === 1, 'グループへのルールはグループが続く限り残る（A はまだメンバー）');

console.log('■ アカウント削除');
const inv2 = (await A.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data;
await B.post('/api/invites/accept', { token: inv2.url.split('/i/')[1] });
await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'time', auto: true });
ok((await A.post('/api/account/delete', { password: 'password-a' })).status === 200, 'A がアカウントを削除');
d = (await B.get('/api/sync')).data;
ok(fromA(d).length === 0, '削除したアカウントのシフトは誰からも見えない');
await B.post('/api/account/delete', { password: 'password-b' });
await C.post('/api/account/delete', { password: 'password-c' });

console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
