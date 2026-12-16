CREATE TABLE `mcp_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`token_id` text,
	`oauth_client_id` text,
	`actor_label` text NOT NULL,
	`transport` text NOT NULL,
	`method` text NOT NULL,
	`tool_name` text,
	`status` text NOT NULL,
	`summary` text,
	`ip_address` text,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_mcp_audit_created` ON `mcp_audit_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_mcp_audit_user` ON `mcp_audit_logs` (`user_id`);--> statement-breakpoint
CREATE TABLE `mcp_oauth_clients` (
	`client_id` text PRIMARY KEY NOT NULL,
	`client_secret_hash` text,
	`client_name` text NOT NULL,
	`redirect_uris` text NOT NULL,
	`grant_types` text NOT NULL,
	`token_endpoint_auth_method` text DEFAULT 'none' NOT NULL,
	`scope` text NOT NULL,
	`created_by_ip` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mcp_oauth_codes` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text NOT NULL,
	`code_challenge_method` text DEFAULT 'S256' NOT NULL,
	`scopes` text NOT NULL,
	`resource` text,
	`expires_at` text NOT NULL,
	`used_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `mcp_oauth_clients`(`client_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_mcp_oauth_codes_expires` ON `mcp_oauth_codes` (`expires_at`);--> statement-breakpoint
CREATE TABLE `mcp_oauth_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token_hash` text NOT NULL,
	`refresh_token_hash` text,
	`scopes` text NOT NULL,
	`resource` text,
	`access_expires_at` text NOT NULL,
	`refresh_expires_at` text,
	`last_used_at` text,
	`last_used_ip` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `mcp_oauth_clients`(`client_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_oauth_tokens_access_token_hash_unique` ON `mcp_oauth_tokens` (`access_token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_oauth_tokens_refresh_token_hash_unique` ON `mcp_oauth_tokens` (`refresh_token_hash`);--> statement-breakpoint
CREATE INDEX `idx_mcp_oauth_tokens_user` ON `mcp_oauth_tokens` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_mcp_oauth_tokens_client` ON `mcp_oauth_tokens` (`client_id`);--> statement-breakpoint
CREATE TABLE `mcp_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`token_prefix` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes` text NOT NULL,
	`expires_at` text,
	`last_used_at` text,
	`last_used_ip` text,
	`last_used_agent` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_tokens_token_hash_unique` ON `mcp_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_mcp_tokens_user` ON `mcp_tokens` (`user_id`);