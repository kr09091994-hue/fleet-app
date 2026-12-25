// Driver check-out / check-in (phone-first, target < 60 seconds) and "Report a problem".
import React, { useEffect, useMemo, useState } from 'react';
import { LuCircleCheck, LuPlus, LuSiren, LuTrash2, LuTruck } from 'react-icons/lu';
import { ApiError, get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, label, num, uuid } from '../lib/format';
import { useApi } from '../lib/hooks';
import { submitOrQueue } from '../lib/offline';
import { navigate, useSearchParam } from '../lib/router';
import { Badge, Button, Card, ErrorBox, Field, Input, LinkButton, PageHeader, Segmented, Select, Spinner, Textarea, cx } from '../components/ui';
import { PhotoPicker } from '../components/widgets';

type Photo = { id: string; preview?: string };
type DefectDraft = { key: string; description: string; severity: 'critical' | 'major' | 'minor'; photos: Photo[] };

function useGeo() {
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => { navigator.geolocation?.getCurrentPosition((p) => setPos({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { timeout: 8000, maximumAge: 300_000 }); }, []);
  return pos;
}

// Every check-in and check-out needs a photo of each of these. They go to the Telegram group as soon as the driver presses the button.
export const TRUCK_PHOTOS: [string, string][] = [
  ['Front', 'Whole front of the truck'], ['Driver side', 'Whole left side'], ['Passenger side', 'Whole right side'], ['Back', 'Back of the truck / 5th wheel'],
  ['Windshield', 'Cracks, chips'], ['Mirrors', 'Both main mirrors'], ['Blind spot mirrors', 'Hood / small mirrors'],
  ['Engine', 'Open the hood'], ['Odometer / mileage', 'Dash showing the miles'],
  ['Tire — left steer', 'Front left tire'], ['Tire — right steer', 'Front right tire'],
  ['Tires — left drive', 'All left rear tires'], ['Tires — right drive', 'All right rear tires'],
  ['Shocks', 'Front and rear shocks'], ['Service lines', 'Air lines & electric (glad hands)'], ['Mud flaps', 'All mud flaps'], ['Frame', 'Frame / under the truck'],
  ['Samsara gateway', 'Samsara box under the dash — serial number visible'], ['PrePass', 'PrePass on the windshield — number visible (no PrePass: photo of that spot)'],
];

// Our trailer, when an owner-operator takes it out or brings it back.
export const TRAILER_PHOTOS: [string, string][] = [
  ['Trailer — front', 'Front of the trailer, number visible'], ['Trailer — left side', 'Whole left side'], ['Trailer — right side', 'Whole right side'],
  ['Trailer — rear doors', 'Back doors closed'], ['Seal', 'Seal on the doors, number visible (no seal: photo of the lock)'], ['Inside', 'Open the doors — empty or loaded'],
  ['Trailer tires — left', 'All left tires'], ['Trailer tires — right', 'All right tires'], ['Trailer lights', 'Rear lights on'], ['Landing gear', 'Legs and crank'],
];
const TRAILER_CHECK = ['Lights & reflectors', 'Tires & wheels', 'Brakes / air lines (glad hands)', 'Doors, hinges & seal', 'Landing gear', 'Mud flaps & ICC bumper', 'Floor & walls (inside)'];
type OO = '' | 'trailer' | 'truck' | 'both';
const OO_TEXT: Record<string, { out: string; in: string }> = {
  trailer: { out: 'Taking our trailer with his own truck', in: 'Bringing back / dropping our trailer' },
  truck: { out: 'Taking his own truck out of our yard', in: 'Parking his own truck in our yard' },
  both: { out: 'Taking his own truck + our trailer', in: 'Bringing back his truck + our trailer' },
};

// Our things we may give an owner-operator, and take back later. Same list on Check OUT and Check IN.
export const OO_DEVICES: [string, string, string][] = [
  ['samsara', 'Samsara', 'Serial #'], ['prepass', 'PrePass', 'PrePass #'], ['eld', 'ELD', 'ELD / serial #'],
  ['plate', 'License plate', 'Plate #'], ['folder', 'File folder', 'What is in it'], ['other', 'Other device', 'Serial # (optional)'],
];
const devName = (d: any) => (d.item === 'other' ? d.label || 'Other device' : OO_DEVICES.find((x) => x[0] === d.item)?.[1] || d.item) + (d.number ? ` #${d.number}` : '');
type DevAns = { action: '' | 'give' | 'none' | 'returned' | 'keeps'; number?: string; label?: string };

const FUEL = [{ v: 100, l: 'Full' }, { v: 75, l: '¾' }, { v: 50, l: '½' }, { v: 25, l: '¼' }, { v: 10, l: 'Low' }];

export function CheckInOut() {
  const { user, can } = useAuth();
  const [unitId, setUnitId] = useSearchParam('unit');
  const [mode, setMode] = useSearchParam('mode');
  const [oo, setOo] = useSearchParam('oo');
  const { data: units, loading, reload } = useApi<any[]>('/api/equipment?type=tractor,straight_truck,other');
  const [filter, setFilter] = useState('');
  const isOO = ['trailer', 'truck', 'both'].includes(oo);
  if (unitId) return <CheckForm unitId={unitId} want={mode === 'in' || mode === 'out' ? mode : undefined} oo={(isOO ? oo : '') as OO} onBack={() => setUnitId('')} onSwitch={(m) => setMode(m)} />;
  // Owner-operator: what is he doing?
  if (mode === 'oo') return <OwnerOpChoice onBack={() => setMode('')} onPick={(m, kind) => { setOo(kind); setMode(m); }} />;
  if (isOO && (mode === 'in' || mode === 'out')) return <OwnerOpTruckPick mode={mode} oo={oo as OO} units={units || []} loading={loading} reload={reload}
    onBack={() => { setOo(''); setMode('oo'); }} onPick={(id) => setUnitId(id)} />;
  // Step 1: what is the driver doing?
  if (mode !== 'in' && mode !== 'out') return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Check In / Out" subtitle="What are you doing?" />
      <div className="grid gap-4">
        <button onClick={() => setMode('out')} className="rounded-2xl bg-blue-600 p-6 text-left text-white shadow active:scale-[0.99]">
          <div className="text-3xl font-bold">🚛 Check OUT</div><div className="mt-1 text-blue-100">I'm taking a truck out of the yard</div></button>
        <button onClick={() => setMode('in')} className="rounded-2xl bg-emerald-600 p-6 text-left text-white shadow active:scale-[0.99]">
          <div className="text-3xl font-bold">🅿️ Check IN</div><div className="mt-1 text-emerald-100">I'm bringing a truck back to the yard</div></button>
        <button onClick={() => { setOo(''); setMode('oo'); }} className="rounded-2xl bg-violet-600 p-6 text-left text-white shadow active:scale-[0.99]">
          <div className="text-3xl font-bold">🤝 Owner-operator</div><div className="mt-1 text-violet-100">Owner-operator taking or bringing back our trailer, or his own truck</div></button>
      </div>
      <p className="mt-4 text-center text-sm text-slate-500">You'll take photos of the truck. They go to the Telegram group automatically.</p>
      {!can('checkin.submit') && <p className="mt-4 text-sm text-slate-500">You don't have permission to check units in or out.</p>}
    </div>
  );
  // Step 2: which unit?
  const out = mode === 'out';
  const all = (units || []).filter((u) => !['sold', 'inactive'].includes(u.status));
  // Every unit is listed so the driver can always find his truck: the ones that fit (in the yard for Check OUT,
  // out on the road for Check IN) come first, then all the others.
  const fitsFn = (u: any) => (out ? !u.current_driver : !!u.current_driver);
  const norm = (x: string) => x.toLowerCase().replace(/^0+/, '');
  const q = norm(filter.trim());
  const match = (u: any) => !q || norm(u.unit_number).includes(q) || (u.current_driver || '').toLowerCase().includes(filter.trim().toLowerCase());
  const order = (a: any, b: any) => Number(b.current_driver_id === user?.driverId) - Number(a.current_driver_id === user?.driverId) || a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true });
  const shown = all.filter((u) => fitsFn(u) && match(u)).sort(order);
  const others = all.filter((u) => !fitsFn(u) && match(u)).sort(order);
  return (
    <>
      <button onClick={() => { setMode(''); setFilter(''); }} className="mb-2 text-sm font-medium text-blue-700">← Check in or out</button>
      <div className={cx('mb-3 rounded-2xl p-4 text-white shadow', out ? 'bg-blue-600' : 'bg-emerald-600')}>
        <div className="text-2xl font-bold">{out ? '🚛 Check OUT' : '🅿️ Check IN'}</div>
        <div className="text-sm opacity-90">{out ? 'Which unit are you taking?' : 'Which unit are you bringing back?'}</div>
      </div>
      <Input placeholder="Type the unit number…" value={filter} onChange={(e) => setFilter(e.target.value)} className="mb-3 text-lg" inputMode="search" />
      {loading ? <Spinner /> : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((u) => {
            const mine = u.current_driver_id && u.current_driver_id === user?.driverId;
            const tone = u.status === 'oos' ? 'border-red-300 bg-red-50' : u.status === 'in_shop' ? 'border-amber-300 bg-amber-50' : mine ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-200' : 'border-slate-200 bg-white';
            return (
              <button key={u.id} onClick={() => setUnitId(u.id)} className={cx('rounded-xl border p-4 text-left shadow-sm transition active:scale-[0.98]', tone)}>
                <div className="flex items-center justify-between"><span className="text-2xl font-bold text-slate-900">{u.unit_number}</span><LuTruck className="text-xl text-slate-400" /></div>
                <div className="mt-1 text-xs text-slate-500">{[u.make, u.model].filter(Boolean).join(' ') || label(u.type)}</div>
                <div className="mt-2">
                  {u.status === 'oos' ? <Badge tone="red">Out of service</Badge> : u.status === 'in_shop' ? <Badge tone="yellow">In shop</Badge>
                    : u.status === 'parked' ? <Badge tone="purple">Parked / home time</Badge>
                    : u.current_driver ? <Badge tone={mine ? 'blue' : 'gray'}>{mine ? 'Checked out by you' : `Out · ${u.current_driver}`}</Badge> : <Badge tone="green">Available</Badge>}
                </div>
              </button>
            );
          })}
          {!shown.length && !others.length && <p className="col-span-full py-8 text-center text-sm text-slate-500">No unit matches "{filter}".</p>}
        </div>
      )}
      {!loading && others.length > 0 && (
        <>
          <div className="mb-2 mt-6 text-sm font-semibold text-slate-600">{out ? 'Other units (the app shows them out on the road) — you can still check them OUT' : 'Other units (the app shows them in the yard) — you can still check them IN'} ({others.length})</div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {others.map((u) => (
              <button key={u.id} onClick={() => setUnitId(u.id)} className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-left transition active:scale-[0.98]">
                <div className="flex items-center justify-between"><span className="text-2xl font-bold text-slate-700">{u.unit_number}</span><LuTruck className="text-xl text-slate-300" /></div>
                <div className="mt-1 text-xs text-slate-500">{[u.make, u.model].filter(Boolean).join(' ') || label(u.type)}</div>
                <div className="mt-2">{u.current_driver ? <Badge tone="gray">Out · {u.current_driver}</Badge> : <Badge tone="green">In the yard</Badge>}</div>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function CheckForm({ unitId, want, oo = '', onBack, onSwitch }: { unitId: string; want?: 'in' | 'out'; oo?: OO; onBack: () => void; onSwitch?: (m: 'in' | 'out') => void }) {
  const { user, can } = useAuth();
  const geo = useGeo();
  const [info, setInfo] = useState<any>(null);
  const [loadErr, setLoadErr] = useState<any>(null);
  const [driverId, setDriverId] = useState(user?.driverId || '');
  const onBehalf = can('checkin.viewAll');
  const { data: drivers } = useApi<any[]>(onBehalf ? '/api/drivers?status=active' : null);
  const { data: trailers } = useApi<any[]>('/api/equipment?type=trailer,reefer');
  const [trailerId, setTrailerId] = useState('');
  const needTrailer = oo === 'trailer' || oo === 'both';
  const truckPhotos = oo !== 'trailer';
  const trailerPhotos = needTrailer;
  const [trailerMode, setTrailerMode] = useState<'' | 'trailer' | 'bobtail'>(needTrailer ? 'trailer' : '');
  const [ooCompany, setOoCompany] = useState('');
  const [ooPhone, setOoPhone] = useState('');
  const [seal, setSeal] = useState('');
  const [load_, setLoad] = useState<'' | 'empty' | 'loaded'>('');
  const [newTrailer, setNewTrailer] = useState('');
  const [odo, setOdo] = useState('');
  const [fuel, setFuel] = useState<number | null>(null);
  const [checks, setChecks] = useState<Record<string, { ok: boolean | null; note: string; photos?: Photo[] }>>({});
  const [defects, setDefects] = useState<DefectDraft[]>([]);
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [slots, setSlots] = useState<Record<string, Photo[]>>({});
  const [damage, setDamage] = useState<'' | 'no' | 'yes'>('');
  const [skipPhotos, setSkipPhotos] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const [done, setDone] = useState<any>(null);
  const [clientId] = useState(uuid);
  const [devs, setDevs] = useState<Record<string, DevAns>>({});

  const load = async (drv = driverId) => {
    try {
      const d = await get(`/api/checkin/blockers/${unitId}${drv ? `?driver_id=${drv}` : ''}`);
      setInfo(d);
      setOdo((o) => o || (d.equipment.current_odometer ? String(d.equipment.current_odometer) : ''));
      if (d.checkedOut) {
        setTrailerMode((m) => m || (d.equipment.out_trailer_id ? 'trailer' : 'bobtail'));
        setTrailerId((t) => t || d.equipment.out_trailer_id || '');
      }
      setFuel((f) => f ?? d.equipment.fuel_pct ?? null);
      setChecks((c) => (Object.keys(c).length ? c : Object.fromEntries((oo === 'trailer' ? TRAILER_CHECK : oo === 'both' ? [...d.pretripItems, ...TRAILER_CHECK.map((t) => `Trailer: ${t}`)] : d.pretripItems).map((i: string) => [i, { ok: null, note: '' }]))));
      setOoCompany((x) => x || d.equipment.company || '');
    } catch (e) { setLoadErr(e); }
  };
  useEffect(() => { load(); }, [unitId]);
  useEffect(() => { if (info && driverId) load(driverId); }, [driverId]);

  if (loadErr) return <><PageHeader title="Check In / Out" /><ErrorBox error={loadErr} /><Button variant="secondary" className="mt-3" onClick={onBack}>Back</Button></>;
  if (!info) return <Spinner />;
  const eq = info.equipment;
  // The person decides Check IN or Check OUT; the app's own idea of where the truck is only shows as a note.
  const type: 'out' | 'in' = want ?? (info.checkedOut ? 'in' : 'out');
  const outByOther = type === 'in' && info.checkedOut && eq.out_driver_id !== user?.driverId && !onBehalf;
  const mismatch = want && want !== (info.checkedOut ? 'in' : 'out')
    ? (want === 'in' ? `The app had unit ${eq.unit_number} in the yard. It will now be recorded as checked IN.` : `The app had unit ${eq.unit_number} out on the road. That old trip will be closed and this check-out recorded.`)
    : '';
  const samsaraOdo = eq.current_odometer;
  const odoNum = odo ? Number(odo.replace(/[,\s]/g, '')) : null;
  const unanswered = Object.values(checks).filter((c) => c.ok === null).length;
  const failed = Object.entries(checks).filter(([, c]) => c.ok === false);
  const blocked = type === 'out' && info.blockers.length > 0;

  if (done) {
    const stopped = done.result?.stopped;
    return (
      <div className="mx-auto max-w-md py-8 text-center">
        {stopped ? <LuSiren className="mx-auto text-6xl text-red-600" /> : <LuCircleCheck className="mx-auto text-6xl text-emerald-600" />}
        <h1 className="mt-3 text-2xl font-bold">{done.queued ? 'Saved on your phone' : stopped ? 'Do NOT drive this unit' : type === 'out' ? `Unit ${eq.unit_number} checked out` : `Unit ${eq.unit_number} checked in`}</h1>
        <p className="mt-2 text-slate-600">
          {done.queued ? 'No signal right now. It will be sent automatically when you are back online.'
            : stopped ? 'You reported a critical defect. The unit is now OUT OF SERVICE and the shop has been notified. Pick another unit or contact dispatch.'
              : `${done.result?.defects?.length ? `${done.result.defects.length} damage / problem(s) reported to the shop. ` : 'Thanks — all recorded. '}📷 Photos are being sent to the Telegram group.`}
        </p>
        {done.result?.flags?.some((f: string) => f.startsWith('odometer_jump')) && <p className="mt-2 text-sm text-amber-700">The odometer looked much higher than last time. Dispatch may double-check it.</p>}
        <div className="mt-6 flex flex-col gap-2"><LinkButton to="/" size="lg">Done</LinkButton>{stopped && <Button variant="secondary" size="lg" onClick={onBack}>Pick another unit</Button>}</div>
      </div>
    );
  }

  const submit = async () => {
    setErr(null);
    if (!driverId) { setErr(new Error('Select the driver.')); return; }
    if (!trailerMode) { setErr(new Error('Choose "With trailer" or "Bobtail".')); return; }
    if (needTrailer && trailerMode !== 'trailer') { setErr(new Error('Pick our trailer.')); return; }
    if (oo && ooCompany.trim().length < 2) { setErr(new Error('Write the owner-operator company name.')); return; }
    if (needTrailer && !load_) { setErr(new Error('Is the trailer empty or loaded?')); return; }
    if (trailerMode === 'trailer' && (!trailerId || (trailerId === '__new' && !newTrailer.trim()))) { setErr(new Error('Pick the trailer, or type the trailer number.')); return; }
    if (unanswered) { setErr(new Error(`Answer all ${Object.keys(checks).length} checklist items (${unanswered} left).`)); return; }
    if (odoNum !== null && (!Number.isInteger(odoNum) || odoNum < 0)) { setErr(new Error('Odometer must be a whole number.')); return; }
    const missing = TRUCK_PHOTOS.filter(([s]) => truckPhotos && !(slots[s] || []).length).map(([s]) => s);
    if (!skipPhotos && missing.length) { setErr(new Error(`Take all truck photos first — ${missing.length} missing: ${missing.join(', ')}.`)); return; }
    const missingT = TRAILER_PHOTOS.filter(([s]) => trailerPhotos && !(slots[s] || []).length).map(([s]) => s);
    if (!skipPhotos && missingT.length) { setErr(new Error(`Take all trailer photos first — ${missingT.length} missing: ${missingT.join(', ')}.`)); return; }
    if (oo) {
      const held: any[] = info.devices || [];
      const left = [...held.map((h) => (devs['h:' + h.id]?.action ? '' : devName(h))), ...OO_DEVICES.map(([k, n]) => (devs[k]?.action ? '' : n))].filter(Boolean);
      if (left.length) { setErr(new Error(`Our things (Samsara, PrePass, ELD…): answer each one — ${left.join(', ')}.`)); return; }
      if (devs.other?.action === 'give' && !(devs.other.label || '').trim()) { setErr(new Error('Write what the other device is.')); return; }
    }
    if (!damage) { setErr(new Error('Answer "Any damage on the truck?"')); return; }
    if (damage === 'yes' && !defects.length) { setErr(new Error('Add the damage (what and where) with a photo, or choose "No damage".')); return; }
    for (const d of defects) if (d.description.trim().length < 3) { setErr(new Error('Describe each damage / problem you added (or remove it).')); return; }
    if (damage === 'yes') for (const d of defects) if (!d.photos.length) { setErr(new Error('Take a photo of each damage.')); return; }
    const noPic = failed.filter(([, c]) => !(c.photos || []).length).map(([item]) => item);
    if (!skipPhotos && noPic.length) { setErr(new Error(`Take a photo of each checklist problem — missing: ${noPic.join(', ')}.`)); return; }
    const allDefects = [
      ...failed.map(([item, c]) => ({ description: `${item}${c.note ? ': ' + c.note : ''}`, severity: 'major' as const, category: 'pretrip', photo_ids: (c.photos || []).map((p) => p.id) })),
      ...defects.map((d) => ({ description: d.description.trim(), severity: d.severity, photo_ids: d.photos.map((p) => p.id) })),
    ];
    const held: any[] = info.devices || [];
    const devices = oo ? [
      ...held.map((h) => ({ item: h.item, id: h.id, action: devs['h:' + h.id].action })),
      ...OO_DEVICES.map(([k]) => ({ item: k, action: devs[k].action, number: devs[k].number?.trim() || null, label: k === 'other' ? devs[k].label?.trim() || null : null })),
    ] : undefined;
    const devLine = oo ? (() => {
      const gave = OO_DEVICES.filter(([k]) => devs[k].action === 'give').map(([k]) => devName({ item: k, label: devs[k].label?.trim(), number: devs[k].number?.trim() }));
      const back = held.filter((h) => devs['h:' + h.id].action === 'returned').map(devName);
      const keeps = held.filter((h) => devs['h:' + h.id].action === 'keeps').map(devName);
      return '📦 Our things — ' + [gave.length ? `GAVE him: ${gave.join(', ')}` : '', back.length ? `TOOK BACK: ${back.join(', ')}` : '', keeps.length ? `he STILL HAS: ${keeps.join(', ')}` : '', !gave.length && !back.length && !keeps.length ? 'none' : ''].filter(Boolean).join(' · ');
    })() : '';
    const body = {
      devices,
      type, equipment_id: unitId, driver_id: driverId, trailer_mode: trailerMode,
      trailer_id: trailerMode === 'trailer' && trailerId !== '__new' ? trailerId || null : null,
      trailer_number: trailerMode === 'trailer' && trailerId === '__new' ? newTrailer.trim() : null,
      odometer: oo === 'trailer' ? null : odoNum, odometer_source: oo === 'trailer' ? undefined : odoNum === null ? undefined : samsaraOdo && odoNum === samsaraOdo ? 'samsara' : samsaraOdo ? 'samsara_corrected' : 'driver',
      fuel_pct: oo === 'trailer' ? null : fuel, lat: geo?.lat, lng: geo?.lng, photo_ids: photos.map((p) => p.id),
      notes: [oo ? `🤝 OWNER-OPERATOR — ${OO_TEXT[oo][type]} · Company: ${ooCompany.trim()}${ooPhone.trim() ? ` · Phone: ${ooPhone.trim()}` : ''}` : '',
        devLine, needTrailer ? `Trailer: ${load_ === 'loaded' ? 'LOADED' : 'EMPTY'}${seal.trim() ? ` · Seal # ${seal.trim()}` : ''}` : '', notes].filter(Boolean).join('\n') || null,
      photo_slots: [...(truckPhotos ? TRUCK_PHOTOS : []), ...(trailerPhotos ? TRAILER_PHOTOS : [])].filter(([s]) => (slots[s] || []).length).map(([s]) => ({ slot: s, photo_ids: slots[s].map((p) => p.id) })),
      checklist: Object.entries(checks).map(([item, c]) => ({ item, ok: !!c.ok, ...(c.note ? { note: c.note } : {}) })),
      defects: allDefects, client_id: clientId, occurred_at: new Date().toISOString(),
    };
    setBusy(true);
    try { setDone(await submitOrQueue('/api/checkin', body, `${type === 'out' ? 'Check-out' : 'Check-in'} unit ${eq.unit_number}`)); }
    catch (e) { setErr(e); if (e instanceof ApiError && e.status === 409) load(); }
    finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-xl">
      <button onClick={onBack} className="mb-2 text-sm font-medium text-blue-700">← Change unit</button>
      <div className={cx('mb-4 rounded-2xl p-5 text-white shadow', oo ? 'bg-violet-600' : type === 'out' ? 'bg-blue-600' : 'bg-emerald-600')}>
        <div className="text-sm opacity-80">{oo ? `🤝 Owner-operator · ${OO_TEXT[oo][type]}` : type === 'out' ? 'Pre-trip · Check OUT' : 'Post-trip · Check IN'}</div>
        <div className="text-3xl font-bold">{oo ? 'His truck ' : 'Unit '}{eq.unit_number}</div>
        <div className="text-sm opacity-80">{label(eq.type)} · {label(eq.status)}{type === 'in' && <> · {eq.out_trailer_number ? `Trailer ${eq.out_trailer_number}` : 'Bobtail'}</>}</div>
      </div>

      {blocked && (
        <div className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900">
          <div className="mb-1 flex items-center gap-2 font-bold"><LuSiren /> This unit can't be checked out</div>
          <ul className="list-disc pl-5 text-sm">{info.blockers.map((b: string) => <li key={b}>{b}</li>)}</ul>
          <Button variant="secondary" className="mt-3" onClick={onBack}>Pick another unit</Button>
        </div>
      )}
      {mismatch && <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">ℹ️ {mismatch}</div>}
      {outByOther && <ErrorBox error={{ message: 'This unit is checked out by another driver. Ask dispatch if you need to check it in.' }} />}

      {!blocked && !outByOther && (
        <div className="space-y-4">
          {onBehalf && (
            <Card>
              <Field label="Driver" required hint={!user?.driverId ? 'You are recording this on behalf of a driver.' : undefined}>
                <Select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                  <option value="">Select driver…</option>
                  {(drivers || []).map((d) => <option key={d.id} value={d.id}>{d.name}{d.current_unit ? ` (has ${d.current_unit})` : ''}</option>)}
                </Select>
              </Field>
            </Card>
          )}
          {oo && (
            <Card title="🤝 Owner-operator">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="His company" required><Input value={ooCompany} onChange={(e) => setOoCompany(e.target.value)} placeholder="e.g. ABC Trucking LLC" /></Field>
                <Field label="His phone"><Input inputMode="tel" value={ooPhone} onChange={(e) => setOoPhone(e.target.value)} placeholder="(555) 555-5555" /></Field>
              </div>
            </Card>
          )}
          {oo && <OoDevicesCard type={type} held={info.devices || []} devs={devs} setDevs={setDevs} />}
          <Card>
            <div className="space-y-4">
              <TrailerPicker type={type} mode={trailerMode} setMode={setTrailerMode} trailerId={trailerId} setTrailerId={setTrailerId}
                newTrailer={newTrailer} setNewTrailer={setNewTrailer} trailers={trailers || []} currentTrailerId={eq.out_trailer_id} currentTrailerNumber={eq.out_trailer_number} />
              {needTrailer && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Our trailer is…" required><Segmented value={load_} onChange={(v: any) => setLoad(v)} options={[{ value: 'empty', label: 'Empty' }, { value: 'loaded', label: 'Loaded', tone: 'yellow' }] as any} /></Field>
                  <Field label="Seal number"><Input value={seal} onChange={(e) => setSeal(e.target.value)} placeholder="If sealed" /></Field>
                </div>
              )}
              {oo !== 'trailer' && <>
              <Field label="Odometer (miles)" hint={samsaraOdo ? <>Filled from {eq.samsara_vehicle_id ? 'Samsara' : 'last reading'}{eq.odometer_updated_at ? ` (${ago(eq.odometer_updated_at)})` : ''}: {num(samsaraOdo)}. Correct it if the dash shows different.</> : 'Enter the reading on the dash.'}>
                <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value.replace(/[^\d]/g, ''))} className="text-lg font-semibold" />
              </Field>
              <Field label="Fuel level">
                <div className="grid grid-cols-5 gap-2">
                  {FUEL.map((f) => <button key={f.v} type="button" onClick={() => setFuel(f.v)} className={cx('h-12 rounded-lg border text-sm font-bold', fuel !== null && Math.abs(fuel - f.v) < 13 ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700')}>{f.l}</button>)}
                </div>
              </Field>
              </>}
            </div>
          </Card>

          <Card title={`${type === 'out' ? 'Pre-trip' : 'Post-trip'} checklist`} actions={<button type="button" className="text-sm font-semibold text-blue-700" onClick={() => setChecks(Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { ...v, ok: v.ok === false ? false : true }])))}>All OK</button>}>
            <ul className="space-y-3">
              {Object.entries(checks).map(([item, c]) => (
                <li key={item}>
                  <div className="mb-1.5 text-sm font-medium text-slate-800">{item}</div>
                  <Segmented value={c.ok === null ? '' : c.ok ? 'ok' : 'bad'} onChange={(v) => setChecks({ ...checks, [item]: { ...c, ok: v === 'ok' } })}
                    options={[{ value: 'ok', label: 'OK', tone: 'green' }, { value: 'bad', label: 'Problem', tone: 'red' }] as any} />
                  {c.ok === false && <>
                    <Input className="mt-2" placeholder="What's wrong?" value={c.note} onChange={(e) => setChecks({ ...checks, [item]: { ...c, note: e.target.value } })} />
                    <div className="mt-2 rounded-lg bg-red-50 p-2"><div className="mb-1 text-xs font-semibold text-red-800">📷 Photo of the problem (required)</div>
                      <PhotoPicker value={c.photos || []} onChange={(p) => setChecks((x) => ({ ...x, [item]: { ...x[item], photos: p } }))} label="Photo" max={4} /></div>
                  </>}
                </li>
              ))}
            </ul>
          </Card>

          {trailerPhotos && <SlotPhotos title="📷 Trailer photos" list={TRAILER_PHOTOS} slots={slots} setSlots={setSlots} type={type} />}
          {truckPhotos && <Card title={`📷 Truck photos — ${TRUCK_PHOTOS.filter(([s]) => (slots[s] || []).length).length} of ${TRUCK_PHOTOS.length}`}>
            <p className="mb-3 text-sm text-slate-600">Take a photo of each one. They are sent to the Telegram group as soon as you press {type === 'out' ? 'Check OUT' : 'Check IN'}.</p>
            {onBehalf && !user?.driverId && <label className="mb-3 flex items-center gap-2 rounded-lg bg-slate-50 p-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={skipPhotos} onChange={(e) => setSkipPhotos(e.target.checked)} /> Office: no photos this time (driver not here)</label>}
            <div className="grid gap-3 sm:grid-cols-2">
              {TRUCK_PHOTOS.map(([s, hint]) => {
                const has = (slots[s] || []).length > 0;
                return (
                  <div key={s} className={cx('rounded-lg border p-2', has ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200')}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-sm"><b className="text-slate-900">{has ? '✅' : '⬜'} {s}</b><span className="text-right text-xs text-slate-500">{hint}</span></div>
                    <PhotoPicker value={slots[s] || []} onChange={(p) => setSlots((x) => ({ ...x, [s]: p }))} label="Photo" max={s.startsWith('Tires') ? 6 : 3} />
                  </div>
                );
              })}
            </div>
          </Card>}

          <Card title={oo === 'trailer' ? 'Any damage on our trailer?' : needTrailer ? 'Any damage on the truck or trailer?' : 'Any damage on the truck?'}>
            <div className="space-y-4">
              <Segmented value={damage} onChange={(v: any) => { setDamage(v); if (v === 'yes' && !defects.length) setDefects([{ key: uuid(), description: '', severity: 'major', photos: [] }]); if (v === 'no') setDefects([]); }}
                options={[{ value: 'no', label: '✅ No damage', tone: 'green' }, { value: 'yes', label: '⚠️ Yes — damage', tone: 'red' }] as any} />
              {damage === 'yes' && <>
                {defects.map((d, i) => (
                  <div key={d.key} className="rounded-lg border border-red-200 bg-red-50/40 p-3">
                    <div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold">Damage {i + 1}</span><button type="button" onClick={() => setDefects(defects.filter((x) => x.key !== d.key))} className="text-slate-400 hover:text-red-600"><LuTrash2 /></button></div>
                    <Textarea placeholder="What is damaged and where? e.g. Cracked windshield, passenger side" value={d.description} onChange={(e) => setDefects(defects.map((x) => (x.key === d.key ? { ...x, description: e.target.value } : x)))} />
                    <div className="mt-2"><Segmented value={d.severity} onChange={(v) => setDefects(defects.map((x) => (x.key === d.key ? { ...x, severity: v } : x)))}
                      options={[{ value: 'minor', label: 'Minor' }, { value: 'major', label: 'Major', tone: 'yellow' }, { value: 'critical', label: 'Unsafe', tone: 'red' }] as any} /></div>
                    {d.severity === 'critical' && <p className="mt-1 text-xs font-medium text-red-700">Unsafe = the unit should not be driven. It will be put out of service.</p>}
                    <div className="mt-2"><div className="mb-1 text-xs font-semibold text-red-800">Photo of the damage (required)</div><PhotoPicker value={d.photos} onChange={(p) => setDefects(defects.map((x) => (x.key === d.key ? { ...x, photos: p } : x)))} /></div>
                  </div>
                ))}
                <Button type="button" variant="secondary" icon={<LuPlus />} onClick={() => setDefects([...defects, { key: uuid(), description: '', severity: 'major', photos: [] }])}>Add more damage</Button>
              </>}
              <Field label="Notes (optional)"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={type === 'in' ? 'Anything dispatch or the shop should know' : ''} /></Field>
              <Field label="Extra photos (optional)"><PhotoPicker value={photos} onChange={setPhotos} /></Field>
            </div>
          </Card>

          <ErrorBox error={err} />
          <Button size="lg" className="w-full" variant={type === 'out' ? 'primary' : 'success'} loading={busy} onClick={submit}>
            {oo ? `${type === 'out' ? 'Check OUT' : 'Check IN'} — owner-operator ${eq.unit_number}${needTrailer && trailerId && trailerId !== '__new' ? ` + trailer ${(trailers || []).find((t) => t.id === trailerId)?.unit_number ?? ''}` : ''}` : type === 'out' ? `Check OUT unit ${eq.unit_number}` : `Check IN unit ${eq.unit_number}`}
          </Button>
          <p className="pb-4 text-center text-xs text-slate-500">{user?.driverId ? 'By submitting, you confirm this inspection was done by you.' : `Recorded by ${user?.name} for the selected driver.`}</p>
        </div>
      )}
    </div>
  );
}

export function ReportDefect() {
  const { user } = useAuth();
  const [unitParam] = useSearchParam('unit');
  const { data: units } = useApi<any[]>('/api/equipment');
  const { data: mine } = useApi<any>(user?.driverId ? '/api/checkin/mine' : null);
  const [unit, setUnit] = useState(unitParam);
  const [desc, setDesc] = useState('');
  const [severity, setSeverity] = useState<'critical' | 'major' | 'minor'>('major');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const [done, setDone] = useState<any>(null);
  const [clientId, setClientId] = useState(uuid);
  useEffect(() => { if (!unit && mine?.trip) setUnit(mine.trip.equipment_id); }, [mine]);
  const sorted = useMemo(() => (units || []).filter((u) => !['sold', 'inactive'].includes(u.status)), [units]);

  if (done) return (
    <div className="mx-auto max-w-md py-8 text-center">
      <LuCircleCheck className="mx-auto text-6xl text-emerald-600" />
      <h1 className="mt-3 text-2xl font-bold">{done.queued ? 'Saved on your phone' : 'Problem reported'}</h1>
      <p className="mt-2 text-slate-600">{done.queued ? 'It will be sent when you are back online.' : severity === 'critical' ? 'The unit is now out of service and the shop has been alerted.' : 'The shop has been notified.'}</p>
      <div className="mt-6 flex flex-col gap-2"><LinkButton to="/" size="lg">Done</LinkButton><Button variant="secondary" onClick={() => { setDone(null); setDesc(''); setPhotos([]); setClientId(uuid()); }}>Report another</Button></div>
    </div>
  );

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Report a problem" subtitle="Damage, a breakdown, or anything unsafe" />
      <Card>
        <div className="space-y-4">
          <Field label="Unit" required>
            <Select value={unit} onChange={(e) => setUnit(e.target.value)}><option value="">Select unit…</option>{sorted.map((u) => <option key={u.id} value={u.id}>{u.unit_number} — {label(u.type)}</option>)}</Select>
          </Field>
          <Field label="What's wrong?" required><Textarea rows={4} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Air leak at rear axle, can hear hissing" /></Field>
          <Field label="How serious?">
            <Segmented size="lg" value={severity} onChange={setSeverity} options={[{ value: 'minor', label: 'Minor' }, { value: 'major', label: 'Needs repair', tone: 'yellow' }, { value: 'critical', label: 'UNSAFE', tone: 'red' }] as any} />
          </Field>
          {severity === 'critical' && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Unsafe means the unit must not be driven. It will be marked <b>Out of Service</b> right away and the shop and manager will be alerted.</p>}
          <Field label="📷 Photo of the problem" required hint="Take at least one clear photo so the shop can see the issue."><PhotoPicker value={photos} onChange={setPhotos} /></Field>
          <ErrorBox error={err} />
          <Button size="lg" variant={severity === 'critical' ? 'danger' : 'primary'} className="w-full" loading={busy} disabled={!unit || desc.trim().length < 3 || !photos.length}
            onClick={async () => {
              setBusy(true); setErr(null);
              try { setDone(await submitOrQueue('/api/defects', { equipment_id: unit, description: desc.trim(), severity, photo_ids: photos.map((p) => p.id), client_id: clientId }, 'Defect report')); }
              catch (e) { setErr(e); } finally { setBusy(false); }
            }}>Send report</Button>
          {!photos.length && desc.trim().length >= 3 && <p className="text-center text-xs text-red-600">Add a photo of the problem to send the report.</p>}
        </div>
      </Card>
    </div>
  );
}
export { navigate };

function TrailerPicker({ type, mode, setMode, trailerId, setTrailerId, newTrailer, setNewTrailer, trailers, currentTrailerId, currentTrailerNumber }: {
  type: 'out' | 'in'; mode: '' | 'trailer' | 'bobtail'; setMode: (m: 'trailer' | 'bobtail') => void; trailerId: string; setTrailerId: (v: string) => void;
  newTrailer: string; setNewTrailer: (v: string) => void; trailers: any[]; currentTrailerId?: string | null; currentTrailerNumber?: string | null;
}) {
  // Trailers you can pick: active, not hooked to another truck. On check-in, the trailer already on this truck is included.
  const free = trailers.filter((t) => !['sold', 'inactive'].includes(t.status) && (t.id === currentTrailerId || !t.current_driver));
  const typing = trailerId === '__new';
  return (
    <div className="space-y-2">
      <Field label={type === 'out' ? 'Leaving with' : 'Coming back with'} required>
        <Segmented value={mode} onChange={(v) => setMode(v as any)} size="lg"
          options={[{ value: 'trailer', label: 'With trailer' }, { value: 'bobtail', label: 'Bobtail (no trailer)' }] as any} />
      </Field>
      {type === 'in' && currentTrailerNumber && mode === 'bobtail' && <p className="text-xs text-amber-700">Trailer {currentTrailerNumber} will be marked as dropped (back in the yard).</p>}
      {mode === 'trailer' && (
        <Field label="Trailer" hint={type === 'in' && currentTrailerNumber ? `Left with trailer ${currentTrailerNumber}. Pick a different one if it was swapped.` : 'Not in the list? Choose "Type a trailer number" and it will be added.'}>
          <Select value={trailerId} onChange={(e) => { setTrailerId(e.target.value); if (e.target.value !== '__new') setNewTrailer(''); }}>
            <option value="">Select trailer…</option>
            {free.map((t) => <option key={t.id} value={t.id}>{t.unit_number}{t.trailer_subtype ? ` — ${label(t.trailer_subtype)}` : t.type === 'reefer' ? ' — Reefer' : ''}{t.id === currentTrailerId ? ' (on this truck)' : ''}{t.id !== currentTrailerId && t.yard_spot ? ` · spot ${t.yard_spot}` : ''}{t.load_status === 'loaded' ? ' · LOADED' : t.load_status === 'empty' ? ' · empty' : ''}</option>)}
            <option value="__new">+ Type a trailer number…</option>
          </Select>
          {typing && <Input className="mt-2" autoFocus placeholder="Trailer number, e.g. 5301" value={newTrailer} onChange={(e) => setNewTrailer(e.target.value.toUpperCase())} />}
        </Field>
      )}
    </div>
  );
}

function SlotPhotos({ title, list, slots, setSlots, type }: { title: string; list: [string, string][]; slots: Record<string, Photo[]>; setSlots: React.Dispatch<React.SetStateAction<Record<string, Photo[]>>>; type: 'in' | 'out' }) {
  const n = list.filter(([s]) => (slots[s] || []).length).length;
  return (
    <Card title={`${title} — ${n} of ${list.length}`}>
      <p className="mb-3 text-sm text-slate-600">Take a photo of each one. They go to the Telegram group when you press {type === 'out' ? 'Check OUT' : 'Check IN'}.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {list.map(([s, hint]) => {
          const has = (slots[s] || []).length > 0;
          return (
            <div key={s} className={cx('rounded-lg border p-2', has ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200')}>
              <div className="mb-1 flex items-center justify-between gap-2 text-sm"><b className="text-slate-900">{has ? '✅' : '⬜'} {s}</b><span className="text-right text-xs text-slate-500">{hint}</span></div>
              <PhotoPicker value={slots[s] || []} onChange={(p) => setSlots((x) => ({ ...x, [s]: p }))} label="Photo" max={s.includes('tires') ? 6 : 3} />
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Owner-operator: pick what he is doing (out / in × our trailer / his truck / both). */
function OwnerOpChoice({ onBack, onPick }: { onBack: () => void; onPick: (mode: 'out' | 'in', kind: OO) => void }) {
  const Opt = ({ mode, kind, icon }: { mode: 'out' | 'in'; kind: Exclude<OO, ''>; icon: string }) => (
    <button onClick={() => onPick(mode, kind)} className={cx('rounded-xl border-2 bg-white p-4 text-left shadow-sm transition active:scale-[0.99]', mode === 'out' ? 'border-blue-200 hover:border-blue-500' : 'border-emerald-200 hover:border-emerald-500')}>
      <div className="text-lg font-bold text-slate-900">{icon} {OO_TEXT[kind][mode]}</div>
      <div className="mt-0.5 text-sm text-slate-600">{kind === 'trailer' ? 'Photos of our trailer · seal · empty / loaded' : kind === 'truck' ? 'Photos of his truck' : 'Photos of his truck and our trailer'}</div>
    </button>
  );
  return (
    <div className="mx-auto max-w-xl">
      <button onClick={onBack} className="mb-2 text-sm font-medium text-blue-700">← Back</button>
      <div className="mb-4 rounded-2xl bg-violet-600 p-5 text-white shadow"><div className="text-3xl font-bold">🤝 Owner-operator</div><div className="mt-1 text-violet-100">What is he doing?</div></div>
      <h2 className="mb-2 text-lg font-semibold text-blue-800">🚛 Check OUT — leaving the yard</h2>
      <div className="grid gap-3">
        <Opt mode="out" kind="trailer" icon="📦" />
        <Opt mode="out" kind="truck" icon="🚛" />
        <Opt mode="out" kind="both" icon="🚛📦" />
      </div>
      <h2 className="mb-2 mt-6 text-lg font-semibold text-emerald-800">🅿️ Check IN — coming back to the yard</h2>
      <div className="grid gap-3">
        <Opt mode="in" kind="trailer" icon="📦" />
        <Opt mode="in" kind="truck" icon="🚛" />
        <Opt mode="in" kind="both" icon="🚛📦" />
      </div>
    </div>
  );
}

/** Owner-operator: which is his truck? Pick it, or add it if it is not in the app yet. */
function OwnerOpTruckPick({ mode, oo, units, loading, reload, onBack, onPick }: { mode: 'out' | 'in'; oo: OO; units: any[]; loading: boolean; reload: () => void; onBack: () => void; onPick: (id: string) => void }) {
  const [filter, setFilter] = useState('');
  const [add, setAdd] = useState(false);
  const [f, setF] = useState<any>({ unit_number: '', plate: '', plate_state: '', company: '', make: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const { data: held } = useApi<any[]>('/api/checkin/oo-devices');
  const hasOf = (id: string) => (held || []).filter((d) => d.equipment_id === id);
  const q = filter.trim().toLowerCase();
  const ownerOp = units.filter((u) => u.ownership === 'owner_operator' && !['sold', 'inactive'].includes(u.status))
    .filter((u) => !q || u.unit_number.toLowerCase().includes(q) || (u.company || '').toLowerCase().includes(q) || (u.plate || '').toLowerCase().includes(q) || (u.current_driver || '').toLowerCase().includes(q))
    .sort((a, b) => a.unit_number.localeCompare(b.unit_number, undefined, { numeric: true }));
  const save = async () => {
    setBusy(true); setErr(null);
    try { const { post } = await import('../lib/api'); const r = await post('/api/checkin/owner-op-truck', { ...f, unit_number: f.unit_number.trim() }); reload(); onPick(r.id); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-2xl">
      <button onClick={onBack} className="mb-2 text-sm font-medium text-blue-700">← Owner-operator options</button>
      <div className="mb-3 rounded-2xl bg-violet-600 p-4 text-white shadow">
        <div className="text-sm text-violet-100">🤝 Owner-operator · {mode === 'out' ? 'Check OUT' : 'Check IN'}</div>
        <div className="text-2xl font-bold">{OO_TEXT[oo][mode]}</div>
        <div className="text-sm text-violet-100">Which is his truck?</div>
      </div>
      <Input placeholder="Truck number, company or plate…" value={filter} onChange={(e) => setFilter(e.target.value)} className="mb-3 text-lg" inputMode="search" />
      {loading ? <Spinner /> : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {ownerOp.map((u) => (
            <button key={u.id} onClick={() => onPick(u.id)} className="rounded-xl border border-violet-200 bg-white p-4 text-left shadow-sm transition hover:border-violet-500 active:scale-[0.98]">
              <div className="text-2xl font-bold text-slate-900">{u.unit_number}</div>
              <div className="mt-1 text-xs text-slate-500">{u.company || 'Owner-operator'}{u.plate ? ` · ${u.plate}` : ''}</div>
              <div className="mt-2">{u.current_driver ? <Badge tone="gray">Out · {u.current_driver}</Badge> : <Badge tone="green">In the yard / not out</Badge>}</div>
              {hasOf(u.id).length > 0 && <div className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">📦 Has our: {hasOf(u.id).map(devName).join(', ')}</div>}
            </button>
          ))}
          <button onClick={() => { setAdd(true); setF((x: any) => ({ ...x, unit_number: filter.trim() })); }} className="rounded-xl border-2 border-dashed border-violet-300 bg-violet-50 p-4 text-left text-violet-800 transition hover:border-violet-500">
            <div className="text-xl font-bold">➕ His truck is not in the list</div><div className="mt-1 text-sm">Add it — takes 10 seconds</div>
          </button>
        </div>
      )}
      {add && (
        <Card title="Add his truck" className="mt-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Truck number" required><Input value={f.unit_number} onChange={(e) => setF({ ...f, unit_number: e.target.value })} placeholder="e.g. 4521 or his truck name" /></Field>
            <Field label="Company" required><Input value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} placeholder="His company name" /></Field>
            <Field label="Plate"><Input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value.toUpperCase() })} /></Field>
            <Field label="Plate state"><Input value={f.plate_state} maxLength={2} onChange={(e) => setF({ ...f, plate_state: e.target.value.toUpperCase() })} placeholder="IL" /></Field>
            <Field label="Make" className="sm:col-span-2"><Input value={f.make} onChange={(e) => setF({ ...f, make: e.target.value })} placeholder="Freightliner, Volvo…" /></Field>
          </div>
          <ErrorBox error={err} />
          <div className="mt-3 flex gap-2"><Button loading={busy} disabled={!f.unit_number.trim() || f.company.trim().length < 2} onClick={save}>Add and continue</Button><Button variant="secondary" onClick={() => setAdd(false)}>Cancel</Button></div>
        </Card>
      )}
    </div>
  );
}

/** Owner-operator: our things (Samsara, PrePass, ELD, plate, file folder, other). What he has from before comes first —
 *  take it back or he keeps it. Then each thing: give it now, or None. Same on Check OUT and Check IN. */
function OoDevicesCard({ type, held, devs, setDevs }: { type: 'in' | 'out'; held: any[]; devs: Record<string, DevAns>; setDevs: React.Dispatch<React.SetStateAction<Record<string, DevAns>>> }) {
  const set = (k: string, v: Partial<DevAns>) => setDevs((x) => ({ ...x, [k]: { ...(x[k] || { action: '' }), ...v } as DevAns }));
  const noneRest = () => setDevs((x) => { const y = { ...x }; for (const [k] of OO_DEVICES) if (!y[k]?.action) y[k] = { action: 'none' }; return y; });
  return (
    <Card title="📦 Our things — Samsara, PrePass, ELD, plate, folder" actions={<button type="button" className="text-sm font-semibold text-blue-700" onClick={noneRest}>None for the rest</button>}>
      {held.length > 0 && (
        <div className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
          <div className="mb-2 font-bold text-amber-900">⚠️ He has our things — {type === 'in' ? 'take them back' : 'check them'}</div>
          <ul className="space-y-3">
            {held.map((h) => (
              <li key={h.id}>
                <div className="mb-1 text-sm"><b>{devName(h)}</b> <span className="text-slate-600">· given {ago(h.given_at)}{h.given_by_name ? ` by ${h.given_by_name}` : ''}</span></div>
                <Segmented value={devs['h:' + h.id]?.action || ''} onChange={(v: any) => set('h:' + h.id, { action: v })}
                  options={[{ value: 'returned', label: '✅ Got it back', tone: 'green' }, { value: 'keeps', label: 'He still has it', tone: 'yellow' }] as any} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mb-3 text-sm text-slate-600">{held.length ? 'Giving him anything else now?' : 'What are we giving him?'} Didn't give it → <b>None</b>.</p>
      <ul className="space-y-3">
        {OO_DEVICES.map(([k, name, ph]) => {
          const a = devs[k] || { action: '' };
          return (
            <li key={k} className={cx('rounded-lg border p-2', a.action === 'give' ? 'border-blue-300 bg-blue-50' : a.action === 'none' ? 'border-slate-200 bg-slate-50' : 'border-slate-200')}>
              <div className="mb-1.5 text-sm font-semibold text-slate-800">{name}</div>
              <Segmented value={a.action} onChange={(v: any) => set(k, { action: v })} options={[{ value: 'none', label: 'None' }, { value: 'give', label: '📦 Giving him', tone: 'blue' }] as any} />
              {a.action === 'give' && <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {k === 'other' && <Input placeholder="What device? e.g. Dash camera" value={a.label || ''} onChange={(e) => set(k, { label: e.target.value })} />}
                <Input placeholder={ph} value={a.number || ''} onChange={(e) => set(k, { number: k === 'plate' ? e.target.value.toUpperCase() : e.target.value })} />
              </div>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
