import { SendToShopModal, ShopVisitPanel } from './Shop';
import { serviceTypeText } from './Office';
import { noEld } from '../components/FleetOverview';

export const CAT_TEXT: Record<string, string> = { company: 'Company unit (company driver)', investor: 'Investor unit (company driver)', owner_operator: 'Owner-operator', lease: 'Lease' };
import React, { useEffect, useState } from 'react';
import { LuMapPin, LuPencil, LuPlus, LuPrinter, LuTriangleAlert, LuWrench } from 'react-icons/lu';
import { del, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DRIVER_TYPES, ago, date, dateTime, duration, label, miles, money, num, phone } from '../lib/format';
import { useApi, useDebounced } from '../lib/hooks';
import { Link, navigate, useSearchParam } from '../lib/router';
import { Badge, Button, Card, Chips, ErrorBox, Field, Input, KV, LinkButton, Loadable, Modal, PageHeader, ReasonModal, SearchBox, Select, Stat, StatusBadge, Table, Tabs, Textarea, cx, useToast } from '../components/ui';
import { FileThumbs, History, PhotoGrid, ProofButtons } from '../components/widgets';
import { PrePassHistoryModal } from '../components/PrePassOverview';
import { get } from '../lib/api';
import { DriverContactModal } from '../components/DriverContact';
import { DriverFileCard } from '../components/DriverFile';
import { AttachTrailerModal, TrailerMovesCard, UnattachTrailerModal, trailerWhere } from '../components/TrailerMoves';
import { CompanyPicker, CompanyTag } from '../components/CompanyPicker';
import { COMPANIES, companyShort, inCompany, isOurCompany, useCompany } from '../lib/companies';

const TYPES = ['tractor', 'straight_truck', 'trailer', 'reefer', 'other'];

export function EquipmentList() {
  const { can } = useAuth();
  const [type, setType] = useSearchParam('type', 'all');
  const [status, setStatus] = useSearchParam('status', '');
  // Active and inactive units are kept apart: the list opens on the working fleet.
  const [group, setGroup] = useSearchParam('group', 'active');
  const groupStatus = group === 'inactive' ? 'inactive,sold' : group === 'active' ? 'active,in_shop,oos,parked' : '';
  const counts = useApi<any[]>(`/api/equipment?${new URLSearchParams(type !== 'all' ? { type: type === 'trucks' ? 'tractor,straight_truck' : 'trailer,reefer' } : {})}`);
  const nActive = (counts.data ?? []).filter((r) => !['inactive', 'sold'].includes(r.status)).length;
  const nInactive = (counts.data ?? []).filter((r) => ['inactive', 'sold'].includes(r.status)).length;
  const [search, setSearch] = useState('');
  const s = useDebounced(search);
  // Who the truck belongs to: company / investor / owner operator.
  const [cat, setCat] = useSearchParam('cat', 'all');
  const inGroup = (r: any) => group === 'all' || (group === 'inactive' ? ['inactive', 'sold'].includes(r.status) : !['inactive', 'sold'].includes(r.status));
  const isTruck = (r: any) => !['trailer', 'reefer'].includes(r.type);
  const catOf = (r: any) => r.unit_category === 'company' ? 'company' : r.unit_category === 'investor' ? 'investor' : 'owner_operator';
  // Which of our companies (shared with the other pages).
  const [company, setCompany] = useCompany();
  const coOn = company !== 'all' && type !== 'trailers';
  const inCo = (r: any) => !coOn || (isTruck(r) && inCompany(company, r.company));
  const coCounts = (counts.data ?? []).filter((r) => inGroup(r) && isTruck(r)).reduce((m: Record<string, number>, r) => { const k = isOurCompany(r.company) ? r.company : 'other'; m[k] = (m[k] || 0) + 1; return m; }, {});
  const nCat = (c: string) => (counts.data ?? []).filter((r) => inGroup(r) && isTruck(r) && catOf(r) === c && inCo(r)).length;
  const { data, loading, error, reload } = useApi<any[]>(`/api/equipment?${new URLSearchParams({ ...(type !== 'all' ? { type: type === 'trucks' ? 'tractor,straight_truck' : 'trailer,reefer' } : {}), ...((status || groupStatus) ? { status: status || groupStatus } : {}), ...(s ? { search: s } : {}) })}`);
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      <PageHeader title="Equipment" subtitle="Trucks, trailers and reefers" actions={can('equipment.edit') && <Button icon={<LuPlus />} onClick={() => setEdit({})}>Add unit</Button>} />
      <Card pad={false}>
        {type !== 'trailers' && <div className="border-b border-slate-100 p-3"><CompanyPicker value={company} onChange={setCompany} counts={counts.data ? coCounts : undefined} /></div>}
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2">
            <Chips value={group} onChange={(v) => { setGroup(v); setStatus(''); }} options={[{ value: 'active', label: 'Active', count: counts.data ? nActive : undefined }, { value: 'inactive', label: 'Inactive / sold', count: counts.data ? nInactive : undefined }, { value: 'all', label: 'Everything' }]} />
            <Chips value={type} onChange={(v) => { setType(v); if (v === 'trailers') setCat('all'); }} options={[{ value: 'all', label: 'All' }, { value: 'trucks', label: 'Trucks' }, { value: 'trailers', label: 'Trailers' }]} />
            {type !== 'trailers' && <Chips value={cat} onChange={(v) => setCat(cat === v ? 'all' : v)} options={[{ value: 'all', label: 'All owners' }, { value: 'company', label: 'Company trucks', count: counts.data ? nCat('company') : undefined }, { value: 'investor', label: 'Investor trucks', count: counts.data ? nCat('investor') : undefined }, { value: 'owner_operator', label: 'Owner operators', count: counts.data ? nCat('owner_operator') : undefined }]} />}
          </div>
          <div className="flex gap-2">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40"><option value="">{group === 'inactive' ? 'Inactive or sold' : group === 'active' ? 'Any active status' : 'Any status'}</option>{(group === 'inactive' ? ['inactive', 'sold'] : group === 'active' ? ['active', 'in_shop', 'oos', 'in_shop,oos'] : ['active', 'in_shop', 'oos', 'in_shop,oos', 'inactive', 'sold']).map((x) => <option key={x} value={x}>{x === 'in_shop,oos' ? 'In shop or OOS' : label(x)}</option>)}</Select>
            <SearchBox value={search} onChange={setSearch} placeholder="Unit, VIN, plate…" />
          </div>
        </div>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <Table rows={(cat === 'all' || type === 'trailers' ? data! : data!.filter((r: any) => isTruck(r) && catOf(r) === cat)).filter(inCo)} onRow={(r: any) => navigate(`/equipment/${r.id}`)} empty="No units found."
            rowClass={(r: any) => (noEld(r) ? 'bg-red-50! border-l-4 border-l-red-600' : '')} cols={[
            { key: 'unit_number', header: 'Unit', mobile: 'title', render: (r: any) => <div><span className="font-semibold text-slate-900">{r.unit_number}</span>{isTruck(r) && company === 'all' && <CompanyTag company={r.company} className="block" />}</div> },
            { key: 'type', header: 'Type', render: (r: any) => label(r.type) },
            { key: 'cat', header: 'Belongs to', render: (r: any) => !isTruck(r) ? <span className="text-slate-400">—</span> : catOf(r) === 'company' ? <Badge tone="blue">Company</Badge> : catOf(r) === 'investor' ? <Badge tone="purple">Investor</Badge> : <Badge>Owner operator</Badge> },
            { key: 'mm', header: 'Year / Make / Model', render: (r: any) => [r.year, r.make, r.model].filter(Boolean).join(' ') || '—', mobile: false },
            { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> },
            { key: 'driver', header: 'Driver', render: (r: any) => r.current_driver ? <span>{r.hooked_to_unit && <b>On truck {r.hooked_to_unit} · </b>}{r.current_driver} <span className="text-xs text-slate-500">({ago(r.out_at)})</span></span> : <span className="text-slate-400">In yard</span> },
            { key: 'odo', header: 'Odometer', render: (r: any) => miles(r.current_odometer) },
            { key: 'pm', header: 'Oil change / PM', render: (r: any) => isTruck(r) && r.oil_status ? (r.oil_miles_left == null
                ? <StatusBadge value={r.oil_status} text={r.oil_status === 'unknown' ? 'No oil baseline' : 'No mileage'} />
                : <div className="whitespace-nowrap"><StatusBadge value={r.oil_status} text={r.oil_miles_left < 0 ? `Overdue ${num(-r.oil_miles_left)} mi` : `${num(r.oil_miles_left)} mi left`} /></div>)
              : <StatusBadge value={r.pm_status} /> },
            { key: 'def', header: 'Defects', render: (r: any) => r.open_defects ? <Badge tone={r.critical_defects ? 'red' : 'orange'}>{r.open_defects} open</Badge> : <span className="text-slate-400">—</span> },
          ]} />
        )}</Loadable>
      </Card>
      <EquipmentForm open={!!edit} initial={edit} onClose={() => setEdit(null)} onSaved={(r) => { setEdit(null); navigate(`/equipment/${r.id}`); }} />
    </>
  );
}

