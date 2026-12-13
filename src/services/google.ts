// Verify a Google ID token (from Google Identity Services) against Google's JWKS.
// We only need the public Client ID — the audience — to trust a token; no client secret.

export interface GoogleClaims {
  sub: string;
  email: string | null;
  name: string | null;
  picture: string | null;
  /** Google's own check that the user controls `email`. Required before linking by email. */
  email_verified?: boolean;
}

export interface Jwks {
  keys: Array<JsonWebKey & { kid: string; alg?: string; use?: string }>;
}

export class GoogleAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const enc = new TextEncoder();

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function b64urlToJson<T>(s: string): T {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s))) as T;
}

let cache: { jwks: Jwks; expires: number } | null = null;
async function defaultJwksFetcher(): Promise<Jwks> {
  const now = Date.now();
  if (cache && cache.expires > now) return cache.jwks;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new GoogleAuthError('could not fetch Google certs');
  const jwks = (await res.json()) as Jwks;
  cache = { jwks, expires: now + 60 * 60 * 1000 };
  return jwks;
}

export async function verifyGoogleIdToken(
  idToken: string,
  clientId: string,
  jwksFetcher: () => Promise<Jwks> = defaultJwksFetcher,
): Promise<GoogleClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new GoogleAuthError('malformed token');
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  let header: { kid?: string; alg?: string };
  let payload: { iss?: string; aud?: string; exp?: number; sub?: string; email?: string; name?: string; picture?: string; email_verified?: boolean | string };
  try {
    header = b64urlToJson(headerB64);
    payload = b64urlToJson(payloadB64);
  } catch {
    throw new GoogleAuthError('unreadable token');
  }

  const jwks = await jwksFetcher();
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new GoogleAuthError('unknown key id');

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const ok = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    b64urlToBytes(sigB64),
    enc.encode(`${headerB64}.${payloadB64}`),
  );
  if (!ok) throw new GoogleAuthError('signature mismatch');

  if (!payload.iss || !VALID_ISS.has(payload.iss)) throw new GoogleAuthError('bad issuer');
  if (payload.aud !== clientId) throw new GoogleAuthError('bad audience');
  if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new GoogleAuthError('token expired');
  }
  if (!payload.sub) throw new GoogleAuthError('missing subject');

  return {
    sub: payload.sub,
    email: payload.email ?? null,
    name: payload.name ?? null,
    picture: payload.picture ?? null,
    email_verified: payload.email_verified === true || payload.email_verified === 'true',
  };
}
