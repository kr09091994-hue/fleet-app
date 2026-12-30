import { z } from 'zod';
import { hasPerm, perm } from '../lib/auth.js';
import { insertRow, restoreRow, softDelete, updateRow, zOptDate, zOptInt, zOptNum, zOptStr } from '../lib/crud.js';
import { one, q, tx } from '../lib/db.js';
import { audit } from '../lib/audit.js';
import { Router, badRequest, notFound } from '../lib/http.js';
import { recordOdometer, setEquipmentStatus } from '../services/equipment.js';
import { recalcPm } from '../services/pm.js';
import { submitCheck } from '../services/checkin.js';
import { attachTrailer, detachTrailer } from '../services/trailers.js';
import { normPhone } from './auth.js';
import { applyShopFields, shopFields } from './shop.js';

const EQ_TYPES = ['tractor', 'straight_truck', 'trailer', 'reefer', 'other'] as const;

const eqSchema = z.object({
  unit_number: z.string().trim().min(1).max(30),
  type: z.enum(EQ_TYPES),
  trailer_subtype: zOptStr,
  year: zOptInt, make: zOptStr, model: zOptStr,
  vin: zOptStr.transform((v) => (v ? v.toUpperCase() : v)).refine((v) => !v || /^[A-HJ-NPR-Z0-9]{11,17}$/.test(v), 'VIN should be 17 letters/numbers (no I, O or Q)'),
  plate: zOptStr, plate_state: zOptStr,
  ownership: z.enum(['owned', 'leased', 'owner_operator']).optional(),
  terminal_id: z.string().uuid().optional().nullable(),
  in_service_date: zOptDate,
  current_engine_hours: zOptNum,
  samsara_vehicle_id: zOptStr,
  oil_type: zOptStr,
  company: zOptStr,
  unit_category: z.enum(['company', 'investor', 'owner_operator', 'lease']).optional().nullable(),
  prepass_id: zOptStr,
  prepass_owner: z.enum(['company', 'driver', 'none']).optional().nullable(),
  eld_provider: zOptStr,
  eld_serial: zOptStr.transform((v) => (v ? v.toUpperCase() : v)),
  pt30_serial: zOptStr.transform((v) => (v ? v.toUpperCase().replace(/\s+/g, '') : v)),
  yard_spot: zOptStr,
  load_status: z.enum(['loaded', 'empty']).optional().nullable(),
  notes: zOptStr,
});

const driverSchema = z.object({
  name: z.string().trim().min(2),
  phone: zOptStr, employee_id: zOptStr,
  cdl_number: zOptStr, cdl_state: zOptStr, cdl_class: zOptStr, endorsements: zOptStr,
  cdl_expiry: zOptDate, medical_expiry: zOptDate, hire_date: zOptDate, dob: zOptDate,
  status: z.enum(['active', 'inactive', 'terminated']).optional(),
  terminal_id: z.string().uuid().optional().nullable(),
  samsara_driver_id: zOptStr,
  email: zOptStr.transform((v) => (v ? v.toLowerCase() : v)),
  phone2: zOptStr,
  driver_type: z.enum(['company', 'owner_operator', 'lease', 'team', 'solo']).optional().nullable(),
  notes: zOptStr,
});

const EQ_LIST = `
  SELECT e.*, t.name AS terminal_name,
    ot.out_at, d.name AS current_driver, d.id AS current_driver_id, d.phone AS current_driver_phone, d.phone2 AS current_driver_phone2, COALESCE(d.email, du.email) AS current_driver_email, d.driver_type AS current_driver_type,
    hk.unit_number AS hooked_to_unit, hk.id AS hooked_to_id,
    atk.unit_number AS attached_truck_unit, (SELECT dd.name FROM open_trips o2 JOIN drivers dd ON dd.id = o2.driver_id WHERE o2.equipment_id = e.attached_truck_id) AS attached_driver,
    (SELECT x.unit_number FROM equipment x WHERE x.attached_truck_id = e.id AND x.deleted_at IS NULL LIMIT 1) AS attached_trailer_unit,
    (SELECT x.id FROM equipment x WHERE x.attached_truck_id = e.id AND x.deleted_at IS NULL LIMIT 1) AS attached_trailer_id,
    (SELECT count(*)::int FROM defects x WHERE x.equipment_id = e.id AND x.status IN ('open','assigned','in_repair') AND x.deleted_at IS NULL) AS open_defects,
    (SELECT count(*)::int FROM defects x WHERE x.equipment_id = e.id AND x.severity = 'critical' AND x.status IN ('open','assigned','in_repair') AND x.deleted_at IS NULL) AS critical_defects,
    (SELECT count(*)::int FROM work_orders w WHERE w.equipment_id = e.id AND w.status IN ('open','in_progress','waiting_parts') AND w.deleted_at IS NULL) AS open_work_orders,
    (SELECT CASE WHEN bool_or(status = 'overdue') THEN 'overdue' WHEN bool_or(status = 'due_soon') THEN 'due_soon' WHEN bool_or(status = 'unknown') THEN 'unknown' WHEN count(*) > 0 THEN 'ok' END
       FROM equipment_pm_status p WHERE p.equipment_id = e.id) AS pm_status,
    (SELECT p.status FROM equipment_pm_status p JOIN pm_schedules s ON s.id = p.pm_schedule_id AND s.active WHERE p.equipment_id = e.id AND s.name ILIKE 'oil%' LIMIT 1) AS oil_status,
    (SELECT p.next_due_odometer - e.current_odometer FROM equipment_pm_status p JOIN pm_schedules s ON s.id = p.pm_schedule_id AND s.active WHERE p.equipment_id = e.id AND s.name ILIKE 'oil%' AND p.next_due_odometer IS NOT NULL LIMIT 1) AS oil_miles_left,
    (SELECT min(expires_at) FROM documents doc WHERE doc.owner_type = 'equipment' AND doc.owner_id = e.id AND doc.deleted_at IS NULL) AS next_doc_expiry
  FROM equipment e
  LEFT JOIN terminals t ON t.id = e.terminal_id
  LEFT JOIN open_trips ot ON ot.equipment_id = e.id OR ot.trailer_id = e.id
  LEFT JOIN drivers d ON d.id = ot.driver_id
  LEFT JOIN users du ON du.id = d.user_id
  LEFT JOIN equipment hk ON hk.id = ot.equipment_id AND ot.trailer_id = e.id
  LEFT JOIN equipment atk ON atk.id = e.attached_truck_id`;

