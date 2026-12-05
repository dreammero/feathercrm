// Cloudflare Access: verify the signed Cf-Access-Jwt-Assertion header on every request.
// https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Authenticator } from '../ports/index.ts';

const remoteKeySets = new Map<string, JWTVerifyGetKey>();

function remoteKeys(teamDomain: string): JWTVerifyGetKey {
  let keys = remoteKeySets.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    remoteKeySets.set(teamDomain, keys);
  }
  return keys;
}

export function accessAuthenticator(opts: { teamDomain: string; aud: string; jwks?: JWTVerifyGetKey }): Authenticator {
  return {
    async verify(req) {
      const token = req.headers.get('cf-access-jwt-assertion');
      if (!token || !opts.teamDomain || !opts.aud) return null;
      try {
        const { payload } = await jwtVerify(token, opts.jwks ?? remoteKeys(opts.teamDomain), {
          issuer: `https://${opts.teamDomain}`,
          audience: opts.aud,
          algorithms: ['RS256'],
        });
        return typeof payload.email === 'string' && payload.email ? { email: payload.email.toLowerCase() } : null;
      } catch {
        return null;
      }
    },
  };
}

/** Local development only: a fixed identity, and only for requests to localhost. */
export function devAuthenticator(email: string): Authenticator {
  return {
    async verify(req) {
      const host = new URL(req.url).hostname;
      return host === 'localhost' || host === '127.0.0.1' ? { email } : null;
    },
  };
}
