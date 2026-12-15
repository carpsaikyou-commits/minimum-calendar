// アプリの状態・端末内保存・サーバー同期・元に戻す
import { useEffect, useState } from 'preact/hooks';
import { get, post, put, ApiError } from './api.js';
import { defaultSettings, normalizeSettings } from './defaults.js';
import { todayLocal, isDate } from '../../shared/dates.js';

const LS = {
  acct: 'mc2_acct',
  guest: 'mc2_guest',
  queue: 'mc2_queue',
  ui: 'mc2_ui',
  legacy: 'mc_data_v1',
  legacyDone: 'mc2_legacy_done',
};

const readLS = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

const savedUi = readLS(LS.ui, {});
export const S = {
  booting: true,
  me: null, // null = ログインなし（この端末だけ）
  settings: defaultSettings(),
  events: {},
  groups: [],
  invites: [],
  dayMarks: {},
  shiftShares: { mine: [], incoming: [] }, // シフトの共有ルール（自分→相手、相手→自分）
  eventRules: { mine: [], incoming: [] }, // 予定のまとめて共有（自分→相手、相手→自分）
  polls: [], // 日程調整（自分がつくった・自分に届いた）
  since: 0,
  epoch: 0,
  queue: [],
  net: { online: typeof navigator === 'undefined' ? true : navigator.onLine, syncing: false, error: null, lastSync: 0, savedAt: 0, authExpired: false },
  conflict: null, // 別の端末・メンバーと変更がぶつかった操作（上書きする場合に使う）
  config: { ai: null, google: false },
  ui: {
    tab: savedUi.tab || null,
    view: ['week', '3day', 'day', 'list'].includes(savedUi.view) ? savedUi.view : 'month',
    selected: todayLocal(),
    cursor: todayLocal(),
    scope: savedUi.scope || 'all', // all | mine | <groupId>
    hideMembers: Array.isArray(savedUi.hideMembers) ? savedUi.hideMembers.slice(0, 50) : [],
  },
  toast: null,
  undo: null,
  rev: 0,
};

// ---------- 変更通知 ----------
const listeners = new Set();
let pending = false;
export function emit() {
  S.rev++;
  if (pending) return;
  pending = true;
  queueMicrotask(() => {
    pending = false;
    for (const l of listeners) l(S.rev);
  });
}
export function useStore() {
  const [, set] = useState(0);
  useEffect(() => {
    const l = (r) => set(r);
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
  return S;
}
export function setUi(patch) {
  Object.assign(S.ui, patch);
  writeLS(LS.ui, { tab: S.ui.tab, view: S.ui.view, scope: S.ui.scope, hideMembers: S.ui.hideMembers });
  emit();
}

// ---------- 端末内保存 ----------
let saveTimer = null;
function writeNow() {
  clearTimeout(saveTimer);
  const ok = S.me
    // settingsDirty：サーバーへまだ送っていない設定の変更がある（次に開いたときに送る）
    // settingsLoaded：サーバーの設定を一度でも受け取ったか。settingsPending：受け取る前に端末で変えた設定（受け取った後に重ねる）
    ? writeLS(LS.acct, { me: S.me, settings: S.settings, settingsDirty, settingsLoaded, settingsPending, events: S.events, groups: S.groups, invites: S.invites, dayMarks: S.dayMarks, shiftShares: S.shiftShares, eventRules: S.eventRules, polls: S.polls, since: S.since, epoch: S.epoch, config: S.config })
    : writeLS(LS.guest, { settings: S.settings, events: S.events, dayMarks: S.dayMarks });
  if (!ok) toast('端末の保存容量が足りません', { error: true });
}
export function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 250);
}
const persistQueue = () => writeLS(LS.queue, { user: S.me && S.me.id, ops: S.queue });

// ---------- トースト ----------
let toastTimer = null;
export function toast(text, opt = {}) {
  clearTimeout(toastTimer);
  S.toast = { text, id: Date.now(), undo: !!opt.undo, error: !!opt.error, chara: opt.chara || null, action: opt.action || null };
  emit();
  toastTimer = setTimeout(() => { S.toast = null; if (opt.undo) S.undo = null; emit(); }, opt.action ? 9000 : opt.undo ? 6500 : opt.chara ? 3800 : 2600);
}
export function hideToast() { clearTimeout(toastTimer); S.toast = null; emit(); }

