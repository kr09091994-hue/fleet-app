// Real 3D trucks for the yard map, drawn with plain WebGL (no extra library).
// The truck model (/truck.trk) is a Meshy model, shrunk and stored nose +x, side y, up z, 1 unit long.
// The yard floor, shop and labels are the CSS 3D scene; this draws the trucks on a canvas on top of it,
// using exactly the same camera (CSS perspective + scale · rotateX(tilt) · rotateZ(rot)).

export type Cam = { rot: number; tilt: number; scale: number; W: number; H: number; P: number; cw: number; ch: number };
/** kind = which model ('truck', 'dry_van', 'reefer'…); wide = width ÷ length, for the shadow and ring. */
export type TruckInst = { x: number; y: number; heading: number; len: number; ring?: string; kind?: string; wide?: number; noShadow?: boolean };

/** A model: Meshy models come as uint16 UVs + a JPEG/PNG; the yard's own buildings use float UVs (can repeat) + a canvas texture. */
export type Model = { pos: Float32Array; nrm: Int8Array; uv: Uint16Array | Float32Array; idx: Uint16Array | Uint32Array; jpg: Blob | HTMLCanvasElement };

const modelCache = new Map<string, Promise<Model>>();
export function loadTruckModel(url = '/truck.trk'): Promise<Model> {
  const hit = modelCache.get(url); if (hit) return hit;
  const p = fetch(url, { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error('truck model ' + r.status); return r.arrayBuffer(); }).then((buf) => {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x314b5254) throw new Error('bad truck model'); // 'TRK1'
    const nv = dv.getUint32(4, true), ni = dv.getUint32(8, true), jl = dv.getUint32(12, true), short = dv.getUint32(16, true) === 1;
    let o = 20;
    const pos = new Float32Array(buf, o, nv * 3); o += nv * 12;
    const nrm = new Int8Array(buf, o, nv * 3); o += nv * 3; o += (4 - (o % 4)) % 4;
    const uv = new Uint16Array(buf, o, nv * 2); o += nv * 4;
    const idx = short ? new Uint16Array(buf, o, ni) : new Uint32Array(buf, o, ni); o += ni * (short ? 2 : 4); o += (4 - (o % 4)) % 4;
    const img = new Uint8Array(buf, o, jl);
    const jpg = new Blob([img], { type: img[0] === 0x89 && img[1] === 0x50 ? 'image/png' : 'image/jpeg' });
    return { pos, nrm, uv, idx, jpg };
  });
  p.catch(() => modelCache.delete(url));
  modelCache.set(url, p);
  return p;
}

const VS = `
attribute vec3 aPos; attribute vec3 aNrm; attribute vec2 aUv;
uniform vec4 uInst;      // x, y, heading (rad), length (px)
uniform vec4 uCam;       // rot (rad), tilt (rad), scale, perspective
uniform vec4 uView;      // W, H, cw, ch
uniform float uFlat;     // 1 = ground quad (shadow / ring)
varying vec2 vUv; varying vec3 vN; varying vec3 vMap;
void main() {
  float c = cos(uInst.z), s = sin(uInst.z);
  vec3 l = aPos * uInst.w;
  vec3 m = vec3(uInst.x + l.x * c - l.y * s, uInst.y + l.x * s + l.y * c, l.z + uFlat * 0.4);
  vMap = m; vUv = aUv;
  vec3 n = aNrm / 127.0; vN = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
  float x = m.x - uView.x * 0.5, y = m.y - uView.y * 0.5, z = m.z;
  float cr = cos(uCam.x), sr = sin(uCam.x), ct = cos(uCam.y), st = sin(uCam.y);
  float x1 = x * cr - y * sr, y1 = x * sr + y * cr;
  float y2 = y1 * ct - z * st, z2 = y1 * st + z * ct;
  float X = x1 * uCam.z, Y = y2 * uCam.z, Z = z2 * uCam.z, P = uCam.w;
  float w = P - Z;
  gl_Position = vec4(X * 2.0 * P / uView.z, -Y * 2.0 * P / uView.w, -Z * 0.00025 * w, w);
}`;
const FS = `
precision highp float;
varying vec2 vUv; varying vec3 vN; varying vec3 vMap;
uniform sampler2D uTex; uniform vec3 uEye; uniform float uFlat; uniform vec4 uRing;
void main() {
  if (uFlat > 0.5) {
    // ground quad: soft shadow (uRing.a == 0) or a status ring
    vec2 q = abs(vUv * 2.0 - 1.0);
    float d = max(q.x, q.y);
    if (uRing.a == 0.0) { float a = (1.0 - smoothstep(0.55, 1.0, length(q * vec2(1.0, 1.0)))) * 0.55; gl_FragColor = vec4(0.0, 0.0, 0.0, a); }
    else { float a = smoothstep(0.80, 0.90, d) * (1.0 - smoothstep(0.95, 1.0, d)) * uRing.a; gl_FragColor = vec4(uRing.rgb * a, a); }
    return;
  }
  vec3 base = texture2D(uTex, vUv).rgb;
  vec3 n = normalize(vN);
  vec3 L = normalize(vec3(-0.35, 0.45, 0.82));   // sun from the south-west, behind the usual camera
  float diff = max(dot(n, L), 0.0);
  float sky = 0.5 + 0.5 * n.z;                 // hemisphere light: brighter from above
  vec3 R = reflect(-L, n);
  float spec = pow(max(dot(R, normalize(uEye)), 0.0), 28.0);
  float ao = 0.80 + 0.20 * smoothstep(0.0, 7.0, vMap.z);   // a little darker right at the ground
  vec3 col = base * (0.36 + 0.28 * sky + 0.58 * diff) * ao + vec3(1.0, 0.97, 0.9) * spec * 0.35;
  gl_FragColor = vec4(col, 1.0);
}`;

