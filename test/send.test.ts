import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MailError, type Mailer } from '../src/ports/index.ts';
import { audits, hotelNiwasDraft, issuedWithPdf, octoberOf, row } from './fixtures.ts';
import { testApp, USER } from './helpers.ts';

const SENDER = { mail_from_email: 'billing@merodream.com', mail_from_name: 'Dream Mero', reply_to: 'info@merodream.com' };

async function setSender(s: Partial<typeof SENDER> = SENDER) {
  await env.DB.prepare(`UPDATE settings SET mail_from_email = ?, mail_from_name = ?, reply_to = ? WHERE id = 1`)
    .bind(s.mail_from_email ?? '', s.mail_from_name ?? '', s.reply_to ?? null)
    .run();
}

const sends = (id: string) =>
  env.DB.prepare(`SELECT * FROM invoice_sends WHERE invoice_id = ? ORDER BY sent_at, id`)
    .bind(id)
    .all<Record<string, string | null>>()
    .then((r) => r.results);

async function sha256Hex(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** An issued proforma with its PDF stored, a billing contact and a sender in Settings. */
async function ready(overrides: Parameters<typeof testApp>[0] = {}) {
  await setSender();
  const p = await issuedWithPdf(2026, overrides);
  expect((await p.put(p.pdf)).status).toBe(201);
  const inv = await row(p.id);
  const clientId = String(inv?.client_id);
  await p.t.post(`/clients/${clientId}/contacts`, { name: 'Accounts', email: 'accounts@hotel.com', is_billing: 'on' });
  return { ...p, number: String(inv?.number), clientId };
}

const MESSAGE = (fields: Record<string, string> = {}) => ({
  to: 'accounts@hotel.com',
  cc: 'ram@hotel.com',
  subject: 'Proforma Invoice',
  body: 'Dear Hotel Niwas,\n\nPlease find it attached.',
  ...fields,
});

describe('compose', () => {
  it('fills the recipient from the billing contact and the subject and body from Settings', async () => {
    const { t, id, number } = await ready();
    const res = await t.request(`/invoices/${id}/send`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('value="accounts@hotel.com"');
    expect(html).toContain(`Proforma Invoice ${number} from Dream Mero Pvt. Ltd.`);
    expect(html).toContain('for NPR 17,000.00.');
    expect(html).toContain(`${number}.pdf`);
  });

  it('is not offered before the PDF is stored', async () => {
    await setSender();
    const { t, id } = await issuedWithPdf(2026);
    const res = await t.request(`/invoices/${id}/send`);
    expect(res.status).toBe(409);
    expect(await res.text()).toContain('PDF');
  });
});

describe('send', () => {
  it('emails the stored PDF, records the send with its hash, marks the proforma sent and audits it', async () => {
    const { t, id, pdf, number } = await ready();
    const res = await t.post(`/invoices/${id}/send`, MESSAGE());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/invoices/${id}`);

    expect(t.deps.sent).toHaveLength(1);
    const mail = t.deps.sent[0];
    expect(mail).toMatchObject({
      to: ['accounts@hotel.com'],
      cc: ['ram@hotel.com'],
      from: { email: 'billing@merodream.com', name: 'Dream Mero' },
      replyTo: 'info@merodream.com',
      subject: 'Proforma Invoice',
      text: 'Dear Hotel Niwas,\n\nPlease find it attached.',
    });
    expect(mail?.html).toContain('<p>Dear Hotel Niwas,</p>');
    expect(mail?.attachments).toHaveLength(1);
    expect(mail?.attachments?.[0]?.filename).toBe(`${number}.pdf`);
    expect(mail?.attachments?.[0]?.content).toEqual(pdf);

    const inv = await row(id);
    expect(inv).toMatchObject({ status: 'sent', sent_at: '2026-10-14T04:00:00.000Z' });
    const sha = await sha256Hex(pdf);
    expect(inv?.pdf_sha256).toBe(sha);
    expect(await sends(id)).toEqual([
      expect.objectContaining({
        to_email: 'accounts@hotel.com',
        cc: 'ram@hotel.com',
        subject: 'Proforma Invoice',
        body_text: 'Dear Hotel Niwas,\n\nPlease find it attached.',
        pdf_key: inv?.pdf_key,
        pdf_sha256: sha,
        provider: 'fake',
        provider_message_id: 'fake-1',
        sent_by: USER,
      }),
    ]);
    expect(await audits(id)).toContain('send');
    expect(await (await t.request(`/invoices/${id}`)).text()).toContain('accounts@hotel.com');
  });

  it('re-sends from sent, paid and converted without changing the status', async () => {
    const { t, id } = await ready();
    await t.post(`/invoices/${id}/send`, MESSAGE());
    const firstSentAt = (await row(id))?.sent_at;
    expect((await t.post(`/invoices/${id}/send`, MESSAGE({ cc: '' }))).status).toBe(303);
    expect((await row(id))?.status).toBe('sent');
    expect((await row(id))?.sent_at).toBe(firstSentAt);

    await t.post(`/invoices/${id}/paid`, { paid_on: '2026-10-14' });
    expect((await t.post(`/invoices/${id}/send`, MESSAGE())).status).toBe(303);
    expect((await row(id))?.status).toBe('paid');
    await t.post(`/invoices/${id}/convert`, { tax_invoice_no: '1001', tax_invoice_date: '2026-10-14' });
    expect((await t.post(`/invoices/${id}/send`, MESSAGE())).status).toBe(303);
    expect((await row(id))?.status).toBe('converted');

    const rows = await sends(id);
    expect(rows).toHaveLength(4);
    expect(rows[1]?.cc).toBeNull();
    expect(t.deps.sent).toHaveLength(4);
  });

  it('records nothing when the mail provider fails', async () => {
    const failing: Mailer = {
      name: 'brevo',
      send: async () => {
        throw new MailError('Brevo refused the email (400): Sender is not valid');
      },
    };
    const { t, id } = await ready({ mailer: failing });
    const res = await t.post(`/invoices/${id}/send`, MESSAGE());
    expect(res.status).toBe(502);
    expect(await res.text()).toContain('Sender is not valid');
    expect((await row(id))?.status).toBe('issued');
    expect(await sends(id)).toEqual([]);
    expect(await audits(id)).not.toContain('send');
  });

  it('refuses to send a stored PDF whose bytes no longer match the recorded hash', async () => {
    const { t, id, store } = await ready();
    const key = String((await row(id))?.pdf_key);
    await store.put(key, new TextEncoder().encode('%PDF-1.7 tampered'), { contentType: 'application/pdf' });
    const res = await t.post(`/invoices/${id}/send`, MESSAGE());
    expect(res.status).toBe(409);
    expect(await res.text()).toContain('does not match');
    expect(t.deps.sent).toEqual([]);
    expect(await sends(id)).toEqual([]);
  });

  it('validates the message and needs a sender in Settings', async () => {
    const { t, id } = await ready();
    const bad = await t.post(`/invoices/${id}/send`, MESSAGE({ to: 'not-an-address', subject: '' }));
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('is not a valid email address');
    expect(html).toContain('Subject is required.');

    await setSender({ mail_from_email: '' });
    const noSender = await t.post(`/invoices/${id}/send`, MESSAGE());
    expect(noSender.status).toBe(422);
    expect(await noSender.text()).toContain('Set the sender email in Settings');
    expect(t.deps.sent).toEqual([]);
  });

  it('cannot send drafts or cancelled proformas', async () => {
    await setSender();
    const t = testApp({ clock: octoberOf(2026) });
    const { id } = await hotelNiwasDraft(t);
    expect((await t.post(`/invoices/${id}/send`, MESSAGE())).status).toBe(409);

    const p = await ready();
    await p.t.post(`/invoices/${p.id}/cancel`, { reason: 'Wrong client' });
    expect((await p.t.post(`/invoices/${p.id}/send`, MESSAGE())).status).toBe(409);
    expect((await p.t.request(`/invoices/${p.id}/send`)).status).toBe(409);
    expect(p.t.deps.sent).toEqual([]);
  });
});

describe('payment and tax invoice', () => {
  it('marks an issued or sent proforma paid with the payment date', async () => {
    const { t, id } = await ready();
    const future = await t.post(`/invoices/${id}/paid`, { paid_on: '2026-10-15' });
    expect(future.status).toBe(422);
    expect(await future.text()).toContain('cannot be in the future');

    expect((await t.post(`/invoices/${id}/paid`, { paid_on: '2026-10-10' })).status).toBe(303);
    expect(await row(id)).toMatchObject({ status: 'paid', paid_at: '2026-10-10', paid_by: USER });
    expect(await audits(id)).toContain('paid');

    // paid proformas cannot be cancelled or paid again
    expect((await t.post(`/invoices/${id}/cancel`, { reason: 'x' })).status).toBe(409);
    expect((await t.post(`/invoices/${id}/paid`, { paid_on: '2026-10-10' })).status).toBe(409);
  });

  it('records the tax invoice number and date only for paid proformas', async () => {
    const { t, id } = await ready();
    await t.post(`/invoices/${id}/send`, MESSAGE());
    expect((await t.post(`/invoices/${id}/convert`, { tax_invoice_no: '1001', tax_invoice_date: '2026-10-14' })).status).toBe(
      409,
    );

    await t.post(`/invoices/${id}/paid`, { paid_on: '2026-10-14' });
    const missing = await t.post(`/invoices/${id}/convert`, { tax_invoice_no: '', tax_invoice_date: '' });
    expect(missing.status).toBe(422);
    expect(await missing.text()).toContain('Tax invoice no. is required.');

    expect((await t.post(`/invoices/${id}/convert`, { tax_invoice_no: '1001', tax_invoice_date: '2026-10-14' })).status).toBe(
      303,
    );
    expect(await row(id)).toMatchObject({ status: 'converted', tax_invoice_no: '1001', tax_invoice_date: '2026-10-14' });
    expect(await audits(id)).toContain('convert');
    const view = await (await t.request(`/invoices/${id}`)).text();
    expect(view).toContain('Tax invoice no.');
    expect(view).toContain('PROFORMA INVOICE');
  });
});
