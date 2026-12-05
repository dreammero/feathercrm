// Direct SQL against D1: issued proformas must be immutable even when the app is bypassed.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const NOW = '2026-12-05T00:00:00.000Z';
let n = 0;
const uid = (p: string) => `${p}-${++n}-${Math.random().toString(36).slice(2, 8)}`;
const run = (sql: string, ...args: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...args)
    .run();

// Columns that may change after issue. Every other invoices column must be frozen by the trigger.
const MUTABLE = [
  'status',
  'internal_notes',
  'sent_at',
  'paid_at',
  'paid_by',
  'tax_invoice_no',
  'tax_invoice_date',
  'cancelled_at',
  'cancelled_by',
  'cancel_reason',
  'updated_at',
];

async function draft() {
  const clientId = uid('c');
  const invoiceId = uid('i');
  await run(`INSERT INTO clients (id, name, created_at, updated_at) VALUES (?, 'Hotel Niwas', ?, ?)`, clientId, NOW, NOW);
  await run(
    `INSERT INTO invoices (id, client_id, vat_bps, note_text, created_by, created_at, updated_at) VALUES (?, ?, 1300, 'note', 'a@b.c', ?, ?)`,
    invoiceId,
    clientId,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO invoice_items (id, invoice_id, position, description, rate_input_paisa, rate_paisa, amount_paisa, created_at, updated_at)
     VALUES (?, ?, 1, 'Hosting', 1504425, 1504425, 1504425, ?, ?)`,
    uid('li'),
    invoiceId,
    NOW,
    NOW,
  );
  return invoiceId;
}

async function issued() {
  const id = await draft();
  await run(
    `UPDATE invoices SET status = 'issued', fy = '2082-83', seq = ?, number = ?, invoice_date = '2025-10-14', issued_at = ? WHERE id = ?`,
    ++n,
    `PI-T-${n}`,
    NOW,
    id,
  );
  return id;
}

const IMMUTABLE = /immutable/;

describe('draft proformas', () => {
  it('can be edited and deleted together with their items', async () => {
    const id = await draft();
    await run(`UPDATE invoices SET total_paisa = 1700000 WHERE id = ?`, id);
    await run(`UPDATE invoice_items SET description = 'Changed' WHERE invoice_id = ?`, id);
    await run(`DELETE FROM invoices WHERE id = ?`, id);
    const left = await env.DB.prepare(`SELECT count(*) AS c FROM invoice_items WHERE invoice_id = ?`)
      .bind(id)
      .first<{ c: number }>();
    expect(left?.c).toBe(0);
  });
});

describe('issued proformas', () => {
  it.each([
    ['total', `UPDATE invoices SET total_paisa = 1 WHERE id = ?`],
    ['number', `UPDATE invoices SET number = 'PI-X' WHERE id = ?`],
    ['client', `UPDATE invoices SET client_id = client_id || 'x' WHERE id = ?`],
    ['note', `UPDATE invoices SET note_text = 'changed' WHERE id = ?`],
    ['snapshot', `UPDATE invoices SET seller_snapshot_json = '{}' WHERE id = ?`],
    ['item update', `UPDATE invoice_items SET amount_paisa = 1 WHERE invoice_id = ?`],
    ['item delete', `DELETE FROM invoice_items WHERE invoice_id = ?`],
    ['invoice delete', `DELETE FROM invoices WHERE id = ?`],
  ])('reject %s changes', async (_name, sql) => {
    const id = await issued();
    await expect(run(sql, id)).rejects.toThrow(/immutable|cannot be deleted/);
  });

  it('reject new items', async () => {
    const id = await issued();
    await expect(
      run(
        `INSERT INTO invoice_items (id, invoice_id, position, description, rate_input_paisa, rate_paisa, amount_paisa, created_at, updated_at)
         VALUES (?, ?, 2, 'Extra', 1, 1, 1, ?, ?)`,
        uid('li'),
        id,
        NOW,
        NOW,
      ),
    ).rejects.toThrow(IMMUTABLE);
  });

  it('allow the lifecycle fields to change along the state machine', async () => {
    const id = await issued();
    await run(`UPDATE invoices SET status = 'sent', sent_at = ? WHERE id = ?`, NOW, id);
    await run(`UPDATE invoices SET status = 'paid', paid_at = ?, paid_by = 'a@b.c' WHERE id = ?`, NOW, id);
    await run(
      `UPDATE invoices SET status = 'converted', tax_invoice_no = '1234', tax_invoice_date = '2025-11-01' WHERE id = ?`,
      id,
    );
    const row = await env.DB.prepare(`SELECT status, tax_invoice_no FROM invoices WHERE id = ?`).bind(id).first();
    expect(row).toEqual({ status: 'converted', tax_invoice_no: '1234' });
  });

  it.each([
    ['issued', 'draft'],
    ['issued', 'converted'],
    ['paid', 'cancelled'],
    ['cancelled', 'issued'],
  ])('reject the transition %s → %s', async (from, to) => {
    const id = await issued();
    if (from === 'paid') await run(`UPDATE invoices SET status = 'paid' WHERE id = ?`, id);
    if (from === 'cancelled') await run(`UPDATE invoices SET status = 'cancelled' WHERE id = ?`, id);
    await expect(run(`UPDATE invoices SET status = ? WHERE id = ?`, to, id)).rejects.toThrow(/transition/);
  });

  it('accept the PDF key and hash once', async () => {
    const id = await issued();
    await run(`UPDATE invoices SET pdf_key = 'invoices/2082-83/a.pdf', pdf_sha256 = 'abc' WHERE id = ?`, id);
    await expect(run(`UPDATE invoices SET pdf_key = 'invoices/2082-83/b.pdf' WHERE id = ?`, id)).rejects.toThrow(IMMUTABLE);
    await expect(run(`UPDATE invoices SET pdf_sha256 = 'def' WHERE id = ?`, id)).rejects.toThrow(IMMUTABLE);
  });

  it('classify every invoices column as frozen, write-once or mutable', async () => {
    const { results } = await env.DB.prepare(`PRAGMA table_info(invoices)`).all<{ name: string }>();
    const trigger = await env.DB.prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'invoices_frozen'`,
    ).first<{
      sql: string;
    }>();
    const guarded = new Set([...(trigger?.sql ?? '').matchAll(/NEW\.(\w+) IS NOT OLD\.\1/g)].map((m) => m[1]));
    const unclassified = results.map((c) => c.name).filter((c) => !guarded.has(c) && !MUTABLE.includes(c));
    const both = MUTABLE.filter((c) => guarded.has(c));
    expect({ unclassified, both }).toEqual({ unclassified: [], both: [] });
  });
});

