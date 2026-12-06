// Proforma views: the draft editor with live totals, the read-only document, and list rows.
import type { InvoiceWithNames } from '../db/repo/invoices.ts';
import type { DocumentSnapshot } from '../domain/document.ts';
import { LINE_FIELDS, type LineValues } from '../domain/invoice-form.ts';
import { STATUS_LABELS } from '../domain/invoice-state.ts';
import { formatDateShort } from '../domain/format.ts';
import { formatPaisa, paisaInput, type Totals } from '../domain/money.ts';
import { amountInWords } from '../domain/words.ts';
import { Checkbox, ErrorSummary, Field, Select, TextArea, type FormState } from './form.tsx';
import { EmptyRow, SelectCell, type Column } from './table.tsx';
import { StatusPill } from './ui.tsx';

const blankLine = Object.fromEntries(LINE_FIELDS.map((f) => [f, f === 'qty' ? '1' : f === 'taxable' ? '1' : ''])) as LineValues;

// ---------- editor ----------

function LineError(p: { errors: FormState['errors']; field: string; index: number }) {
  const e = p.errors[`line_${p.field}.${p.index}`];
  return e ? <small class="field-error">{e}</small> : null;
}

/** One editable line. `index` is null in the <template> used to add rows. */
function LineRow(p: { line: LineValues; index: number | null; errors: FormState['errors'] }) {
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
      </div>
      <div class="grid">
        <label>
          Period from
          <input type="date" name="line_period_from" value={p.line.period_from} aria-invalid={invalid('period_from')} />
          <LineError errors={p.errors} field="period_from" index={i} />
        </label>
        <label>
          Period to
          <input type="date" name="line_period_to" value={p.line.period_to} aria-invalid={invalid('period_to')} />
          <LineError errors={p.errors} field="period_to" index={i} />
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

export function TotalsPanel(p: { totals: Totals | null; vatLabel: string; indian: boolean; problem?: string }) {
  const t = p.totals;
  const money = (v: number) => formatPaisa(v, p.indian);
  return (
    <section id="totals-panel" aria-live="polite">
      {!t ? (
        <p>
          <small>{p.problem ?? 'Totals appear when every line has a valid rate and quantity.'}</small>
        </p>
      ) : (
        <>
          <table class="totals">
            <tbody>
              <tr>
                <th scope="row">Sub-Total</th>
                <td>{money(t.subtotal)}</td>
              </tr>
              {t.discount > 0 && (
                <tr>
                  <th scope="row">Discount</th>
                  <td>{money(t.discount)}</td>
                </tr>
              )}
              <tr>
                <th scope="row">Taxable Amt.</th>
                <td>{money(t.taxable)}</td>
              </tr>
              <tr>
                <th scope="row">{p.vatLabel}</th>
                <td>{money(t.vat)}</td>
              </tr>
              <tr>
                <th scope="row">
                  <strong>TOTAL</strong>
                </th>
                <td>
                  <strong>{money(t.total)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
          <p>
            <small>In words: {amountInWords(t.total)}.</small>
          </p>
          {t.lines.length > 0 && (
            <p>
              <small>Line amounts (without VAT): {t.lines.map((l) => money(l.amountPaisa)).join(' · ')}</small>
            </p>
          )}
        </>
      )}
    </section>
  );
}

export interface EditorProps {
  id: string;
  form: FormState;
  lines: LineValues[];
  clients: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  totals: Totals | null;
  vatLabel: string;
  indian: boolean;
  notice?: string;
}

export function InvoiceEditor(p: EditorProps) {
  const form = p.form;
  const lines = [...p.lines, blankLine];
  return (
    <>
      <form method="post" action={`/invoices/${p.id}`} id="invoice-form" data-invoice-form>
        <ErrorSummary form={form} />
        {form.errors.issue && (
          <p class="notice error" role="alert">
            {form.errors.issue}
          </p>
        )}
        <div class="grid">
          <Select form={form} name="client_id" label="Client" required options={p.clients.map((c) => [c.id, c.name])} />
          <Select
            form={form}
            name="project_id"
            label="Project"
            placeholder="No project"
            options={p.projects.map((pr) => [pr.id, pr.name])}
            hint="Projects of the saved client. Save after changing the client to see its projects."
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
          <Field form={form} name="vat_percent" label="VAT rate (%)" />
          <Field form={form} name="discount" label="Discount" hint="Same basis as the rates; reduces taxable lines only." />
        </div>
        <Checkbox
          form={form}
          name="vat_not_applicable"
          label="VAT not applicable (all lines without VAT, printed as VAT (N/A))"
        />

        <h2>Lines</h2>
        <div data-lines>
          {lines.map((l, i) => (
            <LineRow line={l} index={i} errors={form.errors} />
          ))}
        </div>
        <template data-line-template>
          <LineRow line={blankLine} index={null} errors={{}} />
        </template>
        <p>
          <button type="button" class="secondary outline" data-add-line>
            Add line
          </button>
        </p>

        <h2>Totals</h2>
        <div
          id="totals"
          hx-post={`/invoices/${p.id}/totals`}
          hx-trigger="input delay:500ms from:#invoice-form, change from:#invoice-form"
          hx-include="#invoice-form"
          hx-target="#totals-panel"
          hx-swap="outerHTML"
        >
          <TotalsPanel totals={p.totals} vatLabel={p.vatLabel} indian={p.indian} />
        </div>

        <div class="grid">
          <Field
            form={form}
            name="due_date"
            label="Due date"
            type="date"
            hint="Optional. Left empty, Settings' default days apply at issue."
          />
        </div>
        <TextArea form={form} name="note_text" label="Note printed on the proforma" rows={2} required />
        <TextArea form={form} name="internal_notes" label="Internal notes (not printed)" rows={2} />

        <div class="actions">
          <button type="submit">Save draft</button>
          <button type="button" class="secondary" data-pdf-preview={`/invoices/${p.id}/document.json`}>
            Preview PDF
          </button>
          <button
            type="submit"
            class="contrast"
            formaction={`/invoices/${p.id}/issue`}
            data-confirm="Issue this proforma? It gets its number now and can no longer be changed."
          >
            Issue proforma
          </button>
        </div>
        <p class="pdf-status" role="status" aria-live="polite"></p>
      </form>
      <form method="post" action={`/invoices/${p.id}/delete`} data-confirm="Delete this draft? This cannot be undone.">
        <button type="submit" class="link-button">
          Delete draft
        </button>
      </form>
    </>
  );
}

// ---------- read-only document ----------

export function DocumentView(p: { doc: DocumentSnapshot }) {
  const d = p.doc;
  return (
    <article class="proforma">
      <header>
        <p>
          <strong>{d.seller.name}</strong>
          <br />
          <small>{d.seller.addressLine}</small>
        </p>
        <h2>{d.title}</h2>
      </header>
      <div class="grid">
        <div>
          <strong>To:</strong>
          <br />
          {d.client.name}
          {d.client.addressLines.map((l) => (
            <>
              <br />
              {l}
            </>
          ))}
          {d.client.pan && (
            <>
              <br />
              PAN: {d.client.pan}
            </>
          )}
        </div>
        <dl class="facts">
          <dt>Invoice no.</dt>
          <dd>{d.number}</dd>
          <dt>Invoice date</dt>
          <dd>{d.invoiceDate}</dd>
          {d.dueDate && (
            <>
              <dt>Due date</dt>
              <dd>{d.dueDate}</dd>
            </>
          )}
        </dl>
      </div>
      <div class="overflow-auto">
        <table>
          <thead>
            <tr>
              <th>Sr No</th>
              <th>Description</th>
              <th class="num">Rate</th>
              <th class="num">Qty</th>
              <th class="num">Amount (NPR)</th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((it, i) => (
              <tr>
                <td>{i + 1}</td>
                <td class="pre">
                  {it.description}
                  {it.meta && (
                    <>
                      <br />
                      <em>{it.meta}</em>
                    </>
                  )}
                </td>
                <td class="num">{it.rate}</td>
                <td class="num">{it.qty}</td>
                <td class="num">{it.amount}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {d.totals.map((t) => (
              <tr>
                <td colspan={4} class="num">
                  {t.bold ? <strong>{t.label}</strong> : t.label}
                </td>
                <td class="num">{t.label === 'TOTAL' ? <strong>{t.value}</strong> : t.value}</td>
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
      <p>
        <strong>In Words:</strong> {d.inWords}
      </p>
      <p>
        <em>*Note: {d.note}</em>
      </p>
    </article>
  );
}

// ---------- list ----------

export function InvoiceRows(p: { rows: InvoiceWithNames[]; indian: boolean; id?: string; select?: boolean }) {
  return (
    <tbody id={p.id}>
      {p.rows.length ? (
        p.rows.map((r) => (
          <tr>
            {p.select && <SelectCell label={`Select ${r.number ?? `draft for ${r.clientName}`}`} />}
            <td>
              <a href={`/invoices/${r.id}`} class="row-link">
                {r.number ?? 'Draft'}
              </a>
            </td>
            <td>{r.clientName}</td>
            <td data-value={r.invoiceDate ?? ''}>{r.invoiceDate ? formatDateShort(r.invoiceDate) : ''}</td>
            <td class="num" data-value={String(r.totalPaisa)} data-export={paisaInput(r.totalPaisa)}>
              {formatPaisa(r.totalPaisa, p.indian)}
            </td>
            <td>
              <StatusPill tone={r.status}>{STATUS_LABELS[r.status]}</StatusPill>
            </td>
          </tr>
        ))
      ) : (
        <EmptyRow colspan={p.select ? 6 : 5}>No proformas found.</EmptyRow>
      )}
    </tbody>
  );
}

export const INVOICE_COLUMNS: Column[] = [
  { label: 'Number', optional: false },
  { label: 'Client' },
  { label: 'Date', sort: 'date' },
  { label: 'Total (NPR)', num: true, sort: 'num' },
  { label: 'Status' },
];
