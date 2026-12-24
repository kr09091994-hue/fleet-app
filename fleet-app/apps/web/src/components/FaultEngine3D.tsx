// 3D engine explainer for fault codes: the engine (inline-6 diesel + aftertreatment) comes apart, then the part each
// code points to lights up with a card that says what the code means and what to check. Plain WebGL, no library.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { FaultCode, PartKey } from '../lib/faultKnowledge';
import { dateTime } from '../lib/format';

type V3 = [number, number, number];
type G = { p: number[]; n: number[] };
type Part = { key: PartKey | 'bores' | 'valves' | 'pipe' | 'intakeX'; name: string; color: V3; metal: number; b?: WebGLBuffer; nb?: WebGLBuffer; n: number; geo: G; explode: V3; center: V3; group: 'engine' | 'after' };

const VS = `attribute vec3 p; attribute vec3 n; uniform mat4 VP; uniform vec3 off; varying vec3 vn; varying vec3 vw;
void main(){ vec3 w = p + off; vw = w; vn = n; gl_Position = VP * vec4(w, 1.0); }`;
const FS = `precision highp float; varying vec3 vn; varying vec3 vw; uniform vec3 col; uniform vec3 eye; uniform vec3 glow; uniform float metal; uniform float dim;
void main(){ vec3 N = normalize(vn); vec3 V = normalize(eye - vw);
  vec3 L1 = normalize(vec3(0.5, 0.9, 0.6)), L2 = normalize(vec3(-0.7, 0.3, -0.5));
  float d = max(dot(N, L1), 0.0) * 0.85 + max(dot(N, L2), 0.0) * 0.35;
  vec3 H1 = normalize(L1 + V); float s = pow(max(dot(N, H1), 0.0), mix(18.0, 60.0, metal)) * mix(0.25, 0.9, metal);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 c = col * (0.22 + d) + vec3(0.75, 0.85, 1.0) * s + vec3(0.25, 0.45, 0.9) * rim * 0.55;
  c = mix(c, c * 0.28 + vec3(0.04, 0.07, 0.13), dim);
  c += glow * (0.55 + rim * 1.4);
  gl_FragColor = vec4(c, 1.0); }`;

// ── geometry ──
const tri = (g: G, a: number[], b: number[], c: number[], nn: number[][]) => { g.p.push(...a, ...b, ...c); g.n.push(...nn[0], ...nn[1], ...nn[2]); };
function box(g: G, x: number, y: number, z: number, w: number, h: number, d: number) {
  const X = x + w, Y = y + h, Z = z + d;
  const f = (a: number[], b: number[], c: number[], e: number[], n: number[]) => { tri(g, a, b, c, [n, n, n]); tri(g, a, c, e, [n, n, n]); };
  f([x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z], [0, 0, 1]); f([X, y, z], [x, y, z], [x, Y, z], [X, Y, z], [0, 0, -1]);
  f([X, y, Z], [X, y, z], [X, Y, z], [X, Y, Z], [1, 0, 0]); f([x, y, z], [x, y, Z], [x, Y, Z], [x, Y, z], [-1, 0, 0]);
  f([x, Y, Z], [X, Y, Z], [X, Y, z], [x, Y, z], [0, 1, 0]); f([x, y, z], [X, y, z], [X, y, Z], [x, y, Z], [0, -1, 0]);
}
function cyl(g: G, axis: 'x' | 'y' | 'z', cx: number, cy: number, cz: number, r: number, L: number, seg = 28) {
  const P = (a: number, t: number) => { const ca = Math.cos(a) * r, sa = Math.sin(a) * r; return axis === 'x' ? [cx + t, cy + ca, cz + sa] : axis === 'y' ? [cx + ca, cy + t, cz + sa] : [cx + ca, cy + sa, cz + t]; };
  const N = (a: number) => { const ca = Math.cos(a), sa = Math.sin(a); return axis === 'x' ? [0, ca, sa] : axis === 'y' ? [ca, 0, sa] : [ca, sa, 0]; };
  const ax = axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1]; const h = L / 2;
  const c1 = axis === 'x' ? [cx - h, cy, cz] : axis === 'y' ? [cx, cy - h, cz] : [cx, cy, cz - h];
  const c2 = axis === 'x' ? [cx + h, cy, cz] : axis === 'y' ? [cx, cy + h, cz] : [cx, cy, cz + h];
  const nm = ax.map((v) => -v);
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2;
    const p1 = P(a, -h), p2 = P(b, -h), p3 = P(b, h), p4 = P(a, h);
    if (axis === 'y') { tri(g, p1, p4, p3, [N(a), N(a), N(b)]); tri(g, p1, p3, p2, [N(a), N(b), N(b)]); tri(g, c1, p1, p2, [nm, nm, nm]); tri(g, c2, p3, p4, [ax, ax, ax]); }
    else { tri(g, p1, p2, p3, [N(a), N(b), N(b)]); tri(g, p1, p3, p4, [N(a), N(b), N(a)]); tri(g, c1, p2, p1, [nm, nm, nm]); tri(g, c2, p4, p3, [ax, ax, ax]); }
  }
}
const hex = (h: string): V3 => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

