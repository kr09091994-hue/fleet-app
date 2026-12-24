// Samsara / Motive alerts → the alerts Telegram group, with the dashcam video when there is one.
import { one, q } from '../lib/db.js';

/** Fresh dashcam links for one event (links expire, so they are fetched again each time). */
export async function eventVideo(ev: { samsara_event_id?: string; raw?: any; video_recall_id?: string | null }): Promise<{ forward: string | null; inward: string | null; recall?: string } | null> {
  const sid = String(ev.samsara_event_id || '');
  if (sid.startsWith('motive:perf:')) {
    const { motiveEnabled, motiveEventVideo, motiveRecallVideo } = await import('../integrations/motive.js');
    if (!motiveEnabled()) return null;
    const v = await motiveEventVideo(ev.raw).catch(() => null);
    if (v?.forward || v?.inward || !ev.video_recall_id || ev.video_recall_id === '0') return v;
    // Motive did not upload the clip by itself: use the video we asked the dashcam for.
    const r = await motiveRecallVideo(ev.video_recall_id).catch(() => null);
    return r ? { forward: r.forward, inward: r.inward, recall: r.status } : null;
  }
  if (sid.startsWith('motive:') || sid.startsWith('device:')) return null;
  const { samsaraEnabled, freshSafetyVideo } = await import('../integrations/samsara.js');
  return samsaraEnabled() ? freshSafetyVideo(ev.raw).catch(() => null) : null;
}

const WAIT_MS = 15 * 60_000; // the camera uploads the clip a few minutes after the event
const RECALL_WAIT_MS = 60 * 60_000; // a requested (recalled) clip can take up to an hour (truck must be on and in coverage)
const RECALL_AFTER_MS = 4 * 60_000; // ask the dashcam for the clip if Motive has not uploaded it after 4 minutes

/** Ask Motive's dashcam for the clip of this event (once). Returns the recall id. */
export async function requestMotiveClip(ev: { id: string; samsara_event_id?: string; raw?: any; video_recall_id?: string | null }) {
  if (!String(ev.samsara_event_id || '').startsWith('motive:perf:')) throw new Error('Video recall is only for Motive dashcam events.');
  if (ev.video_recall_id && ev.video_recall_id !== '0') return ev.video_recall_id;
  const { motiveRequestRecall } = await import('../integrations/motive.js');
  const id = await motiveRequestRecall(ev.raw);
  if (id) await q(`UPDATE samsara_events SET video_recall_id = $2, video_recall_at = now() WHERE id = $1`, [ev.id, id]);
  return id;
}

/** Alerts can go out when the alerts bot is set up, or an alerts group is linked to the main bot. */
export async function alertsReady() {
  const tg = await import('../integrations/telegram.js');
  if (tg.alertsBotEnabled()) return true;
  return tg.telegramEnabled() && !!(await one(`SELECT 1 FROM telegram_alert_chats WHERE active AND via_main`));
}

export async function sendPendingAlerts() {
  const tg = await import('../integrations/telegram.js');
  if (!(await alertsReady())) return;
  // Not sent within 6 hours (e.g. the bot was not set up yet): don't flood the group with old ones.
  await q(`UPDATE samsara_events SET tg_state = 'skipped' WHERE tg_state = 'pending' AND tg_queued_at < now() - interval '6 hours'`);
  const rows = await q(`SELECT id, samsara_event_id, category, raw, tg_text, tg_queued_at, video_url, video_recall_id FROM samsara_events WHERE tg_state = 'pending' ORDER BY occurred_at LIMIT 15`);
  for (const r of rows) {
    try {
      const sid = String(r.samsara_event_id);
      const mayHaveVideo = r.category === 'safety' && !sid.startsWith('motive:speed:') && !sid.startsWith('wh:');
      const v = mayHaveVideo ? await eventVideo(r) : null;
      const waited = Date.now() - Date.parse(r.tg_queued_at);
      const noClip = mayHaveVideo && !v?.forward && !v?.inward;
      // Motive dashcam event with no clip yet: ask the dashcam for it, then wait for it (up to an hour).
      if (noClip && sid.startsWith('motive:perf:') && !r.video_recall_id && waited > RECALL_AFTER_MS) {
        r.video_recall_id = await requestMotiveClip(r).catch((e) => { console.error('[alerts telegram] recall', (e as Error).message); return null; });
      }
      if (noClip && waited < (r.video_recall_id ? RECALL_WAIT_MS : WAIT_MS)) continue; // try again next minute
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
