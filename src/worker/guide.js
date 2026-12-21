// 使い方ガイド（/guide/）：動画（ナレーション・BGM・効果音つき）と、機能ごとの説明
// 動画・画像・字幕は D1「minimum-calendar-media」から /guide/m/<名前> で返す（media.js）。名前は guide-media.json
import M from './guide-media.json';

const m = (name) => (name ? `/guide/m/${name}` : '');
const dur = (s) => `${Math.floor(s / 60)}分${Math.round(s % 60)}秒`;
const ICON = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = {
  home: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  plus: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M12 12.5v5M9.5 15h5"/>',
  shift: '<rect x="3.5" y="7" width="17" height="12.5" rx="2.5"/><path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7M3.5 12.5h17M12 11v3"/>',
  camera: '<path d="M4 8.5A2 2 0 0 1 6 6.5h1.8l1.4-2h5.6l1.4 2H18a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.6"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c.6-3.3 3-5.3 6-5.3s5.4 2 6 5.3"/><path d="M15.5 5.6a3 3 0 0 1 0 5.8M17.4 14.6c1.9.6 3.1 2.3 3.6 4.9"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  star: '<path d="M12 3.8l2.5 5.1 5.6.8-4 3.9.9 5.6L12 16.6l-5 2.6.9-5.6-4-3.9 5.6-.8z"/>',
  today: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/><rect x="8.5" y="13" width="4" height="3.5" rx="1"/>',
  q: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.5"/><path d="M12 16.8v.2"/>',
  share: '<path d="M12 3.5v11M8 7.5l4-4 4 4"/><path d="M7 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/>',
  dots: '<circle cx="12" cy="5.5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="18.5" r="1.4"/>',
  sun: '<circle cx="9" cy="9" r="3.2"/><path d="M9 2.8v1.4M2.8 9h1.4M4.6 4.6l1 1M13.4 4.6l-1 1"/><path d="M8.5 19.5h9a3.5 3.5 0 0 0 .4-7 4.6 4.6 0 0 0-8.7 1.2A2.9 2.9 0 0 0 8.5 19.5z"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
};

const feat = ({ id, flip, gray, h2, body, img, alt, tips }) => `
<section class="band${gray ? ' gray' : ''}${flip ? ' flip' : ''}" id="${id}">
  <div class="feat-in">
    <div class="head"><h2>${h2}</h2><p class="body">${body}</p></div>
    <div class="devwrap"><div class="dev">${img ? `<img class="scr" src="${m(img)}" alt="${alt}" loading="lazy" decoding="async" width="390" height="844">` : '<div class="scr"></div>'}</div></div>
    <ul class="tips">${tips.map(([b, s]) => `<li><b>${b}</b><span>${s}</span></li>`).join('')}</ul>
  </div>
</section>`;

