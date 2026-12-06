import { env } from 'cloudflare:workers';
import { buildApp } from '../src/app.tsx';
import { d1Db } from '../src/adapters/d1.ts';
import { memoryFileStore } from '../src/adapters/memory.ts';
import { sessionAuthenticator } from '../src/auth.ts';
import type { AppDeps, Mailer, Role, SentMail } from '../src/ports/index.ts';

export const APP_URL = 'https://crm.test';
export const USER = 'staff@merodream.com';

interface TestOptions extends Partial<AppDeps> {
  /** Email of the fake signed-in user; null for nobody. */
  user?: string | null;
  role?: Role;
  /** Authenticate with real session cookies instead of the fake user. */
  sessions?: boolean;
}

export function testDeps(overrides: TestOptions = {}): AppDeps & { sent: SentMail[] } {
  const { user: email = USER, role = 'admin', sessions = false, ...deps } = overrides;
  const sent: SentMail[] = [];
  const mailer: Mailer = {
    name: 'fake',
    async send(mail) {
      sent.push(mail);
      return { messageId: `fake-${sent.length}` };
    },
  };
  const base = {
    db: d1Db(env.DB),
    files: memoryFileStore(),
    mailer,
    clock: { now: () => new Date() },
    config: { appUrl: APP_URL, mailFrom: { email: 'no-reply@crm.test', name: 'Feather CRM' } },
    sent,
    ...deps,
  };
  const auth =
    deps.auth ??
    (sessions
      ? sessionAuthenticator(base)
      : { verify: async () => (email ? { id: `u-${email}`, email, name: '', role } : null) });
  return { ...base, auth };
}

export function testApp(overrides: TestOptions = {}) {
  const deps = testDeps(overrides);
  const app = buildApp(deps);
  const request = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (init.method && init.method !== 'GET' && !headers.has('origin')) headers.set('origin', APP_URL);
    return app.request(`${APP_URL}${path}`, { ...init, headers });
  };
  const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
    request(path, { method: 'POST', body: new URLSearchParams(fields), headers });
  return { app, deps, request, post };
}
