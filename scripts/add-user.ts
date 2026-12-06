// Adds a user, or reactivates one and sets their role: the way to create the first admin (PLAN.md §12).
//
//   node scripts/add-user.ts <email> [--admin] (--local | --remote)
import { execFileSync } from 'node:child_process';
import { ulid } from '../src/domain/ids.ts';

const args = process.argv.slice(2);
const email = args.find((a) => !a.startsWith('--'))?.toLowerCase();
const where = args.includes('--remote') ? '--remote' : args.includes('--local') ? '--local' : null;
if (!email || !where || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
  console.error('usage: node scripts/add-user.ts <email> [--admin] (--local | --remote)');
  process.exit(2);
}
const role = args.includes('--admin') ? 'admin' : 'member';
const now = new Date().toISOString();
const id = ulid();
// The email is validated above, so it contains no quote.
const sql = `INSERT INTO users (id, email, name, role, active, created_by, created_at, updated_at)
  VALUES ('${id}', '${email}', '', '${role}', 1, 'cli', '${now}', '${now}')
  ON CONFLICT (email) DO UPDATE SET role = excluded.role, active = 1, updated_at = excluded.updated_at;
INSERT INTO audit_log (id, at, actor_email, entity_type, entity_id, action, details_json)
  SELECT '${ulid()}', '${now}', 'cli', 'user', id, 'add_from_cli', '{"role":"${role}"}' FROM users WHERE email = '${email}';`;

execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'feather-crm', where, '--command', sql], { stdio: 'inherit' });
console.log(`${email} can now sign in as ${role} (${where.slice(2)} database).`);
