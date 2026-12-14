// シフトの便利機能：給料見込み（任意）・来月へのコピー・確定した期間
import { useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, updateSettings, saveEvents, newId, toast } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, Seg, Switch, Field, confirmDialog, DateField } from '../ui.jsx';
import { myShiftsMap, shortDay } from '../lib/cal.js';
import { colorVars } from '../lib/defaults.js';
import { addDays, todayLocal, parts, ymd, addMonths, daysInMonth, diffDays, dow, WD } from '../../shared/dates.js';
import { payConf, payPeriod, payDate, estimate, currentPayMonth, yen, DEFAULT_PAY } from '../lib/pay.js';
import { workplaces, fixedPeriods } from './shiftOps.js';

const mdLabel = (d) => { const [, m, dd] = parts(d); return `${m}/${dd}`; };
const mk = (y, m0) => `${y}-${String(m0 + 1).padStart(2, '0')}`;
const hours = (m) => `${Math.round(m / 6) / 10}時間`;

// ---------- 給料見込み ----------
export function openPay(monthKey) { openSheet(PaySheet, { monthKey }); }

// シフト画面に出す1行（オンのときだけ）
export function PayLine({ monthKey }) {
  const conf = payConf();
  if (!conf.on) return null;
  const per = payPeriod(monthKey, conf.closeDay);
  const r = estimate(per.from, per.to, conf);
  return (
    <button class="pay-line" onClick={() => openPay(monthKey)}>
      <span class="ibox sm" style="background:var(--save-bg);color:var(--save)"><Icon name="tag" size={16} /></span>
      <span class="grow">
        <div class="t">給料見込み<span class="est">推定</span><b class="num">{yen(r.total)}</b></div>
        <div class="s">{mdLabel(per.from)}〜{mdLabel(per.to)}の勤務・{mdLabel(payDate(monthKey, conf))}支給予定{r.noWage ? `・時給未設定${r.noWage}日` : ''}</div>
      </span>
      <Icon name="right" size={16} class="muted" />
    </button>
  );
}

