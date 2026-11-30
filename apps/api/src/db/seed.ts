// Seed: first admin user + standard PM schedules and checklists.  `npm run seed`
// Demo data (sample units, drivers, users for every role, activity):  `npm run seed -- --demo`
import { hashSecret } from '../lib/auth.js';
import { one, pool, q } from '../lib/db.js';
import { migrate } from './migrate.js';
import { recalcPm, markPmDone } from '../services/pm.js';

const CHECKLISTS: { name: string; kind: string; type: string | null; items: [string, string, boolean?][] }[] = [
  { name: 'DOT Annual Inspection (49 CFR 396.17 / Appendix G)', kind: 'pm', type: null, items: [
    ['Brake system', 'Service brakes, parking brake, drums/rotors, hoses & tubing, low-pressure warning, tractor protection valve, air compressor', true],
    ['Brake system', 'Brake adjustment within limits', true],
    ['Coupling devices', 'Fifth wheel, pintle hook, drawbar/tow bar, safety devices (chains/cables)', true],
    ['Exhaust system', 'No leaks forward of / below cab or sleeper; no parts that may burn or melt', true],
    ['Fuel system', 'No visible leaks; caps secure; tanks securely attached', true],
    ['Lighting devices', 'All required lamps, reflectors and turn signals operate', true],
    ['Safe loading', 'Protection against shifting cargo; front-end structure', true],
    ['Steering mechanism', 'Steering wheel free play, column, gear box, pitman arm, power steering, tie rods & drag link', true],
    ['Suspension', 'U-bolts, spring assemblies, axle positioning parts, torque/radius arms', true],
    ['Frame', 'Frame members (no cracks/breaks), tire & wheel clearance, adjustable axle assemblies', true],
    ['Tires', 'Tread depth (steer ≥ 4/32", others ≥ 2/32"), no cuts/bulges, correct inflation', true],
    ['Wheels and rims', 'Lock or side ring, wheels & rims (no cracks), fasteners, welds', true],
    ['Windshield glazing', 'No damage/discoloration in driver view area', true],
    ['Windshield wipers', 'Operate properly (power units)', true],
  ] },
  { name: 'PM-A Service (Tractor)', kind: 'pm', type: 'tractor', items: [
    ['Engine', 'Change engine oil & filter'], ['Engine', 'Replace fuel filter(s)'], ['Engine', 'Check coolant level & condition / DEF level'], ['Engine', 'Inspect belts & hoses'],
    ['Engine', 'Check air filter restriction'], ['Chassis', 'Lubricate chassis & fifth wheel'], ['Brakes', 'Check brake adjustment & lining'], ['Brakes', 'Drain air tanks; check for air leaks'],
    ['Tires', 'Check tread depth & pressures'], ['Electrical', 'Test lights, horn, wipers'], ['Electrical', 'Check batteries & cables'], ['Cab', 'Check mirrors, seat belts, emergency kit'],
  ] },
  { name: 'PM-B Major Service (Tractor)', kind: 'pm', type: 'tractor', items: [
    ['Engine', 'All PM-A items completed'], ['Engine', 'Replace air filter'], ['Engine', 'Coolant test (SCA / freeze point)'], ['Drivetrain', 'Check transmission & differential fluid levels'],
    ['Drivetrain', 'Inspect driveline, U-joints'], ['Suspension', 'Inspect suspension & air bags'], ['Steering', 'Inspect steering linkage & king pins'], ['Exhaust', 'Inspect DPF / exhaust system'],
    ['Brakes', 'Inspect drums/rotors, slack adjusters, air dryer cartridge'], ['Wheels', 'Check wheel seals & hub oil'],
  ] },
  { name: 'Trailer PM', kind: 'pm', type: 'trailer', items: [
    ['Brakes', 'Brake adjustment, linings, drums, air lines & gladhands'], ['Tires', 'Tread depth, pressures, matching duals'], ['Wheels', 'Hub oil / seals, lug nuts'],
    ['Lights', 'All lights, ABS lamp, reflective tape'], ['Body', 'Doors, hinges, seals, floor, roof, landing gear'], ['Suspension', 'Springs / air ride, slider pins & locks'], ['Chassis', 'Kingpin & upper coupler; lubricate'],
  ] },
  { name: 'Reefer Unit Service', kind: 'pm', type: 'reefer', items: [
    ['Engine', 'Change oil & filters'], ['Engine', 'Check belts & coolant'], ['Refrigeration', 'Check refrigerant & run pre-trip test'], ['Refrigeration', 'Clean coils; check defrost'],
    ['Electrical', 'Check battery & controller alarms'], ['Body', 'Inspect doors, seals, bulkhead, air chute'],
  ] },
];

