import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { activeClients } from '../src/db/repo/clients.ts';
import { d1Db } from '../src/adapters/d1.ts';
import { testApp, USER } from './helpers.ts';
import { avatarHue, initials } from '../src/views/ui.tsx';
import { memoryFileStore } from '../src/adapters/memory.ts';

const HX = { 'hx-request': 'true' };
let n = 0;

function client(fields: Record<string, string> = {}) {
  return {
    name: `Hotel Niwas ${++n}`,
    address: 'Barahipath, Pokhara-06',
    pan_vat: '',
    billing_email: 'accounts@hotelniwas.com',
    phone: '+977 61 000000',
    website: 'www.hotelniwas.com',
    notes: '',
    ...fields,
  };
}

async function createClient(fields: Record<string, string> = {}) {
  const t = testApp();
  const res = await t.post('/clients', client(fields));
  expect(res.status).toBe(303);
  const id = res.headers.get('location')?.split('/').pop() ?? '';
  return { ...t, id };
}

const row = (id: string) => env.DB.prepare(`SELECT * FROM clients WHERE id = ?`).bind(id).first<Record<string, unknown>>();
const audits = (type: string, id: string) =>
  env.DB.prepare(`SELECT action, details_json FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY at, id`)
    .bind(type, id)
    .all<{ action: string; details_json: string | null }>()
    .then((r) => r.results);
const contacts = (clientId: string) =>
  env.DB.prepare(`SELECT name, is_billing FROM contacts WHERE client_id = ? ORDER BY name`)
    .bind(clientId)
    .all<{ name: string; is_billing: number }>()
    .then((r) => r.results);

