// テスト用のシフト表の画像を作る：node tools/make-shift-table.mjs out.png
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2];
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const days = Array.from({ length: 31 }, (_, i) => i + 1);
const staff = {
  '山田 太郎': '早早休遅遅中休早夜休遅中早休早早休遅遅中休早夜休遅中早休早早休',
  'さくら': '休早早遅休中中早休遅遅休早中休早早遅休中中早休遅遅休早中休早早',
  '鈴木 花子': '遅休中早早休遅遅中休早早休遅遅休中早早休遅遅中休早早休遅遅休中',
  '佐藤 健': '夜休休早早遅遅休中中早休夜休休早早遅遅休中中早休夜休休早早遅遅',
  '高橋 美咲': '中中休遅遅早休中中休遅遅早休中中休遅遅早休中中休遅遅早休中中休',
};
const wd = (d) => WD[new Date(Date.UTC(2027, 0, d)).getUTCDay()];
const color = { 早: '#FFF3C4', 中: '#DDF3E4', 遅: '#DCE8F8', 夜: '#E9E0F7', 休: '#FFFFFF' };
const html = `<html><body style="margin:0;padding:28px;background:#fff;font-family:'Noto Sans CJK JP','Noto Sans JP',sans-serif">
<h2 style="margin:0 0 6px;font-size:26px">カフェ駅前店 2027年1月 シフト表</h2>
<div style="font-size:15px;margin-bottom:10px">早＝9:00-18:00　中＝10:00-19:00　遅＝12:00-21:00　夜＝21:00-翌9:00　休＝休み</div>
<table style="border-collapse:collapse;font-size:16px">
<tr><th style="border:1px solid #888;padding:4px 8px;background:#eee">名前</th>${days.map((d) => `<th style="border:1px solid #888;padding:3px 4px;background:#eee;width:30px">${d}<br><span style="font-weight:400;font-size:12px;color:${wd(d) === '日' ? '#c00' : wd(d) === '土' ? '#00c' : '#333'}">${wd(d)}</span></th>`).join('')}</tr>
${Object.entries(staff).map(([n, s]) => `<tr><td style="border:1px solid #888;padding:4px 8px;white-space:nowrap">${n}</td>${[...s].map((c) => `<td style="border:1px solid #888;text-align:center;padding:5px 2px;background:${color[c]}">${c}</td>`).join('')}</tr>`).join('')}
</table></body></html>`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1500, height: 600 }, deviceScaleFactor: 1.5 });
await p.setContent(html);
await p.waitForTimeout(300);
await (await p.$('body')).screenshot({ path: out });
await b.close();
console.log('ok', out);
