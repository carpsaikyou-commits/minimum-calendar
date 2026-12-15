// アプリ全体の枠：上のバー・下のタブ・PCのサイドバー・シート
import { useEffect } from 'preact/hooks';
import { Icon } from './icons.jsx';
import { S, useStore, setUi, syncNow, syncState, toast } from './lib/store.js';
import { SheetHost, MenuHost, ToastHost, Sheet, openSheet, closeSheet, closeAllSheets, Avatar, useMedia } from './ui.jsx';
import { colorVars, kindOf } from './lib/defaults.js';
import { todayLocal, isDate } from '../shared/dates.js';
import { CalendarScreen, MiniMonth } from './screens/Calendar.jsx';
import { AgendaScreen } from './screens/Agenda.jsx';
import { ShiftScreen } from './screens/Shift.jsx';
import { ShareScreen, InviteLanding, CreateGroupSheet } from './screens/Share.jsx';
import { openSettings } from './screens/Settings.jsx';
import { openTutorial, openAuth, openForgot } from './screens/Auth.jsx';
import { newEvent, openEvent } from './screens/EventSheet.jsx';
import { PollGuestSheet, openPoll } from './screens/Poll.jsx';
import { openSearch } from './screens/Search.jsx';
import { startWeather, refreshHome } from './lib/weather.js';

const TABS = [
  { id: 'agenda', label: '予定', icon: 'list' },
  { id: 'calendar', label: 'カレンダー', icon: 'calendar' },
  { id: 'shift', label: 'シフト', icon: 'shift' },
  { id: 'share', label: '共有', icon: 'users' },
];
const curTab = () => S.ui.tab || S.settings.prefs.startTab || 'calendar';
const goTab = (id) => {
  if (id === curTab()) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  setUi({ tab: id });
  window.scrollTo(0, 0);
};

// 表示中のカレンダー（すべて・自分・グループ）
export function scopeInfo(scope = S.ui.scope) {
  if (scope === 'mine') return { name: '自分の予定', icon: 'user', color: 'gray' };
  const g = S.groups.find((x) => x.id === scope);
  if (g) { const k = kindOf(g.kind); return { name: g.name, icon: k.icon, color: g.color || k.color, group: g }; }
  return { name: 'すべての予定', icon: 'calendar', color: 'pink' };
}
function ScopeList({ onPick }) {
  const pick = (v) => { setUi({ scope: v }); onPick && onPick(); };
  const Row = ({ v, info, sub }) => (
    <button class={S.ui.scope === v ? 'on' : ''} onClick={() => pick(v)}>
      <span class="scope-dot" style={colorVars(info.color)}><Icon name={info.icon} size={14} /></span>
      <span class="t">{info.name}{sub && <small class="muted" style="font-weight:500;margin-left:6px">{sub}</small>}</span>
      {S.ui.scope === v && <Icon name="check" size={18} />}
    </button>
  );
  return (
    <div class="cal-list">
      <Row v="all" info={scopeInfo('all')} />
      <Row v="mine" info={scopeInfo('mine')} />
      {S.groups.map((g) => <Row v={g.id} info={scopeInfo(g.id)} sub={`${g.members.length}人`} />)}
    </div>
  );
}
function ScopeSheet(props) {
  return (
    <Sheet {...props} title="表示するカレンダー">
      <ScopeList onPick={closeSheet} />
      {S.groups.some((g) => g.kind === 'work') && <p class="hint" style="margin:10px 4px 0">職場グループのメンバーの予定は「すべての予定」には出ません。グループを選ぶと表示されます。</p>}
      {S.me ? (
        <button class="btn line block" style="margin-top:14px" onClick={() => { closeSheet(); setTimeout(() => openSheet(CreateGroupSheet, {}), 220); }}><Icon name="plus" size={18} />グループをつくる</button>
      ) : (
        <p class="hint" style="margin-top:12px">ログインすると、恋人・家族・友達・職場の人と予定を共有できます。</p>
      )}
    </Sheet>
  );
}

