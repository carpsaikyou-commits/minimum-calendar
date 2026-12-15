// カレンダー（月・週）と、選んだ日の予定
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CellWx, WeekWx, WxStrip, WxAttr } from './Weather.jsx';
import { Icon } from '../icons.jsx';
import { S, setUi, toast, peopleMap, groupById, saveEvent, saveEvents, deleteEvents, newId, myId } from '../lib/store.js';
import { post } from '../lib/api.js';
import { Seg, Avatar, useLongPress, useMedia, openMenu, kbd } from '../ui.jsx';
import { colorVars, pal, pastel, kindOf, annivType } from '../lib/defaults.js';
import { occurrencesIn, byDate, layoutWeek, monthWeeks, inScope, isMine, myShiftsMap, timeRange, dayLabel, dayTone, evColor, ownerOf, hm, annivSuffix, compareOcc, evTitle, shortTitle } from '../lib/cal.js';
import { addDays, todayLocal, parts, ymd, addMonths, weekStartOf, WD, dow, diffDays, toMin, nowJST, pad } from '../../shared/dates.js';
import { holidayName } from '../../shared/holidays.js';
import { newEvent, openEvent, eventMenu } from './EventSheet.jsx';
import { applyTemplate, removeShift, tplTime, confirmFixed, orderedTemplates } from './shiftOps.js';
import { incoming } from '../lib/shiftShare.js';
import { commonOffWith, meetSlots, minLabel, sharedOwners, nextMeet } from '../lib/meet.js';

// カレンダーの表示（最後に使った表示を覚えておく）
export const VIEWS = [
  { v: 'month', l: '月', name: '月', icon: 'grid' },
  { v: 'week', l: '週', name: '週', icon: 'week' },
  { v: '3day', l: '3日', name: '3日', icon: 'table' },
  { v: 'day', l: '日', name: '日', icon: 'today' },
  { v: 'list', l: 'リスト', name: 'リスト', icon: 'list' },
];
const SPAN = { week: 7, '3day': 3, day: 1 };
const FZ = { normal: 1, large: 1.13, xl: 1.27 };
const NAV_LABEL = { month: ['前の月', '次の月'], list: ['前の月', '次の月'], week: ['前の週', '次の週'], '3day': ['前の3日', '次の3日'], day: ['前の日', '次の日'] };

export function CalendarScreen() {
  const ui = S.ui;
  const [y, m] = parts(ui.cursor);
  const m0 = m - 1;
  const ws = S.settings.prefs.weekStart || 0;
  const wide = useMedia('(min-width: 768px)');
  const [free, setFree] = useState(null); // {groupId, data, loading}
  const group = groupById(ui.scope);
  // スマホ：ふだんは1か月を画面いっぱいに表示。日をタップすると、カレンダーを縮めて下にその日の予定を出す
  const [open, setOpen] = useState(false);
  const pick = (d) => {
    if (wide) { setUi({ selected: d }); return; }
    if (open && d === ui.selected) { setOpen(false); return; }
    setUi({ selected: d });
    setOpen(true);
  };

  const goMonth = (n) => {
    const [ny, nm] = addMonths(y, m0, n);
    const cur = ymd(ny, nm, 1);
    setUi({ cursor: cur });
  };
  const goWeek = (n) => {
    const d = addDays(ui.cursor, n * 7);
    setUi({ cursor: d, selected: addDays(ui.selected, n * 7) });
  };
  // 3日・日の表示：表示している最初の日（cursor）から、3日または1日ずつ動かす
  const goDays = (n) => {
    const k = SPAN[ui.view] || 1;
    const d = addDays(ui.cursor, n * k);
    setUi({ cursor: d, selected: d });
  };
  const view = VIEWS.some((x) => x.v === ui.view) ? ui.view : 'month';
  const go = (n) => (view === 'week' ? goWeek(n) : view === '3day' || view === 'day' ? goDays(n) : goMonth(n));
  const setView = (v) => setUi({ view: v, cursor: ui.selected });
  const pickView = () => openMenu('表示の切り替え', VIEWS.map((x) => ({ icon: x.icon, label: x.name + (x.v === view ? '（表示中）' : ''), onClick: () => setView(x.v) })));
  const today = () => setUi({ cursor: todayLocal(), selected: todayLocal() });

  // 空き日モード
  const loadFree = async (gid) => {
    const g = groupById(gid);
    if (!g) return;
    const weeks = monthWeeks(y, m0, ws);
    const from = weeks[0][0], to = weeks[weeks.length - 1][6];
    setFree({ groupId: gid, data: free && free.groupId === gid ? free.data : null, loading: true });
    try {
      const data = await post('/api/availability', { from, to, members: g.members.slice(0, 30).map((x) => x.id), mode: 'day' });
      setFree({ groupId: gid, data, loading: false });
    } catch (e) {
      toast(e.message, { error: true });
      setFree(null);
    }
  };
  useEffect(() => { if (free && free.groupId) loadFree(free.groupId); }, [ui.cursor.slice(0, 7), S.since]);
  const toggleFree = () => {
    if (free) { setFree(null); return; }
    if (!S.me) { toast('空き日を調べるにはログインしてください'); return; }
    if (group) { loadFree(group.id); return; }
    if (!S.groups.length) { toast('グループを作ると、みんなの空き日を表示できます'); return; }
    if (S.groups.length === 1) { loadFree(S.groups[0].id); return; }
    openMenu('だれの空き日を表示する？', S.groups.map((g) => ({ icon: kindOf(g.kind).icon, label: g.name, onClick: () => loadFree(g.id) })));
  };

  // 見出し：年は小さく、月を大きく（小さい画面では年を月の上に置いて横幅を節約）
  const [ts, te] = view === 'week' ? [weekStartOf(ui.cursor, ws), addDays(weekStartOf(ui.cursor, ws), 6)] : view === '3day' ? [ui.cursor, addDays(ui.cursor, 2)] : view === 'day' ? [ui.cursor, ui.cursor] : [ui.cursor, ui.cursor];
  const [sy, sm] = parts(ts), [, em] = parts(te);
  const title = <><small class="y">{sy}年</small><span class="m">{sm}月{sm !== em ? `〜${em}月` : ''}</span></>;
  const vcur = VIEWS.find((x) => x.v === view);

  return (
    <div class={'cal-layout' + (open && !wide ? ' open' : '')}>
      <div>
        <div class="cal-head">
          <button class="icon-btn nav" onClick={() => go(-1)} aria-label={NAV_LABEL[view][0]}><Icon name="left" /></button>
          <h2 class="ym num" aria-live="polite">{title}</h2>
          <button class="icon-btn nav" onClick={() => go(1)} aria-label={NAV_LABEL[view][1]}><Icon name="right" /></button>
          <div class="grow" />
          <button class="today-btn" onClick={today}>今日</button>
          {S.me && S.groups.length > 0 && (
            <button class={'icon-btn'} style={free ? 'background:var(--save-bg);color:var(--save)' : ''} onClick={toggleFree} aria-label="みんなの空き日を表示" aria-pressed={!!free} title="みんなの空き日"><Icon name="users" size={20} /></button>
          )}
          {wide
            ? <Seg value={view} onChange={setView} options={VIEWS.map((x) => ({ v: x.v, l: x.l }))} />
            : <button class="view-btn" onClick={pickView} aria-label={`表示の切り替え（いまは${vcur.name}）`} aria-haspopup="menu"><Icon name={vcur.icon} size={16} />{vcur.l}<Icon name="down" size={14} /></button>}
        </div>
        {group ? <MemberChips group={group} /> : ui.scope === 'all' && <SharedChips />}
        {free && <FreeLegend free={free} onClose={() => setFree(null)} />}
        {(view === 'month' || view === 'list') && <WxStrip date={ui.selected} />}
        {view === 'week' || view === '3day' || view === 'day'
          ? <WeekView ws={ws} wide={wide} onSwipe={go} start={view === 'week' ? weekStartOf(ui.cursor, ws) : ui.cursor} n={SPAN[view]} />
          : view === 'list'
            ? <ListView y={y} m0={m0} onSwipe={goMonth} />
            : <MonthView y={y} m0={m0} ws={ws} wide={wide} free={free} onSwipe={goMonth} open={open && !wide} onPick={pick} />}
      </div>
      {(wide || view !== 'list') && <DayPanel date={ui.selected} free={free} onClose={open && !wide && view === 'month' ? () => setOpen(false) : null} />}
    </div>
  );
}

