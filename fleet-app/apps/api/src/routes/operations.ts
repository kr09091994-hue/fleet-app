// Check in/out, status board, defects, work orders.
import crypto from 'node:crypto';
import { z } from 'zod';
import { hasPerm, perm, requireUser } from '../lib/auth.js';
import { pageParams, softDelete, updateRow, zOptDate, zOptInt, zOptNum, zOptStr } from '../lib/crud.js';
import { one, pool, q, tx } from '../lib/db.js';
import { Router, badRequest, forbidden, notFound } from '../lib/http.js';
import { checkoutBlockers, submitCheck } from '../services/checkin.js';
import { assignDefect, changeSeverity, closeDefect, createDefect, markNoRepairNeeded, markRepaired } from '../services/defects.js';
import { addPart, completeWorkOrder, createWorkOrder, recalcTotals, removePart, reopenWorkOrder, updateWorkOrder } from '../services/workorders.js';
import { getSettings } from '../services/settings.js';
import { sendCheckToTelegram } from '../integrations/telegram.js';

const SEV = z.enum(['critical', 'major', 'minor']);
const defectIn = z.object({ description: z.string().trim().min(3, 'Describe the problem'), severity: SEV, category: zOptStr, photo_ids: z.array(z.string().uuid()).optional() });

const checkSchema = z.object({
  type: z.enum(['out', 'in']),
  equipment_id: z.string().uuid(),
  trailer_id: z.string().uuid().optional().nullable(),
  trailer_mode: z.enum(['trailer', 'bobtail']).optional(),
  trailer_number: z.string().trim().max(40).optional().nullable(),
  driver_id: z.string().uuid().optional().nullable(),
  odometer: zOptInt,
  odometer_source: z.enum(['samsara', 'driver', 'samsara_corrected']).optional(),
  fuel_pct: zOptInt.refine((v) => v === null || (v >= 0 && v <= 100), '0–100'),
  def_pct: zOptInt.refine((v) => v === null || (v >= 0 && v <= 100), '0–100'),
  lat: zOptNum, lng: zOptNum,
  checklist: z.array(z.object({ item: z.string(), ok: z.boolean(), note: z.string().optional() })).optional(),
  notes: zOptStr,
  defects: z.array(defectIn).optional(),
  photo_ids: z.array(z.string().uuid()).optional(),
  photo_slots: z.array(z.object({ slot: z.string().trim().min(1).max(80), photo_ids: z.array(z.string().uuid()).max(10) })).max(30).optional(),
  client_id: z.string().uuid().optional().nullable(),
  occurred_at: z.string().datetime({ offset: true }).optional().nullable(),
  // owner-operator: our things given to him / taken back (Samsara, PrePass, ELD, plate, file folder, other)
  devices: z.array(z.object({
    item: z.enum(['samsara', 'prepass', 'eld', 'plate', 'folder', 'other']),
    action: z.enum(['give', 'none', 'returned', 'keeps']),
    id: z.string().uuid().optional().nullable(),
    label: z.string().trim().max(60).optional().nullable(),
    number: z.string().trim().max(60).optional().nullable(),
  })).max(40).optional(),
});

/** Our things the owner-operator truck still has (given, not returned yet). */
const ooHeld = (equipmentId: string | null) => q(`SELECT d.id, d.equipment_id, d.item, d.label, d.number, d.given_at, u.name AS given_by_name
  FROM oo_devices d LEFT JOIN users u ON u.id = d.given_by WHERE d.returned_at IS NULL AND ($1::uuid IS NULL OR d.equipment_id = $1) ORDER BY d.given_at`, [equipmentId]);

const DEFECT_SELECT = `SELECT d.*, e.unit_number, e.type AS equipment_type, e.status AS equipment_status,
  ru.name AS reported_by_name, au.name AS assigned_to_name, pu.name AS repaired_by_name, cu.name AS closed_by_name,
  w.wo_number, EXTRACT(EPOCH FROM (now() - d.reported_at))/3600 AS age_hours
  FROM defects d JOIN equipment e ON e.id = d.equipment_id
  LEFT JOIN users ru ON ru.id = d.reported_by LEFT JOIN users au ON au.id = d.assigned_to
  LEFT JOIN users pu ON pu.id = d.repaired_by LEFT JOIN users cu ON cu.id = d.closed_by
  LEFT JOIN work_orders w ON w.id = d.work_order_id`;

const WO_SELECT = (costs: boolean) => `SELECT w.id, w.wo_number, w.equipment_id, w.source, w.category, w.description, w.status, w.priority, w.assigned_to,
  w.opened_at, w.started_at, w.completed_at, w.odometer, w.engine_hours, w.labor_hours, w.warranty, w.warranty_type, w.warranty_provider, w.warranty_claim_number, w.warranty_status, w.warranty_filed_at,
  w.warranty_claimed_cents, w.warranty_recovered_cents, w.warranty_contact, w.warranty_notes, w.resolution, w.signed_by, w.signed_at, w.locked_at,
  w.invoice_id, w.created_at, w.created_by, w.updated_at, w.shop_vendor_id, w.shop_name, w.tg_shop_sent_at, w.tg_shop_new_sent_at, w.tg_shop_new_vendor_id,
  sv.name AS shop_vendor_name, sv.short_name AS shop_short_name, (sv.telegram_chat_id IS NOT NULL) AS shop_linked,
  (SELECT string_agg(COALESCE(NULLIF(p.part_number, ''), p.description), ', ' ORDER BY p.created_at) FROM work_order_parts p WHERE p.work_order_id = w.id AND p.deleted_at IS NULL) AS part_numbers,
  (SELECT count(*)::int FROM work_order_parts p WHERE p.work_order_id = w.id AND p.deleted_at IS NULL AND (p.warranty_months IS NOT NULL OR p.warranty_miles IS NOT NULL)) AS parts_with_warranty,
  ${costs ? `w.labor_rate_cents, w.parts_cost_cents, w.total_cost_cents, w.subtotal_cents, w.tax_mode, w.tax_value, w.tax_cents, w.fee_mode, w.fee_value, w.fee_cents,
    w.discount_mode, w.discount_value, w.discount_cents, w.calculated_total_cents, w.total_override_cents, w.total_override_reason,` : ''}
  e.unit_number, e.type AS equipment_type, u.name AS assigned_to_name, s.name AS signed_by_name, c.name AS created_by_name
  FROM work_orders w JOIN equipment e ON e.id = w.equipment_id LEFT JOIN users u ON u.id = w.assigned_to
  LEFT JOIN users s ON s.id = w.signed_by LEFT JOIN users c ON c.id = w.created_by LEFT JOIN vendors sv ON sv.id = w.shop_vendor_id`;

