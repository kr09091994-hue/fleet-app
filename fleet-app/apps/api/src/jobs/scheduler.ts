// Background jobs. Each job takes a Postgres advisory lock so only one server instance runs it at a time.
import { config } from '../lib/config.js';
import { one, pool, q } from '../lib/db.js';
import { notifyRoles, sendEmail, usersWithRoles } from '../lib/notify.js';
import { demoTick, runFullSync, samsaraEnabled } from '../integrations/samsara.js';
import { motiveEnabled, runMotiveSync } from '../integrations/motive.js';
import { recalcPm } from '../services/pm.js';
import { alertsBotEnabled, checkinBotEnabled, dailyOilSummary, pollAlertsUpdates, pollShopUpdates, shopBotEnabled, oilMileageUpdates, pollCheckinUpdates, pollUpdates, telegramEnabled } from '../integrations/telegram.js';
import { getSettings } from '../services/settings.js';
import { collectFuelWeeks } from '../services/fuel.js';

const LOCK_IDS: Record<string, number> = { pm: 9101, reminders: 9102, samsara_fast: 9103, samsara_full: 9104, digest: 9105, demo: 9106, telegram_poll: 9107, telegram_checkin_poll: 9111, telegram_daily: 9108, motive_fast: 9109, motive_full: 9110, fuel_weekly: 9112, device_watch: 9113, telegram_alerts_poll: 9114, telegram_alerts_send: 9115, meshy_models: 9116, telegram_shop_poll: 9117, telegram_docs_poll: 9118 };

async function withLock(name: string, fn: () => Promise<void>) {
  const client = await pool.connect();
  try {
    const got = (await client.query(`SELECT pg_try_advisory_lock($1) AS ok`, [LOCK_IDS[name]])).rows[0].ok;
    if (!got) return;
    try {
      await q(`INSERT INTO job_runs (name, last_started_at) VALUES ($1, now()) ON CONFLICT (name) DO UPDATE SET last_started_at = now()`, [name]);
      await fn();
      await q(`UPDATE job_runs SET last_finished_at = now(), last_error = NULL WHERE name = $1`, [name]);
    } catch (e) {
      console.error(`[job:${name}]`, e);
      await q(`UPDATE job_runs SET last_error = $2 WHERE name = $1`, [name, String((e as Error).message).slice(0, 1000)]).catch(() => {});
    } finally {
      await client.query(`SELECT pg_advisory_unlock($1)`, [LOCK_IDS[name]]);
    }
  } finally { client.release(); }
}

const localNow = () => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: config.timezone, hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  return { hour: Number(get('hour')), date: `${get('year')}-${get('month')}-${get('day')}` };
};

/** Telegram message for a driver's DOT medical card: once per stage (60 / 30 / 14 / 7 days, expired), then weekly while expired. */
async function medicalTelegram(d: any, days: number, date: any, bucket: string) {
  const day = new Date(date).toISOString().slice(0, 10);
  const week = bucket === 'expired' ? ':' + Math.floor(Date.now() / (7 * 864e5)) : '';
  const got = await q(`INSERT INTO reminder_log (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key`, [`med:${d.id}:${day}:${bucket}${week}`]);
  if (!got.length) return;
  const name = String(d.name).replace(/[<>&]/g, '');
  const text = days < 0
    ? `🔴 <b>Medical card EXPIRED</b>\n${name} — expired ${day} (${-days} day${days === -1 ? '' : 's'} ago).\nThe driver cannot be checked out until the card is renewed.`
    : `🩺 <b>Medical card expires in ${days} day${days === 1 ? '' : 's'}</b>\n${name} — expires ${day}.\nPlease get the new card and update it in the Fleet App (Medical cards).`;
  try { const tg = await import('../integrations/telegram.js'); await tg.broadcast(text); } catch (e: any) { console.error('[medical telegram]', e.message); }
}

