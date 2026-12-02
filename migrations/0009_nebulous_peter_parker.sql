CREATE TABLE `evaluator_rate_limits` (
	`id` text PRIMARY KEY NOT NULL,
	`window_start_ms` integer NOT NULL,
	`request_count` integer NOT NULL
);
