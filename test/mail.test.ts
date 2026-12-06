import { describe, expect, it } from 'vitest';
import { brevoMailer } from '../src/adapters/brevo.ts';
import { defaultRecipient, fillTemplate, mailVars, textToHtml } from '../src/domain/mail.ts';
import { FormReader } from '../src/domain/validate.ts';
import { DEFAULT_EMAIL_BODY, DEFAULT_EMAIL_SUBJECT } from '../src/db/schema.ts';
import { MailError, type SentMail } from '../src/ports/index.ts';

const VARS = mailVars({
  clientName: 'Hotel Niwas Pvt. Ltd.',
  number: 'PI-2082-83-0001',
  totalPaisa: 1_700_000,
  dueDate: '2025-10-29',
  companyName: 'Dream Mero Pvt. Ltd.',
  indianGrouping: true,
  dateStyle: 'ad',
});

describe('email templates', () => {
  it('fills the default subject and body for the Hotel Niwas proforma', () => {
    expect(fillTemplate(DEFAULT_EMAIL_SUBJECT, VARS)).toBe('Proforma Invoice PI-2082-83-0001 from Dream Mero Pvt. Ltd.');
    const body = fillTemplate(DEFAULT_EMAIL_BODY, VARS);
    expect(body).toContain('Dear Hotel Niwas Pvt. Ltd.,');
    expect(body).toContain('proforma invoice PI-2082-83-0001 for NPR 17,000.00.');
    expect(body).toContain('Regards,\nDream Mero Pvt. Ltd.');
  });

  it('fills {due_date}, keeps unknown placeholders and never expands placeholders inside values', () => {
    expect(fillTemplate('Due {due_date}. {unknown}', VARS)).toBe('Due October 29, 2025. {unknown}');
    expect(fillTemplate('Due {due_date}', mailVars({ ...rawVars(), dueDate: null }))).toBe('Due ');
    expect(fillTemplate('{client_name}', mailVars({ ...rawVars(), clientName: 'A {number} B' }))).toBe('A {number} B');
  });

  it('turns the plain-text body into escaped HTML paragraphs', () => {
    expect(textToHtml('Dear <Ram> & co,\n\nLine 1\nLine 2')).toBe('<p>Dear &lt;Ram&gt; &amp; co,</p><p>Line 1<br>Line 2</p>');
  });

  it('defaults to the billing contact, then the client billing email', () => {
    const contacts = [
      { email: 'ram@hotel.com', isBilling: false },
      { email: 'accounts@hotel.com', isBilling: true },
    ];
    expect(defaultRecipient(contacts, 'info@hotel.com')).toBe('accounts@hotel.com');
    expect(defaultRecipient([{ email: 'ram@hotel.com', isBilling: false }], 'info@hotel.com')).toBe('info@hotel.com');
    expect(defaultRecipient([{ email: null, isBilling: true }], null)).toBe('');
  });
});

function rawVars() {
  return {
    clientName: 'Hotel Niwas Pvt. Ltd.',
    number: 'PI-2082-83-0001',
    totalPaisa: 1_700_000,
    dueDate: '2025-10-29' as string | null,
    companyName: 'Dream Mero Pvt. Ltd.',
    indianGrouping: true,
    dateStyle: 'ad' as const,
  };
}

describe('address lists', () => {
  const read = (v: string, required = true) => {
    const f = new FormReader({ to: v });
    return { list: f.emails('to', 'To', { required }), errors: f.errors };
  };

  it('accepts commas, semicolons and new lines, lower-cases and removes duplicates', () => {
    expect(read('Accounts@Hotel.com, ram@hotel.com;\nram@hotel.com').list).toEqual(['accounts@hotel.com', 'ram@hotel.com']);
  });

  it('names the invalid address, requires one when asked and caps the list at 10', () => {
    expect(read('ok@hotel.com, not-an-address').errors.to).toBe('To: "not-an-address" is not a valid email address.');
    expect(read('').errors.to).toBe('To is required.');
    expect(read('', false).list).toEqual([]);
    const many = Array.from({ length: 11 }, (_, i) => `a${i}@x.com`).join(',');
    expect(read(many).errors.to).toBe('To: at most 10 addresses.');
  });
});

describe('Brevo adapter', () => {
  const MAIL: SentMail = {
    to: ['accounts@hotel.com'],
    cc: ['ram@hotel.com'],
    from: { email: 'billing@merodream.com', name: 'Dream Mero' },
    replyTo: 'info@merodream.com',
    subject: 'Proforma Invoice PI-2082-83-0001',
    text: 'Dear Hotel Niwas,',
    html: '<p>Dear Hotel Niwas,</p>',
    attachments: [
      {
        filename: 'PI-2082-83-0001.pdf',
        content: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0x00]),
        contentType: 'application/pdf',
      },
    ],
  };

  function fakeFetch(status: number, body: unknown) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    };
    return { calls, fetcher: fetcher as typeof fetch };
  }

  it('posts the transactional email with the PDF as base64 and returns the message id', async () => {
    const { calls, fetcher } = fakeFetch(201, { messageId: '<abc@smtp-relay.mailin.fr>' });
    const result = await brevoMailer({ apiKey: 'test-key', fetch: fetcher }).send(MAIL);
    expect(result).toEqual({ messageId: '<abc@smtp-relay.mailin.fr>' });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(call?.init.method).toBe('POST');
    const headers = new Headers(call?.init.headers);
    expect(headers.get('api-key')).toBe('test-key');
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(call?.init.body))).toEqual({
      sender: { email: 'billing@merodream.com', name: 'Dream Mero' },
      to: [{ email: 'accounts@hotel.com' }],
      cc: [{ email: 'ram@hotel.com' }],
      replyTo: { email: 'info@merodream.com' },
      subject: 'Proforma Invoice PI-2082-83-0001',
      textContent: 'Dear Hotel Niwas,',
      htmlContent: '<p>Dear Hotel Niwas,</p>',
      attachment: [{ name: 'PI-2082-83-0001.pdf', content: 'JVBERv8A' }],
    });
  });

  it("reports Brevo's error message, and network failures, as MailError", async () => {
    const { fetcher } = fakeFetch(400, { code: 'invalid_parameter', message: 'Sender is not valid' });
    const err = await brevoMailer({ apiKey: 'k', fetch: fetcher })
      .send(MAIL)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailError);
    expect((err as Error).message).toBe('Brevo refused the email (400): Sender is not valid');

    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const err2 = await brevoMailer({ apiKey: 'k', fetch: down })
      .send(MAIL)
      .catch((e: unknown) => e);
    expect(err2).toBeInstanceOf(MailError);
    expect((err2 as Error).message).toBe('Brevo could not be reached. Please try again in a few minutes.');
  });

  it('encodes large attachments correctly', async () => {
    const { calls, fetcher } = fakeFetch(201, { messageId: 'm' });
    const big = new Uint8Array(300_001).map((_, i) => (i * 7) % 256);
    await brevoMailer({ apiKey: 'k', fetch: fetcher }).send({
      ...MAIL,
      attachments: [{ filename: 'a.pdf', content: big, contentType: 'application/pdf' }],
    });
    const sent = JSON.parse(String(calls[0]?.init.body)) as { attachment: { content: string }[] };
    const decoded = Uint8Array.from(atob(sent.attachment[0]?.content ?? ''), (ch) => ch.charCodeAt(0));
    expect(decoded).toEqual(big);
  });
});
