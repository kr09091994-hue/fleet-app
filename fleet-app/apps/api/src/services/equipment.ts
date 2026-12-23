// Unit status, downtime and odometer rules.
import { audit } from '../lib/audit.js';
import { Db, one, q } from '../lib/db.js';
import { Ctx, badRequest } from '../lib/http.js';
import { updateRow } from '../lib/crud.js';
import { getSettings } from './settings.js';

type C = Pick<Ctx, 'user' | 'ip'> | null;

/** Change unit status and keep downtime periods in sync (one open period while in_shop/oos). */
export async function setEquipmentStatus(db: Db, ctx: C, equipmentId: string, status: string, reason: string, links: { workOrderId?: string; defectId?: string } = {}) {
  const before = await one(`SELECT * FROM equipment WHERE id = $1 FOR UPDATE`, [equipmentId], db);
  if (!before) throw badRequest('Unit not found');
  if (before.status === status) return before;
  const after = await updateRow(db, ctx, 'equipment', equipmentId, { status }, { action: 'status_change', reason, before });
  const down = ['in_shop', 'oos'];
  const open = await one(`SELECT * FROM downtime_periods WHERE equipment_id = $1 AND ended_at IS NULL`, [equipmentId], db);
  if (open && (!down.includes(status) || open.status !== status)) {
    await q(`UPDATE downtime_periods SET ended_at = now() WHERE id = $1`, [open.id], db);
  }
  if (down.includes(status) && (!open || open.status !== status)) {
    // Moving between In shop and OOS keeps the shop details (same truck, same shop).
    const keep = open && down.includes(open.status) ? open : null;
    await q(
      `INSERT INTO downtime_periods (equipment_id, status, reason, work_order_id, defect_id, created_by, shop_type, vendor_id, shop_name, shop_address, shop_phone, shop_contact, expected_ready, shop_status, estimate_cents)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14,'waiting_diagnosis'),$15)`,
      [equipmentId, status, reason, links.workOrderId ?? null, links.defectId ?? null, ctx?.user?.id ?? null,
        keep?.shop_type ?? null, keep?.vendor_id ?? null, keep?.shop_name ?? null, keep?.shop_address ?? null, keep?.shop_phone ?? null, keep?.shop_contact ?? null, keep?.expected_ready ?? null, keep?.shop_status ?? null, keep?.estimate_cents ?? null], db);
  }
  return after;
}

/**
 * Re-evaluate OOS: a unit with any unresolved critical defect is Out of Service.
 * When the last critical defect is closed, an OOS unit goes back to Active (or In Shop if a WO is in progress).
 */
export async function reconcileOos(db: Db, ctx: C, equipmentId: string, defectId?: string) {
  const eq = await one(`SELECT status FROM equipment WHERE id = $1`, [equipmentId], db);
  const crit = await one(
    `SELECT count(*)::int AS n FROM defects WHERE equipment_id = $1 AND severity = 'critical'
        AND status NOT IN ('repaired','closed','no_repair_needed') AND deleted_at IS NULL`, [equipmentId], db);
  if (crit.n > 0 && eq.status !== 'oos' && eq.status !== 'sold' && eq.status !== 'inactive') {
    await setEquipmentStatus(db, ctx, equipmentId, 'oos', 'Critical defect reported', { defectId });
    return 'oos';
  }
  if (crit.n === 0 && eq.status === 'oos') {
    const wo = await one(`SELECT id FROM work_orders WHERE equipment_id = $1 AND status IN ('in_progress','waiting_parts') AND deleted_at IS NULL LIMIT 1`, [equipmentId], db);
    const next = wo ? 'in_shop' : 'active';
    await setEquipmentStatus(db, ctx, equipmentId, next, 'All critical defects resolved', { workOrderId: wo?.id });
    return next;
  }
  return eq.status;
}

/**
 * Validate and record an odometer reading. Rejects readings lower than the last known value
 * (unless source is a manual correction by a manager). Returns flags for suspicious jumps.
 */
export async function recordOdometer(db: Db, ctx: C, equipmentId: string, reading: number | null | undefined, source: string, opts: { allowLower?: boolean } = {}) {
  const flags: string[] = [];
  if (reading === null || reading === undefined) return { flags };
  if (!Number.isInteger(reading) || reading < 0 || reading > 5_000_000) throw badRequest('Odometer reading is not valid.');
  const eq = await one(`SELECT current_odometer, samsara_vehicle_id FROM equipment WHERE id = $1 FOR UPDATE`, [equipmentId], db);
  const last = eq?.current_odometer as number | null;
  // A number far from the real mileage (typo / misread invoice) is kept on record but never changes the truck's mileage.
  // Trucks with Samsara: Samsara is the truth, so anything more than 5,000 mi off is wrong. Others: a jump over 50,000 mi.
  if (source !== 'samsara' && last != null && (eq?.samsara_vehicle_id ? Math.abs(reading - last) > 5000 : reading - last > 50000)) {
    await q(`INSERT INTO odometer_readings (equipment_id, reading, source, recorded_by, ignored_at, ignored_reason) VALUES ($1,$2,$3,$4,now(),$5)`,
      [equipmentId, reading, source, ctx?.user?.id ?? null, `Too far from the truck's mileage (${last.toLocaleString('en-US')} mi) — not used`], db);
    flags.push('odometer_ignored');
    return { flags, last, ignored: true };
  }
  if (last !== null && last !== undefined && reading < last) {
    if (!opts.allowLower) {
      throw badRequest(`Odometer ${reading.toLocaleString()} is lower than the last reading (${last.toLocaleString()}). Please re-check the dash.`, { field: 'odometer', last });
    }
    flags.push('odometer_lowered');
  }
  const s = await getSettings(db);
  if (last && reading - last > s.odometer_jump_miles) flags.push(`odometer_jump_${reading - last}`);
  await q(`INSERT INTO odometer_readings (equipment_id, reading, source, recorded_by) VALUES ($1,$2,$3,$4)`,
    [equipmentId, reading, source, ctx?.user?.id ?? null], db);
  if (last === null || last === undefined || reading > last || opts.allowLower) {
    await q(`UPDATE equipment SET current_odometer = $2, odometer_updated_at = now() WHERE id = $1`, [equipmentId, reading], db);
    if (opts.allowLower && last !== null && reading < last) {
      await audit(db, ctx, 'equipment', equipmentId, 'update', { current_odometer: last }, { current_odometer: reading }, 'Manual odometer correction');
    }
  }
  return { flags, last };
}
