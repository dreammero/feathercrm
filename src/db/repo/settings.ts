import { eq } from 'drizzle-orm';
import type { AppDeps } from '../../ports/index.ts';
import { settings } from '../schema.ts';

export type Settings = typeof settings.$inferSelect;

export async function loadSettings(deps: Pick<AppDeps, 'db'>): Promise<Settings> {
  const row = await deps.db.query.settings.findFirst({ where: eq(settings.id, 1) });
  if (!row) throw new Error('settings row missing: run the migrations');
  return row;
}
