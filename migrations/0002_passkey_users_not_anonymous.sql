-- Accounts that registered a passkey before registration started clearing the flag (src/worker/auth.ts).
UPDATE `user` SET `is_anonymous` = 0, `name` = 'Cliente' WHERE `id` IN (SELECT `user_id` FROM `passkey`);
