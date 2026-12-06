// The dashboard: what clients still owe, issued and paid per month, active projects, and the recurring drafts of the next 30 days.
import { Hono } from 'hono';
import { draftCount, issuedByMonth, paidByMonth, unpaidInvoices } from '../db/repo/invoices.ts';
import { listProjects } from '../db/repo/projects.ts';
import { activeSchedules } from '../db/repo/schedules.ts';
import { loadSettings } from '../db/repo/settings.ts';
import { lastMonths, monthlySeries } from '../domain/chart.ts';
import { todayNpt } from '../domain/clock.ts';
import { isOverdue, unpaidSummary } from '../domain/dashboard.ts';
import { daysBetween, formatDateLong, formatDateShort } from '../domain/format.ts';
import { STATUS_LABELS } from '../domain/invoice-state.ts';
import { formatPaisa } from '../domain/money.ts';
import { upcomingDrafts } from '../domain/recurring.ts';
import { MonthlyChart } from '../views/chart.tsx';
import { Icon } from '../views/icons.tsx';
import { render } from '../views/layout.tsx';
import { Figure, PageHead, Panel, StatusPill } from '../views/ui.tsx';
import { DataTable, EmptyRow } from '../views/table.tsx';
import type { AppEnv } from './env.ts';

const UPCOMING_DAYS = 30;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const homeRoutes = new Hono<AppEnv>().get('/', async (c) => {
  const deps = c.get('deps');
  const today = todayNpt(deps.clock.now());
  const fromMonth = lastMonths(today)[0] ?? today.slice(0, 7);
  const [settings, unpaid, projects, schedules, drafts, issued, paid] = await Promise.all([
    loadSettings(deps),
    unpaidInvoices(deps.db),
    listProjects(deps.db, { status: 'active' }),
    activeSchedules(deps.db),
    draftCount(deps.db),
    issuedByMonth(deps.db, fromMonth),
    paidByMonth(deps.db, fromMonth),
  ]);
  const money = (paisa: number) => formatPaisa(paisa, settings.indianGrouping);
  const { outstandingPaisa, overduePaisa, overdueCount } = unpaidSummary(unpaid, today);
  const upcoming = upcomingDrafts(schedules, today, UPCOMING_DAYS);

  return render(
    c,
    'Dashboard',
    <>
      <PageHead title="Dashboard" sub={`Today is ${formatDateLong(today)} in Nepal.`}>
        <a href="/invoices/new" role="button">
          <Icon name="plus" />
          New proforma
        </a>
      </PageHead>
      <ul class="figures" aria-label="Figures">
        <Figure
          name="outstanding"
          tone="feature"
          label="Outstanding, NPR"
          icon="wallet"
          value={money(outstandingPaisa)}
          note={plural(unpaid.length, 'unpaid proforma')}
        />
        <Figure
          name="overdue"
          tone={overdueCount ? 'alert' : undefined}
          label="Overdue, NPR"
          icon="alert"
          value={money(overduePaisa)}
          note={overdueCount ? `${plural(overdueCount, 'proforma')} past due` : 'Nothing past due'}
        />
        <Figure
          name="drafts"
          href="/invoices?status=draft"
          label="Drafts to review"
          icon="draft"
          value={drafts}
          note={drafts ? `${plural(drafts, 'draft')} to issue` : 'None waiting'}
        />
        <Figure
          name="projects"
          href="/projects?status=active"
          label="Active projects"
          icon="projects"
          value={projects.length}
          note="Excludes leads and paused"
        />
      </ul>
      <MonthlyChart points={monthlySeries(issued, paid, today)} indian={settings.indianGrouping} />
      {!settings.registrationNo && (
        <p class="notice">
          Start with <a href="/settings">Settings</a>: company details, bank account and proforma numbering.
        </p>
      )}

      <DataTable
        id="unpaid"
        noun="unpaid proformas"
        title={
          <>
            <h2>Unpaid proformas</h2>
            <StatusPill tone="issued">{unpaid.length}</StatusPill>
          </>
        }
        columns={[
          { label: 'Number' },
          { label: 'Client' },
          { label: 'Date', sort: 'date' },
          { label: 'Age', sort: 'num' },
          { label: 'Due', sort: 'date' },
          { label: 'Status' },
          { label: 'Total (NPR)', num: true, sort: 'num' },
        ]}
        body={
          <tbody>
            {unpaid.length ? (
              unpaid.map((i) => {
                const overdue = isOverdue(i.dueDate, today);
                const age = i.invoiceDate ? daysBetween(i.invoiceDate, today) : null;
                return (
                  <tr>
                    <td>
                      <a href={`/invoices/${i.id}`} class="row-link">
                        {i.number}
                      </a>
                    </td>
                    <td>{i.clientName}</td>
                    <td data-value={i.invoiceDate ?? ''}>{i.invoiceDate ? formatDateShort(i.invoiceDate) : ''}</td>
                    <td data-value={age === null ? '' : String(age)}>{age === null ? '' : plural(age, 'day')}</td>
                    <td data-value={i.dueDate ?? ''}>
                      {i.dueDate ? formatDateShort(i.dueDate) : ''}
                      {overdue && (
                        <>
                          {' '}
                          <StatusPill tone="cancelled">Overdue</StatusPill>
                        </>
                      )}
                    </td>
                    <td>
                      <StatusPill tone={i.status}>{STATUS_LABELS[i.status]}</StatusPill>
                    </td>
                    <td class="num" data-value={String(i.totalPaisa)}>
                      {money(i.totalPaisa)}
                    </td>
                  </tr>
                );
              })
            ) : (
              <EmptyRow colspan={7}>Nothing outstanding.</EmptyRow>
            )}
          </tbody>
        }
        foot={
          unpaid.length > 0 && (
            <tfoot>
              <tr>
                <th colspan={6} class="num">
                  Outstanding
                </th>
                <th class="num">{money(outstandingPaisa)}</th>
              </tr>
            </tfoot>
          )
        }
      />

      <div class="split">
        <Panel title="Active projects" action={<a href="/projects?status=active">All projects</a>} empty="No active projects.">
          {projects.length > 0 && (
            <ul>
              {projects.map((p) => (
                <li>
                  <a href={`/projects/${p.id}`}>{p.name}</a> <small>· {p.clientName}</small>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title={`Recurring drafts, next ${UPCOMING_DAYS} days`}
          action={<a href="/schedules">Schedules</a>}
          empty="None in the next 30 days."
        >
          {upcoming.length > 0 && (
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
          )}
        </Panel>
      </div>
    </>,
  );
});
