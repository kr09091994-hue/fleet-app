// The yard's own 3D buildings, made in code (no files to download): the steel truck shop with roll-up doors,
// a sign and open roof trusses, yellow bollards, light poles, tool chests and trees. Each part list becomes one
// model for the WebGL renderer, already in map pixels (draw it at x 0, y 0, heading 0, length 1).
import type { Model } from './truckGl';

type Box = { x: number; y: number; z: number; w: number; d: number; h: number };
const rng = (seed: number) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };

class Mesh {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; idx: number[] = [];
  quad(p: number[][], n: number[], uv: number[][]) {
    const b = this.pos.length / 3;
    for (let i = 0; i < 4; i++) { this.pos.push(...p[i]); this.nrm.push(n[0] * 127, n[1] * 127, n[2] * 127); this.uv.push(...uv[i]); }
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  /** a box; `uvf(face, a, b)` gives the texture coords for a point on a face (a along, b up / across). */
  box({ x, y, z, w, d, h }: Box, uvf: (face: string, a: number, b: number) => number[], faces = 'nsewt') {
    const X = x + w, Y = y + d, Z = z + h;
    if (faces.includes('n')) this.quad([[x, y, z], [X, y, z], [X, y, Z], [x, y, Z]], [0, -1, 0], [uvf('n', 0, 0), uvf('n', w, 0), uvf('n', w, h), uvf('n', 0, h)]);
    if (faces.includes('s')) this.quad([[X, Y, z], [x, Y, z], [x, Y, Z], [X, Y, Z]], [0, 1, 0], [uvf('s', 0, 0), uvf('s', w, 0), uvf('s', w, h), uvf('s', 0, h)]);
    if (faces.includes('w')) this.quad([[x, Y, z], [x, y, z], [x, y, Z], [x, Y, Z]], [-1, 0, 0], [uvf('w', 0, 0), uvf('w', d, 0), uvf('w', d, h), uvf('w', 0, h)]);
    if (faces.includes('e')) this.quad([[X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z]], [1, 0, 0], [uvf('e', 0, 0), uvf('e', d, 0), uvf('e', d, h), uvf('e', 0, h)]);
    if (faces.includes('t')) this.quad([[x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]], [0, 0, 1], [uvf('t', 0, 0), uvf('t', w, 0), uvf('t', w, d), uvf('t', 0, d)]);
  }
  model(tex: HTMLCanvasElement): Model {
    const n = this.pos.length / 3;
    return { pos: new Float32Array(this.pos), nrm: new Int8Array(this.nrm.map((v) => Math.round(v))), uv: new Float32Array(this.uv), idx: n < 65536 ? new Uint16Array(this.idx) : new Uint32Array(this.idx), jpg: tex };
  }
}

const canvas = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d')!); return cv; };

// ── textures ──
/** Steel building wall: v 0 = ground (dark wainscot), corrugated light panels, dark flashing at the top. u repeats every 32 px of wall. */
function wallTexture() {
  return canvas(256, 256, (c) => {
    const R = rng(3);
    for (let x = 0; x < 256; x++) { // corrugation: light / shadow ribs, 8 per tile
      const t = (x % 32) / 32; const l = 205 + Math.round(28 * Math.cos(t * Math.PI * 2));
      c.fillStyle = `rgb(${l - 6},${l},${l + 6})`; c.fillRect(x, 0, 1, 256);
    }
    for (let i = 0; i < 1200; i++) { c.fillStyle = R() < 0.5 ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.05)'; c.fillRect(R() * 256, R() * 256, 2, 2 + R() * 6); }
    // wainscot (v 0 … 0.24) = top rows of the image
    for (let x = 0; x < 256; x++) { const t = (x % 32) / 32; const l = 62 + Math.round(14 * Math.cos(t * Math.PI * 2)); c.fillStyle = `rgb(${l - 10},${l + 6},${l + 26})`; c.fillRect(x, 0, 1, 60); }
    c.fillStyle = '#e8ecef'; c.fillRect(0, 60, 256, 4);                // trim
    c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(0, 64, 256, 2);
    c.fillStyle = '#3f4a57'; c.fillRect(0, 240, 256, 16);              // top flashing
    // a little dirt splashed up from the ground
    const g = c.createLinearGradient(0, 0, 0, 40); g.addColorStop(0, 'rgba(60,45,30,.35)'); g.addColorStop(1, 'rgba(60,45,30,0)'); c.fillStyle = g; c.fillRect(0, 0, 256, 40);
  });
}
/** Roll-up door: horizontal white slats. */
function doorTexture() {
  return canvas(64, 64, (c) => {
    for (let y = 0; y < 64; y++) { const t = (y % 8) / 8; const l = 222 + Math.round(20 * Math.sin(t * Math.PI)); c.fillStyle = `rgb(${l},${l},${l - 4})`; c.fillRect(0, y, 64, 1); }
    c.fillStyle = 'rgba(0,0,0,.25)'; for (let y = 7; y < 64; y += 8) c.fillRect(0, y, 64, 1);
  });
}
function signTexture(name: string) {
  return canvas(1024, 128, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, '#12355f'); g.addColorStop(1, '#0b2342'); c.fillStyle = g; c.fillRect(0, 0, 1024, 128);
    c.strokeStyle = '#e8ecef'; c.lineWidth = 6; c.strokeRect(8, 8, 1008, 112);
    c.fillStyle = '#ffffff'; c.font = '900 64px system-ui, Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(name.toUpperCase(), 512, 52);
    c.fillStyle = '#f97316'; c.font = '800 30px system-ui, Arial, sans-serif'; c.fillText('TRUCK  SHOP  ·  SERVICE  &  REPAIR', 512, 100);
  });
}
/** Solid colours for small parts: u/v picks a cell (8 × 8 cells). */
const PALETTE: Record<string, string> = {
  steel: '#55606b', darksteel: '#2f3740', yellow: '#f2b705', red: '#c62828', redDark: '#8e1c1c', bark: '#5a4230', concrete: '#a7a59e', lamp: '#fff3c4', black: '#1d2024', white: '#eef1f3', orange: '#ea6a1a', grey: '#8a939c',
};
const PKEYS = Object.keys(PALETTE);
function paletteTexture() {
  return canvas(64, 64, (c) => { PKEYS.forEach((k, i) => { c.fillStyle = PALETTE[k]; c.fillRect((i % 8) * 8, Math.floor(i / 8) * 8, 8, 8); }); });
}
const pc = (k: string) => { const i = PKEYS.indexOf(k); return [((i % 8) * 8 + 4) / 64, (Math.floor(i / 8) * 8 + 4) / 64]; };
function leafTexture() {
  return canvas(256, 256, (c) => {
    const R = rng(11); c.fillStyle = '#3c6b2c'; c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const x = R() * 256, y = R() * 256, r = 1 + R() * 3.2; const v = R();
      c.fillStyle = v < 0.35 ? `rgba(${40 + R() * 20 | 0},${75 + R() * 25 | 0},${28 + R() * 10 | 0},.9)` : v < 0.8 ? `rgba(${70 + R() * 30 | 0},${115 + R() * 35 | 0},${45 + R() * 20 | 0},.85)` : `rgba(${120 + R() * 40 | 0},${160 + R() * 30 | 0},${70 + R() * 20 | 0},.8)`;
      c.beginPath(); c.ellipse(x, y, r, r * 0.6, R() * 3, 0, Math.PI * 2); c.fill();
    }
  });
}

