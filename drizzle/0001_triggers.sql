-- Custom migration: integrity triggers and the single settings row.
-- Keep BEGIN/END uppercase (remote D1 rejects lowercase in triggers).
-- Every invoices column is listed exactly once below: frozen (NEW.x IS NOT OLD.x),
-- write-once (pdf_key, pdf_sha256) or in the MUTABLE comment. test/triggers.test.ts checks this.
-- MUTABLE after issue: status, internal_notes, sent_at, paid_at, paid_by, tax_invoice_no, tax_invoice_date, cancelled_at, cancelled_by, cancel_reason, updated_at

CREATE TRIGGER invoices_frozen BEFORE UPDATE ON invoices
WHEN OLD.status <> 'draft' AND (
  NEW.id IS NOT OLD.id OR NEW.client_id IS NOT OLD.client_id OR NEW.project_id IS NOT OLD.project_id
  OR NEW.schedule_id IS NOT OLD.schedule_id OR NEW.period_start IS NOT OLD.period_start
  OR NEW.vat_mode IS NOT OLD.vat_mode OR NEW.vat_bps IS NOT OLD.vat_bps OR NEW.vat_not_applicable IS NOT OLD.vat_not_applicable
  OR NEW.discount_input_paisa IS NOT OLD.discount_input_paisa OR NEW.subtotal_paisa IS NOT OLD.subtotal_paisa
  OR NEW.discount_paisa IS NOT OLD.discount_paisa OR NEW.taxable_paisa IS NOT OLD.taxable_paisa
  OR NEW.vat_paisa IS NOT OLD.vat_paisa OR NEW.total_paisa IS NOT OLD.total_paisa
  OR NEW.amount_in_words IS NOT OLD.amount_in_words OR NEW.note_text IS NOT OLD.note_text
  OR NEW.due_date IS NOT OLD.due_date OR NEW.fy IS NOT OLD.fy OR NEW.seq IS NOT OLD.seq
  OR NEW.number IS NOT OLD.number OR NEW.invoice_date IS NOT OLD.invoice_date
  OR NEW.seller_snapshot_json IS NOT OLD.seller_snapshot_json OR NEW.client_snapshot_json IS NOT OLD.client_snapshot_json
  OR NEW.issued_at IS NOT OLD.issued_at OR NEW.issued_by IS NOT OLD.issued_by
  OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.pdf_key IS NOT NULL AND NEW.pdf_key IS NOT OLD.pdf_key)
  OR (OLD.pdf_sha256 IS NOT NULL AND NEW.pdf_sha256 IS NOT OLD.pdf_sha256)
)
BEGIN
  SELECT RAISE(ABORT, 'issued proforma is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER invoices_transition BEFORE UPDATE OF status ON invoices
WHEN NEW.status <> OLD.status AND (OLD.status || '>' || NEW.status) NOT IN (
  'draft>issued', 'issued>sent', 'issued>paid', 'sent>paid', 'paid>converted', 'issued>cancelled', 'sent>cancelled'
)
BEGIN
  SELECT RAISE(ABORT, 'invalid proforma status transition');
END;
--> statement-breakpoint
CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices
WHEN OLD.status <> 'draft'
BEGIN
  SELECT RAISE(ABORT, 'issued proforma cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_items_frozen_insert BEFORE INSERT ON invoice_items
WHEN (SELECT status FROM invoices WHERE id = NEW.invoice_id) <> 'draft'
BEGIN
  SELECT RAISE(ABORT, 'issued proforma is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_items_frozen_update BEFORE UPDATE ON invoice_items
WHEN (SELECT status FROM invoices WHERE id = OLD.invoice_id) <> 'draft'
  OR (SELECT status FROM invoices WHERE id = NEW.invoice_id) <> 'draft'
BEGIN
  SELECT RAISE(ABORT, 'issued proforma is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_items_frozen_delete BEFORE DELETE ON invoice_items
WHEN (SELECT status FROM invoices WHERE id = OLD.invoice_id) <> 'draft'
BEGIN
  SELECT RAISE(ABORT, 'issued proforma is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_counters_forward_only BEFORE UPDATE ON invoice_counters
WHEN NEW.next_seq <= OLD.next_seq OR NEW.fy IS NOT OLD.fy
BEGIN
  SELECT RAISE(ABORT, 'invoice counter can only move forward');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_counters_no_delete BEFORE DELETE ON invoice_counters
BEGIN
  SELECT RAISE(ABORT, 'invoice counters cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_sends_no_update BEFORE UPDATE ON invoice_sends
BEGIN
  SELECT RAISE(ABORT, 'send log is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_sends_no_delete BEFORE DELETE ON invoice_sends
BEGIN
  SELECT RAISE(ABORT, 'send log is append-only');
END;
--> statement-breakpoint
INSERT INTO settings (id, company_name, registration_no, address_line, email, created_at, updated_at)
VALUES (1, 'Dream Mero Pvt. Ltd.', '271937/078/079', '33700 • Pokhara - 28 • Kaski • Nepal • E-mail: info@merodream.com',
        'info@merodream.com', '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z');