const CSS = `:root{--bg:#fff;--bg2:#F5F5F7;--ink:#36363B;--ink2:#6F6F77;--line:#DCDCE2;--link:#9C4760;--btn:#36363B;--rs:#DD8A9E;--rs-bg:#FBEDF1;--bezel:#2E2E33;--nav:rgba(255,255,255,.84);color-scheme:light}
*{box-sizing:border-box;min-width:0}
html{scroll-padding-top:64px;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.7 "Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN",sans-serif;overflow-x:clip;-webkit-font-smoothing:antialiased;font-feature-settings:"palt" 1}
a{color:var(--link);text-decoration:none}
a:hover{text-decoration:underline}
img,video{max-width:100%}
button{font:inherit;color:inherit}
:focus-visible{outline:3px solid var(--rs);outline-offset:3px}
.band{padding:clamp(60px,10vw,112px) max(22px,5vw,env(safe-area-inset-left,0px))}
.gray{background:var(--bg2)}
h1,h2,h3{margin:0;font-weight:700;letter-spacing:.04em;text-wrap:balance;line-height:1.35}
h1{font-size:clamp(34px,9vw,56px)}
h2{font-size:clamp(28px,7vw,42px)}
h3{font-size:19px;line-height:1.4}
.body{font-size:18px;line-height:1.85;color:var(--ink2);margin:20px 0 0}
.body strong{color:var(--ink);font-weight:700}
.small{font-size:14px;color:var(--ink2);line-height:1.7}
.nw{white-space:nowrap}
.kick{font-size:14px;letter-spacing:.24em;color:#AE7286;font-weight:700;margin:0 0 10px}
.pill{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:0 26px;border:0;border-radius:999px;background:var(--btn);color:#fff;font-size:17px;font-weight:700;cursor:pointer;text-decoration:none}
.pill:hover{background:#1f1f23;text-decoration:none}
.more{display:inline-flex;align-items:center;gap:4px;min-height:44px;font-size:17px;font-weight:700}
.more::after{content:"";width:7px;height:7px;border-top:2px solid currentColor;border-right:2px solid currentColor;transform:rotate(45deg);margin-left:4px}
.lnav{position:sticky;top:0;z-index:20;background:var(--nav);-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px);border-bottom:1px solid var(--line);padding-top:env(safe-area-inset-top,0px)}
.lnav-in{max-width:1080px;margin:0 auto;height:56px;padding:0 max(16px,5vw,env(safe-area-inset-left,0px));display:flex;align-items:center;gap:12px}
.brand{display:flex;align-items:center;gap:10px;color:var(--ink);font-weight:700;font-size:16px;white-space:nowrap}
.brand img{width:30px;height:30px;border-radius:8px;box-shadow:0 0 0 1px var(--line)}
.brand span{color:var(--ink2);font-weight:500;font-size:14px}
.brand:hover{text-decoration:none}
.lnav .sp{flex:1}
.lnav .pill{min-height:36px;padding:0 16px;font-size:14px;white-space:nowrap;flex:none}
@media (max-width:400px){.brand span{display:none}}
.hero{text-align:center;padding-top:clamp(40px,8vw,88px);background:radial-gradient(520px 380px at 90% 0%,rgba(221,138,158,.16),transparent 70%),radial-gradient(520px 420px at 0% 100%,rgba(166,176,214,.16),transparent 70%)}
.hero .body{max-width:34em;margin:18px auto 0}
.upd{display:flex;gap:10px;align-items:flex-start;max-width:34em;margin:18px auto 0;padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.75);box-shadow:0 0 0 1px var(--line);text-align:left;font-size:15px;line-height:1.6}
.upd-tag{flex:none;padding:2px 8px;border-radius:999px;background:var(--ink);color:#fff;font-size:12px;font-weight:700;line-height:1.6}
.upd a{white-space:nowrap}
.ctas{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:10px 26px;margin:28px 0 40px}
.film{position:relative;width:min(86vw,380px);margin:0 auto;border-radius:30px;overflow:hidden;background:#fff;box-shadow:0 0 0 1px var(--line),0 30px 60px -30px rgba(0,0,0,.35)}
.film video{display:block;width:100%;aspect-ratio:9/16;object-fit:cover;background:#fff}
.bigplay{position:absolute;left:50%;top:78%;transform:translate(-50%,-50%);display:flex;align-items:center;gap:10px;border:0;border-radius:999px;background:rgba(43,43,48,.88);color:#fff;font-size:17px;font-weight:700;padding:14px 24px 14px 18px;cursor:pointer;white-space:nowrap}
.bigplay svg{width:24px;height:24px;fill:currentColor}
.film.playing .bigplay{display:none}
.film-note{margin:16px auto 0;max-width:30em}
.chap{display:flex;gap:4px;overflow-x:auto;padding:20px max(12px,4vw);border-bottom:1px solid var(--line);scrollbar-width:none}
.chap::-webkit-scrollbar{display:none}
.chap a:first-child{margin-left:auto}.chap a:last-child{margin-right:auto}
.chap a{flex:none;width:80px;display:flex;flex-direction:column;align-items:center;gap:8px;padding:6px 0;color:var(--ink);font-size:13px;font-weight:500;text-align:center;line-height:1.3}
.chap a:hover{text-decoration:none;color:var(--link)}
.chap svg,.how svg.i{width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.feat-in{display:grid;grid-template-areas:"head" "dev" "tips";gap:40px;max-width:1080px;margin:0 auto}
.head{grid-area:head}.devwrap{grid-area:dev}.tips{grid-area:tips}
@media (min-width:900px){
  .feat-in{grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);grid-template-areas:"head dev" "tips dev";column-gap:80px;row-gap:36px;align-items:start}
  .head{align-self:end}
  .flip .feat-in{grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr);grid-template-areas:"dev head" "dev tips"}
}
.devwrap{display:flex;justify-content:center}
.dev{width:min(72vw,300px);padding:9px;border-radius:48px;background:var(--bezel);box-shadow:0 34px 60px -34px rgba(0,0,0,.45)}
.dev .scr{display:block;width:100%;height:auto;aspect-ratio:390/844;border-radius:39px;background:#fff;object-fit:cover}
.tips{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:22px 32px;margin:0;padding:0;list-style:none}
.tips li{border-top:1px solid var(--line);padding-top:16px}
.tips b{display:block;font-size:17px;margin-bottom:4px}
.tips span{display:block;font-size:15px;color:var(--ink2);line-height:1.75}
.home-in{max-width:1080px;margin:0 auto;display:grid;gap:40px}
.how{display:grid;gap:18px}
@media (min-width:900px){.how{grid-template-columns:1fr 1fr}.how .notice{grid-column:1/-1}}
.card{background:#fff;border-radius:22px;padding:24px 24px 18px;box-shadow:0 0 0 1px var(--line)}
.card h3{margin-bottom:10px}
.card ol{margin:0;padding-left:1.4em;color:var(--ink2);font-size:16px;line-height:1.85}
.card ol strong{color:var(--ink)}
.card ol svg{width:1.15em;height:1.15em;vertical-align:-.2em;fill:none;stroke:var(--ink);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;margin:0 2px}
.notice{margin:0;padding:18px 22px;border-radius:18px;background:var(--rs-bg);color:var(--ink2);font-size:15px;line-height:1.8}
.notice b{display:block;color:var(--ink);margin-bottom:2px}
.notice strong{color:var(--ink)}
.faq{max-width:760px;margin:0 auto}
.faq h2{margin-bottom:22px}
details{border-top:1px solid var(--line);padding:4px 0}
details:last-child{border-bottom:1px solid var(--line)}
summary{cursor:pointer;list-style:none;padding:16px 36px 16px 0;font-size:17px;font-weight:700;position:relative}
summary::-webkit-details-marker{display:none}
summary::after{content:"";position:absolute;right:8px;top:50%;width:9px;height:9px;border-right:2px solid var(--ink2);border-bottom:2px solid var(--ink2);transform:translateY(-70%) rotate(45deg);transition:transform .2s}
details[open] summary::after{transform:translateY(-20%) rotate(-135deg)}
details p{margin:0 0 18px;color:var(--ink2);font-size:15px;line-height:1.85}
.closing{text-align:center}
.closing .ctas{margin-bottom:14px}
footer{padding:28px max(22px,5vw) calc(28px + env(safe-area-inset-bottom,0px));text-align:center;font-size:13px;color:var(--ink2);line-height:1.8;border-top:1px solid var(--line)}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
.sharebar{display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin:26px 0 0}
.share{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:46px;padding:0 20px;border-radius:999px;border:1px solid var(--line);background:#fff;color:var(--ink);font-size:15px;font-weight:700;cursor:pointer;text-decoration:none}
.share:hover{text-decoration:none;border-color:#BDBDC6}
.share svg{width:19px;height:19px;flex:none}
.share.line{background:#06C755;border-color:#06C755;color:#fff}
.share.line:hover{background:#05b34c}
.share-note{margin:12px auto 0;max-width:30em}
.vhero{padding-bottom:clamp(48px,8vw,80px)}
.vhero .film{margin-top:30px}
.vhero .ctas{margin:26px 0 0}
`;

