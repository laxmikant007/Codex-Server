import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth.js';
import { GrokService } from '../services/grok.js';
import { buildConversationContext, buildMessageArray } from '../services/context.js';
import { generateTitle } from '../services/title.js';
import { createConversation, updateConversation, touchConversation, getConversationById } from '../db/repositories/conversations.js';
import { createMessage, updateMessageStatus } from '../db/repositories/messages.js';
import { ChatRequestSchema, validateRequest, validateModel } from '../middleware/validation.js';
import { handleError, errorResponse } from '../middleware/error.js';
import { generateRequestId } from '../utils/id.js';
import { log } from '../utils/logger.js';

const chat = new Hono<AppEnv>();

chat.post('/', async (c) => {
  const requestId = generateRequestId();
  const start = Date.now();

  try {
    const body = await c.req.json().catch(() => null);
    if (!body) return errorResponse(c, 'INVALID_BODY', 'Request body must be valid JSON', 400);

    const validation = validateRequest(c, ChatRequestSchema, body);
    if (!validation.success) return validation.response;

    const { conversation_id, message, model: requestedModel, stream = true } = validation.data;
    const model = validateModel(requestedModel);

    // Resolve or create conversation
    let conversationId = conversation_id;
    let isNewConversation = false;

    const uid = c.get('user').sub;
    if (!conversationId) {
      const conv = await createConversation(c.env.DB, { model }, uid);
      conversationId = conv.id;
      isNewConversation = true;
    } else {
      const owned = await getConversationById(c.env.DB, conversationId, uid);
      if (!owned) return errorResponse(c, 'NOT_FOUND', 'Conversation not found', 404);
    }

    // Persist user message
    const userMsg = await createMessage(c.env.DB, {
      conversation_id: conversationId,
      role: 'user',
      content: message,
    });

    // Auto-generate title for new conversations
    if (isNewConversation) {
      const title = generateTitle(message);
      await updateConversation(c.env.DB, conversationId, { title });
    }

    // Build context
    const context = await buildConversationContext(c.env.DB, conversationId);
    const messages = buildMessageArray(context, message);

    log({
      level: 'info',
      message: 'chat request',
      request_id: requestId,
      conversation_id: conversationId,
      model,
      message_count: messages.length,
    });

    const grok = new GrokService(c.env.GROK_KEY);

    if (stream) {
      // Create placeholder assistant message
      const assistantMsg = await createMessage(c.env.DB, {
        conversation_id: conversationId,
        role: 'assistant',
        content: '',
        model,
        status: 'streaming',
      });

      let fullContent = '';

      const grokStream = await grok.streamChat(messages, model);
      const reader = grokStream.getReader();

      const responseStream = new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder();

          // Send conversation metadata first
          const meta = JSON.stringify({
            type: 'meta',
            conversation_id: conversationId,
            message_id: assistantMsg.id,
            user_message_id: userMsg.id,
          });
          controller.enqueue(encoder.encode(`data: ${meta}\n\n`));

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;

              fullContent += value;
              const chunk = JSON.stringify({ type: 'chunk', content: value });
              controller.enqueue(encoder.encode(`data: ${chunk}\n\n`));
            }

            // Persist completed assistant message
            await updateMessageStatus(c.env.DB, assistantMsg.id, 'completed', {
              content: fullContent,
              metadata: { model, finish_reason: 'stop' },
            });
            await touchConversation(c.env.DB, conversationId!);

            const done_event = JSON.stringify({
              type: 'done',
              conversation_id: conversationId,
              message_id: assistantMsg.id,
            });
            controller.enqueue(encoder.encode(`data: ${done_event}\n\n`));
            controller.close();

            log({
              level: 'info',
              message: 'chat complete',
              request_id: requestId,
              conversation_id: conversationId,
              duration_ms: Date.now() - start,
              output_chars: fullContent.length,
            });
          } catch (err) {
            await updateMessageStatus(c.env.DB, assistantMsg.id, 'error');
            const errEvent = JSON.stringify({ type: 'error', message: 'Generation failed' });
            controller.enqueue(encoder.encode(`data: ${errEvent}\n\n`));
            controller.close();
            log({ level: 'error', message: 'stream error', request_id: requestId, error: String(err) });
          }
        },
        cancel() {
          reader.cancel().catch(() => {});
        },
      });

      return new Response(responseStream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'X-Request-ID': requestId,
          'X-Conversation-ID': conversationId,
        },
      });
    } else {
      // Non-streaming fallback
      const responseText = await grok.complete(messages, model);

      const assistantMsg = await createMessage(c.env.DB, {
        conversation_id: conversationId,
        role: 'assistant',
        content: responseText,
        model,
        status: 'completed',
        metadata: { model, finish_reason: 'stop' },
      });

      await touchConversation(c.env.DB, conversationId);

      return c.json({
        conversation_id: conversationId,
        message_id: assistantMsg.id,
        user_message_id: userMsg.id,
        content: responseText,
      });
    }
  } catch (err) {
    return handleError(c, err, requestId);
  }
});

// Regenerate the last assistant message
chat.post('/regenerate', async (c) => {
  const requestId = generateRequestId();

  try {
    const { conversation_id } = await c.req.json() as { conversation_id: string };
    if (!conversation_id) return errorResponse(c, 'MISSING_FIELD', 'conversation_id is required', 400);

    const { listMessages } = await import('../db/repositories/messages.js');
    const messages = await listMessages(c.env.DB, conversation_id);

    if (messages.length === 0) return errorResponse(c, 'EMPTY_CONVERSATION', 'No messages to regenerate', 400);

    // Find last user message
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
    if (!lastUserMsg) return errorResponse(c, 'NO_USER_MESSAGE', 'No user message found', 400);

    const conv = await getConversationById(c.env.DB, conversation_id, c.get('user').sub);
    if (!conv) return errorResponse(c, 'NOT_FOUND', 'Conversation not found', 404);
    const model = conv.model ?? 'grok-3-mini';

    const context = await buildConversationContext(c.env.DB, conversation_id, conv?.system_prompt);
    const grokMessages = buildMessageArray(context, lastUserMsg.content);

    const grok = new GrokService(c.env.GROK_KEY);
    const assistantMsg = await createMessage(c.env.DB, {
      conversation_id,
      role: 'assistant',
      content: '',
      model,
      status: 'streaming',
    });

    let fullContent = '';
    const grokStream = await grok.streamChat(grokMessages, model);
    const reader = grokStream.getReader();

    const responseStream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        const meta = JSON.stringify({ type: 'meta', conversation_id, message_id: assistantMsg.id });
        controller.enqueue(encoder.encode(`data: ${meta}\n\n`));

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            fullContent += value;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'chunk', content: value })}\n\n`));
          }

          await updateMessageStatus(c.env.DB, assistantMsg.id, 'completed', {
            content: fullContent,
            metadata: { model, finish_reason: 'stop' },
          });
          await touchConversation(c.env.DB, conversation_id);

          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'done', message_id: assistantMsg.id })}\n\n`));
          controller.close();
        } catch {
          await updateMessageStatus(c.env.DB, assistantMsg.id, 'error');
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'error' })}\n\n`));
          controller.close();
        }
      },
      cancel() { reader.cancel().catch(() => {}); },
    });

    return new Response(responseStream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'X-Request-ID': requestId,
      },
    });
  } catch (err) {
    return handleError(c, err, requestId);
  }
});

export default chat;
