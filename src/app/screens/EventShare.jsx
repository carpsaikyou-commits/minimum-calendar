// 予定のまとめて共有（すべての予定の内容／予定の有無だけ）と、相手の画面での見え方のプレビュー
// 予定は相手の分まで複製せず、ルールだけをサーバーに保存する。相手は本人の予定を権限に基づいて参照する。
import { useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, setUi, toast, emit, persist } from '../lib/store.js';
import { put, del } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, Avatar, confirmDialog } from '../ui.jsx';
import { colorVars } from '../lib/defaults.js';
import { isMine, hm } from '../lib/cal.js';
import { todayLocal, parts, WD, dow } from '../../shared/dates.js';
import { targetInfo, candidateTargets } from '../lib/shiftShare.js';
import { openAuth } from './Auth.jsx';

export const EV_LEVELS = [
  { v: 'full', l: 'すべての予定の内容', d: '予定名・時間・場所・メモ（予定ごとに隠した項目は見せません）' },
  { v: 'busy', l: '空き時間と予定の有無だけ', d: '「予定あり」と時間だけ。予定名や場所は見せません' },
];
export const evLevelLabel = (v) => (EV_LEVELS.find((x) => x.v === v) || EV_LEVELS[1]).l;
export const myEventRules = () => (S.eventRules && S.eventRules.mine) || [];
export const eventRulesIncoming = () => (S.eventRules && S.eventRules.incoming) || [];
export const ruleNames = (rules = myEventRules()) => rules.map(targetInfo).filter(Boolean).map((x) => x.name);

export function openEventShare(opts = {}) { openSheet(EventShareSheet, opts); }

const sameT = (a, b) => a.type === b.type && a.id === b.id;
async function saveRules(targets, level) {
  const d = await put('/api/event-rules', { targets, level });
  S.eventRules = { ...S.eventRules, mine: d.mine };
  persist(); emit();
}
async function stopRule(t) {
  const d = await del(`/api/event-rules?type=${encodeURIComponent(t.type)}&id=${encodeURIComponent(t.id)}`);
  S.eventRules = { ...S.eventRules, mine: d.mine };
  persist(); emit();
}

