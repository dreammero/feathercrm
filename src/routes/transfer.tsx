// Export every record as CSV, and import clients and projects from CSV. Proformas are export-only: issued
// proformas are numbered and frozen (PLAN.md §8, §9), so a file never creates one.
//
// An import is all or nothing: every row is checked first, then all rows go in with one INSERT … SELECT FROM
// json_each(?) per table, in one batch with their audit rows. Two statements whatever the row count, which keeps
// the request inside D1's 50 queries and 100 bound parameters per statement on Workers Free.
import { asc, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditLog, clients, invoices, PROJECT_STATUSES, projects } from '../db/schema.ts';
import { todayNpt } from '../domain/clock.ts';
import { csvRecords, toCsv, type CsvRecord, type CsvValue } from '../domain/csv.ts';
import { ulid } from '../domain/ids.ts';
import { paisaInput } from '../domain/money.ts';
import { FormReader } from '../domain/validate.ts';
import { Icon } from '../views/icons.tsx';
import { render } from '../views/layout.tsx';
import { parseClient } from './clients.tsx';
import type { AppEnv } from './env.ts';
import { STATUS_LABELS as PROJECT_STATUS_LABELS } from './projects.tsx';

type Ctx = Context<AppEnv>;

export const MAX_IMPORT_ROWS = 500;
export const MAX_IMPORT_BYTES = 256 * 1024;
/** Export all stops here; past it, the request would no longer fit the Free plan's CPU time. */
const MAX_EXPORT_ROWS = 5000;

