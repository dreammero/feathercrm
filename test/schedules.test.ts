import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { newClient, postForm, type App, type Entries } from './fixtures.ts';
import { testApp, USER } from './helpers.ts';

const NPT = (date: string) => ({ now: () => new Date(`${date}T00:30:00.000+05:45`) });

function form(clientId: string, fields: Record<string, string> = {}, lines?: Entries): Entries {
  return [
    ...Object.entries({
      client_id: clientId,
      project_id: '',
      name: 'Yearly hosting',
      frequency: 'yearly',
      next_period_start: '2026-09-21',
      lead_days: '15',
      vat_mode: 'inclusive',
      discount: '0',
      ...fields,
    }),
    ...(lines ?? [
      ['line_description', 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs'],
      ['line_reference', 'www.hotelniwas.com'],
      ['line_taxable', '1'],
      ['line_rate', '17,000.00'],
      ['line_qty', '1'],
    ]),
  ];
}

const scheduleRow = (id: string) =>
  env.DB.prepare(`SELECT * FROM recurring_schedules WHERE id = ?`).bind(id).first<Record<string, string | number | null>>();
const scheduleAudits = (id: string) =>
  env.DB.prepare(`SELECT action FROM audit_log WHERE entity_type = 'schedule' AND entity_id = ? ORDER BY at, id`)
    .bind(id)
    .all<{ action: string }>()
    .then((r) => r.results.map((a) => a.action));

async function created(t: App, clientId: string, fields: Record<string, string> = {}) {
  const res = await postForm(t, '/schedules', form(clientId, fields));
  expect(res.status).toBe(303);
  return res.headers.get('location')?.split('/').pop() ?? '';
}

describe('schedules', () => {
  it('creates a schedule with template lines and shows the next period and draft date', async () => {
    const t = testApp({ clock: NPT('2026-08-01') });
    const clientId = await newClient(t);
    const id = await created(t, clientId);
    const row = await scheduleRow(id);
    expect(row).toMatchObject({
      client_id: clientId,
      name: 'Yearly hosting',
      frequency: 'yearly',
      anchor_date: '2026-09-21',
      next_period_start: '2026-09-21',
      lead_days: 15,
      vat_mode: 'inclusive',
      active: 1,
      created_by: USER,
    });
    expect(JSON.parse(String(row?.items_json))).toEqual([
      {
        description: 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs',
        reference: 'www.hotelniwas.com',
        taxable: true,
        rate_input_paisa: 1_700_000,
        qty_milli: 1000,
      },
    ]);
    expect(await scheduleAudits(id)).toEqual(['create']);
    const page = await (await t.request(`/schedules/${id}`)).text();
    expect(page).toContain('Sep 21, 2026 - Sep 20, 2027');
    expect(page).toContain('September 6, 2026');
    const list = await (await t.request('/schedules')).text();
    expect(list).toContain('Yearly hosting');
  });

  it('rejects a schedule without lines, with a bad date or an excessive discount', async () => {
    const t = testApp({ clock: NPT('2026-08-01') });
    const clientId = await newClient(t);
    const none = await postForm(t, '/schedules', form(clientId, {}, []));
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('Add at least one line.');
    const bad = await postForm(t, '/schedules', form(clientId, { next_period_start: '2026-02-30', lead_days: '400' }));
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Next period starts: enter a valid date.');
    expect(html).toContain('Lead time');
    const discount = await postForm(t, '/schedules', form(clientId, { discount: '20000' }));
    expect(discount.status).toBe(422);
    expect(await discount.text()).toContain('Discount cannot be more than');
  });

  it('edits a schedule: a new next period start also becomes the anchor', async () => {
    const t = testApp({ clock: NPT('2026-08-01') });
    const clientId = await newClient(t);
    const id = await created(t, clientId);
    const res = await postForm(
      t,
      `/schedules/${id}`,
      form(clientId, { name: 'Hosting', frequency: 'monthly', next_period_start: '2026-10-31' }),
    );
    expect(res.status).toBe(303);
    expect(await scheduleRow(id)).toMatchObject({
      name: 'Hosting',
      frequency: 'monthly',
      anchor_date: '2026-10-31',
      next_period_start: '2026-10-31',
    });
    expect(await scheduleAudits(id)).toEqual(['create', 'update']);
  });

  it('pauses and resumes', async () => {
    const t = testApp({ clock: NPT('2026-08-01') });
    const id = await created(t, await newClient(t));
    await t.post(`/schedules/${id}/toggle`, {});
    expect((await scheduleRow(id))?.active).toBe(0);
    await t.post(`/schedules/${id}/toggle`, {});
    expect((await scheduleRow(id))?.active).toBe(1);
    expect(await scheduleAudits(id)).toEqual(['create', 'pause', 'resume']);
  });

  it('creates the next draft now and advances the schedule', async () => {
    const t = testApp({ clock: NPT('2026-08-01') });
    const id = await created(t, await newClient(t));
    const res = await t.post(`/schedules/${id}/run`, {});
    expect(res.status).toBe(303);
    const invoiceId = res.headers.get('location')?.split('/').pop() ?? '';
    const inv = await env.DB.prepare(
      `SELECT status, schedule_id, period_start, created_by, total_paisa FROM invoices WHERE id = ?`,
    )
      .bind(invoiceId)
      .first();
    expect(inv).toEqual({
      status: 'draft',
      schedule_id: id,
      period_start: '2026-09-21',
      created_by: USER,
      total_paisa: 1_700_000,
    });
    expect((await scheduleRow(id))?.next_period_start).toBe('2027-09-21');
    const editor = await (await t.request(`/invoices/${invoiceId}`)).text();
    expect(editor).toContain('value="2026-09-21"');
    expect(editor).toContain('Yearly hosting');
  });
});
