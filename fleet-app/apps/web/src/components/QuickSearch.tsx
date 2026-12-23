// Quick search in the top bar: pick what to search by, type, and every matching truck / trailer pops up
// with all its information (driver, trailer, ELD, PrePass, plate, location, oil, shop) — no scrolling through lists.
import React, { useEffect, useRef, useState } from 'react';
import { LuMapPin, LuPhone, LuSearch, LuX } from 'react-icons/lu';
import { get } from '../lib/api';
import { DRIVER_TYPES, ago, label, miles, phone } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { navigate } from '../lib/router';
import { Badge, StatusBadge, cx } from './ui';

const MODES = [
  { value: 'all', label: 'Everything', ph: 'Unit, ELD serial, PrePass, plate, VIN, driver, phone, email…' },
  { value: 'unit', label: 'Unit #', ph: 'Truck unit number, e.g. 124' },
  { value: 'eld', label: 'ELD', ph: 'ELD / device serial, e.g. G9VC-BM5-E8K or AABL36…' },
  { value: 'prepass', label: 'PrePass', ph: 'PrePass / transponder #, e.g. 777849316' },
  { value: 'plate', label: 'Plate', ph: 'Truck license plate' },
  { value: 'samsara', label: 'Samsara', ph: 'Samsara gateway serial or vehicle ID' },
  { value: 'trailer', label: 'Trailer #', ph: 'Trailer number' },
  { value: 'trailer_plate', label: 'Trailer plate', ph: 'Trailer license plate' },
];

const isTrailer = (r: any) => r.type === 'trailer' || r.type === 'reefer';

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  if (v === null || v === undefined || v === '' || v === false) return null;
  return <div className="flex gap-2 text-xs leading-5"><span className="w-28 shrink-0 text-slate-500">{k}</span><span className="min-w-0 flex-1 break-words text-slate-800">{v}</span></div>;
}

function ResultCard({ r, onOpen }: { r: any; onOpen: () => void }) {
  const tr = isTrailer(r);
  const noDevice = !tr && !r.eld_provider && !r.samsara_vehicle_id && !r.motive_vehicle_id && !r.pt30_serial;
  return (
    <button type="button" onClick={onOpen} className={cx('block w-full border-b border-slate-100 px-4 py-3 text-left hover:bg-blue-50', noDevice && 'bg-red-50')}>
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span className="text-base font-bold text-slate-900">{tr ? 'Trailer ' : ''}{r.unit_number}</span>
        <StatusBadge value={r.out_at || r.hooked_to_unit ? 'out' : r.status} text={r.out_at ? 'Out' : r.hooked_to_unit ? 'In use' : undefined} />
        {r.company && <Badge tone="gray">{r.company === 'Atlantic Union Express' ? 'AU Express' : r.company === 'Atlantic Union' ? 'Atlantic Union' : r.company}</Badge>}
        {r.unit_category && <Badge tone={r.unit_category === 'company' ? 'blue' : 'purple'}>{label(r.unit_category)}</Badge>}
        {noDevice && <Badge tone="red">No ELD device</Badge>}
        {r.open_defects > 0 && <Badge tone="orange">{r.open_defects} defect{r.open_defects > 1 ? 's' : ''}</Badge>}
      </div>
      <div className="grid gap-x-6 sm:grid-cols-2">
        <div>
          {!tr && <Row k="Driver" v={r.driver_name ? <span>{r.driver_name}{r.driver_phone && <a onClick={(e) => e.stopPropagation()} href={`tel:${r.driver_phone}`} className="ml-1 inline-flex items-center gap-0.5 text-blue-700"><LuPhone className="h-3 w-3" />{phone(r.driver_phone)}</a>}{r.driver_type && <span className="ml-1 text-slate-500">· {DRIVER_TYPES[r.driver_type] ?? r.driver_type}</span>}</span> : r.status === 'active' ? 'In yard' : null} />}
          {!tr && <Row k="Driver email" v={r.driver_email && <a onClick={(e) => e.stopPropagation()} href={`mailto:${r.driver_email}`} className="break-all text-blue-700">{r.driver_email}</a>} />}
          {!tr && <Row k="Trailer" v={r.out_at ? (r.trailer_number ? `${r.trailer_number}${r.trailer_plate ? ` · plate ${r.trailer_plate}` : ''}` : 'Bobtail') : null} />}
          {tr && <Row k="Attached to" v={r.hooked_to_unit ? `Truck ${r.hooked_to_unit}${r.hooked_driver ? ` · ${r.hooked_driver}` : ''}` : r.load_status === 'loaded' ? 'In yard — loaded, not usable' : 'In yard (available)'} />}
          {tr && !r.hooked_to_unit && <Row k="Yard spot" v={r.yard_spot && <b>Spot {r.yard_spot}</b>} />}
          {tr && <Row k="Load" v={r.load_status && (r.load_status === 'loaded' ? 'Loaded' : 'Empty')} />}
          {tr && <Row k="Note" v={r.notes} />}
          <Row k="ELD / camera" v={r.eld_provider || (r.samsara_vehicle_id ? 'Samsara' : r.motive_vehicle_id ? 'Motive' : null)} />
          <Row k="Device serial" v={r.eld_serial && <span className="font-mono">{r.eld_serial}</span>} />
          <Row k="PT30 ELD" v={r.pt30_serial && <span className="font-mono">{r.pt30_serial}</span>} />
          <Row k="Samsara gateway" v={r.samsara_gateway_serial && r.samsara_gateway_serial !== r.eld_serial && <span className="font-mono">{r.samsara_gateway_serial}{r.samsara_gateway_model ? ` (${r.samsara_gateway_model})` : ''}</span>} />
          <Row k="Motive ELD" v={r.motive_eld_serial && r.motive_eld_serial !== r.eld_serial && <span className="font-mono">{r.motive_eld_serial}{r.motive_eld_model ? ` (${r.motive_eld_model})` : ''}</span>} />
          <Row k="PrePass" v={r.prepass_id && <span className="font-mono">{r.prepass_id}</span>} />
        </div>
        <div>
          <Row k="Plate" v={r.plate && `${r.plate}${r.plate_state ? ` (${r.plate_state})` : ''}`} />
          <Row k="VIN" v={r.vin && <span className="font-mono">{r.vin}</span>} />
          <Row k="Truck" v={[r.year, r.make, r.model].filter(Boolean).join(' ') || (tr && r.trailer_subtype ? label(r.trailer_subtype) : null)} />
          {!tr && <Row k="Odometer" v={r.current_odometer ? `${miles(r.current_odometer)}${r.odometer_updated_at ? ` · ${ago(r.odometer_updated_at)}` : ''}` : null} />}
          {!tr && <Row k="Oil change" v={r.oil_miles_left != null ? <span className={r.oil_miles_left < 0 ? 'font-semibold text-red-700' : r.oil_miles_left <= 3000 ? 'font-semibold text-amber-700' : ''}>{r.oil_miles_left < 0 ? `OVERDUE ${Math.abs(r.oil_miles_left).toLocaleString()} mi` : `${r.oil_miles_left.toLocaleString()} mi left`}</span> : null} />}
          <Row k="Shop" v={r.shop_name || r.shop_status ? `🔧 ${r.shop_name || 'Shop'}${r.expected_ready ? ` · ready ${String(r.expected_ready).slice(5, 10).replace('-', '/')}` : ''}` : null} />
          <Row k="Location" v={(r.last_location || r.last_lat) && (
            <a onClick={(e) => e.stopPropagation()} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 text-blue-700 hover:underline"
              href={r.last_lat ? `https://www.google.com/maps?q=${r.last_lat},${r.last_lng}` : `https://www.google.com/maps?q=${encodeURIComponent(r.last_location)}`}>
              <LuMapPin className="mt-1 h-3 w-3 shrink-0" />{r.last_location || 'Map'}{r.location_updated_at ? ` · ${ago(r.location_updated_at)}` : ''}</a>)} />
        </div>
      </div>
    </button>
  );
}

