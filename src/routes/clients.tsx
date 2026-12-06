import { and, eq, ne, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry } from '../audit.ts';
import { contactsOf, getClient, getContact, listClients, type Client, type Contact } from '../db/repo/clients.ts';
import { listProjects, type ProjectWithClient } from '../db/repo/projects.ts';
import { clients, contacts } from '../db/schema.ts';
import { ulid } from '../domain/ids.ts';
import { acceptOf, checkUpload, CLIENT_LOGOS, STORAGE_DOWN, UploadError } from '../domain/uploads.ts';
import { changedFields, FormReader, formValues, type FormValues } from '../domain/validate.ts';
import { Checkbox, emptyForm, ErrorSummary, Field, TextArea, type FormState } from '../views/form.tsx';
import { Icon } from '../views/icons.tsx';
import { fragment, isHtmx, render } from '../views/layout.tsx';
import { Avatar, clientLogoSrc, PageHead, StatusPill } from '../views/ui.tsx';
import { DataTable, EmptyRow, SelectCell } from '../views/table.tsx';
import type { AppEnv } from './env.ts';
import { ProjectTable } from './projects.tsx';

type Ctx = Context<AppEnv>;

// ---------- form parsing ----------

function clientToForm(c: Client): FormValues {
  return {
    name: c.name,
    address: c.address,
    pan_vat: c.panVat ?? '',
    billing_email: c.billingEmail ?? '',
    phone: c.phone ?? '',
    website: c.website ?? '',
    notes: c.notes ?? '',
  };
}

export function parseClient(values: FormValues) {
  const f = new FormReader(values);
  const data = {
    name: f.text('name', 'Name'),
    address: f.optional('address', 'Address', { max: 500 }) ?? '',
    panVat: f.pan('pan_vat', 'PAN/VAT no.'),
    billingEmail: f.email('billing_email', 'Billing email'),
    phone: f.optional('phone', 'Phone', { max: 60 }),
    website: f.optional('website', 'Website'),
    notes: f.optional('notes', 'Notes', { max: 2000 }),
  };
  return { data: f.ok ? data : null, form: { values, errors: f.errors } satisfies FormState };
}

function contactToForm(c: Contact): FormValues {
  return { name: c.name, email: c.email ?? '', phone: c.phone ?? '', role: c.role ?? '', is_billing: c.isBilling ? 'on' : '' };
}

function parseContact(values: FormValues, prefix: string) {
  const f = new FormReader(values);
  const data = {
    name: f.text('name', 'Name'),
    email: f.email('email', 'Email'),
    phone: f.optional('phone', 'Phone', { max: 60 }),
    role: f.optional('role', 'Role', { max: 100 }),
    isBilling: f.bool('is_billing'),
  };
  return { data: f.ok ? data : null, form: { values, errors: f.errors, prefix } satisfies FormState };
}

// ---------- views ----------

function ClientRows(p: { rows: Client[] }) {
  return (
    <tbody id="client-rows">
      {p.rows.length ? (
        p.rows.map((c) => (
          <tr>
            <SelectCell label={`Select ${c.name}`} />
            <td>
              <a href={`/clients/${c.id}`} class="row-link with-avatar">
                <Avatar name={c.name} logo={clientLogoSrc(c.id, c.logoKey)} size="sm" />
                {c.name}
              </a>
            </td>
            <td>{c.billingEmail ?? ''}</td>
            <td>{c.phone ?? ''}</td>
            <td>{c.panVat ?? ''}</td>
            <td>
              {c.archivedAt ? <StatusPill tone="cancelled">Archived</StatusPill> : <StatusPill tone="active">Active</StatusPill>}
            </td>
          </tr>
        ))
      ) : (
        <EmptyRow colspan={6}>No clients found.</EmptyRow>
      )}
    </tbody>
  );
}

