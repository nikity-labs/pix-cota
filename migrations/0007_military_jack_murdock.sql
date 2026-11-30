CREATE TABLE `redemptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`units` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`pix_payer_account` text NOT NULL,
	`contract` text NOT NULL,
	`holder` text NOT NULL,
	`operation` text NOT NULL,
	`signed` integer DEFAULT false NOT NULL,
	`tx_hash` text,
	`paid_at` integer,
	`failed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `redemptions_userId_idx` ON `redemptions` (`user_id`);--> statement-breakpoint
ALTER TABLE `orders` ADD `pix_payer_account` text;