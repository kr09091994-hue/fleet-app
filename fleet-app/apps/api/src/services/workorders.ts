// Work orders: internal repairs with parts + labor, sign-off and locking.
import { audit } from '../lib/audit.js';
import { Db, one, q } from '../lib/db.js';
import { Ctx, badRequest, conflict } from '../lib/http.js';
import { getForUpdate, insertRow, updateRow } from '../lib/crud.js';
import { notifyUsers } from '../lib/notify.js';
import { reconcileOos, recordOdometer, setEquipmentStatus } from './equipment.js';

type C = Pick<Ctx, 'user' | 'ip'> | null;

export async function createWorkOrder(db: Db, ctx: C, d: any) {
  if (d.client_id) {
    const ex = await one(`SELECT * FROM work_orders WHERE client_id = $1`, [d.client_id], db);
    if (ex) return ex;
  }
  const wo = await insertRow(db, ctx, 'work_orders', {
    equipment_id: d.equipment_id, source: d.source || 'manual', category: d.category || 'other', description: d.description,
    priority: d.priority || 'normal', assigned_to: d.assigned_to || null, odometer: d.odometer ?? null,
    engine_hours: d.engine_hours ?? null, labor_rate_cents: d.labor_rate_cents ?? 0, warranty: !!d.warranty, client_id: d.client_id ?? null,
    shop_vendor_id: d.shop_vendor_id || null, shop_name: d.shop_vendor_id ? null : (d.shop_name || null),
  });
  if (d.odometer) await recordOdometer(db, ctx, d.equipment_id, d.odometer, 'work_order');
  if (Array.isArray(d.defect_ids) && d.defect_ids.length) {
    for (const id of d.defect_ids) {
      const before = await getForUpdate(db, 'defects', id);
      if (before.equipment_id !== d.equipment_id) throw badRequest('Defect belongs to a different unit.');
      await updateRow(db, ctx, 'defects', id, { work_order_id: wo.id, status: before.status === 'open' ? 'assigned' : before.status, assigned_to: before.assigned_to ?? d.assigned_to ?? null }, { before });
    }
  }
  if (d.assigned_to && d.assigned_to !== ctx?.user?.id) {
    const eq = await one(`SELECT unit_number FROM equipment WHERE id = $1`, [d.equipment_id], db);
    await notifyUsers([d.assigned_to], { type: 'wo_assigned', title: `WO #${wo.wo_number} assigned to you`, body: `Unit ${eq?.unit_number}: ${d.description}`, link: `/work-orders/${wo.id}` }, db);
  }
  return wo;
}

async function assertEditable(db: Db, id: string) {
  const wo = await getForUpdate(db, 'work_orders', id);
  if (wo.locked_at) throw conflict('This work order is completed and locked. A manager must reopen it to make changes.');
  return wo;
}

/**
 * Totals: subtotal = parts + labor; then + taxes + fees − discounts (each a % of the subtotal or a $ amount).
 * If someone typed in the total by hand (total_override_cents), that is the total.
 */
export async function recalcTotals(db: Db, id: string) {
  await q(
    `WITH s AS (
        SELECT w.id,
          COALESCE((SELECT round(sum(qty * unit_cost_cents))::int FROM work_order_parts p WHERE p.work_order_id = w.id AND p.deleted_at IS NULL), 0) AS parts,
          round(w.labor_hours * w.labor_rate_cents)::int AS labor
        FROM work_orders w WHERE w.id = $1),
      c AS (
        SELECT s.id, s.parts, s.parts + s.labor AS sub,
          CASE WHEN w.tax_mode = 'pct' THEN round((s.parts + s.labor) * w.tax_value / 100) ELSE round(w.tax_value * 100) END::int AS tax,
          CASE WHEN w.fee_mode = 'pct' THEN round((s.parts + s.labor) * w.fee_value / 100) ELSE round(w.fee_value * 100) END::int AS fee,
          CASE WHEN w.discount_mode = 'pct' THEN round((s.parts + s.labor) * w.discount_value / 100) ELSE round(w.discount_value * 100) END::int AS disc
        FROM s JOIN work_orders w ON w.id = s.id)
     UPDATE work_orders w SET parts_cost_cents = c.parts, subtotal_cents = c.sub, tax_cents = c.tax, fee_cents = c.fee, discount_cents = c.disc,
        calculated_total_cents = GREATEST(c.sub + c.tax + c.fee - c.disc, 0),
        total_cost_cents = COALESCE(w.total_override_cents, GREATEST(c.sub + c.tax + c.fee - c.disc, 0))
     FROM c WHERE w.id = c.id`, [id], db);
}

