import React, { useEffect, useMemo, useState } from 'react';
import { post } from '../lib/api';
import { ago, dateTime } from '../lib/format';
import { useApi } from '../lib/hooks';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Segmented, Select, Textarea, cx } from './ui';

/** Now, as a value for <input type="datetime-local">. */
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const toIso = (v: string) => (v ? new Date(v).toISOString() : null);

/** Where a trailer is right now, in plain words. */
export function trailerWhere(t: any): { attached: boolean; truck?: string; driver?: string; since?: string; place?: string } {
  const truck = t.attached_truck_unit || t.hooked_to_unit;
  if (truck) return { attached: true, truck, driver: t.attached_driver || t.current_driver, since: t.attached_at || t.out_at };
  return { attached: false, since: t.dropped_at, place: t.drop_location || undefined };
}

export function AttachTrailerModal({ trailer, trucks, onClose, onDone }: { trailer: any | null; trucks: any[]; onClose: () => void; onDone: () => void }) {
  const [truckId, setTruckId] = useState('');
  const [filter, setFilter] = useState('');
  const [at, setAt] = useState(nowLocal());
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (trailer) { setTruckId(''); setFilter(''); setAt(nowLocal()); setLocation(''); setNote(''); setErr(null); } }, [trailer?.id]);
  const list = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return trucks
      .filter((t) => !f || [t.unit_number, t.driver_name].some((v) => v && String(v).toLowerCase().includes(f)))
      .sort((a, b) => String(a.unit_number).localeCompare(String(b.unit_number), undefined, { numeric: true }));
  }, [trucks, filter]);
  if (!trailer) return null;
  const cur = trailerWhere(trailer);
  const picked = trucks.find((t) => t.id === truckId);
  const save = async () => {
    if (!truckId) { setErr({ message: 'Pick the truck.' }); return; }
    setBusy(true); setErr(null);
    try { await post(`/api/trailers/${trailer.id}/attach`, { truck_id: truckId, at: toIso(at), location: location.trim() || null, note: note.trim() || null }); onClose(); onDone(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Attach trailer ${trailer.unit_number}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Attach</Button></>}>
      <div className="space-y-3">
        {cur.attached && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Right now it is on <b>truck {cur.truck}</b>. It will be taken off that truck and moved.</p>}
        <Field label="Truck" required hint={`${trucks.length} active trucks`}>
          <Input value={filter} onChange={(e: any) => setFilter(e.target.value)} placeholder="Type unit # or driver name to narrow the list" className="mb-2" />
          <Select size={8} value={truckId} onChange={(e: any) => setTruckId(e.target.value)} className="h-auto! py-1">
            {list.map((t) => <option key={t.id} value={t.id}>
              {`Truck ${t.unit_number} — ${t.driver_name || (t.board_status === 'in_yard' ? 'in yard' : t.board_status === 'parked' ? 'parked' : t.board_status === 'out' ? 'out' : 'in shop')}${t.trailer_number ? `  (pulling ${t.trailer_number})` : ''}`}
            </option>)}
          </Select>
        </Field>
        {picked?.trailer_number && picked.trailer_number !== trailer.unit_number && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Truck {picked.unit_number} is pulling <b>{picked.trailer_number}</b> — that trailer will be marked unattached.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="When was it picked up" required><Input type="datetime-local" value={at} max={nowLocal()} onChange={(e: any) => setAt(e.target.value)} /></Field>
          <Field label="Where was it picked up" hint="Leave empty to use the truck's Samsara location"><Input value={location} onChange={(e: any) => setLocation(e.target.value)} placeholder="e.g. Our yard, customer name / city" /></Field>
        </div>
        <Field label="Note"><Textarea rows={2} value={note} onChange={(e: any) => setNote(e.target.value)} placeholder="e.g. load # 12345 for Walmart" /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

export function UnattachTrailerModal({ trailer, onClose, onDone }: { trailer: any | null; onClose: () => void; onDone: () => void }) {
  const [where, setWhere] = useState<'yard' | 'other'>('yard');
  const [spot, setSpot] = useState('');
  const [load, setLoad] = useState<'empty' | 'loaded'>('empty');
  const [location, setLocation] = useState('');
  const [at, setAt] = useState(nowLocal());
  const [note, setNote] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (trailer) { setWhere('yard'); setSpot(''); setLoad(trailer.load_status === 'loaded' ? 'loaded' : 'empty'); setLocation(''); setAt(nowLocal()); setNote(''); setErr(null); } }, [trailer?.id]);
  if (!trailer) return null;
  const cur = trailerWhere(trailer);
  const save = async () => {
    if (where === 'other' && location.trim().length < 2) { setErr({ message: 'Write where the trailer was dropped.' }); return; }
    setBusy(true); setErr(null);
    try {
      await post(`/api/trailers/${trailer.id}/unattach`, { where, yard_spot: where === 'yard' ? spot.trim() || null : null, load_status: load, location: where === 'other' ? location.trim() : null, at: toIso(at), note: note.trim() || null });
      onClose(); onDone();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Unattach trailer ${trailer.unit_number}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Unattach</Button></>}>
      <div className="space-y-3">
        {cur.attached && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Coming off <b>truck {cur.truck}</b>{cur.driver ? ` (${cur.driver})` : ''}{cur.since ? `, attached since ${dateTime(cur.since)}` : ''}.</p>}
        <Field label="Where was it dropped">
          <Segmented value={where} onChange={setWhere} options={[{ value: 'yard', label: 'In our yard' }, { value: 'other', label: 'Somewhere else' }]} />
        </Field>
        {where === 'yard'
          ? <Field label="Yard spot #"><Input value={spot} onChange={(e: any) => setSpot(e.target.value)} placeholder="e.g. 127" /></Field>
          : <Field label="Location" required><Input value={location} onChange={(e: any) => setLocation(e.target.value)} placeholder="e.g. Walmart DC, Joliet IL — door 14" /></Field>}
        <Field label="Loaded or empty">
          <Segmented value={load} onChange={setLoad} options={[{ value: 'empty', label: 'Empty', tone: 'green' }, { value: 'loaded', label: 'Loaded', tone: 'yellow' }]} />
        </Field>
        <Field label="When was it dropped" required><Input type="datetime-local" value={at} max={nowLocal()} onChange={(e: any) => setAt(e.target.value)} /></Field>
        <Field label="Note"><Textarea rows={2} value={note} onChange={(e: any) => setNote(e.target.value)} placeholder="e.g. dropped for live unload" /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

const SOURCE: Record<string, string> = { manual: 'Office', checkout: 'Check-out', checkin: 'Check-in', status: 'Status change' };

/** Dated list of every pick-up and drop for a trailer (or every trailer a truck pulled). */
export function TrailerMovesCard({ equipmentId, isTrailer, actions, refreshKey }: { equipmentId: string; isTrailer: boolean; actions?: React.ReactNode; refreshKey?: any }) {
  const { data, reload } = useApi<any[]>(`/api/equipment/${equipmentId}/trailer-moves`);
  useEffect(() => { reload(); }, [refreshKey]);
  const rows = data ?? [];
  return (
    <Card title={isTrailer ? 'Attach / unattach history' : 'Trailers pulled'} actions={actions} pad={false}>
      {!rows.length ? <p className="px-4 py-6 text-sm text-slate-500">{isTrailer ? 'No pick-ups or drops recorded yet.' : 'No trailers recorded on this truck yet.'}</p> : (
        <ul className="divide-y divide-slate-100">
          {rows.map((m) => (
            <li key={m.id} className="flex gap-3 px-4 py-3 text-sm">
              <div className={cx('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', m.action === 'attached' ? 'bg-blue-600' : 'bg-emerald-600')} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={m.action === 'attached' ? 'blue' : 'green'}>{m.action === 'attached' ? 'Picked up' : 'Dropped'}</Badge>
                  <span className="font-semibold">{isTrailer ? (m.truck_unit ? `Truck ${m.truck_unit}` : 'No truck') : `Trailer ${m.trailer_unit}`}</span>
                  {m.driver_name && <span className="text-slate-600">· {m.driver_name}</span>}
                  {m.load_status && m.action === 'unattached' && <Badge tone={m.load_status === 'loaded' ? 'orange' : 'gray'}>{m.load_status === 'loaded' ? 'Loaded' : 'Empty'}</Badge>}
                </div>
                <div className="mt-0.5 text-slate-700">{dateTime(m.at)} <span className="text-xs text-slate-500">({ago(m.at)})</span></div>
                {m.location && <div className="text-slate-600">📍 {m.location}</div>}
                {m.note && <div className="text-xs text-slate-500">{m.note}</div>}
                <div className="text-xs text-slate-400">{SOURCE[m.source] || m.source}{m.by_name ? ` · by ${m.by_name}` : ''}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
