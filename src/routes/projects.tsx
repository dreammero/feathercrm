import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry } from '../audit.ts';
import { activeClients, getClient } from '../db/repo/clients.ts';
import {
  filesOf,
  getProject,
  listProjectFolders,
  listProjects,
  type Project,
  type ProjectFolder,
  type ProjectWithClient,
} from '../db/repo/projects.ts';
import { PROJECT_STATUSES, projects } from '../db/schema.ts';
import { ulid } from '../domain/ids.ts';
import { changedFields, FormReader, formValues, type FormValues } from '../domain/validate.ts';
import { emptyForm, ErrorSummary, Field, Select, TextArea, type FormState } from '../views/form.tsx';
import { Icon } from '../views/icons.tsx';
import { fragment, isHtmx, render } from '../views/layout.tsx';
import { Avatar, avatarHue, clientLogoSrc, PageHead, StatusPill } from '../views/ui.tsx';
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

type View = 'folders' | 'table';

interface ListProps {
  clients: { id: string; name: string }[];
  clientId: string;
  status: string;
}

/** The filters, swapping the folders or the rows; the hidden view keeps the partial in the same view. */
function ProjectFilters(p: ListProps & { view: View }) {
  return (
    <form
      method="get"
      action="/projects"
      class="table-filters"
      hx-get="/projects"
      hx-trigger="change"
      hx-target={p.view === 'table' ? '#project-rows' : '#project-folders'}
      hx-swap="outerHTML"
    >
      {p.view === 'table' && <input type="hidden" name="view" value="table" />}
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
  );
}

/** Folders or table, keeping the filters chosen on the server. */
function ViewSwitch(p: ListProps & { view: View }) {
  const href = (view: View) => {
    const q = new URLSearchParams();
    if (view === 'table') q.set('view', 'table');
    if (p.clientId) q.set('client', p.clientId);
    if (p.status) q.set('status', p.status);
    const query = q.toString();
    return query ? `/projects?${query}` : '/projects';
  };
  return (
    <nav class="segmented" aria-label="View">
      <a href={href('folders')} aria-current={p.view === 'folders' ? 'page' : undefined}>
        Folders
      </a>
      <a href={href('table')} aria-current={p.view === 'table' ? 'page' : undefined}>
        Table
      </a>
    </nav>
  );
}

const plural = (n: number, one: string, many: string) => `${n === 1 ? one : many}`;

/** One project as a folder: its status on the back, its name, client and counts on the front. */
function Folder(p: { project: ProjectFolder }) {
  const f = p.project;
  return (
    <li class={`folder folder--${avatarHue(f.clientName)}`} data-folder={f.id} data-folder-text={`${f.name} ${f.clientName}`}>
      <a class="folder-link" href={`/projects/${f.id}`}>
        <span class="folder-back">
          <StatusPill tone={f.status}>{STATUS_LABELS[f.status]}</StatusPill>
        </span>
        <span class="folder-front">
          <span class="folder-tab" aria-hidden="true">
            <span class="folder-tab-fill"></span>
            <svg class="folder-tab-curve" viewBox="0 0 56 40" preserveAspectRatio="none">
              <path d="M0 0C18 0 22 6 28 20S38 40 56 40H0Z" />
            </svg>
          </span>
          <span class="folder-name">{f.name}</span>
          <span class="folder-client">
            <Avatar name={f.clientName} logo={clientLogoSrc(f.clientId, f.clientLogoKey)} size="sm" />
            {f.clientName}
            {f.clientArchived && ' (archived)'}
          </span>
          <span class="folder-stats">
            <span class="folder-files">
              <strong data-count="files">{f.fileCount}</strong> {plural(f.fileCount, 'file', 'files')}
            </span>
            <span class="folder-proformas">
              <strong data-count="proformas">{f.proformaCount}</strong> {plural(f.proformaCount, 'proforma', 'proformas')}
            </span>
          </span>
        </span>
      </a>
    </li>
  );
}

export function ProjectFolders(p: { rows: ProjectFolder[] }) {
  return (
    <div id="project-folders">
      <ul class="folders">
        {p.rows.map((f) => (
          <Folder project={f} />
        ))}
      </ul>
      <p class="panel-empty" data-folders-empty hidden={p.rows.length > 0}>
        No projects found.
      </p>
    </div>
  );
}

function ProjectsHead(p: { rows: { status: string }[]; clientId: string }) {
  const newHref = p.clientId ? `/projects/new?client=${p.clientId}` : '/projects/new';
  const active = p.rows.filter((r) => r.status === 'active').length;
  return (
    <PageHead
      title="Projects"
      sub={`${p.rows.length} project${p.rows.length === 1 ? '' : 's'}, ${active} active. Each project keeps its files in its own folder.`}
    >
      <a href={newHref} role="button">
        <Icon name="plus" />
        New project
      </a>
    </PageHead>
  );
}

function ProjectFolderPage(p: ListProps & { rows: ProjectFolder[] }) {
  return (
    <>
      <ProjectsHead rows={p.rows} clientId={p.clientId} />
      <div class="folders-view" data-folders>
        <div class="table-toolbar">
          <form class="table-search" role="search" method="get" action="/projects">
            <Icon name="search" />
            <input type="search" name="q" placeholder="Search projects" aria-label="Search projects" data-folders-search />
          </form>
          <ProjectFilters {...p} view="folders" />
          <div class="table-tools">
            <ViewSwitch {...p} view="folders" />
            <a class="tool-button" href="/projects/export.csv" download>
              <Icon name="download" />
              <span>Export</span>
            </a>
            <a class="tool-button" href="/projects/import">
              <Icon name="upload" />
              <span>Import</span>
            </a>
          </div>
        </div>
        <ProjectFolders rows={p.rows} />
      </div>
    </>
  );
}

function ProjectTablePage(p: ListProps & { rows: ProjectWithClient[] }) {
  return (
    <>
      <ProjectsHead rows={p.rows} clientId={p.clientId} />
      <DataTable
        id="projects"
        noun="projects"
        select
        search={{ placeholder: 'Search projects' }}
        filters={
          <>
            <ProjectFilters {...p} view="table" />
            <ViewSwitch {...p} view="table" />
          </>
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
    const filter = { clientId: clientId || undefined, status: isStatus(status) ? status : undefined };
    const view: View = c.req.query('view') === 'table' ? 'table' : 'folders';
    if (isHtmx(c))
      return view === 'table'
        ? fragment(c, <ProjectRows rows={await listProjects(db, filter)} id="project-rows" select />)
        : fragment(c, <ProjectFolders rows={await listProjectFolders(db, filter)} />);
    const list = { clients: await clientOptions(c), clientId, status: filter.status ?? '' };
    return render(
      c,
      'Projects',
      view === 'table' ? (
        <ProjectTablePage {...list} rows={await listProjects(db, filter)} />
      ) : (
        <ProjectFolderPage {...list} rows={await listProjectFolders(db, filter)} />
      ),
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
