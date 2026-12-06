// Audit log as a timeline: who did what to which record, newest first, with filters and keyset paging.
import { Hono } from 'hono';
import { auditFilterOptions, auditNames, auditPage, cursorOf, type AuditFilter } from '../db/repo/audit.ts';
import { ENTITY_LABELS, describeEntry, relativeTime, type EntityHue } from '../domain/audit-view.ts';
import { formatTimestampNpt } from '../domain/clock.ts';
import { Icon, type IconName } from '../views/icons.tsx';
import { render } from '../views/layout.tsx';
import { PageHead } from '../views/table.tsx';
import type { AppEnv } from './env.ts';

const PAGE = 50;
const KEYS = ['entity', 'id', 'action', 'actor'] as const;

const ICONS: Record<string, IconName> = {
  invoice: 'proformas',
  invoice_counter: 'proformas',
  client: 'clients',
  contact: 'clients',
  project: 'projects',
  project_file: 'file',
  schedule: 'recurring',
  user: 'users',
  settings: 'settings',
  demo_request: 'inbox',
};

function href(f: AuditFilter, change: Partial<AuditFilter> = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...change })) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `/audit?${s}` : '/audit';
}

function parseDetails(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const actorName = (email: string) => (email === 'cron' ? 'Daily schedule run' : email);

export const auditRoutes = new Hono<AppEnv>().get('/audit', async (c) => {
  const deps = c.get('deps');
  const filter: AuditFilter = {};
  for (const k of KEYS) filter[k] = c.req.query(k)?.trim() || undefined;
  const before = c.req.query('before') || undefined;
  const [{ rows, more }, options] = await Promise.all([
    auditPage(deps.db, { ...filter, before }, PAGE),
    auditFilterOptions(deps.db),
  ]);
  const names = await auditNames(deps.db, rows);
  const now = deps.clock.now();
  const active = KEYS.filter((k) => filter[k]);
  const chipLabel = (k: (typeof KEYS)[number], v: string) =>
    k === 'entity' ? (ENTITY_LABELS[v] ?? v) : k === 'actor' ? actorName(v) : k === 'id' ? `record ${v}` : v.replaceAll('_', ' ');
  const last = rows.at(-1);

  return render(
    c,
    'Audit log',
    <>
      <PageHead title="Audit log" sub="Every change, sign-in and email, newest first. Times are Nepal time." />
      <section class="card timeline-card">
        <header class="timeline-head">
          <div>
            <h2>Activity</h2>
            <p>{before ? 'Older entries' : 'Latest entries'}</p>
          </div>
          <details class="menu filter-menu">
            <summary class="tool-button">
              <Icon name="plus" size={16} />
              Filter
            </summary>
            <div class="menu-panel menu-end">
              <form method="get" action="/audit" class="filter-form">
                {filter.id && <input type="hidden" name="id" value={filter.id} />}
                <label>
                  Record type
                  <select name="entity">
                    <option value="">Any</option>
                    {Object.entries(ENTITY_LABELS).map(([value, label]) => (
                      <option value={value} selected={filter.entity === value}>
                        {label.replace(/^./, (ch) => ch.toUpperCase())}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Action
                  <select name="action">
                    <option value="">Any</option>
                    {[...new Set([...options.actions, ...(filter.action ? [filter.action] : [])])].map((a) => (
                      <option value={a} selected={filter.action === a}>
                        {a.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Person
                  <select name="actor">
                    <option value="">Anyone</option>
                    {[...new Set([...options.actors, ...(filter.actor ? [filter.actor] : [])])].map((a) => (
                      <option value={a} selected={filter.actor === a}>
                        {actorName(a)}
                      </option>
                    ))}
                  </select>
                </label>
                <div class="filter-actions">
                  <a href="/audit" class="secondary" role="button">
                    Clear
                  </a>
                  <button type="submit">Apply</button>
                </div>
              </form>
            </div>
          </details>
        </header>
        {active.length > 0 && (
          <ul class="filter-chips" aria-label="Active filters">
            {active.map((k) => (
              <li>
                <a
                  class="filter-chip"
                  href={href(filter, { [k]: undefined })}
                  aria-label={`Remove filter ${chipLabel(k, filter[k] ?? '')}`}
                >
                  {chipLabel(k, filter[k] ?? '')}
                  <Icon name="close" size={14} />
                </a>
              </li>
            ))}
          </ul>
        )}
        {rows.length ? (
          <ol class="timeline">
            {rows.map((r) => {
              const details = parseDetails(r.detailsJson);
              const e = describeEntry(
                { entityType: r.entityType, entityId: r.entityId, action: r.action, details },
                names.get(`${r.entityType}:${r.entityId}`),
              );
              return (
                <li class="timeline-item">
                  <span class={`timeline-icon hue-${e.hue satisfies EntityHue}`} aria-hidden="true">
                    <Icon name={ICONS[r.entityType] ?? 'audit'} size={16} />
                  </span>
                  <div class="timeline-body">
                    <p class="timeline-title">{e.title}</p>
                    {e.description && <p class="timeline-desc">{e.description}</p>}
                    <p class="timeline-meta">
                      <a class="timeline-actor" href={href({ actor: r.actorEmail })}>
                        {actorName(r.actorEmail)}
                      </a>
                      <a class="tag" href={href({ entity: r.entityType })}>
                        {e.tags[0]?.label}
                      </a>
                      <a class={`tag tag-${e.tags[1]?.tone}`} href={href({ entity: r.entityType, action: r.action })}>
                        {e.tags[1]?.label}
                      </a>
                      {!filter.id && (
                        <a class="timeline-history" href={href({ entity: r.entityType, id: r.entityId })}>
                          History
                        </a>
                      )}
                    </p>
                  </div>
                  <time datetime={r.at} title={formatTimestampNpt(r.at)}>
                    {relativeTime(r.at, now)}
                  </time>
                </li>
              );
            })}
          </ol>
        ) : (
          <p class="timeline-empty">{active.length ? 'No entries match these filters.' : 'Nothing recorded yet.'}</p>
        )}
        {(more || before) && (
          <nav class="timeline-more" aria-label="Older entries">
            {before && <a href={href(filter)}>Newest entries</a>}
            {more && last && (
              <a href={href({ ...filter, before: cursorOf(last) })} class="tool-button">
                Older entries
                <Icon name="arrowRight" size={16} />
              </a>
            )}
          </nav>
        )}
      </section>
    </>,
  );
});
