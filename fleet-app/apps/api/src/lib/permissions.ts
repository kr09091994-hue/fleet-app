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

// ── Per-person access by section (set by the controller) ──
export type Level = 'none' | 'view' | 'edit';
export const SECTIONS: { key: string; label: string; help: string; view: Permission[]; edit: Permission[] }[] = [
  { key: 'checkin', label: '🚛 Check in / out', help: 'View: see everyone\'s check-ins. Edit: check trucks in and out.', view: ['checkin.viewAll'], edit: ['checkin.submit'] },
  { key: 'yard', label: '📋 Yard checks', help: 'View: past yard checks. Edit: do the daily yard check.', view: ['yard.view'], edit: ['yard.submit'] },
  { key: 'equipment', label: '🚚 Trucks & trailers', help: 'Edit: add / change units, status, plates, import data.', view: ['equipment.view'], edit: ['equipment.edit', 'import.run'] },
  { key: 'drivers', label: '👤 Drivers & medical cards', help: 'Edit: add / change drivers, contacts, medical cards.', view: ['drivers.view'], edit: ['drivers.edit'] },
  { key: 'defects', label: '⚠️ Defects', help: 'Edit: assign and close defects.', view: ['defects.viewAll'], edit: ['defects.resolve'] },
  { key: 'shop', label: '🔧 Shop & work orders', help: 'Edit: create / close work orders, vendors.', view: ['workorders.view'], edit: ['workorders.edit', 'workorders.reopen', 'vendors.edit'] },
  { key: 'pm', label: '🛢️ Oil changes, PM & inspections', help: 'Edit: record oil changes / PM, do inspections, change PM schedules.', view: ['pm.view'], edit: ['pm.inspect', 'pm.configure', 'inspections.reopen'] },
  { key: 'invoices', label: '🧾 Invoices, repair costs & fuel', help: 'Edit: enter, approve, change or delete invoices and costs, diesel prices.', view: ['invoices.view', 'costs.view'], edit: ['invoices.enter', 'invoices.approve', 'costs.manage'] },
  { key: 'safety', label: '🛡️ Safety: driving alerts, fault codes, performance', help: 'Edit: mark alerts as reviewed.', view: ['alerts.view'], edit: ['alerts.review'] },
  { key: 'documents', label: '📄 Documents', help: 'Edit: upload / change documents.', view: ['documents.view'], edit: ['documents.edit'] },
  { key: 'reports', label: '📊 Reports', help: 'See the reports pages.', view: ['reports.ops', 'reports.maintenance', 'reports.all'], edit: [] },
  { key: 'users', label: '👥 Users & settings', help: 'Add / change users (never admins or owners), app settings, audit log.', view: [], edit: ['users.managePartial', 'settings.manage', 'audit.view'] },
];
const LEVELS = ['none', 'view', 'edit'];
/** Roles that always get full access to the fleet sections, whatever is set per person. */
export const FULL_ACCESS_ROLES = ['owner', 'fleet_assistant'];

/** What the person's role gives in a section, before any per-person setting. */
export function roleLevel(roles: string[], key: string): Level {
  const s = SECTIONS.find((x) => x.key === key)!;
  if (s.edit.some((p) => can(roles, p))) return 'edit';
  if (s.view.some((p) => can(roles, p))) return 'view';
  return 'none';
}

/** Effective permissions: role permissions, then each per-person section setting replaces that section. */
export function effectivePermissions(roles: string[], overrides: Record<string, string> | null | undefined): Set<string> {
  const set = new Set<string>(permissionsFor(roles));
  if (roles.includes('owner')) return set;
  if (roles.includes('fleet_assistant')) {
    // Fleet assistants always have full access to every fleet section (users & settings stay with the role).
    for (const s of SECTIONS) if (s.key !== 'users') for (const p of [...s.view, ...s.edit]) set.add(p);
    return set;
  }
  for (const s of SECTIONS) {
    const lv = overrides?.[s.key];
    if (!lv || !LEVELS.includes(lv)) continue;
    for (const p of [...s.view, ...s.edit]) set.delete(p);
    if (lv === 'view' || lv === 'edit') for (const p of s.view) set.add(p);
    if (lv === 'edit') for (const p of s.edit) set.add(p);
  }
  return set;
}