function PaySheet(props) {
  const [c, setC] = useState(() => payConf());
  const [month, setMonth] = useState(() => props.monthKey || currentPayMonth(todayLocal(), payConf().closeDay));
  const set = (o) => { const n = { ...c, ...o }; setC(n); updateSettings({ pay: n }); };
  const per = payPeriod(month, c.closeDay);
  const r = estimate(per.from, per.to, c);
  // 勤務先：テンプレートの勤務先・この期間のシフトの勤務先・時給を入れた勤務先
  const wps = [...new Set([...workplaces(), ...[...r.byWp.keys()].filter(Boolean), ...Object.keys(c.wages)])];
  const go = (n) => { const [y, m0] = addMonths(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, n); setMonth(mk(y, m0)); };
  const numIn = (v, on) => <input class="input num" type="number" inputMode="numeric" min="0" step="1" value={v || ''} placeholder="0" onInput={(e) => on(Math.max(0, Math.round(Number(e.currentTarget.value) || 0)))} />;
  const dayOpts = [...Array(28)].map((_, i) => i + 1);
  return (
    <Sheet {...props} title="給料見込み">
      <label class="rowi" style="border:0;padding-top:0">
        <span class="grow"><div class="ttl">給料見込みを表示する</div><div class="sub">シフト画面に、締め日までの見込み額を表示します（任意）</div></span>
        <Switch checked={c.on} onChange={(v) => set({ on: v })} />
      </label>
      <div class="pay-note"><Icon name="info" size={15} /><span>登録したシフトと時給から計算した<b>推定額</b>です。税金・社会保険料などは引いておらず、実際の手取りや給与明細の金額とは異なります。</span></div>

      <div class="pay-card">
        <div class="pay-mh">
          <button class="icon-btn" onClick={() => go(-1)} aria-label="前の期間"><Icon name="left" /></button>
          <div class="grow" style="text-align:center"><div class="small muted">{mdLabel(per.from)}〜{mdLabel(per.to)}の勤務</div><div style="font-weight:700">{Number(month.slice(5))}月締め・{mdLabel(payDate(month, c))}支給予定</div></div>
          <button class="icon-btn" onClick={() => go(1)} aria-label="次の期間"><Icon name="right" /></button>
        </div>
        <div class="pay-total"><span class="est">推定</span><b class="num">{yen(r.total)}</b></div>
        <div class="pay-rows">
          <div><span>出勤</span><b class="num">{r.days}日・{hours(r.min)}</b></div>
          <div><span>基本（時給×勤務時間）</span><b class="num">{yen(r.base)}</b></div>
          {c.night && <div><span>深夜の割増（{hours(r.nightMin)}）</span><b class="num">{yen(r.nightPay)}</b></div>}
          {c.ot && <div><span>8時間を超えた分の割増（{hours(r.otMin)}）</span><b class="num">{yen(r.otPay)}</b></div>}
          {c.trans > 0 && <div><span>交通費</span><b class="num">{yen(r.trans)}</b></div>}
        </div>
        {r.noWage > 0 && <div class="err" style="margin-top:8px">時給が決まっていない勤務が{r.noWage}日あります（見込みに入っていません）。下で時給を入力してください。</div>}
        <p class="hint" style="margin:8px 0 0">勤務時間は休憩を除いた時間です。休みや終日のシフトは数えません。</p>
      </div>

      <div class="set-h" style="margin-top:18px">時給</div>
      <Field label={wps.length ? '時給（勤務先が決まっていないシフト）' : '時給'}><div class="row" style="gap:8px">{numIn(c.wage, (v) => set({ wage: v }))}<span class="muted">円</span></div></Field>
      {wps.map((w) => (
        <Field label={`${w}の時給`} hint={!c.wages[w] ? '空欄のときは上の時給で計算します' : null}>
          <div class="row" style="gap:8px">{numIn(c.wages[w], (v) => set({ wages: { ...c.wages, [w]: v } }))}<span class="muted">円</span></div>
        </Field>
      ))}
      <div class="set-h" style="margin-top:14px">締日と給料日</div>
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <label class="field" style="flex:1;min-width:130px"><span class="lb">締日</span>
          <select class="input" value={c.closeDay} onChange={(e) => set({ closeDay: Number(e.currentTarget.value) })}>
            <option value={0}>末日</option>{dayOpts.map((d) => <option value={d}>{d}日</option>)}
          </select>
        </label>
        <label class="field" style="flex:1.4;min-width:170px"><span class="lb">給料日</span>
          <div class="row" style="gap:6px">
            <select class="input" value={c.payMonth} onChange={(e) => set({ payMonth: Number(e.currentTarget.value) })}><option value={0}>当月</option><option value={1}>翌月</option></select>
            <select class="input" value={c.payDay} onChange={(e) => set({ payDay: Number(e.currentTarget.value) })}><option value={0}>末日</option>{dayOpts.map((d) => <option value={d}>{d}日</option>)}</select>
          </div>
        </label>
      </div>
      <div class="set-h" style="margin-top:14px">割増・交通費</div>
      <label class="rowi"><span class="grow"><div class="ttl">深夜の割増（25%）</div><div class="sub">22時〜翌5時の勤務</div></span><Switch checked={c.night} onChange={(v) => set({ night: v })} /></label>
      <label class="rowi"><span class="grow"><div class="ttl">1日8時間を超えた分の割増（25%）</div><div class="sub">休憩を除いた勤務時間で数えます</div></span><Switch checked={c.ot} onChange={(v) => set({ ot: v })} /></label>
      <Field label="交通費（1日あたり・任意）"><div class="row" style="gap:8px">{numIn(c.trans, (v) => set({ trans: v }))}<span class="muted">円</span></div></Field>
      <p class="hint" style="margin:10px 2px 0"><Icon name="lock" size={13} /> 時給や見込み額は、あなたのアカウントにだけ保存され、共有相手には表示されません。</p>
      {c.on && <button class="link-btn" style="margin:12px 2px 0;color:var(--muted)" onClick={() => { set({ ...DEFAULT_PAY, on: false }); toast('給料見込みの設定を消しました'); closeSheet(); }}>設定を消して、表示をやめる</button>}
    </Sheet>
  );
}

