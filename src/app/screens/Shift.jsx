// シフト：AI読み取りの入口・ワンタップ入力・テンプレート・月の集計
import { useMemo, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, setUi, updateSettings, saveEvents, newId, groupById, toast } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, Seg, Switch, confirmDialog, HScroll } from '../ui.jsx';
import { colorVars, COLOR_KEYS, pal, kindOf, NOTIFY_TIMED, NOTIFY_ALLDAY } from '../lib/defaults.js';
import { monthWeeks, myShiftsMap, myShiftOn, shiftMinutes, dayTone, hm, shortDay, isMine } from '../lib/cal.js';
import { addDays, todayLocal, parts, ymd, addMonths, WD } from '../../shared/dates.js';
import { applyTemplate, removeShifts, shiftEvent } from './shiftOps.js';
import { openReader } from './ShiftReader.jsx';
import { openRoster } from './Share.jsx';
import { openShiftShare } from './ShiftShare.jsx';
import { myRules, targetInfo } from '../lib/shiftShare.js';

export function ShiftScreen() {
  const [cur, setCur] = useState(() => S.ui.cursor.slice(0, 7) + '-01');
  const [mode, setMode] = useState('one'); // one: 1日ずつ / many: まとめて
  const [sel, setSel] = useState(() => todayLocal());
  const [picked, setPicked] = useState([]);
  const [y, m] = parts(cur);
  const ws = S.settings.prefs.weekStart || 0;
  const weeks = monthWeeks(y, m - 1, ws);
  const first = ymd(y, m - 1, 1);
  const last = addDays(ymd(...addMonths(y, m - 1, 1), 1), -1);
  const shifts = myShiftsMap(first, last);
  const tpls = S.settings.templates || [];
  const today = todayLocal();
  const go = (n) => { const [ny, nm] = addMonths(y, m - 1, n); setCur(ymd(ny, nm, 1)); setPicked([]); };

  const stats = useMemo(() => {
    let work = 0, off = 0, min = 0;
    for (const ev of shifts.values()) {
      if (ev.meta && ev.meta.isOff) off++;
      else { work++; min += shiftMinutes(ev); }
    }
    return { work, off, min };
  }, [S.rev, cur]);

  const tapDay = (d) => {
    if (mode === 'many') setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort()));
    else setSel(d);
  };
  const useTpl = (t) => {
    if (mode === 'many') {
      if (!picked.length) { toast('先に日付を選んでください'); return; }
      applyTemplate(t, picked);
      setPicked([]);
    } else {
      applyTemplate(t, [sel]);
      const next = addDays(sel, 1);
      setSel(next);
      if (next.slice(0, 7) !== cur.slice(0, 7)) setCur(next.slice(0, 7) + '-01');
      // 次の日がパネルに隠れないように
      setTimeout(() => { const el = document.querySelector('.sday.sel'); if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 60);
    }
  };
  const erase = () => {
    const ds = mode === 'many' ? picked : [sel];
    if (!ds.some((d) => myShiftOn(d))) { toast('消すシフトがありません'); return; }
    removeShifts(ds);
    if (mode === 'many') setPicked([]);
  };
  const workGroups = S.groups.filter((g) => g.kind === 'work');

  return (
    <div style="max-width:760px;margin:0 auto">
      <div class="page-head">
        <h1 class="page-title">シフト</h1>
        <button class="btn sm line share-btn" onClick={() => openShiftShare({ month: cur })} aria-label="シフトの共有設定"><Icon name="users" size={17} />共有{myRules().length > 0 && <span class="cnt num">{myRules().length}</span>}</button>
      </div>
      <SharingNow onOpen={() => openShiftShare({ month: cur })} />
      <button class="card pinky ai-card" onClick={openReader}>
        <span class="ibox"><Icon name="sparkle" size={24} /></span>
        <span class="grow" style="flex:1;min-width:0"><div class="t">シフト表を読み取る</div><div class="s">写真・スクショ・PDFからまとめて登録</div></span>
        <Icon name="right" size={20} class="muted" />
      </button>

      <div class="card shift-card">
        <div class="cal-head" style="margin-top:-4px">
          <button class="icon-btn" onClick={() => go(-1)} aria-label="前の月"><Icon name="left" /></button>
          <div class="ym num">{y}年<span>{m}月</span></div>
          <button class="icon-btn" onClick={() => go(1)} aria-label="次の月"><Icon name="right" /></button>
          <div class="grow" />
          <Seg value={mode} onChange={(v) => { setMode(v); setPicked([]); }} options={[{ v: 'one', l: '1日ずつ' }, { v: 'many', l: 'まとめて' }]} />
        </div>
        <div class="shift-grid">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => { const w = (i + ws) % 7; return <div class="w" style={w === 0 ? 'color:var(--sun)' : w === 6 ? 'color:var(--sat)' : ''}>{WD[w]}</div>; })}
          {weeks.flat().map((d) => {
            const [, mm, dd] = parts(d);
            const ev = shifts.get(d);
            const out = mm !== m;
            const cls = `sday ${dayTone(d)}${out ? ' out' : ''}${d === today ? ' today' : ''}${mode === 'one' && d === sel ? ' sel' : ''}${mode === 'many' && picked.includes(d) ? ' multi' : ''}`;
            return (
              <button class={cls} onClick={() => tapDay(d)} aria-label={`${shortDay(d)} ${ev ? ev.title : 'シフトなし'}`} disabled={out}>
                <span class="n">{dd}</span>
                {ev && <span class={'sc' + (ev.meta && ev.meta.isOff ? ' off' : '')} style={colorVars(ev.meta && ev.meta.color || 'blue')}>{(ev.meta && ev.meta.short) || ev.title.slice(0, 1)}</span>}
              </button>
            );
          })}
        </div>
        <div class="stats" style="margin-top:14px">
          <div class="stat"><div class="l">出勤</div><div class="v">{stats.work}<small>日</small></div></div>
          <div class="stat"><div class="l">休み</div><div class="v">{stats.off}<small>日</small></div></div>
          <div class="stat"><div class="l">勤務時間</div><div class="v">{Math.round(stats.min / 6) / 10}<small>時間</small></div></div>
        </div>
      </div>
      <div class="palette">
        <div class="pl-h">
          <span class="grow">{mode === 'one' ? <>{shortDay(sel)} に登録{shifts.get(sel) ? `（いまは${shifts.get(sel).title}）` : ''}</> : picked.length ? `${picked.length}日を選択中 → テンプレートをタップ` : '日付をタップして選んでください'}</span>
          {mode === 'many' && picked.length > 0
            ? <button class="btn xs line" onClick={() => setPicked([])}>選択を解除</button>
            : <button class="btn xs line" onClick={() => openSheet(TemplateEditor, {})}><Icon name="plus" size={13} />追加</button>}
        </div>
        <HScroll class="chips">
          {tpls.map((t) => (
            <button class={'tchip' + (t.isOff ? ' off' : '')} style={colorVars(t.color)} onClick={() => useTpl(t)}>
              <span class="s">{t.short || t.name.slice(0, 1)}</span>
              <span>{t.name}<br /><small>{t.allDay ? '終日' : `${hm(t.start)}〜${t.end <= t.start ? '翌' : ''}${hm(t.end)}`}</small></span>
            </button>
          ))}
          <button class="tchip" onClick={erase}><span class="s" style="background:var(--panel);color:var(--ink2)"><Icon name="eraser" size={15} /></span>消す</button>
        </HScroll>
      </div>

      <div class="sec"><h2>テンプレート</h2><button class="btn xs line" onClick={() => openSheet(TemplateEditor, {})}><Icon name="plus" size={13} />追加</button></div>
      <div class="card" style="padding:4px 14px">
        <div class="rows">
          {tpls.map((t) => {
            const gs = (t.share && t.share.vis === 'groups' ? t.share.groups : []).map(groupById).filter(Boolean);
            return (
              <button class="rowi tpl-row" onClick={() => openSheet(TemplateEditor, { tpl: t })}>
                <span class={'sw' + (t.isOff ? ' off' : '')} style={colorVars(t.color)}>{t.short || t.name.slice(0, 1)}</span>
                <span class="grow">
                  <div class="ttl">{t.name}</div>
                  <div class="sub">{t.allDay ? '終日' : `${hm(t.start)}〜${t.end <= t.start ? '翌' : ''}${hm(t.end)}`}{t.isOff ? '・休み扱い' : ''}{gs.length ? `・${gs.map((g) => g.name).join('・')}に共有` : ''}</div>
                </span>
                <Icon name="right" size={18} class="muted" />
              </button>
            );
          })}
          {!tpls.length && <div class="empty">テンプレートがありません</div>}
        </div>
      </div>

      {workGroups.length > 0 && (
        <>
          <div class="sec"><h2>職場のシフト表</h2></div>
          <div class="card" style="padding:4px 14px">
            {workGroups.map((g) => (
              <button class="rowi" onClick={() => openRoster(g, cur)}>
                <span class="ibox" style={colorVars(g.color || 'blue')}><Icon name="table" size={20} /></span>
                <span class="grow"><div class="ttl">{g.name}</div><div class="sub">メンバー{g.members.length}人のシフトを一覧で見る</div></span>
                <Icon name="right" size={18} class="muted" />
              </button>
            ))}
          </div>
        </>
      )}
      <p class="hint" style="margin:14px 6px 0">カレンダー画面でも、日付を選んでテンプレートをタップするとすぐに登録できます。</p>
    </div>
  );
}

