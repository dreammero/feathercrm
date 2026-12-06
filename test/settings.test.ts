import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { hotelNiwasDraft } from './fixtures.ts';
import { testApp, USER } from './helpers.ts';

const valid = {
  company_name: 'Dream Mero Pvt. Ltd.',
  registration_no: '271937/078/079',
  pan_vat: '601234567',
  address_line: '33700 • Pokhara - 28 • Kaski • Nepal • E-mail: info@merodream.com',
  email: 'info@merodream.com',
  phone: '',
  website: 'https://merodream.com',
  brand_color: '#B57EDC',
  date_style: 'bs',
  bank_name: 'NABIL Bank Ltd',
  bank_branch: 'SABHAGRIHA POKHARA',
  bank_account_holder: 'DREAM MERO PVT LTD',
  bank_account_number: '01201017504279',
  number_format: 'PI-{FY}-{SEQ:4}',
  default_note: 'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.',
  email_subject_template: 'Proforma Invoice {number}',
  email_body_template: 'Dear {client_name}',
  mail_from_email: 'billing@merodream.com',
  mail_from_name: 'Dream Mero',
  reply_to: '',
  approver_email: 'sanjay@merodream.com',
  default_vat_percent: '13',
  default_due_days: '',
  default_lead_days: '15',
  indian_grouping: 'on',
};

const settingsRow = () => env.DB.prepare(`SELECT * FROM settings WHERE id = 1`).first<Record<string, unknown>>();

describe('settings page', () => {
  it('splits the settings into tabs, one panel per section, and keeps one form for the saved fields', async () => {
    const html = await (await testApp().request('/settings')).text();
    expect(html).toContain('role="tablist"');
    const tabs = [...html.matchAll(/<a[^>]*role="tab"[^>]*href="#([a-z-]+)"/g)].map((m) => m[1]);
    expect(tabs).toEqual(['company', 'bank', 'proformas', 'email', 'images', 'counters']);
    for (const id of tabs) expect(html).toMatch(new RegExp(`<section[^>]*id="${id}"[^>]*role="tabpanel"`));
    // Company, bank, proformas and email are saved together by the one settings form.
    const start = html.indexOf('<form method="post" action="/settings"');
    const form = html.slice(start, html.indexOf('</form>', start));
    for (const id of ['company', 'bank', 'proformas', 'email']) expect(form).toContain(`id="${id}"`);
  });

  it('shows the seeded company details', async () => {
    const res = await testApp().request('/settings');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Dream Mero Pvt. Ltd.');
    expect(html).toContain('PI-{FY}-{SEQ:4}');
  });

  it('saves valid settings and writes an audit entry', async () => {
    const res = await testApp().post('/settings', valid);
    expect(res.status).toBe(303);
    const row = await settingsRow();
    expect(row).toMatchObject({
      pan_vat: '601234567',
      default_vat_bps: 1300,
      date_style: 'bs',
      indian_grouping: 1,
      updated_by: USER,
    });
    const audit = await env.DB.prepare(`SELECT * FROM audit_log WHERE entity_type = 'settings' ORDER BY at DESC`).first<
      Record<string, string>
    >();
    expect(audit).toMatchObject({ actor_email: USER, entity_id: '1', action: 'update' });
    expect(JSON.parse(audit?.details_json ?? '{}')).toHaveProperty('pan_vat');
  });

  it('rejects invalid values with messages and changes nothing', async () => {
    const before = await settingsRow();
    const res = await testApp().post('/settings', {
      ...valid,
      company_name: '',
      brand_color: 'purple',
      number_format: 'INV-{SEQ:4}',
      approver_email: 'not-an-email',
      default_vat_percent: '113',
    });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Company name is required');
    expect(html).toContain('#RRGGBB');
    expect(html).toContain('{FY}');
    expect(html).toContain('valid email');
    expect(html).toContain('between 0 and 100');
    expect(await settingsRow()).toEqual(before);
  });

  it('escapes user input in the page', async () => {
    const { post, request } = testApp();
    await post('/settings', { ...valid, company_name: '<script>alert(1)</script>' });
    const html = await (await request('/settings')).text();
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    await post('/settings', valid);
  });
});

describe('invoice counters', () => {
  it('raises the next sequence but never lowers it', async () => {
    const { post } = testApp();
    expect((await post('/settings/counters', { fy: '2082-83', next_seq: '5' })).status).toBe(303);
    const row = await env.DB.prepare(`SELECT next_seq FROM invoice_counters WHERE fy = '2082-83'`).first();
    expect(row).toEqual({ next_seq: 5 });
    const lower = await post('/settings/counters', { fy: '2082-83', next_seq: '3' });
    expect(lower.status).toBe(422);
    expect(await lower.text()).toContain('higher than 5');
    expect((await post('/settings/counters', { fy: '82-83', next_seq: '9' })).status).toBe(422);
  });
});

describe('logo', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  it('stores a PNG and serves it back', async () => {
    const { request } = testApp();
    const form = new FormData();
    form.set('logo', new File([PNG], 'logo.png', { type: 'image/png' }));
    expect((await request('/settings/logo', { method: 'POST', body: form })).status).toBe(303);
    const res = await request('/settings/logo');
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it('stores a signature, stamp and payment QR for the proforma, and removes them', async () => {
    const t = testApp();
    const { request, post } = t;
    for (const image of ['signature', 'stamp', 'payment-qr']) {
      const form = new FormData();
      form.set('image', new File([PNG], `${image}.png`, { type: 'image/png' }));
      expect((await request(`/settings/${image}`, { method: 'POST', body: form })).status).toBe(303);
      expect(new Uint8Array(await (await request(`/settings/${image}`)).arrayBuffer())).toEqual(PNG);
    }
    const row = await settingsRow();
    expect(row).toMatchObject({
      signature_key: 'settings/signature.png',
      stamp_key: 'settings/stamp.png',
      payment_qr_key: 'settings/payment-qr.png',
    });
    const html = await (await request('/settings')).text();
    for (const label of ['Signature', 'Stamp', 'Payment QR']) expect(html).toContain(label);
    const { id } = await hotelNiwasDraft(t);
    const doc = (await (await request(`/invoices/${id}/document.json`)).json()) as Record<string, unknown>;
    expect(doc).toMatchObject({
      signatureUrl: '/settings/signature',
      stampUrl: '/settings/stamp',
      paymentQrUrl: '/settings/payment-qr',
    });

    expect((await post('/settings/stamp/delete', {})).status).toBe(303);
    expect((await request('/settings/stamp')).status).toBe(404);
    expect(await settingsRow()).toMatchObject({ stamp_key: null, signature_key: 'settings/signature.png' });
    expect((await request('/settings/nonsense')).status).toBe(404);
  });

  it('rejects files that are not PNG or JPEG', async () => {
    const form = new FormData();
    form.set('logo', new File(['<svg/>'], 'logo.png', { type: 'image/png' }));
    const res = await testApp().request('/settings/logo', { method: 'POST', body: form });
    expect(res.status).toBe(422);
  });
});
