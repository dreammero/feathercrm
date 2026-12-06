// Sign-in with a single-use emailed link (PLAN.md §12). These routes are public; every other route needs a session.
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { auditEntry } from '../audit.ts';
import { consumeLink, findUserByEmail, linksSince, linkUser } from '../db/repo/users.ts';
import { sessions, signInTokens, users } from '../db/schema.ts';
import {
  addMinutes,
  isLoopbackHost,
  isSecret,
  MAX_LINKS_PER_HOUR,
  newSecret,
  readSessionCookie,
  SESSION_DAYS,
  sessionCookie,
  sha256Hex,
  SIGN_IN_LINK_MINUTES,
  signInMail,
} from '../domain/auth.ts';
import { FormReader, formValues } from '../domain/validate.ts';
import type { AppDeps } from '../ports/index.ts';
import { emptyForm, Field, type FormState } from '../views/form.tsx';
import { render } from '../views/layout.tsx';
import type { AppEnv } from './env.ts';

function SignInCard(props: { title: string; children: unknown }) {
  return (
    <article class="sign-in">
      <h1>{props.title}</h1>
      {props.children}
    </article>
  );
}

function signInPage(c: Context<AppEnv>, form: FormState, status: ContentfulStatusCode = 200) {
  return render(
    c,
    'Sign in',
    <SignInCard title="Sign in">
      <p>Enter your email address and we will send you a link to sign in.</p>
      {showsLinks(c) && <p class="notice">Development: the link is shown on the next page and no email is sent.</p>}
      <form method="post" action="/sign-in" data-submit-once>
        <Field form={form} name="email" label="Email" type="email" required autofocus />
        <button type="submit">Email me a sign-in link</button>
      </form>
    </SignInCard>,
    status,
  );
}

function invalidLink(c: Context<AppEnv>) {
  return render(
    c,
    'Link expired',
    <SignInCard title="This link cannot be used">
      <p>This sign-in link has expired or has already been used.</p>
      <p>
        <a href="/sign-in">Request a new link</a>
      </p>
    </SignInCard>,
    400,
  );
}

/** A new single-use link for a user: only its hash is stored. */
async function newLink(deps: AppDeps, userId: string): Promise<string> {
  const token = newSecret();
  const now = deps.clock.now();
  await deps.db.insert(signInTokens).values({
    tokenHash: await sha256Hex(token),
    userId,
    createdAt: now.toISOString(),
    expiresAt: addMinutes(now, SIGN_IN_LINK_MINUTES),
  });
  return `${deps.config.appUrl}/sign-in/verify?token=${token}`;
}

/** Sends a link to an active user, at most MAX_LINKS_PER_HOUR per hour. Silent otherwise: the page never tells. */
async function sendLink(deps: AppDeps, email: string) {
  const user = await findUserByEmail(deps.db, email);
  if (!user?.active) return;
  if ((await linksSince(deps.db, user.id, addMinutes(deps.clock.now(), -60))) >= MAX_LINKS_PER_HOUR) return;
  const link = await newLink(deps, user.id);
  try {
    await deps.mailer.send(signInMail({ to: user.email, link, from: deps.config.mailFrom }));
  } catch (e) {
    console.error('sign-in email failed', e);
  }
}

/** Development on this machine only (Config.devSignIn and a loopback request): the link goes on the page. */
const showsLinks = (c: Context<AppEnv>) => !!c.get('deps').config.devSignIn && isLoopbackHost(new URL(c.req.url).hostname);

async function devLinkPage(c: Context<AppEnv>, email: string) {
  const deps = c.get('deps');
  const user = await findUserByEmail(deps.db, email);
  if (!user?.active)
    return render(
      c,
      'No account',
      <SignInCard title="No active account">
        <p>
          <strong>{email}</strong> has no active account in this database. Add it with{' '}
          <code>pnpm user:add {email} --admin --local</code>.
        </p>
        <p>
          <a href="/sign-in">Use another address</a>
        </p>
      </SignInCard>,
    );
  const link = await newLink(deps, user.id);
  return render(
    c,
    'Sign-in link',
    <SignInCard title="Sign-in link">
      <p class="notice">Development: the link is shown here and no email is sent.</p>
      <p>
        <a href={link} role="button">
          Continue as {user.email}
        </a>
      </p>
      <p>
        <small>It works once and expires in {SIGN_IN_LINK_MINUTES} minutes.</small>
      </p>
    </SignInCard>,
  );
}

export const signInRoutes = new Hono<AppEnv>()
  .get('/sign-in', (c) => signInPage(c, emptyForm()))

  .post('/sign-in', async (c) => {
    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const email = f.email('email', 'Email', { required: true });
    if (!f.ok || !email) return signInPage(c, { values, errors: f.errors }, 422);
    if (showsLinks(c)) return devLinkPage(c, email);
    await sendLink(c.get('deps'), email);
    return render(
      c,
      'Check your email',
      <SignInCard title="Check your email">
        <p>
          If <strong>{email}</strong> has an account, a sign-in link is on its way. It works once and expires in{' '}
          {SIGN_IN_LINK_MINUTES} minutes.
        </p>
        <p>
          <a href="/sign-in">Use another address</a>
        </p>
      </SignInCard>,
    );
  })

  // Opening the link only shows a button: mail scanners that fetch links must not use them up.
  .get('/sign-in/verify', async (c) => {
    const deps = c.get('deps');
    const token = c.req.query('token');
    const user = isSecret(token) ? await linkUser(deps.db, await sha256Hex(token), deps.clock.now().toISOString()) : null;
    if (!user || !token) return invalidLink(c);
    return render(
      c,
      'Sign in',
      <SignInCard title="Sign in">
        <p>
          Continue as <strong>{user.email}</strong>.
        </p>
        <form method="post" action="/sign-in/verify" data-submit-once>
          <input type="hidden" name="token" value={token} />
          <button type="submit">Sign in</button>
        </form>
      </SignInCard>,
    );
  })

  .post('/sign-in/verify', async (c) => {
    const deps = c.get('deps');
    const token = formValues(await c.req.parseBody()).token;
    if (!isSecret(token)) return invalidLink(c);
    const now = deps.clock.now();
    const tokenHash = await sha256Hex(token);
    const user = await linkUser(deps.db, tokenHash, now.toISOString());
    if (!user || (await consumeLink(deps.db, tokenHash, now.toISOString())) !== user.id) return invalidLink(c);

    const secret = newSecret();
    await deps.db.batch([
      deps.db.insert(sessions).values({
        idHash: await sha256Hex(secret),
        userId: user.id,
        createdAt: now.toISOString(),
        expiresAt: addMinutes(now, SESSION_DAYS * 24 * 60),
      }),
      deps.db.update(users).set({ lastSignInAt: now.toISOString() }).where(eq(users.id, user.id)),
      auditEntry(deps, user.email, 'user', user.id, 'sign_in'),
    ]);
    c.header('set-cookie', sessionCookie(secret, SESSION_DAYS * 24 * 3600));
    return c.redirect('/', 303);
  })

  .post('/sign-out', async (c) => {
    const deps = c.get('deps');
    const secret = readSessionCookie(c.req.header('cookie') ?? null);
    if (isSecret(secret)) await deps.db.delete(sessions).where(eq(sessions.idHash, await sha256Hex(secret)));
    c.header('set-cookie', sessionCookie('', 0));
    return c.redirect('/sign-in', 303);
  });
