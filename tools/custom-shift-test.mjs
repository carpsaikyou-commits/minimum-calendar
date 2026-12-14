// 勤務先別のカスタムシフト（記号・休憩・勤務先・共有）とワンタップ登録・AI読み取り連携のテスト
// 架空のアカウント・架空のシフト表のみを使う。AIの応答は、サーバーと同じ組み立て処理（normalize）で作った架空の結果に差し替える。
// node tools/custom-shift-test.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { normalize, cleanCodes } from '../src/worker/ai.js';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/cs';
mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };

// ---------- 1. 記号の自動変換（サーバー側の組み立て） ----------
console.log('■ 記号だけの表を、保存してある勤務時間に変換');
const CODES = cleanCodes([
  { code: 'A', name: '早番', start: '09:00', end: '18:20' }, { code: 'B', name: '中番', start: '10:30', end: '19:50' },
  { code: 'C', name: '遅番', start: '11:00', end: '20:20' }, { code: 'H', name: 'Hシフト', start: '10:00', end: '19:20' },
  { code: '休', name: '休日', off: true }, { code: 'toolong-code', name: 'x', start: '99:00' },
]);
ok(CODES.length === 6 && CODES[5].code === 'tool' && CODES[5].start === null, '記号は4文字まで・おかしな時刻は空にする');
const RAW = { year: 2026, month: 12, days: [15, 16, 17, 18, 19], weekdays: ['火', '水', '木', '金', '土'], legend: [], notes: '',
  people: [{ name: 'みお', cells: ['A', 'Ｃ', '休', 'h', 'D'], unsure: [] }, { name: 'たろう', cells: ['B', 'B', 'B', 'B', 'B'], unsure: [] }] };
const n1 = normalize(RAW, 2026, 12, CODES);
const mio = n1.people.find((p) => p.name === 'みお').shifts;
const at = (d) => mio.find((x) => x.date === d);
ok(at('2026-12-15').start === '09:00' && at('2026-12-15').end === '18:20' && at('2026-12-15').code === 'A', '15日：A → 9:00〜18:20');
ok(at('2026-12-16').start === '11:00' && at('2026-12-16').end === '20:20' && at('2026-12-16').code === 'C', '16日：全角の「Ｃ」→ 11:00〜20:20');
ok(at('2026-12-17').kind === 'off', '17日：休 → 休日');
ok(at('2026-12-18').start === '10:00' && at('2026-12-18').end === '19:20', '18日：小文字の「h」→ H 10:00〜19:20');
ok(at('2026-12-19').code === null && at('2026-12-19').start === null && at('2026-12-19').confidence < 0.7, '19日：未登録の「D」は時刻を推測せず、要確認にする');
ok(mio.slice(0, 4).every((x) => x.confidence >= 0.9), '登録済みの記号は「要確認」にしない');
const n0 = normalize(RAW, 2026, 12, []);
ok(n0.people[0].shifts[0].confidence < 0.7 && !n0.people[0].shifts[0].start, '記号が未登録なら、Aも時刻を推測しない');
const n2 = normalize({ ...RAW, people: [{ name: 'みお', cells: ['A 8:00-17:00', '', '', '', ''], unsure: [] }] }, 2026, 12, CODES);
ok(n2.people[0].shifts[0].start === '08:00' && n2.people[0].shifts[0].explicit, '表に時刻が書いてあれば、その時刻を使う');

// ---------- 2. サーバー：休憩・共有しない設定 ----------
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client();
await A.post('/api/register', { email: `csa-${rnd}@example.com`, password: 'password-a', name: 'みお' });
await B.post('/api/register', { email: `csb-${rnd}@example.com`, password: 'password-b', name: 'そら' });
const aId = (await A.get('/api/me')).data.me.id;
const bId = (await B.get('/api/me')).data.me.id;
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });
const rule = await A.put('/api/shift-shares', { targets: [{ type: 'user', id: bId }], level: 'full', from: '2026-12-01', auto: true });
ok(rule.status === 200, 'みお → そら にシフトを共有（今後も自動）');

