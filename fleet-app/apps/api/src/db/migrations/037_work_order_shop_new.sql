-- Shop bot: the work order is sent to the shop's group when it is assigned to them (tg_shop_new_*),
-- and a short "done" reply when it is completed (tg_shop_sent_at).
ALTER TABLE work_orders
  ADD COLUMN IF NOT EXISTS tg_shop_new_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS tg_shop_new_vendor_id uuid,
  ADD COLUMN IF NOT EXISTS tg_shop_msg_id bigint;
