// Money: integer paisa. VAT: basis points. Quantity: thousandths. Dates: ISO 'YYYY-MM-DD' (AD). Timestamps: ISO-8601 UTC.
// Immutability of issued invoices is enforced by triggers in drizzle/0001_triggers.sql.
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const timestamps = {
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
};
const bool = (name: string) => integer(name, { mode: 'boolean' });

export const DEFAULT_NOTE =
  'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.';
export const DEFAULT_EMAIL_SUBJECT = 'Proforma Invoice {number} from {company_name}';
export const DEFAULT_EMAIL_BODY =
  'Dear {client_name},\n\nPlease find attached proforma invoice {number} for NPR {total}.\n\n' +
  'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.\n\n' +
  'Regards,\n{company_name}';

export const DATE_STYLES = ['ad', 'bs', 'both'] as const;
export type DateStyle = (typeof DATE_STYLES)[number];

export const settings = sqliteTable(
  'settings',
  {
    id: integer('id').primaryKey(),
    companyName: text('company_name').notNull(),
    registrationNo: text('registration_no').notNull().default(''),
    panVat: text('pan_vat'),
    addressLine: text('address_line').notNull().default(''),
    email: text('email').notNull().default(''),
    phone: text('phone'),
    website: text('website'),
    logoKey: text('logo_key'),
    /** Printed next to "Authorized By:" and in the bank box (PNG or JPEG in object storage). */
    signatureKey: text('signature_key'),
    stampKey: text('stamp_key'),
    paymentQrKey: text('payment_qr_key'),
    brandColor: text('brand_color').notNull().default('#B57EDC'),
    bankName: text('bank_name').notNull().default(''),
    bankBranch: text('bank_branch').notNull().default(''),
    bankAccountHolder: text('bank_account_holder').notNull().default(''),
    bankAccountNumber: text('bank_account_number').notNull().default(''),
    numberFormat: text('number_format').notNull().default('PI-{FY}-{SEQ:4}'),
    defaultNote: text('default_note').notNull().default(DEFAULT_NOTE),
    emailSubjectTemplate: text('email_subject_template').notNull().default(DEFAULT_EMAIL_SUBJECT),
    emailBodyTemplate: text('email_body_template').notNull().default(DEFAULT_EMAIL_BODY),
    mailFromEmail: text('mail_from_email').notNull().default(''),
    mailFromName: text('mail_from_name').notNull().default(''),
    replyTo: text('reply_to'),
    approverEmail: text('approver_email').notNull().default(''),
    defaultVatBps: integer('default_vat_bps').notNull().default(1300),
    defaultDueDays: integer('default_due_days'),
    defaultLeadDays: integer('default_lead_days').notNull().default(15),
    /** How proforma dates print: AD, BS, or AD with BS in brackets. */
    dateStyle: text('date_style', { enum: DATE_STYLES }).notNull().default('ad'),
    indianGrouping: bool('indian_grouping').notNull().default(true),
    updatedBy: text('updated_by'),
    ...timestamps,
  },
  (t) => [check('settings_single_row', sql`${t.id} = 1`)],
);

export const clients = sqliteTable(
  'clients',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    address: text('address').notNull().default(''),
    panVat: text('pan_vat'),
    billingEmail: text('billing_email'),
    phone: text('phone'),
    website: text('website'),
    notes: text('notes'),
    /** Object key of the uploaded logo shown as the client's avatar (PNG or JPEG). */
    logoKey: text('logo_key'),
    archivedAt: text('archived_at'),
    ...timestamps,
  },
  (t) => [index('clients_name').on(t.name)],
);

export const contacts = sqliteTable(
  'contacts',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
    role: text('role'),
    isBilling: bool('is_billing').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index('contacts_client').on(t.clientId),
    uniqueIndex('contacts_one_billing')
      .on(t.clientId)
      .where(sql`${t.isBilling} = 1`),
  ],
);

export const PROJECT_STATUSES = ['lead', 'active', 'paused', 'done'] as const;

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    name: text('name').notNull(),
    status: text('status', { enum: PROJECT_STATUSES }).notNull().default('lead'),
    startDate: text('start_date'),
    endDate: text('end_date'),
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [
    index('projects_client_status').on(t.clientId, t.status),
    check('projects_status', sql`${t.status} IN ('lead','active','paused','done')`),
  ],
);

export const projectFiles = sqliteTable(
  'project_files',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    objectKey: text('object_key').notNull().unique(),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    uploadedBy: text('uploaded_by').notNull(),
    ...timestamps,
  },
  (t) => [index('project_files_project').on(t.projectId)],
);

export const FREQUENCIES = ['monthly', 'quarterly', 'yearly'] as const;
export const VAT_MODES = ['exclusive', 'inclusive'] as const;

export const recurringSchedules = sqliteTable('recurring_schedules', {
  id: text('id').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => clients.id),
  projectId: text('project_id').references(() => projects.id),
  name: text('name').notNull(),
  frequency: text('frequency', { enum: FREQUENCIES }).notNull(),
  anchorDate: text('anchor_date').notNull(),
  nextPeriodStart: text('next_period_start').notNull(),
  leadDays: integer('lead_days').notNull().default(15),
  vatMode: text('vat_mode', { enum: VAT_MODES }).notNull().default('exclusive'),
  itemsJson: text('items_json').notNull(),
  discountInputPaisa: integer('discount_input_paisa').notNull().default(0),
  active: bool('active').notNull().default(true),
  lastRunAt: text('last_run_at'),
  createdBy: text('created_by').notNull(),
  ...timestamps,
});

