// シフト：AI読み取りの入口・ワンタップ入力・テンプレート・月の集計
import { useMemo, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, setUi, updateSettings, saveEvents, newId, groupById, toast } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, Seg, Switch, confirmDialog, TimeField } from '../ui.jsx';
import { colorVars, COLOR_KEYS, pal, kindOf, NOTIFY_TIMED, NOTIFY_ALLDAY, SHIFT_SET_ABCH, DEFAULT_TEMPLATES, normCode, brkLabel } from '../lib/defaults.js';
import { monthWeeks, myShiftsMap, myShiftOn, shiftMinutes, dayTone, hm, shortDay, isMine, minutesLabel } from '../lib/cal.js';
import { addDays, todayLocal, parts, ymd, addMonths, WD } from '../../shared/dates.js';
import { applyTemplate, removeShifts, shiftEvent, tplTime, workplaces, isFixed, fixedPeriods, confirmFixed, orderedTemplates, askOverwrite } from './shiftOps.js';
import { PayLine, openPay, openCopyNext, openFixed } from './ShiftTools.jsx';
import { payConf } from '../lib/pay.js';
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
  // 勤務先が2つ以上あるときは、勤務先ごとに切り替えて使う
  const wps = workplaces();
  const [wpRaw, setWpRaw] = useState(() => localStorage.getItem('mc2_wp') || '');
  const wp = wps.length > 1 && wps.includes(wpRaw) ? wpRaw : '';
  const setWp = (v) => { setWpRaw(v); localStorage.setItem('mc2_wp', v); };
  const ptpls = orderedTemplates(wp ? tpls.filter((t) => !(t.loc || '').trim() || t.loc.trim() === wp) : tpls, today);
  const [reorder, setReorder] = useState(false);
  const moveTpl = (id, dir) => {
    const list = [...tpls];
    const i = list.findIndex((t) => t.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    updateSettings({ templates: list });
  };
  const byUse = !!(S.settings.prefs && S.settings.prefs.tplByUse);
  const toggleFav = (id) => updateSettings({ templates: tpls.map((t) => (t.id === id ? { ...t, fav: !t.fav } : t)) });

  const stats = useMemo(() => {
    let work = 0, off = 0, min = 0;
    for (const ev of shifts.values()) {
      if (ev.meta && ev.meta.isOff) off++;
      else if (!wp || (ev.loc || '').trim() === wp) { work++; min += shiftMinutes(ev); }
    }
    return { work, off, min };
  }, [S.rev, cur, wp]);
  // まとめて選ぶ：平日・土日祝・未登録の日
  const monthDays = weeks.flat().filter((d) => d.slice(0, 7) === cur.slice(0, 7));
  const unfilled = monthDays.filter((d) => !shifts.get(d));
  const monthFixed = fixedPeriods().some((p) => p.from <= last && p.to >= first);
  const pickBy = (f) => setPicked(monthDays.filter(f));

  const tapDay = (d) => {
    if (mode === 'many') setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort()));
    else setSel(d);
  };
  const useTpl = async (t) => {
    if (mode === 'many') {
      if (!picked.length) { toast('先に日付を選んでください'); return; }
      if (!(await confirmFixed(picked))) return;
      // すでに別のシフトがある日は、勝手に置き換えない（置き換えるか、空いている日だけにするかを選ぶ）
      const ds = await askOverwrite(t, picked);
      if (!ds) return;
      if (ds.length) applyTemplate(t, ds);
      setPicked([]);
    } else {
      if (!(await confirmFixed([sel]))) return;
      applyTemplate(t, [sel]);
      const next = addDays(sel, 1);
      setSel(next);
      if (next.slice(0, 7) !== cur.slice(0, 7)) setCur(next.slice(0, 7) + '-01');
      // 次の日がパネルに隠れないように
      setTimeout(() => { const el = document.querySelector('.sday.sel'); if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 60);
    }
  };
  const erase = async () => {
    const ds = mode === 'many' ? picked : [sel];
    if (!ds.some((d) => myShiftOn(d))) { toast('消すシフトがありません'); return; }
    if (!(await confirmFixed(ds.filter((d) => myShiftOn(d))))) return;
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
          <div class="ym num">{y}年<span>{m}月</span>{monthFixed && <button class="fx-badge" onClick={() => openFixed(cur)} aria-label="確定した期間を見る"><Icon name="lock" size={11} />確定</button>}</div>
          <button class="icon-btn" onClick={() => go(1)} aria-label="次の月"><Icon name="right" /></button>
          <div class="grow" />
          <Seg value={mode} onChange={(v) => { setMode(v); setPicked([]); }} options={[{ v: 'one', l: '1日ずつ' }, { v: 'many', l: 'まとめて' }]} />
        </div>
        {mode === 'many' && (
          <div class="chips pick-quick" role="group" aria-label="日付をまとめて選ぶ">
            <button class="chip" onClick={() => pickBy((d) => !dayTone(d))}>平日</button>
            <button class="chip" onClick={() => pickBy((d) => !!dayTone(d))}>土日祝</button>
            <button class="chip" onClick={() => pickBy((d) => !shifts.get(d))}>未登録の日</button>
            {picked.length > 0 && <button class="chip" onClick={() => setPicked([])}>解除</button>}
          </div>
        )}
        <div class="shift-grid">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => { const w = (i + ws) % 7; return <div class="w" style={w === 0 ? 'color:var(--sun)' : w === 6 ? 'color:var(--sat)' : ''}>{WD[w]}</div>; })}
          {weeks.flat().map((d) => {
            const [, mm, dd] = parts(d);
            const ev = shifts.get(d);
            const out = mm !== m;
            const fx = !out && isFixed(d);
            const off = !!(ev && ev.meta && ev.meta.isOff);
            const cls = `sday ${dayTone(d)}${out ? ' out' : ''}${fx ? ' fx' : ''}${d === today ? ' today' : ''}${mode === 'one' && d === sel ? ' sel' : ''}${mode === 'many' && picked.includes(d) ? ' multi' : ''}`;
            // 状態：未入力（点線の枠）・休み・未確定・確定済み（鍵の印）を、色だけでなく形と読み上げでも区別する
            const st = !ev ? '未入力' : `${ev.title}${off ? '（休み）' : ''}・${fx ? '確定済み' : '未確定'}`;
            return (
              <button class={cls} onClick={() => tapDay(d)} aria-label={`${shortDay(d)}${d === today ? '（今日）' : ''} ${st}`} aria-pressed={mode === 'many' ? picked.includes(d) : d === sel} disabled={out}>
                <span class="n">{dd}</span>
                {ev ? <span class={'sc' + (off ? ' off' : '') + (((ev.meta && ev.meta.short) || '').length >= 3 ? ' l3' : '')} style={colorVars(ev.meta && ev.meta.color || 'blue')}>{(ev.meta && ev.meta.short) || ev.title.slice(0, 1)}</span>
                  : !out && <span class="sc-none" aria-hidden="true" />}
                {fx && <span class="fx-i" aria-hidden="true"><Icon name="lock" size={10} /></span>}
              </button>
            );
          })}
        </div>
        <div class="sday-legend" aria-hidden="true">
          <span><i class="lg-none" />未入力</span>
          <span><i class="lg-off">休</i>休み</span>
          <span><i class="lg-fx"><Icon name="lock" size={10} /></i>確定済み</span>
          <span class="muted">鍵がない日は未確定</span>
        </div>
        <div class="stats" style="margin-top:14px">
          <div class="stat"><div class="l">出勤</div><div class="v">{stats.work}<small>日</small></div></div>
          <div class="stat"><div class="l">休み</div><div class="v">{stats.off}<small>日</small></div></div>
          <div class="stat"><div class="l">勤務時間</div><div class="v">{Math.round(stats.min / 6) / 10}<small>時間</small></div></div>
        </div>
        <p class="hint" style="margin:8px 2px 0">{wp ? `${wp}の出勤日と勤務時間です。` : ''}勤務時間は休憩を除いた時間です。</p>
        <PayLine monthKey={cur.slice(0, 7)} />
        <div class="shift-tools">
          {unfilled.length > 0 && <button class="chip" onClick={() => { setMode('many'); setPicked(unfilled); }}><Icon name="alert" size={13} />未入力の日 {unfilled.length}日</button>}
          <button class="chip" onClick={() => openCopyNext(cur)}><Icon name="copy" size={13} />シフトをコピー</button>
          <button class="chip" onClick={() => openFixed(cur)}><Icon name="lock" size={13} />{monthFixed ? '確定した期間' : '確定にする'}</button>
          {!payConf().on && <button class="chip" onClick={() => openPay(cur.slice(0, 7))}><Icon name="tag" size={13} />給料見込み</button>}
        </div>
      </div>
      <div class="palette">
        <div class="pl-h">
          <span class="grow">{mode === 'one' ? <>{shortDay(sel)} に登録{shifts.get(sel) ? `（いまは${shifts.get(sel).title}）` : ''}</> : picked.length ? `${picked.length}日を選択中 → シフトをタップ` : '日付をタップして選んでください'}</span>
          {mode === 'many' && picked.length > 0
            ? <button class="btn xs line" onClick={() => setPicked([])}>選択を解除</button>
            : <button class="btn xs line" onClick={() => openSheet(TemplateEditor, {})}><Icon name="plus" size={13} />追加</button>}
        </div>
        {wps.length > 1 && (
          <div class="chips wp-pick" role="group" aria-label="勤務先">
            <button class={'chip' + (!wp ? ' on' : '')} onClick={() => setWp('')} aria-pressed={!wp}>すべて</button>
            {wps.map((w) => <button class={'chip' + (wp === w ? ' on' : '')} onClick={() => setWp(w)} aria-pressed={wp === w}><Icon name="briefcase" size={13} />{w}</button>)}
          </div>
        )}
        {/* よく使うシフトは横スクロールせずに選べるよう、折り返して並べる（お気に入りが先頭） */}
        <div class="tgrid" role="group" aria-label="シフトを選んで登録">
          {ptpls.map((t) => (
            <button class={'tchip' + (t.isOff ? ' off' : '') + (t.fav ? ' fav' : '')} style={colorVars(t.color)} onClick={() => useTpl(t)} aria-label={`${t.fav ? 'お気に入り ' : ''}${t.short || ''} ${t.name} ${tplTime(t)}`}>
              <span class="s">{t.short || t.name.slice(0, 1)}</span>
              <span class="tt">{t.name}<small>{tplTime(t)}</small></span>
              {t.fav && <Icon name="star" size={10} class="fav-i" />}
            </button>
          ))}
          <button class="tchip" onClick={erase}><span class="s" style="background:var(--panel);color:var(--ink2)"><Icon name="eraser" size={15} /></span><span class="tt">消す</span></button>
        </div>
      </div>

      <div class="sec"><h2>テンプレート</h2>
        {tpls.length > 1 && <button class={'btn xs' + (reorder ? ' primary' : ' line')} onClick={() => setReorder(!reorder)}>{reorder ? '完了' : '並び替え・★'}</button>}
        {!reorder && <button class="btn xs line" onClick={() => openSheet(TemplateEditor, {})}><Icon name="plus" size={13} />追加</button>}
      </div>
      {reorder && (
        <div class="card" style="padding:2px 14px;margin-bottom:10px">
          <p class="hint" style="margin:10px 0 4px">★をつけたシフトは、シフトを入れるボタンの先頭に並びます。</p>
          <label class="rowi" style="border:0"><span class="grow"><div class="ttl">よく使うものを先頭に表示</div><div class="sub">★（お気に入り）の次に、最近よく使った順に並べます</div></span><Switch checked={byUse} onChange={(v) => updateSettings({ prefs: { tplByUse: v } })} /></label>
        </div>
      )}
      <div class="card" style="padding:4px 14px">
        <div class="rows">
          {(wps.length > 1 ? [...wps, ''] : [null]).map((w) => {
            const list = w === null ? tpls : tpls.filter((t) => (t.loc || '').trim() === w);
            if (!list.length) return null;
            return (
              <>
                {w !== null && <div class="tpl-wp"><Icon name="briefcase" size={13} />{w || '勤務先なし'}</div>}
                {list.map((t) => {
                  const gs = (t.share && t.share.vis === 'groups' ? t.share.groups : []).map(groupById).filter(Boolean);
                  if (reorder) {
                    const gi = tpls.findIndex((x) => x.id === t.id);
                    return (
                      <div class="rowi tpl-row">
                        <span class={'sw' + (t.isOff ? ' off' : '')} style={colorVars(t.color)}>{t.short || t.name.slice(0, 1)}</span>
                        <span class="grow"><div class="ttl">{t.name}</div><div class="sub">{tplTime(t)}</div></span>
                        <button class={'icon-btn fav-btn' + (t.fav ? ' on' : '')} onClick={() => toggleFav(t.id)} aria-pressed={!!t.fav} aria-label={`${t.name}をお気に入りにする`}><Icon name="star" size={18} /></button>
                        <button class="icon-btn" onClick={() => moveTpl(t.id, -1)} disabled={gi === 0} aria-label={`${t.name}を上へ`}><Icon name="up" size={18} /></button>
                        <button class="icon-btn" onClick={() => moveTpl(t.id, 1)} disabled={gi === tpls.length - 1} aria-label={`${t.name}を下へ`}><Icon name="down" size={18} /></button>
                      </div>
                    );
                  }
                  return (
                    <button class="rowi tpl-row" onClick={() => openSheet(TemplateEditor, { tpl: t })}>
                      <span class={'sw' + (t.isOff ? ' off' : '')} style={colorVars(t.color)}>{t.short || t.name.slice(0, 1)}</span>
                      <span class="grow">
                        <div class="ttl">{t.name}{t.fav && <span class="fav-mark" aria-label="お気に入り"><Icon name="star" size={12} /></span>}</div>
                        <div class="sub">{tplTime(t)}{!t.allDay && t.brk ? `・休憩${brkLabel(t.brk)}` : ''}{w === null && t.loc ? `・${t.loc}` : ''}{t.noShare ? '・自分だけ' : gs.length ? `・${gs.map((g) => g.name).join('・')}に共有` : ''}</div>
                      </span>
                      <Icon name="right" size={18} class="muted" />
                    </button>
                  );
                })}
              </>
            );
          })}
          {!tpls.length && <div class="empty">テンプレートがありません</div>}
        </div>
      </div>
      <button class="link-btn" style="margin:10px 6px 0" onClick={() => openSheet(ShiftSetSheet, {})}><Icon name="plus" size={14} />記号のセット（A・B・C・H・休）をまとめて追加</button>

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
export const BRK_OPTS = Array.from({ length: 37 }, (_, i) => i * 5); // 0〜180分
export const tplWork = (t) => {
  if (t.allDay || !t.start || !t.end) return 0;
  let m = toMinutes(t.end) - toMinutes(t.start);
  if (m <= 0) m += 1440;
  return Math.max(0, m - (t.brk || 0));
};
const toMinutes = (x) => { const [h, mi] = String(x).split(':').map(Number); return h * 60 + mi; };

