// Session authentication: the `feather_session` cookie holds a random secret whose SHA-256 hash is a row in
// `sessions`. Used by the Cloudflare entry and by tests; the sign-in routes create and end sessions.
import { sessionUser } from './db/repo/users.ts';
import { isSecret, readSessionCookie, sha256Hex } from './domain/auth.ts';
import type { AppDeps, Authenticator } from './ports/index.ts';

export function sessionAuthenticator(deps: Pick<AppDeps, 'db' | 'clock'>): Authenticator {
  return {
    async verify(req) {
      const secret = readSessionCookie(req.headers.get('cookie'));
      if (!isSecret(secret)) return null;
      return sessionUser(deps.db, await sha256Hex(secret), deps.clock.now().toISOString());
    },
  };
}
