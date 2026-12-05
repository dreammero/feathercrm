// The dashboard: what clients still owe, active projects, and the recurring drafts of the next 30 days.
import { Hono } from 'hono';
import { draftCount, unpaidInvoices } from '../db/repo/invoices.ts';
import { listProjects } from '../db/repo/projects.ts';
import { activeSchedules } from '../db/repo/schedules.ts';
import { loadSettings } from '../db/repo/settings.ts';
import { todayNpt } from '../domain/clock.ts';
import { daysBetween, formatDateLong, formatDateShort } from '../domain/format.ts';
import { STATUS_LABELS } from '../domain/invoice-state.ts';
import { formatPaisa } from '../domain/money.ts';
import { upcomingDrafts } from '../domain/recurring.ts';
import { render } from '../views/layout.tsx';
import type { AppEnv } from './env.ts';

const UPCOMING_DAYS = 30;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const homeRoutes = new Hono<AppEnv>().get('/', async (c) => {
  const deps = c.get('deps');
  const today = todayNpt(deps.clock.now());
  const [settings, unpaid, projects, schedules, drafts] = await Promise.all([
    loadSettings(deps),
    unpaidInvoices(deps.db),
    listProjects(deps.db, { status: 'active' }),
    activeSchedules(deps.db),
    draftCount(deps.db),
  ]);
  const money = (paisa: number) => formatPaisa(paisa, settings.indianGrouping);
  const outstanding = unpaid.reduce((sum, i) => sum + i.totalPaisa, 0);
  const upcoming = upcomingDrafts(schedules, today, UPCOMING_DAYS);

  return render(
    c,
    'Dashboard',
    <>
      <h1>Dashboard</h1>
      {!settings.registrationNo && (
        <p class="notice">
          Start with <a href="/settings">Settings</a>: company details, bank account and proforma numbering.
        </p>
      )}
      {drafts > 0 && (
        <p class="notice">
          <a href="/invoices?status=draft">{plural(drafts, 'draft')}</a> waiting to be reviewed and issued.
        </p>
      )}

      <section>
        <h2>Unpaid proformas</h2>
        <div class="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Client</th>
                <th>Date</th>
                <th>Age</th>
                <th>Due</th>
                <th>Status</th>
                <th class="num">Total (NPR)</th>
              </tr>
            </thead>
            <tbody>
              {unpaid.length ? (
                unpaid.map((i) => {
                  const overdue = i.dueDate !== null && i.dueDate < today;
                  return (
                    <tr>
                      <td>
                        <a href={`/invoices/${i.id}`}>{i.number}</a>
                      </td>
                      <td>{i.clientName}</td>
                      <td>{i.invoiceDate ? formatDateShort(i.invoiceDate) : ''}</td>
                      <td>{i.invoiceDate ? plural(daysBetween(i.invoiceDate, today), 'day') : ''}</td>
                      <td>
                        {i.dueDate ? formatDateShort(i.dueDate) : ''}
                        {overdue && (
                          <>
                            {' '}
                            <span class="status status-cancelled">Overdue</span>
                          </>
                        )}
                      </td>
                      <td>
                        <span class={`status status-${i.status}`}>{STATUS_LABELS[i.status]}</span>
                      </td>
                      <td class="num">{money(i.totalPaisa)}</td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colspan={7}>Nothing outstanding.</td>
                </tr>
              )}
            </tbody>
            {unpaid.length > 0 && (
              <tfoot>
                <tr>
                  <th colspan={6} class="num">
                    Outstanding
                  </th>
                  <th class="num">{money(outstanding)}</th>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <div class="grid">
        <section>
          <h2>Active projects</h2>
          {projects.length ? (
            <ul>
              {projects.map((p) => (
                <li>
                  <a href={`/projects/${p.id}`}>{p.name}</a> <small>· {p.clientName}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p>No active projects.</p>
          )}
        </section>
        <section>
          <h2>Recurring drafts, next {UPCOMING_DAYS} days</h2>
          {upcoming.length ? (
            <ul>
              {upcoming.map((u) => (
                <li>
                  {u.draftOn <= today ? 'Next morning' : formatDateLong(u.draftOn)}:{' '}
                  <a href={`/schedules/${u.schedule.id}`}>{u.schedule.name}</a>{' '}
                  <small>
                    · {u.schedule.clientName} · {formatDateShort(u.periodStart)} - {formatDateShort(u.periodEnd)}
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              None. <a href="/schedules">Recurring schedules</a>
            </p>
          )}
        </section>
      </div>
    </>,
  );
});
