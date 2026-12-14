#!/bin/bash
# 撮影 → 動画の描画 → 書き出し → 素材の用意 → ローカルとリモートの D1 へ
set -e
G=/tmp/claude-0/s/329010631094/scratchpad/guide
bash /tmp/claude-0/s/329010631094/scratchpad/clearrl.sh >/dev/null 2>&1 || true
cd $G && node capture.mjs | tail -3
cd $G/film && cp /home/user/minimum-calendar/public/icons/icon-512.png icon.png && node timeline.mjs && node render.mjs all | tail -1
ffmpeg -y -hide_banner -loglevel error -framerate 30 -i frames/f%05d.jpg -i mix.wav -c:v libx264 -preset slow -crf 25 -pix_fmt yuv420p -profile:v high -level 4.1 -tune stillimage -g 60 -c:a aac -b:a 128k -movflags +faststart -shortest film.mp4
cd $G/media && python3 prep.py
cd /home/user/minimum-calendar && python3 - <<'PY'
import sqlite3, glob, json
items = json.load(open('/tmp/claude-0/s/329010631094/scratchpad/guide/media/items.json'))
for f in glob.glob('.wrangler/state/v3/d1/**/*.sqlite', recursive=True):
    c = sqlite3.connect(f)
    if 'media_meta' not in [r[0] for r in c.execute("select name from sqlite_master where type='table'")]: c.close(); continue
    for it in items:
        c.execute('DELETE FROM media WHERE name=?', (it['name'],))
        for i, p in enumerate(it['parts']): c.execute('INSERT INTO media (name, i, data) VALUES (?, ?, ?)', (it['name'], i, p))
        c.execute('INSERT OR REPLACE INTO media_meta (name, type, size, chunk, count, etag, updated_at) VALUES (?,?,?,?,?,?,0)', (it['name'], it['type'], it['size'], it['chunk'], it['count'], it['etag']))
    c.commit(); print('local media ok', f[-20:])
PY
bash $G/media/remote-upload.sh
echo REBUILD_DONE
