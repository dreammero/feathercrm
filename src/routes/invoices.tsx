// Proformas: list, draft editor, issue (number + snapshots in one batch), cancel, duplicate (PLAN.md §8, §9, §11).
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry, auditInvoiceIf } from '../audit.ts';
import { activeClients, getClient } from '../db/repo/clients.ts';
import {
  clientSnapshot,
  getInvoice,
  itemsOf,
  listInvoices,
  projectsOfClient,
  sellerSnapshot,
  toDocumentItem,
  sendsOf,
  type InvoiceSend,
  type InvoiceWithNames,
} from '../db/repo/invoices.ts';
import { getProject } from '../db/repo/projects.ts';
import { loadSettings } from '../db/repo/settings.ts';
import { INVOICE_STATUSES, invoiceCounters, invoiceItems, invoices, type InvoiceStatus } from '../db/schema.ts';
import { formatTimestampNpt, todayNpt } from '../domain/clock.ts';
import { addDays, formatDateLong } from '../domain/format.ts';
import { fyOf } from '../domain/fy.ts';
import { ulid } from '../domain/ids.ts';
import { lineRows, parseInvoiceForm, type DraftData, type LineValues, type ParsedInvoiceForm } from '../domain/invoice-form.ts';
import { canSend, canTransition, STATUS_LABELS } from '../domain/invoice-state.ts';
import { computeTotals, formatPercent, formatQty, paisaInput } from '../domain/money.ts';
import { parseNumberFormat } from '../domain/numbering.ts';
import { FormReader, formValues, type FormValues } from '../domain/validate.ts';
import { amountInWords } from '../domain/words.ts';
import { emptyForm, ErrorSummary, Field, Select, TextArea, type FormState } from '../views/form.tsx';
import { DocumentView, InvoiceEditor, InvoiceRows, TotalsPanel } from '../views/invoice.tsx';
import { fragment, isHtmx, Notice, render } from '../views/layout.tsx';
import type { AppEnv } from './env.ts';
import { documentFor } from './invoice-pdf.ts';

type Ctx = Context<AppEnv>;

const isStatus = (v: string | undefined): v is InvoiceStatus => INVOICE_STATUSES.some((s) => s === v);
const vatLabel = (vatNotApplicable: boolean, bps: number) => (vatNotApplicable ? 'VAT (N/A)' : `VAT (${formatPercent(bps)}%)`);

// ---------- loading and saving drafts ----------

async function loadInvoice(c: Ctx) {
  return getInvoice(c.get('deps').db, c.req.param('id') ?? '');
}

function invoiceToForm(inv: InvoiceWithNames): FormValues {
  return {
    client_id: inv.clientId,
    project_id: inv.projectId ?? '',
    vat_mode: inv.vatMode,
    vat_percent: formatPercent(inv.vatBps),
    vat_not_applicable: inv.vatNotApplicable ? 'on' : '',
    discount: inv.discountInputPaisa ? paisaInput(inv.discountInputPaisa) : '',
    due_date: inv.dueDate ?? '',
    note_text: inv.noteText,
    internal_notes: inv.internalNotes ?? '',
  };
}

async function storedLines(c: Ctx, id: string): Promise<LineValues[]> {
  return (await itemsOf(c.get('deps').db, id)).map((i) => ({
    description: i.description,
    period_from: i.periodFrom ?? '',
    period_to: i.periodTo ?? '',
    reference: i.reference ?? '',
    taxable: i.taxable ? '1' : '0',
    rate: paisaInput(i.rateInputPaisa),
    qty: formatQty(i.qtyMilli),
  }));
}

async function parseRequest(c: Ctx): Promise<ParsedInvoiceForm> {
  const body = await c.req.parseBody({ all: true });
  return parseInvoiceForm(formValues(body), lineRows(body));
}

/** Header checks that need the database: the client exists, and the project (if any) belongs to it. */
async function checkParties(c: Ctx, parsed: ParsedInvoiceForm) {
  if (!parsed.data) return;
  const db = c.get('deps').db;
  const client = await getClient(db, parsed.data.clientId);
  if (!client) parsed.errors.client_id = 'Client: choose a client from the list.';
  if (parsed.data.projectId) {
    const project = await getProject(db, parsed.data.projectId);
    if (!project || project.clientId !== parsed.data.clientId)
      parsed.errors.project_id = 'Project: choose a project of this client.';
  }
  if (Object.keys(parsed.errors).length) parsed.data = null;
}