// ---------- ID ----------
const ALPH = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newId(prefix = 'e') {
  const r = crypto.getRandomValues(new Uint8Array(14));
  return prefix + [...r].map((b) => ALPH[b % 36]).join('');
}
export const myId = () => (S.me ? S.me.id : 'local');

// ---------- 予定の変更 ----------
function strip(ev) {
  const { catInfo, canEdit, busy, _pending, _base, upd, by, ...rest } = ev;
  return rest;
}
const opId = (o) => (o.op === 'delete' ? o.id : o.event.id);
function applyLocal(op) {
  const prev = S.events[opId(op)];
  // base：編集を始めた時点でこの端末が知っているサーバーの更新時刻（ほかの端末との競合の検出に使う）
  if (!('base' in op)) op.base = prev ? (prev._pending ? prev._base ?? null : prev.upd ?? null) : null;
  if (op.op === 'delete') { delete S.events[op.id]; return; }
  S.events[op.event.id] = { ...(prev || {}), ...op.event, owner: (prev && prev.owner) || myId(), upd: Date.now(), _pending: !!S.me, _base: op.base };
}
function enqueue(ops) {
  if (!S.me) return;
  for (const o of ops) {
    const id = o.op === 'delete' ? o.id : o.event.id;
    // 同じ予定への未送信の変更はまとめる
    const i = S.queue.findIndex((q) => opId(q) === id && q.op === o.op && !q.sent);
    if (i >= 0) S.queue[i] = o; else S.queue.push(o);
  }
  persistQueue();
  scheduleFlush(300);
}

// 予定を保存（新規・更新）。undo: 元に戻すを出すか
export function saveEvents(list, { label, undo = true, dedupeDay = false, quiet = false, chara = null } = {}) {
  const inverse = [];
  const ops = [];
  for (const raw of list) {
    const ev = strip(raw);
    const prev = S.events[ev.id];
    inverse.push(prev ? { op: 'upsert', event: strip(prev) } : { op: 'delete', id: ev.id });
    ops.push({ op: 'upsert', event: ev, ...(dedupeDay ? { dedupeDay: true } : {}) });
  }
  ops.forEach(applyLocal);
  enqueue(ops);
  persist();
  if (undo) S.undo = { inverse };
  if (!quiet) toast(label || '保存しました', { undo, chara });
  emit();
}
export const saveEvent = (ev, opt) => saveEvents([ev], opt);

export function deleteEvents(ids, { label = '削除しました', undo = true } = {}) {
  const inverse = [];
  const ops = [];
  for (const id of ids) {
    const prev = S.events[id];
    if (!prev) continue;
    inverse.push({ op: 'upsert', event: strip(prev) });
    ops.push({ op: 'delete', id });
  }
  ops.forEach(applyLocal);
  enqueue(ops);
  persist();
  if (undo) S.undo = { inverse };
  toast(label, { undo });
  emit();
}

export function runUndo() {
  const u = S.undo;
  if (!u) return;
  S.undo = null;
  u.inverse.forEach(applyLocal);
  enqueue(u.inverse);
  persist();
  toast('元に戻しました');
  emit();
}

