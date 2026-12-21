-- Taxes, fees and discounts on work orders are dollar amounts (not percents).
ALTER TABLE work_orders ALTER COLUMN tax_mode SET DEFAULT 'amt';
UPDATE work_orders SET tax_value = round(tax_cents / 100.0, 2), tax_mode = 'amt' WHERE tax_mode = 'pct';
UPDATE work_orders SET fee_value = round(fee_cents / 100.0, 2), fee_mode = 'amt' WHERE fee_mode = 'pct';
UPDATE work_orders SET discount_value = round(discount_cents / 100.0, 2), discount_mode = 'amt' WHERE discount_mode = 'pct';
