CREATE TABLE `custody_payouts` (
	`redemption_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`destination_account` text NOT NULL,
	`custody_account` text NOT NULL,
	`end_to_end_id` text NOT NULL,
	`tx_hash` text NOT NULL,
	`event_block` integer NOT NULL,
	`verified_price_cents` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`redemption_id`) REFERENCES `redemptions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `custody_payouts_end_to_end_id_unique` ON `custody_payouts` (`end_to_end_id`);--> statement-breakpoint
CREATE INDEX `custody_payouts_userId_idx` ON `custody_payouts` (`user_id`);--> statement-breakpoint
CREATE TABLE `redemption_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`redemption_id` text NOT NULL,
	`step` text NOT NULL,
	`status` text NOT NULL,
	`detail` text NOT NULL,
	`tx_hash` text,
	`event_block` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`redemption_id`) REFERENCES `redemptions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `redemption_audit_logs_redemptionId_idx` ON `redemption_audit_logs` (`redemption_id`);