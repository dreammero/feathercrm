import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { createScheduledDraft, getSchedule } from '../src/db/repo/schedules.ts';
import { runDailyJobs } from '../src/jobs/daily.ts';
import { isDue, nextPeriodStart, periodEnd, draftDate } from '../src/domain/recurring.ts';
import { audits } from './fixtures.ts';
import { APP_URL, testDeps } from './helpers.ts';

describe('period maths', () => {
  it('rolls a yearly period forward: Sep 21, 2025 - Sep 20, 2026 → Sep 21, 2026 - Sep 20, 2027', () => {
    const anchor = '2025-09-21';
    expect(periodEnd(anchor, '2025-09-21', 'yearly')).toBe('2026-09-20');
    const next = nextPeriodStart(anchor, '2025-09-21', 'yearly');
    expect(next).toBe('2026-09-21');
    expect(periodEnd(anchor, next, 'yearly')).toBe('2027-09-20');
  });

  it('keeps the anchor day and clamps it to short months, without drifting', () => {
    const starts = ['2026-01-31'];
    for (let i = 0; i < 4; i++) starts.push(nextPeriodStart('2026-01-31', starts.at(-1) ?? '', 'monthly'));
    expect(starts).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(nextPeriodStart('2028-01-31', '2028-01-31', 'monthly')).toBe('2028-02-29');
    expect(periodEnd('2026-01-31', '2026-01-31', 'monthly')).toBe('2026-02-27');
    expect(periodEnd('2026-01-31', '2026-02-28', 'monthly')).toBe('2026-03-30');
  });

  it('handles quarters and yearly leap days', () => {
    expect(nextPeriodStart('2025-11-30', '2025-11-30', 'quarterly')).toBe('2026-02-28');
    expect(nextPeriodStart('2025-11-30', '2026-02-28', 'quarterly')).toBe('2026-05-30');
    expect(periodEnd('2025-11-30', '2025-11-30', 'quarterly')).toBe('2026-02-27');
    expect(nextPeriodStart('2024-02-29', '2024-02-29', 'yearly')).toBe('2025-02-28');
    expect(nextPeriodStart('2024-02-29', '2027-02-28', 'yearly')).toBe('2028-02-29');
  });

  it('is due from lead days before the period starts', () => {
    expect(draftDate('2026-09-21', 15)).toBe('2026-09-06');
    expect(isDue('2026-09-21', 15, '2026-09-05')).toBe(false);
    expect(isDue('2026-09-21', 15, '2026-09-06')).toBe(true);
    expect(isDue('2026-09-21', 0, '2026-09-21')).toBe(true);
  });
});

// ---------- the daily job ----------

let n = 0;
const NPT = (date: string) => ({ now: () => new Date(`${date}T00:30:00.000+05:45`) });

async function setApprover(email: string) {
  await env.DB.prepare(
    `UPDATE settings SET approver_email = ?, mail_from_email = 'billing@crm.merodream.com', mail_from_name = 'Dream Mero', default_vat_bps = 1300 WHERE id = 1`,
  )
    .bind(email)
    .run();
}

async function client(archived = false) {
  const id = `rc-${++n}`;
  const now = '2026-01-01T00:00:00.000Z';
  await env.DB.prepare(
    `INSERT INTO clients (id, name, address, archived_at, created_at, updated_at) VALUES (?, ?, 'Barahipath, Pokhara-06', ?, ?, ?)`,
  )
    .bind(id, `Hotel Niwas ${n}`, archived ? now : null, now, now)
    .run();
  return id;
}

const HOSTING = [
  {
    description: 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs',
    reference: 'www.hotelniwas.com',
    taxable: true,
    rate_input_paisa: 1_700_000,
    qty_milli: 1000,
  },
];

