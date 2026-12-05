// Parsing the recurring schedule form: header fields plus template lines (the same line_* fields as the
// proforma editor, without periods: each draft's lines get the period it is created for).
import { discountError, parseLines, type LineValues } from './invoice-form.ts';
import { computeTotals, parseMoney, type VatMode } from './money.ts';
import { FREQUENCIES, toScheduleItem, type Frequency, type ScheduleItem } from './recurring.ts';
import { FormReader, type FieldErrors, type FormValues } from './validate.ts';

export interface ScheduleData {
  clientId: string;
  projectId: string | null;
  name: string;
  frequency: Frequency;
  nextPeriodStart: string;
  leadDays: number;
  vatMode: VatMode;
  discountInputPaisa: number;
  items: ScheduleItem[];
}

export function parseScheduleForm(
  values: FormValues,
  rows: LineValues[],
  vatBps: number,
): { data: ScheduleData | null; errors: FieldErrors } {
  const f = new FormReader(values);
  const header = {
    clientId: f.text('client_id', 'Client'),
    projectId: values.project_id || null,
    name: f.text('name', 'Name', { max: 200 }),
    frequency: f.oneOf('frequency', 'Frequency', FREQUENCIES),
    nextPeriodStart: f.date('next_period_start', 'Next period starts') ?? '',
    leadDays: f.int('lead_days', 'Lead time (days)', { min: 0, max: 90, required: true }) ?? 0,
    vatMode: f.oneOf('vat_mode', 'VAT mode', ['exclusive', 'inclusive'] as const),
  };
  if (!header.nextPeriodStart) f.check('next_period_start', 'Next period starts is required.');
  const discount = parseMoney(values.discount || '0');
  if (discount === null) f.check('discount', 'Discount: enter an amount with at most 2 decimals, e.g. 500.00.');
  // Template lines carry no period, so period fields from the form are ignored.
  const items = parseLines(
    f,
    rows.map((r) => ({ ...r, period_from: '', period_to: '' })),
  );
  if (!items.length) f.check('lines', 'Add at least one line.');
  if (f.ok) {
    try {
      const totals = computeTotals({
        mode: header.vatMode,
        vatBps,
        vatNotApplicable: false,
        discountPaisa: discount ?? 0,
        lines: items.map((i) => ({ ratePaisa: i.rateInputPaisa, qtyMilli: i.qtyMilli, taxable: i.taxable })),
      });
      f.check('discount', discountError(discount ?? 0, totals, false));
    } catch {
      f.check('discount', 'The amounts are too large.');
    }
  }
  return {
    data: f.ok ? { ...header, discountInputPaisa: discount ?? 0, items: items.map(toScheduleItem) } : null,
    errors: f.errors,
  };
}