function MemberChips({ group }) {
  const hide = S.ui.hideMembers;
  const toggle = (id) => setUi({ hideMembers: hide.includes(id) ? hide.filter((x) => x !== id) : [...hide, id] });
  if (group.members.length < 2) return null;
  return (
    <div class="member-chips">
      {group.members.map((p) => (
        <button class={'chip' + (hide.includes(p.id) ? '' : ' on')} style={colorVars(p.color)} onClick={() => toggle(p.id)} aria-pressed={!hide.includes(p.id)}>
          <Avatar p={p} size="sm" />{p.id === S.me?.id ? '自分' : p.name}
        </button>
      ))}
    </div>
  );
}

// 「すべて」表示：シフトを共有してくれている人ごとの表示ON/OFF
function SharedChips() {
  const inc = incoming();
  if (!inc.length) return null;
  const hide = S.ui.hideMembers;
  const people = peopleMap();
  const toggle = (id) => setUi({ hideMembers: hide.includes(id) ? hide.filter((x) => x !== id) : [...hide, id] });
  return (
    <div class="member-chips" role="group" aria-label="表示する人">
      {inc.map((i) => {
        const p = people.get(i.owner);
        if (!p) return null;
        const on = !hide.includes(p.id);
        return <button class={'chip' + (on ? ' on' : '')} style={colorVars(p.color)} onClick={() => toggle(p.id)} aria-pressed={on}><Avatar p={p} size="sm" />{p.name}<Icon name={on ? 'eye' : 'eyeoff'} size={14} /></button>;
      })}
      <span class="co-legend"><i><Icon name="heart" size={10} stroke={2.4} /></i>共通の休み</span>
    </div>
  );
}

function FreeLegend({ free, onClose }) {
  const g = groupById(free.groupId);
  return (
    <div class="banner" style="background:var(--save-bg);color:var(--save)">
      <Icon name="users" size={18} />
      <div class="grow"><b>{g ? g.name : ''}</b> のみんなの空き日{free.loading ? '（読み込み中…）' : ''}
        <div class="fv-legend" style="margin:2px 0 0">
          <span><i style="background:#CFE8D8" />全員あいてる</span>
          <span><i style="background:repeating-linear-gradient(135deg,#DDEDE2 0 3px,#F4F9F5 3px 6px)" />未確認の人がいる</span>
        </div>
      </div>
      <button class="icon-btn" onClick={onClose} aria-label="空き日の表示をやめる"><Icon name="x" size={18} /></button>
    </div>
  );
}

// ---------- 月表示 ----------
const TWO_COL = '(min-width: 1024px), (min-width: 768px) and (orientation: landscape)';
// 月のマスに使える広さ：1マスの幅（cw）と、1週の基本の高さ（base）、月全体に使える高さ（total。スマホで日を開いているときは 0＝制限なし）
function useMonthSpace(rows, wide, open) {
  const ref = useRef();
  const [sp, setSp] = useState({ base: wide ? 100 : 80, total: 0, cw: 0 });
  const last = useRef({ w: 0, h: 0 });
  const calc = () => {
    const el = ref.current;
    if (!el) return;
    // 画面の高さは、向きや大きさが変わったときだけ取り直す（Safari のツールバーの出し入れで高さが揺れないように）
    if (!last.current.h) last.current = { w: window.innerWidth, h: window.innerHeight };
    const vh = last.current.h;
    const cw = Math.floor((el.clientWidth / 7) * 10) / 10;
    let base, total = 0;
    if (!wide) {
      if (open) base = rows >= 6 ? 52 : 58; // 下にその日の予定を出しているとき
      else {
        // 1か月を、画面の下のメニューの手前までいっぱいに広げる
        const top = el.getBoundingClientRect().top + window.scrollY;
        const tb = document.querySelector('.tabbar');
        const r = tb && tb.getBoundingClientRect();
        const limit = r && r.height > 0 ? vh - (window.innerHeight - r.top) - 8 : vh - 16;
        total = Math.floor(limit - top - 2);
        base = Math.max(62, Math.min(140, Math.floor(total / rows)));
      }
    } else if (!window.matchMedia(TWO_COL).matches) { // タブレット縦：下に予定の一覧
      base = Math.max(90, Math.min(140, Math.floor((vh * 0.58) / rows)));
      total = base * rows;
    } else {
      const top = el.getBoundingClientRect().top + window.scrollY;
      total = Math.floor(vh - Math.min(top, 220) - 30);
      base = Math.max(92, Math.min(150, Math.floor(total / rows)));
    }
    setSp((p) => (p.base === base && p.total === total && p.cw === cw ? p : { base, total, cw }));
  };
  useLayoutEffect(() => { calc(); });
  useEffect(() => {
    // Safari のツールバーの出し入れ（高さの小さな変化）では高さを変えない
    const onResize = () => {
      const w = window.innerWidth, hh = window.innerHeight;
      if (w === last.current.w && Math.abs(hh - last.current.h) < 120) { calc(); return; }
      last.current = { w, h: hh };
      calc();
    };
    window.addEventListener('resize', onResize);
    // 上にある天気・メンバーの表示が後から読み込まれて高さが変わったときや、文字の読み込み後にも合わせ直す
    let ro = null, raf = 0;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(calc); });
      ro.observe(document.body);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => calc()).catch(() => {});
    return () => { window.removeEventListener('resize', onResize); if (ro) ro.disconnect(); cancelAnimationFrame(raf); };
  }, [rows, wide, open]);
  return [ref, sp];
}

// 週・3日・日の時間割の高さ：画面の下（スマホは下のメニューの手前）まで。中身が下のメニューに隠れないように
function useBodyHeight() {
  const ref = useRef(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    let raf = 0;
    const calc = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const tb = document.querySelector('.tabbar');
      const r = tb ? tb.getBoundingClientRect() : null;
      const bottom = r && r.height > 0 ? r.top - 10 : window.innerHeight - 16;
      const v = Math.max(150, Math.min(1400, Math.floor(bottom - top)));
      setH((p) => (Math.abs(p - v) < 2 ? p : v));
    };
    calc();
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(calc); };
    window.addEventListener('resize', on);
    const ro = window.ResizeObserver ? new ResizeObserver(on) : null;
    if (ro) ro.observe(document.body);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(on).catch(() => {});
    return () => { window.removeEventListener('resize', on); if (ro) ro.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  return [ref, h];
}

