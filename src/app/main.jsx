// 起動
import { render } from 'preact';
import { App } from './App.jsx';
import { S, boot } from './lib/store.js';

S.ui.tab = null; // 起動時は「最初に開く画面」から
const root = document.getElementById('app');
root.textContent = '';
render(<App />, root);
boot();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      // 新しいバージョンは、次に開いたときに切り替わる
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) w.postMessage('skipWaiting'); });
      });
    }).catch(() => {});
  });
}
