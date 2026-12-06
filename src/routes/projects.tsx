import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry } from '../audit.ts';
import { activeClients, getClient } from '../db/repo/clients.ts';
import { filesOf, getProject, listProjects, type Project, type ProjectWithClient } from '../db/repo/projects.ts';
import { PROJECT_STATUSES, projects } from '../db/schema.ts';
import { ulid } from '../domain/ids.ts';
import { changedFields, FormReader, formValues, type FormValues } from '../domain/validate.ts';
import { emptyForm, ErrorSummary, Field, Select, TextArea, type FormState } from '../views/form.tsx';
import { Icon } from '../views/icons.tsx';
import { fragment, isHtmx, render } from '../views/layout.tsx';
import { PageHead, StatusPill } from '../views/ui.tsx';
import { DataTable, EmptyRow, SelectCell, ToolbarSelect, type Column } from '../views/table.tsx';
import { formatDateShort } from '../domain/format.ts';
import type { AppEnv } from './env.ts';
import { FilesSection } from './files.tsx';

type Ctx = Context<AppEnv>;
type Status = (typeof PROJECT_STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = { lead: 'Lead', active: 'Active', paused: 'Paused', done: 'Done' };
const STATUS_OPTIONS = PROJECT_STATUSES.map((s) => [s, STATUS_LABELS[s]] as const);
const isStatus = (v: string | undefined): v is Status => PROJECT_STATUSES.some((s) => s === v);

// ---------- form parsing ----------

function projectToForm(p: Project): FormValues {
  return {
    client_id: p.clientId,
    name: p.name,
    status: p.status,
    start_date: p.startDate ?? '',
    end_date: p.endDate ?? '',
    notes: p.notes ?? '',
  };
}

/** `currentClientId` is the project's client when editing: it may stay even if archived since. */
async function parseProject(c: Ctx, values: FormValues, currentClientId?: string) {
  const f = new FormReader(values);
  const data = {
    clientId: f.text('client_id', 'Client'),
    name: f.text('name', 'Name'),
    status: f.oneOf('status', 'Status', PROJECT_STATUSES),
    startDate: f.date('start_date', 'Start date'),
    endDate: f.date('end_date', 'End date'),
    notes: f.optional('notes', 'Notes', { max: 2000 }),
  };
  if (data.startDate && data.endDate && data.endDate < data.startDate)
    f.check('end_date', 'End date must be on or after the start date.');
  if (data.clientId) {
    const client = await getClient(c.get('deps').db, data.clientId);
    if (!client) f.check('client_id', 'Client: choose a client from the list.');
    else if (client.archivedAt && client.id !== currentClientId)
      f.check('client_id', 'Client is archived: unarchive it first to add work for it.');
  }
  return { data: f.ok ? data : null, form: { values, errors: f.errors } satisfies FormState };
}

// ---------- views ----------

export function ProjectRows(p: { rows: ProjectWithClient[]; showClient?: boolean; id?: string; select?: boolean }) {
  const cols = (p.showClient === false ? 4 : 5) + (p.select ? 1 : 0);
  return (
    <tbody id={p.id}>
      {p.rows.length ? (
        p.rows.map((r) => (
          <tr>
            {p.select && <SelectCell label={`Select ${r.name}`} />}
            <td>
              <a href={`/projects/${r.id}`} class="row-link">
                {r.name}
              </a>
            </td>
            {p.showClient !== false && <td>{r.clientName}</td>}
            <td>
              <StatusPill tone={r.status}>{STATUS_LABELS[r.status]}</StatusPill>
            </td>
            <td data-value={r.startDate ?? ''}>{r.startDate ? formatDateShort(r.startDate) : ''}</td>
            <td data-value={r.endDate ?? ''}>{r.endDate ? formatDateShort(r.endDate) : ''}</td>
          </tr>
        ))
      ) : (
        <EmptyRow colspan={cols}>No projects found.</EmptyRow>
      )}
    </tbody>
  );
}

const PROJECT_COLUMNS = (showClient: boolean): Column[] => [
  { label: 'Project', optional: false },
  ...(showClient ? [{ label: 'Client' }] : []),
  { label: 'Status' },
  { label: 'Start', sort: 'date' },
  { label: 'End', sort: 'date' },
];

/** A client's projects (client page): the table without toolbar. */
export function ProjectTable(p: { rows: ProjectWithClient[]; showClient?: boolean }) {
  return (
    <DataTable
      id="client-projects"
      noun="projects"
      title={<h2>Projects</h2>}
      columns={PROJECT_COLUMNS(p.showClient !== false)}
      body={<ProjectRows rows={p.rows} showClient={p.showClient} />}
    />
  );
}

function ProjectList(p: {
  rows: ProjectWithClient[];
  clients: { id: string; name: string }[];
  clientId: string;
  status: string;
}) {
  const newHref = p.clientId ? `/projects/new?client=${p.clientId}` : '/projects/new';
  const active = p.rows.filter((r) => r.status === 'active').length;
  return (
    <>
      <PageHead title="Projects" sub={`${p.rows.length} project${p.rows.length === 1 ? '' : 's'}, ${active} active`}>
        <a href={newHref} role="button">
          <Icon name="plus" />
          New project
        </a>
      </PageHead>
      <DataTable
        id="projects"
        noun="projects"
        select
        search={{ placeholder: 'Search projects' }}
        filters={
          <form
            method="get"
            action="/projects"
            class="table-filters"
            hx-get="/projects"
            hx-trigger="change"
            hx-target="#project-rows"
            hx-swap="outerHTML"
          >
            <ToolbarSelect
              name="client"
              label="Client"
              value={p.clientId}
              placeholder="All clients"
              options={p.clients.map((c) => [c.id, c.name])}
            />
            <ToolbarSelect name="status" label="Status" value={p.status} placeholder="Any status" options={STATUS_OPTIONS} />
            <noscript>
              <button type="submit" class="secondary">
                Filter
              </button>
            </noscript>
          </form>
        }
        exportAll="/projects/export.csv"
        importHref="/projects/import"
        columns={PROJECT_COLUMNS(true)}
        body={<ProjectRows rows={p.rows} id="project-rows" select />}
      />
    </>
  );
}

function ProjectForm(p: {
  form: FormState;
  clients: { id: string; name: string }[];
  action: string;
  submit: string;
  cancel: string;
}) {
  const form = p.form;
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
        <Select form={form} name="status" label="Status" required options={STATUS_OPTIONS} />
      </div>
      <Field form={form} name="name" label="Name" required />
      <div class="grid">
        <Field form={form} name="start_date" label="Start date" type="date" />
        <Field form={form} name="end_date" label="End date" type="date" />
      </div>
      <TextArea form={form} name="notes" label="Notes (internal)" rows={3} />
      <div class="actions">
        <button type="submit">{p.submit}</button>
        <a href={p.cancel} class="secondary">
          Cancel
        </a>
      </div>
    </form>
  );
}

