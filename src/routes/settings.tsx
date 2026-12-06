import { desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { auditEntry } from '../audit.ts';
import { loadSettings } from '../db/repo/settings.ts';
import { DATE_STYLES, invoiceCounters, settings } from '../db/schema.ts';
import { todayNpt } from '../domain/clock.ts';
import { fyOf, isFyLabel } from '../domain/fy.ts';
import { parseNumberFormat } from '../domain/numbering.ts';
import { changedFields, FormReader, formValues, type FormValues } from '../domain/validate.ts';
import { Checkbox, ErrorSummary, Field, Select, TextArea, type FormState } from '../views/form.tsx';
import { render } from '../views/layout.tsx';
import { Notice, PageHead } from '../views/ui.tsx';
import type { AppEnv } from './env.ts';

type SettingsRow = typeof settings.$inferSelect;
type SettingsPatch = Omit<SettingsRow, 'id' | ImageColumn | 'createdAt' | 'updatedAt' | 'updatedBy'>;

/** Images printed on the proforma, each one object in storage: settings/{name}.{png|jpg}. */
const IMAGES = {
  logo: { column: 'logoKey', title: 'Logo', noun: 'logo', hint: 'Square, at least 400 px.' },
  signature: {
    column: 'signatureKey',
    title: 'Signature',
    noun: 'signature',
    hint: 'Printed next to "Authorized By:". A PNG with a transparent background looks best.',
  },
  stamp: {
    column: 'stampKey',
    title: 'Stamp',
    noun: 'stamp',
    hint: 'Printed next to the signature. A PNG with a transparent background looks best.',
  },
  'payment-qr': {
    column: 'paymentQrKey',
    title: 'Payment QR',
    noun: 'payment QR',
    hint: 'Printed beside the bank details, e.g. your Fonepay merchant QR.',
  },
} as const;
type ImageName = keyof typeof IMAGES;
type ImageColumn = (typeof IMAGES)[ImageName]['column'];
const isImage = (name: string): name is ImageName => Object.hasOwn(IMAGES, name);

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_IMAGE_BYTES = 1024 * 1024;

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
    date_style: row.dateStyle,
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
    panVat: f.pan('pan_vat', 'PAN/VAT no.'),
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
    dateStyle: f.oneOf('date_style', 'Dates', DATE_STYLES),
    indianGrouping: f.bool('indian_grouping'),
  };
  return { patch: f.ok ? patch : null, form: { values, errors: f.errors } };
}

interface PageProps {
  form: FormState;
  row: SettingsRow;
  counters: { fy: string; nextSeq: number }[];
  currentFy: string;
  counterForm?: FormState;
  imageError?: { name: ImageName; message: string };
  notice?: string;
}

function ImageUpload(p: { name: ImageName; stored: boolean; version: string; error?: PageProps['imageError'] }) {
  const { title, noun, hint } = IMAGES[p.name];
  const error = p.error?.name === p.name ? p.error.message : undefined;
  return (
    <section class="image-upload" id={p.name}>
      <h3>{title}</h3>
      <div class="image-preview">
        {p.stored ? (
          <img src={`/settings/${p.name}?v=${encodeURIComponent(p.version)}`} alt={`Current ${noun}`} />
        ) : (
          <span>Not set</span>
        )}
      </div>
      <form method="post" action={`/settings/${p.name}`} enctype="multipart/form-data">
        <label>
          <small>{hint}</small>
          <input
            type="file"
            name="image"
            accept="image/png,image/jpeg"
            required
            aria-label={`${title} file`}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? `${p.name}-error` : undefined}
          />
          {error && (
            <small id={`${p.name}-error`} class="field-error">
              {error}
            </small>
          )}
        </label>
        <button type="submit" class="secondary">
          Upload {noun}
        </button>
      </form>
      {p.stored && (
        <form method="post" action={`/settings/${p.name}/delete`}>
          <button type="submit" class="link-button">
            Remove
          </button>
        </form>
      )}
    </section>
  );
}

const TABS = [
  ['company', 'Company'],
  ['bank', 'Bank account'],
  ['proformas', 'Proformas'],
  ['email', 'Email'],
  ['images', 'Images'],
  ['counters', 'Numbering'],
] as const;
type TabId = (typeof TABS)[number][0];

/** A section of the settings page. Without JavaScript all panels show one after another. */
function TabPanel(p: { id: TabId; title: string; intro?: string; children: unknown; save?: boolean }) {
  return (
    <section id={p.id} role="tabpanel" aria-labelledby={`${p.id}-tab`} class="tab-panel card">
      <header class="card-head">
        <h2>{p.title}</h2>
        {p.intro && <p>{p.intro}</p>}
      </header>
      {p.children}
      {p.save && (
        <footer class="card-foot">
          <button type="submit">Save settings</button>
        </footer>
      )}
    </section>
  );
}

