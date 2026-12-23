// Samsara / Motive alerts → the alerts Telegram group, with the dashcam video when there is one.
import { one, q } from '../lib/db.js';

/** Fresh dashcam links for one event (links expire, so they are fetched again each time). */
export async function eventVideo(ev: { samsara_event_id?: string; raw?: any }): Promise<{ forward: string | null; inward: string | null } | null> {
  const sid = String(ev.samsara_event_id || '');
  if (sid.startsWith('motive:perf:')) {
    const { motiveEnabled, motiveEventVideo } = await import('../integrations/motive.js');
    return motiveEnabled() ? motiveEventVideo(ev.raw).catch(() => null) : null;
  }
  if (sid.startsWith('motive:') || sid.startsWith('device:')) return null;
  const { samsaraEnabled, freshSafetyVideo } = await import('../integrations/samsara.js');
  return samsaraEnabled() ? freshSafetyVideo(ev.raw).catch(() => null) : null;
}

const WAIT_MS = 15 * 60_000; // the camera uploads the clip a few minutes after the event

export async function sendPendingAlerts() {
  const tg = await import('../integrations/telegram.js');
  if (!tg.alertsBotEnabled()) return;
  // Not sent within 6 hours (e.g. the bot was not set up yet): don't flood the group with old ones.
  await q(`UPDATE samsara_events SET tg_state = 'skipped' WHERE tg_state = 'pending' AND tg_queued_at < now() - interval '6 hours'`);
  const rows = await q(`SELECT id, samsara_event_id, category, raw, tg_text, tg_queued_at, video_url FROM samsara_events WHERE tg_state = 'pending' ORDER BY occurred_at LIMIT 15`);
  for (const r of rows) {
    try {
      const sid = String(r.samsara_event_id);
      const mayHaveVideo = r.category === 'safety' && !sid.startsWith('motive:speed:') && !sid.startsWith('wh:');
      const v = mayHaveVideo ? await eventVideo(r) : null;
      const waited = Date.now() - Date.parse(r.tg_queued_at);
      if (mayHaveVideo && !v?.forward && !v?.inward && waited < WAIT_MS) continue; // try again next minute
      if (v?.forward && v.forward !== r.video_url) await q(`UPDATE samsara_events SET video_url = $2 WHERE id = $1`, [r.id, v.forward]);
      const videos = [v?.forward, v?.inward].filter(Boolean) as string[];
      const text = r.tg_text + (mayHaveVideo && !videos.length ? '\n🎥 No video for this event' : '');
      // Mark first so a slow upload can't send it twice.
      const claimed = await one(`UPDATE samsara_events SET tg_state = 'sending' WHERE id = $1 AND tg_state = 'pending' RETURNING id`, [r.id]);
      if (!claimed) continue;
      await tg.sendAlert(text, videos);
      await q(`UPDATE samsara_events SET tg_state = 'sent' WHERE id = $1`, [r.id]);
    } catch (e) { console.error('[alerts telegram]', (e as Error).message); }
  }
}
