-- Which company a unit belongs to, its PrePass/transponder, and its ELD / camera device.
ALTER TABLE equipment
  ADD COLUMN IF NOT EXISTS company text,
  ADD COLUMN IF NOT EXISTS prepass_id text,
  ADD COLUMN IF NOT EXISTS eld_provider text,
  ADD COLUMN IF NOT EXISTS eld_serial text,
  ADD COLUMN IF NOT EXISTS samsara_gateway_serial text,
  ADD COLUMN IF NOT EXISTS samsara_gateway_model text;
CREATE INDEX IF NOT EXISTS equipment_eld_serial_idx ON equipment (upper(eld_serial));
CREATE INDEX IF NOT EXISTS equipment_gw_serial_idx ON equipment (upper(samsara_gateway_serial));

-- Who owns / runs the unit with company drivers: 'company' (our truck) or 'investor' (investor's truck, company driver).
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS unit_category text;
