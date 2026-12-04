ALTER TABLE `wallets` ADD `passkey_id` text REFERENCES passkey(id) ON DELETE RESTRICT;
