import React, { useMemo, useState } from 'react';
import { LuPlus } from 'react-icons/lu';
import { ago, label } from '../lib/format';
import { navigate } from '../lib/router';
import { Badge, Card, Chips, SearchBox, StatusBadge, Table } from './ui';

export type TrailerFilter = 'all' | 'yard' | 'ready' | 'loaded' | 'in_use' | 'shop';

export const trailerState = (t: any): 'yard' | 'in_use' | 'shop' =>
  t.status === 'in_shop' || t.status === 'oos' ? 'shop' : t.current_driver ? 'in_use' : 'yard';
/** In the yard and usable: not loaded. */
export const trailerReady = (t: any) => trailerState(t) === 'yard' && t.load_status !== 'loaded';
const matches = (t: any, f: TrailerFilter) => f === 'all' || (f === 'ready' ? trailerReady(t) : f === 'loaded' ? trailerState(t) === 'yard' && t.load_status === 'loaded' : trailerState(t) === f);

export function TrailerOverview({ trailers, filter, onFilter, canAdd, onAdd }: { trailers: any[]; filter: TrailerFilter; onFilter: (f: TrailerFilter) => void; canAdd?: boolean; onAdd?: () => void }) {
  const [search, setSearch] = useState('');
  const counts = useMemo(() => ({
    all: trailers.length,
    yard: trailers.filter((t) => trailerState(t) === 'yard').length,
    ready: trailers.filter(trailerReady).length,
    loaded: trailers.filter((t) => matches(t, 'loaded')).length,
    in_use: trailers.filter((t) => trailerState(t) === 'in_use').length,
    shop: trailers.filter((t) => trailerState(t) === 'shop').length,
  }), [trailers]);
  const s = search.trim().toLowerCase();
  const rows = trailers
    .filter((t) => matches(t, filter))
    .filter((t) => !s || [t.unit_number, t.hooked_to_unit, t.current_driver, t.plate, t.yard_spot].some((v) => v && String(v).toLowerCase().includes(s)))
    .sort((a, b) => (a.yard_spot && trailerState(a) === 'yard' ? 0 : 1) - (b.yard_spot && trailerState(b) === 'yard' ? 0 : 1)
      || String(a.yard_spot ?? '').localeCompare(String(b.yard_spot ?? ''), undefined, { numeric: true })
      || a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }));

  return (
    <Card title={<span>Trailers <span className="font-normal text-slate-500">· {counts.ready} ready in yard · {counts.loaded} loaded · {counts.in_use} in use</span></span>} pad={false}
      actions={canAdd && <button type="button" onClick={onAdd} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700"><LuPlus /> Add trailer</button>}>
      <div id="trailer-overview" className="space-y-3 border-b border-slate-100 px-4 py-3">
        <Chips value={filter} onChange={onFilter} options={[
          { value: 'all', label: 'All trailers', count: counts.all },
          { value: 'yard', label: 'All in yard', count: counts.yard },
          { value: 'ready', label: 'Ready to use (empty)', count: counts.ready },
          { value: 'loaded', label: 'Loaded (not usable)', count: counts.loaded },
          { value: 'in_use', label: 'In use (attached)', count: counts.in_use },
          { value: 'shop', label: 'In shop / OOS', count: counts.shop },
        ]} />
        <div className="max-w-md"><SearchBox value={search} onChange={setSearch} placeholder="Search trailer, spot, plate, truck, driver…" /></div>
      </div>
      <Table rows={rows} onRow={(r: any) => navigate(`/equipment/${r.id}`)}
        empty={trailers.length ? 'No trailers match this filter.' : 'No trailers yet. Add them here, or type a trailer number at check-out and it is added automatically.'}
        cols={[
          { key: 'unit_number', header: 'Trailer', mobile: 'title', render: (r: any) => <span className="font-semibold text-slate-900">{r.unit_number}</span> },
          { key: 'spot', header: 'Spot', render: (r: any) => r.yard_spot && trailerState(r) === 'yard' ? <span className="font-semibold">{r.yard_spot}</span> : <span className="text-slate-400">—</span> },
          { key: 'plate', header: 'Plate', render: (r: any) => r.plate ? <span className="font-mono text-xs">{r.plate}{r.plate_state && <span className="ml-1 text-slate-500">{r.plate_state}</span>}</span> : <span className="text-slate-400">—</span> },
          { key: 'state', header: 'Status', render: (r: any) => {
            const st = trailerState(r);
            return st === 'in_use' ? <Badge tone="blue">In use</Badge> : st === 'shop' ? <StatusBadge value={r.status} />
              : r.load_status === 'loaded' ? <Badge tone="orange">Loaded · not usable</Badge> : <Badge tone="green">{r.load_status === 'empty' ? 'Empty · ready' : 'Available'}</Badge>;
          } },
          { key: 'truck', header: 'Attached to', render: (r: any) => r.hooked_to_unit
            ? <div><div className="font-medium">Truck {r.hooked_to_unit}</div><div className="text-xs text-slate-500">{r.current_driver}</div></div>
            : <span className="text-slate-400">In yard</span> },
          { key: 'note', header: 'Note', render: (r: any) => r.notes ? <span className="line-clamp-2 max-w-[220px] text-xs text-slate-600" title={r.notes}>{r.notes}</span> : <span className="text-slate-400">—</span> },
          { key: 'since', header: 'Since', render: (r: any) => r.out_at ? ago(r.out_at) : <span className="text-slate-400">—</span> },
          { key: 'def', header: 'Defects', render: (r: any) => r.open_defects ? <Badge tone={r.critical_defects ? 'red' : 'orange'}>{r.open_defects} open</Badge> : <span className="text-slate-400">None</span> },
        ]} />
    </Card>
  );
}
