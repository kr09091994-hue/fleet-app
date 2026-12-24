// Motive (KeepTruckin) integration: trucks, live mileage, location, fuel and engine fault codes.
// Auth: API key from Motive → Admin → Developers, sent as the X-Api-Key header (env MOTIVE_API_KEY).
// Samsara stays the source of truth for trucks that are in both systems; Motive fills in the rest.
import { config } from '../lib/config.js';
import { one, pool, q } from '../lib/db.js';
import { recordOdometer } from '../services/equipment.js';
import { recalcPm } from '../services/pm.js';
import { getSettings } from '../services/settings.js';
import { saveState, upsertEvent } from './samsara.js';

export const motiveEnabled = () => !!config.motive.apiKey;

export const motiveGet = (path: string, params: Record<string, string | number> = {}) => mget(path, params);
export const motivePost = (path: string, body: unknown) => mpost(path, body);
async function mget(path: string, params: Record<string, string | number> = {}): Promise<any> {
  const url = new URL(path, config.motive.baseUrl);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(url, { headers: { 'X-Api-Key': config.motive.apiKey, Accept: 'application/json' } });
    if (r.status === 429 || r.status >= 500) { await new Promise((res) => setTimeout(res, Math.min(1000 * 2 ** attempt, 30_000))); continue; }
    if (r.status === 401 || r.status === 403) throw new Error(`Motive ${r.status} ${path}: the API key was rejected. Check MOTIVE_API_KEY in Railway.`);
    if (!r.ok) throw new Error(`Motive ${r.status} ${path}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
  throw new Error(`Motive ${path}: too many retries`);
}

async function mpost(path: string, body: unknown): Promise<any> {
  const r = await fetch(new URL(path, config.motive.baseUrl), { method: 'POST', headers: { 'X-Api-Key': config.motive.apiKey, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`Motive ${r.status} ${path}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
}

/** Ask the dashcam to upload the clip of an event that Motive did not upload by itself ("video recall", 1 minute around the event). */
export async function motiveRequestRecall(raw: any): Promise<string | null> {
  const t = Date.parse(raw?.start_time ?? raw?.end_time ?? '');
  const num = raw?.vehicle?.number;
  if (!Number.isFinite(t) || !num) return null;
  const res = await mpost('/v1/video_recall_requests', { vehicle_number: String(num), start_time: new Date(t - 20_000).toISOString().replace(/\.\d{3}Z$/, 'Z'), duration: 1, recall_type: 'regular' });
  const x = res?.video_recall_request ?? res?.data ?? res;
  if (!x?.id) throw new Error(`Motive did not create the video request: ${JSON.stringify(res?.cameras ?? res).slice(0, 1200)}`);
  return String(x.id);
}
/** Download links of a finished video recall (road + driver camera), or null while it is still being prepared. */
export async function motiveRecallVideo(id: string): Promise<{ forward: string | null; inward: string | null; status: string } | null> {
  const res = await mget(`/v1/video_recall_requests/${encodeURIComponent(id)}`);
  const x = res?.video_recall_request ?? res?.data ?? res;
  let forward: string | null = null, inward: string | null = null;
  const urlOf = (o: any): string | null => {
    if (!o || typeof o !== 'object') return null;
    for (const [k, v] of Object.entries(o)) if (typeof v === 'string' && /^https?:\/\//.test(v) && /url|download|video|media/i.test(k)) return v;
    for (const v of Object.values(o)) { const u = typeof v === 'object' ? urlOf(v) : null; if (u) return u; }
    return null;
  };
  for (const c0 of x?.cameras ?? []) {
    const c = c0?.camera ?? c0;
    const u = urlOf(c);
    if (!u) continue;
    if (/driver/i.test(String(c.camera_position ?? c.position ?? c.cam_position ?? JSON.stringify(c)))) inward = inward ?? u; else forward = forward ?? u;
  }
  return { forward, inward, status: String(x?.status ?? '') };
}

/** Motive lists are paged with per_page / page_no and wrap each item, e.g. { vehicles: [{ vehicle: {...} }] }. */
async function* paged(path: string, listKey: string, itemKey: string, params: Record<string, string | number> = {}) {
  for (let page = 1; page <= 100; page++) {
    const res = await mget(path, { ...params, per_page: 100, page_no: page });
    const list: any[] = res[listKey] ?? res.data ?? [];
    for (const it of list) yield it?.[itemKey] ?? it;
    const pg = res.pagination;
    if (!list.length || !pg || page * Number(pg.per_page || 100) >= Number(pg.total || 0)) return;
  }
}

async function run(resource: string, fn: () => Promise<void>) {
  try { await fn(); await saveState(resource, true, null); return { resource, ok: true }; }
  catch (e) { const msg = (e as Error).message; console.error(`[motive] ${resource}`, msg); await saveState(resource, false, null, msg); return { resource, ok: false, error: msg }; }
}

const cleanUnit = (s: any) => String(s ?? '').split('/')[0].replace(/\b(unit|truck|trk)\b/gi, ' ').replace(/#/g, ' ').trim().split(/\s+/)[0] || '';

/** Find the app unit for a Motive vehicle: Motive ID, then VIN, then unit number (with or without "Unit"/"#"/leading zeros). */
async function matchUnit(v: any) {
  const num = cleanUnit(v.number ?? v.name);
  const vin = v.vin ? String(v.vin).toUpperCase() : null;
  return one(`SELECT id, samsara_vehicle_id, motive_vehicle_id FROM equipment WHERE deleted_at IS NULL AND type NOT IN ('trailer','reefer') AND (
      motive_vehicle_id = $1 OR ($2::text IS NOT NULL AND upper(vin) = $2)
      OR lower(regexp_replace(unit_number, '^(unit|truck)\\s*#?\\s*|^#\\s*', '', 'i')) = lower($3)
      OR ($3 ~ '^[0-9]+$' AND regexp_replace(unit_number, '^(unit|truck)\\s*#?\\s*|^#\\s*', '', 'i') ~ '^[0-9]+$' AND ltrim(regexp_replace(unit_number, '^(unit|truck)\\s*#?\\s*|^#\\s*', '', 'i'), '0') = ltrim($3, '0')))
    ORDER BY (lower(unit_number) = lower($3) OR ($3 ~ '^[0-9]+$' AND ltrim(unit_number, '0') = ltrim($3, '0'))) DESC, (status NOT IN ('sold')) DESC,
      ($2::text IS NOT NULL AND upper(vin) = $2) DESC, (motive_vehicle_id = $1) DESC NULLS LAST LIMIT 1`, [String(v.id), vin, num]);
}

export async function syncMotiveVehicles() {
  return run('motive_vehicles', async () => {
    const addNew = (await getSettings()).samsara_add_new_units;
    for await (const v of paged('/v1/vehicles', 'vehicles', 'vehicle')) {
      if (!v?.id) continue;
      if (v.status && String(v.status).toLowerCase() === 'deactivated') continue;
      const num = cleanUnit(v.number ?? v.name ?? v.id);
      const vin = v.vin ? String(v.vin).toUpperCase() : null;
      const ex = await matchUnit(v);
      if (ex) {
        // One Motive vehicle belongs to one unit: move the link if it was on another unit before.
        await q(`UPDATE equipment SET motive_vehicle_id = NULL WHERE motive_vehicle_id = $1 AND id <> $2`, [String(v.id), ex.id]);
        await q(`UPDATE equipment SET motive_vehicle_id = $2, vin = COALESCE(vin, $3), make = COALESCE(make, $4), model = COALESCE(model, $5), year = COALESCE(year, $6),
          plate = COALESCE(plate, $7), updated_at = now() WHERE id = $1`, [ex.id, String(v.id), vin, v.make ?? null, v.model ?? null, v.year ? Number(v.year) || null : null, v.license_plate_number ?? null]);
        // The Motive ELD (vehicle gateway) on this truck: serial, model and Motive's device id.
        const eld = v.eld_device;
        await q(`UPDATE equipment SET motive_eld_serial = $2, motive_eld_model = $3, motive_eld_id = $4,
            eld_serial = CASE WHEN (eld_serial IS NULL OR eld_serial = '') AND eld_provider ILIKE 'motive%' THEN $2 ELSE eld_serial END WHERE id = $1`,
          [ex.id, eld?.identifier ? String(eld.identifier).toUpperCase() : null, eld?.model ?? null, eld?.id != null ? String(eld.id) : null]);
      } else if (addNew && num) {
        // A truck the owner removed ("not my truck") stays removed: never import it again.
        if (await one(`SELECT 1 FROM equipment WHERE motive_vehicle_id = $1 AND deleted_at IS NOT NULL`, [String(v.id)])) continue;
        const clash = await one(`SELECT id FROM equipment WHERE lower(unit_number) = lower($1) AND deleted_at IS NULL`, [num]);
        await q(`INSERT INTO equipment (unit_number, type, vin, make, model, year, plate, motive_vehicle_id, notes) VALUES ($1,'tractor',$2,$3,$4,$5,$6,$7,'Imported from Motive')`,
          [clash ? `${num} (Motive)` : num, vin, v.make ?? null, v.model ?? null, v.year ? Number(v.year) || null : null, v.license_plate_number ?? null, String(v.id)]);
      }
    }
  });
}

/** Current location + odometer + fuel for every Motive vehicle. */
export async function syncMotiveLocations() {
  return run('motive_locations', async () => {
    const touched: string[] = [];
    for await (const v of paged('/v1/vehicle_locations', 'vehicles', 'vehicle')) {
      const loc = v?.current_location;
      if (!v?.id || !loc) continue;
      const eq = await one(`SELECT id, samsara_vehicle_id, current_odometer, (eld_provider ILIKE 'motive%' OR samsara_vehicle_id IS NULL) AS motive_main
        FROM equipment WHERE motive_vehicle_id = $1 AND deleted_at IS NULL`, [String(v.id)]);
      if (!eq) continue;
      const at = loc.located_at || new Date().toISOString();
      // Location: only if Motive's fix is newer than what we have (Samsara trucks keep Samsara GPS unless Motive is fresher).
      if (loc.lat != null && loc.lon != null) {
        await q(`UPDATE equipment SET last_lat = $2, last_lng = $3, last_location = COALESCE($4, last_location), location_updated_at = $5, last_speed_mph = $6
          WHERE id = $1 AND (location_updated_at IS NULL OR location_updated_at < $5)`, [eq.id, Number(loc.lat), Number(loc.lon), loc.description ?? null, at,
          loc.speed != null && Number.isFinite(Number(loc.speed)) ? Math.round(Number(loc.speed)) : null]);
      }
      const fuel = loc.fuel_primary_remaining_percentage ?? loc.fuel_remaining_percentage;
      if (fuel != null && eq.motive_main) await q(`UPDATE equipment SET fuel_pct = $2 WHERE id = $1`, [eq.id, Math.round(Number(fuel))]);
      // Mileage: Motive recommends true_odometer (calibrated). For Motive trucks it is the source of truth and always wins,
      // the same way Samsara does for Samsara trucks. Typed / invoice readings above it are marked as wrong (kept, but ignored).
      if (eq.motive_main) {
        const miles = Math.round(Number(loc.true_odometer) > 0 ? Number(loc.true_odometer) : Number(loc.odometer) || 0);
        if (miles > 1000 && miles !== eq.current_odometer) {
          await q(`UPDATE odometer_readings SET ignored_at = now(), ignored_reason = $3 WHERE equipment_id = $1 AND ignored_at IS NULL
              AND source NOT IN ('samsara','motive') AND reading > $2 + 50 AND recorded_at > now() - interval '60 days'`,
            [eq.id, miles, `Higher than the truck's Motive mileage (${miles.toLocaleString('en-US')})`]);
          const r = await one(`UPDATE equipment SET current_odometer = $2, odometer_updated_at = now() WHERE id = $1 AND current_odometer IS DISTINCT FROM $2 RETURNING id`, [eq.id, miles]);
          if (r) { await q(`INSERT INTO odometer_readings (equipment_id, reading, source) VALUES ($1,$2,'motive')`, [eq.id, miles]); touched.push(eq.id); }
        }
        const hrs = Number(loc.true_engine_hours) > 0 ? Number(loc.true_engine_hours) : Number(loc.engine_hours) || 0;
        if (hrs > 0) await q(`UPDATE equipment SET current_engine_hours = round($2::numeric, 1) WHERE id = $1`, [eq.id, hrs]);
      }
    }
    for (const id of touched) await recalcPm(pool, id);
  });
}

/** Open engine fault codes → Alerts (category "fault"), same place as Samsara faults. */
export async function syncMotiveFaults() {
  return run('motive_faults', async () => {
    const s = await getSettings();
    if (!s.samsara_import_types.includes('fault')) return;
    const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    for await (const f of paged('/v1/fault_codes', 'fault_codes', 'fault_code', { start_date: since })) {
      if (!f?.id) continue;
      if (f.status && !/open|active/i.test(String(f.status))) continue;
      const vid = f.vehicle?.id;
      const eq = vid ? await one(`SELECT id FROM equipment WHERE motive_vehicle_id = $1`, [String(vid)]) : null;
      const label = [f.code_label ?? f.code, f.code_description ?? f.description].filter(Boolean).join(' — ') || 'Engine fault code';
      const sev = /critical|stop|severe|red/i.test(String(f.severity ?? f.fault_severity ?? '')) ? 'high' : 'medium';
      await upsertEvent({ samsara_event_id: `motive:fault:${f.id}`, event_type: 'Engine fault code (Motive)', category: 'fault', severity: sev,
        equipment_id: eq?.id ?? null, occurred_at: f.first_observed_at ?? f.last_observed_at ?? new Date().toISOString(), description: label, raw: f });
    }
  });
}

// ── Safety (AI dashcam + driving), speeding and HOS violations → Alerts, exactly like Samsara's ──
const MOTIVE_TYPES: Record<string, string> = {
  stop_sign_violation: 'Stop sign violation (rolling stop)', red_light_violation: 'Red light violation', cell_phone: 'Mobile phone usage', phone_usage: 'Mobile phone usage',
  seat_belt_violation: 'No seat belt', distraction: 'Distracted driving', drowsiness: 'Drowsiness', forward_collision_warning: 'Forward collision warning',
  collision: 'Collision', crash: 'Crash', near_collision: 'Near collision', unsafe_lane_change: 'Unsafe lane change', lane_departure: 'Lane departure',
  tailgating: 'Following distance (tailgating)', close_following: 'Following distance (tailgating)', hard_brake: 'Harsh braking', hard_accel: 'Harsh acceleration',
  hard_corner: 'Harsh turn', speeding: 'Speeding', smoking: 'Smoking', camera_obstruction: 'Camera obstruction', manual_event: 'Driver-marked event',
};
const HIGH = /stop sign|rolling|red light|phone|seat belt|distract|drows|collision|crash|unsafe lane/i;
const kph2mph = (v: any) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 0.621371));
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

async function driverFor(d: any, cache: Map<string, string | null>) {
  if (!d) return null;
  const name = [d.first_name, d.last_name].filter(Boolean).join(' ').trim();
  if (!name) return null;
  const key = name.toLowerCase().replace(/\s+/g, ' ');
  if (!cache.has(key)) cache.set(key, (await one(`SELECT id FROM drivers WHERE deleted_at IS NULL AND lower(regexp_replace(name, '\\s+', ' ', 'g')) = $1 ORDER BY (status = 'active') DESC LIMIT 1`, [key]))?.id ?? null);
  return cache.get(key) ?? null;
}
async function unitFor(vid: any, cache: Map<string, string | null>) {
  if (!vid) return null;
  const k = String(vid);
  if (!cache.has(k)) cache.set(k, (await one(`SELECT id FROM equipment WHERE motive_vehicle_id = $1 AND deleted_at IS NULL`, [k]))?.id ?? null);
  return cache.get(k) ?? null;
}
const lastSync = async (resource: string, days: number) => {
  const st = await one(`SELECT last_success_at FROM samsara_sync_state WHERE resource = $1`, [resource]);
  return Math.max(st?.last_success_at ? Date.parse(st.last_success_at) - 86400_000 : Date.now() - days * 86400_000, Date.now() - 14 * 86400_000);
};

export async function syncMotiveSafety() {
  return run('motive_safety', async () => {
    const s = await getSettings();
    if (!s.samsara_import_types.includes('safety')) return;
    const from = await lastSync('motive_safety', 7);
    const dc = new Map<string, string | null>(), uc = new Map<string, string | null>();
    for await (const ev of paged('/v2/driver_performance_events', 'driver_performance_events', 'driver_performance_event', { start_date: ymd(from), end_date: ymd(Date.now() + 86400_000), media_required: 'true' })) {
      if (!ev?.id || !ev.type) continue;
      const label = MOTIVE_TYPES[ev.type] ?? String(ev.type).replace(/_/g, ' ').replace(/^./, (c: string) => c.toUpperCase());
      const speed = kph2mph(ev.max_speed ?? ev.start_speed);
      await upsertEvent({ samsara_event_id: `motive:perf:${ev.id}`, event_type: label, category: 'safety', severity: HIGH.test(label) ? 'high' : 'medium',
        equipment_id: await unitFor(ev.vehicle?.id, uc), driver_id: await driverFor(ev.driver, dc),
        occurred_at: ev.start_time ?? ev.end_time, lat: ev.lat ?? null, lng: ev.lon ?? null, address: ev.location ?? null,
        description: [label, ev.location, speed ? `${speed} mph` : null, ev.camera_media?.available ? '🎥 video in Motive' : null].filter(Boolean).join(' · '), raw: { ...ev, m_gps_lat: undefined, m_gps_lon: undefined, m_gps_heading: undefined, m_speed: undefined, m_accel: undefined, m_av_x: undefined } });
    }
  });
}

/** Fresh dashcam links for one Motive event (Motive's links expire after a while). */
export async function motiveEventVideo(raw: any): Promise<{ forward: string | null; inward: string | null } | null> {
  if (!raw?.id) return null;
  const t = Date.parse(raw.start_time ?? raw.end_time ?? '');
  if (!Number.isFinite(t)) return null;
  const params: Record<string, string> = { start_date: ymd(t - 86400_000), end_date: ymd(t + 86400_000), media_required: 'true' };
  if (raw.vehicle?.id) params['vehicle_ids[]'] = String(raw.vehicle.id);
  for await (const ev of paged('/v2/driver_performance_events', 'driver_performance_events', 'driver_performance_event', params)) {
    if (String(ev?.id) !== String(raw.id)) continue;
    const v = ev.camera_media?.downloadable_videos;
    if (!v) return null;
    return { forward: v.front_facing_enhanced_url || v.front_facing_plain_url || v.dual_facing_enhanced_url || null, inward: v.driver_facing_plain_url || null };
  }
  return null;
}

export async function syncMotiveSpeeding() {
  return run('motive_speeding', async () => {
    const s = await getSettings();
    if (!s.samsara_import_types.includes('safety')) return;
    const from = await lastSync('motive_speeding', 7);
    const dc = new Map<string, string | null>(), uc = new Map<string, string | null>();
    for await (const ev of paged('/v1/speeding_events', 'speeding_events', 'speeding_event', { start_date: ymd(from), end_date: ymd(Date.now() + 86400_000) })) {
      if (!ev?.id || String(ev.status) === 'invalid') continue;
      const over = kph2mph(ev.max_over_speed_in_kph) ?? 0;
      if (over < 10) continue; // under 10 mph over the limit: not counted
      const limit = kph2mph(ev.max_posted_speed_limit_in_kph), top = kph2mph(ev.max_vehicle_speed);
      await upsertEvent({ samsara_event_id: `motive:speed:${ev.id}`, event_type: over >= 15 ? 'Severe speeding' : 'Speeding', category: 'safety', severity: over >= 15 ? 'high' : 'medium',
        equipment_id: await unitFor(ev.vehicle?.id, uc), driver_id: await driverFor(ev.driver, dc),
        occurred_at: ev.start_time, lat: ev.start_lat ?? null, lng: ev.start_lon ?? null,
        description: `${top ?? '?'} mph in a ${limit ?? '?'} mph zone (+${over} mph) for ${Math.round(Number(ev.duration) || 0)} s`, raw: ev });
    }
  });
}

export async function syncMotiveHos() {
  return run('motive_hos', async () => {
    const s = await getSettings();
    if (!s.samsara_import_types.includes('hos')) return;
    const from = await lastSync('motive_hos', 7);
    const dc = new Map<string, string | null>();
    for await (const v of paged('/v1/hos_violations', 'hos_violations', 'hos_violation', { start_date: ymd(from), end_date: ymd(Date.now() + 86400_000) })) {
      if (!v?.id) continue;
      const kind = String(v.type ?? v.name ?? 'violation').replace(/_/g, ' ');
      await upsertEvent({ samsara_event_id: `motive:hos:${v.id}`, event_type: `HOS: ${kind}`, category: 'hos', severity: 'high',
        driver_id: await driverFor(v.user ?? v.driver, dc), occurred_at: v.start_time ?? v.end_time ?? new Date().toISOString(),
        description: [v.name ?? kind, v.end_time ? `until ${v.end_time}` : null].filter(Boolean).join(' · '), raw: v });
    }
  });
}

export async function runMotiveSync(kind: 'all' | 'fast' = 'fast') {
  if (!motiveEnabled()) return [{ resource: 'motive', ok: false, error: 'MOTIVE_API_KEY not set' }];
  const out: any[] = [];
  const known = await one(`SELECT 1 FROM equipment WHERE motive_vehicle_id IS NOT NULL LIMIT 1`);
  if (kind === 'all' || !known) out.push(await syncMotiveVehicles());
  out.push(await syncMotiveLocations(), await syncMotiveFaults(), await syncMotiveSafety(), await syncMotiveSpeeding(), await syncMotiveHos());
  return out;
}
