// AIでシフト表を読み取る：選ぶ → 切り取る → 読み取る → 自分を選ぶ → 確認・修正 → まとめて登録
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, saveEvents, updateSettings, setUi, toast, newId } from '../lib/store.js';
import { post, ApiError } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, Seg, Chara, CHARA_OK, CHARA_WAVE } from '../ui.jsx';
import { colorVars, pal, normCode, brkLabel, COLOR_KEYS, SHIFT_SET_ABCH } from '../lib/defaults.js';
import { myShiftOn, hm, dayTone, monthWeeks, minutesLabel } from '../lib/cal.js';
import { todayLocal, parts, addMonths, WD, dow, ymd, pad, isTime } from '../../shared/dates.js';
import { shiftEvent, workplaces, tplTime } from './shiftOps.js';
import { TemplateEditor, ShiftSetSheet, BRK_OPTS, tplWork, sampleTemplates, unusedSamples } from './Shift.jsx';
import { openAuth } from './Auth.jsx';
import { ReaderShare } from './ShiftShare.jsx';
import { shareShifts, targetInfo, monthRange, rulesCovering } from '../lib/shiftShare.js';

const MAX_IMAGES = 4;
const MAX_SIDE = 2000;
const KIND_TPL = { early: ['early', '早番', '早'], middle: ['middle', '中番', '中'], late: ['late', '遅番', '遅'], night: ['night', '夜勤', '夜'], off: ['off', '休み', '休'], paid_leave: ['paid', '有給', '有'] };
const KIND_COLOR = { early: 'yellow', middle: 'green', late: 'blue', night: 'purple', off: 'lightgreen', paid_leave: 'teal', day: 'blue', work: 'blue', unknown: 'gray' };

export function openReader() {
  if (!S.me) {
    openAuth({ reason: 'シフト表の読み取りはサーバーのAIを使うため、ログインが必要です。' });
    return;
  }
  openSheet(ShiftReader, {});
}

// ---------- 画像の読み込み ----------
export function fileToCanvas(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 2600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読み込めませんでした（HEICの場合はスクリーンショットにしてお試しください）')); };
    img.src = url;
  });
}
export async function pdfToCanvases(file) {
  // eslint-disable-next-line no-undef
  const base = __PDFJS__;
  const pdfjs = await import(/* @vite-ignore */ base + '/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = base + '/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, MAX_IMAGES); i++) {
    const page = await doc.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(3, 2400 / Math.max(v1.width, v1.height));
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    out.push(c);
  }
  await doc.destroy();
  return out;
}
export function rotate(c) {
  const r = document.createElement('canvas');
  r.width = c.height;
  r.height = c.width;
  const ctx = r.getContext('2d');
  ctx.translate(r.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(c, 0, 0);
  return r;
}
// 余白（白いふち）を外した範囲を、最初の切り取り範囲にする
export function autoBox(c) {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  try {
    const k = Math.min(1, 320 / Math.max(c.width, c.height));
    const w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
    const o = document.createElement('canvas');
    o.width = w; o.height = h;
    const ctx = o.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    o.width = o.height = 0;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i] < 225 || d[i + 1] < 225 || d[i + 2] < 225) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return full;
    const px = w * 0.02, py = h * 0.02;
    const bx = Math.max(0, (x0 - px) / w), by = Math.max(0, (y0 - py) / h);
    const box = { x: bx, y: by, w: Math.min(1, (x1 + 1 + px) / w) - bx, h: Math.min(1, (y1 + 1 + py) / h) - by };
    // ほとんど全体か、小さすぎるときは全体のまま
    if (box.w * box.h > 0.85 || box.w < 0.15 || box.h < 0.08) return full;
    return box;
  } catch { return full; }
}
export function cropToBase64(c, box) {
  const sx = Math.round(box.x * c.width), sy = Math.round(box.y * c.height);
  const sw = Math.max(20, Math.round(box.w * c.width)), sh = Math.max(20, Math.round(box.h * c.height));
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const o = document.createElement('canvas');
  o.width = Math.round(sw * k);
  o.height = Math.round(sh * k);
  const ctx = o.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, o.width, o.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c, sx, sy, sw, sh, 0, 0, o.width, o.height);
  const data = o.toDataURL('image/jpeg', 0.86).split(',')[1];
  o.width = o.height = 0;
  return { type: 'image/jpeg', data };
}

