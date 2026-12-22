// AI invoice reader: sends a PDF or photo of an invoice / bill to Claude and gets the fields back as JSON.
// Needs the Railway variable ANTHROPIC_API_KEY (or CLAUDE_API_KEY). Optional: AI_MODEL.
const KEY = () => process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY || '';
export const aiEnabled = () => !!KEY();
const MODEL = () => process.env.AI_MODEL || 'claude-sonnet-5-5';

export type InvoiceRead = {
  vendor_name: string | null; vendor_phone: string | null; vendor_address: string | null;
  invoice_number: string | null; invoice_date: string | null; due_date: string | null;
  unit_number: string | null; vin: string | null; odometer: number | null;
  service_type: 'shop' | 'road_service' | 'other' | null; service_location: string | null;
  work_description: string | null; parts_description: string | null; notes: string | null;
  parts_total: number | null; labor_total: number | null; tax_total: number | null; other_total: number | null; grand_total: number | null;
  warranty: boolean | null; unsure: string[];
  items: { kind: string; description: string; qty: number | null; unit_price: number | null; amount: number | null; category: string | null }[];
};

const PROMPT = `You read truck repair invoices, road-service bills and shop receipts for a trucking company.
Read the attached document carefully (all pages) and return ONLY one JSON object, no other text, with these keys:
{
 "vendor_name": shop / company that billed us (string),
 "vendor_phone": string or null, "vendor_address": full address of the shop or null,
 "invoice_number": invoice / RO / bill number exactly as printed (string),
 "invoice_date": "YYYY-MM-DD" (date of the invoice or service),
 "due_date": "YYYY-MM-DD" or null,
 "unit_number": our truck/trailer unit number if shown (e.g. "Unit 125", "Truck #0027" -> "125", "0027"), else null,
 "vin": VIN if shown else null,
 "odometer": miles on the truck as a whole number if shown else null,
 "service_type": "road_service" if it was a roadside / mobile / tow / service call, "shop" if done at a shop, "other" for supplies etc.,
 "service_location": where it was done — shop name + city/state, or the highway / mile marker / city for road service,
 "work_description": short plain-English list of what was done and why (complaint, cause, correction), one line per job,
 "parts_description": parts used with quantity and part numbers, e.g. "2x brake chamber 30/30 (#3030L), 1x oil filter LF9080",
 "notes": anything else useful (PO #, technician, warranty, payment method, tire positions, fault codes) or null,
 "parts_total": number in dollars (sum of parts) or null,
 "labor_total": number in dollars or null,
 "tax_total": number in dollars or null,
 "other_total": fees, shop supplies, service call / mileage / disposal fees, in dollars, or null,
 "grand_total": the final amount due in dollars,
 "warranty": true if it says warranty / no charge warranty, else false,
 "unsure": list of field names you could not read clearly,
 "items": every line of the invoice as a list, one object per line: {"kind": "part" | "labor" | "fee" | "other",
   "description": the line text (part name / number, labor description, fee name),
   "qty": quantity as a number (for labor: the hours),
   "unit_price": price for one (for labor: the hourly rate),
   "amount": the line total,
   "category": one of "oil_change","tire_steer","tire_drive","tire_trailer","tire","tire_repair","battery","alignment","brake_chamber","brakes","air_bag","dpf_clean","aftertreatment","electrical","ac_heat","suspension","engine","transmission","body","service_call","tow","labor_shop","labor_road","shop_supplies","other"}
   Use "labor_road" for labor on a road service call, "labor_shop" for labor at a shop. Put tax in tax_total, not in items.
}
Numbers must be plain numbers (no $ or commas). If something is not on the document use null. Never invent values.`;

export async function readInvoice(data: Buffer, mime: string): Promise<InvoiceRead> {
  if (!aiEnabled()) throw Object.assign(new Error('The AI reader is not set up yet. Add the ANTHROPIC_API_KEY variable in Railway.'), { status: 503 });
  const isPdf = mime === 'application/pdf';
  const block = isPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: data.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: mime === 'image/jpg' ? 'image/jpeg' : mime, data: data.toString('base64') } };
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: 4000, messages: [{ role: 'user', content: [block, { type: 'text', text: PROMPT }] }] }),
    signal: AbortSignal.timeout(90_000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`AI reader error: ${j?.error?.message || r.status}`), { status: 502 });
  const text: string = (j.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw Object.assign(new Error('The AI could not read this document.'), { status: 422 });
  const o = JSON.parse(m[0]);
  const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number(String(v).replace(/[$,\s]/g, '')));
  const str = (v: any) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
  const day = (v: any) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  return {
    vendor_name: str(o.vendor_name), vendor_phone: str(o.vendor_phone), vendor_address: str(o.vendor_address),
    invoice_number: str(o.invoice_number), invoice_date: day(o.invoice_date), due_date: day(o.due_date),
    unit_number: str(o.unit_number), vin: str(o.vin), odometer: num(o.odometer) != null ? Math.round(num(o.odometer)!) : null,
    service_type: ['shop', 'road_service', 'other'].includes(o.service_type) ? o.service_type : null,
    service_location: str(o.service_location), work_description: str(o.work_description), parts_description: str(o.parts_description), notes: str(o.notes),
    parts_total: num(o.parts_total), labor_total: num(o.labor_total), tax_total: num(o.tax_total), other_total: num(o.other_total), grand_total: num(o.grand_total),
    warranty: o.warranty === true, unsure: Array.isArray(o.unsure) ? o.unsure.map(String) : [],
    items: (Array.isArray(o.items) ? o.items : []).filter((x: any) => x && str(x.description)).slice(0, 80).map((x: any) => ({
      kind: ['part', 'labor', 'fee', 'other'].includes(x.kind) ? x.kind : 'part', description: str(x.description)!, qty: num(x.qty),
      unit_price: num(x.unit_price), amount: num(x.amount), category: str(x.category),
    })),
  };
}
