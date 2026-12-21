-- Second Telegram bot just for check-in / check-out photos. Chats link to it separately from the oil-change bot.
CREATE TABLE IF NOT EXISTS telegram_checkin_chats (
  chat_id bigint PRIMARY KEY,
  name text,
  linked_at timestamptz NOT NULL DEFAULT now(),
  active boolean NOT NULL DEFAULT true
);