function useSwipe(onSwipe) {
  const st = useRef(null);
  const [dx, setDx] = useState(0);
  const [anim, setAnim] = useState('');
  const handlers = {
    onTouchStart: (e) => { if (e.touches.length !== 1) return; st.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: null }; },
    onTouchMove: (e) => {
      const s = st.current;
      if (!s) return;
      const ddx = e.touches[0].clientX - s.x, ddy = e.touches[0].clientY - s.y;
      if (s.lock === null && (Math.abs(ddx) > 8 || Math.abs(ddy) > 8)) s.lock = Math.abs(ddx) > Math.abs(ddy) * 1.2 ? 'x' : 'y';
      if (s.lock === 'x') setDx(ddx);
    },
    onTouchEnd: () => {
      const s = st.current;
      st.current = null;
      if (!s || s.lock !== 'x') { setDx(0); return; }
      const d = dx;
      setDx(0);
      if (Math.abs(d) > 56) {
        const dir = d < 0 ? 1 : -1;
        setAnim(dir > 0 ? 'from-r' : 'from-l');
        onSwipe(dir);
        setTimeout(() => setAnim(''), 300);
      }
    },
  };
  const style = dx ? `transform:translateX(${dx * 0.6}px);opacity:${1 - Math.min(Math.abs(dx) / 600, 0.35)}` : '';
  return { handlers, style, anim };
}

// ---------- 月のマスの並び ----------
// 1マスの中は上から「日付・天気・自分のシフト」→「自分の予定（帯）」→「相手のシフト（人ごとに1行）」→「相手の予定（帯）」→「+N件・共通の休み」。
// 相手のシフトと予定は同じ行に混ぜない。同じ週のマスは同じ高さで、入りきらない週だけ高くする。
// 寸法は CSS（.dcell .dh・.bar・.dcell .orow・.dfoot）と同じ値。文字の大きさの設定（--fz）に合わせて広げる
const DIMS = {
  phone: { dh: 19, chipH: 16, lane: 18, sh: 15, foot: 14, padX: 2, dn: 19, dnF: 12, chipF: 10, chipPad: 2, chipMin: 15, oi: 12, heart: 13, ochF: 10.5, ochPad: 3, moF: 10.5, gap: 2, hgap: 1 },
  compact: { dh: 17, chipH: 15, lane: 15, sh: 14, foot: 13, padX: 2, dn: 17, dnF: 11.5, chipF: 10, chipPad: 2, chipMin: 14, oi: 11, heart: 12, ochF: 10, ochPad: 2, moF: 10, gap: 2, hgap: 1 },
  wide: { dh: 22, chipH: 16, lane: 20, sh: 19, foot: 17, padX: 4, dn: 22, dnF: 13, chipF: 11, chipPad: 3, chipMin: 16, oi: 15, heart: 15, ochF: 12, ochPad: 4, moF: 12, gap: 3, hgap: 2 },
};
const WX_W = 12;
const MAX_P = 4; // 相手のシフトの行は4人まで（それ以上は「+N件」に数える）
// 文字の幅の見積もり（漢字・かな＝1文字分、英数字＝約0.62文字分、絵文字＝約1.15文字分）
const textW = (s, px) => { let w = 0; for (const ch of String(s || '')) { const c = ch.codePointAt(0); w += c >= 0x1f000 ? 1.15 : c >= 0x2e80 ? 1 : 0.62; } return w * px; };
const isShiftLike = (ev) => ev.kind === 'shift' || !!ev.shareLevel;

function monthDims(mode, fz, cw) {
  const D = DIMS[mode];
  const s = (v) => Math.ceil(v * fz);
  const x = { mode, fz, D, lane: s(D.lane), sh: s(D.sh), foot: s(D.foot), dhH: s(D.dh), gap: D.gap };
  x.inner = cw - 2 * D.padX - 1.5; // 罫線と、文字の幅の見積もりのずれのぶん
  x.chipW = (t) => Math.max(D.chipMin * fz, textW(t, D.chipF * fz) + 2 * D.chipPad);
  x.dnW = (dd, round) => (round ? Math.max(D.dn * fz, textW(dd, D.dnF * fz) + 4) : textW(dd, D.dnF * fz) + 2);
  // 日付の横に自分のシフトの記号が入りきらないときは、記号を日付の下の行に置く（320px で特大の文字など）
  x.stack = mode !== 'wide' && x.dnW('28', true) + D.hgap + x.chipW('早') + 0.5 > x.inner;
  x.stackH = s(D.chipH) + 1;
  x.head = x.dhH + 2 + (x.stack ? x.stackH : 0);
  // 相手のシフト：頭文字の丸＋記号（2文字まで）が入りきらないときは、丸の代わりに相手の色の線で示す
  x.ochW = (t) => textW(t, D.ochF * fz) + 2 * D.ochPad;
  x.stripe = D.oi * fz + D.gap + x.ochW('希休') > x.inner;
  x.lead = x.stripe ? 5 : D.oi * fz + D.gap;
  x.heartW = D.heart * fz;
  // 「+2件」。共通の休みのハートと並べて入りきらないときは「+2」
  x.moreText = (n, heart) => { const t = `+${n}件`; return textW(t, D.moF * fz) + (heart ? x.heartW + D.gap : 0) <= x.inner ? t : `+${n}`; };
  return x;
}

// 月の予定を「自分の帯」「相手のシフト（日ごと・人ごと）」「相手の帯」に分ける
function splitMonth(occs, hols, owners) {
  const mine = [...hols], oth = [], shift = new Map(), seen = new Set();
  for (const o of occs) {
    const ev = o.ev;
    if (ev.kind === 'holiday') continue;
    if (isMine(ev)) { if (ev.kind !== 'shift') mine.push(o); continue; }
    if (ev.kind === 'anniv') { mine.push(o); continue; } // 記念日は2人のものが多いので、自分の帯に（頭文字つき）
    if (!isShiftLike(ev)) { oth.push(o); continue; }
    // 夜勤など翌朝に終わるシフトは開始日だけ
    let m = shift.get(o.date);
    if (!m) shift.set(o.date, (m = new Map()));
    if (!m.has(ev.owner)) m.set(ev.owner, o);
    seen.add(ev.owner);
  }
  // 人の順番：共有してくれている順（ほかはその後ろ）。週が変わっても同じ順に並べる
  const order = [...owners.filter((x) => seen.has(x)), ...[...seen].filter((x) => !owners.includes(x)).sort()];
  return { mine, oth, shift, order };
}

const lanesOf = (lay) => lay.bars.reduce((m, b) => Math.max(m, b.lane + 1), 0);

function planWeek(days, src, coByDay, x) {
  const rowsO = src.order.filter((o) => days.some((d) => src.shift.get(d)?.has(o))).slice(0, MAX_P);
  const P = rowsO.length;
  const extra = days.map((d) => { const m = src.shift.get(d); return m ? [...m.keys()].filter((o) => !rowsO.includes(o)).length : 0; });
  const myNeed = lanesOf(layoutWeek(days, src.mine, 99, { noMoreLane: true }));
  const othNeed = lanesOf(layoutWeek(days, src.oth, 99, { noMoreLane: true }));
  // 共通の休みのハート：その相手のシフトの行の右に入るならそこに。入らない人がいるときは、いちばん下の行に1つだけ
  const hearts = days.map((d) => {
    const co = coByDay.get(d) || [];
    const fits = co.every((o) => {
      const sh = src.shift.get(d)?.get(o);
      return rowsO.includes(o) && x.lead + (sh ? x.ochW(shortTitle(sh.ev)) + x.gap : 0) + x.heartW <= x.inner;
    });
    return fits ? { inline: co, foot: [] } : { inline: [], foot: co };
  });
  const footFixed = hearts.some((h) => h.foot.length) || extra.some((n) => n > 0);
  const fixed = x.head + P * x.sh + 2;
  const full = fixed + (myNeed + othNeed) * x.lane + (footFixed ? x.foot : 0);
  const minL = (myNeed ? 1 : 0) + (othNeed ? 1 : 0);
  const trunc = minL === myNeed + othNeed ? full : fixed + minL * x.lane + x.foot;
  return { days, rowsO, P, extra, myNeed, othNeed, hearts, footFixed, fixed, full, minH: Math.min(full, trunc) };
}

