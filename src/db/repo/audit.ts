// Audit log reads: one page of entries (newest first, keyset paging), the current names of what they
// point at, and the values the filter menu offers.
import { and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../ports/index.ts';
import {
  auditLog,
  clients,
  contacts,
  demoRequests,
  invoices,
  projectFiles,
  projects,
  recurringSchedules,
  users,
} from '../schema.ts';

export type AuditRow = typeof auditLog.$inferSelect;

export interface AuditFilter {
  entity?: string;
  id?: string;
  action?: string;
  actor?: string;
  /** Keyset cursor "{at}|{id}" of the last entry already shown. */
  before?: string;
}

/** `limit` entries matching the filter, and whether older ones exist. */
export async function auditPage(db: Db, f: AuditFilter, limit: number): Promise<{ rows: AuditRow[]; more: boolean }> {
  const where: SQL[] = [];
  if (f.entity) where.push(eq(auditLog.entityType, f.entity));
  if (f.id) where.push(eq(auditLog.entityId, f.id));
  if (f.action) where.push(eq(auditLog.action, f.action));
  if (f.actor) where.push(eq(auditLog.actorEmail, f.actor));
  const [at, id] = f.before?.split('|') ?? [];
  if (at && id) {
    const older = or(lt(auditLog.at, at), and(eq(auditLog.at, at), lt(auditLog.id, id)));
    if (older) where.push(older);
  }
  const rows = await db
    .select()
    .from(auditLog)
    .where(and(...where))
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(limit + 1);
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}

export const cursorOf = (r: AuditRow) => `${r.at}|${r.id}`;

/** Current names of the entities on a page, keyed "{type}:{id}". Deleted entities have none. */
export async function auditNames(db: Db, rows: AuditRow[]): Promise<Map<string, string>> {
  const ids = (type: string) => [...new Set(rows.filter((r) => r.entityType === type).map((r) => r.entityId))];
  const lookups: [string, Promise<{ id: string; name: string | null }[]>][] = [];
  const add = (type: string, query: (list: string[]) => Promise<{ id: string; name: string | null }[]>) => {
    const list = ids(type);
    if (list.length) lookups.push([type, query(list)]);
  };
  add('client', (l) => db.select({ id: clients.id, name: clients.name }).from(clients).where(inArray(clients.id, l)));
  add('contact', (l) => db.select({ id: contacts.id, name: contacts.name }).from(contacts).where(inArray(contacts.id, l)));
  add('project', (l) => db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, l)));
  add('project_file', (l) =>
    db.select({ id: projectFiles.id, name: projectFiles.filename }).from(projectFiles).where(inArray(projectFiles.id, l)),
  );
  add('invoice', (l) => db.select({ id: invoices.id, name: invoices.number }).from(invoices).where(inArray(invoices.id, l)));
  add('schedule', (l) =>
    db
      .select({ id: recurringSchedules.id, name: recurringSchedules.name })
      .from(recurringSchedules)
      .where(inArray(recurringSchedules.id, l)),
  );
  add('demo_request', (l) =>
    db.select({ id: demoRequests.id, name: demoRequests.email }).from(demoRequests).where(inArray(demoRequests.id, l)),
  );
  add('user', (l) => db.select({ id: users.id, name: users.email }).from(users).where(inArray(users.id, l)));
  const names = new Map<string, string>();
  for (const [type, query] of lookups) for (const r of await query) if (r.name) names.set(`${type}:${r.id}`, r.name);
  return names;
}

/** Distinct actions and actors for the filter menu, most common first. */
export async function auditFilterOptions(db: Db) {
  const [actions, actors] = await Promise.all([
    db
      .select({ value: auditLog.action })
      .from(auditLog)
      .groupBy(auditLog.action)
      .orderBy(desc(sql`count(*)`)),
    db
      .select({ value: auditLog.actorEmail })
      .from(auditLog)
      .groupBy(auditLog.actorEmail)
      .orderBy(desc(sql`count(*)`))
      .limit(50),
  ]);
  return { actions: actions.map((r) => r.value), actors: actors.map((r) => r.value) };
}
