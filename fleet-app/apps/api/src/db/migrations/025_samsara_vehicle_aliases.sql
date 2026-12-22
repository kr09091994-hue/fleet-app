-- Old Samsara vehicle IDs that belong to a unit whose Samsara device was replaced: the sync skips them, so the unit is not flipped back to the old device.
CREATE TABLE IF NOT EXISTS samsara_vehicle_aliases (
  samsara_vehicle_id text PRIMARY KEY,
  equipment_id uuid NOT NULL REFERENCES equipment(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
