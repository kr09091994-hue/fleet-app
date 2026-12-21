-- Maintenance cost records: which parts were used and free notes on each invoice.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS parts_description text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS notes text;
