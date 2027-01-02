import React, { useEffect, useMemo, useRef, useState } from 'react';
import { post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, label, num, phone } from '../lib/format';
import { useApi } from '../lib/hooks';
import { Link, navigate } from '../lib/router';
import { Badge, Button, Card, ErrorBox, Field, Input, Loadable, Modal, PageHeader, Select, StatusBadge, Textarea, cx } from '../components/ui';
import { SendToShopModal } from './Shop';
import { TruckRenderer, loadTruckModel, projectPoint, type Cam, type TruckInst } from '../lib/truckGl';
import { grassTile, paintYardFloor, patchTile, type YardGeo } from '../lib/yardArt';
import { buildYardScene } from '../lib/yardScene';

// The lot, in the picture's own pixels (983 × 1280). 119–130: blue numbered spots; 131–138: left row above them;
// 139–153: top row; 154–170: right row. The shop is the building at the bottom; ENTER bottom right, EXIT bottom left.
const W = 983, H = 1280;
type Spot = { n: string; x: number; y: number; w: number; h: number; side: 'L' | 'T' | 'R' };
const LEFT_UP = [163, 199, 235, 270, 307, 344, 382, 420, 460];
const TOP_X = [275, 305, 335, 365, 395, 425, 455, 485, 515, 545, 575, 605, 635, 662, 692, 722];
const RIGHT_Y = [165, 202, 238, 273, 310, 347, 384, 421, 458, 497, 535, 573, 611, 650, 688, 726, 765, 803];
export function spotGeo(n: string): Spot {
  const k = +n;
  if (k <= 130) { const i = k - 119; return { n, x: 57, y: 910 - (i + 1) * 37.5, w: 191, h: 37.5, side: 'L' }; }
  if (k <= 138) { const i = k - 131; return { n, x: 70, y: LEFT_UP[7 - i], w: 182, h: LEFT_UP[8 - i] - LEFT_UP[7 - i], side: 'L' }; }
  if (k <= 153) { const i = k - 139; return { n, x: TOP_X[i], y: 80, w: TOP_X[i + 1] - TOP_X[i], h: 84, side: 'T' }; }
  const i = k - 154; return { n, x: 752, y: RIGHT_Y[i], w: 163, h: RIGHT_Y[i + 1] - RIGHT_Y[i], side: 'R' };
}
const center = (s: Spot) => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 });
const lane = (s: Spot) => s.side === 'L' ? { x: 300, y: center(s).y } : s.side === 'T' ? { x: center(s).x, y: 215 } : { x: 712, y: center(s).y };
export const SHOP = { x: 303, y: 898, w: 362, h: 182 };
const SHOP_DOOR = { x: 484, y: 868 };
export const shopSlot = (i: number) => { const col = i % 4, row = Math.floor(i / 4) % 3; return { x: 312 + col * 88, y: [906, 1032, 968][row], w: 82, h: 40 }; };
const ENTER = [{ x: 795, y: 1265 }, { x: 795, y: 1000 }, { x: 760, y: 880 }];
const EXIT = [{ x: 235, y: 880 }, { x: 170, y: 1000 }, { x: 170, y: 1265 }];
const HUB = { x: 500, y: 640 };
type Pt = { x: number; y: number };

/** Where a unit is drawn: a spot, the shop, or off the lot (road / home / gone). */
/** First word of the driver's name, for the small tag on the map. */
const firstName = (n?: string | null) => String(n || '').trim().split(/\s+/)[0]?.slice(0, 11).toUpperCase() || 'DRIVER';
function locKey(u: any) { return u.place === 'spot' && u.yard_spot ? `spot:${u.yard_spot}` : u.place === 'shop' ? 'shop' : 'away'; }
const isTrailer = (u: any) => u.type === 'trailer' || u.type === 'reefer';

/** The way a truck drives between two places: ENTER from the road, EXIT to the road, lanes between the rows. */
function route(from: string, to: string, shopPos: (id: string) => Pt, id: string): Pt[] {
  const pts: Pt[] = [];
  const at = (k: string, out: boolean): Pt[] => {
    if (k.startsWith('spot:')) { const s = spotGeo(k.slice(5)); return out ? [center(s), lane(s)] : [lane(s), center(s)]; }
    if (k === 'shop') return out ? [shopPos(id), SHOP_DOOR] : [SHOP_DOOR, shopPos(id)];
    return [];
  };
  if (from === 'away') pts.push(...ENTER); else pts.push(...at(from, true));
  pts.push(HUB);
  if (to === 'away') pts.push(...EXIT); else pts.push(...at(to, false));
  return pts;
}
function pointOn(pts: Pt[], t: number): { p: Pt; dx: number } {
  const seg = pts.slice(1).map((b, i) => ({ a: pts[i], b, len: Math.hypot(b.x - pts[i].x, b.y - pts[i].y) }));
  const total = seg.reduce((s, x) => s + x.len, 0) || 1;
  let d = t * total;
  for (const sg of seg) { if (d <= sg.len) { const k = sg.len ? d / sg.len : 0; return { p: { x: sg.a.x + (sg.b.x - sg.a.x) * k, y: sg.a.y + (sg.b.y - sg.a.y) * k }, dx: sg.b.x - sg.a.x }; } d -= sg.len; }
  const last = seg[seg.length - 1]; return { p: pts[pts.length - 1], dx: last ? last.b.x - last.a.x : 0 };
}
const pathLen = (pts: Pt[]) => pts.slice(1).reduce((s, b, i) => s + Math.hypot(b.x - pts[i].x, b.y - pts[i].y), 0);

const SNAP = 'yardmap:v1';
type Ghost = { id: string; unit: string; trailer: boolean; reefer?: boolean; pts: Pt[]; start: number; dur: number };

