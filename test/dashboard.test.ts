import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { unpaidSummary } from '../src/domain/dashboard.ts';
import { daysBetween } from '../src/domain/format.ts';
import { upcomingDrafts } from '../src/domain/recurring.ts';
import { testApp } from './helpers.ts';

const NPT = (date: string) => ({ now: () => new Date(`${date}T00:30:00.000+05:45`) });
const T = '2026-01-01T00:00:00.000Z';

let seeded = false;
async function seed() {
  if (seeded) return;
  seeded = true;
  const db = env.DB;
  await db.batch([
    db
      .prepare(`INSERT INTO clients (id, name, created_at, updated_at) VALUES ('d-c1', 'Hotel Niwas Pvt. Ltd.', ?, ?)`)
      .bind(T, T),
    db.prepare(`INSERT INTO clients (id, name, created_at, updated_at) VALUES ('d-c2', 'Plant Basti', ?, ?)`).bind(T, T),
    ...[
      ['d-i1', 'issued', 'PI-2083-84-0001', '2026-10-16', null, 1_700_000],
      ['d-i2', 'sent', 'PI-2083-84-0002', '2026-11-20', '2026-11-30', 1_327_280],
      ['d-i3', 'paid', 'PI-2083-84-0003', '2026-11-01', null, 500_000],
      ['d-i4', 'cancelled', 'PI-2083-84-0004', '2026-11-02', null, 600_000],
    ].map(([id, status, number, date, due, total]) =>
      db
        .prepare(
          `INSERT INTO invoices (id, client_id, status, number, invoice_date, due_date, total_paisa, vat_bps, note_text, created_by, created_at, updated_at)
           VALUES (?, 'd-c1', ?, ?, ?, ?, ?, 1300, 'n', 'a@b.c', ?, ?)`,
        )
        .bind(id, status, number, date, due, total, T, T),
    ),
    db
      .prepare(
        `INSERT INTO invoices (id, client_id, status, vat_bps, note_text, created_by, created_at, updated_at) VALUES ('d-i5', 'd-c2', 'draft', 1300, 'n', 'cron', ?, ?)`,
      )
      .bind(T, T),
    db
      .prepare(
        `INSERT INTO projects (id, client_id, name, status, created_at, updated_at) VALUES ('d-p1', 'd-c1', 'Website redesign', 'active', ?, ?)`,
      )
      .bind(T, T),
    db
      .prepare(
        `INSERT INTO projects (id, client_id, name, status, created_at, updated_at) VALUES ('d-p2', 'd-c1', 'Mobile app pitch', 'lead', ?, ?)`,
      )
      .bind(T, T),
    ...[
      ['d-s1', 'Monthly maintenance', 'monthly', '2026-12-04', 0, 1],
      ['d-s2', 'Yearly hosting', 'yearly', '2027-03-01', 15, 1],
      ['d-s3', 'Paused support', 'monthly', '2026-12-10', 5, 0],
    ].map(([id, name, freq, next, lead, active]) =>
      db
        .prepare(
          `INSERT INTO recurring_schedules (id, client_id, name, frequency, anchor_date, next_period_start, lead_days, items_json, active, created_by, created_at, updated_at)
           VALUES (?, 'd-c2', ?, ?, ?, ?, ?, '[]', ?, 'a@b.c', ?, ?)`,
        )
        .bind(id, name, freq, next, next, lead, active, T, T),
    ),
  ]);
}

