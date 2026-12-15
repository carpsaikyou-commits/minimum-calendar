// ⑥ 最終確認：④⑤で増えた画面を、スマホの最小幅（320px）〜PCまで開いて、はみ出し・横スクロールがないか
// 架空のアカウントのみ。node tools/final-size-test.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = process.argv[3] || '/tmp/fsz';
mkdirSync(OUT, { recursive: true });
let pass = 0, failN = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { failN++; console.log('  ✗', msg); } };
const rnd = Math.random().toString(36).slice(2, 8);
let cookie = '';
const call = async (method, path, body, ck = cookie) => {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-mc': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie');
  let c = ck; if (sc) c = sc.split(';')[0];
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data, cookie: c };
};
// 架空の2人：みさき（自分）・そうた（恋人）
let r = await call('POST', '/api/register', { email: `fsz-a-${rnd}@example.com`, password: 'password-fsza', name: 'みさき' }, '');
cookie = r.cookie;
const b = await call('POST', '/api/register', { email: `fsz-b-${rnd}@example.com`, password: 'password-fszb', name: 'そうた' }, '');
const bId = (await call('GET', '/api/me', null, b.cookie)).data.me.id;
const g = (await call('POST', '/api/groups', { name: 'ふたり', kind: 'couple' })).data;
const inv = (await call('POST', `/api/groups/${g.id}/invites`, { role: 'viewer' })).data;
await call('POST', '/api/invites/accept', { token: inv.url.split('/i/')[1] }, b.cookie);
await call('PUT', '/api/event-rules', { targets: [{ type: 'user', id: bId }], level: 'full' });
const pad = (n) => String(n).padStart(2, '0');
const day = (n) => { const d = new Date(Date.now() + 9 * 3600e3 + n * 86400e3); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
await call('POST', '/api/events/batch', { ops: [
  { op: 'upsert', event: { id: `fz${rnd}1`, kind: 'event', title: 'とても長い名前の予定（駅前のイタリアンレストランで食事）', date: day(2), endDate: day(2), allDay: false, start: '19:30', end: '21:30', cat: 'date', vis: 'private', loc: '駅前のイタリアンレストラン', memo: '予約済み' } },
] });
const sessA = cookie.split('=')[1];

const browser = await chromium.launch();
const errors = [];
const SIZES = [['320', { width: 320, height: 568 }, true], ['375', { width: 375, height: 667 }, true], ['430', { width: 430, height: 932 }, true], ['ipad', { width: 820, height: 1180 }, true], ['pc', { width: 1280, height: 800 }, false]];
const host = new URL(BASE).hostname;
// 画面と、開いているシート（下から出る画面）に、はみ出し・横スクロールがないか
const overflow = (page) => page.evaluate(() => {
  const out = [];
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page:${document.documentElement.scrollWidth}`);
  for (const s of document.querySelectorAll('.sheet, .sheet-b, .sheet-body')) if (s.scrollWidth > s.clientWidth + 1) out.push(`sheet:${s.scrollWidth}>${s.clientWidth}`);
  const sh = document.querySelector('.sheet');
  if (sh) {
    const box = sh.getBoundingClientRect();
    for (const el of sh.querySelectorAll('button, .chip, .fs-row, .set-row, .er-opt, .seg')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > box.right + 1 || r.left < box.left - 1)) { out.push(`el:${(el.innerText || el.className).slice(0, 20)}`); break; }
    }
  }
  return out;
});
for (const [tag, vp, mobile] of SIZES) {
  console.log(`■ ${tag}（${vp.width}px）`);
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: mobile && vp.width < 700, hasTouch: mobile });
  await ctx.addCookies([{ name: 'mc_session', value: sessA, domain: host, path: '/' }]);
  await ctx.addInitScript(() => { localStorage.setItem('mc2_onboarded', '1'); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${tag}] ${e.message}`));
  await page.goto(BASE + '/');
  await page.waitForSelector('.fab, .add-btn, [aria-label*="予定を追加"]', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const close = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(450); };
  // 通知の設定
  await page.click('[aria-label="設定・アカウント"]'); await page.waitForTimeout(450);
  await page.click('.set-row:has-text("通知")'); await page.waitForSelector('text=自分あてのお知らせ');
  await page.locator('text=自分あてのお知らせ').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  let o = await overflow(page); ok(!o.length, `通知の設定にはみ出しなし ${o.join(' ')}`);
  await page.screenshot({ path: `${OUT}/${tag}-notify.png` });
  await close(); await close();
  // はじめにやること
  await page.click('[aria-label="設定・アカウント"]'); await page.waitForTimeout(450);
  await page.click('.set-row:has-text("はじめにやること")'); await page.waitForSelector('.fs-list');
  await page.waitForTimeout(300);
  o = await overflow(page); ok(!o.length, `はじめにやることにはみ出しなし ${o.join(' ')}`);
  await page.screenshot({ path: `${OUT}/${tag}-first-steps.png` });
  await page.click('.sheet-f button:has-text("はじめる")'); await page.waitForTimeout(450);
  // 予定の詳細の共有欄（まとめて共有・見せる範囲）
  await page.goto(BASE + `/?d=${day(2)}&e=fz${rnd}1`);
  await page.waitForTimeout(1800);
  const edit = page.locator('.sheet button:has-text("編集")').first();
  if (await edit.count()) { await edit.click(); await page.waitForTimeout(500); }
  const priv = page.locator('.share-privacy');
  if (await priv.count()) await priv.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  o = await overflow(page); ok(await priv.count() > 0 && !o.length, `予定の共有欄（まとめて共有・場所やメモを見せない）にはみ出しなし ${o.join(' ')}`);
  await page.screenshot({ path: `${OUT}/${tag}-event-share.png` });
  await close(); await close();
  // 共有タブのまとめて共有
  await page.goto(BASE + '/');
  await page.waitForTimeout(1200);
  const shareTab = page.locator('.tabbar button:has-text("共有"), .side button:has-text("共有"), nav button:has-text("共有")').first();
  await shareTab.click(); await page.waitForTimeout(800);
  o = await overflow(page); ok((await page.locator('text=まとめて共有').count()) > 0 && !o.length, `共有タブ（まとめて共有）にはみ出しなし ${o.join(' ')}`);
  await page.screenshot({ path: `${OUT}/${tag}-share.png` });
  await ctx.close();
}
ok(!errors.length, `画面のエラーなし ${errors.join(' / ')}`);
await browser.close();
await call('POST', '/api/account/delete', { password: 'password-fsza' });
await call('POST', '/api/account/delete', { password: 'password-fszb' }, b.cookie);
console.log(`\n結果: ${pass} 件成功 / ${failN} 件失敗`);
process.exit(failN ? 1 : 0);
