// Meshy (meshy.ai) — makes the 3D models for the yard map, e.g. a dry van and a reefer trailer.
// Auth: Bearer API key (env MESHY_API_KEY, set only in Railway). Flow per model:
//   text-to-3d preview (shape) → refine (paint/texture) → download the GLB → shrink to the app's TRK format → store in yard_models.
import { config } from '../lib/config.js';
import { one, q } from '../lib/db.js';

export const meshyEnabled = () => !!config.meshy.apiKey;

async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
  const r = await fetch(new URL(path, config.meshy.baseUrl), {
    method, headers: { Authorization: `Bearer ${config.meshy.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (r.status === 401) throw new Error('Meshy rejected the API key (401). Check MESHY_API_KEY in Railway.');
  if (r.status === 402) throw new Error('Not enough Meshy credits (402).');
  if (!r.ok) throw new Error(`Meshy ${r.status} ${path}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
}

/** Credits left on the Meshy account (free call). */
export const meshyBalance = () => call('GET', '/openapi/v1/balance');

// Ready-made descriptions for the models the yard map uses.
export const MODEL_PROMPTS: Record<string, { prompt: string; texture: string }> = {
  // realistic parts for the fault-code explainer
  part_mirror: {
    prompt: 'A photorealistic semi truck side mirror assembly like on a Freightliner Cascadia: large main mirror and small convex spot mirror in black housings on a mounting arm, heated mirror glass, isolated single object',
    texture: 'black plastic housings, clean reflective mirror glass, black metal mounting arm, small wiring at the base',
  },
  part_engine: {
    prompt: 'A photorealistic Detroit Diesel DD15 inline six-cylinder heavy-duty truck engine, complete engine with valve cover, turbocharger, intake manifold, oil pan, belts and pulleys at the front, isolated single object, studio product shot',
    texture: 'factory engine colors: dark grey cast iron block, black valve cover, silver aluminum parts, black hoses, realistic metal wear',
  },
  part_aftertreatment: {
    prompt: 'A photorealistic heavy-duty truck exhaust aftertreatment one-box unit (DOC, DPF and SCR in one rectangular stainless steel housing) with inlet and outlet pipes, DEF doser and NOx sensors with wires, isolated single object',
    texture: 'brushed stainless steel and aluminized steel housing, black sensor wires and connectors, heat discoloration near the pipes',
  },
  part_def_tank: {
    prompt: 'A photorealistic semi truck DEF diesel exhaust fluid tank with blue filler cap, mounting straps and sensor wiring, isolated single object',
    texture: 'white plastic tank, bright blue cap, black steel straps, black wiring',
  },
  part_turbo: {
    prompt: 'A photorealistic heavy-duty diesel truck turbocharger with snail-shaped turbine and compressor housings and a variable geometry actuator, isolated single object',
    texture: 'cast iron turbine housing with heat tint, silver aluminum compressor housing, black actuator',
  },
  part_egr: {
    prompt: 'A photorealistic heavy-duty diesel truck EGR valve and EGR cooler assembly with tubes and electrical connector, isolated single object',
    texture: 'stainless steel cooler, dark metal valve body, black connector',
  },
  part_injector: {
    prompt: 'A photorealistic heavy-duty diesel common rail fuel injector, long cylindrical body with electrical connector on top and nozzle tip at the bottom, isolated single object',
    texture: 'polished steel body, black plastic connector, brass and steel details',
  },
  part_radiator: {
    prompt: 'A photorealistic semi truck radiator and charge air cooler stack with aluminum fins, top and bottom tanks and hose necks, isolated single object',
    texture: 'aluminum fins and tubes, black plastic tanks, metal brackets',
  },
  part_fan_clutch: {
    prompt: 'A photorealistic heavy-duty truck engine cooling fan with fan clutch hub, large black plastic multi-blade fan, isolated single object',
    texture: 'black plastic fan blades, cast aluminum fan clutch hub',
  },
  part_clutch: {
    prompt: 'A photorealistic heavy-duty truck clutch kit: pressure plate cover, two clutch discs with friction material and the flywheel, arranged slightly apart, isolated',
    texture: 'machined steel flywheel, black painted pressure plate with springs, brown friction discs',
  },
  part_transmission: {
    prompt: 'A photorealistic semi truck automated manual transmission like Detroit DT12 or Eaton, long gearbox housing with bell housing at the front and actuator on top, isolated single object',
    texture: 'cast aluminum and dark grey painted housing, black actuator and wiring',
  },
  part_battery: {
    prompt: 'A photorealistic set of four heavy-duty group 31 truck batteries in a battery box with cables and terminals, isolated',
    texture: 'black battery cases, red and black cables, lead terminals',
  },
  part_brakes: {
    prompt: 'A photorealistic heavy-duty truck wheel end with air disc brake caliper, brake rotor, brake chamber and ABS wheel speed sensor with wire, isolated',
    texture: 'cast iron rotor, black caliper and brake chamber, black ABS sensor cable',
  },
  tree: {
    prompt: 'A realistic full-grown deciduous shade tree like an American maple or oak, straight brown trunk, wide dense rounded leafy green canopy, summer, single tree standing on the ground, no pot, no grass base',
    texture: 'natural lush green leaves with lighter sunlit tips and darker shaded inner foliage, rough grey-brown bark',
  },
  dry_van: {
    prompt: 'A realistic 53-foot dry van semi trailer, long rectangular box trailer with smooth white aluminum side panels, flat front wall, rear swing doors, landing gear legs near the front, tandem axles with black tires at the rear, no truck attached, full side view',
    texture: 'clean glossy white aluminum panels with thin silver vertical rivet lines, silver rear doors with door handles and red tail lights, black rubber tires with silver rims, grey landing gear, black underside',
  },
  reefer: {
    prompt: 'A realistic 53-foot refrigerated reefer semi trailer, long white insulated box trailer with a refrigeration unit mounted high on the front wall, rear swing doors, landing gear legs near the front, tandem axles with black tires at the rear, fuel tank under the front, no truck attached',
    texture: 'smooth bright white insulated panels, grey and white refrigeration unit with black grille on the front, silver rear doors with red tail lights, black tires with silver rims, black underside',
  },
};

export async function startModel(kind: string, prompt?: string) {
  const preset = MODEL_PROMPTS[kind];
  const text = (prompt || preset?.prompt || '').slice(0, 790);
  if (!text) throw new Error('Describe the model to make.');
  await q(`INSERT INTO yard_models (kind, prompt, status, progress, error, preview_task_id, refine_task_id, updated_at)
           VALUES ($1, $2, 'pending', 0, NULL, NULL, NULL, now())
           ON CONFLICT (kind) DO UPDATE SET prompt = EXCLUDED.prompt, status = 'pending', progress = 0, error = NULL, preview_task_id = NULL, refine_task_id = NULL, updated_at = now()`, [kind, text]);
  await stepModels();
  return one(`SELECT kind, status, progress, error FROM yard_models WHERE kind = $1`, [kind]);
}

/** Moves every unfinished model one step further. Run by the scheduler every 30 seconds. */
export async function stepModels() {
  if (!meshyEnabled()) return;
  const rows = await q(`SELECT kind, prompt, status, preview_task_id, refine_task_id, flip FROM yard_models WHERE status IN ('pending', 'preview', 'refine')`);
  for (const m of rows) {
    try {
      if (m.status === 'pending') {
        const r = await call('POST', '/openapi/v2/text-to-3d', {
          mode: 'preview', prompt: m.prompt, ai_model: 'latest', topology: 'triangle', target_polycount: 30000, should_remesh: true, target_formats: ['glb'],
        });
        await q(`UPDATE yard_models SET status = 'preview', preview_task_id = $2, progress = 0, error = NULL, updated_at = now() WHERE kind = $1`, [m.kind, r.result]);
      } else if (m.status === 'preview') {
        const t = await call('GET', `/openapi/v2/text-to-3d/${m.preview_task_id}`);
        if (t.status === 'SUCCEEDED') {
          const r = await call('POST', '/openapi/v2/text-to-3d', {
            mode: 'refine', preview_task_id: m.preview_task_id, enable_pbr: false, ai_model: 'latest', target_formats: ['glb'],
            texture_prompt: (MODEL_PROMPTS[m.kind]?.texture || m.prompt).slice(0, 790),
          });
          await q(`UPDATE yard_models SET status = 'refine', refine_task_id = $2, progress = 50, credits = credits + $3, updated_at = now() WHERE kind = $1`, [m.kind, r.result, t.consumed_credits || 0]);
        } else if (t.status === 'FAILED' || t.status === 'CANCELED') {
          await q(`UPDATE yard_models SET status = 'failed', error = $2, updated_at = now() WHERE kind = $1`, [m.kind, t.task_error?.message || 'Meshy could not make the shape.']);
        } else await q(`UPDATE yard_models SET progress = $2, updated_at = now() WHERE kind = $1`, [m.kind, Math.round((t.progress || 0) / 2)]);
      } else if (m.status === 'refine') {
        const t = await call('GET', `/openapi/v2/text-to-3d/${m.refine_task_id}`);
        if (t.status === 'SUCCEEDED') {
          const url = t.model_urls?.glb;
          if (!url) throw new Error('Meshy finished but gave no GLB file.');
          const res = await fetch(url);
          if (!res.ok) throw new Error(`Downloading the model failed (${res.status}).`);
          const conv = glbToTrk(Buffer.from(await res.arrayBuffer()));
          await q(`UPDATE yard_models SET status = 'ready', progress = 100, trk = $2, trk_bytes = $3, flip = $4, thumbnail_url = $5, credits = credits + $6,
                   version = version + 1, error = NULL, updated_at = now() WHERE kind = $1`,
            [m.kind, conv.trk, conv.trk.length, false, t.thumbnail_url || null, t.consumed_credits || 0]);
        } else if (t.status === 'FAILED' || t.status === 'CANCELED') {
          await q(`UPDATE yard_models SET status = 'failed', error = $2, updated_at = now() WHERE kind = $1`, [m.kind, t.task_error?.message || 'Meshy could not paint the model.']);
        } else await q(`UPDATE yard_models SET progress = $2, updated_at = now() WHERE kind = $1`, [m.kind, 50 + Math.round((t.progress || 0) / 2)]);
      }
    } catch (e) {
      await q(`UPDATE yard_models SET error = $2, updated_at = now() WHERE kind = $1`, [m.kind, (e as Error).message.slice(0, 500)]);
    }
  }
}

// ── GLB → TRK ──────────────────────────────────────────────────────────────
// TRK1 = the yard map's own compact format (see apps/web/src/lib/truckGl.ts): header, float32 positions,
// int8 normals, uint16 UVs, indices, then the base-colour image. Stored nose at +x, side y, up z, 1 unit long, bottom at z 0.

type Mat = number[]; // column-major 4x4
const ident = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a: Mat, b: Mat): Mat {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function trs(n: any): Mat {
  if (n.matrix) return n.matrix.slice();
  const [tx, ty, tz] = n.translation || [0, 0, 0];
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale || [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

export function glbToTrk(glb: Buffer, flipFront?: boolean): { trk: Buffer; wheelsAtFront: boolean; verts: number; tris: number } {
  if (glb.readUInt32LE(0) !== 0x46546c67) throw new Error('Not a GLB file.');
  let off = 12; let json: any = null; let bin: Buffer | null = null;
  while (off < glb.length) {
    const len = glb.readUInt32LE(off), type = glb.readUInt32LE(off + 4);
    const data = glb.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8')); else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error('GLB has no data.');
  if ((json.extensionsRequired || []).some((x: string) => /draco|meshopt/i.test(x))) throw new Error('This GLB is compressed (Draco/meshopt), which the app cannot read.');
  const B = bin;
  const view = (i: number) => { const v = json.bufferViews[i]; return { buf: B.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), stride: v.byteStride || 0 }; };
  const NC: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  function read(ai: number): number[][] {
    const a = json.accessors[ai]; const n = NC[a.type]; const out: number[][] = [];
    if (a.bufferView === undefined) { for (let i = 0; i < a.count; i++) out.push(new Array(n).fill(0)); return out; }
    const { buf, stride } = view(a.bufferView);
    const cs = ({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 } as any)[a.componentType];
    const st = stride || cs * n; const base = a.byteOffset || 0;
    for (let i = 0; i < a.count; i++) {
      const row: number[] = [];
      for (let k = 0; k < n; k++) {
        const o = base + i * st + k * cs; let v: number;
        switch (a.componentType) {
          case 5126: v = buf.readFloatLE(o); break;
          case 5125: v = buf.readUInt32LE(o); break;
          case 5123: v = buf.readUInt16LE(o); if (a.normalized) v /= 65535; break;
          case 5122: v = buf.readInt16LE(o); if (a.normalized) v = Math.max(v / 32767, -1); break;
          case 5121: v = buf.readUInt8(o); if (a.normalized) v /= 255; break;
          default: v = buf.readInt8(o); if (a.normalized) v = Math.max(v / 127, -1);
        }
        row.push(v);
      }
      out.push(row);
    }
    return out;
  }

  // gather every mesh in the scene with its world matrix
  const P: number[][] = [], N: number[][] = [], U: number[][] = []; const I: number[] = [];
  let image: Buffer | null = null;
  const walk = (ni: number, parent: Mat) => {
    const node = json.nodes[ni]; const m = mul(parent, trs(node));
    if (node.mesh !== undefined) {
      for (const prim of json.meshes[node.mesh].primitives) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
        const pos = read(prim.attributes.POSITION);
        const nrm = prim.attributes.NORMAL !== undefined ? read(prim.attributes.NORMAL) : null;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? read(prim.attributes.TEXCOORD_0) : null;
        const idx = prim.indices !== undefined ? read(prim.indices).map((r) => r[0]) : pos.map((_, i) => i);
        const start = P.length;
        for (let i = 0; i < pos.length; i++) {
          const [x, y, z] = pos[i];
          P.push([m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]);
          if (nrm) { const [a, b, c] = nrm[i]; const v = [m[0] * a + m[4] * b + m[8] * c, m[1] * a + m[5] * b + m[9] * c, m[2] * a + m[6] * b + m[10] * c]; const l = Math.hypot(v[0], v[1], v[2]) || 1; N.push(v.map((t) => t / l)); }
          else N.push([0, 0, 0]);
          U.push(uv ? uv[i] : [0, 0]);
        }
        for (const k of idx) I.push(start + k);
        if (!nrm) { // flat-ish normals from faces
          for (let t = I.length - idx.length; t < I.length; t += 3) {
            const [a, b, c] = [P[I[t]], P[I[t + 1]], P[I[t + 2]]];
            const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
            const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            for (const v of [I[t], I[t + 1], I[t + 2]]) for (let q2 = 0; q2 < 3; q2++) N[v][q2] += n[q2];
          }
          for (let v = start; v < P.length; v++) { const l = Math.hypot(N[v][0], N[v][1], N[v][2]) || 1; N[v] = N[v].map((t) => t / l); }
        }
        if (!image && prim.material !== undefined) {
          const tex = json.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorTexture;
          const src = tex !== undefined ? json.textures?.[tex.index]?.source : undefined;
          const img = src !== undefined ? json.images?.[src] : undefined;
          if (img?.bufferView !== undefined) image = Buffer.from(view(img.bufferView).buf);
        }
      }
    }
    for (const c of node.children || []) walk(c, m);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const ni of scene?.nodes || json.nodes.map((_: any, i: number) => i)) walk(ni, ident());
  if (!P.length) throw new Error('The model has no mesh.');
  if (!image) throw new Error('The model has no colour texture.');

  // glTF is Y-up. Long horizontal axis → x, up → z (proper rotation, no mirror).
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of P) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
  const alongX = mx[0] - mn[0] >= mx[2] - mn[2];
  const rot = (v: number[]) => (alongX ? [v[0], -v[2], v[1]] : [v[2], v[0], v[1]]);
  let Q = P.map(rot), QN = N.map(rot);
  // which end has the wheels? (low geometry) — a trailer's wheels are at the back, so the front (+x) is the other end
  mn = [Infinity, Infinity, Infinity]; mx = [-Infinity, -Infinity, -Infinity];
  for (const p of Q) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
  const cx = (mn[0] + mx[0]) / 2, low = mn[2] + (mx[2] - mn[2]) * 0.14;
  let sx = 0, cnt = 0; for (const p of Q) if (p[2] < low) { sx += p[0] - cx; cnt++; }
  const wheelsAtFront = cnt > 0 && sx / cnt > 0;
  const flip = flipFront ?? wheelsAtFront;
  if (flip) { Q = Q.map((v) => [-v[0], -v[1], v[2]]); QN = QN.map((v) => [-v[0], -v[1], v[2]]); }
  mn = [Infinity, Infinity, Infinity]; mx = [-Infinity, -Infinity, -Infinity];
  for (const p of Q) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
  const L = mx[0] - mn[0] || 1; const ox = (mn[0] + mx[0]) / 2, oy = (mn[1] + mx[1]) / 2, oz = mn[2];

  const nv = Q.length, ni = I.length, short = nv < 65536;
  const pad4 = (n: number) => (4 - (n % 4)) % 4;
  const size = 20 + nv * 12 + nv * 3 + pad4(20 + nv * 12 + nv * 3) + nv * 4 + ni * (short ? 2 : 4);
  const total = size + pad4(size) + image.length;
  const out = Buffer.alloc(total);
  out.write('TRK1', 0, 'ascii'); out.writeUInt32LE(nv, 4); out.writeUInt32LE(ni, 8); out.writeUInt32LE(image.length, 12); out.writeUInt32LE(short ? 1 : 0, 16);
  let o = 20;
  for (const p of Q) { out.writeFloatLE((p[0] - ox) / L, o); out.writeFloatLE((p[1] - oy) / L, o + 4); out.writeFloatLE((p[2] - oz) / L, o + 8); o += 12; }
  for (const n of QN) { for (let k = 0; k < 3; k++) out.writeInt8(Math.max(-127, Math.min(127, Math.round(n[k] * 127))), o + k); o += 3; }
  o += pad4(o);
  for (const t of U) { out.writeUInt16LE(Math.round(Math.max(0, Math.min(1, t[0])) * 65535), o); out.writeUInt16LE(Math.round(Math.max(0, Math.min(1, t[1])) * 65535), o + 2); o += 4; }
  for (const k of I) { if (short) { out.writeUInt16LE(k, o); o += 2; } else { out.writeUInt32LE(k, o); o += 4; } }
  o += pad4(o);
  image.copy(out, o);
  return { trk: out, wheelsAtFront, verts: nv, tris: ni / 3 };
}
