// 日程調整：候補日を出して、みんなの都合を聞く。主催者が日程を決めると、予定として登録・共有される
// ・グループやメンバーにはアカウントで聞く（共有タブの中から使う。新しいタブは増やさない）
// ・アカウントのない人には招待リンク（任意で合言葉）。リンクの人には、ほかの人の名前や回答を見せず、集計だけを見せる
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, pull, toast, groupById, peopleMap } from '../lib/store.js';
import { get, post, put, patch, del } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, openMenu, confirmDialog, Switch, Avatar, Chara, CHARA_OK, CHARA_WAVE, copyText } from '../ui.jsx';
import { colorVars, kindOf } from '../lib/defaults.js';
import { dayTone } from '../lib/cal.js';
import { todayLocal, addDays, parts, WD, dow, isDate, isTime } from '../../shared/dates.js';

const errToast = (e) => toast(e.message || 'エラーが発生しました', { error: true });
const ANS = [
  { v: 'yes', mark: '○', l: '参加できる' },
  { v: 'maybe', mark: '△', l: 'おそらく' },
  { v: 'no', mark: '×', l: '参加できない' },
];
export const jpDay = (d) => { const [, m, dd] = parts(d); return `${m}月${dd}日（${WD[dow(d)]}）`; };
const timeLabel = (o) => (o.start ? `${o.start}〜${o.end || ''}` : '終日');
const optText = (o) => `${jpDay(o.date)}　${timeLabel(o)}`;

// ---------- 共有タブの中の一覧 ----------
export function PollSection() {
  const list = S.polls || [];
  const open = list.filter((p) => p.status === 'open');
  const done = list.filter((p) => p.status !== 'open').slice(0, 3);
  const st = (p) => (p.status === 'decided' ? '決定' : p.status === 'closed' ? '締め切り' : '受付中');
  return (
    <>
      <div class="sec"><h2>日程調整</h2><button class="btn xs primary" onClick={() => openPollCreate({})}><Icon name="plus" size={13} />つくる</button></div>
      {list.length ? (
        <div class="card" style="padding:2px 14px">
          {[...open, ...done].map((p) => (
            <button class="rowi" onClick={() => openPoll(p.id)}>
              <span class="ibox sm" style={p.status === 'open' ? 'background:var(--save-bg);color:var(--save)' : 'background:var(--bg2);color:var(--muted)'}><Icon name={p.status === 'decided' ? 'check' : 'calendar'} size={18} /></span>
              <span class="grow">
                <div class="ttl">{p.title}</div>
                <div class="sub">{p.isOwner ? 'あなたが主催' : `${p.owner}さんから`}・候補{p.options}件・{st(p)}</div>
              </span>
              {p.status === 'open' && !p.answered && <span class="poll-todo">未回答</span>}
              <Icon name="right" size={18} class="muted" />
            </button>
          ))}
        </div>
      ) : (
        <p class="hint" style="margin:0 6px">候補日を出して、みんなの都合を聞けます。アカウントのない人には、リンクで聞くこともできます。</p>
      )}
    </>
  );
}

export function openPoll(id, data) { openSheet(PollSheet, { pollId: id, data }); }
export function openPollCreate(pre) {
  if (!S.me) { toast('日程調整にはログインが必要です'); return; }
  openSheet(PollCreateSheet, pre || {});
}

