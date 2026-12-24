// Paints the yard's ground for the 3D view: grass, gravel shoulder, concrete curbs, aged asphalt with stains and
// cracks, worn paint, concrete aprons, the shop's epoxy floor, the sidewalk and the street. Drawn once on a canvas.
// Everything is in the map's own pixels (983 × 1280); the canvas is painted at `k`× for sharpness.

export type YardGeo = {
  W: number; H: number;
  lot: { x: number; y: number; w: number; h: number; r: number };
  drives: { x: number; y: number; w: number; h: number }[];
  island: { x: number; y: number; w: number; h: number; r: number };
  shop: { x: number; y: number; w: number; h: number };
  slots: { x: number; y: number; w: number; h: number }[];
  stalls: [number, number, number, number][];          // painted stall lines x1,y1,x2,y2
  spots: { n: string; x: number; y: number; w: number; h: number; side: 'L' | 'T' | 'R' }[];
  loop: [number, number][];                             // the one-way driving loop
  arrows: [number, number, number][];                   // x, y, angle (deg) of painted arrows
  enter: { x: number; y: number }; exit: { x: number; y: number };
  street: { y: number; h: number }; walk: { y: number; h: number };
  blueRow: { x: number; y: number; w: number; h: number };
  trees: { x: number; y: number }[];
  shopWall: number;                                      // shop wall height, for its shadow
};

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function rrect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

/** Speckle a clipped area with tiny dots (asphalt aggregate, gravel, concrete). */
function speckle(c: CanvasRenderingContext2D, R: () => number, x: number, y: number, w: number, h: number, n: number, light: string, dark: string, size = 1.1) {
  for (let i = 0; i < n; i++) {
    c.fillStyle = R() < 0.5 ? light : dark;
    const s = size * (0.4 + R());
    c.fillRect(x + R() * w, y + R() * h, s, s);
  }
}

/** Blotches of slightly lighter / darker colour, for a natural uneven surface. */
function mottle(c: CanvasRenderingContext2D, R: () => number, x: number, y: number, w: number, h: number, n: number, rMin: number, rMax: number, cols: string[]) {
  for (let i = 0; i < n; i++) {
    const cx = x + R() * w, cy = y + R() * h, r = rMin + R() * (rMax - rMin);
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, cols[Math.floor(R() * cols.length)]); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
}