// まだ使っていない色（休みに使うグレーは避ける）
export const freeColor = () => {
  const used = new Set((S.settings.templates || []).map((t) => t.color));
  return COLOR_KEYS.find((k) => k !== 'gray' && !used.has(k)) || COLOR_KEYS[Math.floor(Math.random() * 6)];
};

export function TemplateEditor(props) {
  const orig = props.tpl;
  const [t, setT] = useState(() => orig ? { brk: 0, ...orig, share: { vis: 'private', groups: [], busyGroups: [], ...(orig.share || {}) } } : {
    id: newId('t'), name: props.name || '', short: props.short || '', allDay: !!props.isOff, isOff: !!props.isOff, start: props.start != null ? props.start : '09:00', end: props.end != null ? props.end : '18:00', brk: 0,
    color: freeColor(), loc: props.loc != null ? props.loc : (workplaces().length === 1 ? workplaces()[0] : ''), notify: [], noShare: false, share: { vis: 'private', groups: [], busyGroups: [] },
  });
  const [err, setErr] = useState('');
  const set = (p) => setT((x) => ({ ...x, ...p }));
  const setShare = (p) => setT((x) => ({ ...x, share: { ...x.share, ...p } }));
  const toggleGroup = (g) => {
    const on = t.share.groups.includes(g.id);
    setShare({ groups: on ? t.share.groups.filter((x) => x !== g.id) : [...t.share.groups, g.id], busyGroups: t.share.busyGroups.filter((x) => x !== g.id) });
  };
  const type = t.isOff ? 'off' : t.allDay ? 'day' : 'time';
  const setType = (v) => set(v === 'off' ? { isOff: true, allDay: true } : v === 'day' ? { isOff: false, allDay: true } : { isOff: false, allDay: false, start: t.start || '09:00', end: t.end || '18:00' });
  const wps = workplaces();
  const rules = myRules();
  const sharedNames = rules.map(targetInfo).filter(Boolean).map((x) => x.name);

  const save = async () => {
    const name = t.name.trim();
    if (!name) { setErr('シフト名を入力してください'); return; }
    if (!t.allDay && (!t.start || !t.end)) { setErr('勤務時間を入力してください'); return; }
    const short = (t.short || name).trim().slice(0, 3);
    const loc = (t.loc || '').trim().slice(0, 60);
    // 同じ勤務先に同じ記号があると、読み取りやワンタップで区別できない
    const dup = (S.settings.templates || []).find((x) => x.id !== t.id && normCode(x.short || x.name.slice(0, 1)) === normCode(short) && (x.loc || '').trim() === loc);
    if (dup) { setErr(`${loc ? `「${loc}」に` : ''}同じ記号「${short}」の「${dup.name}」があります。別の記号にしてください`); return; }
    const nt = { ...t, name, short, loc, brk: t.allDay ? 0 : Number(t.brk) || 0, noShare: !!t.noShare };
    if (nt.share.vis === 'groups' && !nt.share.groups.length) nt.share.vis = 'private';
    const list = [...(S.settings.templates || [])];
    const i = list.findIndex((x) => x.id === nt.id);
    if (i >= 0) list[i] = nt; else list.push(nt);
    updateSettings({ templates: list });
    closeSheet();
    if (props.onSaved) props.onSaved(nt);
    // 今日以降の、このテンプレートのシフトにも反映
    if (orig) {
      const today = todayLocal();
      const affected = Object.values(S.events).filter((e) => e.kind === 'shift' && isMine(e) && e.meta && e.meta.tpl === nt.id && e.date >= today);
      const changed = ['name', 'start', 'end', 'allDay', 'isOff', 'color', 'short', 'loc', 'brk', 'noShare'].some((k) => (orig[k] || '') !== (nt[k] || '')) || JSON.stringify(orig.share) !== JSON.stringify(nt.share) || JSON.stringify(orig.notify) !== JSON.stringify(nt.notify);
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
  const legacy = orig && orig.share && orig.share.vis === 'groups' && (orig.share.groups || []).length;
  const work = tplWork(t);

  return (
    <Sheet {...props} title={orig ? 'テンプレートを編集' : props.title || 'テンプレートを追加'} footer={<>
      {orig && <button class="btn ic-only danger" onClick={remove} aria-label="削除"><Icon name="trash" size={20} /></button>}
      <button class="btn primary" onClick={save}><Icon name="check" size={18} />保存する</button>
    </>}>
      <div class="tpl-prev">
        <span class={'sw' + (t.isOff ? ' off' : '')} style={colorVars(t.color)}>{(t.short || t.name.slice(0, 1) || '？').slice(0, 3)}</span>
        <span class="grow"><b>{t.name || 'シフト名'}</b><div class="small muted">{tplTime(t)}{work ? `・実働 ${minutesLabel(work)}` : ''}{t.loc ? `・${t.loc}` : ''}</div></span>
      </div>
      <div class="row" style="align-items:flex-end;margin-bottom:4px">
        <label class="field" style="width:84px"><span class="lb">記号</span><input class="input code-in" value={t.short} placeholder={t.name.slice(0, 1) || 'A'} maxLength={3} onInput={(e) => set({ short: e.currentTarget.value })} aria-label="シフト記号" /></label>
        <label class="field grow"><span class="lb">シフト名</span><input class="input" value={t.name} placeholder="例：早番" maxLength={20} onInput={(e) => set({ name: e.currentTarget.value })} /></label>
      </div>
      {err && <div class="err">{err}</div>}
      <div class="field"><Seg block value={type} onChange={setType} options={[{ v: 'time', l: '勤務（時間あり）' }, { v: 'day', l: '終日の勤務' }, { v: 'off', l: '休み' }]} /></div>
      {!t.allDay && (
        <>
          <div class="row tpl-time">
            <label class="field grow"><span class="lb">勤務開始</span><TimeField class="input" value={t.start} onInput={(e) => set({ start: e.currentTarget.value })} /></label>
            <span class="muted" style="padding-bottom:12px">〜</span>
            <label class="field grow"><span class="lb">勤務終了</span><TimeField class="input" value={t.end} onInput={(e) => set({ end: e.currentTarget.value })} /></label>
          </div>
          <label class="field"><span class="lb">休憩時間</span>
            <select class="select" value={String(t.brk || 0)} onChange={(e) => set({ brk: Number(e.currentTarget.value) })}>
              {BRK_OPTS.map((m) => <option value={String(m)}>{brkLabel(m)}</option>)}
            </select>
          </label>
          {t.start && t.end && <div class="hint" style="margin:-4px 4px 10px">{t.end <= t.start ? `翌日の ${hm(t.end)} までの勤務（夜勤）として登録します。` : ''}実働 {minutesLabel(work)}（休憩を除く）</div>}
        </>
      )}
      {t.isOff && <p class="hint" style="margin:0 4px 10px">「みんなの空き日」では、この日は空いていると判断します。</p>}
      <div class="field" style="margin-top:6px"><span class="lb">カラー</span>
        <div class="color-pick">{COLOR_KEYS.map((k) => <button class={t.color === k ? 'on' : ''} style={{ '--c': pal(k).c }} onClick={() => set({ color: k })} aria-label={pal(k).name} />)}</div>
      </div>
      <label class="field"><span class="lb"><Icon name="briefcase" size={15} />勤務先</span><input class="input" value={t.loc} placeholder="例：駅前店（なくてもOK）" maxLength={60} onInput={(e) => set({ loc: e.currentTarget.value })} /></label>
      {wps.filter((w) => w !== (t.loc || '').trim()).length > 0 && (
        <div class="chips" style="margin:-4px 0 12px">{wps.filter((w) => w !== (t.loc || '').trim()).map((w) => <button class="chip" onClick={() => set({ loc: w })}>{w}</button>)}</div>
      )}
      <label class="rowi fav-row"><span class={'fav-ic' + (t.fav ? ' on' : '')}><Icon name="star" size={18} /></span><span class="grow"><div class="ttl">お気に入り</div><div class="sub">シフトを入れるボタンの先頭に表示します</div></span><Switch checked={!!t.fav} onChange={(v) => set({ fav: v })} label="お気に入り" /></label>
      <div class="field"><span class="lb"><Icon name="bell" size={15} />通知</span>
        <div class="chips">{nopts.map((o) => <button class={'chip' + (t.notify.includes(o.v) ? ' on' : '')} onClick={() => set({ notify: t.notify.includes(o.v) ? t.notify.filter((x) => x !== o.v) : [...t.notify, o.v] })}>{o.l}</button>)}</div>
      </div>
      <div class="field"><span class="lb"><Icon name="users" size={15} />共有</span>
        <Seg block value={t.noShare ? 'off' : 'on'} onChange={(v) => set({ noShare: v === 'off' })} options={[{ v: 'on', l: '共有する' }, { v: 'off', l: '自分だけ' }]} />
        <p class="hint" style="margin:8px 4px 0">{t.noShare ? 'このシフトは、共有している相手にも表示しません。'
          : sharedNames.length ? `登録すると、${sharedNames.join('・')}のカレンダーにも自動で表示されます（変更・削除も反映）。` : 'いまはシフトを誰とも共有していません。'}</p>
        {!t.noShare && !legacy && <button class="link-btn" onClick={() => { closeSheet(); setTimeout(() => openShiftShare({}), 240); }}>{sharedNames.length ? '共有する相手を変える' : '共有する相手を選ぶ'}<Icon name="right" size={14} /></button>}
      </div>
      {legacy && !t.noShare && (
      <div class="field"><span class="lb"><Icon name="users" size={15} />このテンプレートだけの共有先（以前の設定）</span>
        <Seg block value={t.share.vis === 'groups' ? 'groups' : 'private'} onChange={(v) => setShare({ vis: v })} options={[{ v: 'private', l: '使わない' }, { v: 'groups', l: 'グループに共有' }]} />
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

// ---------- 記号のセット（A・B・C・H・休）をまとめて追加 ----------
// 最初から入っている見本（早番・中番など）で、まだ変えていないもの
export const sampleTemplates = () => (S.settings.templates || []).filter((t) => DEFAULT_TEMPLATES.some((d) => d.id === t.id && d.name === t.name && (d.start || '') === (t.start || '') && (d.end || '') === (t.end || '') && d.short === t.short));
// 見本のうち、まだ一度もシフトに使っていないもの
export const unusedSamples = (samples = sampleTemplates()) => samples.filter((t) => !Object.values(S.events).some((e) => e.kind === 'shift' && e.meta && e.meta.tpl === t.id));

export function ShiftSetSheet(props) {
  const wps = workplaces();
  const [loc, setLoc] = useState(props.loc != null ? props.loc : wps.length === 1 ? wps[0] : '');
  const [brk, setBrk] = useState(0);
  const samples = sampleTemplates();
  // 今あるシフトは勝手に消さない（見本を外すかどうかは本人が選ぶ。最初はオフ）
  const [dropSamples, setDropSamples] = useState(false);
  const exists = (x) => (S.settings.templates || []).some((t) => normCode(t.short || t.name.slice(0, 1)) === normCode(x.short) && (t.loc || '').trim() === loc.trim());
  const list = SHIFT_SET_ABCH.map((x) => ({ ...x, brk: x.allDay ? 0 : brk, skip: exists(x) }));
  const n = list.filter((x) => !x.skip).length;
  const add = () => {
    const add = list.filter((x) => !x.skip).map((x) => ({
      id: newId('t'), name: x.name, short: x.short, allDay: !!x.allDay, isOff: !!x.isOff, start: x.start || '', end: x.end || '', brk: x.brk,
      color: x.color, loc: loc.trim().slice(0, 60), notify: [], noShare: false, share: { vis: 'private', groups: [], busyGroups: [] },
    }));
    if (!add.length && !dropSamples) { toast('すべて追加済みです'); return; }
    const keep = (S.settings.templates || []).filter((t) => !(dropSamples && samples.includes(t)));
    updateSettings({ templates: [...keep, ...add] });
    closeSheet();
    toast(add.length ? `${add.map((x) => x.short).join('・')}を追加しました` : '見本を外しました');
  };
  return (
    <Sheet {...props} title="記号のセットを追加" footer={<button class="btn primary lg" onClick={add} disabled={!n && !dropSamples}><Icon name="plus" size={18} />{n ? `${n}つ追加する` : dropSamples ? '見本を外す' : '追加済み'}</button>}>
      <p class="hint" style="margin:0 2px 12px">あなた専用のテンプレートとして保存します。時間や色はあとから自由に変えられます。</p>
      <div class="card flat" style="padding:4px 12px;margin-bottom:14px">
        {list.map((x) => (
          <div class="rowi tpl-row" style={x.skip ? 'opacity:.45' : ''}>
            <span class={'sw' + (x.isOff ? ' off' : '')} style={colorVars(x.color)}>{x.short}</span>
            <span class="grow"><div class="ttl">{x.name}</div><div class="sub">{x.allDay ? '休日（終日）' : `${hm(x.start)}〜${hm(x.end)}${x.brk ? `・休憩${brkLabel(x.brk)}` : ''}`}</div></span>
            {x.skip && <span class="tag">追加済み</span>}
          </div>
        ))}
      </div>
      <label class="field"><span class="lb"><Icon name="briefcase" size={15} />勤務先</span><input class="input" value={loc} placeholder="例：駅前店（なくてもOK）" maxLength={60} onInput={(e) => setLoc(e.currentTarget.value)} /></label>
      {wps.length > 0 && <div class="chips" style="margin:-4px 0 12px">{wps.map((w) => <button class={'chip' + (w === loc ? ' on' : '')} onClick={() => setLoc(w === loc ? '' : w)}>{w}</button>)}</div>}
      <label class="field"><span class="lb">休憩時間（A・B・C・H）</span>
        <select class="select" value={String(brk)} onChange={(e) => setBrk(Number(e.currentTarget.value))}>
          {BRK_OPTS.map((m) => <option value={String(m)}>{brkLabel(m)}</option>)}
        </select>
      </label>
      {samples.length > 0 && (
        <label class="rowi" style="padding:0 2px">
          <span class="grow"><div class="ttl">見本のテンプレートを外す</div><div class="sub">{samples.map((t) => t.name).join('・')}。登録済みのシフトは消えません</div></span>
          <Switch checked={dropSamples} onChange={setDropSamples} />
        </label>
      )}
    </Sheet>
  );
}
