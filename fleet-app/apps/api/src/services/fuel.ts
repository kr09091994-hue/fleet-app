// Weekly fuel per truck: gallons (Samsara Fuel & Energy report, or typed in), miles, MPG and cost at the week's diesel price.
import { config } from '../lib/config.js';
import { one, q } from '../lib/db.js';
import { fuelEnergyReport, samsaraEnabled } from '../integrations/samsara.js';
import { addDays, mondayOf, weekPerformance } from './performance.js';

const todayLocal = () => new Date().toLocaleDateString('en-CA', { timeZone: config.timezone });

/** Pull this week's gallons from Samsara and store them. Closed weeks are kept; open / recent weeks are refreshed (at most once an hour). */
export async function refreshFuel(week: string, force = false) {
  if (!samsaraEnabled()) return { skipped: 'Samsara is not connected' };
  const end = addDays(week, 6);
  const today = todayLocal();
  if (week > today) return { skipped: 'future week' };
  const log = await one(`SELECT fetched_at, error FROM fuel_fetch_log WHERE week_start = $1`, [week]);
  const settledAt = new Date(`${addDays(end, 4)}T12:00:00Z`).getTime(); // Samsara keeps changing the last ~72 h
  const fetchedAt = log?.fetched_at ? new Date(log.fetched_at).getTime() : 0;
  const fresh = fetchedAt && (fetchedAt > settledAt || Date.now() - fetchedAt < 3600_000);
  if (fresh && !force) return { cached: true, error: log?.error ?? null };
  const { rows, errors } = await fuelEnergyReport(week, end < today ? end : today, config.timezone);
  const eq = await q(`SELECT id, samsara_vehicle_id FROM equipment WHERE samsara_vehicle_id IS NOT NULL AND deleted_at IS NULL
                      UNION ALL SELECT equipment_id, samsara_vehicle_id FROM samsara_vehicle_aliases`); // old devices of a unit count for that unit too
  const byV = new Map(eq.map((e: any) => [String(e.samsara_vehicle_id), e.id]));
  // A unit can have two devices in one week (device swapped): add them up.
  const sum = new Map<string, any>();
  const add = (a: number | null, b: number | null) => (a == null && b == null ? null : (a || 0) + (b || 0));
  for (const r of rows) {
    const id = byV.get(r.samsara_vehicle_id); if (!id) continue;
    const t = sum.get(id);
    sum.set(id, t ? { gallons: add(t.gallons, r.gallons), miles: add(t.miles, r.miles), idle_hours: add(t.idle_hours, r.idle_hours), engine_hours: add(t.engine_hours, r.engine_hours) } : { ...r });
  }
  let n = 0;
  for (const [id, r] of sum) {
    await q(`INSERT INTO fuel_weekly (equipment_id, week_start, samsara_gallons, samsara_miles, idle_hours, engine_hours, fetched_at)
             VALUES ($1,$2,$3,$4,$5,$6,now())
             ON CONFLICT (equipment_id, week_start) DO UPDATE SET samsara_gallons = EXCLUDED.samsara_gallons, samsara_miles = EXCLUDED.samsara_miles,
               idle_hours = EXCLUDED.idle_hours, engine_hours = EXCLUDED.engine_hours, fetched_at = now()`,
      [id, week, r.gallons, r.miles, r.idle_hours, r.engine_hours]);
    n++;
  }
  const error = errors.length ? errors.map((e) => `${e.org}: ${e.error}`).join(' | ') : null;
  await q(`INSERT INTO fuel_fetch_log (week_start, fetched_at, vehicles, error) VALUES ($1, now(), $2, $3)
           ON CONFLICT (week_start) DO UPDATE SET fetched_at = now(), vehicles = $2, error = $3`, [week, n, error]);
  return { fetched: n, error };
}

