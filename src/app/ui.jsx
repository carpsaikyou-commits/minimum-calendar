// 共通の部品：シート・メニュー・確認・トースト・アバターなど
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons.jsx';
import { S, emit, runUndo, hideToast } from './lib/store.js';
import { colorVars } from './lib/defaults.js';
import { WD, dow, todayLocal } from '../shared/dates.js';

// ---------- シート（重ねて開ける。戻る操作で閉じる） ----------
let seq = 0;
let ignorePop = 0;
export const sheets = [];
function popOwnState(key) {
  if (history.state && history.state[key]) { ignorePop++; history.back(); }
}
export function openSheet(C, props = {}) {
  const id = ++seq;
  sheets.push({ id, C, props, leaving: false });
  try { history.pushState({ mcSheet: id }, ''); } catch {}
  emit();
  return id;
}
function removeTop(animate = true) {
  const top = [...sheets].reverse().find((s) => !s.leaving);
  if (!top || top.leaving) return;
  if (!animate) { sheets.pop(); emit(); return; }
  top.leaving = true;
  emit();
  setTimeout(() => {
    const i = sheets.indexOf(top);
    if (i >= 0) sheets.splice(i, 1);
    emit();
  }, 200);
}
export function closeSheet() {
  const top = [...sheets].reverse().find((s) => !s.leaving);
  if (!top) return;
  removeTop();
  popOwnState('mcSheet');
}
export function closeAllSheets() {
  const n = sheets.filter((s) => !s.leaving).length;
  sheets.splice(0, sheets.length);
  emit();
  if (n && history.state && history.state.mcSheet) { ignorePop++; try { history.go(-n); } catch {} }
}
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ignorePop > 0) { ignorePop--; return; }
    if (menuState.open) { const m = menuState.open; menuState.open = null; if (m.onCancel) m.onCancel(); emit(); return; }
    if (sheets.some((s) => !s.leaving)) removeTop();
  });
}
export function SheetHost() {
  return sheets.map((s, i) => <s.C key={s.id} {...s.props} _leaving={s.leaving} _depth={i} />);
}

export function Sheet({ title, children, footer, full, wide, _leaving, _depth, onClose = closeSheet, head, noHead, label }) {
  const ref = useRef();
  const drag = useRef(null);
  const depth = useRef(_depth);
  depth.current = _depth;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    // Esc は、いちばん上のシートだけを閉じる（重なったシートがまとめて閉じないように）
    const k = (e) => {
      if (e.key !== 'Escape') return;
      const live = sheets.filter((x) => !x.leaving);
      if (!live.length) return;
      if (depth.current != null && sheets.indexOf(live[live.length - 1]) !== depth.current) return;
      closeRef.current();
    };
    document.addEventListener('keydown', k);
    document.documentElement.style.overflow = 'hidden';
    // 読み上げ・キーボード操作：開いたらシートの中へフォーカスを移し、Tab はシートの中だけで回す。閉じたら元の場所へ戻す
    const prev = document.activeElement;
    const t = setTimeout(() => { const el = ref.current; if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true }); }, 30);
    const trap = (e) => {
      if (e.key !== 'Tab' || !ref.current) return;
      const live = sheets.filter((x) => !x.leaving);
      if (depth.current != null && live.length && sheets.indexOf(live[live.length - 1]) !== depth.current) return;
      const f = [...ref.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.getClientRects().length);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', k);
      document.removeEventListener('keydown', trap);
      if (!sheets.filter((s) => !s.leaving).length) document.documentElement.style.overflow = '';
      if (prev && prev.focus && document.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch {} }
    };
  }, []);
  // つまみを下にスワイプで閉じる（スマホ）
  const onTS = (e) => { drag.current = { y: e.touches[0].clientY, dy: 0 }; };
  const onTM = (e) => {
    if (!drag.current) return;
    const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
    drag.current.dy = dy;
    if (ref.current) ref.current.style.transform = `translateY(${dy}px)`;
  };
  const onTE = () => {
    if (!drag.current) return;
    const dy = drag.current.dy;
    drag.current = null;
    if (ref.current) { ref.current.style.transition = 'transform .2s'; ref.current.style.transform = ''; setTimeout(() => ref.current && (ref.current.style.transition = ''), 220); }
    if (dy > 90) onClose();
  };
  return (
    <>
      <div class={'sheet-back' + (_leaving ? ' leaving' : '')} onClick={onClose} />
      <div ref={ref} class={'sheet' + (full ? ' full' : '') + (wide ? ' wide' : '') + (_leaving ? ' leaving' : '')} role="dialog" aria-modal="true" aria-label={label || title} tabIndex={-1}>
        <div onTouchStart={onTS} onTouchMove={onTM} onTouchEnd={onTE}>
          <div class="grab" />
          {!noHead && (
            <div class="sheet-h">
              {head ? <div class="hd">{head}</div> : <h2>{title}</h2>}
              <button class="icon-btn" onClick={onClose} aria-label="閉じる"><Icon name="x" /></button>
            </div>
          )}
        </div>
        <div class="sheet-b">{children}</div>
        {footer && <div class="sheet-f">{footer}</div>}
      </div>
    </>
  );
}

