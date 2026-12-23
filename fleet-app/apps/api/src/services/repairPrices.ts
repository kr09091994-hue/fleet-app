// Repair price check: put every invoice line into a category (tire, battery, oil change, labor…), compare its price with
// the market range and with what we paid before, and show which shops are cheap or expensive.
import { Db, one, pool, q } from '../lib/db.js';

export const CATEGORIES: { key: string; label: string; re?: RegExp; kind?: string }[] = [
  { key: 'labor_shop', label: 'Shop labor' },
  { key: 'labor_road', label: 'Road service labor' },
  { key: 'labor_flat', label: 'Labor (one total, no hours)' },
  { key: 'service_call', label: 'Road service call-out', re: /service call|call[- ]?out|road ?call|dispatch fee|trip charge|travel|mileage charge|portal to portal/i },
  { key: 'tow', label: 'Tow', re: /\btow(ing)?\b|wrecker|recovery/i },
  { key: 'oil_change', label: 'Oil change / PM service', re: /oil change|lube (service|job)|pm service|\bpm\b|preventive maint|oil (&|and) filter (change|service)/i },
  { key: 'fluids_filters', label: 'Oil, filters & fluids', re: /filter|\boil\b|coolant|antifreeze|grease|fluid|\bgal(lon)?s?\b/i },
  { key: 'tire_repair', label: 'Tire repair / mount', re: /tire repair|patch|plug|mount(ing)?|dismount|balance|valve stem|tire service/i },
  { key: 'tire_steer', label: 'Steer tire', re: /steer.*tire|tire.*steer/i },
  { key: 'tire_drive', label: 'Drive tire', re: /drive.*tire|tire.*drive/i },
  { key: 'tire_trailer', label: 'Trailer tire', re: /trailer.*tire|tire.*trailer/i },
  { key: 'tire', label: 'Tire', re: /\btires?\b|\d{3}\/\d{2}r22\.5|11r22\.5|11r24\.5|295\/75|285\/75/i },
  { key: 'battery', label: 'Battery', re: /batter(y|ies)|group 31|\bbatt\b/i },
  { key: 'alignment', label: 'Alignment', re: /align/i },
  { key: 'brake_chamber', label: 'Brake chamber', re: /brake chamber|brake chumber|chamber 30\/30|30\/30|spring brake/i },
  { key: 'brakes', label: 'Brakes (pads, drums, shoes)', re: /brake|drum|shoe|slack adjuster|rotor|pads?\b/i },
  { key: 'air_bag', label: 'Air bag (suspension)', re: /air ?bag|air spring/i },
  { key: 'dpf_clean', label: 'DPF cleaning', re: /dpf.*clean|clean.*dpf|regen.*service/i },
  { key: 'aftertreatment', label: 'DEF / DPF / sensors', re: /\bdef\b|\bdpf\b|\bscr\b|\begr\b|nox|doser|aftertreat|sensor/i },
  { key: 'electrical', label: 'Electrical / lights', re: /electric|wiring|light|lamp|alternator|starter|inverter|fuse|relay/i },
  { key: 'ac_heat', label: 'A/C & heater', re: /a\/c|\bac\b|air condition|freon|refrigerant|heater|compressor|apu/i },
  { key: 'suspension', label: 'Suspension / steering', re: /shock|suspension|steering|king ?pin|tie rod|drag link|leaf spring|u-?joint|driveline/i },
  { key: 'engine', label: 'Engine / cooling', re: /engine|radiator|coolant|water pump|turbo|injector|belt|hose|fan clutch|thermostat/i },
  { key: 'transmission', label: 'Transmission / clutch', re: /transmission|clutch|gear ?box|diff(erential)?/i },
  { key: 'body', label: 'Body / glass / mirrors', re: /windshield|glass|mirror|bumper|hood|fender|door|mud ?flap|deer guard/i },
  { key: 'shop_supplies', label: 'Shop supplies / fees', re: /shop suppl|environmental|disposal|haz|misc/i },
  { key: 'tax', label: 'Tax', re: /\btax\b/i },
  { key: 'other', label: 'Other' },
];
export const CAT_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]));

export function categorize(description: string, kind = 'part', serviceType?: string | null) {
  const d = description || '';
  if (kind === 'labor' && !/oil change|\bpm\b|align|tow/i.test(d)) return serviceType === 'road_service' ? 'labor_road' : 'labor_shop';
  for (const c of CATEGORIES) if (c.re && c.re.test(d)) return c.key;
  return kind === 'fee' ? 'shop_supplies' : 'other';
}

