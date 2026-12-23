import React, { useState } from 'react';
import { LuChevronRight, LuClipboardCheck, LuClipboardList, LuSiren, LuTruck } from 'react-icons/lu';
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
import { Badge, Card, Empty, LinkButton, Loadable, PageHeader, StatusBadge, Table, cx } from '../components/ui';
import { DriverScores, WeekBars } from '../components/Charts';

type Tone = 'default' | 'red' | 'yellow' | 'green' | 'blue' | 'violet';
const TONE: Record<Tone, { num: string; bubble: string; bar: string }> = {
  default: { num: 'text-slate-900', bubble: 'bg-slate-100', bar: 'bg-slate-300' },
  red: { num: 'text-red-600', bubble: 'bg-red-50', bar: 'bg-red-500' },
  yellow: { num: 'text-amber-600', bubble: 'bg-amber-50', bar: 'bg-amber-400' },
  green: { num: 'text-emerald-600', bubble: 'bg-emerald-50', bar: 'bg-emerald-500' },
  blue: { num: 'text-blue-700', bubble: 'bg-blue-50', bar: 'bg-blue-500' },
  violet: { num: 'text-violet-700', bubble: 'bg-violet-50', bar: 'bg-violet-500' },
};

/** Section heading: emoji badge, title, one-line description and a hairline. */
function SectionHead({ emoji, title, sub, right }: { emoji: string; title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-xl shadow-sm">{emoji}</span>
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight text-slate-900">{title}</h2>
        {sub && <p className="text-sm leading-snug text-slate-500">{sub}</p>}
      </div>
      <div className="ml-2 hidden h-px flex-1 bg-slate-200 sm:block" />
      {right}
    </div>
  );
}

function Section({ emoji, title, sub, children }: { emoji: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section>
      <SectionHead emoji={emoji} title={title} sub={sub} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fill,minmax(250px,1fr))]">{children}</div>
    </section>
  );
}

/** One dashboard tile: emoji bubble + label on top, the number, a short line under it, a coloured status bar on the left. */
function Tile({ emoji, label: l, value, sub, tone = 'default', to, onClick, active }:
  { emoji: string; label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone; to?: string; onClick?: () => void; active?: boolean }) {
  const t = TONE[tone];
  const body = (
    <div className={cx('relative h-full overflow-hidden rounded-2xl border bg-white p-4 pl-5 text-left shadow-sm transition',
      active ? 'border-blue-500 ring-2 ring-blue-200' : 'border-slate-200', (to || onClick) && 'hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md')}>
      <span className={cx('absolute inset-y-0 left-0 w-1.5', t.bar)} />
      <div className="flex items-center gap-3">
        <span className={cx('grid h-10 w-10 shrink-0 place-items-center rounded-xl text-xl', t.bubble)}>{emoji}</span>
        <span className="text-[15px] font-semibold leading-snug text-slate-800">{l}</span>
        {(to || onClick) && <LuChevronRight className="ml-auto shrink-0 text-slate-300" />}
      </div>
      <div className={cx('mt-3 text-2xl font-bold tabular-nums leading-none', t.num)}>{value}</div>
      {sub && <div className="mt-1.5 text-sm leading-snug text-slate-500">{sub}</div>}
    </div>
  );
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={!!active} className="block w-full">{body}</button>;
  return to ? <Link to={to} className="block">{body}</Link> : body;
}

/** The fleet in one strip: big, clickable numbers. */
function HeroStat({ emoji, label: l, value, sub, onClick, active, tone = 'default' }: { emoji: string; label: string; value: React.ReactNode; sub?: React.ReactNode; onClick?: () => void; active?: boolean; tone?: Tone }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={!!active}
      className={cx('group relative flex flex-col items-start gap-1 px-4 py-4 text-left transition hover:bg-white/10', active && 'bg-white/15')}>
      <span className="flex items-center gap-2 text-[15px] font-semibold text-blue-50"><span className="text-xl">{emoji}</span>{l}</span>
      <span className={cx('text-3xl font-bold tabular-nums leading-tight', tone === 'red' ? 'text-red-200' : tone === 'yellow' ? 'text-amber-200' : 'text-white')}>{value}</span>
      {sub && <span className="text-sm leading-snug text-blue-100/90">{sub}</span>}
      {active && <span className="absolute inset-x-4 bottom-0 h-1 rounded-t bg-white" />}
    </button>
  );
}

