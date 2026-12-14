// 予定タブ：今日・次のシフト・大切な日・これからの予定
import { useState, useEffect } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, setUi, peopleMap } from '../lib/store.js';
import { Chara, CHARA_WAVE } from '../ui.jsx';
import { colorVars, annivType } from '../lib/defaults.js';
import { occurrencesIn, byDate, compareOcc, isMine, inScope, dayLabel, relDay, dayTone, nextAnniv, hm, shiftMinutes, minutesLabel, timeRange } from '../lib/cal.js';
import { addDays, todayLocal, parts, WD, dow, nowJST, toMin, diffDays } from '../../shared/dates.js';
import { EvRow } from './Calendar.jsx';
import { newEvent, openEvent } from './EventSheet.jsx';
import { InviteBanners } from './Share.jsx';
import { TodayWeather } from './Weather.jsx';

// 「あと◯時間◯分」
const until = (m) => (m < 60 ? `${m}分` : minutesLabel(m));
const shortCode = (e) => (e.meta && e.meta.short) || e.title.slice(0, 1);

// 今日のまとめ：勤務・次の予定・大切な人の今日の勤務（関係のあるものだけを出す）
// 自分の今日のシフト（前日から続く夜勤で、まだ終わっていないものを優先）
function myTodayShift(today, nowMin) {
  const yesterday = addDays(today, -1);
  const mineAll = Object.values(S.events).filter((e) => e.kind === 'shift' && isMine(e));
  const night = mineAll.find((e) => e.date === yesterday && !e.allDay && e.endDate === today && toMin(e.end) > nowMin);
  // 大切な人の今日の勤務（共有されているものだけ。職場グループだけの共有は出さない。1人1件・4人まで）
  const byOwner = new Map();
  for (const e of Object.values(S.events)) {
    if (e.kind !== 'shift' || isMine(e) || e.date !== today || !inScope(e, 'all', S.ui.hideMembers)) continue;
    if (!byOwner.has(e.owner)) byOwner.set(e.owner, e);
  }
  return { shift: night || mineAll.find((e) => e.date === today) || null, night: !!night, others: [...byOwner.values()].slice(0, 4) };
}

function TodayBrief({ today, nowMin, todays, upcoming, people, mt }) {
  const { shift } = mt;
  const night = mt.night ? shift : null;
  const lines = [];
  if (shift) {
    const off = shift.meta && shift.meta.isOff;
    let status = '';
    if (off) status = '今日はお休みです';
    else if (shift.allDay) status = '';
    else if (shift === night) status = `勤務中・終了まであと${until(toMin(shift.end) - nowMin)}`;
    else {
      const st = toMin(shift.start);
      let en = toMin(shift.end); if (en <= st) en += 1440;
      if (nowMin < st) status = `勤務開始まであと${until(st - nowMin)}`;
      else if (nowMin < en) status = `勤務中・終了まであと${until(en - nowMin)}`;
      else status = 'おつかれさまでした';
    }
    lines.push(
      <button class="tb-row" onClick={() => openEvent(shift, shift.date)}>
        <span class={'tb-ic sc' + (off ? ' off' : '')} style={colorVars(shift.meta && shift.meta.color || 'blue')}>{shortCode(shift)}</span>
        <span class="grow">
          <div class="t">{off ? shift.title : <>{shift.title}{!shift.allDay && <span class="num">　{hm(shift.start)}〜{hm(shift.end)}</span>}</>}</div>
          <div class="s">{[status, !off && !shift.allDay ? `実働${minutesLabel(shiftMinutes(shift))}` : ''].filter(Boolean).join('・')}</div>
        </span>
      </button>
    );
  }
  // 次の予定（今日これから、なければ明日。それより先は下の「これからの予定」と重なるので出さない）
  let next = null;
  for (const o of todays) {
    const e = o.ev;
    if (e.kind === 'shift' || e.kind === 'anniv' || e.allDay || o.date !== today) continue;
    if (toMin(e.start) > nowMin) { next = { o, d: today }; break; }
  }
  if (!next) {
    for (const [d, l] of upcoming) {
      if (diffDays(today, d) > 1) break;
      const o = l.find((x) => x.ev.kind !== 'shift' && x.ev.kind !== 'anniv');
      if (o) { next = { o, d }; break; }
    }
  }
  if (next) {
    const e = next.o.ev;
    const own = isMine(e) ? null : people.get(e.owner);
    const when = next.d === today ? `あと${until(toMin(e.start) - nowMin)}` : `${relDay(next.d, today) || dayLabel(next.d)}${e.allDay ? '' : ` ${hm(e.start)}`}`;
    lines.push(
      <button class="tb-row" onClick={() => openEvent(e, next.o.date)}>
        <span class="tb-ic"><Icon name="clock" size={17} /></span>
        <span class="grow">
          <div class="t">{e.busy ? '予定あり' : e.title}{own ? <span class="muted">（{own.name}さん）</span> : null}</div>
          <div class="s">次の予定・{when}{next.d === today ? `（${hm(e.start)}〜）` : ''}</div>
        </span>
      </button>
    );
  }
  for (const e of mt.others) {
    const uid = e.owner;
    const p = people.get(uid);
    if (!p) continue;
    const off = e.meta && e.meta.isOff;
    lines.push(
      <button class="tb-row" onClick={() => openEvent(e, e.date)}>
        <span class={'tb-ic sc' + (off ? ' off' : '')} style={colorVars(e.meta && e.meta.color || p.color || 'blue')}>{e.busy ? '・' : shortCode(e)}</span>
        <span class="grow">
          <div class="t">{p.name}さん<span class="muted">の今日</span></div>
          <div class="s">{e.busy ? '予定あり' : off ? e.title : `${e.title}${e.allDay ? '' : `・${hm(e.start)}〜${hm(e.end)}`}`}</div>
        </span>
      </button>
    );
  }
  if (!lines.length) return null;
  return <div class="today-brief card">{lines}</div>;
}