/** Document expirations, driver CDL/medical, units out too long, missed yard check. */
export async function runReminders() {
  const s = await getSettings();
  const docs = await q(`SELECT doc.*, doc.expires_at - current_date AS days_left,
      CASE doc.owner_type WHEN 'equipment' THEN 'Unit ' || e.unit_number WHEN 'driver' THEN d.name ELSE 'Company' END AS owner_name
    FROM documents doc LEFT JOIN equipment e ON doc.owner_type = 'equipment' AND e.id = doc.owner_id LEFT JOIN drivers d ON doc.owner_type = 'driver' AND d.id = doc.owner_id
    WHERE doc.deleted_at IS NULL AND doc.expires_at IS NOT NULL
      AND NOT (doc.owner_type = 'driver' AND doc.doc_type ILIKE '%medical%') -- medical cards have their own reminders below
      AND doc.expires_at <= current_date + (SELECT COALESCE(max(x), 60) FROM unnest(doc.reminder_days) x)`);
  for (const d of docs) {
    const threshold = d.days_left < 0 ? -1 : [...d.reminder_days].sort((a: number, b: number) => a - b).find((x: number) => d.days_left <= x);
    if (threshold === undefined || d.last_reminder_sent_for === threshold) continue;
    const expired = d.days_left < 0;
    await notifyRoles(['manager'], {
      type: expired ? 'doc_expired' : 'doc_expiring', title: expired ? `🔴 EXPIRED: ${d.doc_type} — ${d.owner_name}` : `${d.doc_type} expires in ${d.days_left} days — ${d.owner_name}`,
      body: `${d.doc_type}${d.number ? ' #' + d.number : ''} for ${d.owner_name} ${expired ? 'expired on' : 'expires on'} ${d.expires_at}.`, link: '/documents',
      dedupeKey: `doc:${d.id}:${threshold}:${d.expires_at}`, email: true,
    });
    await q(`UPDATE documents SET last_reminder_sent_for = $2 WHERE id = $1`, [d.id, threshold]);
  }
  const drivers = await q(`SELECT id, name, cdl_expiry, medical_expiry, cdl_expiry - current_date AS cdl_days, medical_expiry - current_date AS med_days FROM drivers
    WHERE deleted_at IS NULL AND status = 'active' AND (cdl_expiry <= current_date + 30 OR medical_expiry <= current_date + 60)`);
  for (const d of drivers) {
    for (const [label, days, date] of [['CDL', d.cdl_days, d.cdl_expiry], ['DOT medical card', d.med_days, d.medical_expiry]] as const) {
      const isMed = label !== 'CDL';
      if (days === null || days > (isMed ? 60 : 30)) continue;
      const bucket = days < 0 ? 'expired' : days <= 7 ? '7' : isMed && days <= 14 ? '14' : days <= 30 ? '30' : '60';
      if (isMed) await medicalTelegram(d, days, date, bucket);
      await notifyRoles(['manager', 'dispatcher'], { type: 'driver_doc', title: days < 0 ? `🔴 ${d.name}: ${label} EXPIRED` : `${d.name}: ${label} expires in ${days} days`,
        body: `${label} ${days < 0 ? 'expired' : 'expires'} ${new Date(date).toISOString().slice(0, 10)}.${s.block_checkout_expired_driver_docs && days < 0 ? ' The driver cannot check out a unit until it is renewed.' : ''}`,
        link: isMed ? '/medical-cards' : `/drivers/${d.id}`, dedupeKey: `driverdoc:${d.id}:${label}:${bucket}:${date}`, email: days < 0 || days <= 7 });
    }
  }
  const long = await q(`SELECT t.*, e.unit_number, d.name AS driver_name, round(EXTRACT(EPOCH FROM (now() - t.out_at))/3600) AS hours FROM open_trips t JOIN equipment e ON e.id = t.equipment_id JOIN drivers d ON d.id = t.driver_id
    WHERE t.out_at < now() - ($1 || ' hours')::interval`, [String(s.out_too_long_hours)]);
  for (const t of long) {
    await notifyRoles(['dispatcher'], { type: 'out_too_long', title: `Unit ${t.unit_number} out ${t.hours}h`, body: `${t.driver_name} has had unit ${t.unit_number} checked out for ${t.hours} hours. Was it checked in?`, link: '/board', dedupeKey: `long:${t.check_out_id}` });
  }
  // Trucks past their expected ready date at the shop: remind once per ready date (in the app + Telegram).
  const late = await q(`SELECT dp.id, dp.expected_ready, e.unit_number, COALESCE(dp.shop_name, v.name, 'the shop') AS where_name
    FROM downtime_periods dp JOIN equipment e ON e.id = dp.equipment_id LEFT JOIN vendors v ON v.id = dp.vendor_id
    WHERE dp.ended_at IS NULL AND dp.expected_ready < current_date AND (dp.eta_reminded_for IS NULL OR dp.eta_reminded_for <> dp.expected_ready)`);
  for (const v of late) {
    const ready = new Date(v.expected_ready).toISOString().slice(0, 10);
    await notifyRoles(['manager'], { type: 'shop_eta_passed', title: `Unit ${v.unit_number} not back from ${v.where_name}`, body: `It was expected ready on ${ready}. Call the shop and update the ready date.`, link: '/shop', dedupeKey: `shop_eta:${v.id}:${ready}` });
    try {
      const tg = await import('../integrations/telegram.js');
      await tg.broadcast(`🔧 <b>Unit ${String(v.unit_number).replace(/[<>&]/g, '')}</b> was expected ready on ${ready} at ${String(v.where_name).replace(/[<>&]/g, '')}, still in the shop. Please call the shop.`);
    } catch (e) { console.error('[shop eta]', (e as Error).message); }
    await q(`UPDATE downtime_periods SET eta_reminded_for = expected_ready WHERE id = $1`, [v.id]);
  }
  const ln = localNow();
  if (s.yard_check_required_daily && ln.hour >= s.yard_check_due_hour) {
    const done = await one(`SELECT 1 FROM yard_checks WHERE deleted_at IS NULL AND (submitted_at AT TIME ZONE $1)::date = $2::date`, [config.timezone, ln.date]);
    if (!done) await notifyRoles(['yard', 'dispatcher'], { type: 'yard_missed', title: 'Yard check not done today', body: `Today's yard check hasn't been submitted (due by ${s.yard_check_due_hour}:00).`, link: '/yard/new', dedupeKey: `yard_missed:${ln.date}` });
  }
}

