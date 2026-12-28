import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { perm } from '../lib/auth.js';
import { one, q } from '../lib/db.js';
import { Router, badRequest } from '../lib/http.js';
import { readStored } from '../lib/storage.js';
import { config } from '../lib/config.js';
import crypto from 'node:crypto';
import { alertsBotEnabled, alertsBotUsername, checkPhotosLink, photoSig, botUsername, checkinBotEnabled, checkinBotUsername, broadcast, chatHealth, newLinkCode, probeChats, oilStatus, summaryMessage, telegramEnabled, shopBotEnabled, shopBotUsername } from '../integrations/telegram.js';

export function registerTelegram(r: Router) {
  r.get('/api/telegram', perm('settings.manage'), async (ctx) => {
    let code = (await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value;
    if (!code) code = await newLinkCode();
    if (ctx.query.probe && telegramEnabled()) await probeChats();
    const chats = (await q(`SELECT chat_id::text, name, linked_at, active FROM telegram_chats ORDER BY linked_at`)).map((c: any) => ({ ...c, health: chatHealth.get(c.chat_id) ?? null }));
    return { enabled: telegramEnabled(), bot: await botUsername(), linkCode: code, chats,
      checkin: { enabled: checkinBotEnabled(), bot: await checkinBotUsername(), chats: checkinBotEnabled() ? await q(`SELECT chat_id::text, name, linked_at, active FROM telegram_checkin_chats ORDER BY linked_at`) : [] },
      alerts: { enabled: alertsBotEnabled(), bot: await alertsBotUsername(), chats: await q(`SELECT chat_id::text, name, linked_at, active, via_main FROM telegram_alert_chats ORDER BY linked_at`) },
      shop: { enabled: shopBotEnabled(), bot: await shopBotUsername() },
      docs: await (await import('../services/docsBot.js')).docsBotStatus() };
  });
  r.post('/api/telegram/code', perm('settings.manage'), async () => ({ linkCode: await newLinkCode() }));
  r.post('/api/telegram/docs/code', perm('settings.manage'), async () => ({ code: await (await import('../services/docsBot.js')).newDocsLinkCode() }));
  r.post('/api/telegram/docs/unlink', perm('settings.manage'), async () => { await (await import('../services/docsBot.js')).unlinkDocsChat(); return { ok: true }; });
  r.post('/api/telegram/test', perm('settings.manage'), async (ctx) => {
    if (!telegramEnabled()) throw badRequest('Add TELEGRAM_BOT_TOKEN in Railway first.');
    // ?rules=1: start with the oil change rule (used to announce it to the group).
    const rows = await oilStatus();
    const miles = rows.find((r: any) => r.interval_miles)?.interval_miles ?? 25000;
    const rules = ctx.query.rules
      ? `🛢 <b>Oil change rule (updated)</b>\nEvery truck: oil change every <b>${Number(miles).toLocaleString('en-US')} miles</b>.\n`
        + `This bot reminds the group:\n🟢 at 3,000 mi left\n🟡 at 2,000 mi left\n🟠 at 1,000 mi left\n🔴 then every day until the oil change is recorded in the app.\n\n`
      : '';
    const sent = await broadcast(rules + summaryMessage(rows));
    if (!sent) throw badRequest('No linked chats yet. In Telegram, send your bot: /start ' + ((await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value ?? 'CODE'));
    return { sent };
  });
  r.post('/api/telegram/chats/:id/remove', perm('settings.manage'), async (ctx) => {
    const id = z.string().regex(/^-?\d+$/).parse(ctx.params.id);
    await q(`UPDATE ${ctx.query.bot === 'checkin' ? 'telegram_checkin_chats' : ctx.query.bot === 'alerts' ? 'telegram_alert_chats' : 'telegram_chats'} SET active = false WHERE chat_id = $1::bigint`, [id]);
    await audit(await import('../lib/db.js').then((m) => m.pool), ctx, 'telegram_chats', null, 'update', { chat_id: id, active: true }, { chat_id: id, active: false });
    return { ok: true };
  });
  r.get('/api/oil-status', perm('pm.view'), async () => oilStatus());

  /** Link to the full photo page of a check-in / check-out (same page the Telegram button opens). */
  r.get('/api/checkin/:id/photo-link', perm('checkin.viewAll'), async (ctx) => ({ url: await checkPhotosLink(ctx.params.id) }));

  // ── Public photo page for one check-in / check-out (opened from the Telegram link; signed, no login) ──
  const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  const okSig = async (id: string, k: unknown) => {
    if (!/^[0-9a-f-]{36}$/i.test(id) || typeof k !== 'string') return false;
    const want = Buffer.from(await photoSig(id)); const got = Buffer.from(k);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  };
  const deny = (ctx: any) => { ctx.res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); ctx.res.end('This link is not valid.'); ctx.handled = true; };

  r.get('/api/p/check/:id/f/:fileId', async (ctx) => {
    if (!(await okSig(ctx.params.id, ctx.query.k))) return deny(ctx);
    const f = await one(`SELECT f.* FROM files f WHERE f.id = $1 AND f.deleted_at IS NULL AND f.status = 'uploaded'
      AND ((f.linked_type = 'check_event' AND f.linked_id = $2)
        OR (f.linked_type = 'defect' AND f.linked_id IN (SELECT id FROM defects WHERE source_id = $2)))`, [ctx.params.fileId, ctx.params.id]).catch(() => null);
    if (!f) return deny(ctx);
    const data = await readStored(f.storage_key).catch(() => null);
    if (!data) return deny(ctx);
    ctx.res.writeHead(200, { 'Content-Type': f.mime_type, 'Content-Length': data.length, 'Cache-Control': 'private, max-age=86400' });
    ctx.res.end(data);
    ctx.handled = true;
  });

  r.get('/api/p/check/:id', async (ctx) => {
    if (!(await okSig(ctx.params.id, ctx.query.k))) return deny(ctx);
    const k = encodeURIComponent(String(ctx.query.k));
    const ev = await one(`SELECT c.*, e.unit_number, e.make, e.model, e.company, d.name AS driver_name, t.unit_number AS trailer_unit, u.name AS recorded_by
      FROM check_events c JOIN equipment e ON e.id = c.equipment_id JOIN drivers d ON d.id = c.driver_id
      LEFT JOIN equipment t ON t.id = c.trailer_id LEFT JOIN users u ON u.id = c.created_by WHERE c.id = $1`, [ctx.params.id]);
    if (!ev) return deny(ctx);
    const photos = await q(`SELECT id, mime_type, COALESCE(caption, 'Photo') AS caption FROM files
      WHERE linked_type = 'check_event' AND linked_id = $1 AND deleted_at IS NULL AND status = 'uploaded' ORDER BY uploaded_at`, [ev.id]);
    const damage = await q(`SELECT d.id, d.description, d.severity,
        COALESCE((SELECT json_agg(json_build_object('id', f.id, 'mime_type', f.mime_type) ORDER BY f.uploaded_at) FROM files f
          WHERE f.linked_type = 'defect' AND f.linked_id = d.id AND f.deleted_at IS NULL AND f.status = 'uploaded'), '[]') AS files
      FROM defects d WHERE d.source_id = $1 ORDER BY d.created_at`, [ev.id]);
    const out = ev.type === 'out';
    const at = new Date(ev.occurred_at);
    const when = at.toLocaleString('en-US', { timeZone: config.timezone, weekday: 'short', month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    const src = (fid: string) => `/api/p/check/${ev.id}/f/${fid}?k=${k}`;
    const tile = (fid: string, mime: string, label: string, n: string, red = false) => {
      const media = mime.startsWith('image/') ? `<img loading="lazy" src="${src(fid)}" alt="${esc(label)}">` : mime.startsWith('video/') ? `<video controls preload="metadata" src="${src(fid)}"></video>` : `<div class="file">📄 File</div>`;
      return `<a class="tile${red ? ' red' : ''}" href="${src(fid)}" target="_blank" rel="noopener">${media}<div class="cap"><span class="n">${n}</span>${esc(label)}</div></a>`;
    };
    const sev = (s: string) => (s === 'critical' ? '🔴 UNSAFE' : s === 'major' ? '🟠 Major' : '🟡 Minor');
    const dmgCount = damage.reduce((a: number, d: any) => a + d.files.length, 0);
    const total = photos.length + dmgCount;
    let n = 0;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${out ? 'Check-out' : 'Check-in'} · Unit ${esc(ev.unit_number)}</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f1f5f9;color:#0f172a}
header{background:${out ? '#2563eb' : '#059669'};color:#fff;padding:18px 16px 16px}
header h1{margin:0;font-size:22px}header .sub{opacity:.9;font-size:14px;margin-top:4px}
.info{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;padding:12px 16px;background:#fff;border-bottom:1px solid #e2e8f0}
.info div{font-size:13px;color:#475569}.info b{display:block;color:#0f172a;font-size:15px}
main{padding:12px 16px 40px;max-width:1200px;margin:0 auto}
h2{font-size:16px;margin:18px 0 10px}.ok{color:#059669;font-weight:600;margin:14px 0}
.dmg{background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:10px 12px;margin-bottom:10px}.dmg p{margin:0 0 8px;font-weight:600}
.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
@media(min-width:700px){.grid{grid-template-columns:repeat(3,1fr)}}@media(min-width:1000px){.grid{grid-template-columns:repeat(4,1fr)}}
.tile{display:block;background:#fff;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;box-shadow:0 1px 2px rgba(0,0,0,.08)}
.tile.red{outline:2px solid #ef4444}
.tile img,.tile video{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:#e2e8f0}
.file{aspect-ratio:4/3;display:flex;align-items:center;justify-content:center;background:#e2e8f0}
.cap{padding:7px 9px;font-size:13px;font-weight:600}.n{display:inline-block;min-width:22px;color:#64748b;font-weight:500;margin-right:4px}
footer{text-align:center;color:#94a3b8;font-size:12px;padding:20px}
</style></head><body>
<header><h1>${out ? '🟦 CHECK-OUT' : '🟩 CHECK-IN'} — Unit ${esc(ev.unit_number)}</h1><div class="sub">${esc(when)} · ${total} photo${total === 1 ? '' : 's'}</div></header>
<section class="info">
<div>Driver<b>${esc(ev.driver_name)}</b></div>
<div>Truck<b>${esc([ev.unit_number, ev.make, ev.model].filter(Boolean).join(' · '))}</b></div>
${ev.company ? `<div>Company<b>${esc(ev.company)}</b></div>` : ''}
<div>Trailer<b>${ev.trailer_unit ? esc(ev.trailer_unit) : 'Bobtail'}</b></div>
<div>Odometer<b>${ev.odometer ? Math.round(Number(ev.odometer)).toLocaleString('en-US') + ' mi' : '—'}</b></div>
${ev.recorded_by && ev.recorded_by !== ev.driver_name ? `<div>Recorded by<b>${esc(ev.recorded_by)}</b></div>` : ''}
</section>
<main>
${damage.length ? `<h2>⚠️ Damage / problems (${damage.length})</h2>${damage.map((d: any) => `<div class="dmg"><p>${sev(d.severity)} — ${esc(d.description)}</p>${d.files.length ? `<div class="grid">${d.files.map((f: any) => tile(f.id, f.mime_type, 'Damage', String(++n), true)).join('')}</div>` : ''}</div>`).join('')}` : '<div class="ok">✅ No damage reported</div>'}
${ev.notes ? `<p>📝 ${esc(ev.notes)}</p>` : ''}
<h2>📷 Truck photos (${photos.length})</h2>
<div class="grid">${photos.map((p: any) => tile(p.id, p.mime_type, p.caption, String(++n))).join('')}</div>
${!photos.length ? '<p>No photos.</p>' : ''}
</main><footer>Atlantic Union · Fleet App — tap a photo to open it full size</footer></body></html>`;
    ctx.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' });
    ctx.res.end(html);
    ctx.handled = true;
  });
}
