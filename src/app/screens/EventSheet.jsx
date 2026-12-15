// 予定の追加・編集・詳細（ボトムシート）
import { useMemo, useRef, useState, useEffect } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, saveEvent, saveEvents, deleteEvents, newId, myId, peopleMap, toast, updateSettings, categoryOf, groupById } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, openMenu, confirmDialog, Switch, Avatar, Seg, CHARA_OK, HScroll, DateField, TimeField } from '../ui.jsx';
import { colorVars, kindOf, NOTIFY_TIMED, NOTIFY_ALLDAY, notifyLabel, REPEATS, repeatId, ANNIV_TYPES, annivType, pal, brkLabel } from '../lib/defaults.js';
import { isMine, timeRange, dayLabel, shortDay, hm, ownerOf, nextAnniv, shiftMinutes, minutesLabel, evTitle, shiftAlias, shiftCode } from '../lib/cal.js';
import { addDays, todayLocal, toMin, fromMin, diffDays, parts, isDate } from '../../shared/dates.js';
import { rruleLabel } from '../../shared/recur.js';
import { EventWeather, MapLink } from './Weather.jsx';
import { openEventReader } from './EventReader.jsx';
import { get, post, put, del } from '../lib/api.js';
import { PartnerPreview, myEventRules, ruleNames } from './EventShare.jsx';

const pad2 = (n) => String(n).padStart(2, '0');

// ---------- 入口 ----------
export function newEvent(pre = {}, { onSaved } = {}) {
  const date = pre.date || S.ui.selected || todayLocal();
  let start = pre.start, end = pre.end;
  if (!start) {
    const now = new Date();
    const h = date === todayLocal() ? Math.min(now.getHours() + 1, 23) : 10;
    start = `${pad2(h)}:00`;
    end = `${pad2(Math.min(h + 1, 23))}:${h + 1 > 23 ? '59' : '00'}`;
  }
  const ev = {
    id: newId(), kind: pre.kind || 'event', title: '', date, endDate: date, allDay: !!pre.allDay, start, end,
    cat: pre.cat || S.settings.prefs.lastCat || 'private', loc: '', memo: '', rrule: null, exdates: [],
    vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [...(S.settings.prefs.defaultNotify || [])], meta: {}, src: 'app',
    ...pre,
  };
  // 新しい予定は、本人が選ぶまで共有しない（グループのカレンダーを表示中でも「自分だけ」から始める）
  if (ev.kind === 'anniv') Object.assign(ev, { allDay: true, cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, notify: pre.notify || [-540, 9540], meta: { annivType: 'birthday', ...(pre.meta || {}) } });
  openSheet(EventEditor, { initial: ev, isNew: true, onSaved });
}

// 予定をタップしたら、まず詳細（天気・地図・メモ）を表示する。編集は詳細の「編集」から。
export function openEvent(ev, occDate) {
  openSheet(EventDetail, { ev, occDate });
}
export function editEvent(ev, occDate) {
  const mine = isMine(ev) && ev.src !== 'icsub' && ev.src !== 'google';
  if (mine) openSheet(EventEditor, { initial: ev, isNew: false, occDate });
  else if (ev.canEdit) openSheet(EventEditor, { initial: ev, isNew: false, occDate, limited: true });
  else openSheet(EventDetail, { ev, occDate });
}

export function eventMenu(ev, occDate) {
  const mine = isMine(ev) && ev.src !== 'icsub' && ev.src !== 'google';
  const items = [
    { icon: mine || ev.canEdit ? 'pen' : 'eye', label: mine || ev.canEdit ? '編集' : '詳細を見る', onClick: () => editEvent(ev, occDate) },
    !ev.busy && { icon: 'copy', label: '複製', onClick: () => duplicate(ev, occDate) },
    mine && ev.rrule && { icon: 'x', label: 'この日だけ削除', onClick: () => deleteOne(ev, occDate) },
    mine && { icon: 'trash', label: ev.rrule ? '繰り返しをすべて削除' : '削除', danger: true, onClick: () => deleteEvents([ev.id]) },
  ];
  openMenu(evTitle(ev) + (occDate ? `・${dayLabel(occDate)}` : ''), items);
}

function duplicate(ev, occDate) {
  const d = occDate || ev.date;
  const span = diffDays(ev.date, ev.endDate || ev.date);
  const copy = {
    ...ev, id: newId(), date: d, endDate: addDays(d, span), rrule: null, exdates: [], src: 'app',
    owner: myId(), canEdit: undefined, catInfo: undefined, busy: undefined,
    vis: isMine(ev) ? ev.vis : 'private', groups: isMine(ev) ? ev.groups || [] : [], busyGroups: isMine(ev) ? ev.busyGroups || [] : [], members: isMine(ev) ? ev.members || [] : [],
    notify: ev.notify || [], meta: { ...(ev.meta || {}) },
  };
  if (!isMine(ev)) { copy.cat = S.settings.categories.some((c) => c.id === ev.cat) ? ev.cat : 'private'; }
  openSheet(EventEditor, { initial: copy, isNew: true, dup: true });
}

function deleteOne(ev, occDate) {
  saveEvent({ ...ev, exdates: [...new Set([...(ev.exdates || []), occDate])] }, { label: 'この日の予定を削除しました' });
}

// ---------- 編集 ----------
function titleSuggestions(q, kind) {
  const counts = new Map();
  for (const e of Object.values(S.events)) {
    if (!isMine(e) || e.kind !== kind || !e.title) continue;
    counts.set(e.title, (counts.get(e.title) || 0) + 1);
  }
  const list = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const qq = (q || '').trim();
  return (qq ? list.filter((t) => t !== qq && t.includes(qq)) : list).slice(0, 8);
}

function lastUsedFor(title) {
  let best = null;
  for (const e of Object.values(S.events)) {
    if (!isMine(e) || e.title !== title || e.kind !== 'event') continue;
    if (!best || (e.upd || 0) > (best.upd || 0)) best = e;
  }
  return best;
}

