import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { D1Database } from '@cloudflare/workers-types';
import authRoute from './auth.js';
import type { AppEnv } from '../middleware/auth.js';
import { makeTestDb } from '../test/d1.js';
import { MAX_ATTEMPTS, MAX_SENDS_PER_HOUR, CODE_TTL_SEC } from '../services/emailCode.js';
import { upsertUserByGoogle } from '../db/repositories/users.js';

const SECRET = 'test-secret-value-at-least-32-bytes-long!!';

function setup(opts: { failSend?: boolean } = {}) {
  const db = makeTestDb() as unknown as D1Database;
  const sent: Array<{ to: string; code: string }> = [];
  const clock = { t: 1_800_000_000_000 };
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('sendCodeEmail', async (to, code) => {
      if (opts.failSend) throw new Error('smtp down');
      sent.push({ to, code });
    });
    c.set('now', () => clock.t);
    await next();
  });
  app.route('/api/auth', authRoute);
  const env = { DB: db, SESSION_SECRET: SECRET, GOOGLE_CLIENT_ID: 'x' };
  const post = (path: string, body: object) =>
    app.request(`/api/auth/email/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, env);
  return { db, sent, clock, post };
}

describe('email code sign-in', () => {
  it('sends a 6-digit code and signs in with it, creating the user', async () => {
    const { sent, post, db } = setup();
    expect((await post('start', { email: '  Dev@Example.com ' })).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('dev@example.com');
    expect(sent[0]!.code).toMatch(/^\d{6}$/);

    const res = await post('verify', { email: 'dev@example.com', code: sent[0]!.code });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { token: string; user: { email: string } };
    expect(json.token.split('.')).toHaveLength(3);
    expect(json.user.email).toBe('dev@example.com');
    const row = await db.prepare('SELECT code_hash FROM email_codes WHERE email = ?').bind('dev@example.com').first<{ code_hash: string }>();
    expect(row!.code_hash).not.toBe(sent[0]!.code); // only a hash is stored
  });

  it('a code works only once', async () => {
    const { sent, post } = setup();
    await post('start', { email: 'a@b.co' });
    expect((await post('verify', { email: 'a@b.co', code: sent[0]!.code })).status).toBe(200);
    expect((await post('verify', { email: 'a@b.co', code: sent[0]!.code })).status).toBe(401);
  });

  it('rejects a wrong code, and burns the code after too many attempts', async () => {
    const { sent, post } = setup();
    await post('start', { email: 'a@b.co' });
    const wrong = sent[0]!.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      expect((await post('verify', { email: 'a@b.co', code: wrong })).status).toBe(401);
    }
    const res = await post('verify', { email: 'a@b.co', code: sent[0]!.code });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/Too many/);
  });

  it('rejects an expired code', async () => {
    const { sent, post, clock } = setup();
    await post('start', { email: 'a@b.co' });
    clock.t += (CODE_TTL_SEC + 1) * 1000;
    const res = await post('verify', { email: 'a@b.co', code: sent[0]!.code });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/expired/);
  });

  it('a new code replaces the old one', async () => {
    const { sent, post } = setup();
    await post('start', { email: 'a@b.co' });
    await post('start', { email: 'a@b.co' });
    if (sent[0]!.code !== sent[1]!.code) {
      expect((await post('verify', { email: 'a@b.co', code: sent[0]!.code })).status).toBe(401);
    }
    expect((await post('verify', { email: 'a@b.co', code: sent[1]!.code })).status).toBe(200);
  });

  it('caps codes per address per hour, then allows again after the hour', async () => {
    const { post, clock } = setup();
    for (let i = 0; i < MAX_SENDS_PER_HOUR; i++) expect((await post('start', { email: 'a@b.co' })).status).toBe(200);
    expect((await post('start', { email: 'a@b.co' })).status).toBe(429);
    clock.t += 3601 * 1000;
    expect((await post('start', { email: 'a@b.co' })).status).toBe(200);
  });

  it('validates the email address', async () => {
    const { post, sent } = setup();
    expect((await post('start', { email: 'not-an-email' })).status).toBe(400);
    expect((await post('start', {})).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('returns 502 when the email cannot be sent', async () => {
    const { post } = setup({ failSend: true });
    expect((await post('start', { email: 'a@b.co' })).status).toBe(502);
  });

  it('signs in to the existing Google account with the same email (no duplicate)', async () => {
    const { db, sent, post } = setup();
    const g = await upsertUserByGoogle(db, { sub: 'g-1', email: 'Ann@Gmail.com', name: 'Ann', picture: null, email_verified: true });
    await post('start', { email: 'ann@gmail.com' });
    const json = (await (await post('verify', { email: 'ann@gmail.com', code: sent[0]!.code })).json()) as { user: { id: string } };
    expect(json.user.id).toBe(g.id);
    const n = await db.prepare('SELECT count(*) AS n FROM users').first<{ n: number }>();
    expect(n!.n).toBe(1);
  });

  it('Google sign-in later links to the email-code account only when Google verified the email', async () => {
    const { db, sent, post } = setup();
    await post('start', { email: 'bo@corp.com' });
    const { user } = (await (await post('verify', { email: 'bo@corp.com', code: sent[0]!.code })).json()) as { user: { id: string } };
    const linked = await upsertUserByGoogle(db, { sub: 'g-2', email: 'bo@corp.com', name: 'Bo', picture: null, email_verified: true });
    expect(linked.id).toBe(user.id);
    expect(linked.google_sub).toBe('g-2');
  });
});