console.log('■ 休憩・共有しない設定（サーバー）');
const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
const S1 = { id: sid(), kind: 'shift', title: '早番', date: '2026-12-01', endDate: '2026-12-01', allDay: false, start: '09:00', end: '18:20', cat: 'work', loc: '駅前店', memo: '', vis: 'private', meta: { short: 'A', color: 'yellow', isOff: false, brk: 60 }, src: 'shift' };
const S2 = { ...S1, id: sid(), date: '2026-12-02', endDate: '2026-12-02', meta: { short: 'A', color: 'yellow', isOff: false, brk: 99999, noShare: true } };
await A.post('/api/events/batch', { ops: [S1, S2].map((event) => ({ op: 'upsert', event })) });
let mine = (await A.get('/api/sync')).data.events;
ok(mine.find((e) => e.id === S1.id)?.meta.brk === 60, '休憩60分を保存');
ok(mine.find((e) => e.id === S2.id)?.meta.brk === undefined && mine.find((e) => e.id === S2.id)?.meta.noShare === true, 'おかしな休憩時間は保存しない・「共有しない」を保存');
let seen = (await B.get('/api/sync')).data.events.filter((e) => e.owner === aId);
ok(seen.some((e) => e.id === S1.id && e.meta.brk === 60), 'そら：共有されたシフトが見える（休憩時間も）');
ok(!seen.some((e) => e.id === S2.id), 'そら：「共有しない」のシフトは見えない');
await A.post('/api/events/batch', { ops: [{ op: 'upsert', event: { ...S2, meta: { short: 'A', color: 'yellow', isOff: false } } }] });
seen = (await B.get('/api/sync')).data.events.filter((e) => e.owner === aId);
ok(seen.some((e) => e.id === S2.id), '「共有する」に戻すと、そらにも表示される');

// ---------- 3. 画面 ----------
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const [ck, cv] = A.cookie().split('=');
await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_ai_consent', '1'); });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const sent = [];
await page.route('**/api/config', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ai: { provider: 'workers-ai', name: 'Cloudflare Workers AI', model: 'x' }, google: false, mailReset: false }) }));
await page.route('**/api/shift/read', (r) => {
  const body = JSON.parse(r.request().postData() || '{}');
  sent.push(body);
  const res = normalize(RAW, body.year, body.month, cleanCodes(body.codes));
  r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...res, provider: 'workers-ai' }) });
});
await page.goto(BASE + '/');
await page.waitForSelector('.fab');
await page.waitForTimeout(600);
const syncMine = async () => (await A.get('/api/sync')).data.events.filter((e) => e.kind === 'shift');

console.log('■ 記号のセット（A・B・C・H・休）を追加');
await page.click('nav >> text=シフト');
await page.waitForSelector('.shift-grid');
await page.click('text=記号のセット（A・B・C・H・休）をまとめて追加');
await page.waitForSelector('.sheet >> text=記号のセットを追加');
await page.fill('.sheet input[placeholder^="例：駅前店"]', '駅前店');
await page.selectOption('.sheet select', '60');
ok(await page.isVisible('.sheet >> text=9:00〜18:20・休憩1時間'), 'Aは 9:00〜18:20・休憩1時間');
ok(!(await page.isChecked('.sheet label.rowi:has-text("見本のテンプレートを外す") input')), '今あるテンプレートは勝手に消さない（「見本を外す」は初期状態でオフ）');
await page.click('.sheet label.rowi:has-text("見本のテンプレートを外す") .switch');
ok(await page.isChecked('.sheet label.rowi:has-text("見本のテンプレートを外す") input'), '本人が選べば見本を外せる');
await page.screenshot({ path: `${OUT}/01-set.png` });
await page.click('.sheet button.btn.primary:has-text("追加する")');
await page.waitForTimeout(500);
const rows = await page.$$eval('.tpl-row .ttl', (els) => els.map((e) => e.textContent));
ok(['早番', '中番', '遅番', 'Hシフト', '休日'].every((n) => rows.includes(n)), `テンプレートに5つ追加：${rows.join('・')}`);
ok(!rows.includes('夜勤'), '見本のテンプレート（夜勤など）を外せる');
const subA = await page.textContent('.tpl-row:has-text("早番") .sub');
ok(subA.includes('9:00〜18:20') && subA.includes('休憩1時間'), `一覧で記号・時間・休憩がわかる：${subA}`);
const bgA = await page.$eval('.tpl-row:has-text("早番") .sw', (e) => getComputedStyle(e).backgroundColor);
const bgOff = await page.$eval('.tpl-row:has-text("休日") .sw', (e) => getComputedStyle(e).backgroundColor);
ok(bgA === 'rgb(242, 229, 197)', `A は淡いイエロー：${bgA}`);
ok(bgOff === 'rgb(241, 241, 244)', `休 はライトグレー：${bgOff}`);

