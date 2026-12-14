// 天気の表示（小さなアイコン・タップで開く時間ごとの予報・地域の設定）
import { useState, useEffect } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, toast, updateSettings, saveEvent } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, Switch } from '../ui.jsx';
import {
  W, wxEnabled, homeCell, dayWx, hourly, hourAt, describe, fetchedLabel, isStale, locate, setManualRegion, clearRegion,
  searchPlace, loadCell, cellKey, eventGeo, mapUrl, inForecast, FORECAST_DAYS, refreshHome,
} from '../lib/weather.js';
import { todayLocal, parts, WD, dow, addDays } from '../../shared/dates.js';

const deg = (v) => (v == null ? '―' : `${Math.round(v)}°`);

export function WxIcon({ code, size = 16, night = false, title }) {
  const d = describe(code, night);
  return <span class={'wx ' + d.tone} title={title || d.label}><Icon name={d.icon} size={size} stroke={1.9} /></span>;
}

// 月のカレンダー：日付の横の小さなアイコン（予報がある日だけ）
export function CellWx({ date }) {
  if (!wxEnabled()) return null;
  const w = dayWx(homeCell(), date);
  if (!w || w.code == null) return null;
  const d = describe(w.code);
  return <span class={'cwx wx ' + d.tone} aria-label={`${d.label} 最高${deg(w.max)} 最低${deg(w.min)}`}><Icon name={d.icon} size={12} stroke={2} /></span>;
}

// 週のカレンダー：天気・最高/最低・降水確率（30%以上のとき）
export function WeekWx({ date }) {
  if (!wxEnabled()) return null;
  const w = dayWx(homeCell(), date);
  if (!w || w.code == null) return <span class="wkwx empty" />;
  const d = describe(w.code);
  return (
    <span class={'wkwx wx ' + d.tone} aria-label={`${d.label} 最高${deg(w.max)} 最低${deg(w.min)} 降水確率${w.pop ?? '―'}%`}>
      <Icon name={d.icon} size={14} stroke={2} />
      <span class="t num"><b>{w.max}</b>/{w.min}</span>
      {w.pop != null && w.pop >= 30 && <span class="p num">{w.pop}%</span>}
    </span>
  );
}

function StaleNote({ cell, k }) {
  const err = k && W.error[k];
  if (!cell) return null;
  if (!isStale(cell) && !err) return null;
  return <div class="wx-stale"><Icon name="alert" size={13} />{fetchedLabel(cell)}時点の予報です{err ? '（最新の予報を取得できませんでした）' : ''}</div>;
}

function Source({ cell, onRegion }) {
  return (
    <div class="wx-src">
      <span>数値予報モデルに基づく参考値です（誤差を含むことがあります）{cell && cell.data ? `・${fetchedLabel(cell)} 更新` : ''}</span>
      {onRegion && <button class="link-btn sm" onClick={onRegion}>地域を変更</button>}
    </div>
  );
}

function Hours({ cell, date }) {
  const now = new Date(Date.now() + 9 * 3600000).getUTCHours();
  const list = hourly(cell, date, 3).filter((x) => date !== todayLocal() || x.h + 3 > now);
  if (!list.length) return <p class="muted small" style="margin:6px 2px">時間ごとの予報はありません</p>;
  return (
    <div class="wx-hours" role="list">
      {list.map((x) => (
        <div class="wx-h" role="listitem" aria-label={`${x.h}時 ${describe(x.code).label} ${deg(x.temp)} 降水確率${x.pop ?? '―'}% 風速${x.wind ?? '―'}メートル`}>
          <span class="hh num">{x.h}:00</span>
          <WxIcon code={x.code} size={20} night={x.h < 6 || x.h >= 18} />
          <b class="num">{deg(x.temp)}</b>
          <span class="pp num"><Icon name="umbrella" size={11} />{x.pop ?? '―'}%</span>
          <span class="ww num"><Icon name="wind" size={11} />{x.wind == null ? '―' : Math.round(x.wind)}m</span>
        </div>
      ))}
    </div>
  );
}

