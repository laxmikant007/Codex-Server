import { Hono } from 'hono';
import {
  createConversation,
  getConversationById,
  listConversations,
  updateConversation,
  deleteConversation,
  searchConversations,
} from '../db/repositories/conversations.js';
import { listMessages } from '../db/repositories/messages.js';
import { CreateConversationSchema, UpdateConversationSchema, validateRequest } from '../middleware/validation.js';
import { errorResponse, handleError } from '../middleware/error.js';
import type { AppEnv } from '../middleware/auth.js';

const conversations = new Hono<AppEnv>();

// List conversations (only the caller's)
conversations.get('/', async (c) => {
  try {
    const uid = c.get('user').sub;
    const limit = Math.min(Number(c.req.query('limit') ?? '50'), 100);
    const offset = Number(c.req.query('offset') ?? '0');
    const includeArchived = c.req.query('archived') === 'true';

    const list = await listConversations(c.env.DB, { limit, offset, includeArchived, userId: uid });
    return c.json({ conversations: list, limit, offset });
  } catch (err) {
    return handleError(c, err);
  }
});

// Create conversation
conversations.post('/', async (c) => {
  try {
    const uid = c.get('user').sub;
    const body = await c.req.json().catch(() => ({}));
    const validation = validateRequest(c, CreateConversationSchema, body);
    if (!validation.success) return validation.response;

    const conv = await createConversation(c.env.DB, validation.data, uid);
    return c.json({ conversation: conv }, 201);
  } catch (err) {
    return handleError(c, err);
  }
});

// Get single conversation
conversations.get('/:id', async (c) => {
  try {
    const conv = await getConversationById(c.env.DB, c.req.param('id'), c.get('user').sub);
    if (!conv) return errorResponse(c, 'NOT_FOUND', 'Conversation not found', 404);
    return c.json({ conversation: conv });
  } catch (err) {
    return handleError(c, err);
  }
});

// Update conversation (rename, archive, etc.)
conversations.patch('/:id', async (c) => {
  try {
    const existing = await getConversationById(c.env.DB, c.req.param('id'), c.get('user').sub);
    if (!existing) return errorResponse(c, 'NOT_FOUND', 'Conversation not found', 404);

    const body = await c.req.json().catch(() => ({}));
    const validation = validateRequest(c, UpdateConversationSchema, body);
    if (!validation.success) return validation.response;

    const updated = await updateConversation(c.env.DB, c.req.param('id'), validation.data);
    return c.json({ conversation: updated });
  } catch (err) {
    return handleError(c, err);
  }
});

// Delete conversation
conversations.delete('/:id', async (c) => {
  try {
    const existing = await getConversationById(c.env.DB, c.req.param('id'), c.get('user').sub);
    if (!existing) return errorResponse(c, 'NOT_FOUND', 'Conversation not found', 404);

    await deleteConversation(c.env.DB, c.req.param('id'));
    return c.json({ success: true });
  } catch (err) {
    return handleError(c, err);
  }
});

// Get messages for a conversation (owner only)
conversations.get('/:id/messages', async (c) => {
  try {
    const conv = await getConversationById(c.env.DB, c.req.param('id'), c.get('user').sub);
    if (!conv) return errorResponse(c, 'NOT_FOUND', 'Conversation not found', 404);

    const limit = Math.min(Number(c.req.query('limit') ?? '100'), 200);
    const before = c.req.query('before');

    const messages = await listMessages(c.env.DB, c.req.param('id'), { limit, before });
    return c.json({ messages, conversation: conv });
  } catch (err) {
    return handleError(c, err);
  }
});

// Search conversations (only the caller's)
conversations.get('/search/q', async (c) => {
  try {
    const q = c.req.query('q')?.trim();
    if (!q || q.length < 2) return c.json({ results: [] });

    const limit = Math.min(Number(c.req.query('limit') ?? '20'), 50);
    const results = await searchConversations(c.env.DB, q, limit, c.get('user').sub);
    return c.json({ results });
  } catch (err) {
    return handleError(c, err);
  }
});

export default conversations;
