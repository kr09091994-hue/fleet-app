// Shop tracking: where a unit is while it is In shop / Out of service, when it should be ready, and a log of updates.
import { z } from 'zod';
import { perm } from '../lib/auth.js';
import { insertRow, zOptDate, zOptInt, zOptStr } from '../lib/crud.js';
import { Db, one, q, tx } from '../lib/db.js';
import { Ctx, Router, badRequest, notFound } from '../lib/http.js';

export const SHOP_TYPES = ['own_shop', 'outside_shop', 'dealer', 'mobile', 'roadside', 'body_shop', 'tire_shop', 'other'] as const;
export const SHOP_STATUSES = ['waiting_diagnosis', 'diagnosing', 'waiting_approval', 'waiting_parts', 'in_repair', 'ready_for_pickup'] as const;

export const shopFields = z.object({
  shop_type: z.enum(SHOP_TYPES).optional().nullable(),
  vendor_id: z.string().uuid().optional().nullable(),
  shop_name: zOptStr,
  shop_address: zOptStr,
  shop_phone: zOptStr,
  shop_contact: zOptStr,
  expected_ready: zOptDate,
  shop_status: z.enum(SHOP_STATUSES).optional(),
  estimate_cents: zOptInt,
  save_vendor: z.boolean().optional(),
});
export type ShopFields = z.infer<typeof shopFields>;

const VISIT_SELECT = `
  SELECT dp.*, e.unit_number, e.type AS unit_type, e.status AS unit_status, v.name AS vendor_name,
    COALESCE(dp.shop_name, v.name) AS where_name, COALESCE(dp.shop_address, v.address) AS where_address, COALESCE(dp.shop_phone, v.phone) AS where_phone,
    EXTRACT(EPOCH FROM (COALESCE(dp.ended_at, now()) - dp.started_at)) / 86400 AS days_down,
    (dp.ended_at IS NULL AND dp.expected_ready IS NOT NULL AND dp.expected_ready < current_date) AS eta_passed,
    lu.note AS last_update, lu.created_at AS last_update_at, lub.name AS last_update_by,
    (SELECT count(*)::int FROM work_orders w WHERE w.equipment_id = dp.equipment_id AND w.status IN ('open','in_progress','waiting_parts') AND w.deleted_at IS NULL) AS open_work_orders
  FROM downtime_periods dp
  JOIN equipment e ON e.id = dp.equipment_id
  LEFT JOIN vendors v ON v.id = dp.vendor_id
  LEFT JOIN LATERAL (SELECT su.note, su.created_at, su.created_by FROM shop_updates su WHERE su.downtime_id = dp.id ORDER BY su.created_at DESC LIMIT 1) lu ON true
  LEFT JOIN users lub ON lub.id = lu.created_by`;

/** Apply shop info to a visit. Writes an update line when status / ready date change or a note is given. */
export async function applyShopFields(db: Db, ctx: Pick<Ctx, 'user' | 'ip'>, downtimeId: string, f: ShopFields, note?: string | null) {
  const before = await one(`SELECT * FROM downtime_periods WHERE id = $1 FOR UPDATE`, [downtimeId], db);
  if (!before) throw notFound();
  let vendorId = f.vendor_id === undefined ? before.vendor_id : f.vendor_id;
  if (!vendorId && f.save_vendor && f.shop_name) {
    const ex = await one(`SELECT id FROM vendors WHERE lower(name) = lower($1) AND deleted_at IS NULL`, [f.shop_name], db);
    vendorId = ex ? ex.id : (await insertRow(db, ctx, 'vendors', { name: f.shop_name, phone: f.shop_phone ?? null, address: f.shop_address ?? null })).id;
  }
  const set: Record<string, unknown> = { vendor_id: vendorId };
  for (const k of ['shop_type', 'shop_name', 'shop_address', 'shop_phone', 'shop_contact', 'expected_ready', 'shop_status', 'estimate_cents'] as const) if (f[k] !== undefined) set[k] = f[k];
  const keys = Object.keys(set);
  await q(`UPDATE downtime_periods SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [downtimeId, ...keys.map((k) => set[k])], db);
  const statusChanged = f.shop_status !== undefined && f.shop_status !== before.shop_status;
  const etaChanged = f.expected_ready !== undefined && String(f.expected_ready ?? '') !== (before.expected_ready ? new Date(before.expected_ready).toISOString().slice(0, 10) : '');
  const parts = [note?.trim(), statusChanged ? `Status: ${String(f.shop_status).replace(/_/g, ' ')}` : '', etaChanged ? (f.expected_ready ? `Expected ready: ${f.expected_ready}` : 'Ready date cleared') : ''].filter(Boolean);
  if (parts.length) {
    await q(`INSERT INTO shop_updates (downtime_id, note, shop_status, expected_ready, created_by) VALUES ($1,$2,$3,$4,$5)`,
      [downtimeId, parts.join(' · '), f.shop_status ?? null, f.expected_ready ?? null, ctx.user?.id ?? null], db);
  }
  if (etaChanged) await q(`UPDATE downtime_periods SET eta_reminded_for = NULL WHERE id = $1`, [downtimeId], db);
}

export function registerShop(r: Router) {
  r.get('/api/shop-visits', perm('equipment.view'), async (ctx) => {
    const open = ctx.query.status !== 'all';
    return q(`${VISIT_SELECT} WHERE ${open ? 'dp.ended_at IS NULL' : 'true'} AND e.deleted_at IS NULL
      ORDER BY dp.ended_at IS NULL DESC, eta_passed DESC, dp.started_at ${open ? 'ASC' : 'DESC'} LIMIT 500`);
  });

  r.get('/api/shop-visits/:id', perm('equipment.view'), async (ctx) => {
    const v = await one(`${VISIT_SELECT} WHERE dp.id = $1`, [ctx.params.id]);
    if (!v) throw notFound();
    const updates = await q(`SELECT su.*, u.name AS by_name FROM shop_updates su LEFT JOIN users u ON u.id = su.created_by WHERE su.downtime_id = $1 ORDER BY su.created_at DESC`, [v.id]);
    return { ...v, updates };
  });

  r.patch('/api/shop-visits/:id', perm('equipment.edit'), async (ctx) => {
    const b = shopFields.extend({ note: zOptStr }).parse(ctx.body);
    return tx(async (db) => {
      const v = await one(`SELECT ended_at FROM downtime_periods WHERE id = $1`, [ctx.params.id], db);
      if (!v) throw notFound();
      await applyShopFields(db, ctx, ctx.params.id, b, b.note);
      return one(`${VISIT_SELECT} WHERE dp.id = $1`, [ctx.params.id], db);
    });
  });

  r.post('/api/shop-visits/:id/updates', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ note: z.string().trim().min(2, 'Write the update'), shop_status: z.enum(SHOP_STATUSES).optional(), expected_ready: zOptDate }).parse(ctx.body);
    return tx(async (db) => {
      const v = await one(`SELECT ended_at FROM downtime_periods WHERE id = $1`, [ctx.params.id], db);
      if (!v) throw notFound();
      if (v.ended_at) throw badRequest('This shop visit is already closed.');
      await applyShopFields(db, ctx, ctx.params.id, { shop_status: b.shop_status, expected_ready: b.expected_ready }, b.note);
      return { ok: true };
    });
  });
}
