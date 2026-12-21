-- Check-in / check-out photos: each photo says what it shows (Front, Engine, Tire...), and we remember when the set went to Telegram.
ALTER TABLE files ADD COLUMN IF NOT EXISTS caption text;
ALTER TABLE check_events ADD COLUMN IF NOT EXISTS telegram_sent_at timestamptz;
