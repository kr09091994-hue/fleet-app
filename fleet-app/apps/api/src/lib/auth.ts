// Authentication: opaque session tokens in an httpOnly cookie (hashed in DB), scrypt password/PIN hashing,
// account lockout after repeated failures.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { one, q } from './db.js';
import { config } from './config.js';
import { Ctx, HttpError, forbidden, setCookie } from './http.js';
import { can, effectivePermissions, Permission } from './permissions.js';

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
export const SESSION_COOKIE = 'fleet_session';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export async function hashSecret(secret: string) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(secret, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifySecret(secret: string, stored: string | null) {
  if (!stored) { await scrypt(secret, crypto.randomBytes(16), 64); return false; } // constant-ish time
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const key = await scrypt(secret, Buffer.from(saltB64, 'base64'), 64);
  const expected = Buffer.from(keyB64, 'base64');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Readable temporary password, e.g. "Truck-4821-Mile" (shown once to the admin, must be changed at first sign-in). */
export function tempPassword() {
  const words = ['Truck', 'Trailer', 'Diesel', 'Road', 'Fleet', 'Mile', 'Cargo', 'Route', 'Wheel', 'Brake', 'Union', 'Atlas'];
  const pick = () => words[crypto.randomInt(words.length)];
  return `${pick()}-${crypto.randomInt(1000, 9999)}-${pick()}`;
}

export function validatePassword(pw: string) {
  if (pw.length < 10) throw new HttpError(400, 'Password must be at least 10 characters.');
}
export function validatePin(pin: string) {
  if (!/^\d{6}$/.test(pin)) throw new HttpError(400, 'PIN must be exactly 6 digits.');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw new HttpError(400, 'PIN is too easy to guess.');
}

export async function createSession(ctx: Ctx, userId: string, isDriverOnly: boolean) {
  const token = crypto.randomBytes(32).toString('base64url');
  const days = isDriverOnly ? config.driverSessionDays : config.sessionDays;
  await q(
    `INSERT INTO sessions (user_id, token_hash, expires_at, ip, user_agent) VALUES ($1,$2, now() + ($3 || ' days')::interval, $4, $5)`,
    [userId, sha256(token), String(days), ctx.ip, String(ctx.req.headers['user-agent'] || '').slice(0, 300)],
  );
  setCookie(ctx.res, SESSION_COOKIE, token, { maxAgeSec: days * 86400, secure: config.appUrl.startsWith('https:') });
}

export async function destroySession(ctx: Ctx) {
  const token = ctx.cookies[SESSION_COOKIE];
  if (token) await q(`UPDATE sessions SET revoked_at = now() WHERE token_hash = $1`, [sha256(token)]);
  setCookie(ctx.res, SESSION_COOKIE, '', { maxAgeSec: 0, secure: config.appUrl.startsWith('https:') });
}

export async function loadSessionUser(ctx: Ctx) {
  const token = ctx.cookies[SESSION_COOKIE];
  if (!token) return null;
  const row = await one(
    `SELECT s.id AS session_id, u.id, u.name, u.email, u.phone,
            COALESCE((SELECT array_agg(role) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles,
            (SELECT d.id FROM drivers d WHERE d.user_id = u.id AND d.deleted_at IS NULL LIMIT 1) AS driver_id,
            (SELECT json_object_agg(p.section, p.level) FROM user_permissions p WHERE p.user_id = u.id) AS access,
            s.last_seen_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
        AND u.status = 'active' AND u.deleted_at IS NULL`,
    [sha256(token)],
  );
  if (!row) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60_000) {
    q(`UPDATE sessions SET last_seen_at = now() WHERE id = $1`, [row.session_id]).catch(() => {});
  }
  return { id: row.id, name: row.name, email: row.email, phone: row.phone, roles: row.roles, driverId: row.driver_id, sessionId: row.session_id, perms: effectivePermissions(row.roles, row.access) };
}

/** Throws 423 if locked; records failures; resets on success. */
export async function checkLogin(user: any, ok: boolean) {
  if (user?.locked_until && new Date(user.locked_until) > new Date()) {
    throw new HttpError(423, 'Account temporarily locked after too many failed attempts. Try again in 15 minutes or ask an admin to reset it.');
  }
  if (!user) return false;
  if (ok) {
    await q(`UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1`, [user.id]);
    return true;
  }
  await q(
    `UPDATE users SET failed_logins = failed_logins + 1,
            locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + ($3 || ' minutes')::interval ELSE NULL END
      WHERE id = $1`,
    [user.id, MAX_FAILED, String(LOCK_MINUTES)],
  );
  return false;
}

// ── Route guards ──
export function requireUser(ctx: Ctx) {
  if (!ctx.user) throw new HttpError(401, 'Please sign in.');
  return ctx.user;
}

/** Role permissions with the person's own section settings applied. */
const allowed = (u: { roles: string[]; perms?: Set<string> }, p: Permission) => (u.perms ? u.perms.has(p) : can(u.roles, p));

export const perm = (p: Permission) => (ctx: Ctx) => {
  const u = requireUser(ctx);
  if (!allowed(u, p)) throw forbidden();
};

export const anyPerm = (...ps: Permission[]) => (ctx: Ctx) => {
  const u = requireUser(ctx);
  if (!ps.some((p) => allowed(u, p))) throw forbidden();
};

export const hasPerm = (ctx: Ctx, p: Permission) => !!ctx.user && allowed(ctx.user, p);
