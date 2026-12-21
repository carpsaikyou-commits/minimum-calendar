// プロフィール・設定（右上のアイコンから）
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, updateSettings, logout, forgetAccount, syncNow, syncState, guestEventCount, uploadGuestData, toast, saveEvents, newId, myId, emit, pull, addDayMarks } from '../lib/store.js';
import { get, post, patch, del } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, Seg, Switch, Avatar, confirmDialog, copyText, openMenu } from '../ui.jsx';
import { colorVars, COLOR_KEYS, pal, USER_COLORS, CATEGORY_ICONS, DEFAULT_CATEGORIES, NOTIFY_TIMED, annivType } from '../lib/defaults.js';
import { isMine, nextAnniv, dayLabel } from '../lib/cal.js';
import { todayLocal, parts, addDays } from '../../shared/dates.js';
import { parseIcs, buildIcs, icsKey } from '../../shared/ics.js';
import { openAuth, openTutorial, showRecoveryCode, askGuestUpload } from './Auth.jsx';
import { newEvent, openEvent } from './EventSheet.jsx';
import { openEventReader } from './EventReader.jsx';
import { openRegion } from './Weather.jsx';
import { W } from '../lib/weather.js';

const errToast = (e) => toast(e.message || 'エラーが発生しました', { error: true });
export function openSettings() { openSheet(SettingsSheet, {}); }

