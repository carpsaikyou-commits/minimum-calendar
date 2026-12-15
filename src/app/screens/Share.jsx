// 共有：グループ・招待・メンバー・職場のシフト表・みんなの空き日
import { useEffect, useState } from 'preact/hooks';
import qrcode from 'qrcode-generator';
import { Icon } from '../icons.jsx';
import { S, setUi, pull, toast, updateSettings, setDayMarks, groupById, peopleMap } from '../lib/store.js';
import { get, post, patch, del } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, openMenu, confirmDialog, Seg, Switch, Avatar, Chara, CHARA_OK, CHARA_WAVE, copyText, DateField, TimeField } from '../ui.jsx';
import { colorVars, GROUP_KINDS, kindOf, ROLES, COLOR_KEYS, pal } from '../lib/defaults.js';
import { dayLabel, shortDay, dayTone, hm, fmtMin, isMine, monthWeeks, evTitle } from '../lib/cal.js';
import { addDays, todayLocal, parts, ymd, addMonths, daysInMonth, WD, dow, pad, diffDays } from '../../shared/dates.js';
import { holidayName } from '../../shared/holidays.js';
import { newEvent } from './EventSheet.jsx';
import { openAuth } from './Auth.jsx';
import { openShiftShare } from './ShiftShare.jsx';
import { ruleShares, myRules, targetInfo, levelLabel } from '../lib/shiftShare.js';
import { openEventShare, myEventRules, evLevelLabel } from './EventShare.jsx';
import { PollSection, openPollCreate } from './Poll.jsx';
import { openWishes } from './Wishes.jsx';

const errToast = (e) => toast(e.message || 'エラーが発生しました', { error: true });

