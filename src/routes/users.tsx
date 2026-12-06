// Users (admins only): who may sign in, and who manages users. At least one active admin always remains.
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { auditEntry, auditUserIf } from '../audit.ts';
import { anotherActiveAdmin, findUserByEmail, getUser, listUsers, type UserRow } from '../db/repo/users.ts';
import { ROLES, sessions, users } from '../db/schema.ts';
import { formatDateShort } from '../domain/format.ts';
import { ulid } from '../domain/ids.ts';
import { FormReader, formValues } from '../domain/validate.ts';
import { emptyForm, ErrorSummary, Field, Select, type FormState } from '../views/form.tsx';
import { render } from '../views/layout.tsx';
import { Notice, PageHead, StatusPill } from '../views/ui.tsx';
import { DataTable, EmptyRow } from '../views/table.tsx';
import type { AppEnv } from './env.ts';

const ROLE_LABELS = { admin: 'Admin', member: 'Member' } as const;

/** Each action: the change, and whether it can take away the last active admin. */
const ACTIONS: Record<string, { set: Partial<UserRow>; removesAdmin: boolean }> = {
  make_admin: { set: { role: 'admin' }, removesAdmin: false },
  make_member: { set: { role: 'member' }, removesAdmin: true },
  deactivate: { set: { active: false }, removesAdmin: true },
  reactivate: { set: { active: true }, removesAdmin: false },
};

function UserActions(props: { u: UserRow }) {
  const { u } = props;
  const button = (action: string, label: string, kind: 'neutral' | 'danger' = 'neutral') => (
    <form method="post" action={`/users/${u.id}`}>
      <input type="hidden" name="action" value={action} />
      <button type="submit" class={kind === 'danger' ? 'link-button' : 'link-button neutral'}>
        {label}
      </button>
    </form>
  );
  return (
    <>
      {u.role === 'admin' ? button('make_member', 'Make member') : button('make_admin', 'Make admin')}
      {u.active ? button('deactivate', 'Deactivate', 'danger') : button('reactivate', 'Reactivate')}
    </>
  );
}

async function usersPage(
  c: Context<AppEnv>,
  opts: { form?: FormState; notice?: { text: string; kind?: 'ok' | 'error' } } = {},
  status: ContentfulStatusCode = 200,
) {
  const rows = await listUsers(c.get('deps').db);
  const form = opts.form ?? emptyForm({ role: 'member' });
  return render(
    c,
    'Users',
    <>
      <PageHead title="Users" sub="People listed here sign in with a link emailed to them. Admins also manage this list." />
      {opts.notice && <Notice kind={opts.notice.kind}>{opts.notice.text}</Notice>}
      <DataTable
        id="users"
        noun="users"
        search={{ placeholder: 'Search users' }}
        columns={[
          { label: 'Email', optional: false },
          { label: 'Name' },
          { label: 'Role' },
          { label: 'Status' },
          { label: 'Last sign-in', sort: 'date' },
          { label: 'Actions', hiddenLabel: true, noExport: true },
        ]}
        body={
          <tbody>
            {rows.length ? (
              rows.map((u) => (
                <tr>
                  <td>
                    <strong>{u.email}</strong>
                  </td>
                  <td>{u.name}</td>
                  <td>{ROLE_LABELS[u.role]}</td>
                  <td>
                    {u.active ? (
                      <StatusPill tone="active">Active</StatusPill>
                    ) : (
                      <StatusPill tone="cancelled">Deactivated</StatusPill>
                    )}
                  </td>
                  <td data-value={u.lastSignInAt ?? ''}>
                    {u.lastSignInAt ? formatDateShort(u.lastSignInAt.slice(0, 10)) : 'Never'}
                  </td>
                  <td class="row-actions">
                    <UserActions u={u} />
                  </td>
                </tr>
              ))
            ) : (
              <EmptyRow colspan={6}>No users yet.</EmptyRow>
            )}
          </tbody>
        }
      />

      <section class="panel">
        <h2>Add a user</h2>
        <ErrorSummary form={form} />
        <form method="post" action="/users" data-submit-once>
          <div class="grid">
            <Field form={form} name="email" label="Email" type="email" required />
            <Field form={form} name="name" label="Name" />
            <Select form={form} name="role" label="Role" options={ROLES.map((r) => [r, ROLE_LABELS[r]] as const)} />
          </div>
          <button type="submit">Add user</button>
        </form>
      </section>
    </>,
    status,
  );
}

export const userRoutes = new Hono<AppEnv>()
  .use('/users', async (c, next) => (c.get('user').role === 'admin' ? next() : forbidden(c)))
  .use('/users/*', async (c, next) => (c.get('user').role === 'admin' ? next() : forbidden(c)))

  .get('/users', (c) => usersPage(c))

  .post('/users', async (c) => {
    const deps = c.get('deps');
    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const email = f.email('email', 'Email', { required: true });
    const name = f.optional('name', 'Name') ?? '';
    const role = f.oneOf('role', 'Role', ROLES);
    if (email && (await findUserByEmail(deps.db, email))) f.check('email', 'This email already has an account.');
    if (!f.ok || !email) return usersPage(c, { form: { values, errors: f.errors } }, 422);

    const now = deps.clock.now().toISOString();
    const id = ulid();
    const actor = c.get('user').email;
    await deps.db.batch([
      deps.db.insert(users).values({ id, email, name, role, createdBy: actor, createdAt: now, updatedAt: now }),
      auditEntry(deps, actor, 'user', id, 'create', { email, role }),
    ]);
    return c.redirect('/users', 303);
  })

  .post('/users/:id', async (c) => {
    const deps = c.get('deps');
    const id = c.req.param('id');
    const action = ACTIONS[formValues(await c.req.parseBody()).action ?? ''];
    if (!action) return usersPage(c, { notice: { text: 'Unknown action.', kind: 'error' } }, 400);

    const actionName = Object.keys(ACTIONS).find((k) => ACTIONS[k] === action) ?? '';
    const guard: SQL = action.removesAdmin ? sql`(${users.role} <> 'admin' OR ${anotherActiveAdmin(id)})` : sql`1 = 1`;
    const now = deps.clock.now().toISOString();
    const [updated] = (await deps.db.batch([
      deps.db
        .update(users)
        .set({ ...action.set, updatedAt: now })
        .where(and(eq(users.id, id), guard))
        .returning({ id: users.id }),
      auditUserIf(deps, c.get('user').email, id, actionName, sql`changes() = 1`),
      // A deactivated user is signed out everywhere.
      deps.db
        .delete(sessions)
        .where(and(eq(sessions.userId, id), sql`(SELECT ${users.active} FROM ${users} WHERE ${users.id} = ${id}) = 0`)),
    ])) as [{ id: string }[], unknown, unknown];
    if (!updated.length && !(await getUser(deps.db, id))) return c.notFound();
    if (!updated.length)
      return usersPage(
        c,
        { notice: { text: 'Keep at least one active admin: make someone else an admin first.', kind: 'error' } },
        409,
      );
    return c.redirect('/users', 303);
  });

function forbidden(c: Context<AppEnv>) {
  return render(
    c,
    'Admins only',
    <>
      <h1>Admins only</h1>
      <p>Only admins can manage users.</p>
    </>,
    403,
  );
}
