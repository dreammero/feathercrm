import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { html } from 'hono/html';
import type { Child } from 'hono/jsx';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { User } from '../ports/index.ts';
import type { AppEnv } from '../routes/env.ts';
import { Icon, type IconName } from './icons.tsx';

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

type NavItem = readonly [href: string, label: string, icon: IconName];

const WORKSPACE: readonly NavItem[] = [
  ['/', 'Dashboard', 'dashboard'],
  ['/clients', 'Clients', 'clients'],
  ['/projects', 'Projects', 'projects'],
  ['/invoices', 'Proformas', 'proformas'],
  ['/schedules', 'Recurring', 'recurring'],
];
const ADMIN: readonly NavItem[] = [
  ['/settings', 'Settings', 'settings'],
  ['/audit', 'Audit log', 'audit'],
];
const ADMINS_ONLY: readonly NavItem[] = [
  ['/users', 'Users', 'users'],
  ['/demo-requests', 'Demo requests', 'inbox'],
];

/** The theme the user picked with the toggle (a cookie); without one the page follows the system setting. */
export const THEME_COOKIE = 'feather_theme';
export type Theme = 'light' | 'dark';
const isTheme = (v: string | undefined): v is Theme => v === 'light' || v === 'dark';

function isCurrent(path: string, href: string) {
  return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
}

function NavList(p: { items: readonly NavItem[]; path: string }) {
  return (
    <ul class="nav-links">
      {p.items.map(([href, label, icon]) => (
        <li>
          <a href={href} aria-current={isCurrent(p.path, href) ? 'page' : undefined}>
            <Icon name={icon} />
            <span>{label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Brand() {
  return (
    <a class="brand" href="/">
      <span class="brand-tile">
        <img src="/images/feather-mark.png" alt="" width="28" height="28" />
      </span>
      <span class="brand-name">
        Feather <span>CRM</span>
      </span>
    </a>
  );
}

function ThemeToggle() {
  return (
    <button type="button" class="icon-button" data-theme-toggle aria-label="Dark theme" aria-pressed="false" title="Switch theme">
      <Icon name="moon" class="when-light" />
      <Icon name="sun" class="when-dark" />
    </button>
  );
}

function Sidebar(p: { path: string; user: User }) {
  const admin = p.user.role === 'admin' ? [...ADMIN, ...ADMINS_ONLY] : ADMIN;
  const shown = p.user.name || p.user.email.split('@')[0] || p.user.email;
  return (
    <aside id="sidebar" class="sidebar" aria-label="Sidebar">
      <div class="sidebar-head">
        <Brand />
        <a href="#content" class="icon-button sidebar-close" data-menu-close aria-label="Close menu">
          <Icon name="close" />
        </a>
      </div>
      <nav aria-label="Main">
        <p class="nav-group">Workspace</p>
        <NavList items={WORKSPACE} path={p.path} />
        <p class="nav-group">Admin</p>
        <NavList items={admin} path={p.path} />
      </nav>
      <div class="sidebar-foot">
        <span class="avatar" aria-hidden="true">
          {shown.charAt(0).toUpperCase()}
        </span>
        <span class="me">
          <strong>{shown}</strong>
          <small>{p.user.email}</small>
        </span>
        <ThemeToggle />
        <form method="post" action="/sign-out">
          <button type="submit" class="icon-button" aria-label="Sign out" title="Sign out">
            <Icon name="logout" />
          </button>
        </form>
      </div>
    </aside>
  );
}

export function Layout(props: { title: string; path: string; user?: User; theme?: Theme; children: Child }) {
  return (
    <html lang="en" data-theme={props.theme}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="htmx-config" content={HTMX_CONFIG} />
        <meta name="color-scheme" content={props.theme ?? 'light dark'} />
        <meta name="theme-color" content="#f4f7f6" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#0e1514" media="(prefers-color-scheme: dark)" />
        <title>{`${props.title} · Feather CRM`}</title>
        <link rel="icon" href="/favicon.png" type="image/png" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="preload" href="/vendor/epilogue.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
        <link rel="stylesheet" href="/vendor/pico.min.css" />
        <link rel="stylesheet" href="/app.css" />
        <script src="/vendor/htmx.min.js" defer></script>
        <script src="/app.js" defer></script>
      </head>
      <body class={props.user ? 'has-shell' : 'bare'}>
        <a class="skip-link" href="#content">
          Skip to content
        </a>
        {props.user ? (
          <div class="shell">
            <header class="topbar">
              <a
                href="#sidebar"
                class="icon-button"
                data-menu-open
                aria-controls="sidebar"
                aria-expanded="false"
                aria-label="Open menu"
              >
                <Icon name="menu" />
              </a>
              <Brand />
              <ThemeToggle />
            </header>
            <Sidebar path={props.path} user={props.user} />
            <main id="content" class="content">
              {props.children}
            </main>
          </div>
        ) : (
          <main id="content" class="bare-main">
            <Brand />
            {props.children}
          </main>
        )}
      </body>
    </html>
  );
}

export function render(c: Context<AppEnv>, title: string, body: Child, status: ContentfulStatusCode = 200) {
  const page = (
    <Layout title={title} path={c.req.path} user={c.get('user')} theme={themeOf(c)}>
      {body}
    </Layout>
  );
  return c.html(html`<!DOCTYPE html>${page}`, status);
}

function themeOf(c: Context<AppEnv>): Theme | undefined {
  const value = getCookie(c, THEME_COOKIE);
  return isTheme(value) ? value : undefined;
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
