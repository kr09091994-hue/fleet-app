import React, { useState } from 'react';
import { LuX } from 'react-icons/lu';
import { date, label } from '../lib/format';
import { navigate } from '../lib/router';
import { Badge, Card, SearchBox, Table } from './ui';

/** Trucks set to Inactive or Sold — kept out of the working fleet list. */
export function InactiveTrucks({ rows, onClose }: { rows: any[]; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const s = search.trim().toLowerCase();
  const shown = rows.filter((r) => !s || [r.unit_number, r.vin, r.company, r.last_driver, r.status_reason, r.status_by, r.plate].some((v) => v && String(v).toLowerCase().includes(s)));
  return (
    <Card title={<span>Inactive trucks <span className="font-normal text-slate-500">· {rows.length} not in the working fleet</span></span>} pad={false}
      actions={<button type="button" onClick={onClose} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><LuX /> Close</button>}>
      <div id="inactive-trucks" className="border-b border-slate-100 px-4 py-3">
        <div className="max-w-md"><SearchBox value={search} onChange={setSearch} placeholder="Search unit, VIN, driver, reason…" /></div>
        <p className="mt-2 text-xs text-slate-500">These trucks are hidden from the fleet list, counts and alerts. To bring one back, open it and change its status to Active.</p>
      </div>
      <Table rows={shown} onRow={(r: any) => navigate(`/equipment/${r.id}`)} empty="No inactive trucks."
        cols={[
          { key: 'unit_number', header: 'Unit', mobile: 'title', render: (r: any) => <div><div className="font-semibold text-slate-900">{r.unit_number}</div>
            <div className="text-xs text-slate-500">{[r.company === 'Atlantic Union Express' ? 'AU Express' : r.company === 'Atlantic Union' ? 'AU' : r.company, r.unit_category && label(r.unit_category)].filter(Boolean).join(' · ')}</div></div> },
          { key: 'status', header: 'Status', render: (r: any) => <Badge tone={r.status === 'sold' ? 'purple' : 'gray'}>{r.status === 'sold' ? 'Sold' : 'Inactive'}</Badge> },
          { key: 'since', header: 'Inactive since', render: (r: any) => (r.status_date || r.status_since) ? <div><div className="font-medium">{date(r.status_date || r.status_since)}</div>{r.status_by && <div className="text-xs text-slate-500">by {r.status_by}</div>}</div> : <span className="text-slate-400">—</span> },
          { key: 'reason', header: 'Why they left / reason', render: (r: any) => r.status_reason ? <span className="line-clamp-2 max-w-[280px] text-sm" title={r.status_reason}>{r.status_reason}</span> : <span className="text-slate-400">—</span> },
          { key: 'driver', header: 'Last driver', render: (r: any) => r.last_driver ? <div><div>{r.last_driver}</div><div className="text-xs text-slate-500">{date(r.last_trip_at)}</div></div> : <span className="text-slate-400">—</span> },
          { key: 'truck', header: 'Truck', render: (r: any) => <span className="text-sm">{[r.year, r.make, r.model].filter(Boolean).join(' ') || '—'}{r.vin && <div className="font-mono text-[11px] text-slate-400">{r.vin}</div>}</span> },
        ]} />
    </Card>
  );
}
