// シフトの共有設定（共有相手・共有する情報・期間・今後の自動共有をまとめて設定）
import { useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, setUi, toast, myId } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, Seg, Switch, Avatar, confirmDialog } from '../ui.jsx';
import { colorVars } from '../lib/defaults.js';
import { isMine } from '../lib/cal.js';
import { todayLocal, parts } from '../../shared/dates.js';
import { LEVELS, levelLabel, myRules, targetInfo, periodLabel, monthRange, shareShifts, stopShare, candidateTargets } from '../lib/shiftShare.js';
import { openAuth } from './Auth.jsx';

export function openShiftShare(opts = {}) { openSheet(ShiftShareSheet, opts); }

const sameT = (a, b) => a.type === b.type && a.id === b.id;
const lastShiftDate = () => {
  let max = '';
  for (const e of Object.values(S.events)) if (e.kind === 'shift' && isMine(e) && e.date > max) max = e.date;
  return max || null;
};

function TargetIcon({ t, info }) {
  if (t.type === 'user') return <Avatar p={info.person} />;
  return <span class="ibox sm" style={colorVars(info.color)}><Icon name={info.icon} size={16} /></span>;
}

// 現在の共有（本人がすぐに確認できる一覧）
export function ShareList({ onEdit, compact }) {
  const rules = myRules();
  if (!rules.length) return null;
  const stop = async (r, info) => {
    const ok = await confirmDialog({ title: '共有を停止しますか？', message: `${info.name}は、あなたのシフトを見られなくなります（今後の自動共有も止まります）。`, ok: '停止する', danger: true });
    if (!ok) return;
    try { await stopShare(r); toast(`${info.name}への共有を停止しました`); } catch (e) { toast(e.message, { error: true }); }
  };
  return (
    <div class="rows share-list">
      {rules.map((r) => {
        const info = targetInfo(r);
        if (!info) return null;
        return (
          <div class="rowi">
            <TargetIcon t={r} info={info} />
            <div class="grow">
              <div class="ttl">{info.name}</div>
              <div class="sub">{levelLabel(r.level)}{r.place ? '・勤務先' : ''}</div>
              <div class="sub">{periodLabel(r)}</div>
            </div>
            {!compact && <button class="btn xs line" onClick={() => onEdit(r)}>変更</button>}
            {!compact && <button class="btn xs ghost danger-text" onClick={() => stop(r, info)}>停止</button>}
          </div>
        );
      })}
    </div>
  );
}

