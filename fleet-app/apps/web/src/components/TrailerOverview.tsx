import React, { useMemo, useState } from 'react';
import { LuPlus } from 'react-icons/lu';
import { ago, dateTime, label } from '../lib/format';
import { navigate } from '../lib/router';
import { Badge, Card, Chips, SearchBox, StatusBadge, Table } from './ui';
import { AttachTrailerModal, UnattachTrailerModal, trailerWhere } from './TrailerMoves';

export type TrailerFilter = 'all' | 'yard' | 'ready' | 'loaded' | 'in_use' | 'away' | 'shop';

/** shop = in shop / OOS · in_use = attached to a truck · away = dropped outside our yard · yard = in our yard. */
export const trailerState = (t: any): 'yard' | 'in_use' | 'away' | 'shop' =>
  t.status === 'in_shop' || t.status === 'oos' ? 'shop' : (t.attached_truck_id || t.hooked_to_unit || t.current_driver) ? 'in_use' : t.drop_location ? 'away' : 'yard';
/** In the yard and usable: not loaded. */
export const trailerReady = (t: any) => trailerState(t) === 'yard' && t.load_status !== 'loaded';
const matches = (t: any, f: TrailerFilter) => f === 'all' || (f === 'ready' ? trailerReady(t) : f === 'loaded' ? trailerState(t) === 'yard' && t.load_status === 'loaded' : trailerState(t) === f);

