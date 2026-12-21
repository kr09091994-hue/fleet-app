// Shop tracking: which trucks are at a shop, where, what's happening, and when they should be ready.
import React, { useEffect, useState } from 'react';
import { LuMapPin, LuPhone, LuWrench } from 'react-icons/lu';
import { patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, date, dateTime, label, money, toCents, fromCents, today } from '../lib/format';
import { useApi } from '../lib/hooks';
import { navigate } from '../lib/router';
import { Badge, Button, Card, Chips, ErrorBox, Field, Input, Loadable, Modal, PageHeader, Select, StatusBadge, Table, Textarea, useToast } from '../components/ui';

export const SHOP_TYPES = ['own_shop', 'outside_shop', 'dealer', 'mobile', 'roadside', 'body_shop', 'tire_shop', 'other'];
export const SHOP_STATUSES = ['waiting_diagnosis', 'diagnosing', 'waiting_approval', 'waiting_parts', 'in_repair', 'ready_for_pickup'];
const TYPE_TEXT: Record<string, string> = { own_shop: 'Our shop', outside_shop: 'Outside shop', dealer: 'Dealer', mobile: 'Mobile mechanic', roadside: 'Roadside / tow', body_shop: 'Body shop', tire_shop: 'Tire shop', other: 'Other' };
const STATUS_TEXT: Record<string, string> = { waiting_diagnosis: 'Waiting for diagnosis', diagnosing: 'Diagnosing', waiting_approval: 'Waiting for our approval', waiting_parts: 'Waiting for parts', in_repair: 'In repair', ready_for_pickup: 'Ready for pickup' };
const STATUS_TONE: Record<string, string> = { waiting_diagnosis: 'gray', diagnosing: 'yellow', waiting_approval: 'orange', waiting_parts: 'purple', in_repair: 'blue', ready_for_pickup: 'green' };
export const shopTypeText = (t?: string | null) => (t ? TYPE_TEXT[t] ?? label(t) : '—');
export const ShopStatusBadge = ({ s }: { s?: string | null }) => (s ? <Badge tone={STATUS_TONE[s] ?? 'gray'}>{STATUS_TEXT[s] ?? label(s)}</Badge> : null);
const daysText = (d: number) => (d < 1 ? 'today' : `${Math.floor(d)} day${Math.floor(d) === 1 ? '' : 's'}`);

/** Shop details form, used when sending a truck to the shop and when editing a visit. */
export function ShopFieldsForm({ f, setF }: { f: any; setF: (f: any) => void }) {
  const { data: vendors } = useApi<any[]>('/api/vendors');
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Type of shop">
        <Select value={f.shop_type || ''} onChange={set('shop_type')}><option value="">Select…</option>{SHOP_TYPES.map((t) => <option key={t} value={t}>{TYPE_TEXT[t]}</option>)}</Select>
      </Field>
      <Field label="Shop status">
        <Select value={f.shop_status || 'waiting_diagnosis'} onChange={set('shop_status')}>{SHOP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_TEXT[s]}</option>)}</Select>
      </Field>
      <Field label="Shop (saved vendors)" className="sm:col-span-2">
        <Select value={f.vendor_id || ''} onChange={(e) => setF({ ...f, vendor_id: e.target.value || null })}>
          <option value="">{f.shop_type === 'own_shop' ? 'Our own shop' : 'Not in the list — type it below'}</option>
          {(vendors || []).map((v) => <option key={v.id} value={v.id}>{v.name}{v.address ? ` — ${v.address}` : ''}</option>)}
        </Select>
      </Field>
      {!f.vendor_id && <>
        <Field label="Shop name"><Input value={f.shop_name || ''} onChange={set('shop_name')} placeholder="e.g. Rush Truck Center Dallas" /></Field>
        <Field label="Shop phone"><Input type="tel" value={f.shop_phone || ''} onChange={set('shop_phone')} /></Field>
        <Field label="Address / city" className="sm:col-span-2"><Input value={f.shop_address || ''} onChange={set('shop_address')} placeholder="Street, city, state" /></Field>
        {f.shop_name && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={!!f.save_vendor} onChange={(e) => setF({ ...f, save_vendor: e.target.checked })} /> Save this shop to the vendor list for next time</label>}
      </>}
      <Field label="Contact person"><Input value={f.shop_contact || ''} onChange={set('shop_contact')} placeholder="Service writer name" /></Field>
      <Field label="Expected ready date"><Input type="date" min={today()} value={f.expected_ready || ''} onChange={set('expected_ready')} /></Field>
      <Field label="Estimate ($)" hint="Optional"><Input inputMode="decimal" value={f.estimate || ''} onChange={set('estimate')} placeholder="0.00" /></Field>
    </div>
  );
}