// 誰にシフトを共有しているか（すぐ確認できる1行）
function SharingNow({ onOpen }) {
  const rules = myRules();
  if (!S.me) return null;
  if (!rules.length) return <button class="sharing-now off" onClick={onOpen}><Icon name="lock" size={14} />シフトは自分だけが見られます<span class="go">共有する<Icon name="right" size={14} /></span></button>;
  const names = rules.map(targetInfo).filter(Boolean).map((x) => x.name);
  const auto = rules.some((r) => r.auto);
  return (
    <button class="sharing-now" onClick={onOpen}>
      <Icon name="users" size={14} /><span class="t">{names.join('・')}に共有中{auto ? '（今後も自動）' : ''}</span><Icon name="right" size={14} />
    </button>
  );
}

// ---------- テンプレートの編集 ----------
export function TemplateEditor(props) {
  const orig = props.tpl;
  const [t, setT] = useState(() => orig ? { ...orig, share: { vis: 'private', groups: [], busyGroups: [], ...(orig.share || {}) } } : {
    id: newId('t'), name: '', short: '', allDay: false, isOff: false, start: '09:00', end: '18:00', color: COLOR_KEYS[Math.floor(Math.random() * 6)], loc: '', notify: [], share: { vis: 'private', groups: [], busyGroups: [] },
  });
  const [err, setErr] = useState('');
  const set = (p) => setT((x) => ({ ...x, ...p }));
  const setShare = (p) => setT((x) => ({ ...x, share: { ...x.share, ...p } }));
  const toggleGroup = (g) => {
    const on = t.share.groups.includes(g.id);
    setShare({ groups: on ? t.share.groups.filter((x) => x !== g.id) : [...t.share.groups, g.id], busyGroups: t.share.busyGroups.filter((x) => x !== g.id) });
  };

  const save = async () => {
    const name = t.name.trim();
    if (!name) { setErr('名前を入力してください'); return; }
    if (!t.allDay && (!t.start || !t.end)) { setErr('時間を入力してください'); return; }
    const nt = { ...t, name, short: (t.short || name).trim().slice(0, 2) };
    if (nt.share.vis === 'groups' && !nt.share.groups.length) nt.share.vis = 'private';
    const list = [...(S.settings.templates || [])];
    const i = list.findIndex((x) => x.id === nt.id);
    if (i >= 0) list[i] = nt; else list.push(nt);
    updateSettings({ templates: list });
    closeSheet();
    // 今日以降の、このテンプレートのシフトにも反映
    if (orig) {
      const today = todayLocal();
      const affected = Object.values(S.events).filter((e) => e.kind === 'shift' && isMine(e) && e.meta && e.meta.tpl === nt.id && e.date >= today);
      const changed = ['name', 'start', 'end', 'allDay', 'isOff', 'color', 'short', 'loc'].some((k) => orig[k] !== nt[k]) || JSON.stringify(orig.share) !== JSON.stringify(nt.share) || JSON.stringify(orig.notify) !== JSON.stringify(nt.notify);
      if (affected.length && changed) {
        const ok = await confirmDialog({ title: '登録済みのシフトにも反映しますか？', message: `今日以降の「${orig.name}」${affected.length}件を、新しい内容に変更します。`, ok: '反映する', cancel: '今後だけ' });
        if (ok) saveEvents(affected.map((e) => shiftEvent(nt, e.date, e)), { label: `${affected.length}件のシフトを更新しました` });
        return;
      }
    }
    toast('テンプレートを保存しました');
  };
  const remove = async () => {
    const ok = await confirmDialog({ title: 'テンプレートを削除', message: `「${orig.name}」を削除します。登録済みのシフトはそのまま残ります。`, ok: '削除', danger: true });
    if (!ok) return;
    updateSettings({ templates: S.settings.templates.filter((x) => x.id !== orig.id) });
    closeSheet();
    toast('テンプレートを削除しました');
  };
  const nopts = t.allDay ? NOTIFY_ALLDAY : NOTIFY_TIMED;

  return (
    <Sheet {...props} title={orig ? 'テンプレートを編集' : 'テンプレートを追加'} footer={<>
      {orig && <button class="btn ic-only danger" onClick={remove} aria-label="削除"><Icon name="trash" size={20} /></button>}
      <button class="btn primary" onClick={save}><Icon name="check" size={18} />保存する</button>
    </>}>
      <div class="row" style="align-items:flex-end;margin-bottom:4px">
        <label class="field grow"><span class="lb">名前</span><input class="input" value={t.name} placeholder="例：早番" maxLength={20} onInput={(e) => set({ name: e.currentTarget.value })} /></label>
        <label class="field" style="width:96px"><span class="lb">略称</span><input class="input" value={t.short} placeholder={t.name.slice(0, 1) || '早'} maxLength={2} onInput={(e) => set({ short: e.currentTarget.value })} /></label>
      </div>
      {err && <div class="err">{err}</div>}
      <div class="rows" style="margin-bottom:10px">
        <label class="rowi"><span class="grow"><div class="ttl">終日</div></span><Switch checked={t.allDay} onChange={(v) => set({ allDay: v })} /></label>
        <label class="rowi"><span class="grow"><div class="ttl">休みとして扱う</div><div class="sub">「みんなの空き日」で、この日は空いていると判断します</div></span><Switch checked={t.isOff} onChange={(v) => set({ isOff: v, allDay: v ? true : t.allDay })} /></label>
      </div>
      {!t.allDay && (
        <div class="row" style="margin-bottom:6px">
          <input type="time" class="input grow" value={t.start} onInput={(e) => set({ start: e.currentTarget.value })} aria-label="開始" />
          <span class="muted">〜</span>
          <input type="time" class="input grow" value={t.end} onInput={(e) => set({ end: e.currentTarget.value })} aria-label="終了" />
        </div>
      )}
      {!t.allDay && t.end && t.start && t.end <= t.start && <div class="hint" style="margin:0 4px 10px">翌日の {hm(t.end)} までの勤務（夜勤）として登録します</div>}
      <div class="field" style="margin-top:12px"><span class="lb">色</span>
        <div class="color-pick">{COLOR_KEYS.map((k) => <button class={t.color === k ? 'on' : ''} style={{ '--c': pal(k).c }} onClick={() => set({ color: k })} aria-label={pal(k).name} />)}</div>
      </div>
      <label class="field"><span class="lb"><Icon name="pin" size={15} />場所</span><input class="input" value={t.loc} placeholder="例：駅前店" onInput={(e) => set({ loc: e.currentTarget.value })} /></label>
      <div class="field"><span class="lb"><Icon name="bell" size={15} />通知</span>
        <div class="chips">{nopts.map((o) => <button class={'chip' + (t.notify.includes(o.v) ? ' on' : '')} onClick={() => set({ notify: t.notify.includes(o.v) ? t.notify.filter((x) => x !== o.v) : [...t.notify, o.v] })}>{o.l}</button>)}</div>
      </div>
      {!(orig && orig.share && orig.share.vis === 'groups' && (orig.share.groups || []).length) ? (
        <div class="field"><span class="lb"><Icon name="users" size={15} />共有</span>
          <button class="link-btn" onClick={() => { closeSheet(); setTimeout(() => openShiftShare({}), 240); }}>シフトの共有は、シフト画面の「共有」からまとめて設定できます<Icon name="right" size={14} /></button>
        </div>
      ) : (
      <div class="field"><span class="lb"><Icon name="users" size={15} />このテンプレートだけの共有先（以前の設定）</span>
        <Seg block value={t.share.vis === 'groups' ? 'groups' : 'private'} onChange={(v) => setShare({ vis: v })} options={[{ v: 'private', l: '自分だけ' }, { v: 'groups', l: 'グループに共有' }]} />
        {t.share.vis === 'groups' && (S.groups.length ? (
          <>
            <div class="chips" style="margin-top:10px">
              {S.groups.map((g) => <button class={'chip' + (t.share.groups.includes(g.id) ? ' on' : '')} style={colorVars(g.color || kindOf(g.kind).color)} onClick={() => toggleGroup(g)}><Icon name={kindOf(g.kind).icon} size={15} />{g.name}</button>)}
            </div>
            {t.share.groups.map((gid) => {
              const g = groupById(gid);
              if (!g) return null;
              const busy = t.share.busyGroups.includes(gid);
              return (
                <div class="rowi" style="min-height:44px">
                  <span class="grow small"><b>{g.name}</b> に</span>
                  <Seg value={busy ? 'busy' : 'full'} onChange={(v) => setShare({ busyGroups: v === 'busy' ? [...t.share.busyGroups, gid] : t.share.busyGroups.filter((x) => x !== gid) })} options={[{ v: 'full', l: 'シフト名も見せる' }, { v: 'busy', l: '予定ありのみ' }]} />
                </div>
              );
            })}
          </>
        ) : <p class="hint">グループを作ると、シフトを自動で共有できます。</p>)}
      </div>
      )}
    </Sheet>
  );
}
