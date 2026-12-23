// PM board, inspection form (checklist + signature), yard checks.
import React, { useEffect, useMemo, useState } from 'react';
import { LuCheck, LuClipboardCheck, LuLock, LuPlus, LuPrinter } from 'react-icons/lu';
import { post, put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, date, dateTime, label, num, uuid } from '../lib/format';
import { useApi } from '../lib/hooks';
import { submitOrQueue } from '../lib/offline';
import { Link, navigate, useSearchParam } from '../lib/router';
import { uploadFile } from '../lib/upload';
import { Badge, Button, Card, Chips, ErrorBox, Field, Input, KV, LinkButton, Loadable, Modal, PageHeader, ReasonModal, Segmented, Select, Spinner, Stat, StatusBadge, Table, Tabs, Textarea, useToast, cx } from '../components/ui';
import { History, PhotoPicker, SignaturePad, UnitSelect } from '../components/widgets';
import { BaselineModal } from './Equipment';

export function PmBoard() {
  const { can } = useAuth();
  const [tab, setTab] = useSearchParam('tab', 'due');
  const [filter, setFilter] = useSearchParam('status', 'attention');
  const { data, loading, error, reload } = useApi<any[]>('/api/pm/board');
  const { data: insp } = useApi<any[]>(tab === 'history' ? '/api/inspections' : null);
  const [baseline, setBaseline] = useState<any>(null);
  const [start, setStart] = useState(false);
  const rows = (data || []).filter((r) => filter === 'all' || (filter === 'attention' ? ['overdue', 'due_soon', 'unknown'].includes(r.status) : r.status === filter));
  const count = (s: string) => (data || []).filter((r) => r.status === s).length;
  const startInspection = async (r: any) => { const i = await post('/api/inspections', { equipment_id: r.equipment_id, pm_schedule_id: r.pm_schedule_id }); navigate(`/inspections/${i.id}`); };
  return (
    <>
      <PageHeader title="PM & inspections" subtitle="Due by miles, days or engine hours — whichever comes first" actions={can('pm.inspect') && <Button icon={<LuPlus />} onClick={() => setStart(true)}>New inspection</Button>} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Overdue" value={count('overdue')} sub="PM items" tone={count('overdue') ? 'red' : 'green'} />
        <Stat label="Due soon" value={count('due_soon')} sub="PM items" tone={count('due_soon') ? 'yellow' : 'green'} />
        <Stat label="OK" value={count('ok')} sub="PM items" tone="green" />
        <Stat label="Needs baseline" value={count('unknown')} sub="No PM history entered yet" />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'due', label: 'PM status' }, { value: 'history', label: 'Inspection history' }]} />
      {tab === 'due' ? (
        <Card pad={false}>
          <div className="border-b border-slate-100 p-3"><Chips value={filter} onChange={setFilter} options={[{ value: 'attention', label: 'Needs attention' }, { value: 'overdue', label: 'Overdue' }, { value: 'due_soon', label: 'Due soon' }, { value: 'unknown', label: 'Needs baseline' }, { value: 'ok', label: 'OK' }, { value: 'all', label: 'All' }]} /></div>
          <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
            <Table rows={rows} empty="Nothing due. 👍" rowClass={(r: any) => (r.status === 'overdue' ? 'bg-red-50/60' : '')} cols={[
              { key: 'unit', header: 'Unit', mobile: 'title', render: (r: any) => <Link to={`/equipment/${r.equipment_id}?tab=pm`} className="font-semibold text-slate-900 hover:text-blue-700">Unit {r.unit_number} · {r.pm_name}</Link> },
              { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> },
              { key: 'last', header: 'Last done', render: (r: any) => (r.last_done_at ? <>{date(r.last_done_at)}{r.last_done_odometer ? ` · ${num(r.last_done_odometer)} mi` : ''}{r.last_done_note && <div className="text-xs text-slate-500">{r.last_done_note}</div>}</> : '—') },
              { key: 'due', header: 'Due', render: (r: any) => r.status === 'unknown' ? '—' : [r.days_left != null && <span key="d" className={r.days_left < 0 ? 'font-semibold text-red-700' : ''}>{r.days_left < 0 ? `${-r.days_left} days late` : `in ${r.days_left} days`}</span>,
                r.miles_left != null && <span key="m" className={r.miles_left < 0 ? 'font-semibold text-red-700' : ''}>{r.miles_left < 0 ? `${num(-r.miles_left)} mi over` : `${num(r.miles_left)} mi left`}</span>].filter(Boolean).reduce((a: any[], b, i) => (i ? [...a, ' · ', b] : [b]), []) },
              { key: 'odo', header: 'Odometer', render: (r: any) => num(r.current_odometer), mobile: false },
              { key: 'act', header: '', render: (r: any) => can('pm.inspect') && <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                <Button size="sm" onClick={() => startInspection(r)}>Start</Button>
                <Button size="sm" variant="secondary" onClick={() => setBaseline(r)}>{r.status === 'unknown' ? 'Set last done' : 'Mark done'}</Button></div> }]} />
          )}</Loadable>
        </Card>
      ) : (
        <Card pad={false}>
          {!insp ? <Spinner /> : <Table rows={insp} onRow={(r: any) => navigate(`/inspections/${r.id}`)} empty="No inspections yet." cols={[
            { key: 'when', header: 'Date', render: (r: any) => dateTime(r.performed_at), mobile: 'title' }, { key: 'unit_number', header: 'Unit' }, { key: 'pm', header: 'Type', render: (r: any) => r.pm_name || r.template_name },
            { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }, { key: 'result', header: 'Result', render: (r: any) => <>{<StatusBadge value={r.result} />}{r.fail_count > 0 && <span className="ml-1 text-xs text-red-700">{r.fail_count} fail</span>}</> },
            { key: 'inspector_name', header: 'Inspector' }]} />}
        </Card>
      )}
      <BaselineModal row={baseline} equipmentId={baseline?.equipment_id} onClose={() => setBaseline(null)} onDone={reload} />
      <StartInspection open={start} onClose={() => setStart(false)} />
    </>
  );
}

