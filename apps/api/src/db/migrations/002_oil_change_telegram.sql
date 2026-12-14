-- Oil change every 25,000 miles with a 3,000-mile warning, Telegram alerts, oil type per unit.

ALTER TABLE pm_schedules ADD COLUMN notify_telegram boolean NOT NULL DEFAULT false;
ALTER TABLE equipment ADD COLUMN oil_type text;
ALTER TABLE equipment_pm_status ADD COLUMN last_done_note text;

CREATE TABLE telegram_chats (
  chat_id bigint PRIMARY KEY,
  name text,
  linked_at timestamptz NOT NULL DEFAULT now(),
  active boolean NOT NULL DEFAULT true
);

-- The company's real PM is an oil change every 25,000 miles (warning 3,000 miles before).
INSERT INTO pm_schedules (name, equipment_type, interval_miles, interval_days, due_soon_miles, due_soon_days, notify_telegram, checklist_template_id)
SELECT 'Oil Change', t, 25000, NULL, 3000, 14, true,
       (SELECT id FROM checklist_templates WHERE name LIKE 'PM-A%' AND deleted_at IS NULL LIMIT 1)
  FROM unnest(ARRAY['tractor','straight_truck']) AS t
 WHERE NOT EXISTS (SELECT 1 FROM pm_schedules WHERE name = 'Oil Change' AND equipment_type = t AND deleted_at IS NULL);

-- The sample PM-A / PM-B schedules are replaced by the oil change. Turn them off if they were never used.
UPDATE pm_schedules s SET active = false
 WHERE s.name IN ('PM-A Service', 'PM-B Major Service')
   AND NOT EXISTS (SELECT 1 FROM equipment_pm_status ps WHERE ps.pm_schedule_id = s.id AND ps.last_done_at IS NOT NULL);
