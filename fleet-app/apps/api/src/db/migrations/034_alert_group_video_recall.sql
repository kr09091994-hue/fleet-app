-- An alerts group can also be linked to the main bot (send "/alerts CODE" in the group) until a separate alerts bot is set up.
ALTER TABLE telegram_alert_chats ADD COLUMN IF NOT EXISTS via_main boolean NOT NULL DEFAULT false;
-- Motive "video recall": when Motive doesn't upload the event clip by itself, the app asks the dashcam for it.
ALTER TABLE samsara_events ADD COLUMN IF NOT EXISTS video_recall_id text, ADD COLUMN IF NOT EXISTS video_recall_at timestamptz;
