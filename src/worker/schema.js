// D1 スキーマ（何度実行しても安全）
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'pink',
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    settings TEXT NOT NULL DEFAULT '{}',
    epoch INTEGER NOT NULL DEFAULT 1,
    feed_hash TEXT,
    feed_enc TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS users_feed ON users(feed_hash)`,
  `CREATE TABLE IF NOT EXISTS cal_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'other',
    color TEXT NOT NULL DEFAULT 'pink',
    owner_id TEXT NOT NULL,
    default_role TEXT NOT NULL DEFAULT 'editor',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS members (
    group_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'editor',
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS members_user ON members(user_id)`,
  `CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    token_enc TEXT,
    group_id TEXT NOT NULL,
    created_by TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'editor',
    email TEXT,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    max_uses INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS invites_group ON invites(group_id)`,
  `CREATE INDEX IF NOT EXISTS invites_email ON invites(email)`,
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'event',
    title TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    all_day INTEGER NOT NULL DEFAULT 0,
    category TEXT,
    location TEXT,
    memo TEXT,
    rrule TEXT,
    exdates TEXT,
    visibility TEXT NOT NULL DEFAULT 'private',
    detail TEXT NOT NULL DEFAULT 'full',
    notify TEXT,
    meta TEXT,
    source TEXT NOT NULL DEFAULT 'app',
    source_ref TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS events_owner_upd ON events(owner_id, updated_at)`,
  `CREATE INDEX IF NOT EXISTS events_owner_date ON events(owner_id, start_date)`,
  `CREATE INDEX IF NOT EXISTS events_source ON events(owner_id, source)`,
  `CREATE TABLE IF NOT EXISTS event_shares (
    event_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    detail TEXT,
    PRIMARY KEY (event_id, target_type, target_id)
  )`,
  `CREATE INDEX IF NOT EXISTS shares_target ON event_shares(target_type, target_id)`,
  `CREATE TABLE IF NOT EXISTS day_marks (
    user_id TEXT NOT NULL,
    date TEXT NOT NULL,
    mark TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, date)
  )`,
  `CREATE TABLE IF NOT EXISTS push_subs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS push_user ON push_subs(user_id)`,
  `CREATE TABLE IF NOT EXISTS notif_log (
    key TEXT PRIMARY KEY,
    sent_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ics_subs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    url_enc TEXT NOT NULL,
    host TEXT NOT NULL,
    category TEXT,
    last_sync INTEGER,
    last_error TEXT,
    count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ics_user ON ics_subs(user_id)`,
  // v2：天気予報のキャッシュ
  // シフトの共有ルール（シフトを複製せず、本人のシフトを権限に基づいて参照する）
  `CREATE TABLE IF NOT EXISTS shift_shares (
    owner_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'full',
    from_date TEXT,
    to_date TEXT,
    auto INTEGER NOT NULL DEFAULT 1,
    place INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, target_type, target_id)
  )`,
  `CREATE INDEX IF NOT EXISTS shift_shares_target ON shift_shares(target_type, target_id)`,
  // v9：予定のまとめて共有（すべての予定の内容／予定の有無だけ）。予定は複製せず、ルールだけを保存する
  `CREATE TABLE IF NOT EXISTS event_rules (
    owner_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'busy',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, target_type, target_id)
  )`,
  `CREATE INDEX IF NOT EXISTS event_rules_target ON event_rules(target_type, target_id)`,
  // v5：日程調整（候補日と回答。招待リンクはハッシュで照合し、リンク本体は暗号化して主催者だけに見せる）
  `CREATE TABLE IF NOT EXISTS polls (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    title TEXT NOT NULL,
    memo TEXT,
    place TEXT,
    link_hash TEXT,
    link_enc TEXT,
    passcode_hash TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    decided_option TEXT,
    event_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS polls_owner ON polls(owner_id, updated_at)`,
  `CREATE INDEX IF NOT EXISTS polls_link ON polls(link_hash)`,
  `CREATE TABLE IF NOT EXISTS poll_options (
    poll_id TEXT NOT NULL,
    id TEXT NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    pos INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (poll_id, id)
  )`,
  `CREATE TABLE IF NOT EXISTS poll_targets (
    poll_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    PRIMARY KEY (poll_id, target_type, target_id)
  )`,
  `CREATE INDEX IF NOT EXISTS poll_targets_t ON poll_targets(target_type, target_id)`,
  `CREATE TABLE IF NOT EXISTS poll_voters (
    poll_id TEXT NOT NULL,
    id TEXT NOT NULL,
    user_id TEXT,
    name TEXT NOT NULL DEFAULT '',
    guest_hash TEXT,
    comment TEXT,
    answers TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (poll_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS poll_voters_user ON poll_voters(user_id)`,
  // v6：共有した予定のコメントと出欠
  `CREATE TABLE IF NOT EXISTS event_comments (
    event_id TEXT NOT NULL,
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (event_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS event_comments_user ON event_comments(user_id)`,
  `CREATE TABLE IF NOT EXISTS event_rsvp (
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (event_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS event_rsvp_user ON event_rsvp(user_id)`,
  // v7：共有グループの「やりたいこと」リスト（画像は1件に1枚、別の表に入れる）
  `CREATE TABLE IF NOT EXISTS wishes (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    created_by TEXT NOT NULL,
    title TEXT NOT NULL,
    cat TEXT NOT NULL DEFAULT 'other',
    place TEXT,
    url TEXT,
    memo TEXT,
    has_img INTEGER NOT NULL DEFAULT 0,
    img_ver INTEGER NOT NULL DEFAULT 0,
    done_at INTEGER,
    done_by TEXT,
    event_id TEXT,
    event_date TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS wishes_group ON wishes(group_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS wishes_user ON wishes(created_by)`,
  `CREATE TABLE IF NOT EXISTS wish_images (
    wish_id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    data BLOB NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wx_cache (
    key TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  )`,
  // ログイン中の端末（トークンそのものではなく SHA-256 だけを保存）。exp = 0 はログアウト済みの印
  // KV は無料枠の書き込みが1日1,000回（アカウント共通）しかないため、セッションは D1 に置く
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    exp INTEGER NOT NULL,
    gen INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS sessions_exp ON sessions(exp)`,
  // 短い期間だけ使う値（回数制限・ログイン失敗回数・パスワード再設定の鍵など）
  `CREATE TABLE IF NOT EXISTS ephemeral (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL DEFAULT '',
    n INTEGER NOT NULL DEFAULT 0,
    exp INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ephemeral_exp ON ephemeral(exp)`,
];

// 既存の表に列を足す変更（すでにある場合は無視する）
export const ALTERS = [
  // パスワード再設定（復元コード）と、再設定時にほかの端末をログアウトさせるための世代番号。列の追加だけで既存データは変わらない
  'ALTER TABLE users ADD COLUMN sess_gen INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN recovery_hash TEXT',
  'ALTER TABLE users ADD COLUMN recovery_at INTEGER',
  // 外部カレンダーの取り込み：前回の内容の要約（変わっていなければ作り直さない）と、最後に試した時刻
  'ALTER TABLE ics_subs ADD COLUMN content_hash TEXT',
  'ALTER TABLE ics_subs ADD COLUMN tried_at INTEGER',
];

export const SCHEMA_VERSION = 10;

let ensured = false;
export async function ensureSchema(env) {
  if (ensured) return;
  const key = 'schema:v' + SCHEMA_VERSION;
  const flag = await env.MC.get(key);
  if (!flag) {
    // すべて「なければ作る」なので、何度実行しても既存のデータは変わらない
    await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
    for (const a of ALTERS) {
      try { await env.DB.prepare(a).run(); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) console.log('alter', e && e.message); }
    }
    // KV の書き込みが上限に達していても止めない（表の作成は何度実行しても同じ結果）
    try { await env.MC.put(key, String(Date.now())); } catch (e) { console.log('schema flag', e && e.message); }
  }
  ensured = true;
}