console.log('■ カレンダーでワンタップ登録');
await page.goto(BASE + '/?d=2026-12-21');
await page.waitForSelector('.quick');
const chipA = page.locator('.quick .tchip:has-text("早番")');
const chipTxt = await chipA.textContent();
ok(chipTxt.includes('A') && chipTxt.includes('9:00〜18:20'), `ワンタップの候補に記号・シフト名・勤務時間が出る：${chipTxt}`);
await page.screenshot({ path: `${OUT}/02-quick.png` });
await chipA.click();
await page.waitForTimeout(1500);
let ss = await syncMine();
let e21 = ss.find((e) => e.date === '2026-12-21');
ok(e21 && e21.start === '09:00' && e21.end === '18:20' && e21.meta.short === 'A' && e21.meta.brk === 60 && e21.loc === '駅前店', `タップだけで 9:00〜18:20（休憩60分・駅前店）が登録される ${JSON.stringify(e21 && { s: e21.start, e: e21.end, m: e21.meta, l: e21.loc, d: e21.date })}`);
seen = (await B.get('/api/sync')).data.events.filter((e) => e.owner === aId);
ok(seen.some((e) => e.date === '2026-12-21' && e.title === '早番'), '共有相手（そら）のカレンダーにも自動で反映');
await page.click('.quick .tchip:has-text("遅番")');
await page.waitForTimeout(1500);
ss = await syncMine();
ok(ss.filter((e) => e.date === '2026-12-21').length === 1 && ss.find((e) => e.date === '2026-12-21').start === '11:00', `別の記号をタップすると置き換わる（重複しない）${JSON.stringify(ss.filter((e) => e.date === '2026-12-21').map((e) => [e.title, e.start]))}`);
seen = (await B.get('/api/sync')).data.events.filter((e) => e.owner === aId && e.date === '2026-12-21');
ok(seen.length === 1 && seen[0].title === '遅番', '変更もそらに反映');

console.log('■ シフト画面でまとめて登録');
await page.click('nav >> text=シフト');
await page.waitForSelector('.shift-grid');
// 12月へ
for (let i = 0; i < 3 && !(await page.textContent('.shift-card .ym')).includes('12'); i++) await page.click('.shift-card [aria-label="次の月"]');
await page.click('.shift-card .seg button:has-text("まとめて")');
await page.click('.sday:not(.out):has(.n:text-is("28"))');
await page.click('.sday:not(.out):has(.n:text-is("29"))');
await page.click('.sday:not(.out):has(.n:text-is("30"))');
await page.click('.palette .tchip:has-text("Hシフト")');
await page.waitForTimeout(1500);
ss = await syncMine();
ok(['2026-12-28', '2026-12-29', '2026-12-30'].every((d) => ss.find((e) => e.date === d && e.start === '10:00' && e.end === '19:20')), '3日を選んで H をタップ → まとめて 10:00〜19:20');
await page.click('.pick-quick .chip:has-text("土日祝")');
const pickedN = await page.$$eval('.sday.multi', (els) => els.length);
ok(pickedN >= 8, `「土日祝」で休みの日をまとめて選べる：${pickedN}日`);
await page.click('.palette .tchip:has-text("休日")');
await page.waitForTimeout(1500);
ss = await syncMine();
ok(ss.some((e) => e.date === '2026-12-27' && e.meta.isOff && e.allDay), '日曜日に「休日（終日）」が入る');
const hours = await page.textContent('.shift-card .stat:has-text("勤務時間") .v');
// 12/1 A 9:00〜18:20 休憩60分 → 8:20、12/2 A 休憩なし → 9:20、12/21 C 休憩60分 → 8:20、12/28〜30 H 休憩60分 → 8:20×3 ＝ 51時間
ok(hours && hours.startsWith('51'), `勤務時間は休憩を除いて計算：${hours}`);
await page.screenshot({ path: `${OUT}/03-shift.png`, fullPage: false });

