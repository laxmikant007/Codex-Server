// Stateless session tokens: a minimal HS256 JWT signed/verified with Web Crypto
// (available in Workers and Node 18+). Payload is SessionClaims; the caller sets iat/exp.

export interface SessionClaims {
  sub: string;
  email: string | null;
  name: string | null;
  picture: string | null;
  iat: number;
  exp: number;
}

export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionError';
  }
}

const enc = new TextEncoder();

function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlEncodeStr(s: string): string {
  return b64urlEncode(enc.encode(s));
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function b64urlDecodeToStr(s: string): string {
  return new TextDecoder().decode(b64urlToBytes(s));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  // Fail closed: a missing/short secret must never key the HMAC, or tokens become forgeable.
  if (!secret || secret.length < 32) {
    throw new SessionError('session secret not configured');
  }
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signSession(payload: SessionClaims, secret: string): Promise<string> {
  const header = b64urlEncodeStr(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64urlEncodeStr(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(data));
  return `${data}.${b64urlEncode(new Uint8Array(sig))}`;
}

export async function verifySession(token: string, secret: string): Promise<SessionClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new SessionError('malformed token');
  const [header, body, sig] = parts as [string, string, string];
  const data = `${header}.${body}`;
  let sigBytes: Uint8Array;
  try {
    sigBytes = b64urlToBytes(sig);
  } catch {
    throw new SessionError('bad signature encoding');
  }
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes, enc.encode(data));
  if (!ok) throw new SessionError('signature mismatch');
  let claims: SessionClaims;
  try {
    claims = JSON.parse(b64urlDecodeToStr(body)) as SessionClaims;
  } catch {
    throw new SessionError('bad payload');
  }
  if (typeof claims.exp !== 'number' || claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new SessionError('token expired');
  }
  return claims;
}
