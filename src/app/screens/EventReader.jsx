// 写真・文章・PDFから予定を読み取る：選ぶ → 切り取る → 読み取る → （複数人の表なら自分を選ぶ）→ 確認・修正 → 登録
// ・分からなかった日付や時刻は空欄のまま。入力するまで登録できない（推測で埋めない）
// ・すでに似た予定があれば、違いを見せて「更新／追加／スキップ」を選んでもらう
// ・元の画像は読み取りが終わったら端末からも破棄する
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, saveEvents, newId, toast, setUi } from '../lib/store.js';
import { post, ApiError } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, Seg, Chara, CHARA_OK, CHARA_WAVE, DateField, TimeField, Switch } from '../ui.jsx';
import { colorVars } from '../lib/defaults.js';
import { isMine, dayTone } from '../lib/cal.js';
import { todayLocal, isDate, isTime, parts, WD, dow } from '../../shared/dates.js';
import { rruleLabel, occurrences } from '../../shared/recur.js';
import { openAuth } from './Auth.jsx';
import { fileToCanvas, pdfToCanvases, rotate, autoBox, cropToBase64, AiNotice, Reading, Thumb, Cropper } from './ShiftReader.jsx';

const MAX_IMAGES = 4;
const isCalView = (r) => !!(r && r.view && r.view !== 'other');
const jpDay = (d) => { const [, m, dd] = parts(d); return `${m}月${dd}日（${WD[dow(d)]}）`; };
const norm = (s) => String(s || '').replace(/[\s　・、。,.()（）「」【】]/g, '').toLowerCase();

export function openEventReader() {
  if (!S.me) { openAuth({ reason: '写真や文章からの読み取りはサーバーのAIを使うため、ログインが必要です。' }); return; }
  openSheet(EventReader, {});
}

// すでに登録してある、似た予定をさがす（同じ日で、タイトルが同じ・含む）。繰り返しの予定は、その日に回があるものも見る
const EXTERNAL = ['icsub', 'google'];
export function findDuplicate(c, events = Object.values(S.events)) {
  if (!c.date) return null;
  const t = norm(c.title);
  const onDay = (e) => (e.rrule ? occurrences({ date: e.date, endDate: e.endDate || e.date, rrule: e.rrule, exdates: e.exdates || [] }, c.date, c.date).some((o) => o.date === c.date) : e.date === c.date);
  const same = events.filter((e) => isMine(e) && !e.deleted && e.kind !== 'shift' && onDay(e));
  return same.find((e) => { const et = norm(e.title); return et && t && (et === t || et.includes(t) || t.includes(et)); })
    || (c.start ? same.find((e) => !e.allDay && e.start === c.start && norm(e.loc) && norm(e.loc) === norm(c.loc)) : null)
    || null;
}
// 更新できない似た予定（繰り返しの予定・ほかのカレンダーから取り込んだ予定）：「別に追加」か「スキップ」だけ
const fixedDup = (d) => !!(d && (d.rrule || EXTERNAL.includes(d.src)));
const timeText = (x) => (x.allDay ? '終日' : x.start ? `${x.start}〜${x.end || ''}` : '時刻なし');
export function diffOf(old, c) {
  const out = [];
  if (norm(old.title) !== norm(c.title)) out.push(['タイトル', old.title, c.title]);
  if ((old.endDate || old.date) !== (c.endDate || c.date)) out.push(['終了日', jpDay(old.endDate || old.date), jpDay(c.endDate || c.date)]);
  if (c.allDay != null || c.start) { const a = timeText(old), b = timeText(c); if (a !== b) out.push(['時間', a, b]); }
  if (c.loc && norm(c.loc) !== norm(old.loc)) out.push(['場所', old.loc || '（なし）', c.loc]);
  if (c.url && c.url !== (old.meta && old.meta.url)) out.push(['URL', (old.meta && old.meta.url) || '（なし）', c.url]);
  if (c.memo && !norm(old.memo).includes(norm(c.memo))) out.push(['メモ', old.memo || '（なし）', c.memo]);
  return out;
}