export async function fuelWeek(week: string, opts: { refresh?: boolean } = {}) {
  let fetch: any = null;
  try { fetch = await refreshFuel(week, !!opts.refresh); } catch (e) { fetch = { error: (e as Error).message }; }
  const perf = await weekPerformance(week);
  const fw = await q(`SELECT * FROM fuel_weekly WHERE week_start = $1`, [week]);
  const byEq = new Map(fw.map((r: any) => [r.equipment_id, r]));
  const price = await one(`SELECT p.price, p.updated_at, u.name AS updated_by FROM fuel_prices p LEFT JOIN users u ON u.id = p.updated_by WHERE p.week_start = $1`, [week]);
  const lastPrice = price ? null : await one(`SELECT week_start, price FROM fuel_prices WHERE week_start < $1 ORDER BY week_start DESC LIMIT 1`, [week]);
  const log = await one(`SELECT fetched_at, vehicles, error FROM fuel_fetch_log WHERE week_start = $1`, [week]);
  const units = perf.units.map((u: any) => {
    const f: any = byEq.get(u.equipment_id) || {};
    const sg = f.samsara_gallons == null ? null : Number(f.samsara_gallons);
    const mg = f.manual_gallons == null ? null : Number(f.manual_gallons);
    const gallons = mg ?? (sg && sg >= 1 ? sg : null);
    const miles = u.miles && u.miles > 0 ? u.miles : (f.samsara_miles ?? u.miles ?? null); // odometer gap → Samsara's own miles
    return {
      equipment_id: u.equipment_id, unit_number: u.unit_number, make: u.make, model: u.model, year: u.year, company: u.company, ownership: u.ownership, unit_category: u.unit_category, status: u.status,
      driver: u.driver, miles, gallons, source: mg != null ? 'manual' : gallons != null ? 'samsara' : null,
      samsara_gallons: sg, manual_gallons: mg, idle_hours: f.idle_hours == null ? null : Number(f.idle_hours),
      // Samsara's gallons and its own miles cover the same window (it lags ~3 days), so MPG uses them together when we can.
      mpg: gallons && (mg == null && f.samsara_miles ? f.samsara_miles : miles) ? Math.round(((mg == null && f.samsara_miles ? f.samsara_miles : miles) / gallons) * 100) / 100 : null,
      samsara_miles: f.samsara_miles ?? null,
    };
  });
  return {
    week, week_end: addDays(week, 6), this_week: mondayOf(),
    price: price ? Number(price.price) : null, price_updated_by: price?.updated_by ?? null, price_updated_at: price?.updated_at ?? null,
    last_price: lastPrice ? { week: lastPrice.week_start, price: Number(lastPrice.price) } : null,
    samsara: { fetched_at: log?.fetched_at ?? null, vehicles: log?.vehicles ?? null, error: log?.error ?? fetch?.error ?? null, note: fetch?.skipped ?? null },
    units,
  };
}

/** Collect gallons for this week and the past weeks (weeks already settled are skipped by refreshFuel). */
export async function collectFuelWeeks(n = 26) {
  const cur = mondayOf();
  for (let i = 0; i < n; i++) {
    try { await refreshFuel(addDays(cur, -7 * i)); } catch (e) { console.error('[fuel]', (e as Error).message); }
  }
}

/** One truck, week by week: miles, gallons, MPG and that week's diesel price. */
export async function fuelUnitHistory(equipmentId: string, n = 12) {
  const cur = mondayOf();
  const weeks = Array.from({ length: n }, (_, i) => addDays(cur, -7 * i));
  // Make sure every week has been pulled from Samsara (4 at a time; settled weeks come from the database).
  for (let i = 0; i < weeks.length; i += 4) await Promise.all(weeks.slice(i, i + 4).map((w) => refreshFuel(w).catch(() => null)));
  const fw = await q(`SELECT *, week_start::text AS wk FROM fuel_weekly WHERE equipment_id = $1 AND week_start = ANY($2::date[])`, [equipmentId, weeks]);
  const byW = new Map(fw.map((r: any) => [r.wk, r]));
  const prices = await q(`SELECT week_start::text AS week, price FROM fuel_prices WHERE week_start = ANY($1::date[])`, [weeks]);
  const priceBy = new Map(prices.map((p: any) => [p.week, Number(p.price)]));
  const out = [];
  for (const w of weeks) {
    const perf = (await weekPerformance(w, equipmentId)).units[0];
    const f: any = byW.get(w) || {};
    const sg = f.samsara_gallons == null ? null : Number(f.samsara_gallons);
    const mg = f.manual_gallons == null ? null : Number(f.manual_gallons);
    const gallons = mg ?? (sg && sg >= 1 ? sg : null);
    const miles = perf?.miles && perf.miles > 0 ? perf.miles : (f.samsara_miles ?? perf?.miles ?? null); // odometer gap → Samsara's own miles
    const mpgMiles = mg == null && f.samsara_miles ? f.samsara_miles : miles;
    out.push({
      week: w, week_end: addDays(w, 6), driver: perf?.driver ?? null, miles, gallons,
      source: mg != null ? 'manual' : gallons != null ? 'samsara' : null, samsara_gallons: sg, manual_gallons: mg,
      idle_hours: f.idle_hours == null ? null : Number(f.idle_hours),
      mpg: gallons && mpgMiles ? Math.round((mpgMiles / gallons) * 100) / 100 : null,
      price: priceBy.get(w) ?? null,
    });
  }
  return { this_week: cur, weeks: out };
}
