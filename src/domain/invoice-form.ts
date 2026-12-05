// Parsing the proforma editor: header fields plus repeated line fields (line_description[], line_rate[], …).
// Blank rows are ignored; errors are keyed "line_rate.2" so the editor can show them on the right row.
import type { DocumentItem } from './document.ts';
import { computeTotals, formatPaisa, parseMoney, parseQty, type Totals, type VatMode } from './money.ts';
import { FormReader, type FieldErrors, type FormValues } from './validate.ts';

export const LINE_FIELDS = ['description', 'period_from', 'period_to', 'reference', 'taxable', 'rate', 'qty'] as const;
export type LineField = (typeof LINE_FIELDS)[number];
export type LineValues = Record<LineField, string>;

export interface DraftData {
  clientId: string;
  projectId: string | null;
  vatMode: VatMode;
  vatBps: number;
  vatNotApplicable: boolean;
  discountInputPaisa: number;
  dueDate: string | null;
  noteText: string;
  internalNotes: string | null;
  items: DocumentItem[];
}

export interface ParsedInvoiceForm {
  data: DraftData | null;
  totals: Totals | null;
  values: FormValues;
  lines: LineValues[];
  errors: FieldErrors;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isBlank = (l: LineValues) => !l.description && !l.rate && !l.period_from && !l.period_to && !l.reference;

/** Repeated form fields → one record per submitted row. */
export function lineRows(body: Record<string, string | string[] | unknown>): LineValues[] {
  const list = (f: LineField) => {
    const v = body[`line_${f}`];
    return (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => (typeof x === 'string' ? x.trim() : ''));
  };
  const cols = Object.fromEntries(LINE_FIELDS.map((f) => [f, list(f)])) as Record<LineField, string[]>;
  const count = Math.max(...LINE_FIELDS.map((f) => cols[f].length));
  return Array.from({ length: count }, (_, i) => Object.fromEntries(LINE_FIELDS.map((f) => [f, cols[f][i] ?? ''])) as LineValues);
}

/** Validates the non-blank rows (errors keyed "line_rate.2") and returns them as items. */
export function parseLines(f: FormReader, rows: LineValues[]): DocumentItem[] {
  const items: DocumentItem[] = [];
  rows.forEach((l, i) => {
    if (isBlank(l)) return;
    const err = (field: LineField, message: string) => f.check(`line_${field}.${i}`, message);
    if (!l.description) err('description', 'Description is required.');
    if (l.description.length > 1000) err('description', 'Description must be at most 1000 characters.');
    const rate = parseMoney(l.rate);
    if (rate === null) err('rate', 'Rate: enter an amount with at most 2 decimals, e.g. 15044.25.');
    const qty = parseQty(l.qty || '1');
    if (qty === null) err('qty', 'Quantity must be more than 0, with at most 3 decimals.');
    for (const field of ['period_from', 'period_to'] as const)
      if (l[field] && (!ISO.test(l[field]) || Number.isNaN(Date.parse(l[field])))) err(field, 'Enter a valid date.');
    if (l.period_from && l.period_to && l.period_to < l.period_from)
      err('period_to', 'Period end must be on or after its start.');
    if (l.period_to && !l.period_from) err('period_from', 'Enter the period start too.');
    if (l.reference.length > 200) err('reference', 'Reference must be at most 200 characters.');
    items.push({
      description: l.description,
      periodFrom: l.period_from || null,
      periodTo: l.period_to || null,
      reference: l.reference || null,
      taxable: l.taxable !== '0',
      rateInputPaisa: rate ?? 0,
      qtyMilli: qty ?? 1000,
    });
  });
  return items;
}

/** The discount applies to taxable lines (all lines when VAT is not applicable) and cannot exceed them. */
export function discountError(discount: number, totals: Totals, vatNotApplicable: boolean): string | null {
  if (discount <= totals.discountBase) return null;
  return `Discount cannot be more than ${formatPaisa(totals.discountBase, true)} (the total of the ${vatNotApplicable ? '' : 'taxable '}lines).`;
}

export function parseInvoiceForm(values: FormValues, rows: LineValues[]): ParsedInvoiceForm {
  const f = new FormReader(values);
  const header = {
    clientId: f.text('client_id', 'Client'),
    projectId: values.project_id || null,
    vatMode: f.oneOf('vat_mode', 'VAT mode', ['exclusive', 'inclusive'] as const),
    vatBps: f.percentBps('vat_percent', 'VAT rate'),
    vatNotApplicable: f.bool('vat_not_applicable'),
    dueDate: f.date('due_date', 'Due date'),
    noteText: f.text('note_text', 'Note', { max: 1000 }),
    internalNotes: f.optional('internal_notes', 'Internal notes', { max: 2000 }),
  };
  const discount = parseMoney(values.discount || '0');
  if (discount === null) f.check('discount', 'Discount: enter an amount with at most 2 decimals, e.g. 500.00.');

  const items = parseLines(f, rows);

  let totals: Totals | null = null;
  if (f.ok) {
    try {
      totals = computeTotals({
        mode: header.vatMode,
        vatBps: header.vatBps,
        vatNotApplicable: header.vatNotApplicable,
        discountPaisa: discount ?? 0,
        lines: items.map((i) => ({ ratePaisa: i.rateInputPaisa, qtyMilli: i.qtyMilli, taxable: i.taxable })),
      });
      f.check('discount', discountError(discount ?? 0, totals, header.vatNotApplicable));
    } catch {
      f.check('discount', 'The amounts are too large.');
    }
  }
  const ok = f.ok && totals !== null;
  return {
    data: ok ? { ...header, discountInputPaisa: discount ?? 0, items } : null,
    totals: ok ? totals : null,
    values,
    lines: rows,
    errors: f.errors,
  };
}