/** A painted line that has worn over time: drawn in short pieces with varying strength and a few bare gaps. */
function wornLine(c: CanvasRenderingContext2D, R: () => number, x1: number, y1: number, x2: number, y2: number, col: [number, number, number], width: number, strength = 0.85) {
  const len = Math.hypot(x2 - x1, y2 - y1); const n = Math.max(2, Math.ceil(len / 6));
  c.lineCap = 'butt'; c.lineWidth = width;
  for (let i = 0; i < n; i++) {
    if (R() < 0.05) continue;
    const a = i / n, b = (i + 1) / n;
    c.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${strength * (0.55 + 0.45 * R())})`;
    c.beginPath(); c.moveTo(x1 + (x2 - x1) * a, y1 + (y2 - y1) * a); c.lineTo(x1 + (x2 - x1) * b, y1 + (y2 - y1) * b); c.stroke();
  }
}

function crack(c: CanvasRenderingContext2D, R: () => number, x: number, y: number, len: number) {
  c.strokeStyle = 'rgba(10,10,12,.55)'; c.lineWidth = 0.7; c.beginPath(); c.moveTo(x, y);
  let a = R() * Math.PI * 2;
  for (let d = 0; d < len; d += 4) { a += (R() - 0.5) * 0.9; x += Math.cos(a) * 4; y += Math.sin(a) * 4; c.lineTo(x, y); if (R() < 0.08) crack(c, R, x, y, len * 0.3); }
  c.stroke();
}

export function paintYardFloor(canvas: HTMLCanvasElement, g: YardGeo, k = 2) {
  canvas.width = g.W * k; canvas.height = g.H * k;
  const c = canvas.getContext('2d')!;
  c.setTransform(k, 0, 0, k, 0, 0);
  const R = rng(20261224);

  // ── grass ──
  c.fillStyle = '#4d7a3c'; c.fillRect(0, 0, g.W, g.H);
  mottle(c, R, 0, 0, g.W, g.H, 260, 20, 90, ['rgba(95,140,60,.55)', 'rgba(52,88,40,.5)', 'rgba(120,150,70,.35)', 'rgba(40,70,32,.45)']);
  for (let i = 0; i < 26000; i++) { // blades
    const x = R() * g.W, y = R() * g.H; const l = 1.5 + R() * 2.5; const a = -Math.PI / 2 + (R() - 0.5) * 0.9;
    c.strokeStyle = R() < 0.5 ? `rgba(${110 + R() * 50 | 0},${150 + R() * 50 | 0},${70 + R() * 30 | 0},.5)` : `rgba(${30 + R() * 20 | 0},${60 + R() * 25 | 0},${25 + R() * 15 | 0},.5)`;
    c.lineWidth = 0.6; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.stroke();
  }

  // ── street + sidewalk ──
  const st = g.street, wk = g.walk;
  c.fillStyle = '#c9c7c0'; c.fillRect(0, wk.y, g.W, wk.h);
  speckle(c, R, 0, wk.y, g.W, wk.h, 3000, 'rgba(255,255,255,.35)', 'rgba(90,90,85,.25)');
  c.strokeStyle = 'rgba(110,108,100,.55)'; c.lineWidth = 0.8;
  for (let x = 0; x < g.W; x += 22) { c.beginPath(); c.moveTo(x, wk.y); c.lineTo(x, wk.y + wk.h); c.stroke(); }
  c.fillStyle = '#9b9a94'; c.fillRect(0, st.y - 2.5, g.W, 2.5); // curb
  c.fillStyle = '#34373b'; c.fillRect(0, st.y, g.W, st.h);
  mottle(c, R, 0, st.y, g.W, st.h, 50, 10, 40, ['rgba(255,255,255,.04)', 'rgba(0,0,0,.12)']);
  speckle(c, R, 0, st.y, g.W, st.h, 9000, 'rgba(200,200,200,.25)', 'rgba(0,0,0,.35)');
  const mid = st.y + st.h / 2;
  wornLine(c, R, 0, mid - 2, g.W, mid - 2, [235, 190, 40], 2.2); wornLine(c, R, 0, mid + 2, g.W, mid + 2, [235, 190, 40], 2.2);
  wornLine(c, R, 0, st.y + 4, g.W, st.y + 4, [235, 235, 230], 1.6, 0.6); wornLine(c, R, 0, st.y + st.h - 4, g.W, st.y + st.h - 4, [235, 235, 230], 1.6, 0.6);
  // tyre polish in each lane
  c.strokeStyle = 'rgba(20,20,22,.18)'; c.lineWidth = 6;
  for (const yy of [st.y + 13, st.y + 23, st.y + st.h - 13, st.y + st.h - 23]) { c.beginPath(); c.moveTo(0, yy); c.lineTo(g.W, yy); c.stroke(); }

  // ── gravel shoulder around the lot ──
  const L = g.lot;
  c.save(); rrect(c, L.x - 9, L.y - 9, L.w + 18, L.h + 18, L.r + 9); c.fillStyle = '#8a857a'; c.fill(); c.clip();
  speckle(c, R, L.x - 9, L.y - 9, L.w + 18, L.h + 18, 22000, 'rgba(220,215,200,.6)', 'rgba(60,55,48,.6)', 1.4);
  c.restore();

  // ── asphalt: lot + driveways ──
  const asphalt = () => { rrect(c, L.x, L.y, L.w, L.h, L.r); for (const d of g.drives) c.rect(d.x, d.y, d.w, d.h); };
  c.save(); asphalt(); c.fillStyle = '#2e3135'; c.fill(); c.clip();
  mottle(c, R, 0, 0, g.W, g.H, 160, 30, 120, ['rgba(255,255,255,.035)', 'rgba(0,0,0,.14)', 'rgba(120,110,95,.05)']);
  // sealcoat patches
  for (let i = 0; i < 9; i++) { c.fillStyle = 'rgba(0,0,0,.16)'; c.fillRect(L.x + R() * L.w, L.y + R() * L.h, 40 + R() * 90, 25 + R() * 60); }
  speckle(c, R, 0, 0, g.W, g.H, 160000, 'rgba(190,188,180,.22)', 'rgba(0,0,0,.4)', 1.0);
  // the worn driving lane: polished by tyres, a bit darker in the wheel paths
  const loopPath = () => { c.beginPath(); g.loop.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); };
  c.lineJoin = 'round';
  loopPath(); c.strokeStyle = 'rgba(255,255,255,.03)'; c.lineWidth = 74; c.stroke();
  for (const off of [-16, 16]) { c.save(); c.translate(off * 0.7, off * 0.7); loopPath(); c.strokeStyle = 'rgba(10,10,12,.16)'; c.lineWidth = 9; c.stroke(); c.restore(); }
  // oil stains where trucks park (engine end)
  for (const s of g.spots) {
    if (R() < 0.25) continue;
    const cx = s.side === 'L' ? s.x + s.w - 30 : s.side === 'R' ? s.x + 30 : s.x + s.w / 2;
    const cy = s.side === 'T' ? s.y + s.h - 22 : s.y + s.h / 2;
    const r = 6 + R() * 10; const gr = c.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, 'rgba(8,8,10,.55)'); gr.addColorStop(0.6, 'rgba(15,14,18,.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = gr; c.beginPath(); c.ellipse(cx, cy, r * 1.3, r, R() * 3, 0, Math.PI * 2); c.fill();
  }
  for (let i = 0; i < 45; i++) crack(c, R, L.x + R() * L.w, L.y + R() * L.h, 20 + R() * 70);
  c.restore();

  // concrete curb around the lot
  c.save(); rrect(c, L.x, L.y, L.w, L.h, L.r); c.strokeStyle = '#b9b7ae'; c.lineWidth = 5; c.stroke();
  c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 1; rrect(c, L.x + 3, L.y + 3, L.w - 6, L.h - 6, L.r - 3); c.stroke(); c.restore();

  // ── concrete apron in front of the shop doors + under the shop ──
  const S = g.shop;
  const concrete = (x: number, y: number, w: number, h: number, joint = 30) => {
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.fillStyle = '#a9a8a2'; c.fillRect(x, y, w, h);
    mottle(c, R, x, y, w, h, Math.ceil(w * h / 2500), 8, 30, ['rgba(255,255,255,.08)', 'rgba(0,0,0,.08)', 'rgba(120,100,70,.06)']);
    speckle(c, R, x, y, w, h, Math.ceil(w * h / 6), 'rgba(255,255,255,.25)', 'rgba(60,60,55,.25)', 0.9);
    c.strokeStyle = 'rgba(60,60,58,.55)'; c.lineWidth = 0.9;
    for (let xx = x + joint; xx < x + w; xx += joint) { c.beginPath(); c.moveTo(xx, y); c.lineTo(xx, y + h); c.stroke(); }
    for (let yy = y + joint; yy < y + h; yy += joint) { c.beginPath(); c.moveTo(x, yy); c.lineTo(x + w, yy); c.stroke(); }
    c.restore();
  };
  concrete(S.x - 12, S.y - 46, S.w + 24, 46, 30);
  // tyre marks on the apron leading into each door
  for (let i = 0; i < 4; i++) { const dx = S.x + 22 + i * 88 + 31; c.fillStyle = 'rgba(20,20,22,.18)'; c.fillRect(dx - 18, S.y - 46, 9, 46); c.fillRect(dx + 9, S.y - 46, 9, 46); }
  // the shop floor: sealed grey epoxy with yellow bay lines and drains
  c.save(); c.beginPath(); c.rect(S.x, S.y, S.w, S.h); c.clip();
  const ep = c.createLinearGradient(S.x, S.y, S.x + S.w, S.y + S.h); ep.addColorStop(0, '#8d949b'); ep.addColorStop(0.5, '#a3aab0'); ep.addColorStop(1, '#868d94');
  c.fillStyle = ep; c.fillRect(S.x, S.y, S.w, S.h);
  speckle(c, R, S.x, S.y, S.w, S.h, 9000, 'rgba(255,255,255,.18)', 'rgba(30,30,35,.18)', 0.8);
  mottle(c, R, S.x, S.y, S.w, S.h, 30, 6, 18, ['rgba(20,18,15,.18)']);
  for (const b of g.slots) {
    c.strokeStyle = 'rgba(234,179,8,.85)'; c.lineWidth = 2; c.strokeRect(b.x, b.y, b.w, b.h);
    c.fillStyle = '#4b5057'; c.fillRect(b.x + b.w / 2 - 6, b.y + b.h / 2 - 1.5, 12, 3); // drain
  }
  c.restore();

  // ── grass island with a curb ──
  const I = g.island;
  c.save(); rrect(c, I.x, I.y, I.w, I.h, I.r); c.strokeStyle = '#bdbab1'; c.lineWidth = 5; c.stroke(); c.restore();

  // ── paint ──
  const B = g.blueRow; // the numbered blue spots
  c.fillStyle = 'rgba(40,90,170,.16)'; c.fillRect(B.x, B.y, B.w, B.h);
  for (const [x1, y1, x2, y2] of g.stalls) wornLine(c, R, x1, y1, x2, y2, [238, 238, 230], 2.6, 0.85);
  // yellow dashed centre of the loop
  c.save(); loopPath(); c.setLineDash([18, 16]); c.strokeStyle = 'rgba(230,185,40,.75)'; c.lineWidth = 3; c.stroke(); c.restore();
  // stencil arrows
  for (const [x, y, a] of g.arrows) {
    c.save(); c.translate(x, y); c.rotate((a * Math.PI) / 180);
    c.fillStyle = 'rgba(240,240,232,.82)';
    c.beginPath(); c.moveTo(0, -22); c.lineTo(13, -4); c.lineTo(5, -4); c.lineTo(5, 20); c.lineTo(-5, 20); c.lineTo(-5, -4); c.lineTo(-13, -4); c.closePath(); c.fill();
    c.restore();
  }
  // spot numbers painted at the head of each stall
  c.font = '700 11px system-ui, sans-serif'; c.fillStyle = 'rgba(240,240,232,.7)'; c.textBaseline = 'middle';
  for (const s of g.spots) {
    if (s.side === 'T') { c.save(); c.translate(s.x + s.w / 2, s.y + 14); c.rotate(-Math.PI / 2); c.textAlign = 'center'; c.fillText(s.n, 0, 0); c.restore(); }
    else if (s.side === 'L') { c.textAlign = 'left'; c.fillText(s.n, s.x + 8, s.y + s.h / 2); }
    else { c.textAlign = 'right'; c.fillText(s.n, s.x + s.w - 8, s.y + s.h / 2); }
  }
  // ENTER / EXIT painted on the driveways
  const stencil = (t: string, x: number, y: number, col: string) => {
    c.save(); c.translate(x, y); c.font = '900 26px system-ui, sans-serif'; c.textAlign = 'center'; c.fillStyle = col; c.fillText(t, 0, 0); c.restore();
  };
  stencil('ENTER', g.enter.x, g.enter.y, 'rgba(240,240,232,.85)'); stencil('EXIT', g.exit.x, g.exit.y, 'rgba(240,240,232,.85)');
  c.save(); c.translate(g.enter.x, g.enter.y + 42); c.fillStyle = 'rgba(240,240,232,.82)'; c.beginPath(); c.moveTo(0, -22); c.lineTo(13, -4); c.lineTo(5, -4); c.lineTo(5, 20); c.lineTo(-5, 20); c.lineTo(-5, -4); c.lineTo(-13, -4); c.closePath(); c.fill(); c.restore();
  c.save(); c.translate(g.exit.x, g.exit.y + 42); c.rotate(Math.PI); c.fillStyle = 'rgba(240,240,232,.82)'; c.beginPath(); c.moveTo(0, -22); c.lineTo(13, -4); c.lineTo(5, -4); c.lineTo(5, 20); c.lineTo(-5, 20); c.lineTo(-5, -4); c.lineTo(-13, -4); c.closePath(); c.fill(); c.restore();

  // ── shadows (sun from the south-west, same as the 3D light: shadows fall to the north-east) ──
  const sh = (h: number) => [h * 0.43, -h * 0.55];
  c.save();
  { const [ox, oy] = sh(g.shopWall); const b = g.shop;
    const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    const all = [...pts, ...pts.map(([x, y]) => [x + ox, y + oy])];
    // convex hull of the building and its shifted copy, minus the building itself
    all.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const cross = (o: number[], a: number[], b2: number[]) => (a[0] - o[0]) * (b2[1] - o[1]) - (a[1] - o[1]) * (b2[0] - o[0]);
    const lo: number[][] = [], up: number[][] = [];
    for (const p of all) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (const p of [...all].reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    const hull = [...lo.slice(0, -1), ...up.slice(0, -1)];
    c.beginPath(); hull.forEach(([x, y], k2) => (k2 ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.rect(b.x, b.y, b.w, b.h);
    c.fillStyle = 'rgba(0,0,0,.26)'; c.fill('evenodd');
    // inside (no roof): the west and south walls shade a strip of the floor
    c.beginPath(); c.rect(b.x, b.y, ox * 0.5, b.h); c.rect(b.x, b.y + b.h + oy * 0.5, b.w, -oy * 0.5); c.fillStyle = 'rgba(0,0,0,.15)'; c.fill('nonzero'); }
  c.filter = 'blur(4px)';
  for (const t of g.trees) { const [ox, oy] = sh(40); c.fillStyle = 'rgba(0,0,0,.30)'; c.beginPath(); c.ellipse(t.x + ox * 0.8, t.y + oy * 0.8, 22, 18, -0.7, 0, Math.PI * 2); c.fill(); }
  c.filter = 'none'; c.restore();

  // fine grain over everything so nothing looks flat
  const img = c.getImageData(0, 0, canvas.width, canvas.height); const d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (R() - 0.5) * 10; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  c.putImageData(img, 0, 0);
}

/** Seamless grass tiles for the ground around the lot (CSS background): fine blades + big soft patches. */
export function grassTile(): string {
  const N = 512; const cv = document.createElement('canvas'); cv.width = cv.height = N; const c = cv.getContext('2d')!; const R = rng(7);
  const wrap = (f: (dx: number, dy: number) => void) => { for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) f(dx, dy); };
  c.fillStyle = '#4b783b'; c.fillRect(0, 0, N, N);
  for (let i = 0; i < 70; i++) {
    const x = R() * N, y = R() * N, r = 15 + R() * 60, col = R() < 0.5 ? 'rgba(95,140,60,.45)' : 'rgba(45,80,36,.45)';
    wrap((dx, dy) => { const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r); });
  }
  for (let i = 0; i < 22000; i++) {
    const x = R() * N, y = R() * N, l = 2 + R() * 2, sx = (R() - 0.5) * 2; c.strokeStyle = R() < 0.5 ? 'rgba(130,175,80,.45)' : 'rgba(30,60,25,.45)'; c.lineWidth = 0.7;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + sx, y - l); c.stroke();
    if (x < 4 || y > N - 4) wrap((dx, dy) => { if (!dx && !dy) return; c.beginPath(); c.moveTo(x + dx, y + dy); c.lineTo(x + dx + sx, y + dy - l); c.stroke(); });
  }
  return cv.toDataURL('image/jpeg', 0.82);
}
/** Very soft light / dark patches (seamless) laid over the grass tile at a different size, so the repeat doesn't show. */
export function patchTile(): string {
  const N = 256; const cv = document.createElement('canvas'); cv.width = cv.height = N; const c = cv.getContext('2d')!; const R = rng(9);
  for (let i = 0; i < 26; i++) {
    const x = R() * N, y = R() * N, r = 25 + R() * 70, col = R() < 0.5 ? 'rgba(140,170,80,.28)' : 'rgba(20,40,15,.30)';
    for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) { const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r); }
  }
  return cv.toDataURL('image/png');
}