// 週ごとの高さ：まずは全部見せられる高さで月全体が画面に収まるか。収まらないときは「+N件」にまとめて低くする
function fitHeights(plans, base, total, open, wide) {
  const h = (p, b) => (b >= p.full ? b : Math.max(b, p.minH));
  if (open || !total) return plans.map((p) => h(p, base));
  const minB = wide ? 72 : 62;
  const sum = (f) => plans.reduce((s, p) => s + f(p), 0);
  for (let b = base; b >= minB; b--) if (sum((p) => Math.max(b, p.full)) <= total) return plans.map((p) => Math.max(b, p.full));
  for (let b = base; b >= minB; b--) if (sum((p) => h(p, b)) <= total) return plans.map((p) => h(p, b));
  return plans.map((p) => h(p, minB));
}

function finishWeek(p, H, src, x) {
  let foot = p.footFixed;
  let my = p.myNeed, ot = p.othNeed;
  if ((my + ot) * x.lane > H - p.fixed - (foot ? x.foot : 0)) {
    foot = true;
    const L = Math.max((p.myNeed ? 1 : 0) + (p.othNeed ? 1 : 0), Math.floor((H - p.fixed - x.foot) / x.lane));
    const o0 = p.othNeed ? 1 : 0;
    my = Math.min(p.myNeed, Math.max(p.myNeed ? 1 : 0, L - o0));
    ot = Math.min(p.othNeed, Math.max(o0, L - my));
  }
  const lm = layoutWeek(p.days, src.mine, my, { noMoreLane: true });
  const lo = layoutWeek(p.days, src.oth, ot, { noMoreLane: true });
  const more = p.days.map((_, c) => (lm.more[c] || 0) + (lo.more[c] || 0) + p.extra[c]);
  const sh = x.head + my * x.lane;
  const oth = sh + p.P * x.sh;
  return { lm, lo, more, foot, top: { mine: x.head, sh, oth, foot: oth + ot * x.lane } };
}

