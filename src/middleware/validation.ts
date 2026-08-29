import { z } from 'zod';
import type { Context } from 'hono';
import { errorResponse } from './error.js';

export const ChatRequestSchema = z.object({
  conversation_id: z.string().uuid().optional(),
  message: z.string().min(1).max(32000),
  model: z.string().optional(),
  stream: z.boolean().optional().default(true),
});

export const CreateConversationSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  model: z.string().optional(),
  system_prompt: z.string().max(8000).optional(),
});

export const UpdateConversationSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  model: z.string().optional(),
  system_prompt: z.string().max(8000).nullable().optional(),
  archived_at: z.string().nullable().optional(),
});

export const UpdatePreferencesSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']).optional(),
  default_model: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  stream_responses: z.boolean().optional(),
});

export function validateRequest<T>(
  c: Context,
  schema: z.ZodSchema<T>,
  data: unknown
): { success: true; data: T } | { success: false; response: Response } {
  const result = schema.safeParse(data);
  if (!result.success) {
    const message = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ');
    return { success: false, response: errorResponse(c, 'VALIDATION_ERROR', message, 400) };
  }
  return { success: true, data: result.data };
}

export const ALLOWED_MODELS = new Set([
  'groq/compound',
  'groq/compound-mini',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
]);

export function validateModel(model: string | undefined, fallback = 'groq/compound'): string {
  if (!model || !ALLOWED_MODELS.has(model)) return fallback;
  return model;
}
