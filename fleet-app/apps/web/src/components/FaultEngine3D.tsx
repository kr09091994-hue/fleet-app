// 3D fault-code explainer: your real truck (the Meshy Cascadia) with the problem part shown glowing right where it
// sits on the truck, then a close-up of a realistic 3D model of that part (made with Meshy, Settings → 3D models)
// with a card that says what the code means and what to check. Plain WebGL, no library.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PART_VIEW, type FaultCode } from '../lib/faultKnowledge';
import { loadTruckModel, type Model } from '../lib/truckGl';
import { dateTime } from '../lib/format';

const VS = `attribute vec3 aPos; attribute vec3 aNrm; attribute vec2 aUv; uniform mat4 uVP; uniform vec4 uM; uniform float uRot;
varying vec3 vN; varying vec2 vUv; varying vec3 vW;
void main(){ float c = cos(uRot), s = sin(uRot); vec3 p = aPos * uM.w; p = vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z) + uM.xyz;
  vec3 n = normalize(aNrm); vN = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z); vUv = aUv; vW = p; gl_Position = uVP * vec4(p, 1.0); }`;
const FS = `precision highp float; varying vec3 vN; varying vec2 vUv; varying vec3 vW; uniform sampler2D uTex; uniform vec3 uEye; uniform vec3 uGlow; uniform float uDim; uniform float uXray;
void main(){ vec3 base = texture2D(uTex, vUv).rgb; vec3 N = normalize(vN); vec3 V = normalize(uEye - vW);
  vec3 L = normalize(vec3(0.4, 0.5, 0.8)); float d = max(dot(N, L), 0.0); float sky = 0.5 + 0.5 * N.z;
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 40.0) * 0.35; float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
  vec3 c = base * (0.35 + 0.3 * sky + 0.6 * d) + vec3(1.0) * spec + vec3(0.3, 0.5, 0.9) * rim * 0.25;
  c = mix(c, c * 0.25 + vec3(0.03, 0.05, 0.1), uDim);
  c += uGlow * (0.45 + rim * 1.6);
  gl_FragColor = vec4(mix(c, uGlow * (0.6 + rim * 1.5) + c * 0.25, uXray), 1.0); }`;
// a flat disc on the ground (shadow / pulse ring)
const GVS = `attribute vec2 aQ; uniform mat4 uVP; uniform vec4 uG; varying vec2 vQ; void main(){ vQ = aQ; gl_Position = uVP * vec4(uG.x + aQ.x * uG.z, uG.y + aQ.y * uG.z, uG.w, 1.0); }`;
const GFS = `precision highp float; varying vec2 vQ; uniform vec4 uC; uniform float uRing; void main(){ float r = length(vQ); float a = uRing > 0.5 ? smoothstep(0.78, 0.9, r) * (1.0 - smoothstep(0.92, 1.0, r)) : (1.0 - smoothstep(0.3, 1.0, r)); gl_FragColor = vec4(uC.rgb, uC.a * a); }`;

type Gpu = { pos: WebGLBuffer; nrm: WebGLBuffer; uv: WebGLBuffer; idx: WebGLBuffer; n: number; u32: boolean; tex: WebGLTexture; r: number; zTop: number };
type Step = { kind: 'intro' | 'code' | 'maker' | 'end'; at: number; to: number; code?: FaultCode; codes?: FaultCode[] };
const INTRO = 3, PER = 8;
const TRUCK_LEN = 10;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t, clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ease = (t: number) => (t = clamp(t, 0, 1), t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);
const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]), dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return a.map((v) => v / l); };
function persp(f: number, a: number, n: number, fa: number) { const t = 1 / Math.tan(f / 2); return [t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (fa + n) / (n - fa), -1, 0, 0, 2 * fa * n / (n - fa), 0]; }
function look(e: number[], c: number[], u: number[]) { const z = norm(sub(e, c)), x = norm(cross(u, z)), y = cross(z, x); return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]; }
function mul(a: number[], b: number[]) { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return o; }
const sevRGB = (c?: FaultCode) => (c?.severity === 'high' ? [1, 0.2, 0.12] : [1, 0.6, 0.08]);

