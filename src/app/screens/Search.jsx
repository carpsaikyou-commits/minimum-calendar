// 予定の検索（タイトル・メモ・場所・カテゴリ）。端末内のデータだけで探す（オフラインでも使える）
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, categoryOf } from '../lib/store.js';
import { Sheet, openSheet, closeSheet, HScroll } from '../ui.jsx';
import { colorVars, pal } from '../lib/defaults.js';
import { dayLabel, timeRange, dayTone, ownerOf, isMine, evTitle, shiftAlias } from '../lib/cal.js';
import { todayLocal, addDays, parts } from '../../shared/dates.js';
import { occurrences, rruleLabel } from '../../shared/recur.js';
import { openEvent } from './EventSheet.jsx';

export function openSearch() { openSheet(SearchSheet, {}); }

// ひらがな・カタカナ、全角・半角、大文字・小文字の違いを気にせず探す
export const fold = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');

export function searchEvents(q, cat, events = Object.values(S.events), today = todayLocal()) {
  const words = String(q || '').split(/[\s　]+/).map(fold).filter(Boolean);
  if (!words.length && !cat) return [];
  const out = [];
  for (const ev of events) {
    if (ev.busy || ev.deleted) continue;
    if (cat && ev.cat !== cat) continue;
    const c = categoryOf(ev);
    const hay = fold([ev.title, shiftAlias(ev), ev.memo, ev.loc, c && c.name, ev.meta && ev.meta.meet].join(' '));
    if (!words.every((w) => hay.includes(w))) continue;
    // 繰り返しの予定は、今日以降でいちばん近い日
    let date = ev.date;
    if (ev.rrule) {
      const occ = occurrences(ev, today, addDays(today, 400));
      date = occ.length ? occ[0].date : ev.date;
    }
    out.push({ ev, date });
  }
  // これからの予定を近い順に、そのあと過去の予定を新しい順に
  const up = out.filter((x) => (x.ev.endDate || x.date) >= today || x.date >= today).sort((a, b) => (a.date + (a.ev.start || '')).localeCompare(b.date + (b.ev.start || '')));
  const past = out.filter((x) => !up.includes(x)).sort((a, b) => b.date.localeCompare(a.date));
  return [...up.map((x) => ({ ...x, past: false })), ...past.map((x) => ({ ...x, past: true }))].slice(0, 200);
}

function SearchSheet(props) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(null);
  const ref = useRef();
  useEffect(() => { setTimeout(() => ref.current && ref.current.focus(), 250); }, []);
  const cats = S.settings.categories || [];
  const res = useMemo(() => searchEvents(q, cat), [q, cat, S.rev]);
  const firstPast = res.findIndex((r) => r.past);
  const hl = (text) => {
    const w = q.trim().split(/[\s　]+/).filter(Boolean)[0];
    if (!w || !text) return text;
    const i = text.toLowerCase().indexOf(w.toLowerCase());
    return i < 0 ? text : <>{text.slice(0, i)}<mark>{text.slice(i, i + w.length)}</mark>{text.slice(i + w.length)}</>;
  };
  return (
    <Sheet {...props} full title="予定をさがす">
      <div class="search-box">
        <Icon name="search" size={18} />
        <input ref={ref} type="search" class="grow" value={q} placeholder="タイトル・メモ・場所で検索" aria-label="検索する言葉" enterkeyhint="search" onInput={(e) => setQ(e.currentTarget.value)} />
        {q && <button class="icon-btn sm" aria-label="消す" onClick={() => { setQ(''); ref.current && ref.current.focus(); }}><Icon name="x" size={16} /></button>}
      </div>
      <HScroll outer="mb12" class="chips scroll">
        {cats.map((c) => <button class={'chip' + (cat === c.id ? ' on' : '')} style={colorVars(c.color)} aria-pressed={cat === c.id} onClick={() => setCat(cat === c.id ? null : c.id)}><Icon name={c.icon || 'tag'} size={14} />{c.name}</button>)}
      </HScroll>
      {!q.trim() && !cat ? (
        <p class="hint" style="text-align:center;margin-top:24px">言葉を入れるか、カテゴリを選んでください。<br />この端末に保存された予定から探します。</p>
      ) : !res.length ? (
        <p class="hint" style="text-align:center;margin-top:24px">見つかりませんでした</p>
      ) : (
        <>
          <div class="small muted" style="margin:0 4px 6px">{res.length >= 200 ? '200件以上' : `${res.length}件`}</div>
          <div class="search-res">
            {res.map((r, i) => {
              const c = categoryOf(r.ev);
              const p = pal(c ? c.color : 'gray');
              const owner = !isMine(r.ev) ? ownerOf(r.ev) : null;
              return (
                <>
                  {i === firstPast && <div class="set-h" style="margin-top:14px">過去の予定</div>}
                  <button class={'search-item' + (r.past ? ' past' : '')} onClick={() => { closeSheet(); setTimeout(() => openEvent(r.ev, r.date), 230); }}>
                    <span class="bar" style={{ background: p.c }} />
                    <span class="grow">
                      <span class="ttl">{hl(evTitle(r.ev))}</span>
                      <span class="sub"><span class={dayTone(r.date)}>{dayLabel(r.date)}</span>{parts(r.date)[0] !== parts(todayLocal())[0] ? `・${parts(r.date)[0]}年` : ''}・{timeRange(r.ev, null, r.date)}{r.ev.rrule ? `・${rruleLabel(r.ev.rrule)}` : ''}</span>
                      {(r.ev.loc || owner) && <span class="sub">{r.ev.loc ? <>{hl(r.ev.loc)}</> : null}{r.ev.loc && owner ? '・' : ''}{owner ? `${owner.name}さん` : ''}</span>}
                      {r.ev.memo && q.trim() && fold(r.ev.memo).includes(fold(q.trim().split(/[\s　]+/)[0])) && <span class="sub memo">{hl(r.ev.memo.replace(/\s+/g, ' ').slice(0, 80))}</span>}
                    </span>
                    <Icon name="right" size={16} class="muted" />
                  </button>
                </>
              );
            })}
          </div>
        </>
      )}
    </Sheet>
  );
}
