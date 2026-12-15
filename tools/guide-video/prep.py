# ガイド用の素材（動画・ポスター・字幕・画面画像）を、内容のハッシュつきの名前で out/ に用意し、
# 1MBずつに分けた base64 の断片と、アプリに組み込む一覧（guide-media.json）を作る
import hashlib, json, os, base64, shutil, subprocess, sys
from PIL import Image
G = '/tmp/claude-0/s/329010631094/scratchpad/guide'
OUT = os.path.join(G, 'media', 'out'); shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
CHUNK = 1_000_000
items = []
def put(key, data, ext, typ):
    h = hashlib.sha256(data).hexdigest()[:12]
    name = f'{key}-{h}.{ext}'
    open(os.path.join(OUT, name), 'wb').write(data)
    chunks = [data[i:i + CHUNK] for i in range(0, len(data), CHUNK)]
    items.append({'name': name, 'type': typ, 'size': len(data), 'chunk': CHUNK, 'count': len(chunks), 'etag': h, 'parts': [base64.b64encode(c).decode() for c in chunks]})
    return name
man = {}
film = open(os.path.join(G, 'film', 'film.mp4'), 'rb').read()
man['film'] = put('film', film, 'mp4', 'video/mp4')
dur = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', os.path.join(G, 'film', 'film.mp4')]).decode().strip())
man['filmSec'] = round(dur)
# ポスター：はじめの画面（1.6秒）
subprocess.check_call(['ffmpeg', '-y', '-loglevel', 'error', '-ss', '1.6', '-i', os.path.join(G, 'film', 'film.mp4'), '-frames:v', '1', '-vf', 'scale=720:-2', '-q:v', '4', '/tmp/claude-0/s/329010631094/scratchpad/guide/media/poster.jpg'])
man['poster'] = put('poster', open(os.path.join(G, 'media', 'poster.jpg'), 'rb').read(), 'jpg', 'image/jpeg')
man['vtt'] = put('captions', open(os.path.join(G, 'film', 'film.vtt'), 'rb').read(), 'vtt', 'text/vtt; charset=utf-8')
SHOTS = {'event': 'add1', 'ai': 'ai2', 'weather': 'wx1a', 'shift': 'sh0b', 'reader': 'rd3', 'pay': 'pay1', 'share': 'share3', 'avail': 'avail', 'wish': 'wish1', 'notify': 'nt1', 'today': 'today'}
man['img'] = {}
for k, s in SHOTS.items():
    im = Image.open(os.path.join(G, 'shots', s + '.png')).convert('RGB').resize((585, 1266), Image.LANCZOS)
    p = os.path.join(G, 'media', s + '.webp'); im.save(p, 'WEBP', quality=80, method=6)
    man['img'][k] = put('s-' + k, open(p, 'rb').read(), 'webp', 'image/webp')
# 共有用の画像（LINE などで送ったときのサムネイル。og/og.mjs で作る）
man['og'] = {}
for k in ('guide', 'video'):
    p = os.path.join(G, 'og', f'og-{k}.jpg')
    if os.path.exists(p): man['og'][k] = put('og-' + k, open(p, 'rb').read(), 'jpg', 'image/jpeg')
json.dump(items, open(os.path.join(G, 'media', 'items.json'), 'w'))
json.dump(man, open('/home/user/minimum-calendar/src/worker/guide-media.json', 'w'), ensure_ascii=False, indent=1)
for it in items: print(it['name'], it['size'], it['count'])
