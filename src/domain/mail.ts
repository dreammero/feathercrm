// Emailing a proforma: the Settings templates with their placeholders, the default recipient, plain text → HTML.
import type { DateStyle } from '../db/schema.ts';
import { formatDate } from './format.ts';
import { formatPaisa } from './money.ts';

export const MAIL_PLACEHOLDERS = ['client_name', 'number', 'total', 'due_date', 'company_name'] as const;
export type MailVars = Record<(typeof MAIL_PLACEHOLDERS)[number], string>;

export function mailVars(p: {
  clientName: string;
  number: string;
  totalPaisa: number;
  dueDate: string | null;
  companyName: string;
  indianGrouping: boolean;
  dateStyle: DateStyle;
}): MailVars {
  return {
    client_name: p.clientName,
    number: p.number,
    total: formatPaisa(p.totalPaisa, p.indianGrouping),
    due_date: p.dueDate ? formatDate(p.dueDate, p.dateStyle) : '',
    company_name: p.companyName,
  };
}

/** Replaces {placeholder} in one pass, so a value containing "{number}" stays as typed; unknown ones are kept. */
export function fillTemplate(template: string, vars: MailVars): string {
  return template.replace(/\{([a-z_]+)\}/g, (whole, name: string) =>
    Object.hasOwn(vars, name) ? vars[name as keyof MailVars] : whole,
  );
}

/** The billing contact's email, else the client's billing email, else empty. */
export function defaultRecipient(contacts: { email: string | null; isBilling: boolean }[], billingEmail: string | null): string {
  return contacts.find((c) => c.isBilling && c.email)?.email ?? billingEmail ?? '';
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);

/** Blank lines separate paragraphs; single new lines become <br>. Everything is escaped. */
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