export const shopBody = (f: any) => ({
  shop_type: f.shop_type || null, shop_status: f.shop_status || 'waiting_diagnosis', vendor_id: f.vendor_id || null,
  shop_name: f.vendor_id ? null : f.shop_name || null, shop_phone: f.vendor_id ? null : f.shop_phone || null, shop_address: f.vendor_id ? null : f.shop_address || null,
  shop_contact: f.shop_contact || null, expected_ready: f.expected_ready || null, estimate_cents: f.estimate ? toCents(f.estimate) : null, save_vendor: !!f.save_vendor,
});

/** Send a unit to the shop (In shop / OOS) with where it is. */
export function SendToShopModal({ open, unit, status, onClose, onDone }: { open: boolean; unit: any; status: 'in_shop' | 'oos'; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({});
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ shop_status: 'waiting_diagnosis' }); setReason(''); setErr(null); } }, [open]);
  if (!open) return null;
  return (
    <Modal open onClose={onClose} wide title={`${status === 'oos' ? 'Out of service' : 'Send to shop'}: unit ${unit.unit_number}`} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant={status === 'oos' ? 'danger' : 'primary'} loading={busy} onClick={async () => {
        setErr(null);
        if (reason.trim().length < 3) { setErr(new Error('Write what is wrong (the reason).')); return; }
        setBusy(true);
        try { await post(`/api/equipment/${unit.id}/status`, { status, reason, shop: shopBody(f) }); onDone(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
      }}>{status === 'oos' ? 'Mark out of service' : 'Send to shop'}</Button></>}>
      <div className="space-y-4">
        <Field label="What's wrong / reason" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Check engine light, DEF warning, PM service" /></Field>
        <ShopFieldsForm f={f} setF={setF} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** The "In shop" panel on a unit page: where it is, status, ready date, updates, back in service. */
export function ShopVisitPanel({ visitId, unit, onChanged }: { visitId: string; unit: any; onChanged: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data: v, reload } = useApi<any>(`/api/shop-visits/${visitId}`);
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const [back, setBack] = useState(false);
  const [err, setErr] = useState<any>(null);
  if (!v) return null;
  const editable = can('equipment.edit') && !v.ended_at;
  const quick = async (body: any, msg: string) => {
    setErr(null);
    try { await post(`/api/shop-visits/${v.id}/updates`, body); setNote(''); reload(); onChanged(); toast(msg); } catch (e) { setErr(e); }
  };
  return (
    <Card className="lg:col-span-2" title={<span className="flex items-center gap-2"><LuWrench /> {v.status === 'oos' ? 'Out of service' : 'In shop'} · {daysText(Number(v.days_down))}</span>}
      actions={editable && <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => setEdit({ ...v, vendor_id: v.vendor_id, estimate: fromCents(v.estimate_cents), expected_ready: v.expected_ready ? String(v.expected_ready).slice(0, 10) : '' })}>Edit shop info</Button>
        {can('invoices.enter') && <Button size="sm" variant="secondary" onClick={() => navigate(`/invoices/new?unit=${unit.id}&type=${v.shop_type === 'roadside' || v.shop_type === 'mobile' ? 'road_service' : 'shop'}${v.vendor_id ? `&vendor=${v.vendor_id}` : ''}`)}>+ Add invoice</Button>}
        <Button size="sm" variant="success" onClick={() => setBack(true)}>Back in service</Button></div>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 text-sm">
          <div className="text-lg font-semibold text-slate-900">{v.where_name || (v.shop_type === 'own_shop' ? 'Our shop' : 'Shop not entered yet')}</div>
          <div className="text-slate-600">{shopTypeText(v.shop_type)}{v.shop_contact ? ` · Contact: ${v.shop_contact}` : ''}</div>
          {v.where_address && <a className="flex items-center gap-1 text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${encodeURIComponent(v.where_address)}`}><LuMapPin /> {v.where_address}</a>}
          {v.where_phone && <a className="flex items-center gap-1 text-blue-700 hover:underline" href={`tel:${v.where_phone}`}><LuPhone /> {v.where_phone}</a>}
          <div className="flex flex-wrap items-center gap-2 pt-1"><ShopStatusBadge s={v.shop_status} />
            {v.expected_ready ? <Badge tone={v.eta_passed ? 'red' : 'blue'}>{v.eta_passed ? 'Was due ' : 'Ready by '}{date(v.expected_ready)}</Badge> : <Badge>No ready date yet</Badge>}
            {v.estimate_cents != null && can('costs.view') && <Badge tone="gray">Estimate {money(v.estimate_cents)}</Badge>}</div>
          <div className="text-slate-600">Since {dateTime(v.started_at)} · Reason: {v.reason || '—'}</div>
          {editable && (
            <div className="flex flex-wrap gap-1 pt-2">
              {SHOP_STATUSES.filter((s) => s !== v.shop_status).map((s) => <button key={s} type="button" onClick={() => quick({ note: `Status changed`, shop_status: s }, 'Status updated')}
                className="rounded-full border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">{STATUS_TEXT[s]}</button>)}
            </div>
          )}
        </div>
        <div>
          {editable && (
            <div className="mb-3 flex gap-2">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an update, e.g. 'Called shop, parts arrive Thursday'" />
              <Button onClick={() => note.trim().length >= 2 && quick({ note }, 'Update added')}>Add</Button>
            </div>
          )}
          <ErrorBox error={err} />
          <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
            {v.updates.length ? v.updates.map((u: any) => (
              <li key={u.id} className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-slate-800">{u.note}</div><div className="text-xs text-slate-500">{u.by_name || 'System'} · {dateTime(u.created_at)}</div></li>
            )) : <li className="text-slate-500">No updates yet.</li>}
          </ul>
        </div>
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} wide title={`Shop info: unit ${unit.unit_number}`} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
        <Button onClick={async () => { setErr(null); try { await patch(`/api/shop-visits/${v.id}`, shopBody(edit)); setEdit(null); reload(); onChanged(); toast('Shop info saved'); } catch (e) { setErr(e); } }}>Save</Button></>}>
        {edit && <ShopFieldsForm f={edit} setF={setEdit} />}
        <ErrorBox error={err} />
      </Modal>
      <BackInServiceModal open={back} unit={unit} onClose={() => setBack(false)} onDone={() => { setBack(false); onChanged(); toast(`Unit ${unit.unit_number} is back in service`); }} />
    </Card>
  );
}

function BackInServiceModal({ open, unit, onClose, onDone }: { open: boolean; unit: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setReason(''); setErr(null); } }, [open]);
  if (!open) return null;
  return (
    <Modal open onClose={onClose} title={`Unit ${unit.unit_number} back in service`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="success" loading={busy} onClick={async () => {
        setErr(null); if (reason.trim().length < 3) { setErr(new Error('Write what was done.')); return; }
        setBusy(true); try { await post(`/api/equipment/${unit.id}/status`, { status: 'active', reason }); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); }
      }}>Back in service</Button></>}>
      <div className="space-y-3">
        <Field label="What was done" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Replaced DEF sensor, picked up by driver" /></Field>
        <p className="text-xs text-slate-500">Got the invoice? <button type="button" className="font-semibold text-blue-700" onClick={() => navigate(`/invoices/new?unit=${unit.id}&type=shop`)}>Add it now</button> so you can always see what was done on this truck.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** List of trucks in the shop (dashboard card and the /shop page). */