// cal：カレンダーの画面から読み取ったとき。似た予定は、勝手に更新しないよう「スキップ」を初期値にする
function toRows(events, cal = false) {
  return events.map((c, i) => {
    const dup = findDuplicate(c);
    const fixed = fixedDup(dup);
    const diff = dup && !fixed ? diffOf(dup, c) : [];
    const action = !dup ? 'add' : fixed || cal || !diff.length ? 'skip' : 'update';
    return { key: i, include: true, ...c, timeMode: c.allDay ? 'allday' : c.start ? 'time' : null, repeatOn: !!c.rrule, shareGroups: [], dup, fixed, diff, action };
  });
}
// 登録できる状態か（日付と、時間の決め方がそろっている）
const problems = (r) => {
  const p = [];
  if (!r.title.trim()) p.push('タイトル');
  if (!isDate(r.date)) p.push('日付');
  if (r.timeMode === 'time' && !isTime(r.start)) p.push('開始時刻');
  if (!r.timeMode) p.push('時間');
  return p;
};

function EventReader(props) {
  const [step, setStep] = useState('source'); // source | crop | reading | person | review | done
  const [imgs, setImgs] = useState([]);
  const [cur, setCur] = useState(0);
  const [text, setText] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [rows, setRows] = useState([]);
  const [done, setDone] = useState(null);
  const [consent, setConsent] = useState(() => localStorage.getItem('mc2_ai_consent') === '1');
  const ai = S.config.ai;
  const nameHint = S.settings.shiftName || (S.me && S.me.name) || '';
  const imgsRef = useRef([]);
  imgsRef.current = imgs;
  useEffect(() => () => { imgsRef.current.forEach((i) => { i.c.width = i.c.height = 0; }); }, []);

  const addFiles = async (files) => {
    setErr('');
    setBusy(true);
    try {
      const list = [];
      for (const f of [...files].slice(0, MAX_IMAGES)) {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) list.push(...(await pdfToCanvases(f)));
        else list.push(await fileToCanvas(f));
      }
      const all = [...imgs, ...list].slice(0, MAX_IMAGES).map((c) => (c.c ? c : { c, box: autoBox(c) }));
      if (!all.length) throw new Error('ファイルを読み込めませんでした');
      setImgs(all);
      setCur(Math.min(imgs.length, all.length - 1));
      setStep('crop');
    } catch (e) { setErr(e.message || '読み込めませんでした'); } finally { setBusy(false); }
  };

  const read = async () => {
    if (!consent) { setErr('送信についての説明を確認して、チェックを入れてください'); return; }
    localStorage.setItem('mc2_ai_consent', '1');
    setErr('');
    let body;
    if (text != null) {
      if (!text.trim()) { setErr('予定が書かれた文章を貼り付けてください'); return; }
      body = { text, today: todayLocal(), nameHint };
    } else body = { images: imgs.map((i) => cropToBase64(i.c, i.box)), today: todayLocal(), nameHint };
    setStep('reading');
    try {
      const r = await post('/api/events/read', body, { timeout: 150000 });
      // 読み取りが終わったら元画像を破棄する
      imgs.forEach((i) => { i.c.width = i.c.height = 0; });
      setImgs([]);
      setText(null);
      setResult(r);
      if (r.people && r.people.length > 1 && !r.me) { setStep('person'); return; }
      setRows(toRows(r.events, isCalView(r)));
      setStep('review');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '読み取りに失敗しました');
      setStep(text != null ? 'source' : imgs.length ? 'crop' : 'source');
    }
  };
  const pickPerson = (name) => {
    // 自分の分と、全員共通の分だけを残す（ほかの人の予定は登録しない）
    setResult({ ...result, me: name, events: result.events.filter((e) => !e.person || e.person === name) });
    setRows(toRows(result.events.filter((e) => !e.person || e.person === name), isCalView(result)));
    setStep('review');
  };
  const setRow = (k, patch) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));

  const chosen = rows.filter((r) => r.include && r.action !== 'skip');
  const bad = chosen.filter((r) => problems(r).length);
  const register = () => {
    if (bad.length) { setErr(`入力が足りない予定が${bad.length}件あります（赤い項目）`); return; }
    const list = chosen.map((r) => {
      const timed = r.timeMode === 'time';
      const end = timed ? (isTime(r.end) && r.end !== r.start ? r.end : null) : null;
      const base = {
        title: r.title.trim(), date: r.date, endDate: isDate(r.endDate) && r.endDate >= r.date ? r.endDate : r.date,
        allDay: !timed, start: timed ? r.start : '', end: timed ? end || addHour(r.start) : '',
      };
      if (r.action === 'update' && r.dup && !r.fixed) {
        const old = r.dup;
        return { ...old, ...base, loc: r.loc || old.loc || '', memo: r.memo && !norm(old.memo).includes(norm(r.memo)) ? [old.memo, r.memo].filter(Boolean).join('\n') : old.memo || '', meta: { ...(old.meta || {}), ...(r.url ? { url: r.url } : {}) } };
      }
      return {
        id: newId(), kind: 'event', ...base, cat: r.cat || S.settings.prefs.lastCat || 'private', loc: r.loc || '', memo: r.memo || '', rrule: r.rrule && r.repeatOn ? r.rrule : null, exdates: [],
        // 共有は、確認画面で利用者が選んだときだけ（候補を出すだけで、勝手には共有しない）
        ...shareOf(r), members: [], detail: 'full', notify: timed ? [...(S.settings.prefs.defaultNotify || [])] : [], meta: r.url ? { url: r.url } : {}, src: 'app',
      };
    });
    const nNew = chosen.filter((r) => r.action !== 'update').length, nUp = chosen.length - nNew;
    saveEvents(list, { label: [nNew && `${nNew}件を登録`, nUp && `${nUp}件を更新`].filter(Boolean).join('・') + 'しました' });
    setDone({ nNew, nUp, first: list.map((e) => e.date).sort()[0] });
    setStep('done');
  };

  const title = { source: '写真・文章から予定を入力', crop: '読み取る範囲を選ぶ', reading: '読み取り中', person: 'あなたはどの人？', review: '内容を確認', done: '登録しました' }[step];
  let footer = null;
  if (step === 'crop') footer = <><button class="btn" onClick={() => setStep('source')}><Icon name="left" size={18} />戻る</button><button class="btn primary" onClick={read} disabled={!imgs.length}><Icon name="sparkle" size={18} />読み取る</button></>;
  if (step === 'source' && text != null) footer = <button class="btn primary" onClick={read}><Icon name="sparkle" size={18} />読み取る</button>;
  if (step === 'review') footer = <button class="btn primary lg" onClick={register} disabled={!chosen.length}><Icon name="check" size={20} />{chosen.length ? `登録する（${chosen.length}件）` : '登録する予定がありません'}</button>;
  if (step === 'done') footer = <><button class="btn" onClick={closeSheet}>閉じる</button><button class="btn primary" onClick={() => { closeSheet(); if (done && done.first) setUi({ tab: 'calendar', cursor: done.first, selected: done.first }); }}><Icon name="calendar" size={18} />カレンダーで見る</button></>;

  return (
    <Sheet {...props} full title={title} footer={footer}>
      {!ai && <div class="notice warn" style="margin-bottom:12px"><Icon name="alert" size={18} />いまはAI読み取りを利用できません。予定を手で入力してください。</div>}
      {step === 'source' && (
        <>
          {text == null ? (
            <>
              <p class="hint" style="margin:0 2px 12px">チラシ・案内のプリント・予約メールのスクショなどから、日付と時間を読み取ります。Googleカレンダーなど、ほかのカレンダーアプリの画面のスクショ（数日分でも）なら、日付と曜日を照らし合わせて登録します。登録の前に、内容を確認・修正できます。</p>
              <div class="src-grid">
                <label class="src-btn"><span class="ibox"><Icon name="camera" /></span>カメラで撮る<small>プリント・チラシ</small>
                  <input type="file" accept="image/*" capture="environment" onChange={(e) => e.currentTarget.files.length && addFiles(e.currentTarget.files)} /></label>
                <label class="src-btn"><span class="ibox"><Icon name="image" /></span>写真・スクショ<small>4枚まで</small>
                  <input type="file" accept="image/*" multiple onChange={(e) => e.currentTarget.files.length && addFiles(e.currentTarget.files)} /></label>
                <label class="src-btn"><span class="ibox"><Icon name="file" /></span>PDF<small>4ページまで</small>
                  <input type="file" accept="application/pdf" onChange={(e) => e.currentTarget.files.length && addFiles(e.currentTarget.files)} /></label>
                <button class="src-btn" onClick={() => setText('')}><span class="ibox"><Icon name="text" /></span>文章<small>メール・LINEから</small></button>
              </div>
            </>
          ) : (
            <>
              <label class="field"><span class="lb">予定が書かれた文章を貼り付け</span>
                <textarea class="input" rows={9} value={text} maxLength={20000} placeholder={'例）\n23日の19時30分から彼女とイタリアン\n来週月曜日の10時から病院\n毎月25日は給料日\n\nメールや案内文をそのまま貼り付けても読み取れます'} onInput={(e) => setText(e.currentTarget.value)} /></label>
              <button class="link-btn" onClick={() => setText(null)}><Icon name="left" size={14} />写真・PDFから読み取る</button>
            </>
          )}
          {busy && <p class="hint" style="text-align:center">読み込み中…</p>}
          {err && <div class="err">{err}</div>}{err && err.includes('利用上限') && <p class="hint" style="margin:8px 2px 0">Googleカレンダーなどの予定は、設定 →「ほかのカレンダーと連携」でURLを登録すると、AIを使わずに自動で取り込めます。</p>}
          <AiNotice ai={ai} consent={consent} setConsent={setConsent} what="予定" />
        </>
      )}

      {step === 'crop' && imgs.length > 0 && (
        <>
          <p class="hint" style="margin:0 2px 10px">予定が書かれた部分だけを囲んでください。囲んだ範囲だけが送られます。</p>
          <Cropper key={cur + ':' + imgs[cur].c.width + 'x' + imgs[cur].c.height} canvas={imgs[cur].c} box={imgs[cur].box} onBox={(b) => setImgs((a) => a.map((x, i) => (i === cur ? { ...x, box: b } : x)))} />
          <div class="row" style="margin:10px 0;flex-wrap:wrap">
            <button class="btn sm line" onClick={() => setImgs((a) => a.map((x, i) => (i === cur ? { c: rotate(x.c), box: { x: 0, y: 0, w: 1, h: 1 } } : x)))}><Icon name="rotate" size={16} />回転</button>
            <button class="btn sm line" onClick={() => setImgs((a) => a.map((x, i) => (i === cur ? { ...x, box: { x: 0, y: 0, w: 1, h: 1 } } : x)))}><Icon name="crop" size={16} />全体</button>
            <div class="grow" />
            {imgs.length > 1 && <button class="btn sm danger" onClick={() => { setImgs(imgs.filter((_, i) => i !== cur)); setCur(0); }}><Icon name="trash" size={16} />この画像を外す</button>}
          </div>
          {imgs.length > 1 && <div class="thumbs">{imgs.map((x, i) => <button class={i === cur ? 'on' : ''} onClick={() => setCur(i)} aria-label={`${i + 1}枚目`}><Thumb c={x.c} /></button>)}</div>}
          {err && <div class="err">{err}</div>}{err && err.includes('利用上限') && <p class="hint" style="margin:8px 2px 0">Googleカレンダーなどの予定は、設定 →「ほかのカレンダーと連携」でURLを登録すると、AIを使わずに自動で取り込めます。</p>}
          <div style="margin-top:12px"><AiNotice ai={ai} consent={consent} setConsent={setConsent} what="予定" /></div>
        </>
      )}

      {step === 'reading' && <Reading ai={ai} what="予定" />}

      {step === 'person' && result && (
        <>
          <Chara src={CHARA_WAVE}>何人かの予定が並んだ表のようです。あなたの名前を選んでください。あなたの分と、全員に共通の予定だけを登録します。ほかの人の予定は登録しません。</Chara>
          <div class="chips" style="margin-top:14px">{result.people.map((n) => <button class="chip" onClick={() => pickPerson(n)}>{n}</button>)}</div>
        </>
      )}

      {step === 'review' && (
        <>
          {result && result.me && <p class="small muted" style="margin:0 2px 10px"><Icon name="user" size={13} /> 「{result.me}」さんの予定と、全員共通の予定だけを表示しています。</p>}
          <p class="hint" style="margin:0 2px 10px">読み取った内容です。分からなかった項目は空欄にしています。確認・修正してから登録してください。</p>
          {isCalView(result) && (
            <div class="notice" style="margin:0 0 10px"><Icon name="calendar" size={18} /><span>カレンダーの画面から読み取りました。日付は{result.header ? `画面の「${result.header.y}年${result.header.m}月」と` : ''}それぞれの日の曜日を照らし合わせて決めています。時刻は、画面に文字で書かれていたものだけを入れています。{result.dropped ? `祝日・六曜など予定ではないもの（${result.dropped}件）は除きました。` : ''}</span></div>
          )}
          {(() => {
            const noTime = rows.filter((r) => r.include && r.action !== 'skip' && !r.timeMode);
            return noTime.length > 1 ? <button class="btn sm line block" style="margin:0 0 10px" onClick={() => setRows((rs) => rs.map((r) => (r.include && r.action !== 'skip' && !r.timeMode ? { ...r, timeMode: 'allday' } : r)))}>時刻が分からない{noTime.length}件を、まとめて終日にする</button> : null;
          })()}
          <div class="er-list">{rows.map((r) => <ReviewRow r={r} set={(p) => setRow(r.key, p)} />)}</div>
          {result && result.notes && <p class="small muted" style="margin:12px 2px 0">AIのメモ：{result.notes}</p>}
          {err && <div class="err">{err}</div>}{err && err.includes('利用上限') && <p class="hint" style="margin:8px 2px 0">Googleカレンダーなどの予定は、設定 →「ほかのカレンダーと連携」でURLを登録すると、AIを使わずに自動で取り込めます。</p>}
        </>
      )}

      {step === 'done' && done && (
        <div class="empty"><img src={CHARA_OK} alt="" /><div class="t">{[done.nNew && `${done.nNew}件の予定を登録`, done.nUp && `${done.nUp}件を更新`].filter(Boolean).join('・')}しました</div>元の画像は端末からも破棄しました。間違えたときは、予定から修正・削除できます。</div>
      )}
    </Sheet>
  );
}
// 確認画面で選んだ共有先（グループ）。職場のグループには「予定の有無だけ」
function shareOf(r) {
  const gs = (r.shareGroups || []).filter((id) => S.groups.some((g) => g.id === id));
  if (!gs.length) return { vis: 'private', groups: [], busyGroups: [] };
  return { vis: 'groups', groups: gs, busyGroups: gs.filter((id) => (S.groups.find((g) => g.id === id) || {}).kind === 'work') };
}
const WITH_LABEL = { couple: '恋人', family: '家族', friends: '友達', work: '職場の人' };

