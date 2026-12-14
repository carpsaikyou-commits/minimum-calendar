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

## 2026-12-14（JST）Phase 2 ＋ 勤務先別カスタムシフト 反映前の控え
- 反映前の本番バージョン：fea86050-130f-4a59-ad90-eb57ae3405ad（デプロイ 4e60ff83-2720-4848-bd55-d7258833c600）
- 本番D1の復元ポイント（Time Travel ブックマーク）：00000030-00000000-00005141-83ebba6d1b4ad7cd1fa95e7491b439e8
- この反映でD1に加わる変更：テーブル polls / poll_options / poll_targets / poll_voters / event_comments / event_rsvp の追加のみ（既存の行・列は変更しない）。シフトの休憩・勤務先・共有しない設定は、既存の meta 列（JSON）と設定の中に入る
- 戻し方：上と同じ（コードは上のバージョンを「ロールバック」。データの復元は通常不要）

## 2026-12-14 同期の修正（受信の途中で保存した予定が一時的に消える問題）

- 本番の新しいバージョン: f6d89a69-1c0f-4e08-bb47-d03500ef43c6（app-SPPWOJPJ.js）
- 直前の本番: 360f18d7-439f-495d-ba07-635b9b9174a1（app-2J5UWX3S.js）
- 画面（端末側）の変更だけで、データベースの変更はなし。戻すときは直前のバージョンを再デプロイするだけでよい。

## 2026-12-14 第3段階（やりたいことリスト・今日のまとめ・給料見込み・シフト入力の改善）

- 反映前の本番: f6d89a69-1c0f-4e08-bb47-d03500ef43c6（app-SPPWOJPJ.js）
- 第3段階の最初の本番: 3f77a580-b793-4fe8-b68a-0ac6bf178a0c（app-4K25ZHSJ.js）
- 本番D1の復元ポイント（反映直前 12:48:30Z の Time Travel ブックマーク）：00000036-00000038-00005141-b0dc4e5a071e8e161487622723f20828
- D1 の変更：テーブル wishes / wish_images と索引の追加のみ（SCHEMA_VERSION 7）。既存の行・列は変更しない
- 給料見込み・確定した期間は、既存の設定（settings の JSON）の中に入る
- 戻し方：コードは反映前のバージョンを再デプロイ。追加したテーブルは残っても古いコードは使わないので、データの復元は通常不要

## 2026-12-14 障害対応：KV の1日の書き込み上限（ログイン・回数制限を D1 へ）

- 原因：Workers 無料枠の KV は書き込みが1日1,000回（アカウント全体で共通）まで。テストの繰り返しと 5 分ごとの cron の書き込みで上限に達し、
  KV に書き込む処理（ログイン・新規登録・回数制限のある操作）が 500 になっていた（13:0x UTC ごろ〜13:17 UTC）
- 対応：セッション・回数制限・ログイン失敗回数・パスワード再設定の鍵・cron の前回時刻を D1（sessions / ephemeral 表）へ。以前の KV のログインは読んで D1 へ移す
- 本番バージョン：d5b9d3db-464f-4d48-8cbd-100c7d85bee7（13:17 UTC）→ d8d40892-12f9-4906-801e-4c1568010ffb（13:33 UTC、起動時のゲスト画面を挟まない修正を追加）
- 直前の本番：3f77a580-b793-4fe8-b68a-0ac6bf178a0c（第3段階）
- 本番D1の復元ポイント（13:16 UTC ごろ）：0000003c-00000230-00005141-a8cc66c6e9ee8680b25d25837a154f05
- D1 の変更：sessions / ephemeral 表と索引の追加のみ（SCHEMA_VERSION 8）
- 注意：この版より前に戻すと、この版でログインした端末（セッションが D1 にだけある）はログアウトされる。予定などのデータは失われない
- デプロイ用の一時アップロードも KV をやめ、一時 D1（mc-deploy-tmp-db）経由にした