function MonthView({ y, m0, ws, wide, free, onSwipe, open, onPick }) {
  const weeks = useMemo(() => monthWeeks(y, m0, ws), [y, m0, ws]);
  const from = weeks[0][0], to = weeks[weeks.length - 1][6];
  const occs = occurrencesIn(addDays(from, -1), to);
  const [ref, sp] = useMonthSpace(weeks.length, wide, open);
  // 文字の大きさの設定（標準・大きめ・特大）に合わせて、帯や行の高さも広げる
  const fz = FZ[S.settings.prefs.textSize] || 1;
  const x = monthDims(wide ? 'wide' : open ? 'compact' : 'phone', fz, sp.cw || (wide ? 100 : 50));
  const today = todayLocal();
  const sel = S.ui.selected;
  const shifts = myShiftsMap(from, to);
  // 自分のシフトがない月は、記号のための2行目をとらない
  if (x.stack && !weeks.flat().some((d) => { const s0 = shifts.get(d); return s0 && inScope(s0); })) { x.stack = false; x.head = x.dhH + 2; }
  // 祝日は、その日のいちばん上に予定と同じ形で表示
  const hols = useMemo(() => weeks.flat().map((d) => { const h = holidayName(d); return h ? { key: 'hol:' + d, date: d, endDate: d, ev: { id: 'hol:' + d, kind: 'holiday', title: h, allDay: true, date: d, endDate: d } } : null; }).filter(Boolean), [weeks]);
  const { handlers, style, anim } = useSwipe(onSwipe);
  const fdays = free && free.data ? new Map(free.data.days.map((d) => [d.date, d])) : null;
  const people = peopleMap();
  const owners = S.me ? sharedOwners() : [];
  const src = useMemo(() => splitMonth(occs, hols, owners), [occs, hols, owners.join()]);
  const coByDay = new Map();
  if (owners.length && !free) for (const d of weeks.flat()) { const co = commonOffWith(d, from, to, owners, today); if (co.length) coByDay.set(d, co); }
  const plans = weeks.map((w) => planWeek(w, src, coByDay, x));
  const heights = free ? weeks.map(() => sp.base) : fitHeights(plans, sp.base, sp.total, open, wide);
  // 読み上げ用：その日の自分の予定（シフト・祝日以外）
  const mineByDay = useMemo(() => byDate(src.mine.filter((o) => o.ev.kind !== 'holiday')), [src]);
  const othByDay = useMemo(() => byDate(src.oth), [src]);
  const col = (c, span = 1) => `left:calc(100% / 7 * ${c} + 2px);width:calc(100% / 7 * ${span} - 4px)`;
  const cm = m0 + 1;
  const ink = (id) => { const p = people.get(id); return pal(p ? p.color : 'gray'); };
  const initial = (id) => ((people.get(id) || {}).name || '?').slice(0, 1);

  return (
    <>
      <div class="wk-head">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => { const w = (i + ws) % 7; return <div class={w === 0 ? 'sun' : w === 6 ? 'sat' : ''}>{WD[w]}</div>; })}
      </div>
      <div class={'month-wrap' + (open ? ' compact' : '') + (x.stack ? ' stack' : '') + (x.stripe ? ' stripe' : '')} ref={ref} {...handlers}>
        <div class={'month' + (anim ? ' slide ' + anim : '')} style={style}>
          {weeks.map((week, wi) => {
            const p = plans[wi];
            const H = heights[wi];
            const f = free ? null : finishWeek(p, H, src, x);
            return (
              <div class="wrow" style={`--row-h:${H}px`}>
                {week.map((d, c) => {
                  const [, mm, dd] = parts(d);
                  const tone = dayTone(d);
                  const hol = holidayName(d);
                  const sh = shifts.get(d);
                  const showShift = sh && inScope(sh);
                  const code = showShift ? (sh.meta && sh.meta.short) || sh.title.slice(0, 1) : '';
                  const fd = fdays && fdays.get(d);
                  const fcls = fd ? ' fv-' + fd.level : '';
                  const co = coByDay.get(d) || [];
                  const hz = p.hearts[c];
                  // 天気のアイコンは、日付と自分のシフトの記号の間に入るときだけ（選んだ日の天気は上に大きく出る）
                  const wxFits = wide || !code || x.stack || x.dnW(String(dd), d === today) + x.D.hgap * 2 + WX_W + x.chipW(code) <= x.inner;
                  const dayShifts = src.shift.get(d);
                  return (
                    <button class={`dcell ${tone}${mm !== cm ? ' out' : ''}${d === today ? ' today' : ''}${d === sel ? ' sel' : ''}${fcls}${co.length ? ' co-off' : ''}`}
                      onClick={() => onPick(d)} onDblClick={wide ? () => newEvent({ date: d }) : undefined}
                      aria-label={cellLabel(d, { today: d === today, hol, shift: showShift ? sh : null, mine: mineByDay.get(d), shifts: dayShifts, others: othByDay.get(d), people, co: co.length > 0 })} aria-pressed={d === sel}>
                      <div class="dh">
                        <span class="dn">{dd}</span>
                        {wxFits && <CellWx date={d} />}
                        <span class="sp" />
                        {showShift && !x.stack && <span class={'schip' + (sh.meta && sh.meta.isOff ? ' off' : '')} style={colorVars(sh.meta && sh.meta.color || 'blue')} title={sh.title}>{code}</span>}
                      </div>
                      {showShift && x.stack && <div class="dh2" style={`height:${x.stackH}px`}><span class={'schip' + (sh.meta && sh.meta.isOff ? ' off' : '')} style={colorVars(sh.meta && sh.meta.color || 'blue')} title={sh.title}>{code}</span></div>}
                      {f && p.rowsO.map((o, i) => {
                        const so = dayShifts && dayShifts.get(o);
                        const heart = hz.inline.includes(o);
                        if (!so && !heart) return null;
                        const pc = ink(o);
                        const off = so && so.ev.meta && so.ev.meta.isOff;
                        return (
                          <div class="orow" data-who={initial(o)} style={`top:${f.top.sh + i * x.sh}px;height:${x.sh}px;--oc:${pc.ink};--ob:${pastel(pc.c)};--ol:${pc.c}`}>
                            <i class="oi" aria-hidden="true">{x.stripe ? '' : initial(o)}</i>
                            {so && <span class={'ochip' + (off ? ' off' : '') + (so.ev.busy ? ' busy' : '')} style={colorVars((so.ev.meta && so.ev.meta.color) || (people.get(o) || {}).color || 'gray')}>{shortTitle(so.ev)}</span>}
                            {heart && <span class="co-i" title="共通の休み"><Icon name="heart" size={10} stroke={2.4} /></span>}
                          </div>
                        );
                      })}
                      {f && f.foot && (f.more[c] > 0 || hz.foot.length > 0) && (
                        <div class="dfoot" style={`top:${f.top.foot}px;height:${x.foot}px`}>
                          {f.more[c] > 0 && <span class="more-n" aria-hidden="true">{x.moreText(f.more[c], hz.foot.length > 0)}</span>}
                          <span class="sp" />
                          {hz.foot.length > 0 && <span class="co-i" title="共通の休み"><Icon name="heart" size={10} stroke={2.4} /></span>}
                        </div>
                      )}
                      {fd && free.data.members.length <= 8 && (
                        <div class="fv-badge">
                          {free.data.members.map((mb) => {
                            const st = fd.members[mb.id];
                            const pp = people.get(mb.id);
                            return <i class={'fv-dot ' + (st ? st.s : '')} style={colorVars(pp ? pp.color : 'gray')} title={mb.name} />;
                          })}
                        </div>
                      )}
                    </button>
                  );
                })}
                {f && (
                  <div class="bars">
                    {f.lm.bars.map((b) => b.o.ev.kind === 'holiday'
                      ? <div class="bar hol" style={`${col(b.col, b.span)};top:${f.top.mine + b.lane * x.lane}px`} role="button" onClick={(e) => { e.stopPropagation(); onPick(b.o.date); }}>{b.o.ev.title}</div>
                      : <MonthBar b={b} style={`${col(b.col, b.span)};top:${f.top.mine + b.lane * x.lane}px`} wide={wide} people={people} onPick={onPick} />)}
                    {f.lo.bars.map((b) => <MonthBar b={b} style={`${col(b.col, b.span)};top:${f.top.oth + b.lane * x.lane}px`} wide={wide} people={people} onPick={onPick} oth />)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

// 月のカレンダーの日付ボタンの読み上げ：日付・今日・祝日・自分のシフト・自分の予定・相手ごとのシフトと予定・共通の休み
function cellLabel(d, { today, hol, shift, mine, shifts, others, people, co }) {
  const out = [dayLabel(d)];
  if (today) out.push('今日');
  if (hol) out.push(hol);
  if (shift) out.push(`自分のシフト ${evTitle(shift)}`);
  if (mine && mine.length) out.push(`予定${mine.length}件 ${mine.slice(0, 3).map((o) => evTitle(o.ev)).join('、')}${mine.length > 3 ? ' ほか' : ''}`);
  const who = new Map();
  const add = (id, k, t) => { if (!who.has(id)) who.set(id, { s: [], e: [] }); who.get(id)[k].push(t); };
  if (shifts) for (const [id, o] of shifts) add(id, 's', evTitle(o.ev));
  if (others) for (const o of others) add(o.ev.owner, 'e', evTitle(o.ev));
  for (const [id, v] of who) {
    const p = people.get(id);
    out.push(`${p ? p.name : ''}さん${v.s.length ? ' シフト ' + v.s.join('・') : ''}${v.e.length ? ` 予定${v.e.length}件 ` + v.e.slice(0, 3).join('・') : ''}`);
  }
  if (co) out.push('共通の休み');
  return out.join('、');
}

function MonthBar({ b, style, wide, people, onPick, oth }) {
  const ev = b.o.ev;
  const c = evColor(ev);
  const timed = !ev.allDay && b.span === 1 && !b.contL && !b.contR;
  const owner = !isMine(ev) ? people.get(ev.owner) || ownerOf(ev) : null;
  const anniv = ev.kind === 'anniv';
  const lp = useLongPress(() => eventMenu(ev, b.o.date), (e) => {
    e.stopPropagation();
    if (wide) openEvent(ev, b.o.date);
    else onPick(b.o.date < S.ui.selected && b.o.endDate >= S.ui.selected ? S.ui.selected : b.o.date);
  });
  const label = evTitle(ev);
  // 相手の予定は、その人の色の帯に頭文字（自分の予定はカテゴリの色・太字）
  const pc = owner ? pal(owner.color) : null;
  const colors = oth && pc ? `--c:${pc.c};--cp:${pastel(pc.c)}` : `--c:${c.c};--cp:${pastel(c.c)}`;
  return (
    <div class={'bar' + (ev.busy ? ' busy' : '') + (owner ? '' : ' mine') + (oth ? ' oth' : '') + (b.contL ? ' contL' : '') + (b.contR ? ' contR' : '')}
      style={`${style};${colors}`} {...lp} title={`${owner ? owner.name + 'さん：' : ''}${label} ${timeRange(ev, null, b.o.date)}`} role="button">
      {owner && <i class="od" style={`--oc:${pal(owner.color).ink}`} aria-label={`${owner.name}さんの予定`}>{(owner.name || '?').slice(0, 1)}</i>}
      {anniv && <Icon name={annivType(ev.meta && ev.meta.annivType).icon} size={10} stroke={2.4} class="ai" />}
      {wide && timed ? <span class="tm num">{hm(ev.start)}</span> : null}
      {label}
    </div>
  );
}

// ---------- 週表示 ----------
const HOUR = 48;
function WeekView({ ws, wide, onSwipe, start, n: N = 7 }) {
  const days = Array.from({ length: N }, (_, i) => addDays(start, i));
  const occs = occurrencesIn(addDays(start, -1), days[N - 1]);
  const [bodyRef, bodyH] = useBodyHeight();
  const today = todayLocal();
  const body = useRef();
  const { handlers, style, anim } = useSwipe(onSwipe);
  const [ghost, setGhost] = useState(null);
  const lay = layoutWeek(days, occs.filter((o) => o.ev.allDay || o.ev.kind === 'anniv'), 3);
  const people = peopleMap();

  useEffect(() => {
    if (!body.current) return;
    const n = nowJST();
    // 朝8時からを基本に、今の時刻が見える位置まで
    const vis = body.current.clientHeight / HOUR;
    const now = n.min / 60;
    const top = days.includes(today) ? Math.max(now + 1.5 - vis, Math.min(8, now - 1.5)) : 8;
    body.current.scrollTop = Math.max(0, top) * HOUR;
  }, [start]);

  // 時間指定の予定を日ごとに配置（重なりは横に並べる）
  const cols = days.map((d) => {
    const items = [];
    for (const o of occs) {
      if (o.ev.allDay || o.ev.kind === 'anniv') continue;
      const s0 = o.date === d ? toMin(o.ev.start) : o.date < d && o.endDate >= d ? 0 : null;
      if (s0 === null) continue;
      const e0 = o.endDate === d ? (o.date === d ? toMin(o.ev.end) : toMin(o.ev.end)) : 1440;
      const s = s0, e = o.endDate > d ? 1440 : Math.max(e0, s + 15);
      if (o.endDate === d && o.date < d && e0 === 0) continue;
      items.push({ o, s, e });
    }
    items.sort((a, b) => a.s - b.s || b.e - a.e);
    const groups = [];
    for (const it of items) {
      let g = groups[groups.length - 1];
      if (!g || it.s >= g.end) { g = { end: it.e, cols: [] }; groups.push(g); }
      g.end = Math.max(g.end, it.e);
      let ci = g.cols.findIndex((c) => c <= it.s);
      if (ci < 0) { ci = g.cols.length; g.cols.push(it.e); } else g.cols[ci] = it.e;
      it.ci = ci;
      it.g = g;
    }
    return items;
  });

  const tapSlot = (d, e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const min = Math.max(0, Math.min(1410, Math.floor(((e.clientY - rect.top) / HOUR) * 2) * 30));
    setGhost({ d, min });
    setTimeout(() => setGhost(null), 400);
    const st = `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
    const en = min + 60 >= 1440 ? '23:59' : `${pad(Math.floor((min + 60) / 60))}:${pad((min + 60) % 60)}`;
    setUi({ selected: d });
    newEvent({ date: d, start: st, end: en });
  };
  const n = nowJST();

  return (
    <div class={'wv' + (anim ? ' slide ' + anim : '') + (N === 1 ? ' one' : '')} {...handlers} style={`${style || ''};--n:${N}`}>
      <div class="wv-head">
        <div />
        {days.map((d) => (
          <button type="button" class={`d ${dayTone(d)}${d === today ? ' today' : ''}${d === S.ui.selected ? ' sel' : ''}`} onClick={() => setUi({ selected: d })}
            aria-label={`${+parts(d)[1]}月${+parts(d)[2]}日（${WD[dow(d)]}）${d === today ? '・今日' : ''}`} aria-pressed={d === S.ui.selected}>
            <span class="wd">{WD[dow(d)]}</span><span class="dn">{+parts(d)[2]}</span>
            <WeekWx date={d} />
          </button>
        ))}
      </div>
      <div class="wv-allday">
        <div class="lb">終日</div>
        <div class="lanes" style={`height:${Math.max(1, Math.min(3, (lay.bars.reduce((m, b) => Math.max(m, b.lane + 1), 0)))) * 18 + 6}px`}>
          {lay.bars.map((b) => {
            const c = evColor(b.o.ev);
            return (
              <div class={'bar' + (b.o.ev.busy ? ' busy' : '') + (b.contL ? ' contL' : '') + (b.contR ? ' contR' : '')} role="button" {...kbd(() => openEvent(b.o.ev, b.o.date))}
                style={`left:calc(100% / ${N} * ${b.col} + 2px);width:calc(100% / ${N} * ${b.span} - 4px);top:${3 + b.lane * 18}px;--c:${c.c};--cp:${pastel(c.c)}`}
                onClick={() => openEvent(b.o.ev, b.o.date)}>{evTitle(b.o.ev)}</div>
            );
          })}
        </div>
      </div>
      <div class="wv-body" ref={(el) => { body.current = el; bodyRef.current = el; }} style={bodyH ? `height:${bodyH}px` : ''}>
        <div class="wv-grid" style={`height:${24 * HOUR}px`}>
          <div class="wv-hours">{Array.from({ length: 24 }, (_, h) => <div>{h ? `${h}:00` : ''}</div>)}</div>
          {days.map((d, i) => (
            <div class={'wv-col ' + dayTone(d)} onClick={(e) => e.target === e.currentTarget && tapSlot(d, e)}>
              {cols[i].map((it) => <WeekEvent it={it} d={d} people={people} />)}
              {d === today && <div class="wv-now" style={`top:${(n.min / 60) * HOUR}px`} />}
              {ghost && ghost.d === d && <div class="wv-ghost" style={`top:${(ghost.min / 60) * HOUR}px`}>{hm(`${pad(Math.floor(ghost.min / 60))}:${pad(ghost.min % 60)}`)}〜</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WeekEvent({ it, d, people }) {
  const ev = it.o.ev;
  const c = evColor(ev);
  const n = it.g.cols.length;
  const lp = useLongPress(() => eventMenu(ev, it.o.date), () => openEvent(ev, it.o.date));
  const owner = !isMine(ev) ? people.get(ev.owner) : null;
  return (
    <div class={'wv-ev' + (ev.busy ? ' busy' : '') + (owner ? '' : ' mine')} role="button" {...lp} {...kbd(() => openEvent(ev, it.o.date))} aria-label={`${owner ? owner.name + 'さん：' : ''}${evTitle(ev)} ${timeRange(ev, d, it.o.date)}`}
      style={`top:${(it.s / 60) * HOUR + 1}px;height:${Math.max(20, ((it.e - it.s) / 60) * HOUR - 2)}px;left:calc(${(100 / n) * it.ci}% + 1px);width:calc(${100 / n}% - 2px);--c:${c.c};--cbg:${c.bg};--cink:${c.ink}`}>
      <b>{owner ? `${owner.name}：` : ''}{evTitle(ev)}</b>
      {it.e - it.s >= 45 && <span class="num wt-t">{timeRange(ev, d, it.o.date)}</span>}
    </div>
  );
}

// ---------- リスト表示（その月の予定を日付順に） ----------
function ListView({ y, m0, onSwipe }) {
  const first = ymd(y, m0, 1);
  const [ny, nm] = addMonths(y, m0, 1);
  const last = addDays(ymd(ny, nm, 1), -1);
  const map = byDate(occurrencesIn(addDays(first, -1), last));
  const today = todayLocal();
  const people = peopleMap();
  const wide = useMedia('(min-width: 768px)');
  const { handlers, style, anim } = useSwipe(onSwipe);
  const days = [...map.keys()].filter((d) => d >= first && d <= last).sort();
  const todayRef = useRef(null);
  useEffect(() => {
    // 今月なら、今日（なければ次に予定がある日）が見える位置まで
    const el = todayRef.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6) el.scrollIntoView({ block: 'center' });
  }, [first]);
  const target = days.find((d) => d >= today);
  return (
    <div class={'lv' + (anim ? ' slide ' + anim : '')} {...handlers} style={style}>
      {days.length ? days.map((d) => {
        const list = map.get(d).slice().sort(compareOcc);
        const hol = holidayName(d);
        return (
          <section class={'lv-day' + (d === today ? ' today' : '') + (d < today ? ' past' : '')} ref={d === target ? todayRef : undefined}>
            <button type="button" class={'lv-h ' + dayTone(d)} aria-label={`${dayLabel(d)}${d === today ? '・今日' : ''}を開く`}
              onClick={() => (wide ? setUi({ selected: d }) : setUi({ view: 'day', cursor: d, selected: d }))}>
              <span class="dn num">{+parts(d)[2]}</span>
              <span class="wd">{WD[dow(d)]}曜日</span>
              {d === today && <span class="tag pink">今日</span>}
              {hol && <span class="hol">{hol}</span>}
              <span class="grow" />
              <WeekWx date={d} />
            </button>
            <div class="evlist">{list.map((o) => <EvRow o={o} date={d} people={people} />)}</div>
          </section>
        );
      }) : <div class="dp-empty">この月の予定はありません</div>}
    </div>
  );
}

// ---------- 選んだ日の予定 ----------
export function DayPanel({ date, free, onClose }) {
  const occ = occurrencesIn(addDays(date, -1), date);
  const list = (byDate(occ).get(date) || []).slice().sort(compareOcc);
  const hol = holidayName(date);
  const today = todayLocal();
  const rel = date === today ? '今日' : date === addDays(today, 1) ? '明日' : '';
  const myShift = list.find((o) => o.ev.kind === 'shift' && isMine(o.ev) && o.date === date);
  const tpls = S.settings.templates || [];
  const showQuick = tpls.length > 0 && S.settings.prefs.quickShift !== false && (S.ui.scope === 'all' || S.ui.scope === 'mine' || Object.values(S.events).some((e) => e.kind === 'shift'));
  const fd = free && free.data ? free.data.days.find((d) => d.date === date) : null;
  const people = peopleMap();
  const shiftOn = myShift ? myShift.ev : null;

  return (
    <section class="day-panel" aria-label={`${dayLabel(date)}の予定`}>
      <div class="dp-head">
        <h3>{dayLabel(date)}</h3>
        {rel && <span class="tag pink">{rel}</span>}
        {hol && <span class="hol">{hol}</span>}
        <div class="grow" />
        {onClose && <button class="icon-btn dp-close" onClick={onClose} aria-label="カレンダーを大きく表示"><Icon name="x" size={18} /></button>}
      </div>
      {date >= today && <MeetTimes date={date} />}
      {showQuick && (
        <div class="quick wrap" role="group" aria-label="シフトをワンタップで登録">
          <span class="lb">シフト</span>
          {orderedTemplates(tpls, today).map((t) => {
            const on = shiftOn && shiftOn.meta && shiftOn.meta.tpl === t.id;
            return (
              <button class={'tchip' + (t.isOff ? ' off' : '') + (on ? ' on' : '')} style={colorVars(t.color)}
                onClick={async () => { if (!(await confirmFixed([date]))) return; if (on) removeShift(date); else applyTemplate(t, [date]); }} aria-pressed={!!on} aria-label={`${t.fav ? 'お気に入り ' : ''}${t.short || ''} ${t.name} ${tplTime(t)}`}>
                <span class="s">{t.short || t.name.slice(0, 1)}</span><span class="tt">{t.name}<small>{tplTime(t)}</small></span>
                {t.fav && <Icon name="star" size={10} class="fav-i" />}
              </button>
            );
          })}
        </div>
      )}
      {fd && (
        <div class="card flat" style="margin-bottom:10px;padding:12px 14px">
          <div class="small" style="font-weight:700;margin-bottom:6px">{fd.level === 'all' ? 'みんな空いています' : fd.level === 'maybe' ? '未確認の人がいます' : '空いていない人がいます'}</div>
          <div class="chips">
            {free.data.members.map((mb) => {
              const st = fd.members[mb.id];
              const p = people.get(mb.id) || { name: mb.name, color: 'gray' };
              const lab = { off: '休み', free: '空き', unknown: '未確認', partial: '一部空き', busy: '予定あり' }[st ? st.s : 'unknown'];
              return <span class={'mstat ' + (st ? st.s : 'unknown')}><Avatar p={p} />{mb.id === S.me?.id ? '自分' : mb.name}・{lab}</span>;
            })}
          </div>
          {fd.level !== 'none' && <button class="btn sm pink" style="margin-top:10px" onClick={() => newEvent({ date, allDay: true, vis: 'groups', groups: [free.groupId], busyGroups: [] })}><Icon name="plus" size={15} />この日にみんなの予定を作る</button>}
        </div>
      )}
      {list.length ? <DayList list={list} date={date} people={people} /> : <div class="dp-empty">予定はありません</div>}
      <WxAttr />
    </section>
  );
}

// 2人以上で入れた予定（自分が相手を選んで共有した予定・相手が自分を選んで共有した予定・グループの予定）。シフトと「予定あり」は含めない
function isJoint(ev) {
  if (ev.kind === 'shift' || ev.busy || ev.shareLevel) return false;
  if (isMine(ev)) return (ev.vis === 'members' && (ev.members || []).length > 0) || (ev.vis === 'groups' && (ev.groups || []).some((g) => !(ev.busyGroups || []).includes(g)));
  return !ev.viaRule && (ev.vis === 'members' || ev.vis === 'groups');
}

// その日の予定を人ごとに：自分 → 共有してくれている人 → 共通の予定。それぞれシフトを先に
function DayList({ list, date, people }) {
  const me = myId();
  const mine = [], joint = [], by = new Map();
  for (const o of list) {
    if (isJoint(o.ev)) joint.push(o);
    else if (isMine(o.ev)) mine.push(o);
    else { if (!by.has(o.ev.owner)) by.set(o.ev.owner, []); by.get(o.ev.owner).push(o); }
  }
  // 自分の予定しかない日は、これまでどおり1つの一覧
  if (!by.size && !joint.length) return <div class="evlist">{list.map((o) => <EvRow o={o} date={date} people={people} />)}</div>;
  const shiftFirst = (a) => [...a.filter((o) => isShiftLike(o.ev)), ...a.filter((o) => !isShiftLike(o.ev))];
  const owners = S.me ? sharedOwners() : [];
  const order = [...by.keys()].sort((a, b) => {
    const ia = owners.indexOf(a), ib = owners.indexOf(b);
    if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    return ((people.get(a) || {}).name || '').localeCompare((people.get(b) || {}).name || '', 'ja');
  });
  // 共通の予定の相手が1人だけなら「2人の共通予定」
  const withWho = new Set();
  for (const o of joint) {
    const ev = o.ev;
    if (!isMine(ev)) withWho.add(ev.owner);
    if (ev.vis === 'members') for (const m of ev.members || []) withWho.add(m);
    if (ev.vis === 'groups') for (const g of ev.groups || []) { const G = groupById(g); if (G) for (const p of G.members || []) withWho.add(p.id); }
  }
  withWho.delete(me);
  const self = people.get(me) || S.me || { name: '自分', color: 'pink' };
  const sec = (key, head, items, side) => (
    <div class="dp-sec" key={key}>
      <div class="dp-sec-h">{head}</div>
      <div class="evlist">{items.map((o) => <EvRow o={o} date={date} people={people} noSide={!side} />)}</div>
    </div>
  );
  return (
    <div class="dp-secs">
      {mine.length > 0 && sec('me', <><Avatar p={self} size="sm" /><span>自分</span></>, shiftFirst(mine))}
      {order.map((id) => {
        const p = people.get(id) || ownerOf({ owner: id }) || { name: '？', color: 'gray' };
        return sec(id, <><Avatar p={p} size="sm" /><span>{p.name}</span></>, shiftFirst(by.get(id)));
      })}
      {joint.length > 0 && sec('co', <><span class="dp-co-i" aria-hidden="true"><Icon name="users" size={13} /></span><span>{withWho.size <= 1 ? '2人の共通予定' : '共通の予定'}</span></>, joint, true)}
    </div>
  );
}

// 仕事終わりに会える時間帯（共有されたシフトと予定から計算）
function MeetTimes({ date }) {
  if (!S.me) return null;
  const owners = sharedOwners();
  if (!owners.length) return null;
  const people = peopleMap();
  const rows = owners.map((o) => ({ p: people.get(o), r: meetSlots(o, date) })).filter((x) => x.p && x.r);
  if (!rows.length) return null;
  const t = (m) => (m >= 1440 ? '23:59' : `${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return (
    <div class="meet" aria-label="会える時間">
      {rows.map(({ p, r }) => {
        const first = r.slots && r.slots[0];
        return (
          <div class="meet-row">
            <Avatar p={p} />
            <div class="grow">
              <div class="t">{p.name}さんと会える時間</div>
              <div class="s">
                {r.allDay || r.bothOff ? <b class="co-txt"><Icon name="heart" size={12} stroke={2.4} />一日あいています（共通の休み）</b>
                  : r.unknown ? <span class="muted">この日のシフト・予定は未確認です</span>
                  : r.busy ? <span class="muted">予定が入っています</span>
                  : r.slots.length ? r.slots.slice(0, 2).map((x) => <span class="slot num">{minLabel(x.s)}〜{minLabel(x.e)}{x.afterWork && <small>仕事終わり{r.travel ? `・移動${r.travel}分込み` : ''}</small>}</span>)
                  : <span class="muted">合う時間がありません</span>}
              </div>
              <NextMeet owner={p.id} date={date} />
            </div>
            {first && <button class="btn xs line" onClick={() => newEvent({ date, start: t(first.s), end: t(Math.min(first.e, first.s + 120)), vis: 'members', members: [p.id] })} aria-label={`${p.name}さんと会える時間を予定に入れる`}><Icon name="plus" size={13} />予定に入れる</button>}
          </div>
        );
      })}
      <p class="hint" style="margin:6px 2px 0">共有されているシフトと予定から計算しています{(S.settings.prefs.travelMin || 0) > 0 ? `（仕事の前後に移動${S.settings.prefs.travelMin}分を見込んでいます）` : ''}</p>
    </div>
  );
}

// 次に会えそうな日（タップでその日を開く）
function NextMeet({ owner, date }) {
  const n = useMemo(() => nextMeet(owner, date), [owner, date, S.rev]);
  if (!n) return null;
  const md = (d) => `${+parts(d)[1]}/${+parts(d)[2]}（${WD[dow(d)]}）`;
  const go = (d) => setUi({ cursor: d, selected: d });
  return (
    <div class="meet-next">
      <span class="lb">次に会えそうな日</span>
      {n.evening && <button class="link-btn" onClick={() => go(n.evening.date)}><span>{md(n.evening.date)}</span> <span>{minLabel(n.evening.s)}〜 仕事のあと</span></button>}
      {n.off && <button class="link-btn" onClick={() => go(n.off)}><span>{md(n.off)}</span> <span>共通の休み</span></button>}
    </div>
  );
}

export function EvRow({ o, date, people, showDate, noSide }) {
  const ev = o.ev;
  const c = evColor(ev);
  const owner = !isMine(ev) ? (people || peopleMap()).get(ev.owner) : null;
  const shift = isShiftLike(ev);
  const lp = useLongPress(() => eventMenu(ev, o.date), () => openEvent(ev, o.date));
  const isAnniv = ev.kind === 'anniv';
  const via = !isMine(ev) ? null : (ev.groups || []).map(groupById).filter(Boolean);
  const year = parts(date || o.date)[0];
  return (
    <button class={'ev' + (shift ? ' shift' : '') + (ev.busy ? ' busy' : '') + (isAnniv ? ' anniv' : '') + (ev._pending ? ' pend' : '')} style={`--c:${c.c}`} {...lp}>
      <span class="stripe" />
      <span class="tm">
        {isAnniv ? <Icon name={annivType(ev.meta && ev.meta.annivType).icon} size={20} class="" /> : ev.allDay || (date && o.date < date && o.endDate > date) ? '終日' : <>{hm(o.date < (date || o.date) ? '00:00' : ev.start)}<small>{o.endDate > (date || o.date) ? '翌日へ' : hm(ev.end)}</small></>}
      </span>
      <span class="bd">
        <div class="tt">{shift && <span class={'evchip' + (ev.meta && ev.meta.isOff ? ' off' : '')} style={colorVars((ev.meta && ev.meta.color) || (owner && owner.color) || 'blue')} aria-hidden="true">{ev.busy ? '予' : shortTitle(ev)}</span>}{evTitle(ev)}{isAnniv && annivSuffix(ev, year) ? `（${annivSuffix(ev, year)}）` : ''}</div>
        <div class="mt">
          {ev.kind === 'shift' && !ev.allDay && o.endDate > o.date && <span>{timeRange(ev, date, o.date)}</span>}
          {ev.loc && <span><Icon name="pin" size={12} />{ev.loc}</span>}
          {ev.rrule && !isAnniv && <span><Icon name="repeat" size={12} /></span>}
          {via && via.length > 0 && <span><Icon name="users" size={12} />{via.map((g) => g.name + ((ev.busyGroups || []).includes(g.id) ? '（予定ありのみ）' : '')).join('・')}</span>}
          {isMine(ev) && ev.vis === 'members' && <span><Icon name="users" size={12} />{(ev.members || []).length}人</span>}
          {ev.src === 'icsub' && <span><Icon name="link" size={12} />{(ev.meta && ev.meta.subName) || '購読'}</span>}
        </div>
      </span>
      {owner && !noSide && <span class="side-r"><Avatar p={owner} size="sm" /></span>}
    </button>
  );
}

// ---------- サイドバー用の小さな月 ----------
export function MiniMonth({ onPick }) {
  const [cur, setCur] = useState(S.ui.cursor.slice(0, 7) + '-01');
  useEffect(() => { setCur(S.ui.cursor.slice(0, 7) + '-01'); }, [S.ui.cursor.slice(0, 7)]);
  const [y, m] = parts(cur);
  const ws = S.settings.prefs.weekStart || 0;
  const weeks = monthWeeks(y, m - 1, ws);
  const from = weeks[0][0], to = weeks[weeks.length - 1][6];
  const has = byDate(occurrencesIn(from, to));
  const today = todayLocal();
  const go = (n) => { const [ny, nm] = addMonths(y, m - 1, n); setCur(ymd(ny, nm, 1)); };
  return (
    <div class="mini">
      <div class="mh"><span class="num">{y}年{m}月</span><span class="row" style="gap:0"><button class="icon-btn" style="width:30px;height:30px" onClick={() => go(-1)} aria-label="前の月"><Icon name="left" size={16} /></button><button class="icon-btn" style="width:30px;height:30px" onClick={() => go(1)} aria-label="次の月"><Icon name="right" size={16} /></button></span></div>
      <div class="mini-grid">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <div class="w">{WD[(i + ws) % 7]}</div>)}
        {weeks.flat().map((d) => {
          const [, mm, dd] = parts(d);
          return <button class={`${dayTone(d)}${mm !== m ? ' o' : ''}${d === today ? ' t' : ''}${d === S.ui.selected ? ' s' : ''}${has.has(d) ? ' has' : ''}`} onClick={() => onPick(d)}>{dd}</button>;
        })}
      </div>
    </div>
  );
}
