// Export (CSV of every record) and import (clients and projects from CSV). Proformas are export-only:
// issued proformas are numbered and frozen, so they are never created from a file.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { csvRecords } from '../src/domain/csv.ts';
import { hotelNiwasDraft, octoberOf } from './fixtures.ts';
import { testApp } from './helpers.ts';

let n = 0;
const unique = (name: string) => `${name} ${++n}-${Math.random().toString(36).slice(2, 7)}`;

function upload(t: ReturnType<typeof testApp>, path: string, csv: string, filename = 'import.csv') {
  const form = new FormData();
  form.set('file', new File([csv], filename, { type: 'text/csv' }));
  return t.request(path, { method: 'POST', body: form });
}

const clientByName = (name: string) =>
  env.DB.prepare(`SELECT * FROM clients WHERE name = ?`).bind(name).first<Record<string, string | null>>();
const count = async (table: string) => (await env.DB.prepare(`SELECT count(*) AS c FROM ${table}`).first<{ c: number }>())?.c;
const auditsFor = (type: string, id: string) =>
  env.DB.prepare(`SELECT action, actor_email, details_json FROM audit_log WHERE entity_type = ? AND entity_id = ?`)
    .bind(type, id)
    .all<{ action: string; actor_email: string; details_json: string }>()
    .then((r) => r.results);

async function csvOf(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/csv');
  return csvRecords(await res.text());
}

describe('export all', () => {
  it('exports every client, archived ones included, as an attachment', async () => {
    const t = testApp();
    const active = unique('Annapurna Treks');
    const archived = unique('Old Lodge');
    await t.post('/clients', { name: active, billing_email: 'a@treks.com', phone: '+977 61 000000' });
    const res = await t.post('/clients', { name: archived });
    const archivedId = res.headers.get('location')?.split('/').pop() ?? '';
    await t.post(`/clients/${archivedId}/archive`, {});

    const out = await t.request('/clients/export.csv');
    expect(out.headers.get('content-disposition')).toMatch(/^attachment; filename="clients-\d{4}-\d{2}-\d{2}\.csv"$/);
    const { header, records } = await csvOf(out);
    expect(header).toEqual(['name', 'address', 'pan_vat', 'billing_email', 'phone', 'website', 'notes', 'archived']);
    const byName = new Map(records.map((r) => [r.values.name, r.values]));
    expect(byName.get(active)).toMatchObject({ billing_email: 'a@treks.com', phone: '+977 61 000000', archived: '' });
    expect(byName.get(archived)).toMatchObject({ archived: 'yes' });
  });

  it('exports projects with their client and status', async () => {
    const t = testApp();
    const name = unique('Export Client');
    const clientId = (await t.post('/clients', { name })).headers.get('location')?.split('/').pop() ?? '';
    await t.post('/projects', { client_id: clientId, name: 'Website redesign', status: 'active', start_date: '2026-01-05' });
    const { header, records } = await csvOf(await t.request('/projects/export.csv'));
    expect(header).toEqual(['client', 'name', 'status', 'start_date', 'end_date', 'notes']);
    expect(records.map((r) => r.values)).toContainEqual({
      client: name,
      name: 'Website redesign',
      status: 'active',
      start_date: '2026-01-05',
      end_date: '',
      notes: '',
    });
  });

  it('exports proformas with amounts in rupees and the reconciliation fields', async () => {
    const t = testApp({ clock: octoberOf(2027) });
    const { id } = await hotelNiwasDraft(t);
    expect((await t.post(`/invoices/${id}/issue`, {})).status).toBe(303);
    const number = (await env.DB.prepare(`SELECT number FROM invoices WHERE id = ?`).bind(id).first<{ number: string }>())
      ?.number;
    const { header, records } = await csvOf(await t.request('/invoices/export.csv'));
    expect(header).toEqual([
      'number',
      'status',
      'client',
      'project',
      'invoice_date',
      'due_date',
      'subtotal',
      'discount',
      'taxable',
      'vat',
      'total',
      'paid_on',
      'tax_invoice_no',
      'tax_invoice_date',
    ]);
    expect(records.find((r) => r.values.number === number)?.values).toMatchObject({
      status: 'issued',
      vat: '1955.75',
      total: '17000.00',
    });
  });
});

