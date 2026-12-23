-- Motive ELD device (serial / model) on each truck, the same way we keep the Samsara gateway.
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS motive_eld_serial text, ADD COLUMN IF NOT EXISTS motive_eld_model text, ADD COLUMN IF NOT EXISTS motive_eld_id text;
CREATE INDEX IF NOT EXISTS equipment_motive_eld_idx ON equipment (upper(motive_eld_serial));

-- Check-ins / check-outs also remember the Motive ELD that was on the truck.
CREATE OR REPLACE FUNCTION check_event_devices() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.prepass_serial IS NULL OR NEW.samsara_gateway_serial IS NULL THEN
    SELECT coalesce(NEW.prepass_serial, prepass_norm(e.prepass_id)),
           coalesce(NEW.samsara_gateway_serial, nullif(trim(e.samsara_gateway_serial), ''), nullif(trim(e.motive_eld_serial), ''))
      INTO NEW.prepass_serial, NEW.samsara_gateway_serial FROM equipment e WHERE e.id = NEW.equipment_id;
  END IF;
  RETURN NEW;
END $$;
