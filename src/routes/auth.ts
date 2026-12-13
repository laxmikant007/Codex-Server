import { Hono } from 'hono';
import { verifyGoogleIdToken } from '../services/google.js';
import { upsertUserByEmail, upsertUserByGoogle } from '../db/repositories/users.js';
import { signSession } from '../services/session.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { issueCode, normalizeEmail, verifyCode } from '../services/emailCode.js';
import { resendMailer } from '../services/mailer.js';
import type { User } from '../types/index.js';

const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 days

const auth = new Hono<AppEnv>();

// Exchange a Google ID token for a Codex session. Seamlessly creates the user.
auth.post('/google', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { id_token?: string } | null;
  const idToken = body?.id_token;
  if (!idToken) {
    return c.json({ error: { code: 'INVALID_REQUEST', message: 'id_token required.' } }, 400);
  }
  const verify = c.get('verifyGoogle') ?? verifyGoogleIdToken;
  let claims;
  try {
    claims = await verify(idToken, c.env.GOOGLE_CLIENT_ID);
  } catch {
    return c.json({ error: { code: 'UNAUTHENTICATED', message: 'Google sign-in failed.' } }, 401);
  }

  const user = await upsertUserByGoogle(c.env.DB, claims);
  return c.json({ token: await sessionFor(user, c.env.SESSION_SECRET), user });
});

// Email sign-in, step 1: send a 6-digit code. Always answers the same way for any
// valid address, so it can't be used to discover who has an account.
auth.post('/email/start', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { email?: unknown } | null;
  const email = normalizeEmail(body?.email);
  if (!email) {
    return c.json({ error: { code: 'INVALID_REQUEST', message: 'Enter a valid email address.' } }, 400);
  }
  const issued = await issueCode(c.env.DB, email, c.env.SESSION_SECRET, nowSec(c));
  if (!issued.ok) {
    return c.json(
      { error: { code: 'RATE_LIMITED', message: 'Too many codes requested. Try again later.' } },
      429,
      { 'Retry-After': String(issued.retryAfter) },
    );
  }
  // Local dev without a Resend key: print the code instead of emailing it.
  const devLog = !c.env.RESEND_API_KEY && c.env.APP_ENV === 'development'
    ? async (to: string, code: string) => console.log(`[dev] sign-in code for ${to}: ${code}`)
    : undefined;
  const send = c.get('sendCodeEmail') ?? devLog ?? resendMailer(c.env.RESEND_API_KEY, c.env.EMAIL_FROM);
  try {
    await send(email, issued.code);
  } catch (e) {
    console.error('sign-in email failed', e);
    return c.json({ error: { code: 'EMAIL_FAILED', message: "We couldn't send the email. Please try again." } }, 502);
  }
  return c.json({ ok: true });
});

// Email sign-in, step 2: exchange the code for a session. Creates the user if new.
auth.post('/email/verify', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { email?: unknown; code?: unknown } | null;
  const email = normalizeEmail(body?.email);
  const code = typeof body?.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!email || !code) {
    return c.json({ error: { code: 'INVALID_REQUEST', message: 'Email and code are required.' } }, 400);
  }
  const result = await verifyCode(c.env.DB, email, code, c.env.SESSION_SECRET, nowSec(c));
  if (!result.ok) {
    const message =
      result.reason === 'expired'
        ? 'That code has expired. Request a new one.'
        : result.reason === 'too_many_attempts'
          ? 'Too many wrong attempts. Request a new code.'
          : "That code isn't right. Check the email and try again.";
    return c.json({ error: { code: 'INVALID_CODE', message } }, 401);
  }
  const user = await upsertUserByEmail(c.env.DB, email);
  return c.json({ token: await sessionFor(user, c.env.SESSION_SECRET), user });
});

// Echo the signed-in user from the session.
auth.get('/me', requireAuth, (c) => {
  const u = c.get('user');
  return c.json({ user: { id: u.sub, email: u.email, name: u.name, avatar_url: u.picture } });
});

function nowSec(c: { get: (k: 'now') => (() => number) | undefined }): number {
  return Math.floor((c.get('now') ?? Date.now)() / 1000);
}

async function sessionFor(user: User, secret: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return signSession(
    { sub: user.id, email: user.email, name: user.name, picture: user.avatar_url, iat: now, exp: now + SESSION_TTL_SEC },
    secret,
  );
}

export default auth;