/** Active clients, plus the project's current client when it has been archived since. */
async function clientOptions(c: Ctx, current?: { id: string; name: string }) {
  const rows = await activeClients(c.get('deps').db);
  if (current && !rows.some((r) => r.id === current.id)) rows.push({ id: current.id, name: `${current.name} (archived)` });
  return rows;
}

async function formPage(
  c: Ctx,
  opts: { title: string; form: FormState; action: string; submit: string; cancel: string; project?: ProjectWithClient },
  status: 200 | 422 = 200,
) {
  const current = opts.project && { id: opts.project.clientId, name: opts.project.clientName };
  const clients = await clientOptions(c, current);
  return render(
    c,
    opts.title,
    <>
      <PageHead
        title={opts.title}
        crumbs={
          opts.project
            ? [
                ['Projects', '/projects'],
                [opts.project.name, `/projects/${opts.project.id}`],
              ]
            : [['Projects', '/projects']]
        }
      />
      <ProjectForm form={opts.form} clients={clients} action={opts.action} submit={opts.submit} cancel={opts.cancel} />
    </>,
    status,
  );
}

// ---------- handlers ----------

export const projectRoutes = new Hono<AppEnv>()
  .get('/projects', async (c) => {
    const db = c.get('deps').db;
    const clientId = c.req.query('client') ?? '';
    const status = c.req.query('status');
    const rows = await listProjects(db, { clientId: clientId || undefined, status: isStatus(status) ? status : undefined });
    if (isHtmx(c)) return fragment(c, <ProjectRows rows={rows} id="project-rows" select />);
    const clients = await clientOptions(c);
    return render(
      c,
      'Projects',
      <ProjectList rows={rows} clients={clients} clientId={clientId} status={isStatus(status) ? status : ''} />,
    );
  })
  .get('/projects/new', (c) =>
    formPage(c, {
      title: 'New project',
      form: emptyForm({ client_id: c.req.query('client') ?? '', status: 'lead' }),
      action: '/projects',
      submit: 'Create project',
      cancel: '/projects',
    }),
  )
  .post('/projects', async (c) => {
    const deps = c.get('deps');
    const { data, form } = await parseProject(c, formValues(await c.req.parseBody()));
    if (!data)
      return formPage(c, { title: 'New project', form, action: '/projects', submit: 'Create project', cancel: '/projects' }, 422);
    const id = ulid();
    const now = deps.clock.now().toISOString();
    await deps.db.batch([
      deps.db.insert(projects).values({ id, ...data, createdAt: now, updatedAt: now }),
      auditEntry(deps, c.get('user').email, 'project', id, 'create', {
        client_id: data.clientId,
        name: data.name,
        status: data.status,
      }),
    ]);
    return c.redirect(`/projects/${id}`, 303);
  })
  .get('/projects/:id', async (c) => {
    const db = c.get('deps').db;
    const p = await getProject(db, c.req.param('id'));
    if (!p) return c.notFound();
    const files = await filesOf(db, p.id);
    return render(
      c,
      p.name,
      <>
        <PageHead title={p.name} crumbs={[['Projects', '/projects']]}>
          {!p.clientArchived && (
            <a href={`/invoices/new?client=${p.clientId}&project=${p.id}`} role="button">
              New proforma
            </a>
          )}
          <a href={`/projects/${p.id}/edit`} role="button" class="secondary">
            Edit
          </a>
        </PageHead>
        <dl class="facts">
          <dt>Client</dt>
          <dd>
            <a href={`/clients/${p.clientId}`}>{p.clientName}</a>
            {p.clientArchived && ' (archived)'}
          </dd>
          <dt>Status</dt>
          <dd>{STATUS_LABELS[p.status]}</dd>
          <dt>Start date</dt>
          <dd>{p.startDate ?? '—'}</dd>
          <dt>End date</dt>
          <dd>{p.endDate ?? '—'}</dd>
          {p.notes && (
            <>
              <dt>Notes</dt>
              <dd class="pre">{p.notes}</dd>
            </>
          )}
        </dl>
        <FilesSection projectId={p.id} rows={files} />
        <p>
          <a href={`/audit?entity=project&id=${p.id}`}>History</a>
        </p>
      </>,
    );
  })
  .get('/projects/:id/edit', async (c) => {
    const p = await getProject(c.get('deps').db, c.req.param('id'));
    if (!p) return c.notFound();
    return formPage(c, {
      title: 'Edit project',
      form: emptyForm(projectToForm(p)),
      action: `/projects/${p.id}`,
      submit: 'Save project',
      cancel: `/projects/${p.id}`,
      project: p,
    });
  })
  .post('/projects/:id', async (c) => {
    const deps = c.get('deps');
    const p = await getProject(deps.db, c.req.param('id'));
    if (!p) return c.notFound();
    const { data, form } = await parseProject(c, formValues(await c.req.parseBody()), p.clientId);
    if (!data)
      return formPage(
        c,
        {
          title: 'Edit project',
          form,
          action: `/projects/${p.id}`,
          submit: 'Save project',
          cancel: `/projects/${p.id}`,
          project: p,
        },
        422,
      );
    const changes = changedFields(projectToForm(p), projectToForm({ ...p, ...data }));
    if (Object.keys(changes).length) {
      await deps.db.batch([
        deps.db
          .update(projects)
          .set({ ...data, updatedAt: deps.clock.now().toISOString() })
          .where(eq(projects.id, p.id)),
        auditEntry(deps, c.get('user').email, 'project', p.id, 'update', changes),
      ]);
    }
    return c.redirect(`/projects/${p.id}`, 303);
  });
