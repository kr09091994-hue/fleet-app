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

const cleanUnit = (s: any) => String(s ?? '').trim().replace(/^(unit|truck|trk)\s*#?\s*/i, '').replace(/^#\s*/, '').trim();

/** Find the app unit for a Motive vehicle: Motive ID, then VIN, then unit number (with or without "Unit"/"#"/leading zeros). */
async function matchUnit(v: any) {
  const num = cleanUnit(v.number ?? v.name);
  const vin = v.vin ? String(v.vin).toUpperCase() : null;
  return one(`SELECT id, samsara_vehicle_id, motive_vehicle_id FROM equipment WHERE deleted_at IS NULL AND type NOT IN ('trailer','reefer') AND (
      motive_vehicle_id = $1 OR ($2::text IS NOT NULL AND upper(vin) = $2)
      OR lower(regexp_replace(unit_number, '^(unit|truck)\\s*#?\\s*|^#\\s*', '', 'i')) = lower($3)
      OR ($3 ~ '^[0-9]+$' AND regexp_replace(unit_number, '^(unit|truck)\\s*#?\\s*|^#\\s*', '', 'i') ~ '^[0-9]+$' AND ltrim(regexp_replace(unit_number, '^(unit|truck)\\s*#?\\s*|^#\\s*', '', 'i'), '0') = ltrim($3, '0')))
    ORDER BY (motive_vehicle_id = $1) DESC NULLS LAST, ($2::text IS NOT NULL AND upper(vin) = $2) DESC, (lower(unit_number) = lower($3)) DESC LIMIT 1`, [String(v.id), vin, num]);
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
        await q(`UPDATE equipment SET motive_vehicle_id = $2, vin = COALESCE(vin, $3), make = COALESCE(make, $4), model = COALESCE(model, $5), year = COALESCE(year, $6),
          plate = COALESCE(plate, $7), updated_at = now() WHERE id = $1`, [ex.id, String(v.id), vin, v.make ?? null, v.model ?? null, v.year ? Number(v.year) || null : null, v.license_plate_number ?? null]);
      } else if (addNew && num) {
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
      const eq = await one(`SELECT id, samsara_vehicle_id, current_odometer FROM equipment WHERE motive_vehicle_id = $1 AND deleted_at IS NULL`, [String(v.id)]);
      if (!eq) continue;
      const at = loc.located_at || new Date().toISOString();
      // Location: only if Motive's fix is newer than what we have (Samsara trucks keep Samsara GPS unless Motive is fresher).
      if (loc.lat != null && loc.lon != null) {
        await q(`UPDATE equipment SET last_lat = $2, last_lng = $3, last_location = COALESCE($4, last_location), location_updated_at = $5
          WHERE id = $1 AND (location_updated_at IS NULL OR location_updated_at < $5)`, [eq.id, Number(loc.lat), Number(loc.lon), loc.description ?? null, at]);
      }
      const fuel = loc.fuel_primary_remaining_percentage ?? loc.fuel_remaining_percentage;
      if (fuel != null && !eq.samsara_vehicle_id) await q(`UPDATE equipment SET fuel_pct = $2 WHERE id = $1`, [eq.id, Math.round(Number(fuel))]);
      // Mileage: Motive recommends true_odometer (calibrated). Samsara stays authoritative for trucks it reports.
      if (!eq.samsara_vehicle_id) {
        const miles = Math.round(Number(loc.true_odometer) > 0 ? Number(loc.true_odometer) : Number(loc.odometer) || 0);
        if (miles > 0 && miles !== eq.current_odometer) {
          try { await recordOdometer(pool, null as any, eq.id, miles, 'motive'); touched.push(eq.id); }
          catch (e) { console.error(`[motive] odometer unit ${v.number}:`, (e as Error).message); }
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

export async function runMotiveSync(kind: 'all' | 'fast' = 'fast') {
  if (!motiveEnabled()) return [{ resource: 'motive', ok: false, error: 'MOTIVE_API_KEY not set' }];
  const out: any[] = [];
  const known = await one(`SELECT 1 FROM equipment WHERE motive_vehicle_id IS NOT NULL LIMIT 1`);
  if (kind === 'all' || !known) out.push(await syncMotiveVehicles());
  out.push(await syncMotiveLocations(), await syncMotiveFaults());
  return out;
}
