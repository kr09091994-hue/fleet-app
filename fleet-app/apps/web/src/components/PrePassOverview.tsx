import React, { useState } from 'react';
import { LuPlus, LuX } from 'react-icons/lu';
import { del, post } from '../lib/api';
import { navigate } from '../lib/router';
import { Card, Chips, SearchBox, useToast } from './ui';

export type PrePassFilter = 'all' | 'in_use' | 'available';

/** PrePass / transponder list: blue = on a truck (in use), plain = available. */
export function PrePassOverview({ data, filter, onFilter, onClose, canEdit, onChanged }: {
  data: { devices: any[]; unlisted: any[] }; filter: PrePassFilter; onFilter: (f: PrePassFilter) => void; onClose: () => void; canEdit?: boolean; onChanged: () => void;
}) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [newNums, setNewNums] = useState('');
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
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
        {shown.map((d) => d.unit_number ? (
          <button key={d.id} type="button" onClick={() => navigate(`/equipment/${d.equipment_id}`)}
            className="rounded-lg border border-blue-700 bg-blue-600 px-3 py-2 text-left text-white shadow-sm hover:bg-blue-700">
            <div className="font-mono text-sm font-semibold">{d.serial}</div>
            <div className="truncate text-xs text-blue-100">Truck {d.unit_number}{d.unit_status && d.unit_status !== 'active' ? ` (${d.unit_status})` : ''}</div>
            <div className="truncate text-xs text-blue-100">{d.driver_name || 'No driver'}</div>
          </button>
        ) : (
          <div key={d.id} className="group relative rounded-lg border border-slate-200 bg-white px-3 py-2">
            <div className="font-mono text-sm font-semibold text-slate-800">{d.serial}</div>
            <div className="text-xs text-emerald-700">Available</div>
            {canEdit && <button type="button" title="Remove from list" onClick={() => remove(d)} className="absolute right-1 top-1 hidden rounded p-0.5 text-slate-400 hover:text-red-600 group-hover:block"><LuX className="h-3.5 w-3.5" /></button>}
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
    </Card>
  );
}