// 送るときの文面：動画とガイドの両方のリンクを入れる
const shareText = (origin) => `ミニマムカレンダーの使い方\n\n動画（${M.filmSec ? dur(M.filmSec) : '1分半'}）\n${origin}/guide/video\n\n使い方ガイド\n${origin}/guide/`;
const LINE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3.2c-5.2 0-9.4 3.4-9.4 7.6 0 3.8 3.3 6.9 7.8 7.5.3.1.7.2.8.5.1.2.1.6 0 .8l-.1.8c0 .2-.2.9.8.5s5.5-3.2 7.5-5.5c1.4-1.5 2-3 2-4.6 0-4.2-4.2-7.6-9.4-7.6z"/></svg>';
const SHARE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5v11M8 7.5l4-4 4 4"/><path d="M7 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/></svg>';
const shareBar = (origin, note) => `<div class="sharebar">
      <a class="share line" href="https://line.me/R/share?text=${encodeURIComponent(shareText(origin))}" target="_blank" rel="noopener">${LINE_SVG}LINEで送る</a>
      <button class="share" type="button" data-share>${SHARE_SVG}<span>ほかの方法で送る</span></button>
    </div>
    <p class="small share-note">${note}</p>`;
const ogTags = (origin, path, title, desc, img) => `<link rel="canonical" href="${origin}${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ミニマムカレンダー">
<meta property="og:locale" content="ja_JP">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${origin}${path}">
${img ? `<meta property="og:image" content="${origin}${m(img)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">` : ''}`;