export function FaultEngine3D({ unit, truck, codes, focus }: { unit: string; truck?: string; codes: FaultCode[]; focus?: string | null }) {
  const wrap = useRef<HTMLDivElement>(null), glRef = useRef<HTMLCanvasElement>(null), uiRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  const [stepIdx, setStepIdx] = useState(0);
  const [run, setRun] = useState(0);
  const [failed, setFailed] = useState(false);
  const [models, setModels] = useState<Record<string, Model>>({});
  const [loading, setLoading] = useState(true);
  const wide = size.w >= 700;

  const steps = useMemo<Step[]>(() => {
    const chosen = focus ? codes.filter((c) => c.key === focus) : codes;
    const withPart = chosen.filter((c) => c.part).sort((a, b) => (b.severity === 'high' ? 1 : 0) - (a.severity === 'high' ? 1 : 0) || b.count - a.count);
    const out: Step[] = [{ kind: 'intro', at: 0, to: INTRO }]; let t = INTRO;
    for (const c of withPart) { out.push({ kind: 'code', at: t, to: t + PER, code: c }); t += PER; }
    const others = chosen.filter((c) => !c.part);
    if (others.length) { out.push({ kind: 'maker', at: t, to: t + 7, codes: others }); t += 7; }
    out.push({ kind: 'end', at: t, to: t + 9999, codes: withPart });
    return out;
  }, [codes, focus]);

  // load the truck + the part models these codes need
  useEffect(() => {
    let off = false;
    const need = Array.from(new Set(steps.filter((s) => s.code?.part).map((s) => PART_VIEW[s.code!.part!].model)));
    (async () => {
      const got: Record<string, Model> = {};
      try { got.truck = await loadTruckModel(); } catch { /* no truck */ }
      try {
        const list: any[] = await fetch('/api/yard-models', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : []));
        await Promise.all(need.map(async (k) => { const m = list.find((x) => x.kind === k); if (m) { try { got[k] = await loadTruckModel(`/api/yard-models/${k}/model?v=${m.version}`); } catch { /* skip */ } } }));
      } catch { /* none */ }
      if (!off) { setModels(got); setLoading(false); }
    })();
    return () => { off = true; };
  }, [steps]);

  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => { const w = el.clientWidth; setSize({ w, h: Math.round(Math.min(w * 9 / 16, 640)) }); });
    ro.observe(el); return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (loading) return;
    const cv = glRef.current!, uc = uiRef.current!;
    const gl = cv.getContext('webgl', { antialias: true }); if (!gl) { setFailed(true); return; }
    gl.getExtension('OES_element_index_uint');
    const ui = uc.getContext('2d')!;
    const mk = (vs: string, fs: string) => { const p = gl.createProgram()!; for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o); } gl.linkProgram(p); return p; };
    const P = mk(VS, FS), GP = mk(GVS, GFS);
    if (!gl.getProgramParameter(P, gl.LINK_STATUS)) { setFailed(true); return; }
    const U = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
    const gpu: Record<string, Gpu> = {}; const bmps: Promise<void>[] = [];
    for (const [k, m] of Object.entries(models)) {
      const buf = (d: ArrayBufferView, tgt = gl.ARRAY_BUFFER) => { const b = gl.createBuffer()!; gl.bindBuffer(tgt, b); gl.bufferData(tgt, d, gl.STATIC_DRAW); return b; };
      let r = 0, zTop = 0; for (let i = 0; i < m.pos.length; i += 3) { r = Math.max(r, Math.hypot(m.pos[i], m.pos[i + 1])); zTop = Math.max(zTop, m.pos[i + 2]); }
      const tex = gl.createTexture()!;
      gpu[k] = { pos: buf(m.pos), nrm: buf(m.nrm), uv: buf(m.uv), idx: buf(m.idx, gl.ELEMENT_ARRAY_BUFFER), n: m.idx.length, u32: m.idx instanceof Uint32Array, tex, r, zTop };
      bmps.push(createImageBitmap(m.jpg as any).then((img) => { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }));
    }
    const quad = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = size.w, H = size.h;
    cv.width = W * dpr; cv.height = H * dpr; uc.width = W * dpr; uc.height = H * dpr;
    const shift = wide ? -0.32 : 0;
    let raf = 0, last = -1, t0 = 0, ready = false;
    Promise.all(bmps).then(() => { ready = true; t0 = performance.now(); });

    const draw = (k: string, at: number[], scale: number, rot: number, glow: number[], dim: number, xray = 0) => {
      const g = gpu[k]; if (!g) return;
      gl.useProgram(P);
      gl.uniform4f(U(P, 'uM'), at[0], at[1], at[2], scale); gl.uniform1f(U(P, 'uRot'), rot);
      gl.uniform3fv(U(P, 'uGlow'), glow); gl.uniform1f(U(P, 'uDim'), dim); gl.uniform1f(U(P, 'uXray'), xray);
      const a = (n: string) => gl.getAttribLocation(P, n);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.pos); gl.enableVertexAttribArray(a('aPos')); gl.vertexAttribPointer(a('aPos'), 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.nrm); gl.enableVertexAttribArray(a('aNrm')); gl.vertexAttribPointer(a('aNrm'), 3, gl.BYTE, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.uv); gl.enableVertexAttribArray(a('aUv')); gl.vertexAttribPointer(a('aUv'), 2, gl.UNSIGNED_SHORT, true, 0, 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, g.tex); gl.uniform1i(U(P, 'uTex'), 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx); gl.drawElements(gl.TRIANGLES, g.n, g.u32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
    };
    const disc = (x: number, y: number, r: number, z: number, c: number[], ring = false) => {
      gl.useProgram(GP); gl.uniform4f(U(GP, 'uG'), x, y, r, z); gl.uniform4fv(U(GP, 'uC'), c); gl.uniform1f(U(GP, 'uRing'), ring ? 1 : 0);
      const a = gl.getAttribLocation(GP, 'aQ'); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = ready ? (performance.now() - t0) / 1000 : 0;
      const si = Math.max(0, steps.findIndex((s) => t >= s.at && t < s.to));
      if (si !== last) { last = si; setStepIdx(si); }
      const step = steps[si];
      const view = step.code?.part ? PART_VIEW[step.code.part] : null;
      const loc = view ? [view.at[0] * TRUCK_LEN, view.at[1] * TRUCK_LEN, view.at[2] * TRUCK_LEN] : [0, 0, 1.5];
      const lt = step.kind === 'code' ? t - step.at : 0;
      // phase A (truck + where the part is) → phase B (close-up of the real part)
      const hasPart = !!(view && gpu[view.model]);
      const toClose = step.kind === 'code' && hasPart ? ease(span(lt, 3.0, 4.2)) : 0;
      const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 1.2);
      const col = sevRGB(step.code);
      // camera
      let target: number[], eye: number[], sh = 0;
      if (toClose < 0.5) {
        const k = step.kind === 'code' ? ease(span(lt, 0, 2.2)) : 0;
        const yaw = step.kind === 'code' ? lerp(t * 0.15, Math.atan2(loc[1], loc[0]) + (loc[1] < 0 ? -0.9 : 0.9), k) : 0.9 + t * 0.2;
        const dist = lerp(16, 10, k * (view ? 1 : 0)), pitch = lerp(0.42, 0.32, k);
        target = [lerp(0, loc[0], k), lerp(0, loc[1], k), lerp(1.8, loc[2], k)];
        eye = [target[0] + Math.cos(yaw) * Math.cos(pitch) * dist, target[1] + Math.sin(yaw) * Math.cos(pitch) * dist, target[2] + Math.sin(pitch) * dist];
        sh = step.kind === 'code' ? shift * k : step.kind === 'intro' ? 0 : shift * 0.6;
      } else {
        const gg = gpu[view!.model]; const zc = gg.zTop * (6.2 / Math.max(0.2, gg.r * 2)) / 2;
        const yaw = 0.6 + lt * 0.45, dist = 9.5;
        target = [0, 0, zc]; eye = [Math.cos(yaw) * dist, Math.sin(yaw) * dist, zc + 3.4]; sh = shift;
      }
      const PM = persp(0.7, W / H, 0.1, 200); PM[8] = sh;
      const VP = mul(PM, look(eye, target, [0, 0, 1]));
      gl.viewport(0, 0, cv.width, cv.height);
      const flash = step.kind === 'code' && hasPart ? Math.max(0, 1 - Math.abs(lt - 3.6) / 0.6) : 0;
      gl.clearColor(0.03 + flash * 0.25, 0.05 + flash * 0.25, 0.09 + flash * 0.3, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(P); gl.uniformMatrix4fv(U(P, 'uVP'), false, VP); gl.uniform3fv(U(P, 'uEye'), eye);
      gl.useProgram(GP); gl.uniformMatrix4fv(U(GP, 'uVP'), false, VP);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      if (toClose < 0.5) {
        // floor glow + truck
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
        disc(0, 0, 9, 0, [0.15, 0.3, 0.6, 0.35]); disc(0, 0, 5.5, 0.01, [0, 0, 0, 0.6]);
        if (view) { disc(loc[0], loc[1], 1.6 + 0.6 * pulse, 0.02, [col[0], col[1], col[2], 0.9], true); }
        gl.depthMask(true); gl.disable(gl.BLEND);
        draw('truck', [0, 0, 0], TRUCK_LEN, 0, [0, 0, 0], step.kind === 'code' ? 0.55 * ease(span(lt, 0.5, 1.5)) : 0);
        // the part, seen through the truck (x-ray), right where it is
        if (view && step.kind === 'code') {
          const a = ease(span(lt, 0.8, 1.6));
          gl.depthFunc(gl.ALWAYS);
          if (gpu[view.model]) draw(view.model, [loc[0], loc[1], loc[2] - view.size * TRUCK_LEN * 0.3], view.size * TRUCK_LEN, t * 0.6, col.map((v) => v * a * (0.6 + 0.4 * pulse)), 0, 0.75 * a);
          gl.depthFunc(gl.LEQUAL);
        }
      } else {
        // close-up: the real part, turning, glowing
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
        disc(0, 0, 6, 0, [col[0] * 0.4, col[1] * 0.4, col[2] * 0.4, 0.5]); disc(0, 0, 4.2 + 0.4 * pulse, 0.01, [col[0], col[1], col[2], 0.8], true);
        gl.depthMask(true); gl.disable(gl.BLEND);
        const g = gpu[view!.model];
        draw(view!.model, [0, 0, 0.05], 6.2 / Math.max(0.2, g.r * 2), 0, col.map((v) => v * (0.12 + 0.18 * pulse)), 0);
      }
      // overlay
      ui.setTransform(dpr, 0, 0, dpr, 0, 0); ui.clearRect(0, 0, W, H);
      const vg = ui.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.75); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.6)'); ui.fillStyle = vg; ui.fillRect(0, 0, W, H);
      if (!ready) { ui.fillStyle = '#cfe0f5'; ui.font = '600 15px system-ui'; ui.textAlign = 'center'; ui.fillText('Loading 3D models…', W / 2, H / 2); ui.textAlign = 'left'; return; }
      if (view && step.kind === 'code' && toClose < 0.5) {
        const x = VP[0] * loc[0] + VP[4] * loc[1] + VP[8] * loc[2] + VP[12], y = VP[1] * loc[0] + VP[5] * loc[1] + VP[9] * loc[2] + VP[13], w = VP[3] * loc[0] + VP[7] * loc[1] + VP[11] * loc[2] + VP[15];
        const sx = (x / w * 0.5 + 0.5) * W, sy = (1 - (y / w * 0.5 + 0.5)) * H, a = span(lt, 1.0, 1.6);
        ui.globalAlpha = a; ui.strokeStyle = `rgba(${col.map((v) => Math.round(v * 255)).join(',')},.95)`; ui.lineWidth = 3;
        ui.beginPath(); ui.arc(sx, sy, 22 + 8 * pulse, 0, 7); ui.stroke();
        ui.shadowColor = 'rgba(0,0,0,.9)'; ui.shadowBlur = 6; ui.fillStyle = '#fff'; ui.font = `800 ${wide ? 17 : 14}px system-ui, sans-serif`;
        ui.fillText(`📍 ${view.name}`, Math.min(sx + 30, W - 260), sy - 26); ui.shadowBlur = 0; ui.globalAlpha = 1;
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); for (const g of Object.values(gpu)) { gl.deleteBuffer(g.pos); gl.deleteBuffer(g.nrm); gl.deleteBuffer(g.uv); gl.deleteBuffer(g.idx); gl.deleteTexture(g.tex); } gl.deleteProgram(P); gl.deleteProgram(GP); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, steps, run, wide, loading, models]);

  const step = steps[stepIdx] || steps[0];
  const missing = useMemo(() => Array.from(new Set(steps.filter((s) => s.code?.part).map((s) => PART_VIEW[s.code!.part!]).filter((v) => !models[v.model]).map((v) => v.name))), [steps, models]);
  const cardCls = wide ? 'absolute left-4 top-16 w-[380px]' : 'mt-2 w-full';
  return (
    <div ref={wrap} className="w-full">
      <div className="relative overflow-hidden rounded-xl bg-[#05070d]" style={{ height: size.h }}>
        <canvas ref={glRef} style={{ position: 'absolute', inset: 0, width: size.w, height: size.h }} />
        <canvas ref={uiRef} style={{ position: 'absolute', inset: 0, width: size.w, height: size.h, pointerEvents: 'none' }} />
        <div className="pointer-events-none absolute left-4 top-3 text-white">
          <div className="text-xl font-extrabold leading-tight">UNIT {unit}</div>
          {truck && <div className="text-xs font-semibold text-blue-300">{truck} · fault code check</div>}
        </div>
        <button onClick={() => { setRun((r) => r + 1); setStepIdx(0); }} className="absolute right-3 top-3 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur hover:bg-white/20">↻ Replay</button>
        {failed && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-300">This device can't show 3D. The code details are below.</div>}
        {wide && <StepCard step={step} className={cardCls} wide />}
      </div>
      {!wide && <StepCard step={step} className={cardCls} wide={false} />}
      {!loading && missing.length > 0 && <p className="mt-2 text-xs text-slate-500">Realistic 3D model not made yet for: {missing.join(', ')} — make it in Settings → 3D models.</p>}
    </div>
  );
}