export class TruckRenderer {
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private models = new Map<string, { bufs: Record<string, WebGLBuffer>; n: number; short: boolean; tex: WebGLTexture; uvFloat: boolean }>();
  private quad: Record<string, WebGLBuffer> = {};
  private loc: Record<string, any> = {};
  ready = false;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true }) as WebGLRenderingContext | null;
    if (!gl) throw new Error('WebGL not available');
    this.gl = gl;
    gl.getExtension('OES_element_index_uint');
    const sh = (t: number, src: string) => { const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader'); return s; };
    const p = gl.createProgram()!; gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    this.prog = p;
    for (const a of ['aPos', 'aNrm', 'aUv']) this.loc[a] = gl.getAttribLocation(p, a);
    for (const u of ['uInst', 'uCam', 'uView', 'uFlat', 'uTex', 'uEye', 'uRing']) this.loc[u] = gl.getUniformLocation(p, u);
    // a unit ground quad (-0.5..0.5) used for shadows and status rings
    const qp = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
    const qu = new Uint16Array([0, 0, 65535, 0, 65535, 65535, 0, 65535]);
    const qn = new Int8Array([0, 0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0]);
    this.quad.pos = this.buf(qp); this.quad.uv = this.buf(qu); this.quad.nrm = this.buf(qn);
    this.quad.idx = this.buf(new Uint16Array([0, 1, 2, 0, 2, 3]), gl.ELEMENT_ARRAY_BUFFER);
  }
  private buf(data: ArrayBufferView, target = this.gl.ARRAY_BUFFER) { const gl = this.gl; const b = gl.createBuffer()!; gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; }

  has(kind: string) { return this.models.has(kind); }
  async setModel(m: Model, kind = 'truck') {
    const gl = this.gl;
    const bufs: Record<string, WebGLBuffer> = { pos: this.buf(m.pos), nrm: this.buf(m.nrm), uv: this.buf(m.uv), idx: this.buf(m.idx, gl.ELEMENT_ARRAY_BUFFER) };
    const img = await createImageBitmap(m.jpg);
    const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img as any);
    const pot = (v: number) => (v & (v - 1)) === 0;
    if (pot(img.width) && pot(img.height)) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
    else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const uvFloat = m.uv instanceof Float32Array;
    const wrap = uvFloat && pot(img.width) && pot(img.height) ? gl.REPEAT : gl.CLAMP_TO_EDGE; // the yard's own textures tile
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    this.models.set(kind, { bufs, n: m.idx.length, short: m.idx instanceof Uint16Array, tex, uvFloat });
    this.ready = true;
  }

  private bind(b: Record<string, WebGLBuffer>, uvFloat = false) {
    const gl = this.gl, l = this.loc;
    gl.bindBuffer(gl.ARRAY_BUFFER, b.pos); gl.enableVertexAttribArray(l.aPos); gl.vertexAttribPointer(l.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.nrm); gl.enableVertexAttribArray(l.aNrm); gl.vertexAttribPointer(l.aNrm, 3, gl.BYTE, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.uv); gl.enableVertexAttribArray(l.aUv); if (uvFloat) gl.vertexAttribPointer(l.aUv, 2, gl.FLOAT, false, 0, 0); else gl.vertexAttribPointer(l.aUv, 2, gl.UNSIGNED_SHORT, true, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.idx);
  }

  render(cam: Cam, trucks: TruckInst[], dpr = window.devicePixelRatio || 1) {
    const gl = this.gl, l = this.loc, cv = this.canvas;
    const w = Math.round(cam.cw * dpr), h = Math.round(cam.ch * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.ready) return;
    gl.useProgram(this.prog);
    const r = (cam.rot * Math.PI) / 180, t = (cam.tilt * Math.PI) / 180;
    gl.uniform4f(l.uCam, r, t, cam.scale, cam.P);
    gl.uniform4f(l.uView, cam.W, cam.H, cam.cw, cam.ch);
    gl.uniform3f(l.uEye, Math.sin(t) * Math.sin(r), Math.sin(t) * Math.cos(r), Math.cos(t));
    // 1) ground: shadows and status rings (no depth, blended)
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.bind(this.quad); gl.uniform1f(l.uFlat, 1);
    const shown = trucks.filter((k) => this.models.has(k.kind || 'truck'));
    for (const k of shown) {
      if (k.noShadow) continue;
      // shadow ≈ the vehicle's footprint, a status ring a little bigger
      const wd = k.wide ?? 0.40;
      this.ground(k, 1.04, wd, [0, 0, 0, 0]);
      if (k.ring) { const c = hex(k.ring); this.ground(k, 1.12, wd + 0.10, [c[0], c[1], c[2], 0.9]); }
    }
    // 2) vehicles, one model at a time
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.uniform1f(l.uFlat, 0); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(l.uTex, 0);
    for (const [kind, md] of this.models) {
      const list = shown.filter((k) => (k.kind || 'truck') === kind); if (!list.length) continue;
      this.bind(md.bufs, md.uvFloat); gl.bindTexture(gl.TEXTURE_2D, md.tex);
      for (const k of list) {
        gl.uniform4f(l.uInst, k.x, k.y, k.heading, k.len);
        gl.drawElements(gl.TRIANGLES, md.n, md.short ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, 0);
      }
    }
  }
  private ground(k: TruckInst, sx: number, sy: number, ring: number[]) {
    const gl = this.gl, l = this.loc;
    // draw the unit quad scaled non-uniformly: emulate by drawing with len = k.len and patching positions via a temporary buffer
    const p = new Float32Array([-0.5 * sx, -0.5 * sy, 0, 0.5 * sx, -0.5 * sy, 0, 0.5 * sx, 0.5 * sy, 0, -0.5 * sx, 0.5 * sy, 0]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad.pos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, p);
    gl.vertexAttribPointer(l.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.uniform4f(l.uRing, ring[0], ring[1], ring[2], ring[3]);
    gl.uniform4f(l.uInst, k.x, k.y, k.heading, k.len);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  }
}

function hex(h: string): [number, number, number] {
  const n = parseInt(h.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Screen position (px inside the container) of a point on / above the yard floor — same maths as the CSS scene. */
export function projectPoint(cam: Cam, mx: number, my: number, mz: number) {
  const r = (cam.rot * Math.PI) / 180, t = (cam.tilt * Math.PI) / 180;
  const x = mx - cam.W / 2, y = my - cam.H / 2, z = mz;
  const x1 = x * Math.cos(r) - y * Math.sin(r), y1 = x * Math.sin(r) + y * Math.cos(r);
  const y2 = y1 * Math.cos(t) - z * Math.sin(t), z2 = y1 * Math.sin(t) + z * Math.cos(t);
  const X = x1 * cam.scale, Y = y2 * cam.scale, Z = z2 * cam.scale;
  const f = cam.P / (cam.P - Z);
  return { x: cam.cw / 2 + X * f, y: cam.ch / 2 + Y * f, depth: Z };
}
