-- Storage moved from R2 to self-hosted S3 (Garage): neutral column name.
ALTER TABLE `project_files` RENAME COLUMN `r2_key` TO `object_key`;
--> statement-breakpoint
DROP INDEX `project_files_r2_key_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `project_files_object_key_unique` ON `project_files` (`object_key`);