function buildParts(): Part[] {
  const parts: Part[] = [];
  const part = (key: Part['key'], name: string, color: string, metal: number, build: (g: G) => void, explode: V3, group: Part['group'] = 'engine') => {
    const g: G = { p: [], n: [] }; build(g);
    const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let i = 0; i < g.p.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], g.p[i + k]); mx[k] = Math.max(mx[k], g.p[i + k]); }
    parts.push({ key, name, color: hex(color), metal, n: g.p.length / 3, geo: g, explode, center: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2], group });
  };
  const PH = [1, -1, -1, 1, 1, -1];
  part('block', 'Engine block & cooling', '#3a4d63', 0.35, (g) => { box(g, 0, 0, -2, 12, 4.2, 4); box(g, 0.3, -0.6, -2.4, 11.4, 0.7, 4.8); for (let i = 0; i < 6; i++) cyl(g, 'y', 1 + i * 2, 4.22, 0, 0.78, 0.06); }, [0, 0, 0]);
  part('bores', 'Bores', '#0b0f15', 0.1, (g) => { for (let i = 0; i < 6; i++) cyl(g, 'y', 1 + i * 2, 4.25, 0, 0.72, 0.04); }, [0, 0, 0]);
  part('pan', 'Oil pan', '#2b3846', 0.4, (g) => { box(g, 0.6, -2.2, -1.9, 10.8, 1.6, 3.8); box(g, 6.5, -3, -1.4, 4.5, 0.9, 2.8); }, [0, -6.5, 0]);
  part('crank', 'Crankshaft', '#9fb1c3', 0.95, (g) => { cyl(g, 'x', 6, 0.2, 0, 0.32, 13.2, 20); for (let i = 0; i < 6; i++) { box(g, 0.55 + i * 2, -0.15, -0.5, 0.25, 1.2, 1); box(g, 1.2 + i * 2, -0.15, -0.5, 0.25, 1.2, 1); cyl(g, 'x', 1 + i * 2, 0.2 + 0.7 * PH[i], 0, 0.26, 0.9, 16); cyl(g, 'x', 0.67 + i * 2, 0.2 - 0.7 * PH[i], 0, 0.75, 0.22, 24); } }, [0, -3.6, 0]);
  part('pistons', 'Pistons & rods', '#c3cfdb', 0.9, (g) => { for (let i = 0; i < 6; i++) { const y = PH[i] > 0 ? 3.2 : 2.6; cyl(g, 'y', 1 + i * 2, y, 0, 0.7, 1); box(g, 0.85 + i * 2, 0.9, -0.15, 0.3, y - 1.4, 0.3); } }, [0, 3.4, 0]);
  part('head', 'Cylinder head & injectors', '#4a6a92', 0.5, (g) => { box(g, -0.1, 4.25, -2.1, 12.2, 1.4, 4.2); for (let i = 0; i < 12; i++) cyl(g, 'y', 0.6 + i * 0.95, 5.7, 0.9, 0.12, 0.25, 10); }, [0, 6.6, 0]);
  part('valves', 'Valves & springs', '#d6dee6', 0.95, (g) => { for (let i = 0; i < 6; i++) for (const dz of [-0.6, 0.6]) for (const dx of [-0.35, 0.35]) { cyl(g, 'y', 1 + i * 2 + dx, 6.3, dz, 0.07, 1.3, 10); cyl(g, 'y', 1 + i * 2 + dx, 6.7, dz, 0.18, 0.5, 12); } }, [0, 8.6, 0]);
  part('cams', 'Camshafts', '#b8c6d4', 0.95, (g) => { for (const dz of [-0.6, 0.6]) { cyl(g, 'x', 6, 7.25, dz, 0.16, 12.4, 14); for (let i = 0; i < 12; i++) box(g, 0.75 + i * 0.97, 7.05, dz - 0.14, 0.22, 0.55, 0.28); } }, [0, 10.4, 0]);
  part('intakeX', 'Valve cover', '#1f4f8f', 0.6, (g) => { box(g, 0, 7.6, -1.9, 12, 0.9, 3.8); box(g, 0.4, 8.5, -1.4, 11.2, 0.25, 2.8); }, [0, 12.6, 0]);
  part('intake', 'Air intake / EGR', '#556b80', 0.5, (g) => { box(g, 0.3, 4.6, 2.2, 11.4, 1, 1); for (let i = 0; i < 6; i++) box(g, 0.7 + i * 2, 4.7, 2.0, 0.6, 0.8, 0.4); cyl(g, 'z', 11.2, 5.1, 3.6, 0.45, 1.6, 18); }, [0, 1.2, 3.6]);
  part('exhaust', 'Exhaust manifold', '#7a6a5e', 0.6, (g) => { box(g, 0.4, 3.8, -3.3, 11.2, 0.8, 0.8); for (let i = 0; i < 6; i++) box(g, 0.75 + i * 2, 3.9, -2.6, 0.5, 0.6, 0.6); }, [0, 0.4, -3.2]);
  part('turbo', 'Turbocharger', '#9aa7b4', 0.9, (g) => { cyl(g, 'z', 7.5, 6, -4.3, 1.15, 1.1, 30); cyl(g, 'z', 7.5, 6, -5.5, 1, 1, 30); cyl(g, 'z', 7.5, 6, -4.9, 0.45, 2.6, 18); cyl(g, 'y', 7.5, 4.6, -4.3, 0.35, 2, 16); }, [0, 3.6, -3.5]);
  part('damper', 'Fan drive & pulley', '#3b4754', 0.6, (g) => { cyl(g, 'x', -0.8, 0.8, 0, 1.6, 0.7, 36); cyl(g, 'x', -1.4, 0.8, 0, 1.1, 0.5, 32); cyl(g, 'x', -0.6, 3.2, 1.6, 0.7, 0.6, 24); }, [-5.5, 0, 0]);
  part('bores', 'Flywheel housing', '#2e3c4b', 0.5, (g) => { cyl(g, 'x', 12.7, 1.3, 0, 3, 1.3, 40); cyl(g, 'x', 13.5, 1.3, 0, 2.4, 0.4, 36); }, [2.8, 0, 0]);
  const AX = 19.5;
  part('pipe', 'Exhaust pipe', '#8b8f95', 0.8, (g) => { cyl(g, 'z', 7.5, 6, -6.6, 0.42, 1.6, 18); cyl(g, 'x', 11.4, 6, -7.4, 0.42, 8.2, 18); cyl(g, 'z', 15.5, 6, -4.2, 0.42, 6.4, 18); cyl(g, 'x', 17.4, 6, -1, 0.42, 4.2, 18); }, [1, 0.6, -1.2], 'after');
  part('dpf', 'DOC / DPF (particulate filter)', '#a0a8b2', 0.9, (g) => { cyl(g, 'x', AX + 2.8, 6, -1, 1.9, 5.6, 40); for (const x of [AX, AX + 2.8, AX + 5.6]) cyl(g, 'x', x, 6, -1, 1.98, 0.18, 40); }, [3.2, 2.6, 0], 'after');
  part('scr', 'SCR catalyst', '#a6aeb8', 0.9, (g) => { cyl(g, 'x', AX + 2.8, 1.4, -1, 1.9, 5.6, 40); for (const x of [AX, AX + 2.8, AX + 5.6]) cyl(g, 'x', x, 1.4, -1, 1.98, 0.18, 40); cyl(g, 'y', AX + 6.4, 3.7, -1, 0.55, 2.6, 18); }, [3.2, -0.6, 0], 'after');
  part('doser', 'DEF doser', '#e0b23c', 0.6, (g) => { box(g, AX + 5.95, 3.2, -2.6, 0.9, 0.9, 1); cyl(g, 'z', AX + 6.4, 3.65, -1.7, 0.16, 1, 12); }, [5.2, 0.6, -1.6], 'after');
  part('nox', 'NOx sensors', '#e6e9ec', 0.8, (g) => { cyl(g, 'y', 18, 6.8, -1, 0.16, 1.3, 12); box(g, 17.7, 7.4, -1.3, 0.6, 0.35, 0.6); cyl(g, 'y', AX + 7.2, 3.6, -1, 0.16, 1.3, 12); box(g, AX + 6.9, 4.2, -1.3, 0.6, 0.35, 0.6); }, [1.6, 2.4, 0.6], 'after');
  part('deftank', 'DEF tank', '#2f6fb3', 0.35, (g) => { box(g, AX - 0.5, -3.9, 1.4, 6.8, 3, 3.6); cyl(g, 'y', AX + 5.3, -0.7, 2.6, 0.45, 0.5, 18); }, [3.2, -2.6, 2.4], 'after');
  return parts;
}

