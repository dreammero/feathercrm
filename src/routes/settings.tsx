import { desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { auditEntry } from '../audit.ts';
import { invoiceCounters, settings } from '../db/schema.ts';
import { todayNpt } from '../domain/clock.ts';
import { fyOf, isFyLabel } from '../domain/fy.ts';
import { parseNumberFormat } from '../domain/numbering.ts';
import { FormReader, formValues, type FormValues } from '../domain/validate.ts';
import type { AppDeps } from '../ports/index.ts';
import { Checkbox, ErrorSummary, Field, TextArea, type FormState } from '../views/form.tsx';
import { Notice, render } from '../views/layout.tsx';
import type { AppEnv } from './env.ts';

type SettingsRow = typeof settings.$inferSelect;
type SettingsPatch = Omit<SettingsRow, 'id' | 'logoKey' | 'createdAt' | 'updatedAt' | 'updatedBy'>;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_LOGO_BYTES = 1024 * 1024;

/** Database row → form field values (form names are the snake_case column names). */
function toForm(row: SettingsRow): FormValues {
  const s = (v: string | null) => v ?? '';
  return {
    company_name: row.companyName,
    registration_no: row.registrationNo,
    pan_vat: s(row.panVat),
    address_line: row.addressLine,
    email: row.email,
    phone: s(row.phone),
    website: s(row.website),
    brand_color: row.brandColor,
    bank_name: row.bankName,
    bank_branch: row.bankBranch,
    bank_account_holder: row.bankAccountHolder,
    bank_account_number: row.bankAccountNumber,
    number_format: row.numberFormat,
    default_note: row.defaultNote,
    email_subject_template: row.emailSubjectTemplate,
    email_body_template: row.emailBodyTemplate,
    mail_from_email: row.mailFromEmail,
    mail_from_name: row.mailFromName,
    reply_to: s(row.replyTo),
    approver_email: row.approverEmail,
    default_vat_percent: String(row.defaultVatBps / 100),
    default_due_days: row.defaultDueDays === null ? '' : String(row.defaultDueDays),
    default_lead_days: String(row.defaultLeadDays),
    show_bs_date: row.showBsDate ? 'on' : '',
    indian_grouping: row.indianGrouping ? 'on' : '',
  };
}

function parse(values: FormValues): { patch: SettingsPatch | null; form: FormState } {
  const f = new FormReader(values);
  const numberFormat = f.text('number_format', 'Number format', { max: 60 });
  const parsedFormat = parseNumberFormat(numberFormat);
  f.check('number_format', parsedFormat.ok ? null : parsedFormat.error);
  const patch: SettingsPatch = {
    companyName: f.text('company_name', 'Company name'),
    registrationNo: f.optional('registration_no', 'Registration no.', { max: 60 }) ?? '',
    panVat: f.optional('pan_vat', 'PAN/VAT no.', { max: 30 }),
    addressLine: f.text('address_line', 'Address line', { max: 300 }),
    email: f.email('email', 'Company email', { required: true }) ?? '',
    phone: f.optional('phone', 'Phone', { max: 60 }),
    website: f.optional('website', 'Website'),
    brandColor: f.pattern('brand_color', 'Brand colour', HEX_COLOR, 'use a colour like #B57EDC (#RRGGBB).'),
    bankName: f.optional('bank_name', 'Bank name') ?? '',
    bankBranch: f.optional('bank_branch', 'Branch') ?? '',
    bankAccountHolder: f.optional('bank_account_holder', 'Account holder') ?? '',
    bankAccountNumber: f.optional('bank_account_number', 'Account number', { max: 40 }) ?? '',
    numberFormat,
    defaultNote: f.text('default_note', 'Proforma note', { max: 1000 }),
    emailSubjectTemplate: f.text('email_subject_template', 'Email subject', { max: 300 }),
    emailBodyTemplate: f.text('email_body_template', 'Email body', { max: 5000 }),
    mailFromEmail: f.email('mail_from_email', 'Sender email') ?? '',
    mailFromName: f.optional('mail_from_name', 'Sender name') ?? '',
    replyTo: f.email('reply_to', 'Reply-to'),
    approverEmail: f.email('approver_email', 'Approver email') ?? '',
    defaultVatBps: f.percentBps('default_vat_percent', 'VAT rate'),
    defaultDueDays: f.int('default_due_days', 'Due in (days)', { min: 0, max: 365 }),
    defaultLeadDays: f.int('default_lead_days', 'Recurring lead time', { min: 0, max: 90, required: true }) ?? 15,
    showBsDate: f.bool('show_bs_date'),
    indianGrouping: f.bool('indian_grouping'),
  };
  return { patch: f.ok ? patch : null, form: { values, errors: f.errors } };
}

function diff(before: FormValues, after: FormValues): Record<string, [string, string]> {
  const changes: Record<string, [string, string]> = {};
  for (const [k, v] of Object.entries(after)) if ((before[k] ?? '') !== v) changes[k] = [before[k] ?? '', v];
  return changes;
}

export async function loadSettings(deps: AppDeps) {
  const row = await deps.db.query.settings.findFirst({ where: eq(settings.id, 1) });
  if (!row) throw new Error('settings row missing: run the migrations');
  return row;
}

interface PageProps {
  form: FormState;
  row: SettingsRow;
  counters: { fy: string; nextSeq: number }[];
  currentFy: string;
  counterForm?: FormState;
  logoError?: string;
  notice?: string;
}

function SettingsPage(p: PageProps) {
  const form = p.form;
  const counterForm = p.counterForm ?? { values: { fy: p.currentFy }, errors: {} };
  const known = p.counters.some((c) => c.fy === p.currentFy) ? p.counters : [{ fy: p.currentFy, nextSeq: 1 }, ...p.counters];
  return (
    <>
      <h1>Settings</h1>
      {p.notice && <Notice>{p.notice}</Notice>}
      <form method="post" action="/settings">
        <ErrorSummary form={form} />
        <article>
          <h2>Company</h2>
          <div class="grid">
            <Field form={form} name="company_name" label="Company name" required />
            <Field form={form} name="registration_no" label="Registration no." />
            <Field form={form} name="pan_vat" label="PAN/VAT no." />
          </div>
          <Field
            form={form}
            name="address_line"
            label="Address line (invoice header)"
            required
            hint="Printed in capitals under the company name."
          />
          <div class="grid">
            <Field form={form} name="email" label="Company email" type="email" required />
            <Field form={form} name="phone" label="Phone" />
            <Field form={form} name="website" label="Website" />
          </div>
          <Field form={form} name="brand_color" label="Brand colour" hint="Table header colour on the proforma, e.g. #B57EDC." />
        </article>
        <article>
          <h2>Bank account (printed on every proforma)</h2>
          <div class="grid">
            <Field form={form} name="bank_name" label="Bank name" />
            <Field form={form} name="bank_branch" label="Branch" />
          </div>
          <div class="grid">
            <Field form={form} name="bank_account_holder" label="Account holder" />
            <Field form={form} name="bank_account_number" label="Account number" />
          </div>
        </article>
        <article>
          <h2>Proformas</h2>
          <div class="grid">
            <Field
              form={form}
              name="number_format"
              label="Number format"
              required
              hint="{FY} = fiscal year (2082-83), {SEQ:4} = 0001."
            />
            <Field form={form} name="default_vat_percent" label="VAT rate (%)" type="number" step="0.01" required />
            <Field form={form} name="default_due_days" label="Due in (days)" type="number" hint="Leave empty for no due date." />
          </div>
          <TextArea form={form} name="default_note" label="Proforma note" required rows={2} />
          <Checkbox form={form} name="indian_grouping" label="Indian digit grouping (1,25,000.00)" />
          <Checkbox form={form} name="show_bs_date" label="Show the BS date next to the invoice date" />
        </article>
        <article>
          <h2>Email</h2>
          <div class="grid">
            <Field
              form={form}
              name="mail_from_email"
              label="Sender email"
              type="email"
              hint="Must be a verified sender at the email provider."
            />
            <Field form={form} name="mail_from_name" label="Sender name" />
            <Field form={form} name="reply_to" label="Reply-to" type="email" />
          </div>
          <Field form={form} name="email_subject_template" label="Email subject" required />
          <TextArea
            form={form}
            name="email_body_template"
            label="Email body"
            required
            rows={6}
            hint="Placeholders: {client_name} {number} {total} {due_date} {company_name}"
          />
          <div class="grid">
            <Field
              form={form}
              name="approver_email"
              label="Approver email"
              type="email"
              hint="Receives recurring drafts to approve."
            />
            <Field form={form} name="default_lead_days" label="Recurring lead time (days)" type="number" required />
          </div>
        </article>
        <button type="submit">Save settings</button>
      </form>

      <article id="logo">
        <h2>Logo</h2>
        {p.row.logoKey ? <img src="/settings/logo" alt="Current logo" class="logo-preview" /> : <p>No logo uploaded yet.</p>}
        <form method="post" action="/settings/logo" enctype="multipart/form-data">
          <label>
            PNG or JPEG, at most 1 MB (square, at least 400 px)
            <input
              type="file"
              name="logo"
              accept="image/png,image/jpeg"
              required
              aria-invalid={p.logoError ? 'true' : undefined}
              aria-describedby={p.logoError ? 'logo-error' : undefined}
            />
            {p.logoError && (
              <small id="logo-error" class="field-error">
                {p.logoError}
              </small>
            )}
          </label>
          <button type="submit" class="secondary">
            Upload logo
          </button>
        </form>
      </article>

      <article id="counters">
        <h2>Proforma numbering</h2>
        <table>
          <thead>
            <tr>
              <th>Fiscal year</th>
              <th>Next number</th>
            </tr>
          </thead>
          <tbody>
            {known.map((c) => (
              <tr>
                <td>{c.fy}</td>
                <td>{c.nextSeq}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <form method="post" action="/settings/counters">
          <ErrorSummary form={counterForm} />
          <div class="grid">
            <Field form={counterForm} name="fy" label="Fiscal year" required hint="e.g. 2082-83" />
            <Field
              form={counterForm}
              name="next_seq"
              label="Next number"
              type="number"
              required
              hint="Can only be raised, never lowered."
            />
          </div>
          <button type="submit" class="secondary">
            Set next number
          </button>
        </form>
      </article>
    </>
  );
}

const NOTICES: Record<string, string> = { saved: 'Settings saved.', logo: 'Logo updated.', counter: 'Numbering updated.' };

async function page(c: Context<AppEnv>, extra: Partial<PageProps>, status: ContentfulStatusCode = 200) {
  const deps = c.get('deps');
  const row = await loadSettings(deps);
  const counters = await deps.db.select().from(invoiceCounters).orderBy(desc(invoiceCounters.fy));
  const currentFy = fyOf(todayNpt(deps.clock.now()));
  const props: PageProps = { form: { values: toForm(row), errors: {} }, row, counters, currentFy, ...extra };
  return render(c, 'Settings', <SettingsPage {...props} />, status);
}

export const settingsRoutes = new Hono<AppEnv>()
  .get('/settings', (c) => page(c, { notice: NOTICES[c.req.query('done') ?? ''] }))
  .post('/settings', async (c) => {
    const deps = c.get('deps');
    const user = c.get('user');
    const { patch, form } = parse(formValues(await c.req.parseBody()));
    if (!patch) return page(c, { form }, 422);
    const row = await loadSettings(deps);
    const changes = diff(toForm(row), toForm({ ...row, ...patch }));
    if (Object.keys(changes).length) {
      await deps.db.batch([
        deps.db
          .update(settings)
          .set({ ...patch, updatedBy: user.email, updatedAt: deps.clock.now().toISOString() })
          .where(eq(settings.id, 1)),
        auditEntry(deps, user.email, 'settings', '1', 'update', changes),
      ]);
    }
    return c.redirect('/settings?done=saved', 303);
  })
  .post('/settings/counters', async (c) => {
    const deps = c.get('deps');
    const user = c.get('user');
    const values = formValues(await c.req.parseBody());
    const f = new FormReader(values);
    const fy = f.pattern('fy', 'Fiscal year', isFyLabel, 'use the form 2082-83.');
    const nextSeq = f.int('next_seq', 'Next number', { min: 1, max: 99_999_999, required: true }) ?? 0;
    const current = f.ok ? await deps.db.query.invoiceCounters.findFirst({ where: eq(invoiceCounters.fy, fy) }) : undefined;
    const floor = current?.nextSeq ?? 1;
    if (f.ok && nextSeq <= floor) f.check('next_seq', `Next number must be higher than ${floor} (numbers are never reused).`);
    if (!f.ok) return page(c, { counterForm: { values, errors: f.errors } }, 422);
    await deps.db.batch([
      deps.db
        .insert(invoiceCounters)
        .values({ fy, nextSeq })
        .onConflictDoUpdate({ target: invoiceCounters.fy, set: { nextSeq } }),
      auditEntry(deps, user.email, 'invoice_counter', fy, 'raise', { from: floor, to: nextSeq }),
    ]);
    return c.redirect('/settings?done=counter#counters', 303);
  })
  .post('/settings/logo', async (c) => {
    const deps = c.get('deps');
    const user = c.get('user');
    const file = (await c.req.parseBody())['logo'];
    if (!(file instanceof File)) return page(c, { logoError: 'Choose a PNG or JPEG image.' }, 422);
    if (file.size > MAX_LOGO_BYTES) return page(c, { logoError: 'The logo must be at most 1 MB.' }, 422);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = imageKind(bytes);
    if (!kind) return page(c, { logoError: 'Upload a PNG or JPEG image.' }, 422);
    const row = await loadSettings(deps);
    const key = `settings/logo.${kind.ext}`;
    await deps.files.put(key, bytes, { contentType: kind.type });
    if (row.logoKey && row.logoKey !== key) await deps.files.delete(row.logoKey);
    await deps.db.batch([
      deps.db
        .update(settings)
        .set({ logoKey: key, updatedBy: user.email, updatedAt: deps.clock.now().toISOString() })
        .where(eq(settings.id, 1)),
      auditEntry(deps, user.email, 'settings', '1', 'logo', { key, bytes: bytes.length }),
    ]);
    return c.redirect('/settings?done=logo#logo', 303);
  })
  .get('/settings/logo', async (c) => {
    const deps = c.get('deps');
    const row = await loadSettings(deps);
    const file = row.logoKey ? await deps.files.get(row.logoKey) : null;
    if (!file) return c.notFound();
    return c.body(file.body, 200, { 'content-type': file.contentType, 'cache-control': 'private, max-age=300' });
  });

function imageKind(b: Uint8Array): { ext: 'png' | 'jpg'; type: string } | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((v, i) => b[i] === v)) return { ext: 'png', type: 'image/png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  return null;
}
