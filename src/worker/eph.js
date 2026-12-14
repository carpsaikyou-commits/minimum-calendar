// 短い期間だけ使う値を D1 に置く（回数制限・ログイン失敗回数・パスワード再設定の鍵・外部連携の state など）
// KV は無料枠の書き込みが1日1,000回までで、アカウント全体で共有されるため、頻繁に書く値は D1 に置く
const FOREVER = 4102444800000; // 2100年

export async function eGet(env, k) {
  const r = await env.DB.prepare('SELECT v, n, exp FROM ephemeral WHERE k = ?').bind(k).first();
  if (!r || r.exp <= Date.now()) return null;
  return r;
}

export async function ePut(env, k, v, ttlSec) {
  const exp = ttlSec ? Date.now() + ttlSec * 1000 : FOREVER;
  await env.DB.prepare('INSERT INTO ephemeral (k, v, n, exp) VALUES (?1, ?2, 0, ?3) ON CONFLICT(k) DO UPDATE SET v = ?2, exp = ?3')
    .bind(k, String(v), exp).run();
}

export async function eDel(env, k) {
  await env.DB.prepare('DELETE FROM ephemeral WHERE k = ?').bind(k).run();
}

// 数を1つ増やして、増やした後の数を返す（期限が切れていたら1からやり直す）
export async function eIncr(env, k, ttlSec) {
  const now = Date.now();
  const exp = now + Math.max(60, ttlSec) * 1000;
  const r = await env.DB.prepare(
    `INSERT INTO ephemeral (k, v, n, exp) VALUES (?1, '', 1, ?2)
     ON CONFLICT(k) DO UPDATE SET n = CASE WHEN exp <= ?3 THEN 1 ELSE n + 1 END, exp = CASE WHEN exp <= ?3 THEN ?2 ELSE exp END
     RETURNING n`
  ).bind(k, exp, now).first();
  return r ? r.n : 1;
}

// 期限切れの値と、古いセッションを消す（cron から1時間に1回）
export async function pruneEphemeral(env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM ephemeral WHERE exp <= ?').bind(now),
    // ログアウトの印（exp = 0）は、以前の KV のセッション（最長30日）が自然に消えるまで残す
    env.DB.prepare('DELETE FROM sessions WHERE (exp = 0 AND created_at < ?1) OR (exp > 0 AND exp < ?2)').bind(now - 31 * 86400000, now),
  ]);
}
