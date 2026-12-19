// Trailer attach / unattach. The trailer row holds the current state (attached_truck_id, attached_at,
// dropped_at, drop_location); every change is also written to trailer_moves so you can see where a trailer
// was picked up and dropped, by which truck and driver, and when.
import { Db, one, q } from '../lib/db.js';
import { Ctx, badRequest } from '../lib/http.js';

type C = Pick<Ctx, 'user' | 'ip'>;
export type MoveSource = 'manual' | 'checkout' | 'checkin' | 'status';

async function truckInfo(db: Db, truckId: string | null) {
  if (!truckId) return null;
  return one(`SELECT e.id, e.unit_number, e.type, e.last_location, ot.driver_id
    FROM equipment e LEFT JOIN open_trips ot ON ot.equipment_id = e.id WHERE e.id = $1`, [truckId], db);
}

export async function detachTrailer(db: Db, ctx: C, o: { trailerId: string; at?: Date; source: MoveSource; where?: 'yard' | 'other';
  yardSpot?: string | null; loadStatus?: 'loaded' | 'empty' | null; location?: string | null; note?: string | null; force?: boolean }) {
  const tr = await one(`SELECT id, unit_number, attached_truck_id, yard_spot, load_status FROM equipment WHERE id = $1 FOR UPDATE`, [o.trailerId], db);
  if (!tr) throw badRequest('Trailer not found.');
  const tripTruck = await one(`SELECT equipment_id FROM open_trips WHERE trailer_id = $1`, [o.trailerId], db);
  const truckId = tr.attached_truck_id ?? tripTruck?.equipment_id ?? null;
  if (!truckId && !o.force) return null; // already unattached
  const truck = await truckInfo(db, truckId);
  const at = o.at ?? new Date();
  const where = o.where ?? 'yard';
  const spot = where === 'yard' ? (o.yardSpot ?? null) : null;
  const load = o.loadStatus ?? tr.load_status ?? null;
  const location = where === 'yard' ? `Our yard${spot ? ` — spot ${spot}` : ''}` : (o.location?.trim() || truck?.last_location || 'Location not recorded');
  await q(`UPDATE open_trips SET trailer_id = NULL WHERE trailer_id = $1`, [o.trailerId], db);
  await q(`UPDATE equipment SET attached_truck_id = NULL, attached_at = NULL, dropped_at = $2, drop_location = $3, yard_spot = $4, load_status = $5 WHERE id = $1`,
    [o.trailerId, at, where === 'yard' ? null : location, spot, load], db);
  return one(`INSERT INTO trailer_moves (trailer_id, action, truck_id, driver_id, at, location, yard_spot, load_status, source, note, created_by)
    VALUES ($1,'unattached',$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [o.trailerId, truckId, truck?.driver_id ?? null, at, location, spot, load, o.source, o.note ?? null, ctx.user?.id ?? null], db);
}

export async function attachTrailer(db: Db, ctx: C, o: { trailerId: string; truckId: string; driverId?: string | null; at?: Date; source: MoveSource;
  location?: string | null; note?: string | null; replaceOthers?: boolean }) {
  const tr = await one(`SELECT id, unit_number, type, status, attached_truck_id FROM equipment WHERE id = $1 FOR UPDATE`, [o.trailerId], db);
  if (!tr || !['trailer', 'reefer'].includes(tr.type)) throw badRequest('That is not a trailer.');
  const truck = await truckInfo(db, o.truckId);
  if (!truck || ['trailer', 'reefer'].includes(truck.type)) throw badRequest('Pick a truck to attach the trailer to.');
  const at = o.at ?? new Date();
  if (tr.attached_truck_id === o.truckId) return null; // already on this truck
  const tripTruck = await one(`SELECT equipment_id FROM open_trips WHERE trailer_id = $1 AND equipment_id <> $2`, [o.trailerId, o.truckId], db);
  const current = tr.attached_truck_id ?? tripTruck?.equipment_id ?? null;
  if (current) {
    const other = await truckInfo(db, current);
    await detachTrailer(db, ctx, { trailerId: o.trailerId, at, source: o.source, where: 'other', location: o.location ?? truck.last_location,
      note: `Moved to truck ${truck.unit_number}${other ? ` (was on truck ${other.unit_number})` : ''}` });
  }
  // A truck pulls one trailer: whatever else is on it comes off.
  if (o.replaceOthers !== false) {
    const others = await q(`SELECT id FROM equipment WHERE attached_truck_id = $1 AND id <> $2`, [o.truckId, o.trailerId], db);
    // At check-out the truck is in our yard, so the old trailer stays in the yard.
    for (const x of others) await detachTrailer(db, ctx, { trailerId: x.id, at, source: o.source, where: o.source === 'checkout' ? 'yard' : 'other',
      location: o.location ?? truck.last_location, note: `Replaced by trailer ${tr.unit_number}${o.source === 'checkout' ? ' at check-out — left in the yard' : ''}` });
  }
  // Truck is out on a trip: the trip now pulls this trailer.
  await q(`UPDATE open_trips SET trailer_id = $2 WHERE equipment_id = $1`, [o.truckId, o.trailerId], db);
  await q(`UPDATE equipment SET attached_truck_id = $2, attached_at = $3, dropped_at = NULL, drop_location = NULL, yard_spot = NULL WHERE id = $1`, [o.trailerId, o.truckId, at], db);
  const location = o.location?.trim() || (o.source === 'checkout' ? 'Our yard (check-out)' : truck.last_location) || null;
  return one(`INSERT INTO trailer_moves (trailer_id, action, truck_id, driver_id, at, location, source, note, created_by)
    VALUES ($1,'attached',$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [o.trailerId, o.truckId, o.driverId ?? truck.driver_id ?? null, at, location, o.source, o.note ?? null, ctx.user?.id ?? null], db);
}

/** Trailers attached to a truck right now (manual attach or via its open trip). */
export const trailersOnTruck = (db: Db, truckId: string) =>
  q(`SELECT id FROM equipment WHERE attached_truck_id = $1 UNION SELECT trailer_id FROM open_trips WHERE equipment_id = $1 AND trailer_id IS NOT NULL`, [truckId], db);
