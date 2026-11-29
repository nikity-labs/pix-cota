CREATE TABLE `wallets` (
	`user_id` text PRIMARY KEY NOT NULL,
	`address` text NOT NULL,
	`demo_key` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
