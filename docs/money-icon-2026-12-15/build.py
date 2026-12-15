# ミニマムマネー：新しいアイコン＋データの引き継ぎを入れた HTML とワーカーを作る
# 使い方: python3 build.py <元のHTML> <元のワーカー> <出力フォルダ>
import base64, json, re, sys, gzip, hashlib, os

src_html, src_worker, out = sys.argv[1], sys.argv[2], sys.argv[3]
here = os.path.dirname(os.path.abspath(__file__))
A = os.path.join(here, 'assets')
NEW_HTML_KEY = 'html-20261215i'

def once(s, old, new, label):
    n = s.count(old)
    assert n == 1, f'{label}: {n} 件'
    return s.replace(old, new)

html = open(src_html, encoding='utf-8').read()

# ---- 1. アイコンのリンク（data URI → 版つきのURL）----
html, n = re.subn(r'<link rel="icon" type="image/webp" href="data:[^"]+">',
    '<link rel="icon" type="image/svg+xml" href="/icons/mm-v2-mark.svg">\n'
    '<link rel="icon" type="image/png" sizes="32x32" href="/icons/mm-v2-mark-32.png">', html)
assert n == 1, 'icon'
html, n = re.subn(r'<link rel="apple-touch-icon" sizes="180x180" href="data:[^"]+">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/icons/mm-v2-180.png">', html)
assert n == 1, 'apple'
html, n = re.subn(r'<link rel="manifest" href="data:[^"]+">',
    '<link rel="manifest" href="/manifest-v2.webmanifest">', html)
assert n == 1, 'manifest'

# ---- 2. 画面上部の小さいロゴ（30px）は、小さくても見える版を使う ----
html = once(html,
    '''(function(){ var ic = document.querySelector('link[rel="apple-touch-icon"]'); if(ic && $("appIcon")) $("appIcon").src = ic.href;})();''',
    '''(function(){ if($("appIcon")) $("appIcon").src = "/icons/mm-v2-small-192.png";})();''',
    'appIcon')

# ---- 3. 引き継ぎの欄（「その他の機能・設定」の中、「データを保存・削除」の前）----
XF_HTML = '''<div class="acc" id="xferAcc"><button type="button" class="acc-head" aria-expanded="false">データの引き継ぎ</button><div class="acc-body" hidden>
<p class="note" style="margin:0 0 4px">ホーム画面のアイコンを消すと、そのアイコンの中の記録も消えます。追加し直すときや機種変更のときは、先にここで引き継いでください。</p>
<p class="xf-h">1. 今まで使っていたアイコン（端末）で</p>
<button class="btn small" type="button" id="xfIssue">引き継ぎコードを発行</button>
<div id="xfOut" hidden>
<p class="xf-code" id="xfCode"></p>
<button class="btn small" type="button" id="xfCopy">コードをコピー</button>
<p class="note" id="xfOutNote" style="margin-top:8px"></p>
</div>
<p class="xf-h">2. 新しいアイコン（端末）で</p>
<form class="acct-form" id="xfForm">
<input type="text" id="xfInput" class="xf-input" placeholder="引き継ぎコード（12文字）" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-label="引き継ぎコード">
<button class="btn" type="submit">コードで読みこむ</button>
</form>
<p class="ocr-status" id="xfStatus" role="status" aria-live="polite"></p>
<p class="acct-err" id="xfError" role="alert"></p>
<p class="note">コードの有効期限は24時間です。記録はこの端末の中で暗号化してから預けるため、コードがないと読めません。読みこみが終わると、預けた記録はサーバーから消えます。古いアイコンは、新しいアイコンで記録を確かめてから消してください。アカウントにログインしている方は、新しいアイコンでもう一度ログインしても記録が戻ります。</p>
</div></div>

'''
html = once(html,
    '<div class="acc"><button type="button" class="acc-head" aria-expanded="false">データを保存・削除</button>',
    XF_HTML + '<div class="acc"><button type="button" class="acc-head" aria-expanded="false">データを保存・削除</button>',
    'xfer-acc')

