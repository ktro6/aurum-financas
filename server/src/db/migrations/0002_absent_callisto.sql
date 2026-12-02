CREATE TABLE `recurring_skips` (
	`id` text PRIMARY KEY NOT NULL,
	`recurring_rule_id` text NOT NULL,
	`recurrence_period` text NOT NULL,
	`competence_month` text NOT NULL,
	`skipped_at` text NOT NULL,
	FOREIGN KEY (`recurring_rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recurring_skip_rule_period` ON `recurring_skips` (`recurring_rule_id`,`recurrence_period`);--> statement-breakpoint
CREATE INDEX `idx_recurring_skip_month` ON `recurring_skips` (`competence_month`);--> statement-breakpoint
ALTER TABLE `accounts` ADD `include_in_free_balance` integer DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE `accounts` SET `include_in_free_balance` = 0 WHERE `type` IN ('savings', 'investment');