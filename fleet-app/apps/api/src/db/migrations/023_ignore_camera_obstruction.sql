-- Camera Obstruction alerts are not wanted: keep the old rows (no hard deletes) but move them out of every list and count.
ALTER TABLE samsara_events DROP CONSTRAINT IF EXISTS samsara_events_category_check;
ALTER TABLE samsara_events ADD CONSTRAINT samsara_events_category_check
  CHECK (category IN ('safety','fault','geofence','hos','dvir','fuel','device','other','ignored'));
UPDATE samsara_events SET category = 'ignored', status = 'dismissed'
  WHERE event_type ILIKE '%obstruct%' AND category <> 'ignored';
