// ログイン・新規登録・はじめての説明
import { useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, login, register, resetPassword, guestEventCount, uploadGuestData, updateSettings, setUi, toast, emit } from '../lib/store.js';
import { post } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, Seg, confirmDialog, copyText, CHARA_OK, CHARA_WAVE } from '../ui.jsx';
import { isMine } from '../lib/cal.js';
import { W } from '../lib/weather.js';
import { newEvent } from './EventSheet.jsx';
import { openRegion } from './Weather.jsx';

export function openAuth(opts = {}) { openSheet(AuthSheet, opts); }

function AuthSheet(props) {
  const [mode, setMode] = useState(props.mode || 'login');
  const [email, setEmail] = useState(S.me ? S.me.email : '');
  const [pw, setPw] = useState('');
  const [name, setName] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e && e.preventDefault();
    setErr('');
    if (!email.trim() || !pw) { setErr('メールアドレスとパスワードを入力してください'); return; }
    if (mode === 'register' && pw.length < 8) { setErr('パスワードは8文字以上にしてください'); return; }
    setBusy(true);
    try {
      let code = null;
      if (mode === 'login') await login(email.trim(), pw); else ({ recoveryCode: code } = await register(email.trim(), pw, name.trim()));
      closeSheet();
      let msg = mode === 'login' ? `おかえりなさい、${S.me.name}さん` : 'アカウントをつくりました';
      const n = guestEventCount();
      if (n > 0) {
        await new Promise((r) => setTimeout(r, 260));
        const ok = await askGuestUpload(n);
        if (ok) { const c = await uploadGuestData(); msg = `${c}件の予定をアカウントに保存しました`; }
      }
      if (code) { await new Promise((r) => setTimeout(r, 260)); await showRecoveryCode(code, { fresh: true }); }
      toast(msg, { chara: mode === 'register' ? CHARA_OK : null });
      props.onDone && props.onDone();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet {...props} title={mode === 'login' ? 'ログイン' : '新規登録'} footer={<button class="btn primary" onClick={submit} disabled={busy}>{busy ? '少々お待ちください…' : mode === 'login' ? 'ログイン' : '登録する'}</button>}>
      {props.reason && <div class="notice pink" style="margin-bottom:14px"><Icon name="info" size={18} />{props.reason}</div>}
      <Seg block value={mode} onChange={(m) => { setMode(m); setErr(''); }} options={[{ v: 'login', l: 'ログイン' }, { v: 'register', l: '新規登録' }]} />
      <form onSubmit={submit} style="margin-top:16px">
        {mode === 'register' && (
          <label class="field"><span class="lb">表示名（グループのメンバーに表示されます）</span>
            <input class="input" value={name} maxLength={20} autocomplete="nickname" placeholder="例：ゆうと" onInput={(e) => setName(e.currentTarget.value)} /></label>
        )}
        <label class="field"><span class="lb">メールアドレス</span>
          <input class="input" type="email" inputmode="email" autocomplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
        <label class="field"><span class="lb">パスワード{mode === 'register' ? '（8文字以上）' : ''}</span>
          <div class="row">
            <input class="input grow" type={show ? 'text' : 'password'} autocomplete={mode === 'login' ? 'current-password' : 'new-password'} value={pw} onInput={(e) => setPw(e.currentTarget.value)} />
            <button type="button" class="icon-btn" onClick={() => setShow(!show)} aria-label={show ? 'パスワードを隠す' : 'パスワードを表示'}><Icon name={show ? 'eyeoff' : 'eye'} /></button>
          </div>
        </label>
        <button type="submit" class="sr">送信</button>
      </form>
      {err && <div class="err">{err}</div>}
      <p class="hint">
        {mode === 'register' ? '登録すると、パスワードを忘れたときに使う「復元コード」を表示します。ログインすると、ほかの端末との同期・グループでの共有・シフト表の読み取りが使えます。' : ''}
        <a href="/privacy" target="_blank" rel="noopener">プライバシーポリシー</a>
      </p>
      {mode === 'login' && <button class="btn line block" style="margin-top:6px" onClick={() => { closeSheet(); setTimeout(() => openForgot({ email }), 240); }}><Icon name="lock" size={17} />パスワードを忘れた場合</button>}
    </Sheet>
  );
}

