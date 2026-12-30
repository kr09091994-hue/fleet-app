// Alerts (Samsara), webhook, documents, notifications, files, settings, audit history, CSV import.
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { hasPerm, perm, requireUser } from '../lib/auth.js';
import { config } from '../lib/config.js';
import { parseCsv } from '../lib/csv.js';
import { getForUpdate, insertRow, softDelete, updateRow, zOptDate, zOptStr } from '../lib/crud.js';
import { one, pool, q, tx } from '../lib/db.js';
import { HttpError, Router, badRequest, conflict, forbidden, notFound, rateLimit } from '../lib/http.js';
import { ALLOWED_MIME, downloadUrl, newStorageKey, readLocal, uploadUrl, writeLocal } from '../lib/storage.js';
import { freshSafetyVideo, handleWebhook, runFullSync, samsaraEnabled, verifyWebhook } from '../integrations/samsara.js';
import { createDefect } from '../services/defects.js';
import { createWorkOrder } from '../services/workorders.js';
import { DEFAULT_SETTINGS, getSettings } from '../services/settings.js';
import { recalcPm } from '../services/pm.js';
import { normPhone } from './auth.js';
import { addDays, byDriver, mondayOf, weekPerformance } from '../services/performance.js';
import { fuelUnitHistory, fuelWeek } from '../services/fuel.js';