describe('clients', () => {
  it('creates a client, redirects to it and audits the creation', async () => {
    const { id, request } = await createClient({ pan_vat: '601234567' });
    expect(await row(id)).toMatchObject({ address: 'Barahipath, Pokhara-06', pan_vat: '601234567', archived_at: null });
    expect(await audits('client', id)).toMatchObject([{ action: 'create' }]);
    const html = await (await request(`/clients/${id}`)).text();
    expect(html).toContain('Barahipath, Pokhara-06');
    expect(html).toContain('accounts@hotelniwas.com');
  });

  it('rejects invalid input with messages and creates nothing', async () => {
    const before = await env.DB.prepare(`SELECT count(*) AS c FROM clients`).first<{ c: number }>();
    const res = await testApp().post('/clients', client({ name: '', billing_email: 'nope', pan_vat: '12AB' }));
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Name is required');
    expect(html).toContain('valid email');
    expect(html).toContain('9 digits');
    expect(html).toContain('value="www.hotelniwas.com"'); // keeps what was typed
    expect(await env.DB.prepare(`SELECT count(*) AS c FROM clients`).first()).toEqual(before);
  });

  it('edits a client and audits only the changed fields', async () => {
    const { id, post } = await createClient();
    const current = await row(id);
    expect((await post(`/clients/${id}`, client({ name: String(current?.name), phone: '9800000000' }))).status).toBe(303);
    expect(await row(id)).toMatchObject({ phone: '9800000000' });
    const edits = (await audits('client', id)).filter((a) => a.action === 'update');
    expect(edits).toHaveLength(1);
    expect(Object.keys(JSON.parse(edits[0]?.details_json ?? '{}'))).toEqual(['phone']);
    await post(`/clients/${id}`, client({ name: String(current?.name), phone: '9800000000' }));
    expect((await audits('client', id)).filter((a) => a.action === 'update')).toHaveLength(1);
  });

  it('archives and unarchives; archived clients are hidden from the list and pickers', async () => {
    const { id, post, request } = await createClient({ name: 'Plant Basti Archive Test' });
    expect((await post(`/clients/${id}/archive`, {})).status).toBe(303);
    expect((await row(id))?.archived_at).not.toBeNull();
    expect(await (await request('/clients')).text()).not.toContain('Plant Basti Archive Test');
    expect(await (await request('/clients?archived=1')).text()).toContain('Plant Basti Archive Test');
    expect((await activeClients(d1Db(env.DB))).map((c) => c.id)).not.toContain(id);
    expect(await (await request(`/clients/${id}`)).text()).toContain('archived');

    await post(`/clients/${id}/unarchive`, {});
    expect((await row(id))?.archived_at).toBeNull();
    expect((await activeClients(d1Db(env.DB))).map((c) => c.id)).toContain(id);
    expect((await audits('client', id)).map((a) => a.action)).toEqual(['create', 'archive', 'unarchive']);
  });

  it('searches by name, case-insensitively, and returns only the rows for HTMX', async () => {
    const { request } = await createClient({ name: 'Annapurna Treks Search' });
    const full = await (await request('/clients?q=annapurna%20treks')).text();
    expect(full).toContain('Annapurna Treks Search');
    expect(full).toContain('<html');
    const partial = await (await request('/clients?q=ANNAPURNA', { headers: HX })).text();
    expect(partial).toContain('Annapurna Treks Search');
    expect(partial).not.toContain('<html');
    expect(await (await request('/clients?q=zzz-no-match', { headers: HX })).text()).toContain('No clients');
  });

  it('escapes client data in pages', async () => {
    const { id, request } = await createClient({ name: '<img src=x onerror=alert(1)>' });
    const html = await (await request(`/clients/${id}`)).text();
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('returns 404 for an unknown client', async () => {
    expect((await testApp().request('/clients/nope')).status).toBe(404);
    expect((await testApp().post('/clients/nope', client())).status).toBe(404);
  });
});

describe('contacts', () => {
  const contact = (fields: Record<string, string> = {}) => ({
    name: 'Ram Thapa',
    email: 'ram@hotelniwas.com',
    phone: '',
    role: 'Accounts',
    ...fields,
  });

  it('adds a contact inline (HTMX) and returns the updated contact list', async () => {
    const { id, request } = await createClient();
    const res = await request(`/clients/${id}/contacts`, { method: 'POST', headers: HX, body: new URLSearchParams(contact()) });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Ram Thapa');
    expect(html).not.toContain('<html');
    expect(await contacts(id)).toEqual([{ name: 'Ram Thapa', is_billing: 0 }]);
  });

  it('adds a contact without JavaScript (redirect back to the client)', async () => {
    const { id, post } = await createClient();
    const res = await post(`/clients/${id}/contacts`, contact());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/clients/${id}#contacts`);
  });

  it('rejects an invalid contact with messages', async () => {
    const { id, request } = await createClient();
    const res = await request(`/clients/${id}/contacts`, {
      method: 'POST',
      headers: HX,
      body: new URLSearchParams(contact({ name: '', email: 'x@' })),
    });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Name is required');
    expect(html).toContain('valid email');
    expect(await contacts(id)).toEqual([]);
  });

  it('keeps exactly one billing contact per client', async () => {
    const { id, post } = await createClient();
    await post(`/clients/${id}/contacts`, contact({ name: 'A Billing', is_billing: 'on' }));
    await post(`/clients/${id}/contacts`, contact({ name: 'B Billing', is_billing: 'on' }));
    expect(await contacts(id)).toEqual([
      { name: 'A Billing', is_billing: 0 },
      { name: 'B Billing', is_billing: 1 },
    ]);
  });

  it('leaves the billing contact alone when a non-billing contact is added or edited', async () => {
    const { id, post } = await createClient();
    await post(`/clients/${id}/contacts`, contact({ name: 'A Billing', is_billing: 'on' }));
    await post(`/clients/${id}/contacts`, contact({ name: 'B Other' }));
    const other = await env.DB.prepare(`SELECT id FROM contacts WHERE name = 'B Other' AND client_id = ?`)
      .bind(id)
      .first<{ id: string }>();
    await post(`/contacts/${other?.id}`, contact({ name: 'B Other', role: 'Manager' }));
    expect(await contacts(id)).toEqual([
      { name: 'A Billing', is_billing: 1 },
      { name: 'B Other', is_billing: 0 },
    ]);
  });

  it('edits and deletes a contact, with audit entries', async () => {
    const { id, post, request } = await createClient();
    await post(`/clients/${id}/contacts`, contact());
    const c = await env.DB.prepare(`SELECT id FROM contacts WHERE client_id = ?`).bind(id).first<{ id: string }>();
    const contactId = c?.id ?? '';
    expect((await request(`/contacts/${contactId}/edit`, { headers: HX })).status).toBe(200);
    expect((await post(`/contacts/${contactId}`, contact({ name: 'Ram B. Thapa', is_billing: 'on' }))).status).toBe(303);
    expect(await contacts(id)).toEqual([{ name: 'Ram B. Thapa', is_billing: 1 }]);
    expect((await post(`/contacts/${contactId}/delete`, {})).status).toBe(303);
    expect(await contacts(id)).toEqual([]);
    expect((await audits('contact', contactId)).map((a) => a.action)).toEqual(['create', 'update', 'delete']);
  });

  it('shows the billing contact on the client page', async () => {
    const { id, post, request } = await createClient();
    await post(`/clients/${id}/contacts`, contact({ name: 'Sita Billing', is_billing: 'on' }));
    const html = await (await request(`/clients/${id}`)).text();
    expect(html).toMatch(/Sita Billing[\s\S]*Billing contact/);
  });
});

describe('audit actor', () => {
  it('records who made the change', async () => {
    const { id } = await createClient();
    const a = await env.DB.prepare(`SELECT actor_email FROM audit_log WHERE entity_id = ?`).bind(id).first();
    expect(a).toEqual({ actor_email: USER });
  });
});

describe('client avatars', () => {
  it('takes the first letters of the first two words, and gives a name the same colour every time', () => {
    expect(initials('Lakeside Bakery')).toBe('LB');
    expect(initials('  saathi   handicrafts pvt ltd')).toBe('SH');
    expect(initials('Ridgeline')).toBe('R');
    expect(initials('(The) 4 Seasons')).toBe('T4');
    expect(initials('')).toBe('?');
    expect(avatarHue('Lakeside Bakery')).toBe(avatarHue('Lakeside Bakery'));
    expect(new Set(['Asha', 'Bikash', 'Chandra', 'Deepa', 'Eka', 'Gita', 'Hari', 'Indra'].map(avatarHue)).size).toBeGreaterThan(
      2,
    );
  });

  it('shows the avatar beside the name on the clients list and on the client page', async () => {
    const t = testApp();
    const res = await t.post('/clients', { name: 'Avatar Lakeside Bakery', address: 'Pokhara' });
    const id = res.headers.get('location')?.split('/').pop() ?? '';
    expect(await (await t.request('/clients')).text()).toMatch(/class="client-avatar[^"]*"[^>]*>AL</);
    expect(await (await t.request(`/clients/${id}`)).text()).toMatch(/class="client-avatar[^"]*"[^>]*>AL</);
  });
});

describe('client logos', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
  const logoForm = (bytes: Uint8Array | string, name = 'logo.png') => {
    const form = new FormData();
    form.set('logo', new File([bytes], name));
    return form;
  };
  const logoKey = (id: string) =>
    env.DB.prepare('SELECT logo_key FROM clients WHERE id = ?')
      .bind(id)
      .first<{ logo_key: string | null }>()
      .then((r) => r?.logo_key ?? null);
  const logoAudits = (id: string) =>
    env.DB.prepare(
      `SELECT action FROM audit_log WHERE entity_type = 'client' AND entity_id = ? AND action LIKE '%logo' ORDER BY at, id`,
    )
      .bind(id)
      .all<{ action: string }>()
      .then((r) => r.results.map((a) => a.action));

  async function withClient() {
    const t = testApp();
    const res = await t.post('/clients', { name: 'Logo Lakeside Bakery', address: 'Pokhara' });
    return { ...t, id: res.headers.get('location')?.split('/').pop() ?? '' };
  }

  it('stores a PNG or JPEG under the client, serves it, and shows it as the avatar', async () => {
    const t = await withClient();
    const res = await t.request(`/clients/${t.id}/logo`, { method: 'POST', body: logoForm(PNG) });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/clients/${t.id}/edit#logo`);
    const key = await logoKey(t.id);
    expect(key).toMatch(new RegExp(`^clients/${t.id}/logo-[0-9A-Z]{26}\\.png$`));
    const served = await t.request(`/clients/${t.id}/logo`);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);
    for (const page of ['/clients', `/clients/${t.id}`])
      expect(await (await t.request(page)).text()).toMatch(
        new RegExp(`<img[^>]*class="client-avatar[^"]*"[^>]*src="/clients/${t.id}/logo\\?v=`),
      );
    expect(await logoAudits(t.id)).toEqual(['upload_logo']);
  });

  it('replaces the stored logo, deleting the old object, and removes it back to initials', async () => {
    const files = memoryFileStore();
    const t = testApp({ files });
    const created = await t.post('/clients', { name: 'Logo Replace Co', address: 'Pokhara' });
    const id = created.headers.get('location')?.split('/').pop() ?? '';
    await t.request(`/clients/${id}/logo`, { method: 'POST', body: logoForm(PNG) });
    const first = await logoKey(id);
    await t.request(`/clients/${id}/logo`, { method: 'POST', body: logoForm(JPG, 'logo.jpg') });
    const second = await logoKey(id);
    expect(second).toMatch(/\.jpg$/);
    expect(files.keys()).not.toContain(first);
    expect(files.keys()).toContain(second);
    expect((await t.post(`/clients/${id}/logo/delete`, {})).status).toBe(303);
    expect(await logoKey(id)).toBeNull();
    expect(files.keys()).not.toContain(second);
    expect((await t.request(`/clients/${id}/logo`)).status).toBe(404);
    expect(await (await t.request(`/clients/${id}`)).text()).toMatch(/class="client-avatar[^"]*"[^>]*>LR</);
    expect(await logoAudits(id)).toEqual(['upload_logo', 'upload_logo', 'remove_logo']);
  });

  it('refuses files that are not PNG or JPEG, or over 1 MB, and stores nothing', async () => {
    const files = memoryFileStore();
    const t = testApp({ files });
    const created = await t.post('/clients', { name: 'Logo Refused', address: 'Pokhara' });
    const id = created.headers.get('location')?.split('/').pop() ?? '';
    const svg = await t.request(`/clients/${id}/logo`, { method: 'POST', body: logoForm('<svg/>', 'logo.svg') });
    expect(svg.status).toBe(422);
    expect(await svg.text()).toContain('Upload a PNG or JPEG image.');
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(PNG);
    const tooBig = await t.request(`/clients/${id}/logo`, { method: 'POST', body: logoForm(big) });
    expect(tooBig.status).toBe(422);
    expect(await tooBig.text()).toContain('at most 1 MB');
    expect(await logoKey(id)).toBeNull();
    expect(files.keys().filter((k) => k.startsWith('clients/'))).toEqual([]);
  });

  it('offers the upload on the edit page', async () => {
    const t = await withClient();
    const html = await (await t.request(`/clients/${t.id}/edit`)).text();
    expect(html).toContain(`action="/clients/${t.id}/logo"`);
    expect(html).toContain('enctype="multipart/form-data"');
  });
});
