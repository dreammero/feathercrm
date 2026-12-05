// Proforma state machine (PLAN.md §8). The trigger invoices_transition enforces the same list in SQL;
// test/document.test.ts checks every pair against it.
import type { InvoiceStatus } from '../db/schema.ts';

export const INVOICE_TRANSITIONS: readonly string[] = [
  'draft>issued',
  'issued>sent',
  'issued>paid',
  'sent>paid',
  'paid>converted',
  'issued>cancelled',
  'sent>cancelled',
];

export function canTransition(from: InvoiceStatus, to: InvoiceStatus): boolean {
  return INVOICE_TRANSITIONS.includes(`${from}>${to}`);
}

export const STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  sent: 'Sent',
  paid: 'Paid',
  converted: 'Converted',
  cancelled: 'Cancelled',
};

/** Emailing is allowed once issued; re-sending from sent, paid or converted adds a send without changing the status. */
export const canSend = (status: InvoiceStatus) =>
  status === 'issued' || status === 'sent' || status === 'paid' || status === 'converted';