/** Morning email to managers: what's overdue, open and expiring. */
export async function runDigest(force = false) {
  const s = await getSettings();
  const ln = localNow();
  if (!force && ln.hour !== s.daily_digest_hour) return;
  const already = await one(`SELECT 1 FROM job_runs WHERE name = 'digest_sent' AND (last_finished_at AT TIME ZONE $1)::date = $2::date`, [config.timezone, ln.date]);
  if (already && !force) return;
  const c = await one(`SELECT
    (SELECT count(*)::int FROM equipment WHERE status = 'oos' AND deleted_at IS NULL) AS oos,
    (SELECT count(*)::int FROM defects WHERE status IN ('open','assigned','in_repair') AND severity = 'critical' AND deleted_at IS NULL) AS crit,
    (SELECT count(*)::int FROM defects WHERE status IN ('open','assigned','in_repair') AND deleted_at IS NULL) AS defects,
    (SELECT count(DISTINCT equipment_id)::int FROM equipment_pm_status WHERE status = 'overdue') AS pm_overdue,
    (SELECT count(DISTINCT equipment_id)::int FROM equipment_pm_status WHERE status = 'due_soon') AS pm_soon,
    (SELECT count(*)::int FROM invoices WHERE status = 'submitted' AND deleted_at IS NULL) AS invoices,
    (SELECT count(*)::int FROM samsara_events WHERE status = 'new') AS alerts,
    (SELECT count(*)::int FROM documents WHERE deleted_at IS NULL AND expires_at <= current_date + 30) AS docs`);
  const managers = await q(`SELECT email, notification_prefs FROM users WHERE id = ANY($1::uuid[]) AND email IS NOT NULL`, [await usersWithRoles(['manager', 'admin'])]);
  const li = (n: number, t: string, red = false) => `<li style="${red && n ? 'color:#b91c1c;font-weight:600' : ''}">${n} ${t}</li>`;
  const html = `<h2>${config.companyName} Fleet — ${ln.date}</h2><ul>${li(c.oos, 'units out of service', true)}${li(c.crit, 'critical defects open', true)}${li(c.defects, 'defects open in total')}
    ${li(c.pm_overdue, 'units with PM overdue', true)}${li(c.pm_soon, 'units with PM due soon')}${li(c.invoices, 'invoices waiting for approval')}${li(c.alerts, 'Samsara alerts not reviewed')}${li(c.docs, 'documents expiring within 30 days')}</ul>
    <p><a href="${config.appUrl}">Open Fleet App</a></p>`;
  for (const m of managers) if (m.notification_prefs?.email !== false) await sendEmail(m.email, `Fleet daily summary — ${ln.date}`, html).catch((e) => console.error('[digest]', e.message));
  await q(`INSERT INTO job_runs (name, last_finished_at) VALUES ('digest_sent', now()) ON CONFLICT (name) DO UPDATE SET last_finished_at = now()`);
}