# ---- 4. はじめての案内カードに「以前の記録を引き継ぐ」 ----
html = once(html,
    '<button type="button" class="wl-btn primary" id="wlCalc">ライフコストを計算</button></div>\n</section>',
    '<button type="button" class="wl-btn primary" id="wlCalc">ライフコストを計算</button></div>\n'
    '<p class="wl-xf"><button type="button" class="text-btn" id="wlXfer">以前の記録がある方は、引き継ぎコードで読みこむ</button></p>\n</section>',
    'welcome')

# ---- 5. 見た目（既存の部品を使い、足りない分だけ）----
XF_CSS = '''.xf-h{font-weight:700;font-size:13.5px;margin:16px 0 8px;color:var(--ink)}
.xf-code{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:min(22px,6.2vw);font-weight:700;letter-spacing:.06em;white-space:nowrap;text-align:center;margin:12px 0 10px;padding:12px 8px;border:1px dashed var(--line2);border-radius:12px;background:#fff;color:var(--ink);-webkit-user-select:all;user-select:all}
.xf-input{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:.06em;text-transform:uppercase}
.xf-input::placeholder{font-family:inherit;letter-spacing:0;text-transform:none}
.wl-xf{margin:8px 0 0;text-align:center}
.wl-xf .text-btn{font-size:13px}
.large .xf-h{font-size:15px}
.large .wl-xf .text-btn{font-size:14.5px}
</style>'''
html = once(html, '</style>', XF_CSS, 'css') if html.count('</style>') == 1 else None
assert html is not None, 'style tag count'

# ---- 6. 動き（メインのスクリプトの中、LINE 用リンクの処理の前）----
xf_js = open(os.path.join(here, 'xfer-client.js'), encoding='utf-8').read()
html = once(html,
    '/* ============ deep links for LINE: #review, #review-last, #lifetime, #input, #calendar, #graph, #calc ============ */',
    xf_js + '\n/* ============ deep links for LINE: #review, #review-last, #lifetime, #input, #calendar, #graph, #calc ============ */',
    'js')

assert 'data:application/octet-stream' not in html
os.makedirs(out, exist_ok=True)
open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(html)
gz = gzip.compress(html.encode('utf-8'), 9, mtime=0)
open(os.path.join(out, 'index.html.gz'), 'wb').write(gz)

# ---- ワーカー ----
w = open(src_worker, encoding='utf-8').read()
w = once(w, "const HTML_KEY = 'html-20261214n'; // 文字を Noto Sans JP に（2026-12-15）",
    f"const HTML_KEY = '{NEW_HTML_KEY}'; // 新しいアイコン（細い線）とデータの引き継ぎ（2026-12-15）。ひとつ前は 'html-20261214n'", 'htmlkey')

def b64(name):
    return base64.b64encode(open(os.path.join(A, name), 'rb').read()).decode()
def text(name):
    return open(os.path.join(A, name), encoding='utf-8').read().strip()