describe('dashboard', () => {
  it('counts days and lists the next 30 days of recurring drafts, several periods of a monthly schedule included', () => {
    expect(daysBetween('2026-10-16', '2026-12-05')).toBe(50);
    const s = (next: string, lead: number, frequency: 'monthly' | 'yearly') => ({
      name: next,
      nextPeriodStart: next,
      anchorDate: next,
      leadDays: lead,
      frequency,
    });
    const list = upcomingDrafts(
      [
        s('2026-12-15', 5, 'monthly'),
        s('2027-03-01', 15, 'yearly'),
        s('2026-12-01', 15, 'yearly'),
        s('2026-12-04', 0, 'monthly'),
      ],
      '2026-12-05',
      30,
    );
    expect(list.map((d) => [d.schedule.name, d.draftOn, d.periodStart])).toEqual([
      ['2026-12-01', '2026-11-16', '2026-12-01'], // overdue: made at the next run
      ['2026-12-04', '2026-12-04', '2026-12-04'],
      ['2026-12-15', '2026-12-10', '2026-12-15'], // its next period (draft Jan 10) is beyond Jan 4
      ['2026-12-04', '2027-01-04', '2027-01-04'], // a monthly schedule can appear twice
    ]);
  });

  it('sums outstanding and overdue proformas; a due date of today is not overdue yet', () => {
    const unpaid = [
      { totalPaisa: 1_700_000, dueDate: null },
      { totalPaisa: 1_327_280, dueDate: '2026-11-30' },
      { totalPaisa: 250_000, dueDate: '2026-12-05' },
    ];
    expect(unpaidSummary(unpaid, '2026-12-05')).toEqual({
      outstandingPaisa: 3_277_280,
      overduePaisa: 1_327_280,
      overdueCount: 1,
    });
    expect(unpaidSummary([], '2026-12-05')).toEqual({ outstandingPaisa: 0, overduePaisa: 0, overdueCount: 0 });
  });

  it('shows unpaid proformas with their age, active projects and upcoming recurring drafts', async () => {
    await seed();
    const t = testApp({ clock: NPT('2026-12-05') });
    const res = await t.request('/');
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain('PI-2083-84-0001');
    expect(html).toContain('PI-2083-84-0002');
    expect(html).not.toContain('PI-2083-84-0003'); // paid
    expect(html).not.toContain('PI-2083-84-0004'); // cancelled
    expect(html).toContain('50 days');
    expect(html).toContain('15 days');
    expect(html).toContain('Overdue'); // due Nov 30
    expect(html).toContain('30,272.80'); // 17,000.00 + 13,272.80 outstanding

    expect(html).toContain('Website redesign');
    expect(html).not.toContain('Mobile app pitch');

    expect(html).toContain('Monthly maintenance');
    expect(html).toContain('Next morning'); // Dec 4 draft not made yet
    expect(html).toContain('January 4, 2027');
    expect(html).not.toContain('Yearly hosting'); // draft on Feb 14, 2027: beyond 30 days
    expect(html).not.toContain('Paused support');

    expect(html).toContain('1 draft');
    expect(html).toContain('href="/invoices?status=draft"');

    // The figures row: outstanding, overdue, drafts, active projects.
    const figure = (name: string) => html.match(new RegExp(`data-figure="${name}"[^>]*>([^<]*)<`))?.[1];
    expect(figure('outstanding')).toBe('30,272.80');
    expect(figure('overdue')).toBe('13,272.80');
    expect(figure('drafts')).toBe('1');
    expect(figure('projects')).toBe('1');
  });

  it('charts issued (by invoice date, cancelled left out) and paid (by payment date) amounts over the last 12 months', async () => {
    await seed();
    await env.DB.prepare(`UPDATE invoices SET paid_at = '2026-12-02', paid_by = 'a@b.c' WHERE id = 'd-i3'`).run();
    const t = testApp({ clock: NPT('2026-12-05') });
    const html = await (await t.request('/')).text();
    const chart = html.slice(html.indexOf('data-chart'));
    const row = (month: string) =>
      chart.match(new RegExp(`<td>${month}</td><td class="num">([^<]*)</td><td class="num">([^<]*)</td>`))?.slice(1);

    expect(chart).toContain('Issued and paid, last 12 months');
    expect(row('Jan 2026')).toEqual(['0.00', '0.00']);
    expect(row('Oct 2026')).toEqual(['17,000.00', '0.00']);
    expect(row('Nov 2026')).toEqual(['18,272.80', '0.00']); // 13,272.80 + 5,000.00; the cancelled 6,000.00 left out
    expect(row('Dec 2026')).toEqual(['0.00', '5,000.00']);
    expect(chart).not.toContain('Dec 2025');
    expect(chart).toContain('data-month="Nov 2026" data-issued="18,272.80" data-paid="0.00"');
  });

  it('marks the current section in the nav and offers a skip link to the content', async () => {
    const t = testApp();
    const html = await (await t.request('/clients')).text();
    expect(html).toMatch(/<a[^>]*class="skip-link"[^>]*href="#content"/);
    expect(html).toContain('<main id="content"');
    expect(html).toMatch(/<a href="\/clients" aria-current="page"/);
    expect(html).not.toMatch(/<a href="\/" aria-current="page"/);
    expect(html).toContain('src="/images/feather-mark.png"');
  });

  it('follows the system theme until the user picks one, then keeps it', async () => {
    const t = testApp();
    const system = await (await t.request('/')).text();
    expect(system).toMatch(/<html lang="en">/);
    expect(system).toContain('data-theme-toggle');
    const dark = await (await t.request('/', { headers: { cookie: 'feather_theme=dark' } })).text();
    expect(dark).toMatch(/<html lang="en" data-theme="dark">/);
    const light = await (await t.request('/', { headers: { cookie: 'feather_theme=light' } })).text();
    expect(light).toMatch(/<html lang="en" data-theme="light">/);
    const junk = await (await t.request('/', { headers: { cookie: 'feather_theme="><script>' } })).text();
    expect(junk).toMatch(/<html lang="en">/);
  });
});