export function startScheduler() {
  if (!config.jobsEnabled) return;
  const every = (ms: number, name: string, fn: () => Promise<void>, initialDelay = 5_000) => {
    setTimeout(() => { withLock(name, fn); setInterval(() => withLock(name, fn), ms).unref(); }, initialDelay).unref();
  };
  every(10 * 60_000, 'pm', async () => { await recalcPm(); if (telegramEnabled()) await oilMileageUpdates(); });
  every(10 * 60_000, 'reminders', runReminders, 15_000);
  every(15 * 60_000, 'digest', () => runDigest(false), 30_000);
  if (samsaraEnabled()) {
    every(config.samsara.pollSeconds * 1000, 'samsara_fast', async () => { await runFullSync('fast'); }, 10_000);
    every(6 * 3600_000, 'samsara_full', async () => { await runFullSync('all'); }, 20_000);
    // Fuel: keep this week and every past week (back to 26 weeks) collected from Samsara; closed weeks are fetched once.
    every(3 * 3600_000, 'fuel_weekly', async () => { await collectFuelWeeks(26); }, 60_000);
  } else if (config.samsara.demoMode) {
    every(60_000, 'demo', demoTick, 10_000);
  }
  if (checkinBotEnabled()) every(15_000, 'telegram_checkin_poll', pollCheckinUpdates, 9_000);
  if (alertsBotEnabled()) every(15_000, 'telegram_alerts_poll', pollAlertsUpdates, 11_000);
  if (shopBotEnabled()) every(15_000, 'telegram_shop_poll', pollShopUpdates, 13_000);
  if (config.telegram.docsToken) every(15_000, 'telegram_docs_poll', async () => { const { pollDocsUpdates } = await import('../services/docsBot.js'); await pollDocsUpdates(); }, 14_000);
  if (alertsBotEnabled() || telegramEnabled()) every(60_000, 'telegram_alerts_send', async () => { const { sendPendingAlerts } = await import('../services/alertsTelegram.js'); await sendPendingAlerts(); }, 45_000);
  if (telegramEnabled()) {
    every(15_000, 'telegram_poll', pollUpdates, 8_000);
    every(15 * 60_000, 'telegram_daily', async () => {
      const s = await getSettings(); const ln = localNow();
      if (ln.hour !== s.daily_digest_hour) return;
      const done = await one(`SELECT 1 FROM job_runs WHERE name = 'telegram_daily_sent' AND (last_finished_at AT TIME ZONE $1)::date = $2::date`, [config.timezone, ln.date]);
      if (done) return;
      await dailyOilSummary();
      await q(`INSERT INTO job_runs (name, last_finished_at) VALUES ('telegram_daily_sent', now()) ON CONFLICT (name) DO UPDATE SET last_finished_at = now()`);
    }, 40_000);
  }
  if (motiveEnabled()) {
    every(config.motive.pollSeconds * 1000, 'motive_fast', async () => { await runMotiveSync('fast'); }, 15_000);
    every(6 * 3600_000, 'motive_full', async () => { await runMotiveSync('all'); }, 25_000);
  }
  // Samsara / Motive device unplugged → alert + Telegram (every 5 minutes, after the data syncs).
  if (samsaraEnabled() || motiveEnabled()) every(5 * 60_000, 'device_watch', async () => { const { runDeviceWatch } = await import('../services/deviceWatch.js'); await runDeviceWatch(); }, 120_000);
  // Meshy: moves 3D model jobs along (preview → texture → download → ready). Does nothing when no job is running.
  if (config.meshy.apiKey) every(30_000, 'meshy_models', async () => { const { stepModels } = await import('../integrations/meshy.js'); await stepModels(); const { stepImages } = await import('../services/faultImages.js'); await stepImages(); }, 20_000);
  console.log(`[jobs] motive: ${motiveEnabled() ? 'live' : 'off'}`);
  console.log(`[jobs] scheduler started (samsara: ${samsaraEnabled() ? 'live' : config.samsara.demoMode ? 'demo' : 'off'})`);
}