export function TrailerOverview({ trailers, filter, onFilter, canAdd, onAdd, trucks = [], onChanged }: { trailers: any[]; filter: TrailerFilter; onFilter: (f: TrailerFilter) => void; canAdd?: boolean; onAdd?: () => void; trucks?: any[]; onChanged?: () => void }) {
  const [search, setSearch] = useState('');
  const [attach, setAttach] = useState<any>(null);
  const [unattach, setUnattach] = useState<any>(null);
  const counts = useMemo(() => ({
    all: trailers.length,
    yard: trailers.filter((t) => trailerState(t) === 'yard').length,
    ready: trailers.filter(trailerReady).length,
    loaded: trailers.filter((t) => matches(t, 'loaded')).length,
    in_use: trailers.filter((t) => trailerState(t) === 'in_use').length,
    away: trailers.filter((t) => trailerState(t) === 'away').length,
    shop: trailers.filter((t) => trailerState(t) === 'shop').length,
  }), [trailers]);
  const s = search.trim().toLowerCase();
  const rows = trailers
    .filter((t) => matches(t, filter))
    .filter((t) => !s || [t.unit_number, t.hooked_to_unit, t.attached_truck_unit, t.current_driver, t.attached_driver, t.plate, t.yard_spot, t.drop_location].some((v) => v && String(v).toLowerCase().includes(s)))
    .sort((a, b) => (a.yard_spot && trailerState(a) === 'yard' ? 0 : 1) - (b.yard_spot && trailerState(b) === 'yard' ? 0 : 1)
      || String(a.yard_spot ?? '').localeCompare(String(b.yard_spot ?? ''), undefined, { numeric: true })
      || a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }));

  return (
    <Card title={<span>Trailers <span className="font-normal text-slate-500">· {counts.ready} ready in yard · {counts.loaded} loaded · {counts.in_use} attached · {counts.away} dropped outside</span></span>} pad={false}
      actions={canAdd && <button type="button" onClick={onAdd} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700"><LuPlus /> Add trailer</button>}>
      <div id="trailer-overview" className="space-y-3 border-b border-slate-100 px-4 py-3">
        <Chips value={filter} onChange={onFilter} options={[
          { value: 'all', label: 'All trailers', count: counts.all },
          { value: 'yard', label: 'All in yard', count: counts.yard },
          { value: 'ready', label: 'Ready to use (empty)', count: counts.ready },
          { value: 'loaded', label: 'Loaded (not usable)', count: counts.loaded },
          { value: 'in_use', label: 'Attached to a truck', count: counts.in_use },
          { value: 'away', label: 'Dropped outside yard', count: counts.away },
          { value: 'shop', label: 'In shop / OOS', count: counts.shop },
        ]} />
        <div className="max-w-md"><SearchBox value={search} onChange={setSearch} placeholder="Search trailer, spot, plate, truck, driver, location…" /></div>
      </div>
      <Table rows={rows} onRow={(r: any) => navigate(`/equipment/${r.id}`)}
        empty={trailers.length ? 'No trailers match this filter.' : 'No trailers yet. Add them here, or type a trailer number at check-out and it is added automatically.'}
        cols={[
          { key: 'unit_number', header: 'Trailer', mobile: 'title', render: (r: any) => <span className="font-semibold text-slate-900">{r.unit_number}</span> },
          { key: 'spot', header: 'Spot', render: (r: any) => r.yard_spot && trailerState(r) === 'yard' ? <span className="font-semibold">{r.yard_spot}</span> : <span className="text-slate-400">—</span> },
          { key: 'plate', header: 'Plate', render: (r: any) => r.plate ? <span className="font-mono text-xs">{r.plate}{r.plate_state && <span className="ml-1 text-slate-500">{r.plate_state}</span>}</span> : <span className="text-slate-400">—</span> },
          { key: 'state', header: 'Status', render: (r: any) => {
            const st = trailerState(r);
            return st === 'in_use' ? <Badge tone="blue">Attached</Badge> : st === 'shop' ? <StatusBadge value={r.status} /> : st === 'away' ? <Badge tone="purple">Dropped outside</Badge>
              : r.load_status === 'loaded' ? <Badge tone="orange">Loaded · not usable</Badge> : <Badge tone="green">{r.load_status === 'empty' ? 'Empty · ready' : 'Available'}</Badge>;
          } },
          { key: 'truck', header: 'Attached to', render: (r: any) => { const w = trailerWhere(r); return w.attached
            ? <div><div className="font-medium">Truck {w.truck}</div>{w.driver && <div className="text-xs text-slate-500">{w.driver}</div>}</div>
            : w.place ? <div className="max-w-[200px] text-xs text-violet-800">📍 {w.place}</div> : <span className="text-slate-400">In yard</span>; } },
          { key: 'note', header: 'Note', render: (r: any) => r.notes ? <span className="line-clamp-2 max-w-[220px] text-xs text-slate-600" title={r.notes}>{r.notes}</span> : <span className="text-slate-400">—</span> },
          { key: 'since', header: 'Attached / dropped', render: (r: any) => { const w = trailerWhere(r); return w.since
            ? <div className="whitespace-nowrap text-xs"><div className="font-medium text-slate-700">{w.attached ? 'Picked up' : 'Dropped'} {dateTime(w.since)}</div><div className="text-slate-500">{ago(w.since)}</div></div>
            : <span className="text-slate-400">—</span>; } },
          { key: 'def', header: 'Defects', render: (r: any) => r.open_defects ? <Badge tone={r.critical_defects ? 'red' : 'orange'}>{r.open_defects} open</Badge> : <span className="text-slate-400">None</span> },
          ...(canAdd ? [{ key: 'act', header: '', render: (r: any) => trailerWhere(r).attached
            ? <button type="button" onClick={(ev) => { ev.stopPropagation(); setUnattach(r); }} className="whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50">Unattach</button>
            : <button type="button" onClick={(ev) => { ev.stopPropagation(); setAttach(r); }} className="whitespace-nowrap rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">Attach</button> }] : []),
        ]} />
      <AttachTrailerModal trailer={attach} trucks={trucks} onClose={() => setAttach(null)} onDone={() => onChanged?.()} />
      <UnattachTrailerModal trailer={unattach} onClose={() => setUnattach(null)} onDone={() => onChanged?.()} />
    </Card>
  );
}
