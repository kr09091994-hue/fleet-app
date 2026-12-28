-- The license photo stays in the group (with the card under it) until both the MVR and PSP are done; then the bot removes it.
ALTER TABLE tg_doc_cards ADD COLUMN IF NOT EXISTS license_message_id bigint;
