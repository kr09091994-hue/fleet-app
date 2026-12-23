// PM schedules, checklist templates, inspections, yard checks, invoices.
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { hasPerm, perm, requireUser } from '../lib/auth.js';
import { getForUpdate, insertRow, softDelete, updateRow, zOptDate, zOptInt, zOptNum, zOptStr } from '../lib/crud.js';
import { one, q, tx } from '../lib/db.js';
import { Router, badRequest, conflict, notFound } from '../lib/http.js';
import { notifyRoles } from '../lib/notify.js';
import { createDefect } from '../services/defects.js';
import { recordOdometer } from '../services/equipment.js';
import { markPmDone, recalcPm } from '../services/pm.js';
import { getSettings } from '../services/settings.js';

export function registerMaintenance(r: Router) {
  // ── PM schedules ──
  const pmSchema = z.object({
    name: z.string().trim().min(2), equipment_type: z.enum(['tractor', 'straight_truck', 'trailer', 'reefer', 'other']),
    interval_miles: zOptInt, interval_days: zOptInt, interval_engine_hours: zOptInt,
    due_soon_miles: zOptInt, due_soon_days: zOptInt, due_soon_hours: zOptInt,
    checklist_template_id: z.string().uuid().optional().nullable(), active: z.boolean().optional(),
  });
  const clean = (b: any) => { const o: any = { ...b }; for (const k of ['due_soon_miles', 'due_soon_days', 'due_soon_hours']) if (o[k] === null) delete o[k]; return o; };

  r.get('/api/pm/schedules', perm('pm.view'), async () => q(`SELECT s.*, t.name AS template_name FROM pm_schedules s LEFT JOIN checklist_templates t ON t.id = s.checklist_template_id WHERE s.deleted_at IS NULL ORDER BY s.equipment_type, s.name`));
  r.post('/api/pm/schedules', perm('pm.configure'), async (ctx) => {
    const b = pmSchema.parse(ctx.body);
    if (!b.interval_miles && !b.interval_days && !b.interval_engine_hours) throw badRequest('Set at least one interval (miles, days or engine hours).');
    return tx(async (db) => { const row = await insertRow(db, ctx, 'pm_schedules', clean(b)); await recalcPm(db); return row; });
  });
  r.patch('/api/pm/schedules/:id', perm('pm.configure'), async (ctx) => tx(async (db) => { const row = await updateRow(db, ctx, 'pm_schedules', ctx.params.id, clean(pmSchema.partial().parse(ctx.body))); await recalcPm(db); return row; }));

  r.get('/api/pm/board', perm('pm.view'), async () => {
    await recalcPm();
    return q(`SELECT ps.*, s.name AS pm_name, s.interval_miles, s.interval_days, s.interval_engine_hours, e.unit_number, e.type, e.status AS equipment_status, e.current_odometer, e.current_engine_hours,
      CASE WHEN ps.next_due_odometer IS NOT NULL AND e.current_odometer IS NOT NULL THEN ps.next_due_odometer - e.current_odometer END AS miles_left,
      CASE WHEN ps.next_due_date IS NOT NULL THEN ps.next_due_date - current_date END AS days_left
      FROM equipment_pm_status ps JOIN pm_schedules s ON s.id = ps.pm_schedule_id AND s.active AND s.deleted_at IS NULL
      JOIN equipment e ON e.id = ps.equipment_id AND e.deleted_at IS NULL AND e.status NOT IN ('sold','inactive')
      ORDER BY CASE ps.status WHEN 'overdue' THEN 0 WHEN 'due_soon' THEN 1 WHEN 'unknown' THEN 2 ELSE 3 END, e.unit_number, s.name`);
  });

  /** After any oil change is marked done, tell the PM service bot group right away (mileage + miles to the next one). */
  const oilDoneToTelegram = async (equipmentId: string, scheduleId: string | null, doneOn: string, odometer: number | null, note: string | null, by: string | null) => {
    if (!scheduleId) return 0;
    try {
      const s = await one(`SELECT name FROM pm_schedules WHERE id = $1`, [scheduleId]);
      if (!/^oil/i.test(s?.name || '')) return 0;
      const { notifyOilChangeDone } = await import('../integrations/telegram.js');
      return await notifyOilChangeDone(equipmentId, { done_on: doneOn, odometer, note, edit: false, by });
    } catch (e) { console.error('[oil change telegram]', (e as Error).message); return 0; }
  };

  /** Mileage of a unit on a given day (last reading that day, else the closest one) — fills the oil change form. */
  r.get('/api/equipment/:id/odometer-at', perm('pm.view'), async (ctx) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(ctx.query.date);
    const tz = (await import('../lib/config.js')).config.timezone;
    const row = await one(`SELECT reading, source, recorded_at FROM odometer_readings WHERE equipment_id = $1 AND ignored_at IS NULL
        ORDER BY CASE WHEN (recorded_at AT TIME ZONE $3)::date <= $2::date THEN 0 ELSE 1 END,
                 abs(extract(epoch FROM (recorded_at - (($2::date + 1)::timestamp AT TIME ZONE $3)))) LIMIT 1`, [ctx.params.id, day, tz]);
    return row ?? { reading: null };
  });

  /** Record (or correct) an oil change: date, mileage, where it was done. Updates the PM and tells the Telegram group. */
  r.post('/api/equipment/:id/oil-change', perm('pm.inspect'), async (ctx) => {
    const b = z.object({
      done_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the date'),
      odometer: z.number().int().min(0).max(5_000_000).nullable().optional(),
      where: z.enum(['shop', 'road_service', 'yard', 'other']).optional(),
      location: zOptStr, notes: zOptStr, edit: z.boolean().optional(),
    }).parse(ctx.body);
    const tz = (await import('../lib/config.js')).config.timezone;
    if (b.done_on > new Date().toLocaleDateString('en-CA', { timeZone: tz })) throw badRequest('The date can\'t be in the future.');
    const res = await tx(async (db) => {
      const ps = await one(`SELECT ps.*, s.name FROM equipment_pm_status ps JOIN pm_schedules s ON s.id = ps.pm_schedule_id AND s.active AND s.deleted_at IS NULL
        WHERE ps.equipment_id = $1 AND s.name ILIKE 'oil%' ORDER BY s.notify_telegram DESC LIMIT 1`, [ctx.params.id], db);
      if (!ps) throw badRequest('This unit has no oil change schedule.');
      let odo = b.odometer ?? null;
      if (odo === null) {
        const r0 = await one(`SELECT reading FROM odometer_readings WHERE equipment_id = $1 AND ignored_at IS NULL AND (recorded_at AT TIME ZONE $3)::date <= $2::date ORDER BY recorded_at DESC LIMIT 1`, [ctx.params.id, b.done_on, tz], db);
        odo = r0?.reading ?? null;
      }
      if (odo === null) throw badRequest('Enter the mileage — no mileage reading found for that date.');
      const whereTxt = { shop: 'Shop', road_service: 'Road service', yard: 'Our yard', other: 'Other' }[b.where || 'other'];
      const note = [b.where ? whereTxt : null, b.location, b.notes].filter(Boolean).join(' · ') || null;
      await markPmDone(db, ctx.params.id, ps.pm_schedule_id, new Date(b.done_on + 'T12:00:00Z'), odo, null, null);
      await db.query(`UPDATE equipment_pm_status SET last_done_note = $3 WHERE equipment_id = $1 AND pm_schedule_id = $2`, [ctx.params.id, ps.pm_schedule_id, note]);
      // The oil change mileage is a real reading: if it is higher than what the app has (no Samsara / old reading),
      // it becomes the truck's current mileage, so "next oil change in …" is counted from the right number.
      const cur = await one(`SELECT current_odometer FROM equipment WHERE id = $1`, [ctx.params.id], db);
      if (b.odometer != null && (cur?.current_odometer == null || b.odometer > cur.current_odometer)) await recordOdometer(db, ctx, ctx.params.id, b.odometer, 'manual');
      const after = await one(`SELECT * FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [ctx.params.id, ps.pm_schedule_id], db);
      await audit(db, ctx, 'equipment_pm_status', after.id, 'update', ps, after, b.edit ? 'Oil change corrected' : 'Oil change recorded');
      return { after, odo, note };
    });
    let telegram = 0;
    try {
      const { notifyOilChangeDone } = await import('../integrations/telegram.js');
      telegram = await notifyOilChangeDone(ctx.params.id, { done_on: b.done_on, odometer: res.odo, note: res.note, edit: !!b.edit, by: ctx.user?.name ?? null });
    } catch (e) { console.error('[oil change telegram]', (e as Error).message); }
    return { ...res.after, telegram };
  });

  /** Record when a PM was last done (for units coming from paper/spreadsheet records). */
  r.post('/api/pm/baseline', perm('pm.inspect'), async (ctx) => {
    const b = z.object({ equipment_id: z.string().uuid(), pm_schedule_id: z.string().uuid(), done_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), odometer: zOptInt, engine_hours: zOptNum, note: zOptStr }).parse(ctx.body);
    return tx(async (db) => {
      const before = await one(`SELECT * FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [b.equipment_id, b.pm_schedule_id], db);
      await markPmDone(db, b.equipment_id, b.pm_schedule_id, new Date(b.done_on + 'T12:00:00Z'), b.odometer, b.engine_hours, null);
      await db.query(`UPDATE equipment_pm_status SET last_done_note = $3 WHERE equipment_id = $1 AND pm_schedule_id = $2`, [b.equipment_id, b.pm_schedule_id, b.note ?? null]);
      const after = await one(`SELECT * FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [b.equipment_id, b.pm_schedule_id], db);
      await audit(db, ctx, 'equipment_pm_status', after.id, 'update', before, after, 'PM baseline entered');
      return after;
    }).then(async (after) => {
      await oilDoneToTelegram(b.equipment_id, b.pm_schedule_id, b.done_on, after.last_done_odometer ?? b.odometer ?? null, b.note ?? null, ctx.user?.name ?? null);
      return after;
    });
  });

  // ── Checklist templates ──
  r.get('/api/checklists', perm('pm.view'), async (ctx) => {
    const kind = ctx.query.kind;
    const templates = await q(`SELECT * FROM checklist_templates WHERE deleted_at IS NULL ${kind ? 'AND kind = $1' : ''} ORDER BY name`, kind ? [kind] : []);
    const items = await q(`SELECT * FROM checklist_items WHERE active AND template_id = ANY($1::uuid[]) ORDER BY sort_order, label`, [templates.map((t) => t.id)]);
    return templates.map((t) => ({ ...t, items: items.filter((i) => i.template_id === t.id) }));
  });
  r.post('/api/checklists', perm('pm.configure'), async (ctx) => {
    const b = z.object({ name: z.string().trim().min(2), kind: z.enum(['pm', 'pretrip', 'posttrip', 'yard']).default('pm'), equipment_type: zOptStr,
      items: z.array(z.object({ section: z.string().default('General'), label: z.string().trim().min(1), is_dot_item: z.boolean().default(false) })).min(1) }).parse(ctx.body);
    return tx(async (db) => {
      const t = await insertRow(db, ctx, 'checklist_templates', { name: b.name, kind: b.kind, equipment_type: b.equipment_type });
      let i = 0;
      for (const it of b.items) await db.query(`INSERT INTO checklist_items (template_id, section, label, is_dot_item, sort_order) VALUES ($1,$2,$3,$4,$5)`, [t.id, it.section, it.label, it.is_dot_item, i++]);
      return t;
    });
  });
  /** Editing items creates a new version: old items are deactivated (kept for past inspections). */
  r.put('/api/checklists/:id/items', perm('pm.configure'), async (ctx) => {
    const b = z.object({ items: z.array(z.object({ section: z.string().default('General'), label: z.string().trim().min(1), is_dot_item: z.boolean().default(false) })).min(1) }).parse(ctx.body);
    return tx(async (db) => {
      const t = await getForUpdate(db, 'checklist_templates', ctx.params.id);
      const before = await q(`SELECT section, label, is_dot_item FROM checklist_items WHERE template_id = $1 AND active ORDER BY sort_order`, [t.id], db);
      await db.query(`UPDATE checklist_items SET active = false WHERE template_id = $1`, [t.id]);
      let i = 0;
      for (const it of b.items) await db.query(`INSERT INTO checklist_items (template_id, section, label, is_dot_item, sort_order) VALUES ($1,$2,$3,$4,$5)`, [t.id, it.section, it.label, it.is_dot_item, i++]);
      await updateRow(db, ctx, 'checklist_templates', t.id, { version: t.version + 1 }, { before: t });
      await audit(db, ctx, 'checklist_templates', t.id, 'update', { items: before }, { items: b.items });
      return { ok: true };
    });
  });

  // ── Inspections ──
  r.get('/api/inspections', perm('pm.view'), async (ctx) => {
    const p: unknown[] = []; const where = ['i.deleted_at IS NULL'];
    if (ctx.query.equipment_id) { p.push(ctx.query.equipment_id); where.push(`i.equipment_id = $${p.length}`); }
    if (ctx.query.status) { p.push(ctx.query.status); where.push(`i.status = $${p.length}`); }
    return q(`SELECT i.*, e.unit_number, s.name AS pm_name, t.name AS template_name, u.name AS inspector_name,
      (SELECT count(*)::int FROM inspection_results x WHERE x.inspection_id = i.id AND x.result = 'fail') AS fail_count
      FROM inspections i JOIN equipment e ON e.id = i.equipment_id LEFT JOIN pm_schedules s ON s.id = i.pm_schedule_id
      JOIN checklist_templates t ON t.id = i.template_id JOIN users u ON u.id = i.inspector_id
      WHERE ${where.join(' AND ')} ORDER BY i.performed_at DESC LIMIT 300`, p);
  });

  r.get('/api/inspections/:id', perm('pm.view'), async (ctx) => {
    const i = await one(`SELECT i.*, e.unit_number, e.vin, e.make, e.model, e.year, e.type AS equipment_type, e.plate, s.name AS pm_name, t.name AS template_name, u.name AS inspector_name
      FROM inspections i JOIN equipment e ON e.id = i.equipment_id LEFT JOIN pm_schedules s ON s.id = i.pm_schedule_id JOIN checklist_templates t ON t.id = i.template_id JOIN users u ON u.id = i.inspector_id WHERE i.id = $1`, [ctx.params.id]);
    if (!i) throw notFound();
    const items = await q(`SELECT ci.id AS checklist_item_id, ci.section, ci.label, ci.is_dot_item, r.result, r.note, r.photo_ids, r.defect_id
      FROM checklist_items ci LEFT JOIN inspection_results r ON r.checklist_item_id = ci.id AND r.inspection_id = $1
      WHERE ci.template_id = $2 AND (ci.active OR r.id IS NOT NULL) ORDER BY ci.sort_order`, [i.id, i.template_id]);
    return { ...i, items };
  });

  r.post('/api/inspections', perm('pm.inspect'), async (ctx) => {
    const b = z.object({ equipment_id: z.string().uuid(), pm_schedule_id: z.string().uuid().optional().nullable(), template_id: z.string().uuid().optional().nullable() }).parse(ctx.body);
    return tx(async (db) => {
      let templateId = b.template_id;
      if (!templateId && b.pm_schedule_id) templateId = (await one(`SELECT checklist_template_id FROM pm_schedules WHERE id = $1`, [b.pm_schedule_id], db))?.checklist_template_id;
      if (!templateId) throw badRequest('Pick a checklist for this inspection.');
      const t = await one(`SELECT * FROM checklist_templates WHERE id = $1 AND deleted_at IS NULL`, [templateId], db);
      if (!t) throw badRequest('Checklist not found');
      const eq = await one(`SELECT current_odometer, current_engine_hours FROM equipment WHERE id = $1`, [b.equipment_id], db);
      return insertRow(db, ctx, 'inspections', { equipment_id: b.equipment_id, pm_schedule_id: b.pm_schedule_id ?? null, template_id: t.id, template_version: t.version, inspector_id: ctx.user!.id, odometer: eq?.current_odometer ?? null, engine_hours: eq?.current_engine_hours ?? null });
    });
  });

  r.put('/api/inspections/:id/results', perm('pm.inspect'), async (ctx) => {
    const b = z.object({ odometer: zOptInt, engine_hours: zOptNum, notes: zOptStr,
      results: z.array(z.object({ checklist_item_id: z.string().uuid(), result: z.enum(['pass', 'fail', 'na']), note: zOptStr, photo_ids: z.array(z.string().uuid()).optional() })) }).parse(ctx.body);
    return tx(async (db) => {
      const insp = await getForUpdate(db, 'inspections', ctx.params.id);
      if (insp.locked_at) throw conflict('This inspection is signed and locked. A manager must reopen it.');
      for (const x of b.results) {
        await db.query(`INSERT INTO inspection_results (inspection_id, checklist_item_id, result, note, photo_ids) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (inspection_id, checklist_item_id) DO UPDATE SET result = EXCLUDED.result, note = EXCLUDED.note, photo_ids = EXCLUDED.photo_ids`,
          [insp.id, x.checklist_item_id, x.result, x.note ?? null, x.photo_ids ?? []]);
      }
      return updateRow(db, ctx, 'inspections', insp.id, { odometer: b.odometer ?? insp.odometer, engine_hours: b.engine_hours ?? insp.engine_hours, notes: b.notes ?? insp.notes }, { before: insp });
    });
  });

  /** Sign: every item must be answered. Each fail → defect. PM schedule resets. Inspection locks. */
  r.post('/api/inspections/:id/sign', perm('pm.inspect'), async (ctx) => {
    const b = z.object({ signature_name: z.string().trim().min(2, 'Type your full name'), signature_file_id: z.string().uuid().optional().nullable(), fail_severity: z.record(z.enum(['critical', 'major', 'minor'])).optional() }).parse(ctx.body);
    return tx(async (db) => {
      const insp = await getForUpdate(db, 'inspections', ctx.params.id);
      if (insp.locked_at) throw conflict('Already signed.');
      const items = await q(`SELECT ci.id, ci.label, ci.section, r.result, r.note, r.id AS result_id, r.photo_ids FROM checklist_items ci
        LEFT JOIN inspection_results r ON r.checklist_item_id = ci.id AND r.inspection_id = $1 WHERE ci.template_id = $2 AND ci.active`, [insp.id, insp.template_id], db);
      const missing = items.filter((i) => !i.result);
      if (missing.length) throw badRequest(`${missing.length} item(s) not answered yet: ${missing.slice(0, 5).map((m) => m.label).join(', ')}`);
      if (insp.odometer) await recordOdometer(db, ctx, insp.equipment_id, insp.odometer, 'inspection');
      const fails = items.filter((i) => i.result === 'fail');
      for (const f of fails) {
        const df = await createDefect(db, ctx, { equipment_id: insp.equipment_id, source: 'inspection', source_id: insp.id, category: f.section,
          description: `${f.label}${f.note ? ': ' + f.note : ''}`, severity: b.fail_severity?.[f.id] ?? 'major', photo_ids: f.photo_ids });
        await db.query(`UPDATE inspection_results SET defect_id = $2 WHERE id = $1`, [f.result_id, df.id]);
      }
      const signed = await updateRow(db, ctx, 'inspections', insp.id, { status: 'signed', result: fails.length ? 'fail' : 'pass', signature_name: b.signature_name,
        signature_file_id: b.signature_file_id ?? null, signed_at: new Date(), locked_at: new Date(), performed_at: new Date() }, { action: 'sign', before: insp });
      if (insp.pm_schedule_id) await markPmDone(db, insp.equipment_id, insp.pm_schedule_id, new Date(), insp.odometer, insp.engine_hours, insp.id);
      return { ...signed, defects_created: fails.length, _insp: insp };
    }).then(async ({ _insp, ...res }: any) => {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: (await import('../lib/config.js')).config.timezone });
      await oilDoneToTelegram(_insp.equipment_id, _insp.pm_schedule_id, today, _insp.odometer ?? null, 'PM inspection signed', ctx.user?.name ?? null);
      return res;
    });
  });

  r.post('/api/inspections/:id/reopen', perm('inspections.reopen'), async (ctx) => {
    const b = z.object({ reason: z.string().trim().min(3) }).parse(ctx.body);
    return tx(async (db) => {
      const insp = await getForUpdate(db, 'inspections', ctx.params.id);
      if (!insp.locked_at) throw conflict('Not locked.');
      return updateRow(db, ctx, 'inspections', insp.id, { status: 'draft', locked_at: null, signed_at: null }, { action: 'reopen', before: insp, reason: b.reason });
    });
  });

  // ── Yard checks ──
  r.get('/api/yard/expected', perm('yard.submit'), async (ctx) => {
    const p: unknown[] = [];
    let w = '';
    if (ctx.query.terminal_id) { p.push(ctx.query.terminal_id); w = `AND (e.terminal_id = $1 OR e.terminal_id IS NULL)`; }
    return q(`SELECT e.id, e.unit_number, e.type, e.status, e.trailer_subtype FROM equipment e
      WHERE e.deleted_at IS NULL AND e.status NOT IN ('sold','inactive') AND NOT EXISTS (SELECT 1 FROM open_trips t WHERE t.equipment_id = e.id OR t.trailer_id = e.id) ${w}
      ORDER BY e.type, e.unit_number`, p);
  });

  const entrySchema = z.object({
    equipment_id: z.string().uuid().optional().nullable(), unit_number_raw: zOptStr,
    presence: z.enum(['present', 'missing', 'unexpected']), spot: zOptStr,
    condition: z.enum(['good', 'damage', 'needs_attention']).optional().nullable(), tires_ok: z.boolean().optional().nullable(),
    loaded: z.boolean().optional().nullable(), seal_number: zOptStr, doors_closed: z.boolean().optional().nullable(),
    reefer_running: z.boolean().optional().nullable(), reefer_temp: zOptNum, reefer_fuel_pct: zOptInt,
    notes: zOptStr, photo_ids: z.array(z.string().uuid()).optional(),
    defect: z.object({ description: z.string().trim().min(3), severity: z.enum(['critical', 'major', 'minor']) }).optional().nullable(),
  });

  r.post('/api/yard-checks', perm('yard.submit'), async (ctx) => {
    const b = z.object({ terminal_id: z.string().uuid().optional().nullable(), lat: zOptNum, lng: zOptNum, notes: zOptStr, started_at: z.string().datetime({ offset: true }).optional().nullable(),
      client_id: z.string().uuid().optional().nullable(), entries: z.array(entrySchema).min(1, 'Check at least one unit') }).parse(ctx.body);
    return tx(async (db) => {
      if (b.client_id) { const ex = await one(`SELECT * FROM yard_checks WHERE client_id = $1`, [b.client_id], db); if (ex) return ex; }
      const summary = { present: 0, missing: 0, unexpected: 0, damage: 0, defects: 0 };
      const yc = await insertRow(db, ctx, 'yard_checks', { terminal_id: b.terminal_id ?? null, performed_by: ctx.user!.id, started_at: b.started_at ? new Date(b.started_at) : new Date(), submitted_at: new Date(), lat: b.lat, lng: b.lng, notes: b.notes, client_id: b.client_id ?? null });
      const missingUnits: string[] = [];
      for (const e of b.entries) {
        summary[e.presence]++;
        if (e.condition === 'damage') summary.damage++;
        let defectId = null;
        if (e.defect && e.equipment_id) {
          const df = await createDefect(db, ctx, { equipment_id: e.equipment_id, source: 'yard', source_id: yc.id, category: 'yard', description: e.defect.description, severity: e.defect.severity, photo_ids: e.photo_ids });
          defectId = df.id; summary.defects++;
        }
        const row = await one(`INSERT INTO yard_check_entries (yard_check_id, equipment_id, unit_number_raw, presence, spot, condition, tires_ok, loaded, seal_number, doors_closed, reefer_running, reefer_temp, reefer_fuel_pct, notes, photo_ids, defect_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
          [yc.id, e.equipment_id ?? null, e.unit_number_raw ?? null, e.presence, e.spot ?? null, e.condition ?? null, e.tires_ok ?? null, e.loaded ?? null, e.seal_number ?? null, e.doors_closed ?? null, e.reefer_running ?? null, e.reefer_temp ?? null, e.reefer_fuel_pct ?? null, e.notes ?? null, e.photo_ids ?? [], defectId], db);
        if (e.photo_ids?.length && !defectId) await db.query(`UPDATE files SET linked_type = 'yard_entry', linked_id = $1 WHERE id = ANY($2::uuid[]) AND linked_id IS NULL`, [row.id, e.photo_ids]);
        if (e.presence === 'missing' && e.equipment_id) missingUnits.push((await one(`SELECT unit_number FROM equipment WHERE id = $1`, [e.equipment_id], db))?.unit_number);
      }
      await db.query(`UPDATE yard_checks SET summary = $2 WHERE id = $1`, [yc.id, summary]);
      if (missingUnits.length) {
        await notifyRoles(['dispatcher', 'manager'], { type: 'yard_missing', title: `Yard check: ${missingUnits.length} unit(s) not found`, body: `Not found in yard and not checked out: ${missingUnits.join(', ')}`, link: `/yard/${yc.id}`, dedupeKey: `yard_missing:${yc.id}`, email: true }, db);
      }
      return { ...yc, summary };
    });
  });

  r.get('/api/yard-checks', perm('yard.view'), async () => q(`SELECT y.*, u.name AS performed_by_name, t.name AS terminal_name FROM yard_checks y JOIN users u ON u.id = y.performed_by LEFT JOIN terminals t ON t.id = y.terminal_id WHERE y.deleted_at IS NULL ORDER BY y.submitted_at DESC NULLS LAST LIMIT 200`));
  r.get('/api/yard-checks/:id', perm('yard.view'), async (ctx) => {
    const y = await one(`SELECT y.*, u.name AS performed_by_name FROM yard_checks y JOIN users u ON u.id = y.performed_by WHERE y.id = $1`, [ctx.params.id]);
    if (!y) throw notFound();
    const entries = await q(`SELECT x.*, e.unit_number, e.type FROM yard_check_entries x LEFT JOIN equipment e ON e.id = x.equipment_id WHERE x.yard_check_id = $1 ORDER BY x.presence DESC, e.unit_number`, [y.id]);
    return { ...y, entries };
  });

  // ── Invoices ──
  const invSchema = z.object({
    vendor_id: z.string().uuid(), invoice_number: z.string().trim().min(1).max(60), invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the invoice date'),
    equipment_id: z.string().uuid().optional().nullable(), odometer: zOptInt, work_description: zOptStr,
    parts_cents: z.number().int().min(0).default(0), labor_cents: z.number().int().min(0).default(0), tax_cents: z.number().int().min(0).default(0), other_cents: z.number().int().min(-100_000_000).default(0),
    total_cents: z.number().int().min(1, 'Total is required'), due_date: zOptDate, warranty_claim: z.boolean().optional(),
    work_order_id: z.string().uuid().optional().nullable(), file_ids: z.array(z.string().uuid()).optional(),
    duplicate_override_reason: zOptStr,
    service_type: z.enum(['shop', 'road_service', 'other']).optional(), service_location: zOptStr,
    parts_description: zOptStr, notes: zOptStr,
    items: z.array(z.object({ category: zOptStr, kind: z.enum(['part', 'labor', 'fee', 'other']).optional(), description: z.string().trim().min(1).max(300),
      qty: z.number().min(0).max(100000).optional().nullable(), unit_cents: z.number().int().min(-100_000_000).optional().nullable(), amount_cents: z.number().int().min(-100_000_000).optional().nullable() })).max(100).optional(),
  });
  r.get('/api/invoices/ai-status', perm('invoices.enter'), async () => ({ enabled: (await import('../integrations/ai.js')).aiEnabled() }));

  /** AI reader: a PDF / photo of an invoice → the form fields (shop, number, dates, unit, miles, amounts, work done). */
  r.post('/api/invoices/ai-read', perm('invoices.enter'), async (ctx) => {
    const { readInvoice, aiEnabled } = await import('../integrations/ai.js');
    if (!aiEnabled()) throw badRequest('The AI reader is not set up yet — add the ANTHROPIC_API_KEY variable in Railway.');
    const b = z.object({ file_id: z.string().uuid() }).parse(ctx.body);
    const f = await one(`SELECT * FROM files WHERE id = $1 AND deleted_at IS NULL AND status = 'uploaded'`, [b.file_id]);
    if (!f) throw badRequest('File not found.');
    if (!/^(application\/pdf|image\/(jpeg|jpg|png|webp|gif))$/.test(f.mime_type)) throw badRequest('Upload a PDF or a photo (JPG / PNG) of the invoice.');
    const { readStored } = await import('../lib/storage.js');
    const data = await readStored(f.storage_key);
    if (data.length > 30_000_000) throw badRequest('The file is too big for the AI reader (max 30 MB).');
    if (f.mime_type !== 'application/pdf' && data.length > 5_000_000) throw badRequest('The photo is too big (max 5 MB). Take it again with a smaller size or upload a PDF.');
    const x = await readInvoice(data, f.mime_type);
    // Match the shop to a vendor we already have, and the unit number / VIN to a truck.
    const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
    let vendor: any = null;
    if (x.vendor_name) {
      const vs = await q(`SELECT id, name FROM vendors WHERE deleted_at IS NULL`);
      const n = norm(x.vendor_name);
      vendor = vs.find((v: any) => norm(v.name) === n) || vs.find((v: any) => norm(v.name).length >= 4 && (n.includes(norm(v.name)) || norm(v.name).includes(n))) || null;
    }
    let unit: any = null;
    if (x.vin) unit = await one(`SELECT id, unit_number FROM equipment WHERE deleted_at IS NULL AND upper(vin) = upper($1)`, [x.vin.replace(/\s/g, '')]);
    if (!unit && x.unit_number) {
      const u = x.unit_number.replace(/^(unit|truck|trailer|tractor|#|no\.?)\s*/i, '').trim();
      unit = await one(`SELECT id, unit_number FROM equipment WHERE deleted_at IS NULL AND (upper(unit_number) = upper($1) OR ltrim(unit_number, '0') = ltrim($1, '0'))
        ORDER BY (status = 'active') DESC LIMIT 1`, [u]);
    }
    if (!unit && x.vin && x.vin.length >= 6) unit = await one(`SELECT id, unit_number FROM equipment WHERE deleted_at IS NULL AND upper(vin) LIKE '%' || upper($1)`, [x.vin.slice(-6)]);
    const { checkItems } = await import('../services/repairPrices.js');
    const lines = x.items.map((it) => ({ kind: it.kind, description: it.description, category: it.category, qty: it.qty,
      unit_cents: it.unit_price != null ? Math.round(it.unit_price * 100) : null, amount_cents: it.amount != null ? Math.round(it.amount * 100) : null }));
    const check = await checkItems(lines, { service_type: x.service_type, vendor_id: vendor?.id ?? null });
    return { ...x, vendor_id: vendor?.id ?? null, vendor_match: vendor?.name ?? null, equipment_id: unit?.id ?? null, unit_match: unit?.unit_number ?? null, check };
  });

  // ── Repair price check ──
  const itemSchema = z.object({ category: zOptStr, kind: z.enum(['part', 'labor', 'fee', 'other']).optional(), description: z.string().trim().min(1).max(300),
    qty: z.number().min(0).optional().nullable(), unit_cents: z.number().int().min(-100_000_000).optional().nullable(), amount_cents: z.number().int().min(-100_000_000).optional().nullable() });
  r.post('/api/repair-prices/check', perm('invoices.enter'), async (ctx) => {
    const b = z.object({ items: z.array(itemSchema).max(100), service_type: zOptStr, vendor_id: z.string().uuid().optional().nullable(), invoice_id: z.string().uuid().optional().nullable() }).parse(ctx.body);
    const { checkItems } = await import('../services/repairPrices.js');
    return checkItems(b.items, { service_type: b.service_type, vendor_id: b.vendor_id, invoice_id: b.invoice_id });
  });
  r.get('/api/repair-prices', perm('costs.view'), async () => (await import('../services/repairPrices.js')).overview());
  r.get('/api/repair-prices/categories', perm('invoices.enter'), async () => (await import('../services/repairPrices.js')).CATEGORIES.map((c) => ({ key: c.key, label: c.label })));
  r.put('/api/repair-prices/benchmarks/:category', perm('costs.manage'), async (ctx) => {
    const b = z.object({ low_cents: z.number().int().min(0), high_cents: z.number().int().min(1), label: zOptStr, unit: zOptStr }).parse(ctx.body);
    if (b.high_cents < b.low_cents) throw badRequest('High must be more than low.');
    const { CAT_LABEL } = await import('../services/repairPrices.js');
    if (!CAT_LABEL[ctx.params.category]) throw badRequest('Unknown category.');
    await q(`INSERT INTO price_benchmarks (category, label, unit, low_cents, high_cents, source, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,'Set by us',$6,now())
             ON CONFLICT (category) DO UPDATE SET low_cents = $4, high_cents = $5, label = COALESCE($7, price_benchmarks.label), unit = COALESCE($8, price_benchmarks.unit), source = 'Set by us', updated_by = $6, updated_at = now()`,
      [ctx.params.category, b.label || CAT_LABEL[ctx.params.category], b.unit || 'each', b.low_cents, b.high_cents, ctx.user!.id, b.label ?? null, b.unit ?? null]);
    return { ok: true };
  });
  /** Read the lines of a saved invoice from its PDF / photo with the AI (for invoices entered before the price check). */
  r.post('/api/invoices/:id/ai-lines', perm('costs.manage'), async (ctx) => {
    const { readInvoice, aiEnabled } = await import('../integrations/ai.js');
    if (!aiEnabled()) throw badRequest('The AI reader is not set up yet.');
    const inv = await one(`SELECT id, service_type FROM invoices WHERE id = $1 AND deleted_at IS NULL`, [ctx.params.id]);
    if (!inv) throw notFound();
    const f = await one(`SELECT * FROM files WHERE linked_type = 'invoice' AND linked_id = $1 AND deleted_at IS NULL AND status = 'uploaded'
      AND mime_type ~ '^(application/pdf|image/(jpeg|jpg|png|webp|gif))$' ORDER BY (mime_type = 'application/pdf') DESC, uploaded_at LIMIT 1`, [inv.id]);
    if (!f) throw badRequest('This invoice has no PDF or photo attached.');
    const { readStored } = await import('../lib/storage.js');
    const x = await readInvoice(await readStored(f.storage_key), f.mime_type);
    const lines = x.items.map((it) => ({ kind: it.kind, description: it.description, category: it.category, qty: it.qty,
      unit_cents: it.unit_price != null ? Math.round(it.unit_price * 100) : null, amount_cents: it.amount != null ? Math.round(it.amount * 100) : null }));
    if (!lines.length) throw badRequest('The AI could not find separate lines on this invoice.');
    const { saveItems } = await import('../services/repairPrices.js');
    await tx((db) => saveItems(db, inv.id, lines as any, inv.service_type));
    return { lines: lines.length };
  });

  const INV = `SELECT i.*, v.name AS vendor_name, e.unit_number, w.wo_number, su.name AS submitted_by_name, au.name AS approved_by_name, pu.name AS paid_by_name
    FROM invoices i JOIN vendors v ON v.id = i.vendor_id LEFT JOIN equipment e ON e.id = i.equipment_id LEFT JOIN work_orders w ON w.id = i.work_order_id
    LEFT JOIN users su ON su.id = i.submitted_by LEFT JOIN users au ON au.id = i.approved_by LEFT JOIN users pu ON pu.id = i.paid_by`;

  r.get('/api/invoices', perm('invoices.view'), async (ctx) => {
    const p: unknown[] = []; const where = ['i.deleted_at IS NULL'];
    if (ctx.query.status) { p.push(ctx.query.status.split(',')); where.push(`i.status = ANY($${p.length}::text[])`); }
    if (ctx.query.vendor_id) { p.push(ctx.query.vendor_id); where.push(`i.vendor_id = $${p.length}`); }
    if (ctx.query.equipment_id) { p.push(ctx.query.equipment_id); where.push(`i.equipment_id = $${p.length}`); }
    if (ctx.query.from) { p.push(ctx.query.from); where.push(`i.invoice_date >= $${p.length}::date`); }
    if (ctx.query.to) { p.push(ctx.query.to); where.push(`i.invoice_date <= $${p.length}::date`); }
    if (ctx.query.search) { p.push(`%${ctx.query.search}%`); where.push(`(i.invoice_number ILIKE $${p.length} OR v.name ILIKE $${p.length} OR e.unit_number ILIKE $${p.length} OR i.work_description ILIKE $${p.length})`); }
    // Each row carries its PDF / photos, so the list can show the bill itself as proof.
    return q(`SELECT x.*, (SELECT json_agg(json_build_object('id', f.id, 'filename', f.filename, 'mime_type', f.mime_type) ORDER BY f.uploaded_at) FROM files f
        WHERE f.linked_type = 'invoice' AND f.linked_id = x.id AND f.deleted_at IS NULL AND f.status = 'uploaded') AS files
      FROM (${INV} WHERE ${where.join(' AND ')} ORDER BY i.invoice_date DESC, i.created_at DESC LIMIT 500) x ORDER BY x.invoice_date DESC, x.created_at DESC`, p);
  });

  // Attach the bill (PDF / photo) to an invoice that was saved without it.
  r.post('/api/invoices/:id/files', perm('invoices.enter'), async (ctx) => {
    const b = z.object({ file_ids: z.array(z.string().uuid()).min(1).max(10) }).parse(ctx.body);
    const inv = await one(`SELECT id FROM invoices WHERE id = $1 AND deleted_at IS NULL`, [ctx.params.id]);
    if (!inv) throw notFound();
    const rows = await q(`UPDATE files SET linked_type = 'invoice', linked_id = $1 WHERE id = ANY($2::uuid[]) AND linked_id IS NULL AND status = 'uploaded' RETURNING id`, [inv.id, b.file_ids]);
    return { attached: rows.length };
  });

  r.get('/api/invoices/check-duplicate', perm('invoices.enter'), async (ctx) => {
    if (!ctx.query.vendor_id || !ctx.query.invoice_number) return { duplicate: null };
    return { duplicate: await one(`SELECT id, invoice_number, invoice_date, total_cents, status FROM invoices WHERE vendor_id = $1 AND lower(invoice_number) = lower($2) AND deleted_at IS NULL LIMIT 1`, [ctx.query.vendor_id, ctx.query.invoice_number.trim()]) };
  });

  r.get('/api/invoices/:id', perm('invoices.view'), async (ctx) => {
    const i = await one(`${INV} WHERE i.id = $1`, [ctx.params.id]);
    if (!i) throw notFound();
    const files = await q(`SELECT id, filename, mime_type, size_bytes FROM files WHERE linked_type = 'invoice' AND linked_id = $1 AND deleted_at IS NULL AND status = 'uploaded'`, [i.id]);
    const items = await q(`SELECT category, kind, description, qty::float AS qty, unit_cents, amount_cents FROM invoice_items WHERE invoice_id = $1 ORDER BY created_at, id`, [i.id]);
    const { checkItems } = await import('../services/repairPrices.js');
    const check = items.length ? await checkItems(items, { service_type: i.service_type, vendor_id: i.vendor_id, invoice_id: i.id }) : null;
    return { ...i, files, items, check };
  });

  r.post('/api/invoices', perm('invoices.enter'), async (ctx) => {
    const b = invSchema.parse(ctx.body);
    const sum = b.parts_cents + b.labor_cents + b.tax_cents + b.other_cents;
    if (sum > 0 && sum !== b.total_cents) throw badRequest(`Parts + labor + tax + other ($${(sum / 100).toFixed(2)}) does not equal the total ($${(b.total_cents / 100).toFixed(2)}).`);
    return tx(async (db) => {
      const dup = await one(`SELECT id, invoice_date, total_cents FROM invoices WHERE vendor_id = $1 AND lower(invoice_number) = lower($2) AND deleted_at IS NULL`, [b.vendor_id, b.invoice_number], db);
      if (dup && !b.duplicate_override_reason) throw conflict('This vendor already has an invoice with this number. If it really is different, give a reason to save it anyway.', { duplicate: dup });
      const s = await getSettings(db);
      const auto = s.invoice_auto_approve_under_cents > 0 && b.total_cents < s.invoice_auto_approve_under_cents;
      const { file_ids, items, ...data } = b;
      const inv = await insertRow(db, ctx, 'invoices', { ...data, warranty_claim: !!b.warranty_claim, submitted_by: ctx.user!.id,
        status: auto ? 'approved' : 'submitted', approved_at: auto ? new Date() : null });
      if (items?.length) await (await import('../services/repairPrices.js')).saveItems(db, inv.id, items, b.service_type);
      if (file_ids?.length) await db.query(`UPDATE files SET linked_type = 'invoice', linked_id = $1 WHERE id = ANY($2::uuid[]) AND (linked_id IS NULL OR linked_id = $1)`, [inv.id, file_ids]);
      if (b.work_order_id) await db.query(`UPDATE work_orders SET invoice_id = $2 WHERE id = $1 AND invoice_id IS NULL`, [b.work_order_id, inv.id]);
      if (b.odometer && b.equipment_id) await recordOdometer(db, ctx, b.equipment_id, b.odometer, 'invoice').catch(() => null);
      if (!auto) {
        const v = await one(`SELECT name FROM vendors WHERE id = $1`, [b.vendor_id], db);
        await notifyRoles(['manager'], { type: 'invoice_pending', title: `Invoice to approve: ${v.name} #${b.invoice_number}`, body: `$${(b.total_cents / 100).toFixed(2)}`, link: `/invoices/${inv.id}`, dedupeKey: `invoice:${inv.id}` }, db);
      }
      return inv;
    });
  });

  // Only owner / admin / fleet manager / fleet assistant can change a saved invoice (any status). Every change is in the audit log.
  r.patch('/api/invoices/:id', perm('costs.manage'), async (ctx) => {
    const b = invSchema.partial().parse(ctx.body);
    return tx(async (db) => {
      const before = await getForUpdate(db, 'invoices', ctx.params.id);
      const { file_ids, items, ...data } = b;
      if (items) await (await import('../services/repairPrices.js')).saveItems(db, before.id, items, b.service_type ?? before.service_type);
      const after = await updateRow(db, ctx, 'invoices', before.id, { ...data, ...(before.status === 'rejected' ? { status: 'submitted', rejected_reason: null } : {}) }, { before });
      if (file_ids?.length) await db.query(`UPDATE files SET linked_type = 'invoice', linked_id = $1 WHERE id = ANY($2::uuid[]) AND linked_id IS NULL`, [before.id, file_ids]);
      return after;
    });
  });

  r.post('/api/invoices/:id/approve', perm('invoices.approve'), async (ctx) => tx(async (db) => {
    const before = await getForUpdate(db, 'invoices', ctx.params.id);
    if (before.status !== 'submitted') throw conflict(`Invoice is ${before.status}.`);
    return updateRow(db, ctx, 'invoices', before.id, { status: 'approved', approved_by: ctx.user!.id, approved_at: new Date() }, { action: 'status_change', before });
  }));
  r.post('/api/invoices/:id/reject', perm('invoices.approve'), async (ctx) => {
    const b = z.object({ reason: z.string().trim().min(3, 'Give a reason') }).parse(ctx.body);
    return tx(async (db) => {
      const before = await getForUpdate(db, 'invoices', ctx.params.id);
      if (!['submitted', 'approved'].includes(before.status)) throw conflict(`Invoice is ${before.status}.`);
      const after = await updateRow(db, ctx, 'invoices', before.id, { status: 'rejected', rejected_by: ctx.user!.id, rejected_at: new Date(), rejected_reason: b.reason }, { action: 'status_change', before, reason: b.reason });
      if (before.submitted_by) {
        const { notifyUsers } = await import('../lib/notify.js');
        await notifyUsers([before.submitted_by], { type: 'invoice_rejected', title: `Invoice #${before.invoice_number} rejected`, body: b.reason, link: `/invoices/${before.id}` }, db);
      }
      return after;
    });
  });
  r.post('/api/invoices/:id/paid', perm('invoices.approve'), async (ctx) => {
    const b = z.object({ paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), payment_ref: zOptStr }).parse(ctx.body);
    return tx(async (db) => {
      const before = await getForUpdate(db, 'invoices', ctx.params.id);
      if (before.status !== 'approved') throw conflict('Only approved invoices can be marked paid.');
      return updateRow(db, ctx, 'invoices', before.id, { status: 'paid', paid_by: ctx.user!.id, paid_at: b.paid_on ? new Date(b.paid_on + 'T12:00:00Z') : new Date(), payment_ref: b.payment_ref ?? null }, { action: 'status_change', before });
    });
  });
  r.delete('/api/invoices/:id', perm('costs.manage'), async (ctx) => tx(async (db) => {
    const before = await getForUpdate(db, 'invoices', ctx.params.id);
    if (!String(ctx.query.reason || '').trim()) throw badRequest('Give a reason for deleting it.');
    return softDelete(db, ctx, 'invoices', before.id, ctx.query.reason);
  }));

  /** Accounting export (CSV). Columns work for QuickBooks bill import and Excel. Marks rows exported. */
  r.get('/api/invoices-export.csv', perm('invoices.approve'), async (ctx) => {
    const status = (ctx.query.status || 'approved').split(',');
    const rows = await q(`${INV} WHERE i.deleted_at IS NULL AND i.status = ANY($1::text[]) ${ctx.query.unexported === '1' ? 'AND i.exported_at IS NULL' : ''} ORDER BY i.invoice_date`, [status]);
    if (ctx.query.mark === '1' && rows.length) {
      await tx(async (db) => {
        for (const r0 of rows) {
          const before = await getForUpdate(db, 'invoices', r0.id);
          await updateRow(db, ctx, 'invoices', r0.id, { exported_at: new Date() }, { before });
        }
      });
    }
    const { toCsv } = await import('../lib/csv.js');
    const csv = toCsv(rows.map((x) => ({ 'Bill No': x.invoice_number, Vendor: x.vendor_name, 'Bill Date': x.invoice_date, 'Due Date': x.due_date ?? '', Unit: x.unit_number ?? '',
      Memo: x.work_description ?? '', Parts: (x.parts_cents / 100).toFixed(2), Labor: (x.labor_cents / 100).toFixed(2), Tax: (x.tax_cents / 100).toFixed(2), Other: (x.other_cents / 100).toFixed(2),
      Amount: (x.total_cents / 100).toFixed(2), Status: x.status, 'Work Order': x.wo_number ?? '', Warranty: x.warranty_claim ? 'Yes' : 'No' })));
    ctx.res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="invoices-${new Date().toISOString().slice(0, 10)}.csv"` });
    ctx.res.end(csv);
    ctx.handled = true;
  });
}
