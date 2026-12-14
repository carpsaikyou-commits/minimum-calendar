// ログイン・新規登録・はじめての説明
import { useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, login, register, guestEventCount, uploadGuestData, updateSettings, setUi, toast } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, Seg, confirmDialog, CHARA_OK, CHARA_WAVE } from '../ui.jsx';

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
      if (mode === 'login') await login(email.trim(), pw); else await register(email.trim(), pw, name.trim());
      closeSheet();
      const n = guestEventCount();
      if (n > 0) {
        const ok = await confirmDialog({ title: 'この端末の予定を保存しますか？', message: `ログイン前にこの端末で登録した予定が${n}件あります。アカウントに保存すると、ほかの端末でも見られるようになります。`, ok: '保存する', cancel: 'あとで' });
        if (ok) { const c = await uploadGuestData(); toast(`${c}件の予定をアカウントに保存しました`); }
      }
      toast(mode === 'login' ? `おかえりなさい、${S.me.name}さん` : 'アカウントをつくりました', { chara: mode === 'register' ? CHARA_OK : null });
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
        {mode === 'register' ? 'ログインすると、ほかの端末との同期・グループでの共有・シフト表の読み取りが使えます。' : 'パスワードを忘れた場合の再設定メールは、いまは送信できません。'}
        <a href="/privacy" target="_blank" rel="noopener"> プライバシーポリシー</a>
      </p>
    </Sheet>
  );
}

// ---------- はじめての説明 ----------
const SLIDES = [
  { img: CHARA_WAVE, t: '大切な人と、時間を共有する。', d: '恋人・家族・友達・職場の人と、予定をかんたんに共有できるカレンダーです。' },
  { img: CHARA_OK, t: 'シフトはワンタップで', d: '日付を選んでテンプレートをタップするだけ。シフト表の写真から1か月分をまとめて登録することもできます。' },
  { img: CHARA_WAVE, t: 'みんなの空き日がわかる', d: '予定ごとに見せる相手を選べます。グループのみんなが空いている日も、すぐにさがせます。' },
];
export function openTutorial() { openSheet(Tutorial, {}); }
function Tutorial(props) {
  const [i, setI] = useState(0);
  const s = SLIDES[i];
  const finish = (next) => {
    localStorage.setItem('mc2_onboarded', '1');
    updateSettings({ onboarded: true });
    closeSheet();
    if (next === 'login') setTimeout(() => openAuth({ mode: 'register' }), 240);
    if (next === 'shift') setUi({ tab: 'shift' });
  };
  const last = i === SLIDES.length - 1;
  return (
    <Sheet {...props} noHead label="使い方" onClose={() => finish()} footer={last ? (
      S.me ? <button class="btn primary" onClick={() => finish('shift')}>はじめる</button>
        : <><button class="btn" onClick={() => finish()}>ログインせずに使う</button><button class="btn primary" onClick={() => finish('login')}>登録してはじめる</button></>
    ) : <><button class="btn ghost" onClick={() => finish()}>スキップ</button><button class="btn primary" onClick={() => setI(i + 1)}>次へ</button></>}>
      <div class="tut">
        <img src={s.img} alt="" />
        <h2>{s.t}</h2>
        <p>{s.d}</p>
        <div class="dots">{SLIDES.map((_, j) => <i class={j === i ? 'on' : ''} />)}</div>
      </div>
    </Sheet>
  );
}
