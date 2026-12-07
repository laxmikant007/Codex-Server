import { Hono } from 'hono';
import { verifyGoogleIdToken } from '../services/google.js';
import { upsertUserByGoogle } from '../db/repositories/users.js';
import { signSession } from '../services/session.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';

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
  const now = Math.floor(Date.now() / 1000);
  const token = await signSession(
    { sub: user.id, email: user.email, name: user.name, picture: user.avatar_url, iat: now, exp: now + SESSION_TTL_SEC },
    c.env.SESSION_SECRET,
  );
  return c.json({ token, user });
});

// Echo the signed-in user from the session.
auth.get('/me', requireAuth, (c) => {
  const u = c.get('user');
  return c.json({ user: { id: u.sub, email: u.email, name: u.name, avatar_url: u.picture } });
});

export default auth;
