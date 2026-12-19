-- Trailer attach / unattach: who pulled which trailer, when, and where it was dropped.
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS attached_truck_id uuid REFERENCES equipment(id);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS attached_at timestamptz;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS dropped_at timestamptz;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS drop_location text;
CREATE INDEX IF NOT EXISTS equipment_attached_truck_idx ON equipment (attached_truck_id) WHERE attached_truck_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS trailer_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trailer_id uuid NOT NULL REFERENCES equipment(id),
  action text NOT NULL CHECK (action IN ('attached','unattached')),
  truck_id uuid REFERENCES equipment(id),
  driver_id uuid REFERENCES drivers(id),
  at timestamptz NOT NULL DEFAULT now(),
  location text,
  yard_spot text,
  load_status text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','checkout','checkin','status')),
  note text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trailer_moves_trailer_idx ON trailer_moves (trailer_id, at DESC);
CREATE INDEX IF NOT EXISTS trailer_moves_truck_idx ON trailer_moves (truck_id, at DESC);

-- Trailers hooked to a checked-out truck right now count as attached since the check-out.
UPDATE equipment e SET attached_truck_id = ot.equipment_id, attached_at = ot.out_at
  FROM open_trips ot WHERE ot.trailer_id = e.id AND e.attached_truck_id IS NULL;
INSERT INTO trailer_moves (trailer_id, action, truck_id, driver_id, at, source, note)
  SELECT ot.trailer_id, 'attached', ot.equipment_id, ot.driver_id, ot.out_at, 'checkout', 'Hooked at check-out'
  FROM open_trips ot WHERE ot.trailer_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM trailer_moves m WHERE m.trailer_id = ot.trailer_id);