// ---------- 本体 ----------
export function ShiftReader(props) {
  const t = todayLocal();
  const [ty, tm, td] = parts(t);
  const [defY, defM0] = td >= 18 ? addMonths(ty, tm - 1, 1) : [ty, tm - 1];
  const [step, setStep] = useState('source'); // source | crop | reading | person | preview | done
  const [ym, setYm] = useState(`${defY}-${pad(defM0 + 1)}`);
  const [nameHint, setNameHint] = useState(S.settings.shiftName || (S.me && S.me.name) || '');
  const [imgs, setImgs] = useState([]); // [{c: canvas, box}]
  const [cur, setCur] = useState(0);
  const [text, setText] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [person, setPerson] = useState(null);
  const [rows, setRows] = useState([]);
  const [done, setDone] = useState(null);
  const [shareSel, setShareSel] = useState({ targets: [], level: 'full', auto: true });
  const [consent, setConsent] = useState(() => localStorage.getItem('mc2_ai_consent') === '1');
  const ai = S.config.ai;
  // 勤務先が2つ以上あるときは、どの勤務先の表かを選ぶ（記号の対応に使う）
  const wps = workplaces();
  const [wp, setWp] = useState(() => { const w = localStorage.getItem('mc2_wp') || ''; return wps.length === 1 ? wps[0] : wps.includes(w) ? w : ''; });

  // 閉じたら画像を破棄（読み取り前に閉じた場合も）
  const imgsRef = useRef([]);
  imgsRef.current = imgs;
  useEffect(() => () => { imgsRef.current.forEach((i) => { i.c.width = i.c.height = 0; }); }, []);

  const addFiles = async (files, pdf) => {
    setErr('');
    setBusy(true);
    try {
      const list = [];
      for (const f of [...files].slice(0, MAX_IMAGES)) {
        if (pdf || f.type === 'application/pdf') list.push(...(await pdfToCanvases(f)));
        else list.push(await fileToCanvas(f));
      }
      const all = [...imgs, ...list].slice(0, MAX_IMAGES).map((c) => (c.c ? c : { c, box: autoBox(c) }));
      if (!all.length) throw new Error('ファイルを読み込めませんでした');
      setImgs(all);
      setCur(Math.min(imgs.length, all.length - 1));
      setStep('crop');
    } catch (e) {
      setErr(e.message || '読み込めませんでした');
    } finally {
      setBusy(false);
    }
  };

  const read = async () => {
    if (!consent) { setErr('送信についての説明を確認して、チェックを入れてください'); return; }
    localStorage.setItem('mc2_ai_consent', '1');
    setErr('');
    const [y, m] = ym.split('-').map(Number);
    let body;
    if (text != null) {
      if (!text.trim()) { setErr('シフト表の文字を貼り付けてください'); return; }
      body = { text, year: y, month: m, nameHint };
    } else {
      body = { images: imgs.map((i) => cropToBase64(i.c, i.box)), year: y, month: m, nameHint };
    }
    // 登録済みの記号（A＝早番 9:00〜18:20 など）を渡して、記号だけの表も読み取れるようにする
    body.codes = candTpls(wp).map((t) => ({ code: t.short || t.name.slice(0, 1), name: t.name, start: t.allDay ? null : t.start, end: t.allDay ? null : t.end, off: !!t.isOff })).slice(0, 40);
    setStep('reading');
    try {
      const r = await post('/api/shift/read', body, { timeout: 150000 });
      // 読み取りが終わったら元画像を破棄する
      imgs.forEach((i) => { i.c.width = i.c.height = 0; });
      setImgs([]);
      setText(null);
      setResult(r);
      if (nameHint.trim()) updateSettings({ shiftName: nameHint.trim() });
      const ppl = r.people.filter((p) => p.shifts.length);
      const guess = pickPerson(ppl, nameHint);
      if (ppl.length === 1) { choosePerson(ppl[0], r); return; }
      setPerson(guess);
      setStep('person');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '読み取りに失敗しました');
      setStep(text != null ? 'source' : 'crop');
    }
  };

  const choosePerson = (p, r = result) => {
    setPerson(p);
    setRows(buildRows(p, r, wp));
    setStep('preview');
    if (p.name) updateSettings({ shiftName: p.name });
  };

  const register = () => {
    const list = rows.filter((x) => x.include);
    if (!list.length) { toast('登録するシフトがありません'); return; }
    if (unregistered(rows).some((g) => g.blocking)) { toast('未登録の記号の勤務時間を設定してください'); return; }
    const evs = list.map((x) => {
      const t = rowTemplate(x);
      const ev = shiftEvent(t, x.date, myShiftOn(x.date));
      ev.src = 'shift-ai';
      return ev;
    });
    // 次回のために、表の記号とテンプレートの対応を覚える
    const lm = { ...(S.settings.labelMap || {}) };
    for (const x of list) if (x.label && x.tplId && !x.tplId.startsWith('_')) lm[x.label] = x.tplId;
    updateSettings({ labelMap: lm });
    const first = !localStorage.getItem('mc2_first_ai');
    if (first) localStorage.setItem('mc2_first_ai', '1');
    saveEvents(evs, { label: `${evs.length}件のシフトを登録しました`, dedupeDay: true });
    // 共有先を選んだ場合：読み取った月のシフトを共有（シフトは複製せず、共有のルールだけを保存）
    const dates = list.map((x) => x.date).sort();
    let sharedTo = rulesCovering(dates).map(targetInfo).filter(Boolean).map((x) => x.name);
    if (shareSel.targets.length && dates.length) {
      const from = monthRange(dates[0]).from, to = monthRange(dates[dates.length - 1]).to;
      const names = shareSel.targets.map(targetInfo).filter(Boolean).map((x) => x.name);
      sharedTo = [...new Set([...sharedTo, ...names])];
      shareShifts({ targets: shareSel.targets, level: shareSel.level, from, to, auto: shareSel.auto })
        .catch((e) => toast(`共有できませんでした：${e.message}`, { error: true }));
    }
    setDone({ sharedTo, count: evs.length, newN: list.filter((x) => x.status === 'new').length, chN: list.filter((x) => x.status === 'change').length, first, month: rows[0] && rows[0].date });
    // ほかの人の読み取り結果は残さない
    setResult(null);
    setPerson(null);
    setRows([]);
    setStep('done');
  };

  const steps = ['source', 'crop', 'person', 'preview'];
  const si = step === 'reading' ? 2 : step === 'done' ? 4 : Math.max(0, steps.indexOf(step));
  const title = { source: 'シフト表を読み取る', crop: '読み取る範囲を選ぶ', reading: '読み取り中', person: 'あなたはどの人？', preview: '内容を確認', done: '登録しました' }[step];

  let footer = null;
  if (step === 'crop') footer = <>
    <button class="btn" onClick={() => { setStep('source'); }}><Icon name="left" size={18} />戻る</button>
    <button class="btn primary" onClick={read} disabled={!imgs.length}><Icon name="sparkle" size={18} />読み取る</button>
  </>;
  if (step === 'source' && text != null) footer = <button class="btn primary" onClick={read}><Icon name="sparkle" size={18} />読み取る</button>;
  if (step === 'preview') {
    const n = rows.filter((x) => x.include).length;
    const blocked = unregistered(rows).some((g) => g.blocking);
    footer = <button class="btn primary lg" onClick={register} disabled={!n || blocked}><Icon name="check" size={20} />{blocked ? '未登録の記号を設定してください' : `まとめて登録（${n}件）`}</button>;
  }
  if (step === 'done') footer = <>
    <button class="btn" onClick={closeSheet}>閉じる</button>
    <button class="btn primary" onClick={() => { closeSheet(); setUi({ tab: 'calendar', cursor: done.month || todayLocal(), selected: done.month || todayLocal(), view: 'month' }); }}><Icon name="calendar" size={18} />カレンダーで見る</button>
  </>;

  return (
    <Sheet {...props} full title={title} footer={footer}>
      {step !== 'done' && <div class="steps" aria-hidden="true">{[0, 1, 2, 3].map((i) => <i class={i <= si ? 'on' : ''} />)}</div>}
      {!ai && <div class="notice warn" style="margin-bottom:12px"><Icon name="alert" size={18} />いまはAI読み取りを利用できません。ワンタップ入力をお使いください。</div>}

      {step === 'source' && (
        <>
          {text == null ? (
            <>
              <div class="row" style="margin-bottom:12px;gap:10px;align-items:flex-end">
                <label class="field grow" style="margin:0"><span class="lb">何月のシフト？</span><input type="month" class="input" value={ym} onInput={(e) => e.currentTarget.value && setYm(e.currentTarget.value)} /></label>
                <label class="field grow" style="margin:0"><span class="lb">表でのあなたの名前</span><input class="input" value={nameHint} placeholder="例：山田" maxLength={30} onInput={(e) => setNameHint(e.currentTarget.value)} /></label>
              </div>
              <WpPick wps={wps} wp={wp} setWp={setWp} />
              <CodesHint wp={wp} />
              <div class="src-grid">
                <label class="src-btn"><span class="ibox"><Icon name="camera" /></span>カメラで撮る<small>紙のシフト表</small>
                  <input type="file" accept="image/*" capture="environment" onChange={(e) => e.currentTarget.files.length && addFiles(e.currentTarget.files)} /></label>
                <label class="src-btn"><span class="ibox"><Icon name="image" /></span>写真・スクショ<small>4枚まで</small>
                  <input type="file" accept="image/*" multiple onChange={(e) => e.currentTarget.files.length && addFiles(e.currentTarget.files)} /></label>
                <label class="src-btn"><span class="ibox"><Icon name="file" /></span>PDF<small>4ページまで</small>
                  <input type="file" accept="application/pdf" onChange={(e) => e.currentTarget.files.length && addFiles(e.currentTarget.files, true)} /></label>
                <button class="src-btn" onClick={() => setText('')}><span class="ibox"><Icon name="text" /></span>テキスト<small>LINEなどからコピー</small></button>
              </div>
            </>
          ) : (
            <>
              <div class="row" style="margin-bottom:12px;gap:10px">
                <label class="field grow" style="margin:0"><span class="lb">何月のシフト？</span><input type="month" class="input" value={ym} onInput={(e) => e.currentTarget.value && setYm(e.currentTarget.value)} /></label>
                <label class="field grow" style="margin:0"><span class="lb">あなたの名前</span><input class="input" value={nameHint} onInput={(e) => setNameHint(e.currentTarget.value)} /></label>
              </div>
              <WpPick wps={wps} wp={wp} setWp={setWp} />
              <CodesHint wp={wp} />
              <label class="field"><span class="lb">シフト表の文字を貼り付け</span>
                <textarea class="input" rows={9} value={text} placeholder={'例）\n1日(月) 早番 9:00-18:00\n2日(火) 休み\n3日(水) 遅番 12-21'} onInput={(e) => setText(e.currentTarget.value)} maxLength={20000} /></label>
              <button class="link-btn" onClick={() => setText(null)}><Icon name="left" size={14} />画像・PDFから読み取る</button>
            </>
          )}
          {busy && <p class="hint" style="text-align:center">読み込み中…</p>}
          {err && <div class="err">{err}</div>}
          <AiNotice ai={ai} consent={consent} setConsent={setConsent} />
          {!localStorage.getItem('mc2_first_ai') && (
            <div style="margin-top:16px"><Chara src={CHARA_WAVE}>表がまっすぐ写っていると、読み取りの精度が上がります。読み取ったあとに確認・修正してから登録できます。</Chara></div>
          )}
        </>
      )}

      {step === 'crop' && imgs.length > 0 && (
        <>
          <p class="hint" style="margin:0 2px 10px">あなたの行と日付が入るように、表の部分だけを囲んでください。ほかの情報は送られません。</p>
          <Cropper key={cur + ':' + imgs[cur].c.width + 'x' + imgs[cur].c.height} canvas={imgs[cur].c} box={imgs[cur].box} onBox={(b) => setImgs((a) => a.map((x, i) => (i === cur ? { ...x, box: b } : x)))} />
          <div class="row" style="margin:10px 0;flex-wrap:wrap">
            <button class="btn sm line" onClick={() => setImgs((a) => a.map((x, i) => (i === cur ? { c: rotate(x.c), box: { x: 0, y: 0, w: 1, h: 1 } } : x)))}><Icon name="rotate" size={16} />回転</button>
            <button class="btn sm line" onClick={() => setImgs((a) => a.map((x, i) => (i === cur ? { ...x, box: { x: 0, y: 0, w: 1, h: 1 } } : x)))}><Icon name="crop" size={16} />全体</button>
            <div class="grow" />
            {imgs.length > 1 && <button class="btn sm danger" onClick={() => { const n = imgs.filter((_, i) => i !== cur); setImgs(n); setCur(0); }}><Icon name="trash" size={16} />この画像を外す</button>}
          </div>
          {imgs.length > 1 && (
            <div class="thumbs">{imgs.map((x, i) => <button class={i === cur ? 'on' : ''} onClick={() => setCur(i)} aria-label={`${i + 1}枚目`}><Thumb c={x.c} /></button>)}</div>
          )}
          {imgs.length < MAX_IMAGES && (
            <label class="link-btn" style="position:relative;cursor:pointer"><Icon name="plus" size={15} />画像を追加（続きのページなど）
              <input type="file" accept="image/*,application/pdf" multiple style="position:absolute;inset:0;opacity:0" onChange={(e) => e.currentTarget.files.length && addFiles(e.currentTarget.files)} /></label>
          )}
          {err && <div class="err">{err}</div>}
          <div style="margin-top:12px"><AiNotice ai={ai} consent={consent} setConsent={setConsent} /></div>
        </>
      )}

      {step === 'reading' && <Reading ai={ai} />}

      {step === 'person' && result && (
        <>
          <p class="hint" style="margin:0 2px 12px">表に{result.people.length}人のシフトがありました。あなたの名前を選ぶと、あなたのシフトだけを登録します（ほかの人の情報は保存しません）。</p>
          {result.people.filter((p) => p.shifts.length).map((p) => (
            <button class={'person' + (person === p ? ' on' : '')} onClick={() => choosePerson(p)}>
              <span class="avatar" style={colorVars('gray')}>{p.name.slice(0, 1)}</span>
              <span class="grow" style="flex:1;min-width:0"><b>{p.name}</b><div class="small muted">{p.shifts.length}日分</div></span>
              {person === p && <span class="tag pink">たぶんあなた</span>}
              <Icon name="right" size={18} class="muted" />
            </button>
          ))}
        </>
      )}

      {step === 'preview' && <Preview rows={rows} setRows={setRows} result={result} person={person} wp={wp} onBack={() => setStep(result.people.filter((p) => p.shifts.length).length > 1 ? 'person' : 'source')} />}
      {step === 'preview' && <ReaderShare dates={rows.filter((x) => x.include).map((x) => x.date)} value={shareSel} onChange={setShareSel} />}

      {step === 'done' && done && (
        <div style="padding-top:10px">
          <Chara src={CHARA_OK} lg>
            <b>{done.count}件のシフトを登録しました！</b><br />
            <span class="small muted">新規 {done.newN}件・変更 {done.chN}件。直後なら「元に戻す」で取り消せます。</span>
          </Chara>
          {done.sharedTo && done.sharedTo.length > 0 && <div class="notice" style="margin-top:18px;background:var(--save-bg);color:var(--save)"><Icon name="users" size={18} />{done.sharedTo.join('・')}にも共有されています。</div>}
          <div class="notice" style="margin-top:12px"><Icon name="lock" size={18} />読み取りに使った画像は保存せず、破棄しました。登録したのはあなたのシフトだけです。</div>
        </div>
      )}
    </Sheet>
  );
}

