// テキスト貼り付けでの読み取りテスト
const base = process.argv[2];
let cookie = '';
const call = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null) };
};
const exp = '休早早遅休中中早休遅遅休早中休早早遅休中中早休遅遅休早中休早早';
const W = '金土日月火水木';
const names = { 早: '早番 9:00〜18:00', 中: '中番 10-19', 遅: '遅番（12時〜21時）', 休: '休み' };
let text = 'お疲れさまです！1月のシフトです🙏\nさくらさん\n';
for (let d = 1; d <= 31; d++) text += `1/${d}(${W[(d - 1) % 7]}) ${names[exp[d - 1]]}\n`;
text += '\n山田さん：1/1早 1/2早 1/3休（※山田さんの分は別途）\nよろしくお願いします';
const r = Math.random().toString(36).slice(2, 7);
await call('POST', '/api/register', { email: `tx-${r}@example.com`, password: 'ai-test-pass', name: 'さくら' });
const t0 = Date.now();
const res = await call('POST', '/api/shift/read', { images: [], text, year: 2027, month: 1, nameHint: 'さくら' });
console.log('status', res.status, 'sec', ((Date.now() - t0) / 1000).toFixed(1));
if (res.status !== 200) { console.log(JSON.stringify(res.data).slice(0, 600)); process.exit(1); }
const me = res.data.people.find((p) => p.name.includes('さくら')) || res.data.people[0];
console.log('people:', res.data.people.map((p) => `${p.name}(${p.shifts.length})`).join(', '));
const got = Array.from({ length: 31 }, (_, i) => { const s = me.shifts.find((x) => x.day === i + 1); return s ? (s.label || '?').slice(0, 1) : '_'; }).join('');
let hit = 0; for (let i = 0; i < 31; i++) if (got[i] === exp[i]) hit++;
console.log('expected', exp); console.log('got     ', got); console.log(`accuracy ${hit}/31`);
console.log('sample', JSON.stringify(me.shifts.slice(0, 4)));
