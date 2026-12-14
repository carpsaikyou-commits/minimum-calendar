// API の結合テスト：node tools/api-test.mjs [baseUrl]
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };

function client(label) {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-mc': '1', cookie },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { label, call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p) };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client('A'), B = client('B'), C = client('C');
const id = (s) => `${s}-${rnd}-${Math.random().toString(36).slice(2, 8)}`;

console.log('■ 認証');
ok((await A.post('/api/register', { email: `a-${rnd}@example.com`, password: 'password-a', name: 'あおい' })).status === 201, 'A 登録');
ok((await B.post('/api/register', { email: `b-${rnd}@example.com`, password: 'password-b', name: 'ゆうと' })).status === 201, 'B 登録');
ok((await C.post('/api/register', { email: `c-${rnd}@example.com`, password: 'password-c', name: 'みさき' })).status === 201, 'C 登録');
ok((await A.post('/api/register', { email: `a-${rnd}@example.com`, password: 'password-a' })).status === 409, '重複登録は拒否');
const csrf = await fetch(BASE + '/api/logout', { method: 'POST' });
ok(csrf.status === 403, 'x-mc ヘッダーなしの POST は拒否 (CSRF)');
const anon = client('anon');
ok((await anon.get('/api/sync')).status === 401, '未ログインで同期は 401');
const bad = client('bad');
ok((await bad.post('/api/login', { email: `a-${rnd}@example.com`, password: 'wrong' })).status === 401, '間違ったパスワードは 401');
const A2 = client('A2');
ok((await A2.post('/api/login', { email: `a-${rnd}@example.com`, password: 'password-a' })).status === 200, '正しいパスワードでログイン');

const sa = await A.get('/api/sync');
ok(sa.status === 200 && sa.data.full && Array.isArray(sa.data.events), '初回同期');
const aId = sa.data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const cId = (await C.get('/api/me')).data.me.id;

console.log('■ グループと招待');
const g1 = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
ok(g1 && g1.id, 'A がグループ「ふたり」を作成');
const g2 = (await A.post('/api/groups', { name: '友達', kind: 'friends' })).data;
const inv = (await A.post(`/api/groups/${g1.id}/invites`, { role: 'editor' })).data;
ok(inv && inv.url && inv.url.includes('/i/'), '招待リンクを発行');
const token = inv.url.split('/i/')[1];
const look = (await B.get('/api/invites/lookup?token=' + token)).data;
ok(look.state === 'ok' && look.group.name === 'ふたり', '招待リンクを確認できる');
ok((await B.post('/api/invites/accept', { token })).status === 200, 'B が参加');
const inv2 = (await A.post(`/api/groups/${g2.id}/invites`, { role: 'viewer' })).data;
ok((await C.post('/api/invites/accept', { token: inv2.url.split('/i/')[1] })).status === 200, 'C が「友達」に閲覧者として参加');
const inv3 = (await A.post(`/api/groups/${g2.id}/invites`, { role: 'viewer' })).data;
ok((await A.post(`/api/invites/${inv3.id}/revoke`)).status === 200, '招待リンクを無効化');
const look3 = (await B.get('/api/invites/lookup?token=' + inv3.url.split('/i/')[1])).data;
ok(look3.state === 'revoked', '無効化したリンクは使えない');
ok((await B.post('/api/invites/accept', { token: inv3.url.split('/i/')[1] })).status >= 400, '無効化したリンクで参加できない');
const inv4 = (await A.post(`/api/groups/${g2.id}/invites`, { email: `nobody-${rnd}@example.com` })).data;
ok((await B.post('/api/invites/accept', { token: inv4.url.split('/i/')[1] })).status === 403, 'メール指定の招待は本人以外が使えない');

console.log('■ 予定の公開範囲');
const evPriv = id('priv'), evCouple = id('cpl'), evBusy = id('busy'), evFriends = id('frd'), evMember = id('mem');
const r1 = await A.post('/api/events/batch', { ops: [
  { op: 'upsert', event: { id: evPriv, title: '自分だけの予定', date: '2026-12-20', allDay: true, vis: 'private' } },
  { op: 'upsert', event: { id: evCouple, title: 'デート', date: '2026-12-24', start: '18:00', end: '22:00', vis: 'groups', groups: [g1.id], cat: 'date' } },
  { op: 'upsert', event: { id: evBusy, title: '病院', date: '2026-12-22', start: '10:00', end: '11:00', vis: 'groups', groups: [g1.id], detail: 'busy', loc: '駅前クリニック' } },
  { op: 'upsert', event: { id: evFriends, title: '忘年会', date: '2026-12-26', start: '19:00', end: '22:00', vis: 'groups', groups: [g2.id] } },
  { op: 'upsert', event: { id: evMember, title: 'Bにだけ', date: '2026-12-27', allDay: true, vis: 'members', members: [bId] } },
] });
ok(r1.status === 200 && r1.data.results.every((r) => r.status === 'ok'), 'A が5件登録');
const sb = (await B.get('/api/sync')).data;
const bIds = new Set(sb.events.map((e) => e.id));
ok(!bIds.has(evPriv), 'B に「自分だけ」は見えない');
ok(bIds.has(evCouple), 'B に「ふたり」共有の予定が見える');
ok(!bIds.has(evFriends), 'B に「友達」だけの予定は見えない（グループ間の漏れなし）');
ok(bIds.has(evMember), 'B に「Bにだけ」が見える');
const busy = sb.events.find((e) => e.id === evBusy);
ok(busy && busy.title === '予定あり' && !busy.loc, '「予定ありのみ」は詳細が隠れる');
const sc = (await C.get('/api/sync')).data;
const cIds = new Set(sc.events.map((e) => e.id));
ok(cIds.has(evFriends) && !cIds.has(evCouple) && !cIds.has(evMember) && !cIds.has(evPriv), 'C には「友達」の予定だけ見える');

console.log('■ 編集権限');
ok((await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: evCouple, title: 'デート（変更）', date: '2026-12-24', start: '18:30', end: '22:00' } }] })).data.results[0].status === 'ok', 'B（編集者）は共有予定を編集できる');
const bEditPriv = (await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: evPriv, title: '乗っ取り', date: '2026-12-20', allDay: true } }] })).data.results[0];
ok(bEditPriv.status === 'error', 'B は A の非公開予定を上書きできない');
const cEdit = (await C.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: evFriends, title: '変更', date: '2026-12-26', allDay: true } }] })).data.results[0];
ok(cEdit.status === 'error', 'C（閲覧者）は編集できない');
ok((await B.post('/api/events/batch', { ops: [{ op: 'delete', id: evCouple }] })).data.results[0].status === 'error', '他人の予定は削除できない');
const bShare = await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: id('bx'), title: 'Bの予定', date: '2026-12-25', allDay: true, vis: 'groups', groups: [g2.id] } }] });
const bxs = (await C.get('/api/sync')).data.events.filter((e) => e.title === 'Bの予定');
ok(bShare.data.results[0].status === 'ok' && bxs.length === 0, 'B は参加していない「友達」へ共有できない（非公開に）');

