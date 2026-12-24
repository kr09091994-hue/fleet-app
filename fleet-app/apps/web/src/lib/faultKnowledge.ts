// What a J1939 fault code means, in plain words, and which engine part it points to (for the 3D engine explainer).
// SPN = which signal / part, FMI = what kind of failure. Codes 520192+ are manufacturer-only (e.g. Detroit) — their
// meaning is only in the maker's software, so we say that instead of guessing.

export type PartKey = 'dpf' | 'scr' | 'doser' | 'nox' | 'deftank' | 'turbo' | 'intake' | 'exhaust' | 'head' | 'block' | 'pan' | 'crank' | 'cams' | 'damper' | 'pistons'
  | 'clutch' | 'transmission' | 'battery' | 'brakes';

/** Which realistic 3D model (made with Meshy, Settings → 3D models) shows each part, and where it sits on a Cascadia
 *  (truck model space: 1 = truck length, x = toward the nose, y = driver side, z = up). */
export const PART_VIEW: Record<PartKey, { model: string; name: string; at: [number, number, number]; size: number }> = {
  dpf: { model: 'part_aftertreatment', name: 'DPF (in the aftertreatment box)', at: [0.13, -0.16, 0.13], size: 0.14 },
  scr: { model: 'part_aftertreatment', name: 'SCR catalyst (in the aftertreatment box)', at: [0.13, -0.16, 0.13], size: 0.14 },
  doser: { model: 'part_aftertreatment', name: 'DEF doser (on the aftertreatment box)', at: [0.13, -0.16, 0.13], size: 0.14 },
  nox: { model: 'part_aftertreatment', name: 'NOx sensors (on the aftertreatment box)', at: [0.13, -0.16, 0.13], size: 0.14 },
  deftank: { model: 'part_def_tank', name: 'DEF tank', at: [0.06, 0.17, 0.12], size: 0.1 },
  turbo: { model: 'part_turbo', name: 'Turbocharger', at: [0.3, -0.07, 0.33], size: 0.07 },
  intake: { model: 'part_egr', name: 'EGR valve & cooler', at: [0.31, -0.02, 0.38], size: 0.09 },
  exhaust: { model: 'part_engine', name: 'Exhaust manifold (engine)', at: [0.3, -0.06, 0.3], size: 0.2 },
  head: { model: 'part_injector', name: 'Fuel injectors (in the cylinder head)', at: [0.31, 0, 0.38], size: 0.06 },
  block: { model: 'part_radiator', name: 'Radiator / cooling system', at: [0.46, 0, 0.3], size: 0.16 },
  pan: { model: 'part_engine', name: 'Engine oil system', at: [0.3, 0, 0.22], size: 0.2 },
  crank: { model: 'part_engine', name: 'Crankshaft sensor (engine)', at: [0.3, 0, 0.24], size: 0.2 },
  cams: { model: 'part_engine', name: 'Camshaft sensor (engine)', at: [0.3, 0, 0.36], size: 0.2 },
  pistons: { model: 'part_engine', name: 'Engine', at: [0.3, 0, 0.3], size: 0.2 },
  damper: { model: 'part_fan_clutch', name: 'Fan & fan clutch', at: [0.42, 0, 0.32], size: 0.11 },
  clutch: { model: 'part_clutch', name: 'Clutch', at: [0.17, 0, 0.26], size: 0.08 },
  transmission: { model: 'part_transmission', name: 'Transmission', at: [0.08, 0, 0.24], size: 0.15 },
  battery: { model: 'part_battery', name: 'Batteries / electrical', at: [-0.02, 0.16, 0.14], size: 0.09 },
  brakes: { model: 'part_brakes', name: 'Brakes & ABS sensor', at: [0.38, -0.2, 0.1], size: 0.09 },
};

type Info = { part: PartKey | null; system: string; check: string };

