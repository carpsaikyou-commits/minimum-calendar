// 行きたい場所・やりたいことリスト（共有グループの中から開く。メインのタブは増やさない）
import { useState, useEffect } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { S, toast, groupById, pull } from '../lib/store.js';
import { get, post, patch, del } from '../lib/api.js';
import { Sheet, openSheet, closeSheet, confirmDialog, HScroll, Field, Seg } from '../ui.jsx';
import { colorVars } from '../lib/defaults.js';
import { mapUrl } from '../lib/weather.js';
import { todayLocal, parts, WD, dow } from '../../shared/dates.js';
import { newEvent, openEvent } from './EventSheet.jsx';

export const WISH_CATS = [
  { id: 'cafe', name: 'カフェ', icon: 'coffee', color: 'orange' },
  { id: 'food', name: 'ごはん', icon: 'food', color: 'red' },
  { id: 'trip', name: '旅行', icon: 'plane', color: 'blue' },
  { id: 'movie', name: '映画', icon: 'film', color: 'purple' },
  { id: 'shop', name: '買い物', icon: 'cart', color: 'green' },
  { id: 'date', name: 'おでかけ', icon: 'heart', color: 'pink' },
  { id: 'other', name: 'その他', icon: 'star', color: 'gray' },
];
const catOf = (id) => WISH_CATS.find((c) => c.id === id) || WISH_CATS[WISH_CATS.length - 1];
const errToast = (e) => toast(e.message || 'エラーが発生しました', { error: true });
const imgUrl = (w) => `/api/wishes/${w.id}/image?v=${w.imgVer}`;
const shortDate = (d) => { const [, m, dd] = parts(d); return `${m}/${dd}（${WD[dow(d)]}）`; };

export function openWishes(groupId) { openSheet(WishListSheet, { groupId }); }

// 画像は端末で縮小してから送る（最大1280px・JPEG）
async function shrinkImage(file) {
  if (!/^image\//.test(file.type)) throw new Error('画像を選んでください');
  const bmp = await createImageBitmap(file).catch(() => null);
  let w, h, src;
  if (bmp) { w = bmp.width; h = bmp.height; src = bmp; }
  else {
    src = await new Promise((ok, ng) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ng(new Error('この画像は読み込めません')); im.src = URL.createObjectURL(file); });
    w = src.naturalWidth; h = src.naturalHeight;
  }
  const k = Math.min(1, 1280 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  if (bmp && bmp.close) bmp.close();
  for (const q of [0.82, 0.7, 0.55]) {
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
    if (blob && blob.size <= 650 * 1024) return blob;
  }
  throw new Error('画像が大きすぎます');
}

async function uploadImage(id, blob) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(`/api/wishes/${id}/image`, { method: 'PUT', headers: { 'content-type': blob.type || 'image/jpeg', 'x-mc': '1' }, body: blob, credentials: 'same-origin', signal: ctrl.signal });
    const d = await res.json().catch(() => null);
    if (!res.ok) throw new Error((d && d.error) || `画像を保存できませんでした（${res.status}）`);
    return d.wish;
  } catch (e) {
    throw new Error(ctrl.signal.aborted ? '通信がタイムアウトしました' : e.message || '画像を保存できませんでした');
  } finally { clearTimeout(t); }
}