// ログイン前にこの端末で登録した予定を、アカウントに保存するか（あとでも設定から保存できる。端末からは消さない）
export const askGuestUpload = (n) => confirmDialog({ title: 'この端末の予定を保存しますか？', message: `ログイン前にこの端末で登録した予定が${n}件あります。アカウントに保存すると、ほかの端末でも見られるようになります（共有はされません）。「あとで」を選んでも、この端末に残り、設定からいつでも保存できます。`, ok: '保存する', cancel: 'あとで' });

// ---------- 復元コード（パスワードを忘れたとき用） ----------
export function showRecoveryCode(code, { fresh } = {}) {
  return new Promise((resolve) => openSheet(RecoveryCodeSheet, { code, fresh, done: resolve }));
}
function RecoveryCodeSheet(props) {
  const [saved, setSaved] = useState(false);
  const close = () => { closeSheet(); props.done && setTimeout(props.done, 240); };
  const text = `ミニマムカレンダーの復元コード\n${S.me ? S.me.email + '\n' : ''}${props.code}\n\nパスワードを忘れたとき、ログイン画面の「パスワードを忘れた場合」でこのコードを入力すると、新しいパスワードを設定できます。1回使うと新しいコードに変わります。`;
  const saveFile = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'minimum-calendar-recovery.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setSaved(true);
  };
  return (
    <Sheet {...props} onClose={close} title="復元コード" footer={<button class="btn primary" onClick={close}>{saved ? '保存しました' : 'あとで保存する'}</button>}>
      <p style="margin:0 2px 12px">{props.fresh ? 'パスワードを忘れたときは、このコードで新しいパスワードを設定できます。' : '新しい復元コードを作りました。前のコードは使えなくなりました。'}</p>
      <div class="rc-code num" aria-label="復元コード">{props.code}</div>
      <div class="row" style="gap:8px;margin-top:12px">
        <button class="btn grow" onClick={async () => { await copyText(props.code); setSaved(true); toast('コピーしました'); }}><Icon name="copy" size={17} />コピー</button>
        <button class="btn grow" onClick={saveFile}><Icon name="download" size={17} />ファイルに保存</button>
      </div>
      <div class="notice pink" style="margin-top:14px"><Icon name="lock" size={18} /><div><b>このコードは今だけ表示されます。</b>メモアプリやパスワード管理アプリなど、ほかの人に見られない場所に保存してください。コードを知っている人は、あなたのパスワードを変更できます。</div></div>
      <p class="hint">なくした場合は、ログイン中に「設定 → 復元コード」から作り直せます。</p>
    </Sheet>
  );
}

