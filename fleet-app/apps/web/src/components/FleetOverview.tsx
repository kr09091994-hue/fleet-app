import React, { useMemo, useState } from 'react';
import { LuArrowDown, LuArrowUp, LuDownload, LuMapPin } from 'react-icons/lu';
import { ago, dateTime, duration, miles, phone } from '../lib/format';
import { navigate } from '../lib/router';
import { Badge, Card, Chips, SearchBox, StatusBadge, Table, cx } from './ui';
import { useAuth } from '../lib/auth';
import { DriverContactModal } from './DriverContact';

/** Truck with no Samsara / Motive device on file and none reporting: shown in red until it's entered. */
export const noEld = (r: any) => !['trailer', 'reefer'].includes(r.type)
  && (!r.eld_provider || /^(none|other)$/i.test(r.eld_provider))
  && !r.in_samsara && !r.samsara_vehicle_id && !r.motive_vehicle_id && !r.pt30_serial;

export type FleetFilter = 'all' | 'no_eld' | 'cat_company' | 'cat_investor' | 'out' | 'on_road' | 'bobtail' | 'in_yard' | 'yard_ready' | 'yard_not_ready' | 'parked' | 'shop' | 'too_long' | 'oil_due' | 'pm_due' | 'defects' | 'faults' | 'alerts' | 'no_samsara';

export const FLEET_FILTERS: { value: FleetFilter; label: string; test: (r: any) => boolean }[] = [
  { value: 'all', label: 'All units', test: () => true },
  { value: 'out', label: 'Out', test: (r) => r.board_status === 'out' || r.board_status === 'on_road' },
  { value: 'on_road', label: '🛣 On the road, not checked out', test: (r) => r.board_status === 'on_road' },
  { value: 'bobtail', label: 'Out bobtail', test: (r) => r.board_status === 'out' && !r.trailer_number },
  { value: 'in_yard', label: 'In yard', test: (r) => r.board_status === 'in_yard' },
  { value: 'yard_ready', label: 'Ready to use', test: (r) => r.board_status === 'in_yard' && r.yard_ready === true },
  { value: 'yard_not_ready', label: 'In yard, not ready', test: (r) => r.board_status === 'in_yard' && r.yard_ready === false },
  { value: 'parked', label: 'Parked / home time', test: (r) => r.board_status === 'parked' },
  { value: 'shop', label: 'In shop / OOS', test: (r) => r.board_status === 'in_shop' || r.board_status === 'oos' },
  { value: 'too_long', label: 'Out too long', test: (r) => r.too_long },
  { value: 'oil_due', label: 'Oil change due', test: (r) => r.oil_status === 'due_soon' || r.oil_status === 'overdue' },
  { value: 'pm_due', label: 'PM due / overdue', test: (r) => r.pm_status === 'due_soon' || r.pm_status === 'overdue' },
  { value: 'defects', label: 'Open defects', test: (r) => r.open_defects > 0 },
  { value: 'faults', label: 'Fault codes', test: (r) => r.open_faults > 0 },
  { value: 'alerts', label: 'Unreviewed alerts', test: (r) => r.open_alerts > 0 },
  { value: 'no_samsara', label: 'Not in Samsara', test: (r) => !r.in_samsara },
  { value: 'no_eld', label: '🔴 No ELD device', test: (r) => noEld(r) },
  { value: 'cat_company', label: 'Company units', test: (r) => r.unit_category === 'company' },
  { value: 'cat_investor', label: 'Investor units', test: (r) => r.unit_category === 'investor' },
];

const STATUS_TEXT: Record<string, string> = { out: 'Out', on_road: 'On the road', in_yard: 'In yard', parked: 'Parked / home time', in_shop: 'In shop', oos: 'Out of service' };
const OIL_RANK: Record<string, number> = { overdue: 0, due_soon: 1, ok: 2, unknown: 3 };

type SortKey = 'unit_number' | 'board_status' | 'driver_name' | 'location_updated_at' | 'current_odometer' | 'oil_miles_left' | 'open_defects' | 'open_faults' | 'last_check_at';

function natural(a: string, b: string) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); }