// ---------- つくる ----------
function PollCreateSheet(props) {
  const people = peopleMap();
  const others = [...people.values()].filter((p) => !p.me);
  const today = todayLocal();
  const [title, setTitle] = useState(props.title || '');
  const [opts, setOpts] = useState(() => (props.options || []).slice(0, 30));
  const [nd, setNd] = useState(() => ({ date: addDays(today, 7), timed: true, start: '19:00', end: '22:00' }));
  const [groups, setGroups] = useState(() => (props.groupId ? [props.groupId] : []));
  const [members, setMembers] = useState(() => (props.members || []).filter((id) => people.has(id) && id !== S.me.id));
  const [link, setLink] = useState(!others.length);
  const [pass, setPass] = useState('');
  const [memo, setMemo] = useState('');
  const [place, setPlace] = useState('');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const key = (o) => `${o.date}|${o.start || ''}|${o.end || ''}`;
  const add = () => {
    if (!isDate(nd.date)) { setErr('日付を選んでください'); return; }
    if (nd.timed && (!isTime(nd.start) || (nd.end && !isTime(nd.end)))) { setErr('時刻を正しく入力してください'); return; }
    const o = { date: nd.date, start: nd.timed ? nd.start : null, end: nd.timed ? nd.end || null : null };
    if (opts.some((x) => key(x) === key(o))) { setErr('同じ候補がすでにあります'); return; }
    if (opts.length >= 30) { setErr('候補は30件までです'); return; }
    setErr('');
    setOpts([...opts, o].sort((a, b) => key(a).localeCompare(key(b))));
    setNd({ ...nd, date: addDays(nd.date, 1) });
  };
  const toggleG = (id) => setGroups((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleM = (id) => setMembers((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const create = async () => {
    if (!title.trim()) { setErr('タイトルを入力してください'); return; }
    if (!opts.length) { setErr('候補日を1つ以上追加してください'); return; }
    if (!groups.length && !members.length && !link) { setErr('だれに聞くかを選ぶか、リンクで聞くをオンにしてください'); return; }
    setBusy(true);
    setErr('');
    try {
      const r = await post('/api/polls', { title: title.trim(), options: opts, targets: { groups, members }, link, passcode: link ? pass.trim() : '', memo, place });
      pull();
      closeSheet();
      toast('日程調整をつくりました', { chara: CHARA_OK });
      setTimeout(() => openPoll(r.id, r), 240);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Sheet {...props} full title="日程調整をつくる" footer={<button class="btn primary" onClick={create} disabled={busy}><Icon name="check" size={18} />{busy ? 'つくっています…' : 'つくって聞く'}</button>}>
      <label class="field"><span class="lb">なにをする？</span><input class="input" value={title} maxLength={60} placeholder="例：忘年会、ごはん" onInput={(e) => setTitle(e.currentTarget.value)} /></label>
      <div class="field"><span class="lb">候補日（{opts.length}件）</span>
        {opts.length > 0 && (
          <div class="poll-cands">
            {opts.map((o) => (
              <div class="poll-cand">
                <span class={'grow ' + dayTone(o.date)}>{jpDay(o.date)}</span><b class="num">{timeLabel(o)}</b>
                <button class="icon-btn sm" aria-label={`${optText(o)} を候補から外す`} onClick={() => setOpts(opts.filter((x) => x !== o))}><Icon name="x" size={16} /></button>
              </div>
            ))}
          </div>
        )}
        <div class="poll-add">
          <input type="date" class="input" value={nd.date} min={today} onInput={(e) => setNd({ ...nd, date: e.currentTarget.value })} aria-label="候補の日付" />
          <label class="row small" style="gap:8px"><Switch checked={nd.timed} onChange={(v) => setNd({ ...nd, timed: v })} label="時間を決める" /><span>時間を決める</span></label>
          {nd.timed && (
            <div class="row">
              <input type="time" class="input grow" value={nd.start} onInput={(e) => setNd({ ...nd, start: e.currentTarget.value })} aria-label="開始" />
              <span class="muted">〜</span>
              <input type="time" class="input grow" value={nd.end} onInput={(e) => setNd({ ...nd, end: e.currentTarget.value })} aria-label="終了" />
            </div>
          )}
          <button class="btn line block" onClick={add}><Icon name="plus" size={16} />候補に追加</button>
        </div>
        <p class="hint" style="margin-top:6px">「みんなの空き日をさがす」の結果から、候補をまとめて入れることもできます。</p>
      </div>
      <div class="field"><span class="lb">だれに聞く？</span>
        {S.groups.length > 0 && <div class="chips" style="margin-bottom:8px">{S.groups.map((g) => <button class={'chip' + (groups.includes(g.id) ? ' on' : '')} style={colorVars(g.color || kindOf(g.kind).color)} aria-pressed={groups.includes(g.id)} onClick={() => toggleG(g.id)}><Icon name={kindOf(g.kind).icon} size={14} />{g.name}</button>)}</div>}
        {others.length > 0 && <div class="chips">{others.filter((p) => !groups.some((gid) => (groupById(gid)?.members || []).some((m) => m.id === p.id))).map((p) => <button class={'chip' + (members.includes(p.id) ? ' on' : '')} style={colorVars(p.color)} aria-pressed={members.includes(p.id)} onClick={() => toggleM(p.id)}><Avatar p={p} size="sm" />{p.name}</button>)}</div>}
        <label class="rowi" style="border:0">
          <span class="grow"><div class="ttl">アカウントがない人にもリンクで聞く</div><div class="sub">リンクを知っている人は、名前を入れて回答できます。いつでも無効にできます</div></span>
          <Switch checked={link} onChange={setLink} label="リンクで聞く" />
        </label>
        {link && <label class="field" style="margin:0"><span class="lb">合言葉（任意）</span><input class="input" value={pass} maxLength={20} placeholder="例：さくら　※リンクと別に伝えてください" onInput={(e) => setPass(e.currentTarget.value)} /></label>}
      </div>
      {more ? (
        <>
          <label class="field"><span class="lb">場所</span><input class="input" value={place} maxLength={100} placeholder="例：渋谷" onInput={(e) => setPlace(e.currentTarget.value)} /></label>
          <label class="field"><span class="lb">メモ</span><textarea class="input" rows={3} value={memo} maxLength={500} onInput={(e) => setMemo(e.currentTarget.value)} /></label>
        </>
      ) : <button class="link-btn" onClick={() => setMore(true)}>＋ 場所・メモを入れる</button>}
      {err && <div class="err">{err}</div>}
    </Sheet>
  );
}

// ---------- 見る・答える・決める ----------
function PollSheet(props) {
  const [d, setD] = useState(props.data || null);
  const [err, setErr] = useState('');
  const [comment, setComment] = useState(null);
  const [pc, setPc] = useState(null);
  const seq = useRef(0);
  const sendQ = useRef(Promise.resolve());
  const people = peopleMap();
  const load = async () => {
    try { setD(await get(`/api/polls/${props.pollId}`)); } catch (e) { setErr(e.message); }
  };
  useEffect(() => { load(); }, [props.pollId]);
  if (!d) return <Sheet {...props} full title="日程調整">{err ? <div class="err">{err}</div> : <p class="hint">読み込んでいます…</p>}</Sheet>;

  const mine = d.voters.find((v) => v.isMe);
  const myAns = (mine && mine.answers) || {};
  const open = d.status === 'open';
  const decided = d.options.find((o) => o.id === d.decided);
  // 聞いた相手のうち、まだ答えていない人
  const asked = new Set(d.targets.members);
  for (const gid of d.targets.groups) for (const m of groupById(gid)?.members || []) asked.add(m.id);
  asked.add(d.owner.id);
  const answered = new Set(d.voters.filter((v) => v.userId && Object.keys(v.answers).length).map((v) => v.userId));
  const pending = [...asked].filter((id) => !answered.has(id));

  const answer = async (oid, v) => {
    const next = { ...myAns, [oid]: myAns[oid] === v ? undefined : v };
    Object.keys(next).forEach((k) => next[k] === undefined && delete next[k]);
    const n = ++seq.current;
    // 押した瞬間に表示を変える（通信は後ろで行う）
    setD({ ...d, voters: mine ? d.voters.map((x) => (x.isMe ? { ...x, answers: next } : x)) : [...d.voters, { id: 'u:' + S.me.id, kind: 'user', isMe: true, name: S.me.name, color: S.me.color, answers: next }] });
    // 続けて押したときに通信の順番が入れ替わらないよう、1つずつ順番に送る
    const body = { answers: next, comment: comment ?? (mine && mine.comment) ?? '' };
    sendQ.current = sendQ.current.then(async () => {
      try {
        const r = await put(`/api/polls/${d.id}/answer`, body);
        if (n === seq.current) { setD(r); pull(); }
      } catch (e) { errToast(e); load(); }
    });
  };
  const saveComment = async () => {
    try { setD(await put(`/api/polls/${d.id}/answer`, { answers: myAns, comment: comment || '' })); setComment(null); toast('ひとことを保存しました'); } catch (e) { errToast(e); }
  };
  const decide = async (o) => {
    const ok = await confirmDialog({ title: `${optText(o)} に決めますか？`, message: d.targets.groups.length || d.targets.members.length ? '予定として登録し、聞いたメンバーに共有します。通知をオンにしている人にはお知らせが届きます。' : '自分の予定として登録します。リンクで答えた人には、このページから結果を伝えてください。', ok: 'この日に決める' });
    if (!ok) return;
    try {
      const r = await post(`/api/polls/${d.id}/decide`, { optionId: o.id });
      setD(r);
      await pull();
      toast('日程を決めて、予定に登録しました', { chara: CHARA_OK });
    } catch (e) { errToast(e); }
  };
  const ownerMenu = () => openMenu(d.title, [
    open ? { label: '回答を締め切る', icon: 'lock', onClick: async () => { try { setD(await patch(`/api/polls/${d.id}`, { status: 'closed' })); pull(); } catch (e) { errToast(e); } } }
      : d.status === 'closed' ? { label: '回答の受付を再開する', icon: 'refresh', onClick: async () => { try { setD(await patch(`/api/polls/${d.id}`, { status: 'open' })); pull(); } catch (e) { errToast(e); } } } : null,
    { label: '日程調整を削除', icon: 'trash', danger: true, onClick: async () => {
      if (!(await confirmDialog({ title: '日程調整を削除しますか？', message: '回答もすべて消えます。決めた日の予定は残ります。', ok: '削除', danger: true }))) return;
      try { await del(`/api/polls/${d.id}`); closeSheet(); pull(); toast('削除しました'); } catch (e) { errToast(e); }
    } },
  ].filter(Boolean));
  const linkAct = async (body, msg) => { try { setD(await patch(`/api/polls/${d.id}`, body)); toast(msg); } catch (e) { errToast(e); } };

  const voterName = (v) => (v.isMe ? '自分' : v.name + (v.kind === 'guest' ? '（リンク）' : ''));
  const best = new Set(d.best);
  return (
    <Sheet {...props} full title="日程調整" head={<div class="row" style="gap:8px;min-width:0"><h2 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{d.title}</h2>{d.isOwner && <button class="icon-btn" aria-label="メニュー" onClick={ownerMenu}><Icon name="dots" size={20} /></button>}</div>}>
      <p class="small muted" style="margin:0 2px 10px">{d.isOwner ? 'あなたが主催' : `${d.owner.name}さんの日程調整`}・{open ? '受付中' : d.status === 'decided' ? '日程が決まりました' : '締め切りました'}</p>
      {(d.place || d.memo) && <div class="card" style="padding:10px 14px;margin-bottom:12px">{d.place && <div class="small"><Icon name="pin" size={14} /> {d.place}</div>}{d.memo && <div class="small" style="white-space:pre-wrap;margin-top:4px">{d.memo}</div>}</div>}
      {decided && (
        <div class="notice ok" style="margin-bottom:12px"><Icon name="check" size={18} /><div><b>{optText(decided)}</b> に決まりました{d.isOwner && d.eventId && S.events[d.eventId] ? <><br /><button class="link-btn" onClick={() => import('./EventSheet.jsx').then(({ openEvent }) => openEvent(S.events[d.eventId], decided.date))}>予定を開く</button></> : null}</div></div>
      )}
      {open && <p class="hint" style="margin:0 2px 10px">候補ごとに、○ 参加できる／△ おそらく／× 参加できない をタップしてください。押すとすぐ保存されます。</p>}
      <div class="poll-opts">
        {d.options.map((o) => {
          const c = d.counts[o.id] || { yes: 0, maybe: 0, no: 0 };
          const by = (v) => d.voters.filter((x) => x.answers[o.id] === v).map(voterName);
          return (
            <div class={'poll-opt' + (best.has(o.id) && !decided ? ' best' : '') + (d.decided === o.id ? ' decided' : '')}>
              <div class="po-h">
                <span class={'po-d ' + dayTone(o.date)}>{jpDay(o.date)}</span><b class="num">{timeLabel(o)}</b>
                {best.has(o.id) && !decided && <span class="po-best"><Icon name="star" size={12} />いちばん集まりやすい</span>}
                {d.decided === o.id && <span class="po-best"><Icon name="check" size={12} />決定</span>}
              </div>
              <div class="po-c">
                <span>○ {c.yes}</span><span>△ {c.maybe}</span><span>× {c.no}</span>
              </div>
              {(c.yes + c.maybe + c.no > 0) && (
                <div class="po-who small">
                  {ANS.map((a) => { const n = by(a.v); return n.length ? <div><span class={'po-m ' + a.v}>{a.mark}</span>{n.join('、')}</div> : null; })}
                </div>
              )}
              {open && (
                <div class="po-ans" role="group" aria-label={`${optText(o)} の回答`}>
                  {ANS.map((a) => <button class={'po-a ' + a.v + (myAns[o.id] === a.v ? ' on' : '')} aria-pressed={myAns[o.id] === a.v} onClick={() => answer(o.id, a.v)}><span class="mk">{a.mark}</span>{a.l}</button>)}
                </div>
              )}
              {d.isOwner && d.status !== 'decided' && <button class="btn xs line" style="margin-top:8px" onClick={() => decide(o)}><Icon name="check" size={14} />この日に決める</button>}
            </div>
          );
        })}
      </div>
      {open && (
        <div class="field" style="margin-top:14px"><span class="lb">ひとこと（任意）</span>
          <div class="row"><input class="input grow" maxLength={200} value={comment ?? (mine && mine.comment) ?? ''} placeholder="例：20時からなら行けます" onInput={(e) => setComment(e.currentTarget.value)} />{comment != null && <button class="btn sm primary" onClick={saveComment}>保存</button>}</div>
        </div>
      )}
      {d.voters.some((v) => v.comment) && (
        <div class="card" style="padding:8px 14px;margin-top:10px">{d.voters.filter((v) => v.comment).map((v) => <div class="small" style="padding:4px 0"><b>{voterName(v)}</b>：{v.comment}</div>)}</div>
      )}
      {pending.length > 0 && <p class="small muted" style="margin:12px 2px 0">未回答：{pending.map((id) => (id === S.me.id ? '自分' : people.get(id)?.name || '')).filter(Boolean).join('、')}</p>}
      {d.isOwner && (
        <div class="card" style="padding:12px 14px;margin-top:16px">
          <div class="row" style="gap:6px;font-weight:700;margin-bottom:6px"><Icon name="link" size={16} />リンクで聞く</div>
          {d.linkOn && d.link ? (
            <>
              <div class="row"><input class="input grow" readOnly value={d.link} aria-label="招待リンク" onFocus={(e) => e.currentTarget.select()} /><button class="btn sm primary" onClick={() => copyText(d.link).then(() => toast('リンクをコピーしました'))}>コピー</button></div>
              {pc != null && (
                <div class="row" style="margin-top:8px">
                  <input class="input grow" value={pc} maxLength={20} placeholder="新しい合言葉（空欄で解除）" aria-label="合言葉" onInput={(e) => setPc(e.currentTarget.value)} />
                  <button class="btn sm primary" onClick={() => { linkAct({ passcode: pc.trim() }, pc.trim() ? '合言葉を設定しました' : '合言葉を解除しました'); setPc(null); }}>保存</button>
                </div>
              )}
              <p class="hint" style="margin:6px 0 0">リンクを知っている人は、名前を入れて回答できます。ほかの人の名前や回答は表示されず、集計だけが見えます。{d.passcode ? '合言葉を設定しています。リンクとは別の方法で伝えてください。' : ''}</p>
              <div class="btn-row" style="margin-top:8px;flex-wrap:wrap">
                <button class="btn xs line" onClick={() => linkAct({ link: 'renew' }, '新しいリンクにしました。前のリンクは使えません')}>新しいリンクにする</button>
                <button class="btn xs line" onClick={() => setPc('')}>{d.passcode ? '合言葉を変える' : '合言葉をつける'}</button>
                <button class="btn xs line danger" onClick={() => linkAct({ link: 'off' }, 'リンクを無効にしました')}>リンクを無効にする</button>
              </div>
            </>
          ) : (
            <>
              <p class="hint" style="margin:0 0 8px">アカウントのない人にも、リンクで都合を聞けます。</p>
              <button class="btn xs line" onClick={() => linkAct({ link: 'on' }, 'リンクをつくりました')}><Icon name="link" size={14} />リンクをつくる</button>
            </>
          )}
        </div>
      )}
      <p class="hint" style="margin:14px 4px 0"><Icon name="lock" size={13} /> 回答は、主催者と、この日程調整を受け取ったメンバーにだけ表示されます。</p>
    </Sheet>
  );
}

// ---------- 招待リンク（アカウントなしで回答） ----------
const gkey = (token) => 'mc2_pg_' + token.slice(0, 16);
export function PollGuestSheet(props) {
  const token = props.token;
  const saved = (() => { try { return JSON.parse(localStorage.getItem(gkey(token)) || '{}'); } catch { return {}; } })();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [needPass, setNeedPass] = useState(false);
  const [pass, setPass] = useState(saved.pass || '');
  const [name, setName] = useState(saved.name || '');
  const [ans, setAns] = useState({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const load = async (pc = pass) => {
    setErr('');
    try {
      const r = await get(`/api/p/${token}`, { headers: { 'x-poll-pass': encodeURIComponent(pc || ''), 'x-guest-key': saved.key || '' } });
      setD(r);
      setNeedPass(false);
      if (r.me) { setAns(r.me.answers || {}); setComment(r.me.comment || ''); if (r.me.name) setName(r.me.name); }
    } catch (e) {
      if (e.status === 401) { setNeedPass(true); if (pc) setErr(e.message); } else setErr(e.message);
    }
  };
  useEffect(() => { load(); }, []);
  const submit = async () => {
    if (!name.trim()) { setErr('お名前を入力してください'); return; }
    if (!Object.keys(ans).length) { setErr('候補のどれかに回答してください'); return; }
    setBusy(true);
    setErr('');
    try {
      const r = await post(`/api/p/${token}/answer`, { name: name.trim(), answers: ans, comment, passcode: pass, key: saved.key || '' });
      const key = r.key || saved.key;
      try { localStorage.setItem(gkey(token), JSON.stringify({ key, name: name.trim(), pass })); } catch {}
      saved.key = key;
      setD(r);
      setDone(true);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const tap = (oid, v) => setAns((a) => { const n = { ...a }; if (n[oid] === v) delete n[oid]; else n[oid] = v; return n; });

  if (needPass) {
    return (
      <Sheet {...props} title="日程調整" footer={<button class="btn primary" onClick={() => load(pass)}>ひらく</button>}>
        <Chara src={CHARA_WAVE}>この日程調整には合言葉が必要です。主催者から聞いた合言葉を入力してください。</Chara>
        <label class="field" style="margin-top:14px"><span class="lb">合言葉</span><input class="input" value={pass} maxLength={20} onInput={(e) => setPass(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && load(pass)} /></label>
        {err && <div class="err">{err}</div>}
      </Sheet>
    );
  }
  if (!d) return <Sheet {...props} title="日程調整">{err ? <div class="empty"><img src={CHARA_WAVE} alt="" /><div class="t">ひらけませんでした</div>{err}</div> : <p class="hint">読み込んでいます…</p>}</Sheet>;
  const open = d.status === 'open';
  const decided = d.options.find((o) => o.id === d.decided);
  const best = new Set(d.best);
  return (
    <Sheet {...props} full title={d.title} footer={open && !done ? <button class="btn primary" onClick={submit} disabled={busy}><Icon name="check" size={18} />{busy ? '送っています…' : d.me ? '回答を更新する' : '回答する'}</button> : null}>
      <p class="small muted" style="margin:0 2px 10px">{d.owner}さんからの日程調整・{d.total}人が回答</p>
      {(d.place || d.memo) && <div class="card" style="padding:10px 14px;margin-bottom:12px">{d.place && <div class="small"><Icon name="pin" size={14} /> {d.place}</div>}{d.memo && <div class="small" style="white-space:pre-wrap;margin-top:4px">{d.memo}</div>}</div>}
      {decided && <div class="notice ok" style="margin-bottom:12px"><Icon name="check" size={18} /><div><b>{optText(decided)}</b> に決まりました</div></div>}
      {!decided && !open && <div class="notice" style="margin-bottom:12px"><Icon name="lock" size={18} /><div>回答の受付は締め切られています</div></div>}
      {done && <div class="notice ok" style="margin-bottom:12px"><Icon name="check" size={18} /><div>回答しました。このリンクから、あとで変更することもできます（この端末のブラウザに記録しています）。</div></div>}
      {open && !done && <p class="hint" style="margin:0 2px 10px">候補ごとに、○ 参加できる／△ おそらく／× 参加できない を選んでください。</p>}
      <div class="poll-opts">
        {d.options.map((o) => {
          const c = d.counts[o.id] || { yes: 0, maybe: 0, no: 0 };
          return (
            <div class={'poll-opt' + (best.has(o.id) && !decided ? ' best' : '') + (d.decided === o.id ? ' decided' : '')}>
              <div class="po-h">
                <span class={'po-d ' + dayTone(o.date)}>{jpDay(o.date)}</span><b class="num">{timeLabel(o)}</b>
                {best.has(o.id) && !decided && <span class="po-best"><Icon name="star" size={12} />いちばん集まりやすい</span>}
              </div>
              <div class="po-c"><span>○ {c.yes}</span><span>△ {c.maybe}</span><span>× {c.no}</span></div>
              {open && !done && (
                <div class="po-ans" role="group" aria-label={`${optText(o)} の回答`}>
                  {ANS.map((a) => <button class={'po-a ' + a.v + (ans[o.id] === a.v ? ' on' : '')} aria-pressed={ans[o.id] === a.v} onClick={() => tap(o.id, a.v)}><span class="mk">{a.mark}</span>{a.l}</button>)}
                </div>
              )}
              {done && ans[o.id] && <div class="small" style="margin-top:6px">あなた：{ANS.find((a) => a.v === ans[o.id]).mark} {ANS.find((a) => a.v === ans[o.id]).l}</div>}
            </div>
          );
        })}
      </div>
      {open && !done && (
        <>
          <label class="field" style="margin-top:14px"><span class="lb">お名前</span><input class="input" value={name} maxLength={20} placeholder="例：たけもと" autocomplete="nickname" onInput={(e) => setName(e.currentTarget.value)} /></label>
          <label class="field"><span class="lb">ひとこと（任意）</span><input class="input" value={comment} maxLength={200} onInput={(e) => setComment(e.currentTarget.value)} /></label>
        </>
      )}
      {done && open && <button class="btn line block" onClick={() => setDone(false)}>回答を変更する</button>}
      {err && <div class="err">{err}</div>}
      <p class="hint" style="margin:14px 4px 0"><Icon name="lock" size={13} /> お名前と回答は、主催者と、この日程調整を受け取ったメンバーに表示されます。ほかの回答者の名前は、このページには表示されません。</p>
    </Sheet>
  );
}
