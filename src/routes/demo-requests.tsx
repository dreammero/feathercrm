// Demo requests from the landing page (admins only): newest first, each marked contacted once someone wrote back.
import { and, desc, eq, isNull } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry } from '../audit.ts';
import { demoRequests } from '../db/schema.ts';
import { formatTimestampNpt } from '../domain/clock.ts';
import { render } from '../views/layout.tsx';
import { PageHead, StatusPill } from '../views/ui.tsx';
import { DataTable, EmptyRow } from '../views/table.tsx';
import type { AppEnv } from './env.ts';

const PAGE = 500;

function forbidden(c: Context<AppEnv>) {
  return render(
    c,
    'Admins only',
    <>
      <h1>Admins only</h1>
      <p>Only admins can see demo requests.</p>
    </>,
    403,
  );
}

export const demoRequestRoutes = new Hono<AppEnv>()
  .use('/demo-requests', async (c, next) => (c.get('user').role === 'admin' ? next() : forbidden(c)))
  .use('/demo-requests/*', async (c, next) => (c.get('user').role === 'admin' ? next() : forbidden(c)))

  .get('/demo-requests', async (c) => {
    const rows = await c.get('deps').db.select().from(demoRequests).orderBy(desc(demoRequests.createdAt)).limit(PAGE);
    const open = rows.filter((r) => !r.contactedAt).length;
    return render(
      c,
      'Demo requests',
      <>
        <PageHead
          title="Demo requests"
          sub={`From the website's demo form, newest first. ${open} waiting for a reply. Reply from your own email, then mark the request contacted.`}
        />
        <DataTable
          id="demo-requests"
          noun="requests"
          search={{ placeholder: 'Search requests' }}
          columns={[
            { label: 'Received', sort: 'date' },
            { label: 'Email' },
            { label: 'Name' },
            { label: 'Company' },
            { label: 'Message', sort: false, optional: true },
            { label: 'Status' },
            { label: 'Action', sort: false, noExport: true, hiddenLabel: true },
          ]}
          body={
            <tbody>
              {rows.length ? (
                rows.map((r) => (
                  <tr>
                    <td data-value={r.createdAt}>{formatTimestampNpt(r.createdAt)}</td>
                    <td>
                      <a href={`mailto:${r.email}`}>{r.email}</a>
                    </td>
                    <td>{r.name ?? ''}</td>
                    <td>{r.company ?? ''}</td>
                    <td class="wrap-cell">{r.message ?? ''}</td>
                    <td>
                      {r.contactedAt ? (
                        <StatusPill tone="paid" title={`${formatTimestampNpt(r.contactedAt)} by ${r.contactedBy ?? ''}`}>
                          Contacted
                        </StatusPill>
                      ) : (
                        <StatusPill tone="issued">New</StatusPill>
                      )}
                    </td>
                    <td>
                      {!r.contactedAt && (
                        <form method="post" action={`/demo-requests/${r.id}/contacted`}>
                          <button type="submit" class="secondary small">
                            Mark contacted
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <EmptyRow colspan={7}>No demo requests yet.</EmptyRow>
              )}
            </tbody>
          }
        />
      </>,
    );
  })

  .post('/demo-requests/:id/contacted', async (c) => {
    const deps = c.get('deps');
    const id = c.req.param('id');
    const row = await deps.db.query.demoRequests.findFirst({ where: eq(demoRequests.id, id) });
    if (!row) return c.notFound();
    if (!row.contactedAt) {
      const user = c.get('user').email;
      await deps.db.batch([
        deps.db
          .update(demoRequests)
          .set({ contactedAt: deps.clock.now().toISOString(), contactedBy: user })
          .where(and(eq(demoRequests.id, id), isNull(demoRequests.contactedAt))),
        auditEntry(deps, user, 'demo_request', id, 'contacted', { email: row.email }),
      ]);
    }
    return c.redirect('/demo-requests', 303);
  });