// ---------- シフトのコピー（先月 → この月／この月 → 来月） ----------
export function openCopyNext(monthFirst) { openSheet(CopyNextSheet, { monthFirst }); }

// 第何週の何曜日か（1日から数える）
const nth = (d) => Math.ceil(parts(d)[2] / 7);
function plan(src, mode) {
  const [y, m] = parts(src);
  const [ny, nm0] = addMonths(y, m - 1, 1);
  const from = ymd(y, m - 1, 1), to = ymd(y, m - 1, daysInMonth(y, m - 1));
  const nFrom = ymd(ny, nm0, 1), nTo = ymd(ny, nm0, daysInMonth(ny, nm0));
  const srcMap = myShiftsMap(from, to);
  const dstMap = myShiftsMap(nFrom, nTo);
  const out = [];
  let skip = 0;
  for (let d = nFrom; d <= nTo; d = addDays(d, 1)) {
    let s = null;
    if (mode === 'date') s = parts(d)[2] <= daysInMonth(y, m - 1) ? ymd(y, m - 1, parts(d)[2]) : null;
    else {
      // 同じ「第◯週の◯曜日」。5週目がない月は4週目を使う
      const w = dow(d), k = nth(d);
      for (let kk = k; kk >= 1 && !s; kk--) {
        for (let x = from; x <= to; x = addDays(x, 1)) if (dow(x) === w && nth(x) === kk) { s = x; break; }
      }
    }
    const ev = s && srcMap.get(s);
    if (!ev) continue;
    if (dstMap.get(d)) { skip++; continue; }
    out.push({ date: d, ev });
  }
  return { out, skip, next: nFrom };
}

function CopyNextSheet(props) {
  const [mode, setMode] = useState('week');
  const [cy, cm] = parts(props.monthFirst);
  const [py, pm0] = addMonths(cy, cm - 1, -1);
  const prevFirst = ymd(py, pm0, 1);
  // この月にまだシフトがなく、先月にあるときは「先月 → この月」から始める
  const [dir, setDir] = useState(() => (plan(props.monthFirst, 'week').out.length || !plan(prevFirst, 'week').out.length ? 'next' : 'prev'));
  const src = dir === 'prev' ? prevFirst : props.monthFirst;
  const { out, skip, next } = plan(src, mode);
  const [, nm] = parts(next);
  const [, m] = parts(src);
  const run = () => {
    if (!out.length) return;
    const evs = out.map(({ date, ev }) => {
      const span = ev.endDate && ev.endDate > ev.date ? diffDays(ev.date, ev.endDate) : 0;
      const { catInfo, canEdit, busy, _pending, _base, upd, by, owner, ...rest } = ev;
      return { ...rest, id: newId('s'), date, endDate: addDays(date, span), exdates: [], rrule: null, src: 'shift' };
    });
    closeSheet();
    saveEvents(evs, { label: `${nm}月に${evs.length}日分のシフトをコピーしました`, dedupeDay: true });
  };
  return (
    <Sheet {...props} title={`${nm}月にコピー`}
      footer={<button class="btn primary" onClick={run} disabled={!out.length}><Icon name="copy" size={18} />{out.length ? `${out.length}日分をコピー` : 'コピーできる日がありません'}</button>}>
      <Seg block value={dir} onChange={setDir} options={[{ v: 'prev', l: `先月 → ${cm}月` }, { v: 'next', l: `${cm}月 → 来月` }]} />
      <p class="hint" style="margin:8px 2px 12px">{m}月のシフトを、{nm}月に写します。{nm}月にすでにシフトがある日はそのままにします（上書きしません）。</p>
      <Seg block value={mode} onChange={setMode} options={[{ v: 'week', l: '曜日どおり' }, { v: 'date', l: '日付どおり' }]} />
      <p class="hint" style="margin:8px 2px 0">{mode === 'week' ? `例：第1月曜のシフトを、${nm}月の第1月曜へ。毎週の曜日が決まっている人向け` : `例：5日のシフトを、${nm}月の5日へ`}</p>
      <div class="copy-prev">
        {out.slice(0, 40).map(({ date, ev }) => (
          <span class="cp"><span class="d">{parts(date)[2]}<small>{WD[dow(date)]}</small></span><span class={'sc' + (ev.meta && ev.meta.isOff ? ' off' : '')} style={colorVars(ev.meta && ev.meta.color || 'blue')}>{(ev.meta && ev.meta.short) || ev.title.slice(0, 1)}</span></span>
        ))}
      </div>
      {skip > 0 && <p class="hint" style="margin:8px 2px 0">{skip}日は、{nm}月にすでにシフトがあるためコピーしません。</p>}
      <p class="hint" style="margin:6px 2px 0">コピーした後も「元に戻す」で取り消せます。</p>
    </Sheet>
  );
}