export function QuickSearch() {
  const [mode, setMode] = useState('all');
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useDebounced(text.trim(), 200);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!q) { setRows(null); return; }
    let live = true;
    setBusy(true);
    get(`/api/quick-search?by=${mode}&q=${encodeURIComponent(q)}`).then((r: any) => live && setRows(r)).catch(() => live && setRows([])).finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [q, mode]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) { e.preventDefault(); input.current?.focus(); setOpen(true); }
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); };
  }, []);

  const cur = MODES.find((m) => m.value === mode)!;
  const openUnit = (r: any) => { setOpen(false); setText(''); navigate(`/equipment/${r.id}`); };

  return (
    <div ref={box} className="relative min-w-0 flex-1 md:max-w-2xl">
      <div className="flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-200">
        <select value={mode} onChange={(e) => { setMode(e.target.value); setOpen(true); input.current?.focus(); }} aria-label="Search by"
          className="h-10 shrink-0 rounded-l-lg border-r border-slate-200 bg-slate-50 px-2 text-sm font-semibold text-slate-700 outline-none">
          {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
        <LuSearch className="ml-2 h-4 w-4 shrink-0 text-slate-400" />
        <input ref={input} value={text} onChange={(e) => { setText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Enter' && rows?.[0]) openUnit(rows[0]); }}
          placeholder={cur.ph} className="h-10 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none" aria-label="Quick search" />
        {text && <button type="button" onClick={() => { setText(''); input.current?.focus(); }} className="px-2 text-slate-400 hover:text-slate-700" aria-label="Clear"><LuX /></button>}
      </div>
      {open && text.trim() && (
        <div className="absolute left-0 right-0 top-12 z-50 max-h-[75vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl md:-right-24">
          {busy && !rows ? <div className="px-4 py-3 text-sm text-slate-500">Searching…</div>
            : rows && rows.length ? <>
              <div className="sticky top-0 z-10 border-b border-slate-100 bg-slate-50 px-4 py-1.5 text-xs text-slate-500">{rows.length === 12 ? 'Top 12 matches' : `${rows.length} match${rows.length > 1 ? 'es' : ''}`} · searching {cur.label.toLowerCase()} · click to open</div>
              {rows.map((r) => <ResultCard key={r.id} r={r} onOpen={() => openUnit(r)} />)}
            </>
            : rows ? <div className="px-4 py-4 text-sm text-slate-500">Nothing found for “{text.trim()}” in {cur.label}.{mode !== 'all' && <button type="button" className="ml-1 font-semibold text-blue-700" onClick={() => setMode('all')}>Search everything</button>}</div> : null}
        </div>
      )}
    </div>
  );
}