export const INVOICE_STATUSES = ['draft', 'issued', 'sent', 'paid', 'converted', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const invoices = sqliteTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    projectId: text('project_id').references(() => projects.id),
    scheduleId: text('schedule_id').references(() => recurringSchedules.id),
    periodStart: text('period_start'),
    status: text('status', { enum: INVOICE_STATUSES }).notNull().default('draft'),
    vatMode: text('vat_mode', { enum: VAT_MODES }).notNull().default('exclusive'),
    vatBps: integer('vat_bps').notNull(),
    vatNotApplicable: bool('vat_not_applicable').notNull().default(false),
    discountInputPaisa: integer('discount_input_paisa').notNull().default(0),
    subtotalPaisa: integer('subtotal_paisa').notNull().default(0),
    discountPaisa: integer('discount_paisa').notNull().default(0),
    taxablePaisa: integer('taxable_paisa').notNull().default(0),
    vatPaisa: integer('vat_paisa').notNull().default(0),
    totalPaisa: integer('total_paisa').notNull().default(0),
    amountInWords: text('amount_in_words').notNull().default(''),
    noteText: text('note_text').notNull(),
    internalNotes: text('internal_notes'),
    dueDate: text('due_date'),
    fy: text('fy'),
    seq: integer('seq'),
    number: text('number').unique(),
    invoiceDate: text('invoice_date'),
    sellerSnapshotJson: text('seller_snapshot_json'),
    clientSnapshotJson: text('client_snapshot_json'),
    pdfKey: text('pdf_key'),
    pdfSha256: text('pdf_sha256'),
    issuedAt: text('issued_at'),
    issuedBy: text('issued_by'),
    sentAt: text('sent_at'),
    paidAt: text('paid_at'),
    paidBy: text('paid_by'),
    taxInvoiceNo: text('tax_invoice_no'),
    taxInvoiceDate: text('tax_invoice_date'),
    cancelledAt: text('cancelled_at'),
    cancelledBy: text('cancelled_by'),
    cancelReason: text('cancel_reason'),
    createdBy: text('created_by').notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('invoices_fy_seq').on(t.fy, t.seq),
    uniqueIndex('invoices_schedule_period').on(t.scheduleId, t.periodStart),
    index('invoices_status').on(t.status),
    index('invoices_client').on(t.clientId),
    index('invoices_project').on(t.projectId),
    check('invoices_status_check', sql`${t.status} IN ('draft','issued','sent','paid','converted','cancelled')`),
    check('invoices_vat_mode_check', sql`${t.vatMode} IN ('exclusive','inclusive')`),
  ],
);

export const invoiceItems = sqliteTable(
  'invoice_items',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    description: text('description').notNull(),
    periodFrom: text('period_from'),
    periodTo: text('period_to'),
    reference: text('reference'),
    taxable: bool('taxable').notNull().default(true),
    rateInputPaisa: integer('rate_input_paisa').notNull(),
    qtyMilli: integer('qty_milli').notNull().default(1000),
    ratePaisa: integer('rate_paisa').notNull(),
    amountPaisa: integer('amount_paisa').notNull(),
    ...timestamps,
  },
  (t) => [index('invoice_items_invoice').on(t.invoiceId, t.position)],
);

export const invoiceSends = sqliteTable(
  'invoice_sends',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id),
    toEmail: text('to_email').notNull(),
    cc: text('cc'),
    subject: text('subject').notNull(),
    bodyText: text('body_text').notNull(),
    pdfKey: text('pdf_key').notNull(),
    pdfSha256: text('pdf_sha256').notNull(),
    provider: text('provider').notNull(),
    providerMessageId: text('provider_message_id'),
    sentBy: text('sent_by').notNull(),
    sentAt: text('sent_at').notNull(),
  },
  (t) => [index('invoice_sends_invoice').on(t.invoiceId)],
);

export const invoiceCounters = sqliteTable('invoice_counters', {
  fy: text('fy').primaryKey(),
  nextSeq: integer('next_seq').notNull(),
});

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    at: text('at').notNull(),
    actorEmail: text('actor_email').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    detailsJson: text('details_json'),
  },
  (t) => [index('audit_entity').on(t.entityType, t.entityId), index('audit_at').on(t.at)],
);

// Users sign in with a single-use emailed link (PLAN.md §12). Only SHA-256 hashes of links and session
// cookies are stored, so a copy of the database cannot be used to sign in.
export const ROLES = ['admin', 'member'] as const;

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    /** Lower-case. */
    email: text('email').notNull().unique(),
    name: text('name').notNull().default(''),
    role: text('role', { enum: ROLES }).notNull().default('member'),
    active: bool('active').notNull().default(true),
    lastSignInAt: text('last_sign_in_at'),
    createdBy: text('created_by').notNull(),
    ...timestamps,
  },
  (t) => [check('users_role_check', sql`${t.role} IN ('admin','member')`)],
);

export const signInTokens = sqliteTable(
  'sign_in_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
  },
  (t) => [index('sign_in_tokens_user').on(t.userId, t.createdAt)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (t) => [index('sessions_user').on(t.userId), index('sessions_expires').on(t.expiresAt)],
);

// Demo requests from the public landing page (PLAN.md §17). We answer them by hand; the address of the
// sender is kept only as a hash, for the hourly limit.
export const demoRequests = sqliteTable(
  'demo_requests',
  {
    id: text('id').primaryKey(),
    /** Lower-case. */
    email: text('email').notNull(),
    name: text('name'),
    company: text('company'),
    message: text('message'),
    ipHash: text('ip_hash').notNull(),
    createdAt: text('created_at').notNull(),
    contactedAt: text('contacted_at'),
    contactedBy: text('contacted_by'),
  },
  (t) => [index('demo_requests_created').on(t.createdAt), index('demo_requests_ip').on(t.ipHash, t.createdAt)],
);
