import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { D1Database } from '@cloudflare/workers-types';
import { makeTestDb } from '../test/d1.js';
import { createConversation, getConversationById, listConversations } from '../db/repositories/conversations.js';
import { upsertUserByGoogle } from '../db/repositories/users.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import conversationsRoute from './conversations.js';

const db = () => makeTestDb() as unknown as D1Database;

describe('conversation scoping + guest migration', () => {
  it('getConversationById returns null for another user', async () => {
    const d = db();
    const conv = await createConversation(d, { title: 'A' }, 'userA');
    expect(await getConversationById(d, conv.id, 'userB')).toBeNull();
    expect(await getConversationById(d, conv.id, 'userA')).not.toBeNull();
  });

  it('listConversations returns only the caller\'s conversations', async () => {
    const d = db();
    await createConversation(d, { title: 'a1' }, 'A');
    await createConversation(d, { title: 'b1' }, 'B');
    const listA = await listConversations(d, { userId: 'A' });
    expect(listA).toHaveLength(1);
    expect(listA[0]?.user_id).toBe('A');
  });

  it('reassigns guest/NULL conversations to the owner on first login', async () => {
    const d = db();
    await createConversation(d, { title: 'g' }, 'guest');
    await createConversation(d, { title: 'n' }); // null user_id
    const owner = await upsertUserByGoogle(d, {
      sub: 'owner-sub',
      email: 'laxmikantsarswat007@gmail.com',
      name: 'L',
      picture: null,
    });
    expect(await listConversations(d, { userId: owner.id })).toHaveLength(2);
  });

  it('does NOT reassign guest conversations to a non-owner', async () => {
    const d = db();
    await createConversation(d, { title: 'g' }, 'guest');
    const other = await upsertUserByGoogle(d, { sub: 's2', email: 'someone@else.com', name: 'X', picture: null });
    expect(await listConversations(d, { userId: other.id })).toHaveLength(0);
  });

  it('conversations route requires auth (401 without a token)', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', requireAuth);
    app.route('/api/conversations', conversationsRoute);
    const res = await app.request('/api/conversations', {}, { DB: db(), SESSION_SECRET: 's', GOOGLE_CLIENT_ID: 'c' });
    expect(res.status).toBe(401);
  });
});
