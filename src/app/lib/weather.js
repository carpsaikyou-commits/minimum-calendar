// 天気予報（端末側）
// - 地域（現在地または手動で選んだ市区町村）は、この端末の中だけに保存する。サーバーやグループには保存しない
// - 現在地は、ボタンを押したときと、アプリを開いたとき（許可済みで3時間以上たっていれば）にだけ確認する。追跡はしない
// - サーバーへは約10km単位に丸めた位置だけを送る
import { get } from './api.js';
import { S, emit } from './store.js';
import { todayLocal, addDays } from '../../shared/dates.js';

const KEY = 'mc2_wx';
const FRESH = 30 * 60 * 1000;
const GPS_REFRESH = 3 * 3600 * 1000;
export const STALE_AFTER = 3 * 3600 * 1000;
export const FORECAST_DAYS = 10;

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const saved = load();
export const W = {
  region: saved.region || null, // { mode: 'gps'|'manual', name, pref, lat, lon, at }
  cells: saved.cells || {}, // key -> { data, at }
  loading: {},
  error: {},
  locating: false,
  locError: '',
};
function save() {
  // 予定の場所の予報は、最近の6か所だけ残す
  const keys = Object.keys(W.cells).sort((a, b) => (W.cells[b].at || 0) - (W.cells[a].at || 0));
  const cells = {};
  for (const k of keys.slice(0, 6)) cells[k] = W.cells[k];
  W.cells = cells;
  try { localStorage.setItem(KEY, JSON.stringify({ region: W.region, cells })); } catch {}
}

const r1 = (v) => Math.round(v * 10) / 10;
export const cellKey = (lat, lon) => `${r1(lat).toFixed(1)},${r1(lon).toFixed(1)}`;
export const wxEnabled = () => S.settings.prefs.weather !== false;
export const homeKey = () => (W.region ? cellKey(W.region.lat, W.region.lon) : null);
export const homeCell = () => { const k = homeKey(); return k ? W.cells[k] || null : null; };

// ---------- 取得 ----------
export async function loadCell(lat, lon, { force = false } = {}) {
  const k = cellKey(lat, lon);
  const c = W.cells[k];
  if (!force && c && c.data && Date.now() - c.at < FRESH) return c;
  if (W.loading[k]) return W.loading[k];
  W.loading[k] = (async () => {
    try {
      const [la, lo] = k.split(',');
      const data = await get(`/api/weather?lat=${la}&lon=${lo}`, { timeout: 15000 });
      W.cells[k] = { data, at: Date.now() };
      delete W.error[k];
      save();
    } catch (e) {
      W.error[k] = { message: e.message, at: Date.now() };
    } finally {
      delete W.loading[k];
      emit();
    }
    return W.cells[k] || null;
  })();
  emit();
  return W.loading[k];
}
export function refreshHome(force) {
  if (!wxEnabled() || !W.region) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  loadCell(W.region.lat, W.region.lon, { force });
}

// ---------- 地域 ----------
function geoError(e) {
  if (!e) return '現在地を取得できませんでした';
  if (e.code === 1) return '位置情報が許可されていません。端末の設定で許可するか、地域を検索して設定してください';
  if (e.code === 3) return '現在地の取得に時間がかかっています。もう一度お試しいただくか、地域を検索してください';
  return '現在地を取得できませんでした。地域を検索して設定してください';
}
export function locate({ silent = false } = {}) {
  if (!('geolocation' in navigator)) {
    W.locError = 'この端末では位置情報を使えません。地域を検索して設定してください';
    emit();
    return Promise.resolve(false);
  }
  W.locating = true;
  W.locError = '';
  emit();
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(async (pos) => {
      // 市区町村がわかる程度（約2km）に丸めてから送る
      const lat = Math.round(pos.coords.latitude * 50) / 50;
      const lon = Math.round(pos.coords.longitude * 50) / 50;
      let place = null;
      try { place = (await get(`/api/geo/reverse?lat=${lat}&lon=${lon}`)).place; } catch {}
      W.region = { mode: 'gps', name: place ? place.name : '現在地', pref: place ? place.pref : '', lat: r1(lat), lon: r1(lon), at: Date.now() };
      W.locating = false;
      save();
      emit();
      refreshHome(true);
      resolve(true);
    }, (e) => {
      W.locating = false;
      if (!silent) W.locError = geoError(e);
      emit();
      resolve(false);
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 30 * 60 * 1000 });
  });
}
export function setManualRegion(p) {
  W.region = { mode: 'manual', name: p.name, pref: '', lat: r1(p.lat), lon: r1(p.lon), at: Date.now() };
  W.locError = '';
  save();
  emit();
  refreshHome(true);
}
export function clearRegion() {
  W.region = null;
  W.cells = {};
  W.locError = '';
  save();
  emit();
}
// 起動時：現在地モードで、すでに許可されていて3時間以上たっていれば、1回だけ確認する
export async function startWeather() {
  if (!wxEnabled() || !W.region) return;
  refreshHome();
  if (W.region.mode === 'gps' && Date.now() - (W.region.at || 0) > GPS_REFRESH && navigator.permissions) {
    try {
      const st = await navigator.permissions.query({ name: 'geolocation' });
      if (st.state === 'granted') locate({ silent: true });
    } catch {}
  }
}
export async function searchPlace(q) {
  const near = W.region ? `&near=${W.region.lat},${W.region.lon}` : '';
  return (await get(`/api/geo/search?q=${encodeURIComponent(q)}${near}`, { timeout: 12000 })).places || [];
}

