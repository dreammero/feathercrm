CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`at` text NOT NULL,
	`actor_email` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`details_json` text
);
--> statement-breakpoint
CREATE INDEX `audit_entity` ON `audit_log` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_at` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE `clients` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`pan_vat` text,
	`billing_email` text,
	`phone` text,
	`website` text,
	`notes` text,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `clients_name` ON `clients` (`name`);--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`phone` text,
	`role` text,
	`is_billing` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `contacts_client` ON `contacts` (`client_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `contacts_one_billing` ON `contacts` (`client_id`) WHERE "contacts"."is_billing" = 1;--> statement-breakpoint
CREATE TABLE `invoice_counters` (
	`fy` text PRIMARY KEY NOT NULL,
	`next_seq` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invoice_items` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`position` integer NOT NULL,
	`description` text NOT NULL,
	`period_from` text,
	`period_to` text,
	`reference` text,
	`taxable` integer DEFAULT true NOT NULL,
	`rate_input_paisa` integer NOT NULL,
	`qty_milli` integer DEFAULT 1000 NOT NULL,
	`rate_paisa` integer NOT NULL,
	`amount_paisa` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `invoice_items_invoice` ON `invoice_items` (`invoice_id`,`position`);--> statement-breakpoint
CREATE TABLE `invoice_sends` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`to_email` text NOT NULL,
	`cc` text,
	`subject` text NOT NULL,
	`body_text` text NOT NULL,
	`pdf_key` text NOT NULL,
	`pdf_sha256` text NOT NULL,
	`provider` text NOT NULL,
	`provider_message_id` text,
	`sent_by` text NOT NULL,
	`sent_at` text NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `invoice_sends_invoice` ON `invoice_sends` (`invoice_id`);--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`project_id` text,
	`schedule_id` text,
	`period_start` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`vat_mode` text DEFAULT 'exclusive' NOT NULL,
	`vat_bps` integer NOT NULL,
	`vat_not_applicable` integer DEFAULT false NOT NULL,
	`discount_input_paisa` integer DEFAULT 0 NOT NULL,
	`subtotal_paisa` integer DEFAULT 0 NOT NULL,
	`discount_paisa` integer DEFAULT 0 NOT NULL,
	`taxable_paisa` integer DEFAULT 0 NOT NULL,
	`vat_paisa` integer DEFAULT 0 NOT NULL,
	`total_paisa` integer DEFAULT 0 NOT NULL,
	`amount_in_words` text DEFAULT '' NOT NULL,
	`note_text` text NOT NULL,
	`internal_notes` text,
	`due_date` text,
	`fy` text,
	`seq` integer,
	`number` text,
	`invoice_date` text,
	`seller_snapshot_json` text,
	`client_snapshot_json` text,
	`pdf_key` text,
	`pdf_sha256` text,
	`issued_at` text,
	`issued_by` text,
	`sent_at` text,
	`paid_at` text,
	`paid_by` text,
	`tax_invoice_no` text,
	`tax_invoice_date` text,
	`cancelled_at` text,
	`cancelled_by` text,
	`cancel_reason` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`schedule_id`) REFERENCES `recurring_schedules`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invoices_status_check" CHECK("invoices"."status" IN ('draft','issued','sent','paid','converted','cancelled')),
	CONSTRAINT "invoices_vat_mode_check" CHECK("invoices"."vat_mode" IN ('exclusive','inclusive'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_number_unique` ON `invoices` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_fy_seq` ON `invoices` (`fy`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_schedule_period` ON `invoices` (`schedule_id`,`period_start`);--> statement-breakpoint
CREATE INDEX `invoices_status` ON `invoices` (`status`);--> statement-breakpoint
CREATE INDEX `invoices_client` ON `invoices` (`client_id`);--> statement-breakpoint
CREATE INDEX `invoices_project` ON `invoices` (`project_id`);--> statement-breakpoint
CREATE TABLE `project_files` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`r2_key` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`uploaded_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_files_r2_key_unique` ON `project_files` (`r2_key`);--> statement-breakpoint
CREATE INDEX `project_files_project` ON `project_files` (`project_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'lead' NOT NULL,
	`start_date` text,
	`end_date` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "projects_status" CHECK("projects"."status" IN ('lead','active','paused','done'))
);
--> statement-breakpoint
CREATE INDEX `projects_client_status` ON `projects` (`client_id`,`status`);--> statement-breakpoint
CREATE TABLE `recurring_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`project_id` text,
	`name` text NOT NULL,
	`frequency` text NOT NULL,
	`anchor_date` text NOT NULL,
	`next_period_start` text NOT NULL,
	`lead_days` integer DEFAULT 15 NOT NULL,
	`vat_mode` text DEFAULT 'exclusive' NOT NULL,
	`items_json` text NOT NULL,
	`discount_input_paisa` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`last_run_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`company_name` text NOT NULL,
	`registration_no` text DEFAULT '' NOT NULL,
	`pan_vat` text,
	`address_line` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`phone` text,
	`website` text,
	`logo_key` text,
	`brand_color` text DEFAULT '#B57EDC' NOT NULL,
	`bank_name` text DEFAULT '' NOT NULL,
	`bank_branch` text DEFAULT '' NOT NULL,
	`bank_account_holder` text DEFAULT '' NOT NULL,
	`bank_account_number` text DEFAULT '' NOT NULL,
	`number_format` text DEFAULT 'PI-{FY}-{SEQ:4}' NOT NULL,
	`default_note` text DEFAULT 'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.' NOT NULL,
	`email_subject_template` text DEFAULT 'Proforma Invoice {number} from {company_name}' NOT NULL,
	`email_body_template` text DEFAULT 'Dear {client_name},

Please find attached proforma invoice {number} for NPR {total}.

This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.

Regards,
{company_name}' NOT NULL,
	`mail_from_email` text DEFAULT '' NOT NULL,
	`mail_from_name` text DEFAULT '' NOT NULL,
	`reply_to` text,
	`approver_email` text DEFAULT '' NOT NULL,
	`default_vat_bps` integer DEFAULT 1300 NOT NULL,
	`default_due_days` integer,
	`default_lead_days` integer DEFAULT 15 NOT NULL,
	`show_bs_date` integer DEFAULT false NOT NULL,
	`indian_grouping` integer DEFAULT true NOT NULL,
	`updated_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "settings_single_row" CHECK("settings"."id" = 1)
);
