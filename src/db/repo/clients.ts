import { and, asc, desc, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../ports/index.ts';
import { clients, contacts } from '../schema.ts';

export type Client = typeof clients.$inferSelect;
export type Contact = typeof contacts.$inferSelect;

export function listClients(db: Db, opts: { q?: string; archived?: boolean } = {}) {
  const filters: SQL[] = [opts.archived ? isNotNull(clients.archivedAt) : isNull(clients.archivedAt)];
  if (opts.q) filters.push(sql`instr(lower(${clients.name}), lower(${opts.q})) > 0`);
  return db
    .select()
    .from(clients)
    .where(and(...filters))
    .orderBy(sql`${clients.name} COLLATE NOCASE`)
    .limit(500);
}

/** Clients that can be picked for new projects, proformas and schedules. */
export function activeClients(db: Db) {
  return db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(sql`${clients.name} COLLATE NOCASE`);
}

export function getClient(db: Db, id: string) {
  return db.query.clients.findFirst({ where: eq(clients.id, id) });
}

export function contactsOf(db: Db, clientId: string) {
  return db.select().from(contacts).where(eq(contacts.clientId, clientId)).orderBy(desc(contacts.isBilling), asc(contacts.name));
}

export function getContact(db: Db, id: string) {
  return db.query.contacts.findFirst({ where: eq(contacts.id, id) });
}
