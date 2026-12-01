// PM due logic: whichever comes first — miles, days or engine hours. Status = worst of the three.
import { Db, pool, q } from '../lib/db.js';
import { notifyRoles } from '../lib/notify.js';

/** Make sure every active unit has a status row for every PM schedule of its type. */
export async function ensurePmRows(db: Db = pool) {
  await q(
    `INSERT INTO equipment_pm_status (equipment_id, pm_schedule_id, status)
     SELECT e.id, s.id, 'unknown' FROM equipment e
       JOIN pm_schedules s ON s.equipment_type = e.type AND s.active AND s.deleted_at IS NULL
      WHERE e.deleted_at IS NULL AND e.status NOT IN ('sold','inactive')
     ON CONFLICT (equipment_id, pm_schedule_id) DO NOTHING`, [], db);
}

/**
 * Recalculate next due + status. Pass an equipmentId to limit to one unit (e.g. after an odometer update).
 * A unit with no PM history is "unknown" (shown as needs baseline) — it must get a first inspection or baseline.
 */
export async function recalcPm(db: Db = pool, equipmentId?: string) {
  await ensurePmRows(db);
  const changed = await q(
    `WITH calc AS (
       SELECT ps.id, e.unit_number, s.name AS pm_name, ps.status AS old_status, e.id AS equipment_id, s.id AS pm_schedule_id,
         CASE WHEN s.interval_days IS NOT NULL AND ps.last_done_at IS NOT NULL
              THEN (ps.last_done_at AT TIME ZONE 'UTC')::date + s.interval_days END AS next_date,
         CASE WHEN s.interval_miles IS NOT NULL AND ps.last_done_odometer IS NOT NULL
              THEN ps.last_done_odometer + s.interval_miles END AS next_odo,
         CASE WHEN s.interval_engine_hours IS NOT NULL AND ps.last_done_engine_hours IS NOT NULL
              THEN ps.last_done_engine_hours + s.interval_engine_hours END AS next_hours,
         e.current_odometer, e.current_engine_hours, s.due_soon_miles, s.due_soon_days, s.due_soon_hours,
         (ps.last_done_at IS NULL) AS never_done
       FROM equipment_pm_status ps
       JOIN pm_schedules s ON s.id = ps.pm_schedule_id
       JOIN equipment e ON e.id = ps.equipment_id
      WHERE ($1::uuid IS NULL OR e.id = $1::uuid)
     ), st AS (
       SELECT c.*,
         CASE
           WHEN never_done THEN 'unknown'
           -- mileage-only schedule but no odometer reading yet (e.g. waiting for Samsara): can't tell
           WHEN next_odo IS NOT NULL AND current_odometer IS NULL AND next_date IS NULL AND next_hours IS NULL THEN 'unknown'
           WHEN (next_date IS NOT NULL AND next_date < current_date)
             OR (next_odo IS NOT NULL AND current_odometer IS NOT NULL AND current_odometer >= next_odo)
             OR (next_hours IS NOT NULL AND current_engine_hours IS NOT NULL AND current_engine_hours >= next_hours) THEN 'overdue'
           WHEN (next_date IS NOT NULL AND next_date <= current_date + due_soon_days)
             OR (next_odo IS NOT NULL AND current_odometer IS NOT NULL AND current_odometer >= next_odo - due_soon_miles)
             OR (next_hours IS NOT NULL AND current_engine_hours IS NOT NULL AND current_engine_hours >= next_hours - due_soon_hours) THEN 'due_soon'
           ELSE 'ok' END AS new_status
       FROM calc c
     )
     UPDATE equipment_pm_status ps SET next_due_date = st.next_date, next_due_odometer = st.next_odo,
            next_due_engine_hours = st.next_hours, status = st.new_status, updated_at = now()
       FROM st WHERE ps.id = st.id
     RETURNING ps.id, st.unit_number, st.pm_name, st.old_status, st.new_status, st.equipment_id, st.pm_schedule_id`,
    [equipmentId ?? null], db);
  for (const c of changed) {
    if (c.old_status !== c.new_status && (c.new_status === 'overdue' || c.new_status === 'due_soon')) {
      await notifyRoles(['mechanic', 'manager'], {
        type: `pm_${c.new_status}`,
        title: c.new_status === 'overdue' ? `🔴 PM overdue: Unit ${c.unit_number}` : `PM due soon: Unit ${c.unit_number}`,
        body: `${c.pm_name} is ${c.new_status === 'overdue' ? 'OVERDUE' : 'due soon'} for unit ${c.unit_number}.`,
        link: `/equipment/${c.equipment_id}?tab=pm`,
        dedupeKey: `pm:${c.id}:${c.new_status}:${new Date().toISOString().slice(0, 10)}`,
        email: c.new_status === 'overdue',
      }, db);
      try {
        const { notifyPmTransition } = await import('../integrations/telegram.js');
        await notifyPmTransition(db, c.equipment_id, c.pm_schedule_id);
      } catch (e) { console.error('[telegram] pm alert', (e as Error).message); }
    }
  }
  return changed.length;
}

/** After a signed PM inspection (or a baseline entry), reset the schedule. */
export async function markPmDone(db: Db, equipmentId: string, pmScheduleId: string, at: Date, odometer: number | null, hours: number | null, inspectionId: string | null) {
  await ensurePmRows(db);
  await q(
    `UPDATE equipment_pm_status SET last_done_at = $3, last_done_odometer = $4, last_done_engine_hours = $5, last_inspection_id = $6, updated_at = now()
      WHERE equipment_id = $1 AND pm_schedule_id = $2`,
    [equipmentId, pmScheduleId, at, odometer, hours, inspectionId], db);
  await recalcPm(db, equipmentId);
}
