// Defects + work orders.
import React, { useEffect, useState } from 'react';
import { LuCheck, LuLock, LuPencil, LuPlus, LuShieldCheck, LuTrash2, LuWrench } from 'react-icons/lu';
import { del, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, date, dateTime, duration, fromCents, label, miles, money, toCents } from '../lib/format';
import { useApi, useDebounced } from '../lib/hooks';
import { Link, navigate, useSearchParam } from '../lib/router';
import { Badge, Button, Card, Chips, ErrorBox, Field, Input, KV, Loadable, Modal, PageHeader, ReasonModal, SearchBox, Segmented, Select, StatusBadge, Table, Textarea, cx, useToast } from '../components/ui';
import { FileThumbs, History, PhotoGrid, PhotoPicker, SignaturePad, UnitSelect, UserSelect } from '../components/widgets';
import { uploadFile } from '../lib/upload';
import { PriceCheckRows, PriceCheckSummary } from '../components/PriceCheck';

const shopText = (w: any) => (w.shop_vendor_id ? (w.shop_short_name ? `${w.shop_short_name} (${String(w.shop_vendor_name).replace(/[,\s]+(llc|inc|corp|co)\.?$/i, '')})` : w.shop_vendor_name) : w.shop_name ? `Other — ${w.shop_name}` : 'Other');

const CATEGORIES = ['engine', 'brakes', 'tires', 'electrical', 'lights', 'suspension', 'steering', 'body', 'cab', 'reefer', 'hvac', 'exhaust', 'transmission', 'pm', 'dot', 'pretrip', 'other'];

export function DefectsList() {
  const [status, setStatus] = useSearchParam('status', 'active');
  const [severity, setSeverity] = useSearchParam('severity', '');
  const [search, setSearch] = useState('');
  const s = useDebounced(search);
  const { data, loading, error, reload } = useApi<any[]>(`/api/defects?${new URLSearchParams({ status, ...(severity ? { severity } : {}), ...(s ? { search: s } : {}) })}`, { poll: 60_000 });
  return (
    <>
      <PageHeader title="Defects" subtitle="Every reported problem, until it is repaired and signed off" actions={<Button variant="danger" icon={<LuPlus />} onClick={() => navigate('/report-defect')}>Report a problem</Button>} />
      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-3">
            <Chips value={status} onChange={setStatus} options={[{ value: 'active', label: 'Open' }, { value: 'repaired', label: 'Repaired (to verify)' }, { value: 'closed,no_repair_needed', label: 'Closed' }, { value: 'all', label: 'All' }]} />
            <Chips value={severity} onChange={setSeverity} options={[{ value: '', label: 'Any severity' }, { value: 'critical', label: 'Critical' }, { value: 'major', label: 'Major' }, { value: 'minor', label: 'Minor' }]} />
          </div>
          <SearchBox value={search} onChange={setSearch} placeholder="Unit or description…" />
        </div>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <Table rows={data!} onRow={(r: any) => navigate(`/defects/${r.id}`)} empty="No defects here. 👍" rowClass={(r: any) => (r.severity === 'critical' && ['open', 'assigned', 'in_repair'].includes(r.status) ? 'bg-red-50/70' : '')} cols={[
            { key: 'unit_number', header: 'Unit', mobile: 'title', render: (r: any) => <span className="font-semibold">Unit {r.unit_number} — <span className="font-normal">{r.description}</span></span> },
            { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> },
            { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> },
            { key: 'source', header: 'Source', render: (r: any) => label(r.source), mobile: false },
            { key: 'reported', header: 'Reported', render: (r: any) => <span className={['open', 'assigned', 'in_repair'].includes(r.status) && r.age_hours > (r.severity === 'minor' ? 720 : 24) ? 'font-semibold text-red-700' : ''}>{ago(r.reported_at)}</span> },
            { key: 'reported_by_name', header: 'By' }, { key: 'assigned_to_name', header: 'Assigned', render: (r: any) => r.assigned_to_name || '—' },
            { key: 'wo', header: 'WO', render: (r: any) => (r.wo_number ? `#${r.wo_number}` : '—') }]} />
        )}</Loadable>
      </Card>
    </>
  );
}

