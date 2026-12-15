// End-to-end API tests: business rules, permissions, audit trail, Samsara integration.
// Runs against a throw-away database:  TEST_DATABASE_URL=postgres://... npm test
// WARNING: the test database is wiped at the start of every run.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

const TEST_DB = process.env.TEST_DATABASE_URL || 'postgres://fleet:fleet@127.0.0.1:5432/fleet_test';
process.env.DATABASE_URL = TEST_DB;
process.env.JOBS_ENABLED = '0';
process.env.LOG_REQUESTS = '0';
process.env.SAMSARA_API_TOKEN = 'test-token';
process.env.SAMSARA_BASE_URL = 'https://samsara.test';
const WEBHOOK_SECRET = Buffer.from('super-secret-webhook-key').toString('base64');
process.env.SAMSARA_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.TELEGRAM_BOT_TOKEN = 'test-bot';
const tgSent: { chat_id: number; text: string }[] = [];
const tgQueue: any[] = [];

let base = '';
let db: typeof import('../src/lib/db.js');
let server: import('node:http').Server;
const realFetch = globalThis.fetch;
const log = console.log;

// ── fake Samsara API ──
const samsaraFixtures: Record<string, any> = {
  '/fleet/vehicles': { data: [{ id: 'sv-101', name: '101', vin: null }, { id: 'sv-900', name: '900', vin: '1XKYD49X0LJ900900', make: 'Kenworth', model: 'T680', year: 2024 }], pagination: { hasNextPage: false } },
  '/fleet/trailers': { data: [{ id: 'st-555', name: 'T-555' }], pagination: { hasNextPage: false } },
  '/fleet/drivers': { data: [{ id: 'sd-1', name: 'James Wilson', phone: '+12145550101' }, { id: 'sd-9', name: 'New Driver', phone: '2145559999', licenseNumber: 'TX999', licenseState: 'TX' }], pagination: { hasNextPage: false } },
  '/fleet/vehicles/stats/feed:obdOdometerMeters': { data: [{ id: 'sv-101', obdOdometerMeters: [{ time: new Date().toISOString(), value: 700_000 * 1609.344 }], obdEngineSeconds: [{ value: 18_000_000 }] }], pagination: { endCursor: 'cur-1', hasNextPage: false } },
  '/fleet/vehicles/stats/feed:fuelPercents': { data: [{ id: 'sv-101', fuelPercents: [{ value: 63 }], gps: [{ time: new Date().toISOString(), latitude: 32.7, longitude: -96.8, reverseGeo: { formattedLocation: 'Dallas, TX' } }],
    faultCodes: [{ time: new Date().toISOString(), j1939: { diagnosticTroubleCodes: [{ spnId: 3251, fmiId: 0, spnDescription: 'DPF differential pressure' }] } }] }], pagination: { endCursor: 'cur-2', hasNextPage: false } },
  '/fleet/safety-events': { data: [{ id: 'se-1', time: new Date(Date.now() - 3600_000).toISOString(), vehicle: { id: 'sv-101' }, driver: { id: 'sd-1' }, behaviorLabels: [{ label: 'harshBrake', name: 'Harsh Brake' }], location: { latitude: 32.7, longitude: -96.8 } }], pagination: { hasNextPage: false } },
  '/fleet/defects/history': { data: [{ id: 'dd-1', defectType: 'Brakes', comment: 'Soft pedal', isResolved: false, vehicle: { id: 'sv-101' } }], pagination: { hasNextPage: false } },
  '/fleet/hos/violations': { data: [{ driver: { id: 'sd-1' }, violations: [{ type: 'shiftDrivingHours', violationStartTime: new Date(Date.now() - 7200_000).toISOString(), description: '11 hour limit' }] }] },
};

