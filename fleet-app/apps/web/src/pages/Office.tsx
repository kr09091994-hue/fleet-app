// Invoices, Samsara alerts, documents & expirations, reports.
import React, { useEffect, useState } from 'react';
import { LuCheck, LuDownload, LuExternalLink, LuPlus, LuVideo, LuWrench } from 'react-icons/lu';
import { ApiError, del, get, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, date, dateTime, daysFromToday, fromCents, label, money, toCents, today } from '../lib/format';
import { useApi, useDebounced } from '../lib/hooks';
import { Link, navigate, useSearchParam } from '../lib/router';
import { Badge, Button, Card, Checkbox, Chips, ErrorBox, Field, Input, KV, Loadable, Modal, PageHeader, ReasonModal, SearchBox, Select, Spinner, Stat, StatusBadge, Table, Textarea, useToast, cx } from '../components/ui';
import { FileThumbs, History, PhotoPicker, ProofButtons, UnitSelect } from '../components/widgets';
import { PriceCheckRows, PriceCheckSummary, Verdict } from '../components/PriceCheck';

// ── Invoices ──
export function InvoicesList() {
  const { can } = useAuth();
  const [status, setStatus] = useSearchParam('status', can('invoices.approve') ? 'submitted' : '');
  const [search, setSearch] = useState('');
  const s = useDebounced(search);
  const { data, loading, error, reload } = useApi<any[]>(`/api/invoices?${new URLSearchParams({ ...(status ? { status } : {}), ...(s ? { search: s } : {}) })}`);
  const total = (data || []).reduce((a, r) => a + r.total_cents, 0);
  return (
    <>
      <PageHeader title="Shop invoices" subtitle="Outside vendor repairs — enter, approve, pay"
        actions={<>{can('invoices.approve') && <a href="/api/invoices-export.csv?status=approved" className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50"><LuDownload /> Export approved (CSV)</a>}
          {can('invoices.enter') && <Button icon={<LuPlus />} onClick={() => navigate('/invoices/new')}>Add invoice</Button>}</>} />
      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3 lg:flex-row lg:items-center lg:justify-between">
          <Chips value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, { value: 'submitted', label: 'To approve' }, { value: 'approved', label: 'Approved (unpaid)' }, { value: 'paid', label: 'Paid' }, { value: 'rejected', label: 'Rejected' }]} />
          <SearchBox value={search} onChange={setSearch} placeholder="Invoice #, vendor, unit…" />
        </div>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <>
            <Table rows={data!} onRow={(r: any) => navigate(`/invoices/${r.id}`)} empty="No invoices." cols={[
              { key: 'inv', header: 'Invoice', mobile: 'title', render: (r: any) => <span className="font-semibold">{r.vendor_name} #{r.invoice_number}</span> },
              { key: 'invoice_date', header: 'Date', render: (r: any) => date(r.invoice_date) }, { key: 'unit_number', header: 'Unit', render: (r: any) => r.unit_number || '—' },
              { key: 'service_type', header: 'Type', render: (r: any) => <span className="whitespace-nowrap text-sm">{serviceTypeText(r.service_type)}</span> },
              { key: 'work_description', header: 'Work', mobile: false, render: (r: any) => <span className="line-clamp-1">{r.work_description}</span> },
              { key: 'total', header: 'Amount', render: (r: any) => <b>{money(r.total_cents)}</b>, className: 'text-right' },
              { key: 'files', header: 'Bill', render: (r: any) => <ProofButtons files={r.files} /> },
              { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
            {data!.length > 0 && <div className="border-t border-slate-100 px-4 py-2.5 text-right text-sm text-slate-600">{data!.length} invoices · <b>{money(total)}</b></div>}
          </>
        )}</Loadable>
      </Card>
    </>
  );
}

export const SERVICE_TYPES: [string, string, string][] = [['shop', '🔧 Shop repair', 'Truck was at a shop'], ['road_service', '🛻 Road service', 'Called road service to the truck'], ['other', '📄 Other', 'Parts, towing, anything else']];
export const serviceTypeText = (t?: string) => (SERVICE_TYPES.find((x) => x[0] === t)?.[1] || '🔧 Shop repair');

export function InvoiceForm({ id }: { id?: string }) {
  const toast = useToast();
  const [woParam] = useSearchParam('wo');
  const [unitParam] = useSearchParam('unit');
  const [typeParam] = useSearchParam('type');
  const [vendorParam] = useSearchParam('vendor');
  const { data: existing } = useApi<any>(id ? `/api/invoices/${id}` : null);
  const { data: vendors, reload: reloadVendors } = useApi<any[]>('/api/vendors');
  const [f, setF] = useState<any>({ invoice_date: today(), parts: '', labor: '', tax: '', other: '', total: '', service_type: ['shop', 'road_service', 'other'].includes(typeParam) ? typeParam : 'shop', equipment_id: unitParam || '', vendor_id: vendorParam || '' });
  const [files, setFiles] = useState<any[]>([]);
  const [dup, setDup] = useState<any>(null);
  const [override, setOverride] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [newVendor, setNewVendor] = useState(false);
  // Invoice lines (each part / labor / fee) — checked against market prices and what we paid before.
  const [items, setItems] = useState<any[]>([]);
  const [check, setCheck] = useState<any>(null);
  const { data: cats } = useApi<any[]>('/api/repair-prices/categories');
  const linesBody = () => items.filter((x) => (x.description || '').trim()).map((x) => ({ kind: x.kind || 'part', category: x.category || null, description: x.description.trim().slice(0, 300),
    qty: Number(x.qty) > 0 ? Math.min(Number(x.qty), 100000) : 1, unit_cents: toCents(x.unit) || null, amount_cents: toCents(x.unit) && Number(x.qty) > 0 ? Math.round(toCents(x.unit)! * Number(x.qty)) : toCents(x.amount) || null }));
  useEffect(() => {
    const body = linesBody();
    if (!body.length) { setCheck(null); return; }
    const t = setTimeout(() => post('/api/repair-prices/check', { items: body, service_type: f.service_type, vendor_id: f.vendor_id || null, invoice_id: id || null }).then(setCheck).catch(() => {}), 500);
    return () => clearTimeout(t);
  }, [JSON.stringify(items), f.service_type, f.vendor_id]);
  // 🤖 AI reader: upload the invoice PDF / photo and the form fills itself.
  const { data: aiSt } = useApi<any>(id ? null : '/api/invoices/ai-status');
  const [ai, setAi] = useState<any>({});
  const readAi = async (fileId: string) => {
    setAi({ busy: true });
    try {
      const x = await post('/api/invoices/ai-read', { file_id: fileId });
      const d2 = (n: number | null) => (n == null || !Number.isFinite(n) ? '' : n.toFixed(2));
      const known = (x.parts_total || 0) + (x.labor_total || 0) + (x.tax_total || 0);
      const other = x.other_total != null ? x.other_total : x.grand_total != null && known > 0 && x.grand_total - known > 0.009 ? x.grand_total - known : null;
      setF((p: any) => ({
        ...p,
        vendor_id: x.vendor_id || p.vendor_id, invoice_number: x.invoice_number ?? p.invoice_number, invoice_date: x.invoice_date ?? p.invoice_date, due_date: x.due_date ?? p.due_date,
        equipment_id: x.equipment_id ?? p.equipment_id, odometer: x.odometer != null ? String(x.odometer) : p.odometer,
        service_type: x.service_type ?? p.service_type, service_location: x.service_location ?? p.service_location,
        work_description: x.work_description ?? p.work_description, parts_description: x.parts_description ?? p.parts_description, notes: x.notes ?? p.notes,
        parts: x.parts_total != null ? d2(x.parts_total) : p.parts, labor: x.labor_total != null ? d2(x.labor_total) : p.labor,
        tax: x.tax_total != null ? d2(x.tax_total) : p.tax, other: other != null ? d2(other) : p.other,
        total: x.grand_total != null ? d2(x.grand_total) : p.total, warranty_claim: x.warranty || p.warranty_claim,
      }));
      if (x.items?.length) setItems(x.items.map((it: any) => ({ kind: it.kind, description: it.description, category: it.category || '',
        qty: it.qty != null ? String(it.qty) : '1', unit: it.unit_price != null ? it.unit_price.toFixed(2) : it.amount != null && it.qty ? (it.amount / it.qty).toFixed(2) : '', amount: it.amount != null ? it.amount.toFixed(2) : '' })));
      setAi({ done: true, x, newVendor: !x.vendor_id && x.vendor_name ? { name: x.vendor_name, phone: x.vendor_phone || undefined, address: x.vendor_address || undefined } : null });
    } catch (e) { setAi({ err: e }); }
  };
  const lastRead = React.useRef('');
  useEffect(() => {
    const last = files[files.length - 1];
    if (!aiSt?.enabled || !last || last.id === lastRead.current) return;
    lastRead.current = last.id; readAi(last.id);
  }, [files, aiSt?.enabled]);
  const { data: wos } = useApi<any[]>(f.equipment_id ? `/api/work-orders?equipment_id=${f.equipment_id}&status=all` : null);
  useEffect(() => { if (existing?.items) setItems(existing.items.map((it: any) => ({ kind: it.kind, description: it.description, category: it.category, qty: String(it.qty ?? 1), unit: fromCents(it.unit_cents), amount: fromCents(it.amount_cents) }))); }, [existing]);
  useEffect(() => { if (existing) setF({ ...existing, parts: fromCents(existing.parts_cents), labor: fromCents(existing.labor_cents), tax: fromCents(existing.tax_cents), other: fromCents(existing.other_cents), total: fromCents(existing.total_cents) }); }, [existing]);
  useEffect(() => { if (woParam) get(`/api/work-orders/${woParam}`).then((w) => setF((p: any) => ({ ...p, equipment_id: w.equipment_id, work_order_id: w.id, work_description: p.work_description || w.description }))).catch(() => {}); }, [woParam]);
  const sum = ['parts', 'labor', 'tax', 'other'].reduce((a, k) => a + (toCents(f[k]) || 0), 0);
  useEffect(() => { if (sum > 0) setF((p: any) => ({ ...p, total: (sum / 100).toFixed(2) })); }, [sum]);
  useEffect(() => {
    if (!f.vendor_id || !f.invoice_number || id) { setDup(null); return; }
    const t = setTimeout(() => get(`/api/invoices/check-duplicate?vendor_id=${f.vendor_id}&invoice_number=${encodeURIComponent(f.invoice_number)}`).then((r) => setDup(r.duplicate)).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [f.vendor_id, f.invoice_number]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true); setErr(null);
    const body: any = { vendor_id: f.vendor_id, invoice_number: f.invoice_number, invoice_date: f.invoice_date, equipment_id: f.equipment_id || null, odometer: Math.round(Number(String(f.odometer ?? '').replace(/[^0-9.]/g, ''))) || null, work_description: f.work_description || null,
      service_type: f.service_type || 'shop', service_location: f.service_location || null, parts_description: f.parts_description || null, notes: f.notes || null,
      parts_cents: toCents(f.parts) || 0, labor_cents: toCents(f.labor) || 0, tax_cents: toCents(f.tax) || 0, other_cents: toCents(f.other) || 0, total_cents: toCents(f.total),
      due_date: f.due_date || null, warranty_claim: !!f.warranty_claim, work_order_id: f.work_order_id || null, file_ids: files.map((x) => x.id), duplicate_override_reason: dup && override ? override : null };
    if (items.length || existing?.items?.length) body.items = linesBody();
    if (!Number.isFinite(body.total_cents) || body.total_cents <= 0) { setErr(new Error('Enter the invoice total.')); setBusy(false); return; }
    if (!body.equipment_id && body.service_type !== 'other') { setErr(new Error('Pick the unit this invoice is for.')); setBusy(false); return; }
    if (!body.invoice_date) { setErr(new Error('Pick the date it was done.')); setBusy(false); return; }
    if ((body.service_location || '').trim().length < 2) { setErr(new Error('Write where it was done (shop name / city, or highway for road service).')); setBusy(false); return; }
    if ((body.work_description || '').trim().length < 3) { setErr(new Error('Write what was done on the truck (and why).')); setBusy(false); return; }
    try {
      const r = id ? await patch(`/api/invoices/${id}`, body) : await post('/api/invoices', body);
      toast(id ? 'Invoice updated' : r.status === 'approved' ? 'Invoice saved (auto-approved)' : 'Invoice submitted for approval');
      navigate(`/invoices/${r.id}`, { replace: true });
    } catch (e) { if (e instanceof ApiError && e.status === 409 && e.details?.duplicate) setDup(e.details.duplicate); setErr(e); } finally { setBusy(false); }
  };
  if (id && !existing) return <Spinner />;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader back={unitParam ? `/equipment/${unitParam}?tab=cost` : '/invoices'} title={id ? `Edit invoice #${existing?.invoice_number}` : f.service_type === 'road_service' ? 'Add road service invoice' : 'Add shop invoice'} subtitle="Snap a photo of the invoice first, then fill in the details" />
      <div className="space-y-4">
        <Card title="What kind of service?">
          <div className="grid grid-cols-3 gap-2">{SERVICE_TYPES.map(([k, t, sub]) => (
            <button key={k} type="button" onClick={() => setF({ ...f, service_type: k })}
              className={cx('rounded-lg border p-3 text-left', f.service_type === k ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500' : 'border-slate-200 bg-white hover:bg-slate-50')}>
              <div className="font-semibold text-slate-900">{t}</div><div className="text-xs text-slate-500">{sub}</div></button>))}</div>
          <Field label={f.service_type === 'road_service' ? 'Where did it happen? (city / highway / mile marker)' : 'Where (shop name / city)'} required className="mt-3"><Input value={f.service_location || ''} onChange={set('service_location')} placeholder={f.service_type === 'road_service' ? 'e.g. I-80 MM 142, Joliet IL' : "e.g. Rush Truck Center, Chicago IL"} /></Field>
        </Card>
        {!id && <Card title={<span>🤖 Upload the invoice — AI fills the form</span>}>
          <p className="mb-3 text-sm text-slate-600">Upload the <b>PDF</b> or a <b>photo</b> of the invoice / bill. The AI reads the shop, invoice #, dates, unit, mileage, location, what was done, parts and every amount, and types it in below. Check it, fix anything, then submit.</p>
          <PhotoPicker value={files} onChange={setFiles} accept="image/*,application/pdf" label="Upload PDF / photo" capture={false} />
          {aiSt && !aiSt.enabled && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">The AI reader is not switched on yet (the ANTHROPIC_API_KEY variable is missing in Railway). You can still type the invoice in by hand.</p>}
          {ai.busy && <div className="mt-3 flex items-center gap-2 rounded-lg bg-blue-50 p-3 text-sm font-semibold text-blue-800"><span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" /> AI is reading the invoice… (10–30 seconds)</div>}
          <ErrorBox error={ai.err} />
          {ai.done && <div className="mt-3 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            <div className="font-semibold">✅ Read: {ai.x.vendor_name || 'unknown shop'}{ai.x.invoice_number ? ` · #${ai.x.invoice_number}` : ''}{ai.x.grand_total != null ? ` · $${ai.x.grand_total.toFixed(2)}` : ''} — please check the fields below.</div>
            {ai.newVendor && !f.vendor_id && <div className="flex flex-wrap items-center gap-2 text-amber-900">New shop not in your list: <b>{ai.newVendor.name}</b>
              <Button size="sm" onClick={async () => { try { const v = await post('/api/vendors', ai.newVendor); reloadVendors(); setF((p: any) => ({ ...p, vendor_id: v.id })); setAi((a: any) => ({ ...a, newVendor: null })); } catch (e) { setAi((a: any) => ({ ...a, err: e })); } }}>+ Add this shop</Button></div>}
            {ai.x.unit_number && !ai.x.equipment_id && <div className="text-amber-900">Unit on the invoice: <b>{ai.x.unit_number}</b> — not found in the app, pick the unit below.</div>}
            {!ai.x.unit_number && !ai.x.vin && <div className="text-amber-900">No unit number on the invoice — pick the unit below.</div>}
            {ai.x.unsure?.length > 0 && <div className="text-amber-900">Not sure about: {ai.x.unsure.join(', ')} — double-check these.</div>}
            {files.length > 0 && <button type="button" className="text-xs font-semibold text-blue-700" onClick={() => readAi(files[files.length - 1].id)}>🤖 Read again</button>}
          </div>}
        </Card>}
        <Card>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Vendor / shop" required>
              <div className="flex gap-2"><Select value={f.vendor_id || ''} onChange={set('vendor_id')}><option value="">Select vendor…</option>{(vendors || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select><Button variant="secondary" onClick={() => setNewVendor(true)} icon={<LuPlus />} /></div>
            </Field>
            <Field label="Invoice #" required error={err?.fields?.invoice_number}><Input value={f.invoice_number || ''} onChange={set('invoice_number')} /></Field>
            {dup && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2">⚠️ This vendor already has invoice <b>#{dup.invoice_number}</b> ({date(dup.invoice_date)}, {money(dup.total_cents)}, {label(dup.status)}). <Link className="font-semibold underline" to={`/invoices/${dup.id}`}>View it</Link>.
              <Field label="If this really is a different invoice, say why" className="mt-2"><Input value={override} onChange={(e) => setOverride(e.target.value)} /></Field></div>}
            <Field label="Invoice date" required><Input type="date" value={f.invoice_date || ''} onChange={set('invoice_date')} /></Field>
            <Field label="Due date"><Input type="date" value={f.due_date || ''} onChange={set('due_date')} /></Field>
            <Field label="Unit" required={f.service_type !== 'other'}><UnitSelect value={f.equipment_id || ''} onChange={(v) => setF({ ...f, equipment_id: v, work_order_id: null })} placeholder="No unit / shop supplies" /></Field>
            <Field label="Odometer on invoice"><Input inputMode="numeric" value={f.odometer || ''} onChange={(e) => setF({ ...f, odometer: e.target.value.replace(/\D/g, '') })} /></Field>
            {f.equipment_id && <Field label="Linked work order" className="sm:col-span-2"><Select value={f.work_order_id || ''} onChange={set('work_order_id')}><option value="">None</option>{(wos || []).map((w) => <option key={w.id} value={w.id}>#{w.wo_number} — {w.description} ({label(w.status)})</option>)}</Select></Field>}
            <Field label="What was done on the truck" required className="sm:col-span-2"><Textarea rows={4} value={f.work_description || ''} onChange={set('work_description')} placeholder={f.service_type === 'road_service' ? 'e.g. Tire blowout — replaced steer tire, service call + 1 tire' : 'e.g. Replaced DEF sensor, oil change, 2 brake chambers'} /></Field>
            <Field label="Parts used" className="sm:col-span-2" hint="Part names / numbers — helps when the same thing breaks again"><Textarea rows={2} value={f.parts_description || ''} onChange={set('parts_description')} placeholder="e.g. 1× DEF sensor 4326861, 2× brake chamber 30/30, oil filter LF9080" /></Field>
            <Field label="Why / notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes || ''} onChange={set('notes')} placeholder="e.g. Check engine light, driver reported low power; warranty claim pending…" /></Field>
          </div>
        </Card>
        <Card title="Amounts">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[['parts', 'Parts'], ['labor', 'Labor'], ['tax', 'Tax'], ['other', 'Other / fees']].map(([k, l]) => <Field key={k} label={l}><Input inputMode="decimal" placeholder="0.00" value={f[k]} onChange={set(k)} /></Field>)}
            <Field label="Total" required><Input inputMode="decimal" placeholder="0.00" value={f.total} onChange={set('total')} className="font-bold" /></Field>
          </div>
          <div className="mt-3"><Checkbox label="Warranty claim — try to recover this cost" checked={!!f.warranty_claim} onChange={(v) => setF({ ...f, warranty_claim: v })} /></div>
        </Card>
        <Card title={<span>💲 Lines on the invoice — price check</span>} actions={<Button size="sm" variant="secondary" icon={<LuPlus />} onClick={() => setItems([...items, { kind: 'part', description: '', qty: '1', unit: '', category: '' }])}>Add line</Button>}>
          <p className="mb-3 text-sm text-slate-600">Each tire, battery, part, labor hour and fee on its own line. The app checks every price against the market and what you paid before, and tells you what is <b>expensive — negotiate</b>.{aiSt?.enabled ? ' The AI fills this in when you upload the invoice.' : ''}</p>
          {items.length === 0 ? <p className="text-sm text-slate-400">No lines yet — tap “Add line” (e.g. “Steer tire 295/75R22.5”, 2 × $520; “Labor”, 1.5 h × $150).</p> : (
            <div className="space-y-3">
              <PriceCheckSummary check={check} />
              {items.map((x, i) => {
                const c = (x.description || '').trim() ? check?.items?.[items.slice(0, i + 1).filter((y) => (y.description || '').trim()).length - 1] : null;
                const setX = (k: string, v: string) => setItems(items.map((y, j) => (j === i ? { ...y, [k]: v } : y)));
                const line = toCents(x.unit) && Number(x.qty) > 0 ? (toCents(x.unit)! * Number(x.qty)) / 100 : null;
                return (
                  <div key={i} className="rounded-lg border border-slate-200 p-3">
                    <div className="grid grid-cols-12 gap-2">
                      <Input className="col-span-12 sm:col-span-5" placeholder="What (e.g. Steer tire 295/75R22.5)" value={x.description} onChange={(e) => setX('description', e.target.value)} />
                      <Select className="col-span-6 sm:col-span-3" value={x.category || ''} onChange={(e) => setX('category', e.target.value)}>
                        <option value="">Type: auto</option>{(cats || []).map((c2: any) => <option key={c2.key} value={c2.key}>{c2.label}</option>)}</Select>
                      <Select className="col-span-6 sm:col-span-2" value={x.kind || 'part'} onChange={(e) => setX('kind', e.target.value)}>
                        <option value="part">Part</option><option value="labor">Labor</option><option value="fee">Fee</option><option value="other">Other</option></Select>
                      <button type="button" className="col-span-12 text-right text-sm text-slate-400 hover:text-red-600 sm:col-span-2" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>
                      <Input className="col-span-4 sm:col-span-2" inputMode="decimal" placeholder={x.kind === 'labor' ? 'hours' : 'qty'} value={x.qty} onChange={(e) => setX('qty', e.target.value.replace(/[^0-9.]/g, ''))} />
                      <div className="col-span-8 flex items-center gap-1 sm:col-span-3"><span className="text-slate-500">$</span><Input inputMode="decimal" placeholder={x.kind === 'labor' ? 'rate / hour' : 'price each'} value={x.unit} onChange={(e) => setX('unit', e.target.value.replace(/[^0-9.-]/g, ''))} /></div>
                      <div className="col-span-12 flex items-center justify-between gap-2 sm:col-span-7">
                        <span className="text-sm text-slate-600">{line != null ? <>= <b>{money(Math.round(line * 100))}</b></> : ''}</span>
                        {c && <Verdict v={c.verdict} />}
                      </div>
                    </div>
                    {c && (c.reasons?.length > 0 || c.cheapest) && <div className="mt-1 text-xs text-slate-600">{c.category_label} · {c.reasons.join(' · ')}{c.possible_saving_cents > 0 && <b className="text-red-700"> · about {money(c.possible_saving_cents)} too much</b>}
                      {c.cheapest && <span className="text-emerald-800"> · cheapest before: <b>{c.cheapest.name}</b> {money(c.cheapest.avg)}</span>}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
        <ErrorBox error={err} />
        <div className="flex justify-end gap-2 pb-6"><Button variant="secondary" onClick={() => history.back()}>Cancel</Button><Button loading={busy} disabled={!f.vendor_id || !f.invoice_number || (dup && !id && override.trim().length < 3)} onClick={save}>{id ? 'Save changes' : 'Submit invoice'}</Button></div>
      </div>
      <VendorModal open={newVendor} onClose={() => setNewVendor(false)} onSaved={(v) => { reloadVendors(); setF({ ...f, vendor_id: v.id }); setNewVendor(false); }} />
    </div>
  );
}

export function VendorModal({ open, onClose, onSaved, initial }: { open: boolean; onClose: () => void; onSaved: (v: any) => void; initial?: any }) {
  const [f, setF] = useState<any>({});
  const [err, setErr] = useState<any>(null);
  useEffect(() => { if (open) { setF(initial || {}); setErr(null); } }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={initial?.id ? 'Edit vendor' : 'Add vendor'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={async () => { try { onSaved(initial?.id ? await patch(`/api/vendors/${initial.id}`, f) : await post('/api/vendors', f)); } catch (e) { setErr(e); } }}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name" required><Input value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Phone"><Input value={f.phone || ''} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field><Field label="Email"><Input value={f.email || ''} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field></div>
        <Field label="Address"><Input value={f.address || ''} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function InvoicePriceCheck({ i, reload }: { i: any; reload: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const readLines = async () => {
    setBusy(true); setErr(null);
    try { const r = await post(`/api/invoices/${i.id}/ai-lines`); toast(`AI read ${r.lines} lines`); reload(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Card title="💲 Price check">
      {i.check ? <div className="space-y-2"><PriceCheckSummary check={i.check} /><PriceCheckRows check={i.check} /></div>
        : <p className="text-sm text-slate-500">No separate lines on this invoice yet, so the prices can't be checked.</p>}
      <ErrorBox error={err} />
      <div className="mt-3 flex flex-wrap gap-2">
        {can('costs.manage') && i.files?.length > 0 && <Button size="sm" variant="secondary" loading={busy} onClick={readLines}>🤖 {i.items?.length ? 'Read the lines again' : 'Read the lines from the invoice file'}</Button>}
        {can('costs.manage') && <Button size="sm" variant="ghost" onClick={() => navigate(`/invoices/${i.id}/edit`)}>Edit lines</Button>}
        <Link className="self-center text-sm font-semibold text-blue-700" to="/repair-prices">All repair prices →</Link>
      </div>
    </Card>
  );
}

export function InvoiceDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data: i, loading, error, reload } = useApi<any>(`/api/invoices/${id}`);
  const [reject, setReject] = useState(false);
  const [pay, setPay] = useState(false);
  const [payF, setPayF] = useState<any>({ paid_on: today(), payment_ref: '' });
  const [del_, setDel] = useState(false);
  const [err, setErr] = useState<any>(null);
  return (
    <Loadable loading={loading && !i} error={error} onRetry={reload}>{() => (
      <>
        <PageHeader back="/invoices" title={<span className="flex flex-wrap items-center gap-2">{i.vendor_name} #{i.invoice_number} <StatusBadge value={i.status} />{i.warranty_claim && <Badge tone="purple">Warranty</Badge>}</span>} subtitle={`${date(i.invoice_date)} · submitted by ${i.submitted_by_name || '—'}`}
          actions={<>
            {i.status === 'submitted' && can('invoices.approve') && <><Button variant="success" icon={<LuCheck />} onClick={async () => { setErr(null); try { await post(`/api/invoices/${id}/approve`); reload(); toast('Approved'); } catch (e) { setErr(e); } }}>Approve</Button><Button variant="danger" onClick={() => setReject(true)}>Reject</Button></>}
            {i.status === 'approved' && can('invoices.approve') && <Button variant="success" onClick={() => setPay(true)}>Mark paid</Button>}
            {can('costs.manage') && <Button variant="secondary" onClick={() => navigate(`/invoices/${id}/edit`)}>Edit</Button>}
            {can('costs.manage') && <Button variant="ghost" onClick={() => setDel(true)}>🗑 Delete</Button>}
          </>} />
        <ErrorBox error={err} />
        {i.status === 'rejected' && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"><b>Rejected:</b> {i.rejected_reason}. Edit and re-submit to send it for approval again.</div>}
        <div className="mt-2 grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <BillCard i={i} canAdd={can('invoices.enter')} onAdded={() => { reload(); toast('Bill attached'); }} />
            <Card title={`What was done · ${serviceTypeText(i.service_type)}`}>{i.service_location && <p className="mb-2 text-sm text-slate-500">📍 {i.service_location}</p>}<p className="whitespace-pre-wrap text-slate-800">{i.work_description || '—'}</p>
              {i.parts_description && <p className="mt-3 whitespace-pre-wrap text-sm"><b>Parts:</b> {i.parts_description}</p>}
              {i.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600"><b>Notes:</b> {i.notes}</p>}</Card>
            <History table="invoices" id={i.id} />
          </div>
          <div className="space-y-4">
            <InvoicePriceCheck i={i} reload={reload} />
            <Card title="Amounts"><KV items={[['Parts', money(i.parts_cents)], ['Labor', money(i.labor_cents)], ['Tax', money(i.tax_cents)], ['Other', money(i.other_cents)], ['Total', <b className="text-lg">{money(i.total_cents)}</b>]]} /></Card>
            <Card title="Details"><KV items={[['Unit', i.unit_number ? <Link className="text-blue-700" to={`/equipment/${i.equipment_id}`}>{i.unit_number}</Link> : '—'], ['Work order', i.work_order_id ? <Link className="text-blue-700" to={`/work-orders/${i.work_order_id}`}>#{i.wo_number}</Link> : '—'],
              ['Due', date(i.due_date)], ['Approved', i.approved_at ? `${i.approved_by_name || 'auto'} · ${date(i.approved_at)}` : '—'], ['Paid', i.paid_at ? `${date(i.paid_at)}${i.payment_ref ? ` · ${i.payment_ref}` : ''}` : '—'], ['Exported', i.exported_at ? date(i.exported_at) : '—']]} /></Card>
          </div>
        </div>
        <ReasonModal open={reject} onClose={() => setReject(false)} title="Reject invoice" danger confirm="Reject" onSubmit={async (r) => { await post(`/api/invoices/${id}/reject`, { reason: r }); reload(); toast('Rejected'); }} />
        <ReasonModal open={del_} onClose={() => setDel(false)} title="Delete invoice" danger confirm="Delete" label="Why is it being deleted? (it stays in the audit log)" onSubmit={async (r) => { await del(`/api/invoices/${id}?reason=${encodeURIComponent(r)}`); navigate('/invoices'); }} />
        <Modal open={pay} onClose={() => setPay(false)} title="Mark invoice paid" footer={<><Button variant="secondary" onClick={() => setPay(false)}>Cancel</Button><Button variant="success" onClick={async () => { await post(`/api/invoices/${id}/paid`, payF); setPay(false); reload(); toast('Marked paid'); }}>Save</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2"><Field label="Paid on"><Input type="date" value={payF.paid_on} onChange={(e) => setPayF({ ...payF, paid_on: e.target.value })} /></Field><Field label="Check # / payment ref"><Input value={payF.payment_ref} onChange={(e) => setPayF({ ...payF, payment_ref: e.target.value })} /></Field></div>
        </Modal>
      </>
    )}</Loadable>
  );
}

// ── Alerts ──
export function Alerts() {
  const { can } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useSearchParam('status', 'new');
  const [category, setCategory] = useSearchParam('category', '');
  const [one] = useSearchParam('id', '');
  const { data, loading, error, reload } = useApi<any[]>(`/api/alerts?${new URLSearchParams({ status: one ? 'all' : status, ...(category ? { category } : {}), ...(one ? { id: one } : {}) })}`, { poll: 45_000 });
  const { data: integ } = useApi<any>('/api/integrations/samsara');
  const [active, setActive] = useState<any>(null);
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { if (one && data?.length === 1) setActive(data[0]); }, [one, data]);
  return (
    <>
      <PageHeader title="Samsara alerts" subtitle={integ ? (integ.enabled ? `Live from Samsara${integ.state.find((s: any) => s.resource === 'safety_events')?.last_success_at ? ` · last synced ${ago(integ.state.find((s: any) => s.resource === 'safety_events').last_success_at)}` : ''}` : integ.demoMode ? 'Demo data — Samsara not connected yet' : 'Samsara not connected yet (Settings → Integrations)') : ''}
        actions={selected.length > 0 && can('alerts.review') && <Button variant="secondary" onClick={async () => { await post('/api/alerts/review-bulk', { ids: selected }); setSelected([]); reload(); toast(`${selected.length} marked reviewed`); }}>Mark {selected.length} reviewed</Button>} />
      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3 lg:flex-row lg:justify-between">
          <Chips value={one ? 'all' : status} onChange={(v) => { if (one) navigate('/alerts'); setStatus(v); }} options={[{ value: 'new', label: 'Needs review' }, { value: 'reviewed,actioned', label: 'Reviewed' }, { value: 'dismissed', label: 'Dismissed' }, { value: 'all', label: 'All' }]} />
          <Chips value={category} onChange={setCategory} options={[{ value: '', label: 'All types' }, { value: 'safety', label: 'Safety' }, { value: 'fault', label: 'Engine faults' }, { value: 'hos', label: 'HOS' }, { value: 'geofence', label: 'Geofence' }, { value: 'device', label: '🔌 Device unplugged' }, { value: 'dvir,fuel,other', label: 'Other' }]} />
        </div>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <Table rows={data!} onRow={setActive} empty="No alerts here. 👍" rowClass={(r: any) => (r.status === 'new' && r.severity === 'high' ? 'bg-red-50/60' : '')} cols={[
            ...(can('alerts.review') && status === 'new' && !one ? [{ key: 'sel', header: '', mobile: false as const, render: (r: any) => <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={selected.includes(r.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setSelected(e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id))} /> }] : []),
            { key: 'event_type', header: 'Alert', mobile: 'title' as const, render: (r: any) => <span className="font-semibold">{r.event_type}</span> },
            { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'category', header: 'Type', render: (r: any) => label(r.category) },
            { key: 'unit_number', header: 'Unit', render: (r: any) => r.unit_number || '—' }, { key: 'driver_name', header: 'Driver', render: (r: any) => r.driver_name || '—' },
            { key: 'occurred_at', header: 'When', render: (r: any) => dateTime(r.occurred_at) }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
        )}</Loadable>
      </Card>
      <AlertModal alert={active} onClose={() => { setActive(null); if (one) navigate('/alerts', { replace: true }); }} onDone={() => { reload(); setActive(null); }} />
    </>
  );
}

/** Dashcam video of a safety event, played right here (road camera, plus driver camera when there is one). */
/** Dashcam clip with the truck's speed on top of it. The speed comes from the GPS (Samsara) around the event;
 *  the clip is lined up so the event is in its middle, so the number can be off by a second or two. */
function SpeedVideo({ id, src }: { id: string; src: string }) {
  const { data: sp } = useApi<{ at: number; points: { t: number; mph: number }[]; at_speed: number | null; max_speed: number | null; speed_limit: number | null; source: string | null }>(`/api/alerts/${id}/speed`);
  const [tm, setTm] = useState({ cur: 0, dur: 0 });
  const pts = sp?.points || [];
  const clipT = tm.dur ? sp ? sp.at - (tm.dur / 2) * 1000 + tm.cur * 1000 : 0 : 0;
  const speedAt = (t: number) => {
    if (!pts.length) return null;
    if (t <= pts[0].t) return pts[0].mph;
    for (let i = 1; i < pts.length; i++) if (t <= pts[i].t) { const a = pts[i - 1], b = pts[i]; return Math.round(a.mph + ((b.mph - a.mph) * (t - a.t)) / Math.max(1, b.t - a.t)); }
    return pts[pts.length - 1].mph;
  };
  const now = pts.length && tm.dur ? speedAt(clipT) : sp?.at_speed ?? null;
  const limit = sp?.speed_limit ?? null;
  const over = now != null && (limit ? now > limit : now > 70);
  // the little speed line under the video: the clip's time span
  const t0 = sp && tm.dur ? sp.at - (tm.dur / 2) * 1000 : 0, t1 = sp && tm.dur ? sp.at + (tm.dur / 2) * 1000 : 0;
  const inClip = pts.filter((p) => p.t >= t0 - 3000 && p.t <= t1 + 3000);
  const maxV = Math.max(10, ...inClip.map((p) => p.mph), limit || 0);
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * 100, Y = (v: number) => 36 - (v / maxV) * 32;
  return (
    <div className="space-y-1.5">
      <div className="relative overflow-hidden rounded-lg bg-black">
        <video key={src} src={src} controls playsInline autoPlay muted className="aspect-video w-full"
          onLoadedMetadata={(e) => setTm({ cur: 0, dur: e.currentTarget.duration || 0 })} onTimeUpdate={(e) => setTm({ cur: e.currentTarget.currentTime, dur: e.currentTarget.duration || 0 })} />
        {now != null && (
          <div className={cx('pointer-events-none absolute left-3 top-3 rounded-xl px-3 py-1.5 text-white shadow-lg backdrop-blur', over ? 'bg-red-600/85' : 'bg-black/65')}>
            <div className="flex items-baseline gap-1"><span className="text-3xl font-extrabold tabular-nums leading-none">{now}</span><span className="text-sm font-semibold">mph</span></div>
            {limit != null && <div className="text-[11px] font-semibold opacity-90">limit {limit}</div>}
          </div>
        )}
      </div>
      {sp && (sp.at_speed != null || sp.max_speed != null) && (
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-700">
            {sp.at_speed != null && <span>⏱️ Speed at the event: <b>{sp.at_speed} mph</b></span>}
            {sp.max_speed != null && <span>🔝 Highest in the clip: <b>{sp.max_speed} mph</b></span>}
            {limit != null && <span>🚧 Limit: <b>{limit} mph</b></span>}
          </div>
          {inClip.length > 1 && tm.dur > 0 && (
            <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="mt-2 h-10 w-full">
              {limit != null && <line x1="0" x2="100" y1={Y(limit)} y2={Y(limit)} stroke="#f87171" strokeDasharray="2 2" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />}
              <polyline fill="none" stroke="#2563eb" strokeWidth="2" vectorEffect="non-scaling-stroke" points={inClip.map((p) => `${X(p.t)},${Y(p.mph)}`).join(' ')} />
              <line x1="50" x2="50" y1="0" y2="40" stroke="#ef4444" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1={X(clipT)} x2={X(clipT)} y1="0" y2="40" stroke="#0f172a" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
          <div className="mt-1 text-xs text-slate-500">{sp.source === 'samsara_gps' ? 'Speed from the truck GPS (Samsara). Red line = the event. The number on the video follows the clip and can be off by a second or two.' : 'Speed from the dashcam event.'}</div>
        </div>
      )}
    </div>
  );
}

function AlertVideo({ id }: { id: string }) {
  const { data, loading, reload } = useApi<{ forward: string | null; inward: string | null; motive?: boolean; recall_requested_at?: string | null; recall_status?: string | null }>(`/api/alerts/${id}/video`);
  const [cam, setCam] = useState<'forward' | 'inward'>('forward');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { can } = useAuth();
  const sendTg = can('alerts.review') ? <button type="button" className="text-sm font-semibold text-blue-700" onClick={async () => { try { await post(`/api/alerts/${id}/telegram`); setMsg('📨 Queued for the alerts Telegram group (it goes out with the video when there is one).'); } catch (e) { setMsg((e as Error).message); } }}>📨 Send to alerts group</button> : null;
  if (loading && !data) return <div className="flex aspect-video items-center justify-center rounded-lg bg-slate-900 text-sm text-slate-300">Loading video…</div>;
  if (!data?.forward && !data?.inward) return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
      <p><LuVideo className="mr-1 inline" /> {data?.motive ? (data.recall_requested_at ? `Video requested from the Motive dashcam ${ago(data.recall_requested_at)}${data.recall_status ? ` (${label(data.recall_status)})` : ''}. It comes when the truck is on and has signal — usually 5–60 minutes.` : 'Motive did not upload the clip for this event by itself.') : 'No video for this event (the dashcam only records video for some event types).'}</p>
      <div className="flex flex-wrap items-center gap-3">
        {data?.motive && !data.recall_requested_at && <Button size="sm" loading={busy} onClick={async () => { setBusy(true); try { await post(`/api/alerts/${id}/request-video`); reload(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); } }}>📥 Get the video from the dashcam</Button>}
        {data?.motive && data.recall_requested_at && <button type="button" className="text-sm font-semibold text-blue-700" onClick={() => reload()}>🔄 Check again</button>}
        {sendTg}
      </div>
      {msg && <p className="text-sm text-slate-700">{msg}</p>}
    </div>);
  const src = (cam === 'inward' ? data.inward : data.forward) || data.forward || data.inward!;
  return (
    <div className="space-y-2">
      {data.forward && data.inward && <Chips value={cam} onChange={(v) => setCam(v as any)} options={[{ value: 'forward', label: '🛣 Road camera' }, { value: 'inward', label: '👤 Driver camera' }]} />}
      <SpeedVideo id={id} src={src} />
      <div className="flex flex-wrap items-center gap-4"><a href={src} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700"><LuVideo /> Open video in a new tab / download</a>{sendTg}</div>
      {msg && <p className="text-sm text-slate-700">{msg}</p>}
    </div>
  );
}

export function AlertModal({ alert: a, onClose, onDone }: { alert: any; onClose: () => void; onDone: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [note, setNote] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState('');
  useEffect(() => { setNote(''); setErr(null); }, [a?.id]);
  if (!a) return null;
  const act = async (action: string, extra: any = {}) => {
    setBusy(action); setErr(null);
    try { const r = await post(`/api/alerts/${a.id}/review`, { action, note: note || null, ...extra }); toast(action === 'work_order' ? (r.work_order_id ? 'Work order created' : 'Defect created for the shop') : 'Alert updated'); onDone(); }
    catch (e) { setErr(e); } finally { setBusy(''); }
  };
  const map = a.lat && a.lng ? `https://maps.google.com/?q=${a.lat},${a.lng}` : null;
  return (
    <Modal open onClose={onClose} title={a.event_type}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2"><StatusBadge value={a.severity} /><Badge>{label(a.category)}</Badge><StatusBadge value={a.status} /></div>
        <KV items={[['When', dateTime(a.occurred_at)], ['Unit', a.unit_number ? <Link className="text-blue-700" to={`/equipment/${a.equipment_id}`}>{a.unit_number}</Link> : '—'], ['Driver', a.driver_id ? <Link className="text-blue-700" to={`/drivers/${a.driver_id}`}>{a.driver_name}</Link> : '—'],
          ['Location', map ? <a className="inline-flex items-center gap-1 text-blue-700" href={map} target="_blank" rel="noreferrer">{a.address || 'Map'} <LuExternalLink /></a> : a.address || '—']]} />
        {a.description && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{a.description}</p>}
        {(a.video_url || a.category === 'safety') && <AlertVideo id={a.id} />}
        {a.status !== 'new' ? (
          <p className="text-sm text-slate-600">Reviewed by <b>{a.reviewed_by_name}</b> {ago(a.reviewed_at)} — {label(a.action)}{a.action_note && `: ${a.action_note}`}{a.work_order_id && <> · <Link className="text-blue-700" to={`/work-orders/${a.work_order_id}`}>work order</Link></>}{a.defect_id && <> · <Link className="text-blue-700" to={`/defects/${a.defect_id}`}>defect</Link></>}</p>
        ) : (
          <>
            <Field label="Note (coaching notes, reason for dismissing…)"><Textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <ErrorBox error={err} />
            <div className="grid grid-cols-2 gap-2">
              {can('alerts.review') && <Button variant="secondary" loading={busy === 'none'} onClick={() => act('none')}>Reviewed</Button>}
              {can('alerts.review') && a.driver_id && <Button variant="secondary" loading={busy === 'coaching'} onClick={() => act('coaching')}>Coached driver</Button>}
              {a.equipment_id && (can('workorders.edit') || can('defects.report')) && <Button icon={<LuWrench />} loading={busy === 'work_order'} onClick={() => act('work_order')}>{can('workorders.edit') ? 'Create work order' : 'Send to shop'}</Button>}
              {can('alerts.review') && <Button variant="ghost" loading={busy === 'dismissed'} onClick={() => (note.trim() ? act('dismissed') : setErr(new Error('Add a note saying why it is being dismissed.')))}>Dismiss</Button>}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ── Documents ──
const DOC_TYPES = { equipment: ['Registration / IRP cab card', 'Annual DOT inspection', 'Insurance card', 'Permit', 'Lease agreement', 'Title', 'Other'], driver: ['CDL', 'DOT medical card', 'MVR', 'PSP report', 'Drug test', 'Contract', 'MVR review', 'Drug & alcohol clearinghouse query', 'Road test certificate', 'Other'], company: ['IFTA license', 'UCR registration', 'Operating authority (MC)', 'Insurance policy', 'IRP account', 'Other'] };

export function Documents() {
  const { can } = useAuth();
  const toast = useToast();
  const [filter, setFilter] = useSearchParam('f', 'attention');
  const [newParam] = useSearchParam('new');
  const { data, loading, error, reload } = useApi<any[]>(`/api/documents${filter === 'attention' ? '?status=attention' : filter !== 'all' ? `?owner_type=${filter}` : ''}`);
  const [edit, setEdit] = useState<any>(null);
  useEffect(() => { if (newParam) { const [t, i] = newParam.split(':'); setEdit({ owner_type: t, owner_id: i }); } }, [newParam]);
  return (
    <>
      <PageHeader title="Documents & expirations" subtitle="Registrations, inspections, CDLs, medical cards, permits — with reminders before they expire" actions={can('documents.edit') && <Button icon={<LuPlus />} onClick={() => setEdit({ owner_type: 'equipment' })}>Add document</Button>} />
      <Card pad={false}>
        <div className="border-b border-slate-100 p-3"><Chips value={filter} onChange={setFilter} options={[{ value: 'attention', label: 'Expired / within 60 days' }, { value: 'equipment', label: 'Equipment' }, { value: 'driver', label: 'Drivers' }, { value: 'company', label: 'Company' }, { value: 'all', label: 'All' }]} /></div>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <Table rows={data!} onRow={can('documents.edit') ? setEdit : undefined} empty="Nothing expiring. 👍" rowClass={(r: any) => (r.expiry_status === 'expired' ? 'bg-red-50/60' : '')} cols={[
            { key: 'doc', header: 'Document', mobile: 'title', render: (r: any) => <span className="font-semibold">{r.doc_type} — {r.owner_type === 'equipment' ? `Unit ${r.owner_name}` : r.owner_name}</span> },
            { key: 'owner_type', header: 'For', render: (r: any) => label(r.owner_type) }, { key: 'number', header: 'Number', render: (r: any) => r.number || '—' },
            { key: 'expires_at', header: 'Expires', render: (r: any) => date(r.expires_at) },
            { key: 'days', header: 'Days left', render: (r: any) => r.days_left == null ? '—' : <span className={r.days_left < 0 ? 'font-bold text-red-700' : r.days_left <= 30 ? 'font-semibold text-amber-700' : ''}>{r.days_left < 0 ? `${-r.days_left} days ago` : r.days_left}</span> },
            { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.expiry_status} /> }]} />
        )}</Loadable>
      </Card>
      <DocModal doc={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); toast('Document saved'); }} />
    </>
  );
}

function DocModal({ doc, onClose, onSaved }: { doc: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({});
  const [files, setFiles] = useState<any[]>([]);
  const [err, setErr] = useState<any>(null);
  const { data: drivers } = useApi<any[]>(doc && f.owner_type === 'driver' ? '/api/drivers' : null);
  useEffect(() => { if (doc) { setF({ reminder: (doc.reminder_days || [60, 30, 7]).join(', '), ...doc }); setFiles([]); setErr(null); } }, [doc]);
  if (!doc) return null;
  const types = (DOC_TYPES as any)[f.owner_type] || [];
  return (
    <Modal open onClose={onClose} title={doc.id ? 'Edit document' : 'Add document'} footer={<>
      {doc.id && <Button variant="ghost" className="mr-auto" onClick={async () => { await del(`/api/documents/${doc.id}`); onSaved(); }}>Delete</Button>}
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button onClick={async () => {
        setErr(null);
        const body = { owner_type: f.owner_type, owner_id: f.owner_type === 'company' ? null : f.owner_id, doc_type: f.doc_type, number: f.number || null, issued_at: f.issued_at || null, expires_at: f.expires_at || null, notes: f.notes || null,
          reminder_days: String(f.reminder).split(/[,\s]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n)), file_id: files[0]?.id ?? undefined };
        try { doc.id ? await patch(`/api/documents/${doc.id}`, body) : await post('/api/documents', body); onSaved(); } catch (e) { setErr(e); }
      }}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Belongs to"><Select value={f.owner_type} disabled={!!doc.id} onChange={(e) => setF({ ...f, owner_type: e.target.value, owner_id: '', doc_type: '' })}><option value="equipment">Unit</option><option value="driver">Driver</option><option value="company">Company</option></Select></Field>
        {f.owner_type === 'equipment' && <Field label="Unit"><UnitSelect value={f.owner_id || ''} onChange={(v) => setF({ ...f, owner_id: v })} /></Field>}
        {f.owner_type === 'driver' && <Field label="Driver"><Select value={f.owner_id || ''} onChange={(e) => setF({ ...f, owner_id: e.target.value })}><option value="">Select…</option>{(drivers || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>}
        <Field label="Document type" required><Input list="doctypes" value={f.doc_type || ''} onChange={(e) => setF({ ...f, doc_type: e.target.value })} /><datalist id="doctypes">{types.map((t: string) => <option key={t} value={t} />)}</datalist></Field>
        <Field label="Number"><Input value={f.number || ''} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
        <Field label="Issued"><Input type="date" value={f.issued_at || ''} onChange={(e) => setF({ ...f, issued_at: e.target.value })} /></Field>
        <Field label="Expires"><Input type="date" value={f.expires_at || ''} onChange={(e) => setF({ ...f, expires_at: e.target.value })} /></Field>
        <Field label="Remind (days before)" hint="e.g. 60, 30, 7"><Input value={f.reminder} onChange={(e) => setF({ ...f, reminder: e.target.value })} /></Field>
        <Field label="Copy of document" className="sm:col-span-2"><PhotoPicker value={files} onChange={setFiles} accept="image/*,application/pdf" label="Attach" capture={false} max={1} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes || ''} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

// ── Reports ──
export function Reports() {
  const { data: list } = useApi<any[]>('/api/reports');
  const [key, setKey] = useSearchParam('r', 'cost_by_unit');
  const [from, setFrom] = useSearchParam('from', daysFromToday(-90));
  const [to, setTo] = useSearchParam('to', today());
  const { data, loading, error, reload } = useApi<any>(list?.some((r) => r.key === key) ? `/api/reports/${key}?from=${from}&to=${to}` : null);
  useEffect(() => { if (list?.length && !list.some((r) => r.key === key)) setKey(list[0].key); }, [list]);
  const presets: [string, number][] = [['30 days', 30], ['90 days', 90], ['This year', -1], ['12 months', 365]];
  return (
    <>
      <PageHeader title="Reports" actions={data && <a href={`/api/reports/${key}.csv?from=${from}&to=${to}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50"><LuDownload /> Export CSV (Excel)</a>} />
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <Card pad={false}><ul className="p-2">{(list || []).map((r) => <li key={r.key}><button onClick={() => setKey(r.key)} className={cx('w-full rounded-lg px-3 py-2 text-left text-sm font-medium', r.key === key ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100')}>{r.title}</button></li>)}</ul></Card>
        <Card title={data?.title} pad={false} actions={<div className="flex flex-wrap items-center gap-2">
          {presets.map(([l, d]) => <button key={l} className="text-xs font-semibold text-blue-700" onClick={() => { setFrom(d === -1 ? `${new Date().getFullYear()}-01-01` : daysFromToday(-d)); setTo(today()); }}>{l}</button>)}
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" /><span className="text-slate-400">–</span><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" /></div>}>
          <Loadable loading={loading || !data} error={error} onRetry={reload}>{() => {
            const totals = data.columns.filter((c: any) => c.money).map((c: any) => [c.label, data.rows.reduce((a: number, r: any) => a + Number(r[c.key] || 0), 0)]);
            return (
              <>
                {totals.length > 0 && <div className="flex flex-wrap gap-4 border-b border-slate-100 px-4 py-3 text-sm">{totals.map(([l, v]: any) => <span key={l}>{l}: <b>{money(v)}</b></span>)}</div>}
                <Table rows={data.rows} empty="No data for this period." cols={data.columns.map((c: any, i: number) => ({ key: c.key, header: c.label, mobile: i === 0 ? 'title' : true, render: (r: any) => c.money ? money(r[c.key]) : typeof r[c.key] === 'boolean' ? (r[c.key] ? 'Yes' : 'No') : r[c.key] ?? '—' }))} />
              </>
            );
          }}</Loadable>
        </Card>
      </div>
    </>
  );
}

/** The bill itself (PDF / photo) as proof: open buttons, thumbnails, and an upload when it is missing. */
function BillCard({ i, canAdd, onAdded }: { i: any; canAdd: boolean; onAdded: () => void }) {
  const [up, setUp] = useState<any[]>([]);
  const [err, setErr] = useState<any>(null);
  const has = (i.files || []).length > 0;
  useEffect(() => {
    if (!up.length) return;
    post(`/api/invoices/${i.id}/files`, { file_ids: up.map((x) => x.id) }).then(() => { setUp([]); onAdded(); }).catch(setErr);
  }, [up]);
  return (
    <Card title={<span>📄 Bill / proof</span>} actions={has ? <ProofButtons files={i.files} /> : null}>
      {has ? <FileThumbs files={i.files} /> : <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">⚠️ No PDF or photo of the bill is attached to this invoice yet.</p>}
      {canAdd && <div className={has ? 'mt-3' : ''}><PhotoPicker value={up} onChange={setUp} accept="image/*,application/pdf" label={has ? 'Add another PDF / photo' : 'Upload the bill (PDF / photo)'} capture={false} max={5} /></div>}
      <ErrorBox error={err} />
    </Card>
  );
}
