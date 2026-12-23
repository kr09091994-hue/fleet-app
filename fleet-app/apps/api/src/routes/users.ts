import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { hasPerm, hashSecret, perm, anyPerm, tempPassword, validatePassword, validatePin } from '../lib/auth.js';
import { insertRow, updateRow, zOptStr } from '../lib/crud.js';
import { one, q, tx } from '../lib/db.js';
import { Router, badRequest, forbidden } from '../lib/http.js';
import { FULL_ACCESS_ROLES, ROLES, SECTIONS, roleLevel } from '../lib/permissions.js';
import { isController } from '../lib/controller.js';
import { normPhone } from './auth.js';
import { createInvite } from '../services/invites.js';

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
  /** How an office user gets access: emailed invitation link, or a temporary password shown to the admin. */
  access: z.enum(['invite', 'temp']).optional(),
});

const PUBLIC = `u.id, u.name, u.email, u.phone, u.status, u.last_login_at, u.locked_until, u.terminal_id, u.created_at,
  COALESCE((SELECT array_agg(role ORDER BY role) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles,
  (u.password_hash IS NOT NULL) AS has_password, (u.pin_hash IS NOT NULL) AS has_pin, u.must_change_password,
  (SELECT max(i.created_at) FROM user_invites i WHERE i.user_id = u.id AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()) AS invite_pending_since`;

async function guardHidden(ctx: any, id: string, db?: any) {
  if (await isController(ctx)) return;
  const u = await one(`SELECT status FROM users WHERE id = $1`, [id], db);
  if (u?.status === 'inactive') throw badRequest('User not found.');
}

/** Managers may manage only non-admin, non-manager users. */
function guardRoles(ctx: any, roles: string[]) {
  if (hasPerm(ctx, 'users.manage')) return;
  if (roles.some((r) => r === 'admin' || r === 'manager' || r === 'owner')) throw forbidden('Only an owner or admin can grant owner, manager or admin roles.');
}