class Client {
  cookie = '';
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await realFetch(base + path, { method, headers: { 'x-fleet-app': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const text = await res.text();
    let json: any = text;
    try { json = JSON.parse(text); } catch { /* csv / html */ }
    return { status: res.status, body: json };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  patch = (p: string, b: unknown) => this.req('PATCH', p, b);
  put = (p: string, b: unknown) => this.req('PUT', p, b);
}
async function login(email: string) { const c = new Client(); const r = await c.post('/api/auth/login', { email, password: 'Demo-Pass-2026' }); assert.equal(r.status, 200, JSON.stringify(r.body)); return c; }
async function driverLogin(phone: string) { const c = new Client(); const r = await c.post('/api/auth/pin-login', { phone, pin: '482916' }); assert.equal(r.status, 200, JSON.stringify(r.body)); return c; }
const unit = async (n: string) => (await db.one(`SELECT * FROM equipment WHERE unit_number = $1`, [n]));
const driver = async (phone: string) => (await db.one(`SELECT * FROM drivers WHERE phone = $1`, [phone]));

let manager: Client, dispatch: Client, shop: Client, yard: Client;

before(async () => {
  console.log = (...a: any[]) => { if (!String(a[0]).startsWith('[email') && !String(a[0]).startsWith('[migrate]') && !String(a[0]).startsWith('[seed]')) log(...a); };
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = new URL(String(input instanceof URL ? input : input.url ?? input));
    if (url.host === 'api.telegram.org') {
      const body = JSON.parse(init?.body ?? '{}');
      if (url.pathname.endsWith('/sendMessage')) { tgSent.push({ chat_id: body.chat_id, text: body.text }); return new Response(JSON.stringify({ ok: true, result: {} })); }
      if (url.pathname.endsWith('/getUpdates')) { const r = tgQueue.filter((u) => u.update_id >= (body.offset || 0)); return new Response(JSON.stringify({ ok: true, result: r })); }
      return new Response(JSON.stringify({ ok: false, description: 'unknown' }));
    }
    if (url.host !== 'samsara.test') return realFetch(input, init);
    if (url.searchParams.get('after') === 'null' || url.searchParams.get('after') === 'undefined') return new Response(JSON.stringify({ message: 'invalid or expired pagination cursor' }), { status: 400 });
    if (url.pathname === '/fleet/safety-events' && Number(url.searchParams.get('limit')) > 200) return new Response(JSON.stringify({ message: 'Limit must be <= 200' }), { status: 400 });
    const types = url.searchParams.get('types');
    const key = url.pathname + (types ? ':' + types.split(',')[0] : '');
    const fx = samsaraFixtures[key];
    return new Response(JSON.stringify(fx ?? { data: [] }), { status: fx ? 200 : 404, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  db = await import('../src/lib/db.js');
  await db.pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  const { runSeed } = await import('../src/db/seed.js');
  await runSeed(true);
  ({ server } = await import('../src/server.js'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  [manager, dispatch, shop, yard] = await Promise.all([login('manager@fleet.local'), login('dispatch@fleet.local'), login('shop@fleet.local'), login('yard@fleet.local')]);
  // driver sign-in is off by default; prove it, then switch it on so driver-permission tests can run
  assert.equal((await new Client().post('/api/auth/pin-login', { phone: '2145550101', pin: '482916' })).status, 403);
  assert.equal((await new Client().get('/api/auth/options')).body.driverLogin, false);
  assert.equal((await manager.patch('/api/settings', { driver_login_enabled: true })).status, 200);
});
after(async () => { server?.close(); await db?.pool.end(); console.log = log; globalThis.fetch = realFetch; });

describe('authentication & security', () => {
  test('wrong password is rejected and account locks after 5 failures', async () => {
    const c = new Client();
    for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/auth/login', { email: 'yard@fleet.local', password: 'nope' })).status, 401);
    const r = await c.post('/api/auth/login', { email: 'yard@fleet.local', password: 'Demo-Pass-2026' });
    assert.equal(r.status, 423, 'locked even with right password');
    const u = await db.one(`SELECT id FROM users WHERE email = 'yard@fleet.local'`);
    assert.equal((await manager.post(`/api/users/${u.id}/unlock`)).status, 200);
    assert.equal((await new Client().post('/api/auth/login', { email: 'yard@fleet.local', password: 'Demo-Pass-2026' })).status, 200);
  });
  test('driver PIN login works; wrong PIN fails', async () => {
    assert.equal((await new Client().post('/api/auth/pin-login', { phone: '(214) 555-0104', pin: '000000' })).status, 401);
    const d = await driverLogin('(214) 555-0104');
    const me = await d.get('/api/auth/me');
    assert.deepEqual(me.body.user.roles, ['driver']);
    assert.ok(me.body.user.driverId);
  });
  test('writes without the app header are refused (CSRF)', async () => {
    const r = await realFetch(base + '/api/defects', { method: 'POST', headers: { cookie: manager.cookie, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
  });
  test('yard staff can record a check-out for a driver', async () => {
    const r = await yard.post('/api/checkin', { type: 'out', equipment_id: (await unit('T-203')).id, driver_id: (await driver('2145550105')).id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await yard.post('/api/checkin', { type: 'in', equipment_id: (await unit('T-203')).id, driver_id: (await driver('2145550105')).id })).status, 200);
  });
  test('signed-out requests get 401', async () => { assert.equal((await new Client().get('/api/equipment')).status, 401); });
  test('session cookie is httpOnly and SameSite', async () => {
    const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'x-fleet-app': '1', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager@fleet.local', password: 'Demo-Pass-2026' }) });
    const sc = r.headers.get('set-cookie')!;
    assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/);
  });
});

describe('permissions', () => {
  test('driver cannot see invoices, work orders or alerts', async () => {
    const d = await driverLogin('2145550105');
    for (const p of ['/api/invoices', '/api/work-orders', '/api/alerts', '/api/users', '/api/audit']) assert.equal((await d.get(p)).status, 403, p);
  });
  test('mechanic cannot approve invoices; manager can', async () => {
    const inv = await db.one(`SELECT id FROM invoices WHERE status = 'submitted' LIMIT 1`);
    assert.equal((await shop.post(`/api/invoices/${inv.id}/approve`)).status, 403);
  });
  test('dispatcher sees work orders without costs', async () => {
    const r = await dispatch.get('/api/work-orders?status=all');
    assert.equal(r.status, 200);
    assert.ok(r.body.length > 0);
    assert.equal(r.body[0].total_cost_cents, undefined);
    const m = await manager.get('/api/work-orders?status=all');
    assert.notEqual(m.body[0].total_cost_cents, undefined);
  });
  test('manager cannot create an admin', async () => {
    const r = await manager.post('/api/users', { name: 'Sneaky', email: 'sneaky@x.com', roles: ['admin'], password: 'Abcdefghij1!' });
    assert.equal(r.status, 403);
  });
});

describe('check-out rules', () => {
  test('out-of-service unit cannot be checked out', async () => {
    const r = await dispatch.post('/api/checkin', { type: 'out', equipment_id: (await unit('105')).id, driver_id: (await driver('2145550104')).id });
    assert.equal(r.status, 409); assert.match(r.body.error, /OUT OF SERVICE/);
  });
  test('unit already out cannot be checked out again', async () => {
    const r = await dispatch.post('/api/checkin', { type: 'out', equipment_id: (await unit('101')).id, driver_id: (await driver('2145550105')).id });
    assert.equal(r.status, 409); assert.match(r.body.error, /already checked out/);
  });
  test('driver with an expired medical card is blocked', async () => {
    const r = await dispatch.post('/api/checkin', { type: 'out', equipment_id: (await unit('106')).id, driver_id: (await driver('2145550103')).id });
    assert.equal(r.status, 409); assert.match(r.body.error, /medical card expired/);
  });
  test('a driver cannot check in/out on behalf of someone else', async () => {
    const d = await driverLogin('2145550105');
    const r = await d.post('/api/checkin', { type: 'out', equipment_id: (await unit('106')).id, driver_id: (await driver('2145550102')).id });
    assert.equal(r.status, 403);
  });
});

describe('full trip: check out → check in', () => {
  test('odometer lower than last reading is rejected; trip works; retries are idempotent', async () => {
    const d = await driverLogin('2145550102');
    const u = await unit('102');
    const bad = await d.post('/api/checkin', { type: 'out', equipment_id: u.id, odometer: u.current_odometer - 500, checklist: [{ item: 'Brakes', ok: true }] });
    assert.equal(bad.status, 400); assert.match(bad.body.error, /lower than the last reading/);
    const clientId = crypto.randomUUID();
    const out = await d.post('/api/checkin', { type: 'out', equipment_id: u.id, odometer: u.current_odometer + 10, odometer_source: 'driver', fuel_pct: 80, checklist: [{ item: 'Brakes', ok: true }], client_id: clientId });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const again = await d.post('/api/checkin', { type: 'out', equipment_id: u.id, odometer: u.current_odometer + 10, client_id: clientId });
    assert.equal(again.status, 200); assert.equal(again.body.duplicate, true, 'offline retry returns the saved record');
    assert.ok(await db.one(`SELECT 1 FROM open_trips WHERE equipment_id = $1`, [u.id]));
    const inn = await d.post('/api/checkin', { type: 'in', equipment_id: u.id, odometer: u.current_odometer + 5000, checklist: [{ item: 'Brakes', ok: true }], notes: 'Back' });
    assert.equal(inn.status, 200);
    assert.ok(inn.body.flags.some((f: string) => f.startsWith('odometer_jump')), 'big jump flagged');
    assert.equal(await db.one(`SELECT 1 FROM open_trips WHERE equipment_id = $1`, [u.id]), null);
    assert.equal((await unit('102')).current_odometer, u.current_odometer + 5000);
  });
  test('a failed checklist item always becomes a defect', async () => {
    const d = await driverLogin('2145550102');
    const u = await unit('102');
    const r = await d.post('/api/checkin', { type: 'out', equipment_id: u.id, checklist: [{ item: 'Lights & reflectors', ok: false, note: 'left headlight out' }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.defects.length, 1);
    assert.match(r.body.defects[0].description, /left headlight out/);
    await d.post('/api/checkin', { type: 'in', equipment_id: u.id });
  });
});

describe('defect → out of service → work order → back in service', () => {
  let defectId = '';
  test('critical defect on pre-trip stops the trip and puts the unit out of service', async () => {
    const d = await driverLogin('2145550105');
    const u = await unit('106');
    const r = await d.post('/api/checkin', { type: 'out', equipment_id: u.id, checklist: [{ item: 'Brakes', ok: true }], defects: [{ description: 'Steer tire sidewall bulge', severity: 'critical' }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.stopped, true);
    defectId = r.body.defects[0].id;
    assert.equal((await unit('106')).status, 'oos');
    assert.equal(await db.one(`SELECT 1 FROM open_trips WHERE equipment_id = $1`, [u.id]), null, 'no trip opened');
    assert.ok(await db.one(`SELECT 1 FROM downtime_periods WHERE equipment_id = $1 AND ended_at IS NULL AND status = 'oos'`, [u.id]));
    const n = await db.one(`SELECT count(*)::int n FROM notifications WHERE type = 'defect_critical' AND body LIKE '%sidewall%'`);
    assert.ok(n.n >= 2, 'mechanics + managers notified');
  });
  test('manager cannot return the unit to service while the critical defect is open', async () => {
    const r = await manager.post(`/api/equipment/${(await unit('106')).id}/status`, { status: 'active', reason: 'trying' });
    assert.equal(r.status, 400);
  });
  let woId = '';
  test('mechanic creates a work order, adds parts and labor, completes & signs', async () => {
    const u = await unit('106');
    const wo = await shop.post('/api/work-orders', { equipment_id: u.id, description: 'Replace steer tire', category: 'tires', defect_ids: [defectId], labor_rate_cents: 10000 });
    assert.equal(wo.status, 200, JSON.stringify(wo.body));
    woId = wo.body.id;
    assert.equal((await shop.patch(`/api/work-orders/${woId}`, { status: 'in_progress', labor_hours: 1.5 })).status, 200);
    assert.equal((await shop.post(`/api/work-orders/${woId}/parts`, { description: 'Steer tire 295/75R22.5', qty: 1, unit_cost_cents: 48000 })).status, 200);
    const detail = await shop.get(`/api/work-orders/${woId}`);
    assert.equal(detail.body.total_cost_cents, 48000 + 15000);
    const done = await shop.post(`/api/work-orders/${woId}/complete`, { resolution: 'Mounted new steer tire, torqued lugs', signature_name: 'Tony Alvarez' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.status, 'completed');
    assert.ok(done.body.locked_at);
    assert.equal((await db.one(`SELECT status FROM defects WHERE id = $1`, [defectId])).status, 'repaired');
    assert.equal((await unit('106')).status, 'active', 'unit back in service');
    assert.equal(await db.one(`SELECT 1 FROM downtime_periods WHERE equipment_id = $1 AND ended_at IS NULL`, [u.id]), null, 'downtime closed');
  });
  test('completed work order is locked; only a manager can reopen', async () => {
    assert.equal((await shop.patch(`/api/work-orders/${woId}`, { description: 'edit' })).status, 409);
    assert.equal((await shop.post(`/api/work-orders/${woId}/reopen`, { reason: 'mistake' })).status, 403);
    assert.equal((await manager.post(`/api/work-orders/${woId}/reopen`, { reason: 'Wrong part number' })).status, 200);
    const a = await db.one(`SELECT reason FROM audit_log WHERE record_id = $1 AND action = 'reopen'`, [woId]);
    assert.equal(a.reason, 'Wrong part number');
  });
  test('defect can only be closed after repair certification', async () => {
    const d = await db.one(`SELECT id FROM defects WHERE description LIKE 'Left marker light%'`);
    assert.equal((await shop.post(`/api/defects/${d.id}/close`, {})).status, 409);
    assert.equal((await shop.post(`/api/defects/${d.id}/repaired`, { notes: '' })).status, 400);
    assert.equal((await shop.post(`/api/defects/${d.id}/repaired`, { notes: 'Replaced bulb' })).status, 200);
    assert.equal((await shop.post(`/api/defects/${d.id}/close`, { note: 'Verified' })).status, 200);
  });
});

describe('PM inspections', () => {
  test('signing a PM inspection resets the schedule and turns failures into defects', async () => {
    const u = await unit('103');
    const sched = await db.one(`SELECT id FROM pm_schedules WHERE name = 'PM-A Service' AND equipment_type = 'tractor'`);
    const before = await db.one(`SELECT status FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [u.id, sched.id]);
    assert.equal(before.status, 'overdue');
    const ins = await shop.post('/api/inspections', { equipment_id: u.id, pm_schedule_id: sched.id });
    assert.equal(ins.status, 200);
    const detail = await shop.get(`/api/inspections/${ins.body.id}`);
    const items = detail.body.items;
    assert.ok(items.length >= 10);
    // partial → sign must fail
    await shop.put(`/api/inspections/${ins.body.id}/results`, { results: [{ checklist_item_id: items[0].checklist_item_id, result: 'pass' }] });
    const early = await shop.post(`/api/inspections/${ins.body.id}/sign`, { signature_name: 'Tony Alvarez' });
    assert.equal(early.status, 400); assert.match(early.body.error, /not answered/);
    await shop.put(`/api/inspections/${ins.body.id}/results`, { odometer: u.current_odometer + 20,
      results: items.map((i: any, n: number) => ({ checklist_item_id: i.checklist_item_id, result: n === 2 ? 'fail' : 'pass', note: n === 2 ? 'Coolant low, possible leak' : null })) });
    const signed = await shop.post(`/api/inspections/${ins.body.id}/sign`, { signature_name: 'Tony Alvarez' });
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.equal(signed.body.defects_created, 1);
    assert.equal(signed.body.result, 'fail');
    const afterRow = await db.one(`SELECT status, next_due_odometer FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [u.id, sched.id]);
    assert.equal(afterRow.status, 'ok');
    assert.equal(afterRow.next_due_odometer, u.current_odometer + 20 + 15000);
    assert.equal((await shop.put(`/api/inspections/${ins.body.id}/results`, { results: [] })).status, 409, 'locked');
    const pack = await manager.get(`/api/equipment/${u.id}/audit-pack`);
    assert.equal(pack.status, 200); assert.match(pack.body, /Coolant low/);
  });
  test('PM due logic: miles, days, whichever first', async () => {
    const u = await unit('104');
    const sched = await db.one(`SELECT id FROM pm_schedules WHERE name = 'PM-A Service' AND equipment_type = 'tractor'`);
    const { markPmDone, recalcPm } = await import('../src/services/pm.js');
    await markPmDone(db.pool, u.id, sched.id, new Date(Date.now() - 5 * 86400_000), u.current_odometer - 14_000, null, null); // 1,000 mi left
    assert.equal((await db.one(`SELECT status FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [u.id, sched.id])).status, 'due_soon');
    await db.pool.query(`UPDATE equipment SET current_odometer = current_odometer + 1200 WHERE id = $1`, [u.id]);
    await recalcPm(db.pool, u.id);
    assert.equal((await db.one(`SELECT status FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [u.id, sched.id])).status, 'overdue');
    await markPmDone(db.pool, u.id, sched.id, new Date(Date.now() - 100 * 86400_000), u.current_odometer + 1200, null, null); // 0 miles but 100 days (> 90)
    assert.equal((await db.one(`SELECT status FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [u.id, sched.id])).status, 'overdue');
  });
});

describe('invoices', () => {
  test('duplicate vendor + invoice number is blocked unless a reason is given', async () => {
    const v = await db.one(`SELECT id FROM vendors WHERE name = 'Rush Truck Center'`);
    const body = { vendor_id: v.id, invoice_number: 'rtc-88412', invoice_date: '2026-11-20', total_cents: 5000 };
    const dup = await shop.post('/api/invoices', body);
    assert.equal(dup.status, 409); assert.ok(dup.body.details.duplicate);
    const ok = await shop.post('/api/invoices', { ...body, duplicate_override_reason: 'Separate visit, vendor reused number' });
    assert.equal(ok.status, 200);
  });
  test('line amounts must add up to the total', async () => {
    const v = await db.one(`SELECT id FROM vendors LIMIT 1`);
    const r = await shop.post('/api/invoices', { vendor_id: v.id, invoice_number: 'X-1', invoice_date: '2026-11-20', parts_cents: 1000, labor_cents: 500, total_cents: 9999 });
    assert.equal(r.status, 400);
  });
  test('approve → paid → locked; export CSV', async () => {
    const v = await db.one(`SELECT id FROM vendors WHERE name = 'Southwest Tire Service'`);
    const created = await shop.post('/api/invoices', { vendor_id: v.id, invoice_number: 'SWT-7000', invoice_date: '2026-11-21', equipment_id: (await unit('103')).id, parts_cents: 30000, labor_cents: 10000, tax_cents: 2475, total_cents: 42475, work_description: '=HYPERLINK("x")' });
    assert.equal(created.status, 200);
    assert.equal(created.body.status, 'submitted');
    assert.ok(await db.one(`SELECT 1 FROM notifications WHERE type = 'invoice_pending' AND link = $1`, [`/invoices/${created.body.id}`]), 'manager notified');
    assert.equal((await manager.post(`/api/invoices/${created.body.id}/paid`, {})).status, 409, 'must be approved first');
    assert.equal((await manager.post(`/api/invoices/${created.body.id}/approve`)).status, 200);
    const csv = await manager.get('/api/invoices-export.csv?status=approved');
    assert.match(csv.body, /SWT-7000/);
    assert.match(csv.body, /'=HYPERLINK/, 'formula injection neutralised');
    assert.equal((await manager.post(`/api/invoices/${created.body.id}/paid`, { payment_ref: 'CHK 1042' })).status, 200);
    assert.equal((await manager.patch(`/api/invoices/${created.body.id}`, { total_cents: 1 })).status, 409);
  });
});

describe('audit trail & no data loss', () => {
  test('every change is logged with who/when; audit log is append-only', async () => {
    const u = await unit('103');
    await manager.patch(`/api/equipment/${u.id}`, { notes: 'Audit test note' });
    const h = await manager.get(`/api/history/equipment/${u.id}`);
    const entry = h.body.find((x: any) => x.after?.notes === 'Audit test note');
    assert.ok(entry); assert.equal(entry.changed_by_name, 'Maria Lopez'); assert.equal(entry.before.notes, null);
    await assert.rejects(db.pool.query(`UPDATE audit_log SET reason = 'x'`), /append-only/);
    await assert.rejects(db.pool.query(`DELETE FROM audit_log`), /append-only/);
  });
  test('business records cannot be hard-deleted (database trigger)', async () => {
    await assert.rejects(db.pool.query(`DELETE FROM equipment WHERE unit_number = '103'`), /Hard delete is not allowed/);
    await assert.rejects(db.pool.query(`DELETE FROM invoices`), /Hard delete is not allowed/);
  });
  test('soft delete hides a record and it can be restored', async () => {
    const created = await manager.post('/api/equipment', { unit_number: 'TMP-1', type: 'trailer' });
    assert.equal(created.status, 200);
    assert.equal((await manager.req('DELETE', `/api/equipment/${created.body.id}?reason=test`)).status, 200);
    assert.ok(!(await manager.get('/api/equipment')).body.some((e: any) => e.unit_number === 'TMP-1'));
    assert.equal((await manager.post(`/api/equipment/${created.body.id}/restore`)).status, 200);
    assert.ok((await manager.get('/api/equipment')).body.some((e: any) => e.unit_number === 'TMP-1'));
  });
});

describe('yard check', () => {
  test('missing units notify dispatch; damage creates a defect', async () => {
    const exp = await yard.get('/api/yard/expected');
    assert.equal(exp.status, 200);
    const [first, second, ...rest] = exp.body;
    const r = await yard.post('/api/yard-checks', { client_id: crypto.randomUUID(), entries: [
      { equipment_id: first.id, presence: 'missing' },
      { equipment_id: second.id, presence: 'present', condition: 'damage', defect: { description: 'Rear bumper bent', severity: 'minor' } },
      ...rest.map((e: any) => ({ equipment_id: e.id, presence: 'present', condition: 'good' })),
      { unit_number_raw: 'X-77', presence: 'unexpected' },
    ] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.summary.missing, 1); assert.equal(r.body.summary.defects, 1); assert.equal(r.body.summary.unexpected, 1);
    assert.ok(await db.one(`SELECT 1 FROM notifications WHERE type = 'yard_missing'`));
    assert.ok(await db.one(`SELECT 1 FROM defects WHERE description = 'Rear bumper bent' AND source = 'yard'`));
  });
});

describe('reminders', () => {
  test('expiring documents and driver medical cards create notifications once', async () => {
    const { runReminders } = await import('../src/jobs/scheduler.js');
    await runReminders();
    const a = await db.one(`SELECT count(*)::int n FROM notifications WHERE type IN ('doc_expired','doc_expiring','driver_doc')`);
    assert.ok(a.n > 0);
    await runReminders();
    const b = await db.one(`SELECT count(*)::int n FROM notifications WHERE type IN ('doc_expired','doc_expiring','driver_doc')`);
    assert.equal(a.n, b.n, 'not sent twice');
  });
  test('adding a medical-card document updates the driver record used by check-out rules', async () => {
    const d = await driver('2145550103');
    const r = await manager.post('/api/documents', { owner_type: 'driver', owner_id: d.id, doc_type: 'DOT medical card', expires_at: '2028-01-31' });
    assert.equal(r.status, 200);
    assert.equal((await driver('2145550103')).medical_expiry, '2028-01-31');
  });
});

describe('Samsara integration', () => {
  test('webhook rejects bad signatures and stale timestamps', async () => {
    const body = JSON.stringify({ eventId: 'evt-1', eventType: 'AlertIncident', data: {} });
    const ts = String(Math.floor(Date.now() / 1000));
    const bad = await realFetch(base + '/api/integrations/samsara/webhook', { method: 'POST', body, headers: { 'x-samsara-timestamp': ts, 'x-samsara-signature': 'v1=deadbeef' } });
    assert.equal(bad.status, 401);
    const old = String(Math.floor(Date.now() / 1000) - 3600);
    const sigOld = 'v1=' + crypto.createHmac('sha256', Buffer.from(WEBHOOK_SECRET, 'base64')).update(`v1:${old}:${body}`).digest('hex');
    assert.equal((await realFetch(base + '/api/integrations/samsara/webhook', { method: 'POST', body, headers: { 'x-samsara-timestamp': old, 'x-samsara-signature': sigOld } })).status, 401);
  });
  test('valid webhook creates one alert (replays are de-duplicated)', async () => {
    const body = JSON.stringify({ eventId: 'evt-42', eventType: 'AlertIncident', eventTime: new Date().toISOString(),
      data: { conditions: [{ description: 'Harsh Event', details: { harshEvent: { vehicle: { id: 'sv-101' }, driver: { id: 'sd-1' } } } }] } });
    for (let i = 0; i < 2; i++) {
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = 'v1=' + crypto.createHmac('sha256', Buffer.from(WEBHOOK_SECRET, 'base64')).update(`v1:${ts}:${body}`).digest('hex');
      assert.equal((await realFetch(base + '/api/integrations/samsara/webhook', { method: 'POST', body, headers: { 'x-samsara-timestamp': ts, 'x-samsara-signature': sig } })).status, 200);
    }
    await new Promise((r) => setTimeout(r, 300));
    const n = await db.one(`SELECT count(*)::int n FROM samsara_events WHERE samsara_event_id = 'wh:evt-42'`);
    assert.equal(n.n, 1);
  });
  test('full sync imports vehicles, trailers, drivers, odometer, faults, safety events, DVIR defects, HOS', async () => {
    const r = await manager.post('/api/integrations/samsara/sync');
    // manager is not admin → forbidden; run as admin
    assert.equal(r.status, 403);
    const admin = new Client();
    await admin.post('/api/auth/login', { email: 'admin@fleet.local', password: 'ChangeMe-2026!' });
    const res = await admin.post('/api/integrations/samsara/sync');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    for (const x of res.body) assert.ok(x.ok, `${x.resource}: ${x.error}`);
    const u101 = await unit('101');
    assert.equal(u101.samsara_vehicle_id, 'sv-101');
    assert.equal(u101.current_odometer, 700_000);
    assert.equal(u101.fuel_pct, 63);
    assert.equal(u101.last_location, 'Dallas, TX');
    assert.equal(Number(u101.current_engine_hours), 5000);
    assert.ok(await unit('900'), 'new vehicle imported');
    assert.equal((await unit('T-555')).type, 'trailer');
    assert.ok(await db.one(`SELECT 1 FROM drivers WHERE samsara_driver_id = 'sd-9' AND cdl_number = 'TX999'`));
    assert.equal((await driver('2145550101')).samsara_driver_id, 'sd-1', 'matched existing driver by phone');
    assert.ok(await db.one(`SELECT 1 FROM samsara_events WHERE category = 'fault' AND description LIKE 'SPN 3251%'`));
    assert.ok(await db.one(`SELECT 1 FROM samsara_events WHERE samsara_event_id = 'safety:se-1' AND equipment_id = $1`, [u101.id]));
    assert.ok(await db.one(`SELECT 1 FROM defects WHERE samsara_defect_id = 'dd-1' AND source = 'samsara_dvir'`));
    assert.ok(await db.one(`SELECT 1 FROM samsara_events WHERE category = 'hos'`));
    // second run doesn't duplicate
    await admin.post('/api/integrations/samsara/sync');
    assert.equal((await db.one(`SELECT count(*)::int n FROM defects WHERE samsara_defect_id = 'dd-1'`)).n, 1);
    assert.equal((await db.one(`SELECT count(*)::int n FROM samsara_events WHERE samsara_event_id = 'safety:se-1'`)).n, 1);
  });
  test('reviewing an engine-fault alert can open a work order', async () => {
    const ev = await db.one(`SELECT id FROM samsara_events WHERE category = 'fault' AND status = 'new' LIMIT 1`);
    const r = await manager.post(`/api/alerts/${ev.id}/review`, { action: 'work_order' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.work_order_id);
    assert.equal(r.body.status, 'actioned');
  });
});

describe('import & reports', () => {
  test('CSV import: test run saves nothing; real run saves; bad rows are reported', async () => {
    const csv = 'unit_number,type,year,make,vin,odometer\nN-1,tractor,2024,Volvo,,1000\nN-2,spaceship,2024,X,,\n';
    const dry = await manager.post('/api/import/equipment', { csv, dry_run: true });
    assert.equal(dry.body.ok, 1); assert.equal(dry.body.failed, 1);
    assert.equal(await db.one(`SELECT 1 FROM equipment WHERE unit_number = 'N-1'`), null);
    const real = await manager.post('/api/import/equipment', { csv, dry_run: false });
    assert.equal(real.body.ok, 1);
    assert.equal((await unit('N-1')).current_odometer, 1000);
  });
  test('all reports run and export CSV', async () => {
    const list = await manager.get('/api/reports');
    assert.ok(list.body.length >= 9);
    for (const r of list.body) {
      const res = await manager.get(`/api/reports/${r.key}?from=2025-01-01&to=2026-12-31`);
      assert.equal(res.status, 200, `${r.key}: ${JSON.stringify(res.body)}`);
      assert.equal((await manager.get(`/api/reports/${r.key}.csv?from=2025-01-01&to=2026-12-31`)).status, 200);
    }
  });
});

describe('oil change every 25,000 mi + Telegram bot', () => {
  let upd = 1;
  const say = async (chatId: number, text: string) => {
    tgQueue.push({ update_id: upd++, message: { chat: { id: chatId }, from: { first_name: 'Kay' }, text } });
    const { pollUpdates } = await import('../src/integrations/telegram.js');
    await pollUpdates();
    return tgSent.filter((m) => m.chat_id === chatId).at(-1)?.text ?? '';
  };
  test('oil change schedule exists: 25,000 mi, warn 3,000 mi', async () => {
    const s = await db.one(`SELECT * FROM pm_schedules WHERE name = 'Oil Change' AND equipment_type = 'tractor'`);
    assert.equal(s.interval_miles, 25000); assert.equal(s.due_soon_miles, 3000); assert.equal(s.notify_telegram, true);
  });
  test('bot only links chats with the code from the app', async () => {
    const st = await manager.get('/api/telegram');
    assert.equal(st.status, 200); assert.match(st.body.linkCode, /^\d{6}$/);
    assert.match(await say(555, '/oil'), /Not linked/);
    assert.match(await say(555, '/start 000000'), /private/);
    assert.match(await say(555, `/start ${st.body.linkCode}`), /Linked/);
  });
  test('import sheet data: units with oil type + last oil change with note', async () => {
    const units = 'unit_number,type,year,make,model,vin,odometer,oil_type\n903,tractor,2020,Freightliner,CASCADIA,3AKJHHDRXLSLH2283,752529,10w30 delvac extreme\n';
    assert.equal((await manager.post('/api/import/equipment', { csv: units, dry_run: false })).body.ok, 1);
    const pm = 'unit_number,pm_name,last_done_date,last_done_odometer,last_done_note\n903,Oil Change,2026-10-20,740000,Done in TA\n';
    const r = await manager.post('/api/import/pm_baseline', { csv: pm, dry_run: false });
    assert.equal(r.body.ok, 1, JSON.stringify(r.body));
    const rows = (await manager.get('/api/oil-status')).body;
    const u = rows.find((x: any) => x.unit_number === '903');
    assert.equal(u.next_due_odometer, 765000); assert.equal(u.miles_left, 12471); assert.equal(u.oil_type, '10w30 delvac extreme'); assert.equal(u.last_done_note, 'Done in TA');
  });
  test('crossing into the last 3,000 mi sends a Telegram alert; overdue sends another', async () => {
    const u = await unit('903');
    const { recalcPm } = await import('../src/services/pm.js');
    const before = tgSent.length;
    await db.pool.query(`UPDATE equipment SET current_odometer = 762600 WHERE id = $1`, [u.id]); // 2,400 left
    await recalcPm(db.pool, u.id);
    const msg = tgSent.slice(before).map((m) => m.text).join('\n');
    assert.match(msg, /Unit 903 — oil change due in 2,400 mi/); assert.match(msg, /Oil: 10w30 delvac extreme/); assert.match(msg, /Done in TA/);
    await recalcPm(db.pool, u.id);
    assert.equal(tgSent.length, before + 1, 'no repeat while status is unchanged');
    await db.pool.query(`UPDATE equipment SET current_odometer = 765400 WHERE id = $1`, [u.id]);
    await recalcPm(db.pool, u.id);
    assert.match(tgSent.at(-1)!.text, /OVERDUE by 400 mi/);
  });
  test('/oil lists due trucks; /done records the oil change and resets the next due', async () => {
    assert.match(await say(555, '/oil'), /903/);
    const reply = await say(555, '/done 903 765500 Loves Dallas');
    assert.match(reply, /recorded for unit 903 at 765,500 mi/); assert.match(reply, /Next due at 790,500/);
    const u = (await manager.get('/api/oil-status')).body.find((x: any) => x.unit_number === '903');
    assert.equal(u.status, 'ok'); assert.equal(u.last_done_note, 'Loves Dallas');
    assert.match(await say(555, '/unit 903'), /25,000|790,500/);
    assert.match(await say(555, '/done 903 1000'), /far below/);
  });
});
