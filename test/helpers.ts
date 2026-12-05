import { env } from 'cloudflare:workers';
import { buildApp } from '../src/app.tsx';
import { d1Db } from '../src/adapters/d1.ts';
import { memoryFileStore } from '../src/adapters/memory.ts';
import type { AppDeps, Mailer, SentMail } from '../src/ports/index.ts';

export const APP_URL = 'https://crm.test';
export const USER = 'staff@merodream.com';

export function testDeps(overrides: Partial<AppDeps> & { user?: string | null } = {}): AppDeps & { sent: SentMail[] } {
  const sent: SentMail[] = [];
  const mailer: Mailer = {
    name: 'fake',
    async send(mail) {
      sent.push(mail);
      return { messageId: `fake-${sent.length}` };
    },
  };
  const user = overrides.user === undefined ? USER : overrides.user;
  return {
    db: d1Db(env.DB),
    files: memoryFileStore(),
    mailer,
    auth: { verify: async () => (user ? { email: user } : null) },
    clock: { now: () => new Date() },
    config: { appUrl: APP_URL },
    sent,
    ...overrides,
  };
}

export function testApp(overrides: Parameters<typeof testDeps>[0] = {}) {
  const deps = testDeps(overrides);
  const app = buildApp(deps);
  const request = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (init.method && init.method !== 'GET' && !headers.has('origin')) headers.set('origin', APP_URL);
    return app.request(`${APP_URL}${path}`, { ...init, headers });
  };
  const post = (path: string, fields: Record<string, string>) =>
    request(path, { method: 'POST', body: new URLSearchParams(fields) });
  return { app, deps, request, post };
}
