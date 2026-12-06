// Public pages (PLAN.md §17): the landing page for signed-out visitors at /, the privacy and terms pages,
// and demo requests (stored, emailed to the company address, limited per sender, honeypot-guarded).
// Signed-in visitors at / fall through to the dashboard.
import { and, count, eq, gte } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { loadSettings } from '../db/repo/settings.ts';
import { demoRequests } from '../db/schema.ts';
import { addMinutes, sha256Hex } from '../domain/auth.ts';
import { DEMO_MESSAGE_MAX, DEMO_PER_HOUR, DEMO_PER_SENDER_PER_HOUR, demoMail } from '../domain/demo.ts';
import { ulid } from '../domain/ids.ts';
import { FormReader, formValues } from '../domain/validate.ts';
import { LandingPage, LegalPage, type DemoFormState } from '../views/landing.tsx';
import type { AppEnv } from './env.ts';

const SENT: DemoFormState['notice'] = { kind: 'sent', text: 'Your demo request is in. We reply by email.' };
const TOO_MANY = 'Too many requests from your network in the last hour. Please try again later.';

function landing(c: Context<AppEnv>, form: DemoFormState, status: ContentfulStatusCode = 200) {
  return c.html(LandingPage({ form }), status);
}

const wantsJson = (c: Context<AppEnv>) => (c.req.header('accept') ?? '').includes('application/json');

/** Success looks the same whether the request was stored or dropped by the honeypot. */
function accepted(c: Context<AppEnv>) {
  return wantsJson(c) ? c.json({ ok: true }) : c.redirect('/?demo=sent#demo', 303);
}