export function ShareScreen() {
  if (!S.me) {
    return (
      <div style="max-width:760px;margin:0 auto">
        <h1 class="page-title">共有</h1>
        <div class="card pinky" style="padding:20px 18px">
          <Chara src={CHARA_WAVE} lg>グループをつくると、恋人・家族・友達・職場の人と予定を共有できます。共有にはログインが必要です。</Chara>
          <div class="btn-row" style="margin-top:16px"><button class="btn primary" onClick={() => openAuth({})}>ログイン・新規登録</button></div>
        </div>
      </div>
    );
  }
  const today = todayLocal();
  const thisMonth = today.slice(0, 7);
  const [ty, tm] = parts(today);
  const [ny, nm0] = addMonths(ty, tm - 1, 1);
  const nextMonth = `${ny}-${pad(nm0 + 1)}`;
  const conf = S.settings.confirmedMonths || [];
  const toggleConf = (mk) => updateSettings({ confirmedMonths: conf.includes(mk) ? conf.filter((x) => x !== mk) : [...conf, mk].filter((x) => x >= thisMonth).slice(-6) });
  return (
    <div style="max-width:980px;margin:0 auto">
      <h1 class="page-title">共有</h1>
      <InviteBanners />
      <button class="card pinky ai-card" onClick={() => openSheet(AvailSheet, {})}>
        <span class="ibox" style="background:var(--save-bg);color:var(--save)"><Icon name="search" size={24} /></span>
        <span style="flex:1;min-width:0"><div class="t">みんなの空き日をさがす</div><div class="s">休みが合う日・仕事のあと・連休を一覧で</div></span>
        <Icon name="right" size={20} class="muted" />
      </button>
      <div class="sec"><h2>グループ</h2><button class="btn xs primary" onClick={() => openSheet(CreateGroupSheet, {})}><Icon name="plus" size={13} />つくる</button></div>
      {S.groups.length ? (
        <div class="groups">
          {S.groups.map((g) => {
            const k = kindOf(g.kind);
            return (
              <button class="card group-card" onClick={() => openGroup(g.id)}>
                <span class="ibox" style={colorVars(g.color || k.color)}><Icon name={k.icon} size={24} /></span>
                <span style="flex:1;min-width:0">
                  <div class="t">{g.name}</div>
                  <div class="s">{k.name}・{g.members.length}人・{g.myRole === 'owner' ? '管理者' : ROLES[g.myRole]?.name}{g.wishes && g.wishes.open ? <span class="wl">・<Icon name="star" size={11} />やりたいこと{g.wishes.open}</span> : null}</div>
                </span>
                <span class="avatars">{g.members.slice(0, 4).map((p) => <Avatar p={p} size="sm" />)}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div class="card" style="padding:20px 18px">
          <Chara src={CHARA_WAVE}>グループをつくって、大切な人を招待しましょう。予定ごとに「だれに見せるか」を選べます。</Chara>
          <div class="btn-row" style="margin-top:14px"><button class="btn primary" onClick={() => openSheet(CreateGroupSheet, {})}><Icon name="plus" size={18} />グループをつくる</button></div>
        </div>
      )}
      {S.groups.length > 0 && <BulkShareCard />}
      <PollSection />
      <div class="sec"><h2>あなたの空き状況</h2></div>
      <div class="card" style="padding:4px 14px">
        <p class="hint" style="margin:10px 2px 4px">予定が入っていない日は「未確認」として扱います。予定をすべて入力した月をオンにすると、予定のない日を「空き」として伝えます。</p>
        {[thisMonth, nextMonth].map((mk) => (
          <label class="rowi">
            <span class="grow"><div class="ttl">{Number(mk.slice(5))}月の予定はすべて入力済み</div><div class="sub">オンにすると、予定のない日を「空き」と判定します</div></span>
            <Switch checked={conf.includes(mk)} onChange={() => toggleConf(mk)} />
          </label>
        ))}
      </div>
      <p class="hint" style="margin:14px 6px 0"><Icon name="lock" size={13} /> 共有した予定は、選んだグループ・メンバーにだけ表示されます。ほかのグループに見えることはありません。</p>
    </div>
  );
}

// ---------- まとめて共有（予定・シフト）：ルールだけを保存し、相手は本人のデータを参照する ----------
function ruleLine(rules, label) {
  if (!rules.length) return 'まだ共有していません（予定ごとに選んだ相手にだけ見えます）';
  return rules.map((r) => { const t = targetInfo(r); return t ? `${t.name}（${label(r.level)}）` : null; }).filter(Boolean).join('・');
}
function BulkShareCard() {
  const ev = myEventRules();
  const sh = myRules();
  return (
    <>
      <div class="sec"><h2>まとめて共有</h2></div>
      <div class="card rows bulk-share">
        <button class="rowi" onClick={() => openEventShare({})} aria-label={`予定をまとめて共有：${ruleLine(ev, evLevelLabel)}`}>
          <span class="ibox sm" style="background:var(--rs-bg);color:var(--rs)"><Icon name="cal" size={17} /></span>
          <span class="grow"><div class="ttl">予定</div><div class="sub">{ruleLine(ev, evLevelLabel)}</div></span>
          <Icon name="right" size={18} class="muted" />
        </button>
        <button class="rowi" onClick={() => openShiftShare({})} aria-label={`シフトをまとめて共有：${ruleLine(sh, levelLabel)}`}>
          <span class="ibox sm" style="background:var(--save-bg);color:var(--save)"><Icon name="briefcase" size={17} /></span>
          <span class="grow"><div class="ttl">シフト</div><div class="sub">{ruleLine(sh, levelLabel)}</div></span>
          <Icon name="right" size={18} class="muted" />
        </button>
      </div>
    </>
  );
}

// ---------- 招待のお知らせ（メール宛て） ----------
export function InviteBanners() {
  if (!S.me || !S.invites.length) return null;
  return S.invites.map((inv) => (
    <div class="banner">
      <Icon name="mail" size={20} />
      <div class="grow"><b>{inv.inviter || 'だれか'}</b>さんから「{inv.group.name}」に招待されています</div>
      <button class="btn xs" onClick={async () => { try { await post(`/api/invites/${inv.id}/revoke`); await pull(true); toast('招待を断りました'); } catch (e) { errToast(e); } }}>断る</button>
      <button class="btn xs primary" onClick={async () => { try { await post(`/api/invites/${inv.id}/accept`); await pull(true); toast(`「${inv.group.name}」に参加しました`, { chara: CHARA_OK }); } catch (e) { errToast(e); } }}>参加</button>
    </div>
  ));
}

// ---------- グループをつくる ----------
const DEFAULT_NAMES = { couple: 'ふたり', family: '家族', friends: '友達', work: '職場', other: '' };
export function CreateGroupSheet(props) {
  const [kind, setKind] = useState('couple');
  const [name, setName] = useState(DEFAULT_NAMES.couple);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = (k) => { setKind(k); if (!touched) setName(DEFAULT_NAMES[k]); };
  const create = async () => {
    if (!name.trim()) { setErr('グループ名を入力してください'); return; }
    setBusy(true);
    try {
      const r = await post('/api/groups', { name: name.trim(), kind, color: kindOf(kind).color });
      await pull(true);
      closeSheet();
      setTimeout(() => openSheet(InviteCreateSheet, { groupId: r.id, created: true }), 240);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Sheet {...props} title="グループをつくる" footer={<button class="btn primary" onClick={create} disabled={busy}><Icon name="check" size={18} />つくる</button>}>
      <div class="field"><span class="lb">だれと共有する？</span>
        <div class="chips">
          {GROUP_KINDS.map((k) => <button class={'chip' + (kind === k.id ? ' on' : '')} style={colorVars(k.color)} onClick={() => pick(k.id)}><Icon name={k.icon} size={16} />{k.name}</button>)}
        </div>
      </div>
      <label class="field"><span class="lb">グループ名</span><input class="input" value={name} maxLength={30} placeholder="例：家族" onInput={(e) => { setName(e.currentTarget.value); setTouched(true); }} /></label>
      {kind === 'work' && <div class="notice" style="margin-bottom:12px"><Icon name="briefcase" size={18} /><div>職場グループでは、招待した人は「メンバー」として参加します。自分の予定やシフトは共有できますが、ほかの人の予定は編集できません。予定は最初から「予定ありのみ」で共有されるので、プライベートの内容は見えません。</div></div>}
      {err && <div class="err">{err}</div>}
    </Sheet>
  );
}

// ---------- グループの詳細 ----------
export function openGroup(id) { openSheet(GroupSheet, { groupId: id }); }

function GroupSheet(props) {
  const g = groupById(props.groupId);
  const [invites, setInvites] = useState(null);
  const [name, setName] = useState(g ? g.name : '');
  const canInvite = g && (g.myRole === 'owner' || g.myRole === 'editor');
  const loadInv = () => { if (canInvite) get(`/api/groups/${g.id}/invites`).then((r) => setInvites(r.invites)).catch(() => setInvites([])); };
  useEffect(loadInv, [props.groupId]);
  if (!g) return <Sheet {...props} title="グループ"><p class="muted">このグループは見つかりません。</p></Sheet>;
  const k = kindOf(g.kind);
  const owner = g.myRole === 'owner';

  const memberMenu = (m) => {
    if (!owner || m.id === S.me.id) return;
    openMenu(`${m.name}さん（${ROLES[m.role].name}）`, [
      ...Object.entries(ROLES).filter(([r]) => r !== m.role).map(([r, v]) => ({ icon: r === 'owner' ? 'crown' : r === 'editor' ? 'pen' : 'eye', label: `${v.name}にする`, onClick: async () => { try { await patch(`/api/groups/${g.id}/members/${m.id}`, { role: r }); await pull(true); toast('権限を変更しました'); } catch (e) { errToast(e); } } })),
      { icon: 'door', label: 'グループから外す', danger: true, onClick: async () => {
        if (!(await confirmDialog({ title: `${m.name}さんを外しますか？`, message: 'このグループに共有されていた予定は、おたがいに見えなくなります。', ok: '外す', danger: true }))) return;
        try { await del(`/api/groups/${g.id}/members/${m.id}`); await pull(true); toast('メンバーを外しました'); } catch (e) { errToast(e); }
      } },
    ]);
  };
  const leave = async () => {
    if (!(await confirmDialog({ title: `「${g.name}」から退出しますか？`, message: 'このグループに共有したあなたの予定は相手から見えなくなり、あなたもこのグループの予定を見られなくなります。', ok: '退出する', danger: true }))) return;
    try { await post(`/api/groups/${g.id}/leave`); closeSheet(); await pull(true); toast('グループから退出しました'); } catch (e) { errToast(e); }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `「${g.name}」を削除しますか？`, message: 'メンバー全員がこのグループの予定を見られなくなり、招待リンクも無効になります。各自の予定は消えません。', ok: '削除する', danger: true }))) return;
    try { await del(`/api/groups/${g.id}`); closeSheet(); await pull(true); toast('グループを削除しました'); } catch (e) { errToast(e); }
  };
  const rename = async () => {
    if (!name.trim() || name.trim() === g.name) return;
    try { await patch(`/api/groups/${g.id}`, { name: name.trim() }); await pull(true); toast('名前を変更しました'); } catch (e) { errToast(e); }
  };
  const revoke = async (inv) => {
    try { await post(`/api/invites/${inv.id}/revoke`); toast('招待リンクを無効にしました'); loadInv(); } catch (e) { errToast(e); }
  };

  return (
    <Sheet {...props} head={<h2 class="row" style="gap:10px"><span class="ibox sm" style={colorVars(g.color || k.color)}><Icon name={k.icon} size={17} /></span>{g.name}</h2>}>
      <div class="btn-row" style="margin-bottom:16px">
        <button class="btn sm line" onClick={() => { closeSheet(); setUi({ scope: g.id, hideMembers: [], tab: 'calendar' }); }}><Icon name="calendar" size={16} />カレンダー</button>
        <button class="btn sm line" onClick={() => openSheet(AvailSheet, { groupId: g.id })}><Icon name="search" size={16} />空き日</button>
        <button class="btn sm line" onClick={() => openRoster(g)}><Icon name="table" size={16} />シフト表</button>
        <button class="btn sm line" onClick={() => openWishes(g.id)}><Icon name="star" size={16} />やりたいこと{g.wishes && g.wishes.open ? <span class="cnt num">{g.wishes.open}</span> : null}</button>
      </div>
      <div class="set-h">メンバー（{g.members.length}人）</div>
      <div class="set-group">
        {g.members.map((m) => (
          <button class="set-row" onClick={() => memberMenu(m)} disabled={!owner || m.id === S.me.id} style="opacity:1">
            <Avatar p={m} />
            <span class="grow"><div class="t">{m.name}{m.id === S.me.id ? '（自分）' : ''}</div><div class="s">{ROLES[m.role].name}・{ROLES[m.role].desc}</div></span>
            {owner && m.id !== S.me.id && <Icon name="dots" size={18} class="muted" />}
          </button>
        ))}
      </div>
      {canInvite && (
        <>
          <div class="set-h" style="margin-top:20px">招待</div>
          <button class="btn primary block" onClick={() => openSheet(InviteCreateSheet, { groupId: g.id, onDone: loadInv })}><Icon name="plus" size={18} />メンバーを招待する</button>
          {invites && invites.length > 0 && (
            <div class="set-group" style="margin-top:10px">
              {invites.map((inv) => (
                <div class="set-row">
                  <span class="ibox sm"><Icon name={inv.email ? 'mail' : 'link'} size={16} /></span>
                  <span class="grow" style="min-width:0"><div class="t" style="font-size:.9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{inv.email || '招待リンク'}</div><div class="s">{ROLES[inv.role]?.name}として参加・{new Date(inv.expiresAt).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })}まで{inv.uses ? `・${inv.uses}人が参加` : ''}{!inv.mine ? `・${inv.byName}さんが作成` : ''}</div></span>
                  {inv.url && <button class="icon-btn" onClick={() => openSheet(InviteCreateSheet, { groupId: g.id, existing: inv })} aria-label="表示"><Icon name="qr" size={18} /></button>}
                  <button class="btn xs danger" onClick={() => revoke(inv)}>無効化</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {owner && (
        <>
          <div class="set-h" style="margin-top:20px">グループの設定</div>
          <div class="row"><input class="input grow" value={name} maxLength={30} onInput={(e) => setName(e.currentTarget.value)} aria-label="グループ名" /><button class="btn" onClick={rename} disabled={!name.trim() || name.trim() === g.name}>変更</button></div>
        </>
      )}
      <div class="btn-row" style="margin-top:22px">
        <button class="btn danger" onClick={leave}><Icon name="door" size={18} />退出する</button>
        {owner && <button class="btn danger" onClick={remove}><Icon name="trash" size={18} />グループを削除</button>}
      </div>
    </Sheet>
  );
}

// ---------- 招待をつくる・見せる ----------
function InviteCreateSheet(props) {
  const g = groupById(props.groupId);
  const [role, setRole] = useState(g ? g.defaultRole || (g.kind === 'work' ? 'viewer' : 'editor') : 'editor');
  const [email, setEmail] = useState('');
  const [inv, setInv] = useState(props.existing || null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!g) return null;
  const create = async (withEmail) => {
    setErr('');
    if (withEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setErr('メールアドレスを入力してください'); return; }
    setBusy(true);
    try {
      const r = await post(`/api/groups/${g.id}/invites`, { role, email: withEmail ? email.trim() : undefined });
      setInv(r);
      props.onDone && props.onDone();
      if (withEmail) {
        const body = `${S.me.name}さんから、ミニマムカレンダーの「${g.name}」への招待です。\n下のリンクから参加できます（このメールアドレスでログインしてください）。\n\n${r.url}`;
        location.href = `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(`「${g.name}」への招待`)}&body=${encodeURIComponent(body)}`;
      }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const text = inv ? `${S.me.name}さんから「${g.name}」への招待です。ミニマムカレンダーで予定を共有しましょう。\n${inv.url}` : '';
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: `「${g.name}」への招待`, text, url: inv.url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    if (await copyText(inv.url)) toast('リンクをコピーしました');
  };
  let qrSvg = '';
  if (inv && inv.url) {
    const q = qrcode(0, 'M');
    q.addData(inv.url);
    q.make();
    qrSvg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }
  return (
    <Sheet {...props} title={inv ? '招待リンク' : 'メンバーを招待'}>
      {props.created && <div style="margin-bottom:14px"><Chara src={CHARA_OK}>「{g.name}」ができました！さっそく招待してみましょう。</Chara></div>}
      {!inv ? (
        <>
          <div class="field"><span class="lb">参加した人の権限</span>
            <div class="rows">
              {['editor', 'viewer'].map((r) => (
                <button class="rowi" onClick={() => setRole(r)}>
                  <span class="grow"><div class="ttl">{ROLES[r].name}</div><div class="sub">{ROLES[r].desc}</div></span>
                  {role === r ? <Icon name="check" size={20} /> : <span style="width:20px" />}
                </button>
              ))}
            </div>
          </div>
          <button class="btn primary block lg" onClick={() => create(false)} disabled={busy}><Icon name="link" size={18} />招待リンクをつくる</button>
          <p class="hint" style="text-align:center">リンク・QRコード・LINEなどで送れます。14日間有効で、いつでも無効にできます。</p>
          <div class="set-h" style="margin-top:22px">メールアドレスで招待</div>
          <div class="row"><input class="input grow" type="email" inputmode="email" autocomplete="email" placeholder="相手のメールアドレス" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /><button class="btn" onClick={() => create(true)} disabled={busy}><Icon name="mail" size={18} />送る</button></div>
          <p class="hint">メールアプリが開きます（このアプリからメールを自動送信する機能はありません）。相手がこのメールアドレスでログインすると、アプリ内にも招待が表示されます。このリンクはその人しか使えません。</p>
          {err && <div class="err">{err}</div>}
        </>
      ) : (
        <>
          <div class="qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <div class="url-box" style="margin-top:12px"><span class="u">{inv.url}</span><button class="btn xs" onClick={async () => (await copyText(inv.url)) && toast('リンクをコピーしました')}><Icon name="copy" size={14} />コピー</button></div>
          <div class="btn-row" style="margin-top:12px">
            <button class="btn primary" onClick={share}><Icon name="share" size={18} />共有する</button>
            <a class="btn line" href={`https://line.me/R/share?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener">LINEで送る</a>
          </div>
          <p class="hint">{inv.email ? `${inv.email} の人だけが参加できます。` : 'リンクを知っている人はだれでも参加できます。'}{ROLES[inv.role]?.name}として参加します。{new Date(inv.expiresAt).toLocaleDateString('ja-JP')}まで有効です。不要になったら、グループの画面から無効にできます。</p>
        </>
      )}
    </Sheet>
  );
}

// ---------- 招待リンクを開いたとき ----------
export function InviteLanding(props) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get('/api/invites/lookup?token=' + encodeURIComponent(props.token)).then(setInfo).catch(() => setInfo({ state: 'error' }));
  useEffect(load, [props.token, S.me && S.me.id]);
  const accept = async () => {
    if (!S.me) { openAuth({ reason: '参加するには、ログインまたは新規登録をしてください。', onDone: () => setTimeout(load, 300) }); return; }
    setBusy(true);
    try {
      const r = await post('/api/invites/accept', { token: props.token });
      await pull(true);
      closeSheet();
      setUi({ scope: r.groupId, tab: 'calendar' });
      toast(`「${info.group.name}」に参加しました`, { chara: CHARA_OK });
    } catch (e) { errToast(e); load(); } finally { setBusy(false); }
  };
  const msg = { notfound: 'この招待リンクは見つかりませんでした。', revoked: 'この招待リンクは無効になっています。', expired: '招待の有効期限が切れています。招待した人に新しいリンクをもらってください。', used: 'この招待はすでに使われています。', error: '招待を確認できませんでした。通信環境を確認してください。' };
  return (
    <Sheet {...props} title="グループへの招待">
      {!info ? <p class="muted" style="text-align:center;padding:30px 0">確認しています…</p> : info.state !== 'ok' ? (
        <div class="empty"><img src={CHARA_WAVE} alt="" /><div class="t">参加できません</div>{msg[info.state] || msg.error}</div>
      ) : (
        <div class="invite-card">
          <span class="ibox" style={colorVars(info.group.color || kindOf(info.group.kind).color)}><Icon name={kindOf(info.group.kind).icon} size={30} /></span>
          <div class="kicker">{kindOf(info.group.kind).name}のグループ</div>
          <h2 style="margin:4px 0 6px">{info.group.name}</h2>
          <p class="muted small" style="margin:0 0 16px">{info.inviter}さんからの招待・メンバー{info.group.memberCount}人<br />{ROLES[info.role]?.name}として参加します（{ROLES[info.role]?.desc}）</p>
          {info.alreadyMember ? <button class="btn block" onClick={() => { closeSheet(); setUi({ scope: info.group.id, tab: 'calendar' }); }}>すでに参加しています。カレンダーを見る</button>
            : info.emailBound && S.me && !info.emailMatches ? <p class="err">この招待は別のメールアドレス宛てです。招待されたメールアドレスでログインしてください。</p>
            : <button class="btn primary block lg" onClick={accept} disabled={busy}>{S.me ? '参加する' : 'ログインして参加する'}</button>}
          <p class="hint" style="margin-top:14px">参加しても、あなたの予定が自動で共有されることはありません。予定ごとに共有するかを選べます。</p>
        </div>
      )}
    </Sheet>
  );
}

// ---------- 職場のシフト表（メンバー × 日付） ----------
export function openRoster(g, month) { openSheet(RosterSheet, { groupId: g.id, month: (month || S.ui.cursor).slice(0, 7) + '-01' }); }
function RosterSheet(props) {
  const g = groupById(props.groupId);
  const [cur, setCur] = useState(props.month);
  if (!g) return null;
  const [y, m] = parts(cur);
  const n = daysInMonth(y, m - 1);
  const days = Array.from({ length: n }, (_, i) => ymd(y, m - 1, i + 1));
  const today = todayLocal();
  const go = (k) => { const [ny, nm] = addMonths(y, m - 1, k); setCur(ymd(ny, nm, 1)); };
  // メンバーごとの、このグループに共有されたシフト
  const cell = new Map();
  let mineHidden = 0;
  for (const e of Object.values(S.events)) {
    if (!e.date.startsWith(cur.slice(0, 7))) continue;
    const isShift = e.kind === 'shift' || (e.busy && e.meta && 'isOff' in e.meta);
    if (!isShift) continue;
    const shared = (e.groups || []).includes(g.id) || (isMine(e) && e.kind === 'shift' && ruleShares(e, { type: 'group', id: g.id }));
    if (isMine(e) && !shared) mineHidden++;
    if (!shared && !isMine(e)) continue;
    cell.set(`${e.owner}|${e.date}`, { e, shared });
  }
  return (
    <Sheet {...props} full wide title={`${g.name} のシフト表`}>
      <div class="cal-head">
        <button class="icon-btn" onClick={() => go(-1)} aria-label="前の月"><Icon name="left" /></button>
        <div class="ym num">{y}年<span>{m}月</span></div>
        <button class="icon-btn" onClick={() => go(1)} aria-label="次の月"><Icon name="right" /></button>
      </div>
      <div class="roster">
        <table>
          <thead><tr><th class="nm">メンバー</th>{days.map((d) => <th class={dayTone(d) + (d === today ? ' today' : '')}><b>{parts(d)[2]}</b>{WD[dow(d)]}</th>)}</tr></thead>
          <tbody>
            {g.members.map((p) => (
              <tr>
                <td class="nm">{p.id === S.me.id ? '自分' : p.name}</td>
                {days.map((d) => {
                  const c = cell.get(`${p.id}|${d}`);
                  if (!c) return <td />;
                  const e = c.e;
                  if (e.busy) return <td><span class="sc busy">●</span></td>;
                  const off = e.meta && e.meta.isOff;
                  return <td title={`${evTitle(e)} ${e.allDay ? '' : hm(e.start) + '〜' + hm(e.end)}`}><span class={'sc' + (off ? ' off' : '')} style={{ ...colorVars(e.meta && e.meta.color || 'blue'), ...(c.shared ? {} : { opacity: 0.45 }) }}>{(e.meta && e.meta.short) || e.title.slice(0, 1)}</span></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="hint" style="margin-top:10px">メンバーがこのグループに共有したシフトだけが表示されます。●は「予定ありのみ」で共有されたシフトです。</p>
      {mineHidden > 0 && (
        <div class="notice pink" style="margin-top:10px"><Icon name="info" size={18} /><div class="grow">あなたのシフトのうち{mineHidden}件は、このグループに共有されていません（薄い表示）。
          <div style="margin-top:8px"><button class="btn sm" onClick={() => { closeSheet(); setTimeout(() => openShiftShare({ target: { type: 'group', id: g.id }, month: cur }), 240); }}><Icon name="share" size={15} />「{g.name}」にシフトを共有</button></div>
        </div></div>
      )}
    </Sheet>
  );
}

// ---------- みんなの空き日をさがす ----------
const isRestDay = (d) => dow(d) === 0 || dow(d) === 6 || !!holidayName(d);
const jpDay = (d) => { const [, m, dd] = parts(d); return `${m}月${dd}日（${WD[dow(d)]}）`; };
const hhmm = (min) => { const m = ((min % 1440) + 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const slotLabel = ([a, b]) => `${hhmm(a)}〜${b > 1440 ? '翌' : ''}${b === 1440 ? '24:00' : hhmm(b)}`;
function AvailSheet(props) {
  const people = peopleMap();
  const others = [...people.values()].filter((p) => !p.me);
  const g0 = groupById(props.groupId);
  const [sel, setSel] = useState(() => (g0 ? g0.members.map((m) => m.id).filter((id) => id !== S.me.id).slice(0, 29) : others.length === 1 ? [others[0].id] : []));
  const today = todayLocal();
  const [period, setPeriod] = useState('2m');
  const [mode, setMode] = useState('day'); // day | time | run
  const [win, setWin] = useState({ start: '18:00', end: '23:00' });
  const [minH, setMinH] = useState(2);
  const [minDays, setMinDays] = useState(2);
  const [incUnknown, setIncUnknown] = useState(false);
  const [dayKind, setDayKind] = useState('all'); // all | weekday | holiday
  const [custom, setCustom] = useState(() => ({ from: today, to: addDays(today, 30) }));
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const range = () => {
    if (period === 'm') { const [y, m] = parts(today); return [today, ymd(y, m - 1, daysInMonth(y, m - 1))]; }
    if (period === 'next') { const [y, m] = parts(today); const [ny, nm] = addMonths(y, m - 1, 1); return [ymd(ny, nm, 1), ymd(ny, nm, daysInMonth(ny, nm))]; }
    if (period === 'custom') return [custom.from < today ? today : custom.from, custom.to];
    return [today, addDays(today, period === '3m' ? 91 : 60)];
  };
  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(0, 29)));
  const search = async () => {
    if (!sel.length) { setErr('いっしょに予定を立てる人を選んでください'); return; }
    setErr('');
    setBusy(true);
    const [from, to] = range();
    if (!from || !to || to < from) { setErr('期間を正しく選んでください'); setBusy(false); return; }
    if (diffDays(from, to) > 92) { setErr('期間は3か月以内にしてください'); setBusy(false); return; }
    try {
      const body = { from, to, members: [S.me.id, ...sel], mode: mode === 'time' ? 'time' : 'day', minDays, includeUnknown: incUnknown };
      if (mode === 'time') Object.assign(body, { start: win.start, end: win.end, minMinutes: minH * 60 });
      setRes({ ...(await post('/api/availability', body)), q: { mode, minH, dayKind } });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const commonGroup = () => S.groups.find((g) => sel.every((id) => g.members.some((m) => m.id === id)));
  const makeEvent = (pre) => {
    const g = commonGroup();
    newEvent({ ...pre, ...(g ? { vis: 'groups', groups: [g.id], busyGroups: [] } : { vis: 'members', members: sel }) });
  };

  let items = [];
  if (res) {
    if (res.q.mode === 'run') items = res.runs.map((r) => ({ type: 'run', r }));
    else {
      const okDay = (d) => res.q.dayKind === 'all' || (res.q.dayKind === 'holiday') === isRestDay(d);
      const days = res.days.filter((d) => (d.level === 'all' || (incUnknown && d.level === 'maybe')) && okDay(d.date));
      // 時間帯で探したときは、空いている時間帯ごとに1行
      items = res.q.mode === 'time' ? days.flatMap((d) => d.common.map((c) => ({ type: 'slot', d, c }))) : days.map((d) => ({ type: 'day', d }));
    }
  }
  const name = (id) => (id === S.me.id ? '自分' : (people.get(id) || {}).name || '');
  const stLabel = { off: '休み', free: '空き', unknown: '未確認', partial: '一部空き', busy: '予定あり' };

  return (
    <Sheet {...props} full title="みんなの空き日をさがす">
      {!others.length ? (
        <div class="empty"><img src={CHARA_WAVE} alt="" /><div class="t">まだメンバーがいません</div>グループをつくって招待すると、空き日をさがせます。</div>
      ) : (
        <>
          <div class="field"><span class="lb">だれと？</span>
            <div class="chips" style="margin-bottom:8px">
              {S.groups.map((g) => <button class="chip dash" onClick={() => setSel(g.members.map((m) => m.id).filter((id) => id !== S.me.id).slice(0, 29))}><Icon name={kindOf(g.kind).icon} size={14} />{g.name}の全員</button>)}
            </div>
            <div class="chips">
              {others.map((p) => <button class={'chip' + (sel.includes(p.id) ? ' on' : '')} style={colorVars(p.color)} onClick={() => toggle(p.id)}><Avatar p={p} size="sm" />{p.name}</button>)}
            </div>
          </div>
          <div class="field"><span class="lb">いつ？</span>
            <Seg block value={period} onChange={setPeriod} options={[{ v: 'm', l: '今月' }, { v: 'next', l: '来月' }, { v: '2m', l: '2か月' }, { v: 'custom', l: '指定' }]} />
            {period === 'custom' && (
              <div class="row" style="margin-top:10px">
                <DateField class="input grow" value={custom.from} min={today} onInput={(e) => setCustom({ ...custom, from: e.currentTarget.value })} aria-label="いつから" />
                <span class="muted">〜</span>
                <DateField class="input grow" value={custom.to} min={custom.from} onInput={(e) => setCustom({ ...custom, to: e.currentTarget.value })} aria-label="いつまで" />
              </div>
            )}
            {mode !== 'run' && (
              <div class="row" style="margin-top:10px"><span class="small muted grow">曜日</span>
                <Seg value={dayKind} onChange={setDayKind} options={[{ v: 'all', l: 'すべて' }, { v: 'weekday', l: '平日' }, { v: 'holiday', l: '土日祝' }]} />
              </div>
            )}
          </div>
          <div class="field"><span class="lb">どんな空き？</span>
            <Seg block value={mode} onChange={setMode} options={[{ v: 'day', l: '1日あいてる' }, { v: 'time', l: '時間帯' }, { v: 'run', l: '連休' }]} />
            {mode === 'time' && (
              <>
                <div class="chips" style="margin-top:10px">
                  {[['仕事のあと', '18:00', '23:00'], ['昼', '11:00', '15:00'], ['夜', '19:00', '23:59'], ['一日中', '09:00', '22:00']].map(([l, s, e]) => <button class={'chip' + (win.start === s && win.end === e ? ' on' : '')} onClick={() => setWin({ start: s, end: e })}>{l}</button>)}
                </div>
                <div class="row" style="margin-top:10px">
                  <TimeField class="input grow" value={win.start} onInput={(e) => setWin({ ...win, start: e.currentTarget.value })} aria-label="開始" />
                  <span class="muted">〜</span>
                  <TimeField class="input grow" value={win.end} onInput={(e) => setWin({ ...win, end: e.currentTarget.value })} aria-label="終了" />
                </div>
                <div class="row" style="margin-top:10px"><span class="small muted grow">最低</span>
                  <Seg value={minH} onChange={setMinH} options={[{ v: 1, l: '1時間' }, { v: 2, l: '2時間' }, { v: 3, l: '3時間' }, { v: 5, l: '5時間' }]} />
                </div>
              </>
            )}
            {mode === 'run' && (
              <div class="row" style="margin-top:10px"><span class="small muted grow">連続して</span>
                <Seg value={minDays} onChange={setMinDays} options={[2, 3, 4, 5].map((n) => ({ v: n, l: `${n}日以上` }))} />
              </div>
            )}
          </div>
          <label class="row" style="margin:0 2px 14px;font-size:.88rem;color:var(--ink2)">
            <span class="grow">未確認の人がいる日も候補にする<br /><span class="small muted">予定が未入力の日は「空き」とは判断しません</span></span>
            <Switch checked={incUnknown} onChange={setIncUnknown} />
          </label>
          <button class="btn primary block lg" onClick={search} disabled={busy}><Icon name="search" size={18} />{busy ? 'さがしています…' : 'さがす'}</button>
          {err && <div class="err">{err}</div>}
          {res && (
            <div style="margin-top:18px">
              <div class="set-h">{items.length ? `${items.length}件の候補` : '候補がありません'}</div>
              {items.length > 1 && res.q.mode !== 'run' && (
                <button class="btn line block" style="margin-bottom:10px" onClick={() => {
                  const options = items.slice(0, 10).map((it) => (it.type === 'slot'
                    ? { date: it.d.date, start: hhmm(it.c[0]), end: hhmm(Math.min(it.c[1], it.c[0] + res.q.minH * 60, 1439)) }
                    : { date: it.d.date, start: null, end: null }));
                  const g = commonGroup();
                  closeSheet();
                  setTimeout(() => openPollCreate({ options, ...(g ? { groupId: g.id } : { members: sel }) }), 240);
                }}><Icon name="users" size={16} />上の{Math.min(items.length, 10)}件を候補にして、みんなに聞く</button>
              )}
              {!items.length && <p class="hint">条件に合う日がありませんでした。期間を広げるか、「未確認の人がいる日も候補にする」をオンにしてみてください。シフトや予定をまだ入れていないメンバーがいると「未確認」になります。</p>}
              <div class="av-res">
                {items.map((it) => it.type === 'run' ? (
                  <div class={'av-item' + (it.r.maybe ? '' : ' all')}>
                    <div class="dt"><b>{it.r.days}</b><span>日間</span></div>
                    <div class="bd"><b>{jpDay(it.r.from)}〜{jpDay(it.r.to)}</b>{it.r.maybe && <div class="small muted">未確認の人がいます</div>}</div>
                    <button class="btn xs pink" onClick={() => makeEvent({ date: it.r.from, endDate: it.r.to, allDay: true, cat: 'travel' })}>予定を作る</button>
                  </div>
                ) : it.type === 'slot' ? (
                  <button class={'av-item av-slot' + (it.d.level === 'all' ? ' all' : '')} onClick={() => makeEvent({ date: it.d.date, start: hhmm(it.c[0]), end: hhmm(Math.min(it.c[1], it.c[0] + res.q.minH * 60, 1439)) })} aria-label={`${jpDay(it.d.date)} ${slotLabel(it.c)} に予定を作る`}>
                    <div class="bd">
                      <div class="av-when"><span class={dayTone(it.d.date)}>{jpDay(it.d.date)}</span>　<b class="num">{slotLabel(it.c)}</b></div>
                      <div class="who">{Object.entries(it.d.members).map(([id, st]) => <span class={'mstat ' + st.s}><Avatar p={people.get(id) || { name: name(id), color: 'gray' }} />{name(id)}・{stLabel[st.s]}</span>)}</div>
                    </div>
                    <span class="av-go"><Icon name="plus" size={16} />予定</span>
                  </button>
                ) : (
                  <div class={'av-item' + (it.d.level === 'all' ? ' all' : '')}>
                    <div class={'dt ' + dayTone(it.d.date)}><b>{parts(it.d.date)[1]}/{parts(it.d.date)[2]}</b><span>{WD[dow(it.d.date)]}</span></div>
                    <div class="bd">
                      <div class="small" style="font-weight:700">{res.q.mode === 'time' ? it.d.common.map(([a, b]) => `${fmtMin(a)}〜${b >= 1440 ? '翌' : ''}${fmtMin(b)}`).join('、') + ' があいてます' : it.d.level === 'all' ? 'みんな空いてます' : '未確認の人がいます'}</div>
                      <div class="who">{Object.entries(it.d.members).map(([id, st]) => <span class={'mstat ' + st.s}><Avatar p={people.get(id) || { name: name(id), color: 'gray' }} />{name(id)}・{stLabel[st.s]}</span>)}</div>
                    </div>
                    <button class="btn xs pink" onClick={() => {
                      if (res.q.mode === 'time' && it.d.common[0]) {
                        const [a, b] = it.d.common[0];
                        makeEvent({ date: it.d.date, start: fmtMin(a).padStart(5, '0'), end: fmtMin(Math.min(b, a + res.q.minH * 60)).padStart(5, '0') });
                      } else makeEvent({ date: it.d.date, allDay: true });
                    }}>予定を作る</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

export { setDayMarks };
