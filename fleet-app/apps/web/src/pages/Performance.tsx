// Weekly performance: miles driven and safety events for every truck and driver, with a safety score.
import React, { useMemo, useState } from 'react';
import { LuChevronLeft, LuChevronRight, LuGauge } from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { navigate, useSearchParam } from '../lib/router';
import { Badge, Card, Chips, Loadable, Modal, PageHeader, SearchBox, Stat, Table, cx } from '../components/ui';
import { CompanyPicker, CompanyTag } from '../components/CompanyPicker';
import { companyShort, useCompany } from '../lib/companies';

const n0 = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
const addDays = (ymd: string, d: number) => { const t = new Date(ymd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const fmtDay = (ymd: string, year = false) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
const weekText = (w: string) => `${fmtDay(w)} – ${fmtDay(addDays(w, 6), true)}`;

const GRADE_TONE: Record<string, string> = { A: 'green', B: 'blue', C: 'yellow', D: 'orange', F: 'red' };
function ScoreBadge({ score, grade }: { score: number; grade: string }) {
  return <span className="inline-flex items-center gap-1.5"><Badge tone={GRADE_TONE[grade] || 'gray'}>{grade}</Badge><b className="tabular-nums">{score}</b></span>;
}
function Trend({ now, before, goodWhenUp }: { now: number | null; before: number | null; goodWhenUp: boolean }) {
  if (now == null || before == null || now === before) return null;
  const up = now > before;
  const good = up === goodWhenUp;
  return <span className={cx('ml-1 text-xs font-semibold', good ? 'text-emerald-600' : 'text-red-600')}>{up ? '▲' : '▼'}{Math.abs(Math.round(now - before)).toLocaleString('en-US')}</span>;
}
function MilesBar({ miles, max }: { miles: number | null; max: number }) {
  if (miles == null) return <span className="text-slate-400">no data</span>;
  return (
    <div className="flex items-center gap-2">
      <b className="w-16 text-right tabular-nums">{n0(miles)}</b>
      <div className="hidden h-2 w-28 overflow-hidden rounded-full bg-slate-100 sm:block"><div className="h-full rounded-full bg-blue-500" style={{ width: `${max ? Math.min(100, (miles / max) * 100) : 0}%` }} /></div>
    </div>
  );
}
function TypeList({ types, max = 3 }: { types: { name: string; count: number }[]; max?: number }) {
  if (!types.length) return <span className="text-sm text-emerald-700">✅ Clean</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {types.slice(0, max).map((t) => <span key={t.name} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">{t.name} <b>{t.count}</b></span>)}
      {types.length > max && <span className="text-xs text-slate-500">+{types.length - max} more</span>}
    </div>
  );
}

export function PerformancePage() {
  const [week, setWeek] = useSearchParam('week', '');
  const [view, setView] = useSearchParam('view', 'units');
  const [sort, setSort] = useSearchParam('sort', 'score');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<any>(null);
  const [company, setCompany] = useCompany();
  const qs = new URLSearchParams({ ...(week ? { week } : {}), ...(company !== 'all' ? { company } : {}) }).toString();
  const { data, loading, error, reload } = useApi<any>(`/api/performance${qs ? `?${qs}` : ''}`);
  const w = data?.week || week;
  const isThisWeek = data && data.week === data.this_week;

  const units = useMemo(() => {
    const s = search.trim().toLowerCase();
    let r = (data?.units || []).filter((u: any) => !s || u.unit_number.toLowerCase().includes(s) || (u.driver || '').toLowerCase().includes(s));
    if (sort !== 'all') r = r.filter((u: any) => (u.miles || 0) > 0 || u.events > 0);
    const by: Record<string, (a: any, b: any) => number> = {
      score: (a, b) => a.score - b.score || b.events - a.events,
      miles: (a, b) => (b.miles || 0) - (a.miles || 0),
      events: (a, b) => b.events - a.events,
      unit: (a, b) => a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }),
      all: (a, b) => a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }),
    };
    return [...r].sort(by[sort] || by.score);
  }, [data, search, sort]);
  const drivers = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (data?.drivers || []).filter((d: any) => !s || d.driver.toLowerCase().includes(s) || d.units.join(' ').toLowerCase().includes(s))
      .sort((a: any, b: any) => (sort === 'miles' ? b.miles - a.miles : sort === 'events' ? b.events - a.events : a.score - b.score));
  }, [data, search, sort]);
  const maxMiles = Math.max(1, ...(data?.units || []).map((u: any) => u.miles || 0));
  const t = data?.totals; const pt = data?.prev_totals;

  return (
    <>
      <PageHeader title={<span className="flex items-center gap-2"><LuGauge /> Performance</span>} subtitle="Miles driven and safety events for every truck and driver, week by week (Monday – Sunday)."
        actions={
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
            <button className="rounded-lg p-2 hover:bg-slate-100" onClick={() => w && setWeek(addDays(w, -7))} title="Previous week"><LuChevronLeft /></button>
            <span className="min-w-44 px-2 text-center text-sm font-semibold">{w ? weekText(w) : '…'}{isThisWeek && <span className="block text-xs font-normal text-blue-700">this week · so far</span>}</span>
            <button className="rounded-lg p-2 hover:bg-slate-100 disabled:opacity-30" disabled={!!isThisWeek} onClick={() => w && setWeek(addDays(w, 7))} title="Next week"><LuChevronRight /></button>
          </div>} />
      <div className="mb-4"><CompanyPicker value={company} onChange={setCompany} counts={data?.company_counts} /></div>
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Miles driven" value={<span>{n0(t.miles)}<Trend now={t.miles} before={pt?.miles ?? null} goodWhenUp /></span>} sub={`${t.trucks_moving} trucks moving${company !== 'all' ? ` · ${company === 'other' ? 'no company' : companyShort(company)}` : ''} · last week ${n0(pt?.miles)}`} tone="blue" />
            <Stat label="Average per truck" value={`${n0(t.avg_miles)} mi`} sub="trucks that moved this week" />
            <Stat label="Safety events" value={<span>{t.events}<Trend now={t.events} before={pt?.events ?? null} goodWhenUp={false} /></span>} sub={`${t.high} high severity · last week ${pt?.events ?? '—'}`} tone={t.events ? 'yellow' : 'green'} />
            <Stat label="Fleet safety score" value={<ScoreBadge score={t.score} grade={t.score >= 90 ? 'A' : t.score >= 80 ? 'B' : t.score >= 70 ? 'C' : t.score >= 60 ? 'D' : 'F'} />} sub="100 = no events · per 1,000 miles" tone={t.score >= 80 ? 'green' : t.score >= 60 ? 'yellow' : 'red'} />
          </div>
          {t.by_type.length > 0 && (
            <Card title="Events this week by type"><div className="flex flex-wrap gap-2">
              {t.by_type.map((x: any) => <span key={x.name} className="rounded-lg bg-slate-100 px-2.5 py-1 text-sm">{x.name} <b>{x.count}</b></span>)}
            </div></Card>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Chips value={view} onChange={setView} options={[{ value: 'units', label: `🚚 By truck (${data.units.length})` }, { value: 'drivers', label: `👤 By driver (${data.drivers.length})` }]} />
            <Chips value={sort} onChange={setSort} options={[{ value: 'score', label: 'Worst safety first' }, { value: 'events', label: 'Most events' }, { value: 'miles', label: 'Most miles' }, ...(view === 'units' ? [{ value: 'all', label: 'All trucks (also parked)' }] : [])]} />
            <div className="ml-auto w-full sm:w-64"><SearchBox value={search} onChange={setSearch} placeholder={view === 'units' ? 'Unit or driver…' : 'Driver or unit…'} /></div>
          </div>
          {view === 'units' ? (
            <Card pad={false}>
              <Table rows={units} onRow={(u: any) => setOpen(u)} empty="No trucks moved or had events this week." cols={[
                { key: 'unit_number', header: 'Unit', mobile: 'title', render: (u: any) => <div><b className="text-base">{u.unit_number}</b><div className="text-xs text-slate-500">{[u.year, u.make, u.model].filter(Boolean).join(' ') || '—'}</div>{company === 'all' && <CompanyTag company={u.company} />}</div> },
                { key: 'driver', header: 'Driver', render: (u: any) => <div className="text-sm">{u.driver || <span className="text-slate-400">—</span>}{u.other_drivers.length > 0 && <div className="text-xs text-slate-500">+ {u.other_drivers.join(', ')}</div>}</div> },
                { key: 'miles', header: 'Miles this week', render: (u: any) => <div><MilesBar miles={u.miles} max={maxMiles} />
                  {u.partial_from && u.miles != null && <div className="text-xs text-amber-700 sm:pl-[4.5rem]">counted since {new Date(u.partial_from).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (Samsara started then)</div>}
                  <div className="text-xs text-slate-500 sm:pl-[4.5rem]">last week {n0(u.prev_miles)}</div></div> },
                { key: 'events', header: 'Safety events', render: (u: any) => <div><b className={cx('tabular-nums', u.events ? 'text-amber-700' : 'text-emerald-700')}>{u.events}</b>{u.high > 0 && <Badge tone="red" className="ml-2">{u.high} high</Badge>}<Trend now={u.events} before={u.prev_events} goodWhenUp={false} /><div className="mt-1"><TypeList types={u.types} /></div></div> },
                { key: 'per_1000', header: 'Per 1,000 mi', render: (u: any) => u.per_1000 == null ? '—' : <span className="tabular-nums">{u.per_1000}</span> },
                { key: 'score', header: 'Safety', render: (u: any) => <div><ScoreBadge score={u.score} grade={u.grade} /><Trend now={u.score} before={u.prev_score} goodWhenUp /></div> },
              ]} />
            </Card>
          ) : (
            <Card pad={false}>
              <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500">A truck's miles count for the driver who drove it most that week (from Samsara events, otherwise check-in / check-out).</p>
              <Table rows={drivers} empty="No drivers found for this week." cols={[
                { key: 'driver', header: 'Driver', mobile: 'title', render: (d: any) => <div><b>{d.driver}</b><div className="text-xs text-slate-500">Unit {d.units.join(', ')}</div></div> },
                { key: 'miles', header: 'Miles', render: (d: any) => <MilesBar miles={d.miles} max={maxMiles} /> },
                { key: 'events', header: 'Safety events', render: (d: any) => <div><b className={cx('tabular-nums', d.events ? 'text-amber-700' : 'text-emerald-700')}>{d.events}</b>{d.high > 0 && <Badge tone="red" className="ml-2">{d.high} high</Badge>}<div className="mt-1"><TypeList types={d.types} max={4} /></div></div> },
                { key: 'per_1000', header: 'Per 1,000 mi', render: (d: any) => d.per_1000 == null ? '—' : d.per_1000 },
                { key: 'score', header: 'Safety', render: (d: any) => <ScoreBadge score={d.score} grade={d.grade} /> },
              ]} />
            </Card>
          )}
          <p className="text-xs text-slate-500">Miles come from Samsara odometer readings. Safety events come from Samsara (harsh braking, rolling stops, following distance, speeding when Samsara sends it…). Score: 100 minus points per 1,000 miles — a crash counts 10, speeding / harsh brake / rolling stop 3. Camera Obstruction is not collected.</p>
        </div>
      )}</Loadable>
      {open && <UnitHistory unit={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function UnitHistory({ unit, onClose }: { unit: any; onClose: () => void }) {
  const { data, loading, error } = useApi<any>(`/api/performance/unit/${unit.equipment_id}?weeks=12`);
  const weeks = data?.weeks || [];
  const maxM = Math.max(1, ...weeks.map((w: any) => w.miles || 0));
  const totMiles = weeks.reduce((a: number, w: any) => a + (w.miles || 0), 0);
  const totEv = weeks.reduce((a: number, w: any) => a + w.events, 0);
  const types = new Map<string, number>();
  for (const w of weeks) for (const x of w.types) types.set(x.name, (types.get(x.name) || 0) + x.count);
  return (
    <Modal open wide onClose={onClose} title={`Unit ${unit.unit_number} — last 12 weeks`}>
      <Loadable loading={loading} error={error}>{() => (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Miles (12 weeks)" value={n0(totMiles)} sub={`avg ${n0(weeks.length ? totMiles / weeks.length : 0)} / week`} />
            <Stat label="Safety events" value={totEv} />
            <Stat label="This week's score" value={<ScoreBadge score={unit.score} grade={unit.grade} />} />
          </div>
          {types.size > 0 && <div className="flex flex-wrap gap-1.5">{[...types.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => <span key={n} className="rounded-md bg-slate-100 px-2 py-0.5 text-sm">{n} <b>{c}</b></span>)}</div>}
          <Table rows={weeks} cols={[
            { key: 'week', header: 'Week', mobile: 'title', render: (w: any) => <span className="whitespace-nowrap font-medium">{weekText(w.week)}</span> },
            { key: 'driver', header: 'Driver', render: (w: any) => w.driver || '—' },
            { key: 'miles', header: 'Miles', render: (w: any) => <MilesBar miles={w.miles} max={maxM} /> },
            { key: 'events', header: 'Events', render: (w: any) => <div><b>{w.events}</b><div className="mt-1"><TypeList types={w.types} max={4} /></div></div> },
            { key: 'score', header: 'Safety', render: (w: any) => <ScoreBadge score={w.score} grade={w.grade} /> },
          ]} />
          <div className="flex flex-wrap gap-3 text-sm">
            <button className="font-semibold text-blue-700" onClick={() => navigate(`/alerts?unit=${unit.equipment_id}`)}>🎥 See every event with video →</button>
            <button className="font-semibold text-blue-700" onClick={() => navigate(`/equipment/${unit.equipment_id}`)}>🚚 Open unit {unit.unit_number} →</button>
          </div>
        </div>
      )}</Loadable>
    </Modal>
  );
}
