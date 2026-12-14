# 元に戻す方法（ロールバック）

2026-12-14 の大型アップデート前の本番（calendar.rikutotakemoto.com / Worker `minimum-calendar`）の状態です。

- 以前のバージョン ID: `0533720b-b242-4c57-8f41-1fc6ccc9be99`（2026-12-03 作成）
- 以前の設定: compatibility_date 2024-11-01、バインディングは KV `MC`（744ed20ccda747519ff547db5d9157e5）のみ、定期実行 `*/30 * * * *`
- 以前の画面: `original/index.html`（KV の `chunk0` にも圧縮して保存されたまま残しています）

元に戻すとき：Cloudflare ダッシュボード → Workers → minimum-calendar → デプロイ → 上記バージョンを「デプロイ」
（API の場合：POST /accounts/{account}/workers/scripts/minimum-calendar/deployments に
 `{"strategy":"percentage","versions":[{"version_id":"0533720b-b242-4c57-8f41-1fc6ccc9be99","percentage":100}]}`）

新版で作られたデータ（D1 `minimum-calendar-db`）は、元に戻しても消えずに残ります。
