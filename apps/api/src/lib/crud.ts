// Generic insert / update / soft-delete with audit logging. Table and column names always come from code
// (validated by zod schemas), never from user input.
import { z } from 'zod';
import { audit } from './audit.js';
import { Db, one } from './db.js';
import { Ctx, notFound } from './http.js';

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad identifier ${s}`);
  return `"${s}"`;
};

export async function insertRow(db: Db, ctx: Pick<Ctx, 'user' | 'ip'> | null, table: string, data: Record<string, unknown>) {
  const row: Record<string, unknown> = { ...data };
  if (ctx?.user) { row.created_by ??= ctx.user.id; row.updated_by ??= ctx.user.id; }
  const cols = Object.keys(row).filter((k) => row[k] !== undefined);
  const sql = `INSERT INTO ${ident(table)} (${cols.map(ident).join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`;
  const created = await one(sql, cols.map((c) => row[c]), db);
  await audit(db, ctx, table, created.id, 'create', null, created);
  return created;
}

export async function getForUpdate(db: Db, table: string, id: string, includeDeleted = false) {
  const row = await one(`SELECT * FROM ${ident(table)} WHERE id = $1 ${includeDeleted ? '' : 'AND deleted_at IS NULL'} FOR UPDATE`, [id], db);
  if (!row) throw notFound();
  return row;
}

export async function updateRow(
  db: Db, ctx: Pick<Ctx, 'user' | 'ip'> | null, table: string, id: string, patch: Record<string, unknown>,
  opts: { action?: Parameters<typeof audit>[4]; reason?: string | null; before?: any } = {},
) {
  const before = opts.before ?? (await getForUpdate(db, table, id));
  const cols = Object.keys(patch).filter((k) => patch[k] !== undefined);
  if (!cols.length) return before;
  const sets = cols.map((c, i) => `${ident(c)} = $${i + 2}`);
  sets.push('updated_at = now()');
  if (ctx?.user) sets.push(`updated_by = '${ctx.user.id}'`);
  const after = await one(`UPDATE ${ident(table)} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...cols.map((c) => patch[c])], db);
  await audit(db, ctx, table, id, opts.action ?? 'update', before, after, opts.reason);
  return after;
}

export async function softDelete(db: Db, ctx: Ctx, table: string, id: string, reason?: string) {
  const before = await getForUpdate(db, table, id);
  const after = await one(
    `UPDATE ${ident(table)} SET deleted_at = now(), deleted_by = $2 WHERE id = $1 RETURNING *`, [id, ctx.user?.id ?? null], db);
  await audit(db, ctx, table, id, 'soft_delete', before, after, reason);
  return after;
}

export async function restoreRow(db: Db, ctx: Ctx, table: string, id: string) {
  const before = await getForUpdate(db, table, id, true);
  const after = await one(`UPDATE ${ident(table)} SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 RETURNING *`, [id], db);
  await audit(db, ctx, table, id, 'restore', before, after);
  return after;
}

// ── zod helpers ──
export const zId = z.string().uuid();
export const zOptStr = z.string().trim().max(5000).optional().nullable().transform((v) => (v === '' ? null : v));
export const zOptInt = z.union([z.number(), z.string()]).optional().nullable()
  .transform((v) => (v === '' || v === null || v === undefined ? null : Number(v)))
  .refine((v) => v === null || (Number.isFinite(v) && Number.isInteger(v)), 'Must be a whole number');
export const zOptNum = z.union([z.number(), z.string()]).optional().nullable()
  .transform((v) => (v === '' || v === null || v === undefined ? null : Number(v)))
  .refine((v) => v === null || Number.isFinite(v), 'Must be a number');
export const zOptDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional().nullable().or(z.literal('').transform(() => null));
export const zCents = z.number().int().min(0).max(100_000_000);

export function pageParams(query: Record<string, string>) {
  const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 500);
  const offset = Math.max(Number(query.offset) || 0, 0);
  return { limit, offset };
}