const SCHEDULES = [
  { name: 'DOT Annual Inspection', type: 'tractor', days: 365, miles: null, hours: null, soonDays: 30, list: 'DOT Annual' },
  { name: 'DOT Annual Inspection', type: 'trailer', days: 365, miles: null, hours: null, soonDays: 30, list: 'DOT Annual' },
  { name: 'DOT Annual Inspection', type: 'straight_truck', days: 365, miles: null, hours: null, soonDays: 30, list: 'DOT Annual' },
  { name: 'DOT Annual Inspection', type: 'reefer', days: 365, miles: null, hours: null, soonDays: 30, list: 'DOT Annual' },
  { name: 'PM-A Service', type: 'tractor', days: 90, miles: 15000, hours: null, soonDays: 14, list: 'PM-A' },
  { name: 'PM-B Major Service', type: 'tractor', days: 180, miles: 45000, hours: null, soonDays: 14, list: 'PM-B' },
  { name: 'Trailer PM', type: 'trailer', days: 180, miles: null, hours: null, soonDays: 14, list: 'Trailer PM' },
  { name: 'Trailer PM', type: 'reefer', days: 180, miles: null, hours: null, soonDays: 14, list: 'Trailer PM' },
  { name: 'Reefer Unit Service', type: 'reefer', days: null, miles: null, hours: 1500, soonDays: 14, list: 'Reefer Unit' },
];

