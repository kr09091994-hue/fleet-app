import { Db, pool, q } from '../lib/db.js';

export const DEFAULT_SETTINGS = {
  driver_login_enabled: false,        // drivers don't sign in; office/yard staff record check-in/out for them
  odometer_jump_miles: 2000,          // flag a reading this far above the previous one
  out_too_long_hours: 96,             // flag a unit checked out longer than this
  block_checkout_expired_driver_docs: true, // expired CDL / medical card blocks check-out
  invoice_auto_approve_under_cents: 0, // 0 = every invoice needs manager approval
  pm_due_soon_default_miles: 1500,
  pm_due_soon_default_days: 14,
  yard_check_required_daily: true,
  yard_check_due_hour: 10,            // local hour by which the daily yard check should be done
  defect_major_sla_hours: 24,
  defect_minor_sla_days: 30,
  pretrip_items: ['Brakes & air lines', 'Tires & wheels', 'Lights & reflectors', 'Mirrors & windshield', 'Horn & wipers', 'Fluid leaks', 'Coupling / fifth wheel', 'Emergency equipment'],
  samsara_add_new_units: true,        // false = only update trucks already in the app (match by Samsara ID / VIN / unit #)
  samsara_import_types: ['safety', 'fault', 'hos', 'dvir', 'geofence'],
  daily_digest_hour: 6,
};
export type Settings = typeof DEFAULT_SETTINGS;

export async function getSettings(db: Db = pool): Promise<Settings> {
  const rows = await q<{ key: string; value: any }>(`SELECT key, value FROM settings`, [], db);
  const s: any = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in s) s[r.key] = r.value;
  return s;
}