// ---------- メニュー（長押し・…ボタン） ----------
const menuState = { open: null };
export function openMenu(title, items, onCancel) {
  menuState.open = { title, items, onCancel };
  try { history.pushState({ mcMenu: 1 }, ''); } catch {}
  emit();
}
function closeMenu(cancelled = true) {
  const m = menuState.open;
  if (!m) return;
  menuState.open = null;
  if (cancelled && m.onCancel) setTimeout(m.onCancel, 0);
  popOwnState('mcMenu');
  emit();
}
export function MenuHost() {
  const m = menuState.open;
  if (!m) return null;
  return (
    <>
      <div class="menu-back" onClick={() => closeMenu(true)} />
      <div class="menu" role="menu">
        {m.title && <div class="mh">{m.title}</div>}
        {m.items.filter(Boolean).map((it) => (
          <button role="menuitem" class={it.danger ? 'danger' : ''} onClick={() => { closeMenu(false); setTimeout(it.onClick, 30); }}>
            <Icon name={it.icon} size={20} />{it.label}
          </button>
        ))}
        <button onClick={() => closeMenu(true)} style="justify-content:center;color:var(--muted)">キャンセル</button>
      </div>
    </>
  );
}

// ---------- 確認 ----------
export function confirmDialog({ title, message, ok = 'OK', cancel = 'キャンセル', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    openSheet((p) => (
      <Sheet {...p} title={title} onClose={() => finish(false)}
        footer={<><button class="btn" onClick={() => finish(false)}>{cancel}</button><button class={'btn ' + (danger ? 'danger' : 'primary')} onClick={() => finish(true)}>{ok}</button></>}>
        {message && <p style="margin:0 2px 8px;color:var(--ink2);white-space:pre-line">{message}</p>}
      </Sheet>
    ));
  });
}

// 2つ以上の選択肢から選ぶ（やめたときは null）
export function chooseDialog({ title, message, options, cancel = 'やめる' }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    openSheet((p) => (
      <Sheet {...p} title={title} onClose={() => finish(null)}
        footer={<div class="choose-btns">{options.map((o) => <button class={'btn block ' + (o.primary ? 'primary' : o.danger ? 'danger' : '')} onClick={() => finish(o.v)}>{o.l}</button>)}<button class="btn block line" onClick={() => finish(null)}>{cancel}</button></div>}>
        {message && <p style="margin:0 2px 8px;color:var(--ink2);white-space:pre-line">{message}</p>}
      </Sheet>
    ));
  });
}

// ---------- トースト ----------
export function ToastHost() {
  const t = S.toast;
  if (!t) return null;
  return (
    <div class={'toast' + (t.error ? ' err' : '') + (sheets.some((x) => !x.leaving) ? ' on-sheet' : ' on-page') + (t.action ? ' has-act' : '')} role="status" aria-live="polite" key={t.id}>
      {t.chara && <img src={t.chara} alt="" />}
      <span class="t">{t.text}</span>
      {t.action ? <button onClick={() => { hideToast(); t.action.run(); }}>{t.action.label}</button> : t.undo && S.undo ? <button onClick={runUndo}><Icon name="undo" size={16} />元に戻す</button> : <button onClick={hideToast} aria-label="閉じる"><Icon name="x" size={16} /></button>}
    </div>
  );
}

// ---------- 横スクロール（続きがあることを、端のぼかしと矢印で示す） ----------
export function HScroll({ class: cls = '', outer = '', children, ...rest }) {
  const ref = useRef();
  const [st, setSt] = useState({ l: false, r: false });
  const upd = () => {
    const el = ref.current;
    if (!el) return;
    const l = el.scrollLeft > 4;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setSt((p) => (p.l === l && p.r === r ? p : { l, r }));
  };
  useEffect(upd);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !ref.current) return undefined;
    const ro = new ResizeObserver(upd);
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div class={'hs ' + outer + (st.l ? ' more-l' : '') + (st.r ? ' more-r' : '')}>
      <div ref={ref} class={cls + ' hs-in'} onScroll={upd} {...rest}>{children}</div>
      {st.r && <button type="button" class="hs-arrow" aria-label="続きを表示" onClick={() => ref.current.scrollBy({ left: ref.current.clientWidth * 0.7, behavior: 'smooth' })}><Icon name="right" size={16} /></button>}
    </div>
  );
}