function ClientList(p: { rows: Client[]; q: string; archived: boolean }) {
  const count = `${p.rows.length} ${p.archived ? 'archived' : 'active'} client${p.rows.length === 1 ? '' : 's'}`;
  return (
    <>
      <PageHead title={p.archived ? 'Archived clients' : 'Clients'} sub={count}>
        <a href="/clients/new" role="button">
          <Icon name="plus" />
          New client
        </a>
      </PageHead>
      <DataTable
        id="clients"
        noun="clients"
        select
        search={{ placeholder: 'Search clients', action: '/clients', value: p.q }}
        filters={
          <nav class="segmented" aria-label="Client list">
            <a href="/clients" aria-current={p.archived ? undefined : 'page'}>
              Active
            </a>
            <a href="/clients?archived=1" aria-current={p.archived ? 'page' : undefined}>
              Archived
            </a>
          </nav>
        }
        exportAll="/clients/export.csv"
        importHref="/clients/import"
        columns={[
          { label: 'Name', optional: false },
          { label: 'Billing email' },
          { label: 'Phone' },
          { label: 'PAN/VAT no.' },
          { label: 'Status' },
        ]}
        body={<ClientRows rows={p.rows} />}
      />
    </>
  );
}

function ClientForm(p: { form: FormState; action: string; submit: string; cancel: string }) {
  const form = p.form;
  return (
    <form method="post" action={p.action}>
      <ErrorSummary form={form} />
      <Field form={form} name="name" label="Name" required autofocus />
      <TextArea form={form} name="address" label="Address" rows={2} hint="Printed under the name in the proforma's To: block." />
      <div class="grid">
        <Field form={form} name="pan_vat" label="PAN/VAT no." hint="Optional, 9 digits." />
        <Field form={form} name="billing_email" label="Billing email" type="email" />
      </div>
      <div class="grid">
        <Field form={form} name="phone" label="Phone" type="tel" />
        <Field form={form} name="website" label="Website" />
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

function ContactForm(p: { form: FormState; action: string; submit: string; cancel?: string }) {
  return (
    <form method="post" action={p.action} hx-post={p.action} hx-target="#contacts" hx-swap="outerHTML">
      <ErrorSummary form={p.form} />
      <div class="grid">
        <Field form={p.form} name="name" label="Name" required />
        <Field form={p.form} name="role" label="Role" />
      </div>
      <div class="grid">
        <Field form={p.form} name="email" label="Email" type="email" />
        <Field form={p.form} name="phone" label="Phone" type="tel" />
      </div>
      <Checkbox form={p.form} name="is_billing" label="Billing contact (receives proformas)" />
      <div class="actions">
        <button type="submit">{p.submit}</button>
        {p.cancel && (
          <a href={p.cancel} hx-get={p.cancel} hx-target="#contacts" hx-select="#contacts" hx-swap="outerHTML" class="secondary">
            Cancel
          </a>
        )}
      </div>
    </form>
  );
}

interface ContactsProps {
  clientId: string;
  rows: Contact[];
  addForm?: FormState;
  edit?: { id: string; form: FormState };
}

function ContactsSection(p: ContactsProps) {
  const addOpen = !!p.addForm && Object.keys(p.addForm.errors).length > 0;
  return (
    <section id="contacts">
      <h2>Contacts</h2>
      {p.rows.length ? (
        <div class="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Email</th>
                <th>Phone</th>
                <th>
                  <span class="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {p.rows.map((c) => (
                <tr>
                  <td>
                    {c.name}
                    {c.isBilling && (
                      <>
                        {' '}
                        <mark>Billing contact</mark>
                      </>
                    )}
                  </td>
                  <td>{c.role ?? ''}</td>
                  <td>{c.email ?? ''}</td>
                  <td>{c.phone ?? ''}</td>
                  <td class="row-actions">
                    <a
                      href={`/contacts/${c.id}/edit`}
                      hx-get={`/contacts/${c.id}/edit`}
                      hx-target="#contacts"
                      hx-swap="outerHTML"
                    >
                      Edit
                    </a>
                    <form
                      method="post"
                      action={`/contacts/${c.id}/delete`}
                      hx-post={`/contacts/${c.id}/delete`}
                      hx-target="#contacts"
                      hx-swap="outerHTML"
                      hx-confirm={`Delete contact ${c.name}?`}
                    >
                      <button type="submit" class="link-button">
                        Delete
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No contacts yet.</p>
      )}
      {p.edit ? (
        <article>
          <h3>Edit contact</h3>
          <ContactForm
            form={p.edit.form}
            action={`/contacts/${p.edit.id}`}
            submit="Save contact"
            cancel={`/clients/${p.clientId}#contacts`}
          />
        </article>
      ) : (
        <details open={addOpen}>
          <summary role="button" class="secondary outline">
            Add contact
          </summary>
          <ContactForm
            form={p.addForm ?? emptyForm({}, 'new-')}
            action={`/clients/${p.clientId}/contacts`}
            submit="Add contact"
          />
        </details>
      )}
    </section>
  );
}

function ClientDetail(p: { client: Client; contacts: ContactsProps; projects: ProjectWithClient[] }) {
  const c = p.client;
  return (
    <>
      <PageHead
        title={c.name}
        crumbs={[['Clients', '/clients']]}
        avatar={<Avatar name={c.name} logo={clientLogoSrc(c.id, c.logoKey)} size="lg" />}
      >
        {!c.archivedAt && (
          <a href={`/invoices/new?client=${c.id}`} role="button">
            New proforma
          </a>
        )}
        <a href={`/clients/${c.id}/edit`} role="button" class="secondary">
          Edit
        </a>
        <form method="post" action={`/clients/${c.id}/${c.archivedAt ? 'unarchive' : 'archive'}`}>
          <button type="submit" class="secondary outline">
            {c.archivedAt ? 'Unarchive' : 'Archive'}
          </button>
        </form>
      </PageHead>
      {c.archivedAt && (
        <p class="notice error">This client is archived: it is hidden from lists and cannot be picked for new work.</p>
      )}
      <dl class="facts">
        <dt>Address</dt>
        <dd class="pre">{c.address || '—'}</dd>
        <dt>PAN/VAT no.</dt>
        <dd>{c.panVat ?? '—'}</dd>
        <dt>Billing email</dt>
        <dd>{c.billingEmail ?? '—'}</dd>
        <dt>Phone</dt>
        <dd>{c.phone ?? '—'}</dd>
        <dt>Website</dt>
        <dd>{c.website ?? '—'}</dd>
        {c.notes && (
          <>
            <dt>Notes</dt>
            <dd class="pre">{c.notes}</dd>
          </>
        )}
      </dl>
      <ContactsSection {...p.contacts} />
      <section id="projects">
        <ProjectTable rows={p.projects} showClient={false} />
        {!c.archivedAt && (
          <a href={`/projects/new?client=${c.id}`} role="button" class="secondary outline">
            <Icon name="plus" />
            New project
          </a>
        )}
      </section>
      <p>
        <a href={`/audit?entity=client&id=${c.id}`}>History</a>
      </p>
    </>
  );
}

// ---------- handlers ----------

async function clientPage(c: Ctx, client: Client, contactsProps: Partial<ContactsProps> = {}, status: 200 | 422 = 200) {
  const db = c.get('deps').db;
  const rows = await contactsOf(db, client.id);
  const props: ContactsProps = { clientId: client.id, rows, ...contactsProps };
  if (isHtmx(c)) return fragment(c, <ContactsSection {...props} />, status);
  const projects = await listProjects(db, { clientId: client.id });
  return render(c, client.name, <ClientDetail client={client} contacts={props} projects={projects} />, status);
}

/** After a contact change: the updated section for HTMX, a redirect otherwise. */
async function afterContactChange(c: Ctx, clientId: string) {
  if (!isHtmx(c)) return c.redirect(`/clients/${clientId}#contacts`, 303);
  const rows = await contactsOf(c.get('deps').db, clientId);
  return fragment(c, <ContactsSection clientId={clientId} rows={rows} />);
}

/**
 * First statement of a contact batch: when `contactId` becomes the billing contact, unflag the others
 * (the unique index allows one per client). Matches no rows otherwise, so the batch shape stays fixed.
 */
function clearOtherBilling(c: Ctx, clientId: string, contactId: string, becomesBilling: boolean) {
  return c
    .get('deps')
    .db.update(contacts)
    .set({ isBilling: false })
    .where(
      and(
        eq(contacts.clientId, clientId),
        ne(contacts.id, contactId),
        eq(contacts.isBilling, true),
        becomesBilling ? undefined : sql`0`,
      ),
    );
}

/** The logo box on the edit page. The file streams up as a raw PUT (src/client/upload.ts), then this box is refreshed. */
export function LogoUpload(p: { client: Client }) {
  const c = p.client;
  const removeForm = `logo-remove-${c.id}`;
  return (
    <section class="image-upload logo-upload" id="logo" aria-labelledby="logo-h">
      <h2 id="logo-h">Logo</h2>
      <div class="logo-upload__row">
        <Avatar name={c.name} logo={clientLogoSrc(c.id, c.logoKey)} size="lg" />
        <form
          class="upload"
          data-upload={`/clients/${c.id}/logo`}
          data-refresh={`/clients/${c.id}/edit/logo`}
          data-target="#logo"
          data-max-bytes={String(CLIENT_LOGOS.maxBytes)}
          data-uploaded="Uploaded the logo."
        >
          <label>
            <small id="logo-hint">PNG or JPEG, at most 1 MB. A square logo fits best. Without one, the initials show.</small>
            <input
              type="file"
              name="logo"
              accept={acceptOf(CLIENT_LOGOS)}
              required
              aria-label="Logo file"
              aria-describedby="logo-hint"
            />
          </label>
          <progress value="0" max="100" hidden />
          <p class="upload-status" role="status" aria-live="polite"></p>
          <div class="logo-upload__actions">
            <button type="submit" class="secondary">
              {c.logoKey ? 'Replace logo' : 'Upload logo'}
            </button>
            {c.logoKey && (
              <button type="submit" class="link-button" form={removeForm}>
                Remove
              </button>
            )}
          </div>
          <noscript>
            <p>Uploading needs JavaScript.</p>
          </noscript>
        </form>
        {c.logoKey && <form id={removeForm} method="post" action={`/clients/${c.id}/logo/delete`} hidden></form>}
      </div>
    </section>
  );
}

function editPage(c: Ctx, client: Client, form: FormState, status: 200 | 422 = 200) {
  return render(
    c,
    `Edit ${client.name}`,
    <>
      <PageHead
        title="Edit client"
        crumbs={[
          ['Clients', '/clients'],
          [client.name, `/clients/${client.id}`],
        ]}
      />
      <LogoUpload client={client} />
      <ClientForm form={form} action={`/clients/${client.id}`} submit="Save client" cancel={`/clients/${client.id}`} />
    </>,
    status,
  );
}

export const clientRoutes = new Hono<AppEnv>()
  .get('/clients', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    const archived = c.req.query('archived') === '1';
    const rows = await listClients(c.get('deps').db, { q, archived });
    if (isHtmx(c)) return fragment(c, <ClientRows rows={rows} />);
    return render(c, 'Clients', <ClientList rows={rows} q={q} archived={archived} />);
  })
  .get('/clients/new', (c) =>
    render(
      c,
      'New client',
      <>
        <PageHead title="New client" crumbs={[['Clients', '/clients']]} />
        <ClientForm form={emptyForm()} action="/clients" submit="Create client" cancel="/clients" />
      </>,
    ),
  )
  .post('/clients', async (c) => {
    const deps = c.get('deps');
    const user = c.get('user');
    const { data, form } = parseClient(formValues(await c.req.parseBody()));
    if (!data) {
      const body = (
        <>
          <PageHead title="New client" crumbs={[['Clients', '/clients']]} />
          <ClientForm form={form} action="/clients" submit="Create client" cancel="/clients" />
        </>
      );
      return render(c, 'New client', body, 422);
    }
    const id = ulid();
    const now = deps.clock.now().toISOString();
    await deps.db.batch([
      deps.db.insert(clients).values({ id, ...data, createdAt: now, updatedAt: now }),
      auditEntry(deps, user.email, 'client', id, 'create', { name: data.name }),
    ]);
    return c.redirect(`/clients/${id}`, 303);
  })
  .get('/clients/:id', async (c) => {
    const client = await getClient(c.get('deps').db, c.req.param('id'));
    if (!client) return c.notFound();
    return clientPage(c, client);
  })
  .get('/clients/:id/edit', async (c) => {
    const client = await getClient(c.get('deps').db, c.req.param('id'));
    if (!client) return c.notFound();
    return editPage(c, client, emptyForm(clientToForm(client)));
  })
  .post('/clients/:id', async (c) => {
    const deps = c.get('deps');
    const client = await getClient(deps.db, c.req.param('id'));
    if (!client) return c.notFound();
    const { data, form } = parseClient(formValues(await c.req.parseBody()));
    if (!data) return editPage(c, client, form, 422);
    const changes = changedFields(clientToForm(client), clientToForm({ ...client, ...data }));
    if (Object.keys(changes).length) {
      await deps.db.batch([
        deps.db
          .update(clients)
          .set({ ...data, updatedAt: deps.clock.now().toISOString() })
          .where(eq(clients.id, client.id)),
        auditEntry(deps, c.get('user').email, 'client', client.id, 'update', changes),
      ]);
    }
    return c.redirect(`/clients/${client.id}`, 303);
  })
  .post('/clients/:id/:action{archive|unarchive}', async (c) => {
    const deps = c.get('deps');
    const client = await getClient(deps.db, c.req.param('id'));
    if (!client) return c.notFound();
    const archive = c.req.param('action') === 'archive';
    if (archive !== !!client.archivedAt) {
      const now = deps.clock.now().toISOString();
      await deps.db.batch([
        deps.db
          .update(clients)
          .set({ archivedAt: archive ? now : null, updatedAt: now })
          .where(eq(clients.id, client.id)),
        auditEntry(deps, c.get('user').email, 'client', client.id, archive ? 'archive' : 'unarchive'),
      ]);
    }
    return c.redirect(`/clients/${client.id}`, 303);
  })
  .put('/clients/:id/logo', async (c) => {
    const deps = c.get('deps');
    const client = await getClient(deps.db, c.req.param('id'));
    if (!client) return c.text('Client not found.', 404);
    const length = c.req.header('content-length') ?? '';
    if (!/^\d+$/.test(length)) return c.text('The upload needs a Content-Length header.', 411);
    const body = c.req.raw.body;
    if (!body) return c.text('The logo is empty.', 400);
    const filename = c.req.query('name') ?? '';
    // A new key per upload, so a browser holding the old logo never shows it for the new one.
    const key = (contentType: string) => `clients/${client.id}/logo-${ulid()}.${contentType === 'image/png' ? 'png' : 'jpg'}`;
    let stored: string;
    try {
      const checked = await checkUpload({ filename, length: Number(length), body }, CLIENT_LOGOS);
      stored = key(checked.contentType);
      await deps.files.put(stored, checked.stream, { contentType: checked.contentType, length: Number(length) });
    } catch (e) {
      if (e instanceof UploadError) return c.text(e.message, e.status);
      console.error('logo upload failed', client.id, e);
      return c.text(STORAGE_DOWN, 502);
    }
    try {
      await deps.db.batch([
        deps.db
          .update(clients)
          .set({ logoKey: stored, updatedAt: deps.clock.now().toISOString() })
          .where(eq(clients.id, client.id)),
        auditEntry(deps, c.get('user').email, 'client', client.id, 'upload_logo', { key: stored, bytes: Number(length) }),
      ]);
    } catch (e) {
      await deps.files.delete(stored).catch(() => undefined); // no row points at it: remove the orphan
      throw e;
    }
    if (client.logoKey) await deps.files.delete(client.logoKey).catch(() => undefined);
    return c.text('Uploaded the logo.', 201);
  })
  .get('/clients/:id/edit/logo', async (c) => {
    const client = await getClient(c.get('deps').db, c.req.param('id'));
    if (!client) return c.notFound();
    return fragment(c, <LogoUpload client={client} />);
  })
  .post('/clients/:id/logo/delete', async (c) => {
    const deps = c.get('deps');
    const client = await getClient(deps.db, c.req.param('id'));
    if (!client) return c.notFound();
    if (client.logoKey) {
      await deps.db.batch([
        deps.db
          .update(clients)
          .set({ logoKey: null, updatedAt: deps.clock.now().toISOString() })
          .where(eq(clients.id, client.id)),
        auditEntry(deps, c.get('user').email, 'client', client.id, 'remove_logo', { key: client.logoKey }),
      ]);
      await deps.files.delete(client.logoKey);
    }
    return c.redirect(`/clients/${client.id}/edit#logo`, 303);
  })
  .get('/clients/:id/logo', async (c) => {
    const deps = c.get('deps');
    const client = await getClient(deps.db, c.req.param('id'));
    const file = client?.logoKey ? await deps.files.get(client.logoKey) : null;
    if (!file) return c.notFound();
    // The URL carries the key's file name, so the browser may keep it for a day.
    return c.body(file.body, 200, { 'content-type': file.contentType, 'cache-control': 'private, max-age=86400' });
  })
  .post('/clients/:id/contacts', async (c) => {
    const deps = c.get('deps');
    const client = await getClient(deps.db, c.req.param('id'));
    if (!client) return c.notFound();
    const { data, form } = parseContact(formValues(await c.req.parseBody()), 'new-');
    if (!data) return clientPage(c, client, { addForm: form }, 422);
    const id = ulid();
    const now = deps.clock.now().toISOString();
    await deps.db.batch([
      clearOtherBilling(c, client.id, id, data.isBilling),
      deps.db.insert(contacts).values({ id, clientId: client.id, ...data, createdAt: now, updatedAt: now }),
      auditEntry(deps, c.get('user').email, 'contact', id, 'create', {
        client_id: client.id,
        name: data.name,
        billing: data.isBilling,
      }),
    ]);
    return afterContactChange(c, client.id);
  })
  .get('/contacts/:id/edit', async (c) => {
    const db = c.get('deps').db;
    const contact = await getContact(db, c.req.param('id'));
    const client = contact && (await getClient(db, contact.clientId));
    if (!contact || !client) return c.notFound();
    return clientPage(c, client, { edit: { id: contact.id, form: emptyForm(contactToForm(contact), 'edit-') } });
  })
  .post('/contacts/:id', async (c) => {
    const deps = c.get('deps');
    const contact = await getContact(deps.db, c.req.param('id'));
    const client = contact && (await getClient(deps.db, contact.clientId));
    if (!contact || !client) return c.notFound();
    const { data, form } = parseContact(formValues(await c.req.parseBody()), 'edit-');
    if (!data) return clientPage(c, client, { edit: { id: contact.id, form } }, 422);
    const changes = changedFields(contactToForm(contact), contactToForm({ ...contact, ...data }));
    if (Object.keys(changes).length) {
      await deps.db.batch([
        clearOtherBilling(c, client.id, contact.id, data.isBilling),
        deps.db
          .update(contacts)
          .set({ ...data, updatedAt: deps.clock.now().toISOString() })
          .where(eq(contacts.id, contact.id)),
        auditEntry(deps, c.get('user').email, 'contact', contact.id, 'update', changes),
      ]);
    }
    return afterContactChange(c, client.id);
  })
  .post('/contacts/:id/delete', async (c) => {
    const deps = c.get('deps');
    const contact = await getContact(deps.db, c.req.param('id'));
    if (!contact) return c.notFound();
    await deps.db.batch([
      deps.db.delete(contacts).where(eq(contacts.id, contact.id)),
      auditEntry(deps, c.get('user').email, 'contact', contact.id, 'delete', { client_id: contact.clientId, name: contact.name }),
    ]);
    return afterContactChange(c, contact.clientId);
  });
