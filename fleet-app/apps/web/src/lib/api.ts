// API client. Sends the session cookie + the CSRF header the server requires on writes.
export class ApiError extends Error {
  constructor(public status: number, message: string, public fields?: Record<string, string>, public details?: any) { super(message); }
}

// "items.2.unit_cents" → "Line 3 price" — so the error banner says exactly which box is wrong.
const FIELD_NAMES: Record<string, string> = { unit_cents: 'price', amount_cents: 'amount', qty: 'qty', description: 'description', odometer: 'Odometer', vendor_id: 'Shop / vendor',
  invoice_number: 'Invoice #', invoice_date: 'Date', total_cents: 'Total', parts_cents: 'Parts', labor_cents: 'Labor', tax_cents: 'Tax', other_cents: 'Other', equipment_id: 'Unit',
  due_date: 'Due date', service_location: 'Where it was done', work_description: 'Work done', file_ids: 'Files' };
function fieldName(k: string) {
  const m = k.match(/^items\.(\d+)\.(\w+)$/);
  if (m) return `Line ${Number(m[1]) + 1} ${FIELD_NAMES[m[2]] || m[2]}`;
  return FIELD_NAMES[k] || k.replace(/_/g, ' ');
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = opts.method || (opts.body !== undefined ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Fleet-App': '1' },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your signal and try again.');
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new Event('fleet:unauthorized'));
    let msg = data?.error || `Request failed (${res.status})`;
    if (data?.fields && Object.keys(data.fields).length) msg += ' ' + Object.entries(data.fields).slice(0, 4).map(([k, v]) => `${fieldName(k)}: ${v}`).join(' · ');
    throw new ApiError(res.status, msg, data?.fields, data?.details);
  }
  return data as T;
}

export const get = <T = any>(p: string) => api<T>(p);
export const post = <T = any>(p: string, body: unknown = {}) => api<T>(p, { method: 'POST', body });
export const patch = <T = any>(p: string, body: unknown) => api<T>(p, { method: 'PATCH', body });
export const put = <T = any>(p: string, body: unknown) => api<T>(p, { method: 'PUT', body });
export const del = <T = any>(p: string) => api<T>(p, { method: 'DELETE' });

export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
}