export function guideHtml(origin = '') {
  const img = M.img || {};
  const filmLen = M.filmSec ? dur(M.filmSec) : '';
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>使い方ガイド｜ミニマムカレンダー</title>
<meta name="description" content="ミニマムカレンダーの使い方を、ナレーションつきの動画と画面でご紹介します。">
${ogTags(origin, '/guide/', '使い方ガイド｜ミニマムカレンダー', '予定・シフト・共有の使い方を、ナレーションつきの動画と画面でご紹介します。大切な人と、時間を共有する。', M.og && M.og.guide)}
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/icons/icon-192.png?v=2">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png?v=2">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;900&display=swap">
<style>
${CSS}</style>
</head>
<body data-len="${M.filmSec ? dur(M.filmSec) : ''}">
<header class="lnav">
  <div class="lnav-in">
    <a class="brand" href="#top"><img src="/icons/icon-192.png?v=2" alt="" width="30" height="30">ミニマムカレンダー<span>使い方</span></a>
    <span class="sp"></span>
    <a class="pill" href="/">アプリに戻る</a>
  </div>
</header>
<main id="top">
  <section class="band hero">
    <p class="kick">ミニマムカレンダー</p>
    <h1>使い方ガイド</h1>
    <p class="body"><span class="nw">大切な人と、時間を共有する。</span><br>はじめての方に、基本の使い方を${filmLen ? `<strong class="nw">${filmLen}の動画</strong>` : '動画'}でご紹介します。</p>
    <p class="upd"><span class="upd-tag">アップデート</span><span>スクリーンショットの画像から、予定をカレンダーに取り込めるようになりました。<a href="#event">使い方を見る</a></span></p>
    <div class="ctas">
      ${M.film ? `<button class="pill" id="filmBtn" type="button">動画を見る${filmLen ? `（${filmLen}）` : ''}</button>` : ''}
      <a class="more" href="/">アプリをひらく</a>
    </div>
    ${M.film ? `<div class="film" id="film">
      <video id="filmV" poster="${m(M.poster)}" data-src="${m(M.film)}" playsinline preload="none" controlslist="nodownload" aria-label="ミニマムカレンダーの使い方（${filmLen}の動画・ナレーションつき）">${M.vtt ? `<track kind="captions" srclang="ja" label="日本語" src="${m(M.vtt)}">` : ''}</video>
      <button class="bigplay" id="filmPlay" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>再生する</button>
    </div>
    <p class="small film-note">ナレーションと音楽が流れます。音を出せないときも、画面の見出しで内容がわかります（字幕も選べます）。</p>` : ''}
    ${shareBar(origin, `友だちに送ると、<a href="/guide/video">動画のページ</a>とこのガイドの両方のリンクが届きます。`)}
  </section>

  <nav class="chap" aria-label="ガイドの目次">
    <a href="#home">${ICON(I.home)}ホーム画面</a>
    <a href="#event">${ICON(I.plus)}予定</a>
    <a href="#weather">${ICON(I.sun)}天気</a>
    <a href="#shift">${ICON(I.shift)}シフト</a>
    <a href="#reader">${ICON(I.camera)}読み取り</a>
    <a href="#share">${ICON(I.users)}共有</a>
    <a href="#avail">${ICON(I.search)}会える日</a>
    <a href="#wish">${ICON(I.star)}やりたいこと</a>
    <a href="#notify">${ICON(I.bell)}お知らせ</a>
    <a href="#today">${ICON(I.today)}今日</a>
    <a href="#faq">${ICON(I.q)}よくある質問</a>
  </nav>

  <section class="band gray" id="home">
    <div class="home-in">
      <div>
        <h2>はじめる前に、<br>ホーム画面へ。</h2>
        <p class="body">ホーム画面に追加すると、<strong>アプリのようにアイコンからすぐひらけます</strong>。iPhone・iPadでは、<strong>通知を受け取るにもホーム画面への追加が必要</strong>です（iOS 16.4以降）。</p>
      </div>
      <div class="how">
        <div class="card">
          <h3>iPhone（Safari）</h3>
          <ol>
            <li>画面の下にある<strong>共有ボタン</strong>${ICON(I.share)}をタップ。見当たらないときは「…」の中にあります。</li>
            <li>「<strong>ホーム画面に追加</strong>」を選びます。</li>
            <li>右上の「<strong>追加</strong>」をタップして完了です。</li>
          </ol>
        </div>
        <div class="card">
          <h3>Android（Chrome）</h3>
          <ol>
            <li>右上の<strong>メニュー</strong>${ICON(I.dots)}をタップ。</li>
            <li>「<strong>ホーム画面に追加</strong>」を選びます。「アプリをインストール」と出ることもあります。</li>
            <li>「<strong>追加</strong>」（または「インストール」）をタップして完了です。</li>
          </ol>
        </div>
        <p class="notice"><b>LINEからひらいたときは</b>画面のメニューから「Safariで開く」（Androidは「ブラウザで開く」など）を選んでから、上の手順で追加してください。ログインせずに使う場合、予定は<strong>ひらいた場所ごと</strong>（LINEの中・Safari・ホーム画面のアイコン）に別々に保存されます。<strong>ログインすると、どこからひらいても同じ予定</strong>が見られます。</p>
      </div>
    </div>
  </section>
  ${feat({ id: 'event', h2: '予定は、<br>プラスから。', img: img.event, alt: '予定を登録する画面',
    body: '右下の<strong>＋</strong>から、<strong>タイトル</strong>と<strong>時間</strong>を入れて<strong>登録する</strong>だけ。カレンダーで日付を選んでから押すと、その日の予定になります。',
    tips: [
      ['だれと共有する？', '「自分だけ」「グループ」「メンバー」から、予定ごとに選べます。'],
      ['場所・通知・繰り返し', '「場所・通知・繰り返し・メモ・持ち物」から、必要なものだけ追加できます。'],
      ['まちがえたら', '登録のあとに出る「元に戻す」で、すぐ取り消せます。'],
      ['写真・文章から入力', '「23日の19時30分から彼女とイタリアン」「毎月25日は給料日」のような文章や、案内の写真から予定を読み取れます。終了時刻の目安・カテゴリ・共有する相手など、分からないところは保存する前に確かめられます（ログインが必要・外部のAIサービスを使います）。'],
      ['スクリーンショットから取り込む（アップデート）', 'Googleカレンダーなど、ほかのカレンダーアプリの画面のスクリーンショット（数日分でも）から、予定をまとめて取り込めます。＋ →「写真・文章から入力」で画像を選ぶと、画面の年月と曜日を照らし合わせて日付を決めます。時刻は画面に書かれているものだけを入れ、祝日や六曜は取り込みません。登録する前に、内容を確認・修正できます。'],
    ] })}
  ${feat({ id: 'weather', flip: true, gray: true, h2: '天気も、<br>カレンダーで。', img: img.weather, alt: 'カレンダーの上に選んだ日の天気が出ている画面',
    body: 'カレンダーの上に、<strong>選んだ日の天気</strong>が出ます。<strong>場所を入れた予定</strong>には、<strong>その場所の、その時間の天気</strong>が出ます。',
    tips: [
      ['地域を選ぶ', '設定 →「天気」で、市区町村を選ぶか「現在地を使う」を選びます。現在地は天気を調べるためだけに使い、追い続けることはありません。'],
      ['更新した時刻', '予報には、更新した時刻を表示します。通信できないときは、古い予報を最新のようには表示しません。'],
      ['雨・雪の日のお知らせ', '設定 →「通知」で、雨や雪が予想される日の朝にお知らせを受け取れます（オンにした人だけ）。'],
      ['予報のデータ', 'Open-Meteo（CC BY 4.0）の予報を使っています。'],
    ] })}
  ${feat({ id: 'shift', h2: 'シフトは、<br>ワンタップで。', img: img.shift, alt: 'シフトの記号をタップして登録する画面',
    body: 'シフト画面で日付を選び、<strong>記号のボタン</strong>（早番・遅番など）を押すだけ。押すと<strong>次の日へ進む</strong>ので、続けて入れられます。',
    tips: [
      ['1日ずつ・まとめて', '「まとめて」に切り替えると、いくつかの日を選んで一度に登録できます。'],
      ['記号は自由に', '勤務先ごとに、記号・勤務時間・休憩を登録できます。よく使う順の並び替えもできます。'],
      ['来月にコピー・未入力の日', '同じ並びのシフトを来月にコピーしたり、まだ入れていない日をまとめて選んだりできます。'],
      ['給料見込み', '時給などを登録すると、その月の勤務時間から給料の見込みがわかります（自分だけに表示）。'],
    ] })}
  ${feat({ id: 'reader', flip: true, gray: true, h2: 'シフト表は、<br>写真から。', img: img.reader, alt: '読み取ったシフトを確認する画面',
    body: '職場のシフト表を<strong>写真・スクショ・PDF・文章</strong>から読み取り、<strong>あなたのシフトだけ</strong>をまとめて登録できます。登録する前に、内容を確認・修正できます。',
    tips: [
      ['記号だけの表も、時間・休憩つきで', 'A・B・C・Hなどの記号の勤務時間と休憩を一度登録すると、記号だけの表でもそのまま入ります。はじめて読み取ったときに、まとめて登録できます。'],
      ['あなたを選ぶだけ', '表に何人も載っているときは、あなたの名前を選びます。ほかの人のシフトは保存しません。'],
      ['必要な範囲だけ', '画像は切り取ってから送れます。元の画像はサーバーに保存しません。'],
      ['AIで読み取ります', '読み取りには外部のAIサービスを使います。送る前に、使うサービスを画面でお知らせします。ログインが必要です。'],
      ['読み取れないところは', '日付や時刻が読み取れなかった項目は、推測で埋めません。確認の画面で直せます。'],
    ] })}
  ${feat({ id: 'share', h2: '大切な人と、<br>共有する。', img: img.share, alt: '予定を共有する範囲と、相手の画面での見え方',
    body: '恋人や家族、職場の人と<strong>グループ</strong>をつくり、<strong>招待リンク</strong>を送るだけ。予定やシフトを共有できます。見せる範囲は<strong>相手ごと</strong>に選べます。',
    tips: [
      ['シフトの共有', 'シフト画面の「共有」から、相手と範囲（シフト名・時間・休み／休みの日のみ など）を選べます。これから入れるシフトも自動で共有されます。'],
      ['予定ありのみ', '予定ごとに「予定ありのみ」を選ぶと、内容は見せずに、予定があることだけを伝えられます。'],
      ['招待リンク', '期限つきで、いつでも無効にできます。'],
      ['予定もまとめて共有', '共有タブの「まとめて共有」で、予定をひとつずつ選ばずに共有できます。「内容まで」か「予定の有無だけ」を選べます。'],
      ['相手の画面での見え方', '共有する前に、相手の画面にどう見えるかを確かめられます。メモ・場所は予定ごとに隠せます。'],
      ['やめたいとき', '共有はいつでも停止でき、グループから退出もできます。停止した相手からは、すぐに見えなくなります。'],
    ] })}
  ${feat({ id: 'avail', flip: true, gray: true, h2: '会える日が、<br>すぐわかる。', img: img.avail, alt: 'みんなの空き日をさがした結果の画面',
    body: '共有タブの<strong>「みんなの空き日をさがす」</strong>で、<strong>休みが合う日</strong>や<strong>仕事終わりに会える時間</strong>がわかります。カレンダーにも「会える時間」が表示されます。',
    tips: [
      ['日程調整', '候補日を出して、みんなの都合を聞けます。アカウントのない人も、リンクから回答できます。'],
      ['空きの決め方', '予定を入れていない日は「未確認」として扱います。「予定はすべて入力済み」をオンにすると「空き」と判断します。'],
    ] })}
  ${feat({ id: 'wish', h2: 'やりたいことは、<br>リストに。', img: img.wish, alt: 'グループのやりたいことリストの画面',
    body: '行きたいお店・見たい映画・旅行先などを、グループの<strong>やりたいこと</strong>にためておけます。日付が決まったら、<strong>そのまま予定にできます</strong>。',
    tips: [
      ['写真・URL・場所も', '写真やURL、場所をつけられます。場所は地図アプリでひらけます。'],
      ['行ったら完了に', '「完了にする」で、行った場所が思い出として残ります。'],
    ] })}
  ${feat({ id: 'notify', flip: true, gray: true, h2: 'お知らせは、<br>選んで受け取る。', img: img.notify, alt: '受け取るお知らせを選ぶ設定の画面',
    body: '設定 →<strong>「通知」</strong>で、<strong>受け取るお知らせを種類ごとに</strong>選べます。共有されたシフトが変わったときは、<strong>入力が落ち着いてから、まとめて1回</strong>だけお知らせします。',
    tips: [
      ['予定・シフトの前', '予定ごと・シフトの記号ごとに、何分前に知らせるかを選べます。誕生日・記念日は、何日前に知らせるかを選べます。'],
      ['共有のお知らせ', '共有された予定の変更・中止、コメント、出欠、日程調整、シフトの変更を、それぞれオン・オフできます。'],
      ['自分あてのお知らせ', 'シフトの入れ忘れ（毎月20日・25日・月末から選ぶ）、翌週の予定のまとめ（日曜の夜）、雨・雪の日の朝の天気。はじめはオフです。'],
      ['iPhone・iPad', 'ホーム画面に追加したアプリで、通知をオンにすると届きます（iOS 16.4以降）。集中モードなど端末の設定によっては、届かなかったり遅れたりします。'],
    ] })}
  ${feat({ id: 'today', h2: '今日が、<br>ひと目でわかる。', img: img.today, alt: '予定タブの今日のまとめ',
    body: '<strong>予定タブ</strong>のいちばん上に、<strong>今日の勤務</strong>・<strong>次の予定</strong>・<strong>大切な人の今日のシフト</strong>がまとまります。',
    tips: [
      ['天気', '設定で地域を選ぶと、予報と更新した時刻が出ます。通信できないときは、古い予報を最新のようには表示しません。'],
      ['見やすく', '設定で、文字の大きさ・週のはじまり・最初に開く画面を変えられます。'],
    ] })}

  <section class="band gray" id="faq">
    <div class="faq">
      <h2>よくある質問</h2>
      <details><summary>予定は、どこに保存されますか？</summary><p>ログインせずに使う場合は、お使いの端末（ブラウザ）の中だけに保存されます。ログインすると、サーバーに保存され、機種変更やほかの端末でも同じ予定が見られます。</p></details>
      <details><summary>相手が変えた予定は、すぐに見えますか？</summary><p>アプリをひらいたときと、ひらいている間は1分ごとに、新しい内容を受け取ります。すぐに確かめたいときは、設定の「同期」をタップしてください。</p></details>
      <details><summary>通知が届きません。</summary><p>iPhone・iPadでは、ホーム画面に追加したアプリでだけ通知を受け取れます（iOS 16.4以降）。追加したアプリで、設定 →「通知」→「この端末で通知を受け取る」をオンにしてください。</p></details>
      <details><summary>GoogleカレンダーやiPhoneのカレンダーにも表示したい。</summary><p>設定 →「ほかのカレンダーと連携」で購読URLをつくり、お使いのカレンダーアプリに登録します。相手のアプリが数時間おきに読み込むので、すぐには反映されません。ほかのカレンダーの予定を取り込むこともできます。</p></details>
      <details><summary>記号だけのシフト表を読み取ると、時間が入りません。</summary><p>記号（A・B・C・Hなど）の勤務時間と休憩を、一度だけ登録してください。読み取ったあとの確認画面の「時間をまとめて登録」か、シフト画面の「記号のセットをまとめて追加」から登録できます。次回からは、記号だけの表でも時間と休憩が自動で入ります。</p></details>
      <details><summary>通知が多すぎます。</summary><p>設定 →「通知」で、受け取るお知らせを種類ごとにオフにできます。予定ごとの通知は、予定の編集画面の「通知」で変えられます。シフトの変更は、入力が落ち着いてからまとめて1回だけ届きます。</p></details>
      <details><summary>パスワードを忘れました。</summary><p>ログイン画面の「パスワードを忘れた場合」から、登録したときに表示された「復元コード」を使って再設定できます。復元コードは、ログイン中に設定の「復元コード」から作り直せます。</p></details>
      <details><summary>このガイドを、もう一度見たい。</summary><p>アプリの設定 →「その他」→「使い方ガイド（動画）」から、いつでもひらけます。</p></details>
    </div>
  </section>

  <section class="band closing">
    <h2>さっそく、<br><span class="nw">大切な人と</span><span class="nw">時間を共有しましょう。</span></h2>
    <p class="body"><span class="nw">まずはシフトや予定をひとつ入れて、</span><br><span class="nw">大切な人をグループに</span><span class="nw">招待してみましょう。</span></p>
    <div class="ctas"><a class="pill" href="/">ミニマムカレンダーをひらく</a></div>
    <p class="small">calendar.rikutotakemoto.com</p>
    ${shareBar(origin, '使い方ガイドと動画を、友だちにも送れます。')}
  </section>
</main>
<footer>ミニマムカレンダー 使い方ガイド<br>動画と画面の名前・予定は、説明用の架空のものです。ナレーションは合成音声です。<br><a href="/privacy">プライバシーポリシー</a></footer>
<script src="/guide/guide.js?v=2" defer></script>
</body>
</html>`;
}

// 動画だけのページ（/guide/video）：友だちに送る用。ガイドへのリンクつき
export function videoHtml(origin = '') {
  const filmLen = M.filmSec ? dur(M.filmSec) : '';
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>動画でわかる使い方｜ミニマムカレンダー</title>
<meta name="description" content="ミニマムカレンダーの使い方を、${filmLen || '1分半'}の動画（ナレーションつき）でご紹介します。">
${ogTags(origin, '/guide/video', '動画でわかる使い方｜ミニマムカレンダー', `予定・シフト・共有の基本を、${filmLen || '1分半'}の動画（ナレーションつき）でご紹介します。大切な人と、時間を共有する。`, M.og && M.og.video)}
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/icons/icon-192.png?v=2">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png?v=2">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;900&display=swap">
<style>
${CSS}</style>
</head>
<body data-len="${M.filmSec ? dur(M.filmSec) : ''}">
<header class="lnav">
  <div class="lnav-in">
    <a class="brand" href="/guide/"><img src="/icons/icon-192.png?v=2" alt="" width="30" height="30">ミニマムカレンダー<span>使い方</span></a>
    <span class="sp"></span>
    <a class="pill" href="/">アプリをひらく</a>
  </div>
</header>
<main>
  <section class="band hero vhero">
    <p class="kick">ミニマムカレンダー</p>
    <h1>動画でわかる<br>使い方</h1>
    <p class="body"><span class="nw">大切な人と、時間を共有する。</span><br><span class="nw">予定・シフト・共有の基本を、</span>${filmLen ? `<strong class="nw">${filmLen}の動画</strong>` : '動画'}でご紹介します。</p>
    ${M.film ? `<div class="film" id="film">
      <video id="filmV" poster="${m(M.poster)}" data-src="${m(M.film)}" playsinline preload="none" controlslist="nodownload" aria-label="ミニマムカレンダーの使い方（${filmLen}の動画・ナレーションつき）">${M.vtt ? `<track kind="captions" srclang="ja" label="日本語" src="${m(M.vtt)}">` : ''}</video>
      <button class="bigplay" id="filmPlay" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>再生する</button>
    </div>
    <p class="small film-note">ナレーションと音楽が流れます。音を出せないときも、画面の見出しで内容がわかります（字幕も選べます）。</p>` : ''}
    <div class="ctas"><a class="pill" href="/guide/">くわしい使い方ガイドを見る</a><a class="more" href="/">アプリをひらく</a></div>
    ${shareBar(origin, '送ると、この動画と使い方ガイドの両方のリンクが届きます。')}
  </section>
</main>
<footer>ミニマムカレンダー<br>動画の中の名前・予定は、説明用の架空のものです。ナレーションは合成音声です。<br><a href="/guide/">使い方ガイド</a>・<a href="/privacy">プライバシーポリシー</a></footer>
<script src="/guide/guide.js?v=2" defer></script>
</body>
</html>`;
}

