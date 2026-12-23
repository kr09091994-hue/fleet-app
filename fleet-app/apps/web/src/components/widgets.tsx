import React, { useEffect, useRef, useState } from 'react';
import { LuCamera, LuFileText, LuHistory, LuX } from 'react-icons/lu';
import { get } from '../lib/api';
import { dateTime, label } from '../lib/format';
import { useApi } from '../lib/hooks';
import { fileUrl, uploadFile } from '../lib/upload';
import { Button, Card, Empty, Select, Spinner, cx } from './ui';

/** Proof buttons for a bill: one button per uploaded PDF / photo, opens it in a new tab. Shows a warning when nothing is attached. */
export function ProofButtons({ files, missing = true }: { files?: { id: string; filename: string; mime_type: string }[] | null; missing?: boolean }) {
  const list = files || [];
  if (!list.length) return missing ? <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200" title="No PDF or photo of the bill attached">⚠️ No PDF</span> : null;
  const open = async (ev: React.MouseEvent, id: string) => {
    ev.stopPropagation();
    const w = window.open('', '_blank'); // open now, so the browser does not block the pop-up
    try { const url = await fileUrl(id); if (w) w.location.href = url; else window.location.href = url; } catch { w?.close(); alert('This file could not be opened.'); }
  };
  return (
    <span className="flex flex-wrap gap-1.5">
      {list.map((f, i) => {
        const pdf = f.mime_type === 'application/pdf';
        return <button key={f.id} type="button" title={f.filename} onClick={(ev) => open(ev, f.id)}
          className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold ring-1 transition', pdf ? 'bg-red-50 text-red-700 ring-red-200 hover:bg-red-100' : 'bg-blue-50 text-blue-700 ring-blue-200 hover:bg-blue-100')}>
          {pdf ? '📄 PDF' : '🖼 Photo'}{list.length > 1 ? ` ${i + 1}` : ''}</button>;
      })}
    </span>
  );
}

/** Take/attach photos (phone camera) or PDFs; uploads immediately and returns file ids. */
export function PhotoPicker({ value, onChange, accept = 'image/*', label: l = 'Add photo', capture = true, max = 8 }: { value: { id: string; preview?: string; filename?: string }[]; onChange: (v: { id: string; preview?: string; filename?: string }[]) => void; accept?: string; label?: string; capture?: boolean; max?: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState('');
  const add = async (files: FileList | null) => {
    if (!files) return;
    setErr('');
    const list = Array.from(files).slice(0, max - value.length);
    setBusy((b) => b + list.length);
    const out = [...value];
    for (const f of list) {
      try {
        const up = await uploadFile(f);
        out.push({ id: up.id, filename: up.filename, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined });
        onChange([...out]);
      } catch (e) { setErr((e as Error).message); }
      finally { setBusy((b) => b - 1); }
    }
  };
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {value.map((p) => (
          <div key={p.id} className="relative h-20 w-20 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
            {p.preview ? <img src={p.preview} className="h-full w-full object-cover" alt="" /> : <div className="flex h-full flex-col items-center justify-center p-1 text-center text-[10px] text-slate-600"><LuFileText size={22} />{p.filename}</div>}
            <button type="button" onClick={() => onChange(value.filter((x) => x.id !== p.id))} className="absolute right-0.5 top-0.5 rounded-full bg-slate-900/70 p-0.5 text-white" aria-label="Remove"><LuX size={14} /></button>
          </div>
        ))}
        {busy > 0 && <div className="flex h-20 w-20 items-center justify-center rounded-lg border border-dashed border-slate-300"><span className="h-5 w-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" /></div>}
        {value.length < max && (
          <button type="button" onClick={() => ref.current?.click()} className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-slate-300 text-xs font-medium text-slate-600 hover:border-blue-400 hover:text-blue-700">
            <LuCamera size={22} />{l}
          </button>
        )}
      </div>
      <input ref={ref} type="file" accept={accept} multiple {...(capture && accept.startsWith('image') ? { capture: 'environment' as any } : {})} className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </div>
  );
}

