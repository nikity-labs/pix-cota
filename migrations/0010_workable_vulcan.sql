CREATE TABLE `pqc_seals` (
	`resource_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`algorithm` text NOT NULL,
	`payload` text NOT NULL,
	`public_key` text NOT NULL,
	`public_key_fingerprint` text NOT NULL,
	`signature` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pqc_seals_kind_idx` ON `pqc_seals` (`kind`);--> statement-breakpoint
CREATE TABLE `pqc_signers` (
	`id` text PRIMARY KEY NOT NULL,
	`encrypted_seed` text NOT NULL,
	`public_key` text NOT NULL,
	`public_key_fingerprint` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pqc_signers_public_key_fingerprint_unique` ON `pqc_signers` (`public_key_fingerprint`);--> statement-breakpoint
CREATE TRIGGER `pqc_seals_immutable_update`
BEFORE UPDATE ON `pqc_seals`
BEGIN
	SELECT RAISE(ABORT, 'PQC seals are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `pqc_seals_immutable_delete`
BEFORE DELETE ON `pqc_seals`
BEGIN
	SELECT RAISE(ABORT, 'PQC seals are immutable');
END;
