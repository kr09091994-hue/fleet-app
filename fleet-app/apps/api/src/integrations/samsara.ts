// Samsara integration (https://developers.samsara.com).
// Strategy: webhooks for real-time alerts + cursor-based polling as a safety net, so nothing is missed.
// All mapping is defensive: unknown/missing fields are tolerated and the raw payload is kept.
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../lib/config.js';
import { Db, one, pool, q } from '../lib/db.js';
import { notifyRoles } from '../lib/notify.js';
import { createDefect } from '../services/defects.js';
import { recalcPm } from '../services/pm.js';
import { getSettings } from '../services/settings.js';

const M_PER_MI = 1609.344;
export const samsaraEnabled = () => !!config.samsara.apiToken;

// Several Samsara accounts (orgs) can be connected: SAMSARA_API_TOKEN (main), SAMSARA_API_TOKEN_EX (Atlantic Union Express) and SAMSARA_API_TOKEN_DL (Dreamline Group Inc).
// Each sync runs inside one account's context; its sync state is stored per account ("vehicles", "vehicles@ex", …).
type Org = { key: string; token: string };
export const samsaraOrgs = (): Org[] =>
  [{ key: 'main', token: config.samsara.apiToken }, { key: 'ex', token: config.samsara.apiTokenEx }, { key: 'dl', token: config.samsara.apiTokenDl }].filter((o) => o.token);
const orgCtx = new AsyncLocalStorage<Org>();
const curOrg = () => orgCtx.getStore() ?? samsaraOrgs()[0] ?? { key: 'main', token: config.samsara.apiToken };
/** Sync-state name for the account being synced. */
const R = (name: string) => (curOrg().key === 'main' ? name : `${name}@${curOrg().key}`);

// ── HTTP client with pagination + 429 back-off ──
async function sget(path: string, params: Record<string, string | undefined> = {}): Promise<any> {
  const url = new URL(path, config.samsara.baseUrl);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${curOrg().token}`, Accept: 'application/json' } });
    if (r.status === 429 || r.status >= 500) {
      const wait = Number(r.headers.get('retry-after')) * 1000 || 1000 * 2 ** attempt;
      await new Promise((res) => setTimeout(res, Math.min(wait, 30_000)));
      continue;
    }
    if (!r.ok) throw new Error(`Samsara ${r.status} ${path}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
  throw new Error(`Samsara ${path}: too many retries`);
}

async function* paged(path: string, params: Record<string, string | undefined> = {}) {
  let after: string | undefined;
  for (let i = 0; i < 200; i++) {
    const res = await sget(path, { ...params, after });
    for (const item of res.data ?? []) yield item;
    if (!res.pagination?.hasNextPage) return;
    after = res.pagination.endCursor;
  }
}

async function syncState(resource: string) {
  return (await one(`SELECT * FROM samsara_sync_state WHERE resource = $1`, [resource])) ?? { resource, cursor: null };
}
export async function saveState(resource: string, ok: boolean, cursor?: string | null, err?: string) {
  await q(`INSERT INTO samsara_sync_state (resource, cursor, last_success_at, last_error, last_error_at, consecutive_failures)
           VALUES ($1, $2, CASE WHEN $3 THEN now() END, $4, CASE WHEN $3 THEN NULL ELSE now() END, CASE WHEN $3 THEN 0 ELSE 1 END)
           ON CONFLICT (resource) DO UPDATE SET
             cursor = COALESCE($2, samsara_sync_state.cursor),
             last_success_at = CASE WHEN $3 THEN now() ELSE samsara_sync_state.last_success_at END,
             last_error = CASE WHEN $3 THEN NULL ELSE $4 END,
             last_error_at = CASE WHEN $3 THEN samsara_sync_state.last_error_at ELSE now() END,
             consecutive_failures = CASE WHEN $3 THEN 0 ELSE samsara_sync_state.consecutive_failures + 1 END`,
    [resource, cursor ?? null, ok, err ?? null]);
  if (!ok) {
    const s = await syncState(resource);
    if (s.consecutive_failures === 3) {
      await notifyRoles(['admin'], { type: 'samsara_error', title: `Samsara sync failing: ${resource}`, body: err, link: '/settings/integrations', dedupeKey: `samsara_err:${resource}:${new Date().toISOString().slice(0, 13)}`, email: true });
    }
  }
}

async function run(resource: string, fn: () => Promise<string | null | void>) {
  try { const cursor = await fn(); await saveState(resource, true, cursor || null); return { resource, ok: true }; }
  catch (e) {
    const msg = (e as Error).message;
    if (/ 403 /.test(msg) && /license/i.test(msg)) { // feature not included in this Samsara plan: skip quietly
      await saveState(resource, true, null);
      await q(`UPDATE samsara_sync_state SET last_error = 'Not included in your Samsara plan (skipped)' WHERE resource = $1`, [resource]);
      return { resource, ok: true, skipped: true };
    }
    console.error(`[samsara] ${resource}`, msg); await saveState(resource, false, null, msg); return { resource, ok: false, error: msg };
  }
}