describe('import clients', () => {
  it('shows the import page with the columns it reads', async () => {
    const html = await (await testApp().request('/clients/import')).text();
    expect(html).toContain('enctype="multipart/form-data"');
    for (const column of ['name', 'billing_email', 'pan_vat']) expect(html).toContain(column);
  });

  it('creates every row in one go, audits each client and skips names that already exist', async () => {
    const t = testApp();
    const existing = unique('Hotel Niwas');
    await t.post('/clients', { name: existing });
    const a = unique('Fishtail Lodge');
    const b = unique('Phewa Cafe');
    const csv = [
      'Name,Address,PAN_VAT,Billing_Email,Phone,Website,Notes,archived',
      `${a},"Lakeside, Pokhara",601234567,ACCOUNTS@FISHTAIL.COM,'+977 61 111111,,,`,
      `${b},,,,,,"Pays late",yes`,
      `${existing.toUpperCase()},,,,,,,`,
      `${a},,,,,,,`,
    ].join('\r\n');
    const res = await upload(t, '/clients/import', csv);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Imported 2 clients');
    expect(html).toContain('Skipped 2 rows');
    expect(html).toContain('Row 4');
    expect(html).toContain('Row 5');
    expect(html).toContain('archived'); // listed as an ignored column

    const fishtail = await clientByName(a);
    expect(fishtail).toMatchObject({
      address: 'Lakeside, Pokhara',
      pan_vat: '601234567',
      billing_email: 'accounts@fishtail.com',
      phone: '+977 61 111111',
      archived_at: null,
    });
    expect(await clientByName(b)).toMatchObject({ notes: 'Pays late', archived_at: null });
    expect(await auditsFor('client', String(fishtail?.id))).toMatchObject([
      { action: 'import', actor_email: 'staff@merodream.com', details_json: JSON.stringify({ name: a }) },
    ]);
  });

  it('imports nothing when any row is invalid, and says which rows to fix', async () => {
    const t = testApp();
    const before = await count('clients');
    const csv = ['name,billing_email,pan_vat', `${unique('Good Row')},a@b.com,`, ',x@y.com,', `${unique('Bad')},nope,12AB`].join(
      '\n',
    );
    const res = await upload(t, '/clients/import', csv);
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Row 3: Name is required.');
    expect(html).toContain('Row 4: Billing email: enter a valid email address.');
    expect(html).toContain('Row 4: PAN/VAT no.');
    expect(await count('clients')).toBe(before);
  });

  it('refuses a file without a name column, an empty file and too many rows', async () => {
    const t = testApp();
    const noName = await upload(t, '/clients/import', 'company,email\nNiwas,a@b.com\n');
    expect(noName.status).toBe(422);
    expect(await noName.text()).toContain('needs a &quot;name&quot; column');

    const empty = await upload(t, '/clients/import', 'name\n');
    expect(empty.status).toBe(422);
    expect(await empty.text()).toContain('no rows');

    const many = ['name', ...Array.from({ length: 501 }, (_, i) => `Client ${i}`)].join('\n');
    const tooMany = await upload(t, '/clients/import', many);
    expect(tooMany.status).toBe(422);
    expect(await tooMany.text()).toContain('at most 500 rows');
  });

  it('refuses a missing file and a file over 256 KB', async () => {
    const t = testApp();
    const none = await t.request('/clients/import', { method: 'POST', body: new FormData() });
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('Choose a CSV file');
    const big = await upload(t, '/clients/import', `name\n${'x'.repeat(256 * 1024)}`);
    expect(big.status).toBe(422);
    expect(await big.text()).toContain('at most 256 KB');
  });
});

describe('import projects', () => {
  it('matches clients by name, reads status labels and skips projects that already exist', async () => {
    const t = testApp();
    const clientName = unique('Project Client');
    const clientId = (await t.post('/clients', { name: clientName })).headers.get('location')?.split('/').pop() ?? '';
    await t.post('/projects', { client_id: clientId, name: 'Existing site', status: 'lead' });
    const csv = [
      'client,name,status,start_date,end_date,notes',
      `${clientName.toLowerCase()},Booking engine,Active,2026-01-05,2026-03-31,Phase 1`,
      `${clientName},Logo refresh,,,,`,
      `${clientName},existing site,done,,,`,
    ].join('\n');
    const res = await upload(t, '/projects/import', csv);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Imported 2 projects');
    expect(html).toContain('Skipped 1 row');
    const rows = await env.DB.prepare(
      `SELECT id, name, status, start_date, end_date, notes FROM projects WHERE client_id = ? ORDER BY name`,
    )
      .bind(clientId)
      .all<Record<string, string | null>>()
      .then((r) => r.results);
    expect(rows.map((r) => ({ ...r, id: undefined }))).toEqual([
      {
        id: undefined,
        name: 'Booking engine',
        status: 'active',
        start_date: '2026-01-05',
        end_date: '2026-03-31',
        notes: 'Phase 1',
      },
      { id: undefined, name: 'Existing site', status: 'lead', start_date: null, end_date: null, notes: null },
      { id: undefined, name: 'Logo refresh', status: 'lead', start_date: null, end_date: null, notes: null },
    ]);
    const booking = rows.find((r) => r.name === 'Booking engine');
    expect(await auditsFor('project', String(booking?.id))).toMatchObject([{ action: 'import' }]);
  });

  it('rejects unknown or archived clients, bad statuses and bad dates', async () => {
    const t = testApp();
    const archived = unique('Archived Client');
    const archivedId = (await t.post('/clients', { name: archived })).headers.get('location')?.split('/').pop() ?? '';
    await t.post(`/clients/${archivedId}/archive`, {});
    const active = unique('Active Client');
    await t.post('/clients', { name: active });
    const before = await count('projects');
    const csv = [
      'client,name,status,start_date,end_date',
      `No Such Client,Site,lead,,`,
      `${archived},Site,lead,,`,
      `${active},Site,finished,,`,
      `${active},Site 2,lead,2026-05-01,2026-04-01`,
    ].join('\n');
    const res = await upload(t, '/projects/import', csv);
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Row 2: Client &quot;No Such Client&quot; is not an active client.');
    expect(html).toContain('Row 3: Client &quot;');
    expect(html).toContain('Row 4: Status');
    expect(html).toContain('Row 5: End date must be on or after the start date.');
    expect(await count('projects')).toBe(before);
  });
});