export async function updateWorkOrder(db: Db, ctx: C, id: string, patch: any) {
  const before = await assertEditable(db, id);
  const p: any = { ...patch };
  if (p.status === 'completed') throw badRequest('Use "Complete & sign" to finish a work order.');
  if (p.status === 'in_progress' && !before.started_at) p.started_at = new Date();
  const after = await updateRow(db, ctx, 'work_orders', id, p, { before, action: p.status && p.status !== before.status ? 'status_change' : 'update' });
  await recalcTotals(db, id);
  if (p.status && p.status !== before.status) {
    const eq = await one(`SELECT status FROM equipment WHERE id = $1`, [before.equipment_id], db);
    if (['in_progress', 'waiting_parts'].includes(p.status) && eq.status === 'active') {
      await setEquipmentStatus(db, ctx, before.equipment_id, 'in_shop', `WO #${before.wo_number} started`, { workOrderId: id });
    }
    if (p.status === 'cancelled') await releaseFromShop(db, ctx, before.equipment_id, id);
  }
  if (p.assigned_to && p.assigned_to !== before.assigned_to && p.assigned_to !== ctx?.user?.id) {
    await notifyUsers([p.assigned_to], { type: 'wo_assigned', title: `WO #${before.wo_number} assigned to you`, body: before.description, link: `/work-orders/${id}` }, db);
  }
  return one(`SELECT * FROM work_orders WHERE id = $1`, [id], db).then((r) => r ?? after);
}

async function releaseFromShop(db: Db, ctx: C, equipmentId: string, exceptWoId: string) {
  const eq = await one(`SELECT status FROM equipment WHERE id = $1`, [equipmentId], db);
  if (eq.status !== 'in_shop') return;
  const other = await one(`SELECT id FROM work_orders WHERE equipment_id = $1 AND id <> $2 AND status IN ('in_progress','waiting_parts') AND deleted_at IS NULL LIMIT 1`, [equipmentId, exceptWoId], db);
  if (!other) await setEquipmentStatus(db, ctx, equipmentId, 'active', 'Work order finished');
}

export async function addPart(db: Db, ctx: C, woId: string, part: any) {
  await assertEditable(db, woId);
  const row = await insertRow(db, ctx, 'work_order_parts', { work_order_id: woId, part_number: part.part_number ?? null, description: part.description, qty: part.qty ?? 1, unit_cost_cents: part.unit_cost_cents ?? 0,
    serial_number: part.serial_number ?? null, supplier: part.supplier ?? null, warranty_months: part.warranty_months ?? null, warranty_miles: part.warranty_miles ?? null });
  await recalcTotals(db, woId);
  return row;
}

export async function removePart(db: Db, ctx: C, woId: string, partId: string) {
  await assertEditable(db, woId);
  const before = await one(`SELECT * FROM work_order_parts WHERE id = $1 AND work_order_id = $2 AND deleted_at IS NULL FOR UPDATE`, [partId, woId], db);
  if (!before) throw badRequest('Part not found');
  const after = await one(`UPDATE work_order_parts SET deleted_at = now(), deleted_by = $2 WHERE id = $1 RETURNING *`, [partId, ctx?.user?.id ?? null], db);
  await audit(db, ctx, 'work_order_parts', partId, 'soft_delete', before, after);
  await recalcTotals(db, woId);
}

/** Complete + sign: marks linked open defects repaired, releases unit, locks the WO. */
export async function completeWorkOrder(db: Db, ctx: C, id: string, d: { resolution: string; signature_name: string; signature_file_id?: string | null; labor_hours?: number | null; odometer?: number | null }) {
  const before = await assertEditable(db, id);
  if (['completed', 'cancelled'].includes(before.status)) throw conflict('Work order is already closed.');
  if (!d.resolution?.trim()) throw badRequest('Describe the work performed.');
  if (!d.signature_name?.trim()) throw badRequest('Type your name to sign.');
  if (d.odometer) await recordOdometer(db, ctx, before.equipment_id, d.odometer, 'work_order');
  await updateRow(db, ctx, 'work_orders', id, {
    status: 'completed', completed_at: new Date(), resolution: d.resolution,
    labor_hours: d.labor_hours ?? before.labor_hours, odometer: d.odometer ?? before.odometer,
    signed_by: ctx?.user?.id, signed_at: new Date(), signature_file_id: d.signature_file_id ?? null, locked_at: new Date(),
  }, { action: 'sign', before, reason: `Signed by ${d.signature_name}` });
  await recalcTotals(db, id);
  const defects = await q(`SELECT id FROM defects WHERE work_order_id = $1 AND status IN ('open','assigned','in_repair') AND deleted_at IS NULL`, [id], db);
  for (const df of defects) {
    const b = await getForUpdate(db, 'defects', df.id);
    await updateRow(db, ctx, 'defects', df.id, { status: 'repaired', repaired_by: ctx?.user?.id, repaired_at: new Date(), repair_notes: `WO #${before.wo_number}: ${d.resolution}` }, { action: 'sign', before: b });
  }
  await reconcileOos(db, ctx, before.equipment_id);
  await releaseFromShop(db, ctx, before.equipment_id, id);
  return one(`SELECT * FROM work_orders WHERE id = $1`, [id], db);
}

export async function reopenWorkOrder(db: Db, ctx: C, id: string, reason: string) {
  if (!reason?.trim()) throw badRequest('A reason is required to reopen.');
  const before = await getForUpdate(db, 'work_orders', id);
  if (!before.locked_at) throw conflict('Work order is not locked.');
  return updateRow(db, ctx, 'work_orders', id, { locked_at: null, status: 'in_progress', completed_at: null }, { action: 'reopen', before, reason });
}