/** Items that are the same thing every time — only these are compared with what we paid before. */
const SAME_EACH_TIME = new Set(['labor_shop', 'labor_road', 'service_call', 'tow', 'oil_change', 'tire_steer', 'tire_drive', 'tire_trailer', 'tire', 'tire_repair', 'battery', 'alignment', 'brake_chamber', 'air_bag', 'dpf_clean']);
/** Fix categories that don't fit the price: a labor "rate" over $350 is a flat labor total, a $40 "oil change" is oil / a filter, a $50 "tire" is a repair. */
export function fixCategory(category: string, description: string, unit: number | null) {
  if (unit == null) return category;
  if ((category === 'labor_shop' || category === 'labor_road' || category === 'other') && /oil change|pm service|preventive maint/i.test(description || '') && unit >= 10000) return 'oil_change';
  if ((category === 'labor_shop' || category === 'labor_road') && unit > 35000) return 'labor_flat';
  if (category === 'oil_change' && (unit < 10000 || !/oil change|\bpm\b|service|lube|preventive/i.test(description || ''))) return 'fluids_filters';
  if (/^tire(_steer|_drive|_trailer)?$/.test(category) && unit < 15000) return 'tire_repair';
  return category;
}

export type Item = { category?: string | null; kind?: string | null; description: string; qty?: number | null; unit_cents?: number | null; amount_cents?: number | null };
const unitOf = (it: Item) => {
  const qty = Number(it.qty) > 0 ? Number(it.qty) : 1;
  if (it.unit_cents != null && it.unit_cents > 0) return it.unit_cents;
  if (it.amount_cents != null && it.amount_cents > 0) return Math.round(it.amount_cents / qty);
  return null;
};
const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/** Past prices per category: one row per line we paid (invoices + work-order parts), with the shop. */
async function history(db: Db = pool, excludeInvoiceId?: string | null) {
  const inv = await q(`SELECT it.category, it.description, it.qty, it.unit_cents, it.amount_cents, i.vendor_id, v.name AS vendor, i.invoice_date AS day, i.id AS invoice_id, i.invoice_number, e.unit_number
      FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id AND i.deleted_at IS NULL AND i.status <> 'rejected'
      JOIN vendors v ON v.id = i.vendor_id LEFT JOIN equipment e ON e.id = i.equipment_id
      WHERE ($1::uuid IS NULL OR i.id <> $1) AND it.kind <> 'other'`, [excludeInvoiceId ?? null], db);
  const wop = await q(`SELECT p.description, p.qty, p.unit_cost_cents, w.wo_number, w.completed_at AS day, e.unit_number
      FROM work_order_parts p JOIN work_orders w ON w.id = p.work_order_id AND w.deleted_at IS NULL LEFT JOIN equipment e ON e.id = w.equipment_id
      WHERE p.deleted_at IS NULL AND p.unit_cost_cents > 0`, [], db);
  const rows = inv.map((r: any) => { const unit = unitOf({ description: '', qty: Number(r.qty), unit_cents: r.unit_cents, amount_cents: r.amount_cents }); return { ...r, unit, category: fixCategory(r.category, r.description, unit) }; })
    .concat(wop.map((r: any) => ({ category: fixCategory(categorize(r.description, 'part'), r.description, r.unit_cost_cents), description: r.description, qty: Number(r.qty), unit: r.unit_cost_cents, vendor: 'Own shop (work order)', vendor_id: null, day: r.day, wo_number: r.wo_number, unit_number: r.unit_number })))
    .filter((r: any) => r.unit && r.unit > 0);
  return rows;
}

export async function benchmarks(db: Db = pool) {
  const rows = await q(`SELECT b.*, u.name AS updated_by_name FROM price_benchmarks b LEFT JOIN users u ON u.id = b.updated_by ORDER BY b.category`, [], db);
  return new Map(rows.map((r: any) => [r.category, r]));
}

