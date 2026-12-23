-- Third Telegram bot: Samsara / Motive alerts (violations, device disconnects) go to their own group, not to the PM service group.
CREATE TABLE IF NOT EXISTS telegram_alert_chats (
  chat_id bigint PRIMARY KEY,
  name text,
  linked_at timestamptz NOT NULL DEFAULT now(),
  active boolean NOT NULL DEFAULT true
);
-- Violation messages wait (up to 15 min) for the dashcam video, then go out with it.
ALTER TABLE samsara_events ADD COLUMN IF NOT EXISTS tg_state text, ADD COLUMN IF NOT EXISTS tg_text text, ADD COLUMN IF NOT EXISTS tg_queued_at timestamptz;
CREATE INDEX IF NOT EXISTS samsara_events_tg_pending_idx ON samsara_events (tg_queued_at) WHERE tg_state = 'pending';
