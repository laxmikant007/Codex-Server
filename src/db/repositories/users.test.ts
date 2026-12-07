import { describe, it, expect } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { makeTestDb } from '../../test/d1.js';
import { upsertUserByGoogle } from './users.js';

const db = () => makeTestDb() as unknown as D1Database;

describe('upsertUserByGoogle', () => {
  it('creates a user on first login', async () => {
    const d = db();
    const user = await upsertUserByGoogle(d, { sub: 'g-1', email: 'a@x.com', name: 'Ann', picture: 'p' });
    expect(user.id).toBeTruthy();
    expect(user.google_sub).toBe('g-1');
    expect(user.email).toBe('a@x.com');
    const { results } = await d.prepare('SELECT count(*) AS n FROM users').all<{ n: number }>();
    expect(results[0]?.n).toBe(1);
  });

  it('second login with same sub updates, does not duplicate', async () => {
    const d = db();
    const first = await upsertUserByGoogle(d, { sub: 'g-1', email: 'a@x.com', name: 'Ann', picture: 'p' });
    const second = await upsertUserByGoogle(d, { sub: 'g-1', email: 'a@x.com', name: 'Ann Renamed', picture: 'p2' });
    expect(second.id).toBe(first.id);
    expect(second.name).toBe('Ann Renamed');
    const { results } = await d.prepare('SELECT count(*) AS n FROM users').all<{ n: number }>();
    expect(results[0]?.n).toBe(1);
  });
});