console.log('■ 差分同期と退出');
const since = sb.now;
const sb2 = (await B.get(`/api/sync?since=${since}&epoch=${sb.epoch}`)).data;
ok(!sb2.full && sb2.events.some((e) => e.id === evCouple), '差分同期で変更を受け取る');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: evCouple, title: 'デート（変更）', date: '2026-12-24', start: '18:30', end: '22:00', vis: 'private' } }] });
const sb3 = (await B.get(`/api/sync?since=${sb2.now}&epoch=${sb2.epoch}`)).data;
ok(sb3.removed.includes(evCouple), '非公開に戻した予定は相手から消える');
ok((await B.post(`/api/groups/${g1.id}/leave`)).status === 200, 'B がグループを退出');
const sb4 = (await B.get(`/api/sync?since=${sb3.now}&epoch=${sb3.epoch}`)).data;
ok(sb4.full && !sb4.events.some((e) => e.id === evBusy), '退出後は共有予定が見えない');
ok(!sb4.events.some((e) => e.id === evMember), '退出後は個別共有も見えない（共通グループなし）');
const sa5 = (await A.get('/api/sync')).data;
ok(!sa5.groups.find((g) => g.id === g1.id).members.some((m) => m.id === bId), 'A のメンバー一覧から B が消える');

console.log('■ シフトの重複防止');
const sh = (d, t, s, e) => ({ op: 'upsert', dedupeDay: true, event: { id: id('sh'), kind: 'shift', title: t, date: d, start: s, end: e, cat: 'work', src: 'shift-ai' } });
const s1 = (await A.post('/api/events/batch', { ops: [sh('2027-01-05', '早番', '09:00', '18:00'), sh('2027-01-06', '夜勤', '21:00', '09:00')] })).data;
ok(s1.results.every((r) => r.status === 'ok'), 'シフト2件を登録');
const s2 = (await A.post('/api/events/batch', { ops: [sh('2027-01-05', '早番', '09:00', '18:00'), sh('2027-01-06', '遅番', '12:00', '21:00')] })).data;
ok(s2.results[0].status === 'skipped', '同じシフトの再取り込みはスキップ');
ok(s2.results[1].status === 'ok' && s2.results[1].mappedId, '変更されたシフトは既存を更新');
const shifts = (await A.get('/api/sync')).data.events.filter((e) => e.kind === 'shift');
ok(shifts.length === 2 && shifts.find((e) => e.date === '2027-01-06').title === '遅番', '重複せず2件のまま');
const night = (await A.get('/api/sync')).data.events.find((e) => e.id === s1.results[0].id);
const n1 = (await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: id('nt'), kind: 'shift', title: '夜勤', date: '2027-01-10', start: '21:00', end: '09:00' } }] })).data;
const nev = (await A.get('/api/sync')).data.events.find((e) => e.id === n1.results[0].id);
ok(nev.endDate === '2027-01-11', '夜勤は翌日終了として保存');
void night;

