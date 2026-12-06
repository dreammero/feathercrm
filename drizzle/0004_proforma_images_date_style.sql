ALTER TABLE `settings` ADD `signature_key` text;--> statement-breakpoint
ALTER TABLE `settings` ADD `stamp_key` text;--> statement-breakpoint
ALTER TABLE `settings` ADD `payment_qr_key` text;--> statement-breakpoint
ALTER TABLE `settings` ADD `date_style` text DEFAULT 'ad' NOT NULL;--> statement-breakpoint
-- Keep what the old switch printed: AD with BS in brackets.
UPDATE `settings` SET `date_style` = 'both' WHERE `show_bs_date` = 1;