export function registerRecords(r: Router) {
  // ── Alerts ──
  r.get('/api/alerts', perm('alerts.view'), async (ctx) => {
    const p: unknown[] = []; const where = ['TRUE'];
    const st = ctx.query.status || 'new';
    if (st !== 'all') { p.push(st.split(',')); where.push(`s.status = ANY($${p.length}::text[])`); }
    if (ctx.query.category) { p.push(ctx.query.category.split(',')); where.push(`s.category = ANY($${p.length}::text[])`); }
    if (ctx.query.severity) { p.push(ctx.query.severity.split(',')); where.push(`s.severity = ANY($${p.length}::text[])`); }
    if (ctx.query.driver_id) { p.push(ctx.query.driver_id); where.push(`s.driver_id = $${p.length}`); }
    if (ctx.query.equipment_id) { p.push(ctx.query.equipment_id); where.push(`s.equipment_id = $${p.length}`); }
    if (ctx.query.from) { p.push(ctx.query.from); where.push(`s.occurred_at >= $${p.length}::date`); }
    if (ctx.query.to) { p.push(ctx.query.to); where.push(`s.occurred_at < $${p.length}::date + 1`); }
    where.push(`s.category <> 'ignored'`);
    if (ctx.query.kind === 'fault') where.push(`s.category = 'fault'`);
    else if (ctx.query.kind === 'driving') where.push(`s.category <> 'fault'`);
    if (ctx.query.search) { p.push(`%${ctx.query.search.trim()}%`); where.push(`(e.unit_number ILIKE $${p.length} OR d.name ILIKE $${p.length} OR s.event_type ILIKE $${p.length} OR s.description ILIKE $${p.length})`); }
    if (ctx.query.id) { p.push(ctx.query.id); where.splice(0, where.length, `s.id = $${p.length}`); }
    const limit = Math.min(Number(ctx.query.limit) || 200, ctx.query.equipment_id ? 3000 : 500);
    return q(`SELECT s.id, s.event_type, s.category, s.severity, s.occurred_at, s.lat, s.lng, s.address, s.description, s.video_url, s.status, s.reviewed_at, s.action, s.action_note,
      s.work_order_id, s.defect_id, s.driver_id, s.equipment_id, d.name AS driver_name, e.unit_number, u.name AS reviewed_by_name
      FROM samsara_events s LEFT JOIN drivers d ON d.id = s.driver_id LEFT JOIN equipment e ON e.id = s.equipment_id LEFT JOIN users u ON u.id = s.reviewed_by
      WHERE ${where.join(' AND ')} ORDER BY s.occurred_at DESC LIMIT ${limit}`, p);
  });

  // Dashcam video for a safety event (speeding, harsh brake, rolling stop…). Samsara links expire, so get fresh ones.
  r.get('/api/alerts/:id/video', perm('alerts.view'), async (ctx) => {
    const ev = await one(`SELECT id, samsara_event_id, video_url, raw, video_recall_id, video_recall_at FROM samsara_events WHERE id = $1`, [ctx.params.id]);
    if (!ev) throw notFound();
    // Samsara and Motive dashcam clips (both give links that expire, so get fresh ones).
    const fresh = await (await import('../services/alertsTelegram.js')).eventVideo(ev);
    if (fresh?.forward && fresh.forward !== ev.video_url) await q(`UPDATE samsara_events SET video_url = $2 WHERE id = $1`, [ev.id, fresh.forward]).catch(() => {});
    const sid = String(ev.samsara_event_id || '');
    return { forward: fresh?.forward ?? (sid.startsWith('motive:') ? null : ev.video_url) ?? ev.raw?.downloadForwardVideoUrl ?? null, inward: fresh?.inward ?? ev.raw?.downloadInwardVideoUrl ?? null, fresh: !!fresh,
      motive: sid.startsWith('motive:perf:'), recall_requested_at: ev.video_recall_at ?? null, recall_status: (fresh as any)?.recall ?? null };
  });
  // Speed around the event (to show on the dashcam video). Samsara: GPS speed history; Motive: the speeds on the event.
  r.get('/api/alerts/:id/speed', perm('alerts.view'), async (ctx) => {
    const ev = await one(`SELECT id, samsara_event_id, occurred_at, raw FROM samsara_events WHERE id = $1`, [ctx.params.id]);
    if (!ev) throw notFound();
    const sid = String(ev.samsara_event_id || ''); const at = Date.parse(ev.raw?.time || ev.occurred_at);
    let points: { t: number; mph: number }[] | null = null;
    if (sid.startsWith('safety:')) {
      const { samsaraEnabled, safetyEventSpeed } = await import('../integrations/samsara.js');
      if (samsaraEnabled()) points = await safetyEventSpeed(ev.raw).catch(() => null);
    }
    const near = points?.length ? points.reduce((b, p) => (Math.abs(p.t - at) < Math.abs(b.t - at) ? p : b)) : null;
    const m = ev.raw || {}; const num = (x: any) => (x == null || x === '' || isNaN(Number(x)) ? null : Math.round(Number(x)));
    return {
      at, points: points ?? [], source: points?.length ? 'samsara_gps' : null,
      at_speed: near ? near.mph : num(m.start_speed ?? m.speed ?? m.speed_mph),
      max_speed: points?.length ? Math.max(...points.map((p) => p.mph)) : num(m.max_speed ?? m.end_speed),
      speed_limit: num(m.speed_limit ?? m.posted_speed_limit ?? m.speedLimitMph),
    };
  });
  // Ask the Motive dashcam for the clip of this event (when Motive did not upload it by itself).
  r.post('/api/alerts/:id/request-video', perm('alerts.view'), async (ctx) => {
    const ev = await one(`SELECT id, samsara_event_id, raw, video_recall_id FROM samsara_events WHERE id = $1`, [ctx.params.id]);
    if (!ev) throw notFound();
    const { requestMotiveClip } = await import('../services/alertsTelegram.js');
    try { return { recall_id: await requestMotiveClip(ev) }; } catch (e) { throw badRequest((e as Error).message); }
  });
  // Send this alert to the alerts Telegram group again (with its video).
  r.post('/api/alerts/:id/telegram', perm('alerts.review'), async (ctx) => {
    const ev = await one(`SELECT * FROM samsara_events WHERE id = $1`, [ctx.params.id]);
    if (!ev) throw notFound();
    const { telegramViolation } = await import('../integrations/samsara.js');
    await telegramViolation(ev, undefined, true);
    const r2 = await one(`SELECT tg_state FROM samsara_events WHERE id = $1`, [ev.id]);
    if (r2?.tg_state !== 'pending') throw badRequest('Only violations, HOS and unplugged devices are sent to Telegram.');
    return { queued: true };
  });

  r.get('/api/alerts/count', async (ctx) => {
    if (!hasPerm(ctx, 'alerts.view')) return { new: 0 };
    // "new"/"high" = driving & safety alerts; fault codes are counted on their own.
    return one(`SELECT count(*) FILTER (WHERE category NOT IN ('fault','ignored'))::int AS new, count(*) FILTER (WHERE category NOT IN ('fault','ignored') AND severity = 'high')::int AS high,
      count(*) FILTER (WHERE category = 'fault')::int AS fault_new, count(DISTINCT equipment_id) FILTER (WHERE category = 'fault')::int AS fault_units
      FROM samsara_events WHERE status = 'new'`);
  });

  // Alerts grouped by unit: engine fault codes (kind=fault) or driving & safety events (kind=driving).
  // With equipment_id (or "none" for events with no unit) it returns that one unit: totals per type and every event.
  r.get('/api/alerts/units', perm('alerts.view'), async (ctx) => {
    const kind = ctx.query.kind === 'fault' ? 'fault' : 'driving';
    const p: unknown[] = []; const where = [kind === 'fault' ? `s.category = 'fault'` : `s.category NOT IN ('fault','ignored')`];
    const days = Number(ctx.query.days) || 0;
    if (days > 0) { p.push(days); where.push(`s.occurred_at > now() - ($${p.length} || ' days')::interval`); }
    if (ctx.query.status && ctx.query.status !== 'all') { p.push(ctx.query.status.split(',')); where.push(`s.status = ANY($${p.length}::text[])`); }
    const one_ = ctx.query.equipment_id;
    if (one_ === 'none') where.push('s.equipment_id IS NULL');
    else if (one_) { p.push(one_); where.push(`s.equipment_id = $${p.length}`); }
    if (ctx.query.search) { p.push(`%${ctx.query.search.trim()}%`); where.push(`(e.unit_number ILIKE $${p.length} OR d.name ILIKE $${p.length} OR s.event_type ILIKE $${p.length} OR s.description ILIKE $${p.length})`); }
    const rows = await q(`SELECT s.id, s.equipment_id, e.unit_number, e.make, e.model, d.name AS driver_name, s.event_type, s.category, s.description, s.severity, s.status, s.occurred_at, s.address, s.lat, s.lng, s.video_url
      FROM samsara_events s LEFT JOIN equipment e ON e.id = s.equipment_id LEFT JOIN drivers d ON d.id = s.driver_id
      WHERE ${where.join(' AND ')} ORDER BY s.occurred_at DESC LIMIT 20000`, p);
    // Fault codes are grouped by the code itself (description, e.g. "SPN 412 FMI 2 — ..."); driving events by their type (Speeding, Rolling Stop...).
    const typeOf = (x: any) => (kind === 'fault' ? (x.description || x.event_type) : x.event_type);
    const groups = new Map<string, any>();
    for (const x of rows) {
      const key = x.equipment_id || 'none';
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { equipment_id: x.equipment_id, unit_number: x.unit_number, make: x.make, model: x.model, total: 0, new_count: 0, high: 0, last_at: x.occurred_at, first_at: x.occurred_at, last_driver: null, drivers: new Set<string>(), types: new Map<string, any>() }));
      g.total++; if (x.status === 'new') g.new_count++; if (x.severity === 'high') g.high++;
      if (x.occurred_at < g.first_at) g.first_at = x.occurred_at;
      if (x.driver_name) { g.drivers.add(x.driver_name); if (!g.last_driver) g.last_driver = x.driver_name; }
      const t = typeOf(x);
      const tt = g.types.get(t) || { name: t, count: 0, new_count: 0, last_at: x.occurred_at, first_at: x.occurred_at, severity: x.severity };
      tt.count++; if (x.status === 'new') tt.new_count++; if (x.occurred_at < tt.first_at) tt.first_at = x.occurred_at;
      g.types.set(t, tt);
    }
    const units = [...groups.values()].map((g) => ({ ...g, drivers: [...g.drivers], types: [...g.types.values()].sort((a, b) => b.count - a.count) }))
      .sort((a, b) => +new Date(b.last_at) - +new Date(a.last_at));
    const totals = new Map<string, number>();
    for (const x of rows) { const t = kind === 'fault' ? 'Fault codes' : x.event_type; totals.set(t, (totals.get(t) || 0) + 1); }
    return { kind, units, total: rows.length, by_type: [...totals.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      events: one_ ? rows.slice(0, 3000) : undefined };
  });

  // ── Weekly performance: miles + safety events per unit and per driver ──
  r.get('/api/performance', perm('alerts.view'), async (ctx) => {
    const week = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.week || '') ? mondayOf(ctx.query.week + 'T12:00:00') : mondayOf();
    const company = String(ctx.query.company || '').slice(0, 60) || undefined;
    const res = await weekPerformance(week, undefined, company);
    const prev = await weekPerformance(addDays(week, -7), undefined, company);
    const prevBy = new Map(prev.units.map((u: any) => [u.equipment_id, u]));
    const units = res.units.map((u: any) => { const pu: any = prevBy.get(u.equipment_id); return { ...u, prev_miles: pu?.miles ?? null, prev_events: pu?.events ?? null, prev_score: pu?.score ?? null }; });
    return { ...res, units, drivers: byDriver(units), prev_totals: prev.totals, this_week: mondayOf() };
  });

  r.get('/api/performance/unit/:id', perm('alerts.view'), async (ctx) => {
    const n = Math.min(Math.max(Number(ctx.query.weeks) || 12, 2), 26);
    const end = mondayOf();
    const out = [];
    for (let i = 0; i < n; i++) {
      const w = addDays(end, -7 * i);
      const r = await weekPerformance(w, ctx.params.id);
      if (r.units[0]) out.push({ week: w, week_end: r.week_end, ...r.units[0] });
    }
    return { weeks: out };
  });

  // ── Fuel: gallons per truck per week (Samsara) × diesel price = cost ──
  // Relay fuel: see how Relay's servers answer our key (owner/admin only; the key itself is never returned).
  r.post('/api/fuel/relay/probe', perm('settings.manage'), async () => (await import('../integrations/relay.js')).probeRelay());
  r.get('/api/fuel', perm('costs.view'), async (ctx) => {
    const week = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.week || '') ? mondayOf(ctx.query.week + 'T12:00:00') : mondayOf();
    return fuelWeek(week, { refresh: ctx.query.refresh === '1' });
  });
  r.get('/api/fuel/unit/:id', perm('costs.view'), async (ctx) => {
    const n = Math.min(Math.max(Number(ctx.query.weeks) || 12, 2), 26);
    return fuelUnitHistory(ctx.params.id, n);
  });
  r.put('/api/fuel/price', perm('costs.view'), async (ctx) => {
    const b = z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), price: z.number().positive().max(49.99).nullable() }).parse(ctx.body);
    const week = mondayOf(b.week + 'T12:00:00');
    if (b.price == null) await q(`DELETE FROM fuel_prices WHERE week_start = $1`, [week]);
    else await q(`INSERT INTO fuel_prices (week_start, price, updated_by, updated_at) VALUES ($1,$2,$3,now())
                  ON CONFLICT (week_start) DO UPDATE SET price = $2, updated_by = $3, updated_at = now()`, [week, b.price, ctx.user!.id]);
    await audit(pool, ctx, 'fuel_prices', null, 'update', null, { week, price: b.price });
    return { ok: true, week, price: b.price };
  });
  r.put('/api/fuel/gallons', perm('costs.view'), async (ctx) => {
    const b = z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), equipment_id: z.string().uuid(), gallons: z.number().min(0).max(5000).nullable() }).parse(ctx.body);
    const week = mondayOf(b.week + 'T12:00:00');
    await q(`INSERT INTO fuel_weekly (equipment_id, week_start, manual_gallons, manual_by, manual_at) VALUES ($1,$2,$3,$4,now())
             ON CONFLICT (equipment_id, week_start) DO UPDATE SET manual_gallons = $3, manual_by = $4, manual_at = now()`, [b.equipment_id, week, b.gallons, ctx.user!.id]);
    await audit(pool, ctx, 'fuel_weekly', b.equipment_id, 'update', null, { week, manual_gallons: b.gallons });
    return { ok: true };
  });

  r.post('/api/alerts/:id/review', perm('alerts.view'), async (ctx) => {
    const b = z.object({ action: z.enum(['coaching', 'work_order', 'dismissed', 'none']), note: zOptStr,
      work_order: z.object({ description: z.string().trim().min(3), priority: z.enum(['urgent', 'high', 'normal', 'low']).optional() }).optional(),
      defect_severity: z.enum(['critical', 'major', 'minor']).optional() }).parse(ctx.body);
    if (b.action === 'work_order' && !hasPerm(ctx, 'workorders.edit') && !hasPerm(ctx, 'defects.report')) throw forbidden();
    if (b.action !== 'work_order' && !hasPerm(ctx, 'alerts.review')) throw forbidden();
    if (b.action === 'dismissed' && !b.note) throw badRequest('Give a reason for dismissing.');
    return tx(async (db) => {
      const ev = await one(`SELECT * FROM samsara_events WHERE id = $1 FOR UPDATE`, [ctx.params.id], db);
      if (!ev) throw notFound();
      let woId = null, defectId = null;
      if (b.action === 'work_order') {
        if (!ev.equipment_id) throw badRequest('This alert is not linked to a unit.');
        if (hasPerm(ctx, 'workorders.edit')) {
          const wo = await createWorkOrder(db, ctx, { equipment_id: ev.equipment_id, source: ev.category === 'fault' ? 'fault_code' : 'alert', category: ev.category === 'fault' ? 'engine' : 'other',
            description: b.work_order?.description || `${ev.event_type}: ${ev.description ?? ''}`, priority: b.work_order?.priority ?? 'high' });
          woId = wo.id;
        } else {
          const df = await createDefect(db, ctx, { equipment_id: ev.equipment_id, source: ev.category === 'fault' ? 'fault_code' : 'alert', source_id: ev.id, category: ev.category,
            description: `${ev.event_type}: ${ev.description ?? ''}`, severity: b.defect_severity ?? 'major' });
          defectId = df.id;
        }
      }
      const status = b.action === 'dismissed' ? 'dismissed' : b.action === 'none' ? 'reviewed' : 'actioned';
      const after = await one(`UPDATE samsara_events SET status = $2, reviewed_by = $3, reviewed_at = now(), action = $4, action_note = $5, work_order_id = COALESCE($6, work_order_id), defect_id = COALESCE($7, defect_id) WHERE id = $1 RETURNING *`,
        [ev.id, status, ctx.user!.id, b.action, b.note ?? null, woId, defectId], db);
      await audit(db, ctx, 'samsara_events', ev.id, 'status_change', { status: ev.status }, { status, action: b.action, note: b.note }, b.note);
      return after;
    });
  });

  r.post('/api/alerts/review-bulk', perm('alerts.review'), async (ctx) => {
    const b = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), note: zOptStr }).parse(ctx.body);
    return tx(async (db) => {
      const rows = await q(`UPDATE samsara_events SET status = 'reviewed', reviewed_by = $2, reviewed_at = now(), action = 'none', action_note = $3 WHERE id = ANY($1::uuid[]) AND status = 'new' RETURNING id`, [b.ids, ctx.user!.id, b.note ?? null], db);
      for (const x of rows) await audit(db, ctx, 'samsara_events', x.id, 'status_change', { status: 'new' }, { status: 'reviewed' }, 'bulk review');
      return { updated: rows.length };
    });
  });

  // Samsara webhook (no session; verified by HMAC signature)
  r.raw('POST', '/api/integrations/samsara/webhook', async (ctx) => {
    rateLimit(`wh:${ctx.ip}`, 600, 60_000);
    const ok = verifyWebhook(ctx.rawBody!, ctx.req.headers['x-samsara-timestamp'] as string, ctx.req.headers['x-samsara-signature'] as string);
    if (!ok) throw new HttpError(401, 'invalid signature');
    let payload: any;
    try { payload = JSON.parse(ctx.rawBody!.toString('utf8')); } catch { throw badRequest('invalid json'); }
    // respond fast; process right after
    setImmediate(() => handleWebhook(payload).catch((e) => console.error('[webhook]', e)));
    return { ok: true };
  });

  r.get('/api/integrations/samsara', perm('alerts.view'), async () => ({
    enabled: samsaraEnabled(), demoMode: config.samsara.demoMode && !samsaraEnabled(), webhookConfigured: !!config.samsara.webhookSecret,
    webhookUrl: `${config.appUrl}/api/integrations/samsara/webhook`, state: await q(`SELECT * FROM samsara_sync_state ORDER BY resource`),
  }));
  r.post('/api/integrations/motive/sync', perm('integrations.manage'), async () => {
    const { runMotiveSync } = await import('../integrations/motive.js');
    return { results: await runMotiveSync('all') };
  });

  // Admin test of a Motive video recall request (the only POST allowed here).
  r.post('/api/integrations/motive/recall-test', perm('integrations.manage'), async (ctx) => {
    const { motivePost } = await import('../integrations/motive.js');
    try { return { ok: true, data: await motivePost('/v1/video_recall_requests', ctx.body) }; } catch (e) { return { ok: false, error: (e as Error).message }; }
  });

  // Read-only look at Motive's own answer for one API path (admin only) — used to check Motive's data formats.
  r.get('/api/integrations/motive/probe', perm('integrations.manage'), async (ctx) => {
    const path = String(ctx.query.path || '');
    if (!/^\/v[0-9]\/[a-z0-9_\/]+$/i.test(path)) throw badRequest('path like /v1/vehicles');
    const { motiveGet } = await import('../integrations/motive.js');
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(ctx.query)) if (k !== 'path' && typeof v === 'string') params[k] = v;
    try { return { ok: true, data: await motiveGet(path, params) }; } catch (e) { return { ok: false, error: (e as Error).message }; }
  });

  // ── Meshy: 3D models for the yard map (trailers etc.). The key itself never leaves the server. ──
  r.get('/api/integrations/meshy/status', perm('integrations.manage'), async () => {
    const { meshyEnabled, meshyBalance, MODEL_PROMPTS } = await import('../integrations/meshy.js');
    const models = await q(`SELECT kind, status, progress, error, thumbnail_url, credits, flip, trk_bytes, version, updated_at FROM yard_models ORDER BY kind`);
    const presets = Object.keys(MODEL_PROMPTS);
    if (!meshyEnabled()) return { configured: false, ok: false, error: 'MESHY_API_KEY is not set in Railway.', models, presets };
    try {
      const b = await meshyBalance();
      return { configured: true, ok: true, balance: b.balance, monthly_credits: b.monthly_credits, permanent_credits: b.permanent_credits, monthly_resets_at: b.monthly_resets_at, models, presets };
    } catch (e) { return { configured: true, ok: false, error: (e as Error).message, models, presets }; }
  });
  r.post('/api/integrations/meshy/models', perm('integrations.manage'), async (ctx) => {
    const b = z.object({ kind: z.string().regex(/^[a-z0-9_]{2,30}$/), prompt: z.string().max(790).optional() }).parse(ctx.body);
    const { meshyEnabled, startModel, MODEL_PROMPTS } = await import('../integrations/meshy.js');
    if (!meshyEnabled()) throw badRequest('Add MESHY_API_KEY in Railway first.');
    if (!b.prompt && !MODEL_PROMPTS[b.kind]) throw badRequest('Describe the model to make.');
    if (await one(`SELECT 1 FROM yard_models WHERE kind = $1 AND status IN ('pending', 'preview', 'refine')`, [b.kind])) throw conflict('This model is already being made.');
    return startModel(b.kind, b.prompt);
  });
  r.post('/api/integrations/meshy/models/:kind/turn', perm('integrations.manage'), async (ctx) => {
    const m = await one(`UPDATE yard_models SET flip = NOT flip, version = version + 1, updated_at = now() WHERE kind = $1 RETURNING kind, flip`, [ctx.params.kind]);
    if (!m) throw notFound(); return m;
  });
  // Realistic photos for the fault-code explainer (Meshy text-to-image).
  r.get('/api/integrations/meshy/fault-images', perm('integrations.manage'), async () => (await import('../services/faultImages.js')).imageStatus());
  r.post('/api/integrations/meshy/fault-images', perm('integrations.manage'), async (ctx) => {
    const b = z.object({ keys: z.array(z.string().max(40)).max(80).optional(), again: z.boolean().optional() }).parse(ctx.body ?? {});
    const { meshyEnabled } = await import('../integrations/meshy.js');
    if (!meshyEnabled()) throw badRequest('Add MESHY_API_KEY in Railway first.');
    const { queueImages, stepImages } = await import('../services/faultImages.js');
    const queued = await queueImages(b.keys, !!b.again); await stepImages();
    return { queued };
  });
  r.get('/api/fault-images', async (ctx) => { requireUser(ctx); return q(`SELECT key, version FROM fault_images WHERE status = 'ready'`); });
  // A document opened from the ✅ button in the Telegram docs group: the private link itself is the key (no login).
  r.get('/api/public/docs/:token', async (ctx) => {
    const t = String(ctx.params.token || '');
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(t)) throw notFound();
    const f = await one(`SELECT f.storage_key, f.mime_type, f.filename FROM documents d JOIN files f ON f.id = d.file_id
      WHERE d.share_token = $1 AND d.deleted_at IS NULL AND f.deleted_at IS NULL`, [t]);
    if (!f) throw notFound();
    const { readStored } = await import('../lib/storage.js');
    const data = await readStored(f.storage_key);
    ctx.res.writeHead(200, { 'Content-Type': f.mime_type, 'Content-Length': data.length, 'Content-Disposition': `inline; filename="${String(f.filename).replace(/[^\w .-]/g, '')}"`,
      'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' });
    ctx.res.end(data); ctx.handled = true;
  });
  r.get('/api/fault-images/:key/image', async (ctx) => {
    requireUser(ctx);
    const { imageRow } = await import('../services/faultImages.js');
    const m = await imageRow(String(ctx.params.key).replace('.', ':'));
    if (!m) throw notFound();
    ctx.res.writeHead(200, { 'Content-Type': m.mime || 'image/png', 'Content-Length': m.image.length, 'Cache-Control': 'private, max-age=604800' });
    ctx.res.end(m.image); ctx.handled = true;
  });

  // The finished models, for the 3D yard map.
  r.get('/api/yard-models', async (ctx) => { requireUser(ctx); return q(`SELECT kind, flip, version FROM yard_models WHERE status = 'ready' AND trk IS NOT NULL`); });
  r.get('/api/yard-models/:kind/model', async (ctx) => {
    requireUser(ctx);
    const m = await one(`SELECT trk FROM yard_models WHERE kind = $1 AND trk IS NOT NULL`, [ctx.params.kind]);
    if (!m) throw notFound();
    ctx.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': m.trk.length, 'Cache-Control': 'private, max-age=604800' });
    ctx.res.end(m.trk); ctx.handled = true;
  });

  // Fill past weeks' mileage from Samsara (runs in the background, result in the sync state as "history_backfill").
  r.post('/api/integrations/samsara/history', perm('integrations.manage'), async (ctx) => {
    if (!samsaraEnabled()) throw badRequest('Add SAMSARA_API_TOKEN to the server environment first.');
    const weeks = Math.min(52, Math.max(1, Number(ctx.query.weeks) || 26));
    const { backfillOdometerHistory } = await import('../integrations/samsara.js');
    backfillOdometerHistory(weeks).catch((e) => console.error('[samsara] history backfill', e));
    return { started: true, weeks };
  });

  r.post('/api/integrations/samsara/sync', perm('integrations.manage'), async () => {
    if (!samsaraEnabled()) throw badRequest('Add SAMSARA_API_TOKEN to the server environment first.');
    return runFullSync('all');
  });

  // ── Documents & expirations ──
  const docSchema = z.object({ owner_type: z.enum(['equipment', 'driver', 'company']), owner_id: z.string().uuid().optional().nullable(), doc_type: z.string().trim().min(2),
    number: zOptStr, issued_at: zOptDate, expires_at: zOptDate, file_id: z.string().uuid().optional().nullable(), reminder_days: z.array(z.number().int().min(0).max(365)).optional(), notes: zOptStr });
  const DOCS = `SELECT doc.*, CASE doc.owner_type WHEN 'equipment' THEN e.unit_number WHEN 'driver' THEN d.name ELSE 'Company' END AS owner_name,
      CASE WHEN doc.expires_at IS NULL THEN 'no_expiry' WHEN doc.expires_at < current_date THEN 'expired' WHEN doc.expires_at <= current_date + 30 THEN 'expiring' ELSE 'valid' END AS expiry_status,
      doc.expires_at - current_date AS days_left
    FROM documents doc LEFT JOIN equipment e ON doc.owner_type = 'equipment' AND e.id = doc.owner_id LEFT JOIN drivers d ON doc.owner_type = 'driver' AND d.id = doc.owner_id`;
  r.get('/api/documents', async (ctx) => {
    const u = requireUser(ctx);
    const p: unknown[] = []; const where = ['doc.deleted_at IS NULL'];
    if (!hasPerm(ctx, 'documents.view')) { if (!u.driverId) throw forbidden(); p.push(u.driverId); where.push(`doc.owner_type = 'driver' AND doc.owner_id = $${p.length}`); }
    if (ctx.query.owner_type) { p.push(ctx.query.owner_type); where.push(`doc.owner_type = $${p.length}`); }
    if (ctx.query.owner_id) { p.push(ctx.query.owner_id); where.push(`doc.owner_id = $${p.length}`); }
    if (ctx.query.status === 'attention') where.push(`doc.expires_at <= current_date + 60`);
    return q(`${DOCS} WHERE ${where.join(' AND ')} ORDER BY doc.expires_at NULLS LAST`, p);
  });
  r.post('/api/documents', perm('documents.edit'), async (ctx) => {
    const b = docSchema.parse(ctx.body);
    if (b.owner_type !== 'company' && !b.owner_id) throw badRequest('Pick the unit or driver.');
    return tx(async (db) => {
      const d = await insertRow(db, ctx, 'documents', { ...b, reminder_days: b.reminder_days ?? [60, 30, 7] });
      if (b.file_id) await db.query(`UPDATE files SET linked_type = 'document', linked_id = $1 WHERE id = $2`, [d.id, b.file_id]);
      await syncDriverExpiry(db, ctx, d);
      return d;
    });
  });
  r.patch('/api/documents/:id', perm('documents.edit'), async (ctx) => {
    const b = docSchema.partial().parse(ctx.body);
    return tx(async (db) => {
      const d = await updateRow(db, ctx, 'documents', ctx.params.id, { ...b, ...(b.expires_at !== undefined ? { last_reminder_sent_for: null } : {}) });
      if (b.file_id) await db.query(`UPDATE files SET linked_type = 'document', linked_id = $1 WHERE id = $2`, [d.id, b.file_id]);
      await syncDriverExpiry(db, ctx, d);
      return d;
    });
  });
  r.delete('/api/documents/:id', perm('documents.edit'), async (ctx) => tx((db) => softDelete(db, ctx, 'documents', ctx.params.id)));

  // ── Notifications ──
  r.get('/api/notifications', async (ctx) => {
    const u = requireUser(ctx);
    const rows = await q(`SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [u.id]);
    const unread = await one(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [u.id]);
    return { items: rows, unread: unread.n };
  });
  r.post('/api/notifications/read', async (ctx) => {
    const u = requireUser(ctx);
    const b = z.object({ ids: z.array(z.string().uuid()).optional() }).parse(ctx.body || {});
    await q(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL ${b.ids ? 'AND id = ANY($2::uuid[])' : ''}`, b.ids ? [u.id, b.ids] : [u.id]);
    return { ok: true };
  });

  // ── Files ──
  r.post('/api/files', async (ctx) => {
    const u = requireUser(ctx);
    const b = z.object({ filename: z.string().trim().min(1).max(200), mime_type: z.string(), size_bytes: z.number().int().positive() }).parse(ctx.body);
    if (!ALLOWED_MIME.includes(b.mime_type)) throw badRequest('Only photos (JPG/PNG/HEIC/WebP), PDF or CSV files can be uploaded.');
    if (b.size_bytes > config.storage.maxBytes) throw badRequest(`File is too large (max ${Math.round(config.storage.maxBytes / 1048576)} MB).`);
    rateLimit(`upload:${u.id}`, 120, 60 * 60_000);
    const key = newStorageKey(b.filename);
    const f = await one(`INSERT INTO files (storage_key, filename, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [key, b.filename, b.mime_type, b.size_bytes, u.id]);
    return { id: f.id, upload_url: uploadUrl(f.id, key, b.mime_type), method: 'PUT', headers: { 'Content-Type': b.mime_type } };
  });
  r.post('/api/files/:id/complete', async (ctx) => {
    const u = requireUser(ctx);
    const f = await one(`UPDATE files SET status = 'uploaded' WHERE id = $1 AND uploaded_by = $2 RETURNING id`, [ctx.params.id, u.id]);
    if (!f) throw notFound();
    return { ok: true };
  });
  // local-storage upload target (dev / single server). With S3 the browser uploads straight to the bucket.
  r.raw('PUT', '/api/files/:id/content', async (ctx) => {
    const u = requireUser(ctx);
    if (config.storage.driver !== 'local') throw notFound();
    const f = await one(`SELECT * FROM files WHERE id = $1 AND uploaded_by = $2 AND status = 'pending'`, [ctx.params.id, u.id]);
    if (!f) throw notFound();
    if (!ctx.rawBody?.length) throw badRequest('Empty file');
    await writeLocal(f.storage_key, ctx.rawBody);
    await q(`UPDATE files SET status = 'uploaded', size_bytes = $2 WHERE id = $1`, [f.id, ctx.rawBody.length]);
    return { ok: true };
  });
  r.get('/api/files/:id', async (ctx) => {
    requireUser(ctx);
    const f = await one(`SELECT * FROM files WHERE id = $1 AND deleted_at IS NULL`, [ctx.params.id]);
    if (!f) throw notFound();
    await assertFileAccess(ctx, f);
    return { id: f.id, filename: f.filename, mime_type: f.mime_type, url: downloadUrl(f.id, f.storage_key, f.filename) };
  });
  r.get('/api/files/:id/content', async (ctx) => {
    requireUser(ctx);
    const f = await one(`SELECT * FROM files WHERE id = $1 AND deleted_at IS NULL AND status = 'uploaded'`, [ctx.params.id]);
    if (!f || config.storage.driver !== 'local') throw notFound();
    await assertFileAccess(ctx, f);
    const data = await readLocal(f.storage_key);
    ctx.res.writeHead(200, { 'Content-Type': f.mime_type, 'Content-Length': data.length, 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': `inline; filename="${f.filename.replace(/"/g, '')}"` });
    ctx.res.end(data);
    ctx.handled = true;
  });

  // ── Settings ──
  r.get('/api/settings', async (ctx) => { requireUser(ctx); return getSettings(); });
  r.patch('/api/settings', perm('settings.manage'), async (ctx) => {
    const b = z.record(z.any()).parse(ctx.body);
    return tx(async (db) => {
      const before = await getSettings(db);
      for (const [k, v] of Object.entries(b)) {
        if (!(k in DEFAULT_SETTINGS)) throw badRequest(`Unknown setting ${k}`);
        const def = (DEFAULT_SETTINGS as any)[k];
        if (typeof def !== typeof v || Array.isArray(def) !== Array.isArray(v)) throw badRequest(`Setting ${k} has the wrong type.`);
        await db.query(`INSERT INTO settings (key, value, updated_by) VALUES ($1,$2::jsonb,$3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`, [k, JSON.stringify(v), ctx.user!.id]);
      }
      const after = await getSettings(db);
      await audit(db, ctx, 'settings', null, 'update', before, after);
      return after;
    });
  });

  // ── Audit history ──
  r.get('/api/audit', perm('audit.view'), async (ctx) => {
    const p: unknown[] = []; const where = ['TRUE'];
    if (ctx.query.table) { p.push(ctx.query.table); where.push(`a.table_name = $${p.length}`); }
    if (ctx.query.record_id) { p.push(ctx.query.record_id); where.push(`a.record_id = $${p.length}`); }
    if (ctx.query.user_id) { p.push(ctx.query.user_id); where.push(`a.changed_by = $${p.length}`); }
    return q(`SELECT a.*, u.name AS changed_by_name FROM audit_log a LEFT JOIN users u ON u.id = a.changed_by WHERE ${where.join(' AND ')} ORDER BY a.changed_at DESC, a.id DESC LIMIT 300`, p);
  });
  // history of one record — visible to anyone who can see the module (used by the "History" panel)
  r.get('/api/history/:table/:id', async (ctx) => {
    requireUser(ctx);
    const allowed: Record<string, Parameters<typeof hasPerm>[1]> = { equipment: 'equipment.view', defects: 'defects.viewAll', work_orders: 'workorders.view', inspections: 'pm.view', invoices: 'invoices.view', drivers: 'drivers.view', documents: 'documents.view', yard_checks: 'yard.view', samsara_events: 'alerts.view' };
    const pm = allowed[ctx.params.table];
    if (!pm || !hasPerm(ctx, pm)) throw forbidden();
    return q(`SELECT a.id, a.action, a.changed_at, a.reason, a.before, a.after, u.name AS changed_by_name FROM audit_log a LEFT JOIN users u ON u.id = a.changed_by WHERE a.table_name = $1 AND a.record_id = $2 ORDER BY a.changed_at DESC, a.id DESC LIMIT 200`, [ctx.params.table, ctx.params.id]);
  });

  // ── CSV import (units, drivers, PM baselines, documents) ──
  r.post('/api/import/:kind', perm('import.run'), async (ctx) => {
    const kind = ctx.params.kind;
    const b = z.object({ csv: z.string().min(1).max(5_000_000), dry_run: z.boolean().default(true) }).parse(ctx.body);
    const rows = parseCsv(b.csv);
    if (!rows.length) throw badRequest('No rows found. The first line must be the column headers.');
    if (rows.length > 5000) throw badRequest('Import at most 5,000 rows at a time.');
    const results: { row: number; ok: boolean; message: string }[] = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (let i = 0; i < rows.length; i++) {
        await client.query('SAVEPOINT r');
        try {
          const msg = await importRow(client, ctx, kind, rows[i]);
          await client.query('RELEASE SAVEPOINT r');
          results.push({ row: i + 2, ok: true, message: msg });
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT r');
          const m = e instanceof z.ZodError ? e.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') : (e as Error).message;
          results.push({ row: i + 2, ok: false, message: m });
        }
      }
      if (b.dry_run) await client.query('ROLLBACK');
      else { await client.query('COMMIT'); await recalcPm(); }
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    finally { client.release(); }
    return { dry_run: b.dry_run, total: rows.length, ok: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok).length, results };
  });
}

