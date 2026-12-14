// 旧版（KV保存）のアカウント・ログイン・予定が新版に引き継がれるかのテスト
// 使い方：node tools/legacy-test.mjs <base> （先に --seed で旧形式のデータをローカルKVに入れる）
import { pbkdf2Sync, createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
const base = process.argv[2];
const STATE = '/tmp/claude-0/s/329010631094/scratchpad/legacy-state.json';
const sha = (s) => createHash('sha256').update(s).digest('hex');
if (process.argv[3] === '--seed') {
  const mk = (email, pw) => { const salt = randomBytes(16); return { id: randomUUID(), email, salt: salt.toString('base64'), hash: pbkdf2Sync(pw, salt, 100000, 32, 'sha256').toString('base64'), createdAt: new Date().toISOString() }; };
  const r = Math.random().toString(36).slice(2, 7);
  const A = mk(`legacy-a-${r}@example.com`, 'old-pass-aaa'), B = mk(`legacy-b-${r}@example.com`, 'old-pass-bbb');
  const tA = randomBytes(32).toString('hex'), tO = randomBytes(32).toString('hex');
  const exp = Date.now() + 20 * 86400000;
  const dataA = { data: { events: [
    { id: 'e1', groupId: 'g-girlfriend', title: '映画デート', date: '2026-12-20', start: '18:00', end: '21:00', location: '新宿', memo: 'チケット済み' },
    { id: 'e2', groupId: 'g-family', title: '帰省', date: '2026-12-29', allDay: true },
    { id: 'gx', groupId: 'g-family', title: 'Google由来', date: '2026-12-21', allDay: true, source: 'google' },
  ], anniversaries: [{ id: 'a1', groupId: 'g-girlfriend', title: 'つきあった日', kind: '記念日', month: 3, day: 14 }] }, updatedAt: Date.now() };
  const dataB = { data: { events: [{ id: 'b1', groupId: 'g-friends', title: '友達と飲み', date: '2026-12-26', start: '19:00', end: '22:00' }], anniversaries: [] }, updatedAt: Date.now() };
  const kv = [
    [`auth:${A.email}`, JSON.stringify(A)], [`auth:${B.email}`, JSON.stringify(B)],
    [`data:${A.id}`, JSON.stringify(dataA)], [`data:${B.id}`, JSON.stringify(dataB)],
    [`sess:${sha(tA)}`, JSON.stringify({ userId: A.id, email: A.email, exp })],
    [`sess:${sha(tO)}`, JSON.stringify({ userId: randomUUID(), email: `gone-${r}@example.com`, exp })],
  ];
  const file = '/tmp/claude-0/s/329010631094/scratchpad/legacy-kv.json';
  writeFileSync(file, JSON.stringify(kv.map(([key, value]) => ({ key, value }))));
  execFileSync('npx', ['wrangler', 'kv', 'bulk', 'put', file, '--binding', 'MC', '--local'], { stdio: 'inherit' });
  writeFileSync(STATE, JSON.stringify({ A, B, tA, tO }));
  console.log('seeded'); process.exit(0);
}
const { A, B, tA, tO } = JSON.parse(readFileSync(STATE, 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const call = async (method, path, cookie, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, cookie: res.headers.get('set-cookie') || '', data: await res.json().catch(() => null) };
};
console.log('■ 旧版でログインしたままの人（Aさん）');
let r = await call('GET', '/api/me', `mc_session=${tA}`);
ok(r.status === 200 && r.data.me && r.data.me.email === A.email, '新版を開いてもログインしたまま');
ok(r.data.me && r.data.me.id === A.id, 'ユーザーIDが旧版と同じ');
r = await call('GET', '/api/sync', `mc_session=${tA}`);
const evA = (r.data && r.data.events) || [];
ok(evA.some((e) => e.title === '映画デート' && e.start === '18:00' && e.loc === '新宿' && e.memo === 'チケット済み'), '旧版の予定（時刻・場所・メモ）が引き継がれる');
ok(evA.some((e) => e.title === '帰省' && e.allDay), '終日の予定も引き継がれる');
ok(evA.some((e) => e.kind === 'anniv' && e.title === 'つきあった日'), '記念日が引き継がれる');
ok(!evA.some((e) => e.title === 'Google由来'), 'Google から取り込んだ予定は重ねて取り込まない');
const n1 = evA.length;
r = await call('GET', '/api/sync', `mc_session=${tA}`);
ok(((r.data && r.data.events) || []).length === n1, '2回目の同期で重複しない');
console.log('■ 旧版のアカウントでログイン（Bさん）');
r = await call('POST', '/api/login', null, { email: B.email, password: 'wrong-pass-xx' });
ok(r.status === 401 || r.status === 400, '違うパスワードではログインできない');
r = await call('POST', '/api/login', null, { email: B.email, password: 'old-pass-bbb' });
ok(r.status === 200 && r.data.me && r.data.me.id === B.id, '旧版のパスワードでログインできる');
const cB = r.cookie.split(';')[0];
r = await call('GET', '/api/sync', cB);
ok(((r.data && r.data.events) || []).some((e) => e.title === '友達と飲み'), 'Bさんの予定が引き継がれる');
ok(!((r.data && r.data.events) || []).some((e) => e.title === '映画デート'), 'ほかの人（Aさん）の予定は見えない');
r = await call('POST', '/api/register', null, { email: B.email, password: 'new-pass-ccc', name: 'x' });
ok(r.status === 409, '旧版のメールアドレスで新しく登録しようとすると「登録済み」');
console.log('■ アカウントが見つからない古いログイン情報');
r = await call('GET', '/api/me', `mc_session=${tO}`);
ok(r.status === 200 && r.data.me === null, 'エラーにならず、ログアウト状態として開く');
ok(/Max-Age=0/.test(r.cookie), '古いログイン情報を消す');
console.log('■ 旧版のログイン情報でログアウト');
r = await call('POST', '/api/logout', `mc_session=${tA}`);
ok(r.status === 200, 'ログアウトできる');
// KV の削除に失敗した場合を想定して、旧版のログイン情報を書き戻しても使えないこと
const back = '/tmp/claude-0/s/329010631094/scratchpad/legacy-kv-back.json';
writeFileSync(back, JSON.stringify([{ key: `sess:${sha(tA)}`, value: JSON.stringify({ userId: A.id, email: A.email, exp: Date.now() + 86400000 }) }]));
execFileSync('npx', ['wrangler', 'kv', 'bulk', 'put', back, '--binding', 'MC', '--local'], { stdio: 'ignore' });
r = await call('GET', '/api/me', `mc_session=${tA}`);
ok(r.status === 200 && r.data.me === null, 'ログアウトしたログイン情報は、KV に残っていても使えない');
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
