// Audit trail: every create / update / soft-delete / status change / signature writes one append-only row.
import type { Db } from './db.js';
import type { Ctx } from './http.js';

const SKIP = new Set(['updated_at', 'updated_by', 'password_hash', 'pin_hash', 'token_hash']);

function strip(row: any) {
  if (!row) return row;
  const o: any = {};
  for (const [k, v] of Object.entries(row)) if (!SKIP.has(k)) o[k] = v;
  return o;
}

/** Only keep changed fields so the history reads "field: old → new". */
function diff(before: any, after: any) {
  if (!before || !after) return { before: strip(before), after: strip(after) };
  const b: any = {}, a: any = {};
  for (const k of Object.keys(after)) {
    if (SKIP.has(k)) continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) { b[k] = before[k]; a[k] = after[k]; }
  }
  return { before: b, after: a };
}

export async function audit(
  db: Db,
  ctx: Pick<Ctx, 'user' | 'ip'> | null,
  table: string,
  recordId: string | null,
  action: 'create' | 'update' | 'soft_delete' | 'restore' | 'status_change' | 'sign' | 'reopen' | 'login' | 'logout' | 'import' | 'sync',
  before: any,
  after: any,
  reason?: string | null,
) {
  const d = action === 'create' ? { before: null, after: strip(after) } : diff(before, after);
  if (action === 'update' && d.after && Object.keys(d.after).length === 0) return; // nothing changed
  await db.query(
    `INSERT INTO audit_log (table_name, record_id, action, changed_by, ip, reason, before, after)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [table, recordId, action, ctx?.user?.id ?? null, ctx?.ip ?? null, reason ?? null, d.before, d.after],
  );
}
