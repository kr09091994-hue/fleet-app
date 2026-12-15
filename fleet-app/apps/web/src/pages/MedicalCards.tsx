// DOT medical cards for every active driver: who is expired, who expires soon, and the card copy on file.
// Reminders go out automatically (in the app and on Telegram) at 60 / 30 / 14 / 7 days and when a card expires.
import React, { useEffect, useMemo, useState } from 'react';
import { LuFileText, LuPencil, LuPhone } from 'react-icons/lu';
import { useAuth } from '../lib/auth';
import { patch, post } from '../lib/api';
import { date, phone } from '../lib/format';
import { useApi } from '../lib/hooks';
import { Link, useSearchParam } from '../lib/router';
import { fileUrl } from '../lib/upload';
import { PhotoPicker } from '../components/widgets';
import { Badge, Button, Card, Chips, ErrorBox, Field, Input, Loadable, Modal, PageHeader, SearchBox, Stat, Table, Textarea, useToast } from '../components/ui';

type MedFilter = 'all' | 'expired' | 'd30' | 'd60' | 'ok' | 'missing';

export const medState = (r: any): Exclude<MedFilter, 'all'> =>
  !r.medical_expiry ? 'missing' : r.days_left < 0 ? 'expired' : r.days_left <= 30 ? 'd30' : r.days_left <= 60 ? 'd60' : 'ok';

export function MedBadge({ r }: { r: any }) {
  const st = medState(r);
  if (st === 'missing') return <Badge tone="gray">No date on file</Badge>;
  if (st === 'expired') return <Badge tone="red">Expired {-r.days_left} day{r.days_left === -1 ? '' : 's'} ago</Badge>;
  if (st === 'd30') return <Badge tone="orange">{r.days_left === 0 ? 'Expires today' : `${r.days_left} day${r.days_left === 1 ? '' : 's'} left`}</Badge>;
  if (st === 'd60') return <Badge tone="yellow">{r.days_left} days left</Badge>;
  return <Badge tone="green">Valid · {r.days_left} days</Badge>;
}

