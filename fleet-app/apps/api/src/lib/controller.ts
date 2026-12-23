import { one } from './db.js';

/** The app's controller (the first admin account, or FLEET_CONTROLLER_USER_ID): the only one who sees deactivated users
 *  and sets each person's access per section. */
let controllerId: string | null = null;
export async function isController(ctx: any): Promise<boolean> {
  if (!ctx?.user) return false;
  if (process.env.FLEET_CONTROLLER_USER_ID) return ctx.user.id === process.env.FLEET_CONTROLLER_USER_ID;
  if (!controllerId) {
    const r = await one(`SELECT u.id FROM users u JOIN user_roles x ON x.user_id = u.id AND x.role = 'admin'
      WHERE u.deleted_at IS NULL AND u.status = 'active' ORDER BY u.created_at, u.id LIMIT 1`);
    controllerId = r?.id ?? null;
  }
  return ctx.user.id === controllerId;
}
