// Fault-code explainer with realistic photos: for each code, a photo of WHERE the part is on the truck (glowing red),
// then a close-up of WHAT is wrong, with a clean card: what it is, why it happens, can the truck keep going, what to do.
// Photos are made with Meshy (Settings → 3D models → Fault photos).
import React, { useEffect, useMemo, useState } from 'react';
import { PART_EXPLAIN, PART_PHOTOS, PART_VIEW, type FaultCode } from '../lib/faultKnowledge';
import { dateTime } from '../lib/format';

type Slide = { code: FaultCode; kind: 'where' | 'what'; img: string | null } | { code: null; kind: 'maker'; codes: FaultCode[] };
const SECS = { where: 5, what: 7, maker: 8 };

export function FaultPhotos({ unit, codes, focus }: { unit: string; codes: FaultCode[]; focus?: string | null }) {
  const [ready, setReady] = useState<Record<string, number> | null>(null);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    fetch('/api/fault-images', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])).then((rows: any[]) => setReady(Object.fromEntries((Array.isArray(rows) ? rows : []).map((x) => [x.key, x.version])))).catch(() => setReady({}));
  }, []);

  const slides = useMemo<Slide[]>(() => {
    const chosen = focus ? codes.filter((c) => c.key === focus) : codes;
    const out: Slide[] = [];
    const url = (k: string) => (ready && ready[k] ? `/api/fault-images/${k.replace(':', '.')}/image?v=${ready[k]}` : null);
    const parted = chosen.filter((c) => c.part).sort((a, b) => (b.severity === 'high' ? 1 : 0) - (a.severity === 'high' ? 1 : 0) || b.count - a.count);
    for (const c of parted) { const ph = PART_PHOTOS[c.part!]; out.push({ code: c, kind: 'where', img: url(ph.where) }, { code: c, kind: 'what', img: url(ph.what) }); }
    const others = chosen.filter((c) => !c.part);
    if (others.length) out.push({ code: null, kind: 'maker', codes: others });
    return out;
  }, [codes, focus, ready]);

  useEffect(() => { setI(0); }, [slides.length]);
  useEffect(() => {
    if (!playing || !slides.length) return;
    const s = slides[i]; const t = setTimeout(() => { if (i < slides.length - 1) setI(i + 1); else setPlaying(false); }, SECS[s.kind] * 1000);
    return () => clearTimeout(t);
  }, [i, playing, slides]);

  if (!ready) return <div className="flex h-64 items-center justify-center text-sm text-slate-500">Loading…</div>;
  if (!slides.length) return <div className="p-6 text-sm text-slate-500">No codes to show.</div>;
  const s = slides[Math.min(i, slides.length - 1)];
  const go = (n: number) => { setPlaying(false); setI(Math.max(0, Math.min(slides.length - 1, n))); };

  return (
    <div className="space-y-3">
      {/* photo */}
      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-slate-900">
        {s.kind !== 'maker' && s.img && <img key={s.img} src={s.img} alt="" className="kenburns absolute inset-0 h-full w-full object-cover" style={{ animationDuration: `${SECS[s.kind] + 1}s` }} />}
        {s.kind !== 'maker' && !s.img && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-300"><div className="text-4xl">📷</div><div className="text-sm">The realistic photo for this part is still being made.<br />It shows up here by itself when it's ready.</div></div>}
        {s.kind === 'maker' && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800 to-slate-950 p-6 text-center text-slate-200"><div className="text-4xl">🔌</div><div className="text-base font-semibold">Codes only the dealer software can read</div></div>}
        <div className="absolute left-3 top-3 flex items-center gap-2">
          <span className="rounded-lg bg-black/60 px-2.5 py-1 text-xs font-bold text-white backdrop-blur">Unit {unit}</span>
          {s.kind !== 'maker' && <span className={`rounded-lg px-2.5 py-1 text-xs font-bold text-white backdrop-blur ${s.kind === 'where' ? 'bg-blue-600/80' : 'bg-red-600/80'}`}>{s.kind === 'where' ? '📍 Where it is on the truck' : '🔍 What is wrong'}</span>}
        </div>
        {s.kind !== 'maker' && s.code.part && <div className="absolute bottom-3 left-3 rounded-lg bg-black/65 px-3 py-1.5 text-sm font-semibold text-white backdrop-blur">{PART_VIEW[s.code.part].name}</div>}
        {/* progress */}
        <div className="absolute bottom-0 left-0 right-0 flex gap-1 p-1">
          {slides.map((_, k) => <button key={k} onClick={() => go(k)} className={`h-1.5 flex-1 rounded-full ${k < i ? 'bg-white/80' : k === i ? 'bg-white' : 'bg-white/30'}`} aria-label={`Step ${k + 1}`} />)}
        </div>
        <button onClick={() => go(i - 1)} disabled={i === 0} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 px-3 py-2 text-white disabled:opacity-0">‹</button>
        <button onClick={() => go(i + 1)} disabled={i === slides.length - 1} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 px-3 py-2 text-white disabled:opacity-0">›</button>
      </div>
      {/* card */}
      {s.kind === 'maker' ? <MakerCard codes={s.codes} /> : <CodeCard c={s.code} />}
      <div className="flex justify-between text-xs text-slate-500">
        <span>Step {i + 1} of {slides.length}</span>
        <button className="font-semibold text-blue-700" onClick={() => { setI(0); setPlaying(true); }}>↻ Play again</button>
      </div>
    </div>
  );
}

const LEVEL = { ok: ['bg-green-50 text-green-800 border-green-200', '🟢'], soon: ['bg-amber-50 text-amber-900 border-amber-200', '🟠'], stop: ['bg-red-50 text-red-800 border-red-200', '🔴'] } as const;

function CodeCard({ c }: { c: FaultCode }) {
  const ex = c.part ? PART_EXPLAIN[c.part] : null;
  const high = c.severity === 'high';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-500">{c.label}{c.fmiText ? ` · FMI ${c.fmi}: ${c.fmiText}` : ''}</div>
          <div className="text-lg font-bold text-slate-900">{c.description}</div>
          {c.part && <div className="text-sm text-slate-600">📍 {PART_VIEW[c.part].name}</div>}
        </div>
        <div className="text-right">
          <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${high ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>{high ? 'High' : 'Medium'}</span>
          <div className="mt-1 text-xs text-slate-500">{c.count}×{c.last_at ? ` · last ${dateTime(c.last_at)}` : ''}</div>
        </div>
      </div>
      {ex && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Row t="What it is" v={ex.what} />
          <Row t="Why it happens" v={ex.why} />
          <div className={`rounded-lg border p-2.5 text-sm ${LEVEL[ex.level][0]}`}><div className="text-xs font-bold uppercase tracking-wide opacity-80">Can the truck keep going?</div><div className="font-semibold">{LEVEL[ex.level][1]} {ex.drive}</div></div>
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-sm text-blue-900"><div className="text-xs font-bold uppercase tracking-wide opacity-80">What to do</div><div className="font-semibold">{c.check}</div></div>
        </div>
      )}
      {!ex && <div className="mt-2 text-sm text-slate-700">→ {c.check}</div>}
    </div>
  );
}
const Row = ({ t, v }: { t: string; v: string }) => <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-800"><div className="text-xs font-bold uppercase tracking-wide text-slate-500">{t}</div>{v}</div>;

function MakerCard({ codes }: { codes: FaultCode[] }) {
  const maker = codes.filter((c) => c.maker), other = codes.filter((c) => !c.maker);
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      {maker.length > 0 && <>
        <div className="font-bold">Detroit / Freightliner-only codes</div>
        <div className="mb-2 text-amber-900/80">Their meaning is only in the dealer software (Detroit DiagnosticLink / Freightliner ServiceLink). Ask the shop to read them:</div>
        {maker.map((c) => <div key={c.key} className="flex justify-between border-t border-amber-200 py-1"><b>{c.label}</b><span>{c.count}× · {c.severity === 'high' ? 'High' : 'Medium'}</span></div>)}
      </>}
      {other.length > 0 && <>
        <div className={`font-bold ${maker.length ? 'mt-3' : ''}`}>Other codes</div>
        {other.map((c) => <div key={c.key} className="border-t border-amber-200 py-1"><b>{c.label}</b> — {c.description}{c.fmiText ? ` (${c.fmiText})` : ''}. {c.check}</div>)}
      </>}
    </div>
  );
}
