// シフト共有の画面テスト（2人の架空アカウント）：node tools/shift-share-ui-test.mjs <base> <outDir>
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/ss';
mkdirSync(OUT, { recursive: true });
const host = new URL(BASE).hostname;
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { failN++; console.log('  ✗', m); } };
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
  return { call, cookie: () => cookie, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b) };
}
const rnd = Math.random().toString(36).slice(2, 8);
const A = client(), B = client();
// 日付は実行した日から決める（「共通の休み」などは今日以降の日にだけ出るため）。月末が近いときは来月の2日から使う
const WDJ = '日月火水木金土';
const J0 = new Date(Date.now() + 9 * 3600000);
const dayAt = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const plus = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return dayAt(y, m - 1, d + n); };
const TODAY = dayAt(J0.getUTCFullYear(), J0.getUTCMonth(), J0.getUTCDate());
const NEXT = plus(TODAY, 7).slice(0, 7) !== TODAY.slice(0, 7);
const D15 = NEXT ? dayAt(J0.getUTCFullYear(), J0.getUTCMonth() + 1, 2) : plus(TODAY, 1);
const D16 = plus(D15, 1), D17 = plus(D15, 2), D18 = plus(D15, 3), D21 = plus(D15, 6);
const L = (iso) => `${+iso.slice(5, 7)}月${+iso.slice(8, 10)}日`;
const MD = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}（${WDJ[new Date(iso + 'T00:00:00Z').getUTCDay()]}）`;
const LATER = (() => { const [y, m] = D15.split('-').map(Number); return dayAt(y, m, 20); })(); // 次の月の20日（シフトのない月）
const goBase = async (page) => { if (NEXT) { await page.click('.icon-btn.nav[aria-label="次の月"]'); await page.waitForTimeout(700); } };
await A.post('/api/register', { email: `uia-${rnd}@example.com`, password: 'password-a', name: 'あおい' });
await B.post('/api/register', { email: `uib-${rnd}@example.com`, password: 'password-b', name: 'ゆうと' });
const g = (await A.post('/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await A.post(`/api/groups/${g.id}/invites`, { role: 'viewer' })).data;
await B.post('/api/invites/accept', { token: inv.url.split('/i/')[1] });
const sid = () => `s${rnd}${Math.random().toString(36).slice(2, 9)}`;
const sh = (date, title, start, end, color, off) => ({ op: 'upsert', event: { id: sid(), kind: 'shift', title, date, endDate: date, allDay: !start, start: start || '', end: end || '', cat: off ? 'holiday' : 'work', loc: '駅前店', vis: 'private', meta: { short: title.slice(0, 1), color, isOff: !!off }, src: 'shift' } });
await A.post('/api/events/batch', { ops: [sh(D15, '早番', '09:00', '18:00', 'blue'), sh(D16, '休み', null, null, 'gray', true), sh(D17, '夜勤', '22:00', '07:00', 'purple'), sh(D21, '早番', '09:00', '18:00', 'blue')] });
await B.post('/api/events/batch', { ops: [sh(D15, '遅番', '12:00', '20:00', 'orange'), sh(D16, '休み', null, null, 'gray', true), sh(D17, '早番', '09:00', '17:00', 'green'), sh(D21, '休み', null, null, 'gray', true)] });

const browser = await chromium.launch();
const errors = [];
const open = async (cl) => {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  await ctx.addCookies([{ name: 'mc_session', value: cl.cookie().split('=')[1], domain: host, path: '/' }]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const skip = await page.$('.sheet button:has-text("スキップ")'); if (skip) { await skip.click(); await page.waitForTimeout(500); }
  return { ctx, page };
};
const wait = (p, ms = 450) => p.waitForTimeout(ms);
// 保存が終わるまで待つ（遠い場所からの確認では数秒かかる）
const saved = async (pg) => { await wait(pg, 600); await pg.waitForFunction(() => !document.body.innerText.includes('保存中') && !document.body.innerText.includes('停止中'), null, { timeout: 20000 }).catch(() => {}); await wait(pg, 600); };
const tab = (p, i) => p.click(`.tabbar button >> nth=${i}`);

console.log('■ 共有する側（あおい）');
const a = await open(A);
await tab(a.page, 2); await wait(a.page, 600);
ok(await a.page.isVisible('.page-head .share-btn'), 'シフト画面の右上に「共有」ボタン');
ok((await a.page.textContent('.sharing-now')).includes('自分だけ'), '初期状態は「自分だけが見られます」');
await a.page.screenshot({ path: `${OUT}/s01-shift.png` });
await a.page.click('.page-head .share-btn'); await wait(a.page, 500);
ok(await a.page.isVisible('.sheet .opts'), '共有の設定画面（相手・情報・期間・自動共有）');
ok(!(await a.page.isVisible('.sheet .share-form .chip.on')), '相手は最初どれも選ばれていない（明示的に選ぶ）');
await a.page.click('.sheet .share-form .chip:has-text("ゆうと")'); await wait(a.page, 200);
ok((await a.page.textContent('.sheet .share-summary')).includes('ゆうとさんに'), '共有内容の確認文が出る');
await a.page.screenshot({ path: `${OUT}/s02-sheet.png` });
await a.page.click('.sheet-f .btn.primary'); await saved(a.page);
ok((await a.page.textContent('.sheet')).includes('いま共有している相手'), '保存後、共有中の相手を一覧で確認できる');
await a.page.screenshot({ path: `${OUT}/s03-list.png` });
await a.page.keyboard.press('Escape'); await wait(a.page, 500);
ok((await a.page.textContent('.sharing-now')).includes('ゆうとさんに共有中'), 'シフト画面に「ゆうとさんに共有中（今後も自動）」');
ok((await a.page.textContent('.share-btn')).includes('1'), '共有ボタンに件数');

console.log('■ 共有された側（ゆうと）');
const b = await open(B);
await tab(b.page, 1); await wait(b.page, 900); await goBase(b.page);
const bars = await b.page.$$eval('.orow', (els) => els.map((e) => e.textContent));
ok(bars.some((t) => t === 'あ早'), `相手のシフトを名前の頭文字つきで小さく表示（早番→早）: ${bars.slice(0, 3).join(' / ')}`);
ok(await b.page.isVisible('.member-chips .chip:has-text("あおい")'), 'メンバーごとの表示ON/OFF');
const co = await b.page.$$eval('.dcell.co-off', (els) => els.map((e) => e.getAttribute('aria-label')));
ok(co.some((x) => x.includes(L(D16))), `共通の休みを強調: ${co.join(' / ')}`);
await b.page.screenshot({ path: `${OUT}/s04-partner-month.png` });
// 12/15：仕事終わりに会える時間
await b.page.click(`.dcell[aria-label^="${L(D15)}"]`, { position: { x: 12, y: 8 } }); await wait(b.page, 500);
const m15 = (await b.page.textContent('.meet').catch(() => '')) || '';
ok(m15.includes('20:00〜24:00') && m15.includes('仕事終わり'), '仕事終わりに会える時間（20:00〜24:00）: ' + m15.replace(/\s+/g, ' ').slice(0, 60));
ok(m15.includes('次に会えそうな日') && m15.includes(`${MD(D16)} 共通の休み`), '次に会えそうな日の候補（12/16 共通の休み）: ' + (m15.split('次に会えそうな日')[1] || '').slice(0, 40));
// 「仕事のあ／と」のように、日付・時刻のかたまりの途中で折り返さない（かたまりごとに1行）
const nmLines = await b.page.$$eval('.meet-next .link-btn span', (els) => els.map((e) => ({ t: e.textContent, h: e.getBoundingClientRect().height, fs: parseFloat(getComputedStyle(e).fontSize) })));
ok(nmLines.length >= 2 && nmLines.every((x) => x.h < x.fs * 2), '次に会えそうな日：語の途中で折り返さない: ' + nmLines.map((x) => `${x.t}(${Math.round(x.h)}px)`).join(' / '));
await b.page.evaluate(() => document.querySelector('.meet').scrollIntoView({ block: 'center' }));
await b.page.screenshot({ path: `${OUT}/s05-meet.png` });
await b.page.click(`.dcell[aria-label^="${L(D16)}"]`, { position: { x: 12, y: 8 } }); await wait(b.page, 400);
ok(((await b.page.textContent('.meet').catch(() => '')) || '').includes('共通の休み'), '共通の休みの日は「一日あいています」');
await b.page.click(`.dcell[aria-label^="${L(D17)}"]`, { position: { x: 12, y: 8 } }); await wait(b.page, 400);
const m17 = (await b.page.textContent('.meet').catch(() => '')) || '';
ok(m17.includes('17:00〜22:00'), '夜勤（22:00〜翌7:00）の前の時間を計算: ' + m17.replace(/\s+/g, ' ').slice(0, 50));
await b.page.click(`.dcell[aria-label^="${L(D18)}"]`, { position: { x: 12, y: 8 } }); await wait(b.page, 400);
const m18 = (await b.page.textContent('.meet').catch(() => '')) || '';
ok(m18.includes('7:00〜24:00'), '夜勤明けの日は朝7時から: ' + m18.replace(/\s+/g, ' ').slice(0, 50));
// 相手のシフトがまだない月：空いていると決めつけず「未確認」と出す
await b.page.click('.icon-btn.nav[aria-label="次の月"]'); await wait(b.page, 700);
await b.page.click(`.dcell[aria-label^="${L(LATER)}"]`, { position: { x: 12, y: 8 } }); await wait(b.page, 400);
const mJan = (await b.page.textContent('.meet').catch(() => '')) || '';
ok(mJan.includes('未確認') && !mJan.includes('〜'), '相手のシフトが未入力の月は「未確認」（空いているとは出さない）: ' + mJan.replace(/\s+/g, ' ').slice(0, 50));
await b.page.click('.icon-btn.nav[aria-label="前の月"]'); await wait(b.page, 700);
// 仕事の前後の移動時間を見込む（設定）
await B.put('/api/settings', { settings: { prefs: { travelMin: 30 } } });
await b.page.reload({ waitUntil: 'networkidle' }); await wait(b.page, 1500);
await tab(b.page, 1); await wait(b.page, 700); await goBase(b.page);
await b.page.click(`.dcell[aria-label^="${L(D15)}"]`, { position: { x: 12, y: 8 } }); await wait(b.page, 500);
const mTr = (await b.page.textContent('.meet').catch(() => '')) || '';
ok(mTr.includes('20:30〜24:00') && mTr.includes('移動30分込み'), '移動時間30分を見込むと 20:30 から: ' + mTr.replace(/\s+/g, ' ').slice(0, 60));
await B.put('/api/settings', { settings: { prefs: {} } });
await b.page.reload({ waitUntil: 'networkidle' }); await wait(b.page, 1500);
await tab(b.page, 1); await wait(b.page, 700); await goBase(b.page);
// 表示OFF
await b.page.click('.member-chips .chip:has-text("あおい")'); await wait(b.page, 500);
ok((await b.page.$$('.orow')).length === 0, '表示をOFFにすると相手のシフトが消える');
ok((await b.page.$$('.dcell.co-off')).length === 0, 'OFFのときは共通の休みも出さない');
await b.page.click('.member-chips .chip:has-text("あおい")'); await wait(b.page, 300);
// 詳細：勤務先は出ない
await b.page.click(`.dcell[aria-label^="${L(D15)}"]`, { position: { x: 12, y: 8 } }); await wait(b.page, 400);
await b.page.click('.day-panel .ev:has-text("早番")'); await wait(b.page, 600);
const det = await b.page.textContent('.sheet');
ok(det.includes('あおいさんの予定') && !det.includes('駅前店'), '詳細に持ち主の名前。勤務先は出ない');
ok(!(await b.page.isVisible('.sheet-f button:has-text("編集")')), '相手のシフトは編集できない');
await b.page.screenshot({ path: `${OUT}/s06-detail.png` });
await b.page.keyboard.press('Escape'); await wait(b.page, 400);

console.log('■ 範囲の変更と停止（あおい）');
await a.page.click('.page-head .share-btn'); await wait(a.page, 500);
await a.page.click('.sheet .share-list button:has-text("変更")'); await wait(a.page, 400);
await a.page.click('.sheet .opt:has-text("休日のみ")'); await wait(a.page, 200);
await a.page.click('.sheet-f .btn.primary'); await saved(a.page);
ok((await a.page.textContent('.sheet .share-list')).includes('休日のみ'), '共有先ごとに公開範囲を変更できる');
await b.page.reload({ waitUntil: 'networkidle' }); await wait(b.page, 1500);
await tab(b.page, 1); await wait(b.page, 700); await goBase(b.page);
const bars2 = await b.page.$$eval('.orow', (els) => els.map((e) => e.textContent));
ok(!bars2.some((t) => t.includes('早') || t.includes('夜勤')) && bars2.some((t) => t.includes('休み')), '「休日のみ」に変えると、相手には休みだけが見える');
await a.page.click('.sheet .share-list button:has-text("停止")'); await wait(a.page, 400);
await a.page.click('.dialog button:has-text("停止する"), .sheet button:has-text("停止する")'); await saved(a.page);
ok(await a.page.waitForSelector('.sheet .share-list', { state: 'hidden', timeout: 20000 }).then(() => true, () => false), '共有を停止できる');
await b.page.reload({ waitUntil: 'networkidle' }); await wait(b.page, 1500);
await tab(b.page, 1); await wait(b.page, 700); await goBase(b.page);
// 受信が終わるまで少しかかることがあるので、消えるまで待つ（最大8秒）
const gone = await b.page.waitForFunction(() => ![...document.querySelectorAll('.orow')].some((e) => e.textContent.startsWith('あ')), null, { timeout: 8000 }).then(() => true, () => false);
ok(gone, '停止すると相手から見えなくなる');

await a.ctx.close(); await b.ctx.close();
await A.post('/api/account/delete', { password: 'password-a' });
await B.post('/api/account/delete', { password: 'password-b' });
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
console.log('コンソールエラー:', errors.length ? errors : 'なし');
await browser.close();
process.exit(failN ? 1 : 0);
