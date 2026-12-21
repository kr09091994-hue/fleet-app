// Notifications: in-app rows + optional email (Resend HTTP API). Deduped so the same reminder isn't sent twice.
import { config } from './config.js';
import { Db, pool, q } from './db.js';
import type { Role } from './permissions.js';

export type NotifyInput = {
  type: string;
  title: string;
  body?: string;
  link?: string;
  dedupeKey?: string;
  email?: boolean;
};

export async function notifyUsers(userIds: string[], n: NotifyInput, db: Db = pool) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return 0;
  const rows = await q<{ id: string; user_id: string }>(
    `INSERT INTO notifications (user_id, type, title, body, link, dedupe_key)
     SELECT u, $2, $3, $4, $5, $6 FROM unnest($1::uuid[]) AS u
     ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
     RETURNING id, user_id`,
    [ids, n.type, n.title, n.body ?? null, n.link ?? null, n.dedupeKey ?? null],
    db,
  );
  if (n.email && rows.length) {
    // fire-and-forget after commit-ish; failures are logged, never block the user's action
    setTimeout(() => sendEmails(rows.map((r) => r.user_id), n).catch((e) => console.error('[email]', e.message)), 0);
  }
  return rows.length;
}

export async function usersWithRoles(roles: Role[], db: Db = pool) {
  const rows = await q<{ id: string }>(
    `SELECT DISTINCT u.id FROM users u JOIN user_roles r ON r.user_id = u.id
      WHERE r.role = ANY($1::text[]) AND u.status = 'active' AND u.deleted_at IS NULL`,
    [roles],
    db,
  );
  return rows.map((r) => r.id);
}

export async function notifyRoles(roles: Role[], n: NotifyInput, db: Db = pool) {
  // Fleet assistants do day-to-day fleet work, so they get the same alerts as managers and mechanics.
  let all: Role[] = roles.some((r) => r === 'manager' || r === 'mechanic') && !roles.includes('fleet_assistant') ? [...roles, 'fleet_assistant'] : roles;
  // The owner gets whatever managers and admins get.
  if (all.some((r) => r === 'manager' || r === 'admin') && !all.includes('owner')) all = [...all, 'owner'];
  return notifyUsers(await usersWithRoles(all, db), n, db);
}

export async function sendEmail(to: string, subject: string, html: string) {
  if (!config.email.resendApiKey) {
    console.log(`[email:dev] to=${to} subject="${subject}"`);
    return;
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.email.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.email.from, to, subject, html }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

async function sendEmails(userIds: string[], n: NotifyInput) {
  const users = await q<{ email: string; prefs: any }>(
    `SELECT email, notification_prefs AS prefs FROM users WHERE id = ANY($1::uuid[]) AND email IS NOT NULL`,
    [userIds],
  );
  for (const u of users) {
    if (u.prefs?.email === false) continue;
    if (Array.isArray(u.prefs?.muted) && u.prefs.muted.includes(n.type)) continue;
    const link = n.link ? `${config.appUrl}${n.link}` : config.appUrl;
    await sendEmail(u.email, n.title,
      `<p>${esc(n.body || n.title)}</p><p><a href="${esc(link)}">Open in Fleet App</a></p>`);
  }
}