describe('append-only and forward-only tables', () => {
  it('invoice counters only move forward', async () => {
    const fy = uid('fy');
    await run(`INSERT INTO invoice_counters (fy, next_seq) VALUES (?, 1)`, fy);
    await run(`UPDATE invoice_counters SET next_seq = 5 WHERE fy = ?`, fy);
    await expect(run(`UPDATE invoice_counters SET next_seq = 3 WHERE fy = ?`, fy)).rejects.toThrow(/forward/);
    await expect(run(`DELETE FROM invoice_counters WHERE fy = ?`, fy)).rejects.toThrow(/cannot be deleted/);
  });

  it('audit log rows cannot be changed or deleted', async () => {
    const id = uid('a');
    await run(
      `INSERT INTO audit_log (id, at, actor_email, entity_type, entity_id, action) VALUES (?, ?, 'a@b.c', 'client', 'x', 'create')`,
      id,
      NOW,
    );
    await expect(run(`UPDATE audit_log SET action = 'x' WHERE id = ?`, id)).rejects.toThrow(/append-only/);
    await expect(run(`DELETE FROM audit_log WHERE id = ?`, id)).rejects.toThrow(/append-only/);
  });

  it('settings has exactly one row', async () => {
    await expect(
      run(`INSERT INTO settings (id, company_name, created_at, updated_at) VALUES (2, 'Other', ?, ?)`, NOW, NOW),
    ).rejects.toThrow(/CHECK/);
  });
});