// ---------- 小物 ----------
export function Avatar({ p, size = '', title }) {
  if (!p) return null;
  const ch = (p.name || '?').trim().slice(0, 1) || '?';
  return <span class={'avatar ' + size} style={colorVars(p.color || 'gray')} title={title || p.name}>{ch}</span>;
}
export function Switch({ checked, onChange, label }) {
  return (
    <label class="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} aria-label={label} />
      <span />
    </label>
  );
}
export function Seg({ value, options, onChange, block }) {
  return (
    <div class={'seg' + (block ? ' block' : '')} role="radiogroup">
      {options.map((o) => (
        <button type="button" role="radio" aria-checked={value === o.v} class={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  );
}
export function Chara({ src = '/img/char_wave.webp', children, lg }) {
  return (
    <div class={'chara' + (lg ? ' lg' : '')}>
      <img src={src} alt="" width="440" height="606" loading="lazy" />
      <div class="bubble">{children}</div>
    </div>
  );
}
export const CHARA_OK = '/img/char_ok.webp';
export const CHARA_WAVE = '/img/char_wave.webp';

export function Field({ label, icon, children, hint }) {
  return (
    <label class="field">
      {label && <span class="lb">{icon && <Icon name={icon} size={15} />}{label}</span>}
      {children}
      {hint && <div class="hint">{hint}</div>}
    </label>
  );
}

// 長押し（予定の編集・複製メニュー）
export function useLongPress(onLong, onTap, ms = 480) {
  const st = useRef({});
  const clear = () => { clearTimeout(st.current.t); st.current.t = null; };
  return {
    onPointerDown: (e) => {
      if (e.button && e.button !== 0) return;
      st.current = { x: e.clientX, y: e.clientY, fired: false };
      st.current.t = setTimeout(() => {
        st.current.fired = true;
        if (navigator.vibrate) try { navigator.vibrate(12); } catch {}
        onLong(e);
      }, ms);
    },
    onPointerMove: (e) => {
      if (!st.current.t) return;
      if (Math.abs(e.clientX - st.current.x) > 8 || Math.abs(e.clientY - st.current.y) > 8) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e) => { e.preventDefault(); if (!st.current.fired) { clear(); st.current.fired = true; onLong(e); } },
    onClick: (e) => {
      if (st.current.fired) { e.preventDefault(); e.stopPropagation(); st.current.fired = false; return; }
      onTap && onTap(e);
    },
  };
}

export function useMedia(q) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', f) : mq.addListener(f);
    return () => (mq.removeEventListener ? mq.removeEventListener('change', f) : mq.removeListener(f));
  }, [q]);
  return m;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

// ---------- 日付・時刻の入力 ----------
// 端末の言語が英語でも、画面上は日本語・24時間表記で見せる（選ぶときは端末の標準の選択画面を使う）
export function jaDate(v, withYear) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return '';
  const [y, m, d] = v.split('-').map(Number);
  const showY = withYear || y !== +todayLocal().slice(0, 4);
  return `${showY ? y + '年' : ''}${m}月${d}日（${WD[dow(v)]}）`;
}
const finePointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
function PickField({ type, value, show, placeholder, class: cls = '', style, ...rest }) {
  // パソコンでは欄のどこを押しても選択画面を開く（スマホは標準の動きのまま）
  const open = (e) => { if (!finePointer()) return; try { e.currentTarget.showPicker(); } catch {} };
  return (
    <span class={'dt-field ' + cls + (rest.disabled ? ' disabled' : '')} style={style}>
      <span class={'dt-show num' + (show ? '' : ' ph')} aria-hidden="true">{show || placeholder}</span>
      <input type={type} class="dt-native" value={value || ''} onClick={open} {...rest} />
    </span>
  );
}
export function DateField({ value, placeholder = '日付を選ぶ', ...rest }) {
  return <PickField type="date" value={value} show={jaDate(value)} placeholder={placeholder} {...rest} />;
}
export function TimeField({ value, placeholder = '--:--', ...rest }) {
  const show = /^\d{1,2}:\d{2}/.test(value || '') ? value.slice(0, 5).replace(/^0(\d):/, '$1:') : '';
  return <PickField type="time" value={value} show={show} placeholder={placeholder} {...rest} />;
}
export function MonthField({ value, placeholder = '月を選ぶ', ...rest }) {
  const m = /^(\d{4})-(\d{2})$/.exec(value || '');
  return <PickField type="month" value={value} show={m ? `${m[1]}年${+m[2]}月` : ''} placeholder={placeholder} {...rest} />;
}

// role="button" の要素を、キーボード（Enter・スペース）でも押せるようにする
export const kbd = (fn) => ({ tabIndex: 0, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e); } } });