/** Add more photos to an existing defect. */
function AddDefectPhotos({ id, onAdded }: { id: string; onAdded: () => void }) {
  const [p, setP] = useState<{ id: string; preview?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  return (
    <div className="mt-4 border-t border-slate-100 pt-3">
      <div className="mb-2 text-sm font-semibold text-slate-700">📷 Add photos</div>
      <PhotoPicker value={p} onChange={setP} label="Photo" />
      <ErrorBox error={err} />
      {p.length > 0 && <Button className="mt-2" loading={busy} onClick={async () => { setBusy(true); setErr(null); try { await post(`/api/defects/${id}/photos`, { photo_ids: p.map((x) => x.id) }); setP([]); onAdded(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Save {p.length} photo{p.length === 1 ? '' : 's'}</Button>}
    </div>
  );
}

export function DefectDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data: d, loading, error, reload } = useApi<any>(`/api/defects/${id}`);
  const [modal, setModal] = useState<'' | 'repaired' | 'norepair' | 'severity' | 'close'>('');
  const [assignee, setAssignee] = useState('');
  const [sev, setSev] = useState('major');
  const act = async (path: string, body: any, msg: string) => { await post(`/api/defects/${id}/${path}`, body); reload(); toast(msg); };
  return (
    <Loadable loading={loading && !d} error={error} onRetry={reload}>{() => {
      const open = ['open', 'assigned', 'in_repair'].includes(d.status);
      return (
        <>
          <PageHeader back="/defects" title={<span className="flex flex-wrap items-center gap-2">Defect — Unit {d.unit_number} <StatusBadge value={d.severity} /> <StatusBadge value={d.status} /></span>} subtitle={`Reported ${dateTime(d.reported_at)} by ${d.reported_by_name || 'system'} · ${label(d.source)}`} />
          {d.severity === 'critical' && open && <div className="mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"><b>Unit {d.unit_number} is out of service</b> until this defect is repaired (or certified as not needing repair).</div>}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <Card title="Problem"><p className="whitespace-pre-wrap text-slate-800">{d.description}</p>
                <div className="mt-4">{d.photos.length ? <PhotoGrid files={d.photos} red /> : <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-800">📷 No photo yet — add one so the shop can see the problem.</p>}</div>
                <AddDefectPhotos id={d.id} onAdded={() => { reload(); toast('Photo added'); }} /></Card>
              {(d.repair_notes || d.close_reason) && (
                <Card title="Resolution">
                  {d.repair_notes && <p className="text-sm"><b>Repair:</b> {d.repair_notes} <span className="text-slate-500">— {d.repaired_by_name}, {dateTime(d.repaired_at)}</span></p>}
                  {d.close_reason && <p className="mt-1 text-sm"><b>{d.status === 'no_repair_needed' ? 'No repair needed' : 'Closed'}:</b> {d.close_reason} <span className="text-slate-500">— {d.closed_by_name}, {dateTime(d.closed_at)}</span></p>}
                </Card>
              )}
              <History table="defects" id={d.id} />
            </div>
            <div className="space-y-4">
              <Card title="Details"><KV items={[['Unit', <Link className="text-blue-700" to={`/equipment/${d.equipment_id}`}>{d.unit_number}</Link>], ['Unit status', <StatusBadge value={d.equipment_status} />], ['Category', label(d.category)], ['Assigned to', d.assigned_to_name], ['Work order', d.work_order_id ? <Link className="text-blue-700" to={`/work-orders/${d.work_order_id}`}>#{d.wo_number}</Link> : '—'], ['Open for', open ? duration(d.age_hours) : '—']]} /></Card>
              {can('defects.resolve') && open && (
                <Card title="Actions">
                  <div className="space-y-3">
                    <div className="flex gap-2"><div className="flex-1"><UserSelect role="mechanic" value={assignee || d.assigned_to || ''} onChange={setAssignee} /></div><Button variant="secondary" disabled={!assignee} onClick={() => act('assign', { user_id: assignee }, 'Assigned')}>Assign</Button></div>
                    {can('workorders.edit') && !d.work_order_id && <Button className="w-full" variant="secondary" icon={<LuWrench />} onClick={() => navigate(`/work-orders/new?unit=${d.equipment_id}&defect=${d.id}`)}>Create work order</Button>}
                    <Button className="w-full" variant="success" icon={<LuCheck />} onClick={() => setModal('repaired')}>Mark repaired (sign)</Button>
                    <Button className="w-full" variant="secondary" onClick={() => setModal('norepair')}>No repair needed</Button>
                    <Button className="w-full" variant="ghost" onClick={() => { setSev(d.severity); setModal('severity'); }}>Change severity</Button>
                  </div>
                </Card>
              )}
              {can('defects.resolve') && d.status === 'repaired' && <Card title="Verify"><p className="mb-3 text-sm text-slate-600">Repair was certified. Close it once verified (e.g. driver confirmed on next pre-trip).</p><Button className="w-full" onClick={() => setModal('close')}>Verify & close</Button></Card>}
            </div>
          </div>
          <ReasonModal open={modal === 'repaired'} onClose={() => setModal('')} title="Certify repair" label="What was repaired? (this is your repair certification)" confirm="Sign as repaired" onSubmit={(r) => act('repaired', { notes: r }, 'Marked repaired')} />
          <ReasonModal open={modal === 'norepair'} onClose={() => setModal('')} title="Certify no repair needed" label="Why is no repair needed?" confirm="Certify" onSubmit={(r) => act('no-repair', { reason: r }, 'Certified — no repair needed')} />
          <ReasonModal open={modal === 'close'} onClose={() => setModal('')} title="Verify & close" label="Verification note" confirm="Close defect" onSubmit={(r) => act('close', { note: r }, 'Defect closed')} />
          <ReasonModal open={modal === 'severity'} onClose={() => setModal('')} title="Change severity" confirm="Save" onSubmit={(r) => act('severity', { severity: sev, reason: r }, 'Severity changed')}>
            <Segmented value={sev} onChange={setSev} options={[{ value: 'minor', label: 'Minor' }, { value: 'major', label: 'Major', tone: 'yellow' }, { value: 'critical', label: 'Critical', tone: 'red' }] as any} />
          </ReasonModal>
        </>
      );
    }}</Loadable>
  );
}

// ── Work orders ──
export function WorkOrdersList() {
  const { can } = useAuth();
  const [status, setStatus] = useSearchParam('status', 'active');
  const [mine, setMine] = useSearchParam('mine', '');
  const [search, setSearch] = useState('');
  const s = useDebounced(search);
  const [wty, setWty] = useSearchParam('warranty', '');
  const { data, loading, error, reload } = useApi<any[]>(`/api/work-orders?${new URLSearchParams({ status: wty ? 'all' : status, ...(wty ? { warranty: wty } : {}), ...(mine ? { assigned_to: 'me' } : {}), ...(s ? { search: s } : {}) })}`);
  const costs = can('costs.view');
  return (
    <>
      <PageHeader title="Work orders" actions={can('workorders.edit') && <Button icon={<LuPlus />} onClick={() => navigate('/work-orders/new')}>New work order</Button>} />
      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-3">
            <Chips value={status} onChange={setStatus} options={[{ value: 'active', label: 'Active' }, { value: 'open', label: 'Open' }, { value: 'in_progress', label: 'In progress' }, { value: 'waiting_parts', label: 'Waiting parts' }, { value: 'completed', label: 'Completed' }, { value: 'all', label: 'All' }]} />
            {can('workorders.edit') && <Chips value={mine} onChange={setMine} options={[{ value: '', label: 'Everyone' }, { value: '1', label: 'Assigned to me' }]} />}
            <Chips value={wty} onChange={setWty} options={[{ value: '', label: 'Any' }, { value: '1', label: '🛡 Warranty' }, { value: 'open', label: 'Open warranty claims' }]} />
          </div>
          <SearchBox value={search} onChange={setSearch} placeholder="WO #, unit, part #, serial, claim #…" />
        </div>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <Table rows={data!} onRow={(r: any) => navigate(`/work-orders/${r.id}`)} empty="No work orders." cols={[
            { key: 'wo', header: 'WO #', mobile: 'title', render: (r: any) => <span className="font-semibold">#{r.wo_number} · Unit {r.unit_number}</span> },
            { key: 'description', header: 'Work' }, { key: 'priority', header: 'Priority', render: (r: any) => <StatusBadge value={r.priority} /> },
            { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }, { key: 'category', header: 'Category', render: (r: any) => label(r.category) },
            { key: 'parts', header: 'Part #', render: (r: any) => r.part_numbers ? <span className="line-clamp-2 max-w-[200px] font-mono text-xs" title={r.part_numbers}>{r.part_numbers}</span> : <span className="text-slate-400">—</span> },
            { key: 'warranty', header: 'Warranty', render: (r: any) => r.warranty
              ? <Badge tone={WTY_TONE[r.warranty_status] ?? 'purple'}>🛡 {WTY_STATUS[r.warranty_status] ?? 'Not filed yet'}{r.warranty_claim_number ? ` · #${r.warranty_claim_number}` : ''}</Badge>
              : r.parts_with_warranty ? <Badge tone="purple">🛡 {r.parts_with_warranty} part{r.parts_with_warranty > 1 ? 's' : ''} covered</Badge> : <span className="text-slate-400">—</span> },
            { key: 'assigned_to_name', header: 'Mechanic', render: (r: any) => r.assigned_to_name || <span className="text-slate-400">Unassigned</span> },
            { key: 'shop', header: 'Shop', render: (r: any) => <span className={r.shop_vendor_id ? '' : 'text-slate-400'}>{r.shop_short_name || r.shop_vendor_name || r.shop_name || 'Other'}</span> },
            { key: 'opened_at', header: 'Opened', render: (r: any) => ago(r.opened_at) }, ...(costs ? [{ key: 'cost', header: 'Cost', render: (r: any) => money(r.total_cost_cents) }] : [])]} />
        )}</Loadable>
      </Card>
    </>
  );
}

export function WorkOrderNew() {
  const [unit] = useSearchParam('unit');
  const [defect] = useSearchParam('defect');
  const { can } = useAuth();
  const [f, setF] = useState<any>({ equipment_id: unit, priority: 'normal', category: 'other', defect_ids: defect ? [defect] : [] });
  const { data: defects } = useApi<any[]>(f.equipment_id ? `/api/defects?equipment_id=${f.equipment_id}` : null);
  const { data: settings } = useApi<any>('/api/settings');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (defect && defects) { const d = defects.find((x) => x.id === defect); if (d && !f.description) setF((p: any) => ({ ...p, description: d.description, category: CATEGORIES.includes(d.category) ? d.category : 'other', priority: d.severity === 'critical' ? 'urgent' : d.severity === 'major' ? 'high' : 'normal' })); } }, [defects]);
  void settings;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader back="/work-orders" title="New work order" />
      <Card>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Unit" required className="sm:col-span-2"><UnitSelect value={f.equipment_id || ''} onChange={(v) => setF({ ...f, equipment_id: v, defect_ids: [] })} /></Field>
          <Field label="Work to do" required className="sm:col-span-2" error={err?.fields?.description}><Textarea value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</Select></Field>
          <Field label="Priority"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['urgent', 'high', 'normal', 'low'].map((c) => <option key={c} value={c}>{label(c)}</option>)}</Select></Field>
          <Field label="Assign to"><UserSelect role="mechanic" value={f.assigned_to || ''} onChange={(v) => setF({ ...f, assigned_to: v || null })} /></Field>
          <Field label="Shop"><ShopSelect vendorId={f.shop_vendor_id || null} name={f.shop_name || null} onChange={(v) => setF({ ...f, ...v })} /></Field>
          {can('costs.view') && <Field label="Labor rate ($/hour)"><Input inputMode="decimal" value={f.labor_rate ?? ''} onChange={(e) => setF({ ...f, labor_rate: e.target.value })} placeholder="e.g. 95.00" /></Field>}
          {!!defects?.length && (
            <Field label="Defects this fixes" className="sm:col-span-2">
              <div className="space-y-1.5 rounded-lg border border-slate-200 p-3">
                {defects.map((d) => (
                  <label key={d.id} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5 h-5 w-5 accent-blue-600" disabled={!!d.work_order_id} checked={f.defect_ids.includes(d.id)} onChange={(e) => setF({ ...f, defect_ids: e.target.checked ? [...f.defect_ids, d.id] : f.defect_ids.filter((x: string) => x !== d.id) })} />
                    <span><StatusBadge value={d.severity} /> {d.description} {d.work_order_id && <span className="text-xs text-slate-500">(already on WO #{d.wo_number})</span>}</span>
                  </label>
                ))}
              </div>
            </Field>
          )}
        </div>
        <div className="mt-3"><ErrorBox error={err} /></div>
        <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => history.back()}>Cancel</Button>
          <Button loading={busy} disabled={!f.equipment_id || !f.description} onClick={async () => {
            setBusy(true); setErr(null);
            try {
              const wo = await post('/api/work-orders', { equipment_id: f.equipment_id, description: f.description, category: f.category, priority: f.priority, assigned_to: f.assigned_to || null, shop_vendor_id: f.shop_vendor_id || null, shop_name: f.shop_name || null, defect_ids: f.defect_ids, labor_rate_cents: f.labor_rate ? toCents(f.labor_rate) : undefined });
              navigate(`/work-orders/${wo.id}`, { replace: true });
            } catch (e) { setErr(e); } finally { setBusy(false); }
          }}>Create work order</Button></div>
      </Card>
    </div>
  );
}

/** Repair shop picker: ITTR and the other shops (vendors), "Other", and "+ Add a new shop…". */
export function ShopSelect({ vendorId, name, onChange }: { vendorId: string | null; name: string | null; onChange: (v: { shop_vendor_id: string | null; shop_name: string | null }) => void }) {
  const { can } = useAuth();
  const { data: shops, reload } = useApi<any[]>('/api/shops');
  const [other, setOther] = useState(name || '');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [err, setErr] = useState<any>(null);
  useEffect(() => setOther(name || ''), [name]);
  const val = vendorId || 'other';
  return (
    <div className="space-y-2">
      <Select value={val} onChange={(e) => {
        const v = e.target.value;
        if (v === '__add') { setNewName(''); setErr(null); setAdding(true); return; }
        onChange(v === 'other' ? { shop_vendor_id: null, shop_name: other.trim() || null } : { shop_vendor_id: v, shop_name: null });
      }}>
        {(shops || []).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        <option value="other">Other</option>
        {can('vendors.edit') && <option value="__add">+ Add a new shop…</option>}
      </Select>
      {val === 'other' && <Input placeholder="Shop name (if you know it)" value={other} onChange={(e) => setOther(e.target.value)} onBlur={() => other.trim() !== (name || '') && onChange({ shop_vendor_id: null, shop_name: other.trim() || null })} />}
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a repair shop" footer={<><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button>
        <Button disabled={newName.trim().length < 2} onClick={async () => {
          try { const v = await post('/api/vendors', { name: newName.trim() }); await reload(); setAdding(false); onChange({ shop_vendor_id: v.id, shop_name: null }); }
          catch (e) { setErr(e); }
        }}>Add shop</Button></>}>
        <Field label="Shop name" required><Input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Instant Truck Trailer Repair LLC" /></Field>
        <div className="mt-2"><ErrorBox error={err} /></div>
      </Modal>
    </div>
  );
}

export function WorkOrderDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data: w, loading, error, reload } = useApi<any>(`/api/work-orders/${id}`);
  const [part, setPart] = useState<any>({ qty: '1' });
  const [partEdit, setPartEdit] = useState<any>(null);
  const [complete, setComplete] = useState(false);
  const [reopen, setReopen] = useState(false);
  const [delWo, setDelWo] = useState(false);
  const [labor, setLabor] = useState('');
  const [rate, setRate] = useState('');
  const [err, setErr] = useState<any>(null);
  const costs = can('costs.view');
  useEffect(() => { if (w) { setLabor(String(w.labor_hours ?? '')); setRate(fromCents(w.labor_rate_cents)); } }, [w?.id, w?.labor_hours, w?.labor_rate_cents]);
  return (
    <Loadable loading={loading && !w} error={error} onRetry={reload}>{() => {
      const editable = can('workorders.edit') && !w.locked_at;
      const upd = async (body: any, msg = 'Saved') => { setErr(null); try { await patch(`/api/work-orders/${id}`, body); reload(); toast(msg); } catch (e) { setErr(e); } };
      return (
        <>
          <PageHeader back="/work-orders" title={<span className="flex flex-wrap items-center gap-2">WO #{w.wo_number} — Unit {w.unit_number} <StatusBadge value={w.status} /> <StatusBadge value={w.priority} />{w.locked_at && <Badge tone="gray"><LuLock className="mr-1" />Locked</Badge>}</span>}
            subtitle={`Opened ${dateTime(w.opened_at)} by ${w.created_by_name || 'system'} · ${label(w.source)}`}
            actions={<>{can('costs.manage') && <Button variant="ghost" onClick={() => setDelWo(true)}>🗑 Delete</Button>}{w.locked_at && can('workorders.reopen') && <Button variant="secondary" onClick={() => setReopen(true)}>Reopen</Button>}
              {editable && !['completed', 'cancelled'].includes(w.status) && <Button variant="success" icon={<LuCheck />} onClick={() => setComplete(true)}>Complete & sign</Button>}</>} />
          <ErrorBox error={err} />
          {w.unit_warranties?.length > 0 && (
            <div className="mt-2 rounded-xl border border-purple-300 bg-purple-50 px-4 py-3 text-sm text-purple-900">
              <div className="flex items-center gap-2 font-semibold"><LuShieldCheck className="text-lg" /> Parts on unit {w.unit_number} still under warranty — check before paying for this repair:</div>
              <ul className="mt-1 list-disc pl-6">{w.unit_warranties.map((p: any) => (
                <li key={p.id}><b>{p.description}</b>{p.part_number && <> · #{p.part_number}</>}{p.serial_number && <> · SN {p.serial_number}</>} — {warrantyLeft(p)}
                  {' '}(<Link className="underline" to={`/work-orders/${p.work_order_id}`}>WO #{p.wo_number}</Link>{p.supplier && `, ${p.supplier}`})</li>))}</ul>
            </div>
          )}
          <div className="mt-2 grid gap-4 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <Card title="Work"><p className="whitespace-pre-wrap text-slate-800">{w.description}</p>{w.resolution && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900"><b>Work performed:</b> {w.resolution}<br /><span className="text-xs">Signed by {w.signed_by_name} · {dateTime(w.signed_at)}</span></p>}</Card>
              {w.defects.length > 0 && <Card title="Defects on this work order" pad={false}><Table rows={w.defects} onRow={(r: any) => navigate(`/defects/${r.id}`)} cols={[{ key: 'description', header: 'Defect', mobile: 'title' }, { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} /></Card>}
              {editable && <AiFill w={w} costs={costs} canOil={can('pm.inspect')} onApplied={(m) => { reload(); toast(m); }} />}
              {w.files?.length > 0 && <Card title={`📎 Documents (${w.files.length})`}><FileThumbs files={w.files} /></Card>}
              <Card title="Parts" pad={false}>
                <Table rows={w.parts} empty="No parts added." cols={[{ key: 'description', header: 'Part', mobile: 'title', render: (r: any) => <div>{r.description}{r.supplier && <div className="text-xs text-slate-500">from {r.supplier}</div>}</div> },
                  { key: 'part_number', header: 'Part #', render: (r: any) => <div>{r.part_number || '—'}{r.serial_number && <div className="font-mono text-xs text-slate-500">SN {r.serial_number}</div>}</div> }, { key: 'qty', header: 'Qty' },
                  { key: 'wty', header: 'Part warranty', render: (r: any) => r.warranty_months || r.warranty_miles ? <Badge tone="purple">🛡 {[r.warranty_months && `${r.warranty_months} mo`, r.warranty_miles && `${miles(r.warranty_miles)}`].filter(Boolean).join(' / ')}</Badge> : <span className="text-slate-400">—</span> },
                  ...(costs ? [{ key: 'unit', header: 'Unit cost', render: (r: any) => money(r.unit_cost_cents) }, { key: 'line', header: 'Line', render: (r: any) => money(Math.round(r.qty * r.unit_cost_cents)) }] : []),
                  ...(can('workorders.edit') ? [{ key: 'x', header: '', render: (r: any) => <span className="flex gap-2">
                    <button title="Part #, serial, warranty" className="text-slate-400 hover:text-blue-700" onClick={(e) => { e.stopPropagation(); setPartEdit({ ...r }); }}><LuPencil /></button>
                    {editable && <button title="Remove part" className="text-slate-400 hover:text-red-600" onClick={async (e) => { e.stopPropagation(); await del(`/api/work-orders/${id}/parts/${r.id}`); reload(); }}><LuTrash2 /></button>}</span> }] : [])]} />
                {!editable && can('workorders.edit') && w.parts.length > 0 && <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">Work order is locked — you can still fix part #, serial # and warranty with the ✏️ button.</p>}
                {editable && (<>
                  <div className="grid grid-cols-2 gap-2 border-t border-slate-100 px-3 pt-3 sm:grid-cols-4">
                    <Input placeholder="Serial # (optional)" value={part.serial_number || ''} onChange={(e) => setPart({ ...part, serial_number: e.target.value })} />
                    <Input placeholder="Supplier / bought from" value={part.supplier || ''} onChange={(e) => setPart({ ...part, supplier: e.target.value })} />
                    <Input placeholder="Warranty months" inputMode="numeric" value={part.warranty_months || ''} onChange={(e) => setPart({ ...part, warranty_months: e.target.value })} />
                    <Input placeholder="Warranty miles" inputMode="numeric" value={part.warranty_miles || ''} onChange={(e) => setPart({ ...part, warranty_miles: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-[1fr_120px_80px_120px_auto]">
                    <Input placeholder="Part description" value={part.description || ''} onChange={(e) => setPart({ ...part, description: e.target.value })} className="col-span-2 sm:col-span-1" />
                    <Input placeholder="Part #" value={part.part_number || ''} onChange={(e) => setPart({ ...part, part_number: e.target.value })} />
                    <Input placeholder="Qty" inputMode="decimal" value={part.qty} onChange={(e) => setPart({ ...part, qty: e.target.value })} />
                    {costs ? <Input placeholder="$ each" inputMode="decimal" value={part.cost || ''} onChange={(e) => setPart({ ...part, cost: e.target.value })} /> : <span />}
                    <Button variant="secondary" icon={<LuPlus />} disabled={!part.description} onClick={async () => {
                      setErr(null);
                      try { await post(`/api/work-orders/${id}/parts`, { description: part.description, part_number: part.part_number || null, qty: Number(part.qty) || 1, unit_cost_cents: toCents(part.cost) || 0,
                        serial_number: part.serial_number || null, supplier: part.supplier || null, warranty_months: part.warranty_months ? Number(part.warranty_months) : null, warranty_miles: part.warranty_miles ? Number(String(part.warranty_miles).replace(/\D/g, '')) : null }); setPart({ qty: '1' }); reload(); }
                      catch (e) { setErr(e); }
                    }}>Add</Button>
                  </div>
                </>)}
              </Card>
              <History table="work_orders" id={w.id} />
            </div>
            <div className="space-y-4">
              <Card title="Details">
                <div className="space-y-3">
                  <KV items={[['Unit', <Link className="text-blue-700" to={`/equipment/${w.equipment_id}`}>{w.unit_number}</Link>], ['Shop', shopText(w)], ['Category', label(w.category)], ['Opened', date(w.opened_at)], ['Started', date(w.started_at)], ['Completed', date(w.completed_at)], ['Odometer', miles(w.odometer)]]} />
                  {editable && !['completed', 'cancelled'].includes(w.status) && (
                    <>
                      <Field label="Status"><Select value={w.status} onChange={(e) => upd({ status: e.target.value }, 'Status updated')}>{['open', 'in_progress', 'waiting_parts', 'cancelled'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</Select></Field>
                      <Field label="Shop"><ShopSelect vendorId={w.shop_vendor_id} name={w.shop_name} onChange={(v) => upd(v, 'Shop saved')} /></Field>
                      <Field label="Mechanic"><UserSelect role="mechanic" value={w.assigned_to || ''} onChange={(v) => upd({ assigned_to: v || null }, 'Assigned')} /></Field>
                      <Field label="Priority"><Select value={w.priority} onChange={(e) => upd({ priority: e.target.value })}>{['urgent', 'high', 'normal', 'low'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</Select></Field>
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Labor hours"><Input inputMode="decimal" value={labor} onChange={(e) => setLabor(e.target.value)} onBlur={() => labor !== String(w.labor_hours) && upd({ labor_hours: labor || 0 })} /></Field>
                        {costs && <Field label="Rate $/h"><Input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} onBlur={() => toCents(rate) !== w.labor_rate_cents && upd({ labor_rate_cents: toCents(rate) || 0 })} /></Field>}
                      </div>
                    </>
                  )}
                  {w.shop_vendor_id && w.status !== 'cancelled' && (() => {
                    const done = w.status === 'completed';
                    const sentAt = done ? w.tg_shop_sent_at : (w.tg_shop_new_vendor_id === w.shop_vendor_id ? w.tg_shop_new_sent_at : null);
                    return (
                      <div className="rounded-lg bg-slate-50 p-3 text-sm">
                        {!w.shop_linked ? <div className="text-slate-600">The shop's Telegram group isn't linked yet (Settings → Telegram → Shop bot).</div>
                          : sentAt ? <div className="text-slate-600">📨 {done ? '"Work done" sent' : 'Work order sent'} to the shop's group {ago(sentAt)}</div>
                          : <div className="text-slate-600">📨 Not sent to the shop's group yet</div>}
                        {w.shop_linked && can('workorders.edit') && <Button size="sm" variant="secondary" className="mt-2" onClick={async () => {
                          try { await post(`/api/work-orders/${id}/send-to-shop`); reload(); toast('Sent to the shop group'); } catch (e) { setErr(e); }
                        }}>{sentAt ? '📨 Send again' : done ? '📨 Send "work done" to shop' : '📨 Send work order to shop'}</Button>}
                      </div>
                    );
                  })()}
                </div>
              </Card>
              <WarrantyCard w={w} canEdit={can('workorders.edit')} costs={costs} onSaved={() => { reload(); toast('Warranty saved'); }} />
              {costs && <TotalsCard w={w} canEdit={can('workorders.edit')} onSaved={() => { reload(); toast('Totals saved'); }} extra={<KV items={[['Outside invoice', w.invoice ? <Link className="text-blue-700" to={`/invoices/${w.invoice.id}`}>{w.invoice.vendor_name} #{w.invoice.invoice_number} ({money(w.invoice.total_cents)})</Link> : '—'], ['Warranty', w.warranty ? 'Yes' : 'No']]} />} />}
            </div>
          </div>
          <PartWarrantyModal part={partEdit} woId={id} onClose={() => setPartEdit(null)} onSaved={() => { setPartEdit(null); reload(); toast('Part updated'); }} />
          <CompleteModal open={complete} wo={w} onClose={() => setComplete(false)} onDone={() => { reload(); toast('Work order completed & signed'); }} />
          <ReasonModal open={delWo} onClose={() => setDelWo(false)} title={`Delete work order #${w.wo_number}`} danger confirm="Delete" label="Why is it being deleted? (e.g. entered twice — it stays in the audit log)" onSubmit={async (r) => { await del(`/api/work-orders/${id}?reason=${encodeURIComponent(r)}`); toast('Work order deleted'); history.back(); }} />
          <ReasonModal open={reopen} onClose={() => setReopen(false)} title="Reopen work order" confirm="Reopen" onSubmit={async (r) => { await post(`/api/work-orders/${id}/reopen`, { reason: r }); reload(); toast('Reopened'); }} />
        </>
      );
    }}</Loadable>
  );
}

// ── 🤖 AI auto-fill: upload the shop invoice / repair order (PDF or photo) or write what was done → preview → apply ──
const d2 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : n.toFixed(2));
const todayLocal = () => new Date().toLocaleDateString('en-CA');
function AiFill({ w, costs, canOil, onApplied }: { w: any; costs: boolean; canOil: boolean; onApplied: (msg: string) => void }) {
  const { data: st } = useApi<any>('/api/work-orders/ai-status');
  const [mode, setMode] = useState<'file' | 'text'>('file');
  const [files, setFiles] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<any>(null);
  const [x, setX] = useState<any>(null);
  const [d, setD] = useState<any>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const read = async (body: any) => {
    setBusy(true); setErr(null); setX(null); setD(null);
    try {
      const r = await post(`/api/work-orders/${w.id}/ai-read`, body);
      const aiText = [r.complaint && `Complaint: ${r.complaint}`, r.work_performed && `Work done: ${r.work_performed}`, r.notes && `Notes: ${r.notes}`].filter(Boolean).join('\n');
      setX(r);
      setD({
        description: aiText && !String(w.description).includes(aiText) ? `${w.description}\n\n${aiText}` : w.description,
        category: r.category || w.category,
        odometer: r.odometer != null ? String(r.odometer) : '', engine_hours: r.engine_hours != null ? String(r.engine_hours) : '',
        labor_hours: r.labor_hours != null ? String(r.labor_hours) : '', labor_rate: d2(r.labor_rate),
        tax: d2(r.tax_total), fee: d2(r.fees_total), discount: d2(r.discount_total), warranty: !!r.warranty,
        parts: r.parts.map((p: any) => ({ on: !p.duplicate, duplicate: p.duplicate, description: p.description, part_number: p.part_number || '', serial_number: p.serial_number || '',
          qty: String(p.qty ?? 1), cost: d2(p.unit_price), warranty_months: p.warranty_months != null ? String(p.warranty_months) : '', warranty_miles: p.warranty_miles != null ? String(p.warranty_miles) : '' })),
        oil: !!(r.oil_change && r.oil_schedule && canOil), oil_date: r.date && r.date <= todayLocal() ? r.date : todayLocal(),
      });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const lastRead = React.useRef('');
  useEffect(() => {
    const last = files[files.length - 1];
    if (!st?.enabled || !last || last.id === lastRead.current) return;
    lastRead.current = last.id; setFileId(last.id); read({ file_id: last.id });
  }, [files, st?.enabled]);
  if (!st) return null;
  const setP = (i: number, k: string, v: any) => setD((o: any) => ({ ...o, parts: o.parts.map((p: any, j: number) => (j === i ? { ...p, [k]: v } : p)) }));
  const chosen = d?.parts.filter((p: any) => p.on && p.description.trim()) ?? [];
  const partsSum = chosen.reduce((s: number, p: any) => s + (Number(p.qty) || 0) * (Number(p.cost) || 0), 0);
  const laborSum = (Number(d?.labor_hours) || 0) * (Number(d?.labor_rate) || 0);
  const total = partsSum + laborSum + (Number(d?.tax) || 0) + (Number(d?.fee) || 0) - (Number(d?.discount) || 0);
  const diff = x?.grand_total != null ? Math.round((total - x.grand_total) * 100) / 100 : null;
  const apply = async () => {
    setSaving(true); setErr(null);
    try {
      const num = (v: string) => (v === '' || v == null ? null : Number(String(v).replace(/[,\s]/g, '')));
      await post(`/api/work-orders/${w.id}/ai-apply`, {
        file_id: fileId, description: d.description?.trim() || null, category: d.category || null,
        odometer: num(d.odometer) != null ? Math.round(num(d.odometer)!) : null, engine_hours: num(d.engine_hours), labor_hours: num(d.labor_hours),
        labor_rate_cents: costs && d.labor_rate !== '' ? toCents(d.labor_rate) : null,
        tax_cents: costs && d.tax !== '' ? toCents(d.tax) : null, fee_cents: costs && d.fee !== '' ? toCents(d.fee) : null, discount_cents: costs && d.discount !== '' ? toCents(d.discount) : null,
        warranty: d.warranty,
        parts: chosen.map((p: any) => ({ description: p.description.trim(), part_number: p.part_number || null, serial_number: p.serial_number || null, supplier: x.shop_name || null,
          qty: Number(p.qty) > 0 ? Number(p.qty) : 1, unit_cost_cents: toCents(p.cost) || 0,
          warranty_months: p.warranty_months ? Number(p.warranty_months) : null, warranty_miles: p.warranty_miles ? Number(String(p.warranty_miles).replace(/\D/g, '')) : null })),
      });
      let msg = `🤖 Filled in: ${chosen.length} part${chosen.length === 1 ? '' : 's'}${d.labor_hours ? `, ${d.labor_hours} h labor` : ''}`;
      if (d.oil) {
        const r = await post<any>(`/api/equipment/${w.equipment_id}/oil-change`, { done_on: d.oil_date, odometer: num(d.odometer) != null ? Math.round(num(d.odometer)!) : null, where: 'shop',
          location: x.shop_name || null, notes: [`WO #${w.wo_number}`, x.oil_type].filter(Boolean).join(' · ') });
        msg += ` · 🛢 oil change recorded${r?.telegram ? ' and sent to Telegram' : ''}`;
      }
      setX(null); setD(null); setFiles([]); setText(''); setFileId(null); setOpen(false); lastRead.current = '';
      onApplied(msg);
    } catch (e) { setErr(e); } finally { setSaving(false); }
  };
  return (
    <Card title={<span>🤖 AI auto-fill</span>} actions={!open && !x ? <Button size="sm" onClick={() => setOpen(true)}>Fill with AI</Button> : <button className="text-sm text-slate-500 hover:text-slate-800" onClick={() => { setOpen(false); setX(null); setD(null); setErr(null); }}>Close</button>}>
      {!open && !x ? (
        <p className="text-sm text-slate-600">Upload the shop's <b>invoice / repair order</b> (PDF or photo), or just <b>write what was done</b>. The AI fills in the work done, every part with part # and price, labor, taxes and mileage — you check it before anything is saved.</p>
      ) : !st.enabled ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The AI reader is not switched on (the ANTHROPIC_API_KEY variable is missing in Railway). You can still add the parts by hand below.</p>
      ) : (
        <div className="space-y-3">
          {!x && <>
            <Segmented value={mode} onChange={(v: any) => setMode(v)} options={[{ value: 'file', label: '📄 Upload PDF / photo' }, { value: 'text', label: '📝 Describe the work' }] as any} />
            {mode === 'file' ? (
              <div><p className="mb-2 text-sm text-slate-600">The shop's invoice, repair order or receipt. Reading starts as soon as it is uploaded.</p>
                <PhotoPicker value={files} onChange={setFiles} accept="image/*,application/pdf" label="Upload PDF / photo" capture={false} max={1} /></div>
            ) : (
              <div className="space-y-2">
                <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Changed oil 11 gal Rotella T5 10W-30 $28/gal, oil filter LF14000NN $45, fuel filters FS19932 x2 $38 each, greased chassis, 2.5 h labor at $120. Miles 410,200." />
                <Button loading={busy} disabled={text.trim().length < 5} onClick={() => read({ text })}>🤖 Fill from my notes</Button>
              </div>
            )}
          </>}
          {busy && <div className="flex items-center gap-2 rounded-lg bg-blue-50 p-3 text-sm font-semibold text-blue-800"><span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" /> AI is reading… (10–30 seconds)</div>}
          <ErrorBox error={err} />
          {x && d && (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                <b>✅ Read{x.shop_name ? `: ${x.shop_name}` : ''}{x.document_number ? ` · #${x.document_number}` : ''}{x.date ? ` · ${date(x.date)}` : ''}{x.grand_total != null && costs ? ` · ${money(Math.round(x.grand_total * 100))}` : ''}</b>
                <div>Check everything below, change what's wrong, untick lines you don't want, then press <b>Apply to work order</b>. Nothing is saved before that.</div>
              </div>
              {x.unit_mismatch && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">⚠️ The document says unit <b>{x.unit_mismatch}</b>, but this work order is for unit <b>{x.this_unit}</b>. Make sure it's the right paper.</div>}
              {x.unsure?.length > 0 && <div className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">Not sure about: {x.unsure.join(', ')} — double-check these.</div>}
              <Field label="Work (what was wrong and what was done)"><Textarea rows={5} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Category"><Select value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</Select></Field>
                <Field label="Odometer"><Input inputMode="numeric" value={d.odometer} onChange={(e) => setD({ ...d, odometer: e.target.value })} placeholder="miles" /></Field>
                <Field label="Labor hours"><Input inputMode="decimal" value={d.labor_hours} onChange={(e) => setD({ ...d, labor_hours: e.target.value })} /></Field>
                {costs && <Field label="Rate $/h"><Input inputMode="decimal" value={d.labor_rate} onChange={(e) => setD({ ...d, labor_rate: e.target.value })} /></Field>}
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between"><b className="text-sm text-slate-800">🔩 Parts ({chosen.length} of {d.parts.length} selected)</b>
                  <button className="text-xs font-semibold text-blue-700" onClick={() => setD({ ...d, parts: [...d.parts, { on: true, description: '', part_number: '', serial_number: '', qty: '1', cost: '', warranty_months: '', warranty_miles: '' }] })}>+ Add a line</button></div>
                {!d.parts.length && <p className="text-sm text-slate-500">No parts found.</p>}
                <div className="space-y-2">
                  {d.parts.map((p: any, i: number) => (
                    <div key={i} className={cx('rounded-lg border p-2', p.on ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-60')}>
                      <div className="grid grid-cols-[auto_1fr] items-start gap-2 sm:grid-cols-[auto_1fr_120px_70px_100px]">
                        <input type="checkbox" className="mt-2.5 h-5 w-5 accent-blue-600" checked={p.on} onChange={(e) => setP(i, 'on', e.target.checked)} />
                        <Input value={p.description} onChange={(e) => setP(i, 'description', e.target.value)} placeholder="Part" />
                        <Input value={p.part_number} onChange={(e) => setP(i, 'part_number', e.target.value)} placeholder="Part #" className="col-start-2 sm:col-start-auto" />
                        <Input value={p.qty} inputMode="decimal" onChange={(e) => setP(i, 'qty', e.target.value)} placeholder="Qty" className="col-start-2 sm:col-start-auto" />
                        {costs ? <Input value={p.cost} inputMode="decimal" onChange={(e) => setP(i, 'cost', e.target.value)} placeholder="$ each" className="col-start-2 sm:col-start-auto" /> : <span />}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 pl-7 text-xs text-slate-500">
                        {p.duplicate && <Badge tone="yellow">Already on this work order</Badge>}
                        {p.serial_number && <span>SN {p.serial_number}</span>}
                        {(p.warranty_months || p.warranty_miles) && <Badge tone="purple">🛡 {[p.warranty_months && `${p.warranty_months} mo`, p.warranty_miles && `${p.warranty_miles} mi`].filter(Boolean).join(' / ')}</Badge>}
                        {costs && Number(p.qty) > 0 && Number(p.cost) > 0 && <span>= {money(Math.round(Number(p.qty) * Number(p.cost) * 100))}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {costs && <div className="grid grid-cols-3 gap-3">
                <Field label="Tax $"><Input inputMode="decimal" value={d.tax} onChange={(e) => setD({ ...d, tax: e.target.value })} /></Field>
                <Field label="Fees $ (shop supplies…)"><Input inputMode="decimal" value={d.fee} onChange={(e) => setD({ ...d, fee: e.target.value })} /></Field>
                <Field label="Discount $"><Input inputMode="decimal" value={d.discount} onChange={(e) => setD({ ...d, discount: e.target.value })} /></Field>
              </div>}
              {costs && <div className={cx('rounded-lg p-3 text-sm', diff != null && Math.abs(diff) > 0.5 ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-800')}>
                Parts {money(Math.round(partsSum * 100))} + labor {money(Math.round(laborSum * 100))}{Number(d.tax) ? ` + tax ${money(toCents(d.tax))}` : ''}{Number(d.fee) ? ` + fees ${money(toCents(d.fee))}` : ''}{Number(d.discount) ? ` − discount ${money(toCents(d.discount))}` : ''} = <b>{money(Math.round(total * 100))}</b>
                {diff != null && (Math.abs(diff) <= 0.5 ? <span className="ml-2 font-semibold text-emerald-700">✅ matches the shop total</span> : <span className="ml-2 font-semibold">⚠️ shop total is {money(Math.round(x.grand_total * 100))} ({diff > 0 ? '+' : ''}{money(Math.round(diff * 100))}) — check the lines</span>)}
              </div>}
              {costs && x.check?.items?.length > 0 && <div className="space-y-2"><b className="text-sm text-slate-800">💲 Price check</b><PriceCheckSummary check={x.check} /><PriceCheckRows check={x.check} /></div>}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-purple-600" checked={d.warranty} onChange={(e) => setD({ ...d, warranty: e.target.checked })} /> 🛡 This is a warranty repair</label>
              {x.oil_change && x.oil_schedule && canOil && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
                  <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-blue-600" checked={d.oil} onChange={(e) => setD({ ...d, oil: e.target.checked })} />
                    <span><b>🛢 Also record the oil change</b> — resets the 25,000-mile countdown and tells the Telegram group.{x.oil_type ? ` Oil: ${x.oil_type}.` : ''}
                      {x.oil_last?.last_done_odometer ? <span className="text-slate-600"> Last one: {miles(x.oil_last.last_done_odometer)} on {date(x.oil_last.last_done_at)}.</span> : null}</span></label>
                  {d.oil && <div className="mt-2 grid grid-cols-2 gap-2 pl-7"><Field label="Date"><Input type="date" max={todayLocal()} value={d.oil_date} onChange={(e) => setD({ ...d, oil_date: e.target.value })} /></Field>
                    <Field label="Mileage" hint={d.odometer ? undefined : 'Type the odometer above'}><Input disabled value={d.odometer ? Number(String(d.odometer).replace(/\D/g, '')).toLocaleString('en-US') : ''} /></Field></div>}
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" onClick={() => { setX(null); setD(null); setFiles([]); setFileId(null); lastRead.current = ''; }}>Start over</Button>
                <Button variant="success" loading={saving} disabled={d.oil && !d.odometer} onClick={apply}>✅ Apply to work order</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ── Totals: parts + labor, then taxes / fees / discounts (dollar amounts), and a total you can type in by hand ──
function TotalsCard({ w, canEdit, onSaved, extra }: { w: any; canEdit: boolean; onSaved: () => void; extra?: React.ReactNode }) {
  const toastErr = (e: any) => setErr(e);
  const [err, setErr] = useState<any>(null);
  const [f, setF] = useState<any>({});
  const [over, setOver] = useState<{ amount: string; reason: string } | null>(null);
  useEffect(() => setF({ tax_mode: w.tax_mode || 'amt', tax_value: String(Number(w.tax_value || 0)), fee_mode: w.fee_mode || 'amt', fee_value: String(Number(w.fee_value || 0)), discount_mode: w.discount_mode || 'amt', discount_value: String(Number(w.discount_value || 0)) }),
    [w.id, w.tax_mode, w.tax_value, w.fee_mode, w.fee_value, w.discount_mode, w.discount_value]);
  const save = async (body: any) => { setErr(null); try { await patch(`/api/work-orders/${w.id}/totals`, body); onSaved(); } catch (e) { toastErr(e); } };
  const row = (k: 'tax' | 'fee' | 'discount', name: string) => {
    const mode = f[`${k}_mode`]; const value = f[`${k}_value`] ?? '';
    const cents = w[`${k}_cents`] || 0;
    return (
      <div className="grid grid-cols-[90px_1fr_110px] items-center gap-2 border-t border-slate-100 py-2">
        <span className="text-sm font-semibold text-slate-700">{name}</span>
        {canEdit ? (
          <div className="flex items-center gap-1">
            <span className="text-sm font-bold text-slate-500">$</span>
            <Input inputMode="decimal" className="w-28" value={value} placeholder="0.00" onChange={(e) => setF({ ...f, [`${k}_value`]: e.target.value.replace(/[^\d.]/g, '') })}
              onBlur={() => (Number(value || 0) !== Number(w[`${k}_value`] || 0) || mode !== 'amt') && save({ [`${k}_mode`]: 'amt', [`${k}_value`]: Number(value) || 0 })} />
          </div>
        ) : <span />}
        <span className={cx('text-right font-semibold', k === 'discount' && cents ? 'text-emerald-700' : 'text-slate-900')}>{k === 'discount' && cents ? '−' : ''}{money(cents)}</span>
      </div>
    );
  };
  const overridden = w.total_override_cents != null;
  return (
    <Card title="Cost & total">
      <div className="text-sm">
        <div className="grid grid-cols-[1fr_auto] gap-y-1.5 pb-2">
          <span className="text-slate-600">Parts</span><span className="text-right font-semibold">{money(w.parts_cost_cents)}</span>
          <span className="text-slate-600">Labor <span className="text-xs text-slate-400">({w.labor_hours} h × {money(w.labor_rate_cents)})</span></span><span className="text-right font-semibold">{money(Math.round((w.labor_hours || 0) * (w.labor_rate_cents || 0)))}</span>
          <span className="font-semibold text-slate-800">Subtotal</span><span className="text-right font-bold">{money(w.subtotal_cents)}</span>
        </div>
        {row('tax', 'Taxes')}
        {row('fee', 'Fees')}
        {row('discount', 'Discounts')}
        <div className="mt-1 flex items-center justify-between border-t-2 border-slate-200 pt-3">
          <span className="text-base font-bold text-slate-900">Total</span>
          <span className="text-right">
            <span className="text-xl font-bold text-slate-900">{money(w.total_cost_cents)}</span>
            {overridden && <div className="text-xs text-amber-700">changed by hand · calculated {money(w.calculated_total_cents)}</div>}
          </span>
        </div>
        {overridden && w.total_override_reason && <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Reason: {w.total_override_reason}</p>}
        {canEdit && (over ? (
          <div className="mt-3 space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
            <Field label="New total ($)"><Input inputMode="decimal" autoFocus value={over.amount} onChange={(e) => setOver({ ...over, amount: e.target.value.replace(/[^\d.]/g, '') })} placeholder={fromCents(w.calculated_total_cents)} /></Field>
            <Field label="Why? (required)"><Input value={over.reason} onChange={(e) => setOver({ ...over, reason: e.target.value })} placeholder="e.g. Shop gave final price on the phone" /></Field>
            <div className="flex gap-2"><Button size="sm" disabled={!over.amount || over.reason.trim().length < 3} onClick={async () => { await save({ total_override_cents: toCents(over.amount), total_override_reason: over.reason.trim() }); setOver(null); }}>Save total</Button><Button size="sm" variant="secondary" onClick={() => setOver(null)}>Cancel</Button></div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<LuPencil />} onClick={() => setOver({ amount: fromCents(w.total_cost_cents), reason: '' })}>Change total</Button>
            {overridden && <Button size="sm" variant="ghost" onClick={() => save({ total_override_cents: null })}>Use calculated total</Button>}
          </div>
        ))}
        <ErrorBox error={err} />
        {extra && <div className="mt-3 border-t border-slate-100 pt-3">{extra}</div>}
      </div>
    </Card>
  );
}

const WTY_TYPES: Record<string, string> = { oem: 'Manufacturer (OEM)', extended: 'Extended warranty', parts: 'Parts warranty', shop_workmanship: 'Shop workmanship', other: 'Other' };
const WTY_STATUS: Record<string, string> = { not_filed: 'Not filed yet', filed: 'Claim filed', in_review: 'In review', approved: 'Approved', denied: 'Denied', paid: 'Paid' };
const WTY_TONE: Record<string, any> = { not_filed: 'yellow', filed: 'blue', in_review: 'blue', approved: 'green', denied: 'red', paid: 'green' };

function PartWarrantyModal({ part, woId, onClose, onSaved }: { part: any; woId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({});
  const [err, setErr] = useState<any>(null);
  useEffect(() => { if (part) { setF({ part_number: part.part_number || '', serial_number: part.serial_number || '', supplier: part.supplier || '', warranty_months: part.warranty_months ?? '', warranty_miles: part.warranty_miles ?? '' }); setErr(null); } }, [part?.id]);
  if (!part) return null;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(null);
    try {
      await patch(`/api/work-orders/${woId}/parts/${part.id}/warranty`, { part_number: f.part_number || null, serial_number: f.serial_number || null, supplier: f.supplier || null,
        warranty_months: f.warranty_months !== '' ? Number(f.warranty_months) : null, warranty_miles: f.warranty_miles !== '' ? Number(String(f.warranty_miles).replace(/\D/g, '')) : null });
      onSaved();
    } catch (e) { setErr(e); }
  };
  return (
    <Modal open={!!part} onClose={onClose} title={`Part — ${part.description}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Part #"><Input value={f.part_number} onChange={set('part_number')} /></Field>
        <Field label="Serial #"><Input value={f.serial_number} onChange={set('serial_number')} /></Field>
        <Field label="Supplier / bought from" className="sm:col-span-2"><Input value={f.supplier} onChange={set('supplier')} /></Field>
        <Field label="Warranty (months)"><Input inputMode="numeric" value={f.warranty_months} onChange={set('warranty_months')} placeholder="e.g. 12" /></Field>
        <Field label="Warranty (miles)"><Input inputMode="numeric" value={f.warranty_miles} onChange={set('warranty_miles')} placeholder="e.g. 100000" /></Field>
      </div>
      <p className="mt-2 text-xs text-slate-500">The warranty counts from the day the work order was completed. You'll get a warning on new work orders for this truck while the part is still covered.</p>
      <ErrorBox error={err} />
    </Modal>
  );
}

function warrantyLeft(p: any) {
  const bits: string[] = [];
  if (p.warranty_until) bits.push(`until ${date(p.warranty_until)}`);
  if (p.warranty_until_odometer) bits.push(p.current_odometer ? `${miles(Math.max(0, p.warranty_until_odometer - p.current_odometer))} left` : `until ${miles(p.warranty_until_odometer)}`);
  return bits.join(' or ') || 'covered';
}

/** Warranty claim on a work order. Stays editable after the work order is completed (claims are paid later). */
function WarrantyCard({ w, canEdit, costs, onSaved }: { w: any; canEdit: boolean; costs: boolean; onSaved: () => void }) {
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const start = () => setF({ warranty: true, warranty_type: w.warranty_type || '', warranty_provider: w.warranty_provider || '', warranty_claim_number: w.warranty_claim_number || '',
    warranty_contact: w.warranty_contact || '', warranty_status: w.warranty_status || 'not_filed', warranty_filed_at: w.warranty_filed_at ? String(w.warranty_filed_at).slice(0, 10) : '',
    claimed: fromCents(w.warranty_claimed_cents), recovered: fromCents(w.warranty_recovered_cents), warranty_notes: w.warranty_notes || '' });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async (body: any) => { setErr(null); try { await patch(`/api/work-orders/${w.id}/warranty`, body); setF(null); onSaved(); } catch (e) { setErr(e); } };
  if (f) return (
    <Card title={<span className="flex items-center gap-2"><LuShieldCheck /> Warranty</span>}>
      <div className="space-y-3">
        <Field label="Warranty type"><Select value={f.warranty_type} onChange={set('warranty_type')}><option value="">—</option>{Object.entries(WTY_TYPES).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select></Field>
        <Field label="Warranty company / dealer"><Input value={f.warranty_provider} onChange={set('warranty_provider')} placeholder="e.g. Freightliner, Cummins, FleetPride" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Claim #"><Input value={f.warranty_claim_number} onChange={set('warranty_claim_number')} /></Field>
          <Field label="Date filed"><Input type="date" value={f.warranty_filed_at} onChange={set('warranty_filed_at')} /></Field>
        </div>
        <Field label="Claim status"><Select value={f.warranty_status} onChange={set('warranty_status')}>{Object.entries(WTY_STATUS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select></Field>
        {costs && <div className="grid grid-cols-2 gap-2">
          <Field label="Amount claimed $"><Input inputMode="decimal" value={f.claimed} onChange={set('claimed')} /></Field>
          <Field label="Amount recovered $"><Input inputMode="decimal" value={f.recovered} onChange={set('recovered')} /></Field>
        </div>}
        <Field label="Contact (name / phone)"><Input value={f.warranty_contact} onChange={set('warranty_contact')} /></Field>
        <Field label="Notes"><Textarea value={f.warranty_notes} onChange={set('warranty_notes')} placeholder="What is covered, what they need (photos, old part, invoice)…" /></Field>
        <ErrorBox error={err} />
        <div className="flex gap-2">
          <Button onClick={() => save({ warranty: true, warranty_type: f.warranty_type || null, warranty_provider: f.warranty_provider || null, warranty_claim_number: f.warranty_claim_number || null,
            warranty_contact: f.warranty_contact || null, warranty_status: f.warranty_status || null, warranty_filed_at: f.warranty_filed_at || null, warranty_notes: f.warranty_notes || null,
            ...(costs ? { warranty_claimed_cents: f.claimed ? toCents(f.claimed) : null, warranty_recovered_cents: f.recovered ? toCents(f.recovered) : null } : {}) })}>Save warranty</Button>
          <Button variant="secondary" onClick={() => setF(null)}>Cancel</Button>
        </div>
      </div>
    </Card>
  );
  if (!w.warranty) return (
    <Card title={<span className="flex items-center gap-2"><LuShieldCheck /> Warranty</span>}>
      <p className="text-sm text-slate-500">Not marked as a warranty repair.</p>
      {canEdit && <Button className="mt-3" variant="secondary" icon={<LuShieldCheck />} onClick={start}>This is a warranty repair</Button>}
    </Card>
  );
  return (
    <Card title={<span className="flex items-center gap-2"><LuShieldCheck /> Warranty</span>} actions={canEdit && <button className="text-sm font-semibold text-blue-700" onClick={start}>Edit</button>}>
      <KV items={[['Status', <Badge tone={WTY_TONE[w.warranty_status] ?? 'gray'}>{WTY_STATUS[w.warranty_status] ?? 'Not filed yet'}</Badge>], ['Type', WTY_TYPES[w.warranty_type]], ['Company / dealer', w.warranty_provider],
        ['Claim #', w.warranty_claim_number], ['Filed', w.warranty_filed_at ? date(w.warranty_filed_at) : null], ['Contact', w.warranty_contact],
        ...(costs ? [['Claimed', w.warranty_claimed_cents != null ? money(w.warranty_claimed_cents) : null], ['Recovered', w.warranty_recovered_cents != null ? <b className="text-emerald-700">{money(w.warranty_recovered_cents)}</b> : null]] as [string, React.ReactNode][] : [])]} />
      {w.warranty_notes && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{w.warranty_notes}</p>}
      {canEdit && <button className="mt-3 text-xs text-slate-500 hover:text-red-600" onClick={() => confirm('Remove the warranty mark from this work order?') && save({ warranty: false })}>Not a warranty repair</button>}
    </Card>
  );
}

function CompleteModal({ open, wo, onClose, onDone }: { open: boolean; wo: any; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const [f, setF] = useState<any>({});
  const [sig, setSig] = useState<Blob | null>(null);
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ resolution: '', signature_name: user?.name || '', labor_hours: wo.labor_hours || '', odometer: '' }); setErr(null); setSig(null); } }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={`Complete WO #${wo.wo_number}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="success" loading={busy} onClick={async () => {
      setBusy(true); setErr(null);
      try {
        const sigId = sig ? (await uploadFile(sig, `signature-wo-${wo.wo_number}.png`)).id : null;
        await post(`/api/work-orders/${wo.id}/complete`, { resolution: f.resolution, signature_name: f.signature_name, signature_file_id: sigId, labor_hours: f.labor_hours || null, odometer: f.odometer ? Number(f.odometer) : null });
        onDone(); onClose();
      } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Sign & complete</Button></>}>
      <div className="space-y-3">
        <Field label="Work performed" required><Textarea rows={4} value={f.resolution} onChange={(e) => setF({ ...f, resolution: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Labor hours"><Input inputMode="decimal" value={f.labor_hours} onChange={(e) => setF({ ...f, labor_hours: e.target.value })} /></Field><Field label="Odometer"><Input inputMode="numeric" value={f.odometer} onChange={(e) => setF({ ...f, odometer: e.target.value.replace(/\D/g, '') })} /></Field></div>
        <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Completing will mark the linked defects as repaired, return the unit to service if nothing else is open, and lock this work order.</p>
        <Field label="Your name (signature)" required><Input value={f.signature_name} onChange={(e) => setF({ ...f, signature_name: e.target.value })} /></Field>
        <SignaturePad onChange={setSig} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