// ---------- 設定 ----------
let settingsDirty = false;
let settingsTimer = null;
// 受信の途中で変えた設定・送った設定を、古い受信結果で戻さないための数
let settingsSeq = 0; // 端末で設定を変えた回数
let settingsAcks = 0; // サーバーが設定を受け取った回数
// ログイン直後は、サーバーの設定を受け取るまで端末の設定は初期状態。
// その間に設定を送ると、サーバーの設定が初期状態で上書きされるので、受け取るまでは送らずに変更分だけを覚えておく
let settingsLoaded = true;
let settingsPending = null;
// 設定の一部を重ねる（prefs は一部だけを変え、ほかの表示設定を消さない）
const mergeSettings = (base, patch) => {
  const out = { ...base, ...patch };
  if (patch.prefs) out.prefs = { ...(base.prefs || {}), ...patch.prefs };
  return out;
};
export function updateSettings(patch) {
  settingsSeq++;
  S.settings = mergeSettings(S.settings, patch);
  if (S.me && !settingsLoaded) settingsPending = mergeSettings(settingsPending || {}, patch);
  persist();
  emit();
  if (!S.me) return;
  settingsDirty = true;
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(pushSettings, 700);
}
async function pushSettings() {
  if (!S.me || !settingsDirty || !settingsLoaded) return;
  try {
    await put('/api/settings', { settings: S.settings });
    settingsAcks++;
    settingsDirty = false;
    persist();
  } catch (e) {
    if (e.status === 0) return; // オフライン：あとで送る
    settingsDirty = false;
    toast(e.message, { error: true });
  }
}

// 印のない日にだけ印を足す（ログイン前のデータの移行・バックアップからの復元）。足した日数を返す
export async function addDayMarks(marks) {
  const by = { free: [], busy: [] };
  for (const [d, m] of Object.entries(marks || {})) if (isDate(d) && by[m] && !S.dayMarks[d]) by[m].push(d);
  for (const m of ['free', 'busy']) for (let i = 0; i < by[m].length; i += 62) await setDayMarks(by[m].slice(i, i + 62), m);
  return by.free.length + by.busy.length;
}

export async function setDayMarks(dates, mark) {
  for (const d of dates) { if (mark) S.dayMarks[d] = mark; else delete S.dayMarks[d]; }
  persist();
  emit();
  if (S.me) {
    try { await put('/api/daymarks', { dates, mark: mark || null }); } catch (e) { toast(e.message, { error: true }); }
  }
}

// ---------- 同期 ----------
let flushing = false;
let flushTimer = null;
export function scheduleFlush(ms = 0) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, ms);
}
export async function flush() {
  if (!S.me || flushing || S.net.authExpired) return;
  if (!S.queue.length) return;
  flushing = true;
  const batch = S.queue.slice(0, 300);
  batch.forEach((o) => { o.sent = true; });
  S.net.syncing = true;
  emit();
  let needFull = false;
  try {
    const r = await post('/api/events/batch', { ops: batch.map(({ sent, ...o }) => o) }, { timeout: 45000 });
    S.queue = S.queue.filter((o) => !batch.includes(o));
    // 送信前に始まった受信の結果で、保存したばかりの変更が消えないように覚えておく
    // （同じ日のシフトにまとめられた場合は、まとめ先の予定として覚える）
    const okRes = new Map((r.results || []).filter((x) => x.status === 'ok').map((x) => [x.id, x]));
    for (const o of batch) {
      const res = okRes.get(opId(o));
      if (!res) continue;
      const { sent, ...rest } = o;
      const op = res.mappedId && res.mappedId !== res.id && rest.event ? { ...rest, event: { ...rest.event, id: res.mappedId } } : rest;
      acked.push({ seq: ++ackSeq, op, now: r.now || null });
    }
    const errors = [];
    const conflicts = [];
    for (const res of r.results || []) {
      if (res.status === 'error') { errors.push(res.error); needFull = true; }
      if (res.status === 'conflict') {
        const op = batch.find((o) => opId(o) === res.id);
        if (op) { const { sent, ...rest } = op; conflicts.push({ ...rest, force: true }); }
        needFull = true;
      }
      if (res.mappedId && res.mappedId !== res.id) { delete S.events[res.id]; needFull = true; }
      if (res.status === 'ok' && r.now) {
        // 送った変更が反映された：同じ予定の続きの変更は、この時刻を基準にする
        for (const q of S.queue) if (opId(q) === res.id) q.base = r.now;
        const ev = S.events[res.id];
        if (ev && ev._pending) {
          // 続きの変更がまだ送信待ちなら未送信のまま。なければ保存済み（サーバーの保存時刻を記録）
          if (S.queue.some((q) => opId(q) === res.id)) ev._base = r.now;
          else { ev._pending = false; ev.upd = r.now; delete ev._base; }
        }
      }
    }
    if (errors.length) toast(errors[0], { error: true });
    if (conflicts.length) {
      S.conflict = conflicts;
      toast(`${conflicts.length > 1 ? `${conflicts.length}件の予定` : 'この予定'}は、別の端末かメンバーが先に変更していました。最新の内容を表示しています`, { error: true, action: { label: '自分の変更で上書き', run: overrideConflict } });
    }
    S.net.error = null;
    S.net.savedAt = Date.now();
    setTimeout(emit, 2600);
  } catch (e) {
    batch.forEach((o) => { delete o.sent; });
    if (e.status === 401) { S.net.authExpired = true; }
    else if (e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) {
      // 送れない内容は捨てて、サーバーの状態に合わせる
      S.queue = S.queue.filter((o) => !batch.includes(o));
      toast(e.message, { error: true });
      needFull = true;
    } else {
      S.net.error = e.message;
      scheduleFlush(15000);
    }
  } finally {
    flushing = false;
    S.net.syncing = false;
    persistQueue();
    persist();
    emit();
  }
  if (!S.net.authExpired && !S.net.error) {
    if (S.queue.length) scheduleFlush(0);
    else await pull(needFull);
  }
}

