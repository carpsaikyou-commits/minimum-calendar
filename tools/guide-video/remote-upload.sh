#!/bin/bash
# 素材を一時アップロード用 Worker 経由で D1「minimum-calendar-media」へ（断片 → 最後に一覧の行）
TOK=$(cat /tmp/claude-0/s/329010631094/scratchpad/upl-token.txt)
U=https://mc-deploy-uploader.rikutotakemoto.workers.dev
D=/tmp/claude-0/s/329010631094/scratchpad/guide/media
python3 - <<'PY'
import json, os
items = json.load(open('/tmp/claude-0/s/329010631094/scratchpad/guide/media/items.json'))
os.makedirs('/tmp/claude-0/s/329010631094/scratchpad/guide/media/parts', exist_ok=True)
with open('/tmp/claude-0/s/329010631094/scratchpad/guide/media/plan.txt', 'w') as f:
    for it in items:
        for i, p in enumerate(it['parts']):
            fn = f"/tmp/claude-0/s/329010631094/scratchpad/guide/media/parts/{it['name']}.{i}"
            open(fn, 'w').write(p)
            f.write(f"P {it['name']} {i} {fn}\n")
        meta = {k: it[k] for k in ('type', 'size', 'chunk', 'count', 'etag')}
        fn = f"/tmp/claude-0/s/329010631094/scratchpad/guide/media/parts/{it['name']}.meta"
        open(fn, 'w').write(json.dumps(meta))
        f.write(f"M {it['name']} - {fn}\n")
PY
while read kind name i fn; do
  if [ "$kind" = P ]; then url="$U/media/$name/$i"; ct=text/plain; else url="$U/media-meta/$name"; ct=application/json; fi
  ok=
  for t in 1 2 3 4 5; do
    R=$(curl -s -m 120 -X PUT -H "x-token: $TOK" -H "content-type: $ct" --data-binary @$fn "$url")
    case "$R" in ok*) ok=1; break;; esac
    echo "retry $name $i: $R"; sleep $((t*3))
  done
  [ -z "$ok" ] && { echo "FAILED $name $i"; exit 1; }
done < $D/plan.txt
echo "uploaded $(grep -c '^P' $D/plan.txt) parts, $(grep -c '^M' $D/plan.txt) files"