export function registerUsers(r: Router) {
  r.get('/api/users', anyPerm('users.managePartial', 'workorders.edit', 'defects.resolve'), async (ctx) => {
    const full = hasPerm(ctx, 'users.managePartial');
    const hide = (await isController(ctx)) ? '' : `AND u.status <> 'inactive'`;
    const rows = await q(`SELECT ${PUBLIC} FROM users u WHERE u.deleted_at IS NULL ${hide} ${ctx.query.role ? `AND EXISTS (SELECT 1 FROM user_roles x WHERE x.user_id = u.id AND x.role = $1)` : ''} ORDER BY u.name`, ctx.query.role ? [ctx.query.role] : []);
    return full ? rows : rows.map((x) => ({ id: x.id, name: x.name, roles: x.roles, status: x.status }));
  });

  r.post('/api/users', perm('users.managePartial'), async (ctx) => {
    const b = userSchema.parse(ctx.body);
    guardRoles(ctx, b.roles);
    if (!b.email && !b.phone) throw badRequest('Enter an email (office staff) or phone (drivers).');
    if (b.password) validatePassword(b.password);
    if (b.pin) validatePin(b.pin);
    // Office users with no password typed get a temporary one. Either way they must choose their own at first sign-in.
    const access = b.password ? 'password' : b.email ? (b.access ?? 'invite') : 'none';
    const temp = access === 'temp' ? tempPassword() : null;
    const pw = b.password || temp;
    return tx(async (db) => {
      const u = await insertRow(db, ctx, 'users', {
        name: b.name, email: b.email ?? null, phone: b.phone ? normPhone(b.phone) : null, status: b.status ?? 'active', terminal_id: b.terminal_id ?? null,
        password_hash: pw ? await hashSecret(pw) : null, pin_hash: b.pin ? await hashSecret(b.pin) : null, must_change_password: !!temp,
      });
      for (const role of b.roles) await db.query(`INSERT INTO user_roles (user_id, role) VALUES ($1,$2)`, [u.id, role]);
      await audit(db, ctx, 'users', u.id, 'update', { roles: [] }, { roles: b.roles });
      if (b.roles.includes('driver') && b.create_driver_profile !== false) {
        const existing = b.phone ? await one(`SELECT id FROM drivers WHERE phone = $1 AND user_id IS NULL AND deleted_at IS NULL`, [normPhone(b.phone)], db) : null;
        if (existing) await updateRow(db, ctx, 'drivers', existing.id, { user_id: u.id });
        else await insertRow(db, ctx, 'drivers', { user_id: u.id, name: b.name, phone: b.phone ? normPhone(b.phone) : null, terminal_id: b.terminal_id ?? null });
      }
      const invite = access === 'invite' ? await createInvite(db, ctx, u.id) : null;
      const saved = await one(`SELECT ${PUBLIC} FROM users u WHERE u.id = $1`, [u.id], db);
      return { ...saved, temp_password: temp ?? undefined, invite: invite ?? undefined };
    });
  });

  r.patch('/api/users/:id', perm('users.managePartial'), async (ctx) => {
    const b = userSchema.partial().parse(ctx.body);
    await guardHidden(ctx, ctx.params.id);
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
      if (b.password) { patch.password_hash = await hashSecret(b.password); patch.must_change_password = false; }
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

  // New temporary password (shown once). The user must pick their own at next sign-in.
  r.post('/api/users/:id/reset-password', perm('users.managePartial'), async (ctx) => {
    await guardHidden(ctx, ctx.params.id);
    return tx(async (db) => {
      const current = (await q(`SELECT role FROM user_roles WHERE user_id = $1`, [ctx.params.id], db)).map((x) => x.role);
      guardRoles(ctx, current);
      const target = await one(`SELECT email FROM users WHERE id = $1 AND deleted_at IS NULL`, [ctx.params.id], db);
      if (!target) throw badRequest('User not found.');
      if (!target.email) throw badRequest('Add an email for this user first (it is their sign-in).');
      const temp = tempPassword();
      await updateRow(db, ctx, 'users', ctx.params.id, { password_hash: await hashSecret(temp), must_change_password: true, failed_logins: 0, locked_until: null });
      await db.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [ctx.params.id]);
      return { temp_password: temp };
    });
  });

  // (Re)send the email invitation. Older links stop working.
  r.post('/api/users/:id/invite', perm('users.managePartial'), async (ctx) => {
    await guardHidden(ctx, ctx.params.id);
    return tx(async (db) => {
      const current = (await q(`SELECT role FROM user_roles WHERE user_id = $1`, [ctx.params.id], db)).map((x) => x.role);
      guardRoles(ctx, current);
      const u = await one(`SELECT email, password_hash FROM users WHERE id = $1 AND deleted_at IS NULL`, [ctx.params.id], db);
      if (!u) throw badRequest('User not found.');
      if (!u.email) throw badRequest('Add an email for this user first.');
      return createInvite(db, ctx, ctx.params.id);
    });
  });

  // Per-person access by section. Only the controller can see or change it.
  r.get('/api/users/:id/access', perm('users.managePartial'), async (ctx) => {
    if (!(await isController(ctx))) throw forbidden('Only the app controller sets access.');
    const roles = (await q(`SELECT role FROM user_roles WHERE user_id = $1`, [ctx.params.id])).map((x) => x.role);
    const rows = await q(`SELECT section, level FROM user_permissions WHERE user_id = $1`, [ctx.params.id]);
    const set = Object.fromEntries(rows.map((x) => [x.section, x.level]));
    return {
      full_access: roles.some((r) => FULL_ACCESS_ROLES.includes(r)),
      sections: SECTIONS.map((s) => ({ key: s.key, label: s.label, help: s.help, has_view: s.view.length > 0, has_edit: s.edit.length > 0,
        role_level: roleLevel(roles, s.key), level: set[s.key] ?? null })),
    };
  });

  r.put('/api/users/:id/access', perm('users.managePartial'), async (ctx) => {
    if (!(await isController(ctx))) throw forbidden('Only the app controller sets access.');
    if (ctx.params.id === ctx.user!.id) throw badRequest('You always keep full access.');
    const b = z.record(z.string(), z.enum(['none', 'view', 'edit', 'default'])).parse(ctx.body);
    const keys = new Set(SECTIONS.map((s) => s.key));
    return tx(async (db) => {
      const before = await q(`SELECT section, level FROM user_permissions WHERE user_id = $1`, [ctx.params.id], db);
      for (const [k, v] of Object.entries(b)) {
        if (!keys.has(k)) continue;
        if (v === 'default') await db.query(`DELETE FROM user_permissions WHERE user_id = $1 AND section = $2`, [ctx.params.id, k]);
        else await db.query(`INSERT INTO user_permissions (user_id, section, level, updated_by) VALUES ($1,$2,$3,$4)
          ON CONFLICT (user_id, section) DO UPDATE SET level = EXCLUDED.level, updated_at = now(), updated_by = EXCLUDED.updated_by`, [ctx.params.id, k, v, ctx.user!.id]);
      }
      const after = await q(`SELECT section, level FROM user_permissions WHERE user_id = $1`, [ctx.params.id], db);
      await audit(db, ctx, 'users', ctx.params.id, 'update', { access: before }, { access: after });
      return { ok: true };
    });
  });

  r.post('/api/users/:id/unlock', perm('users.managePartial'), async (ctx) => {
    await guardHidden(ctx, ctx.params.id);
    return tx((db) => updateRow(db, ctx, 'users', ctx.params.id, { failed_logins: 0, locked_until: null }).then(() => ({ ok: true })));
  });
}