function ago(ms) {
  if (!ms) return '未同期';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'たった今';
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  return new Date(ms).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function SettingsSheet(props) {
  const p = S.settings.prefs;
  const me = S.me;
  const setPref = (k, v) => {
    updateSettings({ prefs: { [k]: v } });
    if (k === 'textSize') { document.documentElement.classList.toggle('large', v === 'large'); document.documentElement.classList.toggle('xl', v === 'xl'); }
  };
  const annivCount = Object.values(S.events).filter((e) => e.kind === 'anniv' && isMine(e)).length;
  return (
    <Sheet {...props} title="設定">
      {me ? (
        <div class="profile">
          <Avatar p={me} size="lg" />
          <div class="grow" style="flex:1;min-width:0">
            <div class="nm">{me.name}</div>
            <div class="small muted" style="overflow:hidden;text-overflow:ellipsis">{me.email}</div>
          </div>
          <button class="btn sm line" onClick={() => openSheet(ProfileSheet, {})}>編集</button>
        </div>
      ) : (
        <div class="card pinky" style="margin-bottom:16px">
          <div style="font-weight:700;margin-bottom:4px">ログインしていません</div>
          <p class="small muted" style="margin:0 0 12px">予定はこの端末の中だけに保存されています。ログインすると、ほかの端末との同期・共有・シフト表の読み取りが使えます。</p>
          <button class="btn primary block" onClick={() => openAuth({})}>ログイン・新規登録</button>
        </div>
      )}
      {me && (
        <div class="set-group">
          <button class="set-row" onClick={() => syncNow().then(() => toast(S.net.error ? S.net.error : '同期しました', { error: !!S.net.error }))}>
            <span class="ibox sm"><Icon name={S.net.online ? 'cloud' : 'cloudoff'} size={17} /></span>
            <span class="grow"><div class="t">同期：{syncState().label}</div><div class="s">{syncState().k === 'saved' ? `最終同期：${ago(S.net.lastSync)}` : syncState().desc}</div></span>
            <span class="v">今すぐ同期</span>
          </button>
          {guestEventCount() > 0 && (
            <button class="set-row" onClick={async () => { const n = guestEventCount(); if (await askGuestUpload(n)) { const c = await uploadGuestData(); toast(`${c}件の予定をアカウントに保存しました`); } }}>
              <span class="ibox sm" style={colorVars('rose')}><Icon name="upload" size={17} /></span>
              <span class="grow"><div class="t">ログイン前の予定 {guestEventCount()}件</div><div class="s">この端末だけに保存されています。タップしてアカウントに保存</div></span><span class="badge-dot" aria-hidden="true" />
            </button>
          )}
          <button class="set-row" onClick={() => openSheet(RecoverySheet, {})}>
            <span class="ibox sm"><Icon name="lock" size={17} /></span>
            <span class="grow"><div class="t">復元コード</div><div class="s">{me.recoveryAt ? `作成済み（${fmtDate(me.recoveryAt)}）・パスワードを忘れたときに使います` : '未作成：パスワードを忘れたときに必要です'}</div></span>
            {!me.recoveryAt && <span class="badge-dot" aria-hidden="true" />}<Icon name="right" size={18} class="muted" />
          </button>
          <button class="set-row" onClick={() => openSheet(BackupSheet, {})}>
            <span class="ibox sm"><Icon name="download" size={17} /></span>
            <span class="grow"><div class="t">バックアップ</div><div class="s">予定・シフト・設定をファイルに保存／復元</div></span><Icon name="right" size={18} class="muted" />
          </button>
        </div>
      )}
      {!me && (
        <div class="set-group">
          <button class="set-row" onClick={() => openSheet(BackupSheet, {})}>
            <span class="ibox sm"><Icon name="download" size={17} /></span>
            <span class="grow"><div class="t">バックアップ</div><div class="s">この端末の予定・シフト・設定をファイルに保存／復元</div></span><Icon name="right" size={18} class="muted" />
          </button>
        </div>
      )}

      <div class="set-h" style="margin-top:20px">表示</div>
      <div class="set-group">
        <div class="set-row"><span class="grow"><div class="t">週のはじまり</div></span><Seg value={p.weekStart || 0} onChange={(v) => setPref('weekStart', v)} options={[{ v: 0, l: '日曜' }, { v: 1, l: '月曜' }]} /></div>
        <div class="set-row"><span class="grow"><div class="t">最初に開く画面</div></span><Seg value={p.startTab || 'calendar'} onChange={(v) => setPref('startTab', v)} options={[{ v: 'calendar', l: 'カレンダー' }, { v: 'agenda', l: '予定' }, { v: 'shift', l: 'シフト' }]} /></div>
        <div class="set-row"><span class="grow"><div class="t">文字の大きさ</div></span><Seg value={p.textSize || 'normal'} onChange={(v) => setPref('textSize', v)} options={[{ v: 'normal', l: '標準' }, { v: 'large', l: '大きめ' }, { v: 'xl', l: '特大' }]} /></div>
        <label class="set-row"><span class="grow"><div class="t">カレンダーにシフトのボタンを出す</div><div class="s">日付を選んで、テンプレートをワンタップで登録</div></span><Switch checked={p.quickShift !== false} onChange={(v) => setPref('quickShift', v)} /></label>
      </div>

      <div class="set-h" style="margin-top:20px">予定</div>
      <div class="set-group">
        <button class="set-row" onClick={() => openSheet(CategoriesSheet, {})}><span class="ibox sm"><Icon name="palette" size={17} /></span><span class="grow"><div class="t">カテゴリ</div><div class="s">{S.settings.categories.map((c) => c.name).join('・')}</div></span><Icon name="right" size={18} class="muted" /></button>
        <button class="set-row" onClick={() => openSheet(AnnivSheet, {})}><span class="ibox sm" style={colorVars('rose')}><Icon name="gift" size={17} /></span><span class="grow"><div class="t">誕生日・記念日</div><div class="s">{annivCount}件</div></span><Icon name="right" size={18} class="muted" /></button>
        <button class="set-row" onClick={openRegion}><span class="ibox sm"><Icon name="wpartly" size={17} /></span><span class="grow"><div class="t">天気</div><div class="s">{p.weather === false ? 'オフ' : W.region ? `${W.region.name}（${W.region.mode === 'gps' ? '現在地' : '手動'}）` : '地域が未設定'}</div></span><Icon name="right" size={18} class="muted" /></button>
        <button class="set-row" onClick={() => openSheet(NotifySheet, {})}><span class="ibox sm"><Icon name="bell" size={17} /></span><span class="grow"><div class="t">通知</div><div class="s">{pushState().label}</div></span><Icon name="right" size={18} class="muted" /></button>
        <button class="set-row" onClick={() => openSheet(ExternalSheet, {})}><span class="ibox sm"><Icon name="link" size={17} /></span><span class="grow"><div class="t">ほかのカレンダーと連携</div><div class="s">Googleカレンダーなどの予定を自動で取り込む・書き出す</div></span><Icon name="right" size={18} class="muted" /></button>
      </div>

      {me && (
        <>
          <div class="set-h" style="margin-top:20px">共有・プライバシー</div>
          <div class="set-group">
            <div class="set-row" style="flex-wrap:wrap;gap:8px"><span class="grow" style="min-width:180px"><div class="t">会える時間：仕事の前後の移動時間</div><div class="s">相手と会える時間を計算するときに見込みます</div></span><Seg value={Number(p.travelMin) || 0} onChange={(v) => setPref('travelMin', v)} options={[{ v: 0, l: 'なし' }, { v: 15, l: '15分' }, { v: 30, l: '30分' }, { v: 60, l: '1時間' }]} /></div>
            <div class="set-row" style="flex-direction:column;align-items:stretch">
              <div><div class="t">空き日検索で、共有していない予定をどう使う？</div><div class="s">内容は伝えず「予定あり」かどうかだけに使います</div></div>
              <div class="rows">
                {[['close', '家族・恋人・友達のグループにだけ使う（おすすめ）', '職場の人には、共有した予定だけで判定します'], ['all', 'すべてのグループで使う', ''], ['none', '使わない', '共有した予定だけで判定します']].map(([v, l, s]) => (
                  <button class="rowi" onClick={() => setPref('availPrivate', v)} style="min-height:48px">
                    <span class="grow"><div style="font-weight:700;font-size:.9rem">{l}</div>{s && <div class="sub">{s}</div>}</span>
                    {(p.availPrivate || 'close') === v ? <Icon name="check" size={20} /> : <span style="width:20px" />}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      <div class="set-h" style="margin-top:20px">その他</div>
      <div class="set-group">
        <a class="set-row" href="/guide/" style="text-decoration:none;color:inherit"><span class="ibox sm"><Icon name="film" size={17} /></span><span class="grow"><div class="t">使い方ガイド（動画）</div><div class="s">ナレーションつきの動画と、機能ごとの説明</div></span><Icon name="right" size={18} class="muted" /></a>
        <button class="set-row" onClick={() => { closeSheet(); setTimeout(() => openTutorial({ page: 1 }), 240); }}><span class="ibox sm"><Icon name="question" size={17} /></span><span class="grow"><div class="t">はじめにやること</div><div class="s">予定・シフト・共有・天気・ホーム画面に追加</div></span></button>
        <a class="set-row" href="/privacy" target="_blank" rel="noopener" style="text-decoration:none"><span class="ibox sm"><Icon name="lock" size={17} /></span><span class="grow"><div class="t">プライバシーポリシー</div></span><Icon name="right" size={18} class="muted" /></a>
        {me && <button class="set-row" onClick={async () => { if (await confirmDialog({ title: 'ログアウトしますか？', message: S.queue.length ? `まだ送信されていない変更が${S.queue.length}件あります。ログアウトすると失われます。` : 'この端末からアカウントの予定が消えます（サーバーには残ります）。', ok: 'ログアウト' })) { await logout(); closeSheet(); toast('ログアウトしました'); } }}><span class="ibox sm"><Icon name="logout" size={17} /></span><span class="grow"><div class="t">ログアウト</div></span></button>}
      </div>
      <p class="hint" style="text-align:center;margin-top:18px">ミニマムカレンダー</p>
    </Sheet>
  );
}

const fmtDate = (ms) => { const d = new Date(ms); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`; };

// ---------- 復元コード ----------
function RecoverySheet(props) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const make = async (e) => {
    e && e.preventDefault();
    setErr('');
    if (!pw) { setErr('パスワードを入力してください'); return; }
    setBusy(true);
    try {
      const r = await post('/api/recovery', { password: pw });
      S.me = { ...S.me, recoveryAt: r.at };
      emit();
      closeSheet();
      setTimeout(() => showRecoveryCode(r.code, { fresh: !had }), 260);
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  const had = !!S.me.recoveryAt;
  return (
    <Sheet {...props} title="復元コード" footer={<button class="btn primary" onClick={make} disabled={busy}>{busy ? '作成しています…' : had ? '新しいコードを作る' : 'コードを作る'}</button>}>
      <p style="margin:0 2px 12px">パスワードを忘れたときに、メールアドレスと復元コードで新しいパスワードを設定できます。</p>
      {had ? <div class="notice"><Icon name="info" size={18} /><div>{fmtDate(S.me.recoveryAt)}に作成したコードがあります。新しく作ると、前のコードは使えなくなります。</div></div>
        : <div class="notice pink"><Icon name="info" size={18} /><div>まだ作成されていません。パスワードを忘れると、アカウントに入れなくなるおそれがあります。</div></div>}
      <form onSubmit={make} style="margin-top:14px">
        <label class="field"><span class="lb">確認のため、いまのパスワード</span>
          <input class="input" type="password" autocomplete="current-password" value={pw} onInput={(e) => setPw(e.currentTarget.value)} /></label>
        <button type="submit" class="sr">送信</button>
      </form>
      {err && <div class="err">{err}</div>}
    </Sheet>
  );
}

// ---------- アカウントの削除 ----------
function DeleteAccountSheet(props) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setErr('');
    if (!pw) { setErr('パスワードを入力してください'); return; }
    if (!(await confirmDialog({ title: '本当に削除しますか？', message: 'この操作は元に戻せません。', ok: '削除する', danger: true }))) return;
    setBusy(true);
    try { await post('/api/account/delete', { password: pw }); forgetAccount(); closeSheet(); closeSheet(); closeSheet(); toast('アカウントを削除しました'); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Sheet {...props} title="アカウントを削除" footer={<button class="btn danger" onClick={go} disabled={busy}><Icon name="trash" size={18} />削除する</button>}>
      <p style="margin:0 2px 12px">あなたの予定・シフト・設定・シフトの共有はすべて削除され、参加しているグループからも退出します。元に戻せません。</p>
      <div class="notice"><Icon name="download" size={18} /><div>念のため、先に<button class="linkish" onClick={() => openSheet(BackupSheet, {})}>バックアップ</button>を保存しておくことをおすすめします。</div></div>
      <label class="field" style="margin-top:14px"><span class="lb">確認のため、パスワード</span>
        <input class="input" type="password" autocomplete="current-password" value={pw} onInput={(e) => setPw(e.currentTarget.value)} /></label>
      {err && <div class="err">{err}</div>}
    </Sheet>
  );
}

// ---------- バックアップ（自分のデータだけ。共有された相手の予定は含めない） ----------
function BackupSheet(props) {
  const mine = Object.values(S.events).filter((e) => isMine(e) && e.src !== 'icsub' && e.src !== 'google');
  const exportJson = () => {
    const strip = ({ catInfo, canEdit, busy, _pending, _base, upd, by, ...rest }) => rest;
    const data = {
      app: 'minimum-calendar', version: 1, exportedAt: new Date().toISOString(),
      account: S.me ? { name: S.me.name } : null,
      settings: S.settings,
      dayMarks: S.dayMarks || {},
      events: mine.map(strip),
    };
    const d = todayLocal().replace(/-/g, '');
    download(`minimum-calendar-backup-${d}.json`, JSON.stringify(data, null, 1), 'application/json');
    toast(`${mine.length}件の予定をファイルに保存しました`);
  };
  const restore = async (file) => {
    try {
      const data = JSON.parse(await file.text());
      if (!data || data.app !== 'minimum-calendar' || !Array.isArray(data.events)) throw new Error('bad');
      const add = data.events.filter((e) => e && typeof e.id === 'string' && typeof e.date === 'string' && !S.events[e.id]).slice(0, 5000);
      const st = data.settings || {};
      const tplIds = new Set((S.settings.templates || []).map((t) => t.id));
      const catIds = new Set((S.settings.categories || []).map((c) => c.id));
      const newTpl = (st.templates || []).filter((t) => t && t.id && !tplIds.has(t.id));
      const newCat = (st.categories || []).filter((c) => c && c.id && !catIds.has(c.id));
      // 空き日・予定ありの印：いま印のない日の分だけ
      const marks = Object.fromEntries(Object.entries(data.dayMarks && typeof data.dayMarks === 'object' ? data.dayMarks : {}).filter(([d, m]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && (m === 'free' || m === 'busy') && !S.dayMarks[d]).slice(0, 2000));
      const nMarks = Object.keys(marks).length;
      if (!add.length && !newTpl.length && !newCat.length && !nMarks) { toast('復元する新しいデータはありませんでした（すでにすべて入っています）'); return; }
      const ok = await confirmDialog({
        title: 'バックアップから復元しますか？',
        message: `いまのカレンダーにない予定${add.length}件${newTpl.length ? `・シフトのテンプレート${newTpl.length}件` : ''}${newCat.length ? `・カテゴリ${newCat.length}件` : ''}${nMarks ? `・空き日などの印${nMarks}日分` : ''}を追加します。いまある予定や印は変更・削除しません。`,
        ok: '復元する',
      });
      if (!ok) return;
      if (newTpl.length || newCat.length) updateSettings({ templates: [...(S.settings.templates || []), ...newTpl], categories: [...(S.settings.categories || []), ...newCat] });
      const me = myId();
      const evs = add.map(({ owner, catInfo, canEdit, busy, _pending, _base, upd, by, ...e }) => ({ ...e, owner: me }));
      for (let i = 0; i < evs.length; i += 300) saveEvents(evs.slice(i, i + 300), { label: `${evs.length}件の予定を復元しました`, undo: i === 0 && evs.length <= 300 });
      if (nMarks) { await addDayMarks(marks); if (!evs.length) toast(`空き日などの印を${nMarks}日分復元しました`); }
    } catch { toast('バックアップのファイルを読み込めませんでした', { error: true }); }
  };
  return (
    <Sheet {...props} title="バックアップ">
      <p style="margin:0 2px 12px">あなたの予定・シフト・記念日・カテゴリ・シフトのテンプレートを、1つのファイル（.json）に保存します。共有された相手の予定は含みません。</p>
      <div class="set-group">
        <button class="set-row" onClick={exportJson}><span class="ibox sm"><Icon name="download" size={17} /></span><span class="grow"><div class="t">ファイルに保存</div><div class="s">自分の予定 {mine.length}件</div></span></button>
        <label class="set-row" style="position:relative;cursor:pointer"><span class="ibox sm"><Icon name="upload" size={17} /></span><span class="grow"><div class="t">ファイルから復元</div><div class="s">いまない予定だけを追加します（上書き・削除はしません）</div></span>
          <input type="file" accept=".json,application/json" style="position:absolute;inset:0;opacity:0" onChange={(e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; f && restore(f); }} /></label>
      </div>
      <p class="hint">保存したファイルには予定の内容が含まれます。ほかの人に渡さないでください。ほかのカレンダーアプリに移す場合は「ほかのカレンダーと連携 → .icsファイルに書き出す」を使ってください。</p>
    </Sheet>
  );
}

// ---------- プロフィール ----------
function ProfileSheet(props) {
  const [name, setName] = useState(S.me.name);
  const [color, setColor] = useState(S.me.color);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [others, setOthers] = useState(true);
  const save = async () => {
    try {
      const r = await patch('/api/me', { name: name.trim(), color });
      S.me = r.me;
      emit();
      await pull(true);
      closeSheet();
      toast('プロフィールを保存しました');
    } catch (e) { errToast(e); }
  };
  const changePw = async () => {
    if (next.length < 8) { toast('新しいパスワードは8文字以上にしてください', { error: true }); return; }
    try { await post('/api/password', { current: cur, next, logoutOthers: others }); setCur(''); setNext(''); toast(others ? 'パスワードを変更し、ほかの端末をログアウトしました' : 'パスワードを変更しました'); } catch (e) { errToast(e); }
  };
  const removeAccount = () => openSheet(DeleteAccountSheet, {});
  return (
    <Sheet {...props} title="プロフィール" footer={<button class="btn primary" onClick={save}>保存する</button>}>
      <label class="field"><span class="lb">表示名</span><input class="input" value={name} maxLength={20} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <div class="field"><span class="lb">あなたの色（共有カレンダーで使われます）</span>
        <div class="color-pick">{USER_COLORS.map((k) => <button class={color === k ? 'on' : ''} style={{ '--c': pal(k).c }} onClick={() => setColor(k)} aria-label={pal(k).name} />)}</div>
      </div>
      <div class="set-h" style="margin-top:22px">パスワードを変更</div>
      <input class="input" type="password" autocomplete="current-password" placeholder="現在のパスワード" value={cur} onInput={(e) => setCur(e.currentTarget.value)} style="margin-bottom:8px" />
      <div class="row"><input class="input grow" type="password" autocomplete="new-password" placeholder="新しいパスワード（8文字以上）" value={next} onInput={(e) => setNext(e.currentTarget.value)} /><button class="btn" onClick={changePw} disabled={!cur || !next}>変更</button></div>
      <label class="rowi" style="border:0;min-height:44px;padding:6px 2px 0"><span class="grow"><div class="small">ほかの端末からログアウトする</div></span><Switch checked={others} onChange={setOthers} label="ほかの端末からログアウトする" /></label>
      <button class="set-row" style="margin-top:14px;border:1px solid var(--line);border-radius:14px" onClick={() => openSheet(RecoverySheet, {})}>
        <span class="ibox sm"><Icon name="lock" size={17} /></span>
        <span class="grow"><div class="t">復元コード</div><div class="s">{S.me.recoveryAt ? `作成済み（${fmtDate(S.me.recoveryAt)}）` : '未作成'}</div></span><Icon name="right" size={18} class="muted" />
      </button>
      <button class="btn danger block" style="margin-top:26px" onClick={removeAccount}><Icon name="trash" size={18} />アカウントを削除</button>
    </Sheet>
  );
}

// ---------- カテゴリ ----------
function CategoriesSheet(props) {
  const cats = S.settings.categories;
  return (
    <Sheet {...props} title="カテゴリ" footer={<button class="btn primary" onClick={() => openSheet(CategoryEditor, {})}><Icon name="plus" size={18} />カテゴリを追加</button>}>
      <div class="set-group">
        {cats.map((c) => (
          <button class="set-row" onClick={() => openSheet(CategoryEditor, { cat: c })}>
            <span class="ibox sm" style={colorVars(c.color)}><Icon name={c.icon} size={17} /></span>
            <span class="grow"><div class="t">{c.name}</div></span><Icon name="right" size={18} class="muted" />
          </button>
        ))}
      </div>
      <button class="link-btn" style="margin-top:14px" onClick={async () => { if (await confirmDialog({ title: '最初のカテゴリに戻しますか？', message: '追加したカテゴリは消えます（予定は残ります）。', ok: '戻す' })) updateSettings({ categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })) }); }}>最初の状態に戻す</button>
    </Sheet>
  );
}
function CategoryEditor(props) {
  const o = props.cat;
  const [c, setC] = useState(o ? { ...o } : { id: newId('c'), name: '', color: 'blue', icon: 'tag' });
  const save = () => {
    if (!c.name.trim()) { toast('名前を入力してください', { error: true }); return; }
    const list = [...S.settings.categories];
    const i = list.findIndex((x) => x.id === c.id);
    const nc = { ...c, name: c.name.trim().slice(0, 12) };
    if (i >= 0) list[i] = nc; else list.push(nc);
    updateSettings({ categories: list.slice(0, 30) });
    closeSheet();
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `「${o.name}」を削除しますか？`, message: 'このカテゴリの予定は残ります（色はグレーになります）。', ok: '削除', danger: true }))) return;
    updateSettings({ categories: S.settings.categories.filter((x) => x.id !== o.id) });
    closeSheet();
  };
  return (
    <Sheet {...props} title={o ? 'カテゴリを編集' : 'カテゴリを追加'} footer={<>{o && <button class="btn ic-only danger" onClick={remove} aria-label="削除"><Icon name="trash" size={20} /></button>}<button class="btn primary" onClick={save}>保存する</button></>}>
      <div class="row" style="margin-bottom:14px"><span class="ibox" style={colorVars(c.color)}><Icon name={c.icon} /></span><input class="input grow" value={c.name} maxLength={12} placeholder="名前" onInput={(e) => setC({ ...c, name: e.currentTarget.value })} /></div>
      <div class="field"><span class="lb">色</span><div class="color-pick">{COLOR_KEYS.map((k) => <button class={c.color === k ? 'on' : ''} style={{ '--c': pal(k).c }} onClick={() => setC({ ...c, color: k })} aria-label={pal(k).name} />)}</div></div>
      <div class="field"><span class="lb">アイコン</span><div class="icon-pick" style={colorVars(c.color)}>{CATEGORY_ICONS.map((n) => <button class={c.icon === n ? 'on' : ''} onClick={() => setC({ ...c, icon: n })} aria-label={n}><Icon name={n} size={20} /></button>)}</div></div>
    </Sheet>
  );
}

// ---------- 誕生日・記念日 ----------
function AnnivSheet(props) {
  const today = todayLocal();
  const list = Object.values(S.events).filter((e) => e.kind === 'anniv').map((e) => ({ e, n: nextAnniv(e, today) })).filter((x) => x.n).sort((a, b) => a.n.days - b.n.days);
  return (
    <Sheet {...props} title="誕生日・記念日" footer={<button class="btn primary" onClick={() => newEvent({ kind: 'anniv', date: today })}><Icon name="plus" size={18} />追加</button>}>
      {list.length ? (
        <div class="set-group">
          {list.map(({ e, n }) => (
            <button class="set-row" onClick={() => openEvent(e, n.date)}>
              <span class="ibox sm" style={colorVars('rose')}><Icon name={annivType(e.meta && e.meta.annivType).icon} size={17} /></span>
              <span class="grow"><div class="t">{e.busy ? '予定あり' : e.title}</div><div class="s">{parts(n.date)[1]}月{parts(n.date)[2]}日・{annivType(e.meta && e.meta.annivType).name}</div></span>
              <span class="v" style="color:var(--rs-ink);font-weight:700">{n.days ? `あと${n.days}日` : '今日'}</span>
            </button>
          ))}
        </div>
      ) : <div class="empty">まだ登録がありません。<br />毎年くりかえし表示され、前もって通知できます。</div>}
    </Sheet>
  );
}

// ---------- 通知 ----------
function pushState() {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!supported) return { ok: false, label: ios && !standalone ? 'ホーム画面に追加すると使えます' : 'この端末では使えません', ios, standalone };
  if (Notification.permission === 'denied') return { ok: false, label: 'ブラウザの設定で通知がブロックされています', denied: true };
  return { ok: true, label: Notification.permission === 'granted' && localStorage.getItem('mc2_push') ? 'オン' : 'オフ', on: Notification.permission === 'granted' && !!localStorage.getItem('mc2_push') };
}
const b64ToU8 = (b) => { const s = atob(b.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };

function NotifySheet(props) {
  const [st, setSt] = useState(pushState());
  const [busy, setBusy] = useState(false);
  const p = S.settings.prefs;
  const enable = async () => {
    if (!S.me) { openAuth({ reason: '通知はサーバーから送るため、ログインが必要です。' }); return; }
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('通知が許可されませんでした', { error: true }); return; }
      const reg = await navigator.serviceWorker.ready;
      const { key } = await get('/api/push/key');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) });
      await post('/api/push/subscribe', { subscription: sub.toJSON() });
      localStorage.setItem('mc2_push', '1');
      toast('通知をオンにしました');
    } catch (e) { errToast(e); } finally { setBusy(false); setSt(pushState()); }
  };
  const disable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
      localStorage.removeItem('mc2_push');
      toast('通知をオフにしました');
    } catch (e) { errToast(e); } finally { setBusy(false); setSt(pushState()); }
  };
  const test = async () => { try { const r = await post('/api/push/test'); toast(r.sent ? 'テスト通知を送りました' : '送信先が見つかりません。いったんオフにしてからオンにしてください', { error: !r.sent }); } catch (e) { errToast(e); } };
  const dn = p.defaultNotify || [];
  const nt = p.notifyTypes || {};
  return (
    <Sheet {...props} title="通知">
      {!st.ok ? (
        <div class="notice warn"><Icon name="info" size={18} /><div>{st.ios && !st.standalone ? <>iPhone・iPadでは、Safariの共有ボタンから<b>「ホーム画面に追加」</b>したアプリで通知を受け取れます（iOS 16.4以降）。</> : st.denied ? 'ブラウザやOSの設定で、このサイトの通知を許可してください。' : 'この端末・ブラウザはプッシュ通知に対応していません。'}</div></div>
      ) : (
        <div class="set-group">
          <label class="set-row"><span class="grow"><div class="t">この端末で通知を受け取る</div><div class="s">予定の前・記念日の前にお知らせします</div></span><Switch checked={!!st.on} onChange={(v) => !busy && (v ? enable() : disable())} /></label>
          {st.on && <button class="set-row" onClick={test}><span class="grow"><div class="t">テスト通知を送る</div></span><Icon name="right" size={18} class="muted" /></button>}
        </div>
      )}
      <div class="set-h" style="margin-top:20px">新しい予定の通知（初期設定）</div>
      <div class="chips">{NOTIFY_TIMED.map((o) => <button class={'chip' + (dn.includes(o.v) ? ' on' : '')} onClick={() => updateSettings({ prefs: { defaultNotify: dn.includes(o.v) ? dn.filter((x) => x !== o.v) : [...dn, o.v] } })}>{o.l}</button>)}</div>
      <p class="hint">予定ごとに変えることもできます。シフトの通知は、シフトのテンプレートで設定できます。</p>
      {S.me && (
        <>
          <div class="set-h" style="margin-top:20px">共有のお知らせ</div>
          <div class="set-group">
            {NOTIFY_TYPES.map((t) => (
              <label class="set-row"><span class="grow"><div class="t">{t.l}</div><div class="s">{t.s}</div></span>
                <Switch checked={nt[t.k] !== false} label={t.l} onChange={(v) => updateSettings({ prefs: { notifyTypes: { ...nt, [t.k]: v } } })} /></label>
            ))}
          </div>
          <p class="hint">通知をオンにした端末に届きます。ほかの人が共有した予定について、どの知らせを受け取るかを選べます。</p>
          <MyNotices nt={nt} p={p} on={!!st.on} />
        </>
      )}
    </Sheet>
  );
}

// 自分あてのお知らせ（初期はすべてオフ。オンにしたものだけ届く）
function MyNotices({ nt, p, on }) {
  const setT = (k, v, extra = {}) => updateSettings({ prefs: { notifyTypes: { ...nt, [k]: v }, ...extra } });
  const rg = W.region;
  const wxLoc = p.wxNotify;
  // 天気のお知らせに使う地域：天気の設定で選んだ地域（約10kmの単位に丸める）。現在地を追い続けることはない
  const wxPlace = rg ? { lat: Math.round(rg.lat * 10) / 10, lon: Math.round(rg.lon * 10) / 10, name: String(rg.name || '').slice(0, 30) } : null;
  const wxSame = wxLoc && wxPlace && wxLoc.lat === wxPlace.lat && wxLoc.lon === wxPlace.lon;
  return (
    <>
      <div class="set-h" style="margin-top:20px">自分あてのお知らせ</div>
      <div class="set-group">
        <div class="set-row col">
          <label class="row" style="gap:10px;width:100%"><span class="grow"><div class="t">来月のシフトの入力忘れ</div><div class="s">来月のシフトがまだ1日も入っていないときだけ、夜8時にお知らせ</div></span>
            <Switch checked={nt.remind === true} label="来月のシフトの入力忘れ" onChange={(v) => setT('remind', v)} /></label>
          {nt.remind === true && <div style="margin-top:8px"><Seg value={p.remindDay || 25} onChange={(v) => updateSettings({ prefs: { remindDay: v } })} options={[{ v: 20, l: '毎月20日' }, { v: 25, l: '毎月25日' }, { v: 'last', l: '月末' }]} /></div>}
        </div>
        <label class="set-row"><span class="grow"><div class="t">来週のまとめ</div><div class="s">日曜の夜8時に、来週の予定とシフトの数をお知らせ（何もない週は送りません）</div></span>
          <Switch checked={nt.digest === true} label="来週のまとめ" onChange={(v) => setT('digest', v)} /></label>
        <div class="set-row col">
          <label class="row" style="gap:10px;width:100%"><span class="grow"><div class="t">雨や雪の日の朝</div><div class="s">{wxLoc ? `${wxLoc.name || '選んだ地域'}の予報が雨・雪のときだけ` : '天気の地域を選ぶと使えます'}</div></span>
            <Switch checked={nt.weather === true && !!wxLoc} label="雨や雪の日の朝" onChange={(v) => {
              if (v && !wxPlace) { openRegion(); return; }
              setT('weather', v, v ? { wxNotify: wxPlace } : {});
            }} /></label>
          {nt.weather === true && wxLoc && (
            <>
              <div style="margin-top:8px"><Seg value={p.wxHour || 7} onChange={(v) => updateSettings({ prefs: { wxHour: v } })} options={[{ v: 6, l: '6時' }, { v: 7, l: '7時' }, { v: 8, l: '8時' }]} /></div>
              {wxPlace && !wxSame && <button class="btn sm line" style="margin-top:8px" onClick={() => updateSettings({ prefs: { wxNotify: wxPlace } })}><Icon name="pin" size={15} />地域を「{wxPlace.name}」に変える</button>}
              <p class="hint" style="margin:8px 0 0">予報を取得できなかった日や、古い予報しかない日は送りません。現在地を追い続けることはありません。</p>
            </>
          )}
        </div>
      </div>
      {!on && <p class="hint">この端末の通知をオンにすると届きます。</p>}
    </>
  );
}

const NOTIFY_TYPES = [
  { k: 'change', l: '共有した予定の変更', s: '日時・場所・タイトルが変わったとき' },
  { k: 'cancel', l: '共有した予定の中止', s: '予定が削除されたとき' },
  { k: 'comment', l: 'コメント', s: '自分の予定や、コメントした予定に書き込みがあったとき' },
  { k: 'rsvp', l: '出欠の回答', s: '自分の予定に出欠の回答があったとき' },
  { k: 'poll', l: '日程調整', s: '日程調整が届いたとき・日程が決まったとき' },
  { k: 'shift', l: 'シフトの変更', s: 'シフトを共有してくれている人のシフトが変わったとき（入力が落ち着いてから、まとめて1回）' },
];

// ---------- ほかのカレンダーと連携 ----------
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function ExternalSheet(props) {
  const [feed, setFeed] = useState(null);
  const [subs, setSubs] = useState(null);
  const [gst, setGst] = useState(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const me = S.me;
  const load = () => {
    if (!me) return;
    get('/api/feed').then((r) => setFeed(r.url)).catch(() => setFeed(null));
    get('/api/icsubs').then((r) => setSubs(r.subs)).catch(() => setSubs([]));
    if (S.config.google) get('/api/google/status').then(setGst).catch(() => {});
  };
  useEffect(load, []);
  const makeFeed = async () => { try { const r = await post('/api/feed'); setFeed(r.url); } catch (e) { errToast(e); } };
  const stopFeed = async () => {
    if (!(await confirmDialog({ title: '購読URLを無効にしますか？', message: 'このURLを登録したカレンダーアプリには、予定が表示されなくなります。', ok: '無効にする', danger: true }))) return;
    try { await del('/api/feed'); setFeed(null); toast('購読URLを無効にしました'); } catch (e) { errToast(e); }
  };
  const addSub = async () => {
    if (!url.trim()) return;
    setBusy(true);
    try {
      const r = await post('/api/icsubs', { url: url.trim(), cat: 'private' });
      setUrl('');
      toast(r.ok ? `${r.count}件の予定を取り込みました` : r.error || '取り込めませんでした', { error: !r.ok });
      load();
      pull();
    } catch (e) { errToast(e); } finally { setBusy(false); }
  };
  const subMenu = (s) => openMenu(s.name, [
    { icon: 'refresh', label: '今すぐ更新', onClick: async () => { try { const r = await post(`/api/icsubs/${s.id}/sync`); toast(r.ok ? `${r.count}件を更新しました` : r.error || '更新できませんでした', { error: !r.ok }); load(); pull(); } catch (e) { errToast(e); } } },
    { icon: 'trash', label: '取り込みをやめる（予定も消えます）', danger: true, onClick: async () => { try { await del(`/api/icsubs/${s.id}`); toast('取り込みをやめました'); load(); pull(); } catch (e) { errToast(e); } } },
  ]);
  const importFile = async (file) => {
    try {
      const text = await file.text();
      // 時差・夏時間・繰り返し（第n曜日など）を反映して読み込む。過去の予定も含め、3年先までを対象にする
      const items = parseIcs(text, 3000, { from: '1970-01-01', to: addDays(todayLocal(), 1100) });
      if (!items.length) { toast('予定が見つかりませんでした', { error: true }); return; }
      const byUid = new Map();
      for (const e of Object.values(S.events)) if (isMine(e) && e.meta && e.meta.icsUid) byUid.set(e.meta.icsUid, e);
      const evs = items.map((it) => {
        const key = icsKey(it);
        const ex = key ? byUid.get(key) : null;
        return {
          ...(ex || {}), id: ex ? ex.id : newId('i'), kind: 'event', title: it.title || '（無題）', date: it.date, endDate: it.endDate || it.date, allDay: !!it.allDay,
          start: it.allDay ? '' : it.start, end: it.allDay ? '' : it.end, cat: (ex && ex.cat) || 'private', loc: it.loc || '', memo: it.memo || '',
          rrule: it.rrule || null, exdates: it.exdates || [], vis: (ex && ex.vis) || 'private', groups: (ex && ex.groups) || [], busyGroups: (ex && ex.busyGroups) || [], members: (ex && ex.members) || [],
          notify: (ex && ex.notify) || [], meta: { ...((ex && ex.meta) || {}), icsUid: key || undefined }, src: 'ics',
        };
      });
      const upd = evs.filter((e) => S.events[e.id]).length;
      if (!(await confirmDialog({ title: `${evs.length}件の予定を読み込みますか？`, message: `新規 ${evs.length - upd}件・更新 ${upd}件（同じ予定は重複しません）。自分だけの予定として登録します。`, ok: '読み込む' }))) return;
      for (let i = 0; i < evs.length; i += 300) saveEvents(evs.slice(i, i + 300), { label: `${evs.length}件の予定を読み込みました`, undo: i === 0 && evs.length <= 300 });
    } catch (e) { toast('ファイルを読み込めませんでした', { error: true }); }
  };
  const exportFile = () => {
    const evs = Object.values(S.events).filter((e) => isMine(e) && e.src !== 'icsub' && e.src !== 'google');
    download('minimum-calendar.ics', buildIcs(evs, 'ミニマムカレンダー', location.host), 'text/calendar');
  };
  const webcal = feed ? feed.replace(/^https:/, 'webcal:') : '';
  return (
    <Sheet {...props} title="ほかのカレンダーと連携">
      <p class="hint" style="margin:0 2px 14px">連携しなくても、このアプリだけで使えます。</p>
      <div class="set-h">Googleカレンダーなどの予定を、自動で取り込む</div>
      {me ? (
        <div class="set-group" style="padding:12px 14px">
          <div class="row"><input class="input grow" type="url" inputmode="url" placeholder="https://… または webcal://…" aria-label="カレンダーのURL" value={url} onInput={(e) => setUrl(e.currentTarget.value)} /><button class="btn" onClick={addSub} disabled={busy || !url.trim()}>{busy ? '取り込み中…' : '追加'}</button></div>
          <p class="hint">カレンダーの「iCal形式」のURLを貼り付けると、約15分ごとに自動で取り込みます（読み取りのみ）。時刻は日本時間に直し、毎週・第2火曜などの繰り返しもそのまま反映します。</p>
          <details class="howto">
            <summary>GoogleカレンダーのURLの調べ方</summary>
            <ol>
              <li>パソコンのブラウザで calendar.google.com を開きます（スマホのGoogleカレンダーアプリでは表示されません）</li>
              <li>左の「マイカレンダー」で、取り込みたいカレンダーの「︙」→「設定と共有」</li>
              <li>下のほうの「カレンダーの統合」にある「iCal 形式の非公開アドレス」をコピー</li>
              <li>上の欄に貼り付けて「追加」</li>
            </ol>
            <p>このURLを知っている人は予定を見られます。他人には教えないでください（このアプリでは暗号化して保管します）。会社や学校のアカウントでは、管理者の設定でこのURLが表示されないことがあります。</p>
          </details>
          <details class="howto">
            <summary>iPhone（iCloud）のカレンダーの場合</summary>
            <ol>
              <li>iPhoneの「カレンダー」→ 下の「カレンダー」→ 取り込みたいカレンダーの「ⓘ」</li>
              <li>「公開カレンダー」をオンにして「リンクを共有」→ コピー</li>
              <li>上の欄に貼り付けて「追加」</li>
            </ol>
            <p>「公開カレンダー」は、リンクを知っている人なら誰でも見られる設定です。</p>
          </details>
          <p class="hint">取り込んだ予定は自分だけに表示されます（共有相手には自動で共有されません）。変更は元のカレンダーで行ってください。元のカレンダー側の変更が届くまで、時間がかかることがあります。</p>
          {subs && subs.map((s) => (
            <button class="rowi" onClick={() => subMenu(s)}>
              <span class="ibox sm"><Icon name="calendar" size={16} /></span>
              <span class="grow"><div class="ttl" style="font-size:.9rem">{s.name}</div><div class={s.lastError ? 'sub danger-text' : 'sub'}>{s.lastError ? `取り込めませんでした：${s.lastError}（${s.lastSync ? `最後に取り込めたのは${ago(s.lastSync)}` : 'まだ一度も取り込めていません'}）` : `${s.count || 0}件・${ago(s.lastSync)}に確認`}</div></span>
              <Icon name="dots" size={18} class="muted" />
            </button>
          ))}
          <button class="btn sm line block" style="margin-top:10px" onClick={() => { closeSheet(); setTimeout(openEventReader, 230); }}><Icon name="sparkle" size={16} />URLがないときは、スクリーンショットから読み取る</button>
        </div>
      ) : <p class="hint">ログインすると使えます。</p>}

      <div class="set-h" style="margin-top:20px">このアプリの予定を、Apple・Googleカレンダーに表示</div>
      {me ? (
        <div class="set-group" style="padding:12px 14px">
          {feed ? (
            <>
              <div class="url-box"><span class="u">{feed}</span><button class="btn xs" onClick={async () => (await copyText(feed)) && toast('URLをコピーしました')}><Icon name="copy" size={14} />コピー</button></div>
              <div class="btn-row" style="margin-top:10px">
                <a class="btn sm line" href={webcal}>Appleカレンダーに追加</a>
                <a class="btn sm line" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`} target="_blank" rel="noopener">Googleカレンダーに追加</a>
              </div>
              <label class="rowi" style="margin-top:6px"><span class="grow"><div class="ttl" style="font-size:.9rem">共有された予定も含める</div><div class="sub">オフのときは自分の予定だけ</div></span><Switch checked={!!S.settings.prefs.feedIncludeShared} onChange={(v) => updateSettings({ prefs: { feedIncludeShared: v } })} /></label>
              <p class="hint">相手のカレンダーアプリが数時間おきに読み込みます（すぐには反映されません）。このURLを知っている人は予定を見られるので、他人に教えないでください。</p>
              <div class="btn-row" style="margin-top:8px"><button class="btn xs" onClick={makeFeed}>URLを作り直す</button><button class="btn xs danger" onClick={stopFeed}>無効にする</button></div>
            </>
          ) : <button class="btn primary block" onClick={makeFeed}><Icon name="link" size={18} />購読URLをつくる</button>}
        </div>
      ) : <p class="hint">ログインすると使えます。</p>}

      {S.config.google && me && (
        <>
          <div class="set-h" style="margin-top:20px">Googleカレンダー（アカウント連携）</div>
          <div class="set-group" style="padding:12px 14px">
            {gst && gst.connected ? (
              <>
                <p class="small" style="margin:0 0 8px">連携中・{gst.count}件・{ago(gst.lastSyncAt)}に更新{gst.lastError ? `（${gst.lastError}）` : ''}</p>
                <div class="btn-row"><button class="btn sm" onClick={async () => { try { const r = await post('/api/google/sync'); toast(r.ok ? `${r.count}件を取り込みました` : r.error || '失敗しました', { error: !r.ok }); load(); pull(); } catch (e) { errToast(e); } }}>今すぐ更新</button>
                  <button class="btn sm danger" onClick={async () => { try { await post('/api/google/disconnect'); toast('連携を解除しました'); load(); pull(); } catch (e) { errToast(e); } }}>連携を解除</button></div>
              </>
            ) : <a class="btn primary block" href="/api/google/connect">Googleアカウントで連携</a>}
          </div>
        </>
      )}

      <div class="set-h" style="margin-top:20px">カレンダーファイル（.ics）</div>
      <div class="set-group">
        <label class="set-row" style="position:relative;cursor:pointer"><span class="ibox sm"><Icon name="upload" size={17} /></span><span class="grow"><div class="t">.icsファイルを読み込む</div><div class="s">ほかのカレンダーアプリから書き出したファイルです。同じ予定を読み込んでも重複しません</div></span>
          <input type="file" accept=".ics,text/calendar" style="position:absolute;inset:0;opacity:0" onChange={(e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; if (f) importFile(f); }} /></label>
        <button class="set-row" onClick={exportFile}><span class="ibox sm"><Icon name="download" size={17} /></span><span class="grow"><div class="t">.icsファイルに書き出す</div><div class="s">自分の予定をすべて書き出します</div></span></button>
      </div>
    </Sheet>
  );
}
