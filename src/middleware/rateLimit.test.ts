import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth.js';
import type { D1Database } from '@cloudflare/workers-types';
import { makeTestDb } from '../test/d1.js';
import { perUserDaily, perIpBurst } from './rateLimit.js';

const FIXED = Date.UTC(2026, 11, 8, 12, 0, 0); // fixed clock (same UTC day)

function userApp(db: D1Database, limit: number, clock = () => FIXED) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('user', { sub: c.req.header('x-user') ?? 'u1', email: null, name: null, picture: null, iat: 0, exp: 0 });
    await next();
  });
  app.use('*', perUserDaily(limit, clock));
  app.get('/', (c) => c.text('ok', Number(c.req.header('x-status') ?? '200') as 200));
  const env = { DB: db, SESSION_SECRET: 's', GOOGLE_CLIENT_ID: 'c' };
  return (user = 'u1', status?: string) =>
    app.request('/', { headers: { 'x-user': user, ...(status ? { 'x-status': status } : {}) } }, env);
}

function ipApp(db: D1Database, limit: number, windowSec: number, clockRef: { t: number }) {
  const app = new Hono<AppEnv>();
  app.use('*', perIpBurst('test', limit, windowSec, () => clockRef.t));
  app.get('/', (c) => c.text('ok'));
  const env = { DB: db, SESSION_SECRET: 's', GOOGLE_CLIENT_ID: 'c' };
  return (ip = '1.2.3.4') => app.request('/', { headers: { 'CF-Connecting-IP': ip } }, env);
}

describe('perUserDaily', () => {
  it('allows up to the limit then 429 on limit+1', async () => {
    const req = userApp(makeTestDb() as unknown as D1Database, 3);
    for (let i = 0; i < 3; i++) expect((await req()).status).toBe(200);
    const over = await req();
    expect(over.status).toBe(429);
  });

  it('429 carries a Retry-After header', async () => {
    const req = userApp(makeTestDb() as unknown as D1Database, 1);
    await req();
    const over = await req();
    expect(over.status).toBe(429);
    expect(Number(over.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('separate users have separate counters', async () => {
    const req = userApp(makeTestDb() as unknown as D1Database, 2);
    await req('A');
    await req('A');
    expect((await req('A')).status).toBe(429);
    expect((await req('B')).status).toBe(200);
  });

  it('does not count failed (4xx/5xx) responses against the cap', async () => {
    const req = userApp(makeTestDb() as unknown as D1Database, 2);
    for (let i = 0; i < 5; i++) expect((await req('u1', '500')).status).toBe(500);
    // quota untouched by the failures: 2 successes allowed, 3rd blocked
    expect((await req('u1')).status).toBe(200);
    expect((await req('u1')).status).toBe(200);
    expect((await req('u1')).status).toBe(429);
  });
});

describe('perIpBurst', () => {
  it('resets after the window elapses', async () => {
    const clock = { t: 1_000_000 };
    const req = ipApp(makeTestDb() as unknown as D1Database, 2, 60, clock);
    expect((await req()).status).toBe(200);
    expect((await req()).status).toBe(200);
    expect((await req()).status).toBe(429);
    clock.t += 61_000; // advance past the window
    expect((await req()).status).toBe(200);
  });

  it('increments atomically (counts the rejected request — no read-then-write race window)', async () => {
    const clock = { t: 1_000_000 };
    const d = makeTestDb() as unknown as D1Database;
    const req = ipApp(d, 2, 60, clock);
    await req();
    await req();
    await req(); // 3rd rejected
    const windowStart = Math.floor(Math.floor(clock.t / 1000) / 60) * 60;
    const row = await d
      .prepare('SELECT count FROM rate_events WHERE bucket = ? AND window_start = ?')
      .bind('ip:1.2.3.4:test', windowStart)
      .first<{ count: number }>();
    expect(row?.count).toBe(3);
  });
});
