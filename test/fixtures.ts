// Shared proforma fixtures: a client, a Hotel Niwas draft, an issued proforma with its stored PDF.
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import { memoryFileStore } from '../src/adapters/memory.ts';
import { renderProforma } from '../src/pdf/render.ts';
import { testApp } from './helpers.ts';

export type App = ReturnType<typeof testApp>;
export type Entries = [string, string][];

/** A clock in October of the given AD year: each test issues in its own fiscal year, so numbers start at 0001. */
export const octoberOf = (year: number) => ({ now: () => new Date(`${year}-10-14T04:00:00.000Z`) });
export const fyOfOctober = (year: number) => `${year + 57}-${String((year + 58) % 100).padStart(2, '0')}`;

let n = 0;

export const row = (id: string) =>
  env.DB.prepare(`SELECT * FROM invoices WHERE id = ?`).bind(id).first<Record<string, string | number | null>>();
export const items = (id: string) =>
  env.DB.prepare(
    `SELECT description, taxable, rate_input_paisa, qty_milli, rate_paisa, amount_paisa FROM invoice_items WHERE invoice_id = ? ORDER BY position`,
  )
    .bind(id)
    .all()
    .then((r) => r.results);
export const audits = (id: string) =>
  env.DB.prepare(`SELECT action FROM audit_log WHERE entity_type = 'invoice' AND entity_id = ? ORDER BY at, id`)
    .bind(id)
    .all<{ action: string }>()
    .then((r) => r.results.map((a) => a.action));

export const postForm = (t: App, path: string, entries: Entries, headers: Record<string, string> = {}) =>
  t.request(path, { method: 'POST', body: new URLSearchParams(entries), headers });

export async function newClient(t: App, name = `Hotel Niwas ${++n}`) {
  const res = await t.post('/clients', { name, address: 'Barahipath, Pokhara-06' });
  return res.headers.get('location')?.split('/').pop() ?? '';
}

export async function newDraft(t: App, clientId?: string) {
  const res = await t.post('/invoices', { client_id: clientId ?? (await newClient(t)) });
  expect(res.status).toBe(303);
  return res.headers.get('location')?.split('/').pop() ?? '';
}

export function header(clientId: string, fields: Record<string, string> = {}): Entries {
  return Object.entries({
    client_id: clientId,
    project_id: '',
    vat_mode: 'inclusive',
    vat_percent: '13',
    discount: '0',
    due_date: '',
    note_text: 'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.',
    internal_notes: '',
    ...fields,
  });
}

export function lineEntries(
  ...lines: { description: string; rate: string; qty?: string; taxable?: boolean; from?: string; to?: string; ref?: string }[]
): Entries {
  return lines.flatMap(
    (l) =>
      [
        ['line_description', l.description],
        ['line_period_from', l.from ?? ''],
        ['line_period_to', l.to ?? ''],
        ['line_reference', l.ref ?? ''],
        ['line_taxable', l.taxable === false ? '0' : '1'],
        ['line_rate', l.rate],
        ['line_qty', l.qty ?? '1'],
      ] as Entries,
  );
}

export const HOTEL_NIWAS_LINE = {
  description: 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs',
  rate: '17,000.00',
  from: '2025-09-21',
  to: '2026-09-20',
  ref: 'www.hotelniwas.com',
};

export async function hotelNiwasDraft(t: App) {
  const clientId = await newClient(t);
  const id = await newDraft(t, clientId);
  const res = await postForm(t, `/invoices/${id}`, [...header(clientId), ...lineEntries(HOTEL_NIWAS_LINE)]);
  expect(res.status).toBe(303);
  return { id, clientId };
}

/** An issued Hotel Niwas proforma and the PDF the browser would render for it (not yet uploaded). */
export async function issuedWithPdf(year: number, overrides: Parameters<typeof testApp>[0] = {}) {
  const store = memoryFileStore();
  const t = testApp({ clock: octoberOf(year), files: store, ...overrides });
  const { id } = await hotelNiwasDraft(t);
  await t.post(`/invoices/${id}/issue`, {});
  const doc = await (await t.request(`/invoices/${id}/document.json`)).json();
  const pdf = await renderProforma(doc as Parameters<typeof renderProforma>[0], { fontMode: 'standard' });
  const put = (bytes: Uint8Array) =>
    t.request(`/invoices/${id}/pdf`, {
      method: 'PUT',
      body: bytes,
      headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.length) },
    });
  return { t, id, store, pdf, put };
}

// Users and sign-in.
export const T0 = new Date('2026-12-06T04:00:00.000Z');

export function mutableClock(start = T0) {
  let now = start;
  return {
    now: () => now,
    advanceMinutes(minutes: number) {
      now = new Date(now.getTime() + minutes * 60_000);
    },
  };
}

/** An app whose requests are authenticated by session cookies, as in production. */
export const sessionApp = (clock: { now(): Date } = mutableClock()) => testApp({ clock, sessions: true });

export async function wipeUsers() {
  await env.DB.batch(['sessions', 'sign_in_tokens', 'users'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}

export async function addUser(email: string, opts: { role?: 'admin' | 'member'; active?: boolean } = {}) {
  const id = `u-${email}`;
  await env.DB.prepare(
    `INSERT INTO users (id, email, name, role, active, created_by, created_at, updated_at) VALUES (?, ?, '', ?, ?, 'test', ?, ?)`,
  )
    .bind(id, email, opts.role ?? 'member', opts.active === false ? 0 : 1, T0.toISOString(), T0.toISOString())
    .run();
  return id;
}

export const linkToken = (mail: { text: string }) => /\/sign-in\/verify\?token=([A-Za-z0-9_-]+)/.exec(mail.text)?.[1] ?? '';

/** Signs in through the emailed link and returns the `feather_session=…` cookie pair. */
export async function signIn(t: App, email: string): Promise<string> {
  await t.post('/sign-in', { email });
  const mail = t.deps.sent.at(-1);
  expect(mail?.to).toEqual([email]);
  const res = await t.post('/sign-in/verify', { token: linkToken(mail ?? { text: '' }) });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
