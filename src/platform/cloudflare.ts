// Composition root for Cloudflare Workers: bindings → AppDeps → Hono app.
import { accessAuthenticator, devAuthenticator } from '../adapters/access-jwt.ts';
import { d1Db } from '../adapters/d1.ts';
import { r2FileStore } from '../adapters/r2.ts';
import { buildApp } from '../app.tsx';
import type { AppDeps, Mailer } from '../ports/index.ts';

// Set only in .dev.vars for local development; never in wrangler.jsonc.
type LocalEnv = Env & { ENVIRONMENT?: string; DEV_USER_EMAIL?: string };

const notConfiguredMailer: Mailer = {
  name: 'none',
  async send() {
    throw new Error('Email sending is not configured yet.');
  },
};

function depsFor(env: LocalEnv): AppDeps {
  const dev = env.ENVIRONMENT === 'development';
  return {
    db: d1Db(env.DB),
    files: r2FileStore(env.FILES),
    mailer: notConfiguredMailer,
    auth: dev
      ? devAuthenticator(env.DEV_USER_EMAIL ?? 'dev@localhost')
      : accessAuthenticator({ teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD }),
    clock: { now: () => new Date() },
    config: { appUrl: env.APP_URL },
  };
}

let cached: { env: Env; app: ReturnType<typeof buildApp> } | undefined;

function appFor(env: Env) {
  if (cached?.env !== env) cached = { env, app: buildApp(depsFor(env)) };
  return cached.app;
}

export default {
  fetch(req, env, ctx) {
    return appFor(env).fetch(req, env, ctx);
  },
  async scheduled() {
    // Recurring proformas arrive in M6 (jobs/daily.ts).
  },
} satisfies ExportedHandler<Env>;