export function AgendaScreen() {
  const [days, setDays] = useState(30);
  // 残り時間の表示を1分ごとに更新
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 60000); return () => clearInterval(t); }, []);
  const today = todayLocal();
  const end = addDays(today, days);
  const occ = occurrencesIn(addDays(today, -1), end);
  const map = byDate(occ);
  const people = peopleMap();
  const todays = (map.get(today) || []).slice().sort(compareOcc);
  const upcoming = [];
  for (let d = addDays(today, 1); d <= end; d = addDays(d, 1)) {
    const l = (map.get(d) || []).filter((o) => o.date === d || o.ev.allDay).sort(compareOcc);
    if (l.length) upcoming.push([d, l]);
  }
  const nowMin = nowJST().min;
  const nextShift = Object.values(S.events)
    .filter((e) => e.kind === 'shift' && isMine(e) && (e.date > today || (e.date === today && (e.allDay || toMin(e.end) > nowMin || e.endDate > today))))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start || '') < (b.start || '') ? -1 : 1))[0];
  // 近日中（60日以内）の記念日だけを出す
  const annivs = Object.values(S.events).filter((e) => e.kind === 'anniv').map((e) => ({ e, n: nextAnniv(e, today) })).filter((x) => x.n && x.n.days <= 60).sort((a, b) => a.n.days - b.n.days).slice(0, 4);
  const hasAnniv = Object.values(S.events).some((e) => e.kind === 'anniv');
  const empty = !Object.keys(S.events).length;
  const mt = myTodayShift(today, nowMin);
  // 今日のシフトは上のまとめに出すので、「今日の予定」には重ねて出さない
  const todayList = todays.filter((o) => o.ev !== mt.shift && !mt.others.includes(o.ev));
  const [ty, tm, td] = parts(today);

  return (
    <div>
      <div class="agenda-hero">
        <div class="grow" style="flex:1">
          <div class="kicker">TODAY</div>
          <div class="d num">{tm}月{td}日（{WD[dow(today)]}）</div>
        </div>
      </div>
      <TodayWeather />
      <InviteBanners />
      {!empty && <TodayBrief today={today} nowMin={nowMin} todays={todays} upcoming={upcoming} people={people} mt={mt} />}
      {empty ? (
        <div class="card pinky" style="padding:20px 18px">
          <Chara src={CHARA_WAVE} lg>
            <b>ようこそ！</b><br />大切な人と予定を共有できるカレンダーです。まずはシフトか予定を登録してみましょう。
          </Chara>
          <div class="btn-row" style="margin-top:16px">
            <button class="btn primary" onClick={() => setUi({ tab: 'shift' })}><Icon name="shift" size={18} />シフトを登録</button>
            <button class="btn line" onClick={() => newEvent({ date: today })}><Icon name="plus" size={18} />予定を追加</button>
          </div>
        </div>
      ) : (
        <div class="agenda-grid">
          <div>
            <div class="card">
              <div class="card-h"><h3>今日の予定</h3><button class="btn xs line" onClick={() => newEvent({ date: today })}><Icon name="plus" size={13} />追加</button></div>
              {todayList.length ? <div class="evlist">{todayList.map((o) => <EvRow o={o} date={today} people={people} />)}</div> : <p class="muted small" style="margin:0 2px">{mt.shift ? '勤務のほかの予定はありません' : '今日の予定はありません'}</p>}
            </div>
            <div class="card">
              <div class="card-h"><h3>これからの予定</h3></div>
              {upcoming.length ? upcoming.map(([d, l]) => {
                const [, m, dd] = parts(d);
                const rel = relDay(d, today);
                return (
                  <div class="ag-day">
                    <button class={'ag-date ' + dayTone(d)} onClick={() => setUi({ tab: 'calendar', selected: d, cursor: d })} aria-label={dayLabel(d)}>
                      <b>{dd}</b><span>{m}月・{WD[dow(d)]}</span>{rel && <div><span class="rel">{rel}</span></div>}
                    </button>
                    <div class="evlist">{l.map((o) => <EvRow o={o} date={d} people={people} />)}</div>
                  </div>
                );
              }) : <p class="muted small" style="margin:0 2px">{days}日以内の予定はありません</p>}
              {days < 365 && <button class="btn sm line block" style="margin-top:12px" onClick={() => setDays(days + 60)}>もっと先まで見る</button>}
            </div>
          </div>
          <div>
            {nextShift && nextShift.date !== today && (
              <div class="card">
                <div class="card-h"><h3>次のシフト</h3><button class="link-btn" onClick={() => setUi({ tab: 'shift' })}>シフト<Icon name="right" size={14} /></button></div>
                <button class="next-shift" style="width:100%;text-align:left" onClick={() => openEvent(nextShift, nextShift.date)}>
                  <span class={'big' + (nextShift.meta && nextShift.meta.isOff ? ' off' : '')} style={colorVars(nextShift.meta && nextShift.meta.color || 'blue')}>{(nextShift.meta && nextShift.meta.short) || nextShift.title.slice(0, 1)}</span>
                  <span class="grow" style="flex:1">
                    <div style="font-weight:700">{relDay(nextShift.date, today) || dayLabel(nextShift.date)}　{nextShift.title}</div>
                    <div class="small muted">{nextShift.allDay ? dayLabel(nextShift.date) : `${dayLabel(nextShift.date)}・${timeRange(nextShift)}・${minutesLabel(shiftMinutes(nextShift))}`}</div>
                  </span>
                </button>
              </div>
            )}
            {(annivs.length > 0 || !hasAnniv) && <div class="card">
              <div class="card-h"><h3>大切な日</h3><button class="btn xs line" onClick={() => newEvent({ kind: 'anniv', date: today })}><Icon name="plus" size={13} />追加</button></div>
              {annivs.length ? annivs.map(({ e, n }) => {
                const t = annivType(e.meta && e.meta.annivType);
                const own = isMine(e) ? null : people.get(e.owner);
                return (
                  <button class="anniv-row" style="width:100%;text-align:left" onClick={() => openEvent(e, n.date)}>
                    <span class="ibox sm" style={colorVars('rose')}><Icon name={t.icon} size={17} /></span>
                    <span class="grow" style="flex:1;min-width:0">
                      <div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{e.busy ? '予定あり' : e.title}{n.years ? `（${n.years}${e.meta.annivType === 'birthday' ? '歳' : '周年'}）` : ''}</div>
                      <div class="small muted">{parts(n.date)[1]}月{parts(n.date)[2]}日{own ? `・${own.name}さん` : ''}</div>
                    </span>
                    <span class="cd">{n.days === 0 ? '今日！' : <>あと{n.days}日</>}</span>
                  </button>
                );
              }) : <p class="muted small" style="margin:0 2px">誕生日や記念日を登録すると、ここにカウントダウンが表示されます。</p>}
            </div>}
          </div>
        </div>
      )}
    </div>
  );
}