export function MedicalCardsPage() {
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<any[]>('/api/medical-cards');
  const [filter, setFilter] = useSearchParam('show', 'all');
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const rows = data ?? [];
  const count = (f: MedFilter) => rows.filter((r) => f === 'all' || medState(r) === f).length;
  const s = search.trim().toLowerCase();
  const shown = useMemo(() => rows.filter((r) => (filter === 'all' || medState(r) === filter)
    && (!s || [r.name, r.current_unit, r.phone, r.card_number].some((v) => v && String(v).toLowerCase().includes(s)))), [rows, filter, s]);
  const canEdit = can('documents.edit');
  const pick = (f: MedFilter) => setFilter(filter === f ? 'all' : f);

  return (
    <>
      <PageHeader title="Medical cards" subtitle="DOT medical cards for all active drivers. You get a reminder in the app and on Telegram 60, 30, 14 and 7 days before a card expires, and when it expires." />
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Expired" value={count('expired')} sub="Cannot be checked out" tone={count('expired') ? 'red' : 'green'} onClick={() => pick('expired')} active={filter === 'expired'} />
            <Stat label="Expire in 30 days" value={count('d30')} sub="Get the new card now" tone={count('d30') ? 'yellow' : 'green'} onClick={() => pick('d30')} active={filter === 'd30'} />
            <Stat label="Expire in 31–60 days" value={count('d60')} sub="Coming up" tone="default" onClick={() => pick('d60')} active={filter === 'd60'} />
            <Stat label="No date on file" value={count('missing')} sub="Add the expiration date" tone={count('missing') ? 'yellow' : 'green'} onClick={() => pick('missing')} active={filter === 'missing'} />
          </div>
          <Card pad={false}>
            <div className="flex flex-col gap-3 border-b border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between">
              <Chips value={filter as MedFilter} onChange={setFilter} options={[
                { value: 'all', label: 'All drivers', count: count('all') }, { value: 'expired', label: 'Expired', count: count('expired') },
                { value: 'd30', label: '≤ 30 days', count: count('d30') }, { value: 'd60', label: '31–60 days', count: count('d60') },
                { value: 'ok', label: 'Valid', count: count('ok') }, { value: 'missing', label: 'No date', count: count('missing') },
              ]} />
              <SearchBox value={search} onChange={setSearch} placeholder="Driver, unit, phone…" />
            </div>
            <Table rows={shown} empty="No drivers match." rowClass={(r: any) => medState(r) === 'expired' ? 'bg-red-50! border-l-4 border-l-red-600' : medState(r) === 'd30' ? 'border-l-4 border-l-amber-400' : ''}
              cols={[
                { key: 'name', header: 'Driver', mobile: 'title', render: (r: any) => <div><Link to={`/drivers/${r.id}`} className="font-semibold text-slate-900 hover:text-blue-700">{r.name}</Link>
                  {r.phone && <a href={`tel:${r.phone}`} className="flex items-center gap-1 text-xs text-blue-700"><LuPhone className="h-3 w-3" />{phone(r.phone)}</a>}</div> },
                { key: 'unit', header: 'Truck', render: (r: any) => r.current_unit ? <Link to={`/equipment/${r.current_equipment_id}`} className="text-blue-700">{r.current_unit}</Link> : <span className="text-slate-400">—</span> },
                { key: 'exp', header: 'Expires', render: (r: any) => r.medical_expiry ? <b>{date(r.medical_expiry)}</b> : <span className="text-slate-400">—</span> },
                { key: 'state', header: 'Status', render: (r: any) => <MedBadge r={r} /> },
                { key: 'card', header: 'Card', render: (r: any) => r.file_id
                  ? <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700" onClick={async (e) => { e.stopPropagation(); window.open(await fileUrl(r.file_id), '_blank'); }}><LuFileText /> View card</button>
                  : <span className="text-xs text-slate-400">No copy{r.card_number ? ` · #${r.card_number}` : ''}</span> },
                ...(canEdit ? [{ key: 'x', header: '', render: (r: any) => <Button size="sm" variant="secondary" icon={<LuPencil />} onClick={() => setEdit(r)}>{r.medical_expiry ? 'Renew / update' : 'Add card'}</Button> }] : []),
              ]} />
          </Card>
        </div>
      )}</Loadable>
      <MedicalCardModal driver={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />
    </>
  );
}

function MedicalCardModal({ driver, onClose, onSaved }: { driver: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<any>({});
  const [files, setFiles] = useState<any[]>([]);
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (driver) { setF({ expires_at: '', issued_at: '', number: driver.card_number || '', notes: '' }); setFiles([]); setErr(null); } }, [driver?.id]);
  if (!driver) return null;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (!f.expires_at) { setErr({ message: 'Enter the new expiration date from the card.' }); return; }
    setBusy(true); setErr(null);
    // A renewed card is saved as a new document, so the old one stays in history.
    try {
      await post('/api/documents', { owner_type: 'driver', owner_id: driver.id, doc_type: 'DOT medical card', number: f.number || null, issued_at: f.issued_at || null,
        expires_at: f.expires_at, notes: f.notes || null, file_id: files[0]?.id ?? undefined, reminder_days: [60, 30, 14, 7] });
      toast(`Medical card saved for ${driver.name}`); onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={!!driver} onClose={onClose} title={`Medical card — ${driver.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Save card</Button></>}>
      <div className="space-y-3">
        {driver.medical_expiry && <p className="rounded-lg bg-slate-50 p-2 text-sm text-slate-600">Current card expires <b>{date(driver.medical_expiry)}</b>. <MedBadge r={driver} /></p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="New expiration date" required><Input type="date" value={f.expires_at} onChange={set('expires_at')} /></Field>
          <Field label="Exam date (issued)"><Input type="date" value={f.issued_at} onChange={set('issued_at')} /></Field>
          <Field label="Card / certificate #"><Input value={f.number} onChange={set('number')} /></Field>
          <Field label="Copy of the card"><PhotoPicker value={files} onChange={setFiles} accept="image/*,application/pdf" label="Photo or PDF" capture={false} max={1} /></Field>
        </div>
        <Field label="Notes"><Textarea value={f.notes} onChange={set('notes')} placeholder="e.g. 1-year card, examiner name, restrictions (glasses)" /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
