import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { perm } from '../lib/auth.js';
import { one, q } from '../lib/db.js';
import { Router, badRequest } from '../lib/http.js';
import { botUsername, checkinBotEnabled, checkinBotUsername, broadcast, chatHealth, newLinkCode, probeChats, oilStatus, summaryMessage, telegramEnabled } from '../integrations/telegram.js';

export function registerTelegram(r: Router) {
  r.get('/api/telegram', perm('settings.manage'), async (ctx) => {
    let code = (await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value;
    if (!code) code = await newLinkCode();
    if (ctx.query.probe && telegramEnabled()) await probeChats();
    const chats = (await q(`SELECT chat_id::text, name, linked_at, active FROM telegram_chats ORDER BY linked_at`)).map((c: any) => ({ ...c, health: chatHealth.get(c.chat_id) ?? null }));
    return { enabled: telegramEnabled(), bot: await botUsername(), linkCode: code, chats,
      checkin: { enabled: checkinBotEnabled(), bot: await checkinBotUsername(), chats: checkinBotEnabled() ? await q(`SELECT chat_id::text, name, linked_at, active FROM telegram_checkin_chats ORDER BY linked_at`) : [] } };
  });
  r.post('/api/telegram/code', perm('settings.manage'), async () => ({ linkCode: await newLinkCode() }));
  r.post('/api/telegram/test', perm('settings.manage'), async () => {
    if (!telegramEnabled()) throw badRequest('Add TELEGRAM_BOT_TOKEN in Railway first.');
    const sent = await broadcast(summaryMessage(await oilStatus()));
    if (!sent) throw badRequest('No linked chats yet. In Telegram, send your bot: /start ' + ((await one(`SELECT value FROM settings WHERE key = 'telegram_link_code'`))?.value ?? 'CODE'));
    return { sent };
  });
  r.post('/api/telegram/chats/:id/remove', perm('settings.manage'), async (ctx) => {
    const id = z.string().regex(/^-?\d+$/).parse(ctx.params.id);
    await q(`UPDATE ${ctx.query.bot === 'checkin' ? 'telegram_checkin_chats' : 'telegram_chats'} SET active = false WHERE chat_id = $1::bigint`, [id]);
    await audit(await import('../lib/db.js').then((m) => m.pool), ctx, 'telegram_chats', null, 'update', { chat_id: id, active: true }, { chat_id: id, active: false });
    return { ok: true };
  });
  r.get('/api/oil-status', perm('pm.view'), async () => oilStatus());
}