let pulling = null;
// サーバーが保存を確認した変更（受信の途中で確認されたものを、受信結果に重ねるため）
let ackSeq = 0;
let acked = [];
export function pull(full = false) {
  if (!S.me) return Promise.resolve();
  if (pulling) return pulling;
  const startSeq = ackSeq;
  let again = false;
  pulling = (async () => {
    S.net.syncing = true;
    emit();
    try {
      const q = full || !S.since ? '' : `?since=${S.since}&epoch=${S.epoch}`;
      const seq0 = settingsSeq, ack0 = settingsAcks;
      const d = await get('/api/sync' + q, { timeout: 45000 });
      S.me = d.me;
      if (!settingsLoaded) {
        // ログイン後に初めて受け取った設定：その前に端末で変えた分だけを重ねて送る
        S.settings = normalizeSettings(d.settings);
        if (settingsPending) S.settings = mergeSettings(S.settings, settingsPending);
        settingsLoaded = true;
        if (settingsPending) {
          settingsPending = null;
          settingsDirty = true;
          clearTimeout(settingsTimer);
          settingsTimer = setTimeout(pushSettings, 0);
        } else settingsDirty = false;
      } else if (!settingsDirty && settingsSeq === seq0 && settingsAcks === ack0) {
        // 受信の途中で設定を変えた・送った場合は、その受信結果の設定は古いかもしれないので使わない（次の受信で合わせる）
        S.settings = normalizeSettings(d.settings);
      }
      S.groups = d.groups || [];
      S.invites = d.invites || [];
      S.dayMarks = d.dayMarks || {};
      if (d.shiftShares) S.shiftShares = d.shiftShares;
      if (d.eventRules) S.eventRules = d.eventRules;
      if (d.polls) S.polls = d.polls;
      if (d.full) {
        const map = {};
        for (const e of d.events) map[e.id] = e;
        S.events = map;
      } else {
        for (const e of d.events) S.events[e.id] = e;
        for (const id of d.removed || []) delete S.events[id];
      }
      // 受信を始めた後に保存された変更は、この結果にまだ入っていないので重ね直し、もう一度受信する
      const late = acked.filter((a) => a.seq > startSeq);
      for (const a of late) {
        applyLocal(a.op);
        const ev = a.op.op === 'delete' ? null : S.events[a.op.event.id];
        // サーバーが保存を確認済みの変更なので「未送信」にしない（送信待ちの続きの変更は、すぐ下で重ね直す）
        if (ev && a.now) { ev._pending = false; ev.upd = a.now; delete ev._base; }
      }
      acked = late;
      again = late.length > 0;
      for (const o of S.queue) applyLocal(o);
      S.since = d.now;
      S.epoch = d.epoch;
      S.net.error = null;
      S.net.authExpired = false;
      S.net.lastSync = Date.now();
      if (S.ui.scope !== 'all' && S.ui.scope !== 'mine' && !S.groups.some((g) => g.id === S.ui.scope)) setUi({ scope: 'all' });
      persist();
    } catch (e) {
      if (e.status === 401) S.net.authExpired = true;
      else S.net.error = e.message;
    } finally {
      S.net.syncing = false;
      pulling = null;
      emit();
    }
    if (again) await pull();
  })();
  return pulling;
}
export const syncNow = async () => { await flush(); if (!S.queue.length) await pull(); };