/** Today's yard check: done or not, with the button to start one and the list of past checks. */
function YardCheckBar() {
  const { can } = useAuth();
  const { data } = useApi<any>(can('yard.submit') || can('yard.view') ? '/api/dashboard' : null, { poll: 120_000 });
  const c = data?.cards;
  if (!c || (!can('yard.submit') && !can('yard.view'))) return null;
  const done = !!c.yard_done_today;
  return (
    <div className={cx('mb-4 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3', done ? 'border-emerald-200 bg-emerald-50' : 'border-amber-300 bg-amber-50')}>
      <span className="text-2xl">{done ? '✅' : '📋'}</span>
      <div className="min-w-0 flex-1 text-[15px]"><b>{done ? "Today's yard check is done" : "Today's yard check is not done yet"}</b>
        <span className="text-slate-600"> · last one {c.last_yard_check ? ago(c.last_yard_check) : 'never'}</span></div>
      {can('yard.view') && <Link to="/yard/checks" className="text-sm font-semibold text-blue-700 hover:underline">📜 Past yard checks</Link>}
      {can('yard.submit') && <Link to="/yard/new" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">{done ? '➕ New yard check' : '📋 Start yard check'}</Link>}
    </div>
  );
}

export function YardMapPage() {
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<any>('/api/yard-map', { poll: 20_000 });
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [now, setNow] = useState(0);
  const [open, setOpen] = useState<any>(null);
  const [is3d, setIs3d] = useState(() => { try { return localStorage.getItem('yard:3d') === '1'; } catch { return false; } });
  const toggle3d = () => setIs3d((v) => { try { localStorage.setItem('yard:3d', v ? '0' : '1'); } catch { /* */ } return !v; });
  const focus = useMemo(() => new URLSearchParams(location.search).get('unit'), []);
  const units: any[] = data?.units ?? [];
  const shopUnits = useMemo(() => units.filter((u) => u.place === 'shop').sort((a, b) => String(a.unit_number).localeCompare(String(b.unit_number), undefined, { numeric: true })), [data]);
  const shopPos = (id: string) => { const i = Math.max(0, shopUnits.findIndex((u) => u.id === id)); const s = shopSlot(i); return { x: s.x + s.w / 2, y: s.y + s.h / 2 }; };

  // Compare with what this browser saw last time: every unit that changed place drives its route.
  useEffect(() => {
    if (!data) return;
    let prev: Record<string, string> | null = null;
    try { prev = JSON.parse(localStorage.getItem(SNAP) || 'null'); } catch { prev = null; }
    const cur: Record<string, string> = {};
    for (const u of units) cur[u.id] = locKey(u);
    if (prev) {
      const t0 = performance.now();
      const moves = units.filter((u) => prev![u.id] && prev![u.id] !== cur[u.id]).slice(0, 12);
      if (moves.length) setGhosts((g) => [...g, ...moves.map((u, i) => {
        const pts = route(prev![u.id], cur[u.id], shopPos, u.id);
        return { id: u.id, unit: u.unit_number, trailer: isTrailer(u), reefer: u.type === 'reefer', pts, start: t0 + i * 900, dur: Math.max(2600, pathLen(pts) / 0.22) };
      })]);
    }
    try { localStorage.setItem(SNAP, JSON.stringify(cur)); } catch { /* private mode */ }
    if (focus && !open) { const u = units.find((x) => x.unit_number === focus || x.id === focus); if (u) setOpen(u); }
  }, [data]);

  useEffect(() => {
    if (!ghosts.length) return;
    let raf = 0;
    const tick = () => {
      const t = performance.now(); setNow(t);
      setGhosts((g) => { const left = g.filter((x) => t < x.start + x.dur + 400); return left.length === g.length ? g : left; });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ghosts.length > 0]);

  const moving = new Set(ghosts.map((g) => g.id));
  const bySpot = new Map<string, any>(units.filter((u) => u.place === 'spot' && u.yard_spot).map((u) => [u.yard_spot, u]));
  const road = units.filter((u) => u.place === 'road' && !isTrailer(u));
  const parked = units.filter((u) => u.place === 'parked');
  const dropped = units.filter((u) => u.place === 'dropped' || (u.place === 'road' && isTrailer(u)));
  const noSpot = units.filter((u) => u.place === 'yard_no_spot');
  const nTrucksYard = units.filter((u) => u.place === 'spot' && !isTrailer(u) && !['inactive', 'sold'].includes(u.status)).length;
  const outInYard = units.filter((u) => u.out_in_yard);
  const nTrailersYard = units.filter((u) => u.place === 'spot' && isTrailer(u)).length;
  const replay = () => { try { localStorage.removeItem(SNAP); } catch { /* */ } const t0 = performance.now();
    setGhosts(units.filter((u) => u.place === 'spot' || u.place === 'shop').slice(0, 10).map((u, i) => { const pts = route('away', locKey(u), shopPos, u.id); return { id: u.id, unit: u.unit_number, trailer: isTrailer(u), reefer: u.type === 'reefer', pts, start: t0 + i * 700, dur: Math.max(2600, pathLen(pts) / 0.22) }; })); };

  return (
    <>
      <PageHeader title="🅿️ Yard" subtitle="Every truck and trailer on its spot. Trucks drive in through ENTER and leave through EXIT when their status changes."
        actions={<div className="flex gap-2"><Button variant={is3d ? 'primary' : 'secondary'} onClick={toggle3d}>{is3d ? '🗺 2D view' : '🧊 3D view'}</Button><Button variant="secondary" onClick={replay}>▶ Show trucks driving in</Button></div>} />
      <YardCheckBar />
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <Card pad={false}>
            <div className="flex flex-wrap gap-2 border-b border-slate-100 px-4 py-2 text-xs">
              <Badge tone="blue">🚛 {nTrucksYard} trucks in yard</Badge><Badge tone="green">{nTrailersYard} trailers in yard</Badge>
              <Badge tone="orange">🔧 {shopUnits.length} in shop</Badge><Badge>🛣️ {road.length} on the road</Badge>
              <span className="ml-auto text-slate-500">Tap a unit for details · updates every 20 s</span>
            </div>
            {is3d ? <Yard3D spots={data.spots} bySpot={bySpot} shopUnits={shopUnits} moving={moving} ghosts={ghosts} now={now} focus={focus} onOpen={setOpen} /> : <div className="relative w-full overflow-hidden rounded-b-xl bg-slate-800">
              <svg viewBox={`0 0 ${W} ${H}`} className="block w-full select-none" style={{ maxHeight: '85vh' }}>
                <YardBackground />
                {data.spots.map((n: string) => {
                  const s = spotGeo(n); const u = bySpot.get(n);
                  if (!u) return <SpotNumber key={n} s={s} />;
                  if (moving.has(u.id)) return null;
                  return <UnitChip key={n} u={u} s={s} focus={focus === u.unit_number} onClick={() => setOpen(u)} />;
                })}
                {shopUnits.map((u, i) => {
                  if (moving.has(u.id)) return null;
                  const s = shopSlot(i);
                  if (i >= 12) return null;
                  return (
                    <g key={u.id} onClick={() => setOpen(u)} className="cursor-pointer">
                      <title>{`${u.unit_number} — ${u.status === 'oos' ? 'out of service' : 'in the shop'}`}</title>
                      <rect x={s.x + 1} y={s.y + 3} width={s.w} height={s.h} rx={8} fill="rgba(0,0,0,.25)" />
                      <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={8} fill="#ffffff" stroke={u.status === 'oos' ? '#dc2626' : '#ea580c'} strokeWidth={2} />
                      <rect x={s.x} y={s.y} width={s.w} height={5} rx={2} fill={u.status === 'oos' ? '#dc2626' : '#f97316'} />
                      <text x={s.x + s.w / 2} y={s.y + 22} textAnchor="middle" fontSize={15} fontWeight={800} fill="#0f172a">{u.unit_number}</text>
                      <text x={s.x + s.w / 2} y={s.y + 34} textAnchor="middle" fontSize={8.5} fontWeight={800} letterSpacing={0.5} fill={u.status === 'oos' ? '#b91c1c' : '#c2410c'}>{u.status === 'oos' ? 'OUT OF SERVICE' : 'IN SHOP'}</text>
                    </g>
                  );
                })}
                {shopUnits.length > 12 && <text x={SHOP.x + SHOP.w - 8} y={SHOP.y + SHOP.h - 6} textAnchor="end" fontSize={14} fill="#fff" fontWeight={700}>+{shopUnits.length - 12} more</text>}
                {ghosts.map((g) => {
                  const t = Math.min(1, Math.max(0, (now - g.start) / g.dur));
                  if (now < g.start) return null;
                  const { p, dx } = pointOn(g.pts, t);
                  return (
                    <g key={g.id + g.start} transform={`translate(${p.x} ${p.y})`} style={{ pointerEvents: 'none' }}>
                      <rect x={-34} y={-17} width={68} height={34} rx={17} fill="#fde047" stroke="#111827" strokeWidth={2} />
                      <g transform={`translate(-12 0)${dx > 0 ? ' scale(-1 1)' : ''}`}><text x={0} y={8} textAnchor="middle" fontSize={22}>{g.trailer ? '📦' : '🚛'}</text></g>
                      <text x={16} y={6} textAnchor="middle" fontSize={13} fontWeight={800} fill="#111827">{g.unit}</text>
                    </g>
                  );
                })}
              </svg>
            </div>}
          </Card>
          <div className="space-y-4">
            <SideList title="🛣️ On the road" empty="No trucks out." items={road} onOpen={setOpen} render={(u) => <>{u.driver_name}{u.trailer_unit ? ` · trailer ${u.trailer_unit}` : ' · bobtail'}</>} />
            <SideList title="🏠 Parked / home time" empty="None." items={parked} onOpen={setOpen} render={(u) => u.parked_where || 'Home time'} />
            <SideList title="📍 Trailers off the lot" empty="All trailers are in the yard." items={dropped} onOpen={setOpen} render={(u) => u.attached_truck_unit ? `On truck ${u.attached_truck_unit}` : u.drop_location || 'Dropped outside'} />
            {outInYard.length > 0 && <SideList title="🔑 Checked out, still in yard" empty="" items={outInYard} onOpen={setOpen} render={(u) => <>{u.driver_name} · spot {u.yard_spot}{u.out_at ? ` · out ${ago(u.out_at)}` : ''}</>} />}
            {noSpot.length > 0 && <SideList title="⚠️ In yard, no free spot" empty="" items={noSpot} onOpen={setOpen} render={() => 'All spots are taken'} />}
            <Card title="Legend"><div className="space-y-1.5 text-xs text-slate-600">
              <div className="flex items-center"><span className="mr-2 inline-flex h-4 w-8 overflow-hidden rounded border border-slate-300 bg-white"><span className="w-1.5" style={{ background: '#3b82f6' }} /></span>Truck in yard, ready</div>
              <div className="flex items-center"><span className="mr-2 inline-flex h-4 w-8 overflow-hidden rounded border border-slate-300 bg-white"><span className="w-1.5" style={{ background: '#f97316' }} /></span>Truck in yard — NOT READY</div>
              <div className="flex items-center"><span className="mr-2 inline-flex h-4 w-8 overflow-hidden rounded border border-slate-300 bg-white"><span className="w-1.5" style={{ background: '#22c55e' }} /></span>Trailer — EMPTY</div>
              <div className="flex items-center"><span className="mr-2 inline-flex h-4 w-8 overflow-hidden rounded border border-slate-300 bg-white"><span className="w-1.5" style={{ background: '#f59e0b' }} /></span>Trailer — LOADED</div>
              <div className="flex items-center"><span className="mr-2 inline-flex h-4 w-8 overflow-hidden rounded border border-slate-300 bg-white"><span className="w-1.5" style={{ background: '#9ca3af' }} /></span>INACTIVE / SOLD unit on our spot (faded)</div>
              <div><span className="mr-2 inline-block h-3 w-5 rounded border-2 border-orange-600 bg-orange-100 align-middle" />In the shop</div>
            </div></Card>
          </div>
        </div>
      )}</Loadable>
      <UnitPopup unit={open} spots={data?.spots ?? []} bySpot={bySpot} canEdit={can('equipment.edit')} onClose={() => setOpen(null)} onMoved={() => { setOpen(null); reload(); }} />
    </>
  );
}