/** Compare each line with the market range and our own past prices. verdict: high (negotiate) / fair / low (good price) / unknown. */
export async function checkItems(items: Item[], opts: { service_type?: string | null; vendor_id?: string | null; invoice_id?: string | null } = {}, db: Db = pool) {
  const bm = await benchmarks(db);
  const hist = await history(db, opts.invoice_id);
  const byCat = new Map<string, any[]>();
  for (const h of hist) { const a = byCat.get(h.category) || []; a.push(h); byCat.set(h.category, a); }
  let savings = 0;
  const out = items.map((it) => {
    const kind = it.kind || 'part';
    const unit = unitOf(it);
    const category = fixCategory(it.category && CAT_LABEL[it.category] ? it.category : categorize(it.description, kind, opts.service_type), it.description, unit);
    const qty = Number(it.qty) > 0 ? Number(it.qty) : 1;
    const b: any = bm.get(category);
    const past = (byCat.get(category) || []).map((h) => h.unit as number);
    const med = past.length >= 2 && SAME_EACH_TIME.has(category) ? median(past) : null;
    // Cheapest shop we used for this (average per shop, at least one line).
    const shops = new Map<string, number[]>();
    for (const h of byCat.get(category) || []) { const a = shops.get(h.vendor) || []; a.push(h.unit); shops.set(h.vendor, a); }
    const shopAvg = [...shops.entries()].map(([name, a]) => ({ name, avg: Math.round(a.reduce((x, y) => x + y, 0) / a.length), n: a.length })).sort((x, y) => x.avg - y.avg);
    let verdict: 'high' | 'fair' | 'low' | 'unknown' = 'unknown';
    let target: number | null = null;
    const reasons: string[] = [];
    if (category === 'labor_flat') reasons.push('labor total with no hours on the invoice — ask the shop how many hours');
    if (unit != null && kind !== 'other' && category !== 'tax') {
      if (b) {
        if (unit > b.high_cents) { verdict = 'high'; target = b.high_cents; reasons.push(`market ${money(b.low_cents)}–${money(b.high_cents)} ${b.unit}`); }
        else if (unit < b.low_cents) { verdict = 'low'; reasons.push(`below market ${money(b.low_cents)}–${money(b.high_cents)}`); }
        else { verdict = 'fair'; reasons.push(`within market ${money(b.low_cents)}–${money(b.high_cents)}`); }
      }
      if (med != null) {
        if (unit > med * 1.25) { verdict = 'high'; target = target == null ? med : Math.min(target, med); reasons.push(`you usually pay ${money(med)} (${past.length} times)`); }
        else if (verdict === 'unknown') { verdict = unit < med * 0.85 ? 'low' : 'fair'; reasons.push(`you usually pay ${money(med)} (${past.length} times)`); }
        else reasons.push(`you usually pay ${money(med)}`);
      }
    }
    const save = verdict === 'high' && target != null ? Math.max(0, Math.round((unit! - target) * qty)) : 0;
    savings += save;
    return { ...it, category, category_label: CAT_LABEL[category] || category, kind, qty, unit_cents: unit, verdict, reasons,
      market: b ? { low: b.low_cents, high: b.high_cents, unit: b.unit } : null, your_median: med, times: past.length,
      cheapest: shopAvg[0] && shopAvg.length > 1 && SAME_EACH_TIME.has(category) ? shopAvg[0] : null, possible_saving_cents: save };
  });
  return { items: out, possible_saving_cents: savings, high: out.filter((x) => x.verdict === 'high').length };
}
const money = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Whole picture: per category (market vs what we pay, cheapest / most expensive shop), per shop, and lines to negotiate. */
export async function overview(db: Db = pool) {
  const bm = await benchmarks(db);
  const hist = await history(db);
  const cats = new Map<string, any[]>();
  for (const h of hist) { const a = cats.get(h.category) || []; a.push(h); cats.set(h.category, a); }
  const keys = new Set<string>([...bm.keys(), ...cats.keys()]);
  const categories = [...keys].filter((k) => k !== 'tax').map((k) => {
    const rows = cats.get(k) || []; const b: any = bm.get(k);
    const units = rows.map((r) => r.unit as number);
    const shops = new Map<string, number[]>();
    for (const r of rows) { const a = shops.get(r.vendor) || []; a.push(r.unit); shops.set(r.vendor, a); }
    const sh = [...shops.entries()].map(([name, a]) => ({ name, avg: Math.round(a.reduce((x, y) => x + y, 0) / a.length), n: a.length })).sort((x, y) => x.avg - y.avg);
    return { category: k, label: b?.label || CAT_LABEL[k] || k, unit: b?.unit || 'each', market_low: b?.low_cents ?? null, market_high: b?.high_cents ?? null, source: b?.source ?? null,
      updated_by: b?.updated_by_name ?? null, times: rows.length, median: median(units), min: units.length ? Math.min(...units) : null, max: units.length ? Math.max(...units) : null,
      same_each_time: SAME_EACH_TIME.has(k), cheapest: SAME_EACH_TIME.has(k) ? sh[0] ?? null : null, most_expensive: SAME_EACH_TIME.has(k) && sh.length > 1 ? sh[sh.length - 1] : null, above_market: b ? rows.filter((r) => r.unit > b.high_cents).length : 0 };
  }).sort((a, b) => b.times - a.times || a.label.localeCompare(b.label));
  // Lines that were above the market or 25% over what we normally pay.
  const flagged: any[] = [];
  for (const [k, rows] of cats) {
    const b: any = bm.get(k); const med = rows.length >= 3 && SAME_EACH_TIME.has(k) ? median(rows.map((r) => r.unit)) : null;
    for (const r of rows) {
      const limit = Math.min(b ? b.high_cents : Infinity, med != null ? med * 1.25 : Infinity);
      if (Number.isFinite(limit) && r.unit > limit) flagged.push({ ...r, description: r.description, label: b?.label || CAT_LABEL[k] || k, limit: Math.round(limit), over_cents: Math.round((r.unit - (b && med != null ? Math.min(b.high_cents, med) : b ? b.high_cents : med!)) * (Number(r.qty) || 1)) });
    }
  }
  flagged.sort((a, b) => b.over_cents - a.over_cents);
  // Shops: what we spent, labor rate, how often they were above market.
  const vendors = await q(`SELECT v.id, v.name, count(DISTINCT i.id)::int AS invoices, COALESCE(sum(i.total_cents),0)::bigint AS spent_cents,
      max(i.invoice_date) AS last_date FROM vendors v JOIN invoices i ON i.vendor_id = v.id AND i.deleted_at IS NULL AND i.status <> 'rejected'
      WHERE v.deleted_at IS NULL GROUP BY v.id ORDER BY spent_cents DESC`, [], db);
  const shopRows = vendors.map((v: any) => {
    const lines = hist.filter((h) => h.vendor_id === v.id);
    const labor = lines.filter((h) => h.category === 'labor_shop' || h.category === 'labor_road').map((h) => h.unit);
    const high = lines.filter((h) => { const b: any = bm.get(h.category); return b && h.unit > b.high_cents; }).length;
    return { ...v, spent_cents: Number(v.spent_cents), lines: lines.length, labor_rate_cents: labor.length ? Math.round(labor.reduce((a, b) => a + b, 0) / labor.length) : null, above_market: high };
  });
  const missing = await one(`SELECT count(*)::int AS n FROM invoices i WHERE i.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM invoice_items it WHERE it.invoice_id = i.id)`, [], db);
  return { categories, vendors: shopRows, flagged: flagged.slice(0, 60), possible_saving_cents: flagged.reduce((a, f) => a + Math.max(0, f.over_cents), 0), invoices_without_lines: missing?.n ?? 0 };
}

/** Replace an invoice's lines. */
export async function saveItems(db: Db, invoiceId: string, items: Item[], serviceType?: string | null) {
  await db.query(`DELETE FROM invoice_items WHERE invoice_id = $1`, [invoiceId]);
  for (const it of items) {
    if (!it.description?.trim()) continue;
    const kind = ['part', 'labor', 'fee', 'other'].includes(it.kind || '') ? it.kind! : 'part';
    const category = it.category && CAT_LABEL[it.category] ? it.category : categorize(it.description, kind, serviceType);
    const qty = Number(it.qty) > 0 ? Number(it.qty) : 1;
    // Discounts / core credits are kept as minus lines.
    const unit = it.unit_cents != null && it.unit_cents !== 0 ? Math.round(it.unit_cents) : null;
    const amount = it.amount_cents != null && it.amount_cents !== 0 ? Math.round(it.amount_cents) : unit != null ? Math.round(unit * qty) : 0;
    await db.query(`INSERT INTO invoice_items (invoice_id, category, kind, description, qty, unit_cents, amount_cents) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [invoiceId, category, kind, it.description.trim().slice(0, 300), qty, unit, amount]);
  }
}
