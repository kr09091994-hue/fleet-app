-- Motive (KeepTruckin) telematics: link units and accept Motive odometer readings.
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS motive_vehicle_id text;
CREATE UNIQUE INDEX IF NOT EXISTS equipment_motive_uq ON equipment (motive_vehicle_id) WHERE motive_vehicle_id IS NOT NULL;
ALTER TABLE odometer_readings DROP CONSTRAINT IF EXISTS odometer_readings_source_check;
ALTER TABLE odometer_readings ADD CONSTRAINT odometer_readings_source_check
  CHECK (source IN ('samsara','motive','checkin','manual','invoice','inspection','work_order','import'));