/** Small, quiet spot number on an empty stall (at the outer end, so it never looks like a unit). */
function SpotNumber({ s }: { s: Spot }) {
  const c = center(s);
  if (s.side === 'T') return <text x={c.x} y={s.y + 16} textAnchor="middle" fontSize={10} fontWeight={700} fill="rgba(226,232,240,.45)" transform={`rotate(-90 ${c.x} ${s.y + 16})`}>{s.n}</text>;
  return s.side === 'L'
    ? <text x={s.x + 10} y={c.y + 4} fontSize={11} fontWeight={700} fill="rgba(226,232,240,.45)">{s.n}</text>
    : <text x={s.x + s.w - 10} y={c.y + 4} textAnchor="end" fontSize={11} fontWeight={700} fill="rgba(226,232,240,.45)">{s.n}</text>;
}

/** The lot, top-down: asphalt, painted stalls, one-way driving loop (ENTER → around → EXIT), the shop, street and trees. */
export function YardBackground() {
  const trees: Pt[] = [
    ...[90, 210, 330, 450, 570, 690, 810, 920].map((x) => ({ x, y: 32 })),
    ...[170, 320, 470, 620, 770, 920].map((y) => ({ x: 22, y })), ...[170, 320, 470, 620, 770, 920].map((y) => ({ x: 961, y })),
  ];
  const stall = { stroke: '#e2e8f0', strokeOpacity: 0.75, strokeWidth: 2.5 };
  const L = spotGeo('119'), Ltop = spotGeo('130');
  // the one-way loop: in at ENTER (right), up the right aisle, across the top, down the left aisle, out at EXIT (left)
  const loop = 'M795 1190 L795 990 L712 900 L712 215 L300 215 L300 900 L230 990 L170 1190';
  return (
    <g>
      <defs>
        <linearGradient id="ym-grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4f7f45" /><stop offset="1" stopColor="#3f6b38" /></linearGradient>
        <linearGradient id="ym-roof" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e2e8f0" /><stop offset="1" stopColor="#b6c0cc" /></linearGradient>
        <radialGradient id="ym-tree"><stop offset="0" stopColor="#4d8b3f" /><stop offset="1" stopColor="#2c5a26" /></radialGradient>
        <filter id="ym-soft" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="3" floodOpacity=".35" /></filter>
      </defs>
      <rect width={W} height={H} fill="url(#ym-grass)" />
      {trees.map((t, i) => <g key={i}><circle cx={t.x + 3} cy={t.y + 4} r={21} fill="rgba(0,0,0,.18)" /><circle cx={t.x} cy={t.y} r={21} fill="url(#ym-tree)" /></g>)}
      {/* street */}
      <rect x={0} y={1206} width={W} height={10} fill="#d1d5db" />
      <rect x={0} y={1216} width={W} height={64} fill="#4b5563" />
      <line x1={0} x2={W} y1={1248} y2={1248} stroke="#facc15" strokeWidth={3} strokeDasharray="28 22" />
      {/* asphalt lot + two driveways */}
      <rect x={60} y={990} width={230} height={218} fill="#30353c" />
      <rect x={680} y={990} width={240} height={218} fill="#30353c" />
      <rect x={48} y={72} width={877} height={928} rx={18} fill="#30353c" stroke="#94a3b8" strokeWidth={4} />
      {/* grass island in front of the shop */}
      <rect x={292} y={1098} width={388} height={100} rx={26} fill="#5d9447" stroke="#cbd5e1" strokeWidth={3} />
      {/* driving loop: faint lane band + dashed arrows */}
      <path d={loop} fill="none" stroke="rgba(255,255,255,.045)" strokeWidth={70} strokeLinejoin="round" />
      <path d={loop} fill="none" stroke="#facc15" strokeOpacity={0.55} strokeWidth={3} strokeDasharray="18 16" strokeLinejoin="round" />
      {[[712, 560, 0], [506, 215, -90], [300, 560, 180]].map(([x, y, r], i) => (
        <path key={'ch' + i} d="M-12 8 L0 -6 L12 8" transform={`translate(${x} ${y}) rotate(${r})`} fill="none" stroke="#facc15" strokeOpacity={0.8} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {/* stall rows */}
      <rect x={L.x} y={Ltop.y} width={L.w} height={L.y + L.h - Ltop.y} fill="rgba(96,165,250,.10)" />
      {Array.from({ length: 13 }, (_, i) => { const y = 910 - i * 37.5; return <line key={'b' + i} x1={L.x} x2={L.x + L.w} y1={y} y2={y} {...stall} />; })}
      {LEFT_UP.map((y) => <line key={'l' + y} x1={70} x2={252} y1={y} y2={y} {...stall} />)}
      {TOP_X.map((x) => <line key={'t' + x} x1={x} x2={x} y1={80} y2={164} {...stall} />)}
      {RIGHT_Y.map((y) => <line key={'r' + y} x1={752} x2={915} y1={y} y2={y} {...stall} />)}
      {/* the shop */}
      <g filter="url(#ym-soft)">
        <rect x={SHOP.x} y={SHOP.y} width={SHOP.w} height={SHOP.h} rx={6} fill="url(#ym-roof)" stroke="#64748b" strokeWidth={2} />
      </g>
      {Array.from({ length: 4 }, (_, i) => <rect key={'door' + i} x={SHOP.x + 22 + i * 88} y={SHOP.y - 5} width={62} height={7} rx={2} fill="#475569" />)}
      {Array.from({ length: 12 }, (_, i) => { const b = shopSlot(i); return <rect key={'bay' + i} x={b.x} y={b.y} width={b.w} height={b.h} rx={8} fill="none" stroke="#94a3b8" strokeDasharray="5 5" strokeWidth={1.5} />; })}
      <g transform={`translate(${SHOP.x + SHOP.w / 2} ${SHOP.y - 22})`}>
        <rect x={-62} y={-13} width={124} height={24} rx={12} fill="#f97316" />
        <text y={4} textAnchor="middle" fontSize={13} fontWeight={900} letterSpacing={1.5} fill="#fff">TRUCK SHOP</text>
      </g>
      {/* ENTER / EXIT */}
      <g transform="translate(170 1030)"><rect x={-52} y={-18} width={104} height={34} rx={17} fill="#dc2626" /><text y={6} textAnchor="middle" fontSize={17} fontWeight={900} letterSpacing={1.5} fill="#fff">EXIT ↓</text></g>
      <g transform="translate(795 1030)"><rect x={-58} y={-18} width={116} height={34} rx={17} fill="#16a34a" /><text y={6} textAnchor="middle" fontSize={17} fontWeight={900} letterSpacing={1.5} fill="#fff">ENTER ↑</text></g>
      {[[80, 120], [900, 120]].map(([x, y]) => <g key={'lp' + x}><circle cx={x} cy={y} r={9} fill="rgba(253,224,71,.18)" /><circle cx={x} cy={y} r={4} fill="#fde68a" /></g>)}
    </g>
  );
}

export function UnitChip({ u, s, focus, onClick }: { u: any; s: Spot; focus: boolean; onClick: () => void }) {
  const trailer = isTrailer(u);
  const inactive = ['inactive', 'sold'].includes(u.status);
  const loaded = trailer && u.load_status === 'loaded';
  // One accent colour per state: amber = loaded, green = empty trailer, blue = truck, orange = truck not ready, grey = inactive.
  const accent = inactive ? '#9ca3af' : trailer ? (loaded ? '#f59e0b' : '#22c55e') : u.out_in_yard ? '#7c3aed' : u.yard_ready === false ? '#f97316' : '#3b82f6';
  const tag = inactive ? { t: u.status === 'sold' ? 'SOLD' : 'INACTIVE', bg: '#e5e7eb', fg: '#4b5563' }
    : trailer ? (loaded ? { t: 'LOADED', bg: '#fef3c7', fg: '#92400e' } : u.load_status === 'empty' ? { t: 'EMPTY', bg: '#dcfce7', fg: '#166534' } : null)
      : u.out_in_yard ? { t: `OUT · ${firstName(u.driver_name)}`, bg: '#ede9fe', fg: '#5b21b6' }
      : u.yard_ready === false ? { t: 'NOT READY', bg: '#ffedd5', fg: '#9a3412' } : null;
  const c = center(s);
  const vertical = s.side === 'T';
  const x = s.x + 3, y = s.y + 3, w = s.w - 6, h = s.h - 6;
  const roomy = !vertical && w >= 120;
  const tagW = tag ? tag.t.length * 6.6 + 14 : 0;
  return (
    <g onClick={onClick} className="cursor-pointer">
      <title>{`Spot ${s.n} · ${trailer ? 'Trailer' : 'Truck'} ${u.unit_number}${tag ? ` · ${tag.t}` : ''}`}</title>
      {focus && <rect x={s.x - 3} y={s.y - 3} width={s.w + 6} height={s.h + 6} rx={9} fill="none" stroke="#facc15" strokeWidth={5}><animate attributeName="opacity" values="1;0.2;1" dur="1.2s" repeatCount="indefinite" /></rect>}
      <rect x={x} y={y + 2} width={w} height={h} rx={6} fill="rgba(0,0,0,.28)" />
      <rect x={x} y={y} width={w} height={h} rx={6} fill={inactive ? '#e2e8f0' : '#ffffff'} stroke={inactive ? '#94a3b8' : '#cbd5e1'} strokeWidth={1} strokeDasharray={inactive ? '4 3' : undefined} />
      {/* coloured strip on the left (top for vertical spots) */}
      {vertical ? <rect x={x} y={y} width={w} height={5} rx={2} fill={accent} /> : <rect x={x} y={y} width={5} height={h} rx={2} fill={accent} />}
      {roomy ? (
        <>
          <text x={x + 14} y={y + h / 2 + 5.5} fontSize={15} fontWeight={800} fill={inactive ? '#64748b' : '#0f172a'}>{u.unit_number}</text>
          {String(u.unit_number).length <= 7 && <text x={x + w - (tag ? tagW + 12 : 8)} y={y + h / 2 + 4} textAnchor="end" fontSize={9.5} fontWeight={700} fill="#94a3b8">#{s.n}</text>}
          {tag && <>
            <rect x={x + w - tagW - 6} y={y + h / 2 - 9} width={tagW} height={18} rx={9} fill={tag.bg} />
            <text x={x + w - 6 - tagW / 2} y={y + h / 2 + 3.5} textAnchor="middle" fontSize={10} fontWeight={800} letterSpacing={0.4} fill={tag.fg}>{tag.t}</text>
          </>}
        </>
      ) : (
        <g transform={vertical ? `rotate(-90 ${c.x} ${c.y})` : undefined}>
          <text x={c.x} y={c.y + 5} textAnchor="middle" fontSize={vertical ? 13 : 13} fontWeight={800} fill={inactive ? '#4b5563' : '#0f172a'}>{u.unit_number}</text>
        </g>
      )}
    </g>
  );
}

function SideList({ title, items, empty, render, onOpen }: { title: string; items: any[]; empty: string; render: (u: any) => React.ReactNode; onOpen: (u: any) => void }) {
  return (
    <Card title={<span>{title} <span className="font-normal text-slate-500">· {items.length}</span></span>} pad={false}>
      {!items.length ? <p className="px-4 py-3 text-sm text-slate-500">{empty}</p> : (
        <ul className="max-h-72 divide-y divide-slate-100 overflow-auto">
          {items.map((u) => <li key={u.id}><button type="button" onClick={() => onOpen(u)} className="flex w-full items-baseline gap-2 px-4 py-2 text-left text-sm hover:bg-slate-50">
            <b className="shrink-0">{u.unit_number}</b><span className="truncate text-slate-600">{render(u)}</span></button></li>)}
        </ul>)}
    </Card>
  );
}

function UnitPopup({ unit: u, spots, bySpot, canEdit, onClose, onMoved }: { unit: any; spots: string[]; bySpot: Map<string, any>; canEdit: boolean; onClose: () => void; onMoved: () => void }) {
  const [spot, setSpot] = useState('');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  // Status change right from the map: the truck then drives its route (spot ↔ shop, out through EXIT, in through ENTER).
  const [act, setAct] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [when, setWhen] = useState('');
  const [shop, setShop] = useState<'in_shop' | 'oos' | null>(null);
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  useEffect(() => { setSpot(u?.yard_spot || ''); setErr(null); setAct(null); setNote(''); setWhen(today()); }, [u?.id]);
  if (!u) return null;
  const pick = (a: string) => { setErr(null); setNote(''); setWhen(today()); if (a === 'in_shop' || a === 'oos') { setShop(a); return; } if (a === 'ready') { change('ready'); return; } setAct(a); };
  const change = async (a: string) => {
    setBusy(true); setErr(null);
    try {
      if (a === 'ready' || a === 'not_ready') await post(`/api/equipment/${u.id}/yard`, { ready: a === 'ready', note: note.trim() || null });
      else if (a === 'parked') await post(`/api/equipment/${u.id}/status`, { status: 'parked', reason: note.trim() || 'Home time', parked_where: note.trim() || null });
      else await post(`/api/equipment/${u.id}/status`, { status: a, reason: note.trim(), effective_date: when || null });
      onMoved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const STATUS_BTNS: [string, string, boolean][] = [
    ['ready', '✅ In yard — ready', !(u.place === 'spot' && u.yard_ready === true && u.status === 'active')],
    ['not_ready', '⚠️ In yard — not ready', true],
    ['in_shop', '🔧 In shop', u.status !== 'in_shop'],
    ['oos', '⛔ Out of service', u.status !== 'oos'],
    ['parked', '🏠 Parked / home time', u.status !== 'parked'],
    ['inactive', 'Inactive (left us)', u.status !== 'inactive'],
    ['sold', 'Sold', u.status !== 'sold'],
  ];
  const trailer = isTrailer(u);
  const where = u.place === 'spot' ? (u.out_in_yard ? `Spot ${u.yard_spot} · in the yard — still with ${u.driver_name} (checked out)` : `Spot ${u.yard_spot}`) : u.place === 'shop' ? `In the shop${u.shop_name ? ` — ${u.shop_name}` : ''}` : u.place === 'parked' ? `Parked / home time${u.parked_where ? ` — ${u.parked_where}` : ''}`
    : u.place === 'road' ? (trailer ? `On truck ${u.attached_truck_unit}` : u.gps_road ? `On the road — GPS ${Math.round(u.miles_from_yard)} mi away${u.last_location ? `, ${u.last_location}` : ''}${u.gps_at ? ` (${ago(u.gps_at)})` : ''} · not checked out` : `On the road with ${u.driver_name}`) : u.place === 'dropped' ? `Dropped: ${u.drop_location}` : u.place === 'yard_no_spot' ? 'In yard — no free spot' : 'Not in the yard';
  const canMove = canEdit && (u.place === 'spot' || u.place === 'yard_no_spot' || u.place === 'off');
  const move = async (to: string | null) => {
    setBusy(true); setErr(null);
    try { await post('/api/yard-map/move', { equipment_id: u.id, spot: to }); onMoved(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${trailer ? 'Trailer' : 'Truck'} ${u.unit_number}`}
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={() => navigate(`/equipment/${u.id}`)}>Open unit page</Button></>}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2"><StatusBadge value={u.status} />
          {!trailer && u.unit_category && <Badge tone={u.unit_category === 'company' ? 'blue' : u.unit_category === 'investor' ? 'purple' : 'gray'}>{label(u.unit_category)}</Badge>}
          {u.company && <span className="text-slate-500">{u.company}</span>}</div>
        <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs font-semibold uppercase text-slate-500">Where</div><div className="text-base font-semibold">{where}</div>
          {u.place === 'road' && u.gps_road && <div className="text-xs text-slate-500">Last seen {u.last_location || 'away'} · {ago(u.location_updated_at)}. Check it out to a driver so the app knows who has it.</div>}
          {u.place === 'road' && !trailer && u.out_at && <div className="text-xs text-slate-500">Out since {ago(u.out_at)}{u.last_location ? ` · last seen ${u.last_location}` : ''}</div>}</div>
        {u.driver_name && <div>Driver: <b>{u.driver_name}</b>{u.driver_phone && <> · <a className="text-blue-700" href={`tel:${u.driver_phone}`}>{phone(u.driver_phone)}</a></>}</div>}
        {!trailer && u.trailer_unit && <div>Pulling trailer <b>{u.trailer_unit}</b></div>}
        {trailer && <div>Load: <b>{u.load_status === 'loaded' ? 'Loaded' : u.load_status === 'empty' ? 'Empty' : '—'}</b>{u.plate ? ` · plate ${u.plate} ${u.plate_state || ''}` : ''}</div>}
        {!trailer && <div className="flex items-baseline justify-between gap-2 rounded-lg bg-blue-50 px-3 py-2"><span>Current mileage</span><span className="text-right">{u.current_odometer != null ? <b className="text-lg tabular-nums">{num(u.current_odometer)} mi</b> : <span className="text-slate-400">no reading</span>}{u.odometer_updated_at && <span className="block text-xs text-slate-500">updated {ago(u.odometer_updated_at)}</span>}</span></div>}
        {!trailer && u.oil_miles_left != null && <div>Oil change: <b className={u.oil_miles_left < 0 ? 'text-red-700' : u.oil_miles_left <= 3000 ? 'text-amber-700' : ''}>{u.oil_miles_left < 0 ? `overdue ${num(-u.oil_miles_left)} mi` : `${num(u.oil_miles_left)} mi left`}</b></div>}
        {u.place === 'spot' && !trailer && u.yard_ready != null && <div>{u.yard_ready ? '✅ Ready to use' : `⚠️ Not ready${u.yard_note ? ` — ${u.yard_note}` : ''}`}</div>}
        {canEdit && !trailer && <div className="rounded-lg border border-slate-200 p-3">
          <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Change status — the truck drives there on the map</div>
          <div className="grid grid-cols-2 gap-2">
            {STATUS_BTNS.map(([k, t, on]) => <button key={k} type="button" disabled={!on || busy} onClick={() => pick(k)}
              className={cx('rounded-lg border px-2 py-2 text-left text-sm font-semibold', act === k ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white hover:bg-slate-50', !on && 'cursor-not-allowed opacity-40')}>{t}</button>)}
          </div>
          {act && <div className="mt-3 space-y-2">
            <Field label={act === 'not_ready' ? 'What does it need?' : act === 'parked' ? 'Where is it parked / why' : act === 'sold' ? 'Sold to / note' : 'Why is it leaving?'} required={act !== 'parked'}>
              <Textarea rows={2} value={note} onChange={(e: any) => setNote(e.target.value)} placeholder={act === 'not_ready' ? 'e.g. needs tires, no keys' : act === 'parked' ? 'e.g. driver home time in Chicago' : 'e.g. owner operator quit'} /></Field>
            {(act === 'inactive' || act === 'sold') && <Field label={act === 'sold' ? 'Date sold' : 'Inactive since'}><Input type="date" value={when} max={today()} onChange={(e: any) => setWhen(e.target.value)} /></Field>}
            <div className="flex gap-2"><Button onClick={() => change(act)} disabled={busy || (act !== 'parked' && note.trim().length < 3)}>Save & move truck</Button><Button variant="secondary" onClick={() => setAct(null)}>Cancel</Button></div>
          </div>}
        </div>}
        {canMove && <Field label="Move to spot" hint="If someone is on that spot, the two units swap places.">
          <div className="flex gap-2">
            <Select value={spot} onChange={(e: any) => setSpot(e.target.value)} className="flex-1">
              <option value="">— pick a spot —</option>
              {spots.map((n) => { const o = bySpot.get(n); return <option key={n} value={n}>{`Spot ${n}${o && o.id !== u.id ? ` — ${isTrailer(o) ? 'trailer' : 'truck'} ${o.unit_number} (swap)` : o?.id === u.id ? ' — here now' : ' — free'}`}</option>; })}
            </Select>
            <Button onClick={() => spot && move(spot)} disabled={busy || !spot || spot === u.yard_spot}>Move</Button>
          </div>
        </Field>}
        {canEdit && ['inactive', 'sold'].includes(u.status) && u.place === 'spot' && <button type="button" className="text-xs font-semibold text-red-700" onClick={() => move(null)}>Take it off the yard (not parked with us)</button>}
        {canEdit && ['inactive', 'sold'].includes(u.status) && u.place === 'off' && <p className="text-xs text-slate-500">Inactive and not on the map. If it is parked in our yard, pick its spot above.</p>}
        <ErrorBox error={err} />
      </div>
      {shop && <SendToShopModal open unit={u} status={shop} onClose={() => setShop(null)} onDone={() => { setShop(null); onMoved(); }} />}
    </Modal>
  );
}

// ───────────────────────────── 3D view (CSS 3D, no extra library) ─────────────────────────────
// The flat map is the floor; every truck / trailer / the shop walls / trees stand up from it as real boxes.
// Labels float above each unit and always turn to face you. Drag left / right (or use the buttons) to turn the yard.

type Face = { bg: string; border?: string; children?: React.ReactNode };

const TREES: Pt[] = [
  ...[90, 210, 330, 450, 570, 690, 810, 920].map((x) => ({ x, y: 32 })),
  ...[170, 320, 470, 620, 770, 920].map((y) => ({ x: 22, y })), ...[170, 320, 470, 620, 770, 920].map((y) => ({ x: 961, y })),
  ...[330, 420, 545, 640].map((x) => ({ x, y: 1150 })),
];
const POLES: [number, number, number][] = [[80, 118, 45], [903, 118, 135], [36, 420, 0], [937, 420, 180], [36, 760, 0], [937, 760, 180], [270, 960, -90], [700, 960, -90]];
const DOORS = Array.from({ length: 4 }, (_, i) => ({ x: SHOP.x + 22 + i * 88, w: 62 }));
/** Everything the ground painter needs, from the same numbers the 2D map uses. */
function yardGeo(): YardGeo {
  const L = spotGeo('119'), Ltop = spotGeo('130');
  const stalls: [number, number, number, number][] = [
    ...Array.from({ length: 13 }, (_, i) => { const y = 910 - i * 37.5; return [L.x, y, L.x + L.w, y] as [number, number, number, number]; }),
    ...LEFT_UP.map((y) => [70, y, 252, y] as [number, number, number, number]),
    ...TOP_X.map((x) => [x, 80, x, 164] as [number, number, number, number]),
    ...RIGHT_Y.map((y) => [752, y, 915, y] as [number, number, number, number]),
  ];
  const spots = Array.from({ length: 52 }, (_, i) => spotGeo(String(119 + i)));
  return {
    W, H, lot: { x: 48, y: 72, w: 877, h: 928, r: 18 }, drives: [{ x: 60, y: 990, w: 230, h: 218 }, { x: 680, y: 990, w: 240, h: 218 }],
    island: { x: 292, y: 1098, w: 388, h: 100, r: 26 }, shop: SHOP, slots: Array.from({ length: 12 }, (_, i) => shopSlot(i)), stalls, spots,
    loop: [[795, 1190], [795, 990], [712, 900], [712, 215], [300, 215], [300, 900], [230, 990], [170, 1190]],
    arrows: [[712, 560, 0], [506, 215, -90], [300, 560, 180]], enter: { x: 795, y: 1065 }, exit: { x: 170, y: 1065 },
    street: { y: 1216, h: 64 }, walk: { y: 1204, h: 12 }, blueRow: { x: L.x, y: Ltop.y, w: L.w, h: L.y + L.h - Ltop.y }, trees: TREES, shopWall: 58,
  };
}
let grassUrl = '', patchUrl = '';
/** A box standing on the floor: footprint x,y,w,d (map pixels), height h. */
function Box3({ x, y, w, d, h, top, side, front, onClick, title, children }: {
  x: number; y: number; w: number; d: number; h: number; top: Face; side: Face; front?: Face; onClick?: () => void; title?: string; children?: React.ReactNode;
}) {
  const f = (css: React.CSSProperties, face: Face, key: string) => <div key={key} style={{ position: 'absolute', background: face.bg, borderBottom: face.border, boxSizing: 'border-box', backfaceVisibility: 'visible', ...css }}>{face.children}</div>;
  const fr = front ?? side;
  return (
    <div title={title} onClick={onClick} style={{ position: 'absolute', left: x, top: y, width: w, height: d, transformStyle: 'preserve-3d', cursor: onClick ? 'pointer' : undefined }}>
      {f({ left: 0, top: 0, width: w, height: d, transform: `translateZ(${h}px)` }, top, 'top')}
      {f({ left: 0, top: d, width: w, height: h, transformOrigin: 'top', transform: 'rotateX(90deg)' }, fr, 'front')}
      {f({ left: 0, top: -h, width: w, height: h, transformOrigin: 'bottom', transform: 'rotateX(-90deg)' }, fr, 'back')}
      {f({ left: w, top: 0, width: h, height: d, transformOrigin: 'left', transform: 'rotateY(-90deg)' }, side, 'right')}
      {f({ left: -h, top: 0, width: h, height: d, transformOrigin: 'right', transform: 'rotateY(90deg)' }, side, 'left')}
      {children}
    </div>
  );
}

const shade = (hex: string, k: number) => { const n = parseInt(hex.slice(1), 16); const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k))); return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`; };

function unitLook(u: any) {
  const trailer = isTrailer(u);
  const inactive = ['inactive', 'sold'].includes(u.status);
  const loaded = trailer && u.load_status === 'loaded';
  const accent = inactive ? '#9ca3af' : trailer ? (loaded ? '#f59e0b' : '#22c55e') : u.out_in_yard ? '#7c3aed' : u.yard_ready === false ? '#f97316' : '#3b82f6';
  const tag = inactive ? (u.status === 'sold' ? 'SOLD' : 'INACTIVE') : trailer ? (loaded ? 'LOADED' : u.load_status === 'empty' ? 'EMPTY' : '') : u.out_in_yard ? `OUT · ${firstName(u.driver_name)}` : u.yard_ready === false ? 'NOT READY' : '';
  return { trailer, inactive, accent, tag };
}

/** Where a tractor sits inside a footprint: centre, heading (0 = nose right, π/2 = nose down) and length. */
function truckPlace(x: number, y: number, w: number, d: number, cabAt: 'right' | 'left' | 'bottom', ratio = 2.75) {
  const horiz = cabAt !== 'bottom';
  const spotL = horiz ? w : d, spotW = horiz ? d : w;
  const W2 = Math.max(18, spotW - 6);
  const L = Math.min(spotL - 6, W2 * ratio);
  if (cabAt === 'right') return { x: x + w - 3 - L / 2, y: y + d / 2, heading: 0, len: L };
  if (cabAt === 'left') return { x: x + 3 + L / 2, y: y + d / 2, heading: Math.PI, len: L };
  return { x: x + w / 2, y: y + d - 3 - L / 2, heading: Math.PI / 2, len: L };
}

/** A truck (cab + chassis) or a trailer (long box) inside a footprint. `cabAt` = which end faces the driving lane. */
function Vehicle3({ u, x, y, w, d, cabAt, onClick, gl }: { u: any; x: number; y: number; w: number; d: number; cabAt: 'right' | 'left' | 'bottom'; onClick: () => void; gl?: boolean }) {
  const { trailer, inactive, accent, tag } = unitLook(u);
  const title = `${trailer ? 'Trailer' : 'Truck'} ${u.unit_number}${tag ? ' · ' + tag : ''}`;
  const op = inactive ? 0.75 : 1;
  // Real 3D model drawn by WebGL on top: here only an invisible spot you can tap.
  if (gl) return <div title={title} onClick={onClick} style={{ position: 'absolute', left: x, top: y, width: w, height: d, cursor: 'pointer' }} />;
  if (trailer) {
    const box = { x: x + 3, y: y + 3, w: w - 6, d: d - 6 };
    return <div style={{ opacity: op, transformStyle: 'preserve-3d' }}><Box3 {...box} h={34} title={title} onClick={onClick}
      top={{ bg: '#f8fafc' }} side={{ bg: '#dfe4ea', border: `6px solid ${accent}` }} front={{ bg: '#cfd6de', border: `6px solid ${accent}` }} /></div>;
  }
  // A real-looking tractor (Freightliner Cascadia shape): bumper, grille + headlights, sloped hood, raked windshield,
  // cab, tall sleeper with roof fairing, fuel tanks, mirrors, frame with fifth wheel, 3 axles. Built nose-to-the-right
  // in its own space, then turned so the nose faces the driving lane.
  const horiz = cabAt !== 'bottom';
  const spotL = horiz ? w : d, spotW = horiz ? d : w;
  const W = Math.max(18, spotW - 6);                 // truck width
  const L = Math.min(spotL - 6, W * 2.9);             // truck length (a tractor is ~2.9x as long as it is wide)
  const angle = cabAt === 'right' ? 0 : cabAt === 'left' ? 180 : 90;
  const ox = horiz ? (cabAt === 'right' ? x + w - 3 - L : x + 3) : x + (w - L) / 2;
  const oy = horiz ? y + (d - W) / 2 : y + d - 3 - L / 2 - W / 2;
  const k = W / 30;                                    // scale heights with the truck size
  const body = accent, top = shade(accent, 1.12), dark = shade(accent, 0.72);
  const X = (fromFront: number) => L - fromFront * L;  // x of a point measured from the nose
  const grille = `linear-gradient(180deg, #fef9c3 0 15%, transparent 15% 85%, #fef9c3 85%) 72% 0 / 24% 100% no-repeat, linear-gradient(180deg, transparent 0 30%, #d1d5db 30% 70%, transparent 70%) 40% 0 / 4% 100% no-repeat, repeating-linear-gradient(90deg, #111827 0 3px, #6b7280 3px 5px)`;
  const glass = 'linear-gradient(90deg, #0f172a, #334155 60%, #64748b)';
  const part = (fx1: number, fx2: number, bw: number, h: number, look: { top: string; side: string; front?: string }, z = 0, key?: string) => {
    const x1 = X(fx2), len = (fx2 - fx1) * L, ww = W * bw;
    const el = <Box3 key={key} x={x1} y={(W - ww) / 2} w={len} d={ww} h={h * k} title={title} onClick={onClick}
      top={{ bg: look.top }} side={{ bg: look.side }} front={{ bg: look.front ?? look.side }} />;
    return z ? <div key={key} style={{ transformStyle: 'preserve-3d', transform: `translateZ(${z * k}px)` }}>{el}</div> : el;
  };
  // a slanted panel from (nose distance f1, height z1) to (f2, z2), full width
  const slope = (f1: number, z1: number, f2: number, z2: number, bg: string, bw = 1) => {
    const x1 = X(f1), x2 = X(f2), ww = W * bw;
    const a = Math.min(x1, x2), b = Math.max(x1, x2), za = x1 < x2 ? z1 : z2, zb = x1 < x2 ? z2 : z1;
    const len = Math.hypot(b - a, (zb - za) * k), ang = Math.atan2((zb - za) * k, b - a) * 180 / Math.PI;
    return <div onClick={onClick} title={title} style={{ position: 'absolute', left: a, top: (W - ww) / 2, width: len, height: ww, background: bg, transformOrigin: 'left center',
      transform: `translateZ(${za * k}px) rotateY(${-ang}deg)`, backfaceVisibility: 'visible', cursor: 'pointer' }} />;
  };
  // a flat panel painted on both sides of the truck (windows, stripes), from nose distance f1..f2 and height z1..z2
  const sideDecal = (f1: number, f2: number, z1: number, z2: number, bg: string, key: string) => <div key={key} style={{ transformStyle: 'preserve-3d' }}>
    {[-0.6, W + 0.6].map((yy) => <div key={yy} onClick={onClick} title={title} style={{ position: 'absolute', left: X(f2), top: yy, width: (f2 - f1) * L, height: (z2 - z1) * k, background: bg, borderRadius: 2,
      transformOrigin: 'top', transform: `translateZ(${z1 * k}px) rotateX(90deg)`, backfaceVisibility: 'visible', cursor: 'pointer' }} />)}
  </div>;
  const wheel = (f: number, key: string) => <div key={key} style={{ transformStyle: 'preserve-3d' }}>
    {[0, 1].map((side) => <Box3 key={side} x={X(f + 0.055)} y={side ? W - W * 0.2 : -W * 0.04} w={0.11 * L} d={W * 0.24} h={11 * k} title={title} onClick={onClick}
      top={{ bg: '#111827' }} side={{ bg: 'radial-gradient(circle, #9ca3af 0 22%, #1f2937 24% 100%)' }} front={{ bg: 'radial-gradient(circle, #d1d5db 0 25%, #111827 27% 100%)' }} />)}
  </div>;
  return (
    <div style={{ opacity: op, transformStyle: 'preserve-3d' }}>
      <div style={{ position: 'absolute', left: ox, top: oy, width: L, height: W, transformStyle: 'preserve-3d', transform: `rotateZ(${angle}deg)`, transformOrigin: 'center' }}>
        {/* ground shadow */}
        <div style={{ position: 'absolute', left: -2, top: -2, width: L + 4, height: W + 4, borderRadius: 6, background: 'rgba(0,0,0,.35)', filter: 'blur(2px)' }} />
        {wheel(0.14, 'w1')}{wheel(0.74, 'w2')}{wheel(0.87, 'w3')}
        {part(0.38, 1, 0.56, 8, { top: '#1f2937', side: '#111827' }, 3, 'frame')}
        <div style={{ position: 'absolute', left: X(0.84), top: W / 2 - W * 0.2, width: W * 0.4, height: W * 0.4, borderRadius: 999, background: 'radial-gradient(circle, #374151, #0b0f19)', transform: `translateZ(${11.5 * k}px)` }} />
        {part(0, 0.035, 1, 10, { top: '#e5e7eb', side: '#cbd5e1', front: '#94a3b8' }, 0, 'bumper')}
        {part(0.025, 0.25, 0.92, 17, { top: body, side: grille, front: dark }, 2, 'hood')}
        {slope(0.03, 19, 0.25, 26, `linear-gradient(90deg, ${top}, ${body})`, 0.92)}
        {part(0.25, 0.35, 1, 26, { top: dark, side: dark, front: `linear-gradient(90deg, ${dark}, ${body})` }, 0, 'cab-low')}
        {part(0.35, 0.42, 1, 42, { top, side: dark, front: `linear-gradient(90deg, ${dark}, ${body})` }, 0, 'cab')}
        {slope(0.25, 26, 0.35, 42, glass, 0.97)}
        {sideDecal(0.28, 0.37, 26, 38, 'linear-gradient(135deg, #0f172a, #475569)', 'door-window')}
        {sideDecal(0.38, 0.4, 14, 34, '#1e293b', 'door-gap')}
        {part(0.25, 0.55, 1.02, 13, { top: '#e2e8f0', side: '#94a3b8', front: 'linear-gradient(90deg, #cbd5e1, #f1f5f9 50%, #94a3b8)' }, 1, 'tanks')}
        {part(0.42, 0.64, 1, 50, { top, side: dark, front: `linear-gradient(90deg, ${dark}, ${body} 40%, ${dark})` }, 0, 'sleeper')}
        {slope(0.355, 42, 0.42, 50, `linear-gradient(90deg, ${body}, ${top})`, 1)}
        {sideDecal(0.5, 0.57, 30, 37, '#1e293b', 'sleeper-window')}
        {sideDecal(0.42, 0.64, 13, 15, '#e2e8f0', 'stripe')}
        {[0, 1].map((side) => <div key={'m' + side} style={{ position: 'absolute', left: X(0.27), top: side ? W + 1 : -6 * k, width: 3 * k, height: 5 * k, background: '#e5e7eb', transform: `translateZ(${33 * k}px)` }} />)}
        {[0, 1].map((side) => <div key={'mm' + side} style={{ position: 'absolute', left: X(0.27), top: side ? W + 1 : -6 * k, width: 3 * k, height: 5 * k, background: '#9ca3af', transform: `translateZ(${33 * k}px) rotateY(-90deg)`, transformOrigin: 'left', }} />)}
        {[0, 1, 2, 3, 4].map((i) => <div key={'l' + i} style={{ position: 'absolute', left: X(0.365), top: W * (0.2 + i * 0.15), width: 2, height: 2.5, background: '#f59e0b', borderRadius: 2, transform: `translateZ(${42.5 * k}px)` }} />)}
      </div>
    </div>
  );
}

/** Floating name tag above a unit that always faces the camera. */
function Tag3({ x, y, z, rot, tilt, text, sub, color, onClick, focus }: { x: number; y: number; z: number; rot: number; tilt: number; text: string; sub?: string; color: string; onClick: () => void; focus?: boolean }) {
  return (
    <div onClick={onClick} style={{ position: 'absolute', left: x, top: y, transformStyle: 'preserve-3d', transform: `translateZ(${z}px) rotateZ(${-rot}deg) rotateX(${-tilt}deg)`, cursor: 'pointer' }}>
      <div style={{ transform: 'translate(-50%, -100%)', whiteSpace: 'nowrap', background: '#fff', border: `2px solid ${focus ? '#facc15' : color}`, borderRadius: 999, padding: '1px 9px', fontSize: 15, fontWeight: 800, color: '#0f172a', boxShadow: '0 3px 8px rgba(0,0,0,.35)', lineHeight: '20px' }}>
        {text}{sub && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, color, letterSpacing: 0.4 }}>{sub}</span>}
      </div>
    </div>
  );
}

function Yard3D({ spots, bySpot, shopUnits, moving, ghosts, now, focus, onOpen }: {
  spots: string[]; bySpot: Map<string, any>; shopUnits: any[]; moving: Set<string>; ghosts: Ghost[]; now: number; focus: string | null; onOpen: (u: any) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(800);
  const [rot, setRot] = useState(() => { try { return Number(localStorage.getItem('yard:3d:rot')) || -18; } catch { return -18; } });
  const [tilt, setTilt] = useState(52);
  const [labels, setLabels] = useState(true);
  const drag = useRef<{ x: number; y: number; rot: number; tilt: number } | null>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setCw(el.clientWidth)); ro.observe(el); setCw(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { try { localStorage.setItem('yard:3d:rot', String(rot)); } catch { /* */ } }, [rot]);
  const scale = (cw / W) * 0.78;
  const height = Math.max(420, Math.min(cw * 1.05, 900));
  // The camera eases to rot/tilt in JS (not a CSS transition) so the WebGL trucks turn exactly with the floor.
  const [view, setView] = useState({ rot, tilt });
  useEffect(() => {
    if (drag.current) { setView({ rot, tilt }); return; }
    let raf = 0; const t0 = performance.now(); const from = { ...view };
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 450), e = 1 - Math.pow(1 - k, 3);
      setView({ rot: from.rot + (rot - from.rot) * e, tilt: from.tilt + (tilt - from.tilt) * e }); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rot, tilt]);
  // Real 3D trucks (the Meshy model) with WebGL; if the device can't do WebGL the drawn trucks stay.
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glr = useRef<TruckRenderer | null>(null);
  const [gl, setGl] = useState(false);
  // trailer models made with Meshy (dry van, reefer) — kind → { flip } once loaded
  const [kinds, setKinds] = useState<Record<string, { flip: boolean }>>({});
  useEffect(() => {
    let off = false;
    try { glr.current = new TruckRenderer(canvasRef.current!); } catch { return; }
    // the shop building, poles and trees are made in code; then the truck model
    const scene = buildYardScene({ shop: SHOP, doors: DOORS, company: 'Atlantic Union', slots: Array.from({ length: 12 }, (_, i) => shopSlot(i)), poles: POLES, trees: TREES, withTrees: true });
    Promise.all(scene.map((p) => glr.current!.setModel(p.model, p.kind)))
      .then(() => loadTruckModel()).then((m) => glr.current!.setModel(m)).then(() => { if (!off) setGl(true); }).catch(() => { glr.current = null; });
    fetch('/api/yard-models', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])).then((list: any[]) => {
      for (const k of (Array.isArray(list) ? list : []).filter((x: any) => !String(x.kind).startsWith('part_'))) {  // part models are for the fault explainer
        loadTruckModel(`/api/yard-models/${k.kind}/model?v=${k.version}`).then((m) => glr.current?.setModel(m, k.kind))
          .then(() => { if (!off && glr.current) setKinds((s) => ({ ...s, [k.kind]: { flip: !!k.flip } })); }).catch(() => { /* keep the drawn trailer */ });
      }
    }).catch(() => { /* no trailer models yet */ });
    return () => { off = true; };
  }, []);
  // which trailer model a unit uses (reefer → reefer model, else dry van; falls back to whichever exists)
  const trailerKind = (reefer: boolean): string | null => (reefer && kinds.reefer ? 'reefer' : kinds.dry_van ? 'dry_van' : kinds.reefer ? 'reefer' : null);
  const glFor = (u: any) => gl && (!isTrailer(u) || !!trailerKind(u.type === 'reefer'));
  const TR = 6.2, TW = 0.17; // a 53 ft trailer is ~6.2x as long as it is wide
  const cam: Cam = { rot: view.rot, tilt: view.tilt, scale, W, H, P: 2400, cw, ch: height };
  const trucksGl: TruckInst[] = [];
  if (gl) {
    for (const kind of ['yard_wall', 'yard_door', 'yard_sign', 'yard_solid']) trucksGl.push({ x: 0, y: 0, heading: 0, len: 1, kind, noShadow: true });
    // trees: the Meshy tree when it's made, otherwise the drawn ones
    if (kinds.tree) TREES.forEach((t, i) => trucksGl.push({ x: t.x, y: t.y, heading: (i * 2.39996) % (Math.PI * 2), len: 46 + ((i * 37) % 13), kind: 'tree', noShadow: true }));
    else for (const kind of ['yard_leaves', 'yard_trunks']) trucksGl.push({ x: 0, y: 0, heading: 0, len: 1, kind, noShadow: true });
    for (const n of spots) {
      const u = bySpot.get(n); if (!u || moving.has(u.id)) continue;
      const s = spotGeo(n); const lk = unitLook(u); const side = s.side === 'L' ? 'right' : s.side === 'R' ? 'left' : 'bottom';
      const ring = lk.tag ? lk.accent : focus === u.unit_number ? '#facc15' : undefined;
      if (isTrailer(u)) {
        const kind = trailerKind(u.type === 'reefer'); if (!kind) continue;
        const pl = truckPlace(s.x, s.y, s.w, s.h, side, TR);
        trucksGl.push({ ...pl, heading: pl.heading + (kinds[kind].flip ? Math.PI : 0), kind, wide: TW, ring });
      } else trucksGl.push({ ...truckPlace(s.x, s.y, s.w, s.h, side), ring });
    }
    shopUnits.slice(0, 12).forEach((u, i) => { if (moving.has(u.id) || isTrailer(u)) return; const b = shopSlot(i); trucksGl.push(truckPlace(b.x, b.y, b.w, b.h, 'right')); });
    for (const g of ghosts) {
      const kind = g.trailer ? trailerKind(!!g.reefer) : 'truck';
      if (now < g.start || !kind) continue;
      const t = Math.min(1, Math.max(0, (now - g.start) / g.dur));
      const a = pointOn(g.pts, t).p, b = pointOn(g.pts, Math.min(1, t + 0.01)).p;
      const hd = Math.atan2(b.y - a.y, b.x - a.x) || 0;
      if (g.trailer) trucksGl.push({ x: a.x, y: a.y, heading: hd + (kinds[kind].flip ? Math.PI : 0), len: 170, kind, wide: TW });
      else trucksGl.push({ x: a.x, y: a.y, heading: hd, len: 92 });
    }
  }
  useEffect(() => { glr.current?.render(cam, trucksGl); });
  // labels drawn above the WebGL canvas, placed with the same camera maths
  const tag = (key: string, mx: number, my: number, mz: number, text: string, color: string, sub?: string, onClick?: () => void, focused?: boolean) => {
    const p = projectPoint(cam, mx, my, mz);
    return <div key={key} onClick={onClick} style={{ position: 'absolute', left: p.x, top: p.y, transform: 'translate(-50%, -100%)', whiteSpace: 'nowrap', background: '#fff', border: `2px solid ${focused ? '#facc15' : color}`,
      borderRadius: 999, padding: '1px 9px', fontSize: 13, fontWeight: 800, color: '#0f172a', boxShadow: '0 3px 8px rgba(0,0,0,.35)', lineHeight: '18px', cursor: onClick ? 'pointer' : undefined, pointerEvents: 'auto', zIndex: Math.round(1000 + p.depth) }}>
      {text}{sub && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, color, letterSpacing: 0.4 }}>{sub}</span>}</div>;
  };
  const trees: Pt[] = [
    ...[90, 210, 330, 450, 570, 690, 810, 920].map((x) => ({ x, y: 32 })),
    ...[170, 320, 470, 620, 770, 920].map((y) => ({ x: 22, y })), ...[170, 320, 470, 620, 770, 920].map((y) => ({ x: 961, y })),
  ];
  const wall = { bg: '#cbd5e1' }, wallTop = { bg: '#94a3b8' };
  const floorRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (floorRef.current) { try { paintYardFloor(floorRef.current, yardGeo(), Math.min(2, (window.devicePixelRatio || 1) * 1.25)); } catch { /* old browser: plain floor */ } } }, []);
  if (!grassUrl) { try { grassUrl = grassTile(); patchUrl = patchTile(); } catch { grassUrl = 'none'; } }
  const T = 7, WH = 46;
  return (
    <div ref={ref} className="relative w-full select-none overflow-hidden rounded-b-xl" style={{ height, background: 'linear-gradient(180deg, #a9c3d9 0%, #d5e1ea 38%, #b9c6ae 70%, #8fa27f 100%)', perspective: 2400, touchAction: 'none' }}
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, rot, tilt }; }}
      onPointerMove={(e) => { const d0 = drag.current; if (!d0 || !(e.buttons & 1)) return; setRot(d0.rot + (e.clientX - d0.x) * 0.35); setTilt(Math.max(0, Math.min(68, d0.tilt - (e.clientY - d0.y) * 0.25))); }}
      onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: W, height: H, marginLeft: -W / 2, marginTop: -H / 2, transformStyle: 'preserve-3d',
        transform: `scale(${scale}) rotateX(${view.tilt}deg) rotateZ(${view.rot}deg)` }}>
        {/* the land around the lot, fading into the haze */}
        <div style={{ position: 'absolute', left: -1400, top: -1400, width: W + 2800, height: H + 2800, backgroundImage: grassUrl && grassUrl !== 'none' ? `url(${patchUrl}), url(${grassUrl})` : undefined, backgroundColor: '#4b783b', backgroundSize: '1390px 1390px, 300px 300px',
          WebkitMaskImage: 'radial-gradient(closest-side, #000 55%, transparent 100%)', maskImage: 'radial-gradient(closest-side, #000 55%, transparent 100%)' }} />
        {/* floor: painted asphalt, paint, concrete, grass */}
        <canvas ref={floorRef} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />
        {/* trees: trunk + two canopy discs (only when the 3D engine can't run) */}
        {!gl && trees.map((t, i) => (
          <div key={'tr' + i} style={{ transformStyle: 'preserve-3d' }}>
            <Box3 x={t.x - 3} y={t.y - 3} w={6} d={6} h={34} top={{ bg: '#7c5a3a' }} side={{ bg: '#5b4129' }} />
            <div style={{ position: 'absolute', left: t.x - 24, top: t.y - 24, width: 48, height: 48, borderRadius: 999, background: 'radial-gradient(circle at 35% 35%, #5fa04c, #2c5a26)', transform: 'translateZ(40px)' }} />
            <div style={{ position: 'absolute', left: t.x - 15, top: t.y - 15, width: 30, height: 30, borderRadius: 999, background: 'radial-gradient(circle at 35% 35%, #74b85e, #3a6e30)', transform: 'translateZ(56px)' }} />
          </div>
        ))}
        {/* shop: four walls (no roof, so you can see inside), roll-up doors on the lot side */}
        {!gl && <>
        <Box3 x={SHOP.x} y={SHOP.y} w={SHOP.w} d={T} h={WH} top={wallTop} side={wall}
          front={{ bg: 'repeating-linear-gradient(90deg, #64748b 0 62px, #cbd5e1 62px 88px)' }} />
        <Box3 x={SHOP.x} y={SHOP.y + SHOP.h - T} w={SHOP.w} d={T} h={WH} top={wallTop} side={wall} />
        <Box3 x={SHOP.x} y={SHOP.y} w={T} d={SHOP.h} h={WH} top={wallTop} side={wall} />
        <Box3 x={SHOP.x + SHOP.w - T} y={SHOP.y} w={T} d={SHOP.h} h={WH} top={wallTop} side={wall} /></>}
        {/* units on spots */}
        {spots.map((n) => {
          const u = bySpot.get(n); if (!u || moving.has(u.id)) return null;
          const s = spotGeo(n);
          return <Vehicle3 key={n} u={u} gl={glFor(u)} x={s.x} y={s.y} w={s.w} d={s.h} cabAt={s.side === 'L' ? 'right' : s.side === 'R' ? 'left' : 'bottom'} onClick={() => onOpen(u)} />;
        })}
        {/* units in the shop */}
        {shopUnits.slice(0, 12).map((u, i) => { if (moving.has(u.id)) return null; const b = shopSlot(i);
          return <Vehicle3 key={u.id} gl={gl} u={{ ...u, yard_ready: true, status: 'active' }} x={b.x} y={b.y} w={b.w} d={b.h} cabAt="right" onClick={() => onOpen(u)} />; })}
        {/* moving trucks (status changes) */}
        {ghosts.map((g) => {
          if (now < g.start || (gl && (!g.trailer || trailerKind(!!g.reefer)))) return null;
          const { p } = pointOn(g.pts, Math.min(1, Math.max(0, (now - g.start) / g.dur)));
          return <div key={g.id + g.start} style={{ transformStyle: 'preserve-3d' }}>
            <Box3 x={p.x - 30} y={p.y - 14} w={60} d={28} h={30} top={{ bg: '#fde047' }} side={{ bg: '#eab308' }} />
            {!gl && <Tag3 x={p.x} y={p.y} z={60} rot={view.rot} tilt={view.tilt} text={g.unit} color="#ca8a04" onClick={() => {}} />}
          </div>;
        })}
        {/* name tags */}
        {labels && !gl && spots.map((n) => {
          const u = bySpot.get(n); if (!u || moving.has(u.id)) return null;
          const s = spotGeo(n); const c = center(s); const lk = unitLook(u);
          return <Tag3 key={'tag' + n} x={c.x} y={c.y} z={lk.trailer ? 48 : 62} rot={view.rot} tilt={view.tilt} text={u.unit_number} sub={lk.tag} color={lk.accent} focus={focus === u.unit_number} onClick={() => onOpen(u)} />;
        })}
        {labels && !gl && shopUnits.slice(0, 12).map((u, i) => { if (moving.has(u.id)) return null; const b = shopSlot(i);
          return <Tag3 key={'stag' + u.id} x={b.x + b.w / 2} y={b.y + b.h / 2} z={70} rot={view.rot} tilt={view.tilt} text={u.unit_number} sub={u.status === 'oos' ? 'OOS' : 'IN SHOP'} color={u.status === 'oos' ? '#dc2626' : '#ea580c'} onClick={() => onOpen(u)} />; })}
      </div>
      {/* real 3D trucks (WebGL) and their labels */}
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
      {gl && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        {labels && spots.map((n) => {
          const u = bySpot.get(n); if (!u || moving.has(u.id)) return null;
          const s = spotGeo(n); const c = center(s); const lk = unitLook(u);
          const tz = lk.trailer ? (glFor(u) ? truckPlace(s.x, s.y, s.w, s.h, s.side === 'L' ? 'right' : s.side === 'R' ? 'left' : 'bottom', TR).len * 0.27 + 10 : 42) : 52;
          return tag('t' + n, c.x, c.y, tz, u.unit_number, lk.accent, lk.tag, () => onOpen(u), focus === u.unit_number);
        })}
        {labels && shopUnits.slice(0, 12).map((u, i) => { if (moving.has(u.id)) return null; const b = shopSlot(i);
          return tag('s' + u.id, b.x + b.w / 2, b.y + b.h / 2, 52, u.unit_number, u.status === 'oos' ? '#dc2626' : '#ea580c', u.status === 'oos' ? 'OOS' : 'IN SHOP', () => onOpen(u)); })}
        {ghosts.map((g) => { if (now < g.start) return null; const { p } = pointOn(g.pts, Math.min(1, Math.max(0, (now - g.start) / g.dur))); return tag('g' + g.id + g.start, p.x, p.y, 56, g.unit, '#ca8a04'); })}
      </div>}
      {/* controls */}
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-white/90 p-1 text-sm font-semibold shadow-lg" onPointerDown={(e) => e.stopPropagation()}>
        <button className="rounded-full px-3 py-1.5 hover:bg-slate-100" onClick={() => setRot((r) => r - 45)} title="Turn left">⟲</button>
        <button className="rounded-full px-3 py-1.5 hover:bg-slate-100" onClick={() => setRot((r) => r + 45)} title="Turn right">⟳</button>
        <button className="rounded-full px-3 py-1.5 hover:bg-slate-100" onClick={() => setTilt((t) => (t > 30 ? 0 : 52))}>{tilt > 30 ? 'Top view' : 'Tilt'}</button>
        <button className="rounded-full px-3 py-1.5 hover:bg-slate-100" onClick={() => { setRot(-18); setTilt(52); }}>Reset</button>
        <button className={cx('rounded-full px-3 py-1.5 hover:bg-slate-100', !labels && 'text-slate-400')} onClick={() => setLabels((v) => !v)}>🏷 Labels</button>
      </div>
      <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-black/40 px-2 py-1 text-xs text-white">Drag to turn · tap a truck or trailer for details</div>
    </div>
  );
}