// ---------- 一覧 ----------
function WishListSheet(props) {
  const g = groupById(props.groupId);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState('open');
  const [cat, setCat] = useState('');
  const load = () => get(`/api/groups/${props.groupId}/wishes`).then((d) => { setData(d); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [props.groupId]);
  if (!g) return <Sheet {...props} title="やりたいこと"><p class="muted">このグループは見つかりません。</p></Sheet>;
  const upsert = (w) => setData((d) => d && ({ ...d, wishes: d.wishes.some((x) => x.id === w.id) ? d.wishes.map((x) => (x.id === w.id ? w : x)) : [w, ...d.wishes] }));
  const removed = (id) => setData((d) => d && ({ ...d, wishes: d.wishes.filter((x) => x.id !== id) }));
  const after = () => { pull().catch(() => {}); };
  const toggleDone = async (w) => {
    if (!data.canEdit) return;
    upsert({ ...w, done: !w.done });
    try { const r = await patch(`/api/wishes/${w.id}`, { done: !w.done }); upsert(r.wish); toast(r.wish.done ? `「${w.title}」を完了にしました` : '未完了に戻しました'); after(); }
    catch (e) { upsert(w); errToast(e); }
  };
  const list = data ? data.wishes.filter((w) => (tab === 'done' ? w.done : !w.done) && (!cat || w.cat === cat)) : [];
  const nOpen = data ? data.wishes.filter((w) => !w.done).length : 0;
  const nDone = data ? data.wishes.length - nOpen : 0;
  const ctx = { groupId: props.groupId, canEdit: data && data.canEdit, upsert, removed, after };
  return (
    <Sheet {...props} full title={`${g.name}のやりたいこと`}
      footer={data && data.canEdit ? <button class="btn primary" onClick={() => openSheet(WishEditor, { ...ctx })}><Icon name="plus" size={18} />追加する</button> : null}>
      <p class="hint" style="margin:0 2px 12px">行きたいお店や旅行先、観たい映画などを、このグループのメンバーだけで共有できます。日付が決まったら予定にできます。</p>
      <Seg block value={tab} onChange={setTab} options={[{ v: 'open', l: `やりたい ${nOpen}` }, { v: 'done', l: `完了 ${nDone}` }]} />
      <HScroll class="chips wish-cats" role="group" aria-label="種類でしぼる">
        <button class={'chip' + (!cat ? ' on' : '')} onClick={() => setCat('')}>すべて</button>
        {WISH_CATS.map((c) => <button class={'chip' + (cat === c.id ? ' on' : '')} onClick={() => setCat(cat === c.id ? '' : c.id)}><Icon name={c.icon} size={13} />{c.name}</button>)}
      </HScroll>
      {err && <div class="err" style="margin-top:12px">{err}<button class="link-btn" onClick={load} style="margin-left:8px">再読み込み</button></div>}
      {!data && !err && <p class="muted small" style="margin:18px 4px">読み込み中…</p>}
      {data && (
        <div class="wish-list">
          {list.map((w) => <WishRow key={`${w.id}:${w.imgVer || 0}`} w={w} ctx={ctx} onToggle={() => toggleDone(w)} />)}
          {!list.length && (
            <div class="empty">
              {tab === 'done' ? '完了したものはまだありません' : cat ? 'この種類はまだありません' : data.canEdit ? <>まだ何もありません。<br />「追加する」から、行きたい場所ややりたいことを入れてみましょう。</> : 'まだ何もありません'}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

function WishRow({ w, ctx, onToggle }) {
  const c = catOf(w.cat);
  const [bad, setBad] = useState(false);
  return (
    <div class={'wish-row' + (w.done ? ' done' : '')}>
      <button class="wish-check" onClick={onToggle} disabled={!ctx.canEdit} aria-label={w.done ? `${w.title}を未完了に戻す` : `${w.title}を完了にする`} aria-pressed={w.done}>
        <Icon name={w.done ? 'checkc' : 'circle'} size={24} />
      </button>
      <button class="wish-main" onClick={() => openSheet(WishDetail, { w, ctx })}>
        {w.image && !bad ? <img class="wish-thumb" src={imgUrl(w)} alt="" loading="lazy" onError={() => setBad(true)} /> : <span class="ibox" style={colorVars(c.color)}><Icon name={c.icon} size={19} /></span>}
        <span class="grow">
          <div class="ttl">{w.title}</div>
          <div class="sub">{[c.name, w.place].filter(Boolean).join('・')}</div>
          {w.eventDate && <div class="wish-ev"><Icon name="calendar" size={12} />{shortDate(w.eventDate)}に予定</div>}
        </span>
        <Icon name="right" size={18} class="muted" />
      </button>
    </div>
  );
}

// ---------- 詳細 ----------
function WishDetail(props) {
  const { ctx } = props;
  const [w, setW] = useState(props.w);
  const [badImg, setBadImg] = useState(false);
  const c = catOf(w.cat);
  const set = (nw) => { setW(nw); ctx.upsert(nw); };
  const ev = w.eventId ? S.events[w.eventId] : null;
  const toEvent = () => {
    const pre = {
      title: w.title, loc: w.place || '', memo: w.memo || '', date: w.eventDate || todayLocal(),
      meta: w.url ? { url: w.url } : {}, vis: 'groups', groups: [ctx.groupId], busyGroups: [],
    };
    if (w.cat === 'trip') pre.cat = 'travel';
    else if (w.cat === 'date') pre.cat = 'date';
    newEvent(pre, {
      onSaved: async (e) => {
        try { const r = await patch(`/api/wishes/${w.id}`, { eventId: e.id, eventDate: e.date }); set(r.wish); ctx.after(); }
        catch (er) { errToast(er); }
      },
    });
  };
  const [busy, setBusy] = useState(false);
  // 押したらすぐに表示を切り替え、失敗したら元に戻す（通信が遅くても反応がわかるように）
  const toggleDone = async () => {
    if (busy) return;
    const prev = w;
    setBusy(true);
    set({ ...w, done: !w.done });
    try { const r = await patch(`/api/wishes/${w.id}`, { done: !prev.done }); set(r.wish); toast(r.wish.done ? '完了にしました' : '未完了に戻しました'); ctx.after(); }
    catch (e) { set(prev); errToast(e); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `「${w.title}」を削除しますか？`, message: 'グループのメンバー全員のリストから消えます。作った予定は消えません。', ok: '削除する', danger: true }))) return;
    try { await del(`/api/wishes/${w.id}`); ctx.removed(w.id); closeSheet(); toast('削除しました'); ctx.after(); }
    catch (e) { errToast(e); }
  };
  const mine = S.me && w.by === S.me.id;
  const g = groupById(ctx.groupId);
  const canDelete = ctx.canEdit && (mine || (g && g.myRole === 'owner'));
  return (
    <Sheet {...props} title="やりたいこと"
      footer={ctx.canEdit ? (
        <>
          {canDelete && <button class="btn danger" onClick={remove} aria-label="削除"><Icon name="trash" size={18} /></button>}
          <button class="btn" onClick={() => openSheet(WishEditor, { ...ctx, w, onSaved: set })}><Icon name="pen" size={18} />編集</button>
          <button class="btn primary" onClick={toggleDone} disabled={busy}><Icon name={w.done ? 'undo' : 'check'} size={18} />{w.done ? '未完了に戻す' : '完了にする'}</button>
        </>
      ) : null}>
      {w.image && !badImg && <img class="wish-img" src={imgUrl(w)} alt={`${w.title}の画像`} onError={() => setBadImg(true)} />}
      <div class="wish-head">
        <span class="ibox" style={colorVars(c.color)}><Icon name={c.icon} size={20} /></span>
        <div style="min-width:0">
          <h3 style="margin:0;font-size:1.15rem;line-height:1.35;word-break:break-word">{w.title}</h3>
          <div class="small muted">{c.name}{w.byName ? `・${w.byName}さんが追加` : ''}{w.done ? '・完了' : ''}</div>
        </div>
      </div>
      <div class="rows" style="margin-top:8px">
        {w.place && (
          <a class="rowi" href={mapUrl(w.place)} target="_blank" rel="noopener noreferrer">
            <span class="ibox"><Icon name="pin" size={20} /></span>
            <span class="grow"><div class="ttl" style="font-weight:600">{w.place}</div><div class="sub">地図アプリで開く</div></span>
            <Icon name="right" size={18} class="muted" />
          </a>
        )}
        {w.url && (
          <a class="rowi" href={w.url} target="_blank" rel="noopener noreferrer">
            <span class="ibox"><Icon name="link" size={20} /></span>
            <span class="grow" style="min-width:0"><div class="ttl ev-url" style="font-weight:600">{w.url.replace(/^https?:\/\//, '').slice(0, 80)}</div><div class="sub">リンクを開く</div></span>
            <Icon name="right" size={18} class="muted" />
          </a>
        )}
        {w.memo && <div class="rowi" style="align-items:flex-start"><span class="ibox"><Icon name="note" size={20} /></span><div class="grow" style="white-space:pre-wrap;word-break:break-word;padding-top:8px">{w.memo}</div></div>}
      </div>
      <div class="wish-cal">
        {ev ? (
          <button class="rowi" onClick={() => openEvent(ev, ev.date)}>
            <span class="ibox" style={colorVars('green')}><Icon name="calendar" size={20} /></span>
            <span class="grow"><div class="ttl">{shortDate(ev.date)}に予定があります</div><div class="sub">予定を開く</div></span>
            <Icon name="right" size={18} class="muted" />
          </button>
        ) : w.eventDate ? (
          <div class="rowi"><span class="ibox" style={colorVars('green')}><Icon name="calendar" size={20} /></span><span class="grow"><div class="ttl">{shortDate(w.eventDate)}に予定にしました</div><div class="sub">予定は追加したメンバーのカレンダーにあります</div></span></div>
        ) : null}
        {ctx.canEdit && !ev && (
          <button class="btn line block" style="margin-top:10px" onClick={toEvent}><Icon name="calendar" size={18} />日付を決めて予定にする</button>
        )}
        {ctx.canEdit && !ev && <p class="hint" style="margin:6px 2px 0">タイトル・場所・URL・メモを入れた予定の画面が開きます。このグループに共有されます。</p>}
      </div>
    </Sheet>
  );
}

// ---------- 追加・編集 ----------
function WishEditor(props) {
  const w0 = props.w || null;
  const [f, setF] = useState(() => ({ title: w0 ? w0.title : '', cat: w0 ? w0.cat : 'cafe', place: w0 ? w0.place : '', url: w0 ? w0.url : '', memo: w0 ? w0.memo : '' }));
  const [img, setImg] = useState(null); // 新しく選んだ画像（Blob）
  const [preview, setPreview] = useState(w0 && w0.image ? imgUrl(w0) : null);
  const [dropImg, setDropImg] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (o) => setF((x) => ({ ...x, ...o }));
  useEffect(() => () => { if (preview && preview.startsWith('blob:')) URL.revokeObjectURL(preview); }, [preview]);
  const pick = async (e) => {
    const file = e.currentTarget.files && e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (!file) return;
    try { const b = await shrinkImage(file); setImg(b); setPreview(URL.createObjectURL(b)); setDropImg(false); }
    catch (er) { setErr(er.message); }
  };
  const save = async () => {
    setErr(null);
    if (!f.title.trim()) { setErr('タイトルを入力してください'); return; }
    let url = f.url.trim();
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    setBusy(true);
    try {
      const body = { title: f.title.trim(), cat: f.cat, place: f.place.trim(), url, memo: f.memo.trim() };
      let wish = w0 ? (await patch(`/api/wishes/${w0.id}`, body)).wish : (await post(`/api/groups/${props.groupId}/wishes`, body)).wish;
      props.upsert(wish);
      if (img) {
        try { wish = await uploadImage(wish.id, img); props.upsert(wish); }
        catch (er) { toast(`保存しました。画像は追加できませんでした：${er.message}`, { error: true }); }
      } else if (dropImg && wish.image) {
        wish = (await del(`/api/wishes/${wish.id}/image`)).wish;
        props.upsert(wish);
      }
      if (props.onSaved) props.onSaved(wish);
      closeSheet();
      toast(w0 ? '保存しました' : `「${wish.title}」を追加しました`);
      props.after();
    } catch (er) { setErr(er.message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet {...props} title={w0 ? 'やりたいことを編集' : 'やりたいことを追加'}
      footer={<button class="btn primary" onClick={save} disabled={busy}><Icon name="check" size={18} />{busy ? '保存中…' : w0 ? '保存' : '追加する'}</button>}>
      <Field label="タイトル"><input class="input" value={f.title} maxLength={60} placeholder="例：海の見えるカフェに行く" onInput={(e) => set({ title: e.currentTarget.value })} /></Field>
      <div class="field"><span class="lb">種類</span>
        <div class="chips wrap" role="radiogroup" aria-label="種類">
          {WISH_CATS.map((c) => <button type="button" role="radio" aria-checked={f.cat === c.id} class={'chip' + (f.cat === c.id ? ' on' : '')} onClick={() => set({ cat: c.id })}><Icon name={c.icon} size={13} />{c.name}</button>)}
        </div>
      </div>
      <Field label="場所（任意）" icon="pin"><input class="input" value={f.place} maxLength={80} placeholder="例：鎌倉、お店の名前" onInput={(e) => set({ place: e.currentTarget.value })} /></Field>
      <Field label="URL（任意）" icon="link"><input class="input" type="url" inputMode="url" value={f.url} maxLength={500} placeholder="例：お店のページや予約ページ" onInput={(e) => set({ url: e.currentTarget.value })} /></Field>
      <Field label="メモ（任意）" icon="note"><textarea class="input" rows={3} value={f.memo} maxLength={1000} placeholder="例：ランチは11時から。テラス席がおすすめ" onInput={(e) => set({ memo: e.currentTarget.value })} /></Field>
      <div class="field"><span class="lb"><Icon name="image" size={15} />画像（任意）</span>
        {preview && !dropImg ? (
          <div class="wish-imgedit">
            <img src={preview} alt="選んだ画像" />
            <button type="button" class="btn sm line" onClick={() => { setImg(null); setDropImg(true); }}><Icon name="trash" size={15} />画像を外す</button>
          </div>
        ) : (
          <label class="btn line block" style="cursor:pointer"><Icon name="image" size={18} />画像を選ぶ<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" style="display:none" onChange={pick} /></label>
        )}
        <div class="hint">お店の写真や、予約・チケット画面のスクリーンショットなど。端末で小さくしてから保存し、このグループのメンバーにだけ表示されます。</div>
      </div>
      {err && <div class="err">{err}</div>}
    </Sheet>
  );
}