const addHour = (t) => { const m = (Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

function ReviewRow({ r, set }) {
  const miss = problems(r);
  const off = !r.include || r.action === 'skip';
  const uns = (f) => (r.unsure || []).includes(f);
  return (
    <div class={'er-item' + (off ? ' off' : '') + (r.include && !off && miss.length ? ' bad' : '')}>
      <div class="row" style="gap:10px;align-items:flex-start">
        <input type="checkbox" class="er-ck" checked={r.include} onChange={(e) => set({ include: e.currentTarget.checked })} aria-label={`「${r.title}」を登録する`} />
        <input class={'input er-title' + (uns('title') ? ' unsure' : '') + (r.include && !r.title.trim() ? ' miss' : '')} value={r.title} maxLength={200} aria-label="タイトル" onInput={(e) => set({ title: e.currentTarget.value })} />
      </div>
      {r.include && (
        <div class="er-body">
          <div class="row">
            <DateField class={'input grow' + (!isDate(r.date) ? ' miss' : uns('date') || uns('year') ? ' unsure' : '')} value={r.date || ''} aria-label="日付" onInput={(e) => set({ date: e.currentTarget.value, endDate: r.endDate && r.endDate > e.currentTarget.value ? r.endDate : e.currentTarget.value })} />
            {r.endDate && r.date && r.endDate !== r.date && <><span class="muted">〜</span><DateField class="input grow" value={r.endDate} min={r.date} aria-label="終了日" onInput={(e) => set({ endDate: e.currentTarget.value })} /></>}
          </div>
          {isDate(r.date) && <div class="er-wd">{jpDay(r.date)}{r.endDate && r.endDate !== r.date && isDate(r.endDate) ? ` 〜 ${jpDay(r.endDate)}` : ''}</div>}
          {!isDate(r.date) && <div class="er-miss"><Icon name="alert" size={14} />日付が分かりませんでした。入力してください</div>}
          {isDate(r.date) && r.wdMismatch && r.weekday && WD[dow(r.date)] !== r.weekday && <div class="er-miss"><Icon name="alert" size={14} />画像では「{r.weekday}曜日」ですが、この日付は{WD[dow(r.date)]}曜日です。日付を確認してください</div>}
          {isDate(r.date) && uns('year') && <div class="er-note">年は書かれていなかったため、{parts(r.date)[0]}年にしています。違う場合は直してください</div>}
          {isDate(r.date) && uns('date') && !uns('year') && !r.wdMismatch && <div class="er-note">日付の読み取りに自信がありません。確認してください</div>}
          {!r.timeMode && r.include && r.action !== 'skip' && <div class="er-miss"><Icon name="alert" size={14} />時刻が分かりませんでした。終日にするか、時刻を入れてください</div>}
          <div style="margin-top:8px"><Seg value={r.timeMode} onChange={(v) => set({ timeMode: v })} options={[{ v: 'allday', l: '終日' }, { v: 'time', l: '時刻あり' }]} /></div>
          {r.timeMode === 'time' && (
            <div class="row" style="margin-top:8px">
                <TimeField class={'input grow' + (!isTime(r.start) ? ' miss' : uns('start') ? ' unsure' : '')} value={r.start || ''} aria-label="開始時刻" onInput={(e) => set({ start: e.currentTarget.value })} />
                <span class="muted">〜</span>
                <TimeField class={'input grow' + (uns('end') && r.endGuess !== false ? ' unsure' : '')} value={r.end || ''} aria-label="終了時刻" onInput={(e) => set({ end: e.currentTarget.value, endGuess: false })} />
            </div>
          )}
          {r.timeMode === 'time' && isTime(r.start) && !isTime(r.end) && <div class="er-note">終了時刻は書かれていなかったため、空欄なら1時間の予定にします</div>}
          {r.timeMode === 'time' && r.endGuess && isTime(r.end) && <div class="er-note">終了時刻は書かれていなかったため、目安（{r.end}）を入れています。違う場合は直してください</div>}
          <input class={'input' + (uns('location') ? ' unsure' : '')} style="margin-top:8px" value={r.loc || ''} placeholder="場所" aria-label="場所" maxLength={300} onInput={(e) => set({ loc: e.currentTarget.value })} />
          {(r.memo || r.url) && <div class="small muted" style="margin-top:6px;white-space:pre-wrap;word-break:break-all">{r.memo}{r.memo && r.url ? '\n' : ''}{r.url}</div>}
          <div class="er-cats chips" role="group" aria-label="カテゴリ">
            {S.settings.categories.map((c) => (
              <button type="button" class={'chip' + (r.cat === c.id ? ' on' : '')} style={colorVars(c.color)} aria-pressed={r.cat === c.id} onClick={() => set({ cat: c.id })}><Icon name={c.icon} size={14} />{c.name}</button>
            ))}
          </div>
          {!r.cat && <div class="er-note">カテゴリが分からなかったため、選ばなければ「{(S.settings.categories.find((c) => c.id === (S.settings.prefs.lastCat || 'private')) || { name: 'プライベート' }).name}」にします</div>}
          {r.rrule && (
            <label class={'er-opt' + (uns('repeat') ? ' unsure' : '')}>
              <span class="grow"><b>くりかえす</b><span class="sub">{rruleLabel(r.rrule)}{isDate(r.date) && r.rrule.freq === 'monthly' ? ` ${parts(r.date)[2]}日` : ''}{isDate(r.date) ? `（${jpDay(r.date)}から）` : ''}</span></span>
              <Switch checked={r.repeatOn} label="くりかえす" onChange={(v) => set({ repeatOn: v })} />
            </label>
          )}
          {r.with && (() => {
            const cand = S.groups.filter((g) => g.kind === r.with);
            if (!cand.length) return null;
            return (
              <div class="er-share">
                <div class="small muted">{WITH_LABEL[r.with]}との予定のようです。共有するときは選んでください（選ばなければ自分だけ）</div>
                <div class="chips">{cand.map((g) => { const on = r.shareGroups.includes(g.id); return <button type="button" class={'chip' + (on ? ' on' : '')} style={colorVars(g.color)} aria-pressed={on} onClick={() => set({ shareGroups: on ? r.shareGroups.filter((x) => x !== g.id) : [...r.shareGroups, g.id] })}><Icon name={on ? 'check' : 'users'} size={14} />{g.name}と共有</button>; })}</div>
              </div>
            );
          })()}
          {r.dup && (
            <div class="er-dup">
              <div class="small" style="font-weight:700"><Icon name="copy" size={14} /> {r.diff.length ? 'すでに似た予定があります' : '同じ予定がすでに登録されています'}：{r.dup.title}（{jpDay(r.dup.rrule ? r.date : r.dup.date)} {timeText(r.dup)}）</div>
              {r.fixed && <div class="small" style="margin-top:4px">{r.dup.rrule ? 'くりかえしの予定です。' : 'ほかのカレンダーから取り込んだ予定です。'}この画面からは変更しません。</div>}
              {r.diff.length > 0 && <table class="er-diff"><tbody>{r.diff.map(([k, a, b]) => <tr><th>{k}</th><td><s>{a}</s></td><td>→ <b>{b}</b></td></tr>)}</tbody></table>}
              <Seg block value={r.action} onChange={(v) => set({ action: v })} options={r.fixed ? [{ v: 'add', l: '別に追加' }, { v: 'skip', l: 'スキップ' }] : [{ v: 'update', l: '更新する' }, { v: 'add', l: '別に追加' }, { v: 'skip', l: 'スキップ' }]} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
