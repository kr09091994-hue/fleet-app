-- Events that came without a driver (Motive: nobody logged in): fill in who had the truck checked out at that time.
UPDATE samsara_events s SET driver_id = (
    SELECT c.driver_id FROM check_events c WHERE c.equipment_id = s.equipment_id AND c.deleted_at IS NULL AND c.occurred_at <= s.occurred_at
     ORDER BY c.occurred_at DESC LIMIT 1)
 WHERE s.driver_id IS NULL AND s.equipment_id IS NOT NULL
   AND (SELECT c.type FROM check_events c WHERE c.equipment_id = s.equipment_id AND c.deleted_at IS NULL AND c.occurred_at <= s.occurred_at
         ORDER BY c.occurred_at DESC LIMIT 1) = 'out';