type Todo = { emoji: string; text: React.ReactNode; tone: 'red' | 'yellow' | 'blue'; to?: string; onClick?: () => void };
function NeedsAttention({ items }: { items: Todo[] }) {
  const sorted = [...items].sort((a, b) => ({ red: 0, yellow: 1, blue: 2 }[a.tone] - { red: 0, yellow: 1, blue: 2 }[b.tone]));
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">🎯 Needs attention</h2>
        {items.length > 0 && <Badge tone={items.some((i) => i.tone === 'red') ? 'red' : 'yellow'}>{items.length} item{items.length === 1 ? '' : 's'}</Badge>}
      </div>
      {!items.length ? (
        <div className="flex items-center gap-3 px-4 py-5 text-emerald-700"><span className="text-2xl">✅</span><span className="font-semibold">All clear. Nothing urgent right now.</span></div>
      ) : (
        <ul className="grid divide-y divide-slate-100 md:grid-cols-2 md:divide-y-0">
          {sorted.map((it, i) => {
            const cls = cx('flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] transition md:border-b md:border-slate-100',
              it.tone === 'red' ? 'hover:bg-red-50' : it.tone === 'yellow' ? 'hover:bg-amber-50' : 'hover:bg-blue-50');
            const inner = <>
              <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', it.tone === 'red' ? 'bg-red-500' : it.tone === 'yellow' ? 'bg-amber-400' : 'bg-blue-500')} />
              <span className="text-xl">{it.emoji}</span>
              <span className="min-w-0 flex-1 text-slate-800">{it.text}</span>
              <LuChevronRight className="shrink-0 text-slate-300" />
            </>;
            return <li key={i}>{it.onClick ? <button type="button" onClick={it.onClick} className={cls}>{inner}</button> : <Link to={it.to!} className={cls}>{inner}</Link>}</li>;
          })}
        </ul>
      )}
    </section>
  );
}

