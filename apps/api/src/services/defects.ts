// Defect lifecycle: Open → Assigned → In Repair → Repaired (mechanic certifies) → Closed.
// Critical defects put the unit Out of Service until resolved (FMCSA §396.11 repair certification).
import { Db, one } from '../lib/db.js';
import { Ctx, badRequest, conflict } from '../lib/http.js';
import { getForUpdate, insertRow, updateRow } from '../lib/crud.js';
import { notifyRoles, notifyUsers } from '../lib/notify.js';
import { reconcileOos } from './equipment.js';

type C = Pick<Ctx, 'user' | 'ip'> | null;

export type NewDefect = {
  equipment_id: string;
  source: string;
  source_id?: string | null;
  category?: string | null;
  description: string;
  severity: 'critical' | 'major' | 'minor';
  photo_ids?: string[];
  samsara_defect_id?: string | null;
  client_id?: string | null;
  reported_by?: string | null;
};

export async function createDefect(db: Db, ctx: C, d: NewDefect) {
  if (d.client_id) {
    const existing = await one(`SELECT * FROM defects WHERE client_id = $1`, [d.client_id], db);
    if (existing) return existing; // offline retry — already saved
  }
  const eq = await one(`SELECT id, unit_number FROM equipment WHERE id = $1 AND deleted_at IS NULL`, [d.equipment_id], db);
  if (!eq) throw badRequest('Unit not found');
  const row = await insertRow(db, ctx, 'defects', {
    equipment_id: d.equipment_id, source: d.source, source_id: d.source_id ?? null, category: d.category || 'other',
    description: d.description, severity: d.severity, reported_by: d.reported_by ?? ctx?.user?.id ?? null,
    samsara_defect_id: d.samsara_defect_id ?? null, client_id: d.client_id ?? null,
  });
  if (d.photo_ids?.length) {
    await db.query(`UPDATE files SET linked_type = 'defect', linked_id = $1 WHERE id = ANY($2::uuid[]) AND linked_id IS NULL`, [row.id, d.photo_ids]);
  }
  if (d.severity === 'critical') {
    await reconcileOos(db, ctx, d.equipment_id, row.id);
    await notifyRoles(['mechanic', 'manager'], {
      type: 'defect_critical', title: `🔴 Unit ${eq.unit_number} OUT OF SERVICE`,
      body: `Critical defect: ${d.description}`, link: `/defects/${row.id}`, dedupeKey: `defect_critical:${row.id}`, email: true,
    }, db);
  } else if (d.severity === 'major') {
    await notifyRoles(['mechanic'], {
      type: 'defect_major', title: `Unit ${eq.unit_number}: major defect`, body: d.description,
      link: `/defects/${row.id}`, dedupeKey: `defect_major:${row.id}`,
    }, db);
  }
  return row;
}

const OPEN = ['open', 'assigned', 'in_repair'];

export async function assignDefect(db: Db, ctx: C, id: string, userId: string | null) {
  const before = await getForUpdate(db, 'defects', id);
  if (!OPEN.includes(before.status)) throw conflict('This defect is already resolved.');
  const after = await updateRow(db, ctx, 'defects', id, { assigned_to: userId, status: userId ? 'assigned' : 'open' }, { action: 'status_change', before });
  if (userId && userId !== ctx?.user?.id) {
    await notifyUsers([userId], { type: 'defect_assigned', title: 'Defect assigned to you', body: before.description, link: `/defects/${id}` }, db);
  }
  return after;
}

/** Mechanic certifies the repair. Required before a critical/major defect can be considered fixed. */
export async function markRepaired(db: Db, ctx: C, id: string, notes: string, workOrderId?: string | null) {
  if (!notes?.trim()) throw badRequest('Describe the repair that was made.');
  const before = await getForUpdate(db, 'defects', id);
  if (!OPEN.includes(before.status)) throw conflict('This defect is already resolved.');
  const after = await updateRow(db, ctx, 'defects', id, {
    status: 'repaired', repaired_by: ctx?.user?.id, repaired_at: new Date(), repair_notes: notes,
    work_order_id: workOrderId ?? before.work_order_id,
  }, { action: 'sign', before });
  await reconcileOos(db, ctx, before.equipment_id);
  return after;
}

/** Certify that no repair was needed (must give a reason). */
export async function markNoRepairNeeded(db: Db, ctx: C, id: string, reason: string) {
  if (!reason?.trim()) throw badRequest('A reason is required when no repair is needed.');
  const before = await getForUpdate(db, 'defects', id);
  if (!OPEN.includes(before.status)) throw conflict('This defect is already resolved.');
  const after = await updateRow(db, ctx, 'defects', id, {
    status: 'no_repair_needed', closed_by: ctx?.user?.id, closed_at: new Date(), close_reason: reason,
  }, { action: 'sign', before, reason });
  await reconcileOos(db, ctx, before.equipment_id);
  return after;
}

/** Final verification/close after repair. */
export async function closeDefect(db: Db, ctx: C, id: string, note?: string) {
  const before = await getForUpdate(db, 'defects', id);
  if (before.status !== 'repaired') throw conflict('Only repaired defects can be closed. Mark it repaired (with repair notes) first.');
  const after = await updateRow(db, ctx, 'defects', id, { status: 'closed', closed_by: ctx?.user?.id, closed_at: new Date(), close_reason: note ?? null }, { action: 'status_change', before });
  await reconcileOos(db, ctx, before.equipment_id);
  return after;
}

export async function changeSeverity(db: Db, ctx: C, id: string, severity: string, reason: string) {
  const before = await getForUpdate(db, 'defects', id);
  if (!OPEN.includes(before.status)) throw conflict('This defect is already resolved.');
  if (before.severity === 'critical' && severity !== 'critical' && !reason?.trim()) throw badRequest('A reason is required to downgrade a critical defect.');
  const after = await updateRow(db, ctx, 'defects', id, { severity }, { action: 'update', before, reason });
  await reconcileOos(db, ctx, before.equipment_id, id);
  return after;
}
