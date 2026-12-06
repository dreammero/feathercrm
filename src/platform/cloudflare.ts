// Composition root for Cloudflare Workers: bindings and secrets → AppDeps → Hono app.
import { brevoMailer } from '../adapters/brevo.ts';
import { d1Db } from '../adapters/d1.ts';
import { s3FileStore } from '../adapters/s3.ts';
import { buildApp } from '../app.tsx';
import { sessionAuthenticator } from '../auth.ts';
import { devSignInAllowed } from '../domain/auth.ts';
import { runDailyJobs } from '../jobs/daily.ts';
import { MailError, type AppDeps, type FileStore, type Mailer } from '../ports/index.ts';

// Secrets (wrangler secret put) and local-only vars (.dev.vars) are not in the generated Env.
type WorkerEnv = Env & {
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  BREVO_API_KEY?: string;
  ENVIRONMENT?: string;
};

/** Local development without a Brevo key: emails (sign-in links included) are printed by `wrangler dev`. */
const consoleMailer: Mailer = {
  name: 'console',
  async send(mail) {
    console.log(`\n--- email to ${mail.to.join(', ')}: ${mail.subject}\n${mail.text}\n---`);
    return {};
  },
};

const notConfiguredMailer: Mailer = {
  name: 'none',
  async send() {
    throw new MailError('Email sending is not configured: set the BREVO_API_KEY secret (README, "Email").');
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

function mailerFor(env: WorkerEnv): Mailer {
  if (env.BREVO_API_KEY) return brevoMailer({ apiKey: env.BREVO_API_KEY });
  return env.ENVIRONMENT === 'development' ? consoleMailer : notConfiguredMailer;
}

function depsFor(env: WorkerEnv): AppDeps {
  const db = d1Db(env.DB);
  const clock = { now: () => new Date() };
  return {
    db,
    files: filesFor(env),
    mailer: mailerFor(env),
    auth: sessionAuthenticator({ db, clock }),
    clock,
    config: {
      appUrl: env.APP_URL,
      mailFrom: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME },
      devSignIn: devSignInAllowed(env),
    },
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
  async scheduled(_controller, env) {
    const result = await runDailyJobs(depsFor(env));
    console.log('daily job', { created: result.created.length, emailed: result.emailed, queries: result.queries });
  },
} satisfies ExportedHandler<Env>;
