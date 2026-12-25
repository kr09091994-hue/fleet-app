-- Our things an owner-operator has (Samsara, PrePass, ELD, license plate, file folder, other device):
-- given at a check-in/out, taken back at a later one. Open rows (returned_at IS NULL) = he still has it.
CREATE TABLE IF NOT EXISTS oo_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  item text NOT NULL,
  label text,
  number text,
  given_at timestamptz NOT NULL DEFAULT now(),
  given_by uuid,
  given_check_id uuid,
  returned_at timestamptz,
  returned_by uuid,
  returned_check_id uuid
);
CREATE INDEX IF NOT EXISTS oo_devices_open_idx ON oo_devices (equipment_id) WHERE returned_at IS NULL;
