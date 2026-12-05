// Emailing an issued proforma with its stored PDF (PLAN.md §8, M5). The PDF is checked against the SHA-256 recorded
// at issue before it is attached; a send is recorded only after the provider accepted it.
import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry } from '../audit.ts';
import { contactsOf, getClient } from '../db/repo/clients.ts';
import { getInvoice, type InvoiceWithNames } from '../db/repo/invoices.ts';
import { loadSettings, type Settings } from '../db/repo/settings.ts';
import { invoiceSends, invoices } from '../db/schema.ts';
import { ulid } from '../domain/ids.ts';
import { canSend, STATUS_LABELS } from '../domain/invoice-state.ts';
import { defaultRecipient, fillTemplate, mailVars, MAIL_PLACEHOLDERS, textToHtml } from '../domain/mail.ts';
import { FormReader, formValues, type FormValues } from '../domain/validate.ts';
import { MailError } from '../ports/index.ts';
import { emptyForm, ErrorSummary, Field, TextArea, type FormState } from '../views/form.tsx';
import { Notice, render } from '../views/layout.tsx';
import type { AppEnv } from './env.ts';
import { sha256Hex } from './invoice-pdf.ts';

type Ctx = Context<AppEnv>;
type Status = 200 | 409 | 422 | 502;

const pdfName = (inv: InvoiceWithNames) => `${(inv.number ?? 'proforma').replaceAll('/', '_')}.pdf`;

function ComposeForm(p: { inv: InvoiceWithNames; form: FormState }) {
  const { inv, form } = p;
  return (
    <form method="post" action={`/invoices/${inv.id}/send`} data-submit-once>
      <ErrorSummary form={form} />
      <Field form={form} name="to" label="To" required hint="Separate several addresses with commas." />
      <Field form={form} name="cc" label="Cc" />
      <Field form={form} name="subject" label="Subject" required />
      <TextArea form={form} name="body" label="Message" rows={10} required />
      <p>
        Attached:{' '}
        <a href={`/invoices/${inv.id}/pdf`} target="_blank" rel="noopener">
          {pdfName(inv)}
        </a>
      </p>
      <div class="actions">
        <button type="submit">Send email</button>
        <a href={`/invoices/${inv.id}`} role="button" class="secondary outline">
          Back
        </a>
      </div>
    </form>
  );
}

function composePage(c: Ctx, inv: InvoiceWithNames, form: FormState | null, status: Status = 200, notice?: string) {
  return render(
    c,
    `Email ${inv.number ?? 'proforma'}`,
    <>
      <nav aria-label="breadcrumb">
        <ul>
          <li>
            <a href="/invoices">Proformas</a>
          </li>
          <li>
            <a href={`/invoices/${inv.id}`}>{inv.number ?? 'Draft'}</a>
          </li>
          <li>Email</li>
        </ul>
      </nav>
      <h1>
        Email {inv.number ?? 'proforma'} to {inv.clientName}
      </h1>
      {notice && <Notice kind="error">{notice}</Notice>}
      {form && <ComposeForm inv={inv} form={form} />}
      {form && (
        <p>
          <small>
            Templates in Settings may use {MAIL_PLACEHOLDERS.map((ph) => `{${ph}}`).join(' ')}. Sending as{' '}
            {c.get('deps').mailer.name === 'none' ? 'nobody yet (email is not configured)' : 'the sender in Settings'}.
          </small>
        </p>
      )}
    </>,
    status,
  );
}

/** Why this proforma cannot be emailed now, or null. */
function blocked(inv: InvoiceWithNames): string | null {
  if (!canSend(inv.status)) return `A ${STATUS_LABELS[inv.status].toLowerCase()} proforma cannot be emailed.`;
  if (!inv.pdfKey || !inv.pdfSha256) return 'The PDF is not stored yet. Open the proforma to create it, then email it.';
  return null;
}

const senderMissing = (s: Settings) => (s.mailFromEmail ? null : 'Set the sender email in Settings before sending.');

async function defaults(c: Ctx, inv: InvoiceWithNames, s: Settings): Promise<FormValues> {
  const db = c.get('deps').db;
  const [client, contacts] = await Promise.all([getClient(db, inv.clientId), contactsOf(db, inv.clientId)]);
  const vars = mailVars({
    clientName: inv.clientName,
    number: inv.number ?? '',
    totalPaisa: inv.totalPaisa,
    dueDate: inv.dueDate,
    companyName: s.companyName,
    indianGrouping: s.indianGrouping,
    showBsDate: s.showBsDate,
  });
  return {
    to: defaultRecipient(contacts, client?.billingEmail ?? null),
    cc: '',
    subject: fillTemplate(s.emailSubjectTemplate, vars),
    body: fillTemplate(s.emailBodyTemplate, vars),
  };
}