// ── models ──
export type SceneParts = { kind: string; model: Model }[];

export function buildYardScene(o: {
  shop: { x: number; y: number; w: number; h: number }; doors: { x: number; w: number }[]; company: string;
  slots: { x: number; y: number; w: number; h: number }[]; poles: [number, number, number][]; trees: { x: number; y: number }[]; withTrees: boolean;
}): SceneParts {
  const S = o.shop, T = 6, WH = 58, DH = 40;
  // walls
  const wall = new Mesh();
  const wuv = (face: string, a: number, b: number) => (face === 't' ? [0.5 + a / 900, 0.97] : [a / 32, b / WH]);
  const wseg = (bx: Box, faces = 'nsewt') => wall.box(bx, (f, a, b) => (f === 't' ? [0.1, 0.97] : [a / 32, (bx.z + b) / WH]), faces);
  // front wall (faces the lot) with 4 door openings: pillars full height + headers above the doors
  let cx = S.x;
  for (const d of o.doors) { if (d.x > cx) wseg({ x: cx, y: S.y, z: 0, w: d.x - cx, d: T, h: WH }); wseg({ x: d.x, y: S.y, z: DH, w: d.w, d: T, h: WH - DH }); cx = d.x + d.w; }
  if (cx < S.x + S.w) wseg({ x: cx, y: S.y, z: 0, w: S.x + S.w - cx, d: T, h: WH });
  wseg({ x: S.x, y: S.y + S.h - T, z: 0, w: S.w, d: T, h: WH });
  wseg({ x: S.x, y: S.y + T, z: 0, w: T, d: S.h - 2 * T, h: WH });
  wseg({ x: S.x + S.w - T, y: S.y + T, z: 0, w: T, d: S.h - 2 * T, h: WH });
  void wuv;
  // rolled-up doors (the drum at the top of each opening)
  const door = new Mesh();
  for (const d of o.doors) door.box({ x: d.x, y: S.y - 1.5, z: DH - 7, w: d.w, d: 4, h: 7 }, (f, a, b) => [a / 24, b / 24], 'nswet');
  // sign on a raised parapet in the middle of the front wall
  const signW = 190, signX = S.x + S.w / 2 - signW / 2;
  wseg({ x: signX - 4, y: S.y, z: WH, w: signW + 8, d: T, h: 16 });
  wseg({ x: signX - 4, y: S.y + S.h - T, z: WH, w: signW + 8, d: T, h: 16 });
  const sign = new Mesh();
  // lot side (seen from the north: its right is west, so the text runs from east to west in map x)
  sign.quad([[signX, S.y - 0.6, WH - 2], [signX + signW, S.y - 0.6, WH - 2], [signX + signW, S.y - 0.6, WH + 14], [signX, S.y - 0.6, WH + 14]], [0, -1, 0], [[1, 1], [0, 1], [0, 0], [1, 0]]);
  // street side
  const by = S.y + S.h + 0.6;
  sign.quad([[signX, by, WH - 2], [signX + signW, by, WH - 2], [signX + signW, by, WH + 14], [signX, by, WH + 14]], [0, 1, 0], [[0, 1], [1, 1], [1, 0], [0, 0]]);
  // small parts in solid colours
  const solid = new Mesh();
  const sb = (bx: Box, col: string, faces = 'nsewt') => { const uvc = pc(col); solid.box(bx, () => uvc, faces); };
  // open roof: steel trusses across the building + a ridge beam
  for (let i = 1; i < 6; i++) { const x = S.x + (S.w * i) / 6; sb({ x: x - 1.5, y: S.y, z: WH - 5, w: 3, d: S.h, h: 4 }, 'darksteel'); }
  sb({ x: S.x, y: S.y + S.h / 2 - 1.5, z: WH - 3, w: S.w, d: 3, h: 3 }, 'darksteel');
  // yellow bollards each side of every door
  for (const d of o.doors) for (const bx of [d.x - 4, d.x + d.w + 1]) { sb({ x: bx, y: S.y - 7, z: 0, w: 3, d: 3, h: 11 }, 'yellow'); sb({ x: bx, y: S.y - 7, z: 11, w: 3, d: 3, h: 1 }, 'black'); }
  // tool chests and a work bench along the back wall
  for (let i = 0; i < 4; i++) { const x = S.x + 30 + i * 88; sb({ x, y: S.y + S.h - T - 9, z: 0, w: 18, d: 8, h: 13 }, i % 2 ? 'red' : 'redDark'); sb({ x: x + 22, y: S.y + S.h - T - 6, z: 0, w: 26, d: 5, h: 9 }, 'steel'); }
  // light poles: pole + arm + lamp head (arm points at `a` degrees)
  for (const [x, y, a] of o.poles) {
    sb({ x: x - 1.5, y: y - 1.5, z: 0, w: 3, d: 3, h: 92 }, 'grey');
    sb({ x: x - 3, y: y - 3, z: 0, w: 6, d: 6, h: 4 }, 'concrete');
    const ax = Math.cos((a * Math.PI) / 180), ay = Math.sin((a * Math.PI) / 180);
    for (let t = 0; t < 4; t++) sb({ x: x + ax * t * 4 - 1.2, y: y + ay * t * 4 - 1.2, z: 90, w: 2.4, d: 2.4, h: 2 }, 'grey');
    sb({ x: x + ax * 16 - 4, y: y + ay * 16 - 3, z: 87, w: 8, d: 6, h: 4 }, 'darksteel');
    sb({ x: x + ax * 16 - 3.5, y: y + ay * 16 - 2.5, z: 86.6, w: 7, d: 5, h: 0.5 }, 'lamp', 't');
  }
  const parts: SceneParts = [
    { kind: 'yard_wall', model: wall.model(wallTexture()) },
    { kind: 'yard_door', model: door.model(doorTexture()) },
    { kind: 'yard_sign', model: sign.model(signTexture(o.company)) },
  ];
  // trees: trunk + a few lumpy leaf balls
  if (o.withTrees) {
    const leaves = new Mesh(), trunks = new Mesh(); const R = rng(5); const bark = pc('bark');
    for (const t of o.trees) {
      const h = 26 + R() * 10;
      trunks.box({ x: t.x - 2, y: t.y - 2, z: 0, w: 4, d: 4, h: h + 6 }, () => bark);
      const blobs = 4 + Math.floor(R() * 3);
      for (let b = 0; b < blobs; b++) {
        const r = 11 + R() * 8, ang = R() * Math.PI * 2, dist = b === 0 ? 0 : 6 + R() * 7;
        blob(leaves, t.x + Math.cos(ang) * dist, t.y + Math.sin(ang) * dist, h + 8 + R() * 12 + (b === 0 ? 6 : 0), r, R);
      }
    }
    parts.push({ kind: 'yard_leaves', model: leaves.model(leafTexture()) }, { kind: 'yard_trunks', model: trunks.model(paletteTexture()) });
  }
  parts.push({ kind: 'yard_solid', model: solid.model(paletteTexture()) });
  return parts;
}

