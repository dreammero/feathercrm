// Recurring schedules and the idempotent creation of one scheduled draft (PLAN.md §10).
import { and, asc, eq, getTableColumns, isNull, sql } from 'drizzle-orm';
import { auditInvoiceIf } from '../../audit.ts';
import { ulid } from '../../domain/ids.ts';
import { nextPeriodStart, periodEnd, scheduledDraft } from '../../domain/recurring.ts';
import type { AppDeps, Db } from '../../ports/index.ts';
import { clients, invoiceItems, invoices, recurringSchedules } from '../schema.ts';
import { draftRows } from './drafts.ts';

export type Schedule = typeof recurringSchedules.$inferSelect;
export type ScheduleWithClient = Schedule & { clientName: string; clientArchived: boolean };

const withClient = {
  ...getTableColumns(recurringSchedules),
  clientName: clients.name,
  clientArchived: sql<boolean>`${clients.archivedAt} IS NOT NULL`.mapWith(Boolean),
};

export function listSchedules(db: Db) {
  return db
    .select(withClient)
    .from(recurringSchedules)
    .innerJoin(clients, eq(clients.id, recurringSchedules.clientId))
    .orderBy(sql`${recurringSchedules.active} DESC`, asc(recurringSchedules.nextPeriodStart), asc(recurringSchedules.id));
}

export async function getSchedule(db: Db, id: string): Promise<ScheduleWithClient | undefined> {
  const [row] = await db
    .select(withClient)
    .from(recurringSchedules)
    .innerJoin(clients, eq(clients.id, recurringSchedules.clientId))
    .where(eq(recurringSchedules.id, id));
  return row;
}

/** Schedules that will create drafts: active, of active clients. */
export function activeSchedules(db: Db) {
  return db
    .select(withClient)
    .from(recurringSchedules)
    .innerJoin(clients, eq(clients.id, recurringSchedules.clientId))
    .where(and(eq(recurringSchedules.active, true), isNull(clients.archivedAt)));
}

/** Active schedules of active clients whose next draft date (period start − lead days) is today or earlier. */
export function dueSchedules(db: Db, today: string, limit: number) {
  return db
    .select(withClient)
    .from(recurringSchedules)
    .innerJoin(clients, eq(clients.id, recurringSchedules.clientId))
    .where(
      and(
        eq(recurringSchedules.active, true),
        isNull(clients.archivedAt),
        sql`date(${recurringSchedules.nextPeriodStart}, '-' || ${recurringSchedules.leadDays} || ' days') <= ${today}`,
      ),
    )
    .orderBy(asc(recurringSchedules.nextPeriodStart), asc(recurringSchedules.id))
    .limit(limit);
}

/** Statements one createScheduledDraft batch runs (invoice, one per line, schedule update, audit). */
export const draftQueryCount = (s: Schedule) => 3 + (JSON.parse(s.itemsJson) as unknown[]).length;

export interface ScheduledDraftResult {
  /** The new draft, or null if this period already had one (another run created it). */
  invoiceId: string | null;
  /** Whether this call moved the schedule on to the following period. */
  advanced: boolean;
  periodStart: string;
  periodEnd: string;
  next: string;
  totalPaisa: number;
}

/**
 * Creates the draft for the schedule's next period in one batch. Safe to run twice or concurrently:
 * the invoice insert ignores an existing (schedule_id, period_start), the lines are inserted only for an invoice
 * that this batch created, and the schedule moves on by compare-and-set from the period it was read at.
 */
export async function createScheduledDraft(
  deps: Pick<AppDeps, 'db' | 'clock'>,
  s: Schedule,
  defaults: { vatBps: number; noteText: string },
  actor: string,
): Promise<ScheduledDraftResult> {
  const { db } = deps;
  const now = deps.clock.now().toISOString();
  const start = s.nextPeriodStart;
  const next = nextPeriodStart(s.anchorDate, start, s.frequency);
  const id = ulid();
  const { columns, lines } = draftRows(id, scheduledDraft(s, start, defaults), now);
  const thisInvoice = eq(invoices.id, id);

  const results = (await db.batch([
    db
      .insert(invoices)
      .values({ id, ...columns, scheduleId: s.id, periodStart: start, createdBy: actor, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: invoices.id }),
    ...lines.map((l) =>
      db.insert(invoiceItems).select(
        db
          .select({
            id: sql<string>`${l.id}`.as('id'),
            invoiceId: invoices.id,
            position: sql<number>`${l.position}`.as('position'),
            description: sql<string>`${l.description}`.as('description'),
            periodFrom: sql<string | null>`${l.periodFrom}`.as('period_from'),
            periodTo: sql<string | null>`${l.periodTo}`.as('period_to'),
            reference: sql<string | null>`${l.reference}`.as('reference'),
            taxable: sql<number>`${l.taxable ? 1 : 0}`.as('taxable'),
            rateInputPaisa: sql<number>`${l.rateInputPaisa}`.as('rate_input_paisa'),
            qtyMilli: sql<number>`${l.qtyMilli}`.as('qty_milli'),
            ratePaisa: sql<number>`${l.ratePaisa}`.as('rate_paisa'),
            amountPaisa: sql<number>`${l.amountPaisa}`.as('amount_paisa'),
            createdAt: sql<string>`${now}`.as('created_at'),
            updatedAt: sql<string>`${now}`.as('updated_at'),
          })
          .from(invoices)
          .where(thisInvoice),
      ),
    ),
    // Moves on when the period has its draft (made now or earlier), and only from the period this run read.
    db
      .update(recurringSchedules)
      .set({ nextPeriodStart: next, lastRunAt: now, updatedAt: now })
      .where(
        and(
          eq(recurringSchedules.id, s.id),
          eq(recurringSchedules.nextPeriodStart, start),
          sql`EXISTS (SELECT 1 FROM ${invoices} WHERE ${invoices.scheduleId} = ${s.id} AND ${invoices.periodStart} = ${start})`,
        ),
      )
      .returning({ id: recurringSchedules.id }),
    auditInvoiceIf(
      deps,
      actor,
      id,
      'create_recurring',
      sql`json_object('schedule_id', ${s.id}, 'period_start', ${start}, 'period_end', ${periodEnd(s.anchorDate, start, s.frequency)})`,
      sql`1 = 1`,
    ),
  ])) as unknown[];

  const created = (results[0] as { id: string }[]).length > 0;
  const advanced = (results[1 + lines.length] as { id: string }[]).length > 0;
  return {
    invoiceId: created ? id : null,
    advanced,
    periodStart: start,
    periodEnd: periodEnd(s.anchorDate, start, s.frequency),
    next,
    totalPaisa: columns.totalPaisa,
  };
}
