// Recurring schedule views: the form with template lines, and list rows.
import type { ScheduleWithClient } from '../db/repo/schedules.ts';
import { formatDateLong, periodText } from '../domain/format.ts';
import type { LineValues } from '../domain/invoice-form.ts';
import { draftDate, FREQUENCY_LABELS, periodEnd } from '../domain/recurring.ts';
import { ErrorSummary, Field, Select, type FormState } from './form.tsx';
import { EmptyRow, type Column } from './table.tsx';
import { StatusPill } from './ui.tsx';

const blankLine: LineValues = {
  description: '',
  period_from: '',
  period_to: '',
  reference: '',
  taxable: '1',
  rate: '',
  qty: '1',
};

function LineError(p: { errors: FormState['errors']; field: string; index: number }) {
  const e = p.errors[`line_${p.field}.${p.index}`];
  return e ? <small class="field-error">{e}</small> : null;
}

/** One template line. `index` is null in the <template> used to add rows. */
function TemplateLine(p: { line: LineValues; index: number | null; errors: FormState['errors'] }) {
  const i = p.index ?? -1;
  const invalid = (field: string) => (p.errors[`line_${field}.${i}`] ? 'true' : undefined);
  return (
    <article class="line" data-line>
      <label>
        Description
        <textarea name="line_description" rows={2} aria-invalid={invalid('description')}>
          {p.line.description}
        </textarea>
        <LineError errors={p.errors} field="description" index={i} />
      </label>
      <div class="grid">
        <label>
          Rate
          <input name="line_rate" value={p.line.rate} inputmode="decimal" aria-invalid={invalid('rate')} />
          <LineError errors={p.errors} field="rate" index={i} />
        </label>
        <label>
          Qty
          <input name="line_qty" value={p.line.qty} inputmode="decimal" aria-invalid={invalid('qty')} />
          <LineError errors={p.errors} field="qty" index={i} />
        </label>
        <label>
          VAT
          <select name="line_taxable">
            <option value="1" selected={p.line.taxable !== '0'}>
              Taxable
            </option>
            <option value="0" selected={p.line.taxable === '0'}>
              Not taxable
            </option>
          </select>
        </label>
        <label>
          Reference
          <input name="line_reference" value={p.line.reference} placeholder="e.g. www.hotelniwas.com" />
          <LineError errors={p.errors} field="reference" index={i} />
        </label>
      </div>
      <button type="button" class="link-button" data-remove-line>
        Remove line
      </button>
    </article>
  );
}

export function ScheduleForm(p: {
  action: string;
  form: FormState;
  lines: LineValues[];
  clients: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  submit: string;
}) {
  const { form } = p;
  return (
    <form method="post" action={p.action}>
      <ErrorSummary form={form} />
      <div class="grid">
        <Select
          form={form}
          name="client_id"
          label="Client"
          required
          placeholder="Choose a client"
          options={p.clients.map((c) => [c.id, c.name])}
        />
        <Select
          form={form}
          name="project_id"
          label="Project"
          placeholder="No project"
          options={p.projects.map((pr) => [pr.id, pr.name])}
          hint="Projects of the saved client."
        />
      </div>
      <Field form={form} name="name" label="Name" required hint="For you, e.g. Yearly hosting. Not printed." />
      <div class="grid">
        <Select
          form={form}
          name="frequency"
          label="Frequency"
          options={[
            ['monthly', 'Monthly'],
            ['quarterly', 'Quarterly'],
            ['yearly', 'Yearly'],
          ]}
        />
        <Field
          form={form}
          name="next_period_start"
          label="Next period starts"
          type="date"
          required
          hint="Its day of the month is kept for later periods."
        />
        <Field
          form={form}
          name="lead_days"
          label="Lead time (days)"
          type="number"
          required
          hint="Draft is created this many days before."
        />
      </div>
      <div class="grid">
        <Select
          form={form}
          name="vat_mode"
          label="Rates are entered"
          options={[
            ['exclusive', 'Without VAT (VAT is added)'],
            ['inclusive', 'With VAT included (VAT is taken out)'],
          ]}
        />
        <Field form={form} name="discount" label="Discount" hint="Same basis as the rates; reduces taxable lines only." />
      </div>

      <h2>Lines</h2>
      <p>
        <small>Each draft's lines get the period it is created for. VAT rate and note come from Settings.</small>
      </p>
      {form.errors.lines && (
        <p class="field-error" role="alert">
          {form.errors.lines}
        </p>
      )}
      <div data-lines>
        {[...p.lines, blankLine].map((l, i) => (
          <TemplateLine line={l} index={i} errors={form.errors} />
        ))}
      </div>
      <template data-line-template>
        <TemplateLine line={blankLine} index={null} errors={{}} />
      </template>
      <p>
        <button type="button" class="secondary outline" data-add-line>
          Add line
        </button>
      </p>
      <button type="submit">{p.submit}</button>
    </form>
  );
}

/** "Sep 21, 2026 - Sep 20, 2027" for the schedule's next period. */
export const nextPeriodText = (s: ScheduleWithClient) =>
  periodText(s.nextPeriodStart, periodEnd(s.anchorDate, s.nextPeriodStart, s.frequency), null).replace(/^\(From |\)$/g, '');

/** When the next draft is made: a date, "next morning run" once due, or "Paused". */
export function nextDraftText(s: ScheduleWithClient, today: string): string {
  if (!s.active) return 'Paused';
  if (s.clientArchived) return 'Client archived';
  const on = draftDate(s.nextPeriodStart, s.leadDays);
  return on <= today ? 'Due: at the next morning run' : formatDateLong(on);
}

export const SCHEDULE_COLUMNS: Column[] = [
  { label: 'Name', optional: false },
  { label: 'Client' },
  { label: 'Frequency' },
  { label: 'Next period', sort: false },
  { label: 'Next draft', sort: false },
  { label: 'Status' },
];

export function ScheduleRows(p: { rows: ScheduleWithClient[]; today: string }) {
  return (
    <tbody>
      {p.rows.length ? (
        p.rows.map((s) => (
          <tr>
            <td>
              <a href={`/schedules/${s.id}`} class="row-link">
                {s.name}
              </a>
            </td>
            <td>{s.clientName}</td>
            <td>{FREQUENCY_LABELS[s.frequency]}</td>
            <td>{nextPeriodText(s)}</td>
            <td>{nextDraftText(s, p.today)}</td>
            <td>
              <StatusPill tone={s.active ? 'active' : 'paused'}>{s.active ? 'Active' : 'Paused'}</StatusPill>
            </td>
          </tr>
        ))
      ) : (
        <EmptyRow colspan={6}>No recurring schedules yet.</EmptyRow>
      )}
    </tbody>
  );
}