// 選んだ日の天気：1行で表示し、タップで時間ごとの予報をひらく
export function DayWeather({ date }) {
  const [open, setOpen] = useState(false);
  if (!wxEnabled() || !W.region) return null;
  const cell = homeCell();
  const k = cellKey(W.region.lat, W.region.lon);
  if (date < todayLocal()) return null;
  const w = dayWx(cell, date);
  if (!w) {
    if (!cell && W.loading[k]) return <div class="wx-row muted small">天気を読み込み中…</div>;
    if (!cell && W.error[k]) return <button class="wx-row muted small" onClick={() => refreshHome(true)}><Icon name="cloudoff" size={15} />天気を取得できませんでした・再読み込み</button>;
    if (!inForecast(date)) return <div class="wx-row muted small"><Icon name="wcloud" size={15} />{W.region.name}：この日の予報はまだありません</div>;
    return null;
  }
  const d = describe(w.code);
  return (
    <div class={'wx-box' + (open ? ' open' : '')}>
      <button class="wx-row" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${W.region.name}の天気 ${d.label} 最高${deg(w.max)} 最低${deg(w.min)} 降水確率${w.pop ?? '―'}%`}>
        <WxIcon code={w.code} size={20} />
        <span class="lbl">{d.label}</span>
        <span class="num tt"><b class="hi">{deg(w.max)}</b><span class="sl">/</span><b class="lo">{deg(w.min)}</b></span>
        <span class="num pp"><Icon name="umbrella" size={13} />{w.pop ?? '―'}%</span>
        <span class="where"><Icon name={W.region.mode === 'gps' ? 'locate' : 'pin'} size={12} />{W.region.name}</span>
        <Icon name={open ? 'up' : 'down'} size={16} class="chev" />
      </button>
      {open && (
        <div class="wx-more">
          <Hours cell={cell} date={date} />
          <StaleNote cell={cell} k={k} />
          <Source cell={cell} onRegion={openRegion} />
        </div>
      )}
      {!open && isStale(cell) && <StaleNote cell={cell} k={k} />}
      <Attr />
    </div>
  );
}

// カレンダーの上：選んだ日の天気・最高/最低気温・降水確率（選んだ日の予報がなければ今日）。タップで時間ごとの予報
export function WxStrip({ date }) {
  const [open, setOpen] = useState(false);
  if (!wxEnabled() || !W.region) return null;
  const cell = homeCell();
  const k = cellKey(W.region.lat, W.region.lon);
  const today = todayLocal();
  let day = date >= today ? date : today;
  let w = dayWx(cell, day);
  if (!w && day !== today) { day = today; w = dayWx(cell, today); }
  if (!w) {
    if (!cell && W.loading[k]) return <div class="wx-strip wx-row muted small">天気を読み込み中…</div>;
    if (!cell && W.error[k]) return <button class="wx-strip wx-row muted small" onClick={() => refreshHome(true)}><Icon name="cloudoff" size={15} />天気を取得できませんでした・再読み込み</button>;
    return null;
  }
  const d = describe(w.code);
  const lab = day === today ? '今日' : day === addDays(today, 1) ? '明日' : weekdayLabel(day);
  return (
    <div class={'wx-box wx-strip' + (open ? ' open' : '')}>
      <button class="wx-row" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${lab}の${W.region.name}の天気 ${d.label} 最高${deg(w.max)} 最低${deg(w.min)} 降水確率${w.pop ?? '―'}%`}>
        <span class={'wd' + (day === today ? ' t' : '')}>{lab}</span>
        <WxIcon code={w.code} size={20} />
        <span class="lbl">{d.label}</span>
        <span class="num tt"><b class="hi">{deg(w.max)}</b><span class="sl">/</span><b class="lo">{deg(w.min)}</b></span>
        <span class="num pp"><Icon name="umbrella" size={13} />{w.pop ?? '―'}%</span>
        <span class="where"><Icon name={W.region.mode === 'gps' ? 'locate' : 'pin'} size={12} />{W.region.name}</span>
        <Icon name={open ? 'up' : 'down'} size={16} class="chev" />
      </button>
      {open && (
        <div class="wx-more">
          <Hours cell={cell} date={day} />
          <StaleNote cell={cell} k={k} />
          <Source cell={cell} onRegion={openRegion} />
          <Attr />
        </div>
      )}
      {!open && isStale(cell) && <StaleNote cell={cell} k={k} />}
    </div>
  );
}

