-- Keep a permanent record of which PrePass / Samsara gateway was on the truck at every check-in / check-out,
-- and of which truck each PrePass was on, from date to date (also after a driver leaves the company).
ALTER TABLE check_events ADD COLUMN IF NOT EXISTS prepass_serial text;
ALTER TABLE check_events ADD COLUMN IF NOT EXISTS samsara_gateway_serial text;
CREATE INDEX IF NOT EXISTS check_events_prepass_idx ON check_events (prepass_serial) WHERE prepass_serial IS NOT NULL;

CREATE TABLE IF NOT EXISTS prepass_unit_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  serial text NOT NULL,
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  from_at timestamptz NOT NULL DEFAULT now(),
  to_at timestamptz,
  note text
);
CREATE INDEX IF NOT EXISTS prepass_unit_history_serial_idx ON prepass_unit_history (serial, from_at DESC);
CREATE INDEX IF NOT EXISTS prepass_unit_history_eq_idx ON prepass_unit_history (equipment_id) WHERE to_at IS NULL;

-- PrePass numbers are compared without spaces / dashes, upper case. Text like "own" is not a number.
CREATE OR REPLACE FUNCTION prepass_norm(v text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN coalesce(v, '') ~ '[0-9]' THEN regexp_replace(upper(v), '[^A-Z0-9]', '', 'g') END
$$;

-- Every new check-in / check-out remembers the devices that were on the truck at that moment.
CREATE OR REPLACE FUNCTION check_event_devices() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.prepass_serial IS NULL OR NEW.samsara_gateway_serial IS NULL THEN
    SELECT coalesce(NEW.prepass_serial, prepass_norm(e.prepass_id)), coalesce(NEW.samsara_gateway_serial, nullif(trim(e.samsara_gateway_serial), ''))
      INTO NEW.prepass_serial, NEW.samsara_gateway_serial FROM equipment e WHERE e.id = NEW.equipment_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_check_event_devices ON check_events;
CREATE TRIGGER trg_check_event_devices BEFORE INSERT ON check_events FOR EACH ROW EXECUTE FUNCTION check_event_devices();

-- Every time a truck's PrePass number changes, close the old period and start a new one.
CREATE OR REPLACE FUNCTION equipment_prepass_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND prepass_norm(NEW.prepass_id) IS NOT DISTINCT FROM prepass_norm(OLD.prepass_id) THEN RETURN NEW; END IF;
  UPDATE prepass_unit_history SET to_at = now() WHERE equipment_id = NEW.id AND to_at IS NULL;
  IF prepass_norm(NEW.prepass_id) IS NOT NULL THEN
    INSERT INTO prepass_unit_history (serial, equipment_id) VALUES (prepass_norm(NEW.prepass_id), NEW.id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_equipment_prepass_history ON equipment;
CREATE TRIGGER trg_equipment_prepass_history AFTER INSERT OR UPDATE OF prepass_id ON equipment FOR EACH ROW EXECUTE FUNCTION equipment_prepass_history();

-- Start the history with what is on the trucks today.
UPDATE check_events c SET prepass_serial = prepass_norm(e.prepass_id), samsara_gateway_serial = nullif(trim(e.samsara_gateway_serial), '')
  FROM equipment e WHERE e.id = c.equipment_id AND c.prepass_serial IS NULL AND c.samsara_gateway_serial IS NULL;
INSERT INTO prepass_unit_history (serial, equipment_id, from_at, note)
  SELECT prepass_norm(e.prepass_id), e.id, coalesce((SELECT min(c.occurred_at) FROM check_events c WHERE c.equipment_id = e.id), e.created_at), 'On the truck when the history started'
  FROM equipment e
  WHERE e.deleted_at IS NULL AND prepass_norm(e.prepass_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM prepass_unit_history h WHERE h.equipment_id = e.id AND h.to_at IS NULL);