export function FleetOverview({ rows, filter, onFilter, onChanged }: { rows: any[]; filter: FleetFilter; onFilter: (f: FleetFilter) => void; onChanged?: () => void }) {
  const [search, setSearch] = useState('');
  const { can } = useAuth();
  const [contact, setContact] = useState<any>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'unit_number', dir: 1 });

  const counts = useMemo(() => Object.fromEntries(FLEET_FILTERS.map((f) => [f.value, rows.filter(f.test).length])), [rows]);
  const shown = useMemo(() => {
    const test = FLEET_FILTERS.find((f) => f.value === filter)?.test ?? (() => true);
    const s = search.trim().toLowerCase();
    const list = rows.filter((r) => test(r) && (!s || [r.unit_number, r.driver_name, r.driver_phone, r.driver_email, r.last_location, r.vin, r.trailer_number, r.last_fault, r.prepass_id, r.eld_serial, r.pt30_serial, r.company, r.eld_provider]
      .some((v) => v && String(v).toLowerCase().includes(s))));
    const { key, dir } = sort;
    return [...list].sort((a, b) => {
      const va = a[key], vb = b[key];
      if (va == null && vb == null) return natural(a.unit_number, b.unit_number);
      if (va == null) return 1; if (vb == null) return -1;
      const c = typeof va === 'number' ? va - vb : natural(String(va), String(vb));
      return c * dir || natural(a.unit_number, b.unit_number);
    });
  }, [rows, filter, search, sort]);

  const H = ({ k, children }: { k: SortKey; children: React.ReactNode }) => (
    <button type="button" className="inline-flex items-center gap-1 uppercase hover:text-slate-800" onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : 1 }))}>
      {children}{sort.key === k && (sort.dir === 1 ? <LuArrowUp /> : <LuArrowDown />)}
    </button>
  );

  const exportCsv = () => {
    const head = ['Unit', 'Status', 'Driver', 'Driver phone', 'Driver email', 'Out since', 'Trailer (blank = bobtail)', 'Location', 'Location updated', 'Odometer', 'Fuel %', 'Oil change', 'Oil miles left', 'PM', 'Open defects', 'Critical defects', 'Fault codes (30d)', 'Last fault', 'Unreviewed alerts', 'Open work orders', 'Last trip', 'Last trip at', 'Last trip driver', 'In Samsara', 'VIN', 'Company', 'Category', 'PrePass / transponder', 'ELD system', 'Device serial', 'PT30 serial'];
    const lines = shown.map((r) => [r.unit_number, STATUS_TEXT[r.board_status], r.driver_name, phone(r.driver_phone), r.driver_email, r.out_at, r.trailer_number, r.shop_visit_id ? `Shop: ${r.shop_name || 'not entered'}${r.expected_ready ? ` (ready by ${String(r.expected_ready).slice(0, 10)})` : ''}` : r.last_location, r.location_updated_at, r.current_odometer, r.fuel_pct, r.oil_status, r.oil_miles_left, r.pm_status,
      r.open_defects, r.critical_defects, r.open_faults, r.last_fault, r.open_alerts, r.open_work_orders, r.last_check_type === 'out' ? 'Checked out' : r.last_check_type === 'in' ? 'Checked in' : '', r.last_check_at, r.last_check_driver, r.in_samsara ? 'Yes' : 'No', r.vin, r.company, r.unit_category, r.prepass_id, r.eld_provider, r.eld_serial, r.pt30_serial]
      .map((v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(','));
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `fleet-overview-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };

  return (
    <Card title={<span>Fleet overview <span className="font-normal text-slate-500">· {shown.length} of {rows.length} units</span></span>} pad={false}
      actions={<button type="button" onClick={exportCsv} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700"><LuDownload /> Export</button>}>
      <div id="fleet-overview" className="space-y-3 border-b border-slate-100 px-4 py-3">
        <Chips value={filter} onChange={onFilter} options={FLEET_FILTERS.map((f) => ({ value: f.value, label: f.label, count: counts[f.value] }))} />
        <div className="max-w-md"><SearchBox value={search} onChange={setSearch} placeholder="Search unit, driver, location, VIN, PrePass, serial…" /></div>
      </div>
      <DriverContactModal driver={contact} unit={contact?.unit} onClose={() => setContact(null)} onDone={() => onChanged?.()} />
      <Table rows={shown} empty="No units match this filter." onRow={(r: any) => navigate(`/equipment/${r.id}`)}
        rowClass={(r: any) => cx(noEld(r) ? 'bg-red-50! border-l-4 border-l-red-600' : r.critical_defects > 0 || r.board_status === 'oos' ? 'border-l-4 border-l-red-500' : r.too_long || r.oil_status === 'overdue' ? 'border-l-4 border-l-amber-400' : '')}
        cols={[
          { key: 'unit_number', header: <H k="unit_number">Unit</H>, mobile: 'title', render: (r: any) => (
            <div><div className="font-semibold text-slate-900">{r.unit_number}</div>
              {noEld(r) && <div className="text-xs font-semibold text-red-700">No ELD device</div>}
              <div className="text-xs text-slate-500">{[r.company === 'Atlantic Union Express' ? 'AU Express' : r.company === 'Atlantic Union' ? 'AU' : r.company, r.unit_category === 'company' ? 'Company' : r.unit_category === 'investor' ? 'Investor' : null, r.eld_provider].filter(Boolean).join(' · ') || (!r.in_samsara ? 'Not in Samsara' : '')}</div>
              {(r.prepass_id || r.prepass_owner) && <div className="font-mono text-[11px] text-slate-400">{r.prepass_owner === 'none' ? 'No PrePass' : `PP ${r.prepass_id && !/own/i.test(r.prepass_id) ? r.prepass_id : ''}${r.prepass_owner === 'driver' ? ' (driver\'s own)' : r.prepass_owner === 'company' ? ' (company)' : ''}`}</div>}
              {r.pt30_serial && <div className="font-mono text-[11px] text-slate-400">PT30 {r.pt30_serial}</div>}</div>) },
          { key: 'board_status', header: <H k="board_status">Status</H>, render: (r: any) => (
            <div><StatusBadge value={r.board_status} text={STATUS_TEXT[r.board_status]} />
              {r.out_at && <div className={cx('mt-0.5 text-xs', r.too_long ? 'font-semibold text-amber-700' : 'text-slate-500')}>{duration(r.hours_out)}</div>}
              {r.board_status === 'on_road' && <div className="mt-0.5 max-w-[180px] text-xs font-semibold text-amber-700">⚠️ Not checked out · GPS {Math.round(r.miles_from_yard)} mi from yard</div>}
              {r.board_status === 'in_yard' && (r.yard_ready === true ? <div className="mt-0.5 text-xs font-semibold text-emerald-700">✅ Ready to use</div>
                : r.yard_ready === false ? <div className="mt-0.5 max-w-[180px] text-xs font-semibold text-amber-700" title={r.yard_note || ''}>⚠️ Not ready{r.yard_note ? `: ${r.yard_note}` : ''}</div>
                : <div className="mt-0.5 text-xs text-slate-400">Ready? not set</div>)}</div>) },
          { key: 'driver_name', header: <H k="driver_name">Driver</H>, render: (r: any) => r.driver_name
            ? <div><div>{r.driver_name}</div>
                {r.driver_phone && <a onClick={(e) => e.stopPropagation()} href={`tel:${r.driver_phone}`} className="block text-xs text-blue-700">{phone(r.driver_phone)}</a>}
                {r.driver_phone2 && <a onClick={(e) => e.stopPropagation()} href={`tel:${r.driver_phone2}`} className="block text-xs text-blue-700">{phone(r.driver_phone2)}</a>}
                {r.driver_email && <a onClick={(e) => e.stopPropagation()} href={`mailto:${r.driver_email}`} className="block max-w-[200px] truncate text-xs text-blue-700" title={r.driver_email}>{r.driver_email}</a>}
                <div className="text-xs text-slate-500">{r.trailer_number ? `Trailer ${r.trailer_number}` : 'Bobtail'}</div>
                {r.driver_id && can('drivers.edit') && <button type="button" onClick={(ev) => { ev.stopPropagation(); setContact({ id: r.driver_id, name: r.driver_name, phone: r.driver_phone, phone2: r.driver_phone2, email: r.driver_email, unit: r.unit_number }); }}
                  className={cx('mt-0.5 block text-xs font-semibold', !r.driver_phone || !r.driver_email ? 'text-amber-700' : 'text-slate-400 hover:text-blue-700')}>{!r.driver_phone && !r.driver_email ? '+ Add phone & email' : !r.driver_phone ? '+ Add phone' : !r.driver_email ? '+ Add email' : '✏️ Edit contact'}</button>}</div>
            : <span className="text-slate-400">—</span> },
          { key: 'location', header: <H k="location_updated_at">Location</H>, render: (r: any) => r.board_status === 'parked' ? (
            <div className="max-w-[220px]"><div className="font-medium">🅿️ {r.parked_where || 'Parked'}</div>
              <div className="text-xs text-slate-500">{r.parked_until ? `Back ${String(r.parked_until).slice(5, 10).replace('-', '/')}` : 'No return date'}{r.parked_reason ? ` · ${r.parked_reason}` : ''}</div></div>
          ) : r.shop_visit_id ? (
            <div className="max-w-[220px]"><div className="font-medium">🔧 {r.shop_name || 'Shop not entered'}</div>
              <div className={cx('text-xs', r.shop_eta_passed ? 'font-semibold text-red-700' : 'text-slate-500')}>{r.expected_ready ? `Ready by ${String(r.expected_ready).slice(5, 10).replace('-', '/')}${r.shop_eta_passed ? ' (late)' : ''}` : 'No ready date'}{r.shop_status ? ` · ${String(r.shop_status).replace(/_/g, ' ')}` : ''}</div></div>
          ) : r.last_location || r.last_lat ? (
            <div className="max-w-[220px]">
              <a onClick={(e) => e.stopPropagation()} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 text-blue-700 hover:underline"
                href={r.last_lat ? `https://www.google.com/maps?q=${r.last_lat},${r.last_lng}` : `https://www.google.com/maps?q=${encodeURIComponent(r.last_location)}`}>
                <LuMapPin className="mt-0.5 shrink-0" /><span className="line-clamp-2">{r.last_location || `${Number(r.last_lat).toFixed(4)}, ${Number(r.last_lng).toFixed(4)}`}</span></a>
              <div className="text-xs text-slate-500">{ago(r.location_updated_at)}</div></div>) : <span className="text-slate-400">—</span> },
          { key: 'current_odometer', header: <H k="current_odometer">Odometer</H>, render: (r: any) => (
            <div><div>{miles(r.current_odometer)}</div>{r.fuel_pct != null && <div className="text-xs text-slate-500">Fuel {r.fuel_pct}%</div>}</div>) },
          { key: 'oil', header: <H k="oil_miles_left">Oil change</H>, render: (r: any) => !r.oil_status ? <span className="text-slate-400">—</span> : (
            <div><StatusBadge value={r.oil_status} text={r.oil_status === 'unknown' ? 'No mileage' : undefined} />
              {r.oil_miles_left != null && <div className={cx('mt-0.5 text-xs', r.oil_miles_left < 0 ? 'font-semibold text-red-700' : 'text-slate-500')}>
                {r.oil_miles_left < 0 ? `${Math.abs(r.oil_miles_left).toLocaleString()} mi over` : `${r.oil_miles_left.toLocaleString()} mi left`}</div>}</div>) },
          { key: 'pm_status', header: 'PM', render: (r: any) => <StatusBadge value={r.pm_status || 'unknown'} text={!r.pm_status || r.pm_status === 'unknown' ? 'No baseline' : undefined} /> },
          { key: 'defects', header: <H k="open_defects">Defects</H>, render: (r: any) => r.open_defects
            ? <Badge tone={r.critical_defects ? 'red' : 'orange'}>{r.open_defects} open{r.critical_defects ? ` · ${r.critical_defects} critical` : ''}</Badge> : <span className="text-slate-400">None</span> },
          { key: 'faults', header: <H k="open_faults">Fault codes</H>, render: (r: any) => r.open_faults ? (
            <div className="max-w-[200px]"><Badge tone="red">{r.open_faults}</Badge>
              {r.last_fault && <div className="mt-0.5 line-clamp-2 text-xs text-slate-600" title={r.last_fault}>{r.last_fault}</div>}</div>)
            : r.last_fault_at ? <span className="text-xs text-slate-500">Last {ago(r.last_fault_at)}</span> : <span className="text-slate-400">None</span> },
          { key: 'last_trip', header: <H k="last_check_at">Last trip</H>, render: (r: any) => r.last_check_at ? (
            <div><div>{r.last_check_type === 'out' ? 'Checked out' : 'Checked in'}</div>
              <div className="text-xs text-slate-500" title={dateTime(r.last_check_at)}>{ago(r.last_check_at)}{r.last_check_driver ? ` · ${r.last_check_driver}` : ''}</div></div>)
            : <span className="text-slate-400">—</span> },
        ]} />
    </Card>
  );
}
