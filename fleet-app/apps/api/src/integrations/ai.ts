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

// ── Work orders: fill a work order from the shop's invoice / repair order, a photo of it, or the mechanic's own notes ──
export const WO_CATEGORIES = ['engine', 'brakes', 'tires', 'electrical', 'lights', 'suspension', 'steering', 'body', 'cab', 'reefer', 'hvac', 'exhaust', 'transmission', 'pm', 'dot', 'pretrip', 'other'];
export type WorkOrderRead = {
  shop_name: string | null; document_number: string | null; date: string | null;
  unit_number: string | null; vin: string | null; odometer: number | null; engine_hours: number | null;
  category: string | null; complaint: string | null; work_performed: string | null;
  parts: { description: string; part_number: string | null; serial_number: string | null; qty: number; unit_price: number | null; amount: number | null; warranty_months: number | null; warranty_miles: number | null; category: string | null }[];
  labor: { description: string; hours: number | null; rate: number | null; amount: number | null }[];
  labor_hours: number | null; labor_rate: number | null; labor_total: number | null;
  parts_total: number | null; tax_total: number | null; fees_total: number | null; discount_total: number | null; grand_total: number | null;
  warranty: boolean; oil_change: boolean; oil_type: string | null; notes: string | null; unsure: string[];
};

const WO_PROMPT = (source: 'document' | 'notes') => `You help a trucking company fill in a truck REPAIR WORK ORDER.
${source === 'document' ? 'Read the attached shop invoice / repair order / receipt carefully (all pages).' : 'Below are the mechanic\'s own notes about the job, in their words (may be short, informal, with typos).'}
Return ONLY one JSON object, no other text, with these keys:
{
 "shop_name": shop that did the work or null,
 "document_number": invoice / RO / work order number as printed, or null,
 "date": "YYYY-MM-DD" of the service, or null,
 "unit_number": our truck/trailer unit number if shown ("Unit 125", "Truck #0027" -> "125", "0027"), else null,
 "vin": VIN if shown else null,
 "odometer": miles as a whole number if shown else null,
 "engine_hours": engine hours as a number if shown else null,
 "category": the main type of job, one of ${WO_CATEGORIES.map((c) => `"${c}"`).join(', ')} ("pm" = oil change / preventive maintenance service),
 "complaint": what was wrong or what was asked for, short (one line per item),
 "work_performed": what was actually done — plain English, one line per job (cause + correction), good enough for the mechanic to sign,
 "parts": every part / fluid / filter used, one object each: {"description": name in plain words, "part_number": as printed or null, "serial_number": or null,
   "qty": number (fluids: the quantity in the unit printed, e.g. 11 for 11 gal), "unit_price": price for one in dollars or null, "amount": line total in dollars or null,
   "warranty_months": number if a warranty is printed for this part else null, "warranty_miles": number or null,
   "category": one of "oil_change","tire_steer","tire_drive","tire_trailer","tire","tire_repair","battery","alignment","brake_chamber","brakes","air_bag","dpf_clean","aftertreatment","electrical","ac_heat","suspension","engine","transmission","body","shop_supplies","other"},
 "labor": every labor line: {"description", "hours": number or null, "rate": dollars per hour or null, "amount": dollars or null},
 "labor_hours": total labor hours (sum) or null, "labor_rate": dollars per hour or null, "labor_total": dollars or null,
 "parts_total": dollars or null, "tax_total": dollars or null,
 "fees_total": shop supplies, environmental / disposal, service call, mileage fees in dollars, or null,
 "discount_total": discounts in dollars (positive number) or null,
 "grand_total": final amount in dollars or null,
 "warranty": true if the work is warranty / no charge warranty, else false,
 "oil_change": true if the engine oil was changed (oil change / PM service), else false,
 "oil_type": engine oil used, e.g. "Rotella T5 10W-30", or null,
 "notes": anything else useful (technician, PO #, tire positions, fault codes, recommendations) or null,
 "unsure": list of field names you could not read clearly
}
Numbers must be plain numbers (no $ or commas). If something is not given use null. Never invent prices, part numbers or mileage.`;

