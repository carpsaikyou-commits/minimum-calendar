import { handleApi, handleFeed, handleGoogleCallback } from './api.js';
import { handleWeatherApi } from './weather.js';
import { HttpError, json } from './util.js';
import { ensureSchema } from './schema.js';
import { runCron } from './cron.js';
import ASSETS from './assets.gen.js';
import { privacyHtml } from './privacy.js';
import { guideHtml, videoHtml, guideJs } from './guide.js';
import { serveMedia } from './media.js';

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=(self)',
};
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com", // Cloudflare のアクセス解析（Cookie を使わない）
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://cloudflareinsights.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  // エンディングノートのアプリの中に表示できるようにする（2026-12-19 に本番で変更された内容を、ソースにも反映）
  "frame-ancestors 'self' https://endingnote.rikutotakemoto.com https://ending.rikutotakemoto.com",
].join('; ');
// 使い方ガイド：動画・画像は同じサイトから（/guide/m/）
const GUIDE_CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "media-src 'self'",
  "connect-src 'self' https://cloudflareinsights.com",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

function serveAsset(path, request) {
  let a = ASSETS[path];
  if (!a && (path === '/' || path.startsWith('/i/') || path.startsWith('/p/') || path === '/index.html')) a = ASSETS['/index.html'];
  if (!a) return null;
  const etag = `"${a.hash}"`;
  const headers = { 'content-type': a.type, etag, ...SECURITY };
  if (a.type.startsWith('text/html')) {
    headers['cache-control'] = 'no-cache';
    headers['content-security-policy'] = CSP;
  } else if (a.immutable) {
    headers['cache-control'] = 'public, max-age=31536000, immutable';
  } else if (path === '/sw.js' || path === '/manifest.webmanifest') {
    headers['cache-control'] = 'no-cache';
  } else {
    headers['cache-control'] = 'public, max-age=86400';
  }
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : a.body, { headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path.startsWith('/api/') || path.startsWith('/feed/')) await ensureSchema(env);
      if (path === '/api/google/callback') return await handleGoogleCallback(env, url);
      if (path === '/api/weather' || path.startsWith('/api/geo/')) {
        const r = await handleWeatherApi(request, env, url);
        if (r) return r;
      }
      if (path.startsWith('/api/')) return await handleApi(request, env, url, ctx);
      if (path.startsWith('/feed/')) return await handleFeed(env, url);
      if (path === '/privacy') return new Response(privacyHtml(env), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600', ...SECURITY } });
      if (path === '/guide') return Response.redirect(url.origin + '/guide/', 301);
      if (path === '/guide/video/') return Response.redirect(url.origin + '/guide/video', 301);
      if (path === '/guide/video') return new Response(request.method === 'HEAD' ? null : videoHtml(url.origin), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=600', 'content-security-policy': GUIDE_CSP, ...SECURITY } });
      if (path === '/guide/') return new Response(request.method === 'HEAD' ? null : guideHtml(url.origin), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=600', 'content-security-policy': GUIDE_CSP, ...SECURITY } });
      if (path === '/guide/guide.js') return new Response(guideJs, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=600', ...SECURITY } });
      if (path.startsWith('/guide/m/') && (request.method === 'GET' || request.method === 'HEAD')) {
        const r = await serveMedia(request, env, ctx, path.slice('/guide/m/'.length));
        if (r) return r;
      }
      if (request.method === 'GET' || request.method === 'HEAD') {
        const r = serveAsset(path, request);
        if (r) return r;
      }
      return new Response('not found', { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.log('error', path, e && e.stack || e);
      return json({ error: 'サーバーエラーが発生しました' }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env, event));
  },
};
