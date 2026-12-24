// Device watch: Samsara gateways and Motive ELDs report every few minutes (also when the truck is parked).
// When a truck's device goes silent we treat it as unplugged / disconnected: an alert in the app + a message to the Telegram group.
// When it reports again we say it is back online.
import { config } from '../lib/config.js';
import { one, q } from '../lib/db.js';
import { notifyRoles } from '../lib/notify.js';

const MOVING_MIN = 60;   // last seen driving → silent this long = disconnected
const PARKED_MIN = 240;  // last seen parked   → silent this long = disconnected (parked devices still check in, just less often)
const FRESH_MIN = 20;    // reporting again within this window = back online
const esc = (t: any) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const when = (t: any) => new Date(t).toLocaleString('en-US', { timeZone: config.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dur = (ms: number) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.round(m / 1440)} days`; };

async function tg(text: string) {
  try { const t = await import('../integrations/telegram.js'); await t.sendAlert(text); } // alerts group, not the PM service group
  catch (e) { console.error('[device watch] telegram', (e as Error).message); }
}

/** Is this provider's data feed itself healthy? (If the sync is failing, every truck would look offline — don't alarm then.) */
async function feedsOk() {
  const rows = await q(`SELECT resource, last_success_at > now() - interval '15 minutes' AS ok FROM samsara_sync_state WHERE resource LIKE 'stats_status%' OR resource = 'motive_locations'`);
  const sam = rows.filter((r: any) => r.resource.startsWith('stats_status'));
  return { samsara: sam.length > 0 && sam.every((r: any) => r.ok), motive: rows.some((r: any) => r.resource === 'motive_locations' && r.ok) };
}

export async function runDeviceWatch() {
  const ok = await feedsOk();
  const units = await q(`SELECT e.id, e.unit_number, e.status, e.location_updated_at, e.last_speed_mph, e.last_location, e.last_lat, e.last_lng,
      e.device_offline_since, e.device_offline_event_id, e.samsara_gateway_serial, e.motive_eld_serial,
      CASE WHEN e.eld_provider ILIKE 'motive%' OR e.samsara_vehicle_id IS NULL THEN 'Motive' ELSE 'Samsara' END AS provider,
      (SELECT d.name FROM check_events c JOIN drivers d ON d.id = c.driver_id WHERE c.equipment_id = e.id AND c.deleted_at IS NULL ORDER BY c.occurred_at DESC LIMIT 1) AS last_driver,
      (SELECT c.type FROM check_events c WHERE c.equipment_id = e.id AND c.deleted_at IS NULL ORDER BY c.occurred_at DESC LIMIT 1) AS last_check
    FROM equipment e WHERE e.deleted_at IS NULL AND e.type IN ('tractor','straight_truck') AND e.status NOT IN ('sold','inactive')
      AND (e.samsara_vehicle_id IS NOT NULL OR e.motive_vehicle_id IS NOT NULL) AND e.location_updated_at IS NOT NULL`);
  const firstRun = !(await one(`SELECT 1 FROM job_runs WHERE name = 'device_watch_seen'`));
  const now = Date.now();
  const newlyOff: any[] = [];

  for (const u of units) {
    if (!(u.provider === 'Samsara' ? ok.samsara : ok.motive)) continue;
    try { await checkUnit(u); } catch (e) { console.error(`[device watch] unit ${u.unit_number}:`, (e as Error).message); }
  }
  async function checkUnit(u: any) {
    const silentMin = (now - Date.parse(u.location_updated_at)) / 60000;
    const moving = Number(u.last_speed_mph) > 5;
    if (!u.device_offline_since) {
      if (silentMin < (moving ? MOVING_MIN : PARKED_MIN)) return;
      // Long-dead devices (silent over 7 days) are recorded quietly: they are not a new disconnect.
      const quiet = silentMin > 7 * 1440;
      const serial = u.provider === 'Samsara' ? u.samsara_gateway_serial : u.motive_eld_serial;
      const driver = u.last_check === 'out' ? u.last_driver : null;
      let eventId: string | null = null;
      if (!quiet) {
        const desc = `${u.provider} ${u.provider === 'Samsara' ? 'gateway' : 'ELD'}${serial ? ' ' + serial : ''} stopped reporting at ${when(u.location_updated_at)}${moving ? ' while driving' : ''}. Check if it was unplugged.`;
        const ev = await one(`INSERT INTO samsara_events (samsara_event_id, event_type, category, severity, equipment_id, driver_id, occurred_at, lat, lng, address, description, raw)
            VALUES ($1, $2, 'device', 'high', $3, (SELECT c.driver_id FROM check_events c WHERE c.equipment_id = $3 AND c.deleted_at IS NULL AND c.type = 'out' AND $8::text = 'out' ORDER BY c.occurred_at DESC LIMIT 1),
              $4, $5, $6, $7, $10, $9) ON CONFLICT (samsara_event_id) DO NOTHING RETURNING id`,
          [`device:off:${u.id}:${Date.parse(u.location_updated_at)}`, `${u.provider} device disconnected`, u.id, u.location_updated_at, u.last_lat, u.last_lng, u.last_location,
           u.last_check ?? null, JSON.stringify({ provider: u.provider, serial, moving, silent_min: Math.round(silentMin) }), desc]);
        eventId = ev?.id ?? null;
        if (eventId) await notifyRoles(['dispatcher', 'manager'], { type: 'alert_high', title: `🔌 Unit ${u.unit_number}: ${u.provider} device disconnected`,
          body: `No data since ${when(u.location_updated_at)}.`, link: `/alerts?id=${eventId}`, dedupeKey: `device:${eventId}` });
      }
      await q(`UPDATE equipment SET device_offline_since = $2, device_offline_event_id = $3 WHERE id = $1`, [u.id, u.location_updated_at, eventId]);
      if (!quiet) newlyOff.push({ ...u, serial, driver, moving, eventId, silentMin });
    } else if (silentMin < FRESH_MIN && Date.parse(u.location_updated_at) > Date.parse(u.device_offline_since)) {
      // Back online.
      const off = Date.parse(u.location_updated_at) - Date.parse(u.device_offline_since);
      await q(`UPDATE equipment SET device_offline_since = NULL, device_offline_event_id = NULL WHERE id = $1`, [u.id]);
      if (u.device_offline_event_id) {
        await q(`UPDATE samsara_events SET description = description || $2 WHERE id = $1`, [u.device_offline_event_id, ` Back online ${when(u.location_updated_at)} (offline ${dur(off)}).`]);
        await tg(`✅ <b>DEVICE BACK ONLINE</b> — Unit ${esc(u.unit_number)}\n📡 ${u.provider} is reporting again (${when(u.location_updated_at)})\n⏳ Was offline ${dur(off)}`
          + (u.last_location ? `\n📍 ${esc(u.last_location)}` : ''));
      }
    }
  }

  if (firstRun) {
    await q(`INSERT INTO job_runs (name, last_finished_at) VALUES ('device_watch_seen', now()) ON CONFLICT (name) DO UPDATE SET last_finished_at = now()`);
    if (newlyOff.length) await tg(`🔌 <b>DEVICE WATCH IS ON</b>\nThese trucks' ELD devices are not reporting right now:\n`
      + newlyOff.map((u) => `• Unit ${esc(u.unit_number)} — ${u.provider}, silent ${dur(u.silentMin * 60000)}${u.last_location ? ` (${esc(u.last_location)})` : ''}`).join('\n')
      + `\n\nFrom now on you get a message the moment any Samsara or Motive device disconnects.`);
    return;
  }
  // Many at once usually means a network/provider problem: one combined message instead of a flood.
  if (newlyOff.length > 6) {
    await tg(`🔌 <b>${newlyOff.length} DEVICES STOPPED REPORTING</b>\n` + newlyOff.map((u) => `• Unit ${esc(u.unit_number)} — ${u.provider}, since ${when(u.location_updated_at)}`).join('\n')
      + `\n(Many at once can also be a ${[...new Set(newlyOff.map((u) => u.provider))].join('/')} outage.)`);
    return;
  }
  for (const u of newlyOff) {
    await tg(`🔌 <b>DEVICE DISCONNECTED</b> — Unit ${esc(u.unit_number)}\n`
      + `📡 ${u.provider} ${u.provider === 'Samsara' ? 'gateway' : 'ELD'}${u.serial ? ` <code>${esc(u.serial)}</code>` : ''} stopped reporting${u.moving ? ' <b>while driving</b>' : ''}\n`
      + `🕒 Last data: ${when(u.location_updated_at)} (${dur(u.silentMin * 60000)} ago)\n`
      + (u.driver ? `👤 Driver: ${esc(u.driver)}\n` : '')
      + (u.last_lat ? `📍 <a href="https://maps.google.com/?q=${u.last_lat},${u.last_lng}">${esc(u.last_location || 'Open on map')}</a>\n` : u.last_location ? `📍 ${esc(u.last_location)}\n` : '')
      + `⚠️ Check if the device was unplugged.\n`
      + (u.eventId ? `\n<a href="${(await import('../integrations/telegram.js')).publicBase()}/alerts?id=${u.eventId}">Open in Fleet App</a>` : ''));
  }
}