// 天気を表示している画面の下に置く出典（天気を表示していないときは出さない）
export function WxAttr() { return wxEnabled() && W.region ? <Attr /> : null; }

// 天気を表示する場所には必ず出典（Open-Meteo）のリンクを置く
export function Attr() {
  return <a class="wx-attr" href="https://open-meteo.com/" target="_blank" rel="noopener">Weather data by Open-Meteo.com</a>;
}

// 予定タブ：今日の天気（現在の天気・気温・最高/最低・降水確率）
export function TodayWeather() {
  const [open, setOpen] = useState(false);
  if (!wxEnabled()) return null;
  if (!W.region) {
    return (
      <button class="wx-setup" onClick={openRegion}>
        <Icon name="wpartly" size={18} /><span>天気を表示する地域を設定</span><Icon name="right" size={15} />
      </button>
    );
  }
  const cell = homeCell();
  const k = cellKey(W.region.lat, W.region.lon);
  const today = todayLocal();
  const w = dayWx(cell, today);
  const cur = cell && cell.data && cell.data.current;
  if (!w) {
    return (
      <div class="wx-today muted small">
        {W.loading[k] ? '天気を読み込み中…' : <button class="link-btn" onClick={() => refreshHome(true)}><Icon name="cloudoff" size={15} />天気を取得できませんでした・再読み込み</button>}
      </div>
    );
  }
  const stale = isStale(cell);
  const night = cur ? cur.day === 0 : false;
  const d = describe(cur && !stale ? cur.code : w.code, night);
  return (
    <div class={'wx-today' + (open ? ' open' : '')}>
      <button class="wx-today-row" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span class={'big wx ' + d.tone}><Icon name={d.icon} size={30} stroke={1.7} /></span>
        <span class="grow" style="flex:1;min-width:0">
          <span class="place"><Icon name={W.region.mode === 'gps' ? 'locate' : 'pin'} size={12} />{W.region.name}</span>
          <span class="line">
            {cur && !stale ? <b class="now num">{deg(cur.temp)}</b> : null}
            <span class="lbl">{d.label}</span>
          </span>
        </span>
        <span class="side num">
          <span><span class="k">最高</span><b class="hi">{deg(w.max)}</b><span class="k">最低</span><b class="lo">{deg(w.min)}</b></span>
          <span><Icon name="umbrella" size={12} />降水 {w.pop ?? '―'}%</span>
        </span>
      </button>
      {stale && <StaleNote cell={cell} k={k} />}
      {open && (
        <div class="wx-more">
          <Hours cell={cell} date={today} />
          <Source cell={cell} onRegion={openRegion} />
        </div>
      )}
      <Attr />
    </div>
  );
}

// ---------- 地域の設定 ----------
export function openRegion() { openSheet(RegionSheet, {}); }

