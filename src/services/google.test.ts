import { describe, it, expect, beforeAll } from 'vitest';
import { verifyGoogleIdToken, GoogleAuthError, type Jwks } from './google.js';

const CLIENT_ID = '1043988642526-test.apps.googleusercontent.com';
const KID = 'test-key-1';
const enc = new TextEncoder();

let keyPair: CryptoKeyPair;
let jwks: Jwks;

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlStr(s: string): string {
  return b64url(enc.encode(s));
}

async function makeToken(opts: {
  kid?: string;
  aud?: string;
  iss?: string;
  exp?: number;
  sub?: string;
  email?: string;
  key?: CryptoKey;
}): Promise<string> {
  const header = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: opts.kid ?? KID }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64urlStr(
    JSON.stringify({
      iss: opts.iss ?? 'https://accounts.google.com',
      aud: opts.aud ?? CLIENT_ID,
      sub: opts.sub ?? 'google-sub-1',
      email: opts.email ?? 'u@example.com',
      name: 'Grace',
      picture: 'https://pic',
      exp: opts.exp ?? now + 3600,
      iat: now,
    }),
  );
  const data = `${header}.${payload}`;
  const sig = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    opts.key ?? keyPair.privateKey,
    enc.encode(data),
  );
  return `${data}.${b64url(new Uint8Array(sig))}`;
}

beforeAll(async () => {
  keyPair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  jwks = { keys: [{ ...jwk, kid: KID, alg: 'RS256', use: 'sig' } as Jwks['keys'][number]] };
});

const fetcher = () => Promise.resolve(jwks);

describe('verifyGoogleIdToken', () => {
  it('returns sub/email for a valid token', async () => {
    const token = await makeToken({});
    const claims = await verifyGoogleIdToken(token, CLIENT_ID, fetcher);
    expect(claims.sub).toBe('google-sub-1');
    expect(claims.email).toBe('u@example.com');
  });

  it('rejects a wrong audience', async () => {
    const token = await makeToken({ aud: 'someone-else.apps.googleusercontent.com' });
    await expect(verifyGoogleIdToken(token, CLIENT_ID, fetcher)).rejects.toBeInstanceOf(GoogleAuthError);
  });

  it('rejects an expired token', async () => {
    const token = await makeToken({ exp: Math.floor(Date.now() / 1000) - 10 });
    await expect(verifyGoogleIdToken(token, CLIENT_ID, fetcher)).rejects.toBeInstanceOf(GoogleAuthError);
  });

  it('rejects a bad signature (different key)', async () => {
    const other = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const token = await makeToken({ key: other.privateKey });
    await expect(verifyGoogleIdToken(token, CLIENT_ID, fetcher)).rejects.toBeInstanceOf(GoogleAuthError);
  });

  it('rejects an unknown kid with GoogleAuthError', async () => {
    const token = await makeToken({ kid: 'nope' });
    await expect(verifyGoogleIdToken(token, CLIENT_ID, fetcher)).rejects.toBeInstanceOf(GoogleAuthError);
  });
});
