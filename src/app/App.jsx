// アプリ全体の枠：上のバー・下のタブ・PCのサイドバー・シート
import { useEffect } from 'preact/hooks';
import { Icon } from './icons.jsx';
import { S, useStore, setUi, syncNow } from './lib/store.js';
import { SheetHost, MenuHost, ToastHost, Sheet, openSheet, closeSheet, closeAllSheets, Avatar, useMedia } from './ui.jsx';
import { colorVars, kindOf } from './lib/defaults.js';
import { todayLocal, isDate } from '../shared/dates.js';
import { CalendarScreen, MiniMonth } from './screens/Calendar.jsx';
import { AgendaScreen } from './screens/Agenda.jsx';
import { ShiftScreen } from './screens/Shift.jsx';
import { ShareScreen, InviteLanding, CreateGroupSheet } from './screens/Share.jsx';
import { openSettings } from './screens/Settings.jsx';
import { openTutorial, openAuth } from './screens/Auth.jsx';
import { newEvent, openEvent } from './screens/EventSheet.jsx';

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
  const pick = (v) => { setUi({ scope: v, hideMembers: [] }); onPick && onPick(); };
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

function TopBar({ tab, wide }) {
  const info = scopeInfo();
  const pendingInv = S.invites.length;
  const showScope = tab === 'calendar' || tab === 'agenda';
  const offline = !S.net.online;
  return (
    <header class="topbar">
      <div class="topbar-in">
        {showScope && (S.me || S.ui.scope !== 'all') ? (
          <button class="scope-btn" onClick={() => openSheet(ScopeSheet, {})} aria-label="表示するカレンダーを選ぶ">
            <span class="scope-dot" style={colorVars(info.color)}><Icon name={info.icon} size={14} /></span>
            <span class="t">{info.name}</span>
            <Icon name="down" size={16} class="muted" />
          </button>
        ) : (
          <div class="brand"><img src="/icons/icon-192.png" alt="" width="30" height="30" />ミニマムカレンダー</div>
        )}
        <div class="grow" />
        {(offline || S.queue.length > 0 || S.net.authExpired) && (
          <button class="icon-btn" onClick={() => (S.net.authExpired ? openAuth({ reason: 'ログインの有効期限が切れました。もう一度ログインしてください。' }) : syncNow())} aria-label="同期の状態" title={offline ? 'オフライン' : '未送信の変更があります'}>
            <Icon name={offline ? 'cloudoff' : 'sync'} size={20} />
          </button>
        )}
        {wide && <button class="icon-btn" onClick={() => newEvent({ date: S.ui.selected })} aria-label="予定を追加"><Icon name="plus" /></button>}
        <button class="icon-btn" onClick={openSettings} aria-label="設定・アカウント">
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
      <div class="brand"><img src="/icons/icon-192.png" alt="" width="30" height="30" />ミニマムカレンダー</div>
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
  const d = u.searchParams.get('d');
  const e = u.searchParams.get('e');
  const g = u.searchParams.get('google');
  if (d || e || g) history.replaceState(null, '', '/');
  if (g) {
    import('./lib/store.js').then(({ toast, pull }) => { toast(g === 'connected' ? 'Googleカレンダーと連携しました' : 'Googleカレンダーと連携できませんでした', { error: g !== 'connected' }); pull(); });
  }
  if (d && isDate(d)) {
    setUi({ tab: 'calendar', selected: d, cursor: d });
    if (e && S.events[e]) setTimeout(() => openEvent(S.events[e], d), 120);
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