function totalsOf(data: DraftData) {
  return computeTotals({
    mode: data.vatMode,
    vatBps: data.vatBps,
    vatNotApplicable: data.vatNotApplicable,
    discountPaisa: data.discountInputPaisa,
    lines: data.items.map((i) => ({ ratePaisa: i.rateInputPaisa, qtyMilli: i.qtyMilli, taxable: i.taxable })),
  });
}

/** Header, totals and line inserts for a draft; `existing` replaces the stored lines of a saved draft. */
function draftStatements(c: Ctx, id: string, data: DraftData, existing: { createdBy?: string }) {
  const { db, clock } = c.get('deps');
  const now = clock.now().toISOString();
  const t = totalsOf(data);
  const { items, ...header } = data;
  const columns = {
    ...header,
    subtotalPaisa: t.subtotal,
    discountPaisa: t.discount,
    taxablePaisa: t.taxable,
    vatPaisa: t.vat,
    totalPaisa: t.total,
    amountInWords: amountInWords(t.total),
    updatedAt: now,
  };
  const lines = items.map((item, i) =>
    db.insert(invoiceItems).values({
      id: ulid(),
      invoiceId: id,
      position: i + 1,
      ...item,
      ratePaisa: t.lines[i]?.ratePaisa ?? 0,
      amountPaisa: t.lines[i]?.amountPaisa ?? 0,
      createdAt: now,
      updatedAt: now,
    }),
  );
  if (existing.createdBy)
    return [db.insert(invoices).values({ id, ...columns, createdBy: existing.createdBy, createdAt: now }), ...lines] as const;
  return [
    db
      .update(invoices)
      .set(columns)
      .where(and(eq(invoices.id, id), eq(invoices.status, 'draft'))),
    db.delete(invoiceItems).where(eq(invoiceItems.invoiceId, id)),
    ...lines,
  ] as const;
}

/** Statements that replace a draft's header, totals and lines. Only touch drafts (the triggers enforce it too). */
const saveStatements = (c: Ctx, id: string, data: DraftData) => draftStatements(c, id, data, {});

/** Fingerprint of what a save would store, to audit only real changes. */
const fingerprint = (d: DraftData) => JSON.stringify(d);

async function storedDraft(c: Ctx, inv: InvoiceWithNames): Promise<DraftData> {
  const items = (await itemsOf(c.get('deps').db, inv.id)).map(toDocumentItem);
  return {
    clientId: inv.clientId,
    projectId: inv.projectId,
    vatMode: inv.vatMode,
    vatBps: inv.vatBps,
    vatNotApplicable: inv.vatNotApplicable,
    discountInputPaisa: inv.discountInputPaisa,
    dueDate: inv.dueDate,
    noteText: inv.noteText,
    internalNotes: inv.internalNotes,
    items,
  };
}

// ---------- pages ----------

async function editorPage(
  c: Ctx,
  inv: InvoiceWithNames,
  parsed?: ParsedInvoiceForm,
  issueError?: string,
  status: 200 | 422 = 200,
) {
  const deps = c.get('deps');
  const settings = await loadSettings(deps);
  const values = parsed?.values ?? invoiceToForm(inv);
  const lines = parsed?.lines ?? (await storedLines(c, inv.id));
  const errors = { ...(parsed?.errors ?? {}), ...(issueError ? { issue: issueError } : {}) };
  const clients = await activeClients(deps.db);
  if (!clients.some((cl) => cl.id === inv.clientId)) clients.push({ id: inv.clientId, name: `${inv.clientName} (archived)` });
  const preview = parsed ?? parseInvoiceForm(values, lines);
  const title = `Draft proforma for ${inv.clientName}`;
  return render(
    c,
    title,
    <>
      <nav aria-label="breadcrumb">
        <ul>
          <li>
            <a href="/invoices">Proformas</a>
          </li>
          <li>Draft</li>
        </ul>
      </nav>
      <h1>{title}</h1>
      <InvoiceEditor
        id={inv.id}
        form={{ values, errors }}
        lines={lines}
        clients={clients}
        projects={await projectsOfClient(deps.db, inv.clientId)}
        totals={preview.totals}
        vatLabel={vatLabel(!!values.vat_not_applicable, preview.data?.vatBps ?? inv.vatBps)}
        indian={settings.indianGrouping}
      />
      <p>
        <a href={`/audit?entity=invoice&id=${inv.id}`}>History</a>
      </p>
      <script src="/pdf.js" defer></script>
    </>,
    status,
  );
}

