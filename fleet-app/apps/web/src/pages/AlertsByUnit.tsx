// Samsara alerts grouped by unit. Two separate pages:
//  - Engine fault codes (/faults)
//  - Driving & safety alerts (/alerts): speeding, rolling stop, following distance, harsh driving...
// Click a unit to see only that unit: how many times each code / violation happened, and every event.
import React, { useEffect, useState } from 'react';
import { LuArrowLeft, LuCpu, LuExternalLink, LuGauge } from 'react-icons/lu';
import { get } from '../lib/api';
import { ago, dateTime } from '../lib/format';
import { useApi, useDebounced } from '../lib/hooks';
import { Link, navigate, useSearchParam } from '../lib/router';
import { Badge, Button, Card, Chips, Loadable, Modal, PageHeader, SearchBox, Stat, StatusBadge, Table, cx } from '../components/ui';
import { FaultPhotos } from '../components/FaultPhotos';
import { explainCode } from '../lib/faultKnowledge';
import { AlertModal } from './Office';

type Kind = 'fault' | 'driving';

const PERIODS = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '0', label: 'All time' }];
const STATUSES = [{ value: 'all', label: 'All' }, { value: 'new', label: 'Needs review' }];

const typeTone = (name: string) => (/speed/i.test(name) ? 'red' : /rolling|stop sign|red light|collision|crash|harsh|unsafe/i.test(name) ? 'yellow' : /following|distract|phone|seat ?belt|drowsy|obstruct/i.test(name) ? 'blue' : 'gray');

export function AlertsByUnit({ kind }: { kind: Kind }) {
  const fault = kind === 'fault';
  const [unit, setUnit] = useSearchParam('unit', '');
  const [days, setDays] = useSearchParam('days', '30');
  const [status, setStatus] = useSearchParam('status', 'all');
  const [one] = useSearchParam('id', '');
  const [search, setSearch] = useState('');
  const s = useDebounced(search, 300);
  // Old links like /alerts?id=… open that one alert.
  const [single, setSingle] = useState<any>(null);
  useEffect(() => { if (one) get(`/api/alerts?id=${one}`).then((r: any[]) => setSingle(r[0] || null)).catch(() => {}); }, [one]);

  const title = fault ? 'Engine fault codes' : 'Driving & safety alerts';
  const subtitle = fault ? 'Check-engine / DTC codes from Samsara, by unit' : 'Speeding, rolling stop, following distance, harsh driving and other Samsara safety events, by unit';
  return (
    <>
      <PageHeader title={<span className="flex items-center gap-2">{fault ? <LuCpu /> : <LuGauge />} {title}</span>} subtitle={subtitle}
        actions={<Link to={fault ? '/alerts' : '/faults'} className="text-sm font-semibold text-blue-700">{fault ? 'Driving & safety alerts →' : 'Engine fault codes →'}</Link>} />
      {unit ? <UnitView kind={kind} unit={unit} days={days} status={status} onBack={() => setUnit('')} setDays={setDays} setStatus={setStatus} />
        : <UnitList kind={kind} days={days} status={status} search={s} setDays={setDays} setStatus={setStatus} setSearch={setSearch} searchValue={search} onPick={setUnit} />}
      <AlertModal alert={single} onClose={() => { setSingle(null); if (one) navigate(fault ? '/faults' : '/alerts', { replace: true }); }} onDone={() => setSingle(null)} />
    </>
  );
}

function Filters({ days, status, setDays, setStatus }: { days: string; status: string; setDays: (v: string) => void; setStatus: (v: string) => void }) {
  return <div className="flex flex-wrap gap-2"><Chips value={days} onChange={setDays} options={PERIODS} /><Chips value={status} onChange={setStatus} options={STATUSES} /></div>;
}