/** The stored PDF, if its bytes still hash to what was recorded at issue. */
async function storedPdf(c: Ctx, inv: InvoiceWithNames): Promise<Uint8Array | { status: Status; message: string }> {
  let stored;
  try {
    stored = await c.get('deps').files.get(inv.pdfKey ?? '');
  } catch (e) {
    console.error('pdf read for send failed', inv.pdfKey, e);
    return { status: 502, message: 'File storage is unreachable right now. Nothing was sent; please try again.' };
  }
  if (!stored) return { status: 409, message: 'The PDF is missing from storage. Nothing was sent.' };
  const bytes = new Uint8Array(await new Response(stored.body).arrayBuffer());
  if ((await sha256Hex(bytes)) !== inv.pdfSha256)
    return { status: 409, message: 'The stored PDF does not match the one recorded at issue. Nothing was sent.' };
  return bytes;
}

export const invoiceSendRoutes = new Hono<AppEnv>()
  .get('/invoices/:id/send', async (c) => {
    const inv = await getInvoice(c.get('deps').db, c.req.param('id'));
    if (!inv) return c.notFound();
    const why = blocked(inv);
    if (why) return composePage(c, inv, null, 409, why);
    const s = await loadSettings(c.get('deps'));
    return composePage(c, inv, emptyForm(await defaults(c, inv, s)), 200, senderMissing(s) ?? undefined);
  })
  .post('/invoices/:id/send', async (c) => {
    const deps = c.get('deps');
    const inv = await getInvoice(deps.db, c.req.param('id'));
    if (!inv) return c.notFound();
    const why = blocked(inv);
    if (why) return composePage(c, inv, null, 409, why);

    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const to = f.emails('to', 'To', { required: true });
    const cc = f.emails('cc', 'Cc');
    const subject = f.text('subject', 'Subject', { max: 300 });
    const body = f.text('body', 'Message', { max: 10_000 });
    const s = await loadSettings(deps);
    const form = { values, errors: f.errors };
    const noSender = senderMissing(s);
    if (!f.ok || noSender) return composePage(c, inv, form, 422, noSender ?? undefined);

    const pdf = await storedPdf(c, inv);
    if (!(pdf instanceof Uint8Array)) return composePage(c, inv, form, pdf.status, pdf.message);

    let messageId: string | undefined;
    try {
      ({ messageId } = await deps.mailer.send({
        to,
        cc,
        from: { email: s.mailFromEmail, name: s.mailFromName || s.companyName },
        replyTo: s.replyTo ?? undefined,
        subject,
        text: body,
        html: textToHtml(body),
        attachments: [{ filename: pdfName(inv), content: pdf, contentType: 'application/pdf' }],
      }));
    } catch (e) {
      console.error('send failed', inv.id, e);
      const reason = e instanceof MailError ? e.message : 'The email could not be sent.';
      return composePage(c, inv, form, 502, `${reason} Nothing was recorded; you can try again.`);
    }

    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    await deps.db.batch([
      deps.db.insert(invoiceSends).values({
        id: ulid(),
        invoiceId: inv.id,
        toEmail: to.join(', '),
        cc: cc.length ? cc.join(', ') : null,
        subject,
        bodyText: body,
        pdfKey: inv.pdfKey ?? '',
        pdfSha256: inv.pdfSha256 ?? '',
        provider: deps.mailer.name,
        providerMessageId: messageId ?? null,
        sentBy: user,
        sentAt: now,
      }),
      deps.db
        .update(invoices)
        .set({ status: 'sent', sentAt: now, updatedAt: now })
        .where(and(eq(invoices.id, inv.id), eq(invoices.status, 'issued'))),
      auditEntry(deps, user, 'invoice', inv.id, 'send', {
        number: inv.number,
        to,
        cc,
        subject,
        provider: deps.mailer.name,
        message_id: messageId ?? null,
        pdf_sha256: inv.pdfSha256,
      }),
    ]);
    return c.redirect(`/invoices/${inv.id}`, 303);
  });