// 動画は「再生する」を押したときに読み込む（ページを開いただけでは通信しない）
export const guideJs = `(() => {
  const v = document.getElementById('filmV');
  const box = document.getElementById('film');
  if (v && box) {
    const play = () => {
      if (!v.src) { v.src = v.dataset.src; v.controls = true; }
      box.classList.add('playing');
      const p = v.play();
      if (p && p.catch) p.catch(() => { box.classList.remove('playing'); });
    };
    document.getElementById('filmPlay').addEventListener('click', play);
    const btn = document.getElementById('filmBtn');
    if (btn) btn.addEventListener('click', () => { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); play(); });
    v.addEventListener('play', () => box.classList.add('playing'));
  }
  // 送る：動画のページと使い方ガイドの両方のリンクを送る（使えないときはコピー）
  const o = location.origin;
  const text = 'ミニマムカレンダーの使い方\\n\\n動画（' + (document.body.dataset.len || '1分半') + '）\\n' + o + '/guide/video\\n\\n使い方ガイド\\n' + o + '/guide/';
  document.querySelectorAll('[data-share]').forEach((b) => b.addEventListener('click', async () => {
    if (navigator.share) {
      try { await navigator.share({ title: 'ミニマムカレンダーの使い方', text }); } catch (e) {}
      return;
    }
    const label = b.querySelector('span');
    const prev = label.textContent;
    try { await navigator.clipboard.writeText(text); label.textContent = 'リンクをコピーしました'; }
    catch (e) { window.prompt('このリンクをコピーして送ってください', o + '/guide/video  ' + o + '/guide/'); return; }
    setTimeout(() => { label.textContent = prev; }, 2200);
  }));
})();`;
