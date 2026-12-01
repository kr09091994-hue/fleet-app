// Permission matrix (design.md §6). Enforced on the server for every API call.
export type Role = 'driver' | 'yard' | 'dispatcher' | 'mechanic' | 'manager' | 'admin';
export const ROLES: Role[] = ['driver', 'yard', 'dispatcher', 'mechanic', 'manager', 'admin'];

const ALL: Role[] = [...ROLES];
const OFFICE: Role[] = ['yard', 'dispatcher', 'mechanic', 'manager', 'admin'];

export const PERMISSIONS = {
  'checkin.submit': ['driver', 'yard', 'dispatcher', 'manager', 'admin'],
  'checkin.viewAll': ['dispatcher', 'mechanic', 'manager', 'admin', 'yard'],
  'board.view': OFFICE,
  'equipment.view': ALL,
  'equipment.edit': ['manager', 'admin'],
  'drivers.view': ['dispatcher', 'mechanic', 'manager', 'admin', 'yard'],
  'drivers.edit': ['manager', 'admin'],
  'vendors.edit': ['mechanic', 'manager', 'admin'],
  'defects.report': ALL,
  'defects.viewAll': OFFICE,
  'defects.resolve': ['mechanic', 'manager', 'admin'],
  'workorders.view': ['dispatcher', 'mechanic', 'manager', 'admin'],
  'workorders.edit': ['mechanic', 'manager', 'admin'],
  'workorders.reopen': ['manager', 'admin'],
  'pm.view': ['dispatcher', 'mechanic', 'manager', 'admin'],
  'pm.inspect': ['mechanic', 'manager', 'admin'],
  'pm.configure': ['manager', 'admin'],
  'inspections.reopen': ['manager', 'admin'],
  'yard.submit': ['yard', 'dispatcher', 'manager', 'admin'],
  'yard.view': OFFICE,
  'invoices.view': ['mechanic', 'manager', 'admin'],
  'invoices.enter': ['mechanic', 'manager', 'admin'],
  'invoices.approve': ['manager', 'admin'],
  'costs.view': ['mechanic', 'manager', 'admin'],
  'alerts.view': ['dispatcher', 'mechanic', 'manager', 'admin'],
  'alerts.review': ['dispatcher', 'manager', 'admin'],
  'documents.view': ['dispatcher', 'mechanic', 'manager', 'admin'],
  'documents.edit': ['manager', 'admin'],
  'reports.ops': ['dispatcher', 'manager', 'admin'],
  'reports.maintenance': ['mechanic', 'manager', 'admin'],
  'reports.all': ['manager', 'admin'],
  'users.manage': ['admin'],
  'users.managePartial': ['manager', 'admin'],
  'settings.manage': ['admin', 'manager'],
  'integrations.manage': ['admin'],
  'audit.view': ['manager', 'admin'],
  'import.run': ['admin', 'manager'],
} satisfies Record<string, Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(roles: string[], perm: Permission) {
  const allowed = PERMISSIONS[perm] as string[];
  return roles.some((r) => allowed.includes(r));
}

export function permissionsFor(roles: string[]) {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(roles, p));
}
