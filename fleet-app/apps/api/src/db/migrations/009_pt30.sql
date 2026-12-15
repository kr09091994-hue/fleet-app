-- PT30 ELD device (Pacific Track PT30-U) serial, kept separate from the Samsara / Motive device.
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS pt30_serial text;
