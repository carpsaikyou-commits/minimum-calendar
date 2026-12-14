// 予定タブ：今日・次のシフト・大切な日・これからの予定
import { useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, setUi, peopleMap } from '../lib/store.js';
import { Chara, CHARA_WAVE } from '../ui.jsx';
import { colorVars, annivType } from '../lib/defaults.js';
import { occurrencesIn, byDate, compareOcc, isMine, dayLabel, relDay, dayTone, nextAnniv, hm, shiftMinutes, minutesLabel, timeRange } from '../lib/cal.js';
import { addDays, todayLocal, parts, WD, dow, nowJST, toMin } from '../../shared/dates.js';
import { EvRow } from './Calendar.jsx';
import { newEvent, openEvent } from './EventSheet.jsx';
import { InviteBanners } from './Share.jsx';
import { TodayWeather } from './Weather.jsx';

export function AgendaScreen() {
  const [days, setDays] = useState(30);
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
  const annivs = Object.values(S.events).filter((e) => e.kind === 'anniv').map((e) => ({ e, n: nextAnniv(e, today) })).filter((x) => x.n).sort((a, b) => a.n.days - b.n.days).slice(0, 4);
  const empty = !Object.keys(S.events).length;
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
              {todays.length ? <div class="evlist">{todays.map((o) => <EvRow o={o} date={today} people={people} />)}</div> : <p class="muted small" style="margin:0 2px">今日の予定はありません</p>}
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
            {nextShift && (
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
            <div class="card">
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
