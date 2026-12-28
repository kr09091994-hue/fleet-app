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
const TONE: Record<Tone, { num: string; chip: string; glow: string; pill: string; pillText: string; bar: string }> = {
  default: { num: 'text-slate-900', chip: 'from-slate-100 to-slate-200 ring-slate-200', glow: 'bg-slate-300/30', pill: 'bg-slate-100 text-slate-600', pillText: 'Info', bar: 'bg-slate-300' },
  red: { num: 'text-red-600', chip: 'from-red-50 to-red-100 ring-red-200', glow: 'bg-red-400/25', pill: 'bg-red-50 text-red-700 ring-1 ring-red-200', pillText: 'Action', bar: 'bg-gradient-to-r from-red-500 to-rose-400' },
  yellow: { num: 'text-amber-600', chip: 'from-amber-50 to-amber-100 ring-amber-200', glow: 'bg-amber-300/30', pill: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', pillText: 'Watch', bar: 'bg-gradient-to-r from-amber-400 to-yellow-300' },
  green: { num: 'text-emerald-600', chip: 'from-emerald-50 to-emerald-100 ring-emerald-200', glow: 'bg-emerald-300/25', pill: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', pillText: 'All good', bar: 'bg-gradient-to-r from-emerald-500 to-teal-400' },
  blue: { num: 'text-blue-700', chip: 'from-blue-50 to-blue-100 ring-blue-200', glow: 'bg-blue-300/25', pill: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200', pillText: 'Open', bar: 'bg-gradient-to-r from-blue-500 to-sky-400' },
  violet: { num: 'text-violet-700', chip: 'from-violet-50 to-violet-100 ring-violet-200', glow: 'bg-violet-300/25', pill: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200', pillText: 'Devices', bar: 'bg-gradient-to-r from-violet-500 to-fuchsia-400' },
};

/** Section heading: small gold eyebrow, title, one-line description and a hairline. */
function SectionHead({ emoji, title, sub, right }: { emoji: string; title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-end gap-3">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#0f1f3a] to-[#1d3461] text-xl shadow-md shadow-slate-900/20 ring-1 ring-[#d4a72c]/40">{emoji}</span>
      <div className="min-w-0">
        <h2 className="text-xl font-extrabold leading-tight tracking-tight text-slate-900">{title}</h2>
        {sub && <p className="text-sm leading-snug text-slate-500">{sub}</p>}
      </div>
      <div className="mb-2 ml-2 hidden h-px flex-1 bg-gradient-to-r from-slate-300 via-slate-200 to-transparent sm:block" />
      {right}
    </div>
  );
}

function Section({ emoji, title, sub, children }: { emoji: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section>
      <SectionHead emoji={emoji} title={title} sub={sub} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(230px,1fr))]">{children}</div>
    </section>
  );
}

/** One dashboard card: icon chip + status pill, a big number, a short line, and a soft glow in its colour. */
function Tile({ emoji, label: l, value, sub, tone = 'default', to, onClick, active }:
  { emoji: string; label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone; to?: string; onClick?: () => void; active?: boolean }) {
  const t = TONE[tone];
  const body = (
    <div className={cx('group relative isolate h-full overflow-hidden rounded-2xl border bg-white p-5 text-left shadow-[0_1px_2px_rgba(15,23,42,.04),0_8px_24px_-12px_rgba(15,23,42,.12)] transition duration-200',
      active ? 'border-[#d4a72c] ring-2 ring-[#d4a72c]/40' : 'border-slate-200/80', (to || onClick) && 'hover:-translate-y-1 hover:border-slate-300 hover:shadow-[0_18px_40px_-16px_rgba(15,23,42,.28)]')}>
      <span className="pointer-events-none absolute inset-[1px] overflow-hidden rounded-[15px]"><span className={cx('absolute -right-10 -top-10 h-32 w-32 rounded-full blur-2xl transition group-hover:scale-125', t.glow)} /></span>
      <div className="relative flex items-center gap-3">
        <span className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-xl ring-1', t.chip)}>{emoji}</span>
        <span className="min-w-0 flex-1 text-[13px] font-bold uppercase leading-tight tracking-wide text-slate-500">{l}</span>
      </div>
      <div className="relative mt-3 flex items-end gap-2">
        <span className={cx('text-4xl font-extrabold tabular-nums leading-none tracking-tight', t.num)}>{value}</span>
        <span className={cx('mb-1 ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider', t.pill)}>{t.pillText}</span>
        {(to || onClick) && <LuChevronRight className="mb-1 shrink-0 text-slate-300 transition group-hover:translate-x-1 group-hover:text-slate-500" />}
      </div>
      {sub && <div className="relative mt-2 text-sm leading-snug text-slate-500">{sub}</div>}
      <span className={cx('absolute inset-x-0 bottom-0 h-1 opacity-80', t.bar)} />
    </div>
  );
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={!!active} className="block w-full">{body}</button>;
  return to ? <Link to={to} className="block h-full">{body}</Link> : body;
}

/** A glass KPI card on the dark hero: number, line under it and a bar showing its share of the active fleet. */
function HeroStat({ emoji, label: l, value, sub, onClick, active, tone = 'default', share, color = '#34d399' }: { emoji: string; label: string; value: React.ReactNode; sub?: React.ReactNode; onClick?: () => void; active?: boolean; tone?: Tone; share?: number; color?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={!!active}
      className={cx('group relative flex flex-col items-start gap-1 overflow-hidden rounded-2xl border p-4 text-left backdrop-blur transition duration-200 hover:-translate-y-0.5',
        active ? 'border-[#d4a72c]/80 bg-white/[0.14] shadow-lg shadow-black/20' : 'border-white/10 bg-white/[0.06] hover:border-white/25 hover:bg-white/[0.1]')}>
      <span className="flex items-center gap-2 whitespace-nowrap text-sm font-semibold text-slate-300"><span className="text-lg">{emoji}</span>{l}</span>
      <span className={cx('mt-1 text-4xl font-extrabold tabular-nums leading-none tracking-tight', tone === 'red' ? 'text-red-300' : tone === 'yellow' ? 'text-amber-200' : 'text-white')}>{value}</span>
      {sub && <span className="text-sm leading-snug text-slate-300/90">{sub}</span>}
      {share !== undefined && (
        <span className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <span className="block h-full rounded-full transition-all duration-700" style={{ width: `${Math.max(2, Math.min(100, share * 100))}%`, background: color }} />
        </span>
      )}
      {active && <span className="absolute right-3 top-3 h-2 w-2 rounded-full bg-[#d4a72c] shadow-[0_0_10px_#d4a72c]" />}
    </button>
  );
}

/** Donut: how the active fleet is split right now. */
function FleetRing({ parts, total }: { parts: { label: string; value: number; color: string }[]; total: number }) {
  const R = 52, C = 2 * Math.PI * R;
  let off = 0;
  const onRoad = parts[0]?.value ?? 0;
  const pct = total ? Math.round((onRoad / total) * 100) : 0;
  return (
    <div className="flex items-center gap-5">
      <div className="relative h-36 w-36 shrink-0">
        <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
          <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="14" />
          {total > 0 && parts.map((p) => {
            const len = (p.value / total) * C;
            const el = <circle key={p.label} cx="64" cy="64" r={R} fill="none" stroke={p.color} strokeWidth="14" strokeLinecap="butt"
              strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-off} className="transition-all duration-700" />;
            off += len;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center">
          <div><div className="text-3xl font-extrabold leading-none text-white">{pct}%</div><div className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">on the road</div></div>
        </div>
      </div>
      <ul className="space-y-1.5 text-sm">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2 text-slate-300">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
            <span className="w-24">{p.label}</span><b className="tabular-nums text-white">{p.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Todo = { emoji: string; text: React.ReactNode; tone: 'red' | 'yellow' | 'blue'; to?: string; onClick?: () => void };
function NeedsAttention({ items }: { items: Todo[] }) {
  const sorted = [...items].sort((a, b) => ({ red: 0, yellow: 1, blue: 2 }[a.tone] - { red: 0, yellow: 1, blue: 2 }[b.tone]));
  const red = items.filter((i) => i.tone === 'red').length, yellow = items.filter((i) => i.tone === 'yellow').length;
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,.04),0_8px_24px_-12px_rgba(15,23,42,.12)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="relative grid h-10 w-10 place-items-center rounded-xl bg-red-50 text-xl ring-1 ring-red-100">🎯
            {red > 0 && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 animate-ping rounded-full bg-red-400/70" />}
            {red > 0 && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-red-500 ring-2 ring-white" />}
          </span>
          <div><h2 className="text-xl font-extrabold tracking-tight text-slate-900">Needs attention</h2><p className="text-sm text-slate-500">Most urgent first · tap to open</p></div>
        </div>
        <div className="flex gap-2">
          {red > 0 && <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-red-700 ring-1 ring-red-200">{red} urgent</span>}
          {yellow > 0 && <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700 ring-1 ring-amber-200">{yellow} to watch</span>}
        </div>
      </div>
      {!items.length ? (
        <div className="flex items-center gap-3 px-5 py-6 text-emerald-700"><span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-xl ring-1 ring-emerald-100">✅</span><span className="text-lg font-semibold">All clear. Nothing urgent right now.</span></div>
      ) : (
        <ul className="grid gap-3 p-4 md:grid-cols-2">
          {sorted.map((it, i) => {
            const cls = cx('group flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-[15px] transition hover:-translate-y-0.5 hover:shadow-md',
              it.tone === 'red' ? 'border-red-100 bg-gradient-to-r from-red-50/80 to-white hover:border-red-200' : it.tone === 'yellow' ? 'border-amber-100 bg-gradient-to-r from-amber-50/80 to-white hover:border-amber-200' : 'border-blue-100 bg-gradient-to-r from-blue-50/80 to-white hover:border-blue-200');
            const inner = <>
              <span className={cx('grid h-10 w-10 shrink-0 place-items-center rounded-xl text-xl ring-1', it.tone === 'red' ? 'bg-white ring-red-200' : it.tone === 'yellow' ? 'bg-white ring-amber-200' : 'bg-white ring-blue-200')}>{it.emoji}</span>
              <span className="min-w-0 flex-1 text-slate-700">{it.text}</span>
              <LuChevronRight className="shrink-0 text-slate-300 transition group-hover:translate-x-1 group-hover:text-slate-500" />
            </>;
            return <li key={i}>{it.onClick ? <button type="button" onClick={it.onClick} className={cls}>{inner}</button> : <Link to={it.to!} className={cls}>{inner}</Link>}</li>;
          })}
        </ul>
      )}
    </section>
  );
}

/** First name, nicely written: "ALYMBEK KARIMOV" → "Alymbek". */
const firstName = (n?: string | null) => { const f = (n || '').trim().split(/\s+/)[0] || ''; return f === f.toUpperCase() || f === f.toLowerCase() ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : f; };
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
  const greeting = `${hour < 12 ? '☀️ Good morning' : hour < 17 ? '🌤️ Good afternoon' : '🌙 Good evening'}, ${firstName(user?.name)}`;
  const actions = <>
    {can('checkin.submit') && <Link to="/check" className="inline-flex h-10 items-center gap-2 rounded-xl text-sm bg-gradient-to-b from-[#e8bd45] to-[#c99a22] px-4 font-bold text-[#0f1f3a] shadow-lg shadow-black/20 transition hover:brightness-105"><LuTruck /> Check In / Out</Link>}
    {can('pm.inspect') && <Link to="/pm" className="inline-flex h-10 items-center gap-2 rounded-xl text-sm border border-white/20 bg-white/10 px-4 font-semibold text-white backdrop-blur transition hover:bg-white/20"><LuClipboardCheck /> New Inspection</Link>}
    {can('yard.submit') && <Link to="/yard/new" className="inline-flex h-10 items-center gap-2 rounded-xl text-sm border border-white/20 bg-white/10 px-4 font-semibold text-white backdrop-blur transition hover:bg-white/20"><LuClipboardList /> Yard Check</Link>}
  </>;
  return (
    <>
      {!fleet.data && <PageHeader title={greeting} subtitle={<>📅 {today}</>} actions={<>
        {can('checkin.submit') && <LinkButton to="/check" icon={<LuTruck />}>Check In / Out</LinkButton>}
        {can('pm.inspect') && <LinkButton to="/pm" variant="secondary" icon={<LuClipboardCheck />}>New Inspection</LinkButton>}
        {can('yard.submit') && <LinkButton to="/yard/new" variant="secondary" icon={<LuClipboardList />}>Yard Check</LinkButton>}
      </>} />}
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
        if (can('drivers.view') && c.med_expired) todo.push({ emoji: '🩺', tone: 'red', to: '/medical-cards?show=expired', text: <><b>{c.med_expired} medical card{c.med_expired === 1 ? '' : 's'} expired</b></> });
        if (can('documents.view') && c.docs_expired) todo.push({ emoji: '📄', tone: 'red', to: '/documents', text: <><b>{c.docs_expired} document{c.docs_expired === 1 ? '' : 's'} expired</b></> });
        if (can('invoices.view') && c.invoices_to_approve) todo.push({ emoji: '🧾', tone: 'blue', to: '/invoices?status=submitted', text: <><b>{c.invoices_to_approve} invoice{c.invoices_to_approve === 1 ? '' : 's'} to approve</b>{c.invoices_to_approve_cents !== undefined ? ` · ${money(c.invoices_to_approve_cents)}` : ''}</> });
        return (
          <div className="space-y-7">
            {fleet.data && (() => {
              const act = fleetRows.length || 1;
              const shopN = (c.in_shop ?? 0) + (c.oos ?? 0);
              const parts = [
                { label: 'On the road', value: n('out'), color: '#34d399' },
                { label: 'In the yard', value: inYard.length, color: '#38bdf8' },
                { label: 'Parked', value: n('parked'), color: '#a78bfa' },
                { label: 'Shop / OOS', value: shopN, color: c.oos ? '#f87171' : '#fbbf24' },
              ];
              return (
              <section className="relative overflow-hidden rounded-3xl bg-[#0f1f3a] text-white shadow-2xl shadow-slate-900/30">
                <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(900px 380px at 0% -20%, rgba(56,189,248,.22), transparent 60%), radial-gradient(700px 380px at 100% 0%, rgba(212,167,44,.22), transparent 60%), linear-gradient(135deg, #0f1f3a 0%, #16305a 55%, #0b1730 100%)' }} />
                <div className="pointer-events-none absolute inset-0 opacity-[0.06]" style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.7) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.7) 1px, transparent 1px)', backgroundSize: '36px 36px', maskImage: 'linear-gradient(to bottom, black, transparent 85%)' }} />
                <div className="relative p-5 sm:p-7">
                  <div className="flex flex-wrap items-center justify-between gap-6">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-[#e8bd45]">Atlantic Union · Fleet command
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] tracking-wider text-emerald-300 ring-1 ring-emerald-400/30"><span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" /></span>LIVE</span>
                      </div>
                      <h1 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">{greeting}</h1>
                      <p className="mt-1 text-slate-300">📅 {today} · Updates every minute</p>
                      <div className="mt-5 flex flex-wrap gap-2">{actions}</div>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-4 backdrop-blur">
                      <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Fleet right now · {fleetRows.length} active</div>
                      <FleetRing parts={parts} total={parts.reduce((a, p) => a + p.value, 0)} />
                    </div>
                  </div>
                  <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <HeroStat emoji="✅" label="Active trucks" value={fleetRows.length} sub={`${n('parked')} parked / home time`} onClick={() => showActive('all')} active={!inactiveOpen && filter === 'all'} share={1} color="#e8bd45" />
                    <HeroStat emoji="🛣️" label="On the road" value={n('out')} sub="Checked out to drivers" onClick={() => pick('out')} active={!inactiveOpen && filter === 'out'} share={n('out') / act} color="#34d399" />
                    <HeroStat emoji="🅿️" label="In the yard" value={inYard.length} sub={`${ready} ready · ${inYard.length - ready} not ready`} onClick={() => pick('in_yard')} active={!inactiveOpen && filter === 'in_yard'} share={inYard.length / act} color="#38bdf8" />
                    <HeroStat emoji="🔧" label="Shop / OOS" value={<>{c.in_shop}<span className="text-slate-500"> / </span>{c.oos}</>} sub={late ? `${late} late in shop` : 'In shop / out of service'} onClick={() => pick('shop')} active={!inactiveOpen && filter === 'shop'} tone={c.oos ? 'red' : 'default'} share={shopN / act} color={c.oos ? '#f87171' : '#fbbf24'} />
                    <HeroStat emoji="💤" label="Inactive" value={inactive.data?.length ?? '…'} sub={inactive.data?.some((r: any) => r.status === 'sold') ? `${inactive.data.filter((r: any) => r.status === 'sold').length} sold` : 'Not in the fleet list'} onClick={showInactive} active={inactiveOpen} />
                  </div>
                </div>
              </section>
              );
            })()}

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
      <PageHeader title={`👋 Hi, ${firstName(user?.name)}`} />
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
