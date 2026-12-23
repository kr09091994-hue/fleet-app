import React, { useState } from 'react';
import { LuDroplet, LuCpu, LuBell, LuClipboardList, LuFileText, LuReceipt, LuSiren, LuTriangleAlert, LuTruck, LuWrench, LuClipboardCheck, LuContainer, LuRadioTower, LuCircleOff, LuWarehouse, LuHeartPulse } from 'react-icons/lu';
import { useAuth } from '../lib/auth';
import { ago, dateTime, label, miles, money } from '../lib/format';
import { useApi } from '../lib/hooks';
import { Link, navigate } from '../lib/router';
import { FleetFilter, FleetOverview, FLEET_FILTERS } from '../components/FleetOverview';
import { TrailerFilter, TrailerOverview, trailerReady, trailerState } from '../components/TrailerOverview';
import { PrePassFilter, PrePassOverview } from '../components/PrePassOverview';
import { InactiveTrucks } from '../components/InactiveTrucks';
import { EquipmentForm } from './Equipment';
import { ShopList } from './Shop';
import { Badge, Card, Empty, LinkButton, Loadable, PageHeader, Stat, StatusBadge, Table } from '../components/ui';
import { DriverScores, WeekBars } from '../components/Charts';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold text-slate-800">{title}</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

const shortDay = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
/** Fuel, miles, safety per week (last 8 weeks) and driver safety for last week. */
function TrendCharts() {
  const { data } = useApi<any>('/api/dashboard/charts');
  if (!data) return <section><h2 className="mb-2 text-lg font-semibold text-slate-800">📈 Trends — last 8 weeks</h2><div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-400">Loading charts…</div></section>;
  const w = data.weeks as any[];
  const lbl = (x: any) => (x.partial ? 'now' : shortDay(x.week));
  const full = w.filter((x) => !x.partial);
  const last = full[full.length - 1];
  const worst = data.drivers.slice(0, 8);
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold text-slate-800">📈 Trends — last 8 weeks <span className="text-sm font-normal text-slate-500">(Monday – Sunday · the lighter bar is this week so far · tap a bar)</span></h2>
      <div className="grid gap-3 lg:grid-cols-3">
        <Card title="⛽ Fuel used (gallons)" actions={<Link to="/fuel" className="text-sm font-semibold text-blue-700">Fuel →</Link>}>
          <WeekBars color="#2563eb" data={w.map((x) => ({ label: lbl(x), value: x.gallons, partial: x.partial,
            tip: x.gallons == null ? 'No fuel data for this week' : <>Week of {shortDay(x.week)}: <b>{Math.round(x.gallons).toLocaleString('en-US')} gal</b>{x.mpg ? ` · ${x.mpg.toFixed(2)} MPG` : ''}{x.fuel_cost ? ` · $${x.fuel_cost.toLocaleString('en-US')}` : x.gallons ? ' · enter the diesel price on the Fuel page to see cost' : ''}</> }))} />
          {last && <p className="mt-3 text-sm text-slate-600">Last week: <b>{last.gallons != null ? `${last.gallons.toLocaleString('en-US')} gal` : '—'}</b>{last.mpg ? <> · <b>{last.mpg.toFixed(2)}</b> MPG</> : ''}</p>}
        </Card>
        <Card title="🛡️ Safety events per week" actions={<Link to="/performance" className="text-sm font-semibold text-blue-700">Performance →</Link>}>
          <WeekBars color="#d97706" data={w.map((x) => ({ label: lbl(x), value: x.miles > 0 ? x.events : null, partial: x.partial,
            tip: x.miles > 0 ? <>Week of {shortDay(x.week)}: <b>{x.events}</b> events ({x.high} high) · <b>{Math.round(x.miles).toLocaleString('en-US')}</b> miles · fleet score <b>{x.score}</b></> : <>Week of {shortDay(x.week)}: no Samsara mileage yet for this week</> }))} />
          {last && <p className="mt-3 text-sm text-slate-600">Last week: <b>{last.events}</b> events · fleet score <b>{last.score}</b>/100 · {Math.round(last.miles).toLocaleString('en-US')} miles</p>}
        </Card>
        <Card title={`👤 Driver safety — week of ${shortDay(data.driver_week)}`} actions={<Link to="/performance?view=drivers" className="text-sm font-semibold text-blue-700">All drivers →</Link>}>
          <p className="mb-2 text-sm text-slate-600">Lowest scores first (100 = no events). {data.drivers.length} drivers drove 300+ miles.</p>
          <DriverScores rows={worst} onRow={() => navigate('/performance?view=drivers')} />
        </Card>
      </div>
    </section>
  );
}