// 競合した変更を、自分の内容で上書きする
export function overrideConflict() {
  const ops = S.conflict;
  S.conflict = null;
  if (!ops || !ops.length) return;
  ops.forEach(applyLocal);
  enqueue(ops);
  persist();
  toast('自分の変更で上書きしました');
  emit();
}

// 同期の状態：保存済み／同期中／同期エラー／オフライン
export function syncState() {
  if (!S.me) return { k: 'local', label: 'この端末に保存', icon: 'check' };
  if (S.net.authExpired) return { k: 'auth', label: '要ログイン', icon: 'user', desc: 'ログインの有効期限が切れました。もう一度ログインすると、未送信の変更を送信します。' };
  if (!S.net.online) return { k: 'offline', label: 'オフライン', icon: 'cloudoff', desc: S.queue.length ? `未送信の変更が${S.queue.length}件あります。この端末に保存されていて、つながると自動で送信します。` : 'オフラインです。つながると自動で同期します。' };
  if (S.net.error) return { k: 'error', label: '同期エラー', icon: 'alert', desc: `${S.net.error}。変更はこの端末に保存されています。少し待つと自動で再送信します。` };
  if (S.net.syncing || S.queue.length) return { k: 'syncing', label: '同期中', icon: 'sync', desc: S.queue.length ? `未送信の変更 ${S.queue.length}件を送信しています。` : '最新の内容を受け取っています。' };
  return { k: 'saved', label: '保存済み', icon: 'check', desc: 'すべての変更がサーバーに保存されています。' };
}

// ---------- 旧バージョン（mc_data_v1）の取り込み ----------
const LEGACY_CAT = { 'g-family': 'family', 'g-friends': 'friends', 'g-girlfriend': 'date' };
function legacyEvents() {
  const raw = readLS(LS.legacy, null);
  const data = raw && (raw.data || raw);
  if (!data || !Array.isArray(data.events)) return [];
  const groupName = new Map((data.groups || []).map((g) => [g.id, g.name]));
  const byName = { 家族: 'family', 友達: 'friends', 恋人: 'date' };
  const safe = (id) => ('lg' + String(id || newId('')).replace(/[^A-Za-z0-9_-]/g, '')).slice(0, 60).padEnd(8, '0');
  const out = [];
  for (const e of data.events) {
    if (!e || e.source === 'google' || !isDate(e.date) || !e.title) continue;
    const cat = LEGACY_CAT[e.groupId] || byName[groupName.get(e.groupId)] || 'private';
    const timed = !e.allDay && /^\d\d:\d\d$/.test(e.start || '') && /^\d\d:\d\d$/.test(e.end || '');
    out.push({ id: safe(e.id), kind: 'event', title: String(e.title).slice(0, 200), date: e.date, endDate: e.date, allDay: !timed, start: timed ? e.start : '', end: timed ? e.end : '', cat, loc: e.location || '', memo: e.memo || '', vis: 'private', notify: [], meta: {}, src: 'legacy' });
  }
  for (const a of data.anniversaries || []) {
    if (!a || !a.month || !a.day) continue;
    const date = `2000-${String(a.month).padStart(2, '0')}-${String(a.day).padStart(2, '0')}`;
    if (!isDate(date)) continue;
    out.push({ id: safe(a.id), kind: 'anniv', title: a.title || '記念日', date, endDate: date, allDay: true, cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, meta: { annivType: a.kind === '誕生日' ? 'birthday' : 'other' }, notify: [9540], vis: 'private', src: 'legacy' });
  }
  return out;
}