/** A lumpy sphere (subdivided octahedron, pushed in and out a little). */
function blob(m: Mesh, cx: number, cy: number, cz: number, r: number, R: () => number) {
  let tris: number[][][] = [];
  const V = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const F = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  tris = F.map((f) => f.map((i) => V[i]));
  const norm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]); return v.map((x) => x / l); };
  for (let s = 0; s < 2; s++) {
    const nt: number[][][] = [];
    for (const [a, b, c] of tris) { const ab = norm(a.map((x, i) => x + b[i])), bc = norm(b.map((x, i) => x + c[i])), ca = norm(c.map((x, i) => x + a[i])); nt.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]); }
    tris = nt;
  }
  const bump = new Map<string, number>();
  const k = (v: number[]) => v.map((x) => x.toFixed(3)).join(',');
  const ph = R() * 10;
  for (const t of tris) for (const v of t) if (!bump.has(k(v))) bump.set(k(v), 1 + 0.16 * Math.sin(v[0] * 5 + ph) * Math.cos(v[1] * 4 - ph) + (R() - 0.5) * 0.12);
  for (const t of tris) {
    const b = m.pos.length / 3;
    for (const v of t) {
      const s = bump.get(k(v))!;
      m.pos.push(cx + v[0] * r * s, cy + v[1] * r * s, cz + v[2] * r * s * 0.85);
      m.nrm.push(v[0] * 127, v[1] * 127, v[2] * 127);
      m.uv.push((Math.atan2(v[1], v[0]) / Math.PI + 1) * 1.5 + cx / 97, v[2] * 1.2 + 1 + cy / 89);
    }
    m.idx.push(b, b + 1, b + 2);
  }
}
