// Recurring schedules: list, create, edit, pause/resume, and "create next draft now" (PLAN.md §10, §11).
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry } from '../audit.ts';
import { activeClients, getClient } from '../db/repo/clients.ts';
import { listInvoices, projectsOfClient } from '../db/repo/invoices.ts';
import { getProject } from '../db/repo/projects.ts';
import { createScheduledDraft, getSchedule, listSchedules, type ScheduleWithClient } from '../db/repo/schedules.ts';
import { loadSettings } from '../db/repo/settings.ts';
import { recurringSchedules } from '../db/schema.ts';
import { formatTimestampNpt, todayNpt } from '../domain/clock.ts';
import { ulid } from '../domain/ids.ts';
import { lineRows, type LineValues } from '../domain/invoice-form.ts';
import { formatQty, paisaInput } from '../domain/money.ts';
import { FREQUENCY_LABELS, type ScheduleItem } from '../domain/recurring.ts';
import { parseScheduleForm, type ScheduleData } from '../domain/schedule-form.ts';
import { formValues, type FieldErrors, type FormValues } from '../domain/validate.ts';
import { emptyForm, type FormState } from '../views/form.tsx';
import { InvoiceRows } from '../views/invoice.tsx';
import { Notice, render } from '../views/layout.tsx';
import { nextDraftText, nextPeriodText, ScheduleForm, ScheduleRows } from '../views/schedule.tsx';
import type { AppEnv } from './env.ts';

type Ctx = Context<AppEnv>;

function scheduleToForm(s: ScheduleWithClient): FormValues {
  return {
    client_id: s.clientId,
    project_id: s.projectId ?? '',
    name: s.name,
    frequency: s.frequency,
    next_period_start: s.nextPeriodStart,
    lead_days: String(s.leadDays),
    vat_mode: s.vatMode,
    discount: s.discountInputPaisa ? paisaInput(s.discountInputPaisa) : '',
  };
}

function scheduleLines(s: ScheduleWithClient): LineValues[] {
  return (JSON.parse(s.itemsJson) as ScheduleItem[]).map((i) => ({
    description: i.description,
    period_from: '',
    period_to: '',
    reference: i.reference ?? '',
    taxable: i.taxable ? '1' : '0',
    rate: paisaInput(i.rate_input_paisa),
    qty: formatQty(i.qty_milli),
  }));
}

interface Submitted {
  values: FormValues;
  lines: LineValues[];
  data: ScheduleData | null;
  errors: FieldErrors;
}

/** Parses the form and checks the client (active) and project (of that client) against the database. */
async function readForm(c: Ctx): Promise<Submitted> {
  const deps = c.get('deps');
  const body = await c.req.parseBody({ all: true });
  const values = formValues(body);
  const lines = lineRows(body);
  const parsed = parseScheduleForm(values, lines, (await loadSettings(deps)).defaultVatBps);
  const errors = { ...parsed.errors };
  if (parsed.data) {
    const client = await getClient(deps.db, parsed.data.clientId);
    if (!client || client.archivedAt) errors.client_id = 'Client: choose an active client from the list.';
    if (parsed.data.projectId) {
      const project = await getProject(deps.db, parsed.data.projectId);
      if (!project || project.clientId !== parsed.data.clientId) errors.project_id = 'Project: choose a project of this client.';
    }
  }
  return { values, lines, errors, data: Object.keys(errors).length ? null : parsed.data };
}

const columns = (d: ScheduleData) => ({
  clientId: d.clientId,
  projectId: d.projectId,
  name: d.name,
  frequency: d.frequency,
  nextPeriodStart: d.nextPeriodStart,
  leadDays: d.leadDays,
  vatMode: d.vatMode,
  discountInputPaisa: d.discountInputPaisa,
  itemsJson: JSON.stringify(d.items),
});

async function formOptions(c: Ctx, clientId: string) {
  const db = c.get('deps').db;
  return { clients: await activeClients(db), projects: clientId ? await projectsOfClient(db, clientId) : [] };
}

