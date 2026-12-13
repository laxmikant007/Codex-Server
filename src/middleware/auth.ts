import type { MiddlewareHandler } from 'hono';
import { verifySession, type SessionClaims } from '../services/session.js';
import type { Env } from '../types/index.js';
import type { GoogleClaims } from '../services/google.js';

/** Hono Variables shared across authed routes. */
export type AppVars = {
  user: SessionClaims;
  verifyGoogle?: (idToken: string, clientId: string) => Promise<GoogleClaims>;
  /** Test seams for email sign-in. */
  sendCodeEmail?: (to: string, code: string) => Promise<void>;
  now?: () => number;
};

export type AppEnv = { Bindings: Env; Variables: AppVars };

/** Reject unless a valid Bearer session token is present; sets c.var.user. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    return c.json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in required.' } }, 401);
  }
  try {
    c.set('user', await verifySession(token, c.env.SESSION_SECRET));
  } catch {
    return c.json({ error: { code: 'UNAUTHENTICATED', message: 'Session invalid or expired.' } }, 401);
  }
  await next();
};