function UnitList({ kind, days, status, search, searchValue, setSearch, setDays, setStatus, onPick }: { kind: Kind; days: string; status: string; search: string; searchValue: string; setSearch: (v: string) => void; setDays: (v: string) => void; setStatus: (v: string) => void; onPick: (id: string) => void }) {
  const fault = kind === 'fault';
  const qs = new URLSearchParams({ kind, days, status, ...(search ? { search } : {}) });
  const { data, loading, error, reload } = useApi<any>(`/api/alerts/units?${qs}`, { poll: 60_000 });
  const units: any[] = data?.units || [];
  return (
    <>
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Units" value={units.filter((u) => u.equipment_id).length} sub={fault ? 'with fault codes' : 'with alerts'} />
          <Stat label={fault ? 'Fault code events' : 'Total alerts'} value={data.total} tone={data.total ? (fault ? 'red' : 'yellow') : 'green'} />
          {fault ? <Stat label="Different codes" value={new Set(units.flatMap((u) => u.types.map((t: any) => t.name))).size} />
            : data.by_type.slice(0, 3).map((t: any) => <Stat key={t.name} label={t.name} value={t.count} tone={/speed/i.test(t.name) ? 'red' : 'default'} />)}
        </div>
      )}
      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="lg:w-80"><SearchBox value={searchValue} onChange={setSearch} placeholder={fault ? 'Unit, code (SPN 412), description…' : 'Unit, driver, speeding, rolling stop…'} /></div>
          <Filters days={days} status={status} setDays={setDays} setStatus={setStatus} />
        </div>
        {!fault && data?.by_type?.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-3 py-2">
            {data.by_type.map((t: any) => <button key={t.name} onClick={() => setSearch(t.name)} className="rounded-full"><Badge tone={typeTone(t.name) as any}>{t.name} · {t.count}</Badge></button>)}
          </div>
        )}
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
          <Table rows={units.map((u) => ({ ...u, id: u.equipment_id || 'none' }))} onRow={(r: any) => onPick(r.id)} empty={fault ? 'No fault codes in this period. 👍' : 'No driving alerts in this period. 👍'}
            rowClass={(r: any) => (r.new_count && r.high ? 'bg-red-50/50' : '')} cols={[
              { key: 'unit_number', header: 'Unit', mobile: 'title', render: (r: any) => <div><div className="text-base font-bold text-slate-900">{r.unit_number ? `Unit ${r.unit_number}` : 'No unit'}</div>{(r.make || r.model) && <div className="text-xs text-slate-500">{[r.make, r.model].filter(Boolean).join(' ')}</div>}</div> },
              { key: 'total', header: fault ? 'Fault events' : 'Alerts', render: (r: any) => <div><b className="text-lg">{r.total}</b>{r.new_count > 0 && <span className="ml-2 text-xs font-semibold text-red-700">{r.new_count} new</span>}</div> },
              { key: 'types', header: fault ? 'Codes' : 'What happened', render: (r: any) => (
                <div className="flex max-w-xl flex-wrap gap-1">
                  {r.types.slice(0, fault ? 3 : 6).map((t: any) => fault
                    ? <div key={t.name} className="w-full truncate text-sm text-slate-700" title={t.name}><b>{t.count}×</b> {t.name}</div>
                    : <Badge key={t.name} tone={typeTone(t.name) as any}>{t.name} · {t.count}</Badge>)}
                  {r.types.length > (fault ? 3 : 6) && <span className="text-xs text-slate-500">+{r.types.length - (fault ? 3 : 6)} more</span>}
                </div>) },
              ...(!fault ? [{ key: 'drivers', header: 'Driver', render: (r: any) => <div className="text-sm">{r.last_driver || <span className="text-slate-400">—</span>}{r.drivers.length > 1 && <div className="text-xs text-slate-500">+{r.drivers.length - 1} other</div>}</div> }] : []),
              { key: 'last_at', header: 'Last', render: (r: any) => <div className="text-sm"><div>{ago(r.last_at)}</div><div className="text-xs text-slate-500">{dateTime(r.last_at)}</div></div> },
            ]} />
        )}</Loadable>
      </Card>
    </>
  );
}

