// Telegram bot: oil-change alerts + simple commands (/oil, /unit, /done).
// Setup: create a bot with @BotFather, set TELEGRAM_BOT_TOKEN, then send the bot "/start <link code>"
// (the code is shown in the app under Settings → Telegram). Only linked chats get messages or can run commands.
import crypto from 'node:crypto';
import { audit } from '../lib/audit.js';
import { config } from '../lib/config.js';
import { Db, one, pool, q, tx } from '../lib/db.js';
import { markPmDone } from '../services/pm.js';
import { recordOdometer } from '../services/equipment.js';
import { readStored } from '../lib/storage.js';

export const telegramEnabled = () => !!config.telegram.botToken;

async function call(method: string, body: Record<string, unknown>) {
  let r: Response | undefined;
  // Railway's network sometimes drops one request ("fetch failed"): try up to 3 times before giving up.
  for (let i = 0; i < 3; i++) {
    try {
      r = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      });
      break;
    } catch (e) { if (i === 2) throw e; await new Promise((res) => setTimeout(res, 1500 * (i + 1))); }
  }
  const j: any = await r!.json().catch(() => ({}));
  if (!j.ok) {
    const err: any = new Error(`Telegram ${method}: ${j.description || r!.status}`);
    err.migrateTo = j.parameters?.migrate_to_chat_id; // a group became a supergroup and got a new id
    throw err;
  }
  return j.result;
}

/** Last send result per linked chat (shown in Settings → Telegram). */
export const chatHealth = new Map<string, { ok: boolean; error?: string; at: string }>();

// ── Check-in / check-out bot (its own token and its own linked chats; falls back to the main bot) ──
export const checkinBotEnabled = () => !!config.telegram.checkinToken;
async function callCheckin(method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${config.telegram.checkinToken}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram (check-in bot) ${method}: ${j.description || r.status}`);
  return j.result;
}
async function sendCheckinText(chatId: number | string, text: string) {
  for (let i = 0; i < text.length; i += 3900) await callCheckin('sendMessage', { chat_id: chatId, text: text.slice(i, i + 3900), parse_mode: 'HTML', disable_web_page_preview: true });
}
let checkinBotName: string | null = null;
export async function checkinBotUsername() {
  if (!checkinBotEnabled()) return null;
  if (!checkinBotName) checkinBotName = (await callCheckin('getMe', {}).catch(() => null))?.username ?? null;
  return checkinBotName;
}
let checkinOffset = 0;
/** The check-in bot only needs to understand "/start CODE" (link this chat) and /help. */
export async function pollCheckinUpdates() {
  if (!checkinBotEnabled()) return;
  const off = Number((await one(`SELECT value FROM settings WHERE key = 'telegram_checkin_offset'`))?.value ?? 0) || checkinOffset;
  const updates: any[] = await callCheckin('getUpdates', { offset: off, timeout: 0, allowed_updates: ['message'] });
  for (const u of updates) {
    checkinOffset = u.update_id + 1;
    await q(`INSERT INTO settings (key, value) VALUES ('telegram_checkin_offset', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(checkinOffset)]);
    const m = u.message;
    if (!m?.text || !m.chat || (m.date && Date.now() / 1000 - m.date > 120)) continue;
    const chatId: number = m.chat.id;
    const [cmdRaw, ...args] = m.text.trim().split(/\s+/);
    const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
    const name = m.chat.title || [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || String(chatId);
    const linked = await one(`SELECT 1 FROM telegram_checkin_chats WHERE chat_id = $1 AND active`, [chatId]);
    try {
      if (cmd === '/start') {
        if (linked) { await sendCheckinText(chatId, '✅ This chat is already linked. Check-in and check-out photos come here.'); continue; }
        const code = (await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value;
        if (!code || args[0] !== code) { await sendCheckinText(chatId, '🔒 This bot is private to Atlantic Union.\nTo link this chat, send:\n<code>/start CODE</code>\nThe code is in the Fleet App under <b>Settings → Telegram</b>.'); continue; }
        await q(`INSERT INTO telegram_checkin_chats (chat_id, name) VALUES ($1, $2) ON CONFLICT (chat_id) DO UPDATE SET active = true, name = EXCLUDED.name, linked_at = now()`, [chatId, name]);
        await audit(pool, { user: null, ip: 'telegram' }, 'telegram_checkin_chats', null, 'create', null, { chat_id: chatId, name });
        await sendCheckinText(chatId, '✅ Linked! Every truck check-out and check-in (photos, miles, fuel, damage) will be sent here automatically.');
      } else if (cmd === '/help' && linked) await sendCheckinText(chatId, '📷 This bot sends every truck check-out and check-in from the Fleet App: photos, miles, fuel and damage.');
    } catch (e) { console.error('[telegram checkin]', (e as Error).message); }
  }
}

