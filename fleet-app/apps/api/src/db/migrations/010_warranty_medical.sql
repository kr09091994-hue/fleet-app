-- Warranty claim tracking on work orders.
ALTER TABLE work_orders
  ADD COLUMN IF NOT EXISTS warranty_type text CHECK (warranty_type IN ('oem','extended','parts','shop_workmanship','other')),
  ADD COLUMN IF NOT EXISTS warranty_provider text,
  ADD COLUMN IF NOT EXISTS warranty_claim_number text,
  ADD COLUMN IF NOT EXISTS warranty_status text CHECK (warranty_status IN ('not_filed','filed','in_review','approved','denied','paid')),
  ADD COLUMN IF NOT EXISTS warranty_filed_at date,
  ADD COLUMN IF NOT EXISTS warranty_claimed_cents int,
  ADD COLUMN IF NOT EXISTS warranty_recovered_cents int,
  ADD COLUMN IF NOT EXISTS warranty_contact text,
  ADD COLUMN IF NOT EXISTS warranty_notes text;

-- Per-part warranty: how long the part is covered from the day it went on the truck.
ALTER TABLE work_order_parts
  ADD COLUMN IF NOT EXISTS serial_number text,
  ADD COLUMN IF NOT EXISTS supplier text,
  ADD COLUMN IF NOT EXISTS warranty_months int,
  ADD COLUMN IF NOT EXISTS warranty_miles int;

-- One-time reminders sent outside the app (Telegram), so each is sent once.
CREATE TABLE IF NOT EXISTS reminder_log (
  key text PRIMARY KEY,
  sent_at timestamptz NOT NULL DEFAULT now()
);