// 同期の状態（保存済み／同期中／同期エラー／オフライン）。「保存済み」は保存直後だけ表示する
function SyncPill() {
  const st = syncState();
  if (st.k === 'local') return null;
  if (st.k === 'saved' && Date.now() - S.net.savedAt > 2500) return null;
  const tap = () => {
    if (st.k === 'auth') return openAuth({ reason: 'ログインの有効期限が切れました。もう一度ログインしてください。' });
    if (st.k === 'error' || st.k === 'offline') { toast(st.desc, { error: st.k === 'error' }); syncNow(); return; }
    toast(st.desc);
  };
  return (
    <button class={'sync-pill s-' + st.k} onClick={tap} aria-label={`同期の状態：${st.label}`}>
      <Icon name={st.icon} size={15} class={st.k === 'syncing' ? 'spin' : ''} /><span>{st.label}</span>
      {(st.k === 'offline' || st.k === 'error') && S.queue.length > 0 && <b class="num">{S.queue.length}</b>}
    </button>
  );
}

function TopBar({ tab, wide }) {
  const info = scopeInfo();
  const pendingInv = S.invites.length;
  const showScope = tab === 'calendar' || tab === 'agenda';
  const offline = !S.net.online;
  return (
    <header class="topbar">
      <div class="topbar-in">
        {showScope && (S.me || S.ui.scope !== 'all') ? (
          <button key="scope" class="scope-btn" onClick={() => openSheet(ScopeSheet, {})} aria-label="表示するカレンダーを選ぶ">
            <span class="scope-dot" style={colorVars(info.color)}><Icon name={info.icon} size={14} /></span>
            <span class="t">{info.name}</span>
            <Icon name="down" size={16} class="muted" />
          </button>
        ) : (
          <div key="brand" class="brand"><img src="/icons/icon-192.png?v=2" alt="" width="30" height="30" />ミニマムカレンダー</div>
        )}
        {/* key：同期の表示が出たり消えたりしても、ボタンの要素が入れかわらないように（押している途中に別のボタンになるのを防ぐ） */}
        <div key="grow" class="grow" />
        <SyncPill key="sync" />
        {showScope && <button key="search" class="icon-btn" onClick={openSearch} aria-label="予定をさがす"><Icon name="search" size={21} /></button>}
        <button key="settings" class="icon-btn" onClick={openSettings} aria-label="設定・アカウント">
          {S.me ? <Avatar p={S.me} size="sm" /> : <Icon name="user" size={22} />}
          {pendingInv > 0 && <span class="badge" />}
        </button>
      </div>
      {offline && <div class="offline-bar"><Icon name="cloudoff" size={14} />オフラインです。変更はこの端末に保存され、つながると送信されます。</div>}
    </header>
  );
}

