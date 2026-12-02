ALTER TABLE `categories` ADD `auvp_bucket` text;--> statement-breakpoint
UPDATE `categories` SET `auvp_bucket` = 'fixed_costs' WHERE `is_system` = 1 AND `parent_id` IS NULL AND `type` = 'expense' AND `name` IN ('Alimentação', 'Moradia', 'Transporte', 'Saúde', 'Financeiro') AND `auvp_bucket` IS NULL;--> statement-breakpoint
UPDATE `categories` SET `auvp_bucket` = 'pleasures' WHERE `is_system` = 1 AND `type` = 'expense' AND `name` IN ('Lazer', 'Restaurantes') AND `auvp_bucket` IS NULL;--> statement-breakpoint
UPDATE `categories` SET `auvp_bucket` = 'comfort' WHERE `is_system` = 1 AND `type` = 'expense' AND `name` IN ('Assinaturas', 'Compras', 'Delivery') AND `auvp_bucket` IS NULL;--> statement-breakpoint
UPDATE `categories` SET `auvp_bucket` = 'knowledge' WHERE `is_system` = 1 AND `parent_id` IS NULL AND `type` = 'expense' AND `name` = 'Educação' AND `auvp_bucket` IS NULL;--> statement-breakpoint
UPDATE `categories` SET `auvp_bucket` = 'goals' WHERE `is_system` = 1 AND `type` = 'expense' AND `name` = 'Viagens' AND `auvp_bucket` IS NULL;
