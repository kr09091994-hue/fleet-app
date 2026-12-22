import React, { useState } from 'react';
import { useApi } from '../lib/hooks';
import { date } from '../lib/format';
import { LuPlus, LuX } from 'react-icons/lu';
import { del, post } from '../lib/api';
import { navigate } from '../lib/router';
import { Badge, Card, Chips, Loadable, Modal, SearchBox, Table, useToast } from './ui';

export type PrePassFilter = 'all' | 'in_use' | 'available';

/** PrePass / transponder list: blue = on a truck (in use), plain = available. */
export function PrePassOverview({ data, filter, onFilter, onClose, canEdit, onChanged }: {
  data: { devices: any[]; unlisted: any[] }; filter: PrePassFilter; onFilter: (f: PrePassFilter) => void; onClose: () => void; canEdit?: boolean; onChanged: () => void;
}) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [newNums, setNewNums] = useState('');
  const [hist, setHist] = useState<string | null>(null);
  const devices = data.devices;
  const inUse = devices.filter((d) => d.unit_number).length;
  const s = search.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const shown = devices
    .filter((d) => filter === 'all' || (filter === 'in_use' ? !!d.unit_number : !d.unit_number))
    .filter((d) => !s || [d.serial, d.unit_number, d.driver_name].some((v) => v && String(v).toLowerCase().replace(/[^a-z0-9]/g, '').includes(s)));

  const add = async () => {
    try {
      const r = await post('/api/prepass', { serials: newNums });
      toast(`${r.added} number${r.added === 1 ? '' : 's'} added${r.skipped ? ` · ${r.skipped} already on the list` : ''}`);
      setNewNums(''); setAdding(false); onChanged();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const remove = async (d: any) => {
    if (!confirm(`Remove PrePass ${d.serial} from the list?`)) return;
    try { await del(`/api/prepass/${d.id}`); onChanged(); } catch (e: any) { toast(e.message, 'error'); }
  };

  return (
    <Card title={<span>PrePass <span className="font-normal text-slate-500">· {inUse} in use · {devices.length - inUse} available · {devices.length} total</span></span>} pad={false}
      actions={<div className="flex items-center gap-3">
        {canEdit && <button type="button" onClick={() => setAdding((v) => !v)} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700"><LuPlus /> Add numbers</button>}
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><LuX /> Close</button>
      </div>}>
      <div id="prepass-overview" className="space-y-3 border-b border-slate-100 px-4 py-3">
        <Chips value={filter} onChange={onFilter} options={[
          { value: 'all', label: 'All', count: devices.length },
          { value: 'in_use', label: 'In use (blue)', count: inUse },
          { value: 'available', label: 'Available', count: devices.length - inUse },
        ]} />
        <div className="max-w-md"><SearchBox value={search} onChange={setSearch} placeholder="Search PrePass #, truck, driver…" /></div>
        {adding && <div className="flex flex-wrap items-center gap-2">
          <input value={newNums} onChange={(e) => setNewNums(e.target.value)} placeholder="One or more numbers, separated by spaces or commas"
            className="h-10 min-w-[260px] flex-1 rounded-lg border border-slate-300 px-3 text-sm" />
          <button type="button" onClick={add} className="h-10 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">Add</button>
        </div>}
        <div className="flex flex-wrap gap-3 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded bg-blue-600" /> In use — on a truck (tap to open the truck)</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded border border-slate-300 bg-white" /> Available</span>
          <span>· Tap any number to see its full history (trucks and drivers, from – to)</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
        {shown.map((d) => d.unit_number ? (
          <button key={d.id} type="button" onClick={() => setHist(d.serial)}
            className="rounded-lg border border-blue-700 bg-blue-600 px-3 py-2 text-left text-white shadow-sm hover:bg-blue-700">
            <div className="font-mono text-sm font-semibold">{d.serial}</div>
            <div className="truncate text-xs text-blue-100">Truck {d.unit_number}{d.unit_status && d.unit_status !== 'active' ? ` (${d.unit_status})` : ''}</div>
            <div className="truncate text-xs text-blue-100">{d.driver_name || 'No driver'}</div>
          </button>
        ) : (
          <div key={d.id} className="group relative cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-2 hover:border-blue-400" onClick={() => setHist(d.serial)}>
            <div className="font-mono text-sm font-semibold text-slate-800">{d.serial}</div>
            <div className="text-xs text-emerald-700">Available</div>
            {canEdit && <button type="button" title="Remove from list" onClick={(ev) => { ev.stopPropagation(); remove(d); }} className="absolute right-1 top-1 hidden rounded p-0.5 text-slate-400 hover:text-red-600 group-hover:block"><LuX className="h-3.5 w-3.5" /></button>}
          </div>
        ))}
        {!shown.length && <div className="col-span-full py-6 text-center text-sm text-slate-500">No PrePass numbers match.</div>}
      </div>
      {data.unlisted.length > 0 && (
        <div className="border-t border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>On a truck but not on your PrePass list ({data.unlisted.length}):</b>{' '}
          {data.unlisted.map((u: any, i: number) => (
            <span key={u.equipment_id}>{i > 0 && ', '}<button type="button" onClick={() => navigate(`/equipment/${u.equipment_id}`)} className="font-semibold underline">Truck {u.unit_number}</button> <span className="font-mono">{u.serial}</span></span>
          ))}
          <div className="mt-1 text-xs text-amber-800">Check the number on the truck, or add it to the list with "Add numbers".</div>
        </div>
      )}
      {hist && <PrePassHistoryModal serial={hist} onClose={() => setHist(null)} />}
    </Card>
  );
}

const fmtRange = (a: string, b: string | null) => `${date(a)} → ${b ? date(b) : 'now'}`;

/** Everything about one PrePass: where it is now, every truck it was on, every driver who used it — kept after a driver leaves. */
export function PrePassHistoryModal({ serial, onClose }: { serial: string; onClose: () => void }) {
  const { data, loading, error } = useApi<any>(`/api/prepass/${encodeURIComponent(serial)}/history`);
  return (
    <Modal open wide onClose={onClose} title={<span>PrePass <span className="font-mono">{serial}</span> — history</span>}>
      <Loadable loading={loading} error={error}>{() => (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs uppercase text-slate-500">Now on</div>
              {data.current.length ? data.current.map((c: any) => <button key={c.equipment_id} onClick={() => { onClose(); navigate(`/equipment/${c.equipment_id}`); }} className="block text-left text-lg font-bold text-blue-700">Truck {c.unit_number}<span className="block text-xs font-normal text-slate-600">{c.driver_name || 'No driver checked out'}</span></button>)
                : <div className="text-lg font-bold text-emerald-700">Available</div>}</div>
            <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs uppercase text-slate-500">Drivers who used it</div><div className="text-2xl font-bold">{new Set(data.drivers.map((d: any) => d.driver_id)).size}</div></div>
            <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs uppercase text-slate-500">Trucks it was on</div><div className="text-2xl font-bold">{new Set(data.units.map((u: any) => u.equipment_id)).size}</div></div>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">🚚 Trucks — from / to</h3>
            <Table rows={data.units} empty="No truck history yet." cols={[
              { key: 'unit_number', header: 'Truck', mobile: 'title', render: (u: any) => <button className="font-semibold text-blue-700" onClick={() => { onClose(); navigate(`/equipment/${u.equipment_id}`); }}>{u.unit_number}</button> },
              { key: 'from_at', header: 'From → to', render: (u: any) => <span className="whitespace-nowrap">{fmtRange(u.from_at, u.to_at)}</span> },
              { key: 'to_at', header: '', render: (u: any) => u.to_at ? <Badge tone="gray">Removed</Badge> : <Badge tone="blue">On it now</Badge> },
              { key: 'note', header: 'Note', render: (u: any) => <span className="text-xs text-slate-500">{u.note || ''}</span> },
            ]} />
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">👤 Drivers — from / to (from check-ins & check-outs)</h3>
            <Table rows={data.drivers} empty="No check-ins or check-outs with this PrePass yet." cols={[
              { key: 'driver_name', header: 'Driver', mobile: 'title', render: (d: any) => <div><b>{d.driver_name}</b>{d.driver_status && d.driver_status !== 'active' && <Badge tone="gray" className="ml-2">{d.driver_status}</Badge>}{d.phone && <div className="text-xs text-slate-500">{d.phone}</div>}</div> },
              { key: 'unit_number', header: 'Truck', render: (d: any) => d.unit_number },
              { key: 'first_at', header: 'From → to', render: (d: any) => <span className="whitespace-nowrap">{date(d.first_at)} → {date(d.last_at)}</span> },
              { key: 'checks', header: 'Check-outs / ins', render: (d: any) => `${d.check_outs} out · ${d.check_ins} in` },
            ]} />
          </div>
          <p className="text-xs text-slate-500">This record is kept for good — also after a driver leaves the company or a truck is sold. Every check-in / check-out saves which PrePass and Samsara gateway were on the truck at that moment.</p>
        </div>
      )}</Loadable>
    </Modal>
  );
}
