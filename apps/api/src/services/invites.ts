// Email invitations: a one-time link that lets a new user set their own password.
import crypto from 'node:crypto';
import { config } from '../lib/config.js';
import { Db, one, q } from '../lib/db.js';
import { Ctx } from '../lib/http.js';
import { sendEmail } from '../lib/notify.js';

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const emailEnabled = () => !!config.email.resendApiKey;

/** Public address of the app: APP_URL, or the address this request came in on. */
export function appBase(ctx: Pick<Ctx, 'req'>) {
  if (config.appUrl && !/localhost|127\.0\.0\.1/.test(config.appUrl)) return config.appUrl.replace(/\/$/, '');
  const h = ctx.req.headers;
  const host = String(h['x-forwarded-host'] || h.host || 'localhost:4000');
  const proto = String(h['x-forwarded-proto'] || (host.startsWith('localhost') ? 'http' : 'https')).split(',')[0];
  return `${proto}://${host}`;
}

/** Creates a fresh invite (older ones stop working), emails it if email is set up, and returns the link. */
export async function createInvite(db: Db, ctx: Pick<Ctx, 'req' | 'user'>, userId: string) {
  const u = await one(`SELECT name, email FROM users WHERE id = $1`, [userId], db);
  if (!u?.email) throw new Error('This user has no email address.');
  await q(`UPDATE user_invites SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [userId], db);
  const token = crypto.randomBytes(24).toString('base64url');
  await q(`INSERT INTO user_invites (user_id, token_hash, expires_at, created_by) VALUES ($1, $2, now() + interval '7 days', $3)`, [userId, sha256(token), ctx.user?.id ?? null], db);
  const link = `${appBase(ctx)}/join?token=${token}`;
  let sent = false, error: string | null = null;
  if (emailEnabled()) {
    const inviter = ctx.user?.name ? esc(ctx.user.name) : 'Atlantic Union';
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#0f172a;max-width:520px">
      <h2 style="margin:0 0 12px">You're invited to the Atlantic Union Fleet App</h2>
      <p>Hi ${esc(u.name)},</p>
      <p>${inviter} added you to the Atlantic Union Fleet App. Click the button to choose your password and sign in.</p>
      <p style="margin:24px 0"><a href="${link}" style="background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Join and set my password</a></p>
      <p style="color:#475569;font-size:13px">Your sign-in email: <b>${esc(u.email)}</b><br>This link works once and expires in 7 days. If it expired, ask your manager to resend the invitation.</p>
    </div>`;
    try { await sendEmail(u.email, 'Your invitation to the Atlantic Union Fleet App', html); sent = true; }
    catch (e) { error = (e as Error).message.slice(0, 200); console.error('[invite]', error); }
  }
  return { link, sent, email: u.email as string, error };
}

export async function findInvite(token: string, db?: Db) {
  return one(`SELECT i.*, u.name, u.email FROM user_invites i JOIN users u ON u.id = i.user_id
    WHERE i.token_hash = $1 AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() AND u.deleted_at IS NULL AND u.status = 'active'`, [sha256(token)], db);
}
