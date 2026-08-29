import type { Message, MessageRole, MessageStatus, MessageMetadata } from '../../types/index.js';
import { generateId } from '../../utils/id.js';

export async function createMessage(
  db: D1Database,
  data: {
    conversation_id: string;
    role: MessageRole;
    content: string;
    model?: string;
    status?: MessageStatus;
    metadata?: MessageMetadata;
  }
): Promise<Message> {
  const id = generateId();
  const now = new Date().toISOString();

  await db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, model, status, metadata, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id,
    data.conversation_id,
    data.role,
    data.content,
    data.model ?? null,
    data.status ?? 'completed',
    data.metadata ? JSON.stringify(data.metadata) : null,
    now,
    now
  ).run();

  const msg = await getMessageById(db, id);
  if (!msg) throw new Error(`Failed to create message`);
  return msg;
}

export async function getMessageById(db: D1Database, id: string): Promise<Message | null> {
  const row = await db.prepare(
    `SELECT * FROM messages WHERE id = ?`
  ).bind(id).first<Record<string, unknown>>();

  if (!row) return null;
  return deserializeMessage(row);
}

export async function listMessages(
  db: D1Database,
  conversationId: string,
  options: { limit?: number; before?: string } = {}
): Promise<Message[]> {
  const { limit = 100, before } = options;

  let query: string;
  let params: unknown[];

  if (before) {
    query = `SELECT * FROM messages WHERE conversation_id = ? AND created_at < ?
             ORDER BY created_at DESC LIMIT ?`;
    params = [conversationId, before, limit];
  } else {
    query = `SELECT * FROM messages WHERE conversation_id = ?
             ORDER BY created_at ASC LIMIT ?`;
    params = [conversationId, limit];
  }

  const result = await db.prepare(query).bind(...params).all<Record<string, unknown>>();
  const messages = result.results.map(deserializeMessage);

  // If paginating backward, reverse to maintain chronological order
  if (before) messages.reverse();

  return messages;
}

export async function updateMessageStatus(
  db: D1Database,
  id: string,
  status: MessageStatus,
  extras?: { content?: string; metadata?: MessageMetadata }
): Promise<void> {
  const fields = ['status = ?', 'updated_at = ?'];
  const values: unknown[] = [status, new Date().toISOString()];

  if (extras?.content !== undefined) {
    fields.unshift('content = ?');
    values.unshift(extras.content);
  }
  if (extras?.metadata !== undefined) {
    fields.push('metadata = ?');
    values.push(JSON.stringify(extras.metadata));
  }

  values.push(id);
  await db.prepare(
    `UPDATE messages SET ${fields.join(', ')} WHERE id = ?`
  ).bind(...values).run();
}

export async function getMessageCount(db: D1Database, conversationId: string): Promise<number> {
  const result = await db.prepare(
    `SELECT COUNT(*) as count FROM messages WHERE conversation_id = ?`
  ).bind(conversationId).first<{ count: number }>();
  return result?.count ?? 0;
}

export async function getRecentMessages(
  db: D1Database,
  conversationId: string,
  limit: number
): Promise<Message[]> {
  const result = await db.prepare(
    `SELECT * FROM (
       SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?
     ) ORDER BY created_at ASC`
  ).bind(conversationId, limit).all<Record<string, unknown>>();

  return result.results.map(deserializeMessage);
}

function deserializeMessage(row: Record<string, unknown>): Message {
  return {
    id: row['id'] as string,
    conversation_id: row['conversation_id'] as string,
    role: row['role'] as MessageRole,
    content: row['content'] as string,
    model: (row['model'] as string | null) ?? null,
    status: (row['status'] as MessageStatus) ?? 'completed',
    metadata: row['metadata'] ? JSON.parse(row['metadata'] as string) as MessageMetadata : null,
    created_at: row['created_at'] as string,
    updated_at: row['updated_at'] as string,
  };
}
