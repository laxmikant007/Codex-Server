import type { Conversation, CreateConversationRequest, UpdateConversationRequest } from '../../types/index.js';
import { generateId } from '../../utils/id.js';

export async function createConversation(
  db: D1Database,
  data: CreateConversationRequest,
  userId?: string
): Promise<Conversation> {
  const id = generateId();
  const now = new Date().toISOString();

  await db.prepare(
    `INSERT INTO conversations (id, user_id, title, model, system_prompt, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id,
    userId ?? null,
    data.title ?? 'New Chat',
    data.model ?? 'groq/compound',
    data.system_prompt ?? null,
    now,
    now
  ).run();

  return getConversationById(db, id) as Promise<Conversation>;
}

export async function getConversationById(
  db: D1Database,
  id: string
): Promise<Conversation | null> {
  const result = await db.prepare(
    `SELECT * FROM conversations WHERE id = ?`
  ).bind(id).first<Conversation>();

  return result ?? null;
}

export async function listConversations(
  db: D1Database,
  options: { limit?: number; offset?: number; includeArchived?: boolean; userId?: string } = {}
): Promise<Conversation[]> {
  const { limit = 50, offset = 0, includeArchived = false } = options;

  const archiveFilter = includeArchived ? '' : 'AND archived_at IS NULL';
  const result = await db.prepare(
    `SELECT * FROM conversations
     WHERE 1=1 ${archiveFilter}
     ORDER BY updated_at DESC
     LIMIT ? OFFSET ?`
  ).bind(limit, offset).all<Conversation>();

  return result.results;
}

export async function updateConversation(
  db: D1Database,
  id: string,
  data: UpdateConversationRequest
): Promise<Conversation | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  if (data.title !== undefined) {
    fields.push('title = ?');
    values.push(data.title);
  }
  if (data.model !== undefined) {
    fields.push('model = ?');
    values.push(data.model);
  }
  if (data.system_prompt !== undefined) {
    fields.push('system_prompt = ?');
    values.push(data.system_prompt);
  }
  if ('archived_at' in data) {
    fields.push('archived_at = ?');
    values.push(data.archived_at ?? null);
  }

  if (fields.length === 0) return getConversationById(db, id);

  fields.push('updated_at = ?');
  values.push(new Date().toISOString());
  values.push(id);

  await db.prepare(
    `UPDATE conversations SET ${fields.join(', ')} WHERE id = ?`
  ).bind(...values).run();

  return getConversationById(db, id);
}

export async function deleteConversation(db: D1Database, id: string): Promise<void> {
  await db.prepare(`DELETE FROM conversations WHERE id = ?`).bind(id).run();
}

export async function touchConversation(db: D1Database, id: string): Promise<void> {
  await db.prepare(
    `UPDATE conversations SET updated_at = ? WHERE id = ?`
  ).bind(new Date().toISOString(), id).run();
}

export async function searchConversations(
  db: D1Database,
  query: string,
  limit = 20
): Promise<Array<{
  conversation_id: string;
  conversation_title: string;
  message_excerpt: string | null;
  created_at: string;
}>> {
  const like = `%${query}%`;

  // Search conversation titles
  const titleResults = await db.prepare(
    `SELECT id as conversation_id, title as conversation_title, NULL as message_excerpt, created_at
     FROM conversations
     WHERE title LIKE ? AND archived_at IS NULL
     ORDER BY updated_at DESC
     LIMIT ?`
  ).bind(like, limit).all<{
    conversation_id: string;
    conversation_title: string;
    message_excerpt: string | null;
    created_at: string;
  }>();

  // Search message content
  const messageResults = await db.prepare(
    `SELECT c.id as conversation_id, c.title as conversation_title,
            SUBSTR(m.content, 1, 120) as message_excerpt, m.created_at
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE m.content LIKE ? AND c.archived_at IS NULL AND m.role != 'system'
     ORDER BY m.created_at DESC
     LIMIT ?`
  ).bind(like, limit).all<{
    conversation_id: string;
    conversation_title: string;
    message_excerpt: string | null;
    created_at: string;
  }>();

  // Merge and deduplicate by conversation_id
  const seen = new Set<string>();
  const merged: Array<{
    conversation_id: string;
    conversation_title: string;
    message_excerpt: string | null;
    created_at: string;
  }> = [];

  for (const r of [...titleResults.results, ...messageResults.results]) {
    if (!seen.has(r.conversation_id)) {
      seen.add(r.conversation_id);
      merged.push(r);
    }
  }

  return merged.slice(0, limit);
}