export function AiNotice({ ai, consent, setConsent, what = 'シフト' }) {
  if (!ai) return null;
  const third = ai.provider === 'claude';
  return (
    <div class="notice" style="margin-top:14px;display:block">
      <div class="row" style="gap:8px;align-items:flex-start"><Icon name="lock" size={18} />
        <div>読み取りには <b>{ai.name}</b>{third ? '（外部のAIサービス）' : '（このアプリのサーバーと同じCloudflare上のAI）'} を使います。切り取った範囲の画像（または貼り付けた文字）だけを送信し、保存しません。他の人の{what}は登録しません。</div>
      </div>
      <label class="row" style="margin-top:8px;gap:8px;font-weight:700;cursor:pointer">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} style="width:20px;height:20px;accent-color:#36363B" />
        内容を確認しました
      </label>
    </div>
  );
}

export function Reading({ ai, what = 'シフト表' }) {
  const [p, setP] = useState(4);
  useEffect(() => {
    const t0 = Date.now();
    const t = setInterval(() => setP(Math.min(92, 4 + (1 - Math.exp(-(Date.now() - t0) / 18000)) * 92)), 400);
    return () => clearInterval(t);
  }, []);
  return (
    <div class="reading">
      <img src={CHARA_WAVE} alt="" />
      <p style="font-weight:700;margin:12px 0 2px">{what}を読み取っています…</p>
      <p class="small muted" style="margin:0">{ai ? ai.name : 'AI'} で文字を読んでいます。30秒〜1分ほどかかります。</p>
      <div class="progress"><i style={`width:${p}%`} /></div>
    </div>
  );
}