async function syncDriverExpiry(db: any, ctx: any, d: any) {
  // keep driver CDL / medical expiry columns in sync with the document of that type (used by check-out rules)
  if (d.owner_type !== 'driver' || !d.owner_id) return;
  const t = d.doc_type.toLowerCase();
  const col = /med/.test(t) ? 'medical_expiry' : /cdl|license/.test(t) ? 'cdl_expiry' : null;
  if (col) await updateRow(db, ctx, 'drivers', d.owner_id, { [col]: d.expires_at });
}

async function assertFileAccess(ctx: any, f: any) {
  const u = ctx.user;
  if (f.uploaded_by === u.id) return;
  const map: Record<string, any> = { defect: 'defects.viewAll', invoice: 'invoices.view', check_event: 'checkin.viewAll', yard_entry: 'yard.view', document: 'documents.view', inspection: 'pm.view', work_order: 'workorders.view' };
  if (f.linked_type && map[f.linked_type] && hasPerm(ctx, map[f.linked_type])) return;
  if (f.linked_type === 'defect') { const d = await one(`SELECT reported_by FROM defects WHERE id = $1`, [f.linked_id]); if (d?.reported_by === u.id) return; }
  if (hasPerm(ctx, 'audit.view')) return;
  throw notFound();
}

const yes = (v?: string) => /^(y|yes|true|1|x)$/i.test(v || '');
const dateOrNull = (v?: string) => {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  throw new Error(`Date "${v}" not understood — use YYYY-MM-DD or MM/DD/YYYY`);
};
const intOrNull = (v?: string) => { if (!v) return null; const n = Number(v.replace(/[,\s]/g, '')); if (!Number.isFinite(n)) throw new Error(`"${v}" is not a number`); return Math.round(n); };