async function partWarranties(equipmentId: string, excludeWoId: string | null) {
  return q(`SELECT p.id, p.part_number, p.description, p.serial_number, p.supplier, p.warranty_months, p.warranty_miles,
      w.id AS work_order_id, w.wo_number, COALESCE(w.completed_at, w.opened_at)::date AS installed_on, w.odometer AS installed_odometer,
      (COALESCE(w.completed_at, w.opened_at) + make_interval(months => p.warranty_months))::date AS warranty_until,
      CASE WHEN p.warranty_miles IS NOT NULL AND w.odometer IS NOT NULL THEN w.odometer + p.warranty_miles END AS warranty_until_odometer,
      e.current_odometer
    FROM work_order_parts p JOIN work_orders w ON w.id = p.work_order_id JOIN equipment e ON e.id = w.equipment_id
    WHERE w.equipment_id = $1 AND p.deleted_at IS NULL AND w.deleted_at IS NULL AND w.status <> 'cancelled' AND ($2::uuid IS NULL OR w.id <> $2)
      AND (p.warranty_months IS NOT NULL OR p.warranty_miles IS NOT NULL)
      AND (p.warranty_months IS NULL OR COALESCE(w.completed_at, w.opened_at) + make_interval(months => p.warranty_months) >= now())
      AND (p.warranty_miles IS NULL OR w.odometer IS NULL OR e.current_odometer IS NULL OR e.current_odometer <= w.odometer + p.warranty_miles)
    ORDER BY warranty_until NULLS LAST`, [equipmentId, excludeWoId]);
}

