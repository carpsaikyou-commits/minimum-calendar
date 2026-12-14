// 使い方ガイドの動画・画像・字幕（/guide/m/<名前>）
// 保存先は D1「minimum-calendar-media」（利用者のデータとは別のデータベース。公開してよいガイド用の素材だけを入れる）。
// 1つのファイルを約1MBずつに分けて保存し、iPhone の動画再生に必要な「範囲指定（Range）」に対応して、必要な部分だけを順に返す。
// 名前には内容のハッシュが入る（中身が変わると名前も変わる）ので、長くキャッシュしてよい。
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const metaCache = new Map();

async function getMeta(env, name) {
  const hit = metaCache.get(name);
  if (hit && hit.t > Date.now() - 10 * 60 * 1000) return hit.m;
  const m = await env.MEDIA.prepare('SELECT name, type, size, chunk, count, etag FROM media_meta WHERE name = ?').bind(name).first();
  if (m) metaCache.set(name, { m, t: Date.now() });
  return m;
}

function b64ToBytes(s) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

async function getChunk(env, ctx, m, i, origin) {
  // 同じ地域の2回目以降は Cloudflare のキャッシュから返す（D1 を読まない）
  const key = new Request(`${origin}/__media/${m.etag}/${i}`);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  }
  const row = await env.MEDIA.prepare('SELECT data FROM media WHERE name = ? AND i = ?').bind(m.name, i).first();
  if (!row) throw new Error(`media chunk missing: ${m.name} ${i}`);
  const bytes = b64ToBytes(row.data);
  if (cache) ctx.waitUntil(cache.put(key, new Response(bytes, { headers: { 'cache-control': 'public, max-age=2592000' } })).catch(() => {}));
  return bytes;
}

export async function serveMedia(request, env, ctx, name) {
  if (!env.MEDIA || !NAME_RE.test(name)) return null;
  const m = await getMeta(env, name);
  if (!m) return null;
  const etag = `"${m.etag}"`;
  const base = {
    'content-type': m.type,
    'accept-ranges': 'bytes',
    etag,
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'same-origin',
  };
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: base });

  let start = 0;
  let end = m.size - 1;
  let partial = false;
  const rh = request.headers.get('range');
  if (rh) {
    const r = /^bytes=(\d*)-(\d*)$/.exec(rh.trim());
    const bad = () => new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${m.size}` } });
    if (!r || (r[1] === '' && r[2] === '')) return bad();
    if (r[1] === '') start = Math.max(0, m.size - Number(r[2]));
    else {
      start = Number(r[1]);
      if (r[2] !== '') end = Math.min(Number(r[2]), m.size - 1);
    }
    if (start > end || start >= m.size) return bad();
    partial = true;
  }
  const len = end - start + 1;
  const headers = { ...base, 'content-length': String(len) };
  if (partial) headers['content-range'] = `bytes ${start}-${end}/${m.size}`;
  const status = partial ? 206 : 200;
  if (request.method === 'HEAD') return new Response(null, { status, headers });

  const origin = new URL(request.url).origin;
  let i = Math.floor(start / m.chunk);
  const last = Math.floor(end / m.chunk);
  // 必要な断片だけを、読まれた分だけ順に読み出す（途中で再生をやめると、それ以降は読まない）
  const body = new ReadableStream({
    async pull(ctrl) {
      if (i > last) { ctrl.close(); return; }
      const bytes = await getChunk(env, ctx, m, i, origin);
      const off = i * m.chunk;
      ctrl.enqueue(bytes.subarray(Math.max(start - off, 0), Math.min(end - off + 1, bytes.length)));
      i++;
    },
  });
  if (typeof FixedLengthStream === 'function') {
    const fixed = new FixedLengthStream(len);
    ctx.waitUntil(body.pipeTo(fixed.writable).catch(() => {}));
    return new Response(fixed.readable, { status, headers });
  }
  return new Response(body, { status, headers });
}