/** Check-in / check-out photos: big tiles, numbered, with the spot name (Front, Engine, PrePass…). Tap = full size. */
export function PhotoGrid({ files, start = 1, red }: { files: { id: string; filename: string; mime_type: string; caption?: string | null }[]; start?: number; red?: boolean }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    Promise.all(files.map(async (f) => [f.id, await fileUrl(f.id).catch(() => '')] as const)).then((pairs) => alive && setUrls(Object.fromEntries(pairs)));
    return () => { alive = false; };
  }, [files.map((f) => f.id).join()]);
  if (!files.length) return <p className="text-sm text-slate-500">No photos.</p>;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {files.map((f, i) => (
        <a key={f.id} href={urls[f.id] || '#'} target="_blank" rel="noreferrer" className={cx('block overflow-hidden rounded-xl border bg-white shadow-sm hover:border-blue-400', red ? 'border-red-300 ring-1 ring-red-200' : 'border-slate-200')}>
          {f.mime_type.startsWith('image/') ? (urls[f.id] ? <img src={urls[f.id]} alt={f.caption || f.filename} loading="lazy" className="aspect-[4/3] w-full bg-slate-100 object-cover" /> : <div className="aspect-[4/3] w-full animate-pulse bg-slate-100" />)
            : f.mime_type.startsWith('video/') && urls[f.id] ? <video src={urls[f.id]} className="aspect-[4/3] w-full bg-black object-cover" /> : <div className="flex aspect-[4/3] items-center justify-center bg-slate-100 text-slate-500"><LuFileText size={30} /></div>}
          <div className="truncate px-2 py-1.5 text-xs font-semibold text-slate-800"><span className="mr-1 font-normal text-slate-400">{start + i}.</span>{f.caption || f.filename}</div>
        </a>
      ))}
    </div>
  );
}

export function FileThumbs({ files }: { files: { id: string; filename: string; mime_type: string }[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    Promise.all(files.map(async (f) => [f.id, await fileUrl(f.id).catch(() => '')] as const)).then((pairs) => alive && setUrls(Object.fromEntries(pairs)));
    return () => { alive = false; };
  }, [files.map((f) => f.id).join()]);
  if (!files.length) return <p className="text-sm text-slate-500">No attachments.</p>;
  return (
    <div className="flex flex-wrap gap-3">
      {files.map((f) => (
        <a key={f.id} href={urls[f.id] || '#'} target="_blank" rel="noreferrer" className="block w-28 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-xs hover:border-blue-400">
          {f.mime_type.startsWith('image/') && urls[f.id] ? <img src={urls[f.id]} alt={f.filename} className="h-24 w-full object-cover" /> : <div className="flex h-24 items-center justify-center text-slate-500"><LuFileText size={30} /></div>}
          <div className="truncate px-1.5 py-1 text-slate-700">{f.filename}</div>
        </a>
      ))}
    </div>
  );
}

