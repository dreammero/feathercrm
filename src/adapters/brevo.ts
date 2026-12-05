// Mailer over Brevo's transactional email API (plain HTTPS, so it runs on Workers, Node and Bun alike).
// https://developers.brevo.com/reference/sendtransacemail
import { MailError, type Mailer, type SentMail } from '../ports/index.ts';

const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function payload(mail: SentMail) {
  return {
    sender: { email: mail.from.email, name: mail.from.name },
    to: mail.to.map((email) => ({ email })),
    ...(mail.cc?.length ? { cc: mail.cc.map((email) => ({ email })) } : {}),
    ...(mail.replyTo ? { replyTo: { email: mail.replyTo } } : {}),
    subject: mail.subject,
    textContent: mail.text,
    ...(mail.html ? { htmlContent: mail.html } : {}),
    ...(mail.attachments?.length
      ? { attachment: mail.attachments.map((a) => ({ name: a.filename, content: base64(a.content) })) }
      : {}),
  };
}

export function brevoMailer(opts: { apiKey: string; fetch?: typeof fetch }): Mailer {
  const fetcher = opts.fetch ?? fetch;
  return {
    name: 'brevo',
    async send(mail) {
      let res: Response;
      try {
        res = await fetcher(ENDPOINT, {
          method: 'POST',
          headers: { 'api-key': opts.apiKey, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(payload(mail)),
        });
      } catch (e) {
        console.error('brevo unreachable', e);
        throw new MailError('Brevo could not be reached. Please try again in a few minutes.');
      }
      const body = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
      if (!res.ok) throw new MailError(`Brevo refused the email (${res.status}): ${body.message ?? res.statusText}`);
      return { messageId: body.messageId };
    },
  };
}
