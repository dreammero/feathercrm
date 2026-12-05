import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema.ts';
import type { Db } from '../ports/index.ts';

export function d1Db(d1: D1Database): Db {
  return drizzle(d1, { schema });
}
