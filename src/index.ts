import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { Env } from './types/index.js';
import { generateRequestId } from './utils/id.js';
import { getAvailableModels } from './services/grok.js';
import authRoute from './routes/auth.js';
import chatRoute from './routes/chat.js';
import conversationsRoute from './routes/conversations.js';
import settingsRoute from './routes/settings.js';

const app = new Hono<{ Bindings: Env }>();

// Security headers
app.use('*', secureHeaders());

// CORS — allow all origins in dev, restrict in production if needed
app.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
  exposeHeaders: ['X-Request-ID', 'X-Conversation-ID'],
  maxAge: 86400,
}));

// Request ID middleware
app.use('*', async (c, next) => {
  const id = c.req.header('x-request-id') ?? generateRequestId();
  c.res.headers.set('X-Request-ID', id);
  await next();
});

// Health check
app.get('/', (c) => c.json({
  app: 'Codex',
  version: '2.0.0',
  runtime: 'cloudflare-workers',
  status: 'ok',
}));

// Models endpoint
app.get('/api/models', (c) => c.json({ models: getAvailableModels() }));

// Search endpoint (at top level for convenience)
app.get('/api/search', async (c) => {
  const { searchConversations } = await import('./db/repositories/conversations.js');
  const q = c.req.query('q')?.trim() ?? '';
  if (q.length < 2) return c.json({ results: [] });
  const results = await searchConversations(c.env.DB, q, 20);
  return c.json({ results });
});

// Routes
app.route('/api/auth', authRoute);
app.route('/api/chat', chatRoute);
app.route('/api/conversations', conversationsRoute);
app.route('/api/settings', settingsRoute);

// 404
app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }, 404));

// Global error handler
app.onError((err, c) => {
  console.error(JSON.stringify({ ts: new Date().toISOString(), message: err.message, stack: err.stack?.slice(0, 500) }));
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } }, 500);
});

export default app;
