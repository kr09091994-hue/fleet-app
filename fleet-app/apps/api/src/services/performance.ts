// Weekly performance per unit: miles driven (from odometer readings) and safety events (from Samsara), with a safety score.
import { config } from '../lib/config.js';
import { q } from '../lib/db.js';

/** Points per event type (higher = more dangerous). Matched on the lower-cased Samsara event type. */
const WEIGHTS: [RegExp, number][] = [
  [/crash|collision/, 10], [/speed/, 3], [/rolling stop|stop sign|red light/, 3], [/harsh brak|hard brak/, 3],
  [/phone|distract|mobile/, 4], [/seat ?belt/, 3], [/drows|fatigue|yawn/, 4], [/following|tailgat/, 2],
  [/harsh (accel|turn)|hard (accel|turn)|cornering/, 2], [/lane/, 1.5], [/smok|eat|drink/, 1],
];
export const eventWeight = (t: string) => { const s = (t || '').toLowerCase(); for (const [re, w] of WEIGHTS) if (re.test(s)) return w; return 2; };

/** 100 = no events. Points are counted per 1,000 miles (at least 1,000 mi is assumed, so short weeks are not over-punished). */
export function safetyScore(points: number, miles: number | null) {
  const per1k = points / (Math.max(miles || 0, 1000) / 1000);
  return Math.max(0, Math.round(100 - 4 * per1k));
}
export const grade = (s: number) => (s >= 90 ? 'A' : s >= 80 ? 'B' : s >= 70 ? 'C' : s >= 60 ? 'D' : 'F');