manifest = {
    "id": "/", "name": "ミニマムマネー", "short_name": "ミニマムマネー", "lang": "ja",
    "start_url": "/", "scope": "/", "display": "standalone",
    "background_color": "#ffffff", "theme_color": "#ffffff",
    "icons": [
        {"src": "/icons/mm-v2-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": "/icons/mm-v2-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": "/icons/mm-v2-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
        {"src": "/icons/mm-v2.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any"},
    ],
}

ICONS_JS = f'''
// ---- アプリのアイコン（2026-12-15：細い線のミニマルなデザイン）----
// ファイル名に版（v2）を入れ、長くキャッシュする。デザインを変えるときは版を上げる（古いアイコンが残らないように）
const IMMUTABLE = 'public, max-age=31536000, immutable';
const ICON_B64 = {{
  '/icons/mm-v2-180.png': '{b64('mm-v2-180.png')}',
  '/icons/mm-v2-192.png': '{b64('mm-v2-192.png')}',
  '/icons/mm-v2-512.png': '{b64('mm-v2-512.png')}',
  '/icons/mm-v2-mark-32.png': '{b64('mm-v2-mark-32.png')}',
  '/icons/mm-v2-small-192.png': '{b64('mm-v2-small-192.png')}',
}};
const ICON_SVG = {{
  '/icons/mm-v2.svg': {json.dumps(text('mm-v2.svg'))},
  '/icons/mm-v2-mark.svg': {json.dumps(text('mm-v2-mark.svg'))},
  '/icons/mm-v2-small.svg': {json.dumps(text('mm-v2-small.svg'))},
}};
// 版のない決まった場所（古い端末やブラウザが探しに来る場所）は、短めにキャッシュする
const ICON_ALIAS = {{
  '/apple-touch-icon.png': ['/icons/mm-v2-180.png', 'public, max-age=3600'],
  '/apple-touch-icon-precomposed.png': ['/icons/mm-v2-180.png', 'public, max-age=3600'],
  '/favicon.ico': ['/icons/mm-v2-mark-32.png', 'public, max-age=86400'],
  '/guide/icon.png': ['/icons/mm-v2-small-192.png', 'public, max-age=3600'],
}};
const MANIFEST_PATH = '/manifest-v2.webmanifest';
const MANIFEST = {json.dumps(json.dumps(manifest, ensure_ascii=False), ensure_ascii=False)};
const iconCache = {{}};
function iconResponse(path) {{
  let cache = IMMUTABLE;
  if (Object.prototype.hasOwnProperty.call(ICON_ALIAS, path)) {{ cache = ICON_ALIAS[path][1]; path = ICON_ALIAS[path][0]; }}
  if (Object.prototype.hasOwnProperty.call(ICON_SVG, path)) {{
    return new Response(ICON_SVG[path], {{ headers: {{ 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': cache }} }});
  }}
  if (Object.prototype.hasOwnProperty.call(ICON_B64, path)) {{
    if (!iconCache[path]) iconCache[path] = b64decode(ICON_B64[path]);
    return new Response(iconCache[path], {{ headers: {{ 'content-type': 'image/png', 'cache-control': cache }} }});
  }}
  return null;
}}
'''

XFER_JS = r'''
// ---- データの引き継ぎ（ホーム画面に追加し直す・機種変更）----
// 端末の中で暗号化した記録（base64 の文字）を、24時間だけ預かる。鍵は端末の中だけにあり、ここには届かない。
// 預かりの目印（x-transfer-id）は、コードから端末の中で作った値。コードそのものは届かない。
const XFER_TTL_MS = 24 * 3600 * 1000;
const XFER_MAX = 16000000;     // 文字数（暗号化した記録を base64 にしたもの）
const XFER_PART = 1500000;     // D1 の1行（約2MB）に収まるよう分けて保存する
const XFER_LIMIT = 20;         // 1時間に、同じ回線から発行できる回数・読みこみに失敗できる回数
let xferReady = null;
function ensureXfer(env) {
  if (!xferReady) {
    xferReady = env.DB.prepare('CREATE TABLE IF NOT EXISTS xfer (id TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (id, part))').run()
      .catch((e) => { xferReady = null; throw e; });
  }
  return xferReady;
}
async function handleTransfer(request, env, path) {
  const id = String(request.headers.get('x-transfer-id') || '');
  if (!/^[0-9a-f]{64}$/.test(id)) return json({ error: 'リクエストが不正です' }, 400);
  await ensureXfer(env);
  const now = Date.now();
  const who = await sha256hex('xfer:' + (request.headers.get('cf-connecting-ip') || 'unknown'));
  if (path === '/api/transfer/put') {
    const putKey = 'xferput:' + who;
    const puts = parseInt((await dbGet(env, putKey)) || '0', 10);
    if (puts >= XFER_LIMIT) return json({ error: '短い時間に何度も発行されました。1時間ほど待ってからお試しください' }, 429);
    if (Number(request.headers.get('content-length') || 0) > XFER_MAX) return json({ error: '記録が大きすぎます' }, 413);
    const body = await request.text();
    if (body.length > XFER_MAX) return json({ error: '記録が大きすぎます' }, 413);
    if (body.length < 44 || !body.startsWith('TU1YM') || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return json({ error: 'リクエストが不正です' }, 400);
    await env.DB.prepare('DELETE FROM xfer WHERE exp < ?').bind(now).run();
    await env.DB.prepare("DELETE FROM kv WHERE (k LIKE 'xferput:%' OR k LIKE 'xfermiss:%') AND exp IS NOT NULL AND exp < ?").bind(now).run();
    const exists = await env.DB.prepare('SELECT 1 AS x FROM xfer WHERE id = ? LIMIT 1').bind(id).first();
    if (exists) return json({ error: 'もう一度お試しください' }, 409);
    const exp = now + XFER_TTL_MS;
    const stmts = [];
    for (let i = 0, p = 0; i < body.length; i += XFER_PART, p++) {
      stmts.push(env.DB.prepare('INSERT INTO xfer (id, part, data, exp) VALUES (?, ?, ?, ?)').bind(id, p, body.slice(i, i + XFER_PART), exp));
    }
    await env.DB.batch(stmts);
    await dbPut(env, putKey, String(puts + 1), { expirationTtl: 3600 });
    return json({ ok: true, expiresAt: new Date(exp).toISOString() }, 200, { 'cache-control': 'no-store' });
  }
  if (path === '/api/transfer/get') {
    const missKey = 'xfermiss:' + who;
    const misses = parseInt((await dbGet(env, missKey)) || '0', 10);
    if (misses >= XFER_LIMIT) return json({ error: '試行回数が多すぎます。1時間ほど待ってからお試しください' }, 429);
    const { results } = await env.DB.prepare('SELECT part FROM xfer WHERE id = ? AND exp > ? ORDER BY part').bind(id, now).all();
    if (!results || !results.length || results.some((r, i) => r.part !== i)) {
      await dbPut(env, missKey, String(misses + 1), { expirationTtl: 3600 });
      return json({ error: 'not found' }, 404, { 'cache-control': 'no-store' });
    }
    const parts = [];
    for (const r of results) {
      const row = await env.DB.prepare('SELECT data FROM xfer WHERE id = ? AND part = ?').bind(id, r.part).first();
      if (!row) return json({ error: 'not found' }, 404, { 'cache-control': 'no-store' });
      parts.push(row.data);
    }
    return new Response(parts.join(''), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
  if (path === '/api/transfer/delete') {
    await env.DB.prepare('DELETE FROM xfer WHERE id = ?').bind(id).run();
    return json({ ok: true }, 200, { 'cache-control': 'no-store' });
  }
  return json({ error: 'not found' }, 404);
}
'''

w = once(w, "async function handleApi(request, env, url) {\n  const path = url.pathname;\n",
    ICONS_JS + XFER_JS + "\nasync function handleApi(request, env, url) {\n  const path = url.pathname;\n\n"
    "  if (path.startsWith('/api/transfer/') && request.method === 'POST') return handleTransfer(request, env, path);\n", 'api')

w = once(w, "    if (url.pathname === '/favicon.ico') return new Response(null, { status: 404 });\n",
    "    const iconRes = iconResponse(url.pathname);\n"
    "    if (iconRes) return iconRes;\n"
    "    if (url.pathname === MANIFEST_PATH) {\n"
    "      return new Response(MANIFEST, { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=3600' } });\n"
    "    }\n", 'routes')

open(os.path.join(out, 'worker.js'), 'w', encoding='utf-8').write(w)
info = {
    'html_key': NEW_HTML_KEY,
    'html_chars': len(html), 'html_gz_bytes': len(gz),
    'html_gz_sha256': hashlib.sha256(gz).hexdigest(),
    'worker_chars': len(w), 'worker_sha256': hashlib.sha256(w.encode()).hexdigest(),
}
open(os.path.join(out, 'build-info.json'), 'w').write(json.dumps(info, indent=1))
print(json.dumps(info, indent=1))