// ── maths ──
const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]), dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return a.map((v) => v / l); };
function persp(f: number, a: number, n: number, fa: number) { const t = 1 / Math.tan(f / 2); return [t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (fa + n) / (n - fa), -1, 0, 0, 2 * fa * n / (n - fa), 0]; }
function look(e: number[], c: number[], u: number[]) { const z = norm(sub(e, c)), x = norm(cross(u, z)), y = cross(z, x); return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]; }
function mul(a: number[], b: number[]) { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return o; }
const lerp = (a: number, b: number, t: number) => a + (b - a) * t, clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ease = (t: number) => (t = clamp(t, 0, 1), t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);
const RED: V3 = [1, 0.18, 0.12], AMBER: V3 = [1, 0.62, 0.08];
const css = (c: V3, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

type Step = { kind: 'intro' | 'code' | 'maker' | 'end'; at: number; to: number; code?: FaultCode; codes?: FaultCode[] };
const INTRO = 7.5, PER = 5.5;

export function FaultEngine3D({ unit, truck, codes, focus }: { unit: string; truck?: string; codes: FaultCode[]; focus?: string | null }) {
  const wrap = useRef<HTMLDivElement>(null), glRef = useRef<HTMLCanvasElement>(null), uiRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  const [stepIdx, setStepIdx] = useState(0);
  const [run, setRun] = useState(0);              // bump to replay
  const [failed, setFailed] = useState(false);
  const wide = size.w >= 700;

  // timeline: intro/explode, then one step per code that points to a part, then the manufacturer-only codes, then the end
  const steps = useMemo<Step[]>(() => {
    const chosen = focus ? codes.filter((c) => c.key === focus) : codes;
    const withPart = chosen.filter((c) => c.part).sort((a, b) => (b.severity === 'high' ? 1 : 0) - (a.severity === 'high' ? 1 : 0) || b.count - a.count);
    const seen = new Set<string>(); const list: FaultCode[] = [];
    for (const c of withPart) { if (!focus && seen.has(c.part!)) continue; seen.add(c.part!); list.push(c); }
    const others = chosen.filter((c) => !c.part);
    const out: Step[] = [{ kind: 'intro', at: 0, to: INTRO }];
    let t = INTRO;
    for (const c of list) { out.push({ kind: 'code', at: t, to: t + PER, code: c }); t += PER; }
    if (others.length) { out.push({ kind: 'maker', at: t, to: t + PER + 1, codes: others }); t += PER + 1; }
    out.push({ kind: 'end', at: t, to: t + 999, codes: list });
    return out;
  }, [codes, focus]);

  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => { const w = el.clientWidth; setSize({ w, h: Math.round(Math.min(w * 9 / 16, 640)) }); });
    ro.observe(el); return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = glRef.current!, uc = uiRef.current!;
    const gl = cv.getContext('webgl', { antialias: true }); if (!gl) { setFailed(true); return; }
    const ui = uc.getContext('2d')!;
    const sh = (t: number, s: string) => { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const prog = gl.createProgram()!; gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { setFailed(true); return; }
    gl.useProgram(prog);
    const L: Record<string, any> = {}; for (const k of ['p', 'n']) L[k] = gl.getAttribLocation(prog, k); for (const k of ['VP', 'off', 'col', 'eye', 'glow', 'metal', 'dim']) L[k] = gl.getUniformLocation(prog, k);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
    const parts = buildParts();
    for (const p of parts) {
      p.b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, p.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(p.geo.p), gl.STATIC_DRAW);
      p.nb = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, p.nb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(p.geo.n), gl.STATIC_DRAW);
    }
    const byKey = (k: string) => parts.find((p) => p.key === k);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = size.w, H = size.h;
    cv.width = W * dpr; cv.height = H * dpr; uc.width = W * dpr; uc.height = H * dpr;
    const shiftK = wide ? -0.30 : 0;
    let raf = 0, last = -1; const t0 = performance.now();
    const colorOf = (c?: FaultCode): V3 => (c?.severity === 'high' ? RED : AMBER);

    const frame = () => {
      const t = (performance.now() - t0) / 1000;
      const si = Math.max(0, steps.findIndex((s) => t >= s.at && t < s.to));
      if (si !== last) { last = si; setStepIdx(si); }
      const step = steps[si];
      // camera
      const ex = ease(span(t, 2.5, 6.5));
      const codeSteps = steps.filter((s) => s.kind === 'code');
      const camFor = (s: Step | undefined) => {
        const p = s?.code?.part ? byKey(s.code.part) : null;
        if (!p) return { target: [13, 6.2, -0.5], yaw: 0.55 - t * 0.02, dist: 66, pitch: 0.26, shift: 0 };
        const c = p.center.map((v, k) => v + p.explode[k]);
        const after = p.group === 'after';
        return { target: [c[0] + (after ? 2 : 0), c[1] - (after ? 1.2 : 0), c[2]], yaw: after ? 0.3 : 0.45, dist: after ? 30 : 34, pitch: 0.24, shift: shiftK };
      };
      let cam;
      if (step.kind === 'code') {
        const prev = steps[si - 1];
        const a = camFor(prev && prev.kind === 'code' ? prev : undefined), b = camFor(step), k = ease(span(t, step.at, step.at + 1.4));
        cam = { target: a.target.map((v, i) => lerp(v, b.target[i], k)), yaw: lerp(a.yaw, b.yaw, k), dist: lerp(a.dist, b.dist, k), pitch: lerp(a.pitch, b.pitch, k), shift: lerp(a.shift, b.shift, k) };
      } else if (step.kind === 'intro') {
        cam = { target: [lerp(11.5, 13, ex), lerp(2.8, 6.2, ex), -0.5], yaw: 0.55 - t * 0.022, dist: lerp(40, 66, ex), pitch: lerp(0.32, 0.26, ex), shift: 0 };
      } else {
        const prev = codeSteps[codeSteps.length - 1];
        const a = prev ? camFor(prev) : { ...camFor(undefined), shift: 0 }, b = { ...camFor(undefined), shift: shiftK * 0.75 }, k = ease(span(t, step.at, step.at + 1.6));
        cam = { target: a.target.map((v, i) => lerp(v, b.target[i], k)), yaw: lerp(a.yaw, b.yaw, k), dist: lerp(a.dist, b.dist, k), pitch: lerp(a.pitch, b.pitch, k), shift: lerp(a.shift, b.shift, k) };
      }
      const eye = [cam.target[0] + Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, cam.target[1] + Math.sin(cam.pitch) * cam.dist, cam.target[2] + Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist];
      const PM = persp(0.62, W / H, 0.5, 300); PM[8] = cam.shift;
      const VP = mul(PM, look(eye, cam.target, [0, 1, 0]));
      const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 1.1);
      const focusing = step.kind === 'code';
      const shown = new Set(steps.filter((s) => s.kind === 'code' && s.at <= t).map((s) => s.code!.part));
      gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0.03, 0.05, 0.09, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(L.VP, false, VP); gl.uniform3fv(L.eye, eye);
      for (const p of parts) {
        let glow: number[] = [0, 0, 0], dim = 0;
        if (focusing) dim = p.key === step.code!.part ? 0 : 0.7;
        if (shown.has(p.key as PartKey)) {
          const s = steps.find((x) => x.kind === 'code' && x.code!.part === p.key)!;
          const on = focusing && step.code!.part === p.key;
          const k = on ? span(t, step.at, step.at + 0.6) * (0.55 + 0.45 * pulse) : 0.3 + 0.15 * pulse;
          glow = colorOf(s.code).map((v) => v * k * 0.9); dim = on ? 0 : Math.min(dim, 0.35);
        }
        gl.uniform3fv(L.off, p.explode.map((v) => v * ex)); gl.uniform3fv(L.col, p.color); gl.uniform1f(L.metal, p.metal); gl.uniform3fv(L.glow, glow); gl.uniform1f(L.dim, dim);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.b!); gl.enableVertexAttribArray(L.p); gl.vertexAttribPointer(L.p, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.nb!); gl.enableVertexAttribArray(L.n); gl.vertexAttribPointer(L.n, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, p.n);
      }
      // overlay: vignette, part names while it comes apart, a ring on the problem part + a line to the card
      ui.setTransform(dpr, 0, 0, dpr, 0, 0); ui.clearRect(0, 0, W, H);
      const vg = ui.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.75); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)'); ui.fillStyle = vg; ui.fillRect(0, 0, W, H);
      const proj = (p3: number[]) => { const x = VP[0] * p3[0] + VP[4] * p3[1] + VP[8] * p3[2] + VP[12], y = VP[1] * p3[0] + VP[5] * p3[1] + VP[9] * p3[2] + VP[13], w = VP[3] * p3[0] + VP[7] * p3[1] + VP[11] * p3[2] + VP[15]; return [(x / w * 0.5 + 0.5) * W, (1 - (y / w * 0.5 + 0.5)) * H]; };
      ui.shadowColor = 'rgba(0,0,0,.85)'; ui.shadowBlur = 5; ui.font = `600 ${wide ? 13 : 11}px system-ui, sans-serif`;
      if (step.kind === 'intro' && W >= 520) {
        const a = Math.min(span(t, 4.0, 5.2), 1 - span(t, INTRO - 0.6, INTRO));
        if (a > 0.01) for (const k of ['intakeX', 'cams', 'head', 'pistons', 'crank', 'pan', 'turbo', 'dpf', 'scr', 'deftank']) {
          const p = byKey(k)!; const [sx, sy] = proj(p.center.map((v, i) => v + p.explode[i] * ex));
          ui.globalAlpha = a; ui.strokeStyle = 'rgba(140,180,230,.6)'; ui.lineWidth = 1; ui.beginPath(); ui.moveTo(sx, sy); ui.lineTo(sx + 26, sy - 16); ui.stroke();
          ui.fillStyle = '#d6e6fa'; ui.fillText(p.name, sx + 29, sy - 18);
        }
        ui.globalAlpha = 1;
      }
      for (const s of steps) {
        if (s.kind !== 'code' || s.at > t) continue;
        const p = byKey(s.code!.part!)!; const [sx, sy] = proj(p.center.map((v, i) => v + p.explode[i] * ex));
        const on = s === step, c = colorOf(s.code);
        ui.globalAlpha = on ? 1 : 0.7; ui.strokeStyle = css(c, 0.95); ui.lineWidth = 3; ui.beginPath(); ui.arc(sx, sy, (on ? 13 : 9) + 5 * pulse, 0, 7); ui.stroke();
        ui.fillStyle = css(c); ui.beginPath(); ui.arc(sx, sy, 4, 0, 7); ui.fill();
        if (on && wide) { const a = span(t, s.at + 0.6, s.at + 1.2); ui.globalAlpha = a; ui.strokeStyle = css(c, 0.85); ui.lineWidth = 2; ui.beginPath(); ui.moveTo(Math.min(410, W * 0.42), 120); ui.lineTo(sx - 16, sy); ui.stroke(); }
        else if (!on) { ui.fillStyle = css(c); ui.fillText(s.code!.label, sx + 16, sy + 4); }
        ui.globalAlpha = 1;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); for (const p of parts) { gl.deleteBuffer(p.b!); gl.deleteBuffer(p.nb!); } gl.deleteProgram(prog); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, steps, run, wide]);

  const step = steps[stepIdx] || steps[0];
  const sevColor = (c?: FaultCode) => (c?.severity === 'high' ? '#ff4b3a' : '#ffa31a');
  const cardCls = wide ? 'absolute left-4 top-16 w-[380px]' : 'mt-2 w-full';
  return (
    <div ref={wrap} className="w-full">
      <div className="relative overflow-hidden rounded-xl bg-[#05070d]" style={{ height: size.h }}>
        <canvas ref={glRef} style={{ position: 'absolute', inset: 0, width: size.w, height: size.h }} />
        <canvas ref={uiRef} style={{ position: 'absolute', inset: 0, width: size.w, height: size.h, pointerEvents: 'none' }} />
        <div className="pointer-events-none absolute left-4 top-3 text-white">
          <div className="text-xl font-extrabold leading-tight">UNIT {unit}</div>
          {truck && <div className="text-xs font-semibold text-blue-300">{truck} · engine fault check</div>}
        </div>
        <button onClick={() => { setRun((r) => r + 1); setStepIdx(0); }} className="absolute right-3 top-3 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur hover:bg-white/20">↻ Replay</button>
        {failed && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-300">This device can't show 3D. The code details are below.</div>}
        {wide && <StepCard step={step} wide sevColor={sevColor} className={cardCls} />}
      </div>
      {!wide && <StepCard step={step} wide={false} sevColor={sevColor} className={cardCls} />}
    </div>
  );
}

