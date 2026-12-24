-- Which repair shop did the work (a vendor), or "Other" (no shop / free-text name).
ALTER TABLE work_orders
  ADD COLUMN IF NOT EXISTS shop_vendor_id uuid REFERENCES vendors(id),
  ADD COLUMN IF NOT EXISTS shop_name text,
  ADD COLUMN IF NOT EXISTS tg_shop_sent_at timestamptz;
CREATE INDEX IF NOT EXISTS wo_shop_idx ON work_orders (shop_vendor_id) WHERE deleted_at IS NULL;

-- Each shop can have its own Telegram group (linked to the shop bot with "/start CODE").
ALTER TABLE vendors
  ADD COLUMN IF NOT EXISTS short_name text,
  ADD COLUMN IF NOT EXISTS telegram_chat_id bigint,
  ADD COLUMN IF NOT EXISTS telegram_chat_name text,
  ADD COLUMN IF NOT EXISTS tg_link_code text,
  ADD COLUMN IF NOT EXISTS tg_linked_at timestamptz;

-- ITTR = Instant Truck Trailer Repair (create it if it isn't in the vendor list yet).
UPDATE vendors SET short_name = 'ITTR' WHERE deleted_at IS NULL AND short_name IS NULL AND lower(name) LIKE 'instant truck%trailer repair%';
INSERT INTO vendors (name, short_name)
  SELECT 'Instant Truck Trailer Repair LLC', 'ITTR'
  WHERE NOT EXISTS (SELECT 1 FROM vendors WHERE deleted_at IS NULL AND (short_name = 'ITTR' OR lower(name) LIKE 'instant truck%trailer repair%'));