export function Thumb({ c }) {
  const ref = useRef();
  useEffect(() => {
    const t = ref.current;
    if (!t || !c.width) return;
    const k = 128 / Math.max(c.width, c.height);
    t.width = Math.round(c.width * k);
    t.height = Math.round(c.height * k);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  }, [c]);
  return <canvas ref={ref} style="width:100%;height:100%;object-fit:cover" />;
}

// ---------- 切り取り ----------
export function Cropper({ canvas, box, onBox }) {
  const view = useRef();
  const wrap = useRef();
  const [rect, setRect] = useState(null);
  useEffect(() => {
    const v = view.current;
    const k = Math.min(1, 1400 / Math.max(canvas.width, canvas.height));
    v.width = Math.round(canvas.width * k);
    v.height = Math.round(canvas.height * k);
    v.getContext('2d').drawImage(canvas, 0, 0, v.width, v.height);
    const measure = () => {
      const w = wrap.current.getBoundingClientRect(), r = v.getBoundingClientRect();
      setRect({ left: r.left - w.left, top: r.top - w.top, width: r.width, height: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(v);
    return () => ro.disconnect();
  }, [canvas]);
  const drag = useRef(null);
  const start = (mode) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, b: { ...box } };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d || !rect) return;
    const dx = (e.clientX - d.x) / rect.width, dy = (e.clientY - d.y) / rect.height;
    let { x, y, w, h } = d.b;
    const min = 0.06;
    if (d.mode === 'move') { x = Math.min(Math.max(0, x + dx), 1 - w); y = Math.min(Math.max(0, y + dy), 1 - h); }
    if (d.mode.includes('l')) { const nx = Math.min(Math.max(0, x + dx), x + w - min); w += x - nx; x = nx; }
    if (d.mode.includes('r')) w = Math.min(Math.max(min, w + dx), 1 - x);
    if (d.mode.includes('t')) { const ny = Math.min(Math.max(0, y + dy), y + h - min); h += y - ny; y = ny; }
    if (d.mode.includes('b')) h = Math.min(Math.max(min, h + dy), 1 - y);
    onBox({ x, y, w, h });
  };
  const end = () => { drag.current = null; };
  return (
    <div class="crop-wrap" ref={wrap} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <canvas ref={view} />
      {rect && (
        <div class="crop-box" onPointerDown={start('move')}
          style={`left:${rect.left + box.x * rect.width}px;top:${rect.top + box.y * rect.height}px;width:${box.w * rect.width}px;height:${box.h * rect.height}px`}>
          {[['tl', 0, 0], ['tr', 100, 0], ['bl', 0, 100], ['br', 100, 100]].map(([m, l, t]) => (
            <span class="h" style={`left:${l}%;top:${t}%`} onPointerDown={start(m)} />
          ))}
        </div>
      )}
    </div>
  );
}