function ShiftShareSheet(props) {
  const { month = todayLocal(), dates } = props;
  const rules = myRules();
  const { groups, people } = candidateTargets();
  const [edit, setEdit] = useState(null); // 変更中のルール
  const [open, setOpen] = useState(!rules.length || !!props.dates || !!props.target);
  const [targets, setTargets] = useState(() => (props.target ? [props.target] : []));
  const [level, setLevel] = useState('full');
  const [period, setPeriod] = useState('month'); // month | range | all
  const [range, setRange] = useState(() => monthRange(month));
  const [auto, setAuto] = useState(true);
  const [place, setPlace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const mLabel = `${parts(month)[1]}月`;

  if (!S.me) {
    return (
      <Sheet {...props} title="シフトを共有">
        <p style="margin:0 2px 14px">シフトを恋人や家族と共有するには、アカウントの登録（無料）が必要です。いま端末に入っている予定とシフトは、登録してもそのまま残ります。</p>
        <button class="btn primary block" onClick={() => { closeSheet(); setTimeout(() => openAuth({ mode: 'register' }), 240); }}><Icon name="user" size={18} />登録・ログイン</button>
      </Sheet>
    );
  }
  if (!groups.length && !people.length) {
    return (
      <Sheet {...props} title="シフトを共有">
        <p style="margin:0 2px 14px">まだ共有できる相手がいません。「共有」タブでグループを作って、相手を招待してください。招待した相手が参加すると、ここから共有先に選べます。</p>
        <button class="btn primary block" onClick={() => { closeSheet(); setUi({ tab: 'share' }); }}><Icon name="users" size={18} />共有タブを開く</button>
      </Sheet>
    );
  }

  const startEdit = (r) => {
    setEdit(r);
    setTargets([{ type: r.type, id: r.id }]);
    setLevel(r.level);
    setAuto(r.auto);
    setPlace(r.place);
    if (r.auto) setPeriod(r.from ? 'month' : 'all');
    else if (!r.from) setPeriod('all');
    else { setPeriod('range'); setRange({ from: r.from, to: r.to || r.from }); }
    if (r.auto && r.from) setRange({ from: r.from, to: r.from });
    setOpen(true);
    setErr('');
  };
  const toggle = (t) => setTargets((a) => (a.some((x) => sameT(x, t)) ? a.filter((x) => !sameT(x, t)) : [...a, t]));

  // 選んだ内容 → 期間
  const resolve = () => {
    if (period === 'all') return { from: null, to: auto ? null : lastShiftDate() };
    if (period === 'month') {
      const r = monthRange(edit && edit.auto && edit.from ? edit.from : month);
      return { from: r.from, to: auto ? null : r.to };
    }
    return { from: range.from, to: auto ? null : range.to };
  };
  const summary = () => {
    const p = resolve();
    const names = targets.map(targetInfo).filter(Boolean).map((x) => x.name).join('・');
    if (!names) return '';
    const when = auto
      ? (p.from ? `${parts(p.from)[1]}月${parts(p.from)[2]}日以降のシフトを、今後登録する分も含めて` : '登録済みのすべてのシフトと、今後登録するシフトを')
      : period === 'all' ? '登録済みのすべてのシフトを' : `${periodLabel({ from: p.from, to: p.to })}のシフトを`;
    return `${names}に、${when}「${levelLabel(level)}」で共有します。`;
  };

  const save = async () => {
    if (!targets.length) { setErr('共有する相手を選んでください'); return; }
    const p = resolve();
    if (period === 'range' && (!p.from || (!auto && (!p.to || p.to < p.from)))) { setErr('期間を正しく選んでください'); return; }
    if (period === 'all' && !auto && !p.to) { setErr('まだシフトが登録されていません。「今後のシフトも自動で共有」をオンにしてください'); return; }
    setBusy(true); setErr('');
    try {
      await shareShifts({ targets, level, from: p.from, to: p.to, auto, place: level === 'full' && place }, { merge: !edit });
      toast(edit ? '共有の設定を変更しました' : 'シフトを共有しました');
      setEdit(null); setTargets([]); setOpen(false);
      if (props.onDone) props.onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Sheet {...props} title="シフトを共有" label="シフトの共有設定" footer={open ? <>
      {(rules.length > 0 || edit) && <button class="btn" onClick={() => { setOpen(false); setEdit(null); setTargets([]); }}>やめる</button>}
      <button class="btn primary" onClick={save} disabled={busy}><Icon name="check" size={18} />{busy ? '保存中…' : edit ? '変更を保存' : '共有する'}</button>
    </> : null}>
      {rules.length > 0 && (
        <>
          <div class="lb small" style="font-weight:700;margin:0 2px 4px">いま共有している相手</div>
          <ShareList onEdit={startEdit} />
          {!open && <button class="btn line block" style="margin-top:12px" onClick={() => { setOpen(true); setEdit(null); setTargets([]); }}><Icon name="plus" size={17} />共有する相手を追加</button>}
        </>
      )}
      {rules.length === 0 && !open && <p class="muted small">いまは誰にも共有していません（シフトは自分だけが見られます）。</p>}

      {open && (
        <div class="share-form">
          {rules.length > 0 && <div class="sep" />}
          <div class="field"><span class="lb"><Icon name="users" size={15} />共有する相手{edit ? '' : '（複数選べます）'}</span>
            {edit ? (
              (() => { const info = targetInfo(edit); return info ? <div class="chip on" style={colorVars(info.color)}>{info.name}</div> : null; })()
            ) : (
              <div class="chips">
                {groups.map((t) => { const info = targetInfo(t); const on = targets.some((x) => sameT(x, t)); return info && (
                  <button class={'chip' + (on ? ' on' : '')} style={colorVars(info.color)} onClick={() => toggle(t)} aria-pressed={on}><Icon name={info.icon} size={15} />{info.name}<small class="muted">（{info.group.members.length}人）</small></button>
                ); })}
                {people.map((t) => { const info = targetInfo(t); const on = targets.some((x) => sameT(x, t)); return info && (
                  <button class={'chip' + (on ? ' on' : '')} style={colorVars(info.color)} onClick={() => toggle(t)} aria-pressed={on}><Avatar p={info.person} size="sm" />{info.name}</button>
                ); })}
              </div>
            )}
          </div>

          <div class="field"><span class="lb"><Icon name="eye" size={15} />共有する情報</span>
            <div class="opts" role="radiogroup">
              {LEVELS.map((x) => (
                <button class={'opt' + (level === x.v ? ' on' : '')} role="radio" aria-checked={level === x.v} onClick={() => setLevel(x.v)}>
                  <span class="dot" />
                  <span class="grow"><b>{x.l}</b><span class="ex">{x.ex.map((t) => <i>{t}</i>)}</span></span>
                </button>
              ))}
            </div>
            {level === 'full' && (
              <label class="rowi" style="min-height:44px;border:0;padding:6px 2px 0"><span class="grow"><div class="small">勤務先（シフトの場所）も共有する</div></span><Switch checked={place} onChange={setPlace} label="勤務先も共有" /></label>
            )}
            <p class="hint">勤務先・メモ・読み取りに使ったシフト表の画像は共有しません{level === 'full' ? '（勤務先は上でオンにした場合のみ）' : ''}。</p>
          </div>

          <div class="field"><span class="lb"><Icon name="cal" size={15} />共有する期間</span>
            <Seg block value={period} onChange={setPeriod} options={auto
              ? [{ v: 'month', l: `${mLabel}から` }, { v: 'range', l: '日付を指定' }, { v: 'all', l: 'すべて' }]
              : [{ v: 'month', l: `${mLabel}分` }, { v: 'range', l: '期間を指定' }, { v: 'all', l: '登録済みのすべて' }]} />
            {period === 'range' && (
              <div class="row" style="margin-top:8px">
                <input type="date" class="input grow" value={range.from} onInput={(e) => setRange({ ...range, from: e.currentTarget.value })} aria-label="開始日" />
                {!auto && <><span class="muted">〜</span><input type="date" class="input grow" value={range.to} onInput={(e) => setRange({ ...range, to: e.currentTarget.value })} aria-label="終了日" /></>}
                {auto && <span class="muted small">から</span>}
              </div>
            )}
          </div>

          <label class="rowi auto-row">
            <span class="ibox sm" style={colorVars('green')}><Icon name="repeat" size={16} /></span>
            <span class="grow"><div class="ttl">今後のシフトも自動で共有</div><div class="sub">新しく登録・変更・削除したシフトや、AIで読み取ったシフトも、翌月以降まで自動で反映されます</div></span>
            <Switch checked={auto} onChange={setAuto} label="今後のシフトも自動で共有" />
          </label>

          {targets.length > 0 && <div class="share-summary"><Icon name="info" size={16} /><span>{summary()}{targets.some((t) => t.type === 'group') ? ' グループに共有すると、あとから参加したメンバーにも表示されます。' : ''}</span></div>}
          {err && <div class="err">{err}</div>}
          <p class="hint">シフトは相手の分まで複製せず、あなたのシフトを相手が見られるようにするだけです。共有はいつでも停止・変更でき、停止した相手は見られなくなります。</p>
        </div>
      )}
    </Sheet>
  );
}

// AI読み取りの確認画面で使う：共有先を選ぶ（任意）
export function ReaderShare({ dates, value, onChange }) {
  if (!S.me) return null;
  const { groups, people } = candidateTargets();
  if (!groups.length && !people.length) return null;
  const covering = myRules().filter((r) => dates.some((d) => (!r.from || d >= r.from) && (r.auto || !r.to || d <= r.to)));
  const coveredNames = covering.map(targetInfo).filter(Boolean).map((x) => x.name);
  const all = [...groups, ...people].filter((t) => !covering.some((r) => sameT(r, t)));
  const toggle = (t) => onChange({ ...value, targets: value.targets.some((x) => sameT(x, t)) ? value.targets.filter((x) => !sameT(x, t)) : [...value.targets, t] });
  return (
    <div class="reader-share">
      <div class="lb small" style="font-weight:700;display:flex;align-items:center;gap:6px"><Icon name="users" size={15} />共有</div>
      {coveredNames.length > 0 && <p class="small" style="margin:4px 2px 6px">登録すると <b>{coveredNames.join('・')}</b> にも自動で共有されます。</p>}
      {all.length > 0 && (
        <>
          <div class="small muted" style="margin:4px 2px 6px">{coveredNames.length ? 'ほかにも共有する相手（任意）' : '共有する相手を選ぶ（任意・選ばなければ自分だけ）'}</div>
          <div class="chips">
            {all.map((t) => { const info = targetInfo(t); const on = value.targets.some((x) => sameT(x, t)); return info && (
              <button class={'chip' + (on ? ' on' : '')} style={colorVars(info.color)} onClick={() => toggle(t)} aria-pressed={on}>
                {t.type === 'user' ? <Avatar p={info.person} size="sm" /> : <Icon name={info.icon} size={15} />}{info.name}
              </button>
            ); })}
          </div>
          {value.targets.length > 0 && (
            <>
              <select class="input" style="width:100%;margin-top:10px" value={value.level} onChange={(e) => onChange({ ...value, level: e.currentTarget.value })} aria-label="共有する情報">
                {LEVELS.map((x) => <option value={x.v}>{x.l}</option>)}
              </select>
              <label class="rowi" style="border:0;min-height:44px;padding:6px 2px 0"><span class="grow"><div class="small">今後のシフトも自動で共有</div></span><Switch checked={value.auto} onChange={(v) => onChange({ ...value, auto: v })} label="今後のシフトも自動で共有" /></label>
            </>
          )}
        </>
      )}
    </div>
  );
}
void myId;