export function EquipmentForm({ open, initial, onClose, onSaved }: { open: boolean; initial: any; onClose: () => void; onSaved: (r: any) => void }) {
  const [f, setF] = useState<any>({});
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const { data: terminals } = useApi<any[]>(open ? '/api/terminals' : null);
  const { data: pp } = useApi<any>(open ? '/api/prepass' : null);
  useEffect(() => { if (open) {
    const i: any = { type: 'tractor', ownership: 'owned', ...(initial || {}) };
    // Old entries say "Own PrePass" in the number box: that means the driver's own PrePass, number unknown.
    if (i.prepass_id && /own/i.test(i.prepass_id)) { i.prepass_owner = i.prepass_owner || 'driver'; i.prepass_id = ''; }
    setF(i); setErr(null); } }, [open]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const [otherCo, setOtherCo] = useState(false);
  useEffect(() => { if (open) setOtherCo(false); }, [open]);
  const isNew = !initial?.id;
  const save = async () => {
    setBusy(true); setErr(null);
    const body: any = { unit_number: f.unit_number, type: f.type, trailer_subtype: f.trailer_subtype, year: f.year, make: f.make, model: f.model, vin: f.vin, plate: f.plate, plate_state: f.plate_state,
      ownership: f.ownership, oil_type: f.oil_type || null, terminal_id: f.terminal_id || null, in_service_date: f.in_service_date || null, current_engine_hours: f.current_engine_hours, samsara_vehicle_id: f.samsara_vehicle_id, notes: f.notes,
      company: f.company || null, unit_category: f.unit_category || null, prepass_id: f.prepass_owner === 'none' ? null : (f.prepass_id || null), prepass_owner: f.prepass_owner || ((pp?.devices ?? []).some((d: any) => d.serial === f.prepass_id) ? 'company' : null), eld_provider: f.eld_provider || null, eld_serial: f.eld_serial || null, pt30_serial: f.pt30_serial || null };
    if (['trailer', 'reefer'].includes(f.type)) { body.yard_spot = f.yard_spot || null; body.load_status = f.load_status || null; }
    if (isNew) body.current_odometer = f.current_odometer;
    try {
      const saved = isNew ? await post('/api/equipment', body) : await patch(`/api/equipment/${initial.id}`, body);
      // Driver on this truck: save their phone / email too, if changed.
      const did = initial?.current_driver_id;
      if (did) {
        const c = { phone: (f.current_driver_phone || '').trim() || null, phone2: (f.current_driver_phone2 || '').trim() || null, email: (f.current_driver_email || '').trim().toLowerCase() || null };
        if (c.phone !== (initial.current_driver_phone || null) || c.phone2 !== (initial.current_driver_phone2 || null) || c.email !== (initial.current_driver_email || null)) await patch(`/api/drivers/${did}`, c);
      }
      onSaved(saved);
    }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const fe = err?.fields || {};
  return (
    <Modal open={open} onClose={onClose} title={isNew ? 'Add unit' : `Edit unit ${initial?.unit_number}`} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Unit #" required error={fe.unit_number}><Input value={f.unit_number || ''} onChange={set('unit_number')} /></Field>
        <Field label="Type" required><Select value={f.type} onChange={set('type')}>{TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</Select></Field>
        {['trailer', 'reefer'].includes(f.type) && <Field label="Trailer type"><Select value={f.trailer_subtype || ''} onChange={set('trailer_subtype')}><option value="">—</option>{['dry_van', 'reefer', 'flatbed', 'step_deck', 'tanker', 'container_chassis', 'other'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</Select></Field>}
        {['trailer', 'reefer'].includes(f.type) && <Field label="Yard spot #"><Input value={f.yard_spot || ''} onChange={set('yard_spot')} placeholder="e.g. 121" /></Field>}
        {['trailer', 'reefer'].includes(f.type) && <Field label="Loaded / empty" hint="Loaded trailers show as not usable"><Select value={f.load_status || ''} onChange={set('load_status')}><option value="">—</option><option value="empty">Empty — ready to use</option><option value="loaded">Loaded — not usable</option></Select></Field>}
        <Field label="Year" error={fe.year}><Input inputMode="numeric" value={f.year || ''} onChange={set('year')} /></Field>
        <Field label="Make"><Input value={f.make || ''} onChange={set('make')} /></Field>
        <Field label="Model"><Input value={f.model || ''} onChange={set('model')} /></Field>
        <Field label="VIN" error={fe.vin}><Input value={f.vin || ''} onChange={set('vin')} className="uppercase" /></Field>
        <Field label="Plate"><Input value={f.plate || ''} onChange={set('plate')} /></Field>
        <Field label="Plate state"><Input value={f.plate_state || ''} onChange={set('plate_state')} maxLength={2} className="uppercase" /></Field>
        <Field label="Ownership"><Select value={f.ownership} onChange={set('ownership')}>{['owned', 'leased', 'owner_operator'].map((o) => <option key={o} value={o}>{label(o)}</option>)}</Select></Field>
        <Field label="Terminal / yard"><Select value={f.terminal_id || ''} onChange={set('terminal_id')}><option value="">—</option>{(terminals || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        <Field label="In-service date"><Input type="date" value={f.in_service_date || ''} onChange={set('in_service_date')} /></Field>
        {isNew && <Field label="Current odometer" hint="Samsara will keep it updated if connected."><Input inputMode="numeric" value={f.current_odometer || ''} onChange={set('current_odometer')} /></Field>}
        <Field label="Engine / reefer hours"><Input inputMode="decimal" value={f.current_engine_hours ?? ''} onChange={set('current_engine_hours')} /></Field>
        <Field label="Oil type" hint="Shown in oil change alerts"><Input value={f.oil_type || ''} onChange={set('oil_type')} placeholder="e.g. 10w30 Rotella T5" /></Field>
        <Field label="Company" hint="Which of our companies this truck runs under. When it moves to another company, pick the new one — the change is kept in the unit's history.">
          <Select value={otherCo ? '__other' : isOurCompany(f.company) ? f.company : f.company ? '__other' : ''}
            onChange={(e) => { const v = e.target.value; setOtherCo(v === '__other'); setF({ ...f, company: v === '__other' ? (isOurCompany(f.company) ? '' : f.company || '') : v }); }}>
            <option value="">— not set —</option>
            {COMPANIES.map((c) => <option key={c.value} value={c.value}>{c.value}</option>)}
            <option value="__other">Other company (owner-operator's own)…</option>
          </Select>
          {(otherCo || (f.company && !isOurCompany(f.company))) && <Input className="mt-2" value={f.company || ''} onChange={set('company')} placeholder="Company name, e.g. ABC Trucking LLC" />}
        </Field>
        <Field label="Category"><Select value={f.unit_category || ''} onChange={set('unit_category')}><option value="">—</option>{Object.entries(CAT_TEXT).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select></Field>
        <Field label="PrePass belongs to"><Select value={f.prepass_owner || ''} onChange={set('prepass_owner')}>
          <option value="">— not set —</option><option value="company">Company's PrePass (from our list)</option><option value="driver">Driver's / owner's own PrePass</option><option value="none">No PrePass</option></Select></Field>
        <Field label="PrePass / transponder #" hint={f.prepass_owner === 'none' ? 'No PrePass on this truck' : f.prepass_owner === 'company' && pp ? `${pp.devices.filter((d: any) => !d.unit_number).length} company PrePass available — tap the box to pick one` : f.prepass_owner === 'driver' ? 'Driver\'s own number, if you have it' : undefined}>
          <Input list={f.prepass_owner === 'driver' ? undefined : 'prepass-available'} disabled={f.prepass_owner === 'none'} value={f.prepass_owner === 'none' ? '' : (f.prepass_id || '')} onChange={set('prepass_id')} placeholder={f.prepass_owner === 'driver' ? 'e.g. 785012345 (optional)' : 'e.g. 777849316'} />
          <datalist id="prepass-available">{(pp?.devices ?? []).filter((d: any) => !d.unit_number).map((d: any) => <option key={d.id} value={d.serial}>Available</option>)}</datalist></Field>
        <Field label="ELD / camera system"><Select value={f.eld_provider || ''} onChange={set('eld_provider')}><option value="">—</option>{['Samsara', 'Samsara EX', 'Motive', 'Other', 'None'].map((o) => <option key={o} value={o}>{o}</option>)}</Select></Field>
        <Field label="Device serial #"><Input value={f.eld_serial || ''} onChange={set('eld_serial')} className="uppercase font-mono" placeholder="e.g. G9VC-BM5-E8K" /></Field>
        <Field label="PT30 ELD serial #"><Input value={f.pt30_serial || ''} onChange={set('pt30_serial')} className="uppercase font-mono" placeholder="e.g. 3B5000423703" /></Field>
        {!['trailer', 'reefer'].includes(f.type) && !isNew && <div className="sm:col-span-2 mt-1 rounded-lg bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">Driver on this truck{initial?.current_driver ? `: ${initial.current_driver}` : ''}</div>}
        {!['trailer', 'reefer'].includes(f.type) && !isNew && (initial?.current_driver_id ? <>
          <Field label="Driver phone"><Input type="tel" value={f.current_driver_phone || ''} onChange={set('current_driver_phone')} placeholder="e.g. 773 555 0123" /></Field>
          <Field label="Driver email"><Input type="email" value={f.current_driver_email || ''} onChange={set('current_driver_email')} placeholder="name@example.com" /></Field>
          <Field label="Driver second phone"><Input type="tel" value={f.current_driver_phone2 || ''} onChange={set('current_driver_phone2')} placeholder="optional" /></Field>
        </> : <p className="sm:col-span-2 text-sm text-slate-500">No driver on this truck right now. Check a driver out on it first, then you can add their phone and email here.</p>)}
        <Field label="Samsara vehicle ID" hint="Filled automatically by Samsara sync."><Input value={f.samsara_vehicle_id || ''} onChange={set('samsara_vehicle_id')} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes || ''} onChange={set('notes')} /></Field>
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

export function EquipmentDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useSearchParam('tab', 'overview');
  const [checkPhotos, setCheckPhotos] = useState<any>(null);
  const { data, loading, error, reload } = useApi<any>(`/api/equipment/${id}`);
  const [edit, setEdit] = useState(false);
  const [statusModal, setStatusModal] = useState<string | null>(null);
  const [effDate, setEffDate] = useState('');
  const [contact, setContact] = useState<any>(null);
  useEffect(() => { if (statusModal === 'inactive' || statusModal === 'sold') setEffDate(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })); }, [statusModal]);
  const [odoModal, setOdoModal] = useState(false);
  const [baseline, setBaseline] = useState<any>(null);
  const [oilModal, setOilModal] = useState<'' | 'new' | 'edit'>('');
  const [delCost, setDelCost] = useState<any>(null);
  const [ppHist, setPpHist] = useState<string | null>(null);
  return (
    <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => {
      const { equipment: e, defects, workOrders, pm, checks, documents, alerts, inspections, invoices, downtime, odometer, cost } = data;
      const openDefects = defects.filter((d: any) => ['open', 'assigned', 'in_repair'].includes(d.status));
      const openWos = workOrders.filter((w: any) => ['open', 'in_progress', 'waiting_parts'].includes(w.status));
      return (
        <>
          <PageHeader back="/equipment" title={<span className="flex items-center gap-3">Unit {e.unit_number} <StatusBadge value={e.status} /></span>}
            subtitle={<>{label(e.type)} · {[e.year, e.make, e.model].filter(Boolean).join(' ')}{e.vin && <> · VIN {e.vin}</>}</>}
            actions={<>
              <LinkButton to={`/report-defect?unit=${e.id}`} variant="secondary" icon={<LuTriangleAlert />}>Report defect</LinkButton>
              {can('workorders.edit') && <LinkButton to={`/work-orders/new?unit=${e.id}`} variant="secondary" icon={<LuWrench />}>New work order</LinkButton>}
              {can('invoices.enter') && <LinkButton to={`/invoices/new?unit=${e.id}&type=shop`} variant="secondary" icon={<LuPlus />}>Add invoice</LinkButton>}
              {can('pm.view') && <a href={`/api/equipment/${e.id}/audit-pack`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"><LuPrinter /> DOT audit pack</a>}
              {can('equipment.edit') && <Button variant="secondary" icon={<LuPencil />} onClick={() => setEdit(true)}>Edit</Button>}
            </>} />
          {e.status === 'oos' && <div className="mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"><b>OUT OF SERVICE.</b> This unit cannot be checked out until all critical defects are repaired.</div>}
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Odometer" value={<span className="text-2xl">{num(e.current_odometer)}</span>} sub={e.odometer_updated_at ? `updated ${ago(e.odometer_updated_at)}` : undefined} />
            <Stat label="Driver" value={<span className="text-lg">{e.current_driver || (e.status === 'parked' ? 'Parked' : ['inactive', 'sold'].includes(e.status) ? label(e.status) : e.gps_away ? '🛣 On the road' : 'In yard')}</span>} sub={e.current_driver_phone ? <a href={`tel:${e.current_driver_phone}`} className="text-blue-700">{phone(e.current_driver_phone)}</a> : e.out_at ? `out since ${dateTime(e.out_at)}` : e.gps_away ? <span className="font-semibold text-amber-700">Not checked out · GPS {Math.round(e.miles_from_yard)} mi from yard</span> : inYard(e) ? <YardReady e={e} /> : undefined} />
            <Stat label="Open defects" value={openDefects.length} tone={e.critical_defects ? 'red' : openDefects.length ? 'yellow' : 'green'} />
            {!['trailer', 'reefer'].includes(e.type) && e.oil_status ? <Stat label="Oil change" onClick={can('pm.inspect') ? () => setOilModal('new') : undefined} tone={e.oil_status === 'overdue' ? 'red' : e.oil_status === 'due_soon' ? 'yellow' : undefined}
              value={<span className="text-2xl">{e.oil_miles_left == null ? '—' : e.oil_miles_left < 0 ? `${num(-e.oil_miles_left)} over` : `${num(e.oil_miles_left)} mi`}</span>}
              sub={<>{e.oil_miles_left == null ? (e.oil_status === 'unknown' ? 'No oil change recorded yet' : 'Waiting for mileage') : e.oil_miles_left < 0 ? 'OVERDUE — change oil now' : e.oil_status === 'due_soon' ? 'left — due soon' : 'left until oil change'}
                {can('pm.inspect') && <span className="mt-1 block font-semibold text-blue-700">🛢 Tap to record / edit oil change</span>}</>} />
              : <Stat label="PM" value={<StatusBadge value={e.pm_status} />} />}
            {cost ? <Stat label="Maintenance cost" onClick={() => setTab('cost')} value={<span className="text-2xl">{money(cost.total)}</span>}
              sub={<>{cost.cents_per_mile ? `${money(Math.round(cost.cents_per_mile))} / mile · ` : ''}{invoices.length} record{invoices.length === 1 ? '' : 's'}<span className="mt-1 block font-semibold text-blue-700">💵 Tap to see every repair</span></>} /> : <Stat label="Fuel" value={e.fuel_pct != null ? `${e.fuel_pct}%` : '—'} />}
          </div>
          <Tabs value={tab} onChange={setTab} tabs={[
            { value: 'overview', label: 'Overview' }, { value: 'defects', label: 'Defects', count: openDefects.length }, { value: 'work', label: 'Work orders', count: openWos.length },
            { value: 'pm', label: 'PM & inspections' }, { value: 'checks', label: '📷 Check-ins & photos', count: checks.length || undefined }, ...(cost ? [{ value: 'cost', label: 'Invoices & repairs', count: invoices.length || undefined }] : []),
            { value: 'docs', label: 'Documents', count: documents.filter((d: any) => d.expires_at && d.expires_at < new Date().toISOString().slice(0, 10)).length }, { value: 'alerts', label: 'Alerts' }, { value: 'history', label: 'History' },
          ]} />
          {tab === 'overview' && (
            <div className="grid gap-4 lg:grid-cols-2">
              {data.driverFile && <DriverFileCard driver={data.driverFile.driver} docs={data.driverFile.docs} current={data.driverFile.current} />}
              {downtime.find((d: any) => !d.ended_at) && <ShopVisitPanel visitId={downtime.find((d: any) => !d.ended_at).id} unit={e} onChanged={reload} />}
              <Card title="Details" actions={can('equipment.edit') && <div className="flex gap-1">
                <Link to={`/yard?unit=${encodeURIComponent(e.unit_number)}`} className="mr-2 self-center whitespace-nowrap text-xs font-semibold text-blue-700">🗺 Yard map</Link><Select className="h-8 w-36 text-xs" value="" onChange={(ev) => ev.target.value && setStatusModal(ev.target.value)}><option value="">Change status…</option>{!['trailer', 'reefer'].includes(e.type) && <option value="yard">In yard (ready / not ready)</option>}{['active', 'parked', 'in_shop', 'oos', 'inactive', 'sold'].map((s) => <option key={s} value={s} disabled={s === e.status}>{label(s)}{s === e.status ? ' (now)' : ''}</option>)}</Select>
              </div>}>
                <KV items={[['Unit #', e.unit_number], ['Type', label(e.type)], ['Status', <span><StatusBadge value={e.status} />{e.status === 'parked' && <span className="ml-2 text-xs text-slate-600">{[e.parked_where, e.parked_until && `back ${date(e.parked_until)}`, e.parked_reason].filter(Boolean).join(' · ')}</span>}</span>], ['VIN', e.vin], ['Plate', [e.plate, e.plate_state].filter(Boolean).join(' ')],
                  ...(!['trailer', 'reefer'].includes(e.type) ? [['Trailer', e.attached_trailer_unit ? <Link to={`/equipment/${e.attached_trailer_id}`} className="font-semibold text-blue-700">{e.attached_trailer_unit}</Link> : <span className="text-slate-400">None (bobtail)</span>]] as [string, React.ReactNode][] : []),
                  ...(inYard(e) ? [['In yard', <span><YardReady e={e} />{e.yard_ready_at && <span className="block text-xs text-slate-500">set {dateTime(e.yard_ready_at)}{e.yard_ready_by_name ? ` by ${e.yard_ready_by_name}` : ''}</span>}{can('equipment.edit') && <button className="text-xs font-semibold text-blue-700" onClick={() => setStatusModal('yard')}>Change</button>}</span>]] as [string, React.ReactNode][] : []),
                  ...(['trailer', 'reefer'].includes(e.type) ? [['Yard spot', e.yard_spot ? <b>Spot {e.yard_spot}</b> : null], ['Load', e.load_status ? (e.load_status === 'loaded' ? <span className="font-semibold text-amber-700">Loaded — not usable</span> : <span className="font-semibold text-emerald-700">Empty — ready to use</span>) : null]] as [string, React.ReactNode][] : []),
                  ['Ownership', label(e.ownership)], ['Oil type', e.oil_type],
                  ['Terminal', e.terminal_name], ['In service', date(e.in_service_date)], ['Engine hours', num(e.current_engine_hours)],
                  ['Odometer', <span>{miles(e.current_odometer)} {can('equipment.edit') && <button className="ml-1 text-xs font-semibold text-blue-700" onClick={() => setOdoModal(true)}>Correct</button>}</span>],
                  ['Samsara', e.samsara_vehicle_id || e.samsara_asset_id ? <Badge tone="green">Linked</Badge> : <Badge>Not linked</Badge>],
                  ['Last location', e.last_location ? <span className="inline-flex items-center gap-1"><LuMapPin />{e.last_location} <span className="text-xs text-slate-500">({ago(e.location_updated_at)})</span></span> : '—']]} />
                {e.notes && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{e.notes}</p>}
              </Card>
              {['inactive', 'sold', 'parked'].includes(e.status) && e.status_change && (
                <div className={cx('rounded-xl border px-4 py-3 text-sm', e.status === 'parked' ? 'border-purple-300 bg-purple-50 text-purple-900' : 'border-slate-300 bg-slate-100 text-slate-800')}>
                  <div className="font-semibold">{e.status === 'parked' ? '🅿️ Parked / home time' : e.status === 'sold' ? 'Sold' : '⛔ Inactive'} since {e.status !== 'parked' && e.out_of_service_date ? date(e.out_of_service_date) : dateTime(e.status_change.changed_at)}{e.status_change.changed_by_name ? ` — by ${e.status_change.changed_by_name}` : ''}</div>
                  {e.status !== 'parked' && e.out_of_service_date && <div className="text-xs opacity-75">Recorded in the app {dateTime(e.status_change.changed_at)}</div>}
                  {e.status_change.reason && <div className="mt-1"><b>Reason:</b> {e.status_change.reason}</div>}
                  {e.status === 'parked' && (e.parked_until || e.parked_where) && <div className="mt-1">{[e.parked_where && `Where: ${e.parked_where}`, e.parked_until && `Expected back: ${date(e.parked_until)}`].filter(Boolean).join(' · ')}</div>}
                </div>
              )}
              {['trailer', 'reefer'].includes(e.type) ? <TrailerPanel e={e} onChanged={reload} /> : <TrailerMovesCard equipmentId={e.id} isTrailer={false} />}
              {e.current_driver && <Card title="Driver & contact" actions={e.current_driver_id && <div className="flex items-center gap-3">{can('drivers.edit') && <button type="button" onClick={() => setContact({ id: e.current_driver_id, name: e.current_driver, phone: e.current_driver_phone, phone2: e.current_driver_phone2, email: e.current_driver_email })} className="text-xs font-semibold text-blue-700">✏️ Edit phone / email</button>}<Link to={`/drivers/${e.current_driver_id}`} className="text-xs font-semibold text-blue-700">Open driver</Link></div>}>
                <KV items={[['Driver', <b>{e.current_driver}</b>], ['Type', e.current_driver_type ? DRIVER_TYPES[e.current_driver_type] ?? e.current_driver_type : null],
                  ['Phone', e.current_driver_phone ? <a href={`tel:${e.current_driver_phone}`} className="text-blue-700">{phone(e.current_driver_phone)}</a> : <span className="text-slate-400">Not entered</span>],
                  ['Second phone', e.current_driver_phone2 ? <a href={`tel:${e.current_driver_phone2}`} className="text-blue-700">{phone(e.current_driver_phone2)}</a> : null],
                  ['Email', e.current_driver_email ? <a href={`mailto:${e.current_driver_email}`} className="break-all text-blue-700">{e.current_driver_email}</a> : <span className="text-slate-400">Not entered</span>],
                  ['Out since', e.out_at ? dateTime(e.out_at) : null]]} />
              </Card>}
              {checks[0] && <Card title="📷 Last check-in / check-out" actions={<button className="text-sm font-semibold text-blue-700" onClick={() => setTab('checks')}>All {checks.length} →</button>}>
                <CheckCard r={checks[0]} onOpen={() => setCheckPhotos(checks[0])} flat />
              </Card>}
              <Card title="Company, PrePass & ELD device">
                <KV items={[['Company', <CompanyMove unit={e} onChanged={reload} />], ['Category', e.unit_category ? <Badge tone={e.unit_category === 'company' ? 'blue' : e.unit_category === 'investor' ? 'purple' : 'gray'}>{CAT_TEXT[e.unit_category] ?? e.unit_category}</Badge> : '—'],
                  ['PrePass / transponder', e.prepass_owner === 'none' ? <span className="text-slate-500">No PrePass</span> : <span>{e.prepass_id && /\d/.test(e.prepass_id) && <button type="button" onClick={() => setPpHist(e.prepass_id)} className="mr-2 text-xs font-semibold text-blue-700">🕘 History</button>}{e.prepass_id && !/own/i.test(e.prepass_id) ? <span className="font-mono">{e.prepass_id}</span> : e.prepass_owner ? null : '—'}{e.prepass_owner && <Badge tone={e.prepass_owner === 'company' ? 'blue' : 'purple'} className="ml-2">{e.prepass_owner === 'company' ? 'Company' : 'Driver\'s own'}</Badge>}</span>],
                  ['ELD / camera system', !noEld(e) ? <Badge tone={/motive/i.test(e.eld_provider) ? 'blue' : 'gray'}>{[e.eld_provider, e.pt30_serial && 'PT30'].filter(Boolean).join(' + ') || 'Samsara'}</Badge> : <Badge tone="red">No ELD device</Badge>],
                  ['Device serial #', e.eld_serial ? <span className="font-mono">{e.eld_serial}</span> : <span className="font-semibold text-red-700">Missing</span>],
                  ['PT30 ELD serial #', e.pt30_serial ? <span className="font-mono">{e.pt30_serial}</span> : '—'],
                  ['Samsara gateway (from Samsara)', e.samsara_gateway_serial ? <span className="font-mono">{e.samsara_gateway_serial}{e.samsara_gateway_model ? ` · ${e.samsara_gateway_model}` : ''}</span> : '—'],
                  ['Motive ELD (from Motive)', e.motive_eld_serial ? <span className="font-mono">{e.motive_eld_serial}{e.motive_eld_model ? ` · ${e.motive_eld_model}` : ''}</span> : '—'],
                  ['Motive', e.motive_vehicle_id ? <span><Badge tone="green">Linked</Badge><span className="ml-2 text-xs text-slate-500">Vehicle ID {e.motive_vehicle_id}{e.motive_eld_id ? ` · Device ID ${e.motive_eld_id}` : ''}</span></span> : '—']]} />
                {e.eld_serial && e.motive_eld_serial && /motive/i.test(e.eld_provider || '') && e.eld_serial.toUpperCase() !== e.motive_eld_serial.toUpperCase() && (
                  <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-800">⚠️ The serial on file ({e.eld_serial}) is different from the ELD Motive reports ({e.motive_eld_serial}). Check which device is in this truck.</p>)}
                {e.eld_serial && e.samsara_gateway_serial && e.eld_serial.toUpperCase() !== e.samsara_gateway_serial.toUpperCase() && (
                  <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-800">⚠️ The serial on file ({e.eld_serial}) is different from the gateway Samsara reports ({e.samsara_gateway_serial}). Check which device is in this truck.</p>)}
              </Card>
              <Card title="Shop & downtime history" pad={false}>
                <Table rows={downtime} empty="No downtime recorded." cols={[{ key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} />, mobile: 'title' }, { key: 'started_at', header: 'From', render: (r: any) => dateTime(r.started_at) },
                  { key: 'ended_at', header: 'To', render: (r: any) => r.ended_at ? dateTime(r.ended_at) : <Badge tone="red">Ongoing</Badge> },
                  { key: 'dur', header: 'Duration', render: (r: any) => duration(((r.ended_at ? new Date(r.ended_at).getTime() : Date.now()) - new Date(r.started_at).getTime()) / 3600_000) },
                  { key: 'where_name', header: 'Where', render: (r: any) => r.where_name || '—' }, { key: 'reason', header: 'Reason' }]} />
              </Card>
              <Card title="Recent odometer readings" pad={false}>
                <Table rows={odometer} empty="No readings." cols={[{ key: 'reading', header: 'Reading', render: (r: any) => miles(r.reading), mobile: 'title' }, { key: 'source', header: 'Source', render: (r: any) => label(r.source) }, { key: 'recorded_at', header: 'When', render: (r: any) => dateTime(r.recorded_at) }]} />
              </Card>
            </div>
          )}
          {tab === 'defects' && <Card pad={false}><Table rows={defects} onRow={(r: any) => navigate(`/defects/${r.id}`)} empty="No defects reported." cols={[
            { key: 'description', header: 'Problem', mobile: 'title' }, { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> },
            { key: 'source', header: 'Source', render: (r: any) => label(r.source) }, { key: 'reported_at', header: 'Reported', render: (r: any) => dateTime(r.reported_at) }, { key: 'reported_by_name', header: 'By' }]} /></Card>}
          {tab === 'work' && <Card pad={false}><Table rows={workOrders} onRow={(r: any) => navigate(`/work-orders/${r.id}`)} empty="No work orders." cols={[
            { key: 'wo_number', header: 'WO #', render: (r: any) => `#${r.wo_number}`, mobile: 'title' }, { key: 'description', header: 'Work' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> },
            { key: 'category', header: 'Category', render: (r: any) => label(r.category) }, { key: 'opened_at', header: 'Opened', render: (r: any) => date(r.opened_at) }, { key: 'assigned_to_name', header: 'Mechanic' },
            ...(cost ? [{ key: 'total', header: 'Cost', render: (r: any) => money(r.total_cost_cents) }] : [])]} /></Card>}
          {tab === 'pm' && (
            <div className="space-y-4">
              <Card title="PM schedule" pad={false}><Table rows={pm} empty="No PM schedules apply to this type yet. Add them in Settings → PM schedules." cols={[
                { key: 'name', header: 'PM', mobile: 'title' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> },
                { key: 'last', header: 'Last done', render: (r: any) => r.last_done_at ? <>{date(r.last_done_at)}{r.last_done_odometer ? ` · ${num(r.last_done_odometer)} mi` : ''}</> : '—' },
                { key: 'next', header: 'Next due', render: (r: any) => [r.next_due_date && date(r.next_due_date), r.next_due_odometer && `${num(r.next_due_odometer)} mi`, r.next_due_engine_hours && `${num(r.next_due_engine_hours)} h`].filter(Boolean).join(' or ') || '—' },
                { key: 'act', header: '', render: (r: any) => <div className="flex gap-2">
                  {can('pm.inspect') && <Button size="sm" onClick={async () => { const i = await post('/api/inspections', { equipment_id: e.id, pm_schedule_id: r.pm_schedule_id }); navigate(`/inspections/${i.id}`); }}>Start</Button>}
                  {can('pm.inspect') && <Button size="sm" variant="secondary" onClick={() => setBaseline(r)}>Mark done</Button>}</div> }]} /></Card>
              <Card title="Inspections" pad={false}><Table rows={inspections} onRow={(r: any) => navigate(`/inspections/${r.id}`)} empty="No inspections yet." cols={[
                { key: 'performed_at', header: 'Date', render: (r: any) => dateTime(r.performed_at), mobile: 'title' }, { key: 'pm_name', header: 'Type', render: (r: any) => r.pm_name || 'Inspection' },
                { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }, { key: 'result', header: 'Result', render: (r: any) => <StatusBadge value={r.result} /> }, { key: 'inspector_name', header: 'Inspector' }]} /></Card>
            </div>
          )}
          {tab === 'checks' && (checks.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {checks.map((r: any) => <CheckCard key={r.id} r={r} onOpen={() => setCheckPhotos(r)} />)}
            </div>
          ) : <Card><p className="text-sm text-slate-500">No check-ins or check-outs yet.</p></Card>)}
          {oilModal && <OilChangeModal unit={e} oil={(pm || []).find((p: any) => /^oil/i.test(p.name || ''))} mode={oilModal} setMode={setOilModal}
            onClose={() => setOilModal('')} onSaved={(r: any) => { setOilModal(''); toast(`Oil change saved${r.telegram ? ' and sent to Telegram' : ''}.`); reload(); }} />}
          {ppHist && <PrePassHistoryModal serial={ppHist} onClose={() => setPpHist(null)} />}
          {checkPhotos && <CheckPhotosModal ev={checkPhotos} unit={e.unit_number} onClose={() => setCheckPhotos(null)} />}
          {tab === 'cost' && cost && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Total spent (all time)" value={money(cost.total)} sub={`${invoices.length} record${invoices.length === 1 ? '' : 's'}`} />
                <Stat label={`This year (${new Date().getFullYear()})`} value={money(cost.this_year)} />
                <Stat label="Outside shops / road service" value={money(cost.invoices)} sub={cost.pending ? `${money(cost.pending)} waiting for approval` : undefined} />
                <Stat label="Cost per mile" value={cost.cents_per_mile ? money(Math.round(cost.cents_per_mile)) : '—'} sub={cost.miles ? `${num(cost.miles)} miles tracked` : `In-house repairs: ${money(cost.internal)}`} />
              </div>
              <Card title={`Maintenance history — every cost on this ${['trailer', 'reefer'].includes(e.type) ? 'trailer' : 'truck'}`} pad={false}
                actions={can('invoices.enter') && <div className="flex flex-wrap gap-2"><LinkButton size="sm" to={`/invoices/new?unit=${e.id}&type=shop`} icon={<LuPlus />}>🔧 Shop invoice</LinkButton><LinkButton size="sm" variant="secondary" to={`/invoices/new?unit=${e.id}&type=road_service`} icon={<LuPlus />}>🛻 Road service</LinkButton></div>}>
                <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500">Tap <b>📄 PDF</b> / <b>🖼 Photo</b> to see the bill itself. Tap a row to open it and <b>edit</b> it. Records stay here for good — also after the truck is sold or made inactive.</p>
                <Table rows={invoices} onRow={(r: any) => navigate(r.kind === 'invoice' ? `/invoices/${r.id}` : `/work-orders/${r.id}`)} empty="No maintenance costs yet. Add an invoice every time the truck is at a shop or gets road service." cols={[
                  { key: 'day', header: 'When', mobile: 'title', render: (r: any) => <div><div className="font-semibold">{date(r.day)}</div><div className="text-xs text-slate-500">{r.kind === 'invoice' ? serviceTypeText(r.service_type) : '🛠 In-house work order'}</div>{r.odometer ? <div className="text-xs text-slate-500">{num(r.odometer)} mi</div> : null}</div> },
                  { key: 'work_description', header: 'Why / what was done', render: (r: any) => <div className="max-w-md text-sm">
                      <div className="whitespace-pre-wrap text-slate-800">{r.work_description || '—'}</div>
                      {r.parts_description && <div className="mt-1 text-xs text-slate-600"><b>Parts:</b> {r.parts_description}</div>}
                      {r.notes && <div className="mt-1 text-xs text-slate-500"><b>Notes:</b> {r.notes}</div>}</div> },
                  { key: 'vendor_name', header: 'Where', render: (r: any) => <div className="text-sm"><div className="font-medium">{r.vendor_name}</div>{r.service_location && <div className="text-xs text-slate-500">📍 {r.service_location}</div>}<div className="text-xs text-slate-400">{r.kind === 'invoice' ? `Invoice #${r.ref}` : `WO ${r.ref}`}{r.wo_number && r.kind === 'invoice' ? ` · WO #${r.wo_number}` : ''}</div></div> },
                  { key: 'files', header: 'Bill / proof', render: (r: any) => <ProofButtons files={r.files} missing={r.kind === 'invoice'} /> },
                  { key: 'total_cents', header: 'Amount', render: (r: any) => <div><b className="text-base">{money(r.total_cents)}</b>{r.kind === 'invoice' && (r.parts_cents || r.labor_cents) ? <div className="text-xs text-slate-500">Parts {money(r.parts_cents)} · Labor {money(r.labor_cents)}</div> : null}</div> },
                  { key: 'status', header: 'Status', render: (r: any) => <div className="flex flex-col items-start gap-1"><StatusBadge value={r.status} />{can('costs.manage') && <span className="flex gap-3">
                      <button className="text-xs font-semibold text-blue-700" onClick={(ev) => { ev.stopPropagation(); navigate(r.kind === 'invoice' ? `/invoices/${r.id}/edit` : `/work-orders/${r.id}`); }}>✏️ Edit</button>
                      <button className="text-xs font-semibold text-red-600" onClick={(ev) => { ev.stopPropagation(); setDelCost(r); }}>🗑 Delete</button></span>}</div> }]} /></Card>
              <ReasonModal open={!!delCost} onClose={() => setDelCost(null)} danger confirm="Delete"
                title={delCost ? `Delete ${delCost.kind === 'invoice' ? `invoice #${delCost.ref}` : `work order ${delCost.ref}`} — ${money(delCost.total_cents)}` : ''}
                label="Why is it being deleted? (e.g. charged twice — it stays in the audit log)"
                onSubmit={async (why) => { await del(`/api/${delCost.kind === 'invoice' ? 'invoices' : 'work-orders'}/${delCost.id}?reason=${encodeURIComponent(why)}`); setDelCost(null); toast('Deleted'); reload(); }} />
            </div>
          )}
          {tab === 'docs' && <Card pad={false} actions={can('documents.edit') && <LinkButton size="sm" to={`/documents?new=equipment:${e.id}`}>Add document</LinkButton>} title="Documents"><Table rows={documents} empty="No documents yet." cols={[
            { key: 'doc_type', header: 'Document', mobile: 'title' }, { key: 'number', header: 'Number' }, { key: 'expires_at', header: 'Expires', render: (r: any) => date(r.expires_at) },
            { key: 'st', header: 'Status', render: (r: any) => <StatusBadge value={!r.expires_at ? 'no_expiry' : r.expires_at < new Date().toISOString().slice(0, 10) ? 'expired' : (new Date(r.expires_at).getTime() - Date.now()) / 86400_000 <= 30 ? 'expiring' : 'valid'} /> }]} /></Card>}
          {tab === 'alerts' && <div className="grid gap-4 lg:grid-cols-2">
            {([['fault', 'Engine fault codes', '/faults'], ['driving', 'Driving & safety (speeding, rolling stop…)', '/alerts']] as const).map(([k, t, to]) => {
              const rows = alerts.filter((a: any) => (k === 'fault') === (a.category === 'fault'));
              const counts: Record<string, number> = {};
              rows.forEach((a: any) => { const n = k === 'fault' ? (a.description || a.event_type) : a.event_type; counts[n] = (counts[n] || 0) + 1; });
              return (
                <Card key={k} title={`${t} (${rows.length})`} pad={false} actions={<Link to={`${to}?unit=${e.id}`} className="text-sm font-semibold text-blue-700">See all →</Link>}>
                  {rows.length > 0 && <div className="flex flex-wrap gap-1 border-b border-slate-100 px-3 py-2">{Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => <Badge key={n} tone={k === 'fault' ? 'red' : /speed/i.test(n) ? 'red' : 'yellow'}>{n.length > 50 ? n.slice(0, 50) + '…' : n} · {c}</Badge>)}</div>}
                  <Table rows={rows.slice(0, 15)} onRow={(r: any) => navigate(`${to}?unit=${e.id}`)} empty={k === 'fault' ? 'No fault codes. 👍' : 'No driving alerts. 👍'} cols={[
                    { key: 'event_type', header: k === 'fault' ? 'Code' : 'Alert', mobile: 'title', render: (r: any) => <span className="text-sm font-semibold">{k === 'fault' ? (r.description || r.event_type) : r.event_type}</span> },
                    ...(k === 'driving' ? [{ key: 'driver_name', header: 'Driver', render: (r: any) => r.driver_name || '—' }] : []),
                    { key: 'occurred_at', header: 'When', render: (r: any) => dateTime(r.occurred_at) }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
                </Card>
              );
            })}
          </div>}
          {tab === 'history' && <History table="equipment" id={e.id} />}

          <EquipmentForm open={edit} initial={e} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); toast('Unit saved'); }} />
          <SendToShopModal open={statusModal === 'in_shop' || statusModal === 'oos'} unit={e} status={statusModal === 'oos' ? 'oos' : 'in_shop'} onClose={() => setStatusModal(null)} onDone={() => { reload(); toast('Status changed'); }} />
          <DriverContactModal driver={contact} unit={e.unit_number} onClose={() => setContact(null)} onDone={() => { reload(); toast('Driver contact saved'); }} />
          <YardModal open={statusModal === 'yard'} unit={e} onClose={() => setStatusModal(null)} onDone={(ready) => { reload(); toast(ready ? 'In yard — ready to use' : 'In yard — not ready'); }} />
          <ParkModal open={statusModal === 'parked'} unit={e} onClose={() => setStatusModal(null)} onDone={() => { reload(); toast('Truck parked'); }} />
          <ReasonModal open={!!statusModal && statusModal !== 'in_shop' && statusModal !== 'oos' && statusModal !== 'parked' && statusModal !== 'yard'} onClose={() => setStatusModal(null)} title={`Change status to "${label(statusModal)}"`} confirm="Change status"
            label={statusModal === 'inactive' || statusModal === 'sold' ? 'Why is the truck leaving the fleet? (e.g. owner operator left the company, contract terminated) — the date and your name are saved automatically' : undefined}
            onSubmit={async (reason) => { await post(`/api/equipment/${e.id}/status`, { status: statusModal, reason, ...((statusModal === 'inactive' || statusModal === 'sold') ? { effective_date: effDate || null } : {}) }); reload(); toast('Status changed'); }}>
            {(statusModal === 'inactive' || statusModal === 'sold') && <Field label={statusModal === 'sold' ? 'Date sold' : 'Inactive since (date they left)'} hint="Today unless it happened earlier">
              <Input type="date" value={effDate} max={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })} onChange={(ev: any) => setEffDate(ev.target.value)} /></Field>}
          </ReasonModal>
          <OdometerModal open={odoModal} onClose={() => setOdoModal(false)} id={e.id} current={e.current_odometer} onDone={() => { reload(); toast('Odometer corrected'); }} />
          <BaselineModal row={baseline} equipmentId={e.id} onClose={() => setBaseline(null)} onDone={() => { reload(); toast('PM history saved'); }} />
        </>
      );
    }}</Loadable>
  );
}

/** Trailer page: where the trailer is now, attach / unattach, and the dated pick-up / drop history. */
function TrailerPanel({ e, onChanged }: { e: any; onChanged: () => void }) {
  const { can } = useAuth();
  const edit = can('equipment.edit');
  const fleet = useApi<any[]>(edit && can('board.view') ? '/api/fleet-overview' : null);
  const [attach, setAttach] = useState<any>(null);
  const [unattach, setUnattach] = useState<any>(null);
  const [k, setK] = useState(0);
  const w = trailerWhere(e);
  const done = () => { onChanged(); fleet.reload(); setK((x) => x + 1); };
  return (
    <div className="space-y-4">
      <div className={cx('rounded-xl border px-4 py-3 text-sm', w.attached ? 'border-blue-300 bg-blue-50 text-blue-900' : w.place ? 'border-violet-300 bg-violet-50 text-violet-900' : 'border-emerald-300 bg-emerald-50 text-emerald-900')}>
        {w.attached ? <><div className="font-semibold">🔗 Attached to truck {w.truck}{w.driver ? ` — ${w.driver}` : ''}</div>{w.since && <div>Picked up {dateTime(w.since)} ({ago(w.since)})</div>}</>
          : w.place ? <><div className="font-semibold">📍 Dropped outside our yard</div><div>{w.place}</div>{w.since && <div>Since {dateTime(w.since)} ({ago(w.since)})</div>}</>
          : <><div className="font-semibold">🅿️ In our yard{e.yard_spot ? ` — spot ${e.yard_spot}` : ''}</div>{w.since && <div>Dropped {dateTime(w.since)} ({ago(w.since)})</div>}</>}
      </div>
      <TrailerMovesCard equipmentId={e.id} isTrailer refreshKey={k} actions={edit && (w.attached
        ? <Button variant="secondary" onClick={() => setUnattach(e)}>Unattach</Button>
        : <Button onClick={() => setAttach(e)}>Attach to truck</Button>)} />
      <AttachTrailerModal trailer={attach} trucks={fleet.data ?? []} onClose={() => setAttach(null)} onDone={done} />
      <UnattachTrailerModal trailer={unattach} onClose={() => setUnattach(null)} onDone={done} />
    </div>
  );
}

/** A truck is "in the yard" when it is active, not a trailer and not checked out. */
const inYard = (e: any) => e.status === 'active' && !e.current_driver && !e.gps_away && !['trailer', 'reefer'].includes(e.type);

function YardReady({ e }: { e: any }) {
  if (e.yard_ready === true) return <span className="font-semibold text-emerald-700">✅ Ready to use{e.yard_note ? ` — ${e.yard_note}` : ''}</span>;
  if (e.yard_ready === false) return <span className="font-semibold text-amber-700">⚠️ Not ready{e.yard_note ? ` — ${e.yard_note}` : ''}</span>;
  return <span className="text-slate-500">Ready? not set</span>;
}

/** Put a truck in the yard and say whether the next driver can take it. */
function YardModal({ open, unit, onClose, onDone }: { open: boolean; unit: any; onClose: () => void; onDone: (ready: boolean) => void }) {
  const [ready, setReady] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setReady(unit.yard_ready ?? null); setNote(unit.yard_note || ''); setErr(null); } }, [open]);
  const save = async () => {
    if (ready === null) { setErr({ message: 'Pick "Ready to use" or "Not ready".' }); return; }
    if (!ready && note.trim().length < 3) { setErr({ message: 'Write what it needs before it can be used.' }); return; }
    setBusy(true); setErr(null);
    try { await post(`/api/equipment/${unit.id}/yard`, { ready, note: note.trim() || null }); onClose(); onDone(ready); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const btn = (v: boolean, text: string, on: string) => (
    <button type="button" onClick={() => setReady(v)} className={cx('flex-1 rounded-xl border-2 px-4 py-4 text-base font-semibold', ready === v ? on : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')}>{text}</button>);
  return (
    <Modal open={open} onClose={onClose} title={`Unit ${unit.unit_number} — in yard`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Save</Button></>}>
      <div className="space-y-3">
        {unit.current_driver && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">It will be checked in from <b>{unit.current_driver}</b> (driver comes off the truck).</p>}
        {unit.status !== 'active' && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Status goes from <b>{label(unit.status)}</b> back to <b>Active — in yard</b>.</p>}
        <div className="flex gap-3">
          {btn(true, '✅ Ready to use', 'border-emerald-500 bg-emerald-50 text-emerald-800')}
          {btn(false, '⚠️ Not ready', 'border-amber-500 bg-amber-50 text-amber-800')}
        </div>
        <Field label={ready === false ? 'What does it need?' : 'Note (optional)'} required={ready === false}>
          <Textarea rows={2} value={note} onChange={(ev: any) => setNote(ev.target.value)} placeholder={ready === false ? 'e.g. needs tires, waiting for oil change, no keys' : 'e.g. fueled, keys in office'} />
        </Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** Park a truck: still in the active fleet, but not available (driver on home time / vacation, waiting for a driver). */
function ParkModal({ open, unit, onClose, onDone }: { open: boolean; unit: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ reason: '', parked_until: '', parked_where: '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ reason: '', parked_until: '', parked_where: '' }); setErr(null); } }, [open]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (f.reason.trim().length < 3) { setErr({ message: 'Write the reason (e.g. driver on home time).' }); return; }
    setBusy(true); setErr(null);
    try { await post(`/api/equipment/${unit.id}/status`, { status: 'parked', reason: f.reason.trim(), parked_until: f.parked_until || null, parked_where: f.parked_where || null }); onClose(); onDone(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={`Park unit ${unit.unit_number} — home time`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Park truck</Button></>}>
      <div className="space-y-3">
        <p className="rounded-lg bg-purple-50 p-3 text-sm text-purple-900">The truck stays in your <b>active</b> fleet but is <b>not</b> counted as in the yard or available. {unit.current_driver ? `It will be checked in from ${unit.current_driver}. ` : ''}It becomes active again automatically the next time it is checked out.</p>
        <Field label="Reason" required><Input value={f.reason} onChange={set('reason')} placeholder="e.g. Driver on home time in Uzbekistan" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Expected back"><Input type="date" value={f.parked_until} onChange={set('parked_until')} /></Field>
          <Field label="Where is the truck parked"><Input value={f.parked_where} onChange={set('parked_where')} placeholder="e.g. Yard, driver's home, truck stop" /></Field>
        </div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function OdometerModal({ open, onClose, id, current, onDone }: { open: boolean; onClose: () => void; id: string; current: number; onDone: () => void }) {
  const [reading, setReading] = useState('');
  return (
    <ReasonModal open={open} onClose={onClose} title="Correct odometer" confirm="Save correction" label="Why is it being corrected?"
      onSubmit={async (reason) => { await post(`/api/equipment/${id}/odometer`, { reading: Number(reading), reason }); setReading(''); onDone(); }}>
      <p className="text-sm text-slate-600">Current: {miles(current)}. Corrections are logged in the unit's history.</p>
      <Field label="Correct reading"><Input inputMode="numeric" value={reading} onChange={(e) => setReading(e.target.value.replace(/\D/g, ''))} /></Field>
    </ReasonModal>
  );
}

export function BaselineModal({ row, equipmentId, onClose, onDone }: { row: any; equipmentId: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({});
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (row) { setF({ done_on: row.last_done_at?.slice(0, 10) || new Date().toISOString().slice(0, 10), odometer: row.last_done_odometer || '', engine_hours: row.last_done_engine_hours || '', note: row.last_done_note || '' }); setErr(null); } }, [row]);
  return (
    <Modal open={!!row} onClose={onClose} title={`When was "${row?.name || row?.pm_name}" last done?`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.done_on} onClick={async () => {
      setBusy(true); setErr(null);
      try { await post('/api/pm/baseline', { equipment_id: equipmentId, pm_schedule_id: row.pm_schedule_id, done_on: f.done_on, odometer: f.odometer || null, engine_hours: f.engine_hours || null, note: f.note || null }); onDone(); onClose(); }
      catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Save</Button></>}>
      <p className="mb-3 text-sm text-slate-600">Record a service that was done (today or from old records). The next due mileage/date is calculated from it.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Date done" required><Input type="date" value={f.done_on || ''} onChange={(e) => setF({ ...f, done_on: e.target.value })} /></Field>
        <Field label="Odometer then"><Input inputMode="numeric" value={f.odometer} onChange={(e) => setF({ ...f, odometer: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label="Engine hours then"><Input inputMode="decimal" value={f.engine_hours} onChange={(e) => setF({ ...f, engine_hours: e.target.value })} /></Field>
        <Field label="Where / note" className="sm:col-span-3"><Input value={f.note || ''} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Done in Loves" /></Field>
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

export function Board() {
  const { data, loading, error, reload } = useApi<any[]>('/api/board', { poll: 30_000 });
  const [filter, setFilter] = useSearchParam('f', 'all');
  const rows = (data || []).filter((r) => filter === 'all' || r.board_status === filter || (filter === 'trailers' && ['trailer', 'reefer'].includes(r.type)));
  const counts = (k: string) => (data || []).filter((r) => r.board_status === k).length;
  const tone: Record<string, string> = { out: 'border-blue-300 bg-blue-50', on_road: 'border-orange-300 bg-orange-50', in_yard: 'border-emerald-200 bg-white', in_shop: 'border-amber-300 bg-amber-50', oos: 'border-red-300 bg-red-50' };
  return (
    <>
      <PageHeader title="Status board" subtitle="Live — refreshes every 30 seconds" />
      <div className="mb-4"><Chips value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All', count: data?.length }, { value: 'out', label: 'Out', count: counts('out') }, { value: 'in_yard', label: 'In yard', count: counts('in_yard') }, { value: 'in_shop', label: 'In shop', count: counts('in_shop') }, { value: 'oos', label: 'Out of service', count: counts('oos') }, { value: 'trailers', label: 'Trailers' }]} /></div>
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {rows.map((r) => (
            <Link key={r.id} to={`/equipment/${r.id}`} className={`rounded-xl border p-4 shadow-sm transition hover:shadow ${tone[r.board_status]}`}>
              <div className="flex items-start justify-between"><div><div className="text-xl font-bold text-slate-900">{r.unit_number}</div><div className="text-xs text-slate-500">{label(r.type)}</div></div><StatusBadge value={r.board_status} text={r.board_status === 'out' ? 'Out' : undefined} /></div>
              {r.board_status === 'out' && <div className="mt-2 text-sm"><b>{r.driver_name}</b>{r.trailer_number && <> · {r.trailer_number}</>}{r.driver_phone && <div><span onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); window.location.href = `tel:${r.driver_phone}`; }} className="cursor-pointer text-blue-700">📞 {phone(r.driver_phone)}</span></div>}<div className={r.too_long ? 'font-semibold text-red-700' : 'text-slate-600'}>Out {duration(r.hours_out)}{r.too_long && ' — check!'}</div></div>}
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
                {r.current_odometer && <span>{num(r.current_odometer)} mi</span>}{r.fuel_pct != null && <span>Fuel {r.fuel_pct}%</span>}
                {r.open_defects > 0 && <span className="font-semibold text-orange-700">{r.open_defects} defect{r.open_defects > 1 ? 's' : ''}</span>}
                {r.last_location && <span className="truncate">📍 {r.last_location}</span>}
              </div>
            </Link>
          ))}
          {!rows.length && <p className="col-span-full py-8 text-center text-sm text-slate-500">Nothing here.</p>}
        </div>
      )}</Loadable>
    </>
  );
}

// ── Drivers ──
export function Drivers() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const s = useDebounced(search);
  const { data, loading, error, reload } = useApi<any[]>(`/api/drivers${s ? `?search=${encodeURIComponent(s)}` : ''}`);
  const [edit, setEdit] = useState<any>(null);
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const exp = (d: string | null) => !d ? <span className="text-slate-400">—</span> : d < today ? <Badge tone="red">{date(d)}</Badge> : d <= soon ? <Badge tone="yellow">{date(d)}</Badge> : <span>{date(d)}</span>;
  return (
    <>
      <PageHeader title="Drivers" actions={<>{can('drivers.edit') && <Button icon={<LuPlus />} onClick={() => setEdit({})}>Add driver</Button>}</>} />
      <Card pad={false}>
        <div className="border-b border-slate-100 p-3"><SearchBox value={search} onChange={setSearch} placeholder="Name, phone, email, unit #…" /></div>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <Table rows={data!} onRow={(r: any) => navigate(`/drivers/${r.id}`)} empty="No drivers yet." cols={[
            { key: 'name', header: 'Name', mobile: 'title', render: (r: any) => <div><div className="font-semibold">{r.name}</div>{r.driver_type && <div className="text-xs text-slate-500">{DRIVER_TYPES[r.driver_type] ?? r.driver_type}</div>}</div> },
            { key: 'phone', header: 'Phone', render: (r: any) => r.phone ? <div><a onClick={(e) => e.stopPropagation()} href={`tel:${r.phone}`} className="text-blue-700">{phone(r.phone)}</a>{r.phone2 && <div className="text-xs"><a onClick={(e) => e.stopPropagation()} href={`tel:${r.phone2}`} className="text-blue-700">{phone(r.phone2)}</a></div>}</div> : <span className="text-slate-400">—</span> },
            { key: 'email', header: 'Email', render: (r: any) => r.email ? <a onClick={(e) => e.stopPropagation()} href={`mailto:${r.email}`} className="break-all text-blue-700">{r.email}</a> : <span className="text-slate-400">—</span> },
            { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }, { key: 'current_unit', header: 'Current unit', render: (r: any) => r.current_unit || '—' },
            { key: 'cdl_expiry', header: 'CDL expires', render: (r: any) => exp(r.cdl_expiry) }, { key: 'medical_expiry', header: 'Medical expires', render: (r: any) => exp(r.medical_expiry) },
            { key: 'alerts_30d', header: 'Alerts (30d)' }, { key: 'login', header: 'App login', render: (r: any) => r.user_id ? <Badge tone="green">Yes</Badge> : <Badge>No</Badge> }]} />
        )}</Loadable>
      </Card>
      <DriverForm open={!!edit} initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />
    </>
  );
}

function DriverForm({ open, initial, onClose, onSaved }: { open: boolean; initial: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({});
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ status: 'active', ...(initial || {}) }); setErr(null); } }, [open]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const isNew = !initial?.id;
  const fields = ['name', 'phone', 'phone2', 'email', 'driver_type', 'notes', 'employee_id', 'cdl_number', 'cdl_state', 'cdl_class', 'endorsements', 'cdl_expiry', 'medical_expiry', 'hire_date', 'status'];
  return (
    <Modal open={open} onClose={onClose} title={isNew ? 'Add driver' : `Edit ${initial?.name}`} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={async () => {
      setBusy(true); setErr(null);
      const body = Object.fromEntries(fields.map((k) => [k, f[k] ?? null]));
      try { isNew ? await post('/api/drivers', body) : await patch(`/api/drivers/${initial.id}`, body); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name" required error={err?.fields?.name}><Input value={f.name || ''} onChange={set('name')} /></Field>
        <Field label="Phone"><Input type="tel" value={f.phone || ''} onChange={set('phone')} /></Field>
        <Field label="Second phone"><Input type="tel" value={f.phone2 || ''} onChange={set('phone2')} /></Field>
        <Field label="Email"><Input type="email" value={f.email || ''} onChange={set('email')} /></Field>
        <Field label="Driver type"><Select value={f.driver_type || ''} onChange={set('driver_type')}><option value="">—</option>{Object.entries(DRIVER_TYPES).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select></Field>
        <Field label="Notes" className="sm:col-span-2"><Input value={f.notes || ''} onChange={set('notes')} placeholder="e.g. team with …, ready 24/7" /></Field>
        <Field label="Employee ID"><Input value={f.employee_id || ''} onChange={set('employee_id')} /></Field>
        <Field label="Status"><Select value={f.status} onChange={set('status')}>{['active', 'inactive', 'terminated'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</Select></Field>
        <Field label="CDL number"><Input value={f.cdl_number || ''} onChange={set('cdl_number')} /></Field>
        <Field label="CDL state"><Input value={f.cdl_state || ''} onChange={set('cdl_state')} maxLength={2} className="uppercase" /></Field>
        <Field label="CDL class"><Select value={f.cdl_class || ''} onChange={set('cdl_class')}><option value="">—</option>{['A', 'B', 'C'].map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Endorsements"><Input value={f.endorsements || ''} onChange={set('endorsements')} placeholder="e.g. H, N, T" /></Field>
        <Field label="CDL expires"><Input type="date" value={f.cdl_expiry || ''} onChange={set('cdl_expiry')} /></Field>
        <Field label="DOT medical card expires"><Input type="date" value={f.medical_expiry || ''} onChange={set('medical_expiry')} /></Field>
        <Field label="Hire date"><Input type="date" value={f.hire_date || ''} onChange={set('hire_date')} /></Field>
      </div>
      <p className="mt-3 text-xs text-slate-500">Drivers don't need an app login — office and yard staff record their check-ins. Drivers are also added automatically from Samsara.</p>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

export function DriverDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<any>(`/api/drivers/${id}`);
  const [edit, setEdit] = useState(false);
  const [contact, setContact] = useState<any>(null);
  const [merge, setMerge] = useState(false);
  return (
    <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => {
      const { driver: d, checks, alerts, documents, defects, unit } = data;
      return (
        <>
          <PageHeader back="/drivers" title={d.name} subtitle={<StatusBadge value={d.status} />} actions={can('drivers.edit') && <div className="flex gap-2"><Button variant="secondary" onClick={() => setMerge(true)}>👥 Same person as…</Button><Button variant="secondary" icon={<LuPencil />} onClick={() => setEdit(true)}>Edit</Button></div>} />
          <div className="grid gap-4 lg:grid-cols-2">
            <DriverFileCard driver={d} docs={documents} current={unit ? !!unit.current : undefined} unit={unit?.unit_number} className="lg:col-span-2" />
            <Card title="Details" actions={can('drivers.edit') && <button type="button" onClick={() => setContact(d)} className="text-xs font-semibold text-blue-700">✏️ Edit phone / email</button>}><KV items={[['Phone', d.phone ? <a href={`tel:${d.phone}`} className="text-blue-700">{phone(d.phone)}</a> : '—'], ['Second phone', d.phone2 ? <a href={`tel:${d.phone2}`} className="text-blue-700">{phone(d.phone2)}</a> : null], ['Email', d.email ? <a href={`mailto:${d.email}`} className="text-blue-700">{d.email}</a> : '—'], ['Type', d.driver_type ? DRIVER_TYPES[d.driver_type] : null], ['Notes', d.notes], ['Employee ID', d.employee_id], ['CDL', [d.cdl_class && `Class ${d.cdl_class}`, d.cdl_number, d.cdl_state].filter(Boolean).join(' · ')],
              ['Endorsements', d.endorsements], ['CDL expires', date(d.cdl_expiry)], ['Medical card expires', date(d.medical_expiry)], ['Hire date', date(d.hire_date)], ['Samsara', d.samsara_driver_id ? <Badge tone="green">Linked</Badge> : <Badge>Not linked</Badge>]]} /></Card>
            <Card title="Documents" pad={false}><Table rows={documents} empty="No documents." cols={[
              { key: 'doc_type', header: 'Document', mobile: 'title', render: (r: any) => <div><b>{r.doc_type}</b>{r.notes && <div className="max-w-xs whitespace-pre-line text-xs text-slate-500">{String(r.notes).split('\n').filter((l: string) => l !== 'From the Telegram docs group').slice(0, 3).join('\n')}</div>}</div> },
              { key: 'number', header: 'Number' },
              { key: 'issued_at', header: 'Date', render: (r: any) => date(r.issued_at || r.created_at) },
              { key: 'expires_at', header: 'Expires', render: (r: any) => date(r.expires_at) },
              { key: 'file_id', header: '', render: (r: any) => r.file_id && <button type="button" className="text-sm font-semibold text-blue-700" onClick={async () => { const f = await get(`/api/files/${r.file_id}`); window.open(f.url, '_blank'); }}>📄 View</button> }]} /></Card>
            <Card title="Check-ins / check-outs" pad={false} className="lg:col-span-2"><Table rows={checks} empty="None yet." cols={[{ key: 'occurred_at', header: 'When', render: (r: any) => dateTime(r.occurred_at), mobile: 'title' }, { key: 'type', header: '', render: (r: any) => <StatusBadge value={r.type} /> }, { key: 'unit_number', header: 'Unit' }, { key: 'odometer', header: 'Odometer', render: (r: any) => miles(r.odometer) }, { key: 'notes', header: 'Notes' }]} /></Card>
            {can('alerts.view') && <Card title="Samsara alerts" pad={false} className="lg:col-span-2"><Table rows={alerts} onRow={(r: any) => navigate(`/alerts?id=${r.id}`)} empty="No alerts." cols={[{ key: 'event_type', header: 'Alert', mobile: 'title' }, { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'unit_number', header: 'Unit' }, { key: 'occurred_at', header: 'When', render: (r: any) => dateTime(r.occurred_at) }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }, { key: 'action', header: 'Action', render: (r: any) => label(r.action) }]} /></Card>}
            <Card title="Defects reported" pad={false} className="lg:col-span-2"><Table rows={defects} onRow={(r: any) => navigate(`/defects/${r.id}`)} empty="None." cols={[{ key: 'description', header: 'Problem', mobile: 'title' }, { key: 'unit_number', header: 'Unit' }, { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} /></Card>
            <div className="lg:col-span-2"><History table="drivers" id={d.id} /></div>
          </div>
          <DriverForm open={edit} initial={d} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />
          <DriverContactModal driver={contact} onClose={() => setContact(null)} onDone={reload} />
          {merge && <MergeDriverModal driver={d} onClose={() => setMerge(false)} onDone={() => { setMerge(false); reload(); }} />}
        </>
      );
    }}</Loadable>
  );
}

/** Photos and damage from one check-in / check-out. */
const OIL_WHERE = [
  { value: 'shop', label: '🔧 Shop' }, { value: 'road_service', label: '🚐 Road service' },
  { value: 'yard', label: '🏠 Our yard' }, { value: 'other', label: 'Other' },
] as const;

/** Record a new oil change, or correct the last one: date, mileage (filled from Samsara for that day), where, notes. */
function OilChangeModal({ unit, oil, mode, setMode, onClose, onSaved }: { unit: any; oil: any; mode: 'new' | 'edit'; setMode: (m: 'new' | 'edit') => void; onClose: () => void; onSaved: (r: any) => void }) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const lastDay = oil?.last_done_at ? new Date(oil.last_done_at).toISOString().slice(0, 10) : '';
  const parseNote = (n: string | null) => {
    const parts = (n || '').split(' · ');
    const w = ({ 'Shop': 'shop', 'Road service': 'road_service', 'Our yard': 'yard', 'Other': 'other' } as any)[parts[0]];
    return w ? { where: w, location: parts[1] || '', notes: parts.slice(2).join(' · ') } : { where: '', location: '', notes: n || '' };
  };
  const [day, setDay] = useState(today);
  const [odo, setOdo] = useState('');
  const [odoHint, setOdoHint] = useState('');
  const [where, setWhere] = useState<string>('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  useEffect(() => {
    if (mode === 'edit' && oil?.last_done_at) {
      const p = parseNote(oil.last_done_note);
      setDay(lastDay); setOdo(oil.last_done_odometer != null ? String(oil.last_done_odometer) : ''); setWhere(p.where); setLocation(p.location); setNotes(p.notes); setOdoHint('');
    } else { setDay(today); setOdo(''); setWhere(''); setLocation(''); setNotes(''); }
  }, [mode]);
  // Fill the mileage from Samsara / last reading for the chosen day.
  useEffect(() => {
    if (!day || (mode === 'edit' && day === lastDay)) return;
    let stop = false;
    import('../lib/api').then(({ get }) => get(`/api/equipment/${unit.id}/odometer-at?date=${day}`)).then((r: any) => {
      if (stop) return;
      if (r?.reading != null) { setOdo(String(r.reading)); setOdoHint(`Filled from ${r.source === 'samsara' ? 'Samsara' : 'the last reading'} on ${date(r.recorded_at)}. Change it if the invoice shows different.`); }
      else { setOdoHint('No mileage reading for that day — type it from the invoice or dash.'); }
    }).catch(() => {});
    return () => { stop = true; };
  }, [day]);
  const save = async () => {
    setErr(null);
    const n = odo ? Number(odo.replace(/[,\s]/g, '')) : null;
    if (!day) { setErr(new Error('Pick the date.')); return; }
    if (n === null || !Number.isInteger(n)) { setErr(new Error('Enter the mileage.')); return; }
    if (!where) { setErr(new Error('Choose where it was done.')); return; }
    setBusy(true);
    try { onSaved(await post(`/api/equipment/${unit.id}/oil-change`, { done_on: day, odometer: n, where, location: location.trim() || null, notes: notes.trim() || null, edit: mode === 'edit' })); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${mode === 'edit' ? 'Edit last oil change' : 'Record oil change'} — Unit ${unit.unit_number}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save & send to Telegram'}</Button></>}>
      <div className="space-y-4">
        {oil?.last_done_at && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span>Last: <b>{num(oil.last_done_odometer)} mi</b> on <b>{date(oil.last_done_at)}</b>{oil.last_done_note ? ` — ${oil.last_done_note}` : ''}</span>
            {mode === 'new' ? <button className="font-semibold text-blue-700" onClick={() => setMode('edit')}>✏️ Edit this one</button>
              : <button className="font-semibold text-blue-700" onClick={() => setMode('new')}>+ New oil change instead</button>}
          </div>
        )}
        <ErrorBox error={err} />
        <Field label="Date it was done" required><Input type="date" value={day} max={today} onChange={(ev) => setDay(ev.target.value)} /></Field>
        <Field label="Mileage when it was done" required hint={odoHint || undefined}>
          <Input inputMode="numeric" value={odo} onChange={(ev) => setOdo(ev.target.value.replace(/[^\d]/g, ''))} className="text-lg font-semibold" placeholder="e.g. 412350" />
        </Field>
        <Field label="Where was it done" required>
          <div className="flex flex-wrap gap-2">{OIL_WHERE.map((o) => (
            <button key={o.value} type="button" onClick={() => setWhere(o.value)}
              className={cx('rounded-lg border px-3 py-2 text-sm font-semibold', where === o.value ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700')}>{o.label}</button>
          ))}</div>
        </Field>
        <Field label="Shop name / location" hint="e.g. Love's Joliet IL, TA Gary IN, Speedco…"><Input value={location} onChange={(ev) => setLocation(ev.target.value)} /></Field>
        <Field label="Notes" hint="Filters changed, invoice #, anything else"><Textarea rows={2} value={notes} onChange={(ev) => setNotes(ev.target.value)} /></Field>
        <p className="text-xs text-slate-500">Saving resets the oil change countdown from this mileage and posts it to the Telegram group.</p>
      </div>
    </Modal>
  );
}

/** One check-in / check-out as a card: who, when, mileage, devices, and how many photos — tap to see them. */
function CheckCard({ r, onOpen, flat }: { r: any; onOpen: () => void; flat?: boolean }) {
  const out = r.type === 'out';
  return (
    <button type="button" onClick={onOpen} className={cx('w-full text-left transition', flat ? '' : 'rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-blue-400')}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className={cx('rounded-md px-2 py-0.5 text-xs font-bold text-white', out ? 'bg-blue-600' : 'bg-emerald-600')}>{out ? 'CHECK-OUT' : 'CHECK-IN'}</span>
          <div className="mt-1 font-semibold text-slate-900">{dateTime(r.occurred_at)}</div>
          <div className="text-sm text-slate-600">{r.driver_name}</div>
        </div>
        <div className="text-right">
          <div className={cx('text-lg font-bold', r.photo_count ? 'text-blue-700' : 'text-slate-400')}>📷 {r.photo_count || 0}</div>
          {r.damage_count ? <div className="text-xs font-semibold text-red-700">⚠️ {r.damage_count} damage</div> : <div className="text-xs text-emerald-700">No damage</div>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500">
        {r.odometer ? <span>🛣 {miles(r.odometer)}</span> : null}{r.fuel_pct != null && <span>⛽ {r.fuel_pct}%</span>}
        {r.prepass_serial && <span>PrePass <span className="font-mono">{r.prepass_serial}</span></span>}
        {r.samsara_gateway_serial && <span>Gateway <span className="font-mono">{r.samsara_gateway_serial}</span></span>}
      </div>
      {r.flagged_reasons?.length > 0 && <div className="mt-1"><Badge tone="yellow">{r.flagged_reasons.map((f: string) => label(f.replace(/_\d+$/, ''))).join(', ')}</Badge></div>}
      {r.notes && <div className="mt-1 truncate text-xs text-slate-500">📝 {r.notes}</div>}
      <div className="mt-2 text-sm font-semibold text-blue-700">{r.photo_count ? 'View photos →' : 'Open →'}</div>
    </button>
  );
}

function CheckPhotosModal({ ev, unit, onClose }: { ev: any; unit: string; onClose: () => void }) {
  const toast = useToast();
  const { data, loading, error } = useApi<any>(`/api/checkin/${ev.id}/photos`);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open wide onClose={onClose} title={`Unit ${unit} · ${ev.type === 'out' ? 'Check-out' : 'Check-in'} · ${dateTime(ev.occurred_at)}`}
      footer={<><Button variant="secondary" loading={busy} onClick={async () => { setBusy(true); try { const r = await post(`/api/checkin/${ev.id}/telegram`); toast(r.sent ? 'Sent to Telegram' : 'Telegram is not connected'); } catch (x) { toast((x as Error).message); } finally { setBusy(false); } }}>Send to Telegram again</Button><Button onClick={onClose}>Close</Button></>}>
      <Loadable loading={loading && !data} error={error}>{() => (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm text-slate-600">{ev.driver_name} · {ev.odometer ? `${num(ev.odometer)} mi` : 'no odometer'}{ev.prepass_serial ? ` · PrePass ${ev.prepass_serial}` : ''}{ev.samsara_gateway_serial ? ` · Gateway ${ev.samsara_gateway_serial}` : ''}{ev.telegram_sent_at ? ` · sent to Telegram ${dateTime(ev.telegram_sent_at)}` : ''}</div>
            <button type="button" className="text-sm font-semibold text-blue-700" onClick={async () => { try { const r = await get<any>(`/api/checkin/${ev.id}/photo-link`); window.open(r.url, '_blank'); } catch (x) { toast((x as Error).message); } }}>🔗 Open full photo page</button>
          </div>
          {data.damage.length ? <div className="space-y-2">{data.damage.map((d: any) => <div key={d.id} className="rounded-lg border border-red-200 bg-red-50 p-3"><div className="mb-2 text-sm font-semibold text-red-900">⚠️ {d.description} <StatusBadge value={d.severity} /></div><PhotoGrid files={d.files} red /></div>)}</div>
            : <div className="rounded-lg bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">✅ No damage reported</div>}
          <div><div className="mb-2 text-sm font-semibold text-slate-900">Truck photos ({data.files.length})</div><PhotoGrid files={data.files} /></div>
        </div>
      )}</Loadable>
    </Modal>
  );
}

/** The truck's company, with a "Move" button: pick another of our companies (saved in the unit's history). */
function CompanyMove({ unit, onChanged }: { unit: any; onChanged: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<any>(null);
  const move = async (to: string) => {
    if (to === unit.company) { setOpen(false); return; }
    setBusy(to); setErr(null);
    try { await patch(`/api/equipment/${unit.id}`, { company: to }); setOpen(false); toast(`Unit ${unit.unit_number} moved to ${companyShort(to)}`); onChanged(); }
    catch (e) { setErr(e); } finally { setBusy(''); }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {unit.company ? <CompanyTag company={unit.company} className="text-sm!" /> : <span className="text-slate-400">Not set</span>}
      {can('equipment.edit') && <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-blue-700">{unit.company ? 'Move to another company' : 'Set company'}</button>}
      <Modal open={open} onClose={() => setOpen(false)} title={`Unit ${unit.unit_number} — which company?`}>
        <div className="space-y-2">
          {COMPANIES.map((c) => {
            const cur = c.value === unit.company;
            return (
              <button key={c.value} type="button" disabled={!!busy} onClick={() => move(c.value)}
                className={cx('flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition disabled:opacity-60', cur ? 'border-slate-900 bg-slate-50' : 'border-slate-200 hover:border-blue-400 hover:bg-blue-50')}>
                <span className={cx('h-3 w-3 rounded-full', c.dot)} />
                <span className="flex-1"><b className="block">{c.value}</b>{cur && <span className="text-xs text-slate-500">Current company</span>}</span>
                {busy === c.value ? <span className="text-sm text-slate-500">Saving…</span> : !cur && <span className="text-sm font-semibold text-blue-700">Move here</span>}
              </button>
            );
          })}
          <p className="pt-1 text-xs text-slate-500">The move is saved with your name and the date in the unit's history. Reports (performance, fuel) show the truck under its current company.</p>
          {err && <ErrorBox error={err} />}
        </div>
      </Modal>
    </span>
  );
}

/** Two records for one person (a typo in the name, or the docs bot made a new one from his license): join them into this one. */
function MergeDriverModal({ driver, onClose, onDone }: { driver: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [qs, setQs] = useState('');
  const [pickd, setPick] = useState<any>(null);
  const [name, setName] = useState(driver.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const list = useApi<any>('/api/drivers');
  const all: any[] = (list.data?.rows || list.data || []).filter((x: any) => x.id !== driver.id);
  const words = qs.trim().toUpperCase().split(/\s+/).filter(Boolean);
  const shown = (words.length ? all.filter((x) => words.every((w) => String(x.name).toUpperCase().includes(w))) : all).slice(0, 8);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await post(`/api/drivers/${driver.id}/merge`, { from_id: pickd.id, name }); toast(`Joined: ${r.merged} is now part of ${name}`); onDone(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${driver.name} — same person as…`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!pickd || busy} onClick={save}>{busy ? 'Joining…' : 'Join them'}</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Pick the other record of the same driver. Its documents, check-ins, alerts and Telegram card move here, missing details (license, date of birth, phone) are filled in, and the other record is removed. It is kept in the history.</p>
        {!pickd ? <>
          <SearchBox value={qs} onChange={setQs} placeholder="Search driver name…" />
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {shown.map((x) => <button key={x.id} type="button" onClick={() => setPick(x)} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50"><b>{x.name}</b><span className="text-xs text-slate-500">{x.cdl_number || x.phone || ''}</span></button>)}
            {!shown.length && <div className="px-3 py-3 text-sm text-slate-500">No driver found.</div>}
          </div>
        </> : <>
          <div className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-sm"><span>Joining <b>{pickd.name}</b> into <b>{driver.name}</b></span><button type="button" className="text-xs font-semibold text-blue-700" onClick={() => setPick(null)}>Change</button></div>
          <Field label="Name to keep" hint="Use the spelling on his license.">
            <Select value={name} onChange={(e: any) => setName(e.target.value)}><option value={driver.name}>{driver.name}</option><option value={pickd.name}>{pickd.name}</option></Select>
          </Field>
        </>}
        {err && <ErrorBox error={err} />}
      </div>
    </Modal>
  );
}
