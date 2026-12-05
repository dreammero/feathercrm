import { and, desc, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../ports/index.ts';
import { clients, projectFiles, projects, type PROJECT_STATUSES } from '../schema.ts';

export type Project = typeof projects.$inferSelect;
export type ProjectWithClient = Project & { clientName: string; clientArchived: boolean };
export type ProjectFile = typeof projectFiles.$inferSelect;

const withClient = {
  ...getTableColumns(projects),
  clientName: clients.name,
  clientArchived: sql<boolean>`${clients.archivedAt} IS NOT NULL`.mapWith(Boolean),
};

export function listProjects(db: Db, opts: { clientId?: string; status?: (typeof PROJECT_STATUSES)[number] } = {}) {
  const filters: SQL[] = [];
  if (opts.clientId) filters.push(eq(projects.clientId, opts.clientId));
  if (opts.status) filters.push(eq(projects.status, opts.status));
  return db
    .select(withClient)
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(and(...filters))
    .orderBy(sql`${projects.name} COLLATE NOCASE`)
    .limit(500);
}

export async function getProject(db: Db, id: string): Promise<ProjectWithClient | undefined> {
  const [row] = await db
    .select(withClient)
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, id));
  return row;
}

export function filesOf(db: Db, projectId: string) {
  return db.select().from(projectFiles).where(eq(projectFiles.projectId, projectId)).orderBy(desc(projectFiles.createdAt));
}

export function getFile(db: Db, id: string) {
  return db.query.projectFiles.findFirst({ where: eq(projectFiles.id, id) });
}
