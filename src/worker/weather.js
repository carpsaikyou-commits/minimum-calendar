// 天気予報と地域の検索（サーバー側）
// - 位置は約10km（緯度経度0.1度）に丸めてから外部に問い合わせる。正確な現在地は受け取らない・保存しない
// - 予報は D1 に30分キャッシュ。取得に失敗したときは、古い予報を「いつの予報か」と一緒に返す
import { json, fail } from './util.js';
import { MUNI } from './muni.js';

const FRESH_MS = 30 * 60 * 1000;
const STALE_MAX_MS = 36 * 3600 * 1000;
const DAYS = 10;

const round = (v, step) => Math.round(v / step) * step;
const num = (v) => (v == null || v === '' ? NaN : Number(v));

function readPoint(url, step) {
  const lat = num(url.searchParams.get('lat'));
  const lon = num(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) fail(400, '場所が正しくありません');
  return { lat: Number(round(lat, step).toFixed(2)), lon: Number(round(lon, step).toFixed(2)) };
}

async function fetchJson(u, ms = 8000, headers = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(u, { signal: ctl.signal, headers: { 'user-agent': 'minimum-calendar (calendar.rikutotakemoto.com)', ...headers } });
    if (!r.ok) throw new Error('upstream ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// Open-Meteo の応答を、アプリで使う小さな形にする
export function compactForecast(d) {
  const H = d.hourly || {};
  const D = d.daily || {};
  const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
  const r0 = (v) => (v == null ? null : Math.round(v));
  return {
    current: d.current ? { t: d.current.time, temp: r1(d.current.temperature_2m), code: d.current.weather_code, day: d.current.is_day } : null,
    daily: (D.time || []).map((t, i) => ({
      d: t,
      code: D.weather_code ? D.weather_code[i] : null,
      max: r0(D.temperature_2m_max && D.temperature_2m_max[i]),
      min: r0(D.temperature_2m_min && D.temperature_2m_min[i]),
      pop: D.precipitation_probability_max ? r0(D.precipitation_probability_max[i]) : null,
    })),
    hourly: {
      start: H.time && H.time[0],
      temp: (H.temperature_2m || []).map(r1),
      code: H.weather_code || [],
      pop: (H.precipitation_probability || []).map(r0),
      wind: (H.wind_speed_10m || []).map(r1),
    },
  };
}

async function upstream(env, p) {
  const key = env.OPEN_METEO_KEY;
  const host = key ? 'https://customer-api.open-meteo.com' : 'https://api.open-meteo.com';
  const q = new URLSearchParams({
    latitude: String(p.lat), longitude: String(p.lon),
    current: 'temperature_2m,weather_code,is_day',
    hourly: 'temperature_2m,weather_code,precipitation_probability,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'Asia/Tokyo', forecast_days: String(DAYS), wind_speed_unit: 'ms',
  });
  if (key) q.set('apikey', key);
  return compactForecast(await fetchJson(`${host}/v1/forecast?${q}`));
}

async function budgetOk(env) {
  const limit = Number(env.WX_DAILY_LIMIT || 5000);
  const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const k = 'budget:' + day;
  const row = await env.DB.prepare('SELECT data FROM wx_cache WHERE key = ?').bind(k).first();
  const n = row ? Number(row.data) || 0 : 0;
  if (n >= limit) return false;
  await env.DB.prepare('INSERT INTO wx_cache (key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at').bind(k, String(n + 1), Date.now()).run();
  return true;
}

export async function getForecast(env, p) {
  const key = `wx:${p.lat.toFixed(1)}:${p.lon.toFixed(1)}`;
  const row = await env.DB.prepare('SELECT data, fetched_at FROM wx_cache WHERE key = ?').bind(key).first();
  const now = Date.now();
  if (row && now - row.fetched_at < FRESH_MS) return { ...JSON.parse(row.data), fetchedAt: row.fetched_at, stale: false };
  let err = null;
  if (await budgetOk(env)) {
    try {
      const data = await upstream(env, p);
      await env.DB.prepare('INSERT INTO wx_cache (key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at').bind(key, JSON.stringify(data), now).run();
      return { ...data, fetchedAt: now, stale: false };
    } catch (e) {
      err = e;
      console.log('weather error', e && e.message);
    }
  }
  if (row && now - row.fetched_at < STALE_MAX_MS) return { ...JSON.parse(row.data), fetchedAt: row.fetched_at, stale: true };
  void err;
  fail(503, '天気予報を取得できませんでした。時間をおいてお試しください');
}

// ---------- 地域名 ----------
function muniName(code) {
  const m = MUNI[String(Number(code))];
  return m ? { pref: m[0], name: m[1] } : null;
}

async function reverse(p) {
  try {
    const d = await fetchJson(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${p.lat}&lon=${p.lon}`, 6000);
    const r = d && d.results;
    return r && r.muniCd ? muniName(r.muniCd) : null;
  } catch {
    return null;
  }
}

const norm = (s) => String(s || '').normalize('NFKC').replace(/[\s　]/g, '').toLowerCase();
const dist = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));

// 市区町村名に前方一致するもの（例：「那覇」→ 那覇市、「渋谷」→ 渋谷区）
function muniMatches(nq) {
  if (nq.length < 2) return [];
  const hits = [];
  for (const [pref, name] of Object.values(MUNI)) {
    const np = norm(pref);
    if (norm(name).startsWith(nq) || (nq.length > np.length && nq.startsWith(np) && norm(pref + name).startsWith(nq))) hits.push({ pref, name });
  }
  hits.sort((a, b) => a.name.length - b.name.length);
  // 「札幌市」があれば「札幌市北区」などの区は候補から外す
  return hits.filter((h) => !hits.some((o) => o !== h && o.pref === h.pref && h.name.startsWith(o.name))).slice(0, 3);
}

export async function searchPlaces(q, near) {
  const nq = norm(q);
  const addressLike = /[0-9０-９]|丁目|番地|[都道府県市区町村]/.test(q);
  const munis = muniMatches(nq);
  const gsiSearch = (text) => fetchJson(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(text)}`, 6000).catch(() => []);
  const [gsi, om, ...mres] = await Promise.all([
    gsiSearch(q),
    fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=ja&countryCode=JP`, 6000).catch(() => ({})),
    ...munis.map((m) => gsiSearch(m.pref + m.name)),
  ]);
  const out = [];
  munis.forEach((m, i) => {
    const list = Array.isArray(mres[i]) ? mres[i] : [];
    const f = list.find((x) => x && x.properties && x.properties.title === m.pref + m.name) || list[0];
    const c = f && f.geometry && f.geometry.coordinates;
    if (c) out.push({ name: m.pref + m.name, lat: c[1], lon: c[0], score: 6 - i * 0.1, key: norm(m.name) });
  });
  // Open-Meteo（GeoNames）：人口の多い地名ほど上に
  ((om && om.results) || []).forEach((r, i) => {
    const area = [r.admin1, r.admin2 && !/[a-z]/i.test(r.admin2) ? r.admin2 : ''].filter(Boolean).join('');
    const name = `${area}${r.name && !area.endsWith(r.name) ? r.name : ''}` || r.name;
    const nn = norm(r.name);
    const score = (nn === nq || norm(r.admin2) === nq ? 2 : nn.startsWith(nq) || norm(r.admin2).startsWith(nq) ? 1.5 : nn.includes(nq) ? 1 : 0)
      + Math.min(3, Math.log10((r.population || 0) + 1) / 2) - i * 0.01;
    out.push({ name, lat: r.latitude, lon: r.longitude, score, key: nn });
  });
  // 国土地理院：住所・町名（市区町村名を補う）
  (Array.isArray(gsi) ? gsi : []).slice(0, 40).forEach((f, i) => {
    const pr = (f && f.properties) || {};
    const c = f && f.geometry && f.geometry.coordinates;
    if (!pr.title || !c) return;
    const hit = norm(pr.title).includes(nq);
    if (!hit && !(addressLike && i < 3)) return;
    if ([...pr.title].length > 18 || /消防|警察|学校|出張所|事務所/.test(pr.title)) return;
    const m = pr.addressCode ? muniName(pr.addressCode) : null;
    const name = m && !pr.title.startsWith(m.pref) ? `${m.pref}${m.name}${pr.title}` : pr.title;
    const t = norm(pr.title);
    const score = (t === nq || t.endsWith(nq) ? 1.6 : 1) - i * 0.01;
    out.push({ name, lat: c[1], lon: c[0], score, key: t });
  });
  // 近く（約2km以内）で同じ地名の候補はまとめる
  const uniq = [];
  for (const c of out) {
    const same = uniq.find((u) => dist(u, c) < 0.02 && (norm(u.name).endsWith(c.key) || norm(c.name).endsWith(u.key) || u.key === c.key));
    if (same) { if (c.name.length > same.name.length && c.score <= same.score) same.name = c.name; continue; }
    uniq.push(c);
  }
  // 地域を設定している場合は近い順を優先（同じ名前の町が全国にあるため）
  const rank = (c) => c.score - (near ? Math.min(3, dist(c, near) / 1.5) : 0);
  uniq.sort((a, b) => rank(b) - rank(a));
  return uniq.slice(0, 8).map((c) => ({ name: c.name, lat: Number(c.lat.toFixed(3)), lon: Number(c.lon.toFixed(3)) }));
}

// 地名の検索・逆ジオコーディングは Cloudflare のキャッシュに残し、外部サービスへの問い合わせを減らす
async function cached(url, ttl, fn) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(url.toString(), { method: 'GET' });
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) return hit.json();
  }
  const v = await fn();
  if (cache && v) {
    const r = new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` } });
    await cache.put(key, r).catch(() => {});
  }
  return v;
}

// ---------- API ----------
export async function handleWeatherApi(request, env, url) {
  const path = url.pathname;
  if (path === '/api/weather' && request.method === 'GET') {
    const p = readPoint(url, 0.1);
    const f = await getForecast(env, p);
    return json({ ...f, lat: p.lat, lon: p.lon, source: { name: 'Open-Meteo', url: 'https://open-meteo.com/', license: 'CC BY 4.0' } }, 200, { 'cache-control': 'private, max-age=600' });
  }
  if (path === '/api/geo/reverse' && request.method === 'GET') {
    const p = readPoint(url, 0.01);
    const u = new URL(`https://geo.cache/v2/reverse?lat=${p.lat}&lon=${p.lon}`);
    const m = await cached(u, 30 * 86400, async () => ({ place: await reverse(p) }));
    return json({ place: m ? m.place : null, source: '国土地理院' });
  }
  if (path === '/api/geo/search' && request.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 60);
    if (!q) fail(400, '場所の名前を入れてください');
    const nl = url.searchParams.get('near');
    let near = null;
    if (nl) {
      const [a, b] = nl.split(',').map(Number);
      if (Number.isFinite(a) && Number.isFinite(b)) near = { lat: a, lon: b };
    }
    const u = new URL(`https://geo.cache/v2/search?q=${encodeURIComponent(norm(q))}&near=${near ? `${near.lat.toFixed(1)},${near.lon.toFixed(1)}` : ''}`);
    const r = await cached(u, 7 * 86400, async () => {
      const places = await searchPlaces(q, near);
      return places.length ? { places } : null;
    });
    return json({ places: r ? r.places : [] });
  }
  return null;
}