function StartInspection({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [unit, setUnit] = useState('');
  const [tmpl, setTmpl] = useState('');
  const [err, setErr] = useState<any>(null);
  const { data: eq } = useApi<any>(unit ? `/api/equipment/${unit}` : null);
  const { data: templates } = useApi<any[]>(open ? '/api/checklists' : null);
  const pm = eq?.pm || [];
  return (
    <Modal open={open} onClose={onClose} title="New inspection" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!unit || !tmpl} onClick={async () => {
      setErr(null);
      try { const [kind, id] = tmpl.split(':'); const i = await post('/api/inspections', kind === 'pm' ? { equipment_id: unit, pm_schedule_id: id } : { equipment_id: unit, template_id: id }); navigate(`/inspections/${i.id}`); }
      catch (e) { setErr(e); }
    }}>Start</Button></>}>
      <div className="space-y-3">
        <Field label="Unit"><UnitSelect value={unit} onChange={(v) => { setUnit(v); setTmpl(''); }} /></Field>
        <Field label="Inspection / PM type">
          <Select value={tmpl} onChange={(e) => setTmpl(e.target.value)} disabled={!unit}>
            <option value="">Select…</option>
            {pm.length > 0 && <optgroup label="PM schedules for this unit (resets due date)">{pm.map((p: any) => <option key={p.pm_schedule_id} value={`pm:${p.pm_schedule_id}`}>{p.name} — {label(p.status)}</option>)}</optgroup>}
            <optgroup label="Checklist only (doesn't reset PM)">{(templates || []).map((t) => <option key={t.id} value={`t:${t.id}`}>{t.name}</option>)}</optgroup>
          </Select>
        </Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

export function InspectionForm({ id }: { id: string }) {
  const { can, user } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useApi<any>(`/api/inspections/${id}`);
  const [results, setResults] = useState<Record<string, { result: string; note: string; photos: any[] }>>({});
  const [meta, setMeta] = useState<any>({});
  const [failSev, setFailSev] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const [signOpen, setSignOpen] = useState(false);
  const [reopen, setReopen] = useState(false);
  useEffect(() => {
    if (!data) return;
    setResults(Object.fromEntries(data.items.map((i: any) => [i.checklist_item_id, { result: i.result || '', note: i.note || '', photos: (i.photo_ids || []).map((p: string) => ({ id: p })) }])));
    setMeta({ odometer: data.odometer ?? '', engine_hours: data.engine_hours ?? '', notes: data.notes || '' });
  }, [data?.id, data?.status]);
  const locked = !!data?.locked_at;
  const sections = useMemo(() => {
    const m = new Map<string, any[]>();
    (data?.items || []).forEach((i: any) => { if (!m.has(i.section)) m.set(i.section, []); m.get(i.section)!.push(i); });
    return [...m.entries()];
  }, [data]);
  const answered = Object.values(results).filter((r) => r.result).length;
  const fails = Object.entries(results).filter(([, r]) => r.result === 'fail');
  const save = async (silent = false) => {
    setErr(null);
    await put(`/api/inspections/${id}/results`, { odometer: meta.odometer || null, engine_hours: meta.engine_hours || null, notes: meta.notes || null,
      results: Object.entries(results).filter(([, r]) => r.result).map(([k, r]) => ({ checklist_item_id: k, result: r.result, note: r.note || null, photo_ids: r.photos.map((p) => p.id) })) });
    if (!silent) toast('Progress saved');
  };
  return (
    <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
      <div className="mx-auto max-w-3xl">
        <PageHeader back={`/equipment/${data.equipment_id}?tab=pm`} title={<span className="flex flex-wrap items-center gap-2">{data.pm_name || data.template_name} <StatusBadge value={data.status} />{data.result && <StatusBadge value={data.result} />}</span>}
          subtitle={<>Unit <b>{data.unit_number}</b> · {[data.year, data.make, data.model].filter(Boolean).join(' ')} · Inspector {data.inspector_name}</>}
          actions={<>{locked && <a href={`/api/equipment/${data.equipment_id}/audit-pack?from=${data.performed_at.slice(0, 10)}&to=${data.performed_at.slice(0, 10)}`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold"><LuPrinter /> Print</a>}
            {locked && can('inspections.reopen') && <Button variant="secondary" onClick={() => setReopen(true)}>Reopen</Button>}</>} />
        {locked && <div className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"><LuLock /> Signed by <b>{data.signature_name}</b> on {dateTime(data.signed_at)}. This record is locked.</div>}
        <Card className="mb-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Odometer"><Input inputMode="numeric" disabled={locked} value={meta.odometer} onChange={(e) => setMeta({ ...meta, odometer: e.target.value.replace(/\D/g, '') })} /></Field>
            <Field label="Engine / reefer hours"><Input inputMode="decimal" disabled={locked} value={meta.engine_hours} onChange={(e) => setMeta({ ...meta, engine_hours: e.target.value })} /></Field>
            <div className="flex items-end"><div className="w-full rounded-lg bg-slate-50 p-2.5 text-center text-sm"><b>{answered}</b> / {data.items.length} answered{fails.length > 0 && <span className="ml-2 font-semibold text-red-700">{fails.length} fail</span>}</div></div>
          </div>
        </Card>
        {!locked && <div className="mb-3 flex justify-end"><button className="text-sm font-semibold text-blue-700" onClick={() => setResults(Object.fromEntries(Object.entries(results).map(([k, r]) => [k, { ...r, result: r.result || 'pass' }])))}>Mark remaining as Pass</button></div>}
        <div className="space-y-4">
          {sections.map(([section, items]) => (
            <Card key={section} title={section} pad={false}>
              <ul className="divide-y divide-slate-100">
                {items.map((i: any) => {
                  const r = results[i.checklist_item_id] || { result: '', note: '', photos: [] };
                  const set = (p: any) => setResults({ ...results, [i.checklist_item_id]: { ...r, ...p } });
                  return (
                    <li key={i.checklist_item_id} className={cx('px-4 py-3', r.result === 'fail' && 'bg-red-50/60')}>
                      <div className="mb-2 flex items-start justify-between gap-2"><span className="text-sm font-medium text-slate-800">{i.label}</span>{i.is_dot_item && <Badge tone="blue">DOT</Badge>}</div>
                      {locked ? <div className="flex items-center gap-2"><StatusBadge value={r.result} />{r.note && <span className="text-sm text-slate-600">{r.note}</span>}{i.defect_id && <Link className="text-xs font-semibold text-blue-700" to={`/defects/${i.defect_id}`}>Defect →</Link>}</div> : (
                        <>
                          <Segmented value={r.result} onChange={(v) => set({ result: v })} options={[{ value: 'pass', label: 'Pass', tone: 'green' }, { value: 'fail', label: 'Fail', tone: 'red' }, { value: 'na', label: 'N/A' }] as any} />
                          {r.result === 'fail' && (
                            <div className="mt-2 space-y-2">
                              <Input placeholder="What failed? (becomes a defect)" value={r.note} onChange={(e) => set({ note: e.target.value })} />
                              <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-slate-600">Severity:</span>
                                <Select className="h-9 w-40" value={failSev[i.checklist_item_id] || 'major'} onChange={(e) => setFailSev({ ...failSev, [i.checklist_item_id]: e.target.value })}><option value="minor">Minor</option><option value="major">Major</option><option value="critical">Critical (OOS)</option></Select></div>
                              <PhotoPicker value={r.photos} onChange={(p) => set({ photos: p })} />
                            </div>
                          )}
                          {r.result && r.result !== 'fail' && <Input className="mt-2" placeholder="Note (optional)" value={r.note} onChange={(e) => set({ note: e.target.value })} />}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
          <Card><Field label="Inspector notes"><Textarea disabled={locked} value={meta.notes} onChange={(e) => setMeta({ ...meta, notes: e.target.value })} /></Field></Card>
          <ErrorBox error={err} />
          {!locked && can('pm.inspect') && (
            <div className="flex flex-col gap-2 pb-6 sm:flex-row sm:justify-end">
              <Button variant="secondary" loading={busy} onClick={async () => { setBusy(true); try { await save(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Save progress</Button>
              <Button variant="success" icon={<LuCheck />} disabled={answered < data.items.length} onClick={async () => { try { await save(true); setSignOpen(true); } catch (e) { setErr(e); } }}>
                {answered < data.items.length ? `Answer all items (${data.items.length - answered} left)` : 'Sign inspection'}
              </Button>
            </div>
          )}
          {locked && <History table="inspections" id={data.id} />}
        </div>
        <SignModal open={signOpen} onClose={() => setSignOpen(false)} fails={fails.length} defaultName={user?.name || ''} onSign={async (name, sig) => {
          const sigId = sig ? (await uploadFile(sig, `signature-inspection.png`)).id : null;
          const r = await post(`/api/inspections/${id}/sign`, { signature_name: name, signature_file_id: sigId, fail_severity: Object.fromEntries(fails.map(([k]) => [k, failSev[k] || 'major'])) });
          toast(r.defects_created ? `Signed — ${r.defects_created} defect(s) created` : 'Inspection signed');
          reload();
        }} />
        <ReasonModal open={reopen} onClose={() => setReopen(false)} title="Reopen inspection" confirm="Reopen" onSubmit={async (r) => { await post(`/api/inspections/${id}/reopen`, { reason: r }); reload(); }} />
      </div>
    )}</Loadable>
  );
}

function SignModal({ open, onClose, onSign, fails, defaultName }: { open: boolean; onClose: () => void; onSign: (name: string, sig: Blob | null) => Promise<void>; fails: number; defaultName: string }) {
  const [name, setName] = useState(defaultName);
  const [sig, setSig] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  useEffect(() => { if (open) { setName(defaultName); setErr(null); } }, [open]);
  return (
    <Modal open={open} onClose={onClose} title="Sign inspection" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="success" loading={busy} disabled={name.trim().length < 2} onClick={async () => { setBusy(true); setErr(null); try { await onSign(name.trim(), sig); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Sign & lock</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">I certify this inspection was performed by me and the results are accurate.{fails > 0 && <b className="text-red-700"> {fails} failed item(s) will become defects.</b>} Once signed, the record is locked.</p>
        <Field label="Full name" required><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <SignaturePad onChange={setSig} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ── Yard check ──
export function YardHistory() {
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<any[]>(can('yard.view') ? '/api/yard-checks' : null);
  return (
    <>
      <PageHeader back="/yard" title="📜 Yard checks" actions={can('yard.submit') && <LinkButton to="/yard/new" icon={<LuClipboardCheck />}>Start yard check</LinkButton>} />
      {can('yard.view') ? (
        <Card pad={false}>
          <Loadable loading={loading} error={error} onRetry={reload}>{() => (
            <Table rows={data!} onRow={(r: any) => navigate(`/yard/${r.id}`)} empty="No yard checks yet." cols={[
              { key: 'submitted_at', header: 'Date', render: (r: any) => dateTime(r.submitted_at), mobile: 'title' }, { key: 'performed_by_name', header: 'Checked by' },
              { key: 'present', header: 'Present', render: (r: any) => r.summary?.present ?? '—' }, { key: 'missing', header: 'Missing', render: (r: any) => r.summary?.missing ? <Badge tone="red">{r.summary.missing}</Badge> : 0 },
              { key: 'damage', header: 'Damage', render: (r: any) => r.summary?.damage ? <Badge tone="orange">{r.summary.damage}</Badge> : 0 }, { key: 'defects', header: 'Defects', render: (r: any) => r.summary?.defects ?? 0 }]} />
          )}</Loadable>
        </Card>
      ) : <Card><p className="text-sm text-slate-600">Tap <b>Start yard check</b> to record today's check.</p></Card>}
    </>
  );
}

type Entry = { presence: 'present' | 'missing' | ''; spot: string; condition: string; tires_ok: boolean | null; loaded: boolean | null; seal_number: string; doors_closed: boolean | null; reefer_running: boolean | null; reefer_temp: string; reefer_fuel_pct: string; notes: string; photos: any[]; defect: string; defect_sev: string };
const blank = (): Entry => ({ presence: '', spot: '', condition: 'good', tires_ok: true, loaded: null, seal_number: '', doors_closed: true, reefer_running: null, reefer_temp: '', reefer_fuel_pct: '', notes: '', photos: [], defect: '', defect_sev: 'major' });

export function YardCheckNew() {
  const toast = useToast();
  const { data: expected, loading } = useApi<any[]>('/api/yard/expected');
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [extra, setExtra] = useState<{ unit: string; notes: string }[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const [startedAt] = useState(new Date().toISOString());
  const [clientId] = useState(uuid);
  const [geo, setGeo] = useState<any>(null);
  useEffect(() => { navigator.geolocation?.getCurrentPosition((p) => setGeo({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { timeout: 8000 }); }, []);
  useEffect(() => { if (expected) setEntries(Object.fromEntries(expected.map((e) => [e.id, blank()]))); }, [expected]);
  const done = Object.values(entries).filter((e) => e.presence).length;
  if (loading || !expected) return <Spinner />;
  const submit = async () => {
    setErr(null);
    const missing = expected.filter((e) => !entries[e.id]?.presence);
    if (missing.length) { setErr(new Error(`Mark every unit as present or not found (${missing.length} left: ${missing.slice(0, 6).map((m) => m.unit_number).join(', ')}${missing.length > 6 ? '…' : ''}).`)); return; }
    const body = {
      started_at: startedAt, client_id: clientId, lat: geo?.lat, lng: geo?.lng,
      entries: [
        ...expected.map((e) => { const x = entries[e.id]; const trailer = ['trailer', 'reefer'].includes(e.type); return {
          equipment_id: e.id, presence: x.presence, spot: x.spot || null, condition: x.presence === 'present' ? x.condition : null, tires_ok: x.presence === 'present' ? x.tires_ok : null,
          loaded: trailer ? x.loaded : null, seal_number: trailer ? x.seal_number || null : null, doors_closed: trailer ? x.doors_closed : null,
          reefer_running: e.type === 'reefer' ? x.reefer_running : null, reefer_temp: e.type === 'reefer' && x.reefer_temp ? Number(x.reefer_temp) : null, reefer_fuel_pct: e.type === 'reefer' && x.reefer_fuel_pct ? Number(x.reefer_fuel_pct) : null,
          notes: x.notes || null, photo_ids: x.photos.map((p) => p.id), defect: x.defect.trim().length >= 3 ? { description: x.defect.trim(), severity: x.defect_sev } : null }; }),
        ...extra.filter((x) => x.unit.trim()).map((x) => ({ unit_number_raw: x.unit.trim(), presence: 'unexpected', notes: x.notes || null })),
      ],
    };
    setBusy(true);
    try {
      const r = await submitOrQueue('/api/yard-checks', body, 'Yard check');
      toast(r.queued ? 'Saved offline — will send when online' : 'Yard check submitted');
      navigate(r.queued ? '/' : `/yard/${(r as any).result.id}`, { replace: true });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader back="/yard" title="Yard check" subtitle={`${expected.length} units should be on site (not checked out) · ${done} checked`} />
      <div className="mb-3 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-blue-600 transition-all" style={{ width: `${expected.length ? (done / expected.length) * 100 : 0}%` }} /></div>
      <Card pad={false}>
        <ul className="divide-y divide-slate-100">
          {expected.map((u) => {
            const x = entries[u.id] || blank();
            const set = (p: Partial<Entry>) => setEntries({ ...entries, [u.id]: { ...x, ...p } });
            const trailer = ['trailer', 'reefer'].includes(u.type);
            const isOpen = open === u.id;
            return (
              <li key={u.id} className={cx('px-4 py-3', x.presence === 'missing' && 'bg-red-50', x.condition !== 'good' && x.presence === 'present' && 'bg-amber-50')}>
                <div className="flex items-center gap-3">
                  <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(isOpen ? null : u.id)}>
                    <div className="font-semibold text-slate-900">{u.unit_number} <span className="text-xs font-normal text-slate-500">{label(u.type)}{u.status !== 'active' && ` · ${label(u.status)}`}</span></div>
                    {x.presence === 'present' && <div className="text-xs text-slate-500">{label(x.condition)}{x.spot && ` · ${x.spot}`}{x.defect && ' · defect'} — tap for details</div>}
                  </button>
                  <div className="flex shrink-0 gap-1.5">
                    <button onClick={() => { set({ presence: 'present' }); }} className={cx('h-11 rounded-lg px-3 text-sm font-bold', x.presence === 'present' ? 'bg-emerald-600 text-white' : 'border border-slate-300 bg-white text-slate-700')}>Here</button>
                    <button onClick={() => set({ presence: 'missing' })} className={cx('h-11 rounded-lg px-3 text-sm font-bold', x.presence === 'missing' ? 'bg-red-600 text-white' : 'border border-slate-300 bg-white text-slate-700')}>Not found</button>
                  </div>
                </div>
                {isOpen && x.presence === 'present' && (
                  <div className="mt-3 grid gap-3 rounded-lg bg-white p-3 ring-1 ring-slate-200 sm:grid-cols-2">
                    <Field label="Spot / row"><Input value={x.spot} onChange={(e) => set({ spot: e.target.value })} /></Field>
                    <Field label="Condition"><Segmented value={x.condition} onChange={(v) => set({ condition: v })} options={[{ value: 'good', label: 'Good', tone: 'green' }, { value: 'needs_attention', label: 'Attention', tone: 'yellow' }, { value: 'damage', label: 'Damage', tone: 'red' }] as any} /></Field>
                    <Field label="Tires OK?"><Segmented value={x.tires_ok === null ? '' : x.tires_ok ? 'y' : 'n'} onChange={(v) => set({ tires_ok: v === 'y' })} options={[{ value: 'y', label: 'Yes', tone: 'green' }, { value: 'n', label: 'No', tone: 'red' }] as any} /></Field>
                    {trailer && <>
                      <Field label="Loaded?"><Segmented value={x.loaded === null ? '' : x.loaded ? 'y' : 'n'} onChange={(v) => set({ loaded: v === 'y' })} options={[{ value: 'n', label: 'Empty' }, { value: 'y', label: 'Loaded' }] as any} /></Field>
                      {x.loaded && <Field label="Seal #"><Input value={x.seal_number} onChange={(e) => set({ seal_number: e.target.value })} /></Field>}
                      <Field label="Doors closed?"><Segmented value={x.doors_closed === null ? '' : x.doors_closed ? 'y' : 'n'} onChange={(v) => set({ doors_closed: v === 'y' })} options={[{ value: 'y', label: 'Closed', tone: 'green' }, { value: 'n', label: 'Open', tone: 'yellow' }] as any} /></Field>
                    </>}
                    {u.type === 'reefer' && <>
                      <Field label="Reefer running?"><Segmented value={x.reefer_running === null ? '' : x.reefer_running ? 'y' : 'n'} onChange={(v) => set({ reefer_running: v === 'y' })} options={[{ value: 'y', label: 'Running' }, { value: 'n', label: 'Off' }] as any} /></Field>
                      <Field label="Set temp °F"><Input inputMode="decimal" value={x.reefer_temp} onChange={(e) => set({ reefer_temp: e.target.value })} /></Field>
                      <Field label="Reefer fuel %"><Input inputMode="numeric" value={x.reefer_fuel_pct} onChange={(e) => set({ reefer_fuel_pct: e.target.value.replace(/\D/g, '') })} /></Field>
                    </>}
                    <Field label="Notes" className="sm:col-span-2"><Input value={x.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
                    {x.condition !== 'good' && <>
                      <Field label="Report a defect (optional)" className="sm:col-span-2" hint="Creates a defect for the shop"><Input value={x.defect} onChange={(e) => set({ defect: e.target.value })} placeholder="e.g. Rear door hinge bent" /></Field>
                      {x.defect && <Field label="Severity"><Select value={x.defect_sev} onChange={(e) => set({ defect_sev: e.target.value })}><option value="minor">Minor</option><option value="major">Major</option><option value="critical">Critical (OOS)</option></Select></Field>}
                    </>}
                    <Field label="Photos" className="sm:col-span-2"><PhotoPicker value={x.photos} onChange={(p) => set({ photos: p })} /></Field>
                  </div>
                )}
              </li>
            );
          })}
          {!expected.length && <li className="px-4 py-8 text-center text-sm text-slate-500">All units are checked out. Nothing to check in the yard.</li>}
        </ul>
      </Card>
      <Card title="Units found that are not on the list" className="mt-4">
        <div className="space-y-2">
          {extra.map((x, i) => <div key={i} className="flex gap-2"><Input placeholder="Unit #" value={x.unit} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, unit: e.target.value } : y)))} className="w-32" /><Input placeholder="Notes" value={x.notes} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, notes: e.target.value } : y)))} /></div>)}
          <Button variant="secondary" size="sm" icon={<LuPlus />} onClick={() => setExtra([...extra, { unit: '', notes: '' }])}>Add unit</Button>
        </div>
      </Card>
      <div className="mt-4 space-y-3 pb-6"><ErrorBox error={err} /><Button size="lg" className="w-full" loading={busy} onClick={submit}>Submit yard check ({done}/{expected.length})</Button></div>
    </div>
  );
}

export function YardDetail({ id }: { id: string }) {
  const { data, loading, error, reload } = useApi<any>(`/api/yard-checks/${id}`);
  return (
    <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
      <>
        <PageHeader back="/yard/checks" title="Yard check" subtitle={`${dateTime(data.submitted_at)} by ${data.performed_by_name}`} />
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Present" value={data.summary.present ?? 0} tone="green" /><Stat label="Not found" value={data.summary.missing ?? 0} tone={data.summary.missing ? 'red' : 'green'} />
          <Stat label="Not on list" value={data.summary.unexpected ?? 0} tone={data.summary.unexpected ? 'yellow' : 'default'} /><Stat label="Defects created" value={data.summary.defects ?? 0} />
        </div>
        <Card pad={false}>
          <Table rows={data.entries} rowClass={(r: any) => (r.presence === 'missing' ? 'bg-red-50/60' : '')} cols={[
            { key: 'unit', header: 'Unit', mobile: 'title', render: (r: any) => r.unit_number || r.unit_number_raw }, { key: 'presence', header: 'Presence', render: (r: any) => <StatusBadge value={r.presence} /> },
            { key: 'condition', header: 'Condition', render: (r: any) => <StatusBadge value={r.condition} /> }, { key: 'spot', header: 'Spot' },
            { key: 'trailer', header: 'Trailer', render: (r: any) => r.loaded === null ? '—' : `${r.loaded ? 'Loaded' : 'Empty'}${r.seal_number ? ` · seal ${r.seal_number}` : ''}${r.doors_closed === false ? ' · doors open' : ''}` },
            { key: 'reefer', header: 'Reefer', render: (r: any) => r.reefer_running === null ? '—' : `${r.reefer_running ? 'On' : 'Off'}${r.reefer_temp != null ? ` · ${r.reefer_temp}°F` : ''}${r.reefer_fuel_pct != null ? ` · ${r.reefer_fuel_pct}%` : ''}` },
            { key: 'notes', header: 'Notes' }, { key: 'defect', header: 'Defect', render: (r: any) => r.defect_id ? <Link className="text-blue-700" to={`/defects/${r.defect_id}`}>View</Link> : '' }]} />
        </Card>
      </>
    )}</Loadable>
  );
}
export { ago, KV };
