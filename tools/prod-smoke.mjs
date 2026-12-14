// 本番の動作確認（テスト用アカウントを作り、最後に削除する）：node tools/prod-smoke.mjs <base> [image]
import { readFileSync } from 'node:fs';
const [base, img] = process.argv.slice(2);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
let cookie = '';
const call = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
};
const page = await fetch(base + '/');
const html = await page.text();
ok(page.status === 200 && /app-[A-Z0-9]+\.js/.test(html), 'トップページ（新版）が表示される');
ok(/script-src 'self'/.test(page.headers.get('content-security-policy') || ''), 'セキュリティ用のヘッダーがある');
for (const p of ['/manifest.webmanifest', '/sw.js', '/privacy']) { const r = await fetch(base + p); ok(r.status === 200, `${p} が開ける`); }
ok((await call('GET', '/api/me')).data?.me === null, '未ログインは me: null');
ok((await call('GET', '/api/config')).status === 200, '設定（AIの有無など）を取得できる');
ok((await fetch(base + '/api/events/batch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 403, 'CSRF 対策（x-mc なしは拒否）');
const r = Math.random().toString(36).slice(2, 8);
const pw = 'smoke-' + r + '-pass';
let x = await call('POST', '/api/register', { email: `smoke-${r}@example.com`, password: pw, name: '確認用' });
ok(x.status === 201, 'アカウント登録（データベースが動いている）');
x = await call('GET', '/api/sync');
ok(x.status === 200 && x.data.full, '同期できる');
x = await call('POST', '/api/events/batch', { ops: [{ op: 'upsert', event: { id: 'smoke-' + r, title: '確認用の予定', date: '2026-12-20', endDate: '2026-12-20', allDay: true, cat: 'private', vis: 'private' } }] });
ok(x.status === 200 && x.data.results[0].status === 'ok', '予定を保存できる');
x = await call('GET', '/api/sync');
ok(x.data.events.some((e) => e.title === '確認用の予定'), '保存した予定を読み込める');
x = await call('POST', '/api/groups', { name: '確認用', kind: 'work' });
ok(x.status === 200 || x.status === 201, '職場グループを作れる');
const gid = x.data && x.data.id;
x = await call('POST', `/api/groups/${gid}/invites`, {});
ok((x.status === 200 || x.status === 201) && x.data && (x.data.url || x.data.token), '招待リンクを作れる');
x = await call('GET', '/api/push/key');
ok(x.status === 200 && x.data && x.data.key, '通知用の公開鍵がある');
if (img) {
  const t0 = Date.now();
  x = await call('POST', '/api/shift/read', { images: [{ type: 'image/jpeg', data: readFileSync(img).toString('base64') }], year: 2027, month: 1, nameHint: 'さくら' });
  const me = x.data && x.data.people && x.data.people.find((p) => p.name.includes('さくら'));
  ok(x.status === 200 && me && me.shifts.length === 31, `AIシフト読み取りが動く（${((Date.now() - t0) / 1000).toFixed(0)}秒）`);
}
x = await call('POST', '/api/account/delete', { password: pw });
ok(x.status === 200, '確認用アカウントを削除');
cookie = '';
x = await call('POST', '/api/login', { email: `smoke-${r}@example.com`, password: pw });
ok(x.status === 401, '削除したアカウントではログインできない');
console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