console.log('■ テンプレートの編集（共有しない）');
await page.click('.shift-card .seg button:has-text("1日ずつ")');
await page.click('.tpl-row:has-text("Hシフト")');
await page.waitForSelector('.sheet input[aria-label="シフト記号"]');
ok(await page.inputValue('.sheet input[aria-label="シフト記号"]') === 'H', '記号・シフト名・時間・休憩・カラー・勤務先・共有を編集できる');
await page.click('.sheet .seg button:has-text("自分だけ")');
await page.screenshot({ path: `${OUT}/04-editor.png` });
await page.click('.sheet .sheet-f button:has-text("保存する")');
await page.waitForSelector('text=登録済みのシフトにも反映しますか？');
await page.click('.sheet-f button:has-text("反映する")');
await page.waitForTimeout(1800);
seen = (await B.get('/api/sync')).data.events.filter((e) => e.owner === aId);
ok(!seen.some((e) => e.date === '2026-12-28'), '「自分だけ」にすると、そらから見えなくなる');
ok(seen.some((e) => e.date === '2026-12-21'), 'ほかのシフトは共有されたまま');

console.log('■ 同じ勤務先に同じ記号は作れない');
await page.click('.sec:has-text("テンプレート") button:has-text("追加")');
await page.waitForSelector('.sheet input[aria-label="シフト記号"]');
await page.fill('.sheet input[aria-label="シフト記号"]', 'ａ');
await page.fill('.sheet input[placeholder="例：早番"]', '別の早番');
await page.fill('.sheet input[placeholder^="例：駅前店"]', '駅前店');
await page.click('.sheet .sheet-f button:has-text("保存する")');
ok(await page.isVisible('.sheet .err:has-text("同じ記号")'), '全角小文字「ａ」も A と同じ記号として重複を防ぐ');
await page.fill('.sheet input[placeholder^="例：駅前店"]', '本店');
await page.click('.sheet .sheet-f button:has-text("保存する")');
await page.waitForTimeout(400);
ok(!(await page.isVisible('.sheet input[aria-label="シフト記号"]')), '別の勤務先なら同じ記号を使える');
await page.waitForSelector('.wp-pick');
ok(await page.isVisible('.wp-pick .chip:has-text("本店")'), '勤務先が2つになると、切り替えが出る');
await page.click('.wp-pick .chip:has-text("本店")');
const pal = await page.$$eval('.palette .tchip .s', (els) => els.map((e) => e.textContent));
ok(pal.includes('ａ') && !pal.includes('A'), `本店では本店の記号だけ：${pal.join(' ')}`);
await page.click('.wp-pick .chip:has-text("すべて")');

