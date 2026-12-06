// Audit log entries in words: a title, a short description, tags and a relative time (PLAN.md §11).
import { todayNpt } from './clock.ts';
import { daysBetween, formatDateShort } from './format.ts';

export type AuditTone = 'plain' | 'ok' | 'info' | 'warn' | 'danger';
/** The colour family of an entity's icon chip: teal for proformas, sky for people, sun for work, coral for access. */
export type EntityHue = 'teal' | 'sky' | 'sun' | 'coral' | 'plain';

export interface AuditEntryInput {
  entityType: string;
  entityId: string;
  action: string;
  details: Record<string, unknown> | null;
}

export interface AuditText {
  title: string;
  description: string;
  hue: EntityHue;
  tags: { label: string; tone: AuditTone }[];
}

export const ENTITY_LABELS: Record<string, string> = {
  invoice: 'proforma',
  client: 'client',
  contact: 'contact',
  project: 'project',
  project_file: 'file',
  schedule: 'recurring schedule',
  user: 'user',
  settings: 'settings',
  invoice_counter: 'numbering',
  demo_request: 'demo request',
};

const HUES: Record<string, EntityHue> = {
  invoice: 'teal',
  invoice_counter: 'teal',
  client: 'sky',
  contact: 'sky',
  project: 'sun',
  project_file: 'sun',
  schedule: 'teal',
  user: 'coral',
  demo_request: 'coral',
};

/** Past-tense label and tone of each action, as shown on its tag. */
const ACTIONS: Record<string, { label: string; tone: AuditTone; verb: string }> = {
  create: { label: 'created', tone: 'ok', verb: 'Created' },
  update: { label: 'edited', tone: 'plain', verb: 'Edited' },
  delete: { label: 'deleted', tone: 'danger', verb: 'Deleted' },
  archive: { label: 'archived', tone: 'warn', verb: 'Archived' },
  unarchive: { label: 'restored', tone: 'ok', verb: 'Restored' },
  upload: { label: 'uploaded', tone: 'info', verb: 'Uploaded' },
  pause: { label: 'paused', tone: 'warn', verb: 'Paused' },
  resume: { label: 'resumed', tone: 'ok', verb: 'Resumed' },
  issue: { label: 'issued', tone: 'info', verb: 'Issued' },
  send: { label: 'sent', tone: 'info', verb: 'Sent' },
  paid: { label: 'paid', tone: 'ok', verb: 'Marked' },
  convert: { label: 'converted', tone: 'ok', verb: 'Converted' },
  cancel: { label: 'cancelled', tone: 'danger', verb: 'Cancelled' },
  duplicate: { label: 'duplicated', tone: 'plain', verb: 'Duplicated' },
  pdf: { label: 'PDF stored', tone: 'plain', verb: 'Stored the PDF of' },
  create_recurring: { label: 'drafted', tone: 'info', verb: 'Drafted' },
  raise: { label: 'raised', tone: 'warn', verb: 'Raised' },
  sign_in: { label: 'signed in', tone: 'plain', verb: 'Signed in' },
  make_admin: { label: 'made admin', tone: 'warn', verb: 'Made' },
  make_member: { label: 'made member', tone: 'plain', verb: 'Made' },
  deactivate: { label: 'deactivated', tone: 'danger', verb: 'Deactivated' },
  reactivate: { label: 'reactivated', tone: 'ok', verb: 'Reactivated' },
  contacted: { label: 'contacted', tone: 'ok', verb: 'Marked' },
};

/** Field names as the forms label them. */
const FIELDS: Record<string, string> = {
  pan_vat: 'PAN/VAT',
  billing_email: 'billing email',
  start_date: 'start date',
  end_date: 'end date',
  due_days: 'due days',
  vat_bps: 'VAT rate',
  items_json: 'items',
  lead_days: 'lead days',
  next_period_start: 'next period',
  indian_grouping: 'number grouping',
  registration_no: 'registration no.',
};

const field = (key: string) => FIELDS[key] ?? key.replaceAll('_', ' ');
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDateShort(v) : text(v));

