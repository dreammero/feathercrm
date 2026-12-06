import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { AppDeps } from './ports/index.ts';
import { auditRoutes } from './routes/audit.tsx';
import { clientRoutes } from './routes/clients.tsx';
import { demoRequestRoutes } from './routes/demo-requests.tsx';
import { fileRoutes } from './routes/files.tsx';
import type { AppEnv } from './routes/env.ts';
import { homeRoutes } from './routes/home.tsx';
import { invoicePdfRoutes } from './routes/invoice-pdf.ts';
import { invoiceSendRoutes } from './routes/invoice-send.tsx';
import { invoiceRoutes } from './routes/invoices.tsx';
import { projectRoutes } from './routes/projects.tsx';
import { publicRoutes } from './routes/public.tsx';
import { scheduleRoutes } from './routes/schedules.tsx';
import { settingsRoutes } from './routes/settings.tsx';
import { signInRoutes } from './routes/sign-in.tsx';
import { transferRoutes } from './routes/transfer.tsx';
import { userRoutes } from './routes/users.tsx';
import { render } from './views/layout.tsx';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function buildApp(deps: AppDeps) {
  const appOrigin = new URL(deps.config.appUrl).origin;
  const app = new Hono<AppEnv>();

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      xFrameOptions: 'DENY',
      referrerPolicy: 'same-origin',
    }),
  );

  // CSRF: state-changing requests must come from our own origin (covers forms, HTMX and raw PUT uploads).
  app.use(async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header('origin');
      const sameSite = origin ? origin === appOrigin : c.req.header('sec-fetch-site') === 'same-origin';
      if (!sameSite) return c.text('Cross-site request blocked.', 403);
    }
    c.set('deps', deps);
    await next();
  });

  // Public: the landing page (signed-out visitors at /), legal pages, demo requests and sign-in with an
  // emailed link. Everything registered after the next middleware needs a session.
  app.route('/', publicRoutes);
  app.route('/', signInRoutes);

  app.use(async (c, next) => {
    // The landing route has already looked up a signed-in visitor at /.
    const user = c.get('user') ?? (await deps.auth.verify(c.req.raw));
    if (user) {
      c.set('user', user);
      return next();
    }
    if (c.req.header('hx-request') === 'true') {
      c.header('hx-redirect', '/sign-in');
      return c.text('Your session has ended. Please sign in again.', 401);
    }
    if (SAFE_METHODS.has(c.req.method)) return c.redirect('/sign-in', 302);
    return c.text('Your session has ended. Please sign in again.', 401);
  });

  app.route('/', homeRoutes);
  app.route('/', settingsRoutes);
  // Before the areas, so /clients/import is not read as a client id.
  app.route('/', transferRoutes);
  app.route('/', clientRoutes);
  app.route('/', projectRoutes);
  app.route('/', fileRoutes);
  app.route('/', invoicePdfRoutes);
  app.route('/', invoiceSendRoutes);
  app.route('/', invoiceRoutes);
  app.route('/', scheduleRoutes);
  app.route('/', auditRoutes);
  app.route('/', userRoutes);
  app.route('/', demoRequestRoutes);

  app.notFound((c) =>
    render(
      c,
      'Not found',
      <>
        <h1>Page not found</h1>
        <p>
          <a href="/">Back to the dashboard</a>
        </p>
      </>,
      404,
    ),
  );

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    console.error(err);
    return render(
      c,
      'Error',
      <>
        <h1>Something went wrong</h1>
        <p>The error was logged. Please try again, and tell the team if it keeps happening.</p>
      </>,
      500,
    );
  });

  return app;
}
