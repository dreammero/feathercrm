import { and, eq, sql, type SQL } from 'drizzle-orm';
import { auditLog, invoices, users } from './db/schema.ts';
import { ulid } from './domain/ids.ts';
import type { AppDeps } from './ports/index.ts';

export type EntityType =
  | 'settings'
  | 'invoice_counter'
  | 'client'
  | 'contact'
  | 'project'
  | 'project_file'
  | 'invoice'
  | 'schedule'
  | 'user'
  | 'demo_request';

/** Builds the audit insert so callers can put it in the same batch as the change it records. */
export function auditEntry(
  deps: Pick<AppDeps, 'db' | 'clock'>,
  actorEmail: string,
  entityType: EntityType,
  entityId: string,
  action: string,
  details?: Record<string, unknown>,
) {
  return deps.db.insert(auditLog).values({
    id: ulid(),
    at: deps.clock.now().toISOString(),
    actorEmail,
    entityType,
    entityId,
    action,
    detailsJson: details ? JSON.stringify(details) : null,
  });
}

/**
 * Audit entry for a batch whose change may turn out to be a no-op (issue, PDF claim): it is written only when
 * `when` holds for the invoice row inside the same transaction, e.g. `changes() = 1` after the guarded UPDATE.
 */
export function auditInvoiceIf(
  deps: Pick<AppDeps, 'db' | 'clock'>,
  actorEmail: string,
  invoiceId: string,
  action: string,
  details: SQL,
  when: SQL,
) {
  return deps.db.insert(auditLog).select(
    deps.db
      .select({
        id: sql<string>`${ulid()}`.as('id'),
        at: sql<string>`${deps.clock.now().toISOString()}`.as('at'),
        actorEmail: sql<string>`${actorEmail}`.as('actor_email'),
        entityType: sql<string>`'invoice'`.as('entity_type'),
        entityId: invoices.id,
        action: sql<string>`${action}`.as('action'),
        detailsJson: sql<string>`${details}`.as('details_json'),
      })
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), when)),
  );
}

/** Audit entry for a guarded user change: written only when `when` holds (e.g. `changes() = 1`) in the same batch. */
export function auditUserIf(deps: Pick<AppDeps, 'db' | 'clock'>, actorEmail: string, userId: string, action: string, when: SQL) {
  return deps.db.insert(auditLog).select(
    deps.db
      .select({
        id: sql<string>`${ulid()}`.as('id'),
        at: sql<string>`${deps.clock.now().toISOString()}`.as('at'),
        actorEmail: sql<string>`${actorEmail}`.as('actor_email'),
        entityType: sql<string>`'user'`.as('entity_type'),
        entityId: users.id,
        action: sql<string>`${action}`.as('action'),
        detailsJson: sql<string | null>`NULL`.as('details_json'),
      })
      .from(users)
      .where(and(eq(users.id, userId), when)),
  );
}
