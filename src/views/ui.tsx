// Shared page parts (DESIGN.md, Components): the page head with its breadcrumb trail, status pills,
// dashboard figures, panels and notices. Routes compose these instead of repeating the markup; the
// styles live in src/styles/page.css and src/styles/dashboard.css.
import type { Child } from 'hono/jsx';
import { Icon, type IconName } from './icons.tsx';

/** A step back up the trail: its label and where it leads. */
export type Crumb = readonly [label: string, href: string];

/** The way back to the pages above this one (the page itself is the title under it). */
export function Crumbs(p: { trail: readonly Crumb[] }) {
  return (
    <nav class="crumbs" aria-label="Breadcrumb">
      <ol>
        {p.trail.map(([label, href]) => (
          <li>
            <a href={href}>{label}</a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The page title with its trail above, a status pill beside it, a short line under it and the page's actions. */
export function PageHead(p: {
  title: Child;
  sub?: Child;
  crumbs?: readonly Crumb[];
  status?: Child;
  /** A picture beside the title block (a client's avatar). */
  avatar?: Child;
  children?: Child;
}) {
  const title = (
    <div class="page-title">
      {p.crumbs && <Crumbs trail={p.crumbs} />}
      <h1>
        {p.title}
        {p.status}
      </h1>
      {p.sub && <p class="page-sub">{p.sub}</p>}
    </div>
  );
  return (
    <header class="page-head">
      {p.avatar ? (
        <div class="page-title-row">
          {p.avatar}
          {title}
        </div>
      ) : (
        title
      )}
      {p.children && <div class="actions">{p.children}</div>}
    </header>
  );
}

/** Status tones, each with its own pill colour in page.css. */
export type StatusTone = 'draft' | 'issued' | 'sent' | 'paid' | 'converted' | 'cancelled' | 'active' | 'paused' | 'lead' | 'done';

export function StatusPill(p: { tone: StatusTone; title?: string; children: Child }) {
  return (
    <span class={`status status-${p.tone}`} title={p.title}>
      {p.children}
    </span>
  );
}

/** One dashboard figure: a label and icon, the value, and a note; a link when it leads to the list behind it. */
export function Figure(p: {
  /** data-figure, read by tests and the landing captures. */
  name: string;
  label: string;
  icon: IconName;
  value: Child;
  note: Child;
  href?: string;
  /** feature: the mesh tile that leads the row; alert: the value in the warning ink. */
  tone?: 'feature' | 'alert';
}) {
  const body = (
    <>
      <span class="figure-top">
        <span class="figure-label">{p.label}</span>
        <span class="figure-icon" aria-hidden="true">
          <Icon name={p.icon} />
        </span>
      </span>
      <span class="figure-value" data-figure={p.name}>
        {p.value}
      </span>
      <span class="figure-note">{p.note}</span>
    </>
  );
  return <li class={p.tone ? FIGURE_TONE[p.tone] : 'figure'}>{p.href ? <a href={p.href}>{body}</a> : body}</li>;
}
const FIGURE_TONE = { feature: 'figure figure--feature', alert: 'figure figure-alert' } as const;

/** A titled card with an optional link at the right of its heading, and its empty line when there is nothing to list. */
export function Panel(p: { title: Child; action?: Child; empty?: Child; children?: Child }) {
  return (
    <section class="panel">
      <header class="panel-head">
        <h2>{p.title}</h2>
        {p.action}
      </header>
      {p.children || <p class="panel-empty">{p.empty}</p>}
    </section>
  );
}

export function Notice(props: { children: Child; kind?: 'ok' | 'error' }) {
  return (
    <p class={`notice ${props.kind ?? 'ok'}`} role={props.kind === 'error' ? 'alert' : 'status'}>
      {props.children}
    </p>
  );
}

// ---------- avatars ----------

/** The identity hues (DESIGN.md, Colour): a client keeps its hue on every page, from its name. */
export const HUES = ['teal', 'sky', 'coral', 'sun'] as const;
export type Hue = (typeof HUES)[number];

export function avatarHue(name: string): Hue {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return HUES[h % HUES.length] ?? 'teal';
}

/** The first letter or digit of the first two words: "Lakeside Bakery" → "LB". */
export function initials(name: string): string {
  const firsts = name
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter((c): c is string => Boolean(c));
  return firsts.slice(0, 2).join('').toUpperCase() || '?';
}

/** Where a client's uploaded logo is served; the object key's file name busts the cache when it changes. */
export function clientLogoSrc(clientId: string, logoKey: string | null | undefined): string | undefined {
  if (!logoKey) return undefined;
  return `/clients/${clientId}/logo?v=${encodeURIComponent(logoKey.split('/').pop() ?? '')}`;
}

/**
 * A client's uploaded logo, or else its initials on its hue.
 * Decorative: the name is always written beside it.
 */
export function Avatar(p: { name: string; logo?: string; size?: 'sm' | 'md' | 'lg' }) {
  const size = `client-avatar--${p.size ?? 'md'}`;
  if (p.logo)
    return <img class={`client-avatar client-avatar--logo ${size}`} src={p.logo} alt="" loading="lazy" decoding="async" />;
  return (
    <span class={`client-avatar client-avatar--${avatarHue(p.name)} ${size}`} aria-hidden="true">
      {initials(p.name)}
    </span>
  );
}