// どの勤務先のシフト表か（勤務先が2つ以上あるときだけ）
function WpPick({ wps, wp, setWp }) {
  if (wps.length < 2) return null;
  return (
    <div class="field" style="margin:-2px 0 12px"><span class="lb"><Icon name="briefcase" size={15} />どの勤務先のシフト表？</span>
      <div class="chips">
        <button class={'chip' + (!wp ? ' on' : '')} onClick={() => setWp('')}>指定しない</button>
        {wps.map((w) => <button class={'chip' + (wp === w ? ' on' : '')} onClick={() => setWp(w)}>{w}</button>)}
      </div>
    </div>
  );
}

// ---------- 読み取り結果 → 登録内容 ----------
function pickPerson(ppl, hint) {
  const h = (hint || '').replace(/\s/g, '');
  if (!h) return null;
  return ppl.find((p) => p.name.replace(/\s/g, '') === h) || ppl.find((p) => p.name.replace(/\s/g, '').includes(h) || h.includes(p.name.replace(/\s/g, ''))) || null;
}

// 読み取りに使うテンプレート：勤務先を選んだときは、その勤務先と勤務先なしのものだけ
// 同じ記号があるときは、その勤務先のテンプレートを優先する
function candTpls(wp) {
  const tpls = S.settings.templates || [];
  if (!wp) return tpls;
  return [...tpls.filter((t) => (t.loc || '').trim() === wp), ...tpls.filter((t) => !(t.loc || '').trim())];
}
const codeOf = (t) => normCode(t.short || t.name.slice(0, 1));

function matchTemplate(s, wp) {
  const tpls = candTpls(wp);
  const lm = S.settings.labelMap || {};
  const key = normCode(s.label);
  // 前回「この記号はこのテンプレート」と選んだ対応
  const lmId = lm[s.label] || (Object.entries(lm).find(([k]) => normCode(k) === key) || [])[1];
  if (lmId && tpls.some((t) => t.id === lmId)) return lmId;
  // 記号（A・B・C・H・休など。全角・小文字も同じとみなす）→ シフト名
  if (key) {
    const t = tpls.find((x) => codeOf(x) === key) || tpls.find((x) => normCode(x.name) === key);
    if (t) return t.id;
  }
  // 記号として未登録で、時刻も書かれていないもの（例：「D」）は、推測で別のシフトに当てはめない
  if (key && key.length <= 3 && !s.explicit && /^[A-Z0-9]+$/.test(key)) return '_custom';
  const kt = KIND_TPL[s.kind];
  if (kt) {
    let t = tpls.find((x) => x.id === kt[0] || x.name === kt[1] || x.short === kt[2]);
    if (t) return t.id;
    if (s.kind === 'off' || s.kind === 'paid_leave') { t = tpls.find((x) => x.isOff); if (t) return t.id; }
  }
  if (s.start && s.end) {
    const t = tpls.find((x) => !x.allDay && x.start === s.start && x.end === s.end);
    if (t) return t.id;
  }
  return '_custom';
}

function rowTemplate(x) {
  const tpls = S.settings.templates || [];
  const t = tpls.find((t) => t.id === x.tplId);
  if (t) {
    // 時刻を手で直した場合はその時刻を使う
    if (!t.allDay && x.start && x.end && (x.start !== t.start || x.end !== t.end)) return { ...t, start: x.start, end: x.end };
    return t;
  }
  const off = x.kind === 'off' || x.kind === 'paid_leave';
  const allDay = off || !x.start || !x.end;
  const name = x.label || (off ? '休み' : '勤務');
  return { id: '', name, short: name.slice(0, 3), allDay, isOff: off, start: x.start, end: x.end, color: KIND_COLOR[x.kind] || 'blue', loc: '', notify: [], share: { vis: 'private', groups: [], busyGroups: [] } };
}

// 未登録の記号（テンプレートにない記号）を、記号ごとにまとめる
// 時刻が分からない勤務は、勤務時間を設定するまで登録できない（終日の予定として勝手に入れない）
// 記号の勤務時間は、表の凡例の時刻を使う。その日だけ書かれた時刻（早上がりなど）は、全部の日で同じときだけ使う
export function unregistered(rows) {
  const map = new Map();
  for (const x of rows) {
    if (x.tplId !== '_custom' || !x.label) continue;
    const k = normCode(x.label);
    if (!map.has(k)) map.set(k, { code: x.label.trim(), key: k, n: 0, blocking: false, start: null, end: null, off: false, ex: new Set(), exAll: true });
    const g = map.get(k);
    g.n++;
    if (x.start && x.end && !x.explicit && !g.start) { g.start = x.start; g.end = x.end; }
    if (x.explicit && x.start && x.end) g.ex.add(`${x.start}-${x.end}`); else g.exAll = false;
    if (x.kind === 'off' || x.kind === 'paid_leave') g.off = true;
    if (x.include && !(x.start && x.end) && !(x.kind === 'off' || x.kind === 'paid_leave')) g.blocking = true;
  }
  return [...map.values()].map(({ ex, exAll, ...g }) => {
    if (!g.start && exAll && ex.size === 1) [g.start, g.end] = [...ex][0].split('-');
    return g;
  });
}

function statusOf(x) {
  const ex = myShiftOn(x.date);
  if (!ex) return { status: 'new', existing: null };
  const t = rowTemplate(x);
  const same = ex.title === t.name && !!ex.allDay === !!t.allDay && (t.allDay || (ex.start === t.start && ex.end === t.end));
  return { status: same ? 'same' : 'change', existing: ex };
}

function buildRows(p, r, wp) {
  return p.shifts.map((s) => {
    const raw = (s.label || '（なし）') + (s.explicit && s.start ? ` ${hm(s.start)}〜${hm(s.end || '')}` : '');
    const row = { date: s.date, label: s.label, raw, start: s.start, end: s.end, kind: s.kind, explicit: !!s.explicit, confidence: s.confidence, tplId: matchTemplate(s, wp) };
    if (row.tplId !== '_custom') {
      const t = S.settings.templates.find((x) => x.id === row.tplId);
      // 表に時刻が書かれていない（記号だけの）日は、保存してあるテンプレートの勤務時間を使う
      if (t && !t.allDay && (!row.explicit || !row.start || !row.end)) {
        if (row.start && row.end && (row.start !== t.start || row.end !== t.end)) row.legendTimes = `${hm(row.start)}〜${hm(row.end)}`;
        row.start = t.start; row.end = t.end;
      }
      if (t && t.allDay) { row.start = null; row.end = null; }
    }
    const st = statusOf(row);
    return { ...row, ...st, include: st.status !== 'same' };
  });
}

