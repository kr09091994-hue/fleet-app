// Where the yard is, worked out from where trucks are checked in (median GPS of the last 180 days of check-ins).
// Used so a truck that was never checked out in the app, but whose GPS shows it far away, is not called "In yard".
import { one } from '../lib/db.js';

let cache: { at: number; lat: number; lng: number } | null = null;
export async function yardCenter() {
  if (cache && Date.now() - cache.at < 3600_000) return cache;
  const r = await one(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY lat) AS lat, percentile_cont(0.5) WITHIN GROUP (ORDER BY lng) AS lng, count(*)::int AS n
    FROM check_events WHERE lat IS NOT NULL AND lng IS NOT NULL AND deleted_at IS NULL AND occurred_at > now() - interval '180 days'`).catch(() => null);
  cache = r?.n >= 5 ? { at: Date.now(), lat: Number(r.lat), lng: Number(r.lng) } : { at: Date.now(), lat: 41.735, lng: -88.35 };
  return cache;
}
const miles = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
/** Miles from the yard when the GPS is fresh (last 6 hours), else null. */
export function milesFromYard(yard: { lat: number; lng: number }, x: { last_lat?: any; last_lng?: any; location_updated_at?: any }) {
  if (x.last_lat == null || x.last_lng == null || !x.location_updated_at) return null;
  if (Date.now() - Date.parse(x.location_updated_at) > 6 * 3600_000) return null;
  return Math.round(miles(yard, { lat: Number(x.last_lat), lng: Number(x.last_lng) }) * 10) / 10;
}
/** Miles from the yard by the last GPS point, however old it is (a parked truck sends no new points). */
export function lastMilesFromYard(yard: { lat: number; lng: number }, x: { last_lat?: any; last_lng?: any }) {
  if (x.last_lat == null || x.last_lng == null) return null;
  return Math.round(miles(yard, { lat: Number(x.last_lat), lng: Number(x.last_lng) }) * 10) / 10;
}
/** Board status: GPS more than 3 miles from the yard and not checked out = on the road (not "In yard"). */
export function boardStatus(x: any, yard: { lat: number; lng: number }) {
  if (x.status === 'oos') return 'oos';
  if (x.status === 'in_shop') return 'in_shop';
  if (x.status === 'parked') return 'parked';
  if (x.out_at) return 'out';
  const m = ['trailer', 'reefer'].includes(x.type) ? null : milesFromYard(yard, x);
  return m != null && m > 3 ? 'on_road' : 'in_yard';
}
