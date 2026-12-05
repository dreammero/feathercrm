// The dashboard: what clients still owe, active projects, and the recurring drafts of the next 30 days.
import { Hono } from 'hono';
import { draftCount, unpaidInvoices } from '../db/repo/invoices.ts';
import { listProjects } from '../db/repo/projects.ts';
import { activeSchedules } from '../db/repo/schedules.ts';
import { loadSettings } from '../db/repo/settings.ts';
import { todayNpt } from '../domain/clock.ts';
import { isOverdue, unpaidSummary } from '../domain/dashboard.ts';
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
  const { outstandingPaisa, overduePaisa, overdueCount } = unpaidSummary(unpaid, today);
  const upcoming = upcomingDrafts(schedules, today, UPCOMING_DAYS);

  return render(
    c,
    'Dashboard',
    <>
      <h1>Dashboard</h1>
      <ul class="figures" aria-label="Figures">
        <li class="figure">
          <span class="figure-label">Outstanding, NPR</span>
          <span class="figure-value" data-figure="outstanding">
            {money(outstandingPaisa)}
          </span>
          <span class="figure-note">{plural(unpaid.length, 'unpaid proforma')}</span>
        </li>
        <li class={`figure${overdueCount ? ' figure-alert' : ''}`}>
          <span class="figure-label">Overdue, NPR</span>
          <span class="figure-value" data-figure="overdue">
            {money(overduePaisa)}
          </span>
          <span class="figure-note">{overdueCount ? `${plural(overdueCount, 'proforma')} past due` : 'Nothing past due'}</span>
        </li>
        <li class="figure">
          <a href="/invoices?status=draft">
            <span class="figure-label">Drafts to review</span>
            <span class="figure-value" data-figure="drafts">
              {drafts}
            </span>
            <span class="figure-note">{drafts ? `${plural(drafts, 'draft')} to issue` : 'None waiting'}</span>
          </a>
        </li>
        <li class="figure">
          <a href="/projects?status=active">
            <span class="figure-label">Active projects</span>
            <span class="figure-value" data-figure="projects">
              {projects.length}
            </span>
            <span class="figure-note">Excludes leads and paused</span>
          </a>
        </li>
      </ul>
      {!settings.registrationNo && (
        <p class="notice">
          Start with <a href="/settings">Settings</a>: company details, bank account and proforma numbering.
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
                  const overdue = isOverdue(i.dueDate, today);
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
                  <th class="num">{money(outstandingPaisa)}</th>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <div class="grid">
        <section class="panel">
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
        <section class="panel">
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
