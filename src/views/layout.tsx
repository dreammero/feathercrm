import type { Context } from 'hono';
import { html } from 'hono/html';
import type { Child } from 'hono/jsx';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { User } from '../ports/index.ts';
import type { AppEnv } from '../routes/env.ts';

// Swap 422 (form re-rendered with validation messages) and 502 (section with a storage-outage notice).
const HTMX_CONFIG = JSON.stringify({
  includeIndicatorStyles: false,
  responseHandling: [
    { code: '204', swap: false },
    { code: '[23]..', swap: true },
    { code: '422', swap: true },
    { code: '502', swap: true, error: true },
    { code: '[45]..', swap: false, error: true },
  ],
});

const NAV = [
  ['/', 'Dashboard'],
  ['/clients', 'Clients'],
  ['/projects', 'Projects'],
  ['/invoices', 'Proformas'],
  ['/schedules', 'Recurring'],
  ['/settings', 'Settings'],
  ['/audit', 'Audit log'],
] as const;

function isCurrent(path: string, href: string) {
  return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
}

export function Layout(props: { title: string; path: string; user?: User; children: Child }) {
  const nav = props.user?.role === 'admin' ? [...NAV, ['/users', 'Users'] as const] : NAV;
  return (
    <html lang="en" data-theme="light">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="htmx-config" content={HTMX_CONFIG} />
        <meta name="theme-color" content="#f7f9f8" />
        <title>{`${props.title} · Feather CRM`}</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="preload" href="/vendor/epilogue.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
        <link rel="stylesheet" href="/vendor/pico.min.css" />
        <link rel="stylesheet" href="/app.css" />
        <script src="/vendor/htmx.min.js" defer></script>
        <script src="/app.js" defer></script>
      </head>
      <body>
        <header class="site-header">
          <div class="container">
            <a class="skip-link" href="#content">
              Skip to content
            </a>
            <a class="brand" href="/">
              <span class="mark" aria-hidden="true">
                F
              </span>
              Feather
            </a>
            {props.user && (
              <>
                <nav aria-label="Main">
                  <ul class="nav-links">
                    {nav.map(([href, label]) => (
                      <li>
                        <a href={href} aria-current={isCurrent(props.path, href) ? 'page' : undefined}>
                          {label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
                <form class="user" method="post" action="/sign-out">
                  <span>{props.user.email}</span>
                  <button type="submit" class="link-button neutral">
                    Sign out
                  </button>
                </form>
              </>
            )}
          </div>
        </header>
        <main id="content" class="container">
          {props.children}
        </main>
      </body>
    </html>
  );
}

export function render(c: Context<AppEnv>, title: string, body: Child, status: ContentfulStatusCode = 200) {
  const page = (
    <Layout title={title} path={c.req.path} user={c.get('user')}>
      {body}
    </Layout>
  );
  return c.html(html`<!DOCTYPE html>${page}`, status);
}

export function isHtmx(c: Context<AppEnv>): boolean {
  return c.req.header('hx-request') === 'true';
}

/** A partial page for HTMX swaps (no layout). */
export function fragment(c: Context<AppEnv>, body: Child, status: ContentfulStatusCode = 200) {
  return c.html(html`${body}`, status);
}

export function Notice(props: { children: Child; kind?: 'ok' | 'error' }) {
  return (
    <p class={`notice ${props.kind ?? 'ok'}`} role={props.kind === 'error' ? 'alert' : 'status'}>
      {props.children}
    </p>
  );
}