/** Draw a signature with finger/mouse; returns a PNG uploaded as a file. */
export function SignaturePad({ onChange }: { onChange: (blob: Blob | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  useEffect(() => {
    const c = ref.current!; const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio; c.height = c.offsetHeight * ratio;
    const g = c.getContext('2d')!; g.scale(ratio, ratio); g.lineWidth = 2.2; g.lineCap = 'round'; g.strokeStyle = '#0f172a';
  }, []);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  return (
    <div>
      <canvas ref={ref} className="h-36 w-full touch-none rounded-lg border-2 border-dashed border-slate-300 bg-white"
        onPointerDown={(e) => { drawing.current = true; const [x, y] = pos(e); const g = ref.current!.getContext('2d')!; g.beginPath(); g.moveTo(x, y); (e.target as Element).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (!drawing.current) return; const [x, y] = pos(e); const g = ref.current!.getContext('2d')!; g.lineTo(x, y); g.stroke(); setHasInk(true); }}
        onPointerUp={() => { if (!drawing.current) return; drawing.current = false; ref.current!.toBlob((b) => onChange(b), 'image/png'); }} />
      <div className="mt-1 flex justify-between text-xs text-slate-500"><span>Sign above with your finger or mouse</span>
        <button type="button" className="font-semibold text-blue-700" onClick={() => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setHasInk(false); onChange(null); }}>Clear</button></div>
    </div>
  );
}

const FIELD_NAMES: Record<string, string> = { status: 'Status', severity: 'Severity', assigned_to: 'Assigned to', description: 'Description', current_odometer: 'Odometer', total_cents: 'Total', unit_number: 'Unit #' };
function fmtVal(v: any) { if (v === null || v === undefined || v === '') return '—'; if (typeof v === 'boolean') return v ? 'Yes' : 'No'; if (typeof v === 'object') return JSON.stringify(v); const s = String(v); return /^\d{4}-\d{2}-\d{2}T/.test(s) ? dateTime(s) : label(s); }

/** "Who changed what, when" for any record. */
export function History({ table, id }: { table: string; id: string }) {
  const [open, setOpen] = useState(false);
  const { data, loading } = useApi<any[]>(open ? `/api/history/${table}/${id}` : null);
  return (
    <Card title={<span className="inline-flex items-center gap-2"><LuHistory /> History</span>} actions={!open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Show</Button>}>
      {!open ? <p className="text-sm text-slate-500">Every change to this record is logged with who made it and when.</p> : loading ? <Spinner /> : !data?.length ? <Empty>No changes recorded.</Empty> : (
        <ol className="space-y-3">
          {data.map((a) => {
            const keys = Object.keys(a.after || {}).filter((k) => !['created_at', 'id', 'created_by', 'locked_at'].includes(k));
            return (
              <li key={a.id} className="border-l-2 border-slate-200 pl-3 text-sm">
                <div className="font-medium text-slate-800">{label(a.action)} · {a.changed_by_name || 'System'} <span className="font-normal text-slate-500">· {dateTime(a.changed_at)}</span></div>
                {a.reason && <div className="text-slate-600">Reason: {a.reason}</div>}
                {a.action !== 'create' && keys.length > 0 && (
                  <ul className="mt-0.5 text-xs text-slate-600">{keys.slice(0, 8).map((k) => <li key={k}><span className="text-slate-500">{FIELD_NAMES[k] ?? k.replace(/_/g, ' ')}:</span> {fmtVal(a.before?.[k])} → <b>{fmtVal(a.after[k])}</b></li>)}</ul>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/** Pick a unit (truck/trailer) from the list with type filter. */
export function UnitSelect({ value, onChange, types, placeholder = 'Select unit…', exclude, required }: { value: string; onChange: (v: string) => void; types?: string[]; placeholder?: string; exclude?: string[]; required?: boolean }) {
  const { data } = useApi<any[]>(`/api/equipment${types ? `?type=${types.join(',')}` : ''}`);
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} required={required}>
      <option value="">{placeholder}</option>
      {(data || []).filter((e) => !exclude?.includes(e.id) && !['sold', 'inactive'].includes(e.status)).map((e) => (
        <option key={e.id} value={e.id}>{e.unit_number} — {label(e.type)}{e.status !== 'active' ? ` (${label(e.status)})` : ''}</option>
      ))}
    </Select>
  );
}

export function UserSelect({ value, onChange, role, placeholder = 'Unassigned' }: { value: string; onChange: (v: string) => void; role?: string; placeholder?: string }) {
  const { data } = useApi<any[]>(`/api/users${role ? `?role=${role}` : ''}`);
  return <Select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{placeholder}</option>{(data || []).filter((u) => u.status === 'active').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>;
}

export function downloadCsv(path: string) { window.open(path, '_blank'); }
export { get, cx };