export function registerEquipment(r: Router) {
  // ── Equipment ──
  r.get('/api/equipment', perm('equipment.view'), async (ctx) => {
    const { type, status, terminal_id, search, include_deleted } = ctx.query;
    const where = [include_deleted === '1' && hasPerm(ctx, 'equipment.edit') ? 'TRUE' : 'e.deleted_at IS NULL'];
    const p: unknown[] = [];
    if (type) { p.push(type.split(',')); where.push(`e.type = ANY($${p.length}::text[])`); }
    if (status) { p.push(status.split(',')); where.push(`e.status = ANY($${p.length}::text[])`); }
    if (terminal_id) { p.push(terminal_id); where.push(`e.terminal_id = $${p.length}`); }
    if (search) { p.push(`%${search}%`); where.push(`(e.unit_number ILIKE $${p.length} OR e.vin ILIKE $${p.length} OR e.plate ILIKE $${p.length} OR e.make ILIKE $${p.length}
      OR e.prepass_id ILIKE $${p.length} OR e.eld_serial ILIKE $${p.length} OR e.samsara_gateway_serial ILIKE $${p.length} OR e.motive_eld_serial ILIKE $${p.length} OR e.company ILIKE $${p.length})`); }
    return q(`${EQ_LIST} WHERE ${where.join(' AND ')} ORDER BY e.unit_number`, p);
  });

  /** A unit got a new Samsara device that showed up as its own "unit" (named by the gateway serial): move the new device and
   *  everything it recorded onto the real unit, hide the extra entry, and remember the old device so the sync leaves it alone. */
  r.post('/api/equipment/:id/merge-samsara', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ from_id: z.string().uuid(), reason: z.string().trim().min(3) }).parse(ctx.body);
    if (b.from_id === ctx.params.id) throw badRequest('Pick a different entry.');
    const res = await tx(async (db) => {
      const to = await one(`SELECT * FROM equipment WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [ctx.params.id], db);
      const from = await one(`SELECT * FROM equipment WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [b.from_id], db);
      if (!to || !from) throw notFound();
      if (!from.samsara_vehicle_id) throw badRequest('That entry has no Samsara device.');
      if (to.samsara_vehicle_id) await db.query(`INSERT INTO samsara_vehicle_aliases (samsara_vehicle_id, equipment_id, note) VALUES ($1,$2,$3) ON CONFLICT (samsara_vehicle_id) DO NOTHING`,
        [to.samsara_vehicle_id, to.id, `old device ${to.samsara_gateway_serial || ''} replaced by ${from.samsara_gateway_serial || from.unit_number}`]);
      const moved: Record<string, number> = {};
      for (const t of ['odometer_readings', 'samsara_events', 'defects']) moved[t] = (await db.query(`UPDATE ${t} SET equipment_id = $1 WHERE equipment_id = $2`, [to.id, from.id])).rowCount ?? 0;
      // Fuel weeks: add the new device's gallons / miles to the unit's own week (the week the device was swapped has both).
      const fw = await q(`SELECT * FROM fuel_weekly WHERE equipment_id = $1`, [from.id], db);
      for (const w of fw) {
        await db.query(`INSERT INTO fuel_weekly (equipment_id, week_start, samsara_gallons, samsara_miles, idle_hours, engine_hours, fetched_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT (equipment_id, week_start) DO UPDATE SET samsara_gallons = COALESCE(fuel_weekly.samsara_gallons,0) + COALESCE(EXCLUDED.samsara_gallons,0),
            samsara_miles = COALESCE(fuel_weekly.samsara_miles,0) + COALESCE(EXCLUDED.samsara_miles,0), idle_hours = COALESCE(fuel_weekly.idle_hours,0) + COALESCE(EXCLUDED.idle_hours,0),
            engine_hours = COALESCE(fuel_weekly.engine_hours,0) + COALESCE(EXCLUDED.engine_hours,0)`,
          [to.id, w.week_start, w.samsara_gallons, w.samsara_miles, w.idle_hours, w.engine_hours, w.fetched_at]);
        await db.query(`DELETE FROM fuel_weekly WHERE equipment_id = $1 AND week_start = $2`, [from.id, w.week_start]);
      }
      moved.fuel_weeks = fw.length;
      await db.query(`UPDATE equipment SET samsara_vehicle_id = NULL, samsara_gateway_serial = NULL, deleted_at = now(), deleted_by = $2, updated_at = now(),
        notes = trim(COALESCE(notes,'') || ' · Merged into unit ' || $3 || ' (Samsara device swap)') WHERE id = $1`, [from.id, ctx.user!.id, to.unit_number]);
      await db.query(`UPDATE equipment SET samsara_vehicle_id = $2, samsara_gateway_serial = $3, samsara_gateway_model = COALESCE($4, samsara_gateway_model),
        current_odometer = GREATEST(COALESCE(current_odometer,0), COALESCE($5,0)), odometer_updated_at = GREATEST(odometer_updated_at, $6),
        current_engine_hours = COALESCE($7, current_engine_hours), fuel_pct = COALESCE($8, fuel_pct),
        last_lat = COALESCE($9, last_lat), last_lng = COALESCE($10, last_lng), last_location = COALESCE($11, last_location), location_updated_at = COALESCE($12, location_updated_at),
        updated_at = now(), updated_by = $13 WHERE id = $1`,
        [to.id, from.samsara_vehicle_id, from.samsara_gateway_serial, from.samsara_gateway_model, from.current_odometer, from.odometer_updated_at, from.current_engine_hours, from.fuel_pct,
         from.last_lat, from.last_lng, from.last_location, from.location_updated_at, ctx.user!.id]);
      await audit(db, ctx, 'equipment', to.id, 'update', { samsara_vehicle_id: to.samsara_vehicle_id, samsara_gateway_serial: to.samsara_gateway_serial },
        { samsara_vehicle_id: from.samsara_vehicle_id, samsara_gateway_serial: from.samsara_gateway_serial, merged_from: from.unit_number, moved }, b.reason);
      await audit(db, ctx, 'equipment', from.id, 'soft_delete', { unit_number: from.unit_number }, { merged_into: to.unit_number }, b.reason);
      return { unit: to.unit_number, merged: from.unit_number, moved };
    });
    await recalcPm(undefined, ctx.params.id).catch(() => null);
    return res;
  });

  r.get('/api/equipment/:id', perm('equipment.view'), async (ctx) => {
    const id = ctx.params.id;
    const eq = await one(`${EQ_LIST} WHERE e.id = $1`, [id]);
    if (!eq) throw notFound();
    // Last status change: when, who and why (shown for inactive / sold / parked units).
    eq.status_change = await one(`SELECT a.changed_at, a.reason, u.name AS changed_by_name, a.before->>'status' AS from_status
      FROM audit_log a LEFT JOIN users u ON u.id = a.changed_by
      WHERE a.table_name = 'equipment' AND a.record_id = $1 AND a.action = 'status_change' ORDER BY a.changed_at DESC LIMIT 1`, [id]);
    { const { yardCenter, milesFromYard } = await import('../services/yard.js'); const m = milesFromYard(await yardCenter(), eq); eq.miles_from_yard = m; eq.gps_away = !eq.out_at && m != null && m > 3; }
    eq.yard_ready_by_name = eq.yard_ready_by ? (await one(`SELECT name FROM users WHERE id = $1`, [eq.yard_ready_by]))?.name ?? null : null;
    const costs = hasPerm(ctx, 'costs.view');
    const [defects, workOrders, pm, checks, docs, alerts, inspections, invoices, downtime, odometer] = await Promise.all([
      q(`SELECT d.*, u.name AS reported_by_name, a.name AS assigned_to_name FROM defects d LEFT JOIN users u ON u.id = d.reported_by LEFT JOIN users a ON a.id = d.assigned_to WHERE d.equipment_id = $1 AND d.deleted_at IS NULL ORDER BY (d.status IN ('open','assigned','in_repair')) DESC, d.reported_at DESC LIMIT 200`, [id]),
      q(`SELECT w.id, w.wo_number, w.status, w.category, w.description, w.priority, w.opened_at, w.completed_at, w.labor_hours, ${costs ? 'w.total_cost_cents,' : ''} u.name AS assigned_to_name FROM work_orders w LEFT JOIN users u ON u.id = w.assigned_to WHERE w.equipment_id = $1 AND w.deleted_at IS NULL ORDER BY w.opened_at DESC LIMIT 200`, [id]),
      q(`SELECT ps.*, s.name, s.interval_miles, s.interval_days, s.interval_engine_hours FROM equipment_pm_status ps JOIN pm_schedules s ON s.id = ps.pm_schedule_id WHERE ps.equipment_id = $1 ORDER BY s.name`, [id]),
      q(`SELECT c.id, c.type, c.occurred_at, c.odometer, c.fuel_pct, c.notes, c.flagged_reasons, d.name AS driver_name, c.telegram_sent_at,
        (SELECT count(*)::int FROM files f WHERE f.linked_type = 'check_event' AND f.linked_id = c.id AND f.deleted_at IS NULL) AS photo_count,
        (SELECT count(*)::int FROM defects x WHERE x.source_id = c.id) AS damage_count FROM check_events c JOIN drivers d ON d.id = c.driver_id WHERE c.equipment_id = $1 AND c.deleted_at IS NULL ORDER BY c.occurred_at DESC LIMIT 100`, [id]),
      q(`SELECT * FROM documents WHERE owner_type = 'equipment' AND owner_id = $1 AND deleted_at IS NULL ORDER BY expires_at NULLS LAST`, [id]),
      q(`SELECT e.*, d.name AS driver_name FROM samsara_events e LEFT JOIN drivers d ON d.id = e.driver_id WHERE e.equipment_id = $1 AND e.category <> 'ignored' ORDER BY e.occurred_at DESC LIMIT 300`, [id]),
      q(`SELECT i.id, i.performed_at, i.status, i.result, i.odometer, s.name AS pm_name, u.name AS inspector_name FROM inspections i LEFT JOIN pm_schedules s ON s.id = i.pm_schedule_id JOIN users u ON u.id = i.inspector_id WHERE i.equipment_id = $1 AND i.deleted_at IS NULL ORDER BY i.performed_at DESC LIMIT 100`, [id]),
      // Every maintenance cost of this unit, kept for good (also after it is sold / inactive): outside invoices + in-house work orders.
      costs ? q(`SELECT * FROM (
          SELECT 'invoice' AS kind, i.id, i.invoice_number AS ref, i.invoice_date AS day, i.total_cents, i.parts_cents, i.labor_cents, i.tax_cents, i.other_cents, i.status,
                 i.service_type, i.service_location, i.work_description, i.parts_description, i.notes, i.odometer, v.name AS vendor_name,
                 i.invoice_number, i.invoice_date, i.work_order_id, w.wo_number, u.name AS entered_by,
                 (SELECT json_agg(json_build_object('id', f.id, 'filename', f.filename, 'mime_type', f.mime_type) ORDER BY f.uploaded_at) FROM files f
                   WHERE f.linked_type = 'invoice' AND f.linked_id = i.id AND f.deleted_at IS NULL AND f.status = 'uploaded') AS files
            FROM invoices i JOIN vendors v ON v.id = i.vendor_id LEFT JOIN work_orders w ON w.id = i.work_order_id LEFT JOIN users u ON u.id = i.created_by
            WHERE i.equipment_id = $1 AND i.deleted_at IS NULL
          UNION ALL
          SELECT 'work_order', w.id, '#' || w.wo_number, COALESCE(w.completed_at, w.opened_at)::date, COALESCE(w.total_cost_cents, 0), NULL, NULL, NULL, NULL, w.status,
                 'in_house', NULL, w.description,
                 (SELECT string_agg(p.qty::numeric(10,0) || '× ' || p.description || COALESCE(' (' || p.part_number || ')', ''), ', ') FROM work_order_parts p WHERE p.work_order_id = w.id AND p.deleted_at IS NULL),
                 w.resolution, w.odometer, 'In-house shop', NULL, NULL, NULL, w.wo_number, u.name,
                 (SELECT json_agg(json_build_object('id', f.id, 'filename', f.filename, 'mime_type', f.mime_type) ORDER BY f.uploaded_at) FROM files f
                   WHERE f.linked_type = 'work_order' AND f.linked_id = w.id AND f.deleted_at IS NULL AND f.status = 'uploaded')
            FROM work_orders w LEFT JOIN users u ON u.id = w.created_by
            WHERE w.equipment_id = $1 AND w.deleted_at IS NULL AND w.invoice_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.work_order_id = w.id AND i.deleted_at IS NULL)
        ) x ORDER BY day DESC NULLS LAST`, [id]) : Promise.resolve([]),
      q(`SELECT dp.*, COALESCE(dp.shop_name, v.name) AS where_name, COALESCE(dp.shop_address, v.address) AS where_address, COALESCE(dp.shop_phone, v.phone) AS where_phone
         FROM downtime_periods dp LEFT JOIN vendors v ON v.id = dp.vendor_id WHERE dp.equipment_id = $1 ORDER BY dp.started_at DESC LIMIT 50`, [id]),
      q(`SELECT reading, source, recorded_at, ignored_at, ignored_reason FROM odometer_readings WHERE equipment_id = $1 ORDER BY recorded_at DESC LIMIT 20`, [id]),
    ]);
    let cost = null;
    if (costs) {
      cost = await one(`
        WITH s AS (
          SELECT COALESCE((SELECT sum(total_cents) FROM invoices WHERE equipment_id = $1 AND status <> 'rejected' AND deleted_at IS NULL),0)::bigint AS invoices,
                 COALESCE((SELECT sum(total_cents) FROM invoices WHERE equipment_id = $1 AND status = 'submitted' AND deleted_at IS NULL),0)::bigint AS pending,
                 COALESCE((SELECT sum(total_cents) FROM invoices WHERE equipment_id = $1 AND status <> 'rejected' AND deleted_at IS NULL AND invoice_date >= date_trunc('year', now())),0)
                   + COALESCE((SELECT sum(total_cost_cents) FROM work_orders WHERE equipment_id = $1 AND status = 'completed' AND invoice_id IS NULL AND deleted_at IS NULL AND completed_at >= date_trunc('year', now())),0) AS this_year,
                 COALESCE((SELECT sum(total_cost_cents) FROM work_orders WHERE equipment_id = $1 AND status = 'completed' AND invoice_id IS NULL AND deleted_at IS NULL),0)::bigint AS internal,
                 (SELECT min(reading) FROM odometer_readings WHERE equipment_id = $1 AND ignored_at IS NULL) AS first_odo,
                 (SELECT max(reading) FROM odometer_readings WHERE equipment_id = $1 AND ignored_at IS NULL) AS last_odo)
        SELECT invoices, internal, pending, this_year::bigint, invoices + internal AS total, last_odo - first_odo AS miles,
               CASE WHEN last_odo - first_odo > 0 THEN round((invoices + internal)::numeric / (last_odo - first_odo), 1) END AS cents_per_mile FROM s`, [id]);
    }
    // The driver who has the truck now (or had it last): contact info + his file (license, MVR, PSP, medical, contract).
    let driverFile: any = null;
    if (!['trailer', 'reefer'].includes(eq.type) && hasPerm(ctx, 'drivers.view')) {
      const drvId = eq.current_driver_id || (await one(`SELECT driver_id FROM check_events WHERE equipment_id = $1 AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 1`, [id]))?.driver_id;
      if (drvId) {
        const driver = await one(`SELECT d.id, d.name, d.phone, d.phone2, COALESCE(d.email, u.email) AS email, d.cdl_number, d.cdl_state, d.cdl_class, d.cdl_expiry, d.medical_expiry, d.dob, d.hire_date, d.status
          FROM drivers d LEFT JOIN users u ON u.id = d.user_id WHERE d.id = $1 AND d.deleted_at IS NULL`, [drvId]);
        if (driver) driverFile = { current: !!eq.current_driver_id, driver, docs: await q(`SELECT id, doc_type, number, issued_at, expires_at, file_id, notes, created_at FROM documents WHERE owner_type = 'driver' AND owner_id = $1 AND deleted_at IS NULL`, [drvId]) };
      }
    }
    return { equipment: eq, defects, workOrders, pm, checks, documents: docs, alerts, inspections, invoices, downtime, odometer, cost, driverFile };
  });

  r.post('/api/equipment', perm('equipment.edit'), async (ctx) => {
    const b = eqSchema.parse(ctx.body);
    return tx(async (db) => {
      const row = await insertRow(db, ctx, 'equipment', { ...b, ownership: b.ownership ?? 'owned' });
      const odo = zOptInt.parse(ctx.body.current_odometer);
      if (odo) await recordOdometer(db, ctx, row.id, odo, 'manual');
      await recalcPm(db, row.id);
      return one(`SELECT * FROM equipment WHERE id = $1`, [row.id], db);
    });
  });

  r.patch('/api/equipment/:id', perm('equipment.edit'), async (ctx) => {
    const b = eqSchema.partial().parse(ctx.body);
    return tx(async (db) => {
      const row = await updateRow(db, ctx, 'equipment', ctx.params.id, b);
      if (b.type) await recalcPm(db, ctx.params.id);
      return row;
    });
  });

  r.post('/api/equipment/:id/status', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ status: z.enum(['active', 'in_shop', 'oos', 'parked', 'inactive', 'sold']), reason: z.string().trim().min(3, 'Give a reason'), shop: shopFields.optional(),
      parked_until: zOptDate, parked_where: zOptStr, effective_date: zOptDate }).parse(ctx.body);
    // Inactive / sold: the day it really happened (can be in the past). Defaults to today.
    const eff = (b.status === 'inactive' || b.status === 'sold') ? (b.effective_date || null) : null;
    if (eff && eff > new Date(Date.now() + 86400_000).toISOString().slice(0, 10)) throw badRequest('The date can\'t be in the future.');
    return tx(async (db) => {
      if (b.status === 'active') {
        const crit = await one(`SELECT count(*)::int n FROM defects WHERE equipment_id = $1 AND severity = 'critical' AND status IN ('open','assigned','in_repair') AND deleted_at IS NULL`, [ctx.params.id], db);
        if (crit.n) throw badRequest('This unit still has unresolved critical defects. Resolve them before returning it to service.');
      }
      if (b.status === 'sold' || b.status === 'inactive' || b.status === 'parked') {
        // Still checked out: check it in automatically (driver and trailer come off the truck), then change the status.
        const trip = await one(`SELECT driver_id, trailer_id, out_at FROM open_trips WHERE equipment_id = $1`, [ctx.params.id], db);
        // With a past date, the automatic check-in is dated then too (never before the check-out), so it doesn't show as today's.
        let inAt: string | undefined;
        if (trip && eff) { const t = Math.max(new Date(`${eff}T12:00:00-06:00`).getTime(), new Date(trip.out_at).getTime() + 60_000); if (t < Date.now()) inAt = new Date(t).toISOString(); }
        if (trip) await submitCheck(db, ctx, { type: 'in', equipment_id: ctx.params.id, driver_id: trip.driver_id, trailer_mode: 'bobtail', auto: true, occurred_at: inAt,
          notes: `Checked in automatically — unit set to ${b.status}: ${b.reason}` });
      }
      const row = await setEquipmentStatus(db, ctx, ctx.params.id, b.status, b.reason);
      if (b.shop && (b.status === 'in_shop' || b.status === 'oos')) {
        const open = await one(`SELECT id FROM downtime_periods WHERE equipment_id = $1 AND ended_at IS NULL`, [ctx.params.id], db);
        if (open) await applyShopFields(db, ctx, open.id, b.shop, b.reason);
      }
      if (b.status !== 'active') await db.query(`UPDATE equipment SET yard_ready = NULL, yard_note = NULL WHERE id = $1 AND (yard_ready IS NOT NULL OR yard_note IS NOT NULL)`, [ctx.params.id]);
      if (b.status === 'sold' || b.status === 'inactive') await db.query(`UPDATE equipment SET out_of_service_date = COALESCE($2::date, current_date) WHERE id = $1`, [ctx.params.id, eff]);
      else await db.query(`UPDATE equipment SET out_of_service_date = NULL WHERE id = $1 AND out_of_service_date IS NOT NULL`, [ctx.params.id]);
      // Parked details live only while parked.
      if (b.status === 'parked') await db.query(`UPDATE equipment SET parked_until = $2, parked_where = $3, parked_reason = $4 WHERE id = $1`, [ctx.params.id, b.parked_until ?? null, b.parked_where ?? null, b.reason]);
      else await db.query(`UPDATE equipment SET parked_until = NULL, parked_where = NULL, parked_reason = NULL WHERE id = $1 AND (parked_until IS NOT NULL OR parked_where IS NOT NULL OR parked_reason IS NOT NULL)`, [ctx.params.id]);
      return row;
    });
  });

  // Put a truck in the yard (checks it in from its driver if needed) and say whether it is ready to use.
  r.post('/api/equipment/:id/yard', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ ready: z.boolean(), note: zOptStr }).parse(ctx.body);
    if (!b.ready && !(b.note && b.note.trim().length >= 3)) throw badRequest('Write what it needs before it can be used.');
    return tx(async (db) => {
      const eq = await one(`SELECT id, status, type FROM equipment WHERE id = $1 AND deleted_at IS NULL`, [ctx.params.id], db);
      if (!eq) throw notFound();
      const trip = await one(`SELECT driver_id FROM open_trips WHERE equipment_id = $1`, [ctx.params.id], db);
      if (trip) await submitCheck(db, ctx, { type: 'in', equipment_id: ctx.params.id, driver_id: trip.driver_id, trailer_mode: 'bobtail', auto: true,
        notes: `Checked in to the yard — ${b.ready ? 'ready to use' : 'not ready: ' + b.note}` });
      if (eq.status !== 'active') {
        if (b.ready) {
          const crit = await one(`SELECT count(*)::int n FROM defects WHERE equipment_id = $1 AND severity = 'critical' AND status IN ('open','assigned','in_repair') AND deleted_at IS NULL`, [ctx.params.id], db);
          if (crit.n) throw badRequest('This unit still has unresolved critical defects — it can\'t be marked ready to use. Mark it "Not ready" or resolve the defects first.');
        }
        await setEquipmentStatus(db, ctx, ctx.params.id, 'active', `Back in the yard — ${b.ready ? 'ready to use' : 'not ready: ' + b.note}`);
        await db.query(`UPDATE equipment SET parked_until = NULL, parked_where = NULL, parked_reason = NULL WHERE id = $1`, [ctx.params.id]);
      }
      return one(`UPDATE equipment SET yard_ready = $2, yard_note = $3, yard_ready_at = now(), yard_ready_by = $4 WHERE id = $1 RETURNING *`,
        [ctx.params.id, b.ready, b.note?.trim() || null, ctx.user?.id ?? null], db);
    });
  });

  // ── Trailer attach / unattach (with a dated log of every pick-up and drop) ──
  const moveAt = (v?: string | null) => {
    if (!v) return new Date();
    const d = new Date(v);
    if (isNaN(d.getTime())) throw badRequest('Pick a valid date and time.');
    if (d.getTime() > Date.now() + 10 * 60_000) throw badRequest('The date can\'t be in the future.');
    return d;
  };
  r.post('/api/trailers/:id/attach', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ truck_id: z.string().uuid(), at: zOptStr, location: zOptStr, note: zOptStr }).parse(ctx.body);
    return tx((db) => attachTrailer(db, ctx, { trailerId: ctx.params.id, truckId: b.truck_id, at: moveAt(b.at), source: 'manual', location: b.location, note: b.note }));
  });
  r.post('/api/trailers/:id/unattach', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ where: z.enum(['yard', 'other']), yard_spot: zOptStr, load_status: z.enum(['loaded', 'empty']).optional().nullable(),
      location: zOptStr, at: zOptStr, note: zOptStr }).parse(ctx.body);
    if (b.where === 'other' && !(b.location && b.location.trim().length >= 2)) throw badRequest('Write where the trailer was dropped.');
    return tx(async (db) => {
      const res = await detachTrailer(db, ctx, { trailerId: ctx.params.id, at: moveAt(b.at), source: 'manual', where: b.where, yardSpot: b.yard_spot,
        loadStatus: b.load_status ?? null, location: b.location, note: b.note });
      if (!res) throw badRequest('This trailer is not attached to a truck.');
      return res;
    });
  });
  // Attach / unattach history: for a trailer (its pick-ups and drops) or for a truck (trailers it pulled).
  r.get('/api/equipment/:id/trailer-moves', perm('equipment.view'), async (ctx) => q(`SELECT m.*, tr.unit_number AS trailer_unit, tk.unit_number AS truck_unit,
      d.name AS driver_name, u.name AS by_name
    FROM trailer_moves m JOIN equipment tr ON tr.id = m.trailer_id LEFT JOIN equipment tk ON tk.id = m.truck_id
    LEFT JOIN drivers d ON d.id = m.driver_id LEFT JOIN users u ON u.id = m.created_by
    WHERE m.trailer_id = $1 OR m.truck_id = $1 ORDER BY m.at DESC, m.created_at DESC LIMIT 300`, [ctx.params.id]));

  r.post('/api/equipment/:id/odometer', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ reading: z.number().int().min(0), reason: z.string().trim().min(3, 'Give a reason') }).parse(ctx.body);
    return tx(async (db) => {
      const res = await recordOdometer(db, ctx, ctx.params.id, b.reading, 'manual', { allowLower: true });
      await recalcPm(db, ctx.params.id);
      return res;
    });
  });

  r.delete('/api/equipment/:id', perm('equipment.edit'), async (ctx) => tx((db) => softDelete(db, ctx, 'equipment', ctx.params.id, ctx.query.reason)));
  r.post('/api/equipment/:id/restore', perm('equipment.edit'), async (ctx) => tx((db) => restoreRow(db, ctx, 'equipment', ctx.params.id)));

  // ── Drivers ──
  r.get('/api/drivers', perm('drivers.view'), async (ctx) => {
    const p: unknown[] = [];
    let where = 'd.deleted_at IS NULL';
    if (ctx.query.status) { p.push(ctx.query.status); where += ` AND d.status = $${p.length}`; }
    if (ctx.query.search) { p.push(`%${ctx.query.search}%`); where += ` AND (d.name ILIKE $${p.length} OR d.phone ILIKE $${p.length} OR d.phone2 ILIKE $${p.length} OR d.email ILIKE $${p.length} OR d.employee_id ILIKE $${p.length} OR e.unit_number ILIKE $${p.length})`; }
    return q(`SELECT d.*, COALESCE(d.email, u.email) AS email, ot.equipment_id AS current_equipment_id, e.unit_number AS current_unit,
      (SELECT count(*)::int FROM samsara_events s WHERE s.driver_id = d.id AND s.category <> 'ignored' AND s.occurred_at > now() - interval '30 days') AS alerts_30d
      FROM drivers d LEFT JOIN users u ON u.id = d.user_id LEFT JOIN open_trips ot ON ot.driver_id = d.id LEFT JOIN equipment e ON e.id = ot.equipment_id
      WHERE ${where} ORDER BY d.name`, p);
  });

  r.get('/api/drivers/:id', async (ctx) => {
    const u = ctx.user;
    if (!u) throw notFound();
    if (!hasPerm(ctx, 'drivers.view') && u.driverId !== ctx.params.id) throw notFound();
    const d = await one(`SELECT d.*, COALESCE(d.email, u.email) AS email FROM drivers d LEFT JOIN users u ON u.id = d.user_id WHERE d.id = $1`, [ctx.params.id]);
    if (!d) throw notFound();
    const [checks, alerts, docs, defects] = await Promise.all([
      q(`SELECT c.*, e.unit_number FROM check_events c JOIN equipment e ON e.id = c.equipment_id WHERE c.driver_id = $1 AND c.deleted_at IS NULL ORDER BY c.occurred_at DESC LIMIT 100`, [d.id]),
      hasPerm(ctx, 'alerts.view') ? q(`SELECT s.*, e.unit_number FROM samsara_events s LEFT JOIN equipment e ON e.id = s.equipment_id WHERE s.driver_id = $1 AND s.category <> 'ignored' ORDER BY s.occurred_at DESC LIMIT 100`, [d.id]) : [],
      q(`SELECT * FROM documents WHERE owner_type = 'driver' AND owner_id = $1 AND deleted_at IS NULL ORDER BY expires_at NULLS LAST`, [d.id]),
      q(`SELECT df.*, e.unit_number FROM defects df JOIN equipment e ON e.id = df.equipment_id WHERE df.reported_by = $1 AND df.deleted_at IS NULL ORDER BY df.reported_at DESC LIMIT 50`, [d.user_id]),
    ]);
    const unit = await one(`SELECT e.unit_number, (ot.driver_id IS NOT NULL) AS current FROM equipment e LEFT JOIN open_trips ot ON ot.equipment_id = e.id AND ot.driver_id = $1 WHERE e.id = COALESCE((SELECT equipment_id FROM open_trips WHERE driver_id = $1 LIMIT 1), (SELECT equipment_id FROM check_events WHERE driver_id = $1 AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 1))`, [d.id]);
    return { driver: d, checks, alerts, documents: docs, defects, unit };
  });

  r.post('/api/drivers', perm('drivers.edit'), async (ctx) => {
    const b = driverSchema.parse(ctx.body);
    return tx((db) => insertRow(db, ctx, 'drivers', { ...b, phone: b.phone ? normPhone(b.phone) : null, phone2: b.phone2 ? normPhone(b.phone2) : null }));
  });
  r.patch('/api/drivers/:id', perm('drivers.edit'), async (ctx) => {
    const b = driverSchema.partial().parse(ctx.body);
    if (b.phone) b.phone = normPhone(b.phone);
    if (b.phone2) b.phone2 = normPhone(b.phone2);
    return tx((db) => updateRow(db, ctx, 'drivers', ctx.params.id, b));
  });
  r.delete('/api/drivers/:id', perm('drivers.edit'), async (ctx) => tx((db) => softDelete(db, ctx, 'drivers', ctx.params.id)));
  // Two records for the same person (e.g. the docs bot made a new one from his license): move everything onto this one.
  r.post('/api/drivers/:id/merge', perm('drivers.edit'), async (ctx) => {
    const b = z.object({ from_id: z.string().uuid(), name: zOptStr }).parse(ctx.body);
    if (b.from_id === ctx.params.id) throw badRequest('Pick another driver');
    const res = await tx(async (db) => {
      const to = (await db.query(`SELECT * FROM drivers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [ctx.params.id])).rows[0];
      const from = (await db.query(`SELECT * FROM drivers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [b.from_id])).rows[0];
      if (!to || !from) throw notFound('Driver not found');
      // empty fields on the kept record are filled from the other one; license details from the record that has them
      const fill: Record<string, any> = {};
      for (const k of ['phone', 'phone2', 'email', 'cdl_number', 'cdl_state', 'cdl_class', 'endorsements', 'cdl_expiry', 'medical_expiry', 'hire_date', 'dob', 'samsara_driver_id', 'driver_type', 'notes'])
        if ((to[k] == null || to[k] === '') && from[k] != null && from[k] !== '') fill[k] = from[k];
      if (b.name) fill.name = b.name.toUpperCase().replace(/\s+/g, ' ').trim();
      if (from.samsara_driver_id && fill.samsara_driver_id) await db.query(`UPDATE drivers SET samsara_driver_id = NULL WHERE id = $1`, [from.id]);
      // every table that points at the driver
      const refs = (await db.query(`SELECT c.conrelid::regclass::text AS tbl, a.attname AS col FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
          WHERE c.contype = 'f' AND c.confrelid = 'drivers'::regclass`)).rows.filter((r: any) => r.tbl !== 'tg_doc_cards');
      const moved: Record<string, number> = {};
      for (const r of refs) {
        const n = (await db.query(`UPDATE ${r.tbl} SET ${r.col} = $1 WHERE ${r.col} = $2`, [to.id, from.id])).rowCount ?? 0;
        if (n) moved[r.tbl] = n;
      }
      const docs = (await db.query(`UPDATE documents SET owner_id = $1 WHERE owner_type = 'driver' AND owner_id = $2`, [to.id, from.id])).rowCount ?? 0;
      if (docs) moved.documents = docs;
      if (Object.keys(fill).length) await updateRow(db, ctx, 'drivers', to.id, fill, { reason: 'Merged with ' + from.name });
      await softDelete(db, ctx, 'drivers', from.id, 'Same person as ' + (fill.name || to.name));
      return { id: to.id, merged: from.name, moved };
    });
    await (await import('../services/docsBot.js')).mergeDriverCards(b.from_id, ctx.params.id).catch(() => {});
    return res;
  });

  // ── Vendors ──
  const vendorSchema = z.object({ name: z.string().trim().min(2), phone: zOptStr, email: zOptStr, address: zOptStr, notes: zOptStr });
  r.get('/api/vendors', perm('invoices.view'), async () => q(`SELECT v.*, (SELECT COALESCE(sum(total_cents),0)::bigint FROM invoices i WHERE i.vendor_id = v.id AND i.status IN ('approved','paid') AND i.deleted_at IS NULL) AS spend_cents FROM vendors v WHERE v.deleted_at IS NULL ORDER BY v.name`));
  r.post('/api/vendors', perm('vendors.edit'), async (ctx) => tx((db) => insertRow(db, ctx, 'vendors', vendorSchema.parse(ctx.body))));
  r.patch('/api/vendors/:id', perm('vendors.edit'), async (ctx) => tx((db) => updateRow(db, ctx, 'vendors', ctx.params.id, vendorSchema.partial().parse(ctx.body))));
  r.delete('/api/vendors/:id', perm('vendors.edit'), async (ctx) => tx((db) => softDelete(db, ctx, 'vendors', ctx.params.id)));

  // ── Terminals ──
  r.get('/api/terminals', async (ctx) => { if (!ctx.user) return []; return q(`SELECT * FROM terminals WHERE deleted_at IS NULL ORDER BY name`); });
  const termSchema = z.object({ name: z.string().trim().min(2), address: zOptStr, timezone: z.string().optional() });
  r.post('/api/terminals', perm('settings.manage'), async (ctx) => tx((db) => insertRow(db, ctx, 'terminals', termSchema.parse(ctx.body))));
  r.patch('/api/terminals/:id', perm('settings.manage'), async (ctx) => tx((db) => updateRow(db, ctx, 'terminals', ctx.params.id, termSchema.partial().parse(ctx.body))));
}