const CLIENT_COLUMNS = ['name', 'address', 'pan_vat', 'billing_email', 'phone', 'website', 'notes'] as const;
const PROJECT_COLUMNS = ['client', 'name', 'status', 'start_date', 'end_date', 'notes'] as const;
const INVOICE_COLUMNS = [
  'number',
  'status',
  'client',
  'project',
  'invoice_date',
  'due_date',
  'subtotal',
  'discount',
  'taxable',
  'vat',
  'total',
  'paid_on',
  'tax_invoice_no',
  'tax_invoice_date',
] as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function csvResponse(c: Ctx, name: string, header: readonly string[], rows: CsvValue[][]) {
  const today = todayNpt(c.get('deps').clock.now());
  return c.body(toCsv(header, rows), 200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="${name}-${today}.csv"`,
    'cache-control': 'no-store',
  });
}

// ---------- reading the upload ----------

type Upload = { ok: true; header: string[]; records: CsvRecord[] } | { ok: false; error: string };

async function readUpload(c: Ctx, required: readonly string[]): Promise<Upload> {
  const file = (await c.req.parseBody()).file;
  if (!(file instanceof File) || !file.size) return { ok: false, error: 'Choose a CSV file to import.' };
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: 'The file must be at most 256 KB.' };
  const { header, records } = csvRecords(await file.text());
  const missing = required.find((col) => !header.includes(col));
  if (missing) return { ok: false, error: `The file needs a "${missing}" column in its first row.` };
  if (!records.length) return { ok: false, error: 'The file has no rows below its header.' };
  if (records.length > MAX_IMPORT_ROWS)
    return { ok: false, error: `A file can have at most ${MAX_IMPORT_ROWS} rows; split it and import each part.` };
  return { ok: true, header, records };
}

interface Outcome {
  imported: number;
  skipped: string[];
  ignored: string[];
}

// ---------- views ----------

interface ImportProps {
  noun: 'client' | 'project';
  list: string;
  columns: readonly { name: string; note: string }[];
  outcome?: Outcome;
  errors?: string[];
}

function ImportPage(p: ImportProps) {
  const nouns = `${p.noun}s`;
  const title = `Import ${nouns}`;
  return (
    <>
      <nav aria-label="breadcrumb">
        <ul>
          <li>
            <a href={p.list}>{p.noun === 'client' ? 'Clients' : 'Projects'}</a>
          </li>
          <li>Import</li>
        </ul>
      </nav>
      <hgroup class="page-head">
        <div>
          <h1>{title}</h1>
          <p class="page-sub">
            A CSV file with a header row, at most {MAX_IMPORT_ROWS} rows and 256 KB. Nothing is imported until every row is valid.
          </p>
        </div>
        <a href={`${p.list}/export.csv`} role="button" class="secondary outline" download>
          <Icon name="download" />
          Export all {nouns}
        </a>
      </hgroup>
      {p.outcome && <ImportOutcome noun={p.noun} list={p.list} outcome={p.outcome} />}
      {p.errors && (
        <div class="notice error" role="alert">
          <p>
            <strong>Nothing was imported.</strong> Fix {p.errors.length === 1 ? 'this' : 'these'} in the file and upload it again:
          </p>
          <ul>
            {p.errors.slice(0, 50).map((e) => (
              <li>{e}</li>
            ))}
            {p.errors.length > 50 && <li>…and {p.errors.length - 50} more.</li>}
          </ul>
        </div>
      )}
      <div class="split">
        <section class="card">
          <h2>Upload a file</h2>
          <form method="post" action={`${p.list}/import`} enctype="multipart/form-data" data-submit-once>
            <label class="dropzone">
              <Icon name="upload" />
              <span>
                <strong>Choose a CSV file</strong>
                <small>Exported from Feather, Excel, LibreOffice or Google Sheets.</small>
              </span>
              <input type="file" name="file" accept=".csv,text/csv" required />
            </label>
            <button type="submit">
              <Icon name="upload" />
              Import {nouns}
            </button>
          </form>
        </section>
        <section class="card">
          <h2>Columns</h2>
          <p>
            <small>Upper or lower case both work. Other columns are ignored.</small>
          </p>
          <dl class="columns-list">
            {p.columns.map((col) => (
              <>
                <dt>
                  <code>{col.name}</code>
                </dt>
                <dd>{col.note}</dd>
              </>
            ))}
          </dl>
        </section>
      </div>
    </>
  );
}

function ImportOutcome(p: { noun: string; list: string; outcome: Outcome }) {
  const { imported, skipped, ignored } = p.outcome;
  return (
    <div class="notice" role="status">
      <p>
        <strong>Imported {plural(imported, p.noun)}.</strong> <a href={p.list}>Back to the list</a>
      </p>
      {skipped.length > 0 && (
        <>
          <p>Skipped {plural(skipped.length, 'row')} that already exist:</p>
          <ul>
            {skipped.map((s) => (
              <li>{s}</li>
            ))}
          </ul>
        </>
      )}
      {ignored.length > 0 && <p>Ignored columns: {ignored.join(', ')}.</p>}
    </div>
  );
}

const CLIENT_HELP = [
  { name: 'name', note: 'Required. A client whose name already exists is skipped.' },
  { name: 'address', note: 'Printed in the proforma’s To: block.' },
  { name: 'pan_vat', note: '9 digits, optional.' },
  { name: 'billing_email', note: 'Optional.' },
  { name: 'phone', note: 'Optional.' },
  { name: 'website', note: 'Optional.' },
  { name: 'notes', note: 'Internal, optional.' },
];

const PROJECT_HELP = [
  { name: 'client', note: 'Required: the name of an active client.' },
  { name: 'name', note: 'Required. A project the client already has is skipped.' },
  { name: 'status', note: 'lead, active, paused or done. Empty means lead.' },
  { name: 'start_date', note: 'YYYY-MM-DD, optional.' },
  { name: 'end_date', note: 'YYYY-MM-DD, optional, on or after the start date.' },
  { name: 'notes', note: 'Internal, optional.' },
];

function importPage(c: Ctx, props: ImportProps, status: 200 | 422 = 200) {
  return render(c, `Import ${props.noun}s`, <ImportPage {...props} />, status);
}

const ignoredColumns = (header: string[], known: readonly string[]) => header.filter((h) => h && !known.includes(h));

/** Rows whose key repeats one already stored or one earlier in the file. */
function dedupe<T>(rows: T[], key: (r: T) => string, existing: Set<string>, describe: (r: T) => string) {
  const seen = new Set(existing);
  const fresh: T[] = [];
  const skipped: string[] = [];
  for (const r of rows) {
    const k = key(r);
    if (seen.has(k)) skipped.push(describe(r));
    else {
      seen.add(k);
      fresh.push(r);
    }
  }
  return { fresh, skipped };
}

/** A field of the json_each row, as a column of the INSERT … SELECT. Keys are this file's own constants. */
const field = (key: string) => sql<string | null>`json_extract(value, ${sql.raw(`'$.${key}'`)})`;

/** INSERT … SELECT FROM json_each(?) for the rows, and one audit row each: two statements for the batch. */
function insertStatements(c: Ctx, table: 'clients' | 'projects', rows: { id: string; name: string }[]) {
  const { db, clock } = c.get('deps');
  const now = clock.now().toISOString();
  const each = sql`json_each(${JSON.stringify(rows)})`;
  const stamps = { createdAt: sql<string>`${now}`.as('created_at'), updatedAt: sql<string>`${now}`.as('updated_at') };
  const insert =
    table === 'clients'
      ? db.insert(clients).select(
          db
            .select({
              id: field('id').as('id'),
              name: field('name').as('name'),
              address: field('address').as('address'),
              panVat: field('pan_vat').as('pan_vat'),
              billingEmail: field('billing_email').as('billing_email'),
              phone: field('phone').as('phone'),
              website: field('website').as('website'),
              notes: field('notes').as('notes'),
              archivedAt: sql<null>`NULL`.as('archived_at'),
              ...stamps,
            })
            .from(each),
        )
      : db.insert(projects).select(
          db
            .select({
              id: field('id').as('id'),
              clientId: field('client_id').as('client_id'),
              name: field('name').as('name'),
              status: field('status').as('status'),
              startDate: field('start_date').as('start_date'),
              endDate: field('end_date').as('end_date'),
              notes: field('notes').as('notes'),
              ...stamps,
            })
            .from(each),
        );
  const audits = rows.map((r) => ({ id: r.id, audit_id: ulid(), details: JSON.stringify({ name: r.name }) }));
  const audit = db.insert(auditLog).select(
    db
      .select({
        id: field('audit_id').as('id'),
        at: sql<string>`${now}`.as('at'),
        actorEmail: sql<string>`${c.get('user').email}`.as('actor_email'),
        entityType: sql<string>`${table === 'clients' ? 'client' : 'project'}`.as('entity_type'),
        entityId: field('id').as('entity_id'),
        action: sql<string>`'import'`.as('action'),
        detailsJson: field('details').as('details_json'),
      })
      .from(sql`json_each(${JSON.stringify(audits)})`),
  );
  return [insert, audit] as const;
}

// ---------- routes ----------

export const transferRoutes = new Hono<AppEnv>()
  .get('/clients/export.csv', async (c) => {
    const rows = await c
      .get('deps')
      .db.select()
      .from(clients)
      .orderBy(sql`${clients.name} COLLATE NOCASE`)
      .limit(MAX_EXPORT_ROWS);
    return csvResponse(
      c,
      'clients',
      [...CLIENT_COLUMNS, 'archived'],
      rows.map((r) => [r.name, r.address, r.panVat, r.billingEmail, r.phone, r.website, r.notes, r.archivedAt ? 'yes' : '']),
    );
  })
  .get('/projects/export.csv', async (c) => {
    const rows = await c
      .get('deps')
      .db.select({ project: projects, clientName: clients.name })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .orderBy(sql`${clients.name} COLLATE NOCASE`, sql`${projects.name} COLLATE NOCASE`)
      .limit(MAX_EXPORT_ROWS);
    return csvResponse(
      c,
      'projects',
      PROJECT_COLUMNS,
      rows.map(({ project: p, clientName }) => [clientName, p.name, p.status, p.startDate, p.endDate, p.notes]),
    );
  })
  .get('/invoices/export.csv', async (c) => {
    const rows = await c
      .get('deps')
      .db.select({ invoice: invoices, clientName: clients.name, projectName: projects.name })
      .from(invoices)
      .innerJoin(clients, eq(clients.id, invoices.clientId))
      .leftJoin(projects, eq(projects.id, invoices.projectId))
      .orderBy(asc(invoices.invoiceDate), asc(invoices.id))
      .limit(MAX_EXPORT_ROWS);
    return csvResponse(
      c,
      'proformas',
      INVOICE_COLUMNS,
      rows.map(({ invoice: i, clientName, projectName }) => [
        i.number,
        i.status,
        clientName,
        projectName,
        i.invoiceDate,
        i.dueDate,
        paisaInput(i.subtotalPaisa),
        paisaInput(i.discountPaisa),
        paisaInput(i.taxablePaisa),
        paisaInput(i.vatPaisa),
        paisaInput(i.totalPaisa),
        i.paidAt,
        i.taxInvoiceNo,
        i.taxInvoiceDate,
      ]),
    );
  })

  .get('/clients/import', (c) => importPage(c, { noun: 'client', list: '/clients', columns: CLIENT_HELP }))
  .post('/clients/import', async (c) => {
    const page = { noun: 'client', list: '/clients', columns: CLIENT_HELP } as const;
    const upload = await readUpload(c, ['name']);
    if (!upload.ok) return importPage(c, { ...page, errors: [upload.error] }, 422);

    const errors: string[] = [];
    const parsed = upload.records.flatMap(({ row, values }) => {
      const { data, form } = parseClient(values);
      errors.push(...Object.values(form.errors).map((e) => `Row ${row}: ${e}`));
      return data ? [{ row, data }] : [];
    });
    if (errors.length) return importPage(c, { ...page, errors }, 422);

    const db = c.get('deps').db;
    const names = await db.select({ name: clients.name }).from(clients);
    const { fresh, skipped } = dedupe(
      parsed,
      (r) => r.data.name.toLowerCase(),
      new Set(names.map((n) => n.name.toLowerCase())),
      (r) => `Row ${r.row}: “${r.data.name}” already exists.`,
    );
    if (fresh.length) {
      const rows = fresh.map(({ data: d }) => ({
        id: ulid(),
        name: d.name,
        address: d.address,
        pan_vat: d.panVat,
        billing_email: d.billingEmail,
        phone: d.phone,
        website: d.website,
        notes: d.notes,
      }));
      await db.batch(insertStatements(c, 'clients', rows));
    }
    const outcome = { imported: fresh.length, skipped, ignored: ignoredColumns(upload.header, CLIENT_COLUMNS) };
    return importPage(c, { ...page, outcome });
  })

  .get('/projects/import', (c) => importPage(c, { noun: 'project', list: '/projects', columns: PROJECT_HELP }))
  .post('/projects/import', async (c) => {
    const page = { noun: 'project', list: '/projects', columns: PROJECT_HELP } as const;
    const upload = await readUpload(c, ['client', 'name']);
    if (!upload.ok) return importPage(c, { ...page, errors: [upload.error] }, 422);

    const db = c.get('deps').db;
    const active = await db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(sql`${clients.archivedAt} IS NULL`);
    const clientIds = new Map(active.map((cl) => [cl.name.toLowerCase(), cl.id]));

    const errors: string[] = [];
    const parsed = upload.records.flatMap(({ row, values }) => {
      const result = parseProjectRow(values, clientIds);
      errors.push(...result.errors.map((e) => `Row ${row}: ${e}`));
      return result.data ? [{ row, data: result.data }] : [];
    });
    if (errors.length) return importPage(c, { ...page, errors }, 422);

    const existing = await db.select({ clientId: projects.clientId, name: projects.name }).from(projects);
    const key = (clientId: string, name: string) => `${clientId}\u0000${name.toLowerCase()}`;
    const { fresh, skipped } = dedupe(
      parsed,
      (r) => key(r.data.client_id, r.data.name),
      new Set(existing.map((p) => key(p.clientId, p.name))),
      (r) => `Row ${r.row}: “${r.data.name}” already exists for this client.`,
    );
    if (fresh.length) {
      const rows = fresh.map(({ data }) => ({ id: ulid(), ...data }));
      await db.batch(insertStatements(c, 'projects', rows));
    }
    const outcome = { imported: fresh.length, skipped, ignored: ignoredColumns(upload.header, PROJECT_COLUMNS) };
    return importPage(c, { ...page, outcome });
  });

/** One CSV row → project columns (snake_case, as stored), or the reasons it cannot be imported. */
function parseProjectRow(values: Record<string, string>, clientIds: Map<string, string>) {
  const f = new FormReader(values);
  const clientName = f.text('client', 'Client');
  const clientId = clientIds.get(clientName.toLowerCase());
  if (clientName && !clientId) f.check('client', `Client "${clientName}" is not an active client.`);
  const name = f.text('name', 'Name');
  const statusText = (values.status ?? '').toLowerCase() || 'lead';
  const status = PROJECT_STATUSES.find((s) => s === statusText || PROJECT_STATUS_LABELS[s].toLowerCase() === statusText);
  if (!status) f.check('status', `Status "${values.status}" must be lead, active, paused or done.`);
  const startDate = f.date('start_date', 'Start date');
  const endDate = f.date('end_date', 'End date');
  if (startDate && endDate && endDate < startDate) f.check('end_date', 'End date must be on or after the start date.');
  const notes = f.optional('notes', 'Notes', { max: 2000 });
  const errors = Object.values(f.errors);
  if (errors.length || !clientId || !status) return { data: null, errors };
  return {
    data: { client_id: clientId, name, status, start_date: startDate, end_date: endDate, notes },
    errors,
  };
}