const S = (part: PartKey | null, system: string, check: string): Info => ({ part, system, check });
const DPF = S('dpf', 'Diesel particulate filter (DPF / DOC)', 'Run a parked regen. If it comes back: check DPF pressure sensor lines, exhaust temp sensors and the DOC/DPF (may need cleaning).');
const SCR = S('scr', 'SCR catalyst (NOx clean-up)', 'Check DEF quality (refractometer), the DEF doser for crystals/clogging and both NOx sensors; look for exhaust leaks before the SCR.');
const DOSER = S('doser', 'DEF doser / dosing system', 'Check the DEF doser for crystals and leaks, DEF lines and filter, and the dosing pump pressure.');
const NOX = S('nox', 'NOx sensor', 'Check the NOx sensor wiring and connector; the sensor may need replacing.');
const DEF = S('deftank', 'DEF tank', 'Check the DEF level and quality, the tank level/temperature sensor and the tank heater.');
const TURBO = S('turbo', 'Turbocharger', 'Check boost hoses and clamps for leaks, the VGT actuator and the turbo for oil leaks or shaft play.');
const AIR = S('intake', 'Air intake / EGR', 'Check the air filter, intake hoses and clamps, the EGR valve and EGR cooler, and the intake sensors.');
const FUEL = S('head', 'Fuel system / injectors', 'Check fuel filters, fuel pressure and the injectors (injector balance test with the dealer software).');
const COOL = S('block', 'Cooling system', 'Check the coolant level and leaks, the thermostat, water pump and the coolant sensor.');
const OIL = S('pan', 'Engine oil', 'Check the oil level and pressure right away; do not keep driving with low oil pressure.');
const CRANK = S('crank', 'Crankshaft speed / timing', 'Check the crank position sensor and its wiring.');
const CAM = S('cams', 'Camshaft position', 'Check the camshaft position sensor and its wiring.');
const FAN = S('damper', 'Engine fan / belt drive', 'Check the fan clutch, belts and the fan speed sensor.');
const ELEC = S('battery', 'Electrical / batteries', 'Check batteries, charging voltage, grounds and connectors to the engine computer.');
const CLUTCH = S('clutch', 'Clutch', 'Check clutch adjustment and wear, the clutch actuator and air supply; a slipping clutch needs replacing.');
const TRANS = S('transmission', 'Transmission', 'Check transmission oil level and temperature, the shift actuator, air supply and the transmission sensors (scan with the dealer software).');
const BRAKE = S('brakes', 'Brakes / ABS', 'Check the ABS wheel speed sensor gap and wiring, the tone ring, and the air brake system.');
const EXH = S('exhaust', 'Exhaust manifold / temperature', 'Check the exhaust temperature sensors and look for exhaust leaks.');

const SPN: Record<number, Info> = {
  3719: DPF, 3720: DPF, 3251: DPF, 3936: DPF, 5319: DPF, 3242: DPF, 3246: DPF, 3250: DPF, 4765: DPF, 4766: DPF, 3556: DPF, 3609: DPF, 3610: DPF, 3480: DPF, 4795: DPF, 3700: DPF, 3711: DPF,
  4364: SCR, 4094: SCR, 5246: SCR, 4792: SCR, 4360: SCR, 4363: SCR, 4096: SCR, 4095: SCR,
  3216: NOX, 3226: NOX, 3217: NOX, 3227: NOX,
  3361: DOSER, 4334: DOSER, 5394: DOSER, 4376: DOSER, 3362: DOSER, 4331: DOSER, 4337: DOSER,
  1761: DEF, 3031: DEF, 3363: DEF, 3364: DEF, 3516: DEF, 4365: DEF, 3532: DEF,
  102: TURBO, 103: TURBO, 641: TURBO, 2795: TURBO, 1127: TURBO, 5541: TURBO, 1180: TURBO,
  27: AIR, 2659: AIR, 411: AIR, 412: AIR, 2791: AIR, 105: AIR, 106: AIR, 132: AIR, 172: AIR, 3563: AIR, 51: AIR, 107: AIR,
  651: FUEL, 652: FUEL, 653: FUEL, 654: FUEL, 655: FUEL, 656: FUEL, 157: FUEL, 94: FUEL, 1347: FUEL, 174: FUEL, 633: FUEL, 97: FUEL, 3055: FUEL,
  110: COOL, 111: COOL, 109: COOL,
  100: OIL, 175: OIL, 98: OIL,
  190: CRANK, 723: CRANK, 637: CRANK,
  636: CAM,
  975: FAN, 1639: FAN, 986: FAN,
  168: ELEC, 158: ELEC, 629: ELEC, 639: ELEC,
  173: EXH,
  522: CLUTCH, 560: TRANS, 177: TRANS, 127: TRANS, 191: TRANS, 161: TRANS, 523: TRANS, 524: TRANS, 4816: TRANS,
  789: BRAKE, 790: BRAKE, 791: BRAKE, 792: BRAKE, 793: BRAKE, 794: BRAKE, 795: BRAKE, 796: BRAKE, 117: BRAKE, 118: BRAKE, 1056: BRAKE,
  167: ELEC, 114: ELEC,
};