// ---------- パスワードを忘れた場合 ----------
export function openForgot(opts = {}) { openSheet(ForgotSheet, opts); }
function ForgotSheet(props) {
  const mailOk = !!(S.config && S.config.mailReset);
  const [mode, setMode] = useState(props.token ? 'token' : 'code');
  const [email, setEmail] = useState(props.email || '');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(false);
  const submit = async (e) => {
    e && e.preventDefault();
    setErr('');
    if (mode === 'mail') {
      if (!email.trim()) { setErr('メールアドレスを入力してください'); return; }
      setBusy(true);
      try { await post('/api/password/forgot', { email: email.trim() }); setSent(true); } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
      return;
    }
    if (mode === 'code' && (!email.trim() || !code.trim())) { setErr('メールアドレスと復元コードを入力してください'); return; }
    if (pw.length < 8) { setErr('新しいパスワードは8文字以上にしてください'); return; }
    setBusy(true);
    try {
      const next = await resetPassword(mode === 'token' ? { token: props.token, password: pw } : { email: email.trim(), code: code.trim(), password: pw });
      closeSheet();
      toast('パスワードを再設定しました。ほかの端末はログアウトされました');
      if (next) { await new Promise((r) => setTimeout(r, 260)); await showRecoveryCode(next); }
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };
  const pwField = (
    <label class="field"><span class="lb">新しいパスワード（8文字以上）</span>
      <div class="row">
        <input class="input grow" type={show ? 'text' : 'password'} autocomplete="new-password" value={pw} onInput={(e) => setPw(e.currentTarget.value)} />
        <button type="button" class="icon-btn" onClick={() => setShow(!show)} aria-label={show ? 'パスワードを隠す' : 'パスワードを表示'}><Icon name={show ? 'eyeoff' : 'eye'} /></button>
      </div>
    </label>
  );
  const label = mode === 'mail' ? (sent ? '' : busy ? '送信しています…' : '再設定メールを送る') : busy ? '少々お待ちください…' : 'パスワードを再設定';
  return (
    <Sheet {...props} title="パスワードの再設定" footer={label ? <button class="btn primary" onClick={submit} disabled={busy}>{label}</button> : null}>
      {mode !== 'token' && mailOk && <Seg block value={mode} onChange={(m) => { setMode(m); setErr(''); }} options={[{ v: 'code', l: '復元コード' }, { v: 'mail', l: 'メール' }]} />}
      <form onSubmit={submit} style="margin-top:14px">
        {mode === 'token' && pwField}
        {mode === 'code' && (
          <>
            <label class="field"><span class="lb">メールアドレス</span>
              <input class="input" type="email" inputmode="email" autocomplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
            <label class="field"><span class="lb">復元コード（登録したときに表示された20文字）</span>
              <input class="input num" autocapitalize="characters" autocomplete="off" spellcheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onInput={(e) => setCode(e.currentTarget.value)} /></label>
            {pwField}
          </>
        )}
        {mode === 'mail' && (sent ? (
          <div class="notice"><Icon name="mail" size={18} /><div>登録されているメールアドレスであれば、再設定用のメールを送りました。メールのリンクは30分間有効です。届かない場合は、迷惑メールのフォルダもご確認ください。</div></div>
        ) : (
          <label class="field"><span class="lb">登録したメールアドレス</span>
            <input class="input" type="email" inputmode="email" autocomplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
        ))}
        <button type="submit" class="sr">送信</button>
      </form>
      {err && <div class="err">{err}</div>}
      {mode === 'code' && (
        <p class="hint">再設定すると、ほかの端末ではログアウトされます。予定は消えません。{mailOk ? '' : '復元コードをお持ちでない場合、いまはアプリから再設定できません（メールでの再設定は準備中です）。'}</p>
      )}
    </Sheet>
  );
}

// ---------- はじめての説明 ----------
// 1枚目：どんなアプリか（ログインなしで使えること・その注意）
// 2枚目：はじめにやること（5つ）。どれも飛ばせる。設定の「はじめの説明をもう一度見る」からいつでも開ける
export function openTutorial(opts = {}) { openSheet(Tutorial, opts); }
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(navigator.userAgent);
function firstSteps() {
  const evs = Object.values(S.events).filter((e) => isMine(e) && !e.deleted);
  return [
    { k: 'event', t: '予定を登録する', s: '右下の＋から。文章や写真から読み取ることもできます', done: evs.some((e) => e.kind !== 'shift'), go: () => newEvent() },
    { k: 'shift', t: 'シフトを入力する', s: '日付を選んでワンタップ。シフト表の写真から1か月分も入れられます', done: evs.some((e) => e.kind === 'shift'), go: () => setUi({ tab: 'shift' }) },
    { k: 'share', t: '家族や恋人と共有する', s: S.me ? 'グループを作って招待します。見せる範囲は自分で選べます' : '共有にはアカウントの登録（無料）が必要です', done: S.groups.length > 0, go: () => (S.me ? setUi({ tab: 'share' }) : openAuth({ mode: 'register' })) },
    { k: 'weather', t: '天気を表示する', s: '地域を選ぶと、カレンダーの上に天気が出ます。現在地を追い続けることはありません', done: !!W.region, go: () => openRegion() },
    { k: 'home', t: 'ホーム画面に追加する', s: isIOS() ? 'Safariの共有ボタンから「ホーム画面に追加」。iPhoneの通知は、追加したアプリで使えます' : isAndroid() ? 'ブラウザのメニューから「ホーム画面に追加」または「アプリをインストール」' : 'スマホのブラウザで開くと、ホーム画面に追加できます', done: standalone(), go: null },
  ];
}
function Tutorial(props) {
  const [i, setI] = useState(props.page || 0);
  const finish = (next) => {
    localStorage.setItem('mc2_onboarded', '1');
    updateSettings({ onboarded: true });
    closeSheet();
    if (next === 'login') setTimeout(() => openAuth({ mode: 'register' }), 240);
    if (typeof next === 'function') setTimeout(next, 240);
  };
  const steps = firstSteps();
  const nDone = steps.filter((x) => x.done).length;
  const footer = i === 0
    ? <><button class="btn ghost" onClick={() => finish()}>スキップ</button><button class="btn primary" onClick={() => setI(1)}>次へ</button></>
    : S.me ? <button class="btn primary" onClick={() => finish()}>はじめる</button>
      : <><button class="btn" onClick={() => finish()}>ログインせずに使う</button><button class="btn primary" onClick={() => finish('login')}>登録してはじめる</button></>;
  return (
    <Sheet {...props} noHead label="使い方" onClose={() => finish()} footer={footer}>
      {i === 0 ? (
        <div class={'tut' + (S.me ? '' : ' has-guest')}>
          <img src={CHARA_WAVE} alt="" />
          <h2>大切な人と、時間を共有する。</h2>
          <p>シフトと予定をひとつにまとめて、恋人・家族・友達・職場の人と、見せる範囲を選んで共有できるカレンダーです。</p>
          {!S.me && (
            <div class="tut-guest">
              <b>ログインしなくても使えます</b>
              <ul>
                <li>予定とシフトは、この端末（このブラウザ）だけに保存されます</li>
                <li>機種変更やブラウザのデータ削除をすると、引き継げません</li>
                <li>あとで登録すると、この端末の予定をそのままアカウントに移せます</li>
                <li>共有・通知・写真からの読み取りは、登録（無料）してから使えます</li>
              </ul>
            </div>
          )}
          <div class="dots"><i class="on" /><i /></div>
          <a class="tut-guide" href="/guide/" onClick={() => { localStorage.setItem('mc2_onboarded', '1'); updateSettings({ onboarded: true }); }}><Icon name="film" size={15} />動画で見る</a>
        </div>
      ) : (
        <div class="tut tut-steps">
          <h2>はじめにやること</h2>
          <p>{nDone ? `5つのうち${nDone}つ済んでいます。` : ''}気になるものから。あとからでも大丈夫です。</p>
          <ol class="fs-list">
            {steps.map((x, n) => {
              const body = <><span class={'fs-n' + (x.done ? ' done' : '')} aria-hidden="true">{x.done ? <Icon name="check" size={15} /> : n + 1}</span><span class="grow"><b>{x.t}</b>{x.done && <span class="sr">（済み）</span>}<span class="sub">{x.s}</span></span>{x.go && <Icon name="right" size={18} class="muted" />}</>;
              return <li class={x.done ? 'done' : ''}>{x.go ? <button type="button" class="fs-row" onClick={() => finish(x.go)}>{body}</button> : <div class="fs-row">{body}</div>}</li>;
            })}
          </ol>
          <div class="dots"><i /><i class="on" /></div>
        </div>
      )}
    </Sheet>
  );
}