function CancelForm(p: { id: string; form: FormState }) {
  return (
    <details open={!!p.form.errors.reason}>
      <summary role="button" class="secondary outline">
        Cancel proforma
      </summary>
      <form method="post" action={`/invoices/${p.id}/cancel`} data-confirm="Cancel this proforma? Its number stays used.">
        <TextArea form={p.form} name="reason" label="Reason" rows={2} required />
        <button type="submit" class="secondary">
          Cancel proforma
        </button>
      </form>
    </details>
  );
}

function PaidForm(p: { id: string; form: FormState }) {
  return (
    <details open={!!p.form.errors.paid_on}>
      <summary role="button" class="secondary outline">
        Mark paid
      </summary>
      <form
        method="post"
        action={`/invoices/${p.id}/paid`}
        data-confirm="Mark this proforma paid? Paid proformas cannot be cancelled."
      >
        <Field form={p.form} name="paid_on" label="Payment date" type="date" required />
        <button type="submit">Mark paid</button>
      </form>
    </details>
  );
}

function ConvertForm(p: { id: string; form: FormState }) {
  return (
    <details open={Object.keys(p.form.errors).length > 0}>
      <summary role="button" class="secondary outline">
        Mark converted
      </summary>
      <form
        method="post"
        action={`/invoices/${p.id}/convert`}
        data-confirm="Record these details and mark the proforma converted?"
      >
        <div class="grid">
          <Field form={p.form} name="tax_invoice_no" label="Tax invoice no." required />
          <Field form={p.form} name="tax_invoice_date" label="Tax invoice date" type="date" required />
        </div>
        <p>
          <small>For reconciliation only: the document itself stays a proforma.</small>
        </p>
        <button type="submit">Mark converted</button>
      </form>
    </details>
  );
}