async function importRow(db: any, ctx: any, kind: string, row: Record<string, string>): Promise<string> {
  if (kind === 'equipment') {
    const unit = row.unit_number || row.unit || row.unit_no;
    if (!unit) throw new Error('unit_number is required');
    const type = (row.type || 'tractor').toLowerCase().replace(/\s+/g, '_');
    if (!['tractor', 'straight_truck', 'trailer', 'reefer', 'other'].includes(type)) throw new Error(`type "${row.type}" must be tractor, straight_truck, trailer, reefer or other`);
    const data: any = { type, year: intOrNull(row.year), make: row.make || null, model: row.model || null, vin: row.vin ? row.vin.toUpperCase() : null, plate: row.plate || null, plate_state: row.plate_state || null,
      ownership: (row.ownership || 'owned').toLowerCase().replace(/[\s-]+/g, '_'), in_service_date: dateOrNull(row.in_service_date), trailer_subtype: row.trailer_subtype || null };
    if (row.oil_type) data.oil_type = row.oil_type;
    const ex = await one(`SELECT * FROM equipment WHERE lower(unit_number) = lower($1) AND deleted_at IS NULL`, [unit], db);
    let id;
    if (ex) { await updateRow(db, ctx, 'equipment', ex.id, data, { before: ex }); id = ex.id; }
    else id = (await insertRow(db, ctx, 'equipment', { unit_number: unit, ...data })).id;
    const odo = intOrNull(row.odometer || row.current_odometer);
    if (odo) await db.query(`UPDATE equipment SET current_odometer = GREATEST(COALESCE(current_odometer,0), $2), odometer_updated_at = now() WHERE id = $1`, [id, odo]);
    if (odo) await db.query(`INSERT INTO odometer_readings (equipment_id, reading, source, recorded_by) VALUES ($1,$2,'import',$3)`, [id, odo, ctx.user.id]);
    return ex ? `Updated unit ${unit}` : `Added unit ${unit}`;
  }
  if (kind === 'drivers') {
    if (!row.name) throw new Error('name is required');
    const phone = row.phone ? normPhone(row.phone) : null;
    const data: any = { name: row.name, phone, employee_id: row.employee_id || null, cdl_number: row.cdl_number || null, cdl_state: row.cdl_state || null, cdl_class: row.cdl_class || null,
      cdl_expiry: dateOrNull(row.cdl_expiry), medical_expiry: dateOrNull(row.medical_expiry), hire_date: dateOrNull(row.hire_date) };
    const ex = await one(`SELECT * FROM drivers WHERE deleted_at IS NULL AND ((employee_id IS NOT NULL AND employee_id = $1) OR ($2::text IS NOT NULL AND phone = $2) OR lower(name) = lower($3)) LIMIT 1`, [data.employee_id, phone, row.name], db);
    if (ex) { await updateRow(db, ctx, 'drivers', ex.id, data, { before: ex }); return `Updated ${row.name}`; }
    await insertRow(db, ctx, 'drivers', data);
    return `Added ${row.name}`;
  }
  if (kind === 'pm_baseline') {
    const eq = await one(`SELECT id FROM equipment WHERE lower(unit_number) = lower($1) AND deleted_at IS NULL`, [row.unit_number || row.unit], db);
    if (!eq) throw new Error(`Unit "${row.unit_number || row.unit}" not found — import units first`);
    const s = await one(`SELECT id FROM pm_schedules WHERE lower(name) = lower($1) AND deleted_at IS NULL`, [row.pm_name || row.pm], db);
    if (!s) throw new Error(`PM schedule "${row.pm_name || row.pm}" not found`);
    const done = dateOrNull(row.last_done_date || row.done_on);
    if (!done) throw new Error('last_done_date is required');
    const { markPmDone } = await import('../services/pm.js');
    await markPmDone(db, eq.id, s.id, new Date(done + 'T12:00:00Z'), intOrNull(row.last_done_odometer || row.odometer), intOrNull(row.last_done_engine_hours), null);
    if (row.last_done_note || row.note) await db.query(`UPDATE equipment_pm_status SET last_done_note = $3 WHERE equipment_id = $1 AND pm_schedule_id = $2`, [eq.id, s.id, row.last_done_note || row.note]);
    return `PM baseline set for ${row.unit_number || row.unit}`;
  }
  if (kind === 'documents') {
    const ownerType = (row.owner_type || 'equipment').toLowerCase();
    let ownerId = null;
    if (ownerType === 'equipment') ownerId = (await one(`SELECT id FROM equipment WHERE lower(unit_number) = lower($1) AND deleted_at IS NULL`, [row.owner || row.unit_number], db))?.id;
    else if (ownerType === 'driver') ownerId = (await one(`SELECT id FROM drivers WHERE lower(name) = lower($1) AND deleted_at IS NULL`, [row.owner || row.driver], db))?.id;
    if (ownerType !== 'company' && !ownerId) throw new Error(`${ownerType} "${row.owner}" not found`);
    if (!row.doc_type) throw new Error('doc_type is required');
    const d = await insertRow(db, ctx, 'documents', { owner_type: ownerType, owner_id: ownerId, doc_type: row.doc_type, number: row.number || null, expires_at: dateOrNull(row.expires_at || row.expiry), issued_at: dateOrNull(row.issued_at) });
    await syncDriverExpiry(db, ctx, d);
    return `Added ${row.doc_type} for ${row.owner || 'company'}`;
  }
  throw new Error(`Unknown import type ${kind}`);
}
