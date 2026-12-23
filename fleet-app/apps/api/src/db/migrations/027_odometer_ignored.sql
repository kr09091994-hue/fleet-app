-- Wrong odometer numbers (e.g. a typo or misread on an invoice) are kept on record but ignored.
ALTER TABLE odometer_readings ADD COLUMN IF NOT EXISTS ignored_at timestamptz;
ALTER TABLE odometer_readings ADD COLUMN IF NOT EXISTS ignored_reason text;

-- Trucks with Samsara: a typed / invoice reading far above the Samsara mileage is wrong (unit 124: 790,500 vs 84,547).
UPDATE odometer_readings o SET ignored_at = now(), ignored_reason = 'Far above the Samsara mileage — wrong number on the invoice / form'
FROM equipment e
WHERE e.id = o.equipment_id AND e.samsara_vehicle_id IS NOT NULL AND o.source <> 'samsara' AND o.ignored_at IS NULL
  AND o.reading > (SELECT max(s.reading) FROM odometer_readings s WHERE s.equipment_id = o.equipment_id AND s.source = 'samsara') + 5000;

-- Put their mileage back to the last Samsara reading.
UPDATE equipment e SET current_odometer = s.reading, odometer_updated_at = s.recorded_at
FROM (SELECT DISTINCT ON (equipment_id) equipment_id, reading, recorded_at FROM odometer_readings
      WHERE source = 'samsara' AND ignored_at IS NULL ORDER BY equipment_id, recorded_at DESC) s
WHERE s.equipment_id = e.id AND e.samsara_vehicle_id IS NOT NULL AND e.current_odometer > s.reading + 5000;
