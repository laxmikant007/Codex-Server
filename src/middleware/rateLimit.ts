import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './auth.js';

type Clock = () => number; // epoch millis

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10); // YYYY-MM-DD
}
function secsToUtcMidnight(ms: number): number {
  const d = new Date(ms);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - ms) / 1000));
}

/** Per-user daily message cap. 100 by default. Over → 429 with Retry-After to UTC midnight. */
export function perUserDaily(limit = 100, now: Clock = Date.now): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const userId = c.get('user').sub;
    const day = utcDay(now());
    const row = await c.env.DB.prepare('SELECT count FROM usage_daily WHERE user_id = ? AND day = ?')
      .bind(userId, day)
      .first<{ count: number }>();
    if ((row?.count ?? 0) >= limit) {
      return c.json(
        { error: { code: 'RATE_LIMITED', message: `Daily limit of ${limit} messages reached. Try again tomorrow.` } },
        429,
        { 'Retry-After': String(secsToUtcMidnight(now())) },
      );
    }
    await c.env.DB.prepare(
      `INSERT INTO usage_daily (user_id, day, count) VALUES (?, ?, 1)
       ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1`,
    )
      .bind(userId, day)
      .run();
    await next();
  };
}

/** Fixed-window per-IP burst cap keyed by CF-Connecting-IP. Over → 429 with Retry-After. */
export function perIpBurst(route: string, limit: number, windowSec: number, now: Clock = Date.now): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
    const nowSec = Math.floor(now() / 1000);
    const windowStart = Math.floor(nowSec / windowSec) * windowSec;
    const bucket = `ip:${ip}:${route}`;
    const row = await c.env.DB.prepare('SELECT count FROM rate_events WHERE bucket = ? AND window_start = ?')
      .bind(bucket, windowStart)
      .first<{ count: number }>();
    if ((row?.count ?? 0) >= limit) {
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down.' } },
        429,
        { 'Retry-After': String(Math.max(1, windowStart + windowSec - nowSec)) },
      );
    }
    await c.env.DB.prepare(
      `INSERT INTO rate_events (bucket, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1`,
    )
      .bind(bucket, windowStart)
      .run();
    await next();
  };
}
