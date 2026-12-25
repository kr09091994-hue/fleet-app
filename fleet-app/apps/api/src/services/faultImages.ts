// Realistic photos for the fault-code explainer, made with Meshy's text-to-image (your Meshy account).
// "<x>:where" = where the part sits on a Freightliner Cascadia (part glowing red), "<x>:what" = close-up of the problem.
import { config } from '../lib/config.js';
import { one, q } from '../lib/db.js';

const STYLE = 'photorealistic professional photograph, sharp focus, natural light, high detail, realistic materials, no text, no letters, no logos, no watermark';
const TRUCK = 'a clean white 2021 Freightliner Cascadia semi truck tractor with sleeper cab, no trailer, parked in a clean truck yard';
const GLOW = 'that part is clearly highlighted with a bright red glowing outline and soft red glow so it stands out, everything else looks normal';

export const IMAGE_PROMPTS: Record<string, string> = {
  // where on the truck
  'after:where': `${TRUCK} seen from its RIGHT (passenger) side: the truck faces to the right of the picture, camera at the right front corner, low angle; on this side there is NO fuel tank; the one-box exhaust aftertreatment unit (a large square stainless steel box with round exhaust pipe connections, mounted on the right frame rail under the passenger door steps, between the front wheel and the drive wheels) — ${GLOW}. Do not show or highlight any fuel tank. ${STYLE}`,
  'deftank:where': `${TRUCK}, driver side view; the DEF tank (white tank with blue cap mounted on the frame next to the round aluminum fuel tank, under the driver door steps) — ${GLOW}. ${STYLE}`,
  'engine:where': `${TRUCK}, front three-quarter view with the big hood tilted fully forward and open, showing the Detroit DD15 diesel engine in the engine bay; the whole engine — ${GLOW}. ${STYLE}`,
  'turbo:where': `${TRUCK}, hood tilted fully open, close view of the engine bay from the passenger side; the turbocharger on the right side of the Detroit DD15 engine — ${GLOW}. ${STYLE}`,
  'egr:where': `${TRUCK}, hood tilted fully open, close view of the engine bay; the EGR valve and EGR cooler on the front top of the Detroit DD15 engine — ${GLOW}. ${STYLE}`,
  'injector:where': `${TRUCK}, hood tilted fully open, close view of the top of the Detroit DD15 engine; the valve cover area where the six fuel injectors sit in the cylinder head — ${GLOW}. ${STYLE}`,
  'cooling:where': `${TRUCK}, hood tilted fully open, front view; the radiator and charge air cooler at the front of the engine bay behind the grille — ${GLOW}. ${STYLE}`,
  'oil:where': `${TRUCK}, hood tilted fully open, low side view of the engine bay; the engine oil pan at the bottom of the Detroit DD15 engine — ${GLOW}. ${STYLE}`,
  'fan:where': `${TRUCK}, hood tilted fully open, front view of the engine bay; the large engine cooling fan and fan clutch behind the radiator — ${GLOW}. ${STYLE}`,
  'clutch:where': `view from underneath ${TRUCK}; the clutch housing (bell housing) between the back of the engine and the transmission — ${GLOW}. ${STYLE}`,
  'trans:where': `view from underneath ${TRUCK}; the automated manual transmission behind the engine along the frame rails — ${GLOW}. ${STYLE}`,
  'battery:where': `${TRUCK}, side view; the battery box under the cab steps — ${GLOW}. ${STYLE}`,
  'brakes:where': `${TRUCK}, close three-quarter view of the front steer wheel; the brake and ABS wheel speed sensor behind the wheel — ${GLOW}. ${STYLE}`,
  'mirror:where': `${TRUCK}, front three-quarter view of the passenger side of the cab; the passenger side mirror on the door — ${GLOW}. ${STYLE}`,
  // the problem, close up
  'dpf:what': `cutaway view of a heavy-duty truck diesel particulate filter (DPF): the ceramic honeycomb filter inside the stainless housing is clogged with thick black soot, the clogged face glowing red to show the problem, studio product shot on dark background. ${STYLE}`,
  'scr:what': `cutaway view of a heavy-duty truck SCR catalyst in a stainless housing with diesel exhaust fluid spray mist entering, the catalyst brick glowing red to show it is not cleaning the exhaust well, studio product shot on dark background. ${STYLE}`,
  'doser:what': `close-up of a heavy-duty truck DEF doser injector mounted on an exhaust pipe, covered with white crusty urea crystal buildup around the nozzle, the doser glowing red to show the problem, workshop background. ${STYLE}`,
  'nox:what': `close-up of a NOx sensor screwed into a stainless truck exhaust pipe with its wire and control box, the sensor glowing red to show it is the problem, workshop background. ${STYLE}`,
  'deftank:what': `cutaway view of a truck DEF tank showing the fluid level low inside and the level and temperature sensor unit, the sensor glowing red to show the problem, studio product shot. ${STYLE}`,
  'turbo:what': `cutaway view of a heavy-duty diesel turbocharger showing the turbine wheel and compressor wheel and the variable geometry actuator, the actuator glowing red to show the problem, studio product shot on dark background. ${STYLE}`,
  'egr:what': `close-up of a heavy-duty diesel EGR valve and EGR cooler with thick black carbon buildup inside the valve, the valve glowing red to show the problem, workshop background. ${STYLE}`,
  'exhaust:what': `close-up of a heavy-duty diesel engine exhaust manifold with a crack and black soot leak marks, the crack glowing red to show the problem, workshop background. ${STYLE}`,
  'injector:what': `close-up of a heavy-duty diesel fuel injector removed from the cylinder head, the nozzle tip dirty with carbon, the tip glowing red to show the problem, mechanic's workbench background. ${STYLE}`,
  'cooling:what': `close-up of a heavy-duty truck radiator and coolant hose with a green coolant leak and wet stains, the leaking area glowing red to show the problem, workshop background. ${STYLE}`,
  'oil:what': `close-up of a diesel engine oil pan and oil pressure sensor with an oil leak, the sensor glowing red to show the problem, workshop background. ${STYLE}`,
  'crank:what': `close-up of a crankshaft position sensor mounted in the flywheel housing of a heavy-duty diesel engine with its wire, the sensor glowing red to show the problem, workshop background. ${STYLE}`,
  'cam:what': `close-up of a camshaft position sensor on the front of a heavy-duty diesel engine with its wire, the sensor glowing red to show the problem, workshop background. ${STYLE}`,
  'engine:what': `a heavy-duty Detroit DD15 style inline six-cylinder diesel engine on an engine stand in a clean workshop, slight red glow around it, three-quarter view. ${STYLE}`,
  'fan:what': `close-up of a heavy-duty truck engine fan clutch hub and fan blades, the fan clutch glowing red to show the problem, workshop background. ${STYLE}`,
  'clutch:what': `a heavy-duty truck clutch kit on a workbench: worn clutch disc with glazed friction material next to the pressure plate and flywheel, the worn disc glowing red to show the problem. ${STYLE}`,
  'trans:what': `a heavy-duty automated manual truck transmission on a stand, the gear shift actuator on top glowing red to show the problem, clean workshop. ${STYLE}`,
  'battery:what': `close-up of heavy-duty truck batteries in the battery box with white and green corrosion on the terminals and cables, the corroded terminals glowing red to show the problem. ${STYLE}`,
  'brakes:what': `close-up of a truck wheel end with the ABS wheel speed sensor next to the tone ring behind the brake rotor, the sensor and its wire glowing red to show the problem, workshop background. ${STYLE}`,
  'mirror:what': `close-up of a semi truck side mirror with the back housing opened showing the heated mirror glass element and its wiring connector, the connector and heater wires glowing red to show the problem. ${STYLE}`,
};

