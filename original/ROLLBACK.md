# 元に戻す方法（ロールバック）

2026-12-14 の大型アップデート前の本番（calendar.rikutotakemoto.com / Worker `minimum-calendar`）の状態です。

- 以前のバージョン ID: `0533720b-b242-4c57-8f41-1fc6ccc9be99`（2026-12-03 作成）
- 以前の設定: compatibility_date 2024-11-01、バインディングは KV `MC`（744ed20ccda747519ff547db5d9157e5）のみ、定期実行 `*/30 * * * *`
- 以前の画面: `original/index.html`（KV の `chunk0` にも圧縮して保存されたまま残しています）

元に戻すとき：Cloudflare ダッシュボード → Workers → minimum-calendar → デプロイ → 上記バージョンを「デプロイ」
（API の場合：POST /accounts/{account}/workers/scripts/minimum-calendar/deployments に
 `{"strategy":"percentage","versions":[{"version_id":"0533720b-b242-4c57-8f41-1fc6ccc9be99","percentage":100}]}`）

新版で作られたデータ（D1 `minimum-calendar-db`）は、元に戻しても消えずに残ります。

## 2026-12-14 19:30（JST）Phase 1 反映前の控え
- 反映前の本番バージョン：8b61fa52-0954-4342-b076-d1d916ee5bd0（デプロイ ff80de3e-d249-4ae4-a399-462a1a4460c2）
- 本番D1の復元ポイント（Time Travel ブックマーク）：0000001e-00000000-00005141-a84318156ecdd1aa96e979afc2a9c85d
- この反映でD1に加わる変更：users テーブルに列を3つ追加（sess_gen / recovery_hash / recovery_at）と、テーブル shift_shares・wx_cache の追加のみ。既存の行・列は変更しない
- 戻し方：
  1. コード：Cloudflare ダッシュボード → Workers → minimum-calendar → デプロイ → 上のバージョンを「ロールバック」
  2. データ（通常は不要）：`npx wrangler d1 time-travel restore minimum-calendar-db --bookmark=<上のブックマーク>`（復元時点より後の変更は消えるため、最終手段）