// ---------- 起動・ログイン ----------
function loadGuest() {
  const g = readLS(LS.guest, null);
  S.me = null;
  S.settings = normalizeSettings(g && g.settings);
  S.events = (g && g.events) || {};
  S.dayMarks = (g && g.dayMarks) || {};
  S.groups = [];
  S.invites = [];
  S.queue = [];
  acked = [];
  if (!localStorage.getItem(LS.legacyDone)) {
    const legacy = legacyEvents();
    for (const e of legacy) if (!S.events[e.id]) S.events[e.id] = { ...e, owner: 'local' };
    localStorage.setItem(LS.legacyDone, String(Date.now())); // 旧データ自体は消さずに残す
    if (legacy.length) {
      S.settings.onboarded = true;
      persist();
    }
  }
}
function loadAccountCache(acct) {
  S.me = acct.me;
  S.settings = normalizeSettings(acct.settings);
  settingsDirty = !!acct.settingsDirty;
  // 以前の形式の保存内容には記録がない：サーバーから受け取った設定として扱う（これまでと同じ動き）
  settingsLoaded = acct.settingsLoaded !== false;
  settingsPending = acct.settingsPending || null;
  S.events = acct.events || {};
  S.groups = acct.groups || [];
  S.invites = acct.invites || [];
  S.dayMarks = acct.dayMarks || {};
  S.shiftShares = acct.shiftShares || { mine: [], incoming: [] };
  S.eventRules = acct.eventRules || { mine: [], incoming: [] };
  S.polls = acct.polls || [];
  S.since = acct.since || 0;
  S.epoch = acct.epoch || 0;
  if (acct.config) S.config = acct.config;
  const q = readLS(LS.queue, null);
  S.queue = q && q.user === acct.me.id ? q.ops || [] : [];
  S.queue.forEach((o) => { delete o.sent; });
}

export async function boot() {
  const acct = readLS(LS.acct, null);
  get('/api/config').then((c) => { S.config = c; emit(); }).catch(() => {});
  if (acct && acct.me) {
    loadAccountCache(acct);
    S.booting = false;
    emit();
    await flush();
    await pull(!S.since);
    if (settingsDirty) pushSettings(); // 前回、送る前に閉じた設定の変更
  } else {
    // ログインのクッキーだけが残っている場合（Safari が端末の保存内容を消したときなど）、
    // ゲストの画面を出してからアカウントに切り替えると、その間の操作がゲスト側に入ってしまう。
    // そのため確認を少し（最大1.5秒）待ち、間に合えば最初からアカウントの画面で開く
    const meP = get('/api/me', { timeout: 8000 }).then((d) => (d && d.me) || null, () => null);
    const quick = await Promise.race([meP, new Promise((ok) => setTimeout(() => ok(undefined), 1500))]);
    if (quick) {
      S.booting = false;
      await enterAccount(quick, { keepGuest: true });
    } else {
      loadGuest();
      S.booting = false;
      emit();
      if (quick === undefined) {
        const me = await meP;
        if (me) await enterAccount(me, { keepGuest: true });
      }
    }
  }
  setInterval(() => { if (document.visibilityState === 'visible' && S.me) syncNow(); }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.me) syncNow();
    // 閉じる・切り替える直前：端末への保存と、設定の送信をすぐに行う
    if (document.visibilityState === 'hidden') {
      writeNow();
      if (settingsDirty && S.me) { clearTimeout(settingsTimer); pushSettings(); }
    }
  });
  window.addEventListener('online', () => { S.net.online = true; emit(); if (S.me) syncNow(); });
  window.addEventListener('offline', () => { S.net.online = false; emit(); });
}

export function guestEventCount() {
  const g = readLS(LS.guest, null);
  return g && g.events ? Object.values(g.events).filter((e) => e.owner === 'local' || !e.owner).length : 0;
}

