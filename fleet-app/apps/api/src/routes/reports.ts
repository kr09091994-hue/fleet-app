// Dashboard summary, reports (JSON + CSV), DOT audit pack (printable HTML → Save as PDF).
import { hasPerm, perm, requireUser, anyPerm } from '../lib/auth.js';
import { config } from '../lib/config.js';
import { toCsv } from '../lib/csv.js';
import { one, q, tx } from '../lib/db.js';
import { audit } from '../lib/audit.js';
import { z } from 'zod';
import { Ctx, Router, badRequest, forbidden, notFound } from '../lib/http.js';
import { getSettings } from '../services/settings.js';

function range(ctx: Ctx) {
  const to = ctx.query.to || new Date().toISOString().slice(0, 10);
  const from = ctx.query.from || new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw badRequest('Dates must be YYYY-MM-DD');
  return { from, to };
}

type Report = { title: string; perm: 'reports.ops' | 'reports.maintenance' | 'reports.all'; sql: string; columns: { key: string; label: string; money?: boolean }[] };

const REPORTS: Record<string, Report> = {
  cost_by_unit: {
    title: 'Maintenance cost by unit', perm: 'reports.maintenance',
    sql: `WITH inv AS (SELECT equipment_id, sum(total_cents) c, count(*) n FROM invoices WHERE deleted_at IS NULL AND status IN ('approved','paid') AND invoice_date BETWEEN $1 AND $2 GROUP BY 1),
      wo AS (SELECT equipment_id, sum(total_cost_cents) c, count(*) n FROM work_orders WHERE deleted_at IS NULL AND status = 'completed' AND invoice_id IS NULL AND completed_at::date BETWEEN $1 AND $2 GROUP BY 1),
      mi AS (SELECT equipment_id, max(reading) - min(reading) AS miles FROM odometer_readings WHERE ignored_at IS NULL AND recorded_at::date BETWEEN $1 AND $2 GROUP BY 1)
      SELECT e.unit_number, e.type, COALESCE(inv.c,0) AS outside_cents, COALESCE(wo.c,0) AS internal_cents, COALESCE(inv.c,0)+COALESCE(wo.c,0) AS total_cents,
        COALESCE(inv.n,0)+COALESCE(wo.n,0) AS repairs, mi.miles,
        CASE WHEN mi.miles > 0 THEN round((COALESCE(inv.c,0)+COALESCE(wo.c,0))::numeric / mi.miles / 100, 3) END AS cost_per_mile
      FROM equipment e LEFT JOIN inv ON inv.equipment_id = e.id LEFT JOIN wo ON wo.equipment_id = e.id LEFT JOIN mi ON mi.equipment_id = e.id
      WHERE e.deleted_at IS NULL AND (inv.c IS NOT NULL OR wo.c IS NOT NULL OR mi.miles IS NOT NULL) ORDER BY total_cents DESC`,
    columns: [{ key: 'unit_number', label: 'Unit' }, { key: 'type', label: 'Type' }, { key: 'outside_cents', label: 'Outside shops', money: true }, { key: 'internal_cents', label: 'Internal', money: true },
      { key: 'total_cents', label: 'Total', money: true }, { key: 'repairs', label: 'Repairs' }, { key: 'miles', label: 'Miles' }, { key: 'cost_per_mile', label: '$ / mile' }],
  },
  cost_by_month: {
    title: 'Maintenance cost by month', perm: 'reports.maintenance',
    sql: `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(sum(c) FILTER (WHERE k='inv'),0) AS outside_cents, COALESCE(sum(c) FILTER (WHERE k='wo'),0) AS internal_cents, COALESCE(sum(c),0) AS total_cents
      FROM (SELECT date_trunc('month', invoice_date) m, total_cents c, 'inv' k FROM invoices WHERE deleted_at IS NULL AND status IN ('approved','paid') AND invoice_date BETWEEN $1 AND $2
            UNION ALL SELECT date_trunc('month', completed_at), total_cost_cents, 'wo' FROM work_orders WHERE deleted_at IS NULL AND status='completed' AND invoice_id IS NULL AND completed_at::date BETWEEN $1 AND $2) x
      GROUP BY m ORDER BY m`,
    columns: [{ key: 'month', label: 'Month' }, { key: 'outside_cents', label: 'Outside shops', money: true }, { key: 'internal_cents', label: 'Internal', money: true }, { key: 'total_cents', label: 'Total', money: true }],
  },
  cost_by_category: {
    title: 'Repairs by category', perm: 'reports.maintenance',
    sql: `SELECT category, count(*) AS work_orders, sum(labor_hours) AS labor_hours, sum(total_cost_cents) AS total_cents FROM work_orders
      WHERE deleted_at IS NULL AND status = 'completed' AND completed_at::date BETWEEN $1 AND $2 GROUP BY category ORDER BY total_cents DESC`,
    columns: [{ key: 'category', label: 'Category' }, { key: 'work_orders', label: 'Work orders' }, { key: 'labor_hours', label: 'Labor hrs' }, { key: 'total_cents', label: 'Cost', money: true }],
  },
  pm_compliance: {
    title: 'PM compliance', perm: 'reports.maintenance',
    sql: `SELECT s.name AS pm_name, s.equipment_type, count(*) AS units, count(*) FILTER (WHERE ps.status='ok') AS ok, count(*) FILTER (WHERE ps.status='due_soon') AS due_soon,
        count(*) FILTER (WHERE ps.status='overdue') AS overdue, count(*) FILTER (WHERE ps.status='unknown') AS no_history,
        round(100.0 * count(*) FILTER (WHERE ps.status IN ('ok','due_soon')) / NULLIF(count(*) FILTER (WHERE ps.status <> 'unknown'),0), 1) AS compliance_pct
      FROM equipment_pm_status ps JOIN pm_schedules s ON s.id = ps.pm_schedule_id AND s.active AND s.deleted_at IS NULL JOIN equipment e ON e.id = ps.equipment_id AND e.deleted_at IS NULL AND e.status NOT IN ('sold','inactive')
      WHERE $1::date IS NOT NULL AND $2::date IS NOT NULL GROUP BY s.name, s.equipment_type ORDER BY s.equipment_type, s.name`,
    columns: [{ key: 'pm_name', label: 'PM' }, { key: 'equipment_type', label: 'Type' }, { key: 'units', label: 'Units' }, { key: 'ok', label: 'OK' }, { key: 'due_soon', label: 'Due soon' },
      { key: 'overdue', label: 'Overdue' }, { key: 'no_history', label: 'No history' }, { key: 'compliance_pct', label: 'Compliance %' }],
  },
  downtime: {
    title: 'Downtime by unit', perm: 'reports.maintenance',
    sql: `SELECT e.unit_number, e.type, count(*) AS periods,
        round(sum(EXTRACT(EPOCH FROM (LEAST(COALESCE(d.ended_at, now()), $2::date + 1) - GREATEST(d.started_at, $1::date))) / 86400)::numeric, 1) AS days_down,
        round(sum(EXTRACT(EPOCH FROM (LEAST(COALESCE(d.ended_at, now()), $2::date + 1) - GREATEST(d.started_at, $1::date))) / 86400) FILTER (WHERE d.status='oos')::numeric, 1) AS days_oos,
        bool_or(d.ended_at IS NULL) AS currently_down
      FROM downtime_periods d JOIN equipment e ON e.id = d.equipment_id
      WHERE d.started_at < $2::date + 1 AND COALESCE(d.ended_at, now()) > $1::date GROUP BY e.unit_number, e.type ORDER BY days_down DESC`,
    columns: [{ key: 'unit_number', label: 'Unit' }, { key: 'type', label: 'Type' }, { key: 'periods', label: 'Times down' }, { key: 'days_down', label: 'Days down' }, { key: 'days_oos', label: 'Days OOS' }, { key: 'currently_down', label: 'Down now' }],
  },
  repeat_defects: {
    title: 'Defects by unit & category (repeat problems)', perm: 'reports.maintenance',
    sql: `SELECT e.unit_number, d.category, count(*) AS defects, count(*) FILTER (WHERE d.severity='critical') AS critical, max(d.reported_at)::date AS last_reported
      FROM defects d JOIN equipment e ON e.id = d.equipment_id WHERE d.deleted_at IS NULL AND d.reported_at::date BETWEEN $1 AND $2
      GROUP BY e.unit_number, d.category HAVING count(*) >= 1 ORDER BY defects DESC, critical DESC`,
    columns: [{ key: 'unit_number', label: 'Unit' }, { key: 'category', label: 'Category' }, { key: 'defects', label: 'Defects' }, { key: 'critical', label: 'Critical' }, { key: 'last_reported', label: 'Last reported' }],
  },
  vendor_spend: {
    title: 'Vendor spend', perm: 'reports.maintenance',
    sql: `SELECT v.name AS vendor, count(*) AS invoices, sum(i.total_cents) AS total_cents, round(avg(i.total_cents)) AS avg_cents, count(DISTINCT i.equipment_id) AS units
      FROM invoices i JOIN vendors v ON v.id = i.vendor_id WHERE i.deleted_at IS NULL AND i.status IN ('approved','paid') AND i.invoice_date BETWEEN $1 AND $2 GROUP BY v.name ORDER BY total_cents DESC`,
    columns: [{ key: 'vendor', label: 'Vendor' }, { key: 'invoices', label: 'Invoices' }, { key: 'total_cents', label: 'Total', money: true }, { key: 'avg_cents', label: 'Average', money: true }, { key: 'units', label: 'Units' }],
  },
  alerts_by_driver: {
    title: 'Safety alerts by driver', perm: 'reports.ops',
    sql: `SELECT COALESCE(d.name, '(unassigned)') AS driver, count(*) AS alerts, count(*) FILTER (WHERE s.severity='high') AS high, count(*) FILTER (WHERE s.category='safety') AS safety,
        count(*) FILTER (WHERE s.category='hos') AS hos, count(*) FILTER (WHERE s.action='coaching') AS coached, count(*) FILTER (WHERE s.status='new') AS not_reviewed
      FROM samsara_events s LEFT JOIN drivers d ON d.id = s.driver_id WHERE s.occurred_at::date BETWEEN $1 AND $2 AND s.category IN ('safety','hos','geofence') GROUP BY 1 ORDER BY alerts DESC`,
    columns: [{ key: 'driver', label: 'Driver' }, { key: 'alerts', label: 'Alerts' }, { key: 'high', label: 'High' }, { key: 'safety', label: 'Safety' }, { key: 'hos', label: 'HOS' }, { key: 'coached', label: 'Coached' }, { key: 'not_reviewed', label: 'Not reviewed' }],
  },
  checkin_log: {
    title: 'Check-in / check-out log', perm: 'reports.ops',
    sql: `SELECT to_char(c.occurred_at AT TIME ZONE '${config.timezone.replace(/'/g, '')}', 'YYYY-MM-DD HH24:MI') AS time, c.type, e.unit_number, t.unit_number AS trailer, d.name AS driver, c.odometer, c.fuel_pct,
        jsonb_array_length(c.flagged_reasons) > 0 AS flagged, c.notes
      FROM check_events c JOIN equipment e ON e.id = c.equipment_id LEFT JOIN equipment t ON t.id = c.trailer_id JOIN drivers d ON d.id = c.driver_id
      WHERE c.deleted_at IS NULL AND c.occurred_at::date BETWEEN $1 AND $2 ORDER BY c.occurred_at DESC LIMIT 5000`,
    columns: [{ key: 'time', label: 'Time' }, { key: 'type', label: 'In/Out' }, { key: 'unit_number', label: 'Unit' }, { key: 'trailer', label: 'Trailer' }, { key: 'driver', label: 'Driver' },
      { key: 'odometer', label: 'Odometer' }, { key: 'fuel_pct', label: 'Fuel %' }, { key: 'flagged', label: 'Flagged' }, { key: 'notes', label: 'Notes' }],
  },
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const money = (c: number) => '$' + (Number(c || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d: any) => (d ? new Date(d).toLocaleString('en-US', { timeZone: config.timezone, dateStyle: 'medium', timeStyle: 'short' }) : '');

export function registerReports(r: Router) {
  // PrePass / transponder inventory: every number on the list, and which unit (if any) carries it.
  const PP_NORM = `regexp_replace(upper(coalesce(%s,'')),'[^A-Z0-9]','','g')`;
  r.get('/api/prepass', perm('board.view'), async () => {
    const devices = await q(`
      SELECT p.id, p.serial, p.notes, e.id AS equipment_id, e.unit_number, e.status AS unit_status, e.company, d.name AS driver_name
      FROM prepass_devices p
      LEFT JOIN LATERAL (SELECT * FROM equipment x WHERE x.deleted_at IS NULL AND ${PP_NORM.replace('%s', 'x.prepass_id')} = ${PP_NORM.replace('%s', 'p.serial')}
                         ORDER BY (x.status = 'active') DESC LIMIT 1) e ON true
      LEFT JOIN open_trips ot ON ot.equipment_id = e.id
      LEFT JOIN drivers d ON d.id = ot.driver_id
      ORDER BY p.serial`);
    // Numbers typed on a unit that are not on the PrePass list.
    const unlisted = await q(`
      SELECT e.id AS equipment_id, e.unit_number, e.prepass_id AS serial, e.status AS unit_status
      FROM equipment e WHERE e.deleted_at IS NULL AND coalesce(e.prepass_id,'') ~ '[0-9]'
        AND NOT EXISTS (SELECT 1 FROM prepass_devices p WHERE ${PP_NORM.replace('%s', 'p.serial')} = ${PP_NORM.replace('%s', 'e.prepass_id')})
      ORDER BY e.unit_number`);
    return { devices, unlisted };
  });
  /** Full history of one PrePass: every truck it was on (from – to) and every driver who used it (from check-ins / check-outs). */
  r.get('/api/prepass/:serial/history', perm('board.view'), async (ctx) => {
    const serial = String(ctx.params.serial || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const device = await one(`SELECT * FROM prepass_devices WHERE prepass_norm(serial) = $1`, [serial]);
    const current = await q(`SELECT e.id AS equipment_id, e.unit_number, e.status, d.name AS driver_name FROM equipment e
      LEFT JOIN open_trips ot ON ot.equipment_id = e.id LEFT JOIN drivers d ON d.id = ot.driver_id
      WHERE e.deleted_at IS NULL AND prepass_norm(e.prepass_id) = $1`, [serial]);
    const units = await q(`SELECT h.from_at, h.to_at, h.note, e.id AS equipment_id, e.unit_number, e.status FROM prepass_unit_history h
      JOIN equipment e ON e.id = h.equipment_id WHERE h.serial = $1 ORDER BY h.from_at DESC`, [serial]);
    const drivers = await q(`SELECT d.id AS driver_id, d.name AS driver_name, d.status AS driver_status, d.phone, e.id AS equipment_id, e.unit_number,
        min(c.occurred_at) AS first_at, max(c.occurred_at) AS last_at, count(*)::int AS checks,
        count(*) FILTER (WHERE c.type = 'out')::int AS check_outs, count(*) FILTER (WHERE c.type = 'in')::int AS check_ins
      FROM check_events c JOIN drivers d ON d.id = c.driver_id JOIN equipment e ON e.id = c.equipment_id
      WHERE c.deleted_at IS NULL AND c.prepass_serial = $1
      GROUP BY d.id, d.name, d.status, d.phone, e.id, e.unit_number ORDER BY max(c.occurred_at) DESC`, [serial]);
    return { serial, device, current, units, drivers };
  });

  r.post('/api/prepass', perm('equipment.edit'), async (ctx) => {
    const b = (ctx.body ?? {}) as { serials?: unknown };
    const list = (Array.isArray(b.serials) ? b.serials : String(b.serials ?? '').split(/[\s,;]+/))
      .map((x) => String(x).toUpperCase().replace(/[^A-Z0-9]/g, '')).filter((x) => x.length >= 4 && x.length <= 30);
    if (!list.length) throw badRequest('Type at least one PrePass number.');
    const added = await q(`INSERT INTO prepass_devices (serial) SELECT unnest($1::text[]) ON CONFLICT (serial) DO NOTHING RETURNING serial`, [list]);
    return { added: added.length, skipped: list.length - added.length };
  });
  r.delete('/api/prepass/:id', perm('equipment.edit'), async (ctx) => {
    await q(`DELETE FROM prepass_devices WHERE id = $1`, [ctx.params.id]);
    return { ok: true };
  });

  // DOT medical cards: every active driver, soonest expiry first, with the card copy on file (if any).
  r.get('/api/medical-cards', perm('drivers.view'), async () => q(`
    SELECT d.id, d.name, d.phone, d.email, d.driver_type, d.medical_expiry, d.medical_expiry - current_date AS days_left,
      e.unit_number AS current_unit, e.id AS current_equipment_id,
      doc.id AS doc_id, doc.number AS card_number, doc.issued_at, doc.file_id, doc.notes AS doc_notes
    FROM drivers d
    LEFT JOIN open_trips ot ON ot.driver_id = d.id LEFT JOIN equipment e ON e.id = ot.equipment_id
    LEFT JOIN LATERAL (SELECT x.* FROM documents x WHERE x.owner_type = 'driver' AND x.owner_id = d.id AND x.deleted_at IS NULL AND x.doc_type ILIKE '%medical%'
                       ORDER BY x.expires_at DESC NULLS LAST, x.created_at DESC LIMIT 1) doc ON true
    WHERE d.deleted_at IS NULL AND d.status = 'active'
    ORDER BY d.medical_expiry NULLS FIRST, d.name`));

  // Inactive / sold trucks, kept apart from the working fleet: when, why, and who drove it last.
  // ── Yard map: every spot of the lot (119–170), who is on it, who is in the shop, who is on the road. ──
  // 119–130 are the blue numbered spots; 131–138 the left row above them; 139–153 the top row; 154–170 the right row.
  const YARD_SPOTS = Array.from({ length: 52 }, (_, i) => String(119 + i));
  r.get('/api/yard-map', perm('board.view'), async () => tx(async (db) => {
    const units = await q(`SELECT e.id, e.unit_number, e.type, e.status, e.yard_spot, e.load_status, e.unit_category, e.company, e.plate, e.plate_state,
        e.current_odometer, e.odometer_updated_at, e.last_location, e.location_updated_at, e.last_lat, e.last_lng, e.attached_truck_id, e.drop_location, e.yard_ready, e.yard_note, e.parked_where, e.parked_until,
        atk.unit_number AS attached_truck_unit, ot.out_at, d.name AS driver_name, d.phone AS driver_phone,
        (SELECT max(c.occurred_at) FROM check_events c WHERE c.equipment_id = e.id AND c.type = 'in' AND c.deleted_at IS NULL) AS last_in_at,
        (SELECT x.unit_number FROM equipment x WHERE x.attached_truck_id = e.id AND x.deleted_at IS NULL LIMIT 1) AS trailer_unit,
        (SELECT p.next_due_odometer - e.current_odometer FROM equipment_pm_status p JOIN pm_schedules s ON s.id = p.pm_schedule_id AND s.active
          WHERE p.equipment_id = e.id AND s.name ILIKE 'oil%' AND p.next_due_odometer IS NOT NULL LIMIT 1) AS oil_miles_left,
        (SELECT dp.vendor_name FROM (SELECT v.name AS vendor_name FROM downtime_periods dt LEFT JOIN vendors v ON v.id = dt.vendor_id
          WHERE dt.equipment_id = e.id AND dt.ended_at IS NULL ORDER BY dt.started_at DESC LIMIT 1) dp) AS shop_name
      FROM equipment e
      LEFT JOIN open_trips ot ON ot.equipment_id = e.id
      LEFT JOIN drivers d ON d.id = ot.driver_id
      LEFT JOIN equipment atk ON atk.id = e.attached_truck_id
      WHERE e.deleted_at IS NULL AND e.type IN ('tractor','straight_truck','trailer','reefer')
        AND e.unit_number !~ '^G[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}$'
      ORDER BY e.unit_number`, [], db);
    const isTrailer = (u: any) => u.type === 'trailer' || u.type === 'reefer';
    // Where each unit is: road (driver has it, or a trailer on a truck / dropped outside), shop, spot, parked (home time), off (inactive, not in the yard).
    for (const u of units) {
      u.place = ['in_shop', 'oos'].includes(u.status) ? 'shop'
        : u.status === 'parked' ? 'parked'
        : ['inactive', 'sold'].includes(u.status) ? (u.yard_spot && YARD_SPOTS.includes(u.yard_spot) ? 'spot' : 'off')
        : isTrailer(u) ? (u.attached_truck_id ? 'road' : u.drop_location ? 'dropped' : 'spot')
        : u.out_at ? 'road' : 'spot';
    }
    // A truck nobody checked out, but its GPS (fresh, last 6 h) is more than 3 miles from the yard: it's on the road, not on its spot.
    // Its spot is kept for when it comes back.
    { const { yardCenter, milesFromYard, lastMilesFromYard } = await import('../services/yard.js'); const yc = await yardCenter();
      // Checked out, but the truck has not left yet (its last GPS point is still in the yard): keep it on its spot, with the driver's name.
      for (const u of units) {
        if (u.place !== 'road' || isTrailer(u) || !u.out_at) continue;
        const m = lastMilesFromYard(yc, u);
        if (m != null && m <= 0.5) { u.place = 'spot'; u.out_in_yard = true; }
      }
      for (const u of units) {
        if (u.place !== 'spot' || isTrailer(u) || ['inactive', 'sold'].includes(u.status)) continue;
        // GPS from the last few hours; or an older point that is newer than its last check-in (it drove off after it came in
        // and has not reported since — parked somewhere else, engine off)
        let m = milesFromYard(yc, u);
        if (m == null && u.location_updated_at && Date.now() - Date.parse(u.location_updated_at) < 14 * 864e5
            && (!u.last_in_at || Date.parse(u.location_updated_at) > Date.parse(u.last_in_at) + 3600_000)) m = lastMilesFromYard(yc, u);
        if (m != null && m > 3) { u.place = 'road'; u.gps_road = true; u.miles_from_yard = m; u.gps_at = u.location_updated_at; }
      }
    }
    // One unit per spot. Units in the yard without a (free) spot get the first free one, and keep it.
    const taken = new Map<string, any>();
    const need: any[] = [];
    for (const u of units.filter((x: any) => x.place === 'spot')) {
      if (u.yard_spot && YARD_SPOTS.includes(u.yard_spot) && !taken.has(u.yard_spot)) taken.set(u.yard_spot, u);
      else need.push(u);
    }
    // Trucks fill the rows away from the trailers first (131 → 170), then 119–120.
    const order = [...YARD_SPOTS.filter((x) => +x >= 131), '119', '120', ...YARD_SPOTS.filter((x) => +x >= 121 && +x <= 130)];
    for (const u of need) {
      const free = order.find((x) => !taken.has(x));
      if (!free) { u.place = 'yard_no_spot'; continue; }
      taken.set(free, u); u.yard_spot = free;
      await db.query(`UPDATE equipment SET yard_spot = $2 WHERE id = $1`, [u.id, free]);
    }
    return { spots: YARD_SPOTS, units };
  }));
  // Move a unit to a spot (or take it off its spot). The unit already on that spot swaps places with it.
  r.post('/api/yard-map/move', perm('equipment.edit'), async (ctx) => {
    const b = z.object({ equipment_id: z.string().uuid(), spot: z.string().nullable() }).parse(ctx.body);
    if (b.spot !== null && !YARD_SPOTS.includes(b.spot)) throw badRequest('There is no such spot on the yard map.');
    return tx(async (db) => {
      const u = await one(`SELECT id, unit_number, yard_spot FROM equipment WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [b.equipment_id], db);
      if (!u) throw notFound();
      if (b.spot) {
        const other = await one(`SELECT id, unit_number FROM equipment WHERE yard_spot = $1 AND id <> $2 AND deleted_at IS NULL`, [b.spot, u.id], db);
        if (other) await db.query(`UPDATE equipment SET yard_spot = $2 WHERE id = $1`, [other.id, u.yard_spot && YARD_SPOTS.includes(u.yard_spot) ? u.yard_spot : null]);
      }
      await db.query(`UPDATE equipment SET yard_spot = $2 WHERE id = $1`, [u.id, b.spot]);
      await audit(db, ctx, 'equipment', u.id, 'update', { yard_spot: u.yard_spot }, { yard_spot: b.spot }, `Yard map: moved to ${b.spot ? 'spot ' + b.spot : 'no spot'}`);
      return { ok: true };
    });
  });

  r.get('/api/inactive-units', perm('board.view'), async () => q(`
    SELECT e.id, e.unit_number, e.type, e.status, e.company, e.unit_category, e.year, e.make, e.model, e.vin, e.plate, e.plate_state, e.current_odometer,
      st.changed_at AS status_since, e.out_of_service_date AS status_date, st.reason AS status_reason, st.changed_by_name AS status_by,
      lc.driver_name AS last_driver, lc.occurred_at AS last_trip_at
    FROM equipment e
    LEFT JOIN LATERAL (SELECT a.changed_at, a.reason, u.name AS changed_by_name FROM audit_log a LEFT JOIN users u ON u.id = a.changed_by WHERE a.table_name = 'equipment' AND a.record_id = e.id AND a.action = 'status_change'
                       ORDER BY a.changed_at DESC LIMIT 1) st ON true
    LEFT JOIN LATERAL (SELECT d.name AS driver_name, c.occurred_at FROM check_events c JOIN drivers d ON d.id = c.driver_id
                       WHERE c.equipment_id = e.id ORDER BY c.occurred_at DESC LIMIT 1) lc ON true
    WHERE e.deleted_at IS NULL AND e.status IN ('inactive','sold') AND e.type NOT IN ('trailer','reefer')
    ORDER BY COALESCE(e.out_of_service_date, (st.changed_at AT TIME ZONE 'America/Chicago')::date) DESC NULLS LAST, e.unit_number`));

  // Master fleet overview: one row per unit with driver, status, location, faults, PM and last trip.
  r.get('/api/fleet-overview', perm('board.view'), async () => {
    const s = await getSettings();
    const rows = await q(`SELECT e.id, e.unit_number, e.type, e.status, e.vin, e.year, e.make, e.model,
        e.company, e.unit_category, e.prepass_id, e.prepass_owner, e.eld_provider, COALESCE(e.eld_serial, e.samsara_gateway_serial, e.motive_eld_serial) AS eld_serial, e.pt30_serial, e.parked_until, e.parked_where, e.parked_reason, e.yard_ready, e.yard_note, e.yard_ready_at,
        e.current_odometer, e.odometer_updated_at, e.fuel_pct, e.last_location, e.last_lat, e.last_lng, e.location_updated_at,
        (e.samsara_vehicle_id IS NOT NULL) AS in_samsara, e.motive_vehicle_id,
        ot.out_at, d.id AS driver_id, d.name AS driver_name, d.phone AS driver_phone, d.phone2 AS driver_phone2, d.email AS driver_email, d.driver_type, COALESCE(tr.unit_number, (SELECT x.unit_number FROM equipment x WHERE x.attached_truck_id = e.id AND x.deleted_at IS NULL LIMIT 1)) AS trailer_number,
        EXTRACT(EPOCH FROM (now() - ot.out_at))/3600 AS hours_out,
        lc.type AS last_check_type, lc.occurred_at AS last_check_at, lcd.name AS last_check_driver, lc.odometer AS last_check_odometer,
        (SELECT count(*)::int FROM defects x WHERE x.equipment_id = e.id AND x.status IN ('open','assigned','in_repair') AND x.deleted_at IS NULL) AS open_defects,
        (SELECT count(*)::int FROM defects x WHERE x.equipment_id = e.id AND x.severity = 'critical' AND x.status IN ('open','assigned','in_repair') AND x.deleted_at IS NULL) AS critical_defects,
        (SELECT count(*)::int FROM samsara_events f WHERE f.equipment_id = e.id AND f.category = 'fault' AND f.status = 'new' AND f.occurred_at > now() - interval '30 days') AS open_faults,
        lf.description AS last_fault, lf.occurred_at AS last_fault_at,
        (SELECT count(*)::int FROM samsara_events a WHERE a.equipment_id = e.id AND a.category NOT IN ('fault','ignored') AND a.status = 'new') AS open_alerts,
        (SELECT count(*)::int FROM work_orders w WHERE w.equipment_id = e.id AND w.status NOT IN ('completed','cancelled') AND w.deleted_at IS NULL) AS open_work_orders,
        sv.id AS shop_visit_id, sv.where_name AS shop_name, sv.shop_status, sv.expected_ready, sv.started_at AS shop_since,
        (sv.expected_ready IS NOT NULL AND sv.expected_ready < current_date) AS shop_eta_passed,
        pm.pm_status, oil.status AS oil_status, oil.next_due_odometer AS oil_next_due,
        CASE WHEN oil.next_due_odometer IS NOT NULL AND e.current_odometer IS NOT NULL THEN oil.next_due_odometer - e.current_odometer END AS oil_miles_left
      FROM equipment e
      LEFT JOIN open_trips ot ON ot.equipment_id = e.id
      LEFT JOIN drivers d ON d.id = ot.driver_id
      LEFT JOIN equipment tr ON tr.id = ot.trailer_id
      LEFT JOIN LATERAL (SELECT c.type, c.occurred_at, c.driver_id, c.odometer FROM check_events c WHERE c.equipment_id = e.id AND c.deleted_at IS NULL ORDER BY c.occurred_at DESC LIMIT 1) lc ON true
      LEFT JOIN drivers lcd ON lcd.id = lc.driver_id
      LEFT JOIN LATERAL (SELECT dp.id, COALESCE(dp.shop_name, v.name) AS where_name, dp.shop_status, dp.expected_ready, dp.started_at
          FROM downtime_periods dp LEFT JOIN vendors v ON v.id = dp.vendor_id WHERE dp.equipment_id = e.id AND dp.ended_at IS NULL ORDER BY dp.started_at DESC LIMIT 1) sv ON true
      LEFT JOIN LATERAL (SELECT f.description, f.occurred_at FROM samsara_events f WHERE f.equipment_id = e.id AND f.category = 'fault' ORDER BY f.occurred_at DESC LIMIT 1) lf ON true
      LEFT JOIN LATERAL (SELECT CASE WHEN bool_or(p.status = 'overdue') THEN 'overdue' WHEN bool_or(p.status = 'due_soon') THEN 'due_soon'
            WHEN bool_or(p.status = 'ok') THEN 'ok' ELSE 'unknown' END AS pm_status
          FROM equipment_pm_status p JOIN pm_schedules ps ON ps.id = p.pm_schedule_id WHERE p.equipment_id = e.id AND ps.active) pm ON true
      LEFT JOIN LATERAL (SELECT p.status, p.next_due_odometer FROM equipment_pm_status p JOIN pm_schedules ps ON ps.id = p.pm_schedule_id
          WHERE p.equipment_id = e.id AND ps.name ILIKE 'oil%' ORDER BY p.updated_at DESC LIMIT 1) oil ON true
      WHERE e.deleted_at IS NULL AND e.status NOT IN ('sold','inactive') AND e.type NOT IN ('trailer','reefer')
      ORDER BY e.unit_number`);
    const { yardCenter, boardStatus, milesFromYard } = await import('../services/yard.js');
    const yard = await yardCenter();
    return rows.map((x: any) => ({ ...x,
      board_status: boardStatus(x, yard), miles_from_yard: milesFromYard(yard, x),
      too_long: x.out_at ? x.hours_out > s.out_too_long_hours : false }));
  });

  // Quick search (header box): find a truck or trailer by unit #, ELD / Samsara serial, PrePass, plate, VIN or driver
  // and return everything about it in one row.
  r.get('/api/quick-search', perm('equipment.view'), async (ctx) => {
    const raw = String(ctx.query.q ?? '').trim();
    const by = String(ctx.query.by ?? 'all');
    const qn = raw.replace(/[^A-Za-z0-9]/g, '');
    if (qn.length < 1) return [];
    const N = (col: string) => `regexp_replace(COALESCE(${col}, ''), '[^A-Za-z0-9]', '', 'g') ILIKE '%' || $1 || '%'`;
    const TR = `e.type IN ('trailer','reefer')`;
    const conds: Record<string, string> = {
      unit: `NOT (${TR}) AND ${N('e.unit_number')}`,
      eld: `(${N('e.eld_serial')} OR ${N('e.samsara_gateway_serial')} OR ${N('e.motive_eld_serial')} OR ${N('e.pt30_serial')} OR e.eld_provider ILIKE '%' || $2 || '%')`,
      prepass: N('e.prepass_id'),
      plate: `NOT (${TR}) AND ${N('e.plate')}`,
      samsara: `(${N('e.samsara_gateway_serial')} OR ${N('e.samsara_vehicle_id')} OR (e.eld_provider ILIKE 'samsara%' AND ${N('e.eld_serial')}))`,
      trailer: `${TR} AND ${N('e.unit_number')}`,
      trailer_plate: `${TR} AND ${N('e.plate')}`,
    };
    const all = `(${N('e.unit_number')} OR ${N('e.eld_serial')} OR ${N('e.motive_eld_serial')} OR ${N('e.pt30_serial')} OR ${N('e.samsara_gateway_serial')} OR ${N('e.prepass_id')} OR ${N('e.plate')} OR ${N('e.vin')}
      OR ${N('e.samsara_vehicle_id')} OR ${N('e.motive_vehicle_id')} OR d.name ILIKE '%' || $2 || '%' OR hd.name ILIKE '%' || $2 || '%'
      OR (length($1) >= 4 AND (${N('d.phone')} OR ${N('d.phone2')})) OR d.email ILIKE '%' || $2 || '%')`;
    const where = conds[by] ?? all;
    const exactCol = by === 'eld' || by === 'samsara' ? 'COALESCE(e.eld_serial, e.samsara_gateway_serial, e.motive_eld_serial)' : by === 'prepass' ? 'e.prepass_id' : by.includes('plate') ? 'e.plate' : 'e.unit_number';
    return q(`SELECT e.id, e.unit_number, e.type, e.trailer_subtype, e.status, e.company, e.unit_category, e.year, e.make, e.model, e.vin, e.plate, e.plate_state, e.yard_spot, e.load_status, e.notes,
        e.prepass_id, e.prepass_owner, e.eld_provider, e.eld_serial, e.pt30_serial, e.samsara_gateway_serial, e.samsara_gateway_model, e.samsara_vehicle_id, e.motive_vehicle_id, e.motive_eld_serial, e.motive_eld_model,
        e.current_odometer, e.odometer_updated_at, e.last_location, e.last_lat, e.last_lng, e.location_updated_at, e.fuel_pct,
        ot.out_at, d.id AS driver_id, d.name AS driver_name, d.phone AS driver_phone, d.phone2 AS driver_phone2, d.email AS driver_email, d.driver_type, tr.unit_number AS trailer_number, tr.plate AS trailer_plate, tr.id AS trailer_id,
        hk.unit_number AS hooked_to_unit, hk.id AS hooked_to_id, hd.name AS hooked_driver,
        sv.where_name AS shop_name, sv.expected_ready, sv.shop_status,
        oil.status AS oil_status, CASE WHEN oil.next_due_odometer IS NOT NULL AND e.current_odometer IS NOT NULL THEN oil.next_due_odometer - e.current_odometer END AS oil_miles_left,
        (SELECT count(*)::int FROM defects x WHERE x.equipment_id = e.id AND x.status IN ('open','assigned','in_repair') AND x.deleted_at IS NULL) AS open_defects
      FROM equipment e
      LEFT JOIN open_trips ot ON ot.equipment_id = e.id
      LEFT JOIN drivers d ON d.id = ot.driver_id
      LEFT JOIN equipment tr ON tr.id = ot.trailer_id
      LEFT JOIN open_trips hot ON hot.trailer_id = e.id
      LEFT JOIN equipment hk ON hk.id = hot.equipment_id
      LEFT JOIN drivers hd ON hd.id = hot.driver_id
      LEFT JOIN LATERAL (SELECT COALESCE(dp.shop_name, v.name) AS where_name, dp.expected_ready, dp.shop_status FROM downtime_periods dp LEFT JOIN vendors v ON v.id = dp.vendor_id
          WHERE dp.equipment_id = e.id AND dp.ended_at IS NULL ORDER BY dp.started_at DESC LIMIT 1) sv ON true
      LEFT JOIN LATERAL (SELECT p.status, p.next_due_odometer FROM equipment_pm_status p JOIN pm_schedules ps ON ps.id = p.pm_schedule_id
          WHERE p.equipment_id = e.id AND ps.name ILIKE 'oil%' ORDER BY p.updated_at DESC LIMIT 1) oil ON true
      WHERE e.deleted_at IS NULL AND $2::text IS NOT NULL AND ${where}
      ORDER BY (upper(regexp_replace(COALESCE(${exactCol}, ''), '[^A-Za-z0-9]', '', 'g')) = upper($1)) DESC,
               (regexp_replace(COALESCE(${exactCol}, ''), '[^A-Za-z0-9]', '', 'g') ILIKE $1 || '%') DESC,
               e.status IN ('sold','inactive'), length(e.unit_number), e.unit_number
      LIMIT 12`, [qn, raw]);
  });

  // ── Dashboard charts: fuel, miles, safety per week (last 8 weeks) and driver safety for last week. Cached 15 min. ──
  let chartCache: { at: number; data: any } | null = null;
  r.get('/api/dashboard/charts', perm('board.view'), async () => {
    if (chartCache && Date.now() - chartCache.at < 15 * 60_000) return chartCache.data;
    const { addDays, byDriver, mondayOf, weekPerformance } = await import('../services/performance.js');
    const cur = mondayOf();
    const weeks = Array.from({ length: 8 }, (_, i) => addDays(cur, -7 * (7 - i)));
    const fuel = await q(`SELECT week_start::text AS week, sum(COALESCE(manual_gallons, CASE WHEN samsara_gallons >= 1 THEN samsara_gallons END))::float AS gallons,
        sum(CASE WHEN COALESCE(manual_gallons, CASE WHEN samsara_gallons >= 1 THEN samsara_gallons END) IS NOT NULL THEN samsara_miles END)::float AS fuel_miles
      FROM fuel_weekly f JOIN equipment e ON e.id = f.equipment_id AND e.deleted_at IS NULL WHERE week_start = ANY($1::date[]) GROUP BY 1`, [weeks]);
    const fuelBy = new Map(fuel.map((r: any) => [r.week, r]));
    const prices = await q(`SELECT week_start::text AS week, price::float FROM fuel_prices WHERE week_start = ANY($1::date[])`, [weeks]);
    const priceBy = new Map(prices.map((r: any) => [r.week, r.price]));
    const out = [];
    let lastFull: any = null;
    for (const w of weeks) {
      const p = await weekPerformance(w);
      const f: any = fuelBy.get(w) || {};
      out.push({ week: w, partial: w === cur, miles: p.totals.miles, events: p.totals.events, high: p.totals.high, score: p.totals.score, trucks_moving: p.totals.trucks_moving,
        gallons: f.gallons != null ? Math.round(f.gallons) : null, mpg: f.gallons && f.fuel_miles ? Math.round((f.fuel_miles / f.gallons) * 100) / 100 : null,
        price: priceBy.get(w) ?? null, fuel_cost: f.gallons && priceBy.get(w) ? Math.round(f.gallons * (priceBy.get(w) as number)) : null });
      if (w === addDays(cur, -7)) lastFull = p;
    }
    const drivers = lastFull ? byDriver(lastFull.units).filter((d: any) => d.miles >= 300)
      .map((d: any) => ({ driver: d.driver, units: d.units, miles: d.miles, events: d.events, score: d.score, grade: d.grade })) : [];
    const data = { weeks: out, driver_week: addDays(cur, -7), drivers: drivers.sort((a: any, b: any) => a.score - b.score || b.events - a.events) };
    chartCache = { at: Date.now(), data };
    return data;
  });

  r.get('/api/dashboard', async (ctx) => {
    const u = requireUser(ctx);
    const s = await getSettings();
    const costs = hasPerm(ctx, 'costs.view');
    const [cards] = await Promise.all([one(`SELECT
      (SELECT count(*)::int FROM open_trips) AS units_out,
      (SELECT count(*)::int FROM equipment WHERE status = 'in_shop' AND deleted_at IS NULL) AS in_shop,
      (SELECT count(*)::int FROM equipment WHERE status = 'oos' AND deleted_at IS NULL) AS oos,
      (SELECT count(*)::int FROM equipment WHERE status NOT IN ('sold','inactive') AND deleted_at IS NULL) AS active_units,
      (SELECT count(DISTINCT equipment_id)::int FROM equipment_pm_status ps JOIN pm_schedules sc ON sc.id = ps.pm_schedule_id AND sc.active WHERE ps.status = 'overdue') AS pm_overdue,
      (SELECT count(DISTINCT equipment_id)::int FROM equipment_pm_status ps JOIN pm_schedules sc ON sc.id = ps.pm_schedule_id AND sc.active WHERE ps.status = 'due_soon') AS pm_due_soon,
      (SELECT count(DISTINCT equipment_id)::int FROM equipment_pm_status ps JOIN pm_schedules sc ON sc.id = ps.pm_schedule_id AND sc.active WHERE ps.status = 'unknown') AS pm_unknown,
      (SELECT count(*)::int FROM defects WHERE status IN ('open','assigned','in_repair') AND deleted_at IS NULL) AS open_defects,
      (SELECT count(*)::int FROM defects WHERE status IN ('open','assigned','in_repair') AND severity = 'critical' AND deleted_at IS NULL) AS critical_defects,
      (SELECT count(*)::int FROM work_orders WHERE status IN ('open','in_progress','waiting_parts') AND deleted_at IS NULL) AS open_work_orders,
      (SELECT count(*)::int FROM samsara_events WHERE status = 'new') AS unreviewed_alerts,
      (SELECT count(*)::int FROM samsara_events WHERE status = 'new' AND severity = 'high') AS high_alerts,
      (SELECT count(*)::int FROM invoices WHERE status = 'submitted' AND deleted_at IS NULL) AS invoices_to_approve,
      (SELECT COALESCE(sum(total_cents),0)::bigint FROM invoices WHERE status = 'submitted' AND deleted_at IS NULL) AS invoices_to_approve_cents,
      (SELECT count(*)::int FROM documents WHERE deleted_at IS NULL AND expires_at <= current_date + 30) AS docs_expiring,
      (SELECT count(*)::int FROM documents WHERE deleted_at IS NULL AND expires_at < current_date) AS docs_expired,
      (SELECT count(*)::int FROM drivers WHERE deleted_at IS NULL AND status = 'active' AND (cdl_expiry <= current_date + 30 OR medical_expiry <= current_date + 30)) AS driver_docs_expiring,
      (SELECT count(*)::int FROM drivers WHERE deleted_at IS NULL AND status = 'active' AND medical_expiry < current_date) AS med_expired,
      (SELECT count(*)::int FROM drivers WHERE deleted_at IS NULL AND status = 'active' AND medical_expiry BETWEEN current_date AND current_date + 30) AS med_expiring,
      (SELECT count(*)::int FROM open_trips WHERE out_at < now() - ($1 || ' hours')::interval) AS out_too_long,
      (SELECT max(submitted_at) FROM yard_checks WHERE deleted_at IS NULL) AS last_yard_check,
      (SELECT EXISTS (SELECT 1 FROM yard_checks WHERE deleted_at IS NULL AND (submitted_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)) AS yard_done_today`, [String(s.out_too_long_hours), config.timezone])]);
    const [activity, alerts, myWos, myDefects] = await Promise.all([
      hasPerm(ctx, 'checkin.viewAll') ? q(`SELECT c.id, c.type, c.occurred_at, c.odometer, c.flagged_reasons, e.unit_number, e.id AS equipment_id, d.name AS driver_name FROM check_events c JOIN equipment e ON e.id = c.equipment_id JOIN drivers d ON d.id = c.driver_id
        WHERE c.deleted_at IS NULL AND (c.occurred_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date ORDER BY c.occurred_at DESC LIMIT 25`, [config.timezone]) : [],
      hasPerm(ctx, 'alerts.view') ? q(`SELECT s.id, s.event_type, s.severity, s.category, s.occurred_at, s.status, e.unit_number, d.name AS driver_name FROM samsara_events s LEFT JOIN equipment e ON e.id = s.equipment_id LEFT JOIN drivers d ON d.id = s.driver_id WHERE s.category <> 'ignored' ORDER BY s.occurred_at DESC LIMIT 10`) : [],
      hasPerm(ctx, 'workorders.edit') ? q(`SELECT w.id, w.wo_number, w.status, w.priority, w.description, e.unit_number FROM work_orders w JOIN equipment e ON e.id = w.equipment_id WHERE w.assigned_to = $1 AND w.status IN ('open','in_progress','waiting_parts') AND w.deleted_at IS NULL ORDER BY w.opened_at LIMIT 20`, [u.id]) : [],
      hasPerm(ctx, 'defects.resolve') ? q(`SELECT d.id, d.description, d.severity, d.status, d.reported_at, e.unit_number FROM defects d JOIN equipment e ON e.id = d.equipment_id WHERE d.status IN ('open','assigned','in_repair') AND d.deleted_at IS NULL ORDER BY CASE d.severity WHEN 'critical' THEN 0 WHEN 'major' THEN 1 ELSE 2 END, d.reported_at LIMIT 10`) : [],
    ]);
    if (!costs) delete (cards as any).invoices_to_approve_cents;
    return { cards, activity, alerts, myWorkOrders: myWos, openDefects: myDefects, yardCheckDueHour: s.yard_check_due_hour };
  });

  r.get('/api/reports', anyPerm('reports.ops', 'reports.maintenance'), async (ctx) =>
    Object.entries(REPORTS).filter(([, v]) => hasPerm(ctx, v.perm) || hasPerm(ctx, 'reports.all')).map(([k, v]) => ({ key: k, title: v.title, columns: v.columns })));

  r.get('/api/reports/:key', async (ctx) => {
    requireUser(ctx);
    const key = ctx.params.key.replace(/\.csv$/, '');
    const rep = REPORTS[key];
    if (!rep) throw notFound();
    if (!hasPerm(ctx, rep.perm) && !hasPerm(ctx, 'reports.all')) throw forbidden();
    const { from, to } = range(ctx);
    const rows = await q(rep.sql, [from, to]);
    if (ctx.params.key.endsWith('.csv')) {
      const csvRows = rows.map((r0) => Object.fromEntries(rep.columns.map((c) => [c.label, c.money ? (Number(r0[c.key] || 0) / 100).toFixed(2) : r0[c.key]])));
      ctx.res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${key}-${from}-to-${to}.csv"` });
      ctx.res.end(toCsv(csvRows, rep.columns.map((c) => c.label)));
      ctx.handled = true;
      return;
    }
    return { title: rep.title, from, to, columns: rep.columns, rows };
  });

  /** DOT audit pack for one unit: inspections, repairs, defects/DVIRs, documents. Opens as a printable page (Print → Save as PDF). */
  r.get('/api/equipment/:id/audit-pack', perm('pm.view'), async (ctx) => {
    const { from, to } = range({ ...ctx, query: { from: ctx.query.from || new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10), to: ctx.query.to || '' } } as Ctx);
    const eq = await one(`SELECT * FROM equipment WHERE id = $1`, [ctx.params.id]);
    if (!eq) throw notFound();
    const [insp, wos, defects, docs, invoices] = await Promise.all([
      q(`SELECT i.*, s.name AS pm_name, t.name AS template_name, u.name AS inspector FROM inspections i LEFT JOIN pm_schedules s ON s.id = i.pm_schedule_id JOIN checklist_templates t ON t.id = i.template_id JOIN users u ON u.id = i.inspector_id
         WHERE i.equipment_id = $1 AND i.deleted_at IS NULL AND i.status = 'signed' AND i.performed_at::date BETWEEN $2 AND $3 ORDER BY i.performed_at`, [eq.id, from, to]),
      q(`SELECT w.*, u.name AS mechanic, s.name AS signed_name FROM work_orders w LEFT JOIN users u ON u.id = w.assigned_to LEFT JOIN users s ON s.id = w.signed_by WHERE w.equipment_id = $1 AND w.deleted_at IS NULL AND w.opened_at::date BETWEEN $2 AND $3 ORDER BY w.opened_at`, [eq.id, from, to]),
      q(`SELECT d.*, ru.name AS reporter, pu.name AS repairer, cu.name AS closer FROM defects d LEFT JOIN users ru ON ru.id = d.reported_by LEFT JOIN users pu ON pu.id = d.repaired_by LEFT JOIN users cu ON cu.id = d.closed_by
         WHERE d.equipment_id = $1 AND d.deleted_at IS NULL AND d.reported_at::date BETWEEN $2 AND $3 ORDER BY d.reported_at`, [eq.id, from, to]),
      q(`SELECT * FROM documents WHERE owner_type = 'equipment' AND owner_id = $1 AND deleted_at IS NULL ORDER BY doc_type`, [eq.id]),
      hasPerm(ctx, 'costs.view') ? q(`SELECT i.*, v.name AS vendor FROM invoices i JOIN vendors v ON v.id = i.vendor_id WHERE i.equipment_id = $1 AND i.deleted_at IS NULL AND i.invoice_date BETWEEN $2 AND $3 ORDER BY i.invoice_date`, [eq.id, from, to]) : [],
    ]);
    const results = insp.length ? await q(`SELECT r.inspection_id, ci.section, ci.label, r.result, r.note FROM inspection_results r JOIN checklist_items ci ON ci.id = r.checklist_item_id WHERE r.inspection_id = ANY($1::uuid[]) ORDER BY ci.sort_order`, [insp.map((i) => i.id)]) : [];
    const table = (head: string[], rows: string[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map((r0) => `<tr>${r0.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}"><em>None in this period</em></td></tr>`}</tbody></table>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Audit pack — Unit ${esc(eq.unit_number)}</title>
<style>body{font:12px/1.45 -apple-system,Segoe UI,Arial,sans-serif;color:#111;margin:24px}h1{font-size:20px;margin:0}h2{font-size:15px;margin:22px 0 6px;border-bottom:2px solid #1e3a5f;padding-bottom:3px}
table{width:100%;border-collapse:collapse;margin:6px 0}th,td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eef2f7}.meta{color:#444}.fail{color:#b91c1c;font-weight:600}
.btn{position:fixed;top:12px;right:12px;padding:8px 14px;background:#1e3a5f;color:#fff;border:0;border-radius:6px;font-size:14px;cursor:pointer}@media print{.btn{display:none}body{margin:0}}.small{font-size:11px}</style></head><body>
<button class="btn" onclick="window.print()">Print / Save as PDF</button>
<h1>${esc(config.companyName)} — Vehicle Maintenance File</h1>
<p class="meta">Unit <b>${esc(eq.unit_number)}</b> · ${esc([eq.year, eq.make, eq.model].filter(Boolean).join(' '))} · ${esc(eq.type)} · VIN ${esc(eq.vin || '—')} · Plate ${esc(eq.plate || '—')} ${esc(eq.plate_state || '')}<br>
Period ${esc(from)} to ${esc(to)} · Current odometer ${eq.current_odometer?.toLocaleString() ?? '—'} · Generated ${esc(fmtDate(new Date()))} by ${esc(ctx.user!.name)}</p>
<p class="small">Records retained per 49 CFR §396.3 (maintenance), §396.11 (DVIR), §396.21 (periodic inspection).</p>
<h2>Periodic / PM inspections (${insp.length})</h2>
${insp.map((i) => `<p><b>${esc(fmtDate(i.performed_at))}</b> — ${esc(i.pm_name || i.template_name)} — Result: <span class="${i.result === 'fail' ? 'fail' : ''}">${esc((i.result || '').toUpperCase())}</span> — Odometer ${i.odometer?.toLocaleString() ?? '—'} — Inspector: ${esc(i.inspector)} — Signed: ${esc(i.signature_name)} ${esc(fmtDate(i.signed_at))}</p>
${table(['Section', 'Item', 'Result', 'Note'], results.filter((x) => x.inspection_id === i.id).map((x) => [esc(x.section), esc(x.label), `<span class="${x.result === 'fail' ? 'fail' : ''}">${esc(x.result.toUpperCase())}</span>`, esc(x.note)]))}`).join('') || '<p><em>None in this period</em></p>'}
<h2>Defects reported (DVIR, inspections, yard) (${defects.length})</h2>
${table(['Reported', 'Source', 'Severity', 'Description', 'Reported by', 'Repair certification', 'Status'], defects.map((d) => [esc(fmtDate(d.reported_at)), esc(d.source), esc(d.severity), esc(d.description), esc(d.reporter),
  d.repaired_at ? `${esc(d.repair_notes)}<br><span class="small">${esc(d.repairer)} · ${esc(fmtDate(d.repaired_at))}</span>` : d.status === 'no_repair_needed' ? `No repair needed: ${esc(d.close_reason)}<br><span class="small">${esc(d.closer)} · ${esc(fmtDate(d.closed_at))}</span>` : '', esc(d.status)]))}
<h2>Repairs & maintenance — work orders (${wos.length})</h2>
${table(['WO #', 'Opened', 'Completed', 'Odometer', 'Work', 'Resolution', 'Signed by'], wos.map((w) => [String(w.wo_number), esc(fmtDate(w.opened_at)), esc(fmtDate(w.completed_at)), w.odometer?.toLocaleString() ?? '', esc(w.description), esc(w.resolution), esc(w.signed_name)]))}
${invoices.length ? `<h2>Outside shop invoices (${invoices.length})</h2>${table(['Date', 'Vendor', 'Invoice #', 'Work', 'Amount', 'Status'], invoices.map((i) => [esc(i.invoice_date), esc(i.vendor), esc(i.invoice_number), esc(i.work_description), money(i.total_cents), esc(i.status)]))}` : ''}
<h2>Documents</h2>
${table(['Type', 'Number', 'Issued', 'Expires'], docs.map((d) => [esc(d.doc_type), esc(d.number), esc(d.issued_at), esc(d.expires_at)]))}
</body></html>`;
    ctx.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" });
    ctx.res.end(html);
    ctx.handled = true;
  });
}
