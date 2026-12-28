-- One card per driver in the Telegram docs group: the message the bot keeps editing (and replaces when it has to post a new one).
CREATE TABLE IF NOT EXISTS tg_doc_cards (
  chat_id bigint NOT NULL,
  driver_id uuid NOT NULL REFERENCES drivers(id),
  message_id bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  refreshed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (chat_id, driver_id)
);
-- the cards the bot already posted (newest per driver)
INSERT INTO tg_doc_cards (chat_id, driver_id, message_id, updated_at)
SELECT DISTINCT ON (chat_id, driver_id) chat_id, driver_id, reply_message_id, updated_at
FROM tg_doc_inbox WHERE status = 'done' AND driver_id IS NOT NULL AND reply_message_id IS NOT NULL
ORDER BY chat_id, driver_id, updated_at DESC
ON CONFLICT DO NOTHING;
