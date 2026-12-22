// Fuel: gallons each truck used per week (from Samsara) — type the diesel price and every truck's fuel cost is worked out.
import React, { useEffect, useMemo, useState } from 'react';
import { LuChevronLeft, LuChevronRight, LuFuel, LuRefreshCw } from 'react-icons/lu';
import { put } from '../lib/api';
import { useApi } from '../lib/hooks';
import { navigate, useSearchParam } from '../lib/router';
import { Button, Card, Chips, Input, Loadable, Modal, PageHeader, SearchBox, Stat, Table, cx, useToast } from '../components/ui';

const n0 = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
const n1 = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 1 }));
const usd = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
const addDays = (ymd: string, d: number) => { const t = new Date(ymd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const fmtDay = (ymd: string, year = false) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
const weekText = (w: string) => `${fmtDay(w)} – ${fmtDay(addDays(w, 6), true)}`;
const OWN: Record<string, string> = { owned: 'Company', leased: 'Leased', owner_operator: 'Owner-op' };

function GallonsCell({ u, week, onSaved }: { u: any; week: string; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (val: number | null) => {
    setBusy(true);
    try { await put('/api/fuel/gallons', { week, equipment_id: u.equipment_id, gallons: val }); setEdit(false); onSaved(); }
    catch (e: any) { toast?.(e.message || 'Could not save', 'error'); } finally { setBusy(false); }
  };
  if (edit) return (
    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <Input autoFocus inputMode="decimal" className="!h-9 w-24" value={v} placeholder="gallons" onChange={(e) => setV(e.target.value.replace(/[^0-9.]/g, ''))}
        onKeyDown={(e) => { if (e.key === 'Enter' && v) save(Number(v)); if (e.key === 'Escape') setEdit(false); }} />
      <Button size="sm" loading={busy} disabled={!v} onClick={() => save(Number(v))}>Save</Button>
      {u.manual_gallons != null && <Button size="sm" variant="secondary" onClick={() => save(null)}>Use Samsara</Button>}
      <button className="px-1 text-slate-400" onClick={() => setEdit(false)}>✕</button>
    </div>
  );
  return (
    <button className="group text-left" onClick={(e) => { e.stopPropagation(); setV(u.gallons != null ? String(u.gallons) : ''); setEdit(true); }} title="Click to type the gallons">
      {u.gallons != null ? <b className="tabular-nums">{n1(u.gallons)} gal</b> : <span className="text-slate-400">no data</span>}
      <span className="ml-1 text-xs text-blue-600 opacity-70 group-hover:opacity-100">✎</span>
      <div className="text-xs text-slate-500">{u.source === 'manual' ? <>typed in{u.samsara_gallons ? ` · Samsara ${n1(u.samsara_gallons)}` : ''}</> : u.source === 'samsara' ? 'Samsara' : 'tap ✎ to type it'}</div>
    </button>
  );
}

/** One truck: gallons × price = cost, worked out live. */
function UnitFuel({ u, week, price, setPrice, onClose, onSaved }: { u: any; week: string; price: string; setPrice: (v: string) => void; onClose: () => void; onSaved: () => void }) {
  const [g, setG] = useState(u.gallons != null ? String(u.gallons) : '');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const gal = Number(g) > 0 ? Number(g) : null;
  const pr = Number(price) > 0 ? Number(price) : null;
  const total = gal != null && pr != null ? gal * pr : null;
  const changed = gal != null && gal !== u.gallons;
  const save = async () => {
    setBusy(true);
    try { await put('/api/fuel/gallons', { week, equipment_id: u.equipment_id, gallons: gal }); toast?.('Gallons saved'); onSaved(); onClose(); }
    catch (e: any) { toast?.(e.message || 'Could not save', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={<span>⛽ Unit {u.unit_number} — fuel, week of {fmtDay(week)}</span>}
      footer={<>
        <Button variant="secondary" onClick={() => navigate(`/equipment/${u.equipment_id}`)}>Open unit</Button>
        {changed && <Button loading={busy} onClick={save}>Save {gal} gal for this week</Button>}
        <Button variant={changed ? 'secondary' : 'primary'} onClick={onClose}>Done</Button>
      </>}>
      <div className="space-y-4">
        <div className="text-sm text-slate-600">{u.driver ? <>Driver <b>{u.driver}</b> · </> : null}{n0(u.miles)} miles this week{u.mpg ? <> · <b>{u.mpg.toFixed(2)} MPG</b></> : null}{u.idle_hours != null ? ` · idle ${n1(u.idle_hours)} h` : ''}</div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">Gallons</span>
            <Input inputMode="decimal" className="!h-14 !text-2xl font-bold" value={g} placeholder="0" onChange={(e) => setG(e.target.value.replace(/[^0-9.]/g, ''))} />
            <span className="mt-1 block text-xs text-slate-500">{u.source === 'samsara' ? 'from Samsara — you can change it' : u.source === 'manual' ? `typed in${u.samsara_gallons ? ` (Samsara ${n1(u.samsara_gallons)})` : ''}` : 'Samsara has no number — type it'}</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">Price per gallon</span>
            <div className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-2xl font-bold text-slate-400">$</span>
              <Input autoFocus inputMode="decimal" className="!h-14 !pl-8 !text-2xl font-bold" value={price} placeholder="3.750" onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} /></div>
            <span className="mt-1 block text-xs text-slate-500">same price for every truck this week</span>
          </label>
        </div>
        <div className={cx('rounded-2xl p-5 text-center', total != null ? 'bg-blue-50' : 'bg-slate-50')}>
          {total != null ? <>
            <div className="text-lg text-slate-700 tabular-nums">{n1(gal)} gal × ${pr!.toFixed(3)} =</div>
            <div className="mt-1 text-4xl font-extrabold text-blue-800 tabular-nums">{usd(total)}</div>
            {u.miles ? <div className="mt-2 text-sm text-slate-600">{usd(total / u.miles)} per mile · {n0(u.miles)} mi</div> : null}
          </> : <div className="py-3 text-slate-500">{gal == null ? 'Type the gallons' : 'Type the price per gallon'} to see the total</div>}
        </div>
      </div>
    </Modal>
  );
}

export function FuelPage() {
  const [week, setWeek] = useSearchParam('week', '');
  const [own, setOwn] = useSearchParam('own', 'active');
  const [sort, setSort] = useSearchParam('sort', 'gallons');
  const [search, setSearch] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState<any>(null);
  const { data, loading, error, reload } = useApi<any>(`/api/fuel?${week ? `week=${week}&` : ''}${refresh ? `refresh=1&r=${refresh}` : ''}`);
  const w = data?.week || week;
  const isThisWeek = data && data.week === data.this_week;
  const toast = useToast();

  // Diesel price: type it, the totals update at once; it is saved for this week.
  const [price, setPrice] = useState('');
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'err'>('idle');
  useEffect(() => { if (data) { setPrice(data.price != null ? String(data.price) : ''); setSaved('idle'); } }, [data?.week, data?.price]);
  const p = Number(price) > 0 ? Number(price) : null;
  useEffect(() => {
    if (!data) return;
    const cur = data.price != null ? Number(data.price) : null;
    if ((p ?? null) === cur || (price && !p)) return;
    setSaved('saving');
    const t = setTimeout(async () => {
      try { await put('/api/fuel/price', { week: data.week, price: p }); data.price = p; setSaved('saved'); }
      catch (e: any) { setSaved('err'); toast?.(e.message || 'Could not save the price', 'error'); }
    }, 800);
    return () => clearTimeout(t);
  }, [price]);

  const all = data?.units || [];
  const isActive = (u: any) => u.gallons != null || (u.miles || 0) > 0;
  const counts = useMemo(() => ({ active: all.filter(isActive).length, owned: all.filter((u: any) => u.ownership === 'owned').length, leased: all.filter((u: any) => u.ownership !== 'owned').length, all: all.length }), [all]);
  const units = useMemo(() => {
    const s = search.trim().toLowerCase();
    let r = all.filter((u: any) => (own === 'all' || (own === 'active' ? isActive(u) : own === 'owned' ? u.ownership === 'owned' : u.ownership !== 'owned'))
      && (!s || u.unit_number.toLowerCase().includes(s) || (u.driver || '').toLowerCase().includes(s)));
    const by: Record<string, (a: any, b: any) => number> = {
      gallons: (a, b) => (b.gallons ?? -1) - (a.gallons ?? -1),
      mpg: (a, b) => (a.mpg ?? 99) - (b.mpg ?? 99),
      miles: (a, b) => (b.miles ?? -1) - (a.miles ?? -1),
      unit: (a, b) => a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }),
    };
    return [...r].sort(by[sort] || by.gallons);
  }, [all, own, sort, search]);
  const withGal = units.filter((u: any) => u.gallons != null);
  const gal = withGal.reduce((a: number, u: any) => a + u.gallons, 0);
  const milesOfGal = withGal.reduce((a: number, u: any) => a + (u.miles || 0), 0);
  const cost = p != null ? gal * p : null;
  const noData = units.filter((u: any) => u.gallons == null && (u.miles || 0) > 0);

  return (
    <>
      <PageHeader title={<span className="flex items-center gap-2"><LuFuel /> Fuel</span>} subtitle="Gallons of diesel each truck used per week (Monday – Sunday). Type the price per gallon and every truck's cost is calculated."
        actions={
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
            <button className="rounded-lg p-2 hover:bg-slate-100" onClick={() => w && setWeek(addDays(w, -7))} title="Previous week"><LuChevronLeft /></button>
            <span className="min-w-44 px-2 text-center text-sm font-semibold">{w ? weekText(w) : '…'}{isThisWeek && <span className="block text-xs font-normal text-blue-700">this week · so far</span>}</span>
            <button className="rounded-lg p-2 hover:bg-slate-100 disabled:opacity-30" disabled={!!isThisWeek} onClick={() => w && setWeek(addDays(w, 7))} title="Next week"><LuChevronRight /></button>
          </div>} />
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-end gap-4">
              <label className="block">
                <span className="mb-1 block text-sm font-semibold text-slate-700">⛽ Diesel price per gallon — week of {fmtDay(data.week)}</span>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-slate-500">$</span>
                  <Input inputMode="decimal" className="!h-14 w-40 !text-2xl font-bold" placeholder="0.000" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} />
                  <span className="text-sm text-slate-500">/ gal</span>
                </div>
              </label>
              <div className="pb-2 text-sm">
                {saved === 'saving' && <span className="text-slate-500">Saving…</span>}
                {saved === 'saved' && <span className="font-semibold text-emerald-700">✓ Saved for this week</span>}
                {saved === 'idle' && data.price != null && data.price_updated_by && <span className="text-slate-500">Saved by {data.price_updated_by}</span>}
                {!price && data.last_price && <button className="font-semibold text-blue-700" onClick={() => setPrice(String(data.last_price.price))}>Use last price ${data.last_price.price.toFixed(3)} (week of {fmtDay(data.last_price.week)})</button>}
              </div>
            </div>
          </Card>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Total fuel cost" value={cost != null ? usd(cost) : <span className="text-slate-400">enter price</span>} sub={`${withGal.length} trucks with fuel data`} tone="blue" />
            <Stat label="Gallons used" value={`${n0(gal)} gal`} sub={`${n0(milesOfGal)} miles driven`} />
            <Stat label="Average MPG" value={gal && milesOfGal ? (milesOfGal / gal).toFixed(2) : '—'} sub="miles ÷ gallons" />
            <Stat label="Fuel cost per mile" value={cost != null && milesOfGal ? `$${(cost / milesOfGal).toFixed(3)}` : '—'} sub={cost != null && withGal.length ? `avg ${usd(cost / withGal.length)} per truck` : ''} />
          </div>
          {data.samsara.error && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <b>Samsara did not send fuel data{/40[13]/.test(data.samsara.error) ? ' — the Samsara API token needs the “Read Fuel & Energy” permission' : ''}.</b>
            <div className="mt-1 break-words text-xs opacity-80">{data.samsara.error}</div>
            <div className="mt-1 text-xs">You can still type the gallons for each truck (tap ✎).</div>
          </div>}
          <div className="flex flex-wrap items-center gap-2">
            <Chips value={own} onChange={setOwn} options={[{ value: 'active', label: `🚚 Trucks that drove (${counts.active})` }, { value: 'owned', label: `Owned (${counts.owned})` }, { value: 'leased', label: `Leased (${counts.leased})` }, { value: 'all', label: `All trucks (${counts.all})` }]} />
            <Chips value={sort} onChange={setSort} options={[{ value: 'gallons', label: 'Most gallons' }, { value: 'mpg', label: 'Worst MPG' }, { value: 'miles', label: 'Most miles' }, { value: 'unit', label: 'Unit #' }]} />
            <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
              <div className="min-w-0 flex-1 sm:w-72 sm:flex-none"><SearchBox value={search} onChange={setSearch} placeholder="Unit or driver…" /></div>
              <Button size="sm" variant="secondary" className="shrink-0" icon={<LuRefreshCw />} loading={loading && !!data} onClick={() => setRefresh(Date.now())}>Refresh</Button>
            </div>
          </div>
          <Card pad={false}>
            <Table rows={units} onRow={(u: any) => setOpen(u)} empty="No trucks." cols={[
              { key: 'unit_number', header: 'Unit', mobile: 'title', render: (u: any) => <div><b className="text-base">{u.unit_number}</b><div className="text-xs text-slate-500">{[u.year, u.make].filter(Boolean).join(' ') || '—'} · {OWN[u.ownership] || u.ownership}{u.company ? ` · ${u.company}` : ''}</div></div> },
              { key: 'driver', header: 'Driver', render: (u: any) => <span className="text-sm">{u.driver || <span className="text-slate-400">—</span>}</span> },
              { key: 'miles', header: 'Miles', render: (u: any) => <span className="tabular-nums">{n0(u.miles)}</span> },
              { key: 'gallons', header: 'Gallons', render: (u: any) => <GallonsCell u={u} week={data.week} onSaved={reload} /> },
              { key: 'mpg', header: 'MPG', render: (u: any) => u.mpg == null ? '—' : <span className={cx('font-semibold tabular-nums', u.mpg < 5.5 ? 'text-red-600' : u.mpg < 6.5 ? 'text-amber-700' : 'text-emerald-700')}>{u.mpg.toFixed(2)}</span> },
              { key: 'idle', header: 'Idle', render: (u: any) => u.idle_hours == null ? '—' : <span className="tabular-nums">{n1(u.idle_hours)} h</span> },
              { key: 'cost', header: 'Fuel cost', render: (u: any) => u.gallons == null ? '—' : p == null ? <span className="text-xs text-slate-400">enter price</span>
                : <div><b className="tabular-nums text-base">{usd(u.gallons * p)}</b><div className="text-xs text-slate-500">{n1(u.gallons)} × ${p.toFixed(3)}{u.miles ? ` · $${((u.gallons * p) / u.miles).toFixed(2)}/mi` : ''}</div></div> },
            ]} />
          </Card>
          {noData.length > 0 && <p className="text-sm text-amber-800">{noData.length} truck{noData.length > 1 ? 's' : ''} drove but have no fuel data: {noData.map((u: any) => u.unit_number).join(', ')} — tap ✎ to type the gallons.</p>}
          <p className="text-sm font-medium text-blue-800">👆 Tap any truck to see its fuel math (gallons × price = total) and change the gallons.</p>
          <p className="text-xs text-slate-500">Gallons come from Samsara (engine fuel used, Fuel & Energy report). Samsara can still adjust the last ~3 days. Miles come from the odometer. Trucks without Samsara show “no data” — you can type the gallons from the fuel card / receipts. The price is saved per week.</p>
        </div>
      )}</Loadable>
      {open && data && <UnitFuel u={open} week={data.week} price={price} setPrice={setPrice} onClose={() => setOpen(null)} onSaved={reload} />}
    </>
  );
}