export function registerOperations(r: Router) {
  // ── Check in / out ──
  /** Owner-operator: find his truck by number, or add it (ownership = owner-operator) so he can check out / in with it. */
  r.post('/api/checkin/owner-op-truck', perm('checkin.submit'), async (ctx) => {
    const b = z.object({ unit_number: z.string().trim().min(1, 'Type your truck number').max(30), plate: zOptStr, plate_state: zOptStr, company: zOptStr, make: zOptStr }).parse(ctx.body);
    const u = requireUser(ctx);
    const found = await one(`SELECT id, unit_number, ownership FROM equipment WHERE deleted_at IS NULL AND lower(unit_number) = lower($1)`, [b.unit_number]);
    if (found) {
      if (found.ownership !== 'owner_operator') throw badRequest(`Unit ${found.unit_number} is one of our company trucks. If your own truck has the same number, add your company name to it (e.g. "${b.unit_number}-${(b.company || 'OO').slice(0, 6).toUpperCase()}").`);
      return { id: found.id, unit_number: found.unit_number, existed: true };
    }
    const { insertRow } = await import('../lib/crud.js');
    const row = await tx((db) => insertRow(db, ctx, 'equipment', { unit_number: b.unit_number, type: 'tractor', status: 'active', ownership: 'owner_operator', unit_category: 'owner_operator',
      plate: b.plate ?? null, plate_state: b.plate_state ?? null, company: b.company ?? null, make: b.make ?? null, notes: `Owner-operator truck — added at check-in/out by ${u.name}` }));
    return { id: row.id, unit_number: row.unit_number, existed: false };
  });

  r.get('/api/checkin/blockers/:equipmentId', perm('checkin.submit'), async (ctx) => {
    const u = requireUser(ctx);
    const driverId = ctx.query.driver_id || u.driverId;
    const eq = await one(`SELECT e.id, e.unit_number, e.type, e.status, e.current_odometer, e.odometer_updated_at, e.fuel_pct, e.def_pct, e.samsara_vehicle_id, ot.driver_id AS out_driver_id, ot.trailer_id AS out_trailer_id, otr.unit_number AS out_trailer_number
      FROM equipment e LEFT JOIN open_trips ot ON ot.equipment_id = e.id LEFT JOIN equipment otr ON otr.id = ot.trailer_id WHERE e.id = $1 AND e.deleted_at IS NULL`, [ctx.params.equipmentId]);
    if (!eq) throw notFound();
    const s = await getSettings();
    return { equipment: eq, blockers: eq.out_driver_id ? [] : await checkoutBlockers(pool, eq.id, driverId), checkedOut: !!eq.out_driver_id, pretripItems: s.pretrip_items, devices: await ooHeld(eq.id) };
  });
  r.get('/api/checkin/oo-devices', perm('checkin.submit'), async () => ooHeld(null));

  r.post('/api/checkin', perm('checkin.submit'), async (ctx) => {
    const u = requireUser(ctx);
    const b = checkSchema.parse(ctx.body);
    let driverId = b.driver_id ?? u.driverId;
    if (!driverId) throw badRequest('Your login is not linked to a driver profile. Ask a manager to link it.');
    // drivers can only submit for themselves; dispatch/managers can submit on behalf of a driver
    if (driverId !== u.driverId && !hasPerm(ctx, 'checkin.viewAll')) throw forbidden('You can only check in/out for yourself.');
    const res = await tx(async (db) => {
      const out = await submitCheck(db, ctx, { ...b, driver_id: driverId!, defects: b.defects as any });
      if (!(out as any).duplicate && out?.event?.id && b.devices?.length) {
        for (const d of b.devices) {
          if (d.action === 'give') await q(`INSERT INTO oo_devices (equipment_id, item, label, number, given_at, given_by, given_check_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [b.equipment_id, d.item, d.item === 'other' ? (d.label || 'Other device') : null, d.number || null, out.event.occurred_at, u.id, out.event.id], db);
          else if (d.action === 'returned' && d.id) await q(`UPDATE oo_devices SET returned_at = $2, returned_by = $3, returned_check_id = $4 WHERE id = $1 AND equipment_id = $5 AND returned_at IS NULL`,
            [d.id, out.event.occurred_at, u.id, out.event.id, b.equipment_id], db);
        }
      }
      return out;
    });
    // Photos, damage and details go to the Telegram group right away (in the background, so the driver isn't kept waiting).
    if (res?.event?.id) sendCheckToTelegram(res.event.id).catch((e) => console.error('[telegram] check photos', (e as Error).message));
    return res;
  });

  // Photos taken at a check-in / check-out (what each one shows is in "caption").
  r.get('/api/checkin/:id/photos', perm('checkin.viewAll'), async (ctx) => {
    const files = await q(`SELECT f.id, COALESCE(f.caption, f.filename) AS filename, f.mime_type, f.caption FROM files f
      WHERE f.linked_type = 'check_event' AND f.linked_id = $1 AND f.deleted_at IS NULL AND f.status = 'uploaded' ORDER BY f.uploaded_at`, [ctx.params.id]);
    const damage = await q(`SELECT d.id, d.description, d.severity,
        COALESCE((SELECT json_agg(json_build_object('id', f.id, 'filename', f.filename, 'mime_type', f.mime_type)) FROM files f WHERE f.linked_type = 'defect' AND f.linked_id = d.id AND f.deleted_at IS NULL AND f.status = 'uploaded'), '[]') AS files
      FROM defects d WHERE d.source_id = $1 ORDER BY d.created_at`, [ctx.params.id]);
    return { files, damage };
  });
  r.post('/api/checkin/:id/telegram', perm('checkin.viewAll'), async (ctx) => ({ sent: await sendCheckToTelegram(ctx.params.id, true) }));

  // Office fix: a check-out that should have been a check-in (or the other way round). Kept in the audit log.
  r.post('/api/checkin/:id/type', perm('checkin.viewAll'), async (ctx) => {
    const b = z.object({ type: z.enum(['in', 'out']), reason: z.string().trim().min(3, 'Give a reason') }).parse(ctx.body);
    return tx(async (db) => {
      const ev = await one(`SELECT * FROM check_events WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [ctx.params.id], db);
      if (!ev) throw notFound();
      if (ev.type === b.type) return ev;
      await q(`SELECT id FROM equipment WHERE id = $1 FOR UPDATE`, [ev.equipment_id], db);
      if (b.type === 'in') {
        await db.query(`DELETE FROM open_trips WHERE check_out_id = $1`, [ev.id]);
      } else {
        const open = await one(`SELECT 1 FROM open_trips WHERE equipment_id = $1`, [ev.equipment_id], db);
        if (open) throw badRequest('This unit already has an open check-out. Check it in first.');
        await db.query(`INSERT INTO open_trips (equipment_id, check_out_id, driver_id, trailer_id, out_at) VALUES ($1,$2,$3,$4,$5)`, [ev.equipment_id, ev.id, ev.driver_id, ev.trailer_id, ev.occurred_at]);
      }
      const flags = [...(Array.isArray(ev.flagged_reasons) ? ev.flagged_reasons : []), `type_changed_to_${b.type}`];
      return updateRow(db, ctx, 'check_events', ev.id, { type: b.type, flagged_reasons: JSON.stringify(flags) }, { reason: b.reason, before: ev });
    });
  });

  // Correct the time of a check-in / check-out that was entered late (e.g. a truck set up in the app long after it went out).
  // An open trip that this check-out started gets the same time, so "out since" stays right. The change is kept in the audit log.
  r.post('/api/checkin/:id/time', perm('checkin.viewAll'), async (ctx) => {
    const b = z.object({ occurred_at: z.string().datetime({ offset: true }), reason: z.string().trim().min(3, 'Give a reason') }).parse(ctx.body);
    const at = new Date(b.occurred_at);
    if (at.getTime() > Date.now() + 10 * 60_000) throw badRequest('The time can\'t be in the future.');
    return tx(async (db) => {
      const ev = await one(`SELECT * FROM check_events WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [ctx.params.id], db);
      if (!ev) throw notFound();
      const row = await updateRow(db, ctx, 'check_events', ev.id, { occurred_at: at }, { reason: b.reason, before: ev });
      await db.query(`UPDATE open_trips SET out_at = $2 WHERE check_out_id = $1`, [ev.id, at]);
      if (ev.type === 'out' && ev.trailer_id) await db.query(`UPDATE equipment SET attached_at = $2 WHERE id = $1 AND attached_truck_id = $3`, [ev.trailer_id, at, ev.equipment_id]);
      return row;
    });
  });

  r.get('/api/checkin/events', async (ctx) => {
    const u = requireUser(ctx);
    const all = hasPerm(ctx, 'checkin.viewAll');
    if (!all && !u.driverId) throw forbidden();
    const { limit, offset } = pageParams(ctx.query);
    const p: unknown[] = [];
    const where = ['c.deleted_at IS NULL'];
    if (!all) { p.push(u.driverId); where.push(`c.driver_id = $${p.length}`); }
    if (ctx.query.equipment_id) { p.push(ctx.query.equipment_id); where.push(`c.equipment_id = $${p.length}`); }
    if (ctx.query.driver_id && all) { p.push(ctx.query.driver_id); where.push(`c.driver_id = $${p.length}`); }
    if (ctx.query.from) { p.push(ctx.query.from); where.push(`c.occurred_at >= $${p.length}::date`); }
    if (ctx.query.to) { p.push(ctx.query.to); where.push(`c.occurred_at < $${p.length}::date + 1`); }
    if (ctx.query.flagged === '1') where.push(`jsonb_array_length(c.flagged_reasons) > 0`);
    p.push(limit, offset);
    return q(`SELECT c.*, e.unit_number, t.unit_number AS trailer_number, d.name AS driver_name
      FROM check_events c JOIN equipment e ON e.id = c.equipment_id LEFT JOIN equipment t ON t.id = c.trailer_id JOIN drivers d ON d.id = c.driver_id
      WHERE ${where.join(' AND ')} ORDER BY c.occurred_at DESC LIMIT $${p.length - 1} OFFSET $${p.length}`, p);
  });

  r.get('/api/checkin/mine', async (ctx) => {
    const u = requireUser(ctx);
    if (!u.driverId) return { trip: null, recent: [] };
    const trip = await one(`SELECT t.*, e.unit_number, e.current_odometer, e.fuel_pct, tr.unit_number AS trailer_number FROM open_trips t JOIN equipment e ON e.id = t.equipment_id LEFT JOIN equipment tr ON tr.id = t.trailer_id WHERE t.driver_id = $1`, [u.driverId]);
    const recent = await q(`SELECT c.id, c.type, c.occurred_at, c.odometer, e.unit_number FROM check_events c JOIN equipment e ON e.id = c.equipment_id WHERE c.driver_id = $1 AND c.deleted_at IS NULL ORDER BY c.occurred_at DESC LIMIT 10`, [u.driverId]);
    return { trip, recent };
  });

  r.get('/api/board', perm('board.view'), async (ctx) => {
    const s = await getSettings();
    const { yardCenter, boardStatus } = await import('../services/yard.js');
    const yard = await yardCenter();
    const rows = await q(`SELECT e.id, e.unit_number, e.type, e.status, e.current_odometer, e.fuel_pct, e.last_location, e.last_lat, e.last_lng, e.location_updated_at, e.terminal_id,
        ot.out_at, d.name AS driver_name, d.phone AS driver_phone, tr.unit_number AS trailer_number,
        EXTRACT(EPOCH FROM (now() - ot.out_at))/3600 AS hours_out,
        (SELECT count(*)::int FROM defects x WHERE x.equipment_id = e.id AND x.status IN ('open','assigned','in_repair') AND x.deleted_at IS NULL) AS open_defects
      FROM equipment e LEFT JOIN open_trips ot ON ot.equipment_id = e.id LEFT JOIN drivers d ON d.id = ot.driver_id LEFT JOIN equipment tr ON tr.id = ot.trailer_id
      WHERE e.deleted_at IS NULL AND e.status NOT IN ('sold','inactive') ORDER BY e.unit_number`);
    return rows.map((x) => ({ ...x, board_status: boardStatus(x, yard), too_long: x.hours_out > s.out_too_long_hours }));
  });

  // ── Defects ──
  r.get('/api/defects', async (ctx) => {
    const u = requireUser(ctx);
    const all = hasPerm(ctx, 'defects.viewAll');
    const p: unknown[] = []; const where = ['d.deleted_at IS NULL'];
    if (!all) { p.push(u.id); where.push(`d.reported_by = $${p.length}`); }
    const st = ctx.query.status || 'active';
    if (st === 'active') where.push(`d.status IN ('open','assigned','in_repair')`);
    else if (st !== 'all') { p.push(st.split(',')); where.push(`d.status = ANY($${p.length}::text[])`); }
    if (ctx.query.severity) { p.push(ctx.query.severity.split(',')); where.push(`d.severity = ANY($${p.length}::text[])`); }
    if (ctx.query.equipment_id) { p.push(ctx.query.equipment_id); where.push(`d.equipment_id = $${p.length}`); }
    if (ctx.query.assigned_to === 'me') { p.push(u.id); where.push(`d.assigned_to = $${p.length}`); }
    if (ctx.query.search) { p.push(`%${ctx.query.search}%`); where.push(`(d.description ILIKE $${p.length} OR e.unit_number ILIKE $${p.length})`); }
    return q(`${DEFECT_SELECT} WHERE ${where.join(' AND ')} ORDER BY CASE d.severity WHEN 'critical' THEN 0 WHEN 'major' THEN 1 ELSE 2 END, d.reported_at DESC LIMIT 500`, p);
  });

  r.get('/api/defects/:id', async (ctx) => {
    const u = requireUser(ctx);
    const d = await one(`${DEFECT_SELECT} WHERE d.id = $1`, [ctx.params.id]);
    if (!d || (!hasPerm(ctx, 'defects.viewAll') && d.reported_by !== u.id)) throw notFound();
    const photos = await q(`SELECT id, filename, mime_type FROM files WHERE linked_type = 'defect' AND linked_id = $1 AND deleted_at IS NULL AND status = 'uploaded'`, [d.id]);
    return { ...d, photos };
  });

  /** Add photos to a defect that was already reported (the reporter or the office / shop). */
  r.post('/api/defects/:id/photos', perm('defects.report'), async (ctx) => {
    const u = requireUser(ctx);
    const b = z.object({ photo_ids: z.array(z.string().uuid()).min(1).max(20) }).parse(ctx.body);
    const d = await one(`SELECT id, reported_by FROM defects WHERE id = $1`, [ctx.params.id]);
    if (!d || (!hasPerm(ctx, 'defects.viewAll') && !hasPerm(ctx, 'defects.resolve') && d.reported_by !== u.id)) throw notFound();
    const linked = await q(`UPDATE files SET linked_type = 'defect', linked_id = $1 WHERE id = ANY($2::uuid[]) AND linked_id IS NULL AND uploaded_by = $3 RETURNING id`, [d.id, b.photo_ids, u.id]);
    return { added: linked.length };
  });

  r.post('/api/defects', perm('defects.report'), async (ctx) => {
    const b = defectIn.extend({ equipment_id: z.string().uuid(), client_id: z.string().uuid().optional().nullable() }).parse(ctx.body);
    return tx((db) => createDefect(db, ctx, { ...b, source: 'manual', category: b.category ?? 'other' }));
  });

  r.post('/api/defects/:id/assign', perm('defects.resolve'), async (ctx) => {
    const b = z.object({ user_id: z.string().uuid().nullable() }).parse(ctx.body);
    return tx((db) => assignDefect(db, ctx, ctx.params.id, b.user_id));
  });
  r.post('/api/defects/:id/repaired', perm('defects.resolve'), async (ctx) => {
    const b = z.object({ notes: z.string(), work_order_id: z.string().uuid().optional().nullable() }).parse(ctx.body);
    return tx((db) => markRepaired(db, ctx, ctx.params.id, b.notes, b.work_order_id));
  });
  r.post('/api/defects/:id/no-repair', perm('defects.resolve'), async (ctx) => {
    const b = z.object({ reason: z.string() }).parse(ctx.body);
    return tx((db) => markNoRepairNeeded(db, ctx, ctx.params.id, b.reason));
  });
  r.post('/api/defects/:id/close', perm('defects.resolve'), async (ctx) => {
    const b = z.object({ note: zOptStr }).parse(ctx.body || {});
    return tx((db) => closeDefect(db, ctx, ctx.params.id, b.note ?? undefined));
  });
  r.post('/api/defects/:id/severity', perm('defects.resolve'), async (ctx) => {
    const b = z.object({ severity: SEV, reason: z.string().default('') }).parse(ctx.body);
    return tx((db) => changeSeverity(db, ctx, ctx.params.id, b.severity, b.reason));
  });

  // ── Work orders ──
  const woSchema = z.object({
    equipment_id: z.string().uuid(),
    source: z.enum(['defect', 'pm', 'fault_code', 'manual', 'alert']).optional(),
    category: z.string().trim().max(40).optional(),
    description: z.string().trim().min(3, 'Describe the work'),
    priority: z.enum(['urgent', 'high', 'normal', 'low']).optional(),
    assigned_to: z.string().uuid().optional().nullable(),
    odometer: zOptInt, engine_hours: zOptNum,
    labor_rate_cents: z.number().int().min(0).optional(),
    warranty: z.boolean().optional(),
    defect_ids: z.array(z.string().uuid()).optional(),
    client_id: z.string().uuid().optional().nullable(),
    shop_vendor_id: z.string().uuid().optional().nullable(),          // the repair shop (a vendor); empty = Other
    shop_name: z.string().trim().max(120).optional().nullable(),      // name typed for "Other"
  });

  r.get('/api/work-orders', perm('workorders.view'), async (ctx) => {
    const costs = hasPerm(ctx, 'costs.view');
    const p: unknown[] = []; const where = ['w.deleted_at IS NULL'];
    const st = ctx.query.status || 'active';
    if (st === 'active') where.push(`w.status IN ('open','in_progress','waiting_parts')`);
    else if (st !== 'all') { p.push(st.split(',')); where.push(`w.status = ANY($${p.length}::text[])`); }
    if (ctx.query.equipment_id) { p.push(ctx.query.equipment_id); where.push(`w.equipment_id = $${p.length}`); }
    if (ctx.query.warranty === '1') where.push(`w.warranty`);
    if (ctx.query.warranty === 'open') where.push(`w.warranty AND COALESCE(w.warranty_status, 'not_filed') NOT IN ('paid','denied')`);
    if (ctx.query.assigned_to === 'me') { p.push(ctx.user!.id); where.push(`w.assigned_to = $${p.length}`); }
    if (ctx.query.category) { p.push(ctx.query.category); where.push(`w.category = $${p.length}`); }
    if (ctx.query.from) { p.push(ctx.query.from); where.push(`w.opened_at >= $${p.length}::date`); }
    if (ctx.query.to) { p.push(ctx.query.to); where.push(`w.opened_at < $${p.length}::date + 1`); }
    if (ctx.query.search) { p.push(`%${ctx.query.search}%`, ctx.query.search.replace(/^#/, '')); where.push(`(w.description ILIKE $${p.length - 1} OR e.unit_number ILIKE $${p.length - 1} OR w.wo_number::text = $${p.length} OR w.warranty_claim_number ILIKE $${p.length - 1}
      OR EXISTS (SELECT 1 FROM work_order_parts sp WHERE sp.work_order_id = w.id AND sp.deleted_at IS NULL AND (sp.part_number ILIKE $${p.length - 1} OR sp.serial_number ILIKE $${p.length - 1} OR sp.description ILIKE $${p.length - 1})))`); }
    return q(`${WO_SELECT(costs)} WHERE ${where.join(' AND ')} ORDER BY CASE w.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, w.opened_at DESC LIMIT 500`, p);
  });

  // (before /:id so the router does not read 'ai-status' as an id)
  r.get('/api/work-orders/ai-status', perm('workorders.edit'), async () => ({ enabled: (await import('../integrations/ai.js')).aiEnabled() }));
  r.get('/api/work-orders/:id', perm('workorders.view'), async (ctx) => {
    const costs = hasPerm(ctx, 'costs.view');
    const wo = await one(`${WO_SELECT(costs)} WHERE w.id = $1`, [ctx.params.id]);
    if (!wo) throw notFound();
    const [parts, defects, invoice] = await Promise.all([
      costs ? q(`SELECT * FROM work_order_parts WHERE work_order_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [wo.id]) : q(`SELECT id, part_number, description, qty FROM work_order_parts WHERE work_order_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [wo.id]),
      q(`SELECT id, description, severity, status FROM defects WHERE work_order_id = $1 AND deleted_at IS NULL`, [wo.id]),
      wo.invoice_id && costs ? one(`SELECT i.id, i.invoice_number, i.total_cents, i.status, v.name AS vendor_name FROM invoices i JOIN vendors v ON v.id = i.vendor_id WHERE i.id = $1`, [wo.invoice_id]) : null,
    ]);
    const unitWarranties = await partWarranties(wo.equipment_id, wo.id);
    const files = await q(`SELECT id, filename, mime_type, uploaded_at FROM files WHERE linked_type = 'work_order' AND linked_id = $1 AND deleted_at IS NULL ORDER BY uploaded_at`, [wo.id]);
    return { ...wo, parts, defects, invoice, unit_warranties: unitWarranties, files };
  });

  r.post('/api/work-orders', perm('workorders.edit'), async (ctx) => {
    const b = woSchema.parse(ctx.body);
    const wo = await tx((db) => createWorkOrder(db, ctx, { ...b, source: b.source ?? (b.defect_ids?.length ? 'defect' : 'manual') }));
    // given to a shop → send the job to the shop's Telegram group
    if (wo?.shop_vendor_id) import('../integrations/telegram.js').then((t) => t.sendWorkOrderToShop(wo.id, false, 'new')).catch(() => {});
    return wo;
  });

  r.patch('/api/work-orders/:id', perm('workorders.edit'), async (ctx) => {
    const b = woSchema.omit({ equipment_id: true, defect_ids: true, client_id: true }).partial()
      .extend({ status: z.enum(['open', 'in_progress', 'waiting_parts', 'cancelled']).optional(), labor_hours: zOptNum, invoice_id: z.string().uuid().optional().nullable() }).parse(ctx.body);
    if (!hasPerm(ctx, 'costs.view')) delete (b as any).labor_rate_cents;
    // only change what was actually sent (empty optional numbers would otherwise blank labor hours / odometer)
    const sent = (ctx.body && typeof ctx.body === 'object') ? ctx.body as Record<string, unknown> : {};
    for (const k of Object.keys(b)) if (!(k in sent)) delete (b as any)[k];
    if ('labor_hours' in b && b.labor_hours == null) (b as any).labor_hours = 0;
    if (b.shop_vendor_id) b.shop_name = null;
    const wo = await tx((db) => updateWorkOrder(db, ctx, ctx.params.id, b));
    // shop picked (or changed) → send the job to that shop's Telegram group (once per shop)
    if (b.shop_vendor_id) import('../integrations/telegram.js').then((t) => t.sendWorkOrderToShop(ctx.params.id, false, 'new')).catch(() => {});
    return wo;
  });

  r.post('/api/work-orders/:id/parts', perm('workorders.edit'), async (ctx) => {
    const b = z.object({ part_number: zOptStr, description: z.string().trim().min(1), qty: z.number().positive().default(1), unit_cost_cents: z.number().int().min(0).default(0),
      serial_number: zOptStr, supplier: zOptStr, warranty_months: zOptInt, warranty_miles: zOptInt }).parse(ctx.body);
    return tx((db) => addPart(db, ctx, ctx.params.id, b));
  });
  // Taxes, fees, discounts and a hand-typed total. Allowed even after the work order is completed (bills come in later).
  r.patch('/api/work-orders/:id/totals', perm('workorders.edit'), async (ctx) => {
    if (!hasPerm(ctx, 'costs.view')) throw forbidden('You cannot see or change costs.');
    const mode = z.enum(['pct', 'amt']).optional();
    const val = z.number().min(0).max(10_000_000).optional();
    const b = z.object({ tax_mode: mode, tax_value: val, fee_mode: mode, fee_value: val, discount_mode: mode, discount_value: val,
      total_override_cents: z.number().int().min(0).optional().nullable(), total_override_reason: zOptStr }).parse(ctx.body);
    if (b.total_override_cents != null && !(b.total_override_reason || '').trim()) throw badRequest('Write why the total was changed.');
    if (b.total_override_cents === null) b.total_override_reason = null;
    return tx(async (db) => {
      const row = await updateRow(db, ctx, 'work_orders', ctx.params.id, b, { reason: b.total_override_cents != null ? `Total changed by hand: ${b.total_override_reason}` : 'Taxes / fees / discounts updated' });
      await recalcTotals(db, ctx.params.id);
      return row;
    });
  });
  // Warranty claim: can be updated even after the work order is completed and locked (claims are paid later).
  r.patch('/api/work-orders/:id/warranty', perm('workorders.edit'), async (ctx) => {
    const b = z.object({
      warranty: z.boolean().optional(),
      warranty_type: z.enum(['oem', 'extended', 'parts', 'shop_workmanship', 'other']).optional().nullable(),
      warranty_provider: zOptStr, warranty_claim_number: zOptStr, warranty_contact: zOptStr, warranty_notes: zOptStr,
      warranty_status: z.enum(['not_filed', 'filed', 'in_review', 'approved', 'denied', 'paid']).optional().nullable(),
      warranty_filed_at: zOptDate,
      warranty_claimed_cents: z.number().int().min(0).optional().nullable(),
      warranty_recovered_cents: z.number().int().min(0).optional().nullable(),
    }).parse(ctx.body);
    return tx((db) => updateRow(db, ctx, 'work_orders', ctx.params.id, b, { reason: 'Warranty claim updated' }));
  });
  r.patch('/api/work-orders/:id/parts/:partId/warranty', perm('workorders.edit'), async (ctx) => {
    const b = z.object({ part_number: zOptStr, serial_number: zOptStr, supplier: zOptStr, warranty_months: zOptInt, warranty_miles: zOptInt }).parse(ctx.body);
    return tx(async (db) => {
      const p = await one(`SELECT id FROM work_order_parts WHERE id = $1 AND work_order_id = $2 AND deleted_at IS NULL`, [ctx.params.partId, ctx.params.id], db);
      if (!p) throw badRequest('Part not found');
      return updateRow(db, ctx, 'work_order_parts', p.id, b);
    });
  });
  // Parts on a unit that are still under warranty (by time and/or miles).
  r.get('/api/equipment/:id/part-warranties', perm('workorders.view'), async (ctx) => partWarranties(ctx.params.id, null));

  r.delete('/api/work-orders/:id/parts/:partId', perm('workorders.edit'), async (ctx) => tx((db) => removePart(db, ctx, ctx.params.id, ctx.params.partId).then(() => ({ ok: true }))));

  // ── 🤖 AI auto-fill: read the shop invoice / repair order (PDF or photo) or the mechanic's notes, show a preview, then apply ──
  r.post('/api/work-orders/:id/ai-read', perm('workorders.edit'), async (ctx) => {
    const { readWorkOrder, aiEnabled } = await import('../integrations/ai.js');
    if (!aiEnabled()) throw badRequest('The AI reader is not set up yet — add the ANTHROPIC_API_KEY variable in Railway.');
    const b = z.object({ file_id: z.string().uuid().optional().nullable(), text: z.string().trim().max(8000).optional().nullable() }).parse(ctx.body);
    const wo = await one(`SELECT w.*, e.unit_number, e.vin AS unit_vin FROM work_orders w JOIN equipment e ON e.id = w.equipment_id WHERE w.id = $1 AND w.deleted_at IS NULL`, [ctx.params.id]);
    if (!wo) throw notFound();
    let x;
    if (b.file_id) {
      const f = await one(`SELECT * FROM files WHERE id = $1 AND deleted_at IS NULL AND status = 'uploaded'`, [b.file_id]);
      if (!f) throw badRequest('File not found.');
      if (!/^(application\/pdf|image\/(jpeg|jpg|png|webp|gif))$/.test(f.mime_type)) throw badRequest('Upload a PDF or a photo (JPG / PNG).');
      const { readStored } = await import('../lib/storage.js');
      const data = await readStored(f.storage_key);
      if (data.length > 30_000_000) throw badRequest('The file is too big for the AI reader (max 30 MB).');
      if (f.mime_type !== 'application/pdf' && data.length > 5_000_000) throw badRequest('The photo is too big (max 5 MB). Take it again smaller, or upload a PDF.');
      x = await readWorkOrder({ data, mime: f.mime_type });
    } else if (b.text && b.text.length >= 5) x = await readWorkOrder({ text: b.text });
    else throw badRequest('Upload a PDF / photo, or write what was done.');
    // Is the document about this truck?
    const norm = (v: string | null) => (v || '').toUpperCase().replace(/^(UNIT|TRUCK|TRAILER|TRACTOR|#|NO\.?)\s*/i, '').replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
    const unitMismatch = (x.unit_number && norm(x.unit_number) !== norm(wo.unit_number)) ? x.unit_number
      : (x.vin && wo.unit_vin && x.vin.replace(/\s/g, '').toUpperCase().slice(-6) !== String(wo.unit_vin).toUpperCase().slice(-6)) ? `VIN …${x.vin.slice(-6)}` : null;
    // Parts already on this work order (same part # or same name).
    const existing = await q(`SELECT part_number, description FROM work_order_parts WHERE work_order_id = $1 AND deleted_at IS NULL`, [wo.id]);
    const key = (v: string | null) => (v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const parts = x.parts.map((p) => ({ ...p, duplicate: existing.some((e: any) => (p.part_number && key(e.part_number) === key(p.part_number)) || key(e.description) === key(p.description)) }));
    // Price check: every part, labor and fee against the market and what we paid before.
    const { checkItems } = await import('../services/repairPrices.js');
    const lines = [
      ...parts.map((p) => ({ kind: 'part' as const, description: p.description, category: p.category, qty: p.qty, unit_cents: p.unit_price != null ? Math.round(p.unit_price * 100) : null, amount_cents: p.amount != null ? Math.round(p.amount * 100) : null })),
      ...(x.labor.length ? x.labor.map((l) => ({ kind: 'labor' as const, description: l.description, category: 'labor_shop', qty: l.hours, unit_cents: l.rate != null ? Math.round(l.rate * 100) : null, amount_cents: l.amount != null ? Math.round(l.amount * 100) : null }))
        : x.labor_hours ? [{ kind: 'labor' as const, description: 'Labor', category: 'labor_shop', qty: x.labor_hours, unit_cents: x.labor_rate != null ? Math.round(x.labor_rate * 100) : null, amount_cents: x.labor_total != null ? Math.round(x.labor_total * 100) : null }] : []),
    ].filter((l) => l.unit_cents != null || l.amount_cents != null);
    const check = lines.length ? await checkItems(lines, { service_type: 'shop' }) : null;
    const oil = x.oil_change ? await one(`SELECT ps.last_done_at, ps.last_done_odometer FROM equipment_pm_status ps JOIN pm_schedules s ON s.id = ps.pm_schedule_id AND s.active AND s.deleted_at IS NULL
      WHERE ps.equipment_id = $1 AND s.name ILIKE 'oil%' ORDER BY s.notify_telegram DESC LIMIT 1`, [wo.equipment_id]) : null;
    return { ...x, parts, unit_mismatch: unitMismatch, this_unit: wo.unit_number, check, oil_schedule: !!oil, oil_last: oil };
  });

  r.post('/api/work-orders/:id/ai-apply', perm('workorders.edit'), async (ctx) => {
    const b = z.object({
      file_id: z.string().uuid().optional().nullable(),
      description: zOptStr, category: z.string().trim().max(40).optional().nullable(),
      odometer: zOptInt, engine_hours: zOptNum, labor_hours: zOptNum, labor_rate_cents: z.number().int().min(0).optional().nullable(),
      tax_cents: z.number().int().min(0).optional().nullable(), fee_cents: z.number().int().min(0).optional().nullable(), discount_cents: z.number().int().min(0).optional().nullable(),
      warranty: z.boolean().optional(),
      parts: z.array(z.object({ description: z.string().trim().min(1).max(300), part_number: zOptStr, serial_number: zOptStr, supplier: zOptStr,
        qty: z.number().positive().max(100000).default(1), unit_cost_cents: z.number().int().min(0).default(0), warranty_months: zOptInt, warranty_miles: zOptInt })).max(60).default([]),
    }).parse(ctx.body);
    const costs = hasPerm(ctx, 'costs.view');
    return tx(async (db) => {
      const wo = await one(`SELECT * FROM work_orders WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [ctx.params.id], db);
      if (!wo) throw notFound();
      const patch: any = {};
      if (b.description) patch.description = b.description;
      if (b.category) patch.category = b.category;
      if (b.odometer != null) patch.odometer = b.odometer;
      if (b.engine_hours != null) patch.engine_hours = b.engine_hours;
      if (b.labor_hours != null) patch.labor_hours = b.labor_hours;
      if (costs && b.labor_rate_cents != null) patch.labor_rate_cents = b.labor_rate_cents;
      if (b.warranty) patch.warranty = true;
      if (Object.keys(patch).length) await updateWorkOrder(db, ctx, wo.id, patch);
      for (const p of b.parts) await addPart(db, ctx, wo.id, { ...p, unit_cost_cents: costs ? p.unit_cost_cents : 0 });
      if (costs && (b.tax_cents != null || b.fee_cents != null || b.discount_cents != null)) {
        const t: any = {};
        if (b.tax_cents != null) { t.tax_mode = 'amt'; t.tax_value = b.tax_cents / 100; }
        if (b.fee_cents != null) { t.fee_mode = 'amt'; t.fee_value = b.fee_cents / 100; }
        if (b.discount_cents != null) { t.discount_mode = 'amt'; t.discount_value = b.discount_cents / 100; }
        await updateRow(db, ctx, 'work_orders', wo.id, t, { reason: 'Taxes / fees / discounts filled by AI' });
        await recalcTotals(db, wo.id);
      }
      // A real mileage from the shop paper also updates the truck (only if higher than what the app has).
      if (b.odometer != null) {
        const cur = await one(`SELECT current_odometer FROM equipment WHERE id = $1`, [wo.equipment_id], db);
        if (cur?.current_odometer == null || b.odometer > cur.current_odometer) {
          const { recordOdometer } = await import('../services/equipment.js');
          await recordOdometer(db, ctx, wo.equipment_id, b.odometer, 'work_order');
        }
      }
      if (b.file_id) await db.query(`UPDATE files SET linked_type = 'work_order', linked_id = $1 WHERE id = $2 AND (linked_id IS NULL OR linked_type = 'work_order')`, [wo.id, b.file_id]);
      return one(`SELECT * FROM work_orders WHERE id = $1`, [wo.id], db);
    });
  });

  r.post('/api/work-orders/:id/complete', perm('workorders.edit'), async (ctx) => {
    const b = z.object({ resolution: z.string(), signature_name: z.string(), signature_file_id: z.string().uuid().optional().nullable(), labor_hours: zOptNum, odometer: zOptInt }).parse(ctx.body);
    const done = await tx((db) => completeWorkOrder(db, ctx, ctx.params.id, b));
    // tell the repair shop's Telegram group (in the background; never blocks signing)
    import('../integrations/telegram.js').then((t) => t.sendWorkOrderToShop(ctx.params.id, false, 'done')).catch(() => {});
    return done;
  });
  r.post('/api/work-orders/:id/send-to-shop', perm('workorders.edit'), async (ctx) => {
    const { sendWorkOrderToShop } = await import('../integrations/telegram.js');
    const r2 = await sendWorkOrderToShop(ctx.params.id, true);
    if (!r2.sent) throw badRequest(r2.reason || 'Could not send.');
    return r2;
  });
  // Repair shops for the work order "Shop" picker (ITTR first), plus their Telegram group link.
  r.get('/api/shops', perm('workorders.view'), async () => {
    const { shopLabel } = await import('../integrations/telegram.js');
    const rows = await q(`SELECT id, name, short_name, telegram_chat_name, tg_linked_at, (telegram_chat_id IS NOT NULL) AS linked FROM vendors WHERE deleted_at IS NULL
      ORDER BY (short_name = 'ITTR') DESC NULLS LAST, lower(name)`);
    return rows.map((v: any) => ({ ...v, label: shopLabel(v) }));
  });
  r.post('/api/shops/:id/link-code', perm('settings.manage'), async (ctx) => {
    const code = String(crypto.randomInt(100000, 999999));
    const v = await one(`UPDATE vendors SET tg_link_code = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [ctx.params.id, code]);
    if (!v) throw notFound();
    const { shopBotUsername } = await import('../integrations/telegram.js');
    return { code, bot: await shopBotUsername() };
  });
  r.post('/api/shops/:id/unlink', perm('settings.manage'), async (ctx) => {
    await q(`UPDATE vendors SET telegram_chat_id = NULL, telegram_chat_name = NULL, tg_linked_at = NULL WHERE id = $1`, [ctx.params.id]);
    return { ok: true };
  });
  r.post('/api/work-orders/:id/reopen', perm('workorders.reopen'), async (ctx) => {
    const b = z.object({ reason: z.string() }).parse(ctx.body);
    return tx((db) => reopenWorkOrder(db, ctx, ctx.params.id, b.reason));
  });
  r.post('/api/work-orders/:id/link-defect', perm('workorders.edit'), async (ctx) => {
    const b = z.object({ defect_id: z.string().uuid() }).parse(ctx.body);
    return tx(async (db) => {
      const wo = await one(`SELECT equipment_id FROM work_orders WHERE id = $1`, [ctx.params.id], db);
      const df = await one(`SELECT equipment_id FROM defects WHERE id = $1`, [b.defect_id], db);
      if (!wo || !df || wo.equipment_id !== df.equipment_id) throw badRequest('Defect and work order must be for the same unit.');
      return updateRow(db, ctx, 'defects', b.defect_id, { work_order_id: ctx.params.id });
    });
  });
  r.delete('/api/work-orders/:id', perm('costs.manage'), async (ctx) => {
    if (!String(ctx.query.reason || '').trim()) throw badRequest('Give a reason for deleting it.');
    return tx((db) => softDelete(db, ctx, 'work_orders', ctx.params.id, ctx.query.reason));
  });
}
