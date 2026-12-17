-- "Parked / home time": the unit is still in the active fleet but not available (driver on vacation, waiting for a driver, etc.).
ALTER TABLE equipment DROP CONSTRAINT IF EXISTS equipment_status_check;
ALTER TABLE equipment ADD CONSTRAINT equipment_status_check CHECK (status IN ('active','in_shop','oos','parked','inactive','sold'));
ALTER TABLE equipment
  ADD COLUMN IF NOT EXISTS parked_until date,
  ADD COLUMN IF NOT EXISTS parked_where text,
  ADD COLUMN IF NOT EXISTS parked_reason text;