// 次の自分の予定（プレビューの見本に使う）
function sampleEvent() {
  const today = todayLocal();
  const list = Object.values(S.events).filter((e) => isMine(e) && e.kind === 'event' && !e.allDay && e.date >= today && !(e.meta && e.meta.noShare)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return list[0] || { title: 'ディナー', date: today, start: '19:00', end: '21:00', loc: '駅前のレストラン', memo: '予約は19時', meta: {} };
}

// 相手の画面での見え方（予定1件）
export function PartnerPreview({ ev, level, who }) {
  const hide = (ev.meta && ev.meta.hide) || [];
  const [, m, d] = parts(ev.date || todayLocal());
  const time = ev.allDay ? '終日' : `${hm(ev.start)}〜${hm(ev.end)}`;
  const busy = level === 'busy';
  return (
    <div class="pv-card" aria-label={`${who || '相手'}の画面での見え方`}>
      <div class="pv-h"><Icon name="eye" size={14} />{who ? `${who}の画面での見え方` : '相手の画面での見え方'}</div>
      <div class="pv-ev">
        <span class="pv-d num">{m}/{d}<small>{WD[dow(ev.date || todayLocal())]}</small></span>
        <span class="pv-b">
          <b>{busy ? '予定あり' : ev.title || '（予定名）'}</b>
          <span class="pv-t num">{time}</span>
          {!busy && ev.loc && (hide.includes('loc') ? <span class="pv-x"><Icon name="lock" size={11} />場所は見せません</span> : <span class="pv-l"><Icon name="pin" size={11} />{ev.loc}</span>)}
          {!busy && ev.memo && (hide.includes('memo') ? <span class="pv-x"><Icon name="lock" size={11} />メモは見せません</span> : <span class="pv-l"><Icon name="note" size={11} />{String(ev.memo).slice(0, 40)}</span>)}
        </span>
      </div>
    </div>
  );
}

function EventShareSheet(props) {
  const rules = myEventRules();
  const { groups, people } = candidateTargets();
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(!rules.length || !!props.target);
  const [targets, setTargets] = useState(() => (props.target ? [props.target] : []));
  const [level, setLevel] = useState('busy');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (!S.me) {
    return (
      <Sheet {...props} title="予定をまとめて共有">
        <p style="margin:0 2px 14px">予定を恋人や家族と共有するには、アカウントの登録（無料）が必要です。いま端末に入っている予定は、登録してもそのまま残ります。</p>
        <button class="btn primary block" onClick={() => { closeSheet(); setTimeout(() => openAuth({ mode: 'register' }), 240); }}><Icon name="user" size={18} />登録・ログイン</button>
      </Sheet>
    );
  }
  if (!groups.length && !people.length) {
    return (
      <Sheet {...props} title="予定をまとめて共有">
        <p style="margin:0 2px 14px">まだ共有できる相手がいません。「共有」タブでグループを作って、相手を招待してください。</p>
        <button class="btn primary block" onClick={() => { closeSheet(); setUi({ tab: 'share' }); }}><Icon name="users" size={18} />共有タブを開く</button>
      </Sheet>
    );
  }
  const toggle = (t) => setTargets((a) => (a.some((x) => sameT(x, t)) ? a.filter((x) => !sameT(x, t)) : [...a, t]));
  const startEdit = (r) => { setEdit(r); setTargets([{ type: r.type, id: r.id }]); setLevel(r.level); setOpen(true); setErr(''); };
  const stop = async (r) => {
    const info = targetInfo(r);
    const ok = await confirmDialog({ title: '共有を停止しますか？', message: `${info ? info.name : '相手'}は、あなたの予定をまとめて見られなくなります（予定ごとに共有したものは、そのまま見られます）。`, ok: '停止する', danger: true });
    if (!ok) return;
    try { await stopRule(r); toast('共有を停止しました'); } catch (e) { toast(e.message, { error: true }); }
  };
  const save = async () => {
    if (!targets.length) { setErr('共有する相手を選んでください'); return; }
    setBusy(true); setErr('');
    try {
      await saveRules(targets, level);
      toast(edit ? '共有の設定を変更しました' : '予定を共有しました');
      setEdit(null); setTargets([]); setOpen(false);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const names = targets.map(targetInfo).filter(Boolean).map((x) => x.name).join('・');
  const sample = sampleEvent();

  return (
    <Sheet {...props} title="予定をまとめて共有" label="予定のまとめて共有の設定" footer={open ? <>
      {(rules.length > 0 || edit) && <button class="btn" onClick={() => { setOpen(false); setEdit(null); setTargets([]); }}>やめる</button>}
      <button class="btn primary" onClick={save} disabled={busy}><Icon name="check" size={18} />{busy ? '保存中…' : edit ? '変更を保存' : '共有する'}</button>
    </> : null}>
      {rules.length > 0 && (
        <>
          <div class="lb small" style="font-weight:700;margin:0 2px 4px">いま共有している相手</div>
          <div class="rows share-list">
            {rules.map((r) => {
              const info = targetInfo(r);
              if (!info) return null;
              return (
                <div class="rowi">
                  {r.type === 'user' ? <Avatar p={info.person} /> : <span class="ibox sm" style={colorVars(info.color)}><Icon name={info.icon} size={16} /></span>}
                  <div class="grow"><div class="ttl">{info.name}</div><div class="sub">{evLevelLabel(r.level)}・今後の予定も自動で共有</div></div>
                  <button class="btn xs line" onClick={() => startEdit(r)}>変更</button>
                  <button class="btn xs ghost danger-text" onClick={() => stop(r)}>停止</button>
                </div>
              );
            })}
          </div>
          {!open && (() => { const top = rules.find((r) => r.level === 'full') || rules[0]; const info = targetInfo(top); return <PartnerPreview ev={sample} level={top.level} who={info ? info.name : ''} />; })()}
          {!open && <button class="btn line block" style="margin-top:12px" onClick={() => { setOpen(true); setEdit(null); setTargets([]); }}><Icon name="plus" size={17} />共有する相手を追加</button>}
        </>
      )}
      {open && (
        <div class="share-form">
          {rules.length > 0 && <div class="sep" />}
          <p class="hint" style="margin:0 2px 10px">いまは予定ごとに「だれと共有するか」を選んでいます。ここでは、予定をひとつずつ選ばずに、まとめて共有できます。</p>
          <div class="field"><span class="lb"><Icon name="users" size={15} />共有する相手{edit ? '' : '（複数選べます）'}</span>
            {edit ? (() => { const info = targetInfo(edit); return info ? <div class="chip on" style={colorVars(info.color)}>{info.name}</div> : null; })() : (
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
          <div class="field"><span class="lb"><Icon name="eye" size={15} />共有する範囲</span>
            <div class="opts" role="radiogroup">
              {EV_LEVELS.map((x) => (
                <button class={'opt' + (level === x.v ? ' on' : '')} role="radio" aria-checked={level === x.v} onClick={() => setLevel(x.v)}>
                  <span class="dot" /><span class="grow"><b>{x.l}</b><span class="small muted">{x.d}</span></span>
                </button>
              ))}
            </div>
          </div>
          <PartnerPreview ev={sample} level={level} who={names ? names.split('・')[0] : ''} />
          {names && <div class="share-summary"><Icon name="info" size={16} /><span>{names}に、登録済みと今後の予定を「{evLevelLabel(level)}」で共有します。{targets.some((t) => t.type === 'group') ? 'グループに共有すると、あとから参加したメンバーにも表示されます。' : ''}</span></div>}
          {err && <div class="err">{err}</div>}
          <ul class="hint share-notes">
            <li>シフトは含みません（シフトは「シフト」画面の「共有」で設定します）。</li>
            <li>ほかのカレンダーから購読・連携で取り込んだ予定は含みません。</li>
            <li>見せたくない予定は、予定ごとに「まとめて共有に含めない」を選べます。メモ・場所も予定ごとに隠せます。</li>
            <li>予定は相手の分まで複製しません。停止すると、相手はすぐに見られなくなります。</li>
          </ul>
        </div>
      )}
    </Sheet>
  );
}
