-- Trailer yard tracking: parking spot and loaded / empty.
ALTER TABLE equipment
  ADD COLUMN IF NOT EXISTS yard_spot text,
  ADD COLUMN IF NOT EXISTS load_status text CHECK (load_status IN ('loaded','empty'));