export function Dashboard() {
  const { isDriverOnly } = useAuth();
  return isDriverOnly ? <DriverHome /> : <OfficeDashboard />;
}

function OfficeDashboard() {
  const { can, user } = useAuth();
  const { data, loading, error, reload } = useApi<any>('/api/dashboard', { poll: 60_000 });
  const fleet = useApi<any[]>(can('board.view') ? '/api/fleet-overview' : null, { poll: 60_000 });
  const [filter, setFilter] = useState<FleetFilter>('all');
  const pick = (f: FleetFilter) => {
    setFilter((cur) => (cur === f ? 'all' : f));
    requestAnimationFrame(() => document.getElementById('fleet-overview')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const fleetRows = fleet.data ?? [];
  const trailers = useApi<any[]>(can('board.view') ? '/api/equipment?type=trailer,reefer' : null, { poll: 60_000 });
  const trl = (trailers.data ?? []).filter((t) => !['sold', 'inactive'].includes(t.status));
  const [tFilter, setTFilter] = useState<TrailerFilter>('all');
  const [addTrailer, setAddTrailer] = useState(false);
  const shop = useApi<any[]>(can('board.view') ? '/api/shop-visits' : null, { poll: 60_000 });
  const prepass = useApi<any>(can('board.view') ? '/api/prepass' : null, { poll: 60_000 });
  const [ppOpen, setPpOpen] = useState(false);
  const [ppFilter, setPpFilter] = useState<PrePassFilter>('all');
  const ppUsed = (prepass.data?.devices ?? []).filter((d: any) => d.unit_number).length;
  const ppTotal = prepass.data?.devices?.length ?? 0;
  const pickPrePass = () => {
    setPpOpen((v) => !v); setPpFilter('all');
    requestAnimationFrame(() => document.getElementById('prepass-overview')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const pickTrailer = (f: TrailerFilter) => {
    setTFilter((cur) => (cur === f ? 'all' : f));
    requestAnimationFrame(() => document.getElementById('trailer-overview')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const inactive = useApi<any[]>(can('board.view') ? '/api/inactive-units' : null, { poll: 120_000 });
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const showActive = (f: FleetFilter) => {
    setInactiveOpen(false); setFilter(f);
    requestAnimationFrame(() => document.getElementById('fleet-overview')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const showInactive = () => {
    setInactiveOpen((v) => !v);
    requestAnimationFrame(() => document.getElementById('inactive-trucks')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const n = (f: FleetFilter) => fleetRows.filter(FLEET_FILTERS.find((x) => x.value === f)!.test).length;
  const tile = (f: FleetFilter, to: string) => (fleet.data ? { onClick: () => pick(f), active: filter === f } : { to });
  const hour = new Date().getHours();
  return (
    <>
      <PageHeader title={`Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, ${user?.name.split(' ')[0]}`} subtitle="Everything that needs attention, at a glance."
        actions={<>
          {can('checkin.submit') && <LinkButton to="/check" icon={<LuTruck />}>Check In / Out</LinkButton>}
          {can('pm.inspect') && <LinkButton to="/pm" variant="secondary" icon={<LuClipboardCheck />}>New Inspection</LinkButton>}
          {can('yard.submit') && <LinkButton to="/yard/new" variant="secondary" icon={<LuClipboardList />}>Yard Check</LinkButton>}
        </>} />
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => {
        const c = data.cards;
        return (
          <div className="space-y-5">
            {(c.critical_defects > 0 || c.oos > 0) && (
              <Link to="/defects?severity=critical" className="flex items-center gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 hover:bg-red-100">
                <LuSiren className="shrink-0 text-2xl text-red-600" />
                <div className="text-sm"><b>{c.oos} unit{c.oos === 1 ? '' : 's'} out of service</b> · {c.critical_defects} critical defect{c.critical_defects === 1 ? '' : 's'} open. Tap to review.</div>
              </Link>
            )}
            {!c.yard_done_today && can('yard.submit') && (
              <Link to="/yard/new" className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 hover:bg-amber-100">
                <LuClipboardList className="shrink-0 text-2xl text-amber-600" /><div className="text-sm"><b>Today's yard check is not done yet.</b> Last one: {c.last_yard_check ? ago(c.last_yard_check) : 'never'}.</div>
              </Link>
            )}
            {fleet.data && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Stat label="Active trucks" value={fleetRows.length} sub={`${n('out')} out · ${n('in_yard')} in yard · ${n('parked')} parked · ${n('shop')} in shop / OOS`} onClick={() => showActive('all')} active={!inactiveOpen && filter === 'all'} icon={<LuTruck />} tone="green" />
                <Stat label="Trucks in yard" value={n('in_yard')} sub={`${fleetRows.filter((r: any) => r.board_status === 'in_yard' && r.yard_ready === true).length} ready to use · ${fleetRows.filter((r: any) => r.board_status === 'in_yard' && r.yard_ready === false).length} not ready`} onClick={() => showActive('in_yard')} active={!inactiveOpen && filter === 'in_yard'} icon={<LuWarehouse />} tone="blue" />
                <Stat label="Inactive trucks" value={inactive.data?.length ?? '…'} sub={`Inactive or sold · not in the fleet list${inactive.data?.some((r: any) => r.status === 'sold') ? ` · ${inactive.data.filter((r: any) => r.status === 'sold').length} sold` : ''}`} onClick={showInactive} active={inactiveOpen} icon={<LuCircleOff />} tone="default" />
              </div>
            )}

            <Section title="🔧 Maintenance & repairs">
              {can('pm.view') && <Stat label="PM overdue" value={c.pm_overdue} sub={`${c.pm_due_soon} due soon${c.pm_unknown ? ` · ${c.pm_unknown} need baseline` : ''}`} {...tile('pm_due', '/pm')} icon={<LuClipboardCheck />} tone={c.pm_overdue ? 'red' : c.pm_due_soon ? 'yellow' : 'green'} />}
              {fleet.data && <Stat label="Oil change due" value={n('oil_due')} sub="Within 3,000 mi or over" onClick={() => pick('oil_due')} active={filter === 'oil_due'} icon={<LuDroplet />} tone={n('oil_due') ? 'yellow' : 'green'} />}
              <Stat label="Open defects" value={c.open_defects} sub={`${c.critical_defects} critical`} {...tile('defects', '/defects')} icon={<LuTriangleAlert />} tone={c.critical_defects ? 'red' : c.open_defects ? 'yellow' : 'green'} />
              {can('workorders.view') && <Stat label="Open work orders" value={c.open_work_orders} to="/work-orders" icon={<LuWrench />} />}
              {fleet.data && <Stat label="Fault codes" value={n('faults')} sub="Units with engine faults (30 days)" onClick={() => pick('faults')} active={filter === 'faults'} icon={<LuCpu />} tone={n('faults') ? 'red' : 'green'} />}
              <Stat label="In shop / OOS" value={<>{c.in_shop}<span className="text-slate-300"> / </span><span className={c.oos ? 'text-red-600' : ''}>{c.oos}</span></>} sub="In shop / out of service" to="/shop" icon={<LuWrench />} tone={c.oos ? 'red' : 'default'} />
            </Section>
            <Section title="🚚 Trucks, trailers & devices">
              <Stat label="Units out" value={c.units_out} sub={`${c.active_units} active units${c.out_too_long ? ` · ${c.out_too_long} out too long` : ''}`} {...tile('out', '/board')} icon={<LuTruck />} tone={c.out_too_long ? 'yellow' : 'default'} />
              {fleet.data && <Stat label="No ELD device" value={n('no_eld')} sub="Trucks without Samsara or Motive" onClick={() => pick('no_eld')} active={filter === 'no_eld'} icon={<LuCpu />} tone={n('no_eld') ? 'red' : 'green'} />}
              {prepass.data && <Stat label="PrePass" value={<>{ppUsed}<span className="text-slate-300"> / </span>{ppTotal}</>} sub={`${ppUsed} in use · ${ppTotal - ppUsed} available — tap to see`} onClick={pickPrePass} active={ppOpen} icon={<LuRadioTower />} tone="blue" />}
              {trailers.data && <Stat label="Trailers ready in yard" value={trl.filter(trailerReady).length} sub={`Empty, usable · ${trl.filter((t) => trailerState(t) === 'yard' && t.load_status === 'loaded').length} loaded in yard · ${trl.length} total`} onClick={() => pickTrailer('ready')} active={tFilter === 'ready'} icon={<LuContainer />} tone="green" />}
              {trailers.data && <Stat label="Trailers in use" value={trl.filter((t) => trailerState(t) === 'in_use').length} sub={`Attached to a truck · ${n('bobtail')} trucks out bobtail`} onClick={() => pickTrailer('in_use')} active={tFilter === 'in_use'} icon={<LuContainer />} tone="blue" />}
            </Section>
            <Section title="🛡️ Safety & office">
              {can('alerts.view') && <Stat label="Unreviewed alerts" value={c.unreviewed_alerts} sub={`${c.high_alerts} high severity`} {...tile('alerts', '/alerts')} icon={<LuBell />} tone={c.high_alerts ? 'red' : c.unreviewed_alerts ? 'yellow' : 'green'} />}
              {can('invoices.view') && <Stat label="Invoices to approve" value={c.invoices_to_approve} sub={c.invoices_to_approve_cents !== undefined ? money(c.invoices_to_approve_cents) : undefined} to="/invoices?status=submitted" icon={<LuReceipt />} tone={c.invoices_to_approve ? 'blue' : 'green'} />}
              {can('drivers.view') && <Stat label="Medical cards" value={(c.med_expired ?? 0) + (c.med_expiring ?? 0)} sub={`${c.med_expired ?? 0} expired · ${c.med_expiring ?? 0} expire within 30 days`} to={c.med_expired ? '/medical-cards?show=expired' : '/medical-cards?show=d30'} icon={<LuHeartPulse />} tone={c.med_expired ? 'red' : c.med_expiring ? 'yellow' : 'green'} />}
              {can('documents.view') && <Stat label="Docs expiring (30d)" value={c.docs_expiring} sub={`${c.docs_expired} expired · ${c.driver_docs_expiring} driver CDL/medical`} to="/documents" icon={<LuFileText />} tone={c.docs_expired ? 'red' : c.docs_expiring ? 'yellow' : 'green'} />}
            </Section>
            {can('board.view') && <TrendCharts />}

            {!!shop.data?.length && (
              <Card title={<span>In the shop now <span className="font-normal text-slate-500">· {shop.data.length}{shop.data.some((v) => v.eta_passed) ? ` · ${shop.data.filter((v) => v.eta_passed).length} late` : ''}</span></span>} pad={false}
                actions={<Link to="/shop" className="text-sm font-semibold text-blue-700">Shop tracking →</Link>}>
                <ShopList rows={shop.data} compact />
              </Card>
            )}

            {ppOpen && prepass.data && <PrePassOverview data={prepass.data} filter={ppFilter} onFilter={setPpFilter} onClose={() => setPpOpen(false)} canEdit={can('equipment.edit')} onChanged={prepass.reload} />}

            {inactiveOpen && inactive.data && <InactiveTrucks rows={inactive.data} onClose={() => setInactiveOpen(false)} />}

            {fleet.data && <FleetOverview rows={fleetRows} filter={filter} onFilter={setFilter} onChanged={() => fleet.reload()} />}

            {trailers.data && <TrailerOverview trailers={trl} filter={tFilter} onFilter={setTFilter} canAdd={can('equipment.edit')} onAdd={() => setAddTrailer(true)} trucks={fleetRows} onChanged={() => { trailers.reload(); fleet.reload(); }} />}
            <EquipmentForm open={addTrailer} initial={addTrailer ? { type: 'trailer' } : null} onClose={() => setAddTrailer(false)} onSaved={() => { setAddTrailer(false); trailers.reload(); }} />

            <div className="grid gap-5 lg:grid-cols-2">
              {data.myWorkOrders.length > 0 && (
                <Card title="My work orders" pad={false}>
                  <Table rows={data.myWorkOrders} onRow={(r: any) => navigate(`/work-orders/${r.id}`)} cols={[
                    { key: 'wo', header: 'WO', render: (r: any) => `#${r.wo_number}`, mobile: 'title' }, { key: 'unit_number', header: 'Unit' },
                    { key: 'description', header: 'Work' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
                </Card>
              )}
              {data.openDefects.length > 0 && (
                <Card title="Open defects" actions={<Link to="/defects" className="text-sm font-semibold text-blue-700">All →</Link>} pad={false}>
                  <Table rows={data.openDefects} onRow={(r: any) => navigate(`/defects/${r.id}`)} cols={[
                    { key: 'unit_number', header: 'Unit', mobile: 'title' }, { key: 'description', header: 'Problem' },
                    { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'reported_at', header: 'Reported', render: (r: any) => ago(r.reported_at) }]} />
                </Card>
              )}
              {can('checkin.viewAll') && (
                <Card title="Today's check-ins / check-outs" actions={<Link to="/board" className="text-sm font-semibold text-blue-700">Board →</Link>} pad={false}>
                  <Table rows={data.activity} empty="No activity yet today." onRow={(r: any) => navigate(`/equipment/${r.equipment_id}`)} cols={[
                    { key: 'occurred_at', header: 'Time', render: (r: any) => dateTime(r.occurred_at), mobile: 'title' },
                    { key: 'type', header: '', render: (r: any) => <StatusBadge value={r.type} text={r.type === 'out' ? 'Checked out' : 'Checked in'} /> },
                    { key: 'unit_number', header: 'Unit' }, { key: 'driver_name', header: 'Driver' },
                    { key: 'odometer', header: 'Odometer', render: (r: any) => <>{miles(r.odometer)}{r.flagged_reasons?.length > 0 && <Badge tone="yellow" className="ml-1">Flagged</Badge>}</> }]} />
                </Card>
              )}
              {can('alerts.view') && (
                <Card title="Latest Samsara alerts" actions={<Link to="/alerts" className="text-sm font-semibold text-blue-700">All →</Link>} pad={false}>
                  <Table rows={data.alerts} empty="No alerts." onRow={(r: any) => navigate(`/alerts?id=${r.id}`)} cols={[
                    { key: 'event_type', header: 'Alert', mobile: 'title', render: (r: any) => <span className="font-medium">{r.event_type}</span> },
                    { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> },
                    { key: 'unit_number', header: 'Unit' }, { key: 'driver_name', header: 'Driver' },
                    { key: 'occurred_at', header: 'When', render: (r: any) => ago(r.occurred_at) },
                    { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
                </Card>
              )}
            </div>
          </div>
        );
      }}</Loadable>
    </>
  );
}

function DriverHome() {
  const { user } = useAuth();
  const { data, loading, error, reload } = useApi<any>('/api/checkin/mine');
  const { data: docs } = useApi<any[]>('/api/documents');
  const { data: defects } = useApi<any[]>('/api/defects?status=active');
  return (
    <>
      <PageHeader title={`Hi, ${user?.name.split(' ')[0]}`} />
      <Loadable loading={loading} error={error} onRetry={reload}>{() => (
        <div className="space-y-4">
          {data.trip ? (
            <div className="rounded-2xl bg-blue-600 p-5 text-white shadow">
              <div className="text-sm text-blue-100">You have checked out</div>
              <div className="text-3xl font-bold">Unit {data.trip.unit_number}{data.trip.trailer_number && <span className="text-xl font-semibold text-blue-100"> + {data.trip.trailer_number}</span>}</div>
              <div className="mt-1 text-sm text-blue-100">Since {dateTime(data.trip.out_at)} ({ago(data.trip.out_at)})</div>
              <LinkButton to={`/check?unit=${data.trip.equipment_id}`} variant="secondary" size="lg" className="mt-4 w-full" icon={<LuTruck />}>Check In Unit {data.trip.unit_number}</LinkButton>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-sm text-slate-500">No unit checked out</div>
              <LinkButton to="/check" size="lg" className="mt-3 w-full" icon={<LuTruck />}>Check Out a Unit</LinkButton>
            </div>
          )}
          <LinkButton to="/report-defect" variant="danger" size="lg" className="w-full" icon={<LuSiren />}>Report a Problem</LinkButton>
          {docs?.some((d) => d.expiry_status !== 'valid' && d.expiry_status !== 'no_expiry') && (
            <Card title="Your documents">
              <ul className="space-y-2 text-sm">{docs.filter((d) => d.expiry_status !== 'no_expiry').map((d) => <li key={d.id} className="flex justify-between"><span>{d.doc_type}</span><span>expires {d.expires_at} <StatusBadge value={d.expiry_status} /></span></li>)}</ul>
            </Card>
          )}
          {!!defects?.length && (
            <Card title="Problems you reported (still open)" pad={false}>
              <Table rows={defects} onRow={(r: any) => navigate(`/defects/${r.id}`)} cols={[{ key: 'unit_number', header: 'Unit', mobile: 'title' }, { key: 'description', header: 'Problem' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
            </Card>
          )}
          <Card title="Recent activity" pad={false}>
            {data.recent.length ? (
              <ul className="divide-y divide-slate-100">{data.recent.map((r: any) => <li key={r.id} className="flex items-center justify-between px-4 py-3 text-sm"><span><StatusBadge value={r.type} text={r.type === 'out' ? 'Out' : 'In'} /> <b className="ml-1">Unit {r.unit_number}</b></span><span className="text-slate-500">{dateTime(r.occurred_at)}</span></li>)}</ul>
            ) : <Empty>No activity yet.</Empty>}
          </Card>
        </div>
      )}</Loadable>
    </>
  );
}

export function Notifications() {
  const { data, loading, error, reload } = useApi<any>('/api/notifications');
  const markAll = async () => { const { post } = await import('../lib/api'); await post('/api/notifications/read', {}); reload(); };
  return (
    <>
      <PageHeader title="Notifications" actions={data?.unread ? <button onClick={markAll} className="text-sm font-semibold text-blue-700">Mark all read</button> : null} />
      <Card pad={false}>
        <Loadable loading={loading} error={error} onRetry={reload}>{() => data.items.length ? (
          <ul className="divide-y divide-slate-100">
            {data.items.map((n: any) => (
              <li key={n.id}>
                <Link to={n.link || '/'} onClick={async () => { if (!n.read_at) { const { post } = await import('../lib/api'); post('/api/notifications/read', { ids: [n.id] }); } }}
                  className={`block px-4 py-3 hover:bg-slate-50 ${n.read_at ? '' : 'bg-blue-50/60'}`}>
                  <div className="flex items-start justify-between gap-3"><div className={`text-sm ${n.read_at ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</div><div className="shrink-0 text-xs text-slate-500">{ago(n.created_at)}</div></div>
                  {n.body && <div className="mt-0.5 text-sm text-slate-600">{n.body}</div>}
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty>You're all caught up.</Empty>}</Loadable>
      </Card>
    </>
  );
}
export { label };