console.log('■ 空き日検索');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: id('off'), kind: 'shift', title: '休み', date: '2027-01-12', allDay: true, meta: { isOff: true } } }] });
await C.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: id('cw'), title: '仕事', date: '2027-01-13', start: '09:00', end: '18:00' } }] });
await C.put('/api/daymarks', { dates: ['2027-01-12', '2027-01-14'], mark: 'free' });
const av = (await A.post('/api/availability', { from: '2027-01-12', to: '2027-01-15', members: [aId, cId], mode: 'day' })).data;
const d12 = av.days.find((d) => d.date === '2027-01-12');
const d13 = av.days.find((d) => d.date === '2027-01-13');
const d15 = av.days.find((d) => d.date === '2027-01-15');
ok(d12 && d12.level === 'all', '1/12 は2人とも空き');
ok(d13 && d13.level !== 'all', '1/13 は C が仕事');
ok(d15 && d15.members[cId].s === 'unknown', '未入力の日は「未確認」');
const avt = (await A.post('/api/availability', { from: '2027-01-13', to: '2027-01-13', members: [aId, cId], mode: 'time', start: '18:00', end: '23:00', minMinutes: 60 })).data;
ok(avt.days[0] && Array.isArray(avt.days[0].common), '時間帯での空き検索');
const avBad = await B.post('/api/availability', { from: '2027-01-12', to: '2027-01-15', members: [cId], mode: 'day' });
ok(avBad.status === 403 || (avBad.data.members || []).length === 0, '共通グループのない人の空きは調べられない');