function TabBar({ tab }) {
  return (
    <nav class="tabbar" aria-label="メニュー">
      {TABS.map((t) => (
        <button class={tab === t.id ? 'on' : ''} onClick={() => goTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
          <Icon name={t.icon} size={22} />
          {t.label}
          {t.id === 'share' && S.invites.length > 0 && <span class="dot" />}
        </button>
      ))}
    </nav>
  );
}

function SideBar({ tab }) {
  return (
    <aside class="side">
      <div class="brand"><img src="/icons/icon-192.png?v=2" alt="" width="30" height="30" />ミニマムカレンダー</div>
      <button class="btn primary block" onClick={() => newEvent({ date: S.ui.selected })}><Icon name="plus" size={18} />予定を追加</button>
      <nav class="side-nav" aria-label="メニュー">
        {TABS.map((t) => (
          <button class={tab === t.id ? 'on' : ''} onClick={() => goTab(t.id)}>
            <Icon name={t.icon} size={20} />{t.label}
            {t.id === 'share' && S.invites.length > 0 && <span class="badge" style="position:absolute;right:14px;top:18px;width:8px;height:8px;border-radius:50%;background:var(--rs)" />}
          </button>
        ))}
      </nav>
      <MiniMonth onPick={(d) => { setUi({ selected: d, cursor: d, tab: tab === 'calendar' || tab === 'agenda' ? tab : 'calendar' }); }} />
      <div>
        <h4>カレンダー</h4>
        <ScopeList />
        {S.me && <button class="link-btn" style="margin:6px 10px" onClick={() => openSheet(CreateGroupSheet, {})}>＋ グループをつくる</button>}
      </div>
    </aside>
  );
}

// 通知・招待リンクなど、URLから開く
function handleUrl(href) {
  const u = new URL(href, location.origin);
  const inv = u.pathname.match(/^\/i\/([A-Za-z0-9_-]{16,80})$/);
  if (inv) {
    history.replaceState(null, '', '/');
    setUi({ tab: 'share' });
    openSheet(InviteLanding, { token: inv[1] });
    return true;
  }
  const pl = u.pathname.match(/^\/p\/([0-9a-f]{36})$/);
  if (pl) {
    // 再読み込みしても同じ日程調整が開くよう、URLはそのままにする
    openSheet(PollGuestSheet, { token: pl[1] });
    return true;
  }
  const poll = u.searchParams.get('poll');
  if (poll && /^[0-9a-f-]{36}$/.test(poll)) {
    history.replaceState(null, '', '/');
    setUi({ tab: 'share' });
    if (S.me) openPoll(poll);
    return true;
  }
  const reset = u.searchParams.get('reset');
  if (reset && /^[0-9a-f]{64}$/.test(reset)) {
    history.replaceState(null, '', '/');
    openForgot({ token: reset });
    return true;
  }
  const d = u.searchParams.get('d');
  const e = u.searchParams.get('e');
  const g = u.searchParams.get('google');
  if (d || e || g) history.replaceState(null, '', '/');
  if (g) {
    import('./lib/store.js').then(({ toast, pull }) => { toast(g === 'connected' ? 'Googleカレンダーと連携しました' : 'Googleカレンダーと連携できませんでした', { error: g !== 'connected' }); pull(); });
  }
  if (d && isDate(d)) {
    setUi({ tab: 'calendar', selected: d, cursor: d });
    // 通知から開いたときは、同期が終わるまで少し待ってから予定を開く（最大10秒）
    if (e) {
      const tryOpen = (n) => { if (S.events[e]) openEvent(S.events[e], d); else if (n > 0) setTimeout(() => tryOpen(n - 1), 500); };
      setTimeout(() => tryOpen(20), 120);
    }
    return true;
  }
  return false;
}

export function App() {
  useStore();
  const wide = useMedia('(min-width: 1024px)');
  const tab = curTab();

  useEffect(() => {
    document.documentElement.classList.toggle('large', S.settings.prefs.textSize === 'large');
    document.documentElement.classList.toggle('xl', S.settings.prefs.textSize === 'xl');
  }, [S.settings.prefs.textSize]);

  useEffect(() => {
    const handled = handleUrl(location.href);
    const onMsg = (ev) => { if (ev.data && ev.data.type === 'open' && ev.data.url) { closeAllSheets(); handleUrl(ev.data.url); } };
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', onMsg);
    // はじめて使う人にだけ使い方を出す
    const t = setTimeout(() => {
      if (handled) return;
      const first = !localStorage.getItem('mc2_onboarded') && !S.settings.onboarded && !Object.keys(S.events).length;
      if (first) openTutorial();
    }, 700);
    return () => { clearTimeout(t); if ('serviceWorker' in navigator) navigator.serviceWorker.removeEventListener('message', onMsg); };
  }, []);

  // 天気：起動時・画面に戻ったとき・30分ごとに更新（予報は30分キャッシュ）
  useEffect(() => {
    startWeather();
    const onVis = () => { if (document.visibilityState === 'visible') refreshHome(); };
    document.addEventListener('visibilitychange', onVis);
    const iv = setInterval(() => refreshHome(), 30 * 60 * 1000);
    return () => { document.removeEventListener('visibilitychange', onVis); clearInterval(iv); };
  }, [S.settings.prefs.weather]);

  // 日付が変わったら「今日」を更新
  useEffect(() => {
    let last = todayLocal();
    const iv = setInterval(() => {
      const now = todayLocal();
      if (now !== last) { if (S.ui.selected === last) setUi({ selected: now, cursor: now }); last = now; }
    }, 60000);
    return () => clearInterval(iv);
  }, []);

  const Screen = tab === 'agenda' ? AgendaScreen : tab === 'shift' ? ShiftScreen : tab === 'share' ? ShareScreen : CalendarScreen;
  return (
    <>
      <div class={'app' + (wide ? ' wide' : '')} data-tab={tab}>
        {wide && <SideBar tab={tab} />}
        <div class="content">
          <TopBar tab={tab} wide={wide} />
          <main class="main" key={tab}><Screen /></main>
        </div>
        {!wide && <TabBar tab={tab} />}
        {!wide && (tab === 'calendar' || tab === 'agenda') && (
          <button class="fab" onClick={() => newEvent({ date: tab === 'calendar' ? S.ui.selected : todayLocal() })} aria-label="予定を追加"><Icon name="plus" size={26} /></button>
        )}
      </div>
      <SheetHost />
      <MenuHost />
      <ToastHost />
    </>
  );
}
