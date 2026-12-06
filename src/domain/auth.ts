// Sign-in rules (PLAN.md §12): single-use emailed links and session cookies. Secrets are 256-bit random values;
// only their SHA-256 hashes are stored. SHA-256 costs microseconds, so this fits the 10 ms CPU limit.
import type { SentMail } from '../ports/index.ts';

export const SIGN_IN_LINK_MINUTES = 15;
export const MAX_LINKS_PER_HOUR = 5;
export const SESSION_DAYS = 30;
export const SESSION_COOKIE = 'feather_session';

const SECRET = /^[A-Za-z0-9_-]{43}$/;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A host name that only this machine can reach. */
export const isLoopbackHost = (hostname: string) => LOOPBACK_HOSTS.has(hostname);

/**
 * Local development may show sign-in links on the page instead of emailing them. Only when ENVIRONMENT is
 * exactly "development" (set in .dev.vars, never deployed) and APP_URL is this machine. The sign-in route
 * also checks that the request itself came to a loopback host.
 */
export function devSignInAllowed(env: { ENVIRONMENT?: string; APP_URL?: string }): boolean {
  if (env.ENVIRONMENT !== 'development') return false;
  try {
    return isLoopbackHost(new URL(env.APP_URL ?? '').hostname);
  } catch {
    return false;
  }
}

/** 32 random bytes, base64url without padding (43 characters). */
export function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export const isSecret = (value: string | undefined): value is string => !!value && SECRET.test(value);

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const addMinutes = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000).toISOString();

export function sessionCookie(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function readSessionCookie(cookieHeader: string | null): string | undefined {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE) return rest.join('=');
  }
  return undefined;
}

export function signInMail(opts: { to: string; link: string; from: SentMail['from'] }): SentMail {
  const text =
    `Open this link to sign in to Feather CRM:\n\n${opts.link}\n\n` +
    `The link works once and expires in ${SIGN_IN_LINK_MINUTES} minutes. ` +
    'If you did not ask to sign in, you can ignore this email.';
  return { to: [opts.to], from: opts.from, subject: 'Sign in to Feather CRM', text };
}