export const FMI: Record<number, string> = {
  0: 'Value too high', 1: 'Value too low', 2: 'Erratic or wrong signal', 3: 'Voltage high / shorted to power', 4: 'Voltage low / shorted to ground',
  5: 'Current low / open circuit', 6: 'Current high / grounded circuit', 7: 'Mechanical part not responding', 8: 'Abnormal frequency or pulse',
  9: 'Abnormal update rate', 10: 'Abnormal rate of change', 11: 'Unknown fault', 12: 'Bad device or component', 13: 'Out of calibration',
  14: 'Special instructions', 15: 'Slightly high', 16: 'Moderately high', 17: 'Slightly low', 18: 'Moderately low', 19: 'Network data error',
  20: 'Reading drifted high', 21: 'Reading drifted low', 31: 'Condition exists',
};

export type FaultCode = {
  key: string; spn: number | null; fmi: number | null; label: string; description: string;
  count: number; last_at?: string | null; first_at?: string | null; severity?: string | null;
  part: PartKey | null; system: string; check: string; maker: boolean; fmiText: string;
};

/** Parse "SPN 4364 FMI 17 — Aftertreatment 1 SCR Conversion Efficiency" (or similar) into a code with its meaning. */
export function explainCode(name: string, extra: Partial<FaultCode> = {}): FaultCode {
  const spn = Number(/SPN\s*:?\s*(\d+)/i.exec(name)?.[1] ?? NaN);
  const fmi = Number(/FMI\s*:?\s*(\d+)/i.exec(name)?.[1] ?? NaN);
  const description = (name.split(/\s+[—–-]\s+/).slice(1).join(' — ') || name).trim();
  const ok = Number.isFinite(spn);
  const maker = ok && spn >= 520192;
  const info = ok ? SPN[spn] : undefined;
  return {
    key: name, spn: ok ? spn : null, fmi: Number.isFinite(fmi) ? fmi : null,
    label: ok ? `SPN ${spn}${Number.isFinite(fmi) ? ` · FMI ${fmi}` : ''}` : name, description,
    count: 1, part: info ? info.part : maker ? null : guessPart(description),
    system: maker ? 'Manufacturer-only code' : info?.system ?? guessSystem(description),
    check: maker ? 'Its meaning is only in the engine maker’s software (Detroit DiagnosticLink / Cummins INSITE / PACCAR DAVIE). Have the shop read it.'
      : info?.check ?? 'Have the shop scan the engine and check this system.',
    maker, fmiText: Number.isFinite(fmi) ? FMI[fmi] ?? `Failure mode ${fmi}` : '',
    ...extra,
  };
}

/** No table entry: guess the part from Samsara's description words. */
function guessSystem(d: string) { return d || 'Engine'; }
export function guessPart(d: string): PartKey | null {
  if (/particulate|dpf|soot|doc\b|oxidation/i.test(d)) return 'dpf';
  if (/scr|catalyst|nox conversion/i.test(d)) return 'scr';
  if (/nox/i.test(d)) return 'nox';
  if (/def|diesel exhaust fluid|urea|reductant/i.test(d)) return /tank|level|quality|heater/i.test(d) ? 'deftank' : 'doser';
  if (/turbo|boost|vgt/i.test(d)) return 'turbo';
  if (/egr|intake|air inlet|air flow|charge air/i.test(d)) return 'intake';
  if (/injector|fuel|rail/i.test(d)) return 'head';
  if (/coolant/i.test(d)) return 'block';
  if (/oil/i.test(d)) return 'pan';
  if (/crank|engine speed/i.test(d)) return 'crank';
  if (/cam/i.test(d)) return 'cams';
  if (/exhaust gas temp|exhaust temp/i.test(d)) return 'exhaust';
  if (/fan/i.test(d)) return 'damper';
  if (/clutch/i.test(d)) return 'clutch';
  if (/transmission|gear|shift|driveline/i.test(d)) return 'transmission';
  if (/abs|brake|wheel speed/i.test(d)) return 'brakes';
  if (/battery|voltage|alternator|charging/i.test(d)) return 'battery';
  return null;
}
