import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { accessAuthenticator } from '../src/adapters/access-jwt.ts';

const TEAM = 'merodream.cloudflareaccess.com';
const AUD = 'app-aud-tag';
let privateKey: CryptoKey;
let otherKey: CryptoKey;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' };
  jwks = createLocalJWKSet({ keys: [jwk] });
});

function token(opts: { iss?: string; aud?: string; exp?: string | number; email?: string | null; key?: CryptoKey } = {}) {
  const claims = opts.email === null ? {} : { email: opts.email ?? 'staff@merodream.com' };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(opts.iss ?? `https://${TEAM}`)
    .setAudience(opts.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '5m')
    .sign(opts.key ?? privateKey);
}

const req = (jwt?: string, extra: Record<string, string> = {}) =>
  new Request('https://crm.merodream.com/', { headers: { ...(jwt ? { 'cf-access-jwt-assertion': jwt } : {}), ...extra } });

describe('Cloudflare Access JWT', () => {
  const auth = () => accessAuthenticator({ teamDomain: TEAM, aud: AUD, jwks });

  it('accepts a valid token and returns the email', async () => {
    expect(await auth().verify(req(await token()))).toEqual({ email: 'staff@merodream.com' });
  });

  it('lower-cases the email', async () => {
    expect(await auth().verify(req(await token({ email: 'Staff@MeroDream.com' })))).toEqual({ email: 'staff@merodream.com' });
  });

  it.each([
    ['missing token', async () => undefined],
    ['expired', () => token({ exp: Math.floor(Date.now() / 1000) - 60 })],
    ['wrong audience', () => token({ aud: 'another-app' })],
    ['wrong issuer', () => token({ iss: 'https://evil.cloudflareaccess.com' })],
    ['signed with another key', () => token({ key: otherKey })],
    ['no email claim', () => token({ email: null })],
    ['garbage', async () => 'not.a.jwt'],
  ])('rejects %s', async (_name, make) => {
    expect(await auth().verify(req(await make()))).toBeNull();
  });

  it('ignores the email header without a token', async () => {
    expect(await auth().verify(req(undefined, { 'cf-access-authenticated-user-email': 'staff@merodream.com' }))).toBeNull();
  });

  it('fails closed when team domain or audience is not configured', async () => {
    const t = await token();
    expect(await accessAuthenticator({ teamDomain: '', aud: AUD, jwks }).verify(req(t))).toBeNull();
    expect(await accessAuthenticator({ teamDomain: TEAM, aud: '', jwks }).verify(req(t))).toBeNull();
  });
});
