import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { hasPerm, hashSecret, perm, anyPerm, validatePassword, validatePin } from '../lib/auth.js';
import { insertRow, updateRow, zOptStr } from '../lib/crud.js';
import { one, q, tx } from '../lib/db.js';
import { Router, badRequest, forbidden } from '../lib/http.js';
import { ROLES } from '../lib/permissions.js';
import { normPhone } from './auth.js';

const userSchema = z.object({
  name: z.string().trim().min(2),
  email: zOptStr.refine((v) => !v || /^\S+@\S+\.\S+$/.test(v), 'Invalid email'),
  phone: zOptStr,
  roles: z.array(z.enum(ROLES as [string, ...string[]])).min(1, 'Pick at least one role'),
  status: z.enum(['active', 'inactive']).optional(),
  terminal_id: z.string().uuid().optional().nullable(),
  password: z.string().optional(),
  pin: z.string().optional(),
  create_driver_profile: z.boolean().optional(),
});

const PUBLIC = `u.id, u.name, u.email, u.phone, u.status, u.last_login_at, u.locked_until, u.terminal_id, u.created_at,
  COALESCE((SELECT array_agg(role ORDER BY role) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles,
  (u.password_hash IS NOT NULL) AS has_password, (u.pin_hash IS NOT NULL) AS has_pin`;

/** Managers may manage only non-admin, non-manager users. */
function guardRoles(ctx: any, roles: string[]) {
  if (hasPerm(ctx, 'users.manage')) return;
  if (roles.some((r) => r === 'admin' || r === 'manager')) throw forbidden('Only an admin can grant manager or admin roles.');
}

export function registerUsers(r: Router) {
  r.get('/api/users', anyPerm('users.managePartial', 'workorders.edit', 'defects.resolve'), async (ctx) => {
    const full = hasPerm(ctx, 'users.managePartial');
    const rows = await q(`SELECT ${PUBLIC} FROM users u WHERE u.deleted_at IS NULL ${ctx.query.role ? `AND EXISTS (SELECT 1 FROM user_roles x WHERE x.user_id = u.id AND x.role = $1)` : ''} ORDER BY u.name`, ctx.query.role ? [ctx.query.role] : []);
    return full ? rows : rows.map((x) => ({ id: x.id, name: x.name, roles: x.roles, status: x.status }));
  });

  r.post('/api/users', perm('users.managePartial'), async (ctx) => {
    const b = userSchema.parse(ctx.body);
    guardRoles(ctx, b.roles);
    if (!b.email && !b.phone) throw badRequest('Enter an email (office staff) or phone (drivers).');
    if (b.password) validatePassword(b.password);
    if (b.pin) validatePin(b.pin);
    return tx(async (db) => {
      const u = await insertRow(db, ctx, 'users', {
        name: b.name, email: b.email ?? null, phone: b.phone ? normPhone(b.phone) : null, status: b.status ?? 'active', terminal_id: b.terminal_id ?? null,
        password_hash: b.password ? await hashSecret(b.password) : null, pin_hash: b.pin ? await hashSecret(b.pin) : null,
      });
      for (const role of b.roles) await db.query(`INSERT INTO user_roles (user_id, role) VALUES ($1,$2)`, [u.id, role]);
      await audit(db, ctx, 'users', u.id, 'update', { roles: [] }, { roles: b.roles });
      if (b.roles.includes('driver') && b.create_driver_profile !== false) {
        const existing = b.phone ? await one(`SELECT id FROM drivers WHERE phone = $1 AND user_id IS NULL AND deleted_at IS NULL`, [normPhone(b.phone)], db) : null;
        if (existing) await updateRow(db, ctx, 'drivers', existing.id, { user_id: u.id });
        else await insertRow(db, ctx, 'drivers', { user_id: u.id, name: b.name, phone: b.phone ? normPhone(b.phone) : null, terminal_id: b.terminal_id ?? null });
      }
      return one(`SELECT ${PUBLIC} FROM users u WHERE u.id = $1`, [u.id], db);
    });
  });

  r.patch('/api/users/:id', perm('users.managePartial'), async (ctx) => {
    const b = userSchema.partial().parse(ctx.body);
    return tx(async (db) => {
      const current = (await q(`SELECT role FROM user_roles WHERE user_id = $1`, [ctx.params.id], db)).map((x) => x.role);
      guardRoles(ctx, current);
      if (b.roles) guardRoles(ctx, b.roles);
      if (b.password) validatePassword(b.password);
      if (b.pin) validatePin(b.pin);
      if (ctx.params.id === ctx.user!.id && b.status === 'inactive') throw badRequest('You cannot deactivate yourself.');
      const patch: any = {};
      for (const k of ['name', 'email', 'status', 'terminal_id'] as const) if (b[k] !== undefined) patch[k] = b[k];
      if (b.phone !== undefined) patch.phone = b.phone ? normPhone(b.phone) : null;
      if (b.password) patch.password_hash = await hashSecret(b.password);
      if (b.pin) patch.pin_hash = await hashSecret(b.pin);
      if (b.password || b.pin) { patch.failed_logins = 0; patch.locked_until = null; }
      await updateRow(db, ctx, 'users', ctx.params.id, patch);
      if (b.roles) {
        await db.query(`DELETE FROM user_roles WHERE user_id = $1`, [ctx.params.id]);
        for (const role of b.roles) await db.query(`INSERT INTO user_roles (user_id, role) VALUES ($1,$2)`, [ctx.params.id, role]);
        await audit(db, ctx, 'users', ctx.params.id, 'update', { roles: current }, { roles: b.roles });
      }
      if (b.status === 'inactive' || b.password || b.pin) {
        await db.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [ctx.params.id]);
      }
      return one(`SELECT ${PUBLIC} FROM users u WHERE u.id = $1`, [ctx.params.id], db);
    });
  });

  r.post('/api/users/:id/unlock', perm('users.managePartial'), async (ctx) => {
    return tx((db) => updateRow(db, ctx, 'users', ctx.params.id, { failed_logins: 0, locked_until: null }).then(() => ({ ok: true })));
  });
}