// ---------- 記号の勤務時間・休憩 ----------
// 自分で登録した記号（見本以外のテンプレート）があるか
const hasOwnCodes = (wp) => { const samples = sampleTemplates(); return candTpls(wp).some((t) => !samples.includes(t)); };

// 読み取り前：記号の時間をまだ登録していない人にだけ出す1行の案内
function CodesHint({ wp }) {
  if (hasOwnCodes(wp)) return null;
  return (
    <div class="codes-hint">
      <button class="link-btn" onClick={() => openSheet(ShiftSetSheet, { loc: wp || undefined })}><Icon name="clock" size={14} />記号（A・B・C・Hなど）の勤務時間と休憩を先に登録する</button>
      <div class="hint">登録しておくと、記号だけの表も時間・休憩つきでそのまま入ります。読み取ったあとに登録することもできます。</div>
    </div>
  );
}

// 同じ記号の日に、登録した記号の勤務時間を当てはめる（その日に時刻が書かれていれば、その時刻を使う）
const applyTpls = (rs, tpls) => rs.map((x) => {
  if (x.tplId !== '_custom') return x;
  const t = tpls.find((t) => normCode(t.short) === normCode(x.label));
  if (!t) return x;
  const own = x.explicit && x.start && x.end;
  const n = { ...x, tplId: t.id, start: t.allDay ? null : own ? x.start : t.start, end: t.allDay ? null : own ? x.end : t.end, include: true };
  return { ...n, ...statusOf(n), include: true };
});

// 未登録の記号を、勤務時間・休憩といっしょにまとめて登録する
// 表に時刻が無い記号は、A・B・C・H の見本の時間を仮に入れる（確認してから保存する）
export function CodeSetSheet(props) {
  const { groups, wp, onSaved } = props;
  const loc = (wp || '').trim().slice(0, 60);
  const tplsNow = S.settings.templates || [];
  const [rows, setRows] = useState(() => {
    // 外す予定の見本（使われていない早番・中番など）の色は、空いている色として扱う（A＝黄・B＝緑のように見本と同じ色になる）
    const rowIds = new Set(props.rowTplIds || []);
    const names = new Set(groups.map((g) => { const p = SHIFT_SET_ABCH.find((x) => normCode(x.short) === g.key); return p ? p.name : ''; }).filter(Boolean));
    const leaving = new Set(unusedSamples().filter((t) => !rowIds.has(t.id) && names.has(t.name)).map((t) => t.id));
    const used = new Set(tplsNow.filter((t) => !leaving.has(t.id)).map((t) => t.color));
    const freeOne = () => COLOR_KEYS.find((k) => k !== 'gray' && !used.has(k));
    // ほかの記号で使っている休憩時間を最初の値にする（いちばん多いもの）
    const cnt = {};
    tplsNow.filter((t) => !t.allDay && t.brk > 0).forEach((t) => { cnt[t.brk] = (cnt[t.brk] || 0) + 1; });
    const brk0 = Number(Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0]) || 0;
    return groups.map((g) => {
      const p = SHIFT_SET_ABCH.find((x) => normCode(x.short) === g.key);
      const fromTable = !!(g.start && g.end);
      const off = g.off || (!fromTable && !!(p && p.isOff));
      let color = p && !used.has(p.color) ? p.color : freeOne() || (p ? p.color : 'blue');
      if (off && !p) color = 'lightgreen';
      used.add(color);
      const sample = !fromTable && p && !p.allDay;
      return {
        key: g.key, n: g.n, type: off ? 'off' : 'work', color,
        name: p ? p.name : /^[A-Z0-9]+$/.test(g.key) ? `${g.key}シフト` : g.code,
        start: fromTable ? g.start : sample ? p.start : '', end: fromTable ? g.end : sample ? p.end : '',
        brk: off ? 0 : brk0, src: fromTable ? 'table' : sample ? 'sample' : '',
      };
    });
  });
  const [err, setErr] = useState('');
  // 見本（早番・中番など）がまだ使われていなければ外す（同じ名前が2つ並ばないように）
  const usedByRows = new Set((props.rowTplIds || []));
  const drop = unusedSamples().filter((t) => !usedByRows.has(t.id) && rows.some((r) => r.type !== 'skip' && r.name.trim() === t.name));
  const set = (i, p) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p, ...(p.start || p.end ? { src: '' } : {}) } : r)));
  const setAllBrk = (b) => setRows((rs) => rs.map((r) => (r.type === 'work' ? { ...r, brk: b } : r)));
  const work = rows.filter((r) => r.type === 'work');
  const allBrk = work.length && work.every((r) => r.brk === work[0].brk) ? work[0].brk : null;
  const n = rows.filter((r) => r.type !== 'skip').length;
  const save = () => {
    for (const r of rows) if (r.type === 'work' && !(isTime(r.start) && isTime(r.end))) { setErr(`記号「${r.key}」の勤務時間を入力してください`); return; }
    const cur = S.settings.templates || [];
    const add = rows.filter((r) => r.type !== 'skip' && !cur.some((t) => normCode(t.short || t.name.slice(0, 1)) === r.key && (t.loc || '').trim() === loc)).map((r) => {
      const off = r.type === 'off';
      return {
        id: newId('t'), name: (r.name.trim() || r.key).slice(0, 20), short: r.key.slice(0, 3), allDay: off, isOff: off, start: off ? '' : r.start, end: off ? '' : r.end, brk: off ? 0 : Number(r.brk) || 0,
        color: r.color, loc, notify: [], noShare: false, share: { vis: 'private', groups: [], busyGroups: [] },
      };
    });
    if (!add.length) { closeSheet(); return; }
    const dropIds = new Set(drop.map((t) => t.id));
    updateSettings({ templates: [...cur.filter((t) => !dropIds.has(t.id)), ...add] });
    closeSheet();
    if (onSaved) onSaved(add);
    toast(`${add.map((t) => t.short).join('・')}を登録しました。次回から自動で入ります`);
  };
  return (
    <Sheet {...props} title="記号の時間をまとめて登録" footer={<button class="btn primary lg" onClick={save} disabled={!n}><Icon name="check" size={20} />{n ? `${n}つの記号を登録して反映` : '登録する記号がありません'}</button>}>
      <p class="hint" style="margin:0 2px 12px">{loc ? `「${loc}」の` : ''}記号ごとの勤務時間と休憩です。この表の同じ記号の日にまとめて反映し、次回からは記号だけの表でも自動で入ります。</p>
      {work.length > 1 && (
        <label class="field"><span class="lb">休憩時間（まとめて設定）</span>
          <select class="select" value={allBrk == null ? '' : String(allBrk)} onChange={(e) => e.currentTarget.value !== '' && setAllBrk(Number(e.currentTarget.value))}>
            {allBrk == null && <option value="">記号ごとに違う</option>}
            {BRK_OPTS.map((m) => <option value={String(m)}>{brkLabel(m)}</option>)}
          </select>
        </label>
      )}
      <div class="cs-list">
        {rows.map((r, i) => {
          const w = r.type === 'work' && isTime(r.start) && isTime(r.end) ? tplWork({ start: r.start, end: r.end, brk: r.brk }) : 0;
          return (
            <div class={'cs-row' + (r.type === 'skip' ? ' skip' : '')} data-code={r.key}>
              <div class="cs-top">
                <span class={'sw' + (r.type === 'off' ? ' off' : '')} style={colorVars(r.color)}>{r.key}</span>
                <input class="input" value={r.name} maxLength={20} onInput={(e) => set(i, { name: e.currentTarget.value })} aria-label={`記号 ${r.key} のシフト名`} />
                <select class="select" value={r.type} onChange={(e) => set(i, { type: e.currentTarget.value })} aria-label={`記号 ${r.key} の種類`}>
                  <option value="work">勤務</option><option value="off">休み</option><option value="skip">登録しない</option>
                </select>
              </div>
              {r.type === 'work' && (
                <div class="cs-times">
                  <input type="time" class="input" value={r.start} onInput={(e) => set(i, { start: e.currentTarget.value })} aria-label={`記号 ${r.key} の開始`} />
                  <span class="muted">〜</span>
                  <input type="time" class="input" value={r.end} onInput={(e) => set(i, { end: e.currentTarget.value })} aria-label={`記号 ${r.key} の終了`} />
                  <select class="select" value={String(r.brk)} onChange={(e) => set(i, { brk: Number(e.currentTarget.value) })} aria-label={`記号 ${r.key} の休憩`}>
                    {BRK_OPTS.map((m) => <option value={String(m)}>{m ? `休憩${brkLabel(m)}` : '休憩なし'}</option>)}
                  </select>
                </div>
              )}
              <div class="cs-sub small muted">
                {r.n}日分{r.type === 'off' ? '・休みとして登録（終日）' : r.type === 'skip' ? '・この記号の日は登録しません' : ''}
                {r.type === 'work' && w > 0 ? `・実働 ${minutesLabel(w)}` : ''}
                {r.type === 'work' && r.end && r.start && r.end <= r.start ? '・翌日までの勤務' : ''}
                {r.type === 'work' && r.src === 'table' ? '・時間は表から読み取りました' : ''}
                {r.type === 'work' && r.src === 'sample' ? <span class="warn-t">・見本の時間です。勤務先の時間と違うときは直してください</span> : ''}
              </div>
            </div>
          );
        })}
      </div>
      {drop.length > 0 && <p class="hint" style="margin:10px 2px 0">名前が同じ見本（{drop.map((t) => `${t.short} ${t.name}`).join('・')}）は使われていないため外します。</p>}
      {err && <div class="err">{err}</div>}
    </Sheet>
  );
}