export async function seedBase() {
  const admEmail = process.env.ADMIN_EMAIL || 'admin@fleet.local';
  const admPass = process.env.ADMIN_PASSWORD || 'ChangeMe-2026!';
  if (admPass.length < 10) throw new Error('ADMIN_PASSWORD must be at least 10 characters.');
  let admin = await one(`SELECT id FROM users WHERE lower(email) = lower($1)`, [admEmail]);
  if (!admin) {
    admin = await one(`INSERT INTO users (name, email, password_hash) VALUES ('Fleet Admin', $1, $2) RETURNING id`, [admEmail, await hashSecret(admPass)]);
    await q(`INSERT INTO user_roles (user_id, role) VALUES ($1,'admin'),($1,'manager')`, [admin.id]);
    console.log(process.env.ADMIN_PASSWORD ? `[seed] Admin created: ${admEmail} (password from ADMIN_PASSWORD)` : `[seed] Admin created: ${admEmail} / ${admPass}  ← default password, change it after first login`);
  }
  if (!(await one(`SELECT 1 FROM terminals LIMIT 1`))) await q(`INSERT INTO terminals (name, timezone) VALUES ('Main Yard', $1)`, [process.env.COMPANY_TIMEZONE || 'America/Chicago']);
  const lists: Record<string, string> = {};
  for (const c of CHECKLISTS) {
    let t = await one(`SELECT id FROM checklist_templates WHERE name = $1 AND deleted_at IS NULL`, [c.name]);
    if (!t) {
      t = await one(`INSERT INTO checklist_templates (name, kind, equipment_type, created_by) VALUES ($1,$2,$3,$4) RETURNING id`, [c.name, c.kind, c.type, admin.id]);
      let i = 0;
      for (const [section, label, dot] of c.items) await q(`INSERT INTO checklist_items (template_id, section, label, is_dot_item, sort_order) VALUES ($1,$2,$3,$4,$5)`, [t.id, section, label, !!dot, i++]);
    }
    lists[c.name] = t.id;
  }
  for (const s of SCHEDULES) {
    const exists = await one(`SELECT 1 FROM pm_schedules WHERE name = $1 AND equipment_type = $2 AND deleted_at IS NULL`, [s.name, s.type]);
    if (exists) continue;
    const tid = Object.entries(lists).find(([n]) => n.startsWith(s.list))?.[1];
    await q(`INSERT INTO pm_schedules (name, equipment_type, interval_miles, interval_days, interval_engine_hours, due_soon_days, checklist_template_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [s.name, s.type, s.miles, s.days, s.hours, s.soonDays, tid, admin.id]);
  }
  return admin.id as string;
}

async function seedDemo(adminId: string) {
  if (await one(`SELECT 1 FROM equipment WHERE unit_number = '101'`)) { console.log('[seed] demo data already present'); return; }
  const term = await one(`SELECT id FROM terminals LIMIT 1`);
  const pw = await hashSecret('Demo-Pass-2026');
  const pin = await hashSecret('482916');
  const mk = async (name: string, email: string | null, phone: string | null, roles: string[]) => {
    const u = await one(`INSERT INTO users (name, email, phone, password_hash, pin_hash, terminal_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [name, email, phone, email ? pw : null, phone ? pin : null, term.id]);
    for (const r of roles) await q(`INSERT INTO user_roles VALUES ($1,$2)`, [u.id, r]);
    return u.id as string;
  };
  const mgr = await mk('Maria Lopez', 'manager@fleet.local', null, ['manager']);
  const disp = await mk('Dan Reed', 'dispatch@fleet.local', null, ['dispatcher', 'yard']);
  const mech = await mk('Tony Alvarez', 'shop@fleet.local', null, ['mechanic']);
  await mk('Sam Carter', 'yard@fleet.local', null, ['yard']);
  const drv: string[] = [];
  const today = new Date();
  const addDays = (n: number) => new Date(today.getTime() + n * 86400_000).toISOString().slice(0, 10);
  const driverRows: [string, string, string, string][] = [['James Wilson', '2145550101', addDays(400), addDays(200)], ['Robert Brown', '2145550102', addDays(25), addDays(300)],
    ['Michael Davis', '2145550103', addDays(700), addDays(-3)], ['David Miller', '2145550104', addDays(900), addDays(500)], ['Chris Johnson', '2145550105', addDays(320), addDays(150)]];
  for (const [name, phone, cdl, med] of driverRows) {
    const uid = await mk(name, null, phone, ['driver']);
    const d = await one(`INSERT INTO drivers (user_id, name, phone, cdl_class, cdl_state, cdl_expiry, medical_expiry, hire_date, terminal_id, employee_id) VALUES ($1,$2,$3,'A','TX',$4,$5,'2022-03-01',$6,$7) RETURNING id`,
      [uid, name, phone, cdl, med, term.id, 'E' + phone.slice(-3)]);
    drv.push(d.id);
  }
  const units: [string, string, number, string, string, number | null][] = [
    ['101', 'tractor', 2021, 'Freightliner', 'Cascadia', 412_300], ['102', 'tractor', 2022, 'Freightliner', 'Cascadia', 298_150], ['103', 'tractor', 2020, 'Kenworth', 'T680', 538_900],
    ['104', 'tractor', 2023, 'Volvo', 'VNL 760', 143_700], ['105', 'tractor', 2019, 'Peterbilt', '579', 611_250], ['106', 'tractor', 2022, 'International', 'LT625', 271_400],
    ['T-201', 'trailer', 2020, 'Utility', '4000D-X Dry Van', null], ['T-202', 'trailer', 2021, 'Wabash', 'DuraPlate', null], ['T-203', 'trailer', 2019, 'Great Dane', 'Champion', null],
    ['R-301', 'reefer', 2022, 'Utility', '3000R', null], ['R-302', 'reefer', 2021, 'Great Dane', 'Everest', null],
  ];
  const eq: Record<string, string> = {};
  let vinN = 10000;
  for (const [u, type, year, make, model, odo] of units) {
    const r = await one(`INSERT INTO equipment (unit_number, type, year, make, model, vin, plate, plate_state, terminal_id, current_odometer, odometer_updated_at, fuel_pct, current_engine_hours, trailer_subtype, in_service_date, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'TX',$8,$9,now(),$10,$11,$12,$13,$14) RETURNING id`,
      [u, type, year, make, model, `1FUJHHDR${type === 'tractor' ? 'X' : 'T'}${year % 10}LM${vinN++}`, `TX${Math.floor(Math.random() * 900000 + 100000)}`, term.id, odo, odo ? 40 + Math.floor(Math.random() * 55) : null,
        type === 'reefer' ? 2100 + Math.floor(Math.random() * 600) : odo ? Math.round(odo / 38) : null, type === 'reefer' ? 'reefer' : type === 'trailer' ? 'dry_van' : null, `${year}-02-15`, adminId]);
    eq[u] = r.id;
    if (odo) await q(`INSERT INTO odometer_readings (equipment_id, reading, source, recorded_at) VALUES ($1,$2,'import', now() - interval '60 days'), ($1,$3,'samsara', now())`, [r.id, odo - 9000, odo]);
  }
  await recalcPm();
  // PM history: a mix of OK, due soon and overdue
  const sched = async (name: string, type: string) => (await one(`SELECT id FROM pm_schedules WHERE name = $1 AND equipment_type = $2`, [name, type])).id;
  const pmA = await sched('PM-A Service', 'tractor'), pmB = await sched('PM-B Major Service', 'tractor'), dotT = await sched('DOT Annual Inspection', 'tractor'), dotTr = await sched('DOT Annual Inspection', 'trailer'), trPm = await sched('Trailer PM', 'trailer');
  const ago = (d: number) => new Date(Date.now() - d * 86400_000);
  const odoOf = async (u: string) => (await one(`SELECT current_odometer o FROM equipment WHERE id = $1`, [eq[u]])).o;
  await markPmDone(pool, eq['101'], pmA, ago(40), (await odoOf('101')) - 6000, null, null);
  await markPmDone(pool, eq['102'], pmA, ago(80), (await odoOf('102')) - 14200, null, null);
  await markPmDone(pool, eq['103'], pmA, ago(120), (await odoOf('103')) - 17500, null, null);
  await markPmDone(pool, eq['104'], pmA, ago(20), (await odoOf('104')) - 3000, null, null);
  await markPmDone(pool, eq['105'], pmA, ago(60), (await odoOf('105')) - 9000, null, null);
  for (const u of ['101', '102', '103', '104', '105']) await markPmDone(pool, eq[u], pmB, ago(100), (await odoOf(u)) - 30000, null, null);
  for (const [u, d] of [['101', 200], ['102', 340], ['103', 380], ['104', 90], ['105', 150], ['106', 30]] as const) await markPmDone(pool, eq[u], dotT, ago(d), null, null, null);
  for (const [u, d] of [['T-201', 100], ['T-202', 352], ['T-203', 20]] as const) { await markPmDone(pool, eq[u], dotTr, ago(d), null, null, null); await markPmDone(pool, eq[u], trPm, ago(d / 2), null, null, null); }
  // Trips: two units out
  const out = async (unit: string, driver: string, trailer: string | null, hoursAgo: number) => {
    const ev = await one(`INSERT INTO check_events (equipment_id, trailer_id, driver_id, type, occurred_at, odometer, odometer_source, fuel_pct, checklist, created_by)
      VALUES ($1,$2,$3,'out', now() - ($4 || ' hours')::interval, (SELECT current_odometer FROM equipment WHERE id = $1), 'samsara', 85, '[{"item":"Brakes & air lines","ok":true},{"item":"Tires & wheels","ok":true},{"item":"Lights & reflectors","ok":true}]', $5) RETURNING id, occurred_at`,
      [eq[unit], trailer ? eq[trailer] : null, driver, String(hoursAgo), (await one(`SELECT user_id FROM drivers WHERE id = $1`, [driver])).user_id]);
    await q(`INSERT INTO open_trips VALUES ($1,$2,$3,$4,$5)`, [eq[unit], ev.id, driver, trailer ? eq[trailer] : null, ev.occurred_at]);
  };
  await out('101', drv[0], 'T-201', 5);
  await out('104', drv[3], 'R-301', 30);
  await q(`INSERT INTO check_events (equipment_id, driver_id, type, occurred_at, odometer, odometer_source, fuel_pct, notes, created_by) VALUES ($1,$2,'in', now() - interval '3 hours', $3, 'driver', 35, 'Back from Houston run', $4)`,
    [eq['102'], drv[1], await odoOf('102'), adminId]);
  // Defects & work orders
  const { createDefect } = await import('../services/defects.js');
  const { createWorkOrder, updateWorkOrder, addPart } = await import('../services/workorders.js');
  const ctx = { user: { id: disp } as any, ip: 'seed' };
  await createDefect(pool, { user: { id: (await one(`SELECT user_id FROM drivers WHERE id = $1`, [drv[2]])).user_id } as any, ip: 'seed' }, { equipment_id: eq['105'], source: 'checkin', description: 'Air leak at rear axle brake chamber — audible hiss', severity: 'critical', category: 'brakes' });
  const d2 = await createDefect(pool, ctx, { equipment_id: eq['103'], source: 'yard', description: 'Left marker light out on trailer side', severity: 'minor', category: 'lights' });
  const d3 = await createDefect(pool, ctx, { equipment_id: eq['T-202'], source: 'yard', description: 'Right rear door seal torn', severity: 'major', category: 'body' });
  const wo = await createWorkOrder(pool, { user: { id: mech } as any, ip: 'seed' }, { equipment_id: eq['T-202'], source: 'defect', category: 'body', description: 'Replace right rear door seal', assigned_to: mech, defect_ids: [d3.id], labor_rate_cents: 9500 });
  await updateWorkOrder(pool, { user: { id: mech } as any, ip: 'seed' }, wo.id, { status: 'waiting_parts', labor_hours: 1.5 });
  await addPart(pool, { user: { id: mech } as any, ip: 'seed' }, wo.id, { part_number: 'DS-4410', description: 'Door seal kit', qty: 1, unit_cost_cents: 8450 });
  void d2;
  // Vendors & invoices
  const v1 = await one(`INSERT INTO vendors (name, phone) VALUES ('Rush Truck Center', '214-555-0190') RETURNING id`);
  const v2 = await one(`INSERT INTO vendors (name, phone) VALUES ('Love''s Truck Care', '214-555-0144') RETURNING id`);
  const v3 = await one(`INSERT INTO vendors (name) VALUES ('Southwest Tire Service') RETURNING id`);
  const inv = async (v: string, no: string, daysAgo: number, unit: string, desc: string, parts: number, labor: number, status: string) => {
    const total = parts + labor + Math.round(parts * 0.0825);
    await q(`INSERT INTO invoices (vendor_id, invoice_number, invoice_date, equipment_id, work_description, parts_cents, labor_cents, tax_cents, total_cents, status, submitted_by, approved_by, approved_at, paid_at, created_by)
      VALUES ($1,$2,current_date - $3::int,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$11)`,
      [v, no, daysAgo, eq[unit], desc, parts, labor, Math.round(parts * 0.0825), total, status, mech, status !== 'submitted' ? mgr : null, status !== 'submitted' ? ago(daysAgo - 2) : null, status === 'paid' ? ago(daysAgo - 10) : null]);
  };
  await inv(v1.id, 'RTC-88412', 3, '103', 'Replace turbo actuator, clear codes', 184_500, 62_000, 'submitted');
  await inv(v2.id, 'LTC-20931', 12, '102', 'Steer tires (2) mount & balance', 128_000, 18_000, 'submitted');
  await inv(v3.id, 'SWT-5520', 35, 'T-201', 'Trailer tires (4) recap', 96_000, 16_000, 'approved');
  await inv(v1.id, 'RTC-87990', 50, '101', 'DPF clean & EGR cooler', 210_000, 145_000, 'paid');
  await inv(v2.id, 'LTC-19877', 70, '105', 'Brake job — drive axles', 142_000, 88_000, 'paid');
  // Documents
  const doc = async (ownerType: string, ownerId: string | null, type: string, number: string, exp: string) =>
    q(`INSERT INTO documents (owner_type, owner_id, doc_type, number, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [ownerType, ownerId, type, number, exp, adminId]);
  for (const [u, e] of [['101', 180], ['102', 22], ['103', 260], ['104', 340], ['105', -5], ['106', 120]] as const) await doc('equipment', eq[u], 'Registration / IRP cab card', `IRP-${u}`, addDays(e));
  await doc('equipment', eq['101'], 'Insurance card', 'POL-77812', addDays(45));
  await doc('company', null, 'IFTA license', 'IFTA-TX-4410', addDays(39));
  await doc('company', null, 'UCR registration', 'UCR-2026', addDays(39));
  for (let i = 0; i < drv.length; i++) await doc('driver', drv[i], 'CDL', `TX${4400000 + i}`, driverRows[i][2]);
  for (let i = 0; i < drv.length; i++) await doc('driver', drv[i], 'DOT medical card', `MED-${i + 1}`, driverRows[i][3]);
  // Samsara-style alerts
  const { upsertEvent } = await import('../integrations/samsara.js');
  const alerts: [string, string, string, string, number, string | null][] = [
    ['Harsh braking', 'safety', 'medium', '101', 2, drv[0]], ['Speeding (15+ over)', 'safety', 'high', '104', 6, drv[3]], ['Engine fault code', 'fault', 'medium', '103', 20, null],
    ['Following distance', 'safety', 'medium', '101', 26, drv[0]], ['HOS: 11-hour driving limit', 'hos', 'high', '104', 28, drv[3]], ['Geofence exit: Main Yard', 'geofence', 'low', '104', 30, drv[3]],
    ['Harsh acceleration', 'safety', 'low', '102', 50, drv[1]],
  ];
  for (const [type, cat, sev, unit, hrs, driver] of alerts) {
    await upsertEvent({ samsara_event_id: `seed:${type}:${unit}:${hrs}`, event_type: type, category: cat, severity: sev, equipment_id: eq[unit], driver_id: driver,
      occurred_at: new Date(Date.now() - hrs * 3600_000).toISOString(), lat: 32.8, lng: -96.9, address: 'I-35E near Dallas, TX', description: cat === 'fault' ? 'SPN 641 FMI 7 — VGT actuator (sample)' : `${type} (sample data)` });
  }
  await q(`UPDATE samsara_events SET status = 'reviewed', reviewed_by = $1, reviewed_at = now(), action = 'coaching', action_note = 'Discussed with driver' WHERE event_type = 'Harsh acceleration'`, [disp]);
  await q(`INSERT INTO yard_checks (performed_by, started_at, submitted_at, summary, terminal_id) VALUES ($1, now() - interval '1 day 2 hours', now() - interval '1 day 1 hour', '{"present":7,"missing":0,"unexpected":0,"damage":1,"defects":1}', $2)`, [disp, term.id]);
  await recalcPm();
  console.log(`[seed] Demo data added.
  Office logins (password Demo-Pass-2026): manager@fleet.local · dispatch@fleet.local · shop@fleet.local · yard@fleet.local
  Driver logins (PIN 482916): phone 2145550101 … 2145550105`);
}

export async function runSeed(demo: boolean) {
  await migrate(false);
  const adminId = await seedBase();
  if (demo) await seedDemo(adminId);
  await recalcPm();
}

import { fileURLToPath } from 'node:url';
import path from 'node:path';
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runSeed(process.argv.includes('--demo')).then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}