export async function readWorkOrder(input: { data: Buffer; mime: string } | { text: string }): Promise<WorkOrderRead> {
  if (!aiEnabled()) throw Object.assign(new Error('The AI reader is not set up yet. Add the ANTHROPIC_API_KEY variable in Railway.'), { status: 503 });
  const content: any[] = [];
  if ('data' in input) {
    content.push(input.mime === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: input.data.toString('base64') } }
      : { type: 'image', source: { type: 'base64', media_type: input.mime === 'image/jpg' ? 'image/jpeg' : input.mime, data: input.data.toString('base64') } });
    content.push({ type: 'text', text: WO_PROMPT('document') });
  } else {
    content.push({ type: 'text', text: `${WO_PROMPT('notes')}\n\nMechanic's notes:\n"""\n${input.text.slice(0, 8000)}\n"""` });
  }
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: 4000, messages: [{ role: 'user', content }] }),
    signal: AbortSignal.timeout(90_000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`AI reader error: ${j?.error?.message || r.status}`), { status: 502 });
  const text: string = (j.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw Object.assign(new Error('The AI could not read this.'), { status: 422 });
  const o = JSON.parse(m[0]);
  const num = (v: any) => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : null; };
  const int = (v: any) => (num(v) != null ? Math.round(num(v)!) : null);
  const str = (v: any) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
  const day = (v: any) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const labor = (Array.isArray(o.labor) ? o.labor : []).filter((x: any) => x && str(x.description)).slice(0, 30)
    .map((x: any) => ({ description: str(x.description)!, hours: num(x.hours), rate: num(x.rate), amount: num(x.amount) }));
  const hoursSum = labor.reduce((s: number, x: any) => s + (x.hours || 0), 0);
  const laborHours = num(o.labor_hours) ?? (hoursSum > 0 ? hoursSum : null);
  const laborTotal = num(o.labor_total) ?? (labor.some((x: any) => x.amount != null) ? labor.reduce((s: number, x: any) => s + (x.amount || 0), 0) : null);
  return {
    shop_name: str(o.shop_name), document_number: str(o.document_number), date: day(o.date),
    unit_number: str(o.unit_number), vin: str(o.vin), odometer: int(o.odometer), engine_hours: num(o.engine_hours),
    category: WO_CATEGORIES.includes(o.category) ? o.category : null, complaint: str(o.complaint), work_performed: str(o.work_performed),
    parts: (Array.isArray(o.parts) ? o.parts : []).filter((x: any) => x && str(x.description)).slice(0, 60).map((x: any) => {
      const qty = num(x.qty) && num(x.qty)! > 0 ? num(x.qty)! : 1;
      const amount = num(x.amount);
      return { description: str(x.description)!, part_number: str(x.part_number), serial_number: str(x.serial_number), qty,
        unit_price: num(x.unit_price) ?? (amount != null ? Math.round((amount / qty) * 100) / 100 : null), amount,
        warranty_months: int(x.warranty_months), warranty_miles: int(x.warranty_miles), category: str(x.category) };
    }),
    labor, labor_hours: laborHours,
    labor_rate: num(o.labor_rate) ?? (laborHours && laborTotal ? Math.round((laborTotal / laborHours) * 100) / 100 : null), labor_total: laborTotal,
    parts_total: num(o.parts_total), tax_total: num(o.tax_total), fees_total: num(o.fees_total), discount_total: num(o.discount_total), grand_total: num(o.grand_total),
    warranty: o.warranty === true, oil_change: o.oil_change === true, oil_type: str(o.oil_type), notes: str(o.notes),
    unsure: Array.isArray(o.unsure) ? o.unsure.map(String) : [],
  };
}

