// Check-out / check-in rules (design.md §7.1–7.2).
import { Db, one, q } from '../lib/db.js';
import { Ctx, badRequest, conflict } from '../lib/http.js';
import { insertRow } from '../lib/crud.js';
import { createDefect } from './defects.js';
import { recordOdometer } from './equipment.js';
import { getSettings } from './settings.js';
import { recalcPm } from './pm.js';

type C = Pick<Ctx, 'user' | 'ip'>;

export type CheckInput = {
  type: 'out' | 'in';
  equipment_id: string;
  trailer_id?: string | null;
  driver_id: string;
  odometer?: number | null;
  odometer_source?: 'samsara' | 'driver' | 'samsara_corrected';
  fuel_pct?: number | null;
  def_pct?: number | null;
  lat?: number | null;
  lng?: number | null;
  checklist?: { item: string; ok: boolean; note?: string }[];
  notes?: string | null;
  defects?: { description: string; severity: 'critical' | 'major' | 'minor'; category?: string; photo_ids?: string[] }[];
  photo_ids?: string[];
  client_id?: string | null;
  occurred_at?: string | null; // offline submissions carry the original time
};

/** Reasons a unit cannot be checked out right now (empty = OK). */
export async function checkoutBlockers(db: Db, equipmentId: string, driverId: string | null) {
  const reasons: string[] = [];
  const eq = await one(`SELECT unit_number, status, deleted_at FROM equipment WHERE id = $1`, [equipmentId], db);
  if (!eq || eq.deleted_at) return ['Unit not found'];
  if (eq.status === 'oos') reasons.push(`Unit ${eq.unit_number} is OUT OF SERVICE.`);
  if (eq.status === 'in_shop') reasons.push(`Unit ${eq.unit_number} is in the shop.`);
  if (eq.status === 'sold' || eq.status === 'inactive') reasons.push(`Unit ${eq.unit_number} is ${eq.status}.`);
  const crit = await one(`SELECT count(*)::int n FROM defects WHERE equipment_id = $1 AND severity = 'critical' AND status IN ('open','assigned','in_repair') AND deleted_at IS NULL`, [equipmentId], db);
  if (crit.n > 0 && eq.status !== 'oos') reasons.push(`Unit ${eq.unit_number} has ${crit.n} unresolved critical defect(s).`);
  const trip = await one(`SELECT t.*, d.name AS driver_name FROM open_trips t JOIN drivers d ON d.id = t.driver_id WHERE t.equipment_id = $1`, [equipmentId], db);
  if (trip) reasons.push(`Unit ${eq.unit_number} is already checked out by ${trip.driver_name}.`);
  if (driverId) {
    const s = await getSettings(db);
    const dr = await one(`SELECT name, cdl_expiry, medical_expiry, status FROM drivers WHERE id = $1`, [driverId], db);
    if (!dr) reasons.push('Driver not found');
    else {
      if (dr.status !== 'active') reasons.push(`${dr.name} is not an active driver.`);
      if (s.block_checkout_expired_driver_docs) {
        const today = new Date().toISOString().slice(0, 10);
        if (dr.cdl_expiry && dr.cdl_expiry < today) reasons.push(`${dr.name}'s CDL expired on ${dr.cdl_expiry}.`);
        if (dr.medical_expiry && dr.medical_expiry < today) reasons.push(`${dr.name}'s DOT medical card expired on ${dr.medical_expiry}.`);
      }
      const other = await one(`SELECT e.unit_number FROM open_trips t JOIN equipment e ON e.id = t.equipment_id WHERE t.driver_id = $1 AND t.equipment_id <> $2`, [driverId, equipmentId], db);
      if (other) reasons.push(`${dr.name} still has unit ${other.unit_number} checked out. Check it in first.`);
    }
  }
  return reasons;
}