function PlaceSearch({ initial = '', onPick, placeholder = '例：福岡市、渋谷区、那覇' }) {
  const [q, setQ] = useState(initial);
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (text) => {
    const v = (text ?? q).trim();
    if (!v) return;
    setBusy(true); setErr('');
    try {
      const r = await searchPlace(v);
      setList(r);
      if (!r.length) setErr('見つかりませんでした。市区町村名や駅名でお試しください');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  useEffect(() => { if (initial) run(initial); }, []);
  return (
    <div class="place-search">
      <form class="row" style="gap:8px" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <input class="input grow" style="flex:1" value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder={placeholder} enterkeyhint="search" aria-label="地域や場所の名前" />
        <button class="btn sm line" type="submit" disabled={busy}><Icon name="search" size={16} />{busy ? '検索中' : '検索'}</button>
      </form>
      {err && <p class="small" style="color:var(--out);margin:8px 2px 0">{err}</p>}
      {list && list.length > 0 && (
        <div class="place-list" role="list">
          {list.length > 1 && <div class="small muted" style="margin:10px 2px 4px">候補が{list.length}件あります。選んでください</div>}
          {list.map((p) => (
            <button class="place-item" role="listitem" onClick={() => onPick(p)}><Icon name="pin" size={16} /><span>{p.name}</span><Icon name="right" size={15} /></button>
          ))}
        </div>
      )}
    </div>
  );
}

function RegionSheet(props) {
  const on = wxEnabled();
  const r = W.region;
  return (
    <Sheet {...props} title="天気の地域">
      <div class="rows" style="margin-bottom:14px">
        <div class="rowi">
          <span class="ibox"><Icon name="wpartly" size={20} /></span>
          <div class="grow"><div class="ttl">カレンダーに天気を表示</div><div class="sub">予報があるのは今日から{FORECAST_DAYS}日先までです</div></div>
          <Switch checked={on} onChange={(v) => updateSettings({ prefs: { weather: v } })} label="天気を表示" />
        </div>
        {r && (
          <div class="rowi">
            <span class="ibox"><Icon name={r.mode === 'gps' ? 'locate' : 'pin'} size={20} /></span>
            <div class="grow"><div class="ttl">{r.name}</div><div class="sub">{r.mode === 'gps' ? '現在地から設定' : '手動で設定'}</div></div>
          </div>
        )}
      </div>
      <button class="btn block line" onClick={async () => { if (await locate()) { toast('現在地の天気を表示します'); closeSheet(); } }} disabled={W.locating}>
        <Icon name="locate" size={18} />{W.locating ? '現在地を確認しています…' : '現在地を使う'}
      </button>
      {W.locError && <p class="small" style="color:var(--out);margin:8px 2px 0">{W.locError}</p>}
      <p class="hint small" style="margin:10px 2px 16px">
        現在地は天気を調べるためだけに使います。市区町村がわかる程度に粗くしてから送り、保存するのはこの端末の中だけです。共有グループのメンバーには公開されません。常に追跡することはありません。
      </p>
      <div class="lb small" style="font-weight:700;margin:0 2px 6px">地域を検索（旅行や出張のときも）</div>
      <PlaceSearch onPick={(p) => { setManualRegion(p); toast(`${p.name}の天気を表示します`); closeSheet(); }} />
      {r && (
        <button class="btn block ghost danger-text" style="margin-top:18px" onClick={() => { clearRegion(); toast('位置情報と天気の地域を削除しました'); closeSheet(); }}>
          <Icon name="trash" size={17} />位置情報の利用をやめる（地域を削除）
        </button>
      )}
      <p class="small muted" style="margin:14px 2px 0;line-height:1.6">
        天気は <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a>（CC BY 4.0）の数値予報モデル（気象庁などのデータを含む）に基づく参考値で、誤差を含むことがあります。警報・注意報や防災の判断には気象庁の情報をご確認ください。地域名：国土地理院
      </p>
    </Sheet>
  );
}

// ---------- 予定の場所の天気 ----------
export function EventWeather({ ev, date, editable }) {
  const [picking, setPicking] = useState(false);
  const [tmpGeo, setTmpGeo] = useState(null);
  const geo = eventGeo(ev) || tmpGeo;
  const target = geo ? { lat: geo.lat, lon: geo.lon, name: geo.n, kind: 'event' } : W.region ? { lat: W.region.lat, lon: W.region.lon, name: W.region.name, kind: 'home' } : null;
  const k = target ? cellKey(target.lat, target.lon) : null;
  useEffect(() => { if (target && wxEnabled() && date >= todayLocal() && inForecast(date)) loadCell(target.lat, target.lon); }, [k, date]);
  if (!wxEnabled() || date < todayLocal()) return null;

  const pick = (p) => {
    const g = { n: p.name, lat: p.lat, lon: p.lon };
    setPicking(false);
    if (editable) saveEvent({ ...ev, meta: { ...(ev.meta || {}), geo: g } }, { label: `${p.name}の天気を表示します`, undo: false });
    else setTmpGeo(g);
  };
  if (picking) {
    return (
      <div class="ev-wx">
        <div class="small" style="font-weight:700;margin:0 2px 8px">予定の場所の地域を選ぶ</div>
        <PlaceSearch initial={ev.loc || ''} onPick={pick} placeholder="例：渋谷、博多駅、那覇市" />
        <p class="hint small" style="margin:8px 2px 0">場所の文字だけを地図の検索サービス（国土地理院・Open-Meteo）に送って地域を調べます。タイトルやメモは送りません。</p>
        <button class="link-btn sm" style="margin-top:6px" onClick={() => setPicking(false)}>やめる</button>
      </div>
    );
  }
  if (!target) {
    return ev.loc ? <div class="ev-wx"><button class="link-btn" onClick={() => setPicking(true)}><Icon name="wpartly" size={16} />この場所の天気を見る</button></div> : null;
  }
  const cell = W.cells[k];
  const head = (
    <div class="ev-wx-h">
      <Icon name={target.kind === 'event' ? 'pin' : W.region && W.region.mode === 'gps' ? 'locate' : 'pin'} size={13} />
      <b>{target.name}</b>の天気<span class="muted">（{target.kind === 'event' ? '予定の場所' : W.region && W.region.mode === 'gps' ? '現在地' : '設定した地域'}）</span>
    </div>
  );
  const change = ev.loc && (
    <button class="link-btn sm" onClick={() => setPicking(true)}>{target.kind === 'event' ? '地域を変更' : 'この予定の場所の天気を見る'}</button>
  );
  if (!inForecast(date)) {
    return <div class="ev-wx">{head}<div class="muted small" style="margin:4px 2px">予報はまだありません（{FORECAST_DAYS}日先まで表示できます）</div>{change}</div>;
  }
  const w = dayWx(cell, date);
  if (!w) {
    return <div class="ev-wx">{head}<div class="muted small" style="margin:4px 2px">{W.loading[k] ? '読み込み中…' : W.error[k] ? '天気を取得できませんでした' : '予報はまだありません'}</div>{change}</div>;
  }
  const at = !ev.allDay && ev.start ? hourAt(cell, date, ev.start) : null;
  const d = describe(w.code);
  return (
    <div class="ev-wx">
      {head}
      <div class="ev-wx-b">
        <WxIcon code={w.code} size={24} />
        <span class="lbl">{d.label}</span>
        <span class="num"><b class="hi">{deg(w.max)}</b>/<b class="lo">{deg(w.min)}</b></span>
        <span class="num"><Icon name="umbrella" size={13} />{w.pop ?? '―'}%</span>
      </div>
      {at && (
        <div class="ev-wx-at small">
          <b class="num">{Number(ev.start.slice(0, 2))}時ごろ</b>　{describe(at.code).label}・{deg(at.temp)}・降水確率 {at.pop ?? '―'}%{at.wind != null ? `・風 ${Math.round(at.wind)}m/s` : ''}
        </div>
      )}
      <StaleNote cell={cell} k={k} />
      <div class="row" style="gap:12px;margin-top:4px;flex-wrap:wrap">{change}<span class="wx-src-mini">{fetchedLabel(cell)} 更新・<a href="https://open-meteo.com/" target="_blank" rel="noopener">Weather data by Open-Meteo.com</a>（参考値）</span></div>
    </div>
  );
}

export function MapLink({ q }) {
  if (!q) return null;
  return <a class="btn xs line" href={mapUrl(q)} target="_blank" rel="noopener"><Icon name="map" size={14} />地図で開く</a>;
}

export function weekdayLabel(date) { const [, m, d] = parts(date); return `${m}/${d}（${WD[dow(date)]}）`; }