console.log('■ 職場グループ');
const W = client('W');
ok((await W.post('/api/register', { email: `w-${rnd}@example.com`, password: 'password-w', name: 'たなか' })).status === 201, '同僚 W 登録');
const wId = (await W.get('/api/me')).data.me.id;
const gw = (await A.post('/api/groups', { name: '駅前店', kind: 'work' })).data;
const winv = (await A.post(`/api/groups/${gw.id}/invites`, {})).data;
ok(winv.role === 'viewer', '職場グループの招待は既定で「メンバー（編集不可）」');
ok((await W.post('/api/invites/accept', { token: winv.url.split('/i/')[1] })).status === 200, 'W が職場グループに参加');
const binvW = (await A.post(`/api/groups/${g1.id}/invites`, { role: 'editor' })).data;
await B.post('/api/invites/accept', { token: binvW.url.split('/i/')[1] });
const wShift = id('wsh');
const rw = (await W.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: wShift, kind: 'shift', title: '遅番', date: '2027-01-20', start: '12:00', end: '21:00', vis: 'groups', groups: [gw.id] } }] })).data;
ok(rw.results[0].status === 'ok', 'メンバーは自分のシフトを職場に共有できる');
ok((await A.get('/api/sync')).data.events.some((e) => e.id === wShift && e.title === '遅番'), 'A に W のシフトが見える');
const both = id('both');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: both, title: '歯医者', date: '2027-01-21', start: '10:00', end: '11:00', loc: '駅前', vis: 'groups', groups: [g1.id, gw.id], busyGroups: [gw.id] } }] });
const bSees = (await B.get('/api/sync')).data.events.find((e) => e.id === both);
const wSees = (await W.get('/api/sync')).data.events.find((e) => e.id === both);
ok(bSees && bSees.title === '歯医者', '恋人グループには詳細が見える');
ok(wSees && wSees.title === '予定あり' && !wSees.loc, '同じ予定でも職場には「予定あり」だけ');
const aOwn = (await A.get('/api/sync')).data.events.find((e) => e.id === both);
ok(aOwn.busyGroups && aOwn.busyGroups.includes(gw.id), '持ち主にはグループごとの設定が返る');
const wEdit = (await W.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: both, title: '書き換え', date: '2027-01-21', allDay: true } }] })).data.results[0];
ok(wEdit.status === 'error', '職場メンバーは他人の予定を編集できない');
const wEditB = (await B.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: both, title: '歯医者（変更）', date: '2027-01-21', start: '10:00', end: '11:00' } }] })).data.results[0];
ok(wEditB.status === 'ok', '恋人グループの編集者は詳細つきの共有予定を編集できる');
const privW = id('pw');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { id: privW, title: '私用', date: '2027-01-22', allDay: true, vis: 'private' } }] });
await A.put('/api/daymarks', { dates: ['2027-01-23'], mark: 'free' });
const avW = (await W.post('/api/availability', { from: '2027-01-22', to: '2027-01-23', members: [wId, aId], mode: 'day' })).data;
ok(avW.days[0].members[aId].s === 'unknown', '職場の同僚からは、共有していない予定の日は「未確認」（内容も予定ありも伝えない）');
ok(avW.days[1].members[aId].s === 'free', '空きと登録した日は「空き」');
const avB = (await B.post('/api/availability', { from: '2027-01-22', to: '2027-01-22', members: [aId], mode: 'day' })).data;
ok(avB.days[0].members[aId].s === 'busy', '恋人からは非公開の予定も「予定あり」として判定（内容は伝えない）');
ok(!JSON.stringify(avW).includes('私用') && !JSON.stringify(avB).includes('私用'), '空き日検索の結果に予定の内容は含まれない');

console.log('■ 設定・購読URL');
ok((await A.put('/api/settings', { settings: { templates: [{ id: 't1', name: '早番', start: '09:00', end: '18:00' }] } })).status === 200, '設定を保存');
ok((await A.get('/api/sync')).data.settings.templates[0].name === '早番', '設定が同期される');
const feed = (await A.post('/api/feed')).data;
const ics = await fetch(feed.url.replace(/^https?:\/\/[^/]+/, BASE));
const icsText = await ics.text();
ok(ics.status === 200 && icsText.includes('BEGIN:VCALENDAR') && icsText.includes('早番'), 'カレンダー購読URL（.ics）');
await A.del('/api/feed');
ok((await fetch(feed.url.replace(/^https?:\/\/[^/]+/, BASE))).status === 404, '購読URLを無効化');

console.log('■ グループ削除・アカウント削除');
ok((await A.del(`/api/groups/${g2.id}`)).status === 200, 'A が「友達」を削除');
const sc2 = (await C.get('/api/sync')).data;
ok(!sc2.events.some((e) => e.id === evFriends) && !sc2.groups.some((g) => g.id === g2.id), '削除後 C は見えない');
ok((await C.post('/api/account/delete', { password: 'password-c' })).status === 200, 'C がアカウントを削除');
ok((await C.get('/api/sync')).status === 401, '削除後はログアウト');

console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
