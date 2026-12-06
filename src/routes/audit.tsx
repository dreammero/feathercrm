import { and, desc, eq, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { auditLog } from '../db/schema.ts';
import { formatTimestampNpt } from '../domain/clock.ts';
import { render } from '../views/layout.tsx';
import { DataTable, EmptyRow, PageHead } from '../views/table.tsx';
import type { AppEnv } from './env.ts';

export const auditRoutes = new Hono<AppEnv>().get('/audit', async (c) => {
  const entity = c.req.query('entity');
  const id = c.req.query('id');
  const filters: SQL[] = [];
  if (entity) filters.push(eq(auditLog.entityType, entity));
  if (id) filters.push(eq(auditLog.entityId, id));
  const rows = await c
    .get('deps')
    .db.select()
    .from(auditLog)
    .where(and(...filters))
    .orderBy(desc(auditLog.at))
    .limit(200);
  return render(
    c,
    'Audit log',
    <>
      <PageHead
        title="Audit log"
        sub={`Latest 200 entries${entity ? ` for ${entity}${id ? ` ${id}` : ''}` : ''}. Times are Nepal time.`}
      />
      <DataTable
        id="audit"
        noun="entries"
        search={{ placeholder: 'Search the log' }}
        columns={[
          { label: 'When', optional: false, sort: false },
          { label: 'Who' },
          { label: 'What' },
          { label: 'Action' },
          { label: 'Details', sort: false },
        ]}
        body={
          <tbody>
            {rows.length ? (
              rows.map((r) => (
                <tr>
                  <td>{formatTimestampNpt(r.at)}</td>
                  <td>{r.actorEmail}</td>
                  <td>
                    <a href={`/audit?entity=${encodeURIComponent(r.entityType)}&id=${encodeURIComponent(r.entityId)}`}>
                      {r.entityType} {r.entityId}
                    </a>
                  </td>
                  <td>
                    <span class="status">{r.action}</span>
                  </td>
                  <td>
                    <code class="details">{r.detailsJson ?? ''}</code>
                  </td>
                </tr>
              ))
            ) : (
              <EmptyRow colspan={5}>Nothing recorded yet.</EmptyRow>
            )}
          </tbody>
        }
      />
    </>,
  );
});
