// Composition root for Cloudflare Workers: bindings and secrets → AppDeps → Hono app.
import { accessAuthenticator, devAuthenticator } from '../adapters/access-jwt.ts';
import { d1Db } from '../adapters/d1.ts';
import { s3FileStore } from '../adapters/s3.ts';
import { buildApp } from '../app.tsx';
import type { AppDeps, FileStore, Mailer } from '../ports/index.ts';

// Secrets (wrangler secret put) and local-only vars (.dev.vars) are not in the generated Env.
type WorkerEnv = Env & {
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  ENVIRONMENT?: string;
  DEV_USER_EMAIL?: string;
};

const notConfiguredMailer: Mailer = {
  name: 'none',
  async send() {
    throw new Error('Email sending is not configured yet.');
  },
};

function notConfigured(): never {
  throw new Error('File storage is not configured: set S3_ENDPOINT and the S3_* secrets (README, "Object storage").');
}
const notConfiguredFiles: FileStore = { put: notConfigured, get: notConfigured, delete: notConfigured };

function filesFor(env: WorkerEnv): FileStore {
  if (!env.S3_ENDPOINT || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return notConfiguredFiles;
  return s3FileStore({
    endpoint: env.S3_ENDPOINT,
    bucket: env.S3_BUCKET,
    region: env.S3_REGION,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  });
}

function depsFor(env: WorkerEnv): AppDeps {
  const dev = env.ENVIRONMENT === 'development';
  return {
    db: d1Db(env.DB),
    files: filesFor(env),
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
