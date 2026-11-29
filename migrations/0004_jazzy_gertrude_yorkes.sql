ALTER TABLE `orders` ADD `share_price_cents` integer DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `pix_paid_at` integer;