const sevColor = (c?: FaultCode) => (c?.severity === 'high' ? '#ff4b3a' : '#ffa31a');
function StepCard({ step, className, wide }: { step: Step; className: string; wide: boolean }) {
  const box = `rounded-xl border-2 p-4 text-white ${wide ? 'bg-[#08101e]/90 backdrop-blur' : 'bg-slate-900'}`;
  if (step.kind === 'intro') return wide ? null : <div className={`${className} ${box} border-blue-400/40`}><div className="text-sm text-slate-300">Checking the codes on this truck…</div></div>;
  if (step.kind === 'code' && step.code) {
    const c = step.code; const v = c.part ? PART_VIEW[c.part] : null;
    return (
      <div className={`${className} ${box}`} style={{ borderColor: sevColor(c) }}>
        <div className="text-xs font-extrabold" style={{ color: sevColor(c) }}>● {c.severity === 'high' ? 'HIGH' : 'CHECK'}</div>
        <div className="mt-1 text-2xl font-extrabold">{c.label}</div>
        <div className="text-lg font-bold" style={{ color: sevColor(c) }}>{c.description}</div>
        {c.fmiText && <div className="text-sm text-slate-300">FMI {c.fmi}: {c.fmiText}</div>}
        {v && <div className="mt-1 text-sm text-blue-200">📍 {v.name}</div>}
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
      {list.length ? list.map((c, i) => <div key={c.key} className="mt-1 flex gap-2 text-sm"><span className="mt-0.5 inline-flex h-5 w-5 flex-none items-center justify-center rounded-full text-xs font-extrabold text-slate-900" style={{ background: sevColor(c) }}>{i + 1}</span><span><b>{c.part ? PART_VIEW[c.part].name : c.system}</b> — {c.check}</span></div>)
        : <div className="mt-1 text-sm text-slate-300">These codes don't point to one part — have the shop scan the engine.</div>}
    </div>
  );
}