export function ShopList({ rows, compact }: { rows: any[]; compact?: boolean }) {
  return (
    <Table rows={rows} onRow={(r: any) => navigate(`/equipment/${r.equipment_id}`)} empty="No trucks in the shop right now."
      rowClass={(r: any) => (r.eta_passed ? 'border-l-4 border-l-red-500' : '')}
      cols={[
        { key: 'unit_number', header: 'Unit', mobile: 'title', render: (r: any) => <div><div className="font-semibold text-slate-900">{r.unit_number}</div><StatusBadge value={r.status} /></div> },
        { key: 'where', header: 'Where', render: (r: any) => <div className="max-w-[240px]"><div className="font-medium">{r.where_name || (r.shop_type === 'own_shop' ? 'Our shop' : <span className="text-amber-700">Not entered</span>)}</div>
          <div className="text-xs text-slate-500">{[shopTypeText(r.shop_type), r.where_address].filter((x) => x && x !== '—').join(' · ')}</div>
          {r.where_phone && <a onClick={(e) => e.stopPropagation()} href={`tel:${r.where_phone}`} className="text-xs text-blue-700">{r.where_phone}</a>}</div> },
        { key: 'shop_status', header: 'Status', render: (r: any) => <ShopStatusBadge s={r.shop_status} /> },
        { key: 'days', header: 'Down', render: (r: any) => <div><div>{daysText(Number(r.days_down))}</div><div className="text-xs text-slate-500">since {date(r.started_at)}</div></div> },
        { key: 'eta', header: 'Ready by', render: (r: any) => r.expected_ready ? <span className={r.eta_passed ? 'font-semibold text-red-700' : ''}>{date(r.expected_ready)}{r.eta_passed ? ' (late)' : ''}</span> : <span className="text-slate-400">Not set</span> },
        ...(compact ? [] : [{ key: 'reason', header: 'Reason', render: (r: any) => <span className="line-clamp-2 text-sm">{r.reason}</span> }]),
        ...(compact ? [] : [{ key: 'inv', header: '', render: (r: any) => <button type="button" className="whitespace-nowrap text-sm font-semibold text-blue-700" onClick={(ev) => { ev.stopPropagation(); navigate(`/invoices/new?unit=${r.equipment_id}&type=${r.shop_type === 'roadside' || r.shop_type === 'mobile' ? 'road_service' : 'shop'}`); }}>+ Invoice</button> }]),
        { key: 'last', header: 'Last update', render: (r: any) => r.last_update ? <div className="max-w-[220px]"><div className="line-clamp-2 text-sm">{r.last_update}</div><div className="text-xs text-slate-500">{ago(r.last_update_at)}{r.last_update_by ? ` · ${r.last_update_by}` : ''}</div></div> : <span className="text-slate-400">—</span> },
      ]} />
  );
}

export function ShopPage() {
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const { data, loading, error, reload } = useApi<any[]>(`/api/shop-visits?status=${tab}`, { poll: 60_000 });
  const late = (data || []).filter((r) => r.eta_passed).length;
  return (
    <>
      <PageHeader title="Shop tracking" subtitle="Which trucks are at a shop, where, and when they'll be ready. To send a truck: open it → Change status → In shop." />
      <Card pad={false} title={tab === 'open' ? `${data?.length ?? 0} in the shop${late ? ` · ${late} late` : ''}` : 'Shop history'}
        actions={<Chips value={tab} onChange={setTab} options={[{ value: 'open', label: 'In shop now' }, { value: 'all', label: 'History' }]} />}>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => <ShopList rows={data!} />}</Loadable>
      </Card>
    </>
  );
}
