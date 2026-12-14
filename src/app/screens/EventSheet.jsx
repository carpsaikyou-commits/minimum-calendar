// 予定の追加・編集・詳細（ボトムシート）
import { useMemo, useRef, useState, useEffect } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, saveEvent, saveEvents, deleteEvents, newId, myId, peopleMap, toast, updateSettings, categoryOf, groupById } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, openMenu, confirmDialog, Switch, Avatar, Seg, CHARA_OK, HScroll } from '../ui.jsx';
import { colorVars, kindOf, NOTIFY_TIMED, NOTIFY_ALLDAY, notifyLabel, REPEATS, repeatId, ANNIV_TYPES, annivType, pal } from '../lib/defaults.js';
import { isMine, timeRange, dayLabel, hm, ownerOf, nextAnniv } from '../lib/cal.js';
import { addDays, todayLocal, toMin, fromMin, diffDays, parts, isDate } from '../../shared/dates.js';
import { rruleLabel } from '../../shared/recur.js';
import { EventWeather, MapLink } from './Weather.jsx';
import { openEventReader } from './EventReader.jsx';

const pad2 = (n) => String(n).padStart(2, '0');

// ---------- 入口 ----------
export function newEvent(pre = {}) {
  const date = pre.date || S.ui.selected || todayLocal();
  let start = pre.start, end = pre.end;
  if (!start) {
    const now = new Date();
    const h = date === todayLocal() ? Math.min(now.getHours() + 1, 23) : 10;
    start = `${pad2(h)}:00`;
    end = `${pad2(Math.min(h + 1, 23))}:${h + 1 > 23 ? '59' : '00'}`;
  }
  const scopeGroup = groupById(S.ui.scope);
  const ev = {
    id: newId(), kind: pre.kind || 'event', title: '', date, endDate: date, allDay: !!pre.allDay, start, end,
    cat: pre.cat || S.settings.prefs.lastCat || 'private', loc: '', memo: '', rrule: null, exdates: [],
    vis: 'private', groups: [], busyGroups: [], members: [], detail: 'full', notify: [...(S.settings.prefs.defaultNotify || [])], meta: {}, src: 'app',
    ...pre,
  };
  if (!pre.vis && scopeGroup) {
    ev.vis = 'groups';
    ev.groups = [scopeGroup.id];
    ev.busyGroups = scopeGroup.kind === 'work' && ev.kind !== 'shift' ? [scopeGroup.id] : [];
  }
  if (ev.kind === 'anniv') Object.assign(ev, { allDay: true, cat: 'anniv', rrule: { freq: 'yearly', clamp: true }, notify: pre.notify || [-540, 9540], meta: { annivType: 'birthday', ...(pre.meta || {}) } });
  openSheet(EventEditor, { initial: ev, isNew: true });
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
  openMenu(ev.title + (occDate ? `・${dayLabel(occDate)}` : ''), items);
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
  const [more, setMore] = useState(() => !!(initial.loc || initial.memo || initial.rrule || (initial.notify || []).length) && initial.kind !== 'anniv');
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

      {/* 日時 */}
      <div class="row" style="margin-bottom:10px">
        <label class="grow">
          <span class="sr">日付</span>
          <input type="date" class="input" value={ev.date} onInput={(e) => setDate(e.currentTarget.value)} />
        </label>
        {!isAnniv && !isShift && (
          <label class="row" style="gap:8px;font-size:.88rem;font-weight:700;color:var(--ink2)">終日<Switch checked={ev.allDay} onChange={(v) => set({ allDay: v })} label="終日" /></label>
        )}
      </div>
      {isAnniv && (
        <label class="row" style="margin:-2px 2px 12px;font-size:.85rem;color:var(--ink2)">
          <span class="grow">生まれた年・始まった年も記録する<br /><span class="small muted">年齢や「◯周年」を表示します</span></span>
          <Switch checked={!!ev.meta.keepYear} onChange={(v) => set({ meta: { ...ev.meta, keepYear: v } })} />
        </label>
      )}
      {!ev.allDay && !isAnniv && (
        <div class="row" style="margin-bottom:10px">
          <input type="time" class="input grow" value={ev.start} step="300" onInput={(e) => setStart(e.currentTarget.value)} aria-label="開始時刻" />
          <span class="muted">〜</span>
          <input type="time" class="input grow" value={ev.end} step="300" onInput={(e) => set({ end: e.currentTarget.value })} aria-label="終了時刻" />
        </div>
      )}
      {!ev.allDay && ev.start && ev.end && ev.end <= ev.start && ev.endDate <= ev.date && <div class="hint" style="margin:-4px 4px 10px">翌日の {hm(ev.end)} に終わる予定として登録します</div>}
      {ev.allDay && !isAnniv && (
        <label class="row" style="margin-bottom:10px">
          <span class="small muted" style="flex:none;padding-left:4px">終了日</span>
          <input type="date" class="input grow" value={ev.endDate} min={ev.date} onInput={(e) => isDate(e.currentTarget.value) && set({ endDate: e.currentTarget.value < ev.date ? ev.date : e.currentTarget.value })} />
        </label>
      )}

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
        </div>
      )}

      {/* 詳細 */}
      {!more && !isAnniv ? (
        <button class="btn line block" onClick={() => setMore(true)}><Icon name="plus" size={17} />場所・通知・繰り返し・メモ</button>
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
                {ev.rrule && <input type="date" class="input grow" value={ev.rrule.until || ''} min={ev.date} onInput={(e) => set({ rrule: { ...ev.rrule, until: e.currentTarget.value || undefined } })} aria-label="繰り返しの終了日" />}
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
  return (
    <Sheet {...props} title={ev.busy ? '予定あり' : ev.title || '（タイトルなし）'} label="予定の詳細" footer={
      <>
        {mine && <button class="btn ic-only danger" onClick={remove} aria-label="削除"><Icon name="trash" size={20} /></button>}
        {!ev.busy && ev.kind !== 'shift' && <button class={'btn' + (mine ? ' ic-only' : '')} onClick={() => later(() => duplicate(ev, occDate))} aria-label="複製"><Icon name="copy" size={mine ? 20 : 18} />{mine ? '' : '自分の予定に複製'}</button>}
        {canEdit && <button class="btn primary" onClick={() => later(() => editEvent(ev, occDate))}><Icon name="pen" size={18} />編集</button>}
      </>
    }>
      <div class="rows">
        <div class="rowi"><span class="ibox" style={{ '--cbg': c.bg, '--cink': c.ink }}><Icon name="cal" size={20} /></span>
          <div class="grow"><div class="ttl">{dayLabel(d)}{ev.endDate && ev.endDate !== ev.date ? ` 〜 ${dayLabel(addDays(d, diffDays(ev.date, ev.endDate)))}` : ''}</div><div class="sub">{timeRange(ev, d)}{ev.rrule ? `・${rruleLabel(ev.rrule)}` : ''}</div></div></div>
        {!mine && owner && <div class="rowi"><Avatar p={owner} /><div class="grow"><div class="ttl">{owner.name}さんの予定</div>{via.length > 0 && <div class="sub">{via.map((g) => g.name).join('・')} で共有</div>}</div></div>}
        {ext && <div class="rowi"><span class="ibox"><Icon name="link" size={20} /></span><div class="grow"><div class="ttl">外部カレンダーから取り込んだ予定</div><div class="sub">{(ev.meta && ev.meta.subName) || '購読カレンダー'}・ここでは編集できません</div></div></div>}
        {ev.busy && <div class="rowi"><span class="ibox"><Icon name="lock" size={20} /></span><div class="grow"><div class="sub">内容は共有されていません</div></div></div>}
        {cat && !ev.busy && <div class="rowi"><span class="ibox" style={colorVars(cat.color)}><Icon name={cat.icon || 'tag'} size={20} /></span><div class="grow">{cat.name}</div></div>}
        {anniv && <div class="rowi"><span class="ibox" style={colorVars('rose')}><Icon name={annivType(ev.meta && ev.meta.annivType).icon} size={20} /></span><div class="grow">{anniv.days === 0 ? '今日です' : `あと${anniv.days}日`}</div></div>}
        {ev.loc && <div class="rowi"><span class="ibox"><Icon name="pin" size={20} /></span><div class="grow" style="min-width:0"><div class="ttl" style="overflow-wrap:anywhere">{ev.loc}</div><div style="margin-top:6px"><MapLink q={ev.loc} /></div></div></div>}
        {!ev.busy && ev.kind !== 'anniv' && <EventWeather ev={ev} date={d} editable={mine} />}
        {ev.memo && <div class="rowi"><span class="ibox"><Icon name="note" size={20} /></span><div class="grow" style="white-space:pre-wrap;overflow-wrap:anywhere">{ev.memo}</div></div>}
        {mine && <div class="rowi"><span class="ibox"><Icon name={ev.vis === 'private' ? 'lock' : 'users'} size={20} /></span><div class="grow"><div class="sub">{ev.vis === 'private' ? '自分だけ' : `共有：${share || '―'}`}{(ev.notify || []).length ? `・通知 ${(ev.notify || []).map((n) => notifyLabel(n, ev.allDay)).join('、')}` : ''}</div></div></div>}
      </div>
    </Sheet>
  );
}