export const publicRoutes = new Hono<AppEnv>()
  .get('/', async (c, next) => {
    const user = await c.get('deps').auth.verify(c.req.raw);
    if (user) {
      c.set('user', user);
      return next();
    }
    return landing(c, { values: {}, errors: {}, notice: c.req.query('demo') === 'sent' ? SENT : undefined });
  })

  .post('/demo', async (c) => {
    const deps = c.get('deps');
    const values = formValues(await c.req.parseBody());
    if (values.website) return accepted(c);

    const f = new FormReader(values);
    const email = f.email('email', 'Work email', { required: true });
    const name = f.optional('name', 'Your name', { max: 100 });
    const company = f.optional('company', 'Company', { max: 120 });
    const message = f.optional('message', 'What you bill for', { max: DEMO_MESSAGE_MAX });
    if (!f.ok || !email) {
      if (wantsJson(c)) return c.json({ errors: f.errors }, 422);
      return landing(c, { values, errors: f.errors }, 422);
    }

    const now = deps.clock.now();
    const since = addMinutes(now, -60);
    const ip = c.req.header('cf-connecting-ip') ?? c.req.header('x-real-ip') ?? 'unknown';
    const ipHash = await sha256Hex(`demo:${ip}`);
    const [sender, all] = (await deps.db.batch([
      deps.db
        .select({ n: count() })
        .from(demoRequests)
        .where(and(eq(demoRequests.ipHash, ipHash), gte(demoRequests.createdAt, since))),
      deps.db.select({ n: count() }).from(demoRequests).where(gte(demoRequests.createdAt, since)),
    ])) as [{ n: number }[], { n: number }[]];
    const fromSender = sender[0];
    const fromAll = all[0];
    if ((fromSender?.n ?? 0) >= DEMO_PER_SENDER_PER_HOUR || (fromAll?.n ?? 0) >= DEMO_PER_HOUR) {
      if (wantsJson(c)) return c.json({ error: TOO_MANY }, 429);
      return landing(c, { values, errors: {}, notice: { kind: 'refused', text: TOO_MANY } }, 429);
    }

    const request = { email, name, company, message };
    await deps.db.insert(demoRequests).values({ id: ulid(), ...request, ipHash, createdAt: now.toISOString() });

    // Local development sends no email (the same switch that shows sign-in links on the page).
    const settings = await loadSettings(deps);
    if (settings.email && !deps.config.devSignIn) {
      try {
        await deps.mailer.send(demoMail({ to: settings.email, request, appUrl: deps.config.appUrl, from: deps.config.mailFrom }));
      } catch (e) {
        console.error('demo request email failed', e);
      }
    }
    return accepted(c);
  })

  .get('/privacy', (c) =>
    c.html(
      LegalPage({
        title: 'Privacy',
        description: 'How Mero Dream handles personal data in Feather CRM and on this website.',
        updated: 'December 6, 2026',
        children: (
          <>
            <h2>Who we are</h2>
            <p>
              Feather CRM is run by <a href="https://merodream.com">Mero Dream</a>, Pokhara, Nepal ("we"). This notice covers this
              website and the Feather CRM application. Questions about it go to us through the demo form or the email address in
              your contract.
            </p>
            <h2>What we collect</h2>
            <ul>
              <li>Demo requests: the email address, name, company and message you write in the form.</li>
              <li>A one-way hash of your network address, kept for one hour's rate limit on the demo form.</li>
              <li>Accounts: the email address and name of each user a firm adds, and their sign-ins.</li>
              <li>
                Firm data: clients, projects, files and proformas that users enter. The firm decides what goes in and is
                responsible for having the right to store it.
              </li>
              <li>
                A session cookie that keeps you signed in, and a cookie that remembers the light or dark theme. No tracking or
                advertising cookies.
              </li>
            </ul>
            <h2>Why we use it</h2>
            <p>
              To answer demo requests, to run Feather CRM for the firms that use it, to send the emails users ask it to send
              (sign-in links and proformas), and to keep an audit log of changes for each firm.
            </p>
            <h2>Where it is kept</h2>
            <p>
              The application runs on Cloudflare's network. Files such as PDFs and logos are kept on a storage server we run.
              Emails are sent through Brevo. These providers process data for us under their own terms and may do so outside
              Nepal.
            </p>
            <h2>How long we keep it</h2>
            <p>
              Demo requests are kept for up to 12 months after our last contact. Firm data is kept while the firm's account is
              open and deleted or returned when it closes, except where the law asks us to keep records longer.
            </p>
            <h2>Your rights</h2>
            <p>
              You may ask to see, correct or delete personal data we hold about you. If your data was entered by a firm that uses
              Feather CRM, we pass your request to that firm, which decides on it.
            </p>
            <h2>Changes</h2>
            <p>We will post changes on this page with a new date. This notice is governed by the laws of Nepal.</p>
          </>
        ),
      }),
    ),
  )

  .get('/terms', (c) =>
    c.html(
      LegalPage({
        title: 'Terms',
        description: 'The terms for using Feather CRM, run by Mero Dream in Pokhara, Nepal.',
        updated: 'December 6, 2026',
        children: (
          <>
            <h2>The service</h2>
            <p>
              <a href="https://merodream.com">Mero Dream</a>, Pokhara, Nepal ("we") provides Feather CRM, an online tool to keep
              clients and projects and to issue proforma invoices. These terms apply to every firm that uses it and to its users.
            </p>
            <h2>Proformas, not tax documents</h2>
            <p>
              Feather CRM makes proforma invoices only. Your firm remains responsible for its VAT returns, its accounting records
              and the tax documents it must issue under Nepali law. Feather CRM lets you record the Tax invoice no. and Tax
              invoice date you issue elsewhere.
            </p>
            <h2>Accounts</h2>
            <p>
              Your firm's admins add and remove users and are responsible for what they do in the account. Keep sign-in emails
              private; tell us at once if you think someone else has used your account.
            </p>
            <h2>Price and payment</h2>
            <p>
              Plans start from NRs. 500 per month. We confirm the price for your firm in writing before you start, and we tell you
              at least 30 days before a price change.
            </p>
            <h2>Your data</h2>
            <p>
              Data your firm enters stays yours. You can export clients, projects and proformas as CSV files at any time. Our
              Privacy page says how we handle personal data.
            </p>
            <h2>Fair use</h2>
            <p>
              Do not use Feather CRM for anything unlawful, to send unsolicited email, or in a way that disrupts the service for
              others. We may suspend an account that does.
            </p>
            <h2>Availability and liability</h2>
            <p>
              We work to keep Feather CRM available and your data safe, but we cannot promise it will never be interrupted. As far
              as the law allows, our liability is limited to the fees your firm paid us in the 12 months before the claim.
            </p>
            <h2>Ending the service</h2>
            <p>
              Your firm may stop at any time. We may end the service with 60 days' notice, during which you can export your data.
            </p>
            <h2>Law</h2>
            <p>These terms are governed by the laws of Nepal, and the courts of Kaski District hear any dispute.</p>
          </>
        ),
      }),
    ),
  );
