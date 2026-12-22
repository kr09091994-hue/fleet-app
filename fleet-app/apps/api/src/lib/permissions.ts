// Permission matrix (design.md §6). Enforced on the server for every API call.
export type Role = 'owner' | 'driver' | 'yard' | 'fleet_assistant' | 'dispatcher' | 'mechanic' | 'manager' | 'admin';
export const ROLES: Role[] = ['owner', 'driver', 'yard', 'fleet_assistant', 'dispatcher', 'mechanic', 'manager', 'admin'];

const ALL: Role[] = [...ROLES];
const OFFICE: Role[] = ['owner', 'yard', 'fleet_assistant', 'dispatcher', 'mechanic', 'manager', 'admin'];

export const PERMISSIONS = {
  'checkin.submit': ['driver', 'yard', 'dispatcher', 'manager', 'admin', 'fleet_assistant'],
  'checkin.viewAll': ['dispatcher', 'mechanic', 'manager', 'admin', 'yard', 'fleet_assistant'],
  'board.view': OFFICE,
  'equipment.view': ALL,
  'equipment.edit': ['manager', 'admin', 'fleet_assistant'],
  'drivers.view': ['dispatcher', 'mechanic', 'manager', 'admin', 'yard', 'fleet_assistant'],
  'drivers.edit': ['manager', 'admin', 'fleet_assistant'],
  'vendors.edit': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'defects.report': ALL,
  'defects.viewAll': OFFICE,
  'defects.resolve': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'workorders.view': ['dispatcher', 'mechanic', 'manager', 'admin', 'fleet_assistant'],
  'workorders.edit': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'workorders.reopen': ['manager', 'admin', 'fleet_assistant'],
  'pm.view': ['dispatcher', 'mechanic', 'manager', 'admin', 'fleet_assistant'],
  'pm.inspect': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'pm.configure': ['manager', 'admin', 'fleet_assistant'],
  'inspections.reopen': ['manager', 'admin'],
  'yard.submit': ['yard', 'dispatcher', 'manager', 'admin', 'fleet_assistant'],
  'yard.view': OFFICE,
  'invoices.view': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'invoices.enter': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'invoices.approve': ['manager', 'admin', 'fleet_assistant'],
  // Edit or delete any invoice / bill / repair cost (also approved or paid ones). Owner always can.
  'costs.manage': ['manager', 'admin', 'fleet_assistant'],
  'costs.view': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'alerts.view': ['dispatcher', 'mechanic', 'manager', 'admin', 'fleet_assistant'],
  'alerts.review': ['dispatcher', 'manager', 'admin', 'fleet_assistant'],
  'documents.view': ['dispatcher', 'mechanic', 'manager', 'admin', 'fleet_assistant'],
  'documents.edit': ['manager', 'admin', 'fleet_assistant'],
  'reports.ops': ['dispatcher', 'manager', 'admin', 'fleet_assistant'],
  'reports.maintenance': ['mechanic', 'manager', 'admin', 'fleet_assistant'],
  'reports.all': ['manager', 'admin'],
  'users.manage': ['admin'],
  'users.managePartial': ['manager', 'admin'],
  'settings.manage': ['admin', 'manager'],
  'integrations.manage': ['admin'],
  'audit.view': ['manager', 'admin'],
  'import.run': ['admin', 'manager', 'fleet_assistant'],
} satisfies Record<string, Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(roles: string[], perm: Permission) {
  // The business owner can see and do everything in the app.
  if (roles.includes('owner')) return true;
  const allowed = PERMISSIONS[perm] as string[];
  return roles.some((r) => allowed.includes(r));
}

export function permissionsFor(roles: string[]) {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(roles, p));
}