// ── Alerts bot: Samsara / Motive violations (with dashcam video) and device disconnects, in their own group ──
export const alertsBotEnabled = () => !!config.telegram.alertsToken;
async function callAlerts(method: string, body: Record<string, unknown> | FormData, token = config.telegram.alertsToken) {
  let r: Response | undefined;
  for (let i = 0; i < 3; i++) {
    try {
      r = await fetch(`https://api.telegram.org/bot${token}/${method}`, body instanceof FormData
        ? { method: 'POST', body, signal: AbortSignal.timeout(120_000) }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      break;
    } catch (e) { if (i === 2) throw e; await new Promise((res) => setTimeout(res, 1500 * (i + 1))); }
  }
  const j: any = await r!.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram (alerts bot) ${method}: ${j.description || r!.status}`);
  return j.result;
}
async function sendAlertText(chatId: number | string, text: string, token = config.telegram.alertsToken) {
  for (let i = 0; i < text.length; i += 3900) await callAlerts('sendMessage', { chat_id: chatId, text: text.slice(i, i + 3900), parse_mode: 'HTML', disable_web_page_preview: true }, token);
}
let alertsBotName: string | null = null;
export async function alertsBotUsername() {
  if (!alertsBotEnabled()) return null;
  if (!alertsBotName) alertsBotName = (await callAlerts('getMe', {}).catch(() => null))?.username ?? null;
  return alertsBotName;
}
/** Download a dashcam clip (Samsara / Motive links) so it can be uploaded to Telegram as a playable video. */
async function fetchClip(url: string): Promise<Blob | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) return null;
    const b = await r.arrayBuffer();
    return b.byteLength > 0 && b.byteLength < 48 * 1024 * 1024 ? new Blob([b], { type: 'video/mp4' }) : null;
  } catch { return null; }
}
/** Send to every chat linked to the alerts bot: the message, with the road + driver camera videos when given. Never throws. */
export async function sendAlert(text: string, videos: string[] = []) {
  // Groups linked to the alerts bot, plus alerts groups linked to the main bot with "/alerts CODE" (never the PM service group).
  const chats = (await q(`SELECT chat_id, via_main FROM telegram_alert_chats WHERE active`))
    .filter((c: any) => (c.via_main ? telegramEnabled() : alertsBotEnabled()))
    .map((c: any) => ({ ...c, token: c.via_main ? config.telegram.botToken : config.telegram.alertsToken }));
  if (!chats.length) return 0;
  const clips = await Promise.all(videos.slice(0, 2).map((u) => fetchClip(u)));
  let sent = 0;
  for (const c of chats) {
    try {
      if (clips[0]) {
        const fd = new FormData();
        fd.set('chat_id', String(c.chat_id)); fd.set('caption', text.slice(0, 1024)); fd.set('parse_mode', 'HTML'); fd.set('supports_streaming', 'true');
        fd.set('video', clips[0], 'road-camera.mp4');
        await callAlerts('sendVideo', fd, c.token);
        if (text.length > 1024) await sendAlertText(c.chat_id, text.slice(1024), c.token);
        if (clips[1]) {
          const fd2 = new FormData();
          fd2.set('chat_id', String(c.chat_id)); fd2.set('caption', '👤 Driver camera'); fd2.set('supports_streaming', 'true'); fd2.set('video', clips[1], 'driver-camera.mp4');
          await callAlerts('sendVideo', fd2, c.token).catch((e) => console.error('[telegram alerts] driver video', (e as Error).message));
        }
      } else {
        // Clip could not be downloaded: send the text with the video links.
        const links = videos.map((u, i) => `🎥 <a href="${u.replace(/&/g, '&amp;').replace(/"/g, '%22')}">${i === 0 ? 'Road camera video' : 'Driver camera video'}</a>`).join('\n');
        await sendAlertText(c.chat_id, text + (links ? `\n${links}` : ''), c.token);
      }
      sent++;
    } catch (e) { console.error(`[telegram alerts] chat …${String(c.chat_id).slice(-4)}:`, (e as Error).message); }
  }
  return sent;
}
let alertsOffset = 0;
/** The alerts bot only needs "/start CODE" (link this chat) and /help. */
export async function pollAlertsUpdates() {
  if (!alertsBotEnabled()) return;
  const off = Number((await one(`SELECT value FROM settings WHERE key = 'telegram_alerts_offset'`))?.value ?? 0) || alertsOffset;
  const updates: any[] = await callAlerts('getUpdates', { offset: off, timeout: 0, allowed_updates: ['message'] });
  for (const u of updates) {
    alertsOffset = u.update_id + 1;
    await q(`INSERT INTO settings (key, value) VALUES ('telegram_alerts_offset', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(alertsOffset)]);
    const m = u.message;
    if (!m?.text || !m.chat || (m.date && Date.now() / 1000 - m.date > 120)) continue;
    const chatId: number = m.chat.id;
    const [cmdRaw, ...args] = m.text.trim().split(/\s+/);
    const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
    const name = m.chat.title || [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || String(chatId);
    const linked = await one(`SELECT 1 FROM telegram_alert_chats WHERE chat_id = $1 AND active`, [chatId]);
    try {
      if (cmd === '/start') {
        if (linked) { await sendAlertText(chatId, '✅ This chat is already linked. Samsara and Motive alerts come here.'); continue; }
        const code = (await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value;
        if (!code || args[0] !== code) { await sendAlertText(chatId, '🔒 This bot is private to Atlantic Union.\nTo link this chat, send:\n<code>/start CODE</code>\nThe code is in the Fleet App under <b>Settings → Telegram</b>.'); continue; }
        await q(`INSERT INTO telegram_alert_chats (chat_id, name) VALUES ($1, $2) ON CONFLICT (chat_id) DO UPDATE SET active = true, name = EXCLUDED.name, linked_at = now()`, [chatId, name]);
        await audit(pool, { user: null, ip: 'telegram' }, 'telegram_alert_chats', null, 'create', null, { chat_id: chatId, name });
        await sendAlertText(chatId, '✅ Linked! Samsara and Motive alerts will come here:\n🚨 stop sign, red light, phone, seat belt, distraction, drowsiness, collision, unsafe lane change, severe speeding — with the dashcam video\n⏱ HOS violations\n🔌 ELD / gateway unplugged and back online');
      } else if (cmd === '/help' && linked) await sendAlertText(chatId, '🚨 This bot sends Samsara and Motive alerts from the Fleet App: driving violations with video, HOS violations and device disconnects.');
    } catch (e) { console.error('[telegram alerts]', (e as Error).message); }
  }
}

// ── Shop bot: finished work orders go to the repair shop's group ──
export const shopBotEnabled = () => !!config.telegram.shopToken;
let shopBotName: string | null = null;
export async function shopBotUsername() {
  if (!shopBotEnabled()) return null;
  if (!shopBotName) shopBotName = (await callAlerts('getMe', {}, config.telegram.shopToken).catch(() => null))?.username ?? null;
  return shopBotName;
}
/** Shop name as people say it: "ITTR (Instant Truck Trailer Repair)". */
export const shopLabel = (v: { name: string; short_name?: string | null }) =>
  v.short_name ? `${v.short_name} (${v.name.replace(/[,\s]+(llc|inc|corp|co)\.?$/i, '')})` : v.name;
const money$ = (c: number | null | undefined) => `$${((Number(c) || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Work order for the shop's group. kind 'new' = the job (sent when the work order is given to the shop);
 *  'done' = short note that the work is finished (sent when it's completed & signed). */
export async function workOrderMessage(woId: string, kind: 'new' | 'done' = 'done', db: Db = pool) {
  const w = await one(`SELECT w.*, e.unit_number, e.make, e.model, e.year, e.vin, u.name AS mechanic, s.name AS signed_name, c.name AS requested_by, sv.name AS shop_vname, sv.short_name AS shop_sname
    FROM work_orders w JOIN equipment e ON e.id = w.equipment_id LEFT JOIN users u ON u.id = w.assigned_to LEFT JOIN users s ON s.id = w.signed_by LEFT JOIN users c ON c.id = w.created_by LEFT JOIN vendors sv ON sv.id = w.shop_vendor_id WHERE w.id = $1`, [woId], db);
  if (!w) return null;
  const tz = config.timezone; const d = (t: any) => (t ? new Date(t).toLocaleString('en-US', { timeZone: tz, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
  // each requested job on its own line (lines that only repeat the unit number are left out)
  const jobs = String(w.description || '').split(/\r?\n|;/).map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l && !new RegExp(`^(unit\\s*#?\\s*)?${String(w.unit_number).replace(/[^\w]/g, '')}(\\s*unit)?$`, 'i').test(l.replace(/\s+/g, ' ')));
  const list = jobs.length ? jobs : [String(w.description || '').trim()];
  const truck = [w.year, w.make, w.model].filter(Boolean).join(' ');
  const lines: (string | null)[] = kind === 'new' ? [
    `🆕 <b>New work order #${w.wo_number}</b>`,
    `🚚 <b>Unit ${esc(w.unit_number)}</b>${truck ? ` · ${esc(truck)}` : ''}`,
    w.vin ? `🔢 VIN ${esc(w.vin)}` : null,
    w.shop_vname ? `🏭 ${esc(shopLabel({ name: w.shop_vname, short_name: w.shop_sname }))}` : null,
    w.priority === 'urgent' ? '🚨 <b>URGENT</b>' : w.priority === 'high' ? '⚠️ High priority' : null,
    w.requested_by ? `👤 Requested by <b>${esc(w.requested_by)}</b>` : null,
    w.odometer ? `🛣 ${Number(w.odometer).toLocaleString('en-US')} mi` : null,
    '', `🔧 <b>Work to do</b>`, ...list.map((l) => `🔸 ${esc(l)}`),
    '', `📅 ${d(w.opened_at)}`,
  ] : [
    `✅ <b>Work order #${w.wo_number} done — Unit ${esc(w.unit_number)}</b>`,
    ...list.map((l) => `✅ ${esc(l)}`),
    '', `📅 ${d(w.completed_at)}${w.signed_name ? ` · ✍️ ${esc(w.signed_name)}` : ''}`,
  ];
  if (kind === 'done') {
    const money = [Number(w.labor_hours) ? `Labor ${Number(w.labor_hours)} h` : '', w.parts_cost_cents ? `Parts ${money$(w.parts_cost_cents)}` : '', w.total_cost_cents ? `<b>Total ${money$(w.total_cost_cents)}</b>` : ''].filter(Boolean);
    if (money.length) lines.push(`💵 ${money.join(' · ')}`);
  }
  return (lines.filter((l) => l !== null) as string[]).filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== '')).join('\n');
}
/** Send a work order to its shop's group: 'new' when it's given to the shop, 'done' (a reply) when completed. Never throws. */
export async function sendWorkOrderToShop(woId: string, force = false, kind?: 'new' | 'done'): Promise<{ sent: boolean; reason?: string }> {
  try {
    const w = await one(`SELECT w.status, w.shop_vendor_id, w.tg_shop_sent_at, w.tg_shop_new_sent_at, w.tg_shop_new_vendor_id, w.tg_shop_msg_id, v.name, v.short_name, v.telegram_chat_id
      FROM work_orders w LEFT JOIN vendors v ON v.id = w.shop_vendor_id WHERE w.id = $1 AND w.deleted_at IS NULL`, [woId]);
    if (!w) return { sent: false, reason: 'Work order not found.' };
    const k = kind ?? (w.status === 'completed' ? 'done' : 'new');
    if (w.status === 'cancelled') return { sent: false, reason: 'Work order is cancelled.' };
    if (!w.name) return { sent: false, reason: 'No shop picked (Other).' };
    if (!w.telegram_chat_id) return { sent: false, reason: `${shopLabel(w)} has no Telegram group linked yet.` };
    if (!shopBotEnabled()) return { sent: false, reason: 'Add TELEGRAM_SHOP_BOT_TOKEN in Railway first.' };
    if (!force) {
      if (k === 'done' && w.tg_shop_sent_at) return { sent: false, reason: 'Already sent.' };
      if (k === 'new' && w.tg_shop_new_sent_at && w.tg_shop_new_vendor_id === w.shop_vendor_id) return { sent: false, reason: 'Already sent.' };
    }
    const text = await workOrderMessage(woId, k);
    if (!text) return { sent: false, reason: 'Work order not found.' };
    const tok = config.telegram.shopToken;
    const body: Record<string, unknown> = { chat_id: w.telegram_chat_id, text: text.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true };
    // the "done" note answers the original work order message, so the shop sees which job it closes
    if (k === 'done' && w.tg_shop_msg_id && w.tg_shop_new_vendor_id === w.shop_vendor_id) body.reply_parameters = { message_id: Number(w.tg_shop_msg_id), allow_sending_without_reply: true };
    const m = await callAlerts('sendMessage', body, tok);
    if (k === 'new') await q(`UPDATE work_orders SET tg_shop_new_sent_at = now(), tg_shop_new_vendor_id = shop_vendor_id, tg_shop_msg_id = $2 WHERE id = $1`, [woId, m?.message_id ?? null]);
    else await q(`UPDATE work_orders SET tg_shop_sent_at = now() WHERE id = $1`, [woId]);
    return { sent: true };
  } catch (e) { console.error('[telegram shop]', (e as Error).message); return { sent: false, reason: (e as Error).message }; }
}
let shopOffset = 0;
/** The shop bot only links groups: "/start CODE" (each shop has its own code, from Settings → Telegram). */
export async function pollShopUpdates() {
  if (!shopBotEnabled()) return;
  const tok = config.telegram.shopToken;
  const off = Number((await one(`SELECT value FROM settings WHERE key = 'telegram_shop_offset'`))?.value ?? 0) || shopOffset;
  const updates: any[] = await callAlerts('getUpdates', { offset: off, timeout: 0, allowed_updates: ['message'] }, tok);
  for (const u of updates) {
    shopOffset = u.update_id + 1;
    await q(`INSERT INTO settings (key, value) VALUES ('telegram_shop_offset', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(shopOffset)]);
    const m = u.message;
    if (!m?.text || !m.chat || (m.date && Date.now() / 1000 - m.date > 300)) continue;
    const chatId: number = m.chat.id;
    const [cmdRaw, ...args] = m.text.trim().split(/\s+/);
    const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
    const name = m.chat.title || [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || String(chatId);
    try {
      if (cmd !== '/start' && cmd !== '/help') continue;
      const linked = await one(`SELECT name, short_name FROM vendors WHERE telegram_chat_id = $1 AND deleted_at IS NULL`, [chatId]);
      if (cmd === '/help' || (!args[0] && linked)) {
        await sendAlertText(chatId, linked ? `✅ This group is linked to <b>${esc(shopLabel(linked))}</b>. Atlantic Union work orders done by this shop come here when they are completed.` : '🔒 This bot is private to Atlantic Union.', tok);
        continue;
      }
      const v = args[0] ? await one(`SELECT id, name, short_name FROM vendors WHERE tg_link_code = $1 AND deleted_at IS NULL`, [args[0]]) : null;
      if (!v) { await sendAlertText(chatId, '🔒 This bot is private to Atlantic Union.\nTo link this group, send:\n<code>/start CODE</code>\nThe code is in the Fleet App under <b>Settings → Telegram → Shop bot</b>.', tok); continue; }
      await q(`UPDATE vendors SET telegram_chat_id = NULL, telegram_chat_name = NULL WHERE telegram_chat_id = $1 AND id <> $2`, [chatId, v.id]);
      await q(`UPDATE vendors SET telegram_chat_id = $2, telegram_chat_name = $3, tg_linked_at = now(), tg_link_code = NULL WHERE id = $1`, [v.id, chatId, name]);
      await audit(pool, { user: null, ip: 'telegram' }, 'vendors', v.id, 'update', null, { telegram_chat_id: chatId, telegram_chat_name: name });
      await sendAlertText(chatId, `✅ Linked to <b>${esc(shopLabel(v))}</b>!\nWhen Atlantic Union completes a work order done by this shop, the details come here: unit, work done, parts, labor and totals.`, tok);
    } catch (e) { console.error('[telegram shop]', (e as Error).message); }
  }
}

let botName: string | null = null;
/** The bot's @username (asked from Telegram once). */
export async function botUsername() {
  if (!telegramEnabled()) return null;
  if (!botName) botName = (await call('getMe', {}).catch(() => null))?.username ?? null;
  return botName;
}

export async function sendTo(chatId: number | string, text: string): Promise<void> {
  try { await sendToOnce(chatId, text); }
  catch (e: any) {
    if (!e.migrateTo) throw e;
    // The group was upgraded to a supergroup: move the link to the new id and send again.
    await q(`UPDATE telegram_chats SET chat_id = $2 WHERE chat_id = $1`, [chatId, e.migrateTo]).catch(() => {});
    console.log(`[telegram] chat …${String(chatId).slice(-4)} moved to supergroup …${String(e.migrateTo).slice(-4)}`);
    await sendToOnce(e.migrateTo, text);
  }
}
async function sendToOnce(chatId: number | string, text: string) {
  // Telegram limit is 4096 chars per message
  for (let i = 0; i < text.length; i += 3900) {
    await call('sendMessage', { chat_id: chatId, text: text.slice(i, i + 3900), parse_mode: 'HTML', disable_web_page_preview: true });
  }
}

/** Send to every linked chat. Never throws (alerts must not break the app). */
export async function broadcast(text: string, db: Db = pool) {
  if (!telegramEnabled()) return 0;
  const chats = await q(`SELECT chat_id FROM telegram_chats WHERE active`, [], db);
  let sent = 0;
  for (const c of chats) {
    try { await sendTo(c.chat_id, text); sent++; chatHealth.set(String(c.chat_id), { ok: true, at: new Date().toISOString() }); }
    catch (e) {
      chatHealth.set(String(c.chat_id), { ok: false, error: (e as Error).message, at: new Date().toISOString() });
      console.error(`[telegram] chat …${String(c.chat_id).slice(-4)}:`, (e as Error).message);
    }
  }
  return sent;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const mi = (n: number | null | undefined) => (n === null || n === undefined ? '—' : Math.round(Number(n)).toLocaleString('en-US'));
const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: config.timezone, month: '2-digit', day: '2-digit', year: 'numeric' }) : '—');
const ago = (d: any) => {
  if (!d) return 'no reading yet';
  const h = (Date.now() - new Date(d).getTime()) / 3600_000;
  return h < 1 ? 'just now' : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`;
};

/** Oil-change status for every active unit (schedules flagged notify_telegram). */
export async function oilStatus(db: Db = pool, unitNumber?: string) {
  return q(`SELECT e.id AS equipment_id, e.unit_number, e.make, e.model, e.year, e.oil_type, e.current_odometer, e.odometer_updated_at,
      (e.samsara_vehicle_id IS NOT NULL) AS samsara_linked,
      s.id AS pm_schedule_id, s.name AS pm_name, s.interval_miles, s.due_soon_miles,
      ps.status, ps.last_done_at, ps.last_done_odometer, ps.last_done_note, ps.next_due_odometer,
      CASE WHEN ps.next_due_odometer IS NOT NULL AND e.current_odometer IS NOT NULL THEN ps.next_due_odometer - e.current_odometer END AS miles_left
    FROM equipment_pm_status ps
    JOIN pm_schedules s ON s.id = ps.pm_schedule_id AND s.active AND s.deleted_at IS NULL AND s.notify_telegram
    JOIN equipment e ON e.id = ps.equipment_id AND e.deleted_at IS NULL AND e.status NOT IN ('sold','inactive')
    WHERE ($1::text IS NULL OR lower(e.unit_number) = lower($1))
    ORDER BY CASE WHEN ps.next_due_odometer IS NULL OR e.current_odometer IS NULL THEN 1 ELSE 0 END,
             ps.next_due_odometer - e.current_odometer NULLS LAST, e.unit_number`, [unitNumber ?? null], db);
}

export function unitMessage(r: any, headline?: string) {
  const left = r.miles_left;
  const head = headline ?? (left === null ? `🛢 Unit ${esc(r.unit_number)}` : left < 0 ? `🔴 <b>Unit ${esc(r.unit_number)} — oil change OVERDUE by ${mi(-left)} mi</b>`
    : left <= r.due_soon_miles ? `🟡 <b>Unit ${esc(r.unit_number)} — oil change due in ${mi(left)} mi</b>` : `🟢 Unit ${esc(r.unit_number)} — ${mi(left)} mi left`);
  return [
    head,
    `Now: ${mi(r.current_odometer)} mi (${r.samsara_linked ? 'Samsara · ' : ''}${ago(r.odometer_updated_at)})`,
    `Due at: ${mi(r.next_due_odometer)} mi`,
    `Last: ${mi(r.last_done_odometer)} mi on ${fmtDate(r.last_done_at)}${r.last_done_note ? ` — ${esc(r.last_done_note)}` : ''}`,
    r.oil_type ? `Oil: ${esc(r.oil_type)}` : '',
    `${esc([r.year, r.make, r.model].filter(Boolean).join(' '))}`,
  ].filter(Boolean).join('\n');
}

export function summaryMessage(rows: any[], all = false) {
  const due = rows.filter((r) => r.miles_left !== null && r.miles_left <= r.due_soon_miles);
  const noData = rows.filter((r) => r.miles_left === null && r.last_done_at); // has oil change history, waiting for mileage
  const noHistory = rows.filter((r) => !r.last_done_at).length;
  const list = all ? rows.filter((r) => r.miles_left !== null) : due;
  const lines = list.map((r) => `${r.miles_left < 0 ? '🔴' : r.miles_left <= r.due_soon_miles ? '🟡' : '🟢'} <b>${esc(r.unit_number)}</b> — ${r.miles_left < 0 ? `OVERDUE ${mi(-r.miles_left)} mi` : `${mi(r.miles_left)} mi left`} (now ${mi(r.current_odometer)}, due ${mi(r.next_due_odometer)})`);
  const head = all ? `🛢 <b>Oil change status — all trucks</b>` : due.length ? `🛢 <b>Oil changes due (within 3,000 mi or overdue): ${due.length}</b>` : `✅ No oil changes due right now.`;
  const tail = (noData.length ? `\n\n⚪ Waiting for mileage: ${noData.map((r) => esc(r.unit_number)).join(', ')}` : '')
    + (noHistory ? `\n⚪ ${noHistory} truck(s) have no oil change history yet (add it in the app: PM & Inspections → Set last done).` : '');
  return [head, ...lines].join('\n') + tail;
}

/** Called when a unit's PM status changes (from recalcPm). */
export async function notifyPmTransition(db: Db, equipmentId: string, pmScheduleId: string) {
  // Oil reminders are now sent by oilMileageUpdates (3,000 / 2,000 / 1,000 mi) and the daily reminder under 1,000 mi.
  if (telegramEnabled()) return;
  const s = await one(`SELECT notify_telegram FROM pm_schedules WHERE id = $1`, [pmScheduleId], db);
  if (!s?.notify_telegram) return;
  const rows = (await oilStatus(db)).filter((r) => r.equipment_id === equipmentId && r.pm_schedule_id === pmScheduleId);
  if (rows[0]) await broadcast(unitMessage(rows[0]), db);
}

// ── Commands ──
const HELP = `🛢 <b>Atlantic Union Fleet bot</b>
/oil — trucks due for an oil change (within 3,000 mi or overdue)
/all — oil change status of every truck
/unit 103 — details for one truck
/done 103 — record an oil change done today at the current Samsara mileage
/done 103 765210 Loves — …at a specific mileage, with a note
/help — this list`;

async function linkedChat(chatId: number) {
  return one(`SELECT * FROM telegram_chats WHERE chat_id = $1 AND active`, [chatId]);
}

export async function handleUpdate(u: any) {
  const msg = u.message ?? u.edited_message;
  if (!msg?.text || !msg.chat) return;
  const chatId: number = msg.chat.id;
  const text: string = msg.text.trim();
  const [cmdRaw, ...args] = text.split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
  const name = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.chat.title || String(chatId);

  // "/alerts CODE" in a group: that group gets the Samsara / Motive alerts (violations with video, unplugged devices) — not oil changes.
  if (cmd === '/alerts') {
    const code = (await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value;
    if (!code || args[0] !== code) return sendTo(chatId, `🔒 To make this the alerts group, send:\n<code>/alerts CODE</code>\nThe code is in the Fleet App under <b>Settings → Telegram</b>.`);
    const title = msg.chat.title || name;
    await q(`INSERT INTO telegram_alert_chats (chat_id, name, via_main) VALUES ($1, $2, true) ON CONFLICT (chat_id) DO UPDATE SET active = true, via_main = true, name = EXCLUDED.name, linked_at = now()`, [chatId, title]);
    // An alerts group is not a PM group: it does not get oil change messages.
    await q(`UPDATE telegram_chats SET active = false WHERE chat_id = $1`, [chatId]);
    await audit(pool, { user: null, ip: 'telegram' }, 'telegram_alert_chats', null, 'create', null, { chat_id: chatId, name: title, via_main: true });
    return sendTo(chatId, '✅ This is now the <b>Samsara / Motive alerts</b> group:\n🚨 stop sign, red light, phone, seat belt, distraction, drowsiness, collision, unsafe lane change, severe speeding — with the dashcam video\n⏱ HOS violations\n🔌 ELD / gateway unplugged and back online\n\nOil change / PM messages stay in the PM service group.');
  }

  if (cmd === '/start') {
    if (await linkedChat(chatId)) {
      // Telegram re-sends /start when the START / Restart button is tapped; answer at most once every 10 minutes.
      const last = lastLinkedReply.get(chatId) ?? 0;
      if (Date.now() - last < 10 * 60_000) return;
      lastLinkedReply.set(chatId, Date.now());
      return sendTo(chatId, `✅ This chat is already linked. ${HELP}`);
    }
    const code = (await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value;
    if (!code || args[0] !== code) {
      return sendTo(chatId, `🔒 This bot is private to Atlantic Union.\nTo link this chat, send:\n<code>/start CODE</code>\nThe code is in the Fleet App under <b>Settings → Telegram</b>.`);
    }
    await q(`INSERT INTO telegram_chats (chat_id, name) VALUES ($1, $2) ON CONFLICT (chat_id) DO UPDATE SET active = true, name = EXCLUDED.name, linked_at = now()`, [chatId, name]);
    await audit(pool, { user: null, ip: 'telegram' }, 'telegram_chats', null, 'create', null, { chat_id: chatId, name });
    return sendTo(chatId, `✅ Linked! You'll get oil change alerts here.\n\n${HELP}`);
  }
  if (!(await linkedChat(chatId))) return sendTo(chatId, `🔒 Not linked. Send <code>/start CODE</code> (code in the Fleet App → Settings → Telegram).`);

  if (cmd === '/help') return sendTo(chatId, HELP);
  if (cmd === '/oil') return sendTo(chatId, summaryMessage(await oilStatus()));
  if (cmd === '/all') return sendTo(chatId, summaryMessage(await oilStatus(), true));
  if (cmd === '/unit') {
    if (!args[0]) return sendTo(chatId, 'Send: /unit 103');
    const rows = await oilStatus(pool, args[0]);
    return sendTo(chatId, rows.length ? rows.map((r) => unitMessage(r)).join('\n\n') : `Unit ${esc(args[0])} not found (or has no oil change schedule).`);
  }
  if (cmd === '/done') {
    if (!args[0]) return sendTo(chatId, 'Send: /done 103  (or /done 103 765210 Loves)');
    const rows = await oilStatus(pool, args[0]);
    if (!rows.length) return sendTo(chatId, `Unit ${esc(args[0])} not found.`);
    const r = rows[0];
    const given = args[1] && /^[\d,]+$/.test(args[1]) ? Number(args[1].replace(/,/g, '')) : null;
    const odo = given ?? r.current_odometer;
    if (!odo) return sendTo(chatId, `No mileage for unit ${esc(r.unit_number)} yet. Send: /done ${esc(r.unit_number)} MILEAGE`);
    if (r.current_odometer && odo < r.current_odometer - 5000) return sendTo(chatId, `⚠️ ${mi(odo)} mi is far below the current ${mi(r.current_odometer)} mi. Check the number and try again.`);
    const note = (given ? args.slice(2) : args.slice(1)).join(' ').slice(0, 200) || `Recorded via Telegram by ${name}`;
    await tx(async (db) => {
      if (given && (!r.current_odometer || given > r.current_odometer)) await recordOdometer(db, { user: null, ip: 'telegram' }, r.equipment_id, given, 'manual');
      const before = await one(`SELECT * FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [r.equipment_id, r.pm_schedule_id], db);
      await markPmDone(db, r.equipment_id, r.pm_schedule_id, new Date(), odo, null, null);
      await db.query(`UPDATE equipment_pm_status SET last_done_note = $3 WHERE equipment_id = $1 AND pm_schedule_id = $2`, [r.equipment_id, r.pm_schedule_id, note]);
      const after = await one(`SELECT * FROM equipment_pm_status WHERE equipment_id = $1 AND pm_schedule_id = $2`, [r.equipment_id, r.pm_schedule_id], db);
      await audit(db, { user: null, ip: 'telegram' }, 'equipment_pm_status', after.id, 'update', before, after, `Oil change recorded via Telegram by ${name}`);
    });
    const [fresh] = await oilStatus(pool, r.unit_number);
    return sendTo(chatId, `✅ Oil change recorded for unit ${esc(r.unit_number)} at ${mi(odo)} mi.\nNext due at ${mi(fresh?.next_due_odometer)} mi.`);
  }
  return sendTo(chatId, HELP);
}

/** Long-poll style: fetch new messages since the stored offset. */
const lastLinkedReply = new Map<number, number>();

const handledUpdates = new Set<string>();
let lastOffset = 0;

export async function pollUpdates() {
  if (!telegramEnabled()) return;
  const off = Number((await one(`SELECT value FROM settings WHERE key = 'telegram_offset'`))?.value ?? 0) || lastOffset;
  const updates: any[] = await call('getUpdates', { offset: off, timeout: 0, allowed_updates: ['message'] });
  for (const u of updates) {
    // Always move to the update Telegram just gave us. (After a bot token change Telegram's numbering can restart
    // lower than the saved offset; refusing to go "backwards" made the same messages repeat forever.)
    lastOffset = u.update_id + 1;
    // Save the offset BEFORE handling, so a slow or failed reply can never make the same message be answered twice.
    await q(`INSERT INTO settings (key, value) VALUES ('telegram_offset', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(lastOffset)]);
    const key = `${u.update_id}:${u.message?.chat?.id}:${u.message?.message_id}`;
    if (handledUpdates.has(key)) continue;
    handledUpdates.add(key);
    if (handledUpdates.size > 5000) handledUpdates.clear();
    const m = u.message ?? u.edited_message;
    // Don't answer old messages that piled up while the bot was down or repeating.
    if (m?.date && Date.now() / 1000 - m.date > 120) continue;
    console.log(`[telegram] update ${u.update_id} chat …${String(m?.chat?.id ?? '').slice(-4)} ${String(m?.text ?? '').split(/\s+/)[0].slice(0, 20)} (offset ${off})`);
    try { await handleUpdate(u); } catch (e) { console.error('[telegram] update', u.update_id, (e as Error).message); }
  }
  if (updates.length) {
    const check = Number((await one(`SELECT value FROM settings WHERE key = 'telegram_offset'`))?.value ?? 0);
    if (check !== lastOffset) console.error(`[telegram] offset did not save: wanted ${lastOffset}, database has ${check}`);
  }
}

/** Check every linked chat without posting a message (shows "typing…" for a moment). */
export async function probeChats() {
  const chats = await q(`SELECT chat_id::text FROM telegram_chats WHERE active`);
  for (const c of chats) {
    try { await call('sendChatAction', { chat_id: c.chat_id, action: 'typing' }); chatHealth.set(c.chat_id, { ok: true, at: new Date().toISOString() }); }
    catch (e: any) { chatHealth.set(c.chat_id, { ok: false, error: e.message + (e.migrateTo ? ` (new id ${e.migrateTo})` : ''), at: new Date().toISOString() }); }
  }
}

export async function newLinkCode() {
  const code = String(crypto.randomInt(100000, 999999));
  await q(`INSERT INTO settings (key, value) VALUES ('telegram_link_code', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(code)]);
  return code;
}

// Oil change reminders:
//   1st note at 3,000 mi left, 2nd at 2,000 mi, 3rd at 1,000 mi,
//   then one note EVERY DAY (morning) with the live Samsara mileage until the oil change is recorded.
const OIL_NOTES = [
  { at: 3000, head: '🟢 1st reminder' },
  { at: 2000, head: '🟡 2nd reminder' },
  { at: 1000, head: '🟠 3rd reminder' },
];
const localDay = () => new Date().toLocaleDateString('en-CA', { timeZone: config.timezone });
function oilNote(r: any, head: string) {
  const left = r.miles_left;
  const title = left < 0
    ? `🔴 <b>${head}: Unit ${esc(r.unit_number)} — oil change OVERDUE by ${mi(-left)} mi</b>`
    : `${head}: <b>Unit ${esc(r.unit_number)} — oil change in ${mi(left)} mi</b>`;
  return unitMessage(r, title) + `\n\n👉 Please schedule the oil change.${left <= 1000 ? ' You will get this reminder every day until it is done.' : ''}`;
}

/** Runs every 10 min: sends the 3,000 / 2,000 / 1,000-mile notes once each per oil change. */
export async function oilMileageUpdates(db: Db = pool) {
  if (!telegramEnabled()) return;
  const rows = (await oilStatus(db)).filter((r: any) => r.miles_left !== null && r.next_due_odometer !== null && r.miles_left <= 3000);
  for (const r of rows) {
    const cycle = `oilnote:${r.equipment_id}:${r.next_due_odometer}`;
    const level = [...OIL_NOTES].reverse().find((n) => r.miles_left <= n.at)!; // lowest threshold reached
    // Mark every threshold already passed, so a truck that jumps straight to 900 mi only gets the 3rd note.
    let isNew = false;
    for (const n of OIL_NOTES.filter((n) => n.at >= level.at)) {
      const got = await q(`INSERT INTO reminder_log (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key`, [`${cycle}:${n.at}`], db);
      if (n === level && got.length) isNew = true;
    }
    if (!isNew) continue;
    if (level.at === 1000) await q(`INSERT INTO reminder_log (key) VALUES ($1) ON CONFLICT DO NOTHING`, [`${cycle}:day:${localDay()}`], db); // counts as today's daily note
    await broadcast(oilNote(r, level.head), db);
  }
}

/** Oil change recorded or corrected in the app: tell the group, with the mileage and the next one due. */
export async function notifyOilChangeDone(equipmentId: string, d: { done_on: string; odometer: number | null; note: string | null; edit: boolean; by: string | null }) {
  if (!telegramEnabled()) return 0;
  const r = (await oilStatus()).find((x: any) => x.equipment_id === equipmentId);
  if (!r) return 0;
  const [y, m, dd] = d.done_on.split('-');
  const lines = [
    d.edit ? `✏️ <b>OIL CHANGE UPDATED — Unit ${esc(r.unit_number)}</b>` : `✅ <b>OIL CHANGE DONE — Unit ${esc(r.unit_number)}</b>`,
    `📅 <b>Date:</b> ${m}/${dd}/${y}`,
    `🛣 <b>Mileage:</b> ${mi(d.odometer)} mi`,
    ...(d.note ? [`📍 <b>Where / notes:</b> ${esc(d.note)}`] : []),
    ...(r.oil_type ? [`🛢 <b>Oil:</b> ${esc(r.oil_type)}`] : []),
    `🔜 <b>Next oil change:</b> at ${mi(r.next_due_odometer)} mi${r.miles_left !== null ? ` (${r.miles_left < 0 ? `already over by ${mi(-r.miles_left)}` : `${mi(r.miles_left)} mi from now`})` : ''}`,
    `🚚 Now: ${mi(r.current_odometer)} mi · ${esc([r.year, r.make, r.model].filter(Boolean).join(' '))}`,
    ...(d.by ? [`✍️ Recorded by: ${esc(d.by)}`] : []),
  ];
  return broadcast(lines.join('\n'));
}

/** Every morning: a reminder for each truck at 1,000 mi or less (or overdue), with the live mileage. */
export async function dailyOilSummary() {
  if (!telegramEnabled()) return;
  const rows = (await oilStatus()).filter((r: any) => r.miles_left !== null && r.next_due_odometer !== null && r.miles_left <= 1000);
  for (const r of rows) {
    const got = await q(`INSERT INTO reminder_log (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key`, [`oilnote:${r.equipment_id}:${r.next_due_odometer}:day:${localDay()}`]);
    if (got.length) await broadcast(oilNote(r, '⏰ Daily reminder'));
  }
}

// ── Photo page links (one link in Telegram opens every photo of a check-in / check-out) ──
let linkSecret: string | null = null;
async function photoSecret() {
  if (linkSecret) return linkSecret;
  const row = await one(`SELECT value FROM settings WHERE key = 'photo_link_secret'`);
  if (row?.value) return (linkSecret = String(row.value));
  const fresh = crypto.randomBytes(32).toString('hex');
  await q(`INSERT INTO settings (key, value) VALUES ('photo_link_secret', $1::jsonb) ON CONFLICT (key) DO NOTHING`, [JSON.stringify(fresh)]);
  return (linkSecret = String((await one(`SELECT value FROM settings WHERE key = 'photo_link_secret'`))!.value));
}
/** Signature for a check-event photo page; the link works without logging in but can't be guessed. */
export async function photoSig(eventId: string) {
  return crypto.createHmac('sha256', await photoSecret()).update(`check:${eventId}`).digest('base64url').slice(0, 32);
}
export function publicBase() {
  if (config.appUrl && !/localhost|127\.0\.0\.1/.test(config.appUrl)) return config.appUrl.replace(/\/$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  return 'https://fleet-app-production-a4fd6871.up.railway.app';
}
export async function checkPhotosLink(eventId: string) {
  return `${publicBase()}/api/p/check/${eventId}?k=${await photoSig(eventId)}`;
}

// ── Check-in / check-out photos to the group ──
async function callForm(method: string, form: FormData, token = config.telegram.botToken) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form });
  const j: any = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram ${method}: ${j.description || r.status}`);
  return j.result;
}
const FUEL_TXT = (p: number | null) => (p == null ? '—' : p >= 88 ? 'Full' : p >= 63 ? '¾' : p >= 38 ? '½' : p >= 18 ? '¼' : 'Low');

/**
 * Send a check-in / check-out to every linked Telegram chat: a summary message, then every photo
 * (labelled Front, Engine, Tire…) and every damage photo. Runs once per event unless `force`.
 */
export async function sendCheckToTelegram(eventId: string, force = false) {
  // Use the check-in bot when it is set up; otherwise the main (oil change) bot.
  const own = checkinBotEnabled();
  if (!own && !telegramEnabled()) return 0;
  const ev = await one(`SELECT c.*, e.unit_number, e.make, e.model, e.company, e.last_location, d.name AS driver_name, d.phone AS driver_phone, t.unit_number AS trailer_unit, u.name AS recorded_by
    FROM check_events c JOIN equipment e ON e.id = c.equipment_id JOIN drivers d ON d.id = c.driver_id
    LEFT JOIN equipment t ON t.id = c.trailer_id LEFT JOIN users u ON u.id = c.created_by WHERE c.id = $1`, [eventId]);
  if (!ev || (ev.telegram_sent_at && !force)) return 0;
  const chats = await q(`SELECT chat_id FROM ${own ? 'telegram_checkin_chats' : 'telegram_chats'} WHERE active`);
  if (!chats.length) return 0;
  await q(`UPDATE check_events SET telegram_sent_at = now() WHERE id = $1`, [eventId]);
  const photos = await q(`SELECT id, storage_key, mime_type, COALESCE(caption, 'Photo') AS caption FROM files
    WHERE linked_type = 'check_event' AND linked_id = $1 AND deleted_at IS NULL AND status = 'uploaded' ORDER BY uploaded_at`, [eventId]);
  const damage = await q(`SELECT d.id, d.description, d.severity FROM defects d WHERE d.source_id = $1 ORDER BY d.created_at`, [eventId]);
  const dmgPhotos = damage.length ? await q(`SELECT f.id, f.storage_key, f.mime_type, f.linked_id FROM files f
    WHERE f.linked_type = 'defect' AND f.linked_id = ANY($1::uuid[]) AND f.deleted_at IS NULL AND f.status = 'uploaded' ORDER BY f.uploaded_at`, [damage.map((x: any) => x.id)]) : [];
  const out = ev.type === 'out';
  const at = new Date(ev.occurred_at);
  const day = at.toLocaleDateString('en-US', { timeZone: config.timezone, weekday: 'short', month: '2-digit', day: '2-digit', year: 'numeric' });
  const time = at.toLocaleTimeString('en-US', { timeZone: config.timezone, hour: 'numeric', minute: '2-digit' });
  const what = out ? 'CHECK-OUT' : 'CHECK-IN';
  const sev = (s: string) => (s === 'critical' ? '🔴 UNSAFE' : s === 'major' ? '🟠 Major' : '🟡 Minor');
  const where = ev.lat && ev.lng ? `<a href="https://maps.google.com/?q=${ev.lat},${ev.lng}">${esc(ev.last_location || 'Open map')}</a>` : ev.last_location ? esc(ev.last_location) : '—';
  const lines = [
    `${out ? '🟦' : '🟩'} <b>${what} — UNIT ${esc(ev.unit_number)}</b>`,
    out ? '<i>Truck is leaving the yard with the driver</i>' : '<i>Truck is back in the yard</i>',
    '',
    `📅 <b>Date:</b> ${day}`,
    `🕒 <b>Time:</b> ${time}`,
    `🚚 <b>Unit:</b> ${esc(ev.unit_number)}${ev.make || ev.model ? ` (${esc([ev.make, ev.model].filter(Boolean).join(' '))})` : ''}`,
    ...(ev.company ? [`🏢 <b>Company:</b> ${esc(ev.company)}`] : []),
    `👤 <b>Driver:</b> ${esc(ev.driver_name)}${ev.driver_phone ? ` · ${esc(ev.driver_phone)}` : ''}`,
    `🚛 <b>Trailer:</b> ${ev.trailer_unit ? esc(ev.trailer_unit) : 'Bobtail (no trailer)'}`,
    `🛣 <b>Odometer:</b> ${ev.odometer ? `${mi(ev.odometer)} mi` : '—'}`,
    `⛽ <b>Fuel:</b> ${FUEL_TXT(ev.fuel_pct)}`,
    `📍 <b>Location:</b> ${where}`,
    ...(ev.recorded_by && ev.recorded_by !== ev.driver_name ? [`✍️ <b>Recorded by:</b> ${esc(ev.recorded_by)}`] : []),
    damage.length ? `\n⚠️ <b>DAMAGE / PROBLEMS (${damage.length})</b>\n${damage.map((x: any) => `${sev(x.severity)} — ${esc(x.description)}`).join('\n')}` : '\n✅ No damage reported',
    ...(ev.notes ? [`📝 ${esc(ev.notes)}`] : []),
    `📷 ${photos.length} truck photo${photos.length === 1 ? '' : 's'}${dmgPhotos.length ? ` + ${dmgPhotos.length} damage photo${dmgPhotos.length === 1 ? '' : 's'}` : ''}`,
  ];
  // One message with a link to a page that shows every photo, labelled and in order (no photo albums in the chat).
  const link = await checkPhotosLink(eventId);
  const total = photos.length + dmgPhotos.length;
  lines.push('', `🔗 <a href="${link}">Open all ${total} photo${total === 1 ? '' : 's'}</a>`);
  const body = {
    text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true,
    reply_markup: { inline_keyboard: [[{ text: `📷 View ${total} photo${total === 1 ? '' : 's'} — Unit ${ev.unit_number}`, url: link }]] },
  };
  let sent = 0;
  for (const c of chats) {
    try { await (own ? callCheckin : call)('sendMessage', { chat_id: c.chat_id, ...body }); sent++; }
    catch (e) { console.error('[telegram] check', (e as Error).message); }
  }
  return sent;
}
