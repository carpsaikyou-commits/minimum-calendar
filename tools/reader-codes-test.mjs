// シフト表の読み取り：記号（A・B・C・H）の勤務時間・休憩を、読み取ったあとにまとめて登録 → 次回からは自動で入る
// 架空のアカウント・架空のシフト表のみを使う。AIの応答は、サーバーと同じ組み立て処理（normalize）で作った架空の結果に差し替える。
// node tools/reader-codes-test.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { normalize, cleanCodes } from '../src/worker/ai.js';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/rc';
mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), cookie: () => cookie };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client();
const pw = 'reader-codes-' + rnd;
await A.post('/api/register', { email: `rc-${rnd}@example.com`, password: pw, name: 'みお' });

// 1月：記号だけの表（7日だけ「A 9:00-15:00」と時刻つき＝早上がり）。たろうは他の人
const RAW1 = { year: 2027, month: 1, days: [4, 5, 6, 7, 8, 9, 10], weekdays: ['月', '火', '水', '木', '金', '土', '日'], legend: [], notes: '',
  people: [{ name: 'みお', cells: ['A', 'B', 'C', 'H', '休', 'A', 'A 9:00-15:00'], unsure: [] }, { name: 'たろう', cells: ['B', 'B', 'B', 'B', 'B', 'B', 'B'], unsure: [] }] };
// 2月：もう一度読み取る（登録した記号で自動で入る）
const RAW2 = { year: 2027, month: 2, days: [1, 2, 3, 4], weekdays: ['月', '火', '水', '木'], legend: [], notes: '',
  people: [{ name: 'みお', cells: ['C', 'H', '休', 'B'], unsure: [] }, { name: 'たろう', cells: ['A', 'A', 'A', 'A'], unsure: [] }] };
let raw = RAW1;

const browser = await chromium.launch({ args: ['--lang=ja-JP'], env: { ...process.env, LANG: 'ja_JP.UTF-8', LANGUAGE: 'ja' } });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const [ck, cv] = A.cookie().split('=');
await ctx.addCookies([{ name: ck, value: cv, url: BASE }]);
await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); localStorage.setItem('mc2_ai_consent', '1'); localStorage.setItem('mc2_first_ai', '1'); });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const sent = [];
await page.route('**/api/config', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ai: { provider: 'workers-ai', name: 'Cloudflare Workers AI', model: 'x' }, google: false, mailReset: false }) }));
await page.route('**/api/shift/read', (r) => {
  const body = JSON.parse(r.request().postData() || '{}');
  sent.push(body);
  r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...normalize(raw, body.year, body.month, cleanCodes(body.codes)), provider: 'workers-ai' }) });
});
const rowTxt = (d) => page.$eval(`.pv-row[data-d="${d}"]`, (el) => ({ sel: el.querySelector('select').selectedOptions[0].textContent, t: [...el.querySelectorAll('input[type=time]')].map((i) => i.value), txt: el.textContent }));
const openReader = async (ym) => {
  await page.click('.ai-card');
  await page.waitForSelector('.src-btn');
  await page.fill('.sheet input[type=month]', ym);
};
const readText = async () => {
  await page.click('.src-btn:has-text("テキスト")');
  await page.fill('textarea', 'みお / たろう のシフト表（架空）');
  await page.click('.sheet-f button:has-text("読み取る")');
  await page.waitForSelector('text=あなたはどの人？');
  await page.click('.person:has-text("みお")');
  await page.waitForSelector('.pv-row');
};

