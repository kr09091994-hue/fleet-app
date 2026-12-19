-- Truck sitting in the yard: is it ready to use (go out with the next driver) or not?
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS yard_ready boolean;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS yard_note text;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS yard_ready_at timestamptz;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS yard_ready_by uuid REFERENCES users(id);
