import { and, asc, count, eq, gt, gte, isNull, lt, sql } from 'drizzle-orm';
import type { Db, User } from '../../ports/index.ts';
import { sessions, signInTokens, users } from '../schema.ts';

export type UserRow = typeof users.$inferSelect;

const userColumns = { id: users.id, email: users.email, name: users.name, role: users.role };

export const listUsers = (db: Db) => db.select().from(users).orderBy(asc(users.email));

export const getUser = (db: Db, id: string) =>
  db
    .select()
    .from(users)
    .where(eq(users.id, id))
    .get()
    .then((u) => u ?? null);

export const findUserByEmail = (db: Db, email: string) =>
  db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .get()
    .then((u) => u ?? null);

/** The active user a session belongs to, while the session has not expired. */
export async function sessionUser(db: Db, idHash: string, nowIso: string): Promise<User | null> {
  const row = await db
    .select(userColumns)
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.idHash, idHash), gt(sessions.expiresAt, nowIso), eq(users.active, true)))
    .get();
  return row ?? null;
}

/** The active user an unused, unexpired sign-in link belongs to. */
export async function linkUser(db: Db, tokenHash: string, nowIso: string): Promise<User | null> {
  const row = await db
    .select(userColumns)
    .from(signInTokens)
    .innerJoin(users, eq(users.id, signInTokens.userId))
    .where(
      and(
        eq(signInTokens.tokenHash, tokenHash),
        isNull(signInTokens.usedAt),
        gt(signInTokens.expiresAt, nowIso),
        eq(users.active, true),
      ),
    )
    .get();
  return row ?? null;
}

export async function linksSince(db: Db, userId: string, sinceIso: string): Promise<number> {
  const row = await db
    .select({ n: count() })
    .from(signInTokens)
    .where(and(eq(signInTokens.userId, userId), gte(signInTokens.createdAt, sinceIso)))
    .get();
  return row?.n ?? 0;
}

/** Marks a link used; returns its user only for the one request that consumed it. */
export async function consumeLink(db: Db, tokenHash: string, nowIso: string): Promise<string | null> {
  const row = await db
    .update(signInTokens)
    .set({ usedAt: nowIso })
    .where(and(eq(signInTokens.tokenHash, tokenHash), isNull(signInTokens.usedAt), gt(signInTokens.expiresAt, nowIso)))
    .returning({ userId: signInTokens.userId })
    .get();
  return row?.userId ?? null;
}

/** True while another active admin exists besides `userId`: the guard that keeps one admin. */
export const anotherActiveAdmin = (userId: string) =>
  sql`EXISTS (SELECT 1 FROM ${users} AS other WHERE other.role = 'admin' AND other.active = 1 AND other.id <> ${userId})`;

/** Statements for the daily clean-up; links are kept a day for the hourly limit. */
export function expiredAuthRows(db: Db, now: Date) {
  const dayAgo = new Date(now.getTime() - 24 * 3600_000).toISOString();
  return [
    db.delete(sessions).where(lt(sessions.expiresAt, now.toISOString())),
    db.delete(signInTokens).where(lt(signInTokens.createdAt, dayAgo)),
  ] as const;
}