async function schedule(p: {
  clientId: string;
  next: string;
  frequency?: 'monthly' | 'quarterly' | 'yearly';
  lead?: number;
  active?: boolean;
  items?: unknown[];
}) {
  const id = `rs-${++n}`;
  const now = '2026-01-01T00:00:00.000Z';
  await env.DB.prepare(
    `INSERT INTO recurring_schedules (id, client_id, name, frequency, anchor_date, next_period_start, lead_days, vat_mode,
       items_json, discount_input_paisa, active, created_by, created_at, updated_at)
     VALUES (?, ?, 'Hosting', ?, ?, ?, ?, 'inclusive', ?, 0, ?, 'staff@merodream.com', ?, ?)`,
  )
    .bind(
      id,
      p.clientId,
      p.frequency ?? 'yearly',
      p.next,
      p.next,
      p.lead ?? 15,
      JSON.stringify(p.items ?? HOSTING),
      p.active === false ? 0 : 1,
      now,
      now,
    )
    .run();
  return id;
}

const draftsOf = (scheduleId: string) =>
  env.DB.prepare(`SELECT * FROM invoices WHERE schedule_id = ? ORDER BY period_start`)
    .bind(scheduleId)
    .all<Record<string, string | number | null>>()
    .then((r) => r.results);
const scheduleRow = (id: string) =>
  env.DB.prepare(`SELECT * FROM recurring_schedules WHERE id = ?`).bind(id).first<Record<string, string | number | null>>();

