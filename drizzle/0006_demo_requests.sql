CREATE TABLE `demo_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`company` text,
	`message` text,
	`ip_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`contacted_at` text,
	`contacted_by` text
);
--> statement-breakpoint
CREATE INDEX `demo_requests_created` ON `demo_requests` (`created_at`);--> statement-breakpoint
CREATE INDEX `demo_requests_ip` ON `demo_requests` (`ip_hash`,`created_at`);