export function EventEditor(props) {
  const { initial, isNew, occDate, limited: limitedProp, dup } = props;
  const limited = limitedProp || (!isMine(initial) && initial.canEdit);
  const [ev, setEv] = useState(() => {
    const e = { ...initial, groups: initial.groups || [], busyGroups: initial.busyGroups || [], members: initial.members || [], notify: initial.notify || [], exdates: initial.exdates || [], meta: { ...(initial.meta || {}) } };
    if (e.kind === 'anniv') {
      e.meta.keepYear = !!e.meta.baseYear;
      if (!e.meta.baseYear && !isNew) {
        // 年なしの記念日は、今年の日付で表示する
        const [, m, d] = parts(e.date);
        const y = parts(todayLocal())[0];
        const cand = `${y}-${pad2(m)}-${pad2(d)}`;
        if (isDate(cand)) e.date = e.endDate = cand;
      }
    }
    return e;
  });
  const [more, setMore] = useState(() => !!(initial.loc || initial.memo || initial.rrule || (initial.notify || []).length || (initial.meta && (initial.meta.url || initial.meta.meet || initial.meta.check))) && initial.kind !== 'anniv');
  const [ckNew, setCkNew] = useState('');
  const [err, setErr] = useState('');
  const [titleFocus, setTitleFocus] = useState(false);
  const titleRef = useRef();
  const set = (patch) => setEv((p) => ({ ...p, ...patch }));
  const isAnniv = ev.kind === 'anniv';
  const isShift = ev.kind === 'shift';
  const people = peopleMap();
  const co = [...people.values()].filter((p) => !p.me);
  const cats = S.settings.categories;

  useEffect(() => {
    if (isNew && !dup && titleRef.current && window.matchMedia('(min-width: 700px)').matches) titleRef.current.focus();
  }, []);

  const sugg = useMemo(() => (isNew && !limited ? titleSuggestions(ev.title, ev.kind) : []), [ev.title, ev.kind]);
  const tpls = isNew && !isAnniv && !isShift ? S.settings.eventTemplates || [] : [];
  const aiChip = isNew && !limited && !dup && !isAnniv && !isShift && !!S.me && !!S.config.ai && !ev.title;

  const applyTitle = (t) => {
    const last = lastUsedFor(t);
    const patch = { title: t };
    if (last) {
      patch.cat = last.cat;
      if (!last.allDay && !ev.allDay) { patch.start = last.start; patch.end = last.end; }
      if (last.loc) patch.loc = last.loc;
    }
    set(patch);
  };
  const applyTemplate = (t) => {
    set({
      title: t.title || t.name, allDay: !!t.allDay, start: t.start || ev.start, end: t.end || ev.end, cat: t.cat || ev.cat, loc: t.loc || '',
      vis: t.vis || 'private', groups: (t.groups || []).filter((g) => groupById(g)), busyGroups: t.busyGroups || [], notify: t.notify || [],
    });
    if (t.loc || (t.notify || []).length) setMore(true);
  };

  const toggleGroup = (g) => {
    const on = ev.groups.includes(g.id);
    const groups = on ? ev.groups.filter((x) => x !== g.id) : [...ev.groups, g.id];
    let busyGroups = ev.busyGroups.filter((x) => groups.includes(x));
    if (!on && g.kind === 'work' && !isShift) busyGroups = [...busyGroups, g.id];
    set({ groups, busyGroups });
  };
  const toggleBusy = (gid) => set({ busyGroups: ev.busyGroups.includes(gid) ? ev.busyGroups.filter((x) => x !== gid) : [...ev.busyGroups, gid] });
  const toggleMember = (id) => set({ members: ev.members.includes(id) ? ev.members.filter((x) => x !== id) : [...ev.members, id] });
  const toggleNotify = (v) => set({ notify: ev.notify.includes(v) ? ev.notify.filter((x) => x !== v) : [...ev.notify, v].slice(-5) });

  const setDate = (d) => {
    if (!isDate(d)) return;
    const span = diffDays(ev.date, ev.endDate || ev.date);
    set({ date: d, endDate: addDays(d, Math.max(0, span)) });
  };
  // 終了日：開始日より前にはしない。長すぎる期間（1年超）はサーバーと同じく受け付けない
  const setEndDate = (d) => {
    if (!isDate(d)) return;
    const e = d < ev.date ? ev.date : diffDays(ev.date, d) > 366 ? addDays(ev.date, 366) : d;
    set({ endDate: e });
  };
  const showEnd = !isAnniv && (!isShift || ev.allDay);
  const canAllDay = !isAnniv && !isShift;
  const span = ev.endDate && ev.endDate > ev.date ? diffDays(ev.date, ev.endDate) : 0;
  const setStart = (t) => {
    if (!t) return;
    // 終了時刻は長さを保ったまま動かす
    let len = toMin(ev.end) - toMin(ev.start);
    if (len <= 0) len += 1440;
    const e = (toMin(t) + len) % 1440;
    set({ start: t, end: fromMin(e) });
  };

  async function save() {
    setErr('');
    const title = (ev.title || '').trim();
    if (!title) { setErr('タイトルを入力してください'); titleRef.current && titleRef.current.focus(); return; }
    const out = { ...ev, title };
    if (out.allDay) { out.start = ''; out.end = ''; if (!out.endDate || out.endDate < out.date) out.endDate = out.date; }
    else {
      if (!out.start || !out.end) { setErr('時刻を入力してください'); return; }
      if (!out.endDate || out.endDate < out.date) out.endDate = out.date;
      if (out.endDate === out.date && out.end <= out.start) out.endDate = addDays(out.date, 1);
      if (diffDays(out.date, out.endDate) > 1 && out.end > out.start) { /* 複数日の時間指定 */ }
    }
    // URL・持ち物リスト
    const meta = { ...(out.meta || {}) };
    const url = String(meta.url || '').trim();
    if (url) {
      try { const u = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url); if (!/^https?:$/.test(u.protocol)) throw 0; meta.url = u.href; } catch { setErr('URLが正しくありません'); return; }
    } else delete meta.url;
    if (!String(meta.meet || '').trim()) delete meta.meet; else meta.meet = meta.meet.trim();
    const ck = (meta.check || []).map((c) => ({ t: String(c.t || '').trim(), d: !!c.d })).filter((c) => c.t);
    if (ck.length) meta.check = ck; else delete meta.check;
    out.meta = meta;
    if (out.vis === 'groups' && !out.groups.length) out.vis = 'private';
    if (out.vis === 'members' && !out.members.length) out.vis = 'private';
    if (out.vis !== 'groups') { out.groups = []; out.busyGroups = []; }
    if (out.vis !== 'members') { out.members = []; out.detail = 'full'; }
    if (isAnniv) {
      out.cat = 'anniv';
      out.endDate = out.date;
      out.rrule = { freq: 'yearly', clamp: true };
      if (!out.meta.keepYear) { const [, m, d] = parts(out.date); out.date = out.endDate = `2000-${pad2(m)}-${pad2(d)}`; delete out.meta.baseYear; }
      else out.meta.baseYear = parts(out.date)[0];
      delete out.meta.keepYear;
    }
    // 繰り返しの予定を、開いた日だけ変更する
    if (!isNew && initial.rrule && occDate && !isAnniv) {
      const changedWhen = out.date !== initial.date || out.start !== initial.start || out.end !== initial.end || out.allDay !== initial.allDay;
      const which = await chooseScope(changedWhen);
      if (!which) return;
      if (which === 'one') {
        const master = { ...initial, exdates: [...new Set([...(initial.exdates || []), occDate])] };
        const one = { ...out, id: newId(), rrule: null, exdates: [], date: out.date === initial.date ? occDate : out.date };
        one.endDate = addDays(one.date, diffDays(out.date, out.endDate));
        closeSheet();
        saveEvents([master, one], { label: 'この日の予定を変更しました' });
        return;
      }
    }
    if (!isAnniv && !isShift) updateSettings({ prefs: { lastCat: out.cat } });
    closeSheet();
    const first = isNew && !localStorage.getItem('mc2_first_saved');
    if (first) localStorage.setItem('mc2_first_saved', '1');
    saveEvent(out, { label: first ? 'はじめての予定を登録しました' : isNew ? '予定を登録しました' : '保存しました', chara: first ? CHARA_OK : null });
    if (props.onSaved) props.onSaved(out);
  }

  const remove = async () => {
    if (initial.rrule && occDate) {
      openMenu('繰り返しの予定を削除', [
        { icon: 'x', label: 'この日だけ削除', onClick: () => { closeSheet(); deleteOne(initial, occDate); } },
        { icon: 'trash', label: 'すべて削除', danger: true, onClick: () => { closeSheet(); deleteEvents([initial.id]); } },
      ]);
      return;
    }
    closeSheet();
    deleteEvents([initial.id]);
  };

  const saveAsTemplate = () => {
    const title = (ev.title || '').trim();
    if (!title) { setErr('タイトルを入力してください'); return; }
    const t = { id: newId('t'), name: title, title, allDay: ev.allDay, start: ev.start, end: ev.end, cat: ev.cat, loc: ev.loc, vis: ev.vis, groups: ev.groups, busyGroups: ev.busyGroups, notify: ev.notify };
    updateSettings({ eventTemplates: [...(S.settings.eventTemplates || []).filter((x) => x.title !== title), t].slice(-20) });
    toast('テンプレートに保存しました');
  };

  const head = isNew && !limited && !dup && ev.kind !== 'shift'
    ? <div class="grow"><Seg value={ev.kind} onChange={(k) => {
        if (k === 'anniv') set({ kind: 'anniv', allDay: true, cat: 'anniv', notify: [-540, 9540], meta: { annivType: 'birthday' }, rrule: { freq: 'yearly', clamp: true } });
        else set({ kind: 'event', allDay: false, cat: S.settings.prefs.lastCat || 'private', notify: [...(S.settings.prefs.defaultNotify || [])], meta: {}, rrule: null });
      }} options={[{ v: 'event', l: '予定' }, { v: 'anniv', l: '記念日' }]} /></div>
    : <h2>{isNew ? (dup ? '予定を複製' : '予定を追加') : isAnniv ? '記念日' : isShift ? 'シフト' : '予定を編集'}</h2>;

  const notifyOpts = ev.allDay ? NOTIFY_ALLDAY : NOTIFY_TIMED;
  const myGroups = S.groups;

  return (
    <Sheet {...props} head={head} label="予定の編集" footer={<>
      {!isNew && isMine(initial) && <button class="btn ic-only danger" onClick={remove} aria-label="削除"><Icon name="trash" size={20} /></button>}
      {!isNew && !isShift && <button class="btn ic-only" onClick={() => { closeSheet(); setTimeout(() => duplicate(initial, occDate), 230); }} aria-label="複製"><Icon name="copy" size={20} /></button>}
      <button class="btn primary" onClick={save}><Icon name="check" size={18} />{isNew ? '登録する' : '保存する'}</button>
    </>}>
      {isAnniv && (
        <div class="chips" style="margin:2px 0 10px">
          {ANNIV_TYPES.map((t) => (
            <button class={'chip' + (ev.meta.annivType === t.id ? ' on' : '')} style={colorVars('rose')} onClick={() => set({ meta: { ...ev.meta, annivType: t.id } })}>
              <Icon name={t.icon} size={16} />{t.name}
            </button>
          ))}
        </div>
      )}
      <input ref={titleRef} class="input title" placeholder={isAnniv ? (ev.meta.annivType === 'birthday' ? '例：ゆうとの誕生日' : '例：付き合った日') : 'タイトル'} value={ev.title}
        onInput={(e) => set({ title: e.currentTarget.value })} onFocus={() => setTitleFocus(true)} onBlur={() => setTimeout(() => setTitleFocus(false), 150)}
        enterkeyhint="done" maxLength={200} disabled={limited && false} aria-label="タイトル" />
      <div style="height:1px;background:var(--line);margin:0 0 10px" />
      {(sugg.length > 0 && (titleFocus || !ev.title)) || tpls.length || aiChip ? (
        <HScroll outer="mb12" class="chips scroll">
          {aiChip && <button class="chip ai-chip" onClick={() => { closeSheet(); setTimeout(openEventReader, 230); }}><Icon name="sparkle" size={14} />写真・文章から入力</button>}
          {tpls.map((t) => <button class="chip" style={colorVars(cats.find((c) => c.id === t.cat)?.color || 'gray')} onClick={() => applyTemplate(t)}><Icon name="star" size={14} />{t.name}</button>)}
          {sugg.map((t) => <button class="chip" onClick={() => applyTitle(t)}>{t}</button>)}
        </HScroll>
      ) : null}
      {err && <div class="err">{err}</div>}

      {/* 日時（開始日〜終了日：旅行などは日付をまたいで登録できる） */}
      <div class="row" style="margin-bottom:10px">
        <label class="grow" style="min-width:0">
          <span class="sr">{showEnd ? '開始日' : '日付'}</span>
          <DateField class="input" value={ev.date} onInput={(e) => setDate(e.currentTarget.value)} aria-label={showEnd ? '開始日' : '日付'} />
        </label>
        {showEnd && (
          <>
            <span class="muted">〜</span>
            <label class="grow" style="min-width:0">
              <span class="sr">終了日</span>
              <DateField class="input" value={ev.endDate || ev.date} min={ev.date} onInput={(e) => setEndDate(e.currentTarget.value)} aria-label="終了日" />
            </label>
          </>
        )}
      </div>
      {isAnniv && (
        <label class="row" style="margin:-2px 2px 12px;font-size:.85rem;color:var(--ink2)">
          <span class="grow">生まれた年・始まった年も記録する<br /><span class="small muted">年齢や「◯周年」を表示します</span></span>
          <Switch checked={!!ev.meta.keepYear} onChange={(v) => set({ meta: { ...ev.meta, keepYear: v } })} />
        </label>
      )}
      {!isAnniv && (!ev.allDay || canAllDay) && (
        <div class="row" style="margin-bottom:10px">
          {!ev.allDay ? (
            <>
              <TimeField class="input grow" style="min-width:0" value={ev.start} step="300" onInput={(e) => setStart(e.currentTarget.value)} aria-label="開始時刻" />
              <span class="muted">〜</span>
              <TimeField class="input grow" style="min-width:0" value={ev.end} step="300" onInput={(e) => set({ end: e.currentTarget.value })} aria-label="終了時刻" />
            </>
          ) : <span class="grow small muted" style="padding-left:4px">{span > 0 ? `${span + 1}日間` : ''}</span>}
          {canAllDay && <label class="row" style="gap:8px;font-size:.88rem;font-weight:700;color:var(--ink2);flex:none">終日<Switch checked={ev.allDay} onChange={(v) => set({ allDay: v })} label="終日" /></label>}
        </div>
      )}
      {!ev.allDay && !isAnniv && ev.start && ev.end && ev.end <= ev.start && ev.endDate <= ev.date && <div class="hint" style="margin:-4px 4px 10px">翌日の {hm(ev.end)} に終わる予定として登録します</div>}
      {!ev.allDay && !isAnniv && span > 0 && ev.start && ev.end && <div class="hint" style="margin:-4px 4px 10px">{shortDay(ev.date)} {hm(ev.start)} 〜 {shortDay(ev.endDate)} {hm(ev.end)}{span === 1 && ev.end <= ev.start ? '' : `（${span + 1}日間）`}</div>}

      {/* カテゴリ */}
      {!isAnniv && !isShift && !limited && (
        <div class="field">
          <span class="lb">カテゴリ</span>
          <div class="chips">
            {cats.map((c) => (
              <button class={'chip' + (ev.cat === c.id ? ' on' : '')} style={colorVars(c.color)} onClick={() => set({ cat: c.id })}>
                <Icon name={c.icon} size={16} />{c.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 共有 */}
      {!limited && (
        <div class="field">
          <span class="lb"><Icon name="users" size={15} />だれと共有する？</span>
          <Seg block value={ev.vis} onChange={(v) => set({ vis: v })} options={[{ v: 'private', l: '自分だけ' }, { v: 'groups', l: 'グループ' }, { v: 'members', l: 'メンバー' }]} />
          {ev.vis === 'private' && isNew && groupById(S.ui.scope) && (() => {
            const sg = groupById(S.ui.scope);
            return <button type="button" class="btn sm line" style="margin-top:8px" onClick={() => set({ vis: 'groups', groups: [sg.id], busyGroups: sg.kind === 'work' && ev.kind !== 'shift' ? [sg.id] : [] })}><Icon name="users" size={15} />表示中の「{sg.name}」と共有する</button>;
          })()}
          {ev.vis === 'groups' && (
            myGroups.length ? (
              <div style="margin-top:10px">
                <div class="chips">
                  {myGroups.map((g) => {
                    const k = kindOf(g.kind);
                    return (
                      <button class={'chip' + (ev.groups.includes(g.id) ? ' on' : '')} style={colorVars(g.color || k.color)} onClick={() => toggleGroup(g)}>
                        <Icon name={k.icon} size={15} />{g.name}
                      </button>
                    );
                  })}
                </div>
                {ev.groups.length > 0 && (
                  <div class="rows" style="margin-top:8px">
                    {ev.groups.map((gid) => {
                      const g = groupById(gid);
                      if (!g) return null;
                      const busy = ev.busyGroups.includes(gid);
                      return (
                        <div class="rowi" style="min-height:44px;padding:4px 2px">
                          <span class="grow small"><b>{g.name}</b> に</span>
                          <Seg value={busy ? 'busy' : 'full'} onChange={(v) => v === 'busy' !== busy && toggleBusy(gid)} options={[{ v: 'full', l: '内容も見せる' }, { v: 'busy', l: '予定ありのみ' }]} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : <p class="hint">まだグループがありません。「共有」タブからグループを作れます。</p>
          )}
          {ev.vis === 'members' && (
            co.length ? (
              <div style="margin-top:10px">
                <div class="chips">
                  {co.map((p) => (
                    <button class={'chip' + (ev.members.includes(p.id) ? ' on' : '')} style={colorVars(p.color)} onClick={() => toggleMember(p.id)}>
                      <Avatar p={p} size="sm" />{p.name}
                    </button>
                  ))}
                </div>
                <label class="row" style="margin-top:10px;font-size:.88rem;color:var(--ink2)">
                  <span class="grow">「予定あり」だけを見せる（内容は見せない）</span>
                  <Switch checked={ev.detail === 'busy'} onChange={(v) => set({ detail: v ? 'busy' : 'full' })} />
                </label>
              </div>
            ) : <p class="hint">同じグループのメンバーがいると選べます。</p>
          )}
          {ev.kind !== 'shift' && <SharePrivacy ev={ev} set={set} />}
        </div>
      )}

      {/* 詳細 */}
      {!more && !isAnniv ? (
        <button class="btn line block" onClick={() => setMore(true)}><Icon name="plus" size={17} />場所・通知・繰り返し・メモ・持ち物</button>
      ) : (
        <>
          {!isAnniv && (
            <label class="field">
              <span class="lb"><Icon name="pin" size={15} />場所</span>
              <input class="input" value={ev.loc} onInput={(e) => { const v = e.currentTarget.value; const m = { ...(ev.meta || {}) }; if (m.geo && v !== initial.loc) delete m.geo; set({ loc: v, meta: m }); }} placeholder="場所を入力" maxLength={300} />
            </label>
          )}
          {!limited && (
            <div class="field">
              <span class="lb"><Icon name="bell" size={15} />通知</span>
              <div class="chips">
                {notifyOpts.map((o) => <button class={'chip' + (ev.notify.includes(o.v) ? ' on' : '')} onClick={() => toggleNotify(o.v)}>{o.l}</button>)}
              </div>
              {ev.notify.some((v) => !notifyOpts.some((o) => o.v === v)) && <div class="hint">ほかの通知：{ev.notify.filter((v) => !notifyOpts.some((o) => o.v === v)).map((v) => notifyLabel(v, ev.allDay)).join('・')}</div>}
              {!('Notification' in window) || Notification.permission !== 'granted' ? <div class="hint">通知を受け取るには、プロフィール → 通知 をオンにしてください。</div> : null}
            </div>
          )}
          {!isAnniv && !isShift && !limited && (
            <div class="field">
              <span class="lb"><Icon name="repeat" size={15} />繰り返し</span>
              <div class="row">
                <select class="select grow" value={repeatId(ev.rrule)} onChange={(e) => {
                  const r = REPEATS.find((x) => x.id === e.currentTarget.value);
                  set({ rrule: r && r.r ? { ...r.r, ...(ev.rrule && ev.rrule.until ? { until: ev.rrule.until } : {}) } : null });
                }}>
                  {REPEATS.map((r) => <option value={r.id}>{r.l}</option>)}
                </select>
                {ev.rrule && <DateField class="input grow" value={ev.rrule.until || ''} min={ev.date} onInput={(e) => set({ rrule: { ...ev.rrule, until: e.currentTarget.value || undefined } })} aria-label="繰り返しの終了日" />}
              </div>
              {ev.rrule && <div class="hint">{ev.rrule.until ? `${dayLabel(ev.rrule.until)}まで` : '終了日を入れないと、ずっと繰り返します'}</div>}
            </div>
          )}
          {!isAnniv && (
            <label class="field">
              <span class="lb"><Icon name="note" size={15} />メモ</span>
              <textarea class="input" value={ev.memo} onInput={(e) => set({ memo: e.currentTarget.value })} maxLength={4000} rows={3} />
            </label>
          )}
          {!isAnniv && !isShift && (
            <>
              <label class="field">
                <span class="lb"><Icon name="link" size={15} />URL</span>
                <input class="input" type="url" inputMode="url" value={(ev.meta && ev.meta.url) || ''} placeholder="例：お店や申し込みページ" maxLength={500} onInput={(e) => set({ meta: { ...(ev.meta || {}), url: e.currentTarget.value } })} />
              </label>
              <label class="field">
                <span class="lb"><Icon name="users" size={15} />集合場所・待ち合わせ</span>
                <input class="input" value={(ev.meta && ev.meta.meet) || ''} placeholder="例：18:20 渋谷駅ハチ公前" maxLength={120} onInput={(e) => set({ meta: { ...(ev.meta || {}), meet: e.currentTarget.value } })} />
              </label>
              <div class="field">
                <span class="lb"><Icon name="check" size={15} />持ち物・やることリスト</span>
                {((ev.meta && ev.meta.check) || []).map((c, i) => (
                  <div class="row ck-edit">
                    <input type="checkbox" checked={c.d} aria-label={`${c.t} を済みにする`} onChange={(e) => { const l = [...ev.meta.check]; l[i] = { ...c, d: e.currentTarget.checked }; set({ meta: { ...ev.meta, check: l } }); }} />
                    <input class="input grow" value={c.t} maxLength={80} aria-label="項目" onInput={(e) => { const l = [...ev.meta.check]; l[i] = { ...c, t: e.currentTarget.value }; set({ meta: { ...ev.meta, check: l } }); }} />
                    <button class="icon-btn sm" aria-label={`${c.t} を消す`} onClick={() => set({ meta: { ...ev.meta, check: ev.meta.check.filter((_, j) => j !== i) } })}><Icon name="x" size={16} /></button>
                  </div>
                ))}
                <div class="row">
                  <input class="input grow" value={ckNew} maxLength={80} placeholder="例：チケット、会費" aria-label="追加する項目" enterkeyhint="done"
                    onInput={(e) => setCkNew(e.currentTarget.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && ckNew.trim()) { e.preventDefault(); set({ meta: { ...(ev.meta || {}), check: [...((ev.meta && ev.meta.check) || []), { t: ckNew.trim(), d: false }].slice(0, 40) } }); setCkNew(''); } }} />
                  <button class="btn sm line" disabled={!ckNew.trim()} onClick={() => { set({ meta: { ...(ev.meta || {}), check: [...((ev.meta && ev.meta.check) || []), { t: ckNew.trim(), d: false }].slice(0, 40) } }); setCkNew(''); }}><Icon name="plus" size={15} />追加</button>
                </div>
              </div>
            </>
          )}
          {!isAnniv && !isShift && !limited && <button class="link-btn" onClick={saveAsTemplate}><Icon name="star" size={15} />この内容をテンプレートに保存</button>}
        </>
      )}
      {limited && <p class="hint" style="margin-top:12px">{ownerOf(initial)?.name}さんの予定です。共有範囲や通知は持ち主だけが変えられます。</p>}
    </Sheet>
  );
}

function chooseScope(changedWhen) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (done) return; done = true; resolve(v); };
    openMenu(changedWhen ? '繰り返しの予定の日時を変更' : '繰り返しの予定を変更', [
      { icon: 'cal', label: 'この日だけ変更', onClick: () => fin('one') },
      { icon: 'repeat', label: 'すべての予定を変更', onClick: () => fin('all') },
    ], () => fin(null));
  });
}

// ---------- 詳細（自分の予定も、共有された予定も） ----------
export function EventDetail(props) {
  const { occDate } = props;
  // 保存後（天気の地域を設定したときなど）に最新の内容を表示する
  const ev = (S.events && S.events[props.ev.id]) || props.ev;
  const owner = ownerOf(ev);
  const cat = categoryOf(ev);
  const c = ev.busy ? pal('gray') : pal(cat ? cat.color : 'gray');
  const via = (ev.groups || []).map(groupById).filter(Boolean);
  const d = occDate || ev.date;
  const anniv = ev.kind === 'anniv' ? nextAnniv(ev, todayLocal()) : null;
  const ext = ev.src === 'icsub' || ev.src === 'google';
  const mine = isMine(ev) && !ext;
  const canEdit = mine || ev.canEdit;
  const later = (fn) => { closeSheet(); setTimeout(fn, 230); };
  const remove = () => {
    if (ev.rrule && occDate) {
      openMenu('繰り返しの予定を削除', [
        { icon: 'x', label: 'この日だけ削除', onClick: () => { closeSheet(); deleteOne(ev, occDate); } },
        { icon: 'trash', label: 'すべて削除', danger: true, onClick: () => { closeSheet(); deleteEvents([ev.id]); } },
      ]);
      return;
    }
    closeSheet();
    deleteEvents([ev.id]);
  };
  const share = mine && ev.vis !== 'private' ? (ev.vis === 'groups' ? (ev.groups || []).map(groupById).filter(Boolean).map((g) => g.name).join('・') : 'メンバー') : '';
  const bulk = mine && (ev.kind === 'event' || ev.kind === 'anniv') && !(ev.meta && ev.meta.noShare) ? ruleNames() : [];
  const hidden = mine && ev.meta && ev.meta.hide && ev.meta.hide.length ? ev.meta.hide.map((k) => (k === 'loc' ? '場所' : 'メモ')).join('・') : '';
  const shareText = [ev.vis !== 'private' ? `共有：${share || '―'}` : '', bulk.length ? `まとめて共有：${bulk.join('・')}` : ''].filter(Boolean).join('／') || '自分だけ';
  return (
    <Sheet {...props} title={evTitle(ev) || '（タイトルなし）'} label="予定の詳細" footer={
      <>
        {mine && <button class="btn ic-only danger" onClick={remove} aria-label="削除"><Icon name="trash" size={20} /></button>}
        {!ev.busy && ev.kind !== 'shift' && <button class={'btn' + (mine ? ' ic-only' : '')} onClick={() => later(() => duplicate(ev, occDate))} aria-label="複製"><Icon name="copy" size={mine ? 20 : 18} />{mine ? '' : '自分の予定に複製'}</button>}
        {canEdit && <button class="btn primary" onClick={() => later(() => editEvent(ev, occDate))}><Icon name="pen" size={18} />編集</button>}
      </>
    }>
      <div class="rows">
        <div class="rowi"><span class="ibox" style={{ '--cbg': c.bg, '--cink': c.ink }}><Icon name="cal" size={20} /></span>
          <div class="grow"><div class="ttl">{dayLabel(d)}{ev.endDate && ev.endDate !== ev.date ? ` 〜 ${dayLabel(addDays(d, diffDays(ev.date, ev.endDate)))}` : ''}</div><div class="sub">{timeRange(ev, null, d)}{ev.rrule ? `・${rruleLabel(ev.rrule)}` : ''}{ev.kind === 'shift' && !ev.allDay && ev.meta && ev.meta.brk > 0 ? `・休憩${brkLabel(ev.meta.brk)}（実働 ${minutesLabel(shiftMinutes(ev))}）` : ''}</div></div></div>
        {!mine && owner && <div class="rowi"><Avatar p={owner} /><div class="grow"><div class="ttl">{owner.name}さんの予定</div>{via.length > 0 ? <div class="sub">{via.map((g) => g.name).join('・')} で共有{ev.viaRule ? '（まとめて共有）' : ''}</div> : ev.viaRule ? <div class="sub">まとめて共有</div> : null}</div></div>}
        {!mine && owner && ev.kind === 'shift' && !ev.busy && shiftCode(ev) && <ShiftNameRow ev={ev} owner={owner} />}
        {ext && <div class="rowi"><span class="ibox"><Icon name="link" size={20} /></span><div class="grow"><div class="ttl">外部カレンダーから取り込んだ予定</div><div class="sub">{(ev.meta && ev.meta.subName) || '購読カレンダー'}・ここでは編集できません</div></div></div>}
        {ev.busy && <div class="rowi"><span class="ibox"><Icon name="lock" size={20} /></span><div class="grow"><div class="sub">内容は共有されていません</div></div></div>}
        {cat && !ev.busy && <div class="rowi"><span class="ibox" style={colorVars(cat.color)}><Icon name={cat.icon || 'tag'} size={20} /></span><div class="grow">{cat.name}</div></div>}
        {anniv && <div class="rowi"><span class="ibox" style={colorVars('rose')}><Icon name={annivType(ev.meta && ev.meta.annivType).icon} size={20} /></span><div class="grow">{anniv.days === 0 ? '今日です' : `あと${anniv.days}日`}</div></div>}
        {ev.loc && <div class="rowi"><span class="ibox"><Icon name="pin" size={20} /></span><div class="grow" style="min-width:0"><div class="ttl" style="overflow-wrap:anywhere">{ev.loc}</div><div style="margin-top:6px"><MapLink q={ev.loc} /></div></div></div>}
        {!ev.busy && ev.kind !== 'anniv' && <EventWeather ev={ev} date={d} editable={mine} />}
        {ev.meta && ev.meta.meet && !ev.busy && <div class="rowi"><span class="ibox"><Icon name="users" size={20} /></span><div class="grow"><div class="sub">集合場所</div><div class="ttl" style="overflow-wrap:anywhere">{ev.meta.meet}</div></div></div>}
        {ev.meta && ev.meta.url && !ev.busy && <div class="rowi"><span class="ibox"><Icon name="link" size={20} /></span><div class="grow" style="min-width:0"><a class="ev-url" href={ev.meta.url} target="_blank" rel="noopener noreferrer">{ev.meta.url.replace(/^https?:\/\//, '').slice(0, 80)}</a></div></div>}
        {ev.memo && <div class="rowi"><span class="ibox"><Icon name="note" size={20} /></span><div class="grow" style="white-space:pre-wrap;overflow-wrap:anywhere">{ev.memo}</div></div>}
        {ev.meta && ev.meta.check && ev.meta.check.length > 0 && !ev.busy && <CheckList ev={ev} canEdit={canEdit} />}
        {mine && <div class="rowi"><span class="ibox"><Icon name={shareText === '自分だけ' ? 'lock' : 'users'} size={20} /></span><div class="grow"><div class="sub">{shareText}{hidden && shareText !== '自分だけ' ? `（${hidden}は見せない）` : ''}{(ev.notify || []).length ? `・通知 ${(ev.notify || []).map((n) => notifyLabel(n, ev.allDay)).join('、')}` : ''}</div></div></div>}
      </div>
      {S.me && !ev.busy && !ext && ev.kind !== 'shift' && ev.vis && ev.vis !== 'private' && !String(ev.id).startsWith('local') && <Social ev={ev} />}
    </Sheet>
  );
}

// ---------- 共有されたシフトの呼び方（自分の画面だけ。相手のシフトは変えない） ----------
function ShiftNameRow({ ev, owner }) {
  const code = shiftCode(ev);
  const cur = shiftAlias(ev);
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState('');
  const save = (name) => {
    const n = String(name || '').trim().slice(0, 20);
    const all = { ...(S.settings.shiftNames || {}) };
    const m = { ...(all[ev.owner] || {}) };
    if (n && n !== ev.title) m[code] = n; else delete m[code];
    if (Object.keys(m).length) all[ev.owner] = m; else delete all[ev.owner];
    updateSettings({ shiftNames: all });
    setEdit(false);
    toast(n && n !== ev.title ? `${owner.name}さんの「${code}」を「${n}」と表示します` : `${owner.name}さんと同じ呼び方に戻しました`);
  };
  return (
    <div class="rowi" style="align-items:flex-start">
      <span class="ibox"><Icon name="tag" size={20} /></span>
      <div class="grow" style="min-width:0">
        <div class="sub">自分の画面での呼び方（記号「{code}」）</div>
        {edit ? (
          <div class="row" style="margin-top:6px">
            <input class="input grow" value={v} maxLength={20} placeholder={ev.title} aria-label="自分の画面での呼び方" onInput={(e) => setV(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) save(v); }} />
            <button class="btn sm primary" onClick={() => save(v)}>保存</button>
          </div>
        ) : (
          <div class="ttl">{cur || ev.title}<button class="link-btn" style="margin-left:10px" onClick={() => { setV(cur || ev.title); setEdit(true); }}>変更</button></div>
        )}
        <p class="hint" style="margin:4px 0 0">{owner.name}さんの画面では「{ev.title}」と表示されます。ここで変えても、{owner.name}さんのシフトは変わりません。</p>
        {cur && !edit && <button class="link-btn" style="margin-top:4px" onClick={() => save('')}>{owner.name}さんと同じ呼び方に戻す</button>}
      </div>
    </div>
  );
}

// ---------- 持ち物・やることリスト（詳細からチェックできる） ----------
function CheckList({ ev, canEdit }) {
  const list = ev.meta.check;
  const done = list.filter((c) => c.d).length;
  const toggle = (i) => {
    if (!canEdit) return;
    const l = list.map((c, j) => (j === i ? { ...c, d: !c.d } : c));
    saveEvent({ ...ev, meta: { ...ev.meta, check: l } }, { label: l[i].d ? `「${l[i].t}」を済みにしました` : `「${l[i].t}」を未完了に戻しました`, undo: false, quiet: true });
  };
  return (
    <div class="rowi" style="align-items:flex-start">
      <span class="ibox"><Icon name="check" size={20} /></span>
      <div class="grow">
        <div class="sub" style="margin-bottom:4px">持ち物・やること（{done}/{list.length}）</div>
        {list.map((c, i) => (
          <label class={'ck-row' + (c.d ? ' done' : '')}>
            <input type="checkbox" checked={c.d} disabled={!canEdit} onChange={() => toggle(i)} />
            <span>{c.t}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

// ---------- 出欠・コメント（共有した予定） ----------
const RSVP = [{ v: 'yes', l: '参加', mark: '○' }, { v: 'maybe', l: '未定', mark: '△' }, { v: 'no', l: '不参加', mark: '×' }];
function Social({ ev }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rq] = useState(() => ({ p: Promise.resolve(), seq: 0 }));
  useEffect(() => {
    let alive = true;
    get(`/api/events/${ev.id}/social`).then((r) => alive && setD(r)).catch((e) => alive && setErr(e.status === 0 ? 'オフラインのため、出欠とコメントを読み込めません' : e.status === 404 ? '' : e.message));
    return () => { alive = false; };
  }, [ev.id]);
  if (err) return <p class="hint" style="margin:12px 4px 0">{err}</p>;
  if (!d) return null;
  // 出欠：押した瞬間に表示を変え、通信は1つずつ順番に送る（続けて押しても最後の選択が残る）
  const rsvp = (v) => {
    const st = d.mine === v ? null : v;
    setD({ ...d, mine: st });
    const n = ++rq.seq;
    rq.p = rq.p.then(async () => {
      try { const r = await put(`/api/events/${ev.id}/rsvp`, { status: st }); if (n === rq.seq) setD(r); } catch (e) { toast(e.message, { error: true }); }
    });
  };
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { setD(await post(`/api/events/${ev.id}/comments`, { text: text.trim() })); setText(''); } catch (e) { toast(e.message, { error: true }); } finally { setBusy(false); }
  };
  const remove = async (c) => { if (await confirmDialog({ title: 'コメントを削除しますか？', ok: '削除', danger: true })) { try { setD(await del(`/api/events/${ev.id}/comments/${c.id}`)); } catch (e) { toast(e.message, { error: true }); } } };
  const count = (v) => d.rsvp.filter((r) => r.status === v);
  return (
    <div class="social">
      <div class="set-h">出欠</div>
      <div class="po-ans" role="group" aria-label="出欠">
        {RSVP.map((r) => <button class={'po-a ' + r.v + (d.mine === r.v ? ' on' : '')} aria-pressed={d.mine === r.v} onClick={() => rsvp(r.v)}><span class="mk">{r.mark}</span>{r.l}</button>)}
      </div>
      {d.rsvp.length > 0 && (
        <div class="small" style="margin:8px 2px 0;color:var(--ink2);line-height:1.7">
          {RSVP.map((r) => count(r.v).length ? <div><b>{r.mark} {r.l} {count(r.v).length}</b>：{count(r.v).map((x) => x.user.name).join('、')}</div> : null)}
        </div>
      )}
      <div class="set-h" style="margin-top:16px">コメント{d.comments.length ? `（${d.comments.length}）` : ''}</div>
      {d.comments.map((c) => (
        <div class="cm">
          <Avatar p={c.user} size="sm" />
          <div class="grow"><div class="cm-h"><b>{c.user.name}</b><span class="muted">{cmTime(c.at)}</span>{c.canDelete && <button class="link-btn" style="margin-left:auto" onClick={() => remove(c)}>削除</button>}</div><div class="cm-t">{c.text}</div></div>
        </div>
      ))}
      <div class="row" style="margin-top:8px">
        <input class="input grow" value={text} maxLength={500} placeholder="コメントを書く" aria-label="コメント" onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) send(); }} />
        <button class="btn sm primary" onClick={send} disabled={busy || !text.trim()}>送信</button>
      </div>
      <p class="hint" style="margin:8px 2px 0">出欠とコメントは、この予定を共有しているメンバーに表示されます。</p>
    </div>
  );
}
const cmTime = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

// ---------- 共有の細かい設定：まとめて共有に含めるか・メモや場所を見せるか・相手の画面での見え方 ----------
function SharePrivacy({ ev, set }) {
  const meta = ev.meta || {};
  const rules = myEventRules();
  const inRules = rules.length > 0 && !meta.noShare;
  const fullRule = inRules && rules.some((r) => r.level === 'full');
  const perFull = (ev.vis === 'groups' && ev.groups.some((g) => !ev.busyGroups.includes(g))) || (ev.vis === 'members' && ev.members.length && ev.detail !== 'busy');
  const perBusy = (ev.vis === 'groups' && ev.busyGroups.length > 0) || (ev.vis === 'members' && ev.members.length && ev.detail === 'busy');
  const shown = perFull || (fullRule && ev.detail !== 'busy');
  const anyShare = shown || perBusy || inRules;
  const hide = meta.hide || [];
  const setMeta = (p) => { const m = { ...meta, ...p }; for (const k of Object.keys(p)) if (p[k] === undefined || p[k] === false) delete m[k]; set({ meta: m }); };
  const toggleHide = (k, show) => { const h = show ? hide.filter((x) => x !== k) : [...new Set([...hide, k])]; setMeta({ hide: h.length ? h : undefined }); };
  if (!anyShare && !rules.length) return null;
  return (
    <div class="share-privacy">
      {rules.length > 0 && (
        <label class="rowi" style="min-height:44px;border:0;padding:8px 2px 0">
          <span class="grow"><div class="small"><b>まとめて共有に含める</b></div><div class="sub">{meta.noShare ? 'この予定は、まとめて共有に含めていません' : `${rules.map((r) => { const n = ruleNames([r])[0]; return n ? `${n}（${r.level === 'full' ? '内容まで' : '予定の有無だけ'}）` : ''; }).filter(Boolean).join('・')}に共有中${ev.vis === 'private' ? '。「自分だけ」でも、この相手には見えます' : ''}`}</div></span>
          <Switch checked={!meta.noShare} onChange={(v) => setMeta({ noShare: v ? undefined : true })} label="まとめて共有に含める" />
        </label>
      )}
      {shown && ev.loc && (
        <label class="rowi" style="min-height:44px;border:0;padding:4px 2px 0"><span class="grow small">場所を見せる</span><Switch checked={!hide.includes('loc')} onChange={(v) => toggleHide('loc', v)} label="場所を見せる" /></label>
      )}
      {shown && ev.memo && (
        <label class="rowi" style="min-height:44px;border:0;padding:4px 2px 0"><span class="grow small">メモを見せる</span><Switch checked={!hide.includes('memo')} onChange={(v) => toggleHide('memo', v)} label="メモを見せる" /></label>
      )}
      {anyShare && <PartnerPreview ev={ev} level={shown ? 'full' : 'busy'} />}
      {anyShare && shown && perBusy && <p class="hint" style="margin:6px 2px 0">「予定ありのみ」にした相手には、予定名や場所は見えません。</p>}
    </div>
  );
}
