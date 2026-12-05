// Proves a D1 dump restores: reorders it (restore-dump.ts), loads it into an empty local D1 and compares
// the row count of every table and the number of triggers with the dump. Run by backup.yml on each backup.
//
//   node scripts/backup-check.ts dump.sql [restore.sql]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reorder } from './restore-dump.ts';

const [input, output] = process.argv.slice(2);
if (!input) {
  console.error('usage: node scripts/backup-check.ts dump.sql [restore.sql]');
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'feather-restore-'));
try {
  const dump = readFileSync(input, 'utf8');
  const { sql, rows: all } = reorder(dump);
  // sqlite_sequence is SQLite's own bookkeeping, rewritten while rows load; compare application tables only.
  const rows = Object.fromEntries(Object.entries(all).filter(([t]) => !t.startsWith('sqlite_')));
  const restoreFile = output ?? join(work, 'restore.sql');
  writeFileSync(restoreFile, sql);
  const triggers = (dump.match(/^CREATE\s+TRIGGER/gim) ?? []).length;

  const wrangler = (...args: string[]) =>
    execFileSync(
      'pnpm',
      ['exec', 'wrangler', 'd1', 'execute', 'feather-crm', '--local', '--persist-to', join(work, 'state'), ...args],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
  wrangler('--file', restoreFile);

  // One row of subqueries: D1 limits compound SELECTs, so no UNION ALL.
  const counts = `SELECT ${Object.keys(rows)
    .map((t) => `(SELECT count(*) FROM "${t}") AS "${t}"`)
    .concat(`(SELECT count(*) FROM sqlite_master WHERE type = 'trigger') AS "(triggers)"`)
    .join(', ')}`;
  const [result] = JSON.parse(wrangler('--json', '--command', counts)) as [{ results: Record<string, number>[] }];
  const got = result.results[0] ?? {};
  const want: Record<string, number> = { ...rows, '(triggers)': triggers };
  const wrong = Object.entries(want).filter(([t, n]) => got[t] !== n);
  for (const [t, n] of Object.entries(want)) console.log(`${t.padEnd(22)} ${String(got[t]).padStart(6)} / ${n}`);
  if (wrong.length) {
    console.error(`Restore check FAILED for: ${wrong.map(([t]) => t).join(', ')}`);
    process.exit(1);
  }
  console.log('Restore check passed: every table and trigger came back.');
} finally {
  rmSync(work, { recursive: true, force: true });
}
