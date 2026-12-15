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
function useRowHeight(rows, wide, open) {
  const ref = useRef();
  const [h, setH] = useState(wide ? 100 : 80);
  const last = useRef({ w: 0, h: 0 });
  const calc = () => {
    const el = ref.current;
    if (!el) return;
    // 画面の高さは、向きや大きさが変わったときだけ取り直す（Safari のツールバーの出し入れで高さが揺れないように）
    if (!last.current.h) last.current = { w: window.innerWidth, h: window.innerHeight };
    const vh = last.current.h;
    let v;
    if (!wide) {
      if (open) v = rows >= 6 ? 52 : 58; // 下にその日の予定を出しているとき
      else {
        // 1か月を、画面の下のメニューの手前までいっぱいに広げる
        const top = el.getBoundingClientRect().top + window.scrollY;
        const tb = document.querySelector('.tabbar');
        const r = tb && tb.getBoundingClientRect();
        const limit = r && r.height > 0 ? vh - (window.innerHeight - r.top) - 8 : vh - 16;
        v = Math.max(62, Math.min(140, Math.floor((limit - top) / rows)));
      }
    } else if (!window.matchMedia(TWO_COL).matches) { // タブレット縦：下に予定の一覧
      v = Math.max(90, Math.min(140, Math.floor((vh * 0.58) / rows)));
    } else {
      const top = el.getBoundingClientRect().top + window.scrollY;
      const avail = vh - Math.min(top, 220) - 30;
      v = Math.max(92, Math.min(150, Math.floor(avail / rows)));
    }
    setH((p) => (p === v ? p : v));
  };
  useLayoutEffect(() => { calc(); });
  useEffect(() => {
    // Safari のツールバーの出し入れ（高さの小さな変化）では高さを変えない
    const onResize = () => {
      const w = window.innerWidth, hh = window.innerHeight;
      if (w === last.current.w && Math.abs(hh - last.current.h) < 120) return;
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
  return [ref, h];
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

function MonthView({ y, m0, ws, wide, free, onSwipe, open, onPick }) {
  const weeks = useMemo(() => monthWeeks(y, m0, ws), [y, m0, ws]);
  const from = weeks[0][0], to = weeks[weeks.length - 1][6];
  const occs = occurrencesIn(addDays(from, -1), to);
  const [ref, rowH] = useRowHeight(weeks.length, wide, open);
  // 文字の大きさの設定（標準・大きめ・特大）に合わせて、帯や行の高さも広げる
  const fz = FZ[S.settings.prefs.textSize] || 1;
  const laneH = Math.ceil((wide ? 20 : open ? 15 : 18) * fz);
  const headH = Math.ceil((wide ? 24 : open ? 19 : 21) * fz);
  const othH = Math.ceil((wide ? 18 : open ? 12 : 14) * fz); // 相手の予定・シフトの小さな行
  const today = todayLocal();
  const sel = S.ui.selected;
  const shifts = myShiftsMap(from, to);
  // 祝日は、その日のいちばん上に予定と同じ形で表示
  const hols = useMemo(() => weeks.flat().map((d) => { const h = holidayName(d); return h ? { key: 'hol:' + d, date: d, endDate: d, ev: { id: 'hol:' + d, kind: 'holiday', title: h, allDay: true, date: d, endDate: d } } : null; }).filter(Boolean), [weeks]);
  const all = hols.length ? [...hols, ...occs] : occs;
  const { handlers, style, anim } = useSwipe(onSwipe);
  const fdays = free && free.data ? new Map(free.data.days.map((d) => [d.date, d])) : null;
  const people = peopleMap();
  // 自分の予定は帯で大きく。自分のシフトは日付の横に記号で、相手の予定・シフトは日付の下に小さく（頭文字＋略した名前）
  const others = (o) => !isMine(o.ev) && o.ev.kind !== 'holiday' && o.ev.kind !== 'anniv';
  const skip = (o) => (o.ev.kind === 'shift' && isMine(o.ev)) || others(o);
  const oth = othersByDay(weeks, occs, people);
  // 読み上げ用：その日の自分の予定（シフト以外）の件数とタイトル
  const mineByDay = useMemo(() => byDate(occs.filter((o) => !skip(o) && o.ev.kind !== 'holiday')), [occs]);
  const owners = S.me ? sharedOwners() : [];
  const col = (c, span = 1) => `left:calc(100% / 7 * ${c} + 2px);width:calc(100% / 7 * ${span} - 4px)`;
  const cm = m0 + 1;

  return (
    <>
      <div class="wk-head">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => { const w = (i + ws) % 7; return <div class={w === 0 ? 'sun' : w === 6 ? 'sat' : ''}>{WD[w]}</div>; })}
      </div>
      <div class={'month-wrap' + (open ? ' compact' : '')} ref={ref} {...handlers}>
        <div class={'month' + (anim ? ' slide ' + anim : '')} style={style}>
          {weeks.map((week) => {
            const oRows = Math.max(0, ...week.map((d) => Math.min(2, (oth.get(d) || []).length)));
            const maxLanes = Math.max(1, Math.floor((rowH - headH - oRows * othH - 2) / laneH));
            const lay = layoutWeek(week, all, maxLanes, { skip, noMoreLane: open });
            return (
              <div class="wrow" style={`--row-h:${rowH}px`}>
                {week.map((d) => {
                  const [, mm, dd] = parts(d);
                  const tone = dayTone(d);
                  const hol = holidayName(d);
                  const sh = shifts.get(d);
                  const showShift = sh && inScope(sh);
                  const fd = fdays && fdays.get(d);
                  const fcls = fd ? ' fv-' + fd.level : '';
                  const co = owners.length && !fd ? commonOffWith(d, from, to, owners, today) : [];
                  const ol = !fd && oth.get(d);
                  return (
                    <button class={`dcell ${tone}${mm !== cm ? ' out' : ''}${d === today ? ' today' : ''}${d === sel ? ' sel' : ''}${fcls}${co.length ? ' co-off' : ''}`}
                      onClick={() => onPick(d)} onDblClick={wide ? () => newEvent({ date: d }) : undefined}
                      aria-label={cellLabel(d, { today: d === today, hol, shift: showShift ? sh : null, mine: mineByDay.get(d), others: ol, co: co.length > 0 })} aria-pressed={d === sel}>
                      <div class="dh">
                        <span class="dn">{dd}</span>
                        <CellWx date={d} />
                        {co.length > 0 && <span class="co" title="共通の休み"><Icon name="heart" size={10} stroke={2.4} /></span>}
                        <span class="sp" />
                        {showShift && <span class={'schip' + (sh.meta && sh.meta.isOff ? ' off' : '')} style={colorVars(sh.meta && sh.meta.color || 'blue')} title={sh.title}>{(sh.meta && sh.meta.short) || sh.title.slice(0, 1)}</span>}
                      </div>
                      {ol && ol.length > 0 && (
                        <div class={'oth' + (co.length ? ' with-co' : '')}>
                          {ol.slice(0, 2).map((r) => (
                            <div class="orow" title={`${r.p.name}さん：${r.full}`}>
                              <i class="oi" style={`--ob:${pastel(pal(r.p.color).c)};--oc:${pal(r.p.color).ink}`}>{(r.p.name || '?').slice(0, 1)}</i>
                              <span class="ot">{r.parts.map((t, i) => <span class={t.shift ? 'os' : ''}>{i ? ' ' : ''}{t.text}</span>)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {fd && free.data.members.length <= 8 && (
                        <div class="fv-badge">
                          {free.data.members.map((mb) => {
                            const st = fd.members[mb.id];
                            const p = people.get(mb.id);
                            return <i class={'fv-dot ' + (st ? st.s : '')} style={colorVars(p ? p.color : 'gray')} title={mb.name} />;
                          })}
                        </div>
                      )}
                    </button>
                  );
                })}
                {!free && (
                  <div class="bars" style={`top:${headH}px`}>
                    {lay.bars.map((b) => b.o.ev.kind === 'holiday'
                      ? <div class="bar hol" style={`${col(b.col, b.span)};top:${b.lane * laneH}px`} role="button" onClick={(e) => { e.stopPropagation(); onPick(b.o.date); }}>{b.o.ev.title}</div>
                      : <MonthBar b={b} style={`${col(b.col, b.span)};top:${b.lane * laneH}px`} wide={wide} people={people} onPick={onPick} />)}
                    {lay.more.map((n, c) => n > 0 && (open
                      ? <div class="more corner" style={`left:calc(100% / 7 * ${c + 1} - 22px);bottom:${oRows * othH + 1}px`} role="button" onClick={(e) => { e.stopPropagation(); onPick(week[c]); }}>+{n}</div>
                      : <div class="more" style={`${col(c)};top:${(maxLanes - 1) * laneH}px`} role="button" onClick={(e) => { e.stopPropagation(); onPick(week[c]); }}>+{n}件</div>
                    ))}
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

// 相手の予定・シフト：日ごと・人ごとに1行（頭文字＋シフトの略した名前＋予定の名前）
function othersByDay(weeks, occs, people) {
  const m = new Map();
  const days = weeks.flat();
  const first = days[0], last = days[days.length - 1];
  const list = occs.filter((o) => !isMine(o.ev) && o.ev.kind !== 'anniv' && o.endDate >= first && o.date <= last).slice().sort(compareOcc);
  for (const o of list) {
    // 夜勤など翌朝に終わる予定は開始日だけ
    const end = !o.ev.allDay && o.endDate > o.date && diffDays(o.date, o.endDate) === 1 && toMin(o.ev.end) <= toMin(o.ev.start) ? o.date : o.endDate;
    for (let d = o.date < first ? first : o.date; d <= end && d <= last; d = addDays(d, 1)) {
      let rows = m.get(d);
      if (!rows) m.set(d, (rows = []));
      let r = rows.find((x) => x.id === o.ev.owner);
      if (!r) {
        const p = people.get(o.ev.owner) || ownerOf(o.ev);
        rows.push((r = { id: o.ev.owner, p, parts: [], full: '' }));
      }
      const shift = o.ev.kind === 'shift';
      const t = { text: shortTitle(o.ev), shift };
      if (shift) r.parts.unshift(t); else r.parts.push(t);
      r.full = r.parts.map((x) => x.text).join('・');
    }
  }
  return m;
}

// 月のカレンダーの日付ボタンの読み上げ：日付・今日・祝日・自分のシフト・予定・相手の予定・共通の休み
function cellLabel(d, { today, hol, shift, mine, others, co }) {
  const out = [dayLabel(d)];
  if (today) out.push('今日');
  if (hol) out.push(hol);
  if (shift) out.push(`シフト ${evTitle(shift)}`);
  if (mine && mine.length) out.push(`予定${mine.length}件 ${mine.slice(0, 3).map((o) => evTitle(o.ev)).join('、')}${mine.length > 3 ? ' ほか' : ''}`);
  if (others && others.length) out.push(others.map((r) => `${r.p.name}さん ${r.full}`).join('、'));
  if (co) out.push('共通の休み');
  return out.join('、');
}

function MonthBar({ b, style, wide, people, onPick }) {
  const ev = b.o.ev;
  const c = evColor(ev);
  const timed = !ev.allDay && b.span === 1 && !b.contL && !b.contR;
  const owner = !isMine(ev) ? people.get(ev.owner) : null;
  const anniv = ev.kind === 'anniv';
  const lp = useLongPress(() => eventMenu(ev, b.o.date), (e) => {
    e.stopPropagation();
    if (wide) openEvent(ev, b.o.date);
    else onPick(b.o.date < S.ui.selected && b.o.endDate >= S.ui.selected ? S.ui.selected : b.o.date);
  });
  const label = evTitle(ev);
  return (
    <div class={'bar' + (ev.busy ? ' busy' : '') + (owner ? '' : ' mine') + (b.contL ? ' contL' : '') + (b.contR ? ' contR' : '')}
      style={`${style};--c:${c.c};--cp:${pastel(c.c)}`} {...lp} title={`${label} ${timeRange(ev, null, b.o.date)}`} role="button">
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
      {list.length ? (
        <div class="evlist">
          {list.map((o) => <EvRow o={o} date={date} people={people} />)}
        </div>
      ) : (
        <div class="dp-empty">予定はありません</div>
      )}
      <WxAttr />
    </section>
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

export function EvRow({ o, date, people, showDate }) {
  const ev = o.ev;
  const c = evColor(ev);
  const owner = !isMine(ev) ? (people || peopleMap()).get(ev.owner) : null;
  const lp = useLongPress(() => eventMenu(ev, o.date), () => openEvent(ev, o.date));
  const isAnniv = ev.kind === 'anniv';
  const via = !isMine(ev) ? null : (ev.groups || []).map(groupById).filter(Boolean);
  const year = parts(date || o.date)[0];
  return (
    <button class={'ev' + (ev.busy ? ' busy' : '') + (isAnniv ? ' anniv' : '') + (ev._pending ? ' pend' : '')} style={`--c:${c.c}`} {...lp}>
      <span class="stripe" />
      <span class="tm">
        {isAnniv ? <Icon name={annivType(ev.meta && ev.meta.annivType).icon} size={20} class="" /> : ev.allDay || (date && o.date < date && o.endDate > date) ? '終日' : <>{hm(o.date < (date || o.date) ? '00:00' : ev.start)}<small>{o.endDate > (date || o.date) ? '翌日へ' : hm(ev.end)}</small></>}
      </span>
      <span class="bd">
        <div class="tt">{evTitle(ev)}{isAnniv && annivSuffix(ev, year) ? `（${annivSuffix(ev, year)}）` : ''}</div>
        <div class="mt">
          {ev.kind === 'shift' && !ev.allDay && o.endDate > o.date && <span>{timeRange(ev, date, o.date)}</span>}
          {ev.loc && <span><Icon name="pin" size={12} />{ev.loc}</span>}
          {ev.rrule && !isAnniv && <span><Icon name="repeat" size={12} /></span>}
          {via && via.length > 0 && <span><Icon name="users" size={12} />{via.map((g) => g.name + ((ev.busyGroups || []).includes(g.id) ? '（予定ありのみ）' : '')).join('・')}</span>}
          {isMine(ev) && ev.vis === 'members' && <span><Icon name="users" size={12} />{(ev.members || []).length}人</span>}
          {ev.src === 'icsub' && <span><Icon name="link" size={12} />{(ev.meta && ev.meta.subName) || '購読'}</span>}
        </div>
      </span>
      {owner && <span class="side-r"><Avatar p={owner} size="sm" /></span>}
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
