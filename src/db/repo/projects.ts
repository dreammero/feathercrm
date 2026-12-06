import { and, desc, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../ports/index.ts';
import { clients, invoices, projectFiles, projects, type PROJECT_STATUSES } from '../schema.ts';

export type Project = typeof projects.$inferSelect;
export type ProjectWithClient = Project & { clientName: string; clientLogoKey: string | null; clientArchived: boolean };
export type ProjectFile = typeof projectFiles.$inferSelect;

const withClient = {
  ...getTableColumns(projects),
  clientName: clients.name,
  clientLogoKey: clients.logoKey,
  clientArchived: sql<boolean>`${clients.archivedAt} IS NOT NULL`.mapWith(Boolean),
};

export type ProjectFilter = { clientId?: string; status?: (typeof PROJECT_STATUSES)[number] };
export type ProjectFolder = ProjectWithClient & { fileCount: number; proformaCount: number };

function projectFilters(opts: ProjectFilter) {
  const filters: SQL[] = [];
  if (opts.clientId) filters.push(eq(projects.clientId, opts.clientId));
  if (opts.status) filters.push(eq(projects.status, opts.status));
  return and(...filters);
}

export function listProjects(db: Db, opts: ProjectFilter = {}) {
  return db
    .select(withClient)
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(projectFilters(opts))
    .orderBy(sql`${projects.name} COLLATE NOCASE`)
    .limit(500);
}

/** The projects page as folders: each project with how many files it holds and its proformas (not cancelled). */
export function listProjectFolders(db: Db, opts: ProjectFilter = {}): Promise<ProjectFolder[]> {
  return db
    .select({
      ...withClient,
      fileCount: sql<number>`(SELECT count(*) FROM ${projectFiles} WHERE ${projectFiles.projectId} = ${projects.id})`.mapWith(
        Number,
      ),
      proformaCount:
        sql<number>`(SELECT count(*) FROM ${invoices} WHERE ${invoices.projectId} = ${projects.id} AND ${invoices.status} <> 'cancelled')`.mapWith(
          Number,
        ),
    })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(projectFilters(opts))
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