function describe(e: AuditEntryInput, name: string): { title: string; description: string } {
  const d = e.details ?? {};
  const noun = ENTITY_LABELS[e.entityType] ?? e.entityType.replaceAll('_', ' ');
  const verb = ACTIONS[e.action]?.verb ?? e.action.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
  const named = (s: string) => (name ? `${s} ${name}` : s);
  const changed = () => {
    const keys = Object.keys(d).filter((k) => !k.endsWith('_id') && k !== 'id' && k !== 'key');
    return keys.length ? `Changed ${keys.map(field).join(', ')}` : '';
  };

  if (e.entityType === 'invoice') {
    const number = name || text(d.number);
    switch (e.action) {
      case 'create':
        return { title: 'Created a proforma draft', description: '' };
      case 'create_recurring':
        return { title: 'Drafted a recurring proforma', description: 'Made by the daily schedule run' };
      case 'paid':
        return { title: `Marked ${number} paid`, description: d.paid_on ? `Paid on ${date(d.paid_on)}` : '' };
      case 'convert':
        return {
          title: `Converted proforma ${number}`,
          description: d.tax_invoice_no ? `Tax invoice no. ${text(d.tax_invoice_no)}, ${date(d.tax_invoice_date)}` : '',
        };
      case 'cancel':
        return { title: `Cancelled proforma ${number}`, description: d.reason ? `Reason: ${text(d.reason)}` : '' };
      case 'duplicate':
        return { title: `Duplicated ${text(d.source_number) || 'a proforma'}`, description: '' };
      case 'delete':
        return { title: 'Deleted a proforma draft', description: '' };
      case 'send':
        return { title: `Sent proforma ${number}`, description: d.to ? `To ${text(d.to)}` : '' };
      case 'update':
        return { title: number ? `Edited proforma ${number}` : 'Edited a proforma draft', description: changed() };
      default:
        return { title: number ? `${verb} proforma ${number}` : `${verb} a proforma`, description: '' };
    }
  }
  if (e.entityType === 'user') {
    if (e.action === 'sign_in') return { title: 'Signed in', description: '' };
    if (e.action === 'make_admin') return { title: named('Made') + ' an admin', description: '' };
    if (e.action === 'make_member') return { title: named('Made') + ' a member', description: '' };
  }
  if (e.entityType === 'invoice_counter' && e.action === 'raise')
    return {
      title: `Raised proforma numbering for ${e.entityId}`,
      description: d.to !== undefined ? `Next number ${text(d.from)} → ${text(d.to)}` : '',
    };
  if (e.entityType === 'settings') {
    const image = /^(upload|remove)_(.+)$/.exec(e.action);
    if (image)
      return { title: `${image[1] === 'upload' ? 'Uploaded' : 'Removed'} the ${field(image[2] ?? '')}`, description: '' };
    return { title: 'Edited settings', description: changed() };
  }
  if (e.entityType === 'project_file' && e.action === 'upload')
    return {
      title: `Uploaded ${name || 'a file'}`,
      description: text(d.filename) && name !== d.filename ? text(d.filename) : '',
    };
  if (e.entityType === 'demo_request' && e.action === 'contacted')
    return { title: `Marked the demo request from ${name || 'a visitor'} contacted`, description: '' };

  return { title: named(`${verb} ${noun}`), description: e.action === 'update' ? changed() : '' };
}

/** Words for one entry; `name` is the entity's current name when it still exists. */
export function describeEntry(e: AuditEntryInput, name?: string): AuditText {
  const d = e.details ?? {};
  const current = name ?? (text(d.name) || text(d.number) || text(d.filename) || text(d.email));
  const action = ACTIONS[e.action] ?? {
    label: e.action.replaceAll('_', ' '),
    tone: e.action.startsWith('remove') ? ('danger' as const) : ('plain' as const),
  };
  return {
    ...describe(e, current),
    hue: HUES[e.entityType] ?? 'plain',
    tags: [
      { label: ENTITY_LABELS[e.entityType] ?? e.entityType.replaceAll('_', ' '), tone: 'plain' },
      { label: action.label, tone: action.tone },
    ],
  };
}

/** "just now", "5m ago", "3h ago" (same Nepal day), "Yesterday", "4 days ago", then the date. */
export function relativeTime(atIso: string, now: Date): string {
  const at = new Date(atIso);
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const day = todayNpt(at);
  const days = daysBetween(day, todayNpt(now));
  if (days === 0) return `${Math.floor(minutes / 60)}h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return formatDateShort(day);
}