async function newPage(c: Ctx, form: FormState, lines: LineValues[], status: 200 | 422 = 200) {
  const options = await formOptions(c, form.values.client_id ?? '');
  return render(
    c,
    'New recurring schedule',
    <>
      <nav aria-label="breadcrumb">
        <ul>
          <li>
            <a href="/schedules">Recurring</a>
          </li>
          <li>New</li>
        </ul>
      </nav>
      <h1>New recurring schedule</h1>
      <ScheduleForm action="/schedules" form={form} lines={lines} {...options} submit="Create schedule" />
    </>,
    status,
  );
}

async function detailPage(
  c: Ctx,
  s: ScheduleWithClient,
  opts: { form?: FormState; lines?: LineValues[]; status?: 200 | 409 | 422; notice?: string } = {},
) {
  const deps = c.get('deps');
  const [options, drafts, settings] = await Promise.all([
    formOptions(c, s.clientId),
    listInvoices(deps.db, { scheduleId: s.id }),
    loadSettings(deps),
  ]);
  return render(
    c,
    `${s.name} · ${s.clientName}`,
    <>
      <nav aria-label="breadcrumb">
        <ul>
          <li>
            <a href="/schedules">Recurring</a>
          </li>
          <li>{s.name}</li>
        </ul>
      </nav>
      <hgroup class="page-head">
        <h1>
          {s.name}{' '}
          <span class={`status ${s.active ? 'status-issued' : 'status-cancelled'}`}>{s.active ? 'Active' : 'Paused'}</span>
        </h1>
        <div class="actions">
          <form
            method="post"
            action={`/schedules/${s.id}/run`}
            data-confirm="Create the draft for the next period now? The schedule then moves on to the period after."
          >
            <button type="submit">Create next draft now</button>
          </form>
          <form method="post" action={`/schedules/${s.id}/toggle`}>
            <button type="submit" class="secondary outline">
              {s.active ? 'Pause' : 'Resume'}
            </button>
          </form>
        </div>
      </hgroup>
      {opts.notice && <Notice kind="error">{opts.notice}</Notice>}
      {s.clientArchived && <Notice kind="error">The client is archived: no drafts are created until it is restored.</Notice>}
      <dl class="facts">
        <dt>Client</dt>
        <dd>
          <a href={`/clients/${s.clientId}`}>{s.clientName}</a>
        </dd>
        <dt>Frequency</dt>
        <dd>{FREQUENCY_LABELS[s.frequency]}</dd>
        <dt>Next period</dt>
        <dd>{nextPeriodText(s)}</dd>
        <dt>Next draft</dt>
        <dd>{nextDraftText(s, todayNpt(deps.clock.now()))}</dd>
        {s.lastRunAt && (
          <>
            <dt>Last draft created</dt>
            <dd>{formatTimestampNpt(s.lastRunAt)}</dd>
          </>
        )}
      </dl>

      <h2>Proformas from this schedule</h2>
      <div class="overflow-auto">
        <table>
          <thead>
            <tr>
              <th>Number</th>
              <th>Client</th>
              <th>Date</th>
              <th class="num">Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <InvoiceRows rows={drafts} indian={settings.indianGrouping} />
        </table>
      </div>

      <details open={opts.status === 422}>
        <summary role="button" class="secondary outline">
          Edit schedule
        </summary>
        <ScheduleForm
          action={`/schedules/${s.id}`}
          form={opts.form ?? emptyForm(scheduleToForm(s))}
          lines={opts.lines ?? scheduleLines(s)}
          {...options}
          submit="Save schedule"
        />
      </details>
      <p>
        <a href={`/audit?entity=schedule&id=${s.id}`}>History</a>
      </p>
    </>,
    opts.status ?? 200,
  );
}

async function loadSchedule(c: Ctx) {
  return getSchedule(c.get('deps').db, c.req.param('id') ?? '');
}