// ---------- 表示用 ----------
const CODES = [
  [[0], '快晴', 'wsun'], [[1], '晴れ', 'wsun'], [[2], '晴れ時々くもり', 'wpartly'], [[3], 'くもり', 'wcloud'],
  [[45, 48], '霧', 'wfog'], [[51, 53, 55, 56, 57], '霧雨', 'wdrizzle'], [[61, 63, 66, 80, 81], '雨', 'wrain'],
  [[65, 82, 67], '強い雨', 'wrain'], [[71, 73, 77, 85], '雪', 'wsnow'], [[75, 86], '強い雪', 'wsnow'], [[95, 96, 99], '雷雨', 'wthunder'],
];
export function describe(code, night = false) {
  const c = CODES.find((x) => x[0].includes(code));
  if (!c) return { label: '―', icon: 'wcloud', tone: 't-cloud' };
  let icon = c[2];
  if (night && (icon === 'wsun')) icon = 'wmoon';
  const tone = 't-' + (icon === 'wsun' || icon === 'wmoon' ? 'sun' : icon === 'wpartly' ? 'partly' : icon === 'wrain' || icon === 'wdrizzle' || icon === 'wthunder' ? 'rain' : icon === 'wsnow' ? 'snow' : 'cloud');
  return { label: c[1], icon, tone };
}
// 予報がある日だけ返す（過去の日や予報範囲外は null）
export function dayWx(cell, date) {
  if (!cell || !cell.data || !cell.data.daily) return null;
  if (date < todayLocal()) return null;
  return cell.data.daily.find((x) => x.d === date) || null;
}
export const inForecast = (date) => date >= todayLocal() && date < addDays(todayLocal(), FORECAST_DAYS);
export function hourly(cell, date, step = 3) {
  const h = cell && cell.data && cell.data.hourly;
  if (!h || !h.start) return [];
  const base = h.start.slice(0, 10);
  const off = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(base + 'T00:00:00Z')) / 86400000) * 24;
  const out = [];
  for (let hh = 0; hh < 24; hh += step) {
    const i = off + hh;
    if (i < 0 || i >= h.temp.length || h.temp[i] == null) continue;
    out.push({ h: hh, temp: h.temp[i], code: h.code[i], pop: h.pop[i], wind: h.wind[i] });
  }
  return out;
}
export function hourAt(cell, date, time) {
  const h = cell && cell.data && cell.data.hourly;
  if (!h || !h.start || !time) return null;
  const off = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(h.start.slice(0, 10) + 'T00:00:00Z')) / 86400000) * 24 + Number(time.slice(0, 2));
  if (off < 0 || off >= h.temp.length || h.temp[off] == null) return null;
  const pops = [h.pop[off], h.pop[off + 1]].filter((v) => v != null);
  return { temp: h.temp[off], code: h.code[off], pop: pops.length ? Math.max(...pops) : null, wind: h.wind[off] };
}
export function fetchedLabel(cell) {
  if (!cell || !cell.data) return '';
  const t = new Date(cell.data.fetchedAt || cell.at);
  const d = new Date(t.getTime() + 9 * 3600000);
  const today = todayLocal();
  const ds = d.toISOString().slice(0, 10);
  const hm = `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return ds === today ? `${hm}` : `${Number(ds.slice(5, 7))}/${Number(ds.slice(8, 10))} ${hm}`;
}
export function isStale(cell) {
  if (!cell || !cell.data) return true;
  return !!cell.data.stale || Date.now() - (cell.data.fetchedAt || cell.at) > STALE_AFTER;
}
export const placeLabel = (r) => (r ? r.name : '');
// 予定の場所（予定に保存した地域）
export const eventGeo = (ev) => (ev && ev.meta && ev.meta.geo && Number.isFinite(ev.meta.geo.lat) ? ev.meta.geo : null);
export function mapUrl(q) {
  const ios = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
  return ios ? `https://maps.apple.com/?q=${encodeURIComponent(q)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