async function meshy(method: 'GET' | 'POST', path: string, body?: unknown) {
  const r = await fetch(new URL(path, config.meshy.baseUrl), { method, headers: { Authorization: `Bearer ${config.meshy.apiKey}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`Meshy ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
}

/** Queue every photo that isn't made yet (or the given keys again). */
export async function queueImages(keys?: string[], again = false) {
  const list = (keys?.length ? keys : Object.keys(IMAGE_PROMPTS)).filter((k) => IMAGE_PROMPTS[k]);
  let n = 0;
  for (const k of list) {
    const r = await q(`INSERT INTO fault_images (key, prompt, status) VALUES ($1, $2, 'pending')
      ON CONFLICT (key) DO UPDATE SET prompt = EXCLUDED.prompt, status = 'pending', error = NULL, task_id = NULL, updated_at = now()
      WHERE ${again ? 'true' : `fault_images.status IN ('failed')`} RETURNING key`, [k, IMAGE_PROMPTS[k]]);
    n += r.length;
  }
  return n;
}

const MODELS = ['nano-banana-pro', 'gpt-image-2', 'nano-banana-2'];
/** Moves photo jobs along; run by the scheduler with the 3D model jobs. A few at a time. */
export async function stepImages() {
  if (!config.meshy.apiKey) return;
  const working = await q(`SELECT key, task_id FROM fault_images WHERE status = 'working'`);
  for (const w of working) {
    try {
      const t = await meshy('GET', `/openapi/v1/text-to-image/${w.task_id}`);
      if (t.status === 'SUCCEEDED' && t.image_urls?.[0]) {
        const r = await fetch(t.image_urls[0]); if (!r.ok) throw new Error(`download ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        await q(`UPDATE fault_images SET status = 'ready', image = $2, mime = $3, bytes = $4, credits = credits + $5, version = version + 1, error = NULL, updated_at = now() WHERE key = $1`,
          [w.key, buf, r.headers.get('content-type') || 'image/png', buf.length, t.consumed_credits || 0]);
      } else if (t.status === 'FAILED' || t.status === 'CANCELED') {
        await q(`UPDATE fault_images SET status = 'failed', error = $2, updated_at = now() WHERE key = $1`, [w.key, t.task_error?.message || 'Meshy could not make the photo.']);
      }
    } catch (e) { await q(`UPDATE fault_images SET error = $2, updated_at = now() WHERE key = $1`, [w.key, (e as Error).message.slice(0, 400)]); }
  }
  const slots = Math.max(0, 6 - working.length);
  if (!slots) return;
  const pending = await q(`SELECT key, prompt FROM fault_images WHERE status = 'pending' ORDER BY created_at LIMIT $1`, [slots]);
  for (const p of pending) {
    let lastErr = '';
    for (const model of MODELS) {
      try {
        const r = await meshy('POST', '/openapi/v1/text-to-image', { ai_model: model, prompt: p.prompt, aspect_ratio: '16:9' });
        await q(`UPDATE fault_images SET status = 'working', task_id = $2, error = NULL, updated_at = now() WHERE key = $1`, [p.key, r.result]);
        lastErr = ''; break;
      } catch (e) { lastErr = (e as Error).message; if (!/400|403|model/i.test(lastErr)) break; }
    }
    if (lastErr) await q(`UPDATE fault_images SET error = $2, updated_at = now() WHERE key = $1`, [p.key, lastErr.slice(0, 400)]);
  }
}

export async function imageStatus() {
  const rows = await q(`SELECT key, status, error, bytes, credits, version, updated_at FROM fault_images ORDER BY key`);
  return { total: Object.keys(IMAGE_PROMPTS).length, rows };
}
export const imageRow = (key: string) => one(`SELECT image, mime FROM fault_images WHERE key = $1 AND status = 'ready'`, [key]);
