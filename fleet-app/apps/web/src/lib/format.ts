export const TZ = 'America/Chicago';

export const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? '—' : (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export const toCents = (dollars: string | number | null | undefined) => {
  if (dollars === null || dollars === undefined || dollars === '') return 0;
  const n = Number(String(dollars).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
export const fromCents = (c: number | null | undefined) => (c ? (c / 100).toFixed(2) : '');

export const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-US'));
export const miles = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${Number(n).toLocaleString('en-US')} mi`);

export function dateTime(v: string | Date | null | undefined) {
  if (!v) return '—';
  return new Date(v).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function date(v: string | Date | null | undefined) {
  if (!v) return '—';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return new Date(v).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' });
}
export function ago(v: string | Date | null | undefined) {
  if (!v) return '—';
  const s = (Date.now() - new Date(v).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return date(v);
}
export function duration(hours: number | null | undefined) {
  if (hours === null || hours === undefined) return '—';
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 48) return `${Math.floor(hours)}h ${Math.round((hours % 1) * 60)}m`;
  return `${Math.floor(hours / 24)}d ${Math.round(hours % 24)}h`;
}
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
export const daysFromToday = (n: number) => new Date(Date.now() + n * 86400_000).toLocaleDateString('en-CA', { timeZone: TZ });

export const LABELS: Record<string, string> = {
  tractor: 'Tractor', straight_truck: 'Straight truck', trailer: 'Trailer', reefer: 'Reefer', other: 'Other',
  active: 'Active', in_shop: 'In shop', oos: 'Out of service', parked: 'Parked / home time', inactive: 'Inactive', sold: 'Sold', terminated: 'Terminated',
  owned: 'Owned', leased: 'Leased', owner_operator: 'Owner-operator',
  open: 'Open', assigned: 'Assigned', in_repair: 'In repair', repaired: 'Repaired', closed: 'Closed', no_repair_needed: 'No repair needed',
  in_progress: 'In progress', waiting_parts: 'Waiting on parts', completed: 'Completed', cancelled: 'Cancelled',
  critical: 'Critical', major: 'Major', minor: 'Minor', urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low', medium: 'Medium',
  ok: 'OK', due_soon: 'Due soon', overdue: 'Overdue', unknown: 'Needs baseline',
  submitted: 'To approve', approved: 'Approved', rejected: 'Rejected', paid: 'Paid',
  new: 'New', reviewed: 'Reviewed', actioned: 'Actioned', dismissed: 'Dismissed',
  out: 'Out', in: 'In', in_yard: 'In yard', draft: 'Draft', signed: 'Signed', pass: 'Pass', fail: 'Fail', na: 'N/A',
  checkout: 'Check-out', checkin: 'Check-in', yard: 'Yard check', inspection: 'Inspection', samsara_dvir: 'Samsara DVIR', fault_code: 'Fault code', manual: 'Manual', alert: 'Alert', defect: 'Defect', pm: 'PM',
  safety: 'Safety', fault: 'Engine fault', geofence: 'Geofence', hos: 'HOS', dvir: 'DVIR', fuel: 'Fuel', device: 'Device',
  valid: 'Valid', expiring: 'Expiring', expired: 'Expired', no_expiry: 'No expiry',
  owner: 'Owner', driver: 'Driver', fleet_assistant: 'Fleet assistant', dispatcher: 'Dispatcher', mechanic: 'Mechanic', manager: 'Manager', admin: 'Admin', present: 'Present', missing: 'Missing', unexpected: 'Not on list',
  good: 'Good', damage: 'Damage', needs_attention: 'Needs attention', coaching: 'Coaching', work_order: 'Work order', none: 'No action',
};
export const label = (v: string | null | undefined) => (v ? LABELS[v] ?? v.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—');

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }));

/** "5155286658" -> "(515) 528-6658"; anything else is shown as typed. */
export const phone = (p?: string | null) => {
  if (!p) return '';
  const d = String(p).replace(/\D/g, '').replace(/^1(\d{10})$/, '$1');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(p);
};
export const DRIVER_TYPES: Record<string, string> = { company: 'Company driver', owner_operator: 'Owner-operator', lease: 'Lease', team: 'Team drivers', solo: 'Solo driver' };