// 未登録の記号：勤務時間を設定するよう促し、保存したら同じ記号の日にまとめて反映する
function UnregPanel({ rows, setRows, wp }) {
  const groups = unregistered(rows);
  if (!groups.length) return null;
  const setAll = () => openSheet(CodeSetSheet, { groups, wp, rowTplIds: [...new Set(rows.map((x) => x.tplId))], onSaved: (tpls) => setRows((rs) => applyTpls(rs, tpls)) });
  const setup = (g) => openSheet(TemplateEditor, {
    title: `記号「${g.code}」を登録`, short: g.code.slice(0, 3), name: /^[A-Za-zＡ-Ｚａ-ｚ0-9０-９]+$/.test(g.code) ? `${g.code}シフト` : g.code,
    start: g.start || '', end: g.end || '', isOff: g.off, loc: wp || '',
    onSaved: (t) => setRows((rs) => applyTpls(rs, [t])),
  });
  const blocking = groups.some((g) => g.blocking);
  return (
    <div class="unreg" role="status">
      <h4><Icon name="alert" size={16} />未登録の記号があります</h4>
      <div class="small">{blocking ? '勤務時間が分からないため、このままでは登録できません。' : ''}記号の勤務時間と休憩を一度登録すると、同じ記号の日にまとめて反映し、次回からは自動で入ります。</div>
      <button class="btn primary sm" style="margin-top:10px" onClick={setAll}><Icon name="clock" size={16} />{groups.length > 1 ? `${groups.map((g) => g.code).join('・')} の時間をまとめて登録` : `「${groups[0].code}」の時間を登録`}</button>
      <div class="codes">
        {groups.map((g) => <button onClick={() => setup(g)} aria-label={`記号 ${g.code} を詳しく設定`}><b>{g.code}</b><span class="small muted">{g.n}日</span><Icon name="right" size={14} /></button>)}
      </div>
      {blocking && <p class="hint" style="margin:8px 0 0">登録しない日は、下の一覧で「登録しない」を選んでください。</p>}
    </div>
  );
}