const audCtx = { user: null, ip: 'samsara' };

// ── Vehicles / trailers / drivers ──
export async function syncVehicles() {
  return run(R('vehicles'), async () => {
    const addNew = (await getSettings()).samsara_add_new_units;
    for await (const v of paged('/fleet/vehicles', { limit: '512' })) {
      // An old device of a unit that got a new Samsara gateway: leave it alone (the unit now follows the new one).
      if (await one(`SELECT 1 FROM samsara_vehicle_aliases WHERE samsara_vehicle_id = $1`, [String(v.id)])) continue;
      const unit = String(v.name ?? v.id).trim();
      const vin = v.vin ? String(v.vin).toUpperCase() : null;
      const gw = v.gateway?.serial ? String(v.gateway.serial).toUpperCase() : null;
      // leading unit number of the Samsara name: "Unit 3535 SENOL BALLI" -> "3535"
      const num = unit.replace(/^(unit|truck)\s*#?\s*/i, '').replace(/^#\s*/, '').trim().split(/\s+/)[0];
      const existing = await one(`SELECT id FROM equipment WHERE deleted_at IS NULL AND type NOT IN ('trailer','reefer') AND (samsara_vehicle_id = $1
          OR ($2::text IS NOT NULL AND upper(vin) = $2) OR lower(unit_number) = lower($3)
          OR ($4::text IS NOT NULL AND (upper(eld_serial) = $4 OR upper(samsara_gateway_serial) = $4))
          OR (samsara_vehicle_id IS NULL AND lower(unit_number) = lower($5)))
        ORDER BY (samsara_vehicle_id = $1) DESC NULLS LAST, ($4::text IS NOT NULL AND upper(eld_serial) = $4) DESC, (lower(unit_number) = lower($3)) DESC LIMIT 1`, [String(v.id), vin, unit, gw, num]);
      if (existing) {
        await q(`UPDATE equipment SET samsara_vehicle_id = $2, vin = COALESCE(vin, $3), make = COALESCE(make, $4), model = COALESCE(model, $5), year = COALESCE(year, $6),
                 plate = COALESCE(plate, $7), samsara_gateway_serial = COALESCE($8, samsara_gateway_serial), samsara_gateway_model = COALESCE($9, samsara_gateway_model), updated_at = now() WHERE id = $1`,
          [existing.id, String(v.id), vin, v.make ?? null, v.model ?? null, v.year ? Number(v.year) : null, v.licensePlate ?? null, v.gateway?.serial ? String(v.gateway.serial).toUpperCase() : null, v.gateway?.model ?? null]);
      } else if (addNew) {
        await q(`INSERT INTO equipment (unit_number, type, vin, make, model, year, plate, samsara_vehicle_id, samsara_gateway_serial, samsara_gateway_model, notes) VALUES ($1,'tractor',$2,$3,$4,$5,$6,$7,$8,$9,'Imported from Samsara')`,
          [unit, vin, v.make ?? null, v.model ?? null, v.year ? Number(v.year) : null, v.licensePlate ?? null, String(v.id), v.gateway?.serial ? String(v.gateway.serial).toUpperCase() : null, v.gateway?.model ?? null]);
      }
    }
  });
}

export async function syncTrailers() {
  return run(R('trailers'), async () => {
    const addNew = (await getSettings()).samsara_add_new_units;
    for await (const t of paged('/fleet/trailers', { limit: '512' })) {
      const unit = String(t.name ?? t.id).trim();
      const existing = await one(`SELECT id FROM equipment WHERE deleted_at IS NULL AND (samsara_asset_id = $1 OR lower(unit_number) = lower($2)) LIMIT 1`, [String(t.id), unit]);
      if (existing) await q(`UPDATE equipment SET samsara_asset_id = $2, updated_at = now() WHERE id = $1`, [existing.id, String(t.id)]);
      else if (addNew) await q(`INSERT INTO equipment (unit_number, type, samsara_asset_id, plate, notes) VALUES ($1,'trailer',$2,$3,'Imported from Samsara')`, [unit, String(t.id), t.licensePlate ?? null]);
    }
  });
}

export async function syncDrivers() {
  return run(R('drivers'), async () => {
    for await (const d of paged('/fleet/drivers', { limit: '512', driverActivationStatus: 'active' })) {
      const phone = d.phone ? String(d.phone).replace(/[^\d]/g, '').replace(/^1(\d{10})$/, '$1') : null;
      const existing = await one(`SELECT id FROM drivers WHERE deleted_at IS NULL AND (samsara_driver_id = $1 OR ($2::text IS NOT NULL AND phone = $2) OR lower(name) = lower($3)) ORDER BY (samsara_driver_id = $1) DESC NULLS LAST LIMIT 1`, [String(d.id), phone, d.name]);
      if (existing) {
        await q(`UPDATE drivers SET samsara_driver_id = $2, phone = COALESCE(phone, $3), cdl_number = COALESCE(cdl_number, $4), cdl_state = COALESCE(cdl_state, $5), updated_at = now() WHERE id = $1`,
          [existing.id, String(d.id), phone, d.licenseNumber ?? null, d.licenseState ?? null]);
      } else {
        await q(`INSERT INTO drivers (name, phone, cdl_number, cdl_state, samsara_driver_id) VALUES ($1,$2,$3,$4,$5)`, [d.name ?? 'Unknown', phone, d.licenseNumber ?? null, d.licenseState ?? null, String(d.id)]);
      }
    }
  });
}

// ── Vehicle stats feed: odometer, engine hours, fuel, GPS, fault codes ──
const lastVal = (arr: any) => (Array.isArray(arr) && arr.length ? arr[arr.length - 1] : null);

/** Stats feed page; if Samsara rejects an old/invalid cursor, start a fresh feed. */
async function feedPage(types: string, cursor: string | undefined) {
  try { return await sget('/fleet/vehicles/stats/feed', { types, after: cursor || undefined }); }
  catch (e) {
    if (cursor && /pagination cursor/i.test((e as Error).message)) return sget('/fleet/vehicles/stats/feed', { types });
    throw e;
  }
}

async function vehicleMap() {
  const rows = await q(`SELECT id, samsara_vehicle_id, unit_number FROM equipment WHERE samsara_vehicle_id IS NOT NULL AND deleted_at IS NULL`);
  return new Map(rows.map((r) => [r.samsara_vehicle_id, r]));
}

export async function syncStatsFeed() {
  const odo = await run(R('stats_odometer'), async () => {
    const st = await syncState(R('stats_odometer'));
    const map = await vehicleMap();
    let cursor = (st.cursor || undefined) as string | undefined;
    const touched = new Set<string>();
    for (let page = 0; page < 50; page++) {
      const res = await feedPage('obdOdometerMeters,gpsOdometerMeters,obdEngineSeconds', cursor);
      for (const v of res.data ?? []) {
        const eq = map.get(String(v.id)); if (!eq) continue;
        const obd = lastVal(v.obdOdometerMeters), gps = lastVal(v.gpsOdometerMeters), eng = lastVal(v.obdEngineSeconds);
        const meters = obd?.value ?? gps?.value;
        if (meters) {
          const miles = Math.round(Number(meters) / M_PER_MI);
          // Samsara is the source of truth for mileage (imported/typed values may be off), so it always wins.
          const r = await one(`UPDATE equipment SET current_odometer = $2, odometer_updated_at = now() WHERE id = $1 AND current_odometer IS DISTINCT FROM $2 AND (eld_provider IS NULL OR eld_provider NOT ILIKE 'motive%') RETURNING id`, [eq.id, miles]);
          if (r) { await q(`INSERT INTO odometer_readings (equipment_id, reading, source) VALUES ($1,$2,'samsara')`, [eq.id, miles]); touched.add(eq.id); }
        }
        if (eng?.value) await q(`UPDATE equipment SET current_engine_hours = round($2::numeric / 3600, 1) WHERE id = $1`, [eq.id, eng.value]);
      }
      cursor = res.pagination?.endCursor ?? cursor;
      if (!res.pagination?.hasNextPage) break;
    }
    for (const id of touched) await recalcPm(pool, id);
    return cursor;
  });

  const status = await run(R('stats_status'), async () => {
    const st = await syncState(R('stats_status'));
    const map = await vehicleMap();
    const s = await getSettings();
    let cursor = (st.cursor || undefined) as string | undefined;
    for (let page = 0; page < 50; page++) {
      const res = await feedPage('fuelPercents,gps,faultCodes', cursor);
      for (const v of res.data ?? []) {
        const eq = map.get(String(v.id)); if (!eq) continue;
        const fuel = lastVal(v.fuelPercents), gps = lastVal(v.gps);
        if (fuel?.value !== undefined) await q(`UPDATE equipment SET fuel_pct = $2 WHERE id = $1`, [eq.id, Math.round(fuel.value)]);
        if (gps) await q(`UPDATE equipment SET last_lat = $2, last_lng = $3, last_location = $4, location_updated_at = $5, last_speed_mph = $6 WHERE id = $1`,
          [eq.id, gps.latitude ?? null, gps.longitude ?? null, gps.reverseGeo?.formattedLocation ?? null, gps.time ?? new Date().toISOString(),
           gps.speedMilesPerHour != null ? Math.round(Number(gps.speedMilesPerHour)) : null]);
        if (s.samsara_import_types.includes('fault')) {
          for (const f of v.faultCodes ?? []) await ingestFaultCodes(eq, f);
        }
      }
      cursor = res.pagination?.endCursor ?? cursor;
      if (!res.pagination?.hasNextPage) break;
    }
    return cursor;
  });
  return [odo, status];
}

async function ingestFaultCodes(eq: { id: string; unit_number: string }, f: any) {
  const codes: any[] = [
    ...(f.j1939?.diagnosticTroubleCodes ?? []).map((c: any) => ({ code: `SPN ${c.spnId} FMI ${c.fmiId}`, desc: c.spnDescription || c.fmiDescription || c.fmiText, key: `${c.spnId}-${c.fmiId}`, sev: c.milStatus ? 'high' : 'medium' })),
    ...(f.obdii?.diagnosticTroubleCodes ?? []).flatMap((m: any) => [...(m.confirmedDtcs ?? []), ...(m.pendingDtcs ?? [])].map((c: any) => ({ code: c.dtcShortCode ?? c.dtcId, desc: c.dtcDescription, key: String(c.dtcId ?? c.dtcShortCode), sev: 'medium' }))),
  ];
  const day = String(f.time ?? new Date().toISOString()).slice(0, 10);
  for (const c of codes) {
    await upsertEvent({ samsara_event_id: `fault:${eq.id}:${c.key}:${day}`, event_type: 'Engine fault code', category: 'fault', severity: c.sev,
      equipment_id: eq.id, occurred_at: f.time ?? new Date().toISOString(), description: `${c.code}${c.desc ? ' — ' + c.desc : ''}`, raw: f });
  }
}

// ── Events (alerts) ──
type EventIn = { samsara_event_id: string; event_type: string; category: string; severity: string; driver_id?: string | null; equipment_id?: string | null;
  occurred_at: string; lat?: number | null; lng?: number | null; address?: string | null; description?: string | null; video_url?: string | null; raw?: any };

/** Event types we do not collect at all (owner's choice). */
const IGNORED_EVENT_TYPES = /obstruct/i;

/** The driver who had this truck checked out at time `at` (last check-out before it, with no check-in in between). */
export async function driverOnTruck(equipmentId: string, at: string, db: Db = pool): Promise<string | null> {
  const r = await one(`SELECT type, driver_id FROM check_events WHERE equipment_id = $1 AND deleted_at IS NULL AND occurred_at <= $2
      ORDER BY occurred_at DESC LIMIT 1`, [equipmentId, at], db);
  return r?.type === 'out' ? r.driver_id : null;
}

export async function upsertEvent(e: EventIn, db: Db = pool) {
  if (IGNORED_EVENT_TYPES.test(e.event_type || '')) return null; // e.g. Camera Obstruction — not wanted
  // No driver from the ELD (e.g. nobody logged in on Motive): use who had the truck checked out at that time.
  if (!e.driver_id && e.equipment_id && e.occurred_at) e.driver_id = await driverOnTruck(e.equipment_id, e.occurred_at, db);
  const row = await one(`INSERT INTO samsara_events (samsara_event_id, event_type, category, severity, driver_id, equipment_id, occurred_at, lat, lng, address, description, video_url, raw)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (samsara_event_id) DO NOTHING RETURNING *`,
    [e.samsara_event_id, e.event_type, e.category, e.severity, e.driver_id ?? null, e.equipment_id ?? null, e.occurred_at, e.lat ?? null, e.lng ?? null, e.address ?? null, e.description ?? null, e.video_url ?? null, e.raw ?? null], db);
  if (row && e.severity === 'high') {
    const unit = e.equipment_id ? (await one(`SELECT unit_number FROM equipment WHERE id = $1`, [e.equipment_id], db))?.unit_number : null;
    await notifyRoles(['dispatcher', 'manager'], { type: 'alert_high', title: `⚠️ ${e.event_type}${unit ? ' — Unit ' + unit : ''}`, body: e.description ?? undefined, link: `/alerts?id=${row.id}`, dedupeKey: `alert:${row.id}` }, db);
  }
  if (row) await telegramViolation(row, db).catch((err) => console.error('[telegram] violation', (err as Error).message));
  return row;
}

// Violations go to the alerts Telegram group (Samsara and Motive alike), with the dashcam video. Only new ones (last 6 hours), so a first import does not flood the chat.
const TG_VIOLATION = /stop sign|rolling|red light|phone|mobile|seat ?belt|distract|drows|collision|crash|unsafe lane|severe speeding|^hos/i;
export async function telegramViolation(row: any, db: Db = pool, force = false) {
  if (!force && Date.now() - Date.parse(row.occurred_at) > 6 * 3600_000) return;
  // Engine fault codes stay in the app (they repeat every day while the light is on); violations go to Telegram.
  if (!(row.category === 'hos' || row.category === 'device' || (row.category === 'safety' && TG_VIOLATION.test(row.event_type || '')))) return;
  const { publicBase } = await import('./telegram.js');
  // Place name: the event's own address, else the truck's GPS place if it was reported within 20 minutes of the event.
  const x = await one(`SELECT e.unit_number, d.name AS driver,
      CASE WHEN e.location_updated_at IS NOT NULL AND abs(extract(epoch FROM (e.location_updated_at - s.occurred_at))) < 1200 THEN e.last_location END AS near
    FROM samsara_events s LEFT JOIN equipment e ON e.id = s.equipment_id LEFT JOIN drivers d ON d.id = s.driver_id WHERE s.id = $1`, [row.id], db);
  const esc = (t: any) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const when = new Date(row.occurred_at).toLocaleString('en-US', { timeZone: config.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const src = String(row.samsara_event_id).startsWith('motive:') ? 'Motive' : 'Samsara';
  const icon = row.category === 'hos' ? '⏱' : row.category === 'device' ? '🔌' : '🚨';
  // Clean message: short tappable links, no long web addresses.
  const map = row.lat != null && row.lng != null ? `https://maps.google.com/?q=${row.lat},${row.lng}` : null;
  const place = row.address || x?.near || null;
  const desc = row.description && row.description !== row.event_type
    ? String(row.description).split(' · ').filter((p) => p && p !== row.event_type && p !== row.address && !/video in Motive/.test(p)).join(' · ') : '';
  const text = `${icon} <b>${esc(String(row.event_type).toUpperCase())}</b>\n`
    + `🚛 Unit <b>${esc(x?.unit_number ?? '—')}</b>${x?.driver ? `  ·  👤 ${esc(x.driver)}` : ''}\n`
    + `🕒 ${when}\n`
    + (place ? `📍 ${map ? `<a href="${map}">${esc(place)}</a>` : esc(place)}\n` : map ? `📍 <a href="${map}">Open on map</a>\n` : '')
    + (desc ? `ℹ️ ${esc(desc)}\n` : '')
    + `\n<a href="${publicBase()}/alerts?id=${row.id}">Open in Fleet App</a>  ·  📡 ${src}`;
  // Not to the PM service group: it waits for the dashcam video, then goes to the alerts group (services/alertsTelegram.ts).
  await q(`UPDATE samsara_events SET tg_state = 'pending', tg_text = $2, tg_queued_at = now() WHERE id = $1 AND (tg_state IS NULL OR $3)`, [row.id, text, force], db);
}

async function idsFor(vehicleId?: string, driverId?: string) {
  const eq = vehicleId ? await one(`SELECT id FROM equipment WHERE samsara_vehicle_id = $1 OR samsara_asset_id = $1 LIMIT 1`, [String(vehicleId)]) : null;
  const dr = driverId ? await one(`SELECT id FROM drivers WHERE samsara_driver_id = $1 LIMIT 1`, [String(driverId)]) : null;
  return { equipment_id: eq?.id ?? null, driver_id: dr?.id ?? null };
}

const HIGH_SAFETY = /collision|crash|near|distract|drowsy|mobile|phone|seat ?belt|rolling ?stop|red ?light|forward ?collision/i;

export async function syncSafetyEvents() {
  return run(R('safety_events'), async () => {
    const st = await syncState(R('safety_events'));
    // look back from the last successful window (minus 1h overlap; dedupe protects us), max 3 days
    const start = new Date(Math.max(st.cursor ? Date.parse(st.cursor) - 3600_000 : Date.now() - 86400_000, Date.now() - 3 * 86400_000));
    const end = new Date(Date.now() - 5 * 60_000); // Samsara recommends a short delay so event media is ready
    for await (const ev of paged('/fleet/safety-events', { startTime: start.toISOString(), endTime: end.toISOString(), limit: '200' })) {
      const ids = await idsFor(ev.vehicle?.id, ev.driver?.id);
      const labels = (ev.behaviorLabels ?? []).map((l: any) => l.name ?? l.label).filter(Boolean);
      const type = labels[0] ?? 'Safety event';
      await upsertEvent({ samsara_event_id: `safety:${ev.id}`, event_type: type, category: 'safety', severity: HIGH_SAFETY.test(labels.join(' ')) ? 'high' : 'medium', ...ids,
        occurred_at: ev.time, lat: ev.location?.latitude, lng: ev.location?.longitude, description: labels.join(', ') + (ev.maxAccelerationGForce ? ` (${Number(ev.maxAccelerationGForce).toFixed(2)} g)` : ''),
        video_url: ev.downloadForwardVideoUrl ?? null, raw: ev });
    }
    return end.toISOString();
  });
}

/**
 * Samsara video links expire after a while. Ask Samsara again for this safety event and get fresh
 * links to the road-facing (forward) and driver-facing (inward) videos. Tries each connected account.
 */
export async function freshSafetyVideo(raw: any): Promise<{ forward: string | null; inward: string | null } | null> {
  if (!raw?.id || !raw?.time) return null;
  const t = Date.parse(raw.time);
  const params = { startTime: new Date(t - 60_000).toISOString(), endTime: new Date(t + 60_000).toISOString(), vehicleIds: raw.vehicle?.id ? String(raw.vehicle.id) : undefined, limit: '50' };
  for (const org of samsaraOrgs()) {
    try {
      const found = await orgCtx.run(org, async () => {
        const res = await sget('/fleet/safety-events', params);
        return (res.data ?? []).find((e: any) => String(e.id) === String(raw.id)) ?? null;
      });
      if (found) return { forward: found.downloadForwardVideoUrl ?? null, inward: found.downloadInwardVideoUrl ?? null };
    } catch { /* try the next account */ }
  }
  return null;
}

/**
 * Speed around a safety event, from the truck's GPS history (Samsara), 45 s before to 45 s after.
 * Used to show the speed on top of the dashcam video.
 */
export async function safetyEventSpeed(raw: any): Promise<{ t: number; mph: number }[] | null> {
  if (!raw?.vehicle?.id || !raw?.time) return null;
  const t = Date.parse(raw.time);
  const params = { vehicleIds: String(raw.vehicle.id), types: 'gps', startTime: new Date(t - 45_000).toISOString(), endTime: new Date(t + 45_000).toISOString() };
  for (const org of samsaraOrgs()) {
    try {
      const pts = await orgCtx.run(org, async () => {
        const res = await sget('/fleet/vehicles/stats/history', params);
        const v = (res.data ?? []).find((x: any) => String(x.id) === String(raw.vehicle.id)) ?? (res.data ?? [])[0];
        return (v?.gps ?? []).map((g: any) => ({ t: Date.parse(g.time), mph: Math.round(Number(g.speedMilesPerHour ?? 0)) })).filter((p: any) => Number.isFinite(p.t));
      });
      if (pts.length) return pts.sort((a: any, b: any) => a.t - b.t);
    } catch { /* try the next account */ }
  }
  return null;
}

export async function syncDvirDefects() {
  return run(R('dvir_defects'), async () => {
    const st = await syncState(R('dvir_defects'));
    const start = new Date(Math.max(st.cursor ? Date.parse(st.cursor) - 3600_000 : Date.now() - 7 * 86400_000, Date.now() - 29 * 86400_000));
    const end = new Date();
    for await (const d of paged('/fleet/defects/history', { startTime: start.toISOString(), endTime: end.toISOString(), limit: '200' })) {
      if (d.isResolved) continue;
      const vid = d.vehicle?.id ?? d.trailer?.id;
      const ids = await idsFor(vid);
      if (!ids.equipment_id) continue;
      const exists = await one(`SELECT id FROM defects WHERE samsara_defect_id = $1`, [String(d.id)]);
      if (exists) continue;
      const text = `${d.defectType ?? 'DVIR defect'}${d.comment ? ': ' + d.comment : ''}`;
      await createDefect(pool, audCtx as any, { equipment_id: ids.equipment_id, source: 'samsara_dvir', description: text,
        severity: /brake|steer|tire|wheel|coupling|fifth|air|light/i.test(text) ? 'major' : 'minor', category: 'dvir', samsara_defect_id: String(d.id) });
    }
    return end.toISOString();
  });
}

export async function syncHosViolations() {
  return run(R('hos_violations'), async () => {
    const st = await syncState(R('hos_violations'));
    const start = new Date(Math.max(st.cursor ? Date.parse(st.cursor) - 3600_000 : Date.now() - 86400_000, Date.now() - 7 * 86400_000));
    const end = new Date();
    const res = await sget('/fleet/hos/violations', { startTime: start.toISOString(), endTime: end.toISOString() });
    for (const group of res.data ?? []) {
      for (const v of group.violations ?? [group]) {
        const ids = await idsFor(undefined, v.driver?.id ?? group.driver?.id);
        const t = v.violationStartTime ?? v.startTime ?? v.day?.startTime ?? end.toISOString();
        await upsertEvent({ samsara_event_id: `hos:${v.driver?.id ?? group.driver?.id}:${v.type}:${t}`, event_type: `HOS: ${v.type ?? 'violation'}`, category: 'hos', severity: 'high', ...ids,
          occurred_at: t, description: v.description ?? v.type, raw: v });
      }
    }
    return end.toISOString();
  });
}

async function runFullSyncOne(kind: 'all' | 'fast' = 'all') {
  const s = await getSettings();
  const out: any[] = [];
  // A newly connected account: load its trucks right away instead of waiting for the 6-hour full sync.
  if (kind === 'fast' && !(await syncState(R('vehicles'))).last_success_at) out.push(await syncVehicles());
  if (kind === 'all') out.push(await syncVehicles(), await syncTrailers(), await syncDrivers());
  out.push(...(await syncStatsFeed()));
  if (s.samsara_import_types.includes('safety')) out.push(await syncSafetyEvents());
  if (s.samsara_import_types.includes('dvir')) out.push(await syncDvirDefects());
  if (s.samsara_import_types.includes('hos')) out.push(await syncHosViolations());
  return out;
}

export async function runFullSync(kind: 'all' | 'fast' = 'all') {
  if (!samsaraEnabled()) return [{ resource: 'samsara', ok: false, error: 'SAMSARA_API_TOKEN not set' }];
  const out: any[] = [];
  for (const org of samsaraOrgs()) out.push(...(await orgCtx.run(org, () => runFullSyncOne(kind))));
  return out;
}

// ── Webhooks 2.0 ──
/**
 * Verify X-Samsara-Signature: "v1=" + hex(HMAC-SHA256(base64decode(secret), "v1:" + timestamp + ":" + rawBody)).
 * Rejects timestamps older than 5 minutes (replay protection). See Samsara "Webhooks 2.0 Reference".
 */
export function verifyWebhook(rawBody: Buffer, timestamp: string | undefined, signature: string | undefined) {
  if (!config.samsara.webhookSecret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const key = Buffer.from(config.samsara.webhookSecret, 'base64');
  const expected = 'v1=' + crypto.createHmac('sha256', key).update(`v1:${timestamp}:`).update(rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function handleWebhook(payload: any) {
  const id = payload.eventId ?? payload.id ?? crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex');
  const type = payload.eventType ?? 'Samsara alert';
  const data = payload.data ?? payload.event ?? {};
  const cond = Array.isArray(data.conditions) ? data.conditions[0] : null;
  const vehicleId = cond?.details?.vehicle?.id ?? data.vehicle?.id ?? cond?.details?.[Object.keys(cond?.details ?? {})[0]]?.vehicle?.id;
  const driverId = cond?.details?.driver?.id ?? data.driver?.id ?? cond?.details?.[Object.keys(cond?.details ?? {})[0]]?.driver?.id;
  const ids = await idsFor(vehicleId, driverId);
  const desc = cond?.description ?? data.configuration?.name ?? data.name ?? type;
  const category = /fault|engine|check engine|dtc/i.test(desc + type) ? 'fault' : /geofence|address/i.test(desc + type) ? 'geofence' : /hos|hours/i.test(desc + type) ? 'hos'
    : /dvir/i.test(desc + type) ? 'dvir' : /fuel/i.test(desc + type) ? 'fuel' : /unplug|offline|disconnect/i.test(desc + type) ? 'device' : 'safety';
  return upsertEvent({ samsara_event_id: `wh:${id}`, event_type: desc, category, severity: /harsh|collision|crash|panic|speed|hos|fault|unsafe/i.test(desc) ? 'high' : 'medium', ...ids,
    occurred_at: payload.eventTime ?? data.happenedAtTime ?? new Date().toISOString(), description: desc, raw: payload });
}

// ── Demo mode: fake telematics so the app can be tried without a Samsara token ──
const DEMO_TYPES = [
  ['Harsh braking', 'safety', 'medium'], ['Speeding (15+ over)', 'safety', 'high'], ['Harsh acceleration', 'safety', 'low'],
  ['Following distance', 'safety', 'medium'], ['Geofence exit: Main Yard', 'geofence', 'low'], ['Engine fault code', 'fault', 'medium'],
  ['HOS: 11-hour driving limit', 'hos', 'high'], ['Low fuel (< 15%)', 'fuel', 'low'],
];
export async function demoTick() {
  const trips = await q(`SELECT t.equipment_id, t.driver_id, e.unit_number FROM open_trips t JOIN equipment e ON e.id = t.equipment_id`);
  for (const t of trips) {
    await q(`UPDATE equipment SET current_odometer = COALESCE(current_odometer, 100000) + (20 + floor(random() * 40))::int, odometer_updated_at = now(),
             fuel_pct = GREATEST(5, COALESCE(fuel_pct, 90) - 1) WHERE id = $1`, [t.equipment_id]);
  }
  if (trips.length && Math.random() < 0.35) {
    const t = trips[Math.floor(Math.random() * trips.length)];
    const [type, cat, sev] = DEMO_TYPES[Math.floor(Math.random() * DEMO_TYPES.length)];
    await upsertEvent({ samsara_event_id: `demo:${crypto.randomUUID()}`, event_type: type, category: cat, severity: sev, equipment_id: t.equipment_id, driver_id: t.driver_id,
      occurred_at: new Date().toISOString(), lat: 32.78 + Math.random() * 0.3, lng: -96.8 + Math.random() * 0.3, address: 'Near Dallas, TX (demo)',
      description: cat === 'fault' ? 'SPN 3251 FMI 0 — DPF differential pressure (demo)' : `${type} (demo data)` });
  }
}

// ── Fuel & Energy report: gallons used per truck for a date range (needs the token scope "Read Fuel & Energy") ──
const ML_PER_GAL = 3785.411784;
function tzOffset(ymd: string, tz: string) {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date(`${ymd}T12:00:00Z`)).find((p) => p.type === 'timeZoneName')?.value || 'GMT';
  const m = s.match(/GMT([+-]\d{2}):?(\d{2})?/);
  return m ? `${m[1]}:${m[2] || '00'}` : 'Z';
}
export type FuelRow = { samsara_vehicle_id: string; name: string | null; gallons: number | null; miles: number | null; idle_hours: number | null; engine_hours: number | null };
/** Start and end are local dates (YYYY-MM-DD, both inclusive). Returns one row per vehicle across all connected accounts, plus per-account errors. */
export async function fuelEnergyReport(startYmd: string, endYmd: string, tz: string) {
  const rows: FuelRow[] = []; const errors: { org: string; error: string }[] = [];
  for (const org of samsaraOrgs()) {
    await orgCtx.run(org, async () => {
      try {
        let after: string | undefined;
        for (let i = 0; i < 50; i++) {
          const res = await sget('/fleet/reports/vehicles/fuel-energy', { startDate: `${startYmd}T00:00:00${tzOffset(startYmd, tz)}`, endDate: `${endYmd}T00:00:00${tzOffset(endYmd, tz)}`, energyType: 'fuel', after });
          const list = res?.data?.vehicleReports ?? (Array.isArray(res?.data) ? res.data : []);
          for (const v of list) {
            const ml = v.fuelConsumedMl ?? v.fuelConsumedMilliliters ?? null;
            const m = v.distanceTraveledMeters ?? null;
            rows.push({
              samsara_vehicle_id: String(v.vehicle?.id ?? v.vehicleId ?? ''), name: v.vehicle?.name ?? null,
              gallons: ml == null ? null : Math.round((Number(ml) / ML_PER_GAL) * 10) / 10,
              miles: m == null ? null : Math.round(Number(m) / M_PER_MI),
              idle_hours: v.engineIdleTimeDurationMs == null ? null : Math.round((Number(v.engineIdleTimeDurationMs) / 3_600_000) * 10) / 10,
              engine_hours: v.engineRunTimeDurationMs == null ? null : Math.round((Number(v.engineRunTimeDurationMs) / 3_600_000) * 10) / 10,
            });
          }
          if (!res?.pagination?.hasNextPage) break;
          after = res.pagination.endCursor;
        }
      } catch (e) { errors.push({ org: org.key, error: (e as Error).message.slice(0, 300) }); }
    });
  }
  return { rows, errors };
}

// ── Past mileage: Samsara's last known odometer at the start of every week (Monday 00:00), for every truck in every account ──
// The app only keeps readings from the day it was connected; this fills the weeks before that, so weekly miles, MPG and cost per mile
// also work for older weeks. Safe to run again: a reading is only added where the app has none near that time.
export async function backfillOdometerHistory(weeks = 26) {
  const tz = config.timezone;
  const map = new Map<string, { id: string }>(Array.from((await vehicleMap()).entries()).map(([k, v]) => [k, { id: v.id }]));
  for (const a of await q(`SELECT samsara_vehicle_id, equipment_id FROM samsara_vehicle_aliases`)) map.set(a.samsara_vehicle_id, { id: a.equipment_id });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const d0 = new Date(today + 'T12:00:00Z'); d0.setUTCDate(d0.getUTCDate() - ((d0.getUTCDay() + 6) % 7)); // this Monday
  const times: string[] = [];
  for (let i = 0; i <= weeks; i++) { const d = new Date(d0); d.setUTCDate(d.getUTCDate() - 7 * i); const ymd = d.toISOString().slice(0, 10); times.push(`${ymd}T00:00:00${tzOffset(ymd, tz)}`); }
  const points = new Map<string, Map<string, number>>(); // equipment id -> (point time -> miles)
  const errors: { org: string; error: string }[] = [];
  for (const org of samsaraOrgs()) {
    await orgCtx.run(org, async () => {
      try {
        for (const time of times) {
          for await (const v of paged('/fleet/vehicles/stats', { types: 'obdOdometerMeters,gpsOdometerMeters', time })) {
            const eq = map.get(String(v.id)); if (!eq) continue;
            const p = v.obdOdometerMeters?.value ? v.obdOdometerMeters : v.gpsOdometerMeters?.value ? v.gpsOdometerMeters : null;
            if (!p?.time) continue;
            if (!points.has(eq.id)) points.set(eq.id, new Map());
            points.get(eq.id)!.set(new Date(p.time).toISOString(), Math.round(Number(p.value) / M_PER_MI));
          }
        }
      } catch (e) { errors.push({ org: org.key, error: (e as Error).message.slice(0, 300) }); }
    });
  }
  let inserted = 0, found = 0; const units = new Set<string>();
  for (const [eqId, pts] of points) {
    for (const [time, miles] of [...pts.entries()].sort()) {
      found++;
      const r = await one(`INSERT INTO odometer_readings (equipment_id, reading, source, recorded_at)
        SELECT $1, $2, 'samsara', $3::timestamptz
        WHERE NOT EXISTS (SELECT 1 FROM odometer_readings o WHERE o.equipment_id = $1 AND o.recorded_at BETWEEN $3::timestamptz - interval '30 minutes' AND $3::timestamptz + interval '30 minutes')
          AND NOT EXISTS (SELECT 1 FROM odometer_readings o WHERE o.equipment_id = $1 AND o.ignored_at IS NULL AND o.recorded_at > $3::timestamptz AND o.reading < $2 - 50)
          AND NOT EXISTS (SELECT 1 FROM odometer_readings o WHERE o.equipment_id = $1 AND o.ignored_at IS NULL AND o.recorded_at < $3::timestamptz AND o.reading > $2 + 50)
        RETURNING id`, [eqId, miles, time]);
      if (r) { inserted++; units.add(eqId); }
    }
  }
  const summary = { at: new Date().toISOString(), weeks, trucks: points.size, readings_found: found, readings_added: inserted, trucks_updated: units.size, errors };
  await saveState('history_backfill', errors.length === 0, JSON.stringify(summary), errors.length ? errors.map((e) => `${e.org}: ${e.error}`).join(' | ') : undefined);
  return summary;
}
