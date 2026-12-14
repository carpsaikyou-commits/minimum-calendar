// AIシフト読み取りの実地テスト：node tools/ai-test.mjs <base> <image> <name> <year> <month> <expected(31文字)>
import { readFileSync } from 'node:fs';
const [base, img, name, year, month, expected] = process.argv.slice(2);
let cookie = '';
const call = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null) };
};
const r = Math.random().toString(36).slice(2, 7);
await call('POST', '/api/register', { email: `ai-${r}@example.com`, password: 'ai-test-pass', name });
const t0 = Date.now();
const type = img.endsWith('.png') ? 'image/png' : 'image/jpeg';
const res = await call('POST', '/api/shift/read', { images: [{ type, data: readFileSync(img).toString('base64') }], year: Number(year), month: Number(month), nameHint: name });
console.log('status', res.status, 'sec', ((Date.now() - t0) / 1000).toFixed(1), 'provider', res.data && res.data.provider);
if (res.status !== 200) { console.log(JSON.stringify(res.data).slice(0, 800)); process.exit(1); }
const d = res.data;
console.log('people:', d.people.map((p) => `${p.name}(${p.shifts.length})`).join(', '));
console.log('legend:', JSON.stringify(d.legend).slice(0, 300));
const me = d.people.find((p) => p.name.replace(/\s/g, '').includes(name)) || d.people[0];
const got = Array.from({ length: expected.length }, (_, i) => { const s = me.shifts.find((x) => x.day === i + 1 || (x.date && Number(x.date.slice(8)) === i + 1)); return s ? (s.label || '?').slice(0, 1) : '_'; }).join('');
let hit = 0; for (let i = 0; i < expected.length; i++) if (got[i] === expected[i]) hit++;
console.log('expected', expected); console.log('got     ', got);
console.log(`accuracy ${hit}/${expected.length}`);
console.log('sample', JSON.stringify(me.shifts.slice(0, 4)));