function Preview({ rows, setRows, result, person, wp, onBack }) {
  const tpls = S.settings.templates || [];
  const upd = (i, patch) => setRows((rs) => rs.map((x, j) => {
    if (j !== i) return x;
    const n = { ...x, ...patch };
    if (patch.tplId && patch.tplId !== '_custom' && patch.tplId !== '_skip') {
      const t = tpls.find((t) => t.id === patch.tplId);
      if (t && !t.allDay) { n.start = t.start; n.end = t.end; }
    }
    if (patch.tplId === '_skip') n.include = false;
    else if (patch.tplId) n.include = true;
    return { ...n, ...statusOf(n), include: n.include };
  }));
  const low = rows.filter((x) => x.confidence < 0.7 && x.include).length;
  const counts = { new: 0, change: 0, same: 0 };
  rows.forEach((x) => { counts[x.status]++; });
  const [y, m] = parts(rows[0] ? rows[0].date : todayLocal());
  const monthShifts = Object.values(S.events).filter((e) => e.kind === 'shift' && (e.owner === S.me?.id) && e.date.startsWith(`${y}-${pad(m)}`));
  const untouched = monthShifts.filter((e) => !rows.some((x) => x.date === e.date)).length;
  const weeks = monthWeeks(y, m - 1, 0);
  const byDate = new Map(rows.map((x, i) => [x.date, { x, i }]));
  const listRef = useRef();
  const jump = (d) => {
    const el = listRef.current && listRef.current.querySelector(`[data-d="${d}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  return (
    <>
      <div class="row" style="margin:0 2px 10px">
        <div class="grow"><b>{person ? person.name : ''}</b>さんの {result.year}年{result.month}月のシフト</div>
        <button class="btn xs line" onClick={onBack}>選び直す</button>
      </div>
      <div class="pv-sum">
        <span class="tag blue">新規 {counts.new}</span>
        <span class="tag pink">変更 {counts.change}</span>
        <span class="tag">同じ {counts.same}</span>
        {low > 0 && <span class="tag warn"><Icon name="alert" size={12} />要確認 {low}</span>}
      </div>
      <div class="shift-grid" style="margin-bottom:12px">
        {WD.map((w, i) => <div class="w" style={i === 0 ? 'color:var(--sun)' : i === 6 ? 'color:var(--sat)' : ''}>{w}</div>)}
        {weeks.flat().map((d) => {
          const [, mm, dd] = parts(d);
          const r = byDate.get(d);
          const x = r && r.x;
          const t = x && (x.include || x.status === 'same') ? rowTemplate(x) : null;
          return (
            <button class={`sday ${dayTone(d)}${mm !== m ? ' out' : ''}`} style={x && x.include && x.confidence < 0.7 ? 'box-shadow:inset 0 0 0 2px var(--warn)' : ''} onClick={() => jump(d)} disabled={mm !== m}>
              <span class="n">{dd}</span>
              {t && <span class={'sc' + (t.isOff ? ' off' : '')} style={{ ...colorVars(t.color), opacity: x.include ? 1 : 0.4 }}>{t.short || t.name.slice(0, 1)}</span>}
            </button>
          );
        })}
      </div>
      <UnregPanel rows={rows} setRows={setRows} wp={wp} />
      {counts.new + counts.change === 0 && counts.same > 0 && <div class="notice" style="margin-bottom:10px"><Icon name="check" size={18} />この表のシフトは、すべて登録済みです（薄い色）。</div>}
      {low > 0 && <div class="notice warn" style="margin-bottom:10px"><Icon name="alert" size={18} />黄色の日は読み取りに自信がありません。元の表と見比べて確認してください。</div>}
      {untouched > 0 && <p class="hint" style="margin:0 2px 10px">この月の登録済みシフトのうち{untouched}件は、表に無いためそのまま残します。</p>}
      <div ref={listRef}>
        {rows.map((x, i) => {
          const d = x.date;
          const t = rowTemplate(x);
          // 登録してある記号と違う時刻が表に書かれていた日（早上がりなど）。ワンタップでいつもの時間に戻せる
          const b0 = x.include && tpls.find((tt) => tt.id === x.tplId);
          const base = b0 && !b0.allDay && x.start && x.end && (x.start !== b0.start || x.end !== b0.end) ? b0 : null;
          return (
            <div class={'pv-row' + (x.include && x.confidence < 0.7 ? ' low' : '') + (!x.include ? ' skip' : '')} data-d={d}>
              <div class={'dt ' + dayTone(d)}><b>{parts(d)[2]}</b><span>{WD[dow(d)]}</span></div>
              <div class="ctl">
                <select class="select" value={x.include ? x.tplId : '_skip'} onChange={(e) => upd(i, { tplId: e.currentTarget.value })} aria-label="シフトの種類">
                  {tpls.map((t) => <option value={t.id}>{t.short && t.short !== t.name ? `${t.short}　` : ''}{t.name}（{tplTime(t)}）{wp && t.loc && t.loc !== wp ? `・${t.loc}` : ''}</option>)}
                  <option value="_custom">{x.label ? `「${x.label}」のまま` : 'その他'}</option>
                  <option value="_skip">登録しない</option>
                </select>
                {x.include && !t.allDay && (
                  <>
                    <input type="time" class="input" value={x.start || ''} onInput={(e) => isTime(e.currentTarget.value) && upd(i, { start: e.currentTarget.value })} aria-label="開始" />
                    <input type="time" class="input" value={x.end || ''} onInput={(e) => isTime(e.currentTarget.value) && upd(i, { end: e.currentTarget.value })} aria-label="終了" />
                  </>
                )}
                {x.include && !t.allDay && t.brk > 0 && <span class="tag">休憩{brkLabel(t.brk)}</span>}
                {base && <button class="btn xs line" onClick={() => upd(i, { start: base.start, end: base.end })}><Icon name="undo" size={13} />いつもの {hm(base.start)}〜{hm(base.end)} にする</button>}
                {x.include && x.status === 'new' && <span class="tag blue">新規</span>}
                {x.include && x.status === 'change' && <span class="tag pink">変更：{x.existing.title}→{t.name}</span>}
                {x.status === 'same' && <span class="tag">登録済み</span>}
                {x.include && x.confidence < 0.7 && <span class="tag warn">要確認</span>}
                <div class="raw">表の記載：{x.raw}{x.legendTimes ? `（表の凡例では ${x.legendTimes}。保存してある時間を使っています）` : ''}</div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
