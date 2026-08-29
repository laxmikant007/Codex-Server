import type { ConversationContext, GrokMessage } from '../types/index.js';
import { getRecentMessages, getMessageCount } from '../db/repositories/messages.js';

const MAX_CONTEXT_MESSAGES = 20;
const SUMMARY_TRIGGER = 30; // summarize when conversation has more messages than this

export async function buildConversationContext(
  db: D1Database,
  conversationId: string,
  systemPrompt?: string | null
): Promise<ConversationContext> {
  const totalCount = await getMessageCount(db, conversationId);

  const systemMessages: GrokMessage[] = [];
  if (systemPrompt) {
    systemMessages.push({ role: 'system', content: systemPrompt });
  }

  // Fetch recent messages within context window
  const recentMessages = await getRecentMessages(db, conversationId, MAX_CONTEXT_MESSAGES);

  // Check if we have a stored summary for long conversations
  let summary: string | null = null;
  if (totalCount > SUMMARY_TRIGGER) {
    const row = await db.prepare(
      `SELECT summary FROM conversation_summaries WHERE conversation_id = ?`
    ).bind(conversationId).first<{ summary: string }>();
    summary = row?.summary ?? null;
  }

  const contextMessages: GrokMessage[] = recentMessages
    .filter(m => m.role !== 'tool')
    .map(m => ({
      role: m.role as 'user' | 'assistant' | 'system',
      content: m.content,
    }));

  // Inject summary as system context if we have one
  if (summary) {
    systemMessages.push({
      role: 'system',
      content: `Previous conversation summary:\n${summary}`,
    });
  }

  return {
    systemMessages,
    summary,
    recentMessages: contextMessages,
  };
}

export function buildMessageArray(context: ConversationContext, userMessage: string): GrokMessage[] {
  return [
    ...context.systemMessages,
    ...context.recentMessages,
    { role: 'user', content: userMessage },
  ];
}

export async function maybeStoreSummary(
  db: D1Database,
  conversationId: string,
  summary: string,
  messageCount: number
): Promise<void> {
  const existing = await db.prepare(
    `SELECT id FROM conversation_summaries WHERE conversation_id = ?`
  ).bind(conversationId).first<{ id: string }>();

  const now = new Date().toISOString();

  if (existing) {
    await db.prepare(
      `UPDATE conversation_summaries
       SET summary = ?, message_count = ?, last_summarized_at = ?
       WHERE conversation_id = ?`
    ).bind(summary, messageCount, now, conversationId).run();
  } else {
    const { generateId } = await import('../utils/id.js');
    await db.prepare(
      `INSERT INTO conversation_summaries (id, conversation_id, summary, message_count, last_summarized_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(generateId(), conversationId, summary, messageCount, now).run();
  }
}