console.log('■ シフト表の読み取り（記号だけの表）');
await page.click('.ai-card');
await page.waitForSelector('.src-btn');
ok(await page.isVisible('text=どの勤務先のシフト表？'), '勤務先が2つ以上あると、どの勤務先の表かを選べる');
await page.click('.sheet .chips .chip:text-is("駅前店")');
await page.click('.src-btn:has-text("テキスト")');
await page.fill('textarea', 'みお　A Ｃ 休 h D\nたろう　B B B B B');
await page.click('.sheet-f button:has-text("読み取る")');
await page.waitForSelector('text=あなたはどの人？');
const codesSent = (sent[0] && sent[0].codes || []).map((c) => c.code);
ok(['A', 'B', 'C', 'H', '休'].every((c) => codesSent.includes(c)) && !codesSent.includes('ａ'), `登録済みの記号（駅前店）を一緒に送る：${codesSent.join(' ')}`);
await page.click('.person:has-text("みお")');
await page.waitForSelector('.pv-row');
const rowTxt = async (d) => page.$eval(`.pv-row[data-d="${d}"]`, (el) => ({ sel: el.querySelector('select').selectedOptions[0].textContent, t: [...el.querySelectorAll('input[type=time]')].map((i) => i.value) }));
let r15 = await rowTxt('2026-12-15');
ok(r15.sel.includes('早番') && r15.t.join('-') === '09:00-18:20', `15日：A → 早番 9:00〜18:20（${r15.sel}）`);
let r16 = await rowTxt('2026-12-16');
ok(r16.sel.includes('遅番') && r16.t.join('-') === '11:00-20:20', '16日：C → 遅番 11:00〜20:20');
let r17 = await rowTxt('2026-12-17');
ok(r17.sel.includes('休日') && r17.t.length === 0, '17日：休 → 休日');
let r18 = await rowTxt('2026-12-18');
ok(r18.sel.includes('Hシフト') && r18.t.join('-') === '10:00-19:20', '18日：H → 10:00〜19:20');
ok(await page.isVisible('.unreg:has-text("未登録の記号があります")'), '未登録の記号「D」を知らせる');
ok(await page.isDisabled('.sheet-f button.btn.primary'), '勤務時間を設定するまで、そのままでは登録できない');
await page.screenshot({ path: `${OUT}/05-unreg.png` });
await page.click('.unreg .codes button:has-text("D")');
await page.waitForSelector('.sheet >> text=記号「D」を登録');
ok(await page.inputValue('.sheet input[aria-label="シフト記号"]') === 'D', '記号「D」が入った状態で開く');
await page.click('.sheet:has-text("記号「D」を登録") .sheet-f button:has-text("保存する")');
ok(await page.isVisible('.sheet .err:has-text("勤務時間を入力")'), '時刻は推測で入れない（入力を促す）');
const times = page.locator('.sheet:has-text("記号「D」を登録") input[type=time]');
await times.nth(0).fill('13:00');
await times.nth(1).fill('22:00');
await page.click('.sheet:has-text("記号「D」を登録") .sheet-f button:has-text("保存する")');
await page.waitForTimeout(500);
const r19 = await rowTxt('2026-12-19');
ok(r19.sel.includes('Dシフト') && r19.t.join('-') === '13:00-22:00', `保存すると、同じ記号の日に反映：${r19.sel}`);
ok(!(await page.isVisible('.unreg')), '未登録の記号がなくなる');
await page.screenshot({ path: `${OUT}/06-preview.png` });
await page.click('.sheet-f button:has-text("まとめて登録")');
await page.waitForSelector('text=件のシフトを登録しました');
await page.waitForTimeout(1500);
ss = await syncMine();
console.log('   ', JSON.stringify(ss.filter((e) => e.date >= '2026-12-15' && e.date <= '2026-12-19').map((e) => [e.date, e.title, e.start, e.meta.short])));
ok(ss.find((e) => e.date === '2026-12-15')?.start === '09:00' && ss.find((e) => e.date === '2026-12-19')?.start === '13:00' && ss.find((e) => e.date === '2026-12-19')?.meta.short === 'D', 'AIの読み取り結果をまとめて登録');
ok(!JSON.stringify(ss).includes('たろう'), '他の人（たろう）の情報は保存しない');
seen = (await B.get('/api/sync')).data.events.filter((e) => e.owner === aId);
ok(seen.some((e) => e.date === '2026-12-19' && e.title === 'Dシフト'), 'AIでの一括登録も、そらのカレンダーに自動で反映');
ok(errors.length === 0, `画面のエラーなし ${errors.join(' / ')}`);

await browser.close();
console.log(`\n結果：${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