function SettingsPage(p: PageProps) {
  const form = p.form;
  const counterForm = p.counterForm ?? { values: { fy: p.currentFy }, errors: {} };
  const known = p.counters.some((c) => c.fy === p.currentFy) ? p.counters : [{ fy: p.currentFy, nextSeq: 1 }, ...p.counters];
  return (
    <>
      <PageHead title="Settings" sub="Company details, proforma defaults and email, saved for everyone." />
      {p.notice && <Notice>{p.notice}</Notice>}
      <div class="tabs" role="tablist" aria-label="Settings sections" data-tabs>
        {TABS.map(([id, label], i) => (
          <a id={`${id}-tab`} role="tab" href={`#${id}`} aria-controls={id} aria-selected={i === 0 ? 'true' : 'false'}>
            {label}
          </a>
        ))}
      </div>
      <form method="post" action="/settings" class="tab-panels">
        <ErrorSummary form={form} />
        <TabPanel id="company" title="Company" intro="Printed in the header of every proforma." save>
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
        </TabPanel>
        <TabPanel id="bank" title="Bank account" intro="Printed on every proforma, beside the payment QR." save>
          <div class="grid">
            <Field form={form} name="bank_name" label="Bank name" />
            <Field form={form} name="bank_branch" label="Branch" />
          </div>
          <div class="grid">
            <Field form={form} name="bank_account_holder" label="Account holder" />
            <Field form={form} name="bank_account_number" label="Account number" />
          </div>
        </TabPanel>
        <TabPanel id="proformas" title="Proformas" intro="Defaults for new proformas." save>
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
          <Select
            form={form}
            name="date_style"
            label="Dates on proformas"
            options={[
              ['ad', 'AD (October 14, 2025)'],
              ['bs', 'BS (Ashwin 28, 2082)'],
              ['both', 'AD with BS (October 14, 2025 (2082-06-28 BS))'],
            ]}
          />
          <Checkbox form={form} name="indian_grouping" label="Indian digit grouping (1,25,000.00)" />
        </TabPanel>
        <TabPanel id="email" title="Email" intro="How proformas and recurring drafts are emailed." save>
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
        </TabPanel>
      </form>

      <TabPanel id="images" title="Images on the proforma" intro="PNG or JPEG, at most 1 MB each.">
        <div class="image-grid">
          {(Object.keys(IMAGES) as ImageName[]).map((name) => (
            <ImageUpload name={name} stored={!!p.row[IMAGES[name].column]} version={p.row.updatedAt} error={p.imageError} />
          ))}
        </div>
      </TabPanel>

      <TabPanel id="counters" title="Proforma numbering" intro="The next number of each fiscal year. Numbers are never reused.">
        <div class="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Fiscal year</th>
                <th class="num">Next number</th>
              </tr>
            </thead>
            <tbody>
              {known.map((c) => (
                <tr>
                  <td>{c.fy}</td>
                  <td class="num">{c.nextSeq}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
      </TabPanel>
    </>
  );
}

const NOTICES: Record<string, string> = { saved: 'Settings saved.', image: 'Image updated.', counter: 'Numbering updated.' };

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
    const changes = changedFields(toForm(row), toForm({ ...row, ...patch }));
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
  .post('/settings/:image', async (c) => {
    const name = c.req.param('image');
    if (!isImage(name)) return c.notFound();
    const deps = c.get('deps');
    const user = c.get('user');
    const { column, noun } = IMAGES[name];
    const fail = (message: string) => page(c, { imageError: { name, message } }, 422);
    const file = Object.values(await c.req.parseBody()).find((v) => v instanceof File);
    if (!(file instanceof File)) return fail('Choose a PNG or JPEG image.');
    if (file.size > MAX_IMAGE_BYTES) return fail(`The ${noun} must be at most 1 MB.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = imageKind(bytes);
    if (!kind) return fail('Upload a PNG or JPEG image.');
    const row = await loadSettings(deps);
    const key = `settings/${name}.${kind.ext}`;
    await deps.files.put(key, bytes, { contentType: kind.type });
    const old = row[column];
    if (old && old !== key) await deps.files.delete(old);
    await deps.db.batch([
      deps.db
        .update(settings)
        .set({ [column]: key, updatedBy: user.email, updatedAt: deps.clock.now().toISOString() })
        .where(eq(settings.id, 1)),
      auditEntry(deps, user.email, 'settings', '1', `upload_${name}`, { key, bytes: bytes.length }),
    ]);
    return c.redirect(`/settings?done=image#${name}`, 303);
  })
  .post('/settings/:image/delete', async (c) => {
    const name = c.req.param('image');
    if (!isImage(name)) return c.notFound();
    const deps = c.get('deps');
    const user = c.get('user');
    const { column } = IMAGES[name];
    const old = (await loadSettings(deps))[column];
    if (old) {
      await deps.db.batch([
        deps.db
          .update(settings)
          .set({ [column]: null, updatedBy: user.email, updatedAt: deps.clock.now().toISOString() })
          .where(eq(settings.id, 1)),
        auditEntry(deps, user.email, 'settings', '1', `remove_${name}`, { key: old }),
      ]);
      await deps.files.delete(old);
    }
    return c.redirect(`/settings?done=image#${name}`, 303);
  })
  .get('/settings/:image', async (c) => {
    const name = c.req.param('image');
    if (!isImage(name)) return c.notFound();
    const deps = c.get('deps');
    const key = (await loadSettings(deps))[IMAGES[name].column];
    const file = key ? await deps.files.get(key) : null;
    if (!file) return c.notFound();
    return c.body(file.body, 200, { 'content-type': file.contentType, 'cache-control': 'private, max-age=300' });
  });

function imageKind(b: Uint8Array): { ext: 'png' | 'jpg'; type: string } | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((v, i) => b[i] === v)) return { ext: 'png', type: 'image/png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  return null;
}
