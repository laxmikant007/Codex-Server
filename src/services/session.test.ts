import { describe, it, expect } from 'vitest';
import { signSession, verifySession, SessionError, type SessionClaims } from './session.js';

const SECRET = 'test-secret-value-at-least-32-bytes-long!!';
const now = Math.floor(Date.now() / 1000);

function claims(overrides: Partial<SessionClaims> = {}): SessionClaims {
  return {
    sub: 'user-123',
    email: 'a@example.com',
    name: 'Ada',
    picture: null,
    iat: now,
    exp: now + 3600,
    ...overrides,
  };
}

describe('session jwt', () => {
  it('round-trips claims', async () => {
    const token = await signSession(claims(), SECRET);
    const out = await verifySession(token, SECRET);
    expect(out.sub).toBe('user-123');
    expect(out.email).toBe('a@example.com');
  });

  it('rejects a tampered token', async () => {
    const token = await signSession(claims(), SECRET);
    const tampered = token.slice(0, -2) + (token.endsWith('A') ? 'B' : 'A');
    await expect(verifySession(tampered, SECRET)).rejects.toBeInstanceOf(SessionError);
  });

  it('rejects an expired token', async () => {
    const token = await signSession(claims({ exp: now - 10 }), SECRET);
    await expect(verifySession(token, SECRET)).rejects.toBeInstanceOf(SessionError);
  });

  it('fails closed on a missing/short secret (no forgery via empty key)', async () => {
    await expect(signSession(claims(), '')).rejects.toBeInstanceOf(SessionError);
    await expect(signSession(claims(), 'tooshort')).rejects.toBeInstanceOf(SessionError);
    const token = await signSession(claims(), SECRET);
    await expect(verifySession(token, '')).rejects.toBeInstanceOf(SessionError);
  });
});
