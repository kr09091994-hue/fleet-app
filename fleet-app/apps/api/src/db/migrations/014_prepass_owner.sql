-- Who the truck's PrePass belongs to: the company's (from our PrePass list), the driver's own, or the truck has none.
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS prepass_owner text;
ALTER TABLE equipment DROP CONSTRAINT IF EXISTS equipment_prepass_owner_check;
ALTER TABLE equipment ADD CONSTRAINT equipment_prepass_owner_check CHECK (prepass_owner IS NULL OR prepass_owner IN ('company','driver','none'));
UPDATE equipment SET prepass_owner = 'driver' WHERE prepass_owner IS NULL AND prepass_id ILIKE '%own%';
UPDATE equipment e SET prepass_owner = 'company' WHERE prepass_owner IS NULL AND EXISTS (SELECT 1 FROM prepass_devices p WHERE p.serial = e.prepass_id);
