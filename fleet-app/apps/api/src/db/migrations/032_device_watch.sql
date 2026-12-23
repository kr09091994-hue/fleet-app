-- ELD / gateway disconnect watch (Samsara + Motive): when a truck's device stops reporting we raise an alert and tell the Telegram group.
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS last_speed_mph int,
  ADD COLUMN IF NOT EXISTS device_offline_since timestamptz,
  ADD COLUMN IF NOT EXISTS device_offline_event_id uuid;
