import { and, asc, count, desc, eq, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm';
import type { ClientSnapshot, DocumentItem, SellerSnapshot } from '../../domain/document.ts';
import type { Db } from '../../ports/index.ts';
import {
  clients,
  invoiceItems,
  invoiceSends,
  invoices,
  projects,
  recurringSchedules,
  type InvoiceStatus,
  type settings,
} from '../schema.ts';

export type Invoice = typeof invoices.$inferSelect;
export type InvoiceItem = typeof invoiceItems.$inferSelect;
export type InvoiceWithNames = Invoice & {
  clientName: string;
  clientArchived: boolean;
  projectName: string | null;
  scheduleName: string | null;
};

const withNames = {
  ...getTableColumns(invoices),
  clientName: clients.name,
  clientArchived: sql<boolean>`${clients.archivedAt} IS NOT NULL`.mapWith(Boolean),
  projectName: projects.name,
  scheduleName: recurringSchedules.name,
};

export function listInvoices(db: Db, opts: { clientId?: string; status?: InvoiceStatus; scheduleId?: string } = {}) {
  const filters: SQL[] = [];
  if (opts.clientId) filters.push(eq(invoices.clientId, opts.clientId));
  if (opts.status) filters.push(eq(invoices.status, opts.status));
  if (opts.scheduleId) filters.push(eq(invoices.scheduleId, opts.scheduleId));
  return db
    .select(withNames)
    .from(invoices)
    .innerJoin(clients, eq(clients.id, invoices.clientId))
    .leftJoin(projects, eq(projects.id, invoices.projectId))
    .leftJoin(recurringSchedules, eq(recurringSchedules.id, invoices.scheduleId))
    .where(and(...filters))
    .orderBy(desc(sql`coalesce(${invoices.invoiceDate}, substr(${invoices.createdAt}, 1, 10))`), desc(invoices.id))
    .limit(500);
}

/** Issued or sent proformas, oldest first: what clients still owe. */
export function unpaidInvoices(db: Db) {
  return db
    .select(withNames)
    .from(invoices)
    .innerJoin(clients, eq(clients.id, invoices.clientId))
    .leftJoin(projects, eq(projects.id, invoices.projectId))
    .leftJoin(recurringSchedules, eq(recurringSchedules.id, invoices.scheduleId))
    .where(inArray(invoices.status, ['issued', 'sent']))
    .orderBy(asc(invoices.invoiceDate), asc(invoices.id))
    .limit(200);
}

export async function draftCount(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(invoices).where(eq(invoices.status, 'draft'));
  return row?.n ?? 0;
}

export async function getInvoice(db: Db, id: string): Promise<InvoiceWithNames | undefined> {
  const [row] = await db
    .select(withNames)
    .from(invoices)
    .innerJoin(clients, eq(clients.id, invoices.clientId))
    .leftJoin(projects, eq(projects.id, invoices.projectId))
    .leftJoin(recurringSchedules, eq(recurringSchedules.id, invoices.scheduleId))
    .where(eq(invoices.id, id));
  return row;
}

export function itemsOf(db: Db, invoiceId: string) {
  return db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId)).orderBy(asc(invoiceItems.position));
}

export type InvoiceSend = typeof invoiceSends.$inferSelect;

export function sendsOf(db: Db, invoiceId: string) {
  return db.select().from(invoiceSends).where(eq(invoiceSends.invoiceId, invoiceId)).orderBy(desc(invoiceSends.sentAt));
}

export const toDocumentItem = (i: InvoiceItem): DocumentItem => ({
  description: i.description,
  periodFrom: i.periodFrom,
  periodTo: i.periodTo,
  reference: i.reference,
  taxable: i.taxable,
  rateInputPaisa: i.rateInputPaisa,
  qtyMilli: i.qtyMilli,
});

export function projectsOfClient(db: Db, clientId: string) {
  return db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(eq(projects.clientId, clientId))
    .orderBy(sql`${projects.name} COLLATE NOCASE`);
}

export function sellerSnapshot(s: typeof settings.$inferSelect): SellerSnapshot {
  return {
    name: s.companyName,
    registrationNo: s.registrationNo,
    panVat: s.panVat,
    addressLine: s.addressLine,
    email: s.email,
    phone: s.phone,
    website: s.website,
    bankName: s.bankName,
    bankBranch: s.bankBranch,
    bankAccountHolder: s.bankAccountHolder,
    bankAccountNumber: s.bankAccountNumber,
    brandColor: s.brandColor,
    indianGrouping: s.indianGrouping,
    dateStyle: s.dateStyle,
  };
}

export function clientSnapshot(c: typeof clients.$inferSelect): ClientSnapshot {
  return { name: c.name, address: c.address, panVat: c.panVat };
}

/** Issued amounts per invoice month (YYYY-MM) from `fromMonth` on: every numbered proforma except cancelled ones. */
export function issuedByMonth(db: Db, fromMonth: string) {
  const month = sql<string>`substr(${invoices.invoiceDate}, 1, 7)`;
  return db
    .select({ month, paisa: sql<number>`sum(${invoices.totalPaisa})`.mapWith(Number) })
    .from(invoices)
    .where(
      and(
        inArray(invoices.status, ['issued', 'sent', 'paid', 'converted']),
        sql`${invoices.invoiceDate} >= ${`${fromMonth}-01`}`,
      ),
    )
    .groupBy(month);
}

/** Paid amounts per payment month (YYYY-MM) from `fromMonth` on. */
export function paidByMonth(db: Db, fromMonth: string) {
  const month = sql<string>`substr(${invoices.paidAt}, 1, 7)`;
  return db
    .select({ month, paisa: sql<number>`sum(${invoices.totalPaisa})`.mapWith(Number) })
    .from(invoices)
    .where(and(sql`${invoices.paidAt} IS NOT NULL`, sql`${invoices.paidAt} >= ${`${fromMonth}-01`}`))
    .groupBy(month);
}
