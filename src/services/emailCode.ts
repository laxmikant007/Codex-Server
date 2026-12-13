// Email one-time sign-in codes: issue (store hash, enforce send limits) and verify
// (expiry, attempt cap, constant-time compare, single use). Pure D1 + Web Crypto.

export const CODE_TTL_SEC = 10 * 60; // a code is valid for 10 minutes
export const MAX_ATTEMPTS = 5; // wrong guesses before the code is burned
export const MAX_SENDS_PER_HOUR = 5; // codes sent to one address per hour

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export function generateCode(): string {
  // Uniform 6-digit code (rejection sampling avoids modulo bias).
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return String(buf[0]! % 1_000_000).padStart(6, '0');
}

export async function hashCode(email: string, code: string, secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${email}:${code}:${secret}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type IssueResult = { ok: true; code: string } | { ok: false; reason: 'too_many'; retryAfter: number };

/** Create (or replace) the pending code for `email`, respecting the hourly send cap. */
export async function issueCode(db: D1Database, email: string, secret: string, nowSec: number): Promise<IssueResult> {
  const row = await db
    .prepare('SELECT sent_count, window_start FROM email_codes WHERE email = ?')
    .bind(email)
    .first<{ sent_count: number; window_start: number }>();
  const windowOpen = row && nowSec - row.window_start < 3600;
  if (windowOpen && row.sent_count >= MAX_SENDS_PER_HOUR) {
    return { ok: false, reason: 'too_many', retryAfter: row.window_start + 3600 - nowSec };
  }
  const code = generateCode();
  const hash = await hashCode(email, code, secret);
  await db
    .prepare(
      `INSERT INTO email_codes (email, code_hash, expires_at, attempts, sent_count, window_start)
       VALUES (?, ?, ?, 0, 1, ?)
       ON CONFLICT(email) DO UPDATE SET
         code_hash = excluded.code_hash,
         expires_at = excluded.expires_at,
         attempts = 0,
         sent_count = CASE WHEN ? THEN email_codes.sent_count + 1 ELSE 1 END,
         window_start = CASE WHEN ? THEN email_codes.window_start ELSE excluded.window_start END`,
    )
    .bind(email, hash, nowSec + CODE_TTL_SEC, nowSec, windowOpen ? 1 : 0, windowOpen ? 1 : 0)
    .run();
  return { ok: true, code };
}

export type VerifyResult = { ok: true } | { ok: false; reason: 'invalid' | 'expired' | 'too_many_attempts' };

/** Check a code. Success consumes it; a wrong guess counts toward MAX_ATTEMPTS. */
export async function verifyCode(
  db: D1Database,
  email: string,
  code: string,
  secret: string,
  nowSec: number,
): Promise<VerifyResult> {
  // Count the attempt first, atomically, so parallel guesses can't exceed the cap.
  const row = await db
    .prepare(
      `UPDATE email_codes SET attempts = attempts + 1
       WHERE email = ? AND code_hash != ''
       RETURNING code_hash, expires_at, attempts`,
    )
    .bind(email)
    .first<{ code_hash: string; expires_at: number; attempts: number }>();
  if (!row) return { ok: false, reason: 'invalid' };
  if (row.expires_at <= nowSec) return { ok: false, reason: 'expired' };
  if (row.attempts > MAX_ATTEMPTS) return { ok: false, reason: 'too_many_attempts' };

  const given = /^\d{6}$/.test(code) ? await hashCode(email, code, secret) : '';
  if (!given || !safeEqual(given, row.code_hash)) return { ok: false, reason: 'invalid' };

  // Single use: blank the hash but keep the row so the hourly send counter survives.
  await db.prepare(`UPDATE email_codes SET code_hash = '', expires_at = 0 WHERE email = ?`).bind(email).run();
  return { ok: true };
}