function SendHistory(p: { sends: InvoiceSend[] }) {
  if (!p.sends.length) return null;
  return (
    <section>
      <h2>Emails</h2>
      <div class="overflow-auto">
        <table>
          <thead>
            <tr>
              <th>Sent</th>
              <th>To</th>
              <th>Subject</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {p.sends.map((m) => (
              <tr>
                <td>{formatTimestampNpt(m.sentAt)}</td>
                <td>
                  {m.toEmail}
                  {m.cc && (
                    <>
                      <br />
                      <small>Cc: {m.cc}</small>
                    </>
                  )}
                </td>
                <td>{m.subject}</td>
                <td>{m.sentBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface ViewOptions {
  forms?: { cancel?: FormState; paid?: FormState; convert?: FormState };
  status?: 200 | 409 | 422;
  notice?: string;
}

async function viewPage(c: Ctx, inv: InvoiceWithNames, opts: ViewOptions = {}) {
  const deps = c.get('deps');
  const [doc, sends] = await Promise.all([documentFor(deps, inv), sendsOf(deps.db, inv.id)]);
  const today = todayNpt(deps.clock.now());
  const forms = opts.forms ?? {};
  return render(
    c,
    `${inv.number ?? 'Proforma'} · ${inv.clientName}`,
    <>
      <nav aria-label="breadcrumb">
        <ul>
          <li>
            <a href="/invoices">Proformas</a>
          </li>
          <li>{inv.number}</li>
        </ul>
      </nav>
      <hgroup class="page-head">
        <h1>
          {inv.number} <span class={`status status-${inv.status}`}>{STATUS_LABELS[inv.status]}</span>
        </h1>
        <div class="actions">
          {inv.pdfKey && (
            <a href={`/invoices/${inv.id}/pdf`} role="button" class="secondary">
              Open PDF
            </a>
          )}
          {inv.pdfKey && canSend(inv.status) && (
            <a href={`/invoices/${inv.id}/send`} role="button">
              {sends.length ? 'Email again' : 'Email proforma'}
            </a>
          )}
          <form method="post" action={`/invoices/${inv.id}/duplicate`}>
            <button type="submit" class="secondary outline">
              Duplicate as draft
            </button>
          </form>
        </div>
      </hgroup>
      {opts.notice && <Notice kind="error">{opts.notice}</Notice>}
      {!inv.pdfKey && (
        <p class="notice" data-pdf-generate={inv.id} role="status" aria-live="polite">
          <span data-pdf-message>Creating the PDF…</span>{' '}
          <button type="button" class="link-button" data-pdf-retry hidden>
            Generate PDF
          </button>
        </p>
      )}
      {inv.status === 'cancelled' && (
        <p class="notice error">
          Cancelled: {inv.cancelReason} ({inv.cancelledBy})
        </p>
      )}
      <p>
        <a href={`/clients/${inv.clientId}`}>{inv.clientName}</a>
        {inv.projectName && (
          <>
            {' · '}
            <a href={`/projects/${inv.projectId}`}>{inv.projectName}</a>
          </>
        )}
        {' · '}issued by {inv.issuedBy}
        {inv.paidAt && (
          <>
            {' · '}paid on {formatDateLong(inv.paidAt)} ({inv.paidBy})
          </>
        )}
      </p>
      {inv.taxInvoiceNo && (
        <dl class="facts">
          <dt>Tax invoice no.</dt>
          <dd>{inv.taxInvoiceNo}</dd>
          <dt>Tax invoice date</dt>
          <dd>{inv.taxInvoiceDate ? formatDateLong(inv.taxInvoiceDate) : ''}</dd>
        </dl>
      )}
      <DocumentView doc={doc} />
      <div class="lifecycle">
        {canTransition(inv.status, 'paid') && <PaidForm id={inv.id} form={forms.paid ?? emptyForm({ paid_on: today })} />}
        {canTransition(inv.status, 'converted') && <ConvertForm id={inv.id} form={forms.convert ?? emptyForm()} />}
        {canTransition(inv.status, 'cancelled') && <CancelForm id={inv.id} form={forms.cancel ?? emptyForm()} />}
      </div>
      <SendHistory sends={sends} />
      {inv.internalNotes && (
        <p class="pre">
          <small>Internal notes: {inv.internalNotes}</small>
        </p>
      )}
      <p>
        <a href={`/audit?entity=invoice&id=${inv.id}`}>History</a>
      </p>
      <script src="/pdf.js" defer></script>
    </>,
    opts.status ?? 200,
  );
}

function notDraft(c: Ctx, inv: InvoiceWithNames) {
  return viewPage(c, inv, {
    status: 409,
    notice: `This proforma is ${STATUS_LABELS[inv.status].toLowerCase()} and can no longer be changed.`,
  });
}

/** 409 for a status change the state machine does not allow from the current status. */
function refused(c: Ctx, inv: InvoiceWithNames, action: string) {
  return viewPage(c, inv, {
    status: 409,
    notice: `A ${STATUS_LABELS[inv.status].toLowerCase()} proforma cannot be ${action}.`,
  });
}

/** A required date on or before today (Nepal time). */
function pastDate(f: FormReader, name: string, label: string, today: string): string {
  const v = f.date(name, label);
  if (!v) f.check(name, `${label} is required.`);
  else if (v > today) f.check(name, `${label} cannot be in the future.`);
  return v ?? '';
}

function NewInvoiceForm(p: { form: FormState; clients: { id: string; name: string }[] }) {
  return (
    <form method="post" action="/invoices">
      <ErrorSummary form={p.form} />
      <Select
        form={p.form}
        name="client_id"
        label="Client"
        required
        placeholder="Choose a client"
        options={p.clients.map((c) => [c.id, c.name])}
      />
      <input type="hidden" name="project_id" value={p.form.values.project_id ?? ''} />
      <button type="submit">Create draft</button>
    </form>
  );
}

// ---------- routes ----------

export const invoiceRoutes = new Hono<AppEnv>()
  .get('/invoices', async (c) => {
    const deps = c.get('deps');
    const clientId = c.req.query('client') ?? '';
    const status = c.req.query('status');
    const rows = await listInvoices(deps.db, { clientId: clientId || undefined, status: isStatus(status) ? status : undefined });
    const indian = (await loadSettings(deps)).indianGrouping;
    if (isHtmx(c)) return fragment(c, <InvoiceRows rows={rows} indian={indian} id="invoice-rows" />);
    const clients = await activeClients(deps.db);
    const filters = emptyForm({ client: clientId, status: isStatus(status) ? status : '' });
    return render(
      c,
      'Proformas',
      <>
        <hgroup class="page-head">
          <h1>Proformas</h1>
          <a href={clientId ? `/invoices/new?client=${clientId}` : '/invoices/new'} role="button">
            New proforma
          </a>
        </hgroup>
        <form
          method="get"
          action="/invoices"
          class="grid filters"
          hx-get="/invoices"
          hx-trigger="change"
          hx-target="#invoice-rows"
          hx-swap="outerHTML"
        >
          <Select
            form={filters}
            name="client"
            label="Client"
            placeholder="All clients"
            options={clients.map((cl) => [cl.id, cl.name])}
          />
          <Select
            form={filters}
            name="status"
            label="Status"
            placeholder="Any status"
            options={INVOICE_STATUSES.map((s) => [s, STATUS_LABELS[s]])}
          />
          <noscript>
            <button type="submit">Filter</button>
          </noscript>
        </form>
        <div class="overflow-auto">
          <table class="striped">
            <thead>
              <tr>
                <th>Number</th>
                <th>Client</th>
                <th>Date</th>
                <th class="num">Total (NPR)</th>
                <th>Status</th>
              </tr>
            </thead>
            <InvoiceRows rows={rows} indian={indian} id="invoice-rows" />
          </table>
        </div>
      </>,
    );
  })
  .get('/invoices/new', async (c) => {
    const clients = await activeClients(c.get('deps').db);
    const form = emptyForm({ client_id: c.req.query('client') ?? '', project_id: c.req.query('project') ?? '' });
    return render(
      c,
      'New proforma',
      <>
        <h1>New proforma</h1>
        <NewInvoiceForm form={form} clients={clients} />
      </>,
    );
  })
  .post('/invoices', async (c) => {
    const deps = c.get('deps');
    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const clientId = f.text('client_id', 'Client');
    const client = clientId ? await getClient(deps.db, clientId) : undefined;
    if (clientId && !client) f.check('client_id', 'Client: choose a client from the list.');
    if (client?.archivedAt) f.check('client_id', 'Client is archived: unarchive it first to bill it.');
    const project = values.project_id ? await getProject(deps.db, values.project_id) : undefined;
    if (!f.ok || !client) {
      const clients = await activeClients(deps.db);
      return render(c, 'New proforma', <NewInvoiceForm form={{ values, errors: f.errors }} clients={clients} />, 422);
    }
    const settings = await loadSettings(deps);
    const id = ulid();
    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    await deps.db.batch([
      deps.db.insert(invoices).values({
        id,
        clientId: client.id,
        projectId: project?.clientId === client.id ? project.id : null,
        vatBps: settings.defaultVatBps,
        noteText: settings.defaultNote,
        amountInWords: amountInWords(0),
        createdBy: user,
        createdAt: now,
        updatedAt: now,
      }),
      auditEntry(deps, user, 'invoice', id, 'create', { client_id: client.id }),
    ]);
    return c.redirect(`/invoices/${id}`, 303);
  })
  .get('/invoices/:id', async (c) => {
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    return inv.status === 'draft' ? editorPage(c, inv) : viewPage(c, inv);
  })
  .post('/invoices/:id/totals', async (c) => {
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    const parsed = await parseRequest(c);
    const indian = (await loadSettings(c.get('deps'))).indianGrouping;
    const problem =
      parsed.errors.discount ?? (Object.keys(parsed.errors).length ? 'Fix the highlighted values to see the totals.' : undefined);
    return fragment(
      c,
      <TotalsPanel
        totals={parsed.totals}
        vatLabel={vatLabel(!!parsed.values.vat_not_applicable, parsed.data?.vatBps ?? inv.vatBps)}
        indian={indian}
        problem={problem}
      />,
    );
  })
  .post('/invoices/:id', async (c) => {
    const deps = c.get('deps');
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    if (inv.status !== 'draft') return notDraft(c, inv);
    const parsed = await parseRequest(c);
    await checkParties(c, parsed);
    if (!parsed.data) return editorPage(c, inv, parsed, undefined, 422);
    const changed = fingerprint(parsed.data) !== fingerprint(await storedDraft(c, inv));
    if (changed) {
      await deps.db.batch([
        ...saveStatements(c, inv.id, parsed.data),
        auditEntry(deps, c.get('user').email, 'invoice', inv.id, 'update', {
          lines: parsed.data.items.length,
          total_paisa: parsed.totals?.total,
        }),
      ]);
    }
    return c.redirect(`/invoices/${inv.id}`, 303);
  })
  .post('/invoices/:id/issue', async (c) => {
    const deps = c.get('deps');
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    if (inv.status !== 'draft') return notDraft(c, inv);

    // Issue from the editor saves the submitted form in the same batch; a bare POST issues what is stored.
    const body = await c.req.parseBody({ all: true });
    const submitted = 'client_id' in body;
    let data: DraftData;
    if (submitted) {
      const parsed = parseInvoiceForm(formValues(body), lineRows(body));
      await checkParties(c, parsed);
      if (!parsed.data) return editorPage(c, inv, parsed, undefined, 422);
      data = parsed.data;
    } else data = await storedDraft(c, inv);

    const client = await getClient(deps.db, data.clientId);
    const problem = !data.items.length
      ? 'Add at least one line before issuing.'
      : client?.archivedAt
        ? 'The client is archived: unarchive it before issuing.'
        : null;
    if (problem || !client) {
      const parsed = submitted ? parseInvoiceForm(formValues(body), lineRows(body)) : undefined;
      return editorPage(c, inv, parsed, problem ?? 'Client not found.', 422);
    }

    const settings = await loadSettings(deps);
    const format = parseNumberFormat(settings.numberFormat);
    if (!format.ok) return editorPage(c, inv, undefined, `The number format in Settings is invalid: ${format.error}`, 422);
    const now = deps.clock.now().toISOString();
    const today = todayNpt(deps.clock.now());
    const fy = fyOf(today);
    const user = c.get('user').email;
    const f = format.value;
    const nextSeq = sql`(SELECT next_seq FROM invoice_counters WHERE fy = ${fy})`;
    const dueDate = data.dueDate ?? (settings.defaultDueDays !== null ? addDays(today, settings.defaultDueDays) : null);

    const results = (await deps.db.batch([
      ...saveStatements(c, inv.id, { ...data, dueDate }),
      deps.db.insert(invoiceCounters).values({ fy, nextSeq: 1 }).onConflictDoNothing(),
      deps.db
        .update(invoices)
        .set({
          status: 'issued',
          fy,
          seq: nextSeq,
          number: sql`${f.before} || ${fy} || ${f.between} || printf('%0' || ${f.pad} || 'd', ${nextSeq}) || ${f.after}`,
          invoiceDate: today,
          issuedAt: now,
          issuedBy: user,
          sellerSnapshotJson: JSON.stringify(sellerSnapshot(settings)),
          clientSnapshotJson: JSON.stringify(clientSnapshot(client)),
          updatedAt: now,
        })
        .where(and(eq(invoices.id, inv.id), eq(invoices.status, 'draft')))
        .returning({ number: invoices.number }),
      // Advance the counter only if this invoice took its current value (so a lost race changes nothing).
      deps.db
        .update(invoiceCounters)
        .set({ nextSeq: sql`${invoiceCounters.nextSeq} + 1` })
        .where(
          and(
            eq(invoiceCounters.fy, fy),
            sql`EXISTS (SELECT 1 FROM invoices WHERE id = ${inv.id} AND fy = ${fy} AND seq = ${invoiceCounters.nextSeq})`,
          ),
        ),
      auditInvoiceIf(
        deps,
        user,
        inv.id,
        'issue',
        sql`json_object('number', ${invoices.number}, 'total_paisa', ${invoices.totalPaisa})`,
        sql`${invoices.issuedAt} = ${now} AND changes() = 1`,
      ),
    ])) as unknown[];
    const issued = results[results.length - 3] as { number: string }[];
    if (!issued.length) {
      const now2 = await loadInvoice(c);
      return now2 ? notDraft(c, now2) : c.notFound();
    }
    return c.redirect(`/invoices/${inv.id}`, 303);
  })
  .post('/invoices/:id/delete', async (c) => {
    const deps = c.get('deps');
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    if (inv.status !== 'draft') return notDraft(c, inv);
    await deps.db.batch([
      deps.db.delete(invoices).where(and(eq(invoices.id, inv.id), eq(invoices.status, 'draft'))),
      auditEntry(deps, c.get('user').email, 'invoice', inv.id, 'delete', {
        client_id: inv.clientId,
        total_paisa: inv.totalPaisa,
      }),
    ]);
    return c.redirect('/invoices', 303);
  })
  .post('/invoices/:id/cancel', async (c) => {
    const deps = c.get('deps');
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    if (!canTransition(inv.status, 'cancelled')) return refused(c, inv, 'cancelled');
    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const reason = f.text('reason', 'Reason', { max: 500 });
    if (!f.ok) return viewPage(c, inv, { forms: { cancel: { values, errors: f.errors } }, status: 422 });
    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    await deps.db.batch([
      deps.db
        .update(invoices)
        .set({ status: 'cancelled', cancelledAt: now, cancelledBy: user, cancelReason: reason, updatedAt: now })
        .where(and(eq(invoices.id, inv.id), inArray(invoices.status, ['issued', 'sent']))),
      auditEntry(deps, user, 'invoice', inv.id, 'cancel', { number: inv.number, reason }),
    ]);
    return c.redirect(`/invoices/${inv.id}`, 303);
  })
  .post('/invoices/:id/paid', async (c) => {
    const deps = c.get('deps');
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    if (!canTransition(inv.status, 'paid')) return refused(c, inv, 'marked paid');
    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const paidOn = pastDate(f, 'paid_on', 'Payment date', todayNpt(deps.clock.now()));
    if (!f.ok) return viewPage(c, inv, { forms: { paid: { values, errors: f.errors } }, status: 422 });
    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    await deps.db.batch([
      deps.db
        .update(invoices)
        .set({ status: 'paid', paidAt: paidOn, paidBy: user, updatedAt: now })
        .where(and(eq(invoices.id, inv.id), inArray(invoices.status, ['issued', 'sent']))),
      auditInvoiceIf(
        deps,
        user,
        inv.id,
        'paid',
        sql`json_object('number', ${inv.number}, 'paid_on', ${paidOn})`,
        sql`changes() = 1`,
      ),
    ]);
    return c.redirect(`/invoices/${inv.id}`, 303);
  })
  .post('/invoices/:id/convert', async (c) => {
    const deps = c.get('deps');
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    if (!canTransition(inv.status, 'converted')) return refused(c, inv, 'marked converted before it is paid');
    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const no = f.text('tax_invoice_no', 'Tax invoice no.', { max: 50 });
    const date = pastDate(f, 'tax_invoice_date', 'Tax invoice date', todayNpt(deps.clock.now()));
    if (!f.ok) return viewPage(c, inv, { forms: { convert: { values, errors: f.errors } }, status: 422 });
    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    await deps.db.batch([
      deps.db
        .update(invoices)
        .set({ status: 'converted', taxInvoiceNo: no, taxInvoiceDate: date, updatedAt: now })
        .where(and(eq(invoices.id, inv.id), eq(invoices.status, 'paid'))),
      auditInvoiceIf(
        deps,
        user,
        inv.id,
        'convert',
        sql`json_object('number', ${inv.number}, 'tax_invoice_no', ${no}, 'tax_invoice_date', ${date})`,
        sql`changes() = 1`,
      ),
    ]);
    return c.redirect(`/invoices/${inv.id}`, 303);
  })
  .post('/invoices/:id/duplicate', async (c) => {
    const deps = c.get('deps');
    const inv = await loadInvoice(c);
    if (!inv) return c.notFound();
    const source = await storedDraft(c, inv);
    const id = ulid();
    const user = c.get('user').email;
    await deps.db.batch([
      ...draftStatements(c, id, { ...source, dueDate: null }, { createdBy: user }),
      auditEntry(deps, user, 'invoice', id, 'duplicate', { source_id: inv.id, source_number: inv.number }),
    ]);
    return c.redirect(`/invoices/${id}`, 303);
  });