try {
  // ログインの確認（/api/me）が終わってから操作する（遠いサーバーだと少し時間がかかる）
  await Promise.all([page.waitForResponse((r) => r.url().includes('/api/me') && r.status() === 200), page.goto(BASE + '/')]);
  await page.waitForSelector('.fab');
  await page.waitForTimeout(500);
  await page.click('nav >> text=シフト');
  await page.waitForSelector('.shift-grid');

  console.log('■ 読み取る前：記号の時間をまだ登録していない');
  await openReader('2027-01');
  ok(await page.isVisible('text=記号（A・B・C・Hなど）の勤務時間と休憩を先に登録する'), '記号を先に登録できる案内が出る（未登録のときだけ）');
  await page.click('text=記号（A・B・C・Hなど）の勤務時間と休憩を先に登録する');
  await page.waitForSelector('.sheet >> text=記号のセットを追加');
  ok(true, '案内から「記号のセットを追加」がひらく');
  await page.goBack();
  await page.waitForTimeout(500);

  console.log('■ 読み取ったあとに、記号の時間をまとめて登録');
  await readText();
  ok(await page.isVisible('.unreg:has-text("未登録の記号があります")'), '未登録の記号（A・B・C・H）を知らせる');
  ok(await page.isDisabled('.sheet-f button.btn.primary'), '勤務時間を設定するまで登録できない');
  const bulk = page.locator('.unreg button.btn.primary');
  ok((await bulk.textContent()).includes('A・B・C・H'), `まとめて登録のボタン：${(await bulk.textContent()).trim()}`);
  await page.screenshot({ path: `${OUT}/01-unreg.png` });
  await bulk.click();
  await page.waitForSelector('.sheet >> text=記号の時間をまとめて登録');
  const val = async (code, what) => page.inputValue(`.cs-row[data-code="${code}"] input[aria-label="記号 ${code} の${what}"]`);
  ok(await val('A', '開始') === '09:00' && await val('A', '終了') === '18:20', 'A：9:00〜18:20（その日だけの「9:00-15:00」は使わない）');
  ok(await val('B', '開始') === '10:30' && await val('B', '終了') === '19:50', 'B：10:30〜19:50');
  ok(await val('C', '開始') === '11:00' && await val('C', '終了') === '20:20', 'C：11:00〜20:20');
  ok(await val('H', '開始') === '10:00' && await val('H', '終了') === '19:20', 'H：10:00〜19:20');
  ok(await page.isVisible('.cs-row[data-code="A"] .warn-t'), '表に時刻がない記号は「見本の時間です」と知らせる');
  ok(!(await page.isVisible('.cs-row[data-code="休"]')), '「休」は登録済みの休みとして自動で変換（一覧に出ない）');
  await page.selectOption('.sheet label.field:has-text("休憩時間（まとめて設定）") select', '60');
  ok(await page.inputValue('.cs-row[data-code="C"] select[aria-label="記号 C の休憩"]') === '60', '休憩をまとめて1時間に');
  ok((await page.textContent('.cs-row[data-code="A"] .cs-sub')).includes('実働 8時間20分'), 'A の実働 8時間20分（休憩を除く）');
  await page.selectOption('.cs-row[data-code="H"] select[aria-label="記号 H の休憩"]', '45');
  ok(await page.isVisible('.sheet >> text=名前が同じ見本'), '同じ名前の見本（早番など）は外すと知らせる');
  await page.screenshot({ path: `${OUT}/02-bulk.png` });
  await page.click('.sheet-f button:has-text("4つの記号を登録して反映")');
  await page.waitForTimeout(600);
  let r = await rowTxt('2027-01-04');
  ok(r.sel.includes('早番') && r.t.join('-') === '09:00-18:20' && r.txt.includes('休憩1時間'), `4日：A → 早番 9:00〜18:20・休憩1時間（${r.sel}）`);
  r = await rowTxt('2027-01-07');
  ok(r.t.join('-') === '10:00-19:20' && r.txt.includes('休憩45分'), '7日：H → 10:00〜19:20・休憩45分');
  r = await rowTxt('2027-01-08');
  ok(r.sel.includes('休み') && r.t.length === 0, '8日：休 → 休み');
  r = await rowTxt('2027-01-10');
  ok(r.sel.includes('早番') && r.t.join('-') === '09:00-15:00' && r.txt.includes('いつもの 9:00〜18:20 にする'), '10日：表に書かれた時刻（9:00〜15:00）を使い、いつもの時間に戻すボタンを出す');
  ok(!(await page.isVisible('.unreg')), '未登録の記号がなくなる');
  await page.screenshot({ path: `${OUT}/03-preview.png` });
  await page.click('.sheet-f button:has-text("まとめて登録")');
  await page.waitForSelector('text=件のシフトを登録しました');
  await page.waitForTimeout(1500);

  let ev = (await A.get('/api/sync')).data;
  const sh = (d) => ev.events.find((e) => e.kind === 'shift' && e.date === d);
  ok(sh('2027-01-04')?.start === '09:00' && sh('2027-01-04')?.end === '18:20' && sh('2027-01-04')?.meta.brk === 60 && sh('2027-01-04')?.meta.short === 'A', 'サーバー：A 9:00〜18:20・休憩60分');
  ok(sh('2027-01-07')?.meta.brk === 45 && sh('2027-01-07')?.meta.short === 'H', 'サーバー：H は休憩45分');
  ok(sh('2027-01-10')?.end === '15:00', 'サーバー：10日は表のとおり 15:00 まで');
  ok(sh('2027-01-08')?.allDay && sh('2027-01-08')?.meta.isOff, 'サーバー：8日は休み');
  const tpl = ev.settings.templates;
  ok(['A', 'B', 'C', 'H'].every((c) => tpl.some((t) => t.short === c)), `記号のテンプレートを保存：${tpl.map((t) => t.short).join(' ')}`);
  ok(!tpl.some((t) => ['early', 'middle', 'late'].includes(t.id)) && tpl.some((t) => t.id === 'off'), '使っていない同名の見本だけ外す（「休み」は使ったので残す）');
  const col = (c) => (tpl.find((t) => t.short === c) || {}).color;
  ok(col('A') === 'yellow' && col('B') === 'green' && col('C') === 'blue', `外した見本の色を使う：A ${col('A')}・B ${col('B')}・C ${col('C')}・H ${col('H')}`);
  ok(new Set(tpl.map((t) => t.color)).size === tpl.length, '記号どうしで色が重ならない');
  ok(!JSON.stringify(ev.events).includes('たろう'), '他の人（たろう）の情報は保存しない');
  await page.click('.sheet-f button:has-text("閉じる")');
  await page.waitForTimeout(400);

  console.log('■ 次の月：記号だけの表でも、時間・休憩が自動で入る');
  raw = RAW2;
  await openReader('2027-02');
  ok(!(await page.isVisible('text=記号（A・B・C・Hなど）の勤務時間と休憩を先に登録する')), '登録後は、記号の案内を出さない');
  await readText();
  const codes = (sent.at(-1).codes || []).map((c) => c.code);
  ok(['A', 'B', 'C', 'H'].every((c) => codes.includes(c)), `登録した記号を一緒に送る：${codes.join(' ')}`);
  ok(!(await page.isVisible('.unreg')), '未登録の記号はない');
  r = await rowTxt('2027-02-01');
  ok(r.sel.includes('遅番') && r.t.join('-') === '11:00-20:20' && r.txt.includes('休憩1時間'), `1日：C → 遅番 11:00〜20:20・休憩1時間（${r.sel}）`);
  r = await rowTxt('2027-02-02');
  ok(r.t.join('-') === '10:00-19:20' && r.txt.includes('休憩45分'), '2日：H → 10:00〜19:20・休憩45分');
  ok(await page.isEnabled('.sheet-f button.btn.primary'), 'そのまま登録できる');
  await page.screenshot({ path: `${OUT}/04-next.png` });
  await page.click('.sheet-f button:has-text("まとめて登録")');
  await page.waitForSelector('text=件のシフトを登録しました');
  await page.waitForTimeout(1500);
  ev = (await A.get('/api/sync')).data;
  ok(sh('2027-02-04')?.start === '10:30' && sh('2027-02-04')?.meta.brk === 60, 'サーバー：2月4日 B 10:30〜・休憩60分');
  ok(errors.length === 0, `画面のエラーなし ${errors.join(' / ')}`);
} catch (e) {
  failN++;
  console.log('  ✗ 途中で止まりました：', e.message.split('\n')[0]);
  await page.screenshot({ path: `${OUT}/fail.png` }).catch(() => {});
} finally {
  await browser.close();
  await A.post('/api/account/delete', { password: pw });
}
console.log(`\n結果：${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
