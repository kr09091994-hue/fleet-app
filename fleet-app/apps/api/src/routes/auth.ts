import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { checkLogin, createSession, destroySession, hashSecret, requireUser, validatePassword, validatePin, verifySecret } from '../lib/auth.js';
import { one, pool, q } from '../lib/db.js';
import { HttpError, Router, badRequest, rateLimit } from '../lib/http.js';
import { permissionsFor } from '../lib/permissions.js';
import { isController } from '../lib/controller.js';
import { getSettings } from '../services/settings.js';
import { emailEnabled, findInvite } from '../services/invites.js';

const normPhone = (p: string) => p.replace(/[^\d]/g, '').replace(/^1(\d{10})$/, '$1');

export function registerAuth(r: Router) {
  r.post('/api/auth/login', async (ctx) => {
    const b = z.object({ email: z.string().trim().min(3), password: z.string().min(1) }).parse(ctx.body);
    rateLimit(`login:${ctx.ip}`, 20, 15 * 60_000);
    rateLimit(`login:${b.email.toLowerCase()}`, 10, 15 * 60_000);
    const user = await one(`SELECT * FROM users WHERE lower(email) = lower($1) AND deleted_at IS NULL AND status = 'active'`, [b.email]);
    const ok = await verifySecret(b.password, user?.password_hash ?? null);
    if (!(await checkLogin(user, ok))) throw new HttpError(401, 'Email or password is incorrect.');
    const roles = (await q(`SELECT role FROM user_roles WHERE user_id = $1`, [user.id])).map((x) => x.role);
    await createSession(ctx, user.id, roles.length === 1 && roles[0] === 'driver');
    await audit(pool, { user: { id: user.id } as any, ip: ctx.ip }, 'users', user.id, 'login', null, null);
    return { ok: true };
  });

  // Drivers: phone number + 6-digit PIN (no email/password needed)
  r.post('/api/auth/pin-login', async (ctx) => {
    if (!(await getSettings()).driver_login_enabled) throw new HttpError(403, 'Driver sign-in is turned off. Ask dispatch to record your check-in.');
    const b = z.object({ phone: z.string().min(7), pin: z.string().min(4) }).parse(ctx.body);
    const phone = normPhone(b.phone);
    rateLimit(`pin:${ctx.ip}`, 20, 15 * 60_000);
    rateLimit(`pin:${phone}`, 8, 15 * 60_000);
    const user = await one(`SELECT * FROM users WHERE phone = $1 AND deleted_at IS NULL AND status = 'active'`, [phone]);
    const ok = await verifySecret(b.pin, user?.pin_hash ?? null);
    if (!(await checkLogin(user, ok))) throw new HttpError(401, 'Phone number or PIN is incorrect.');
    const roles = (await q(`SELECT role FROM user_roles WHERE user_id = $1`, [user.id])).map((x) => x.role);
    await createSession(ctx, user.id, roles.length === 1 && roles[0] === 'driver');
    await audit(pool, { user: { id: user.id } as any, ip: ctx.ip }, 'users', user.id, 'login', null, null, 'pin');
    return { ok: true };
  });

  // public: tells the sign-in page which sign-in options to show
  r.get('/api/auth/options', async () => ({ driverLogin: (await getSettings()).driver_login_enabled, emailEnabled: emailEnabled() }));

  // ── Email invitations ──
  r.get('/api/auth/invite/:token', async (ctx) => {
    rateLimit(`invite:${ctx.ip}`, 30, 15 * 60_000);
    const inv = await findInvite(ctx.params.token);
    if (!inv) throw new HttpError(404, 'This invitation link is not valid any more (used or expired). Ask your manager to resend it.');
    return { name: inv.name, email: inv.email };
  });
  r.post('/api/auth/invite/:token', async (ctx) => {
    rateLimit(`invite:${ctx.ip}`, 30, 15 * 60_000);
    const b = z.object({ password: z.string() }).parse(ctx.body);
    validatePassword(b.password);
    const inv = await findInvite(ctx.params.token);
    if (!inv) throw new HttpError(404, 'This invitation link is not valid any more (used or expired). Ask your manager to resend it.');
    await q(`UPDATE users SET password_hash = $2, must_change_password = false, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1`, [inv.user_id, await hashSecret(b.password)]);
    await q(`UPDATE user_invites SET used_at = now() WHERE id = $1`, [inv.id]);
    const roles = (await q(`SELECT role FROM user_roles WHERE user_id = $1`, [inv.user_id])).map((x) => x.role);
    await createSession(ctx, inv.user_id, roles.length === 1 && roles[0] === 'driver');
    await audit(pool, { user: { id: inv.user_id } as any, ip: ctx.ip }, 'users', inv.user_id, 'update', null, { invitation: 'accepted' });
    return { ok: true };
  });

  r.post('/api/auth/logout', async (ctx) => {
    if (ctx.user) await audit(pool, ctx, 'users', ctx.user.id, 'logout', null, null);
    await destroySession(ctx);
    return { ok: true };
  });

  r.get('/api/auth/me', async (ctx) => {
    if (!ctx.user) return { user: null };
    const u = ctx.user;
    const extra = await one(`SELECT notification_prefs, terminal_id, must_change_password FROM users WHERE id = $1`, [u.id]);
    const { perms, ...pub } = u;
    return { user: { ...pub, permissions: perms ? [...perms] : permissionsFor(u.roles), controller: await isController(ctx), notification_prefs: extra?.notification_prefs, terminal_id: extra?.terminal_id, mustChangePassword: !!extra?.must_change_password } };
  });

  r.post('/api/auth/change-password', async (ctx) => {
    const u = requireUser(ctx);
    const b = z.object({ current: z.string(), next: z.string() }).parse(ctx.body);
    const row = await one(`SELECT password_hash FROM users WHERE id = $1`, [u.id]);
    if (!(await verifySecret(b.current, row.password_hash))) throw badRequest('Current password is incorrect.');
    validatePassword(b.next);
    if (b.next === b.current) throw badRequest('Choose a new password, different from the temporary one.');
    await q(`UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now(), updated_by = $1 WHERE id = $1`, [u.id, await hashSecret(b.next)]);
    await q(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`, [u.id, u.sessionId]);
    await audit(pool, ctx, 'users', u.id, 'update', null, { password: 'changed' });
    return { ok: true };
  });

  r.post('/api/auth/change-pin', async (ctx) => {
    const u = requireUser(ctx);
    const b = z.object({ current: z.string(), next: z.string() }).parse(ctx.body);
    const row = await one(`SELECT pin_hash FROM users WHERE id = $1`, [u.id]);
    if (!(await verifySecret(b.current, row.pin_hash))) throw badRequest('Current PIN is incorrect.');
    validatePin(b.next);
    await q(`UPDATE users SET pin_hash = $2, updated_at = now(), updated_by = $1 WHERE id = $1`, [u.id, await hashSecret(b.next)]);
    await audit(pool, ctx, 'users', u.id, 'update', null, { pin: 'changed' });
    return { ok: true };
  });

  r.patch('/api/auth/preferences', async (ctx) => {
    const u = requireUser(ctx);
    const b = z.object({ email: z.boolean().optional(), inapp: z.boolean().optional(), muted: z.array(z.string()).optional() }).parse(ctx.body);
    const row = await one(`UPDATE users SET notification_prefs = notification_prefs || $2::jsonb WHERE id = $1 RETURNING notification_prefs`, [u.id, b]);
    return row;
  });
}

export { normPhone };