function UnitView({ kind, unit, days, status, onBack, setDays, setStatus }: { kind: Kind; unit: string; days: string; status: string; onBack: () => void; setDays: (v: string) => void; setStatus: (v: string) => void }) {
  const fault = kind === 'fault';
  const [type, setType] = useState('');
  const [active, setActive] = useState<any>(null);
  const [explain, setExplain] = useState<{ focus: string | null } | null>(null);   // 3D engine explainer
  const { data, loading, error, reload } = useApi<any>(`/api/alerts/units?${new URLSearchParams({ kind, days, status, equipment_id: unit })}`);
  const u = data?.units?.[0];
  const { data: eq } = useApi<any>(fault && explain && u?.equipment_id ? `/api/equipment/${u.equipment_id}` : null);
  const truck = eq?.equipment ? [eq.equipment.year, eq.equipment.make, eq.equipment.model].filter(Boolean).join(' ') : '';
  const codes = fault && u ? u.types.map((t: any) => explainCode(t.name, { count: t.count, last_at: t.last_at, first_at: t.first_at, severity: t.severity })) : [];
  const typeOf = (x: any) => (fault ? (x.description || x.event_type) : x.event_type);
  const events: any[] = (data?.events || []).filter((x: any) => !type || typeOf(x) === type);
  return (
    <>
      <button onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-blue-700"><LuArrowLeft /> All units</button>
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <>
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="text-2xl font-bold text-slate-900">{u?.unit_number ? `Unit ${u.unit_number}` : unit === 'none' ? 'No unit' : 'Unit'}</div>
              {u?.equipment_id && <Link to={`/equipment/${u.equipment_id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700">Open unit page <LuExternalLink /></Link>}
            </div>
            <Filters days={days} status={status} setDays={setDays} setStatus={setStatus} />
          </div>
          {!u ? <Card><p className="text-sm text-slate-500">{fault ? 'No fault codes for this unit in this period. 👍' : 'No driving alerts for this unit in this period. 👍'}</p></Card> : <>
            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={fault ? 'Fault code events' : 'Total alerts'} value={u.total} tone={fault ? 'red' : 'yellow'} />
              <Stat label={fault ? 'Different codes' : 'Types'} value={u.types.length} />
              <Stat label="Needs review" value={u.new_count} tone={u.new_count ? 'red' : 'green'} />
              <Stat label="Last" value={<span className="text-lg">{ago(u.last_at)}</span>} sub={dateTime(u.last_at)} />
            </div>
            <Card title={fault ? <span className="flex flex-wrap items-center justify-between gap-2">Fault codes on this unit <Button size="sm" onClick={() => setExplain({ focus: null })}>▶ Explain all codes (photos)</Button></span> : 'How many times — by type'} pad={false} className="mb-4">
              <Table rows={u.types.map((t: any) => ({ ...t, id: t.name }))} onRow={(r: any) => { if (fault) setExplain({ focus: r.name }); setType(r.name); }} rowClass={(r: any) => (r.name === type ? 'bg-blue-50' : '')} cols={[
                { key: 'name', header: fault ? 'Code / description' : 'Type', mobile: 'title', render: (r: any) => fault ? <span><span className="font-semibold">{r.name}</span> <span className="ml-1 whitespace-nowrap text-xs font-semibold text-blue-700">▶ Explain</span></span> : <Badge tone={typeTone(r.name) as any}>{r.name}</Badge> },
                { key: 'count', header: 'Times', render: (r: any) => <b className="text-lg">{r.count}</b> },
                { key: 'new_count', header: 'New', render: (r: any) => r.new_count ? <span className="font-semibold text-red-700">{r.new_count}</span> : '—' },
                ...(fault ? [{ key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }] : []),
                { key: 'first_at', header: 'First', render: (r: any) => dateTime(r.first_at) },
                { key: 'last_at', header: 'Last', render: (r: any) => dateTime(r.last_at) },
              ]} />
              <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">{fault ? 'Tap a code to see where it is on the truck and what is wrong. A code is counted once per day it is active.' : 'Tap a type to show only those events below.'}</p>
            </Card>
            <Card title={<span>{type ? <>Events: <b>{type}</b> <button className="ml-2 text-xs font-semibold text-blue-700" onClick={() => setType('')}>show all</button></> : 'All events'} ({events.length})</span>} pad={false}>
              <Table rows={events} onRow={setActive} rowClass={(r: any) => (r.status === 'new' && r.severity === 'high' ? 'bg-red-50/50' : '')} cols={[
                { key: 'occurred_at', header: 'When', mobile: 'title', render: (r: any) => <span className="font-semibold">{dateTime(r.occurred_at)}</span> },
                { key: 'event_type', header: fault ? 'Code' : 'Type', render: (r: any) => fault ? <span className="text-sm">{r.description || r.event_type}</span> : <span className="inline-flex items-center gap-1.5"><Badge tone={typeTone(r.event_type) as any}>{r.event_type}</Badge>{r.video_url && <span title="Has video">🎥</span>}</span> },
                ...(!fault ? [{ key: 'video', header: 'Video', render: (r: any) => r.video_url ? <span className="text-sm font-semibold text-blue-700">▶ Watch</span> : <span className="text-xs text-slate-400">—</span> }] : []),
                ...(!fault ? [{ key: 'driver_name', header: 'Driver', render: (r: any) => r.driver_name || '—' }] : []),
                ...(!fault ? [{ key: 'address', header: 'Where', render: (r: any) => r.address ? <span className="text-sm">{r.address}</span> : r.lat ? <a onClick={(e) => e.stopPropagation()} className="text-sm text-blue-700" href={`https://maps.google.com/?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer">Map</a> : '—' }] : []),
                { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> },
                { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> },
              ]} />
            </Card>
          </>}
        </>
      )}</Loadable>
      <AlertModal alert={active ? { ...active, unit_number: u?.unit_number } : null} onClose={() => setActive(null)} onDone={() => { setActive(null); reload(); }} />
      {fault && explain && u && (
        <Modal open wide onClose={() => setExplain(null)} title={explain.focus ? `Unit ${u.unit_number} — ${explainCode(explain.focus).label}` : `Unit ${u.unit_number} — all fault codes`}>
          <FaultPhotos key={explain.focus || 'all'} unit={u.unit_number} codes={codes} focus={explain.focus} />
          {explain.focus && <button className="mt-3 text-sm font-semibold text-blue-700" onClick={() => setExplain({ focus: null })}>▶ Watch all codes on this unit</button>}
        </Modal>
      )}
    </>
  );
}