describe('daily job', () => {
  // Storage is shared within this file: pause earlier tests' schedules so each run sees only its own.
  beforeEach(async () => {
    await env.DB.prepare(`UPDATE recurring_schedules SET active = 0`).run();
  });

  it('creates the draft 15 days ahead with the new period on its lines, advances the schedule and emails the approver', async () => {
    await setApprover('approver@merodream.com');
    const id = await schedule({ clientId: await client(), next: '2026-09-21' });

    const early = testDeps({ clock: NPT('2026-09-05') });
    await runDailyJobs(early);
    expect(await draftsOf(id)).toEqual([]);
    expect(early.sent).toEqual([]);

    const deps = testDeps({ clock: NPT('2026-09-06') });
    const result = await runDailyJobs(deps);
    const drafts = await draftsOf(id);
    expect(drafts).toHaveLength(1);
    const draft = drafts[0];
    expect(draft).toMatchObject({
      status: 'draft',
      period_start: '2026-09-21',
      vat_mode: 'inclusive',
      vat_bps: 1300,
      total_paisa: 1_700_000,
      taxable_paisa: 1_504_425,
      created_by: 'cron',
    });
    expect(result.created.map((c) => c.invoiceId)).toEqual([draft?.id]);
    const lines = await env.DB.prepare(
      `SELECT period_from, period_to, reference, amount_paisa FROM invoice_items WHERE invoice_id = ?`,
    )
      .bind(draft?.id)
      .all();
    expect(lines.results).toEqual([
      { period_from: '2026-09-21', period_to: '2027-09-20', reference: 'www.hotelniwas.com', amount_paisa: 1_504_425 },
    ]);
    expect(await scheduleRow(id)).toMatchObject({ next_period_start: '2027-09-21', last_run_at: deps.clock.now().toISOString() });
    expect(await audits(String(draft?.id))).toEqual(['create_recurring']);

    expect(deps.sent).toHaveLength(1);
    const mail = deps.sent[0];
    expect(mail?.to).toEqual(['approver@merodream.com']);
    expect(mail?.from.email).toBe('billing@crm.merodream.com');
    expect(mail?.subject).toBe('1 recurring proforma draft to review');
    expect(mail?.text).toContain(`${APP_URL}/invoices/${draft?.id}`);
    expect(mail?.text).toContain('Sep 21, 2026 - Sep 20, 2027');
    expect(mail?.text).toContain('17,000.00');
    expect(mail?.html).toContain(`href="${APP_URL}/invoices/${draft?.id}"`);
  });

  it('gives exactly one draft per period when run twice or twice in parallel', async () => {
    await setApprover('approver@merodream.com');
    const a = await schedule({ clientId: await client(), next: '2026-10-01', frequency: 'monthly' });
    const deps = testDeps({ clock: NPT('2026-09-20') });
    await Promise.all([runDailyJobs(deps), runDailyJobs(deps)]);
    await runDailyJobs(deps);
    expect((await draftsOf(a)).map((d) => d.period_start)).toEqual(['2026-10-01']);
    expect((await scheduleRow(a))?.next_period_start).toBe('2026-11-01');
    const [only] = await draftsOf(a);
    const listed = deps.sent.flatMap((m) => m.text.match(/\/invoices\/\w+/g) ?? []);
    expect(listed.filter((l) => l.endsWith(String(only?.id)))).toHaveLength(1);
  });

  it('never moves a schedule back when a stale run arrives after it moved on', async () => {
    await setApprover('');
    const id = await schedule({ clientId: await client(), next: '2026-10-01', frequency: 'monthly', lead: 0 });
    const deps = testDeps({ clock: NPT('2026-12-05') });
    const stale = await getSchedule(deps.db, id);
    await runDailyJobs(deps);
    expect((await scheduleRow(id))?.next_period_start).toBe('2027-01-01');
    if (!stale) throw new Error('schedule missing');
    const r = await createScheduledDraft(deps, stale, { vatBps: 1300, noteText: 'Note' }, 'cron');
    expect(r).toMatchObject({ invoiceId: null, advanced: false });
    expect((await scheduleRow(id))?.next_period_start).toBe('2027-01-01');
    expect((await draftsOf(id)).map((d) => d.period_start)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
  });

  it('catches up missed periods in order and skips paused schedules and archived clients', async () => {
    await setApprover('');
    const behind = await schedule({ clientId: await client(), next: '2026-06-15', frequency: 'monthly', lead: 0 });
    const paused = await schedule({ clientId: await client(), next: '2026-06-15', active: false });
    const archived = await schedule({ clientId: await client(true), next: '2026-06-15' });
    const deps = testDeps({ clock: NPT('2026-09-01') });
    await runDailyJobs(deps);
    expect((await draftsOf(behind)).map((d) => d.period_start)).toEqual(['2026-06-15', '2026-07-15', '2026-08-15']);
    expect((await scheduleRow(behind))?.next_period_start).toBe('2026-09-15');
    expect(await draftsOf(paused)).toEqual([]);
    expect(await draftsOf(archived)).toEqual([]);
    expect(deps.sent).toEqual([]); // no approver set: drafts are still created
  });

  it('stays within the D1 query budget per run and continues on the next run', async () => {
    await setApprover('');
    const clientId = await client();
    const ids = [];
    for (let i = 0; i < 15; i++) ids.push(await schedule({ clientId, next: '2027-03-01', frequency: 'yearly' }));
    const deps = testDeps({ clock: NPT('2027-02-20') });
    const first = await runDailyJobs(deps);
    expect(first.created.length).toBeGreaterThan(0);
    expect(first.created.length).toBeLessThan(15);
    expect(first.queries).toBeLessThanOrEqual(45);
    const second = await runDailyJobs(deps);
    const third = await runDailyJobs(deps);
    expect(first.created.length + second.created.length + third.created.length).toBe(15);
    for (const id of ids) expect(await draftsOf(id)).toHaveLength(1);
  });

  it('still creates the drafts when the approval email fails', async () => {
    await setApprover('approver@merodream.com');
    const id = await schedule({ clientId: await client(), next: '2027-05-01' });
    const deps = testDeps({
      clock: NPT('2027-04-20'),
      mailer: {
        name: 'brevo',
        send: async () => {
          throw new Error('down');
        },
      },
    });
    const result = await runDailyJobs(deps);
    expect(await draftsOf(id)).toHaveLength(1);
    expect(result.emailed).toBe(false);
  });
});