export async function submitCheck(db: Db, ctx: C, d: CheckInput) {
  if (d.client_id) {
    const ex = await one(`SELECT * FROM check_events WHERE client_id = $1`, [d.client_id], db);
    if (ex) return { event: ex, defects: [], duplicate: true };
  }
  // serialize per unit
  await q(`SELECT id FROM equipment WHERE id = $1 FOR UPDATE`, [d.equipment_id], db);
  const flags: string[] = [];
  let linkedOut: string | null = null;

  if (d.type === 'out') {
    const blockers = await checkoutBlockers(db, d.equipment_id, d.driver_id);
    if (blockers.length) throw conflict(blockers.join(' '), { blockers });
    if (d.trailer_id) {
      const tb = await checkoutBlockers(db, d.trailer_id, null);
      const tr = await one(`SELECT type FROM equipment WHERE id = $1`, [d.trailer_id], db);
      if (!tr || !['trailer', 'reefer'].includes(tr.type)) throw badRequest('Selected trailer is not a trailer.');
      if (tb.length) throw conflict('Trailer: ' + tb.join(' '), { blockers: tb });
    }
  } else {
    const trip = await one(`SELECT * FROM open_trips WHERE equipment_id = $1 FOR UPDATE`, [d.equipment_id], db);
    if (!trip) throw conflict('This unit is not checked out, so it cannot be checked in.');
    if (trip.driver_id !== d.driver_id) flags.push('checked_in_by_different_driver');
    linkedOut = trip.check_out_id;
    if (!d.trailer_id && trip.trailer_id) d.trailer_id = trip.trailer_id;
  }

  const odo = await recordOdometer(db, ctx, d.equipment_id, d.odometer ?? null, d.odometer_source === 'samsara' ? 'samsara' : 'checkin');
  flags.push(...odo.flags);
  if (d.odometer_source === 'samsara_corrected') flags.push('driver_corrected_samsara_odometer');
  const failed = (d.checklist || []).filter((c) => !c.ok);
  if (failed.length && !(d.defects || []).length) {
    // a failed checklist item always becomes a defect so it cannot be ignored
    d.defects = failed.map((f) => ({ description: `${f.item}${f.note ? ': ' + f.note : ''}`, severity: 'major' as const, category: 'pretrip' }));
  }

  // A critical defect found on the pre-trip means the unit must not leave: record the inspection, don't open a trip.
  const criticalOnPretrip = d.type === 'out' && (d.defects || []).some((x) => x.severity === 'critical');
  if (criticalOnPretrip) flags.push('checkout_stopped_critical_defect');

  const event = await insertRow(db, ctx, 'check_events', {
    equipment_id: d.equipment_id, trailer_id: d.trailer_id ?? null, driver_id: d.driver_id, type: d.type,
    occurred_at: d.occurred_at ? new Date(d.occurred_at) : new Date(),
    odometer: d.odometer ?? null, odometer_source: d.odometer ? (d.odometer_source || 'driver') : null,
    fuel_pct: d.fuel_pct ?? null, def_pct: d.def_pct ?? null, lat: d.lat ?? null, lng: d.lng ?? null,
    checklist: JSON.stringify(d.checklist || []), notes: d.notes ?? null, linked_check_out_id: linkedOut,
    flagged_reasons: JSON.stringify(flags), client_id: d.client_id ?? null,
  });
  if (d.photo_ids?.length) await q(`UPDATE files SET linked_type = 'check_event', linked_id = $1 WHERE id = ANY($2::uuid[]) AND linked_id IS NULL`, [event.id, d.photo_ids], db);

  if (d.type === 'out' && !criticalOnPretrip) {
    await q(`INSERT INTO open_trips (equipment_id, check_out_id, driver_id, trailer_id, out_at) VALUES ($1,$2,$3,$4,$5)`,
      [d.equipment_id, event.id, d.driver_id, d.trailer_id ?? null, event.occurred_at], db);
  } else if (d.type === 'in') {
    await q(`DELETE FROM open_trips WHERE equipment_id = $1`, [d.equipment_id], db);
  }
  if (d.fuel_pct !== undefined && d.fuel_pct !== null) await q(`UPDATE equipment SET fuel_pct = $2 WHERE id = $1`, [d.equipment_id, d.fuel_pct], db);

  const defects = [];
  for (const df of d.defects || []) {
    defects.push(await createDefect(db, ctx, {
      equipment_id: d.equipment_id, source: d.type === 'out' ? 'checkout' : 'checkin', source_id: event.id,
      description: df.description, severity: df.severity, category: df.category || 'pretrip', photo_ids: df.photo_ids,
      reported_by: ctx.user?.id,
    }));
  }
  if (d.odometer) await recalcPm(db, d.equipment_id);
  return { event, defects, flags, stopped: criticalOnPretrip };
}
