import { auditLog } from './db/schema.ts';
import { ulid } from './domain/ids.ts';
import type { AppDeps } from './ports/index.ts';

export type EntityType =
  'settings' | 'invoice_counter' | 'client' | 'contact' | 'project' | 'project_file' | 'invoice' | 'schedule';

/** Builds the audit insert so callers can put it in the same batch as the change it records. */
export function auditEntry(
  deps: AppDeps,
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
