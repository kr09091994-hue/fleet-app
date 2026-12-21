-- Work order totals: taxes, fees and discounts (each as a % of the subtotal or a $ amount),
-- and an optional total typed in by hand (with a reason) that replaces the calculated total.
ALTER TABLE work_orders
  ADD COLUMN IF NOT EXISTS subtotal_cents int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_mode text NOT NULL DEFAULT 'pct',
  ADD COLUMN IF NOT EXISTS tax_value numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_cents int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_mode text NOT NULL DEFAULT 'amt',
  ADD COLUMN IF NOT EXISTS fee_value numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_cents int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_mode text NOT NULL DEFAULT 'amt',
  ADD COLUMN IF NOT EXISTS discount_value numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_cents int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS calculated_total_cents int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_override_cents int,
  ADD COLUMN IF NOT EXISTS total_override_reason text;
UPDATE work_orders SET subtotal_cents = total_cost_cents, calculated_total_cents = total_cost_cents WHERE subtotal_cents = 0 AND total_cost_cents <> 0;