// ── Driver documents (Telegram docs bot): driver's license, MVR, PSP report, DOT medical card ──
export type DriverDocRead = {
  kind: 'license' | 'mvr' | 'psp' | 'medical' | 'contract' | 'drug_test' | 'other';
  test_result?: string | null;
  first_name: string | null; last_name: string | null; dob: string | null;
  license_number: string | null; license_state: string | null; license_class: string | null; endorsements: string | null;
  license_expires: string | null; report_date: string | null; medical_expires: string | null;
  license_status: string | null; violations: number | null; accidents: number | null; crashes: number | null; inspections: number | null; oos: number | null;
  items: string[]; summary: string | null; confidence: 'high' | 'medium' | 'low';
};
const DOC_PROMPT = `You read driver documents for a US trucking company. Look at the attached file and return ONLY one JSON object:
{
 "kind": "license" (a driver's license / CDL card, front or back), "mvr" (Motor Vehicle Record / driving record report),
         "psp" (FMCSA Pre-Employment Screening Program report: crashes 5 yrs + inspections 3 yrs), "medical" (DOT medical examiner's certificate / medical card),
         "drug_test" (a DOT drug test result / Custody and Control Form / MRO result — put the collection or result date in report_date and the result in test_result),
         "contract" (a signed contract / agreement with the driver: employment, independent contractor, owner-operator or lease agreement — put its signing date in report_date),
         or "other" (anything else),
 "first_name", "last_name": the driver's name exactly as printed (strings, null if not shown),
 "dob": date of birth "YYYY-MM-DD" or null,
 "license_number": license / CDL number exactly as printed, or null,
 "license_state": 2-letter state that issued the license, or null,
 "license_class": e.g. "A", "B", "C" or null, "endorsements": e.g. "N T" or null,
 "license_expires": "YYYY-MM-DD" or null,
 "report_date": date the MVR/PSP report was run "YYYY-MM-DD" or null,
 "medical_expires": medical card expiration "YYYY-MM-DD" or null,
 "license_status": for MVR: status of the license as written (e.g. "VALID", "SUSPENDED") or null,
 "violations": MVR: number of violations / convictions listed (0 if none), else null,
 "accidents": MVR: number of accidents listed, else null,
 "crashes": PSP: number of crashes listed, else null,
 "inspections": PSP: number of inspections listed, else null,
 "oos": PSP: number of out-of-service inspections or violations, else null,
 "items": short list (max 8) of each violation / accident / crash / out-of-service item with its date, e.g. "2025-03-02 Speeding 15+ over",
 "test_result": drug test only: "NEGATIVE", "POSITIVE", "DILUTE NEGATIVE", "REFUSED", "CANCELLED" etc. as written, else null,
 "summary": one short plain-English line about what matters (e.g. "Valid CDL A, 1 speeding ticket 2025, no accidents") or null,
 "confidence": "high" if everything was clear, "medium" if some parts were hard to read, "low" if you are guessing
}
Dates: convert to YYYY-MM-DD (US documents use MM/DD/YYYY). Never invent values: use null for anything not on the document.`;

export async function readDriverDoc(data: Buffer, mime: string): Promise<DriverDocRead> {
  if (!aiEnabled()) throw new Error('The AI reader is not set up yet. Add the ANTHROPIC_API_KEY variable in Railway.');
  const isPdf = mime === 'application/pdf';
  const block = isPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: data.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: mime === 'image/jpg' ? 'image/jpeg' : mime, data: data.toString('base64') } };
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: 1500, messages: [{ role: 'user', content: [block, { type: 'text', text: DOC_PROMPT }] }] }),
    signal: AbortSignal.timeout(90_000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`AI reader error: ${j?.error?.message || r.status}`);
  const text: string = (j.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('The AI could not read this document.');
  const o = JSON.parse(m[0]);
  const str = (v: any) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
  const day = (v: any) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const int = (v: any) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Math.round(Number(v)));
  return {
    kind: ['license', 'mvr', 'psp', 'medical', 'contract', 'drug_test'].includes(o.kind) ? o.kind : 'other',
    test_result: str(o.test_result)?.toUpperCase() ?? null,
    first_name: str(o.first_name), last_name: str(o.last_name), dob: day(o.dob),
    license_number: str(o.license_number)?.replace(/\s+/g, '') ?? null, license_state: str(o.license_state)?.toUpperCase().slice(0, 2) ?? null,
    license_class: str(o.license_class), endorsements: str(o.endorsements), license_expires: day(o.license_expires),
    report_date: day(o.report_date), medical_expires: day(o.medical_expires), license_status: str(o.license_status),
    violations: int(o.violations), accidents: int(o.accidents), crashes: int(o.crashes), inspections: int(o.inspections), oos: int(o.oos),
    items: (Array.isArray(o.items) ? o.items : []).map(String).filter(Boolean).slice(0, 8), summary: str(o.summary),
    confidence: ['high', 'medium', 'low'].includes(o.confidence) ? o.confidence : 'medium',
  };
}
