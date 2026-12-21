// Check-out / check-in rules (design.md §7.1–7.2).
import { Db, one, q } from '../lib/db.js';
import { Ctx, badRequest, conflict } from '../lib/http.js';
import { insertRow } from '../lib/crud.js';
import { createDefect } from './defects.js';
import { recordOdometer, setEquipmentStatus } from './equipment.js';
import { getSettings } from './settings.js';
import { recalcPm } from './pm.js';
import { attachTrailer, detachTrailer, trailersOnTruck } from './trailers.js';

type C = Pick<Ctx, 'user' | 'ip'>;

export type CheckInput = {
  type: 'out' | 'in';
  equipment_id: string;
  trailer_id?: string | null;
  /** 'trailer' = hooked to trailer_id (or a new trailer_number), 'bobtail' = no trailer. Omitted = old behaviour. */
  trailer_mode?: 'trailer' | 'bobtail';
  trailer_number?: string | null;
  /** Checked in automatically by the office (status change), not by a driver at the yard. */
  auto?: boolean;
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
  /** Required truck photos, grouped by what they show (Front, Engine, Tire — left steer...). */
  photo_slots?: { slot: string; photo_ids: string[] }[];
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
  const hooked = await one(`SELECT e.unit_number, d.name AS driver_name FROM open_trips t JOIN equipment e ON e.id = t.equipment_id JOIN drivers d ON d.id = t.driver_id WHERE t.trailer_id = $1`, [equipmentId], db);
  if (hooked) reasons.push(`Trailer ${eq.unit_number} is already hooked to unit ${hooked.unit_number} (${hooked.driver_name}).`);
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

  // Trailer: "bobtail" means no trailer; a typed trailer number that isn't in the app yet is added as a new trailer.
  if (d.trailer_mode === 'bobtail') d.trailer_id = null;
  else if (d.trailer_mode === 'trailer' && !d.trailer_id) {
    const num = (d.trailer_number || '').trim();
    if (!num) throw badRequest('Pick the trailer or choose Bobtail.');
    const ex = await one(`SELECT id, type FROM equipment WHERE lower(unit_number) = lower($1) AND deleted_at IS NULL ORDER BY (type IN ('trailer','reefer')) DESC LIMIT 1`, [num], db);
    if (ex && !['trailer', 'reefer'].includes(ex.type)) throw badRequest(`${num} is a truck, not a trailer.`);
    d.trailer_id = ex ? ex.id : (await insertRow(db, ctx, 'equipment', { unit_number: num, type: 'trailer', status: 'active' })).id;
    if (!ex) flags.push('trailer_added_at_check');
  }

  if (d.type === 'out') {
    // The person checking out decides: if the app still had this unit out on an older trip, that trip is closed first.
    const old = await one(`SELECT * FROM open_trips WHERE equipment_id = $1 FOR UPDATE`, [d.equipment_id], db);
    if (old) { await q(`DELETE FROM open_trips WHERE equipment_id = $1`, [d.equipment_id], db); flags.push('previous_trip_closed_at_checkout'); }
    const blockers = await checkoutBlockers(db, d.equipment_id, d.driver_id);
    if (blockers.length) throw conflict(blockers.join(' '), { blockers });
    if (d.trailer_id) {
      await q(`SELECT id FROM equipment WHERE id = $1 FOR UPDATE`, [d.trailer_id], db);
      const tb = await checkoutBlockers(db, d.trailer_id, null);
      const tr = await one(`SELECT type FROM equipment WHERE id = $1`, [d.trailer_id], db);
      if (!tr || !['trailer', 'reefer'].includes(tr.type)) throw badRequest('Selected trailer is not a trailer.');
      if (tb.length) throw conflict('Trailer: ' + tb.join(' '), { blockers: tb });
    }
  } else {
    const trip = await one(`SELECT * FROM open_trips WHERE equipment_id = $1 FOR UPDATE`, [d.equipment_id], db);
    // The person checking in decides: a unit the app had in the yard can still be checked in (it is flagged for the office).
    if (!trip) {
      flags.push('checked_in_without_checkout');
      if (d.trailer_id) {
        const other = await one(`SELECT e.unit_number FROM open_trips t JOIN equipment e ON e.id = t.equipment_id WHERE t.trailer_id = $1 AND t.equipment_id <> $2`, [d.trailer_id, d.equipment_id], db);
        if (other) throw conflict(`That trailer is hooked to unit ${other.unit_number}. Check that unit in first.`);
      }
    } else {
    if (trip.driver_id !== d.driver_id) flags.push('checked_in_by_different_driver');
    linkedOut = trip.check_out_id;
    if (d.trailer_mode === undefined && !d.trailer_id && trip.trailer_id) d.trailer_id = trip.trailer_id;
    if (d.trailer_id && d.trailer_id !== trip.trailer_id) {
      // came back with a different trailer: it must not be hooked to another truck
      const other = await one(`SELECT e.unit_number FROM open_trips t JOIN equipment e ON e.id = t.equipment_id WHERE t.trailer_id = $1 AND t.equipment_id <> $2`, [d.trailer_id, d.equipment_id], db);
      if (other) throw conflict(`That trailer is hooked to unit ${other.unit_number}. Check that unit in first.`);
      const tr = await one(`SELECT type FROM equipment WHERE id = $1`, [d.trailer_id], db);
      if (!tr || !['trailer', 'reefer'].includes(tr.type)) throw badRequest('Selected trailer is not a trailer.');
    }
    if ((trip.trailer_id || null) !== (d.trailer_id || null)) flags.push(!d.trailer_id ? 'trailer_dropped' : !trip.trailer_id ? 'trailer_picked_up' : 'trailer_swapped');
    }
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
  for (const s of d.photo_slots || []) {
    if (s.photo_ids?.length) await q(`UPDATE files SET linked_type = 'check_event', linked_id = $1, caption = $3 WHERE id = ANY($2::uuid[]) AND (linked_id IS NULL OR linked_id = $1)`, [event.id, s.photo_ids, s.slot.slice(0, 80)], db);
  }

  if (d.type === 'out' && !criticalOnPretrip) {
    await q(`INSERT INTO open_trips (equipment_id, check_out_id, driver_id, trailer_id, out_at) VALUES ($1,$2,$3,$4,$5)`,
      [d.equipment_id, event.id, d.driver_id, d.trailer_id ?? null, event.occurred_at], db);
    // A parked unit (home time) going back out is active again.
    const st = await one(`SELECT status FROM equipment WHERE id = $1`, [d.equipment_id], db);
    if (st?.status === 'parked') {
      await setEquipmentStatus(db, ctx, d.equipment_id, 'active', 'Checked out — back on the road');
      await q(`UPDATE equipment SET parked_until = NULL, parked_where = NULL, parked_reason = NULL WHERE id = $1`, [d.equipment_id], db);
    }
    // Leaving the yard: the yard readiness no longer applies.
    await q(`UPDATE equipment SET yard_ready = NULL, yard_note = NULL WHERE id = $1 AND (yard_ready IS NOT NULL OR yard_note IS NOT NULL)`, [d.equipment_id], db);
    // Trailer log: hooked at check-out (it gives up its yard spot); bobtail leaves any trailer on this truck in the yard.
    const at = new Date(event.occurred_at);
    if (d.trailer_id) await attachTrailer(db, ctx, { trailerId: d.trailer_id, truckId: d.equipment_id, driverId: d.driver_id, at, source: 'checkout', note: 'Hooked at check-out' });
    else if (d.trailer_mode === 'bobtail') for (const t of await trailersOnTruck(db, d.equipment_id))
      await detachTrailer(db, ctx, { trailerId: t.id, at, source: 'checkout', where: 'yard', note: 'Left in the yard — truck went out bobtail' });
  } else if (d.type === 'in') {
    // Trailer log: the trailer it came back with is dropped in the yard; one it left with but didn't bring back was dropped on the road.
    const at = new Date(event.occurred_at);
    const on = (await trailersOnTruck(db, d.equipment_id)).map((x: any) => x.id as string);
    if (d.trailer_id && !on.includes(d.trailer_id)) {
      await attachTrailer(db, ctx, { trailerId: d.trailer_id, truckId: d.equipment_id, driverId: d.driver_id, at, source: 'checkin', note: 'Picked up during the trip', replaceOthers: false });
      on.push(d.trailer_id);
    }
    for (const id of on) {
      if (d.auto) await detachTrailer(db, ctx, { trailerId: id, at, source: 'status', where: 'other', note: `Taken off — truck checked in by the office${d.notes ? ': ' + d.notes : ''}` });
      else if (id === d.trailer_id) await detachTrailer(db, ctx, { trailerId: id, at, source: 'checkin', where: 'yard', note: 'Dropped in the yard at check-in' });
      else await detachTrailer(db, ctx, { trailerId: id, at, source: 'checkin', where: 'other', note: 'Not brought back at check-in — dropped during the trip' });
    }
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
