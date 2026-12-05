// Makes a `wrangler d1 export` dump loadable into an empty database (PLAN.md §14).
// The export lists tables alphabetically, each followed by its rows, so rows of invoice_items come before the
// invoices table exists and SQLite refuses them (foreign keys). This writes the same statements in a safe order:
// tables, rows, indexes, then triggers (so loading rows does not fire the immutability triggers).
//
//   node scripts/restore-dump.ts dump.sql restore.sql   → writes restore.sql, prints the row count per table as JSON
import { readFileSync, writeFileSync } from 'node:fs';

/** Splits SQL into statements: ';' ends one outside quotes, except inside a trigger's BEGIN … END. */
export function statements(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      if (ch === quote) {
        if (sql[i + 1] === quote)
          i++; // '' or "" escape
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === ';') {
      const text = sql.slice(start, i + 1).trim();
      const isTrigger = /^CREATE\s+TRIGGER/i.test(text);
      if (!isTrigger || /\bEND\s*;$/i.test(text)) {
        out.push(text);
        start = i + 1;
      }
    }
  }
  const rest = sql.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

const ORDER = [
  /^PRAGMA/i,
  /^CREATE\s+TABLE/i,
  /^DELETE\s+FROM\s+sqlite_sequence/i,
  /^INSERT/i,
  /^CREATE\s+(UNIQUE\s+)?INDEX/i,
  /^CREATE\s+TRIGGER/i,
];

export function reorder(sql: string): { sql: string; rows: Record<string, number> } {
  const all = statements(sql);
  const unknown = all.filter((s) => !ORDER.some((re) => re.test(s)));
  if (unknown.length) throw new Error(`Unexpected statement in dump: ${unknown[0]?.slice(0, 80)}`);
  const rows: Record<string, number> = {};
  for (const s of all) {
    const table = /^INSERT\s+INTO\s+["`]?(\w+)/i.exec(s)?.[1];
    if (table) rows[table] = (rows[table] ?? 0) + 1;
  }
  const ordered = ORDER.flatMap((re) => all.filter((s) => re.test(s)));
  return { sql: `${ordered.join('\n')}\n`, rows };
}

if (process.argv[1]?.endsWith('restore-dump.ts')) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('usage: node scripts/restore-dump.ts dump.sql restore.sql');
    process.exit(2);
  }
  const { sql, rows } = reorder(readFileSync(input, 'utf8'));
  writeFileSync(output, sql);
  console.log(JSON.stringify(rows));
}