const shortDay = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const more = (to: string, t: string) => <Link to={to} className="text-sm font-semibold text-blue-700 hover:underline">{t} →</Link>;
/** Fuel, miles, safety per week (last 8 weeks) and driver safety for last week. */
function TrendCharts() {
  const { data } = useApi<any>('/api/dashboard/charts');
  const head = <SectionHead emoji="📈" title="Trends — last 8 weeks" sub="Monday – Sunday · the lighter bar is this week so far · tap a bar for details" />;
  if (!data) return <section>{head}<div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-400">Loading charts…</div></section>;
  const w = data.weeks as any[];
  const lbl = (x: any) => (x.partial ? 'now' : shortDay(x.week));
  const full = w.filter((x) => !x.partial);
  const last = full[full.length - 1];
  const worst = data.drivers.slice(0, 8);
  return (
    <section>
      {head}
      <div className="grid gap-3 lg:grid-cols-3">
        <Card title="⛽ Fuel used (gallons)" actions={more('/fuel', 'Fuel')} className="rounded-2xl">
          <WeekBars color="#2563eb" data={w.map((x) => ({ label: lbl(x), value: x.gallons, partial: x.partial,
            tip: x.gallons == null ? 'No fuel data for this week' : <>Week of {shortDay(x.week)}: <b>{Math.round(x.gallons).toLocaleString('en-US')} gal</b>{x.mpg ? ` · ${x.mpg.toFixed(2)} MPG` : ''}{x.fuel_cost ? ` · $${x.fuel_cost.toLocaleString('en-US')}` : x.gallons ? ' · enter the diesel price on the Fuel page to see cost' : ''}</> }))} />
          {last && <p className="mt-3 text-sm text-slate-600">Last week: <b>{last.gallons != null ? `${last.gallons.toLocaleString('en-US')} gal` : '—'}</b>{last.mpg ? <> · <b>{last.mpg.toFixed(2)}</b> MPG</> : ''}</p>}
        </Card>
        <Card title="🛡️ Safety events per week" actions={more('/performance', 'Performance')} className="rounded-2xl">
          <WeekBars color="#d97706" data={w.map((x) => ({ label: lbl(x), value: x.miles > 0 ? x.events : null, partial: x.partial,
            tip: x.miles > 0 ? <>Week of {shortDay(x.week)}: <b>{x.events}</b> events ({x.high} high) · <b>{Math.round(x.miles).toLocaleString('en-US')}</b> miles · fleet score <b>{x.score}</b></> : <>Week of {shortDay(x.week)}: no Samsara mileage yet for this week</> }))} />
          {last && <p className="mt-3 text-sm text-slate-600">Last week: <b>{last.events}</b> events · fleet score <b>{last.score}</b>/100 · {Math.round(last.miles).toLocaleString('en-US')} miles</p>}
        </Card>
        <Card title={`👤 Driver safety — week of ${shortDay(data.driver_week)}`} actions={more('/performance?view=drivers', 'All drivers')} className="rounded-2xl">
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
  const scrollTo = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const pick = (f: FleetFilter) => { setInactiveOpen(false); setFilter((cur) => (cur === f ? 'all' : f)); scrollTo('fleet-overview'); };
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
  const pickPrePass = () => { setPpOpen((v) => !v); setPpFilter('all'); scrollTo('prepass-overview'); };
  const pickTrailer = (f: TrailerFilter) => { setTFilter((cur) => (cur === f ? 'all' : f)); scrollTo('trailer-overview'); };
  const inactive = useApi<any[]>(can('board.view') ? '/api/inactive-units' : null, { poll: 120_000 });
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const showActive = (f: FleetFilter) => { setInactiveOpen(false); setFilter(f); scrollTo('fleet-overview'); };
  const showInactive = () => { setInactiveOpen((v) => !v); scrollTo('inactive-trucks'); };
  const n = (f: FleetFilter) => fleetRows.filter(FLEET_FILTERS.find((x) => x.value === f)!.test).length;
  const tile = (f: FleetFilter, to: string) => (fleet.data ? { onClick: () => pick(f), active: !inactiveOpen && filter === f } : { to });
  const now = new Date();
  const hour = now.getHours();
  const today = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  return (
    <>
      <PageHeader title={`${hour < 12 ? '☀️ Good morning' : hour < 17 ? '🌤️ Good afternoon' : '🌙 Good evening'}, ${user?.name.split(' ')[0]}`}
        subtitle={<>📅 {today} · Everything that needs attention, at a glance. Updates every minute.</>}
        actions={<>
          {can('checkin.submit') && <LinkButton to="/check" icon={<LuTruck />}>Check In / Out</LinkButton>}
          {can('pm.inspect') && <LinkButton to="/pm" variant="secondary" icon={<LuClipboardCheck />}>New Inspection</LinkButton>}
          {can('yard.submit') && <LinkButton to="/yard/new" variant="secondary" icon={<LuClipboardList />}>Yard Check</LinkButton>}
        </>} />
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => {
        const c = data.cards;
        const inYard = fleetRows.filter((r: any) => r.board_status === 'in_yard');
        const ready = inYard.filter((r: any) => r.yard_ready === true).length;
        const late = (shop.data ?? []).filter((v) => v.eta_passed).length;
        const todo: Todo[] = [];
        if (c.oos > 0 || c.critical_defects > 0) todo.push({ emoji: '🚨', tone: 'red', to: '/defects?severity=critical', text: <><b>{c.oos} unit{c.oos === 1 ? '' : 's'} out of service</b> · {c.critical_defects} critical defect{c.critical_defects === 1 ? '' : 's'}</> });
        if (!c.yard_done_today && can('yard.submit')) todo.push({ emoji: '📋', tone: 'yellow', to: '/yard/new', text: <><b>Today's yard check is not done</b> · last one {c.last_yard_check ? ago(c.last_yard_check) : 'never'}</> });
        if (can('pm.view') && c.pm_overdue) todo.push({ emoji: '🛠️', tone: 'red', ...tile('pm_due', '/pm'), text: <><b>{c.pm_overdue} PM overdue</b>{c.pm_due_soon ? ` · ${c.pm_due_soon} due soon` : ''}</> });
        if (fleet.data && n('oil_due')) todo.push({ emoji: '🛢️', tone: 'yellow', onClick: () => pick('oil_due'), text: <><b>{n('oil_due')} oil change{n('oil_due') === 1 ? '' : 's'} due</b> · within 3,000 mi or over</> });
        if (fleet.data && n('faults')) todo.push({ emoji: '⚙️', tone: 'red', onClick: () => pick('faults'), text: <><b>{n('faults')} truck{n('faults') === 1 ? '' : 's'} with engine fault codes</b> · last 30 days</> });
        if (can('alerts.view') && c.high_alerts) todo.push({ emoji: '🔔', tone: 'red', to: '/alerts', text: <><b>{c.high_alerts} high-severity alert{c.high_alerts === 1 ? '' : 's'}</b> not reviewed</> });
        if (late) todo.push({ emoji: '⏰', tone: 'yellow', to: '/shop', text: <><b>{late} truck{late === 1 ? '' : 's'} late in the shop</b> · past the promised date</> });
        if (c.out_too_long) todo.push({ emoji: '🕒', tone: 'yellow', ...tile('too_long', '/board'), text: <><b>{c.out_too_long} unit{c.out_too_long === 1 ? '' : 's'} out too long</b></> });
        if (can('drivers.view') && c.med_expired) todo.push({ emoji: '🩺', tone: 'red', to: '/medical-cards?show=expired', text: <><b>{c.med_expired} medical card{c.med_expired === 1 ? '' : 's'} expired</b></> });
        if (can('documents.view') && c.docs_expired) todo.push({ emoji: '📄', tone: 'red', to: '/documents', text: <><b>{c.docs_expired} document{c.docs_expired === 1 ? '' : 's'} expired</b></> });
        if (can('invoices.view') && c.invoices_to_approve) todo.push({ emoji: '🧾', tone: 'blue', to: '/invoices?status=submitted', text: <><b>{c.invoices_to_approve} invoice{c.invoices_to_approve === 1 ? '' : 's'} to approve</b>{c.invoices_to_approve_cents !== undefined ? ` · ${money(c.invoices_to_approve_cents)}` : ''}</> });
        return (
          <div className="space-y-7">
            {fleet.data && (
              <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-blue-700 via-blue-700 to-indigo-800 text-white shadow-lg">
                <div className="flex items-center justify-between gap-2 px-4 pt-3">
                  <h2 className="text-lg font-bold">🚛 Fleet at a glance</h2>
                  <span className="text-sm text-blue-100">Tap a number to see the trucks</span>
                </div>
                <div className="grid grid-cols-2 divide-white/15 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
                  <HeroStat emoji="✅" label="Active trucks" value={fleetRows.length} sub={`${n('parked')} parked / home time`} onClick={() => showActive('all')} active={!inactiveOpen && filter === 'all'} />
                  <HeroStat emoji="🛣️" label="On the road" value={n('out')} sub={`${n('bobtail')} bobtail${c.out_too_long ? ` · ${c.out_too_long} too long` : ''}`} onClick={() => pick('out')} active={!inactiveOpen && filter === 'out'} />
                  <HeroStat emoji="🅿️" label="In the yard" value={inYard.length} sub={`${ready} ready · ${inYard.length - ready} not ready`} onClick={() => pick('in_yard')} active={!inactiveOpen && filter === 'in_yard'} />
                  <HeroStat emoji="🔧" label="Shop / OOS" value={<>{c.in_shop}<span className="text-blue-200"> / </span>{c.oos}</>} sub={late ? `${late} late in shop` : 'In shop / out of service'} onClick={() => pick('shop')} active={!inactiveOpen && filter === 'shop'} tone={c.oos ? 'red' : 'default'} />
                  <HeroStat emoji="💤" label="Inactive" value={inactive.data?.length ?? '…'} sub={inactive.data?.some((r: any) => r.status === 'sold') ? `${inactive.data.filter((r: any) => r.status === 'sold').length} sold` : 'Not in the fleet list'} onClick={showInactive} active={inactiveOpen} />
                </div>
              </section>
            )}

            <NeedsAttention items={todo} />

            <Section emoji="🔧" title="Maintenance & repairs" sub="PM, oil, defects, work orders and engine faults">
              {can('pm.view') && <Tile emoji="🛠️" label="PM overdue" value={c.pm_overdue} sub={`${c.pm_due_soon} due soon${c.pm_unknown ? ` · ${c.pm_unknown} need baseline` : ''}`} {...tile('pm_due', '/pm')} tone={c.pm_overdue ? 'red' : c.pm_due_soon ? 'yellow' : 'green'} />}
              {fleet.data && <Tile emoji="🛢️" label="Oil change due" value={n('oil_due')} sub="Within 3,000 mi or over" onClick={() => pick('oil_due')} active={filter === 'oil_due'} tone={n('oil_due') ? 'yellow' : 'green'} />}
              <Tile emoji="⚠️" label="Open defects" value={c.open_defects} sub={`${c.critical_defects} critical`} {...tile('defects', '/defects')} tone={c.critical_defects ? 'red' : c.open_defects ? 'yellow' : 'green'} />
              {can('workorders.view') && <Tile emoji="📝" label="Open work orders" value={c.open_work_orders} sub="Not closed yet" to="/work-orders" tone="blue" />}
              {fleet.data && <Tile emoji="⚙️" label="Fault codes" value={n('faults')} sub="Trucks with engine faults (30 days)" onClick={() => pick('faults')} active={filter === 'faults'} tone={n('faults') ? 'red' : 'green'} />}
            </Section>

            <Section emoji="🚚" title="Trailers & devices" sub="Trailers, ELD devices and PrePass">
              {trailers.data && <Tile emoji="📦" label="Trailers ready in yard" value={trl.filter(trailerReady).length} sub={`Empty, usable · ${trl.filter((t) => trailerState(t) === 'yard' && t.load_status === 'loaded').length} loaded in yard · ${trl.length} total`} onClick={() => pickTrailer('ready')} active={tFilter === 'ready'} tone="green" />}
              {trailers.data && <Tile emoji="🔗" label="Trailers in use" value={trl.filter((t) => trailerState(t) === 'in_use').length} sub={`Attached to a truck · ${n('bobtail')} trucks out bobtail`} onClick={() => pickTrailer('in_use')} active={tFilter === 'in_use'} tone="blue" />}
              {fleet.data && <Tile emoji="📡" label="No ELD device" value={n('no_eld')} sub="Trucks without Samsara or Motive" onClick={() => pick('no_eld')} active={filter === 'no_eld'} tone={n('no_eld') ? 'red' : 'green'} />}
              {prepass.data && <Tile emoji="🛂" label="PrePass" value={<>{ppUsed}<span className="text-slate-300"> / </span>{ppTotal}</>} sub={`${ppUsed} in use · ${ppTotal - ppUsed} available`} onClick={pickPrePass} active={ppOpen} tone="violet" />}
            </Section>

            <Section emoji="🛡️" title="Safety & office" sub="Alerts, invoices, medical cards and documents">
              {can('alerts.view') && <Tile emoji="🔔" label="Unreviewed alerts" value={c.unreviewed_alerts} sub={`${c.high_alerts} high severity`} {...tile('alerts', '/alerts')} tone={c.high_alerts ? 'red' : c.unreviewed_alerts ? 'yellow' : 'green'} />}
              {can('invoices.view') && <Tile emoji="🧾" label="Invoices to approve" value={c.invoices_to_approve} sub={c.invoices_to_approve_cents !== undefined ? money(c.invoices_to_approve_cents) : undefined} to="/invoices?status=submitted" tone={c.invoices_to_approve ? 'blue' : 'green'} />}
              {can('drivers.view') && <Tile emoji="🩺" label="Medical cards" value={(c.med_expired ?? 0) + (c.med_expiring ?? 0)} sub={`${c.med_expired ?? 0} expired · ${c.med_expiring ?? 0} expire within 30 days`} to={c.med_expired ? '/medical-cards?show=expired' : '/medical-cards?show=d30'} tone={c.med_expired ? 'red' : c.med_expiring ? 'yellow' : 'green'} />}
              {can('documents.view') && <Tile emoji="📄" label="Docs expiring (30 days)" value={c.docs_expiring} sub={`${c.docs_expired} expired · ${c.driver_docs_expiring} driver CDL / medical`} to="/documents" tone={c.docs_expired ? 'red' : c.docs_expiring ? 'yellow' : 'green'} />}
            </Section>

            {can('board.view') && <TrendCharts />}

            {!!shop.data?.length && (
              <section>
                <SectionHead emoji="🏭" title="In the shop now" sub={<>{shop.data.length} truck{shop.data.length === 1 ? '' : 's'}{late ? ` · ${late} late` : ''}</>} right={more('/shop', 'Shop tracking')} />
                <Card pad={false} className="rounded-2xl"><ShopList rows={shop.data} compact /></Card>
              </section>
            )}

            {ppOpen && prepass.data && <PrePassOverview data={prepass.data} filter={ppFilter} onFilter={setPpFilter} onClose={() => setPpOpen(false)} canEdit={can('equipment.edit')} onChanged={prepass.reload} />}

            {inactiveOpen && inactive.data && <InactiveTrucks rows={inactive.data} onClose={() => setInactiveOpen(false)} />}

            {fleet.data && <FleetOverview rows={fleetRows} filter={filter} onFilter={setFilter} onChanged={() => fleet.reload()} />}

            {trailers.data && <TrailerOverview trailers={trl} filter={tFilter} onFilter={setTFilter} canAdd={can('equipment.edit')} onAdd={() => setAddTrailer(true)} trucks={fleetRows} onChanged={() => { trailers.reload(); fleet.reload(); }} />}
            <EquipmentForm open={addTrailer} initial={addTrailer ? { type: 'trailer' } : null} onClose={() => setAddTrailer(false)} onSaved={() => { setAddTrailer(false); trailers.reload(); }} />

            <section>
              <SectionHead emoji="🗂️" title="Activity" sub="Today's check-ins, latest alerts, open defects and your work orders" />
              <div className="grid gap-4 lg:grid-cols-2">
                {can('checkin.viewAll') && (
                  <Card title="🔄 Today's check-ins / check-outs" actions={more('/board', 'Board')} pad={false} className="rounded-2xl">
                    <Table rows={data.activity} empty="No activity yet today." onRow={(r: any) => navigate(`/equipment/${r.equipment_id}`)} cols={[
                      { key: 'occurred_at', header: 'Time', render: (r: any) => dateTime(r.occurred_at), mobile: 'title' },
                      { key: 'type', header: '', render: (r: any) => <StatusBadge value={r.type} text={r.type === 'out' ? '🚛 Checked out' : '🅿️ Checked in'} /> },
                      { key: 'unit_number', header: 'Unit' }, { key: 'driver_name', header: 'Driver' },
                      { key: 'odometer', header: 'Odometer', render: (r: any) => <>{miles(r.odometer)}{r.flagged_reasons?.length > 0 && <Badge tone="yellow" className="ml-1">Flagged</Badge>}</> }]} />
                  </Card>
                )}
                {can('alerts.view') && (
                  <Card title="🔔 Latest Samsara alerts" actions={more('/alerts', 'All')} pad={false} className="rounded-2xl">
                    <Table rows={data.alerts} empty="No alerts." onRow={(r: any) => navigate(`/alerts?id=${r.id}`)} cols={[
                      { key: 'event_type', header: 'Alert', mobile: 'title', render: (r: any) => <span className="font-medium">{r.event_type}</span> },
                      { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> },
                      { key: 'unit_number', header: 'Unit' }, { key: 'driver_name', header: 'Driver' },
                      { key: 'occurred_at', header: 'When', render: (r: any) => ago(r.occurred_at) },
                      { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
                  </Card>
                )}
                {data.openDefects.length > 0 && (
                  <Card title="⚠️ Open defects" actions={more('/defects', 'All')} pad={false} className="rounded-2xl">
                    <Table rows={data.openDefects} onRow={(r: any) => navigate(`/defects/${r.id}`)} cols={[
                      { key: 'unit_number', header: 'Unit', mobile: 'title' }, { key: 'description', header: 'Problem' },
                      { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'reported_at', header: 'Reported', render: (r: any) => ago(r.reported_at) }]} />
                  </Card>
                )}
                {data.myWorkOrders.length > 0 && (
                  <Card title="🧰 My work orders" pad={false} className="rounded-2xl">
                    <Table rows={data.myWorkOrders} onRow={(r: any) => navigate(`/work-orders/${r.id}`)} cols={[
                      { key: 'wo', header: 'WO', render: (r: any) => `#${r.wo_number}`, mobile: 'title' }, { key: 'unit_number', header: 'Unit' },
                      { key: 'description', header: 'Work' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
                  </Card>
                )}
              </div>
            </section>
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
      <PageHeader title={`👋 Hi, ${user?.name.split(' ')[0]}`} />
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
            <Card title="📄 Your documents">
              <ul className="space-y-2 text-sm">{docs.filter((d) => d.expiry_status !== 'no_expiry').map((d) => <li key={d.id} className="flex justify-between"><span>{d.doc_type}</span><span>expires {d.expires_at} <StatusBadge value={d.expiry_status} /></span></li>)}</ul>
            </Card>
          )}
          {!!defects?.length && (
            <Card title="⚠️ Problems you reported (still open)" pad={false}>
              <Table rows={defects} onRow={(r: any) => navigate(`/defects/${r.id}`)} cols={[{ key: 'unit_number', header: 'Unit', mobile: 'title' }, { key: 'description', header: 'Problem' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
            </Card>
          )}
          <Card title="🕘 Recent activity" pad={false}>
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
