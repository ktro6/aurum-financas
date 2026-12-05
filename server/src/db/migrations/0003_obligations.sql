CREATE TABLE `obligation_allocations` (
	`payment_id` text NOT NULL,
	`installment_number` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `obligation_payments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_obligation_allocation` ON `obligation_allocations` (`payment_id`,`installment_number`);--> statement-breakpoint
CREATE TABLE `obligation_installments` (
	`obligation_id` text NOT NULL,
	`number` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`due_date` text NOT NULL,
	`competence_month` text NOT NULL,
	`historical_paid` integer NOT NULL,
	FOREIGN KEY (`obligation_id`) REFERENCES `obligations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_obligation_installment` ON `obligation_installments` (`obligation_id`,`number`);--> statement-breakpoint
CREATE TABLE `obligation_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`obligation_id` text NOT NULL,
	`request_key` text NOT NULL,
	`request_payload` text NOT NULL,
	`paid_date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`transaction_id` text NOT NULL,
	`origin` text NOT NULL,
	`reversed_at` text,
	FOREIGN KEY (`obligation_id`) REFERENCES `obligations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_obligation_payment_request` ON `obligation_payments` (`obligation_id`,`request_key`);--> statement-breakpoint
CREATE TABLE `obligations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`description` text NOT NULL,
	`creditor` text NOT NULL,
	`source` text NOT NULL,
	`purchase_date` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_obligations_user` ON `obligations` (`user_id`);