// ---------- 確定した期間 ----------
export function openFixed(monthFirst) { openSheet(FixedSheet, { monthFirst }); }

function FixedSheet(props) {
  const [y, m] = parts(props.monthFirst);
  const [from, setFrom] = useState(props.monthFirst);
  const [to, setTo] = useState(ymd(y, m - 1, daysInMonth(y, m - 1)));
  const list = fixedPeriods();
  const add = () => {
    if (!from || !to || from > to) { toast('期間が正しくありません', { error: true }); return; }
    // 重なる期間はまとめる
    let a = from, b = to;
    const rest = [];
    for (const p of list) {
      if (p.to >= addDays(a, -1) && p.from <= addDays(b, 1)) { a = p.from < a ? p.from : a; b = p.to > b ? p.to : b; }
      else rest.push(p);
    }
    updateSettings({ shiftFixed: [...rest, { from: a, to: b }].sort((x, z) => (x.from < z.from ? -1 : 1)).slice(-24) });
    toast(`${mdLabel(a)}〜${mdLabel(b)}を確定にしました`);
  };
  const remove = async (p) => {
    if (!(await confirmDialog({ title: '確定を外しますか？', message: `${mdLabel(p.from)}〜${mdLabel(p.to)}のシフトは消えません。確定の印だけを外します。`, ok: '外す' }))) return;
    updateSettings({ shiftFixed: list.filter((x) => x !== p) });
  };
  return (
    <Sheet {...props} title="シフトが確定した期間">
      <p class="hint" style="margin:0 2px 12px">お店や会社から確定したシフトが出たら、その期間を「確定」にしておけます。確定した期間のシフトを変えるときは、確認が出ます。</p>
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <label class="field" style="flex:1;min-width:140px"><span class="lb">開始日</span><DateField class="input" value={from} onInput={(e) => setFrom(e.currentTarget.value)} /></label>
        <label class="field" style="flex:1;min-width:140px"><span class="lb">終了日</span><DateField class="input" value={to} min={from} onInput={(e) => setTo(e.currentTarget.value)} /></label>
      </div>
      <button class="btn primary block" onClick={add}><Icon name="lock" size={17} />この期間を確定にする</button>
      <div class="set-h" style="margin-top:18px">確定した期間</div>
      <div class="card" style="padding:2px 14px">
        {list.length ? list.slice().reverse().map((p) => (
          <div class="rowi">
            <span class="ibox sm"><Icon name="lock" size={15} /></span>
            <span class="grow"><div class="ttl num">{shortDay(p.from)}〜{shortDay(p.to)}</div><div class="sub">{diffDays(p.from, p.to) + 1}日間</div></span>
            <button class="btn xs line" onClick={() => remove(p)}>外す</button>
          </div>
        )) : <div class="empty" style="padding:16px 8px">まだありません</div>}
      </div>
    </Sheet>
  );
}
