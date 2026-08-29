import type { Context } from 'hono';
import type { ApiError } from '../types/index.js';
import { GrokError } from '../services/grok.js';
import { log } from '../utils/logger.js';

export function errorResponse(c: Context, code: string, message: string, status = 400): Response {
  const body: ApiError = { error: { code, message } };
  return c.json(body, status as 400 | 401 | 403 | 404 | 429 | 500 | 503);
}

export function handleError(c: Context, err: unknown, requestId?: string): Response {
  if (err instanceof GrokError) {
    log({ level: 'error', message: 'Grok API error', request_id: requestId, status: err.status });

    if (err.isAuthError()) {
      return errorResponse(c, 'GROK_AUTH_ERROR', 'AI service authentication failed.', 503);
    }
    if (err.isRateLimited()) {
      return errorResponse(c, 'RATE_LIMITED', 'Too many requests. Please try again shortly.', 429);
    }
    if (err.isClientError()) {
      return errorResponse(c, 'INVALID_REQUEST', 'Invalid request to AI service.', 400);
    }
    return errorResponse(c, 'AI_ERROR', 'AI service temporarily unavailable.', 503);
  }

  if (err instanceof Error) {
    log({ level: 'error', message: err.message, request_id: requestId, stack: err.stack?.slice(0, 500) });
  }

  return errorResponse(c, 'INTERNAL_ERROR', 'An unexpected error occurred.', 500);
}