async function enterAccount(me, { keepGuest } = {}) {
  const sameUser = readLS(LS.acct, null)?.me?.id === me.id;
  S.me = me;
  S.net.authExpired = false;
  if (!sameUser) {
    settingsDirty = false;
    settingsLoaded = false;
    settingsPending = null;
    clearTimeout(settingsTimer);
    S.events = {};
    S.groups = [];
    S.shiftShares = { mine: [], incoming: [] };
    S.eventRules = { mine: [], incoming: [] };
    S.polls = [];
    S.since = 0;
    S.epoch = 0;
    S.queue = [];
    acked = [];
    S.settings = defaultSettings();
  }
  void keepGuest;
  emit();
  await flush();
  await pull(true);
}

export async function login(email, password) {
  const { me } = await post('/api/login', { email, password });
  await enterAccount(me);
  return me;
}
export async function register(email, password, name) {
  const { me, recoveryCode } = await post('/api/register', { email, password, name });
  await enterAccount(me);
  return { me, recoveryCode };
}
// パスワードの再設定（復元コード、またはメールのリンク）。成功するとこの端末でログインし、ほかの端末はログアウトされる
export async function resetPassword(body) {
  const { me, recoveryCode } = await post('/api/password/reset', body);
  await enterAccount(me);
  return recoveryCode;
}

// ログイン前にこの端末で使っていたデータをアカウントへ
export async function uploadGuestData() {
  const g = readLS(LS.guest, null);
  if (!g) return 0;
  const evs = Object.values(g.events || {}).filter((e) => !e.owner || e.owner === 'local');
  if (g.settings) {
    const gs = normalizeSettings(g.settings);
    const cur = S.settings;
    // テンプレート・カテゴリは、アカウント側が初期状態ならこの端末の内容を使う
    const patch = {};
    if (JSON.stringify(cur.templates) === JSON.stringify(defaultSettings().templates)) patch.templates = gs.templates;
    if (JSON.stringify(cur.categories) === JSON.stringify(defaultSettings().categories)) patch.categories = gs.categories;
    if (Object.keys(patch).length) updateSettings(patch);
  }
  if (evs.length) saveEvents(evs.map((e) => ({ ...e, vis: 'private', groups: [], members: [] })), { undo: false, quiet: true, dedupeDay: false });
  // 空き日・予定ありの印：アカウント側にまだ印がない日だけ移す（すでにある印は上書きしない）
  await addDayMarks(g.dayMarks);
  writeLS(LS.guest, { settings: g.settings, events: {}, dayMarks: g.dayMarks || {} });
  await syncNow();
  return evs.length;
}

export async function logout() {
  try { await post('/api/logout'); } catch {}
  localStorage.removeItem(LS.acct);
  localStorage.removeItem(LS.queue);
  acked = [];
  settingsDirty = false;
  settingsPending = null;
  clearTimeout(settingsTimer);
  S.shiftShares = { mine: [], incoming: [] };
  S.eventRules = { mine: [], incoming: [] };
  S.polls = [];
  loadGuest();
  S.since = 0;
  S.epoch = 0;
  S.net.authExpired = false;
  setUi({ scope: 'all' });
  emit();
}

// アカウント削除など：サーバーから完全に消えた後
export function forgetAccount() {
  localStorage.removeItem(LS.acct);
  localStorage.removeItem(LS.queue);
  acked = [];
  settingsDirty = false;
  settingsPending = null;
  clearTimeout(settingsTimer);
  S.shiftShares = { mine: [], incoming: [] };
  S.eventRules = { mine: [], incoming: [] };
  S.polls = [];
  loadGuest();
  emit();
}

// ---------- 参照用 ----------
export function peopleMap() {
  const m = new Map();
  if (S.me) m.set(S.me.id, { id: S.me.id, name: S.me.name, color: S.me.color, me: true });
  for (const g of S.groups) for (const p of g.members) if (!m.has(p.id)) m.set(p.id, { ...p });
  return m;
}
export const categoryOf = (ev) => {
  if (ev.catInfo) return { id: ev.cat, ...ev.catInfo };
  return S.settings.categories.find((c) => c.id === ev.cat) || null;
};
export const groupById = (id) => S.groups.find((g) => g.id === id);