function StepCard({ step, wide, sevColor, className }: { step: Step; wide: boolean; sevColor: (c?: FaultCode) => string; className: string }) {
  const box = `rounded-xl border-2 p-4 ${wide ? 'bg-[#08101e]/90 text-white backdrop-blur' : 'bg-slate-900 text-white'}`;
  if (step.kind === 'intro') return <div className={`${className} ${box} border-blue-400/40`} style={{ display: wide ? 'none' : undefined }}><div className="text-sm text-slate-300">Taking the engine apart…</div></div>;
  if (step.kind === 'code' && step.code) {
    const c = step.code;
    return (
      <div className={`${className} ${box}`} style={{ borderColor: sevColor(c) }}>
        <div className="text-xs font-extrabold" style={{ color: sevColor(c) }}>● {c.severity === 'high' ? 'HIGH' : 'CHECK'}</div>
        <div className="mt-1 text-2xl font-extrabold">{c.label}</div>
        <div className="text-lg font-bold" style={{ color: sevColor(c) }}>{c.description}</div>
        {c.fmiText && <div className="text-sm text-slate-300">FMI {c.fmi}: {c.fmiText}</div>}
        <div className="mt-1 text-sm text-blue-200">{c.system}</div>
        <div className="text-xs text-slate-400">{c.count}× {c.last_at ? `· last ${dateTime(c.last_at)}` : ''}</div>
        <div className="mt-2 text-sm font-semibold text-slate-100">→ {c.check}</div>
      </div>
    );
  }
  if (step.kind === 'maker' && step.codes) {
    const maker = step.codes.filter((c) => c.maker), other = step.codes.filter((c) => !c.maker);
    return (
      <div className={`${className} ${box} border-amber-400/80`}>
        {maker.length > 0 && <>
          <div className="font-extrabold text-amber-300">Manufacturer-only codes</div>
          <div className="mb-2 text-xs text-slate-300">The meaning is only in the engine maker's software (Detroit DiagnosticLink) — have the shop read them:</div>
          {maker.map((c) => <div key={c.key} className="flex justify-between gap-3 py-0.5 text-sm"><b>{c.label}</b><span className="text-slate-300">{c.count}×</span><span style={{ color: sevColor(c) }} className="text-xs font-extrabold">{c.severity === 'high' ? 'HIGH' : 'MED'}</span></div>)}
        </>}
        {other.length > 0 && <>
          <div className={`font-extrabold text-amber-300 ${maker.length ? 'mt-3' : ''}`}>Other codes</div>
          {other.map((c) => <div key={c.key} className="py-0.5 text-sm"><b>{c.label}</b> — {c.description}{c.fmiText ? ` (${c.fmiText})` : ''}</div>)}
        </>}
      </div>
    );
  }
  const list = step.codes || [];
  return (
    <div className={`${className} ${box} border-blue-400/70`}>
      <div className="font-extrabold">What to check</div>
      {list.length ? list.map((c, i) => <div key={c.key} className="mt-1 flex gap-2 text-sm"><span className="mt-0.5 inline-flex h-5 w-5 flex-none items-center justify-center rounded-full text-xs font-extrabold text-slate-900" style={{ background: sevColor(c) }}>{i + 1}</span><span><b>{c.system}</b> — {c.check}</span></div>)
        : <div className="mt-1 text-sm text-slate-300">These codes don't point to one part — have the shop scan the engine.</div>}
    </div>
  );
}
