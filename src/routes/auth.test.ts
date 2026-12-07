import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { D1Database } from '@cloudflare/workers-types';
import authRoute from './auth.js';
import type { AppEnv } from '../middleware/auth.js';
import { makeTestDb } from '../test/d1.js';
import { signSession } from '../services/session.js';
import { GoogleAuthError, type GoogleClaims } from '../services/google.js';

const SECRET = 'test-secret-value-at-least-32-bytes-long!!';
const CLIENT_ID = 'client.apps.googleusercontent.com';

function makeApp(db: D1Database, verifyStub?: (t: string, c: string) => Promise<GoogleClaims>) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    if (verifyStub) c.set('verifyGoogle', verifyStub);
    await next();
  });
  app.route('/api/auth', authRoute);
  const env = { DB: db, SESSION_SECRET: SECRET, GOOGLE_CLIENT_ID: CLIENT_ID };
  return { app, env };
}

const post = (app: Hono, env: object, body: object, headers: object = {}) =>
  app.request('/api/auth/google', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } }, env);

describe('auth routes', () => {
  it('POST /google with a valid token returns token + user', async () => {
    const db = makeTestDb() as unknown as D1Database;
    const { app, env } = makeApp(db, async () => ({ sub: 'g-1', email: 'a@x.com', name: 'Ann', picture: 'p' }));
    const res = await post(app, env, { id_token: 'anything' });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { token: string; user: { email: string } };
    expect(json.token.split('.')).toHaveLength(3);
    expect(json.user.email).toBe('a@x.com');
  });

  it('invalid token → 401 and no user created', async () => {
    const db = makeTestDb() as unknown as D1Database;
    const { app, env } = makeApp(db, async () => {
      throw new GoogleAuthError('bad');
    });
    const res = await post(app, env, { id_token: 'anything' });
    expect(res.status).toBe(401);
    const { results } = await db.prepare('SELECT count(*) AS n FROM users').all<{ n: number }>();
    expect(results[0]?.n).toBe(0);
  });

  it('GET /me without Authorization → 401', async () => {
    const db = makeTestDb() as unknown as D1Database;
    const { app, env } = makeApp(db);
    const res = await app.request('/api/auth/me', {}, env);
    expect(res.status).toBe(401);
  });

  it('GET /me with a signed session returns the user', async () => {
    const db = makeTestDb() as unknown as D1Database;
    const { app, env } = makeApp(db);
    const now = Math.floor(Date.now() / 1000);
    const token = await signSession(
      { sub: 'user-1', email: 'z@x.com', name: 'Zed', picture: null, iat: now, exp: now + 3600 },
      SECRET,
    );
    const res = await app.request('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } }, env);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { user: { email: string } };
    expect(json.user.email).toBe('z@x.com');
  });
});