/** Monday (local) of the week a date falls in, as YYYY-MM-DD. */
export function mondayOf(d: Date | string = new Date()) {
  const local = new Date(new Date(d).toLocaleString('en-US', { timeZone: config.timezone }));
  const day = (local.getDay() + 6) % 7; // 0 = Monday
  local.setDate(local.getDate() - day);
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
}
export const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const OUR_COMPANIES = ['Atlantic Union Inc', 'Atlantic Union Express', 'Dreamline'];
/** company: one of our companies, 'other' (none / an owner-operator's own company) or empty = all. */
export async function weekPerformance(week: string, equipmentId?: string, company?: string) {
  const tz = config.timezone;
  const p: unknown[] = [week, tz];
  const unitFilter = equipmentId ? (p.push(equipmentId), `AND e.id = $${p.length}`) : `AND e.type IN ('tractor','straight_truck') AND e.status NOT IN ('sold')`;
  const units = await q(`
    WITH b AS (SELECT ($1::date)::timestamp AT TIME ZONE $2 AS t0, ($1::date + 7)::timestamp AT TIME ZONE $2 AS t1)
    SELECT e.id, e.unit_number, e.make, e.model, e.year, e.company, e.ownership, e.unit_category, e.status, e.type,
      (SELECT o.reading FROM odometer_readings o WHERE o.equipment_id = e.id AND o.ignored_at IS NULL AND o.recorded_at < b.t0 ORDER BY o.recorded_at DESC LIMIT 1) AS odo_before,
      (SELECT o.recorded_at FROM odometer_readings o WHERE o.equipment_id = e.id AND o.ignored_at IS NULL AND o.recorded_at < b.t0 ORDER BY o.recorded_at DESC LIMIT 1) AS odo_before_at,
      (SELECT min(o.reading) FROM odometer_readings o WHERE o.equipment_id = e.id AND o.ignored_at IS NULL AND o.recorded_at >= b.t0 AND o.recorded_at < b.t1) AS odo_min,
      (SELECT min(o.recorded_at) FROM odometer_readings o WHERE o.equipment_id = e.id AND o.ignored_at IS NULL AND o.recorded_at >= b.t0 AND o.recorded_at < b.t1) AS odo_first_at,
      (SELECT max(o.reading) FROM odometer_readings o WHERE o.equipment_id = e.id AND o.ignored_at IS NULL AND o.recorded_at >= b.t0 AND o.recorded_at < b.t1) AS odo_max,
      (SELECT d.name FROM check_events c JOIN drivers d ON d.id = c.driver_id WHERE c.equipment_id = e.id AND c.deleted_at IS NULL AND c.occurred_at < b.t1
         AND (c.type = 'out' OR c.occurred_at >= b.t0) ORDER BY c.occurred_at DESC LIMIT 1) AS check_driver
    FROM equipment e, b WHERE e.deleted_at IS NULL ${unitFilter} ORDER BY e.unit_number`, p);
  const ep: unknown[] = [week, tz];
  const evFilter = equipmentId ? (ep.push(equipmentId), `AND s.equipment_id = $${ep.length}`) : '';
  const events = await q(`
    SELECT s.equipment_id, s.event_type, s.severity, d.name AS driver_name
    FROM samsara_events s LEFT JOIN drivers d ON d.id = s.driver_id
    WHERE s.category NOT IN ('fault','ignored') AND s.event_type NOT ILIKE '%obstruct%' AND s.equipment_id IS NOT NULL ${evFilter}
      AND s.occurred_at >= ($1::date)::timestamp AT TIME ZONE $2 AND s.occurred_at < ($1::date + 7)::timestamp AT TIME ZONE $2`, ep);
  const byUnit = new Map<string, any[]>();
  for (const ev of events) { const a = byUnit.get(ev.equipment_id) || []; a.push(ev); byUnit.set(ev.equipment_id, a); }

  const rows = units.map((u: any) => {
    // Start from the last reading before the week — but only if it is recent (within 2 days). An old reading (e.g. the
    // spreadsheet import before Samsara was connected) would add weeks of driving to this week, so then we count from
    // the first reading inside the week and mark the week as partial.
    const weekStart = new Date(`${week}T00:00:00Z`).getTime() + 6 * 3600_000; // ≈ Monday 00:00 Central time (06:00 UTC), close enough for this check
    const beforeFresh = u.odo_before != null && u.odo_before_at && weekStart - new Date(u.odo_before_at).getTime() < 2 * 86400_000;
    const start = beforeFresh ? u.odo_before : u.odo_min;
    // Only call it partial when the first reading is well into the week (more than 12 h after Monday 00:00).
    const partialFrom = !beforeFresh && u.odo_first_at && new Date(u.odo_first_at).getTime() - weekStart > 12 * 3600_000 ? u.odo_first_at : null;
    let miles: number | null = u.odo_max != null && start != null ? Math.round(Number(u.odo_max) - Number(start)) : null;
    if (miles != null && (miles < 0 || miles > 9000)) miles = null; // bad reading
    const evs = byUnit.get(u.id) || [];
    const types = new Map<string, number>();
    const drivers = new Map<string, number>();
    let points = 0, high = 0;
    for (const ev of evs) {
      types.set(ev.event_type, (types.get(ev.event_type) || 0) + 1);
      if (ev.driver_name) drivers.set(ev.driver_name, (drivers.get(ev.driver_name) || 0) + 1);
      points += eventWeight(ev.event_type);
      if (ev.severity === 'high') high++;
    }
    const driver = [...drivers.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || u.check_driver || null;
    const score = safetyScore(points, miles);
    return {
      equipment_id: u.id, unit_number: u.unit_number, make: u.make, model: u.model, year: u.year, company: u.company, ownership: u.ownership, unit_category: u.unit_category, status: u.status,
      driver, other_drivers: [...drivers.keys()].filter((n) => n !== driver),
      miles, partial_from: partialFrom, events: evs.length, high, points: Math.round(points * 10) / 10,
      per_1000: miles && miles > 0 ? Math.round((evs.length / (miles / 1000)) * 10) / 10 : null,
      score, grade: grade(score),
      types: [...types.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    };
  });
  // Trucks per company (for the company picker), then only the picked company's trucks.
  const company_counts: Record<string, number> = {};
  for (const r of rows) { if (r.status === 'inactive') continue; const k = OUR_COMPANIES.includes(r.company) ? r.company : 'other'; company_counts[k] = (company_counts[k] || 0) + 1; }
  const all = !company || company === 'all' ? rows : rows.filter((r: any) => (company === 'other' ? !OUR_COMPANIES.includes(r.company) : r.company === company));
  const byType = new Map<string, number>();
  for (const r of all) for (const t of r.types) byType.set(t.name, (byType.get(t.name) || 0) + t.count);
  const milesTot = all.reduce((a, r) => a + (r.miles || 0), 0);
  const driving = all.filter((r) => (r.miles || 0) > 0);
  const pointsTot = all.reduce((a, r) => a + r.points, 0);
  return {
    week, week_end: addDays(week, 6),
    units: all, company_counts,
    totals: {
      miles: milesTot, trucks_moving: driving.length, avg_miles: driving.length ? Math.round(milesTot / driving.length) : 0,
      events: all.reduce((a, r) => a + r.events, 0), high: all.reduce((a, r) => a + r.high, 0),
      score: safetyScore(pointsTot, milesTot), by_type: [...byType.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    },
  };
}

/** Group a week's unit rows by driver (a truck's miles go to its main driver that week). */
export function byDriver(units: any[]) {
  const m = new Map<string, any>();
  for (const u of units) {
    if (!u.driver) continue;
    const d = m.get(u.driver) || { driver: u.driver, units: [] as string[], miles: 0, events: 0, high: 0, points: 0, types: new Map<string, number>() };
    d.units.push(u.unit_number); d.miles += u.miles || 0; d.events += u.events; d.high += u.high; d.points += u.points;
    for (const t of u.types) d.types.set(t.name, (d.types.get(t.name) || 0) + t.count);
    m.set(u.driver, d);
  }
  return [...m.values()].map((d) => {
    const score = safetyScore(d.points, d.miles);
    return { ...d, score, grade: grade(score), per_1000: d.miles ? Math.round((d.events / (d.miles / 1000)) * 10) / 10 : null,
      types: [...d.types.entries()].map(([name, count]) => ({ name, count })).sort((a: any, b: any) => b.count - a.count) };
  });
}