export const scheduleRoutes = new Hono<AppEnv>()
  .get('/schedules', async (c) => {
    const rows = await listSchedules(c.get('deps').db);
    return render(
      c,
      'Recurring',
      <>
        <hgroup class="page-head">
          <h1>Recurring</h1>
          <a href="/schedules/new" role="button">
            New schedule
          </a>
        </hgroup>
        <p>
          <small>Drafts are created each morning (06:00 Nepal time) and listed in an email to the approver in Settings.</small>
        </p>
        <div class="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Client</th>
                <th>Frequency</th>
                <th>Next period</th>
                <th>Next draft</th>
              </tr>
            </thead>
            <ScheduleRows rows={rows} today={todayNpt(c.get('deps').clock.now())} />
          </table>
        </div>
      </>,
    );
  })
  .get('/schedules/new', async (c) => {
    const settings = await loadSettings(c.get('deps'));
    const values = {
      client_id: c.req.query('client') ?? '',
      project_id: c.req.query('project') ?? '',
      frequency: 'yearly',
      lead_days: String(settings.defaultLeadDays),
      vat_mode: 'exclusive',
    };
    return newPage(c, emptyForm(values), []);
  })
  .post('/schedules', async (c) => {
    const deps = c.get('deps');
    const form = await readForm(c);
    if (!form.data) return newPage(c, { values: form.values, errors: form.errors }, form.lines, 422);
    const id = ulid();
    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    await deps.db.batch([
      deps.db.insert(recurringSchedules).values({
        id,
        ...columns(form.data),
        anchorDate: form.data.nextPeriodStart,
        createdBy: user,
        createdAt: now,
        updatedAt: now,
      }),
      auditEntry(deps, user, 'schedule', id, 'create', { ...columns(form.data), itemsJson: undefined, items: form.data.items }),
    ]);
    return c.redirect(`/schedules/${id}`, 303);
  })
  .get('/schedules/:id', async (c) => {
    const s = await loadSchedule(c);
    return s ? detailPage(c, s) : c.notFound();
  })
  .post('/schedules/:id', async (c) => {
    const deps = c.get('deps');
    const s = await loadSchedule(c);
    if (!s) return c.notFound();
    const form = await readForm(c);
    if (!form.data)
      return detailPage(c, s, { form: { values: form.values, errors: form.errors }, lines: form.lines, status: 422 });
    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    // A new next period start also becomes the anchor, so its day of month is kept from then on.
    const anchorDate = form.data.nextPeriodStart === s.nextPeriodStart ? s.anchorDate : form.data.nextPeriodStart;
    await deps.db.batch([
      deps.db
        .update(recurringSchedules)
        .set({ ...columns(form.data), anchorDate, updatedAt: now })
        .where(eq(recurringSchedules.id, s.id)),
      auditEntry(deps, user, 'schedule', s.id, 'update', { ...columns(form.data), itemsJson: undefined, items: form.data.items }),
    ]);
    return c.redirect(`/schedules/${s.id}`, 303);
  })
  .post('/schedules/:id/toggle', async (c) => {
    const deps = c.get('deps');
    const s = await loadSchedule(c);
    if (!s) return c.notFound();
    const user = c.get('user').email;
    await deps.db.batch([
      deps.db
        .update(recurringSchedules)
        .set({ active: !s.active, updatedAt: deps.clock.now().toISOString() })
        .where(eq(recurringSchedules.id, s.id)),
      auditEntry(deps, user, 'schedule', s.id, s.active ? 'pause' : 'resume'),
    ]);
    return c.redirect(`/schedules/${s.id}`, 303);
  })
  .post('/schedules/:id/run', async (c) => {
    const deps = c.get('deps');
    const s = await loadSchedule(c);
    if (!s) return c.notFound();
    if (s.clientArchived) return detailPage(c, s, { status: 409, notice: 'The client is archived: restore it first.' });
    const settings = await loadSettings(deps);
    const r = await createScheduledDraft(
      deps,
      s,
      { vatBps: settings.defaultVatBps, noteText: settings.defaultNote },
      c.get('user').email,
    );
    if (r.invoiceId) return c.redirect(`/invoices/${r.invoiceId}`, 303);
    const now = (await getSchedule(deps.db, s.id)) ?? s;
    return detailPage(c, now, {
      status: 409,
      notice: r.advanced
        ? 'A proforma for that period already existed; the schedule has moved on to the next period.'
        : 'Another request created this draft at the same moment. Reload to see it.',
    });
  });
