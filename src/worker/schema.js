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
];

let ensured = false;
export async function ensureSchema(env) {
  if (ensured) return;
  const flag = await env.MC.get('schema:v1');
  if (!flag) {
    await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
    await env.MC.put('schema:v1', String(Date.now()));
  }
  ensured = true;
}
