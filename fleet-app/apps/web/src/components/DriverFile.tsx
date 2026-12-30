// Driver's file: contact info + the papers we keep on him (license, MVR, PSP, medical card, contract), each with ✅ / ❌ and a View button.
// Shown on the driver page and on the unit page (for the driver who has / last had the truck).
import { useState } from 'react';
import { LuExternalLink } from 'react-icons/lu';
import { get } from '../lib/api';
import { date, phone } from '../lib/format';
import { Link } from '../lib/router';
import { Badge, Card, cx } from './ui';

export const FILE_ITEMS: { key: string; label: string; emoji: string; types: string[] }[] = [
  { key: 'license', label: "Driver's license", emoji: '🪪', types: ['CDL', "Driver's license"] },
  { key: 'mvr', label: 'MVR', emoji: '📋', types: ['MVR', 'MVR review'] },
  { key: 'psp', label: 'PSP report', emoji: '🔎', types: ['PSP report', 'PSP'] },
  { key: 'drug', label: 'Drug test', emoji: '🧪', types: ['Drug test', 'Pre-employment drug test'] },
  { key: 'medical', label: 'Medical card', emoji: '🩺', types: ['DOT medical card', 'Medical card'] },
  { key: 'contract', label: 'Contract', emoji: '📝', types: ['Contract', 'Lease agreement', 'Owner-operator agreement'] },
];
const today = () => new Date().toISOString().slice(0, 10);
const in30 = () => new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
const openFile = async (id: string) => { const f = await get(`/api/files/${id}`); window.open(f.url, '_blank'); };

export function DriverFileCard({ driver: d, docs, current, unit, className }: { driver: any; docs: any[]; current?: boolean; unit?: string | null; className?: string }) {
  if (!d) return null;
  const [open, setOpen] = useState<string | null>(null);
  // every copy we have, newest first (all MVRs / PSPs are kept, however many)
  const allOf = (types: string[]) => docs.filter((x) => types.includes(x.doc_type)).sort((a, b) => String(b.issued_at || b.created_at).localeCompare(String(a.issued_at || a.created_at)));
  const latest = (types: string[]) => allOf(types)[0];
  const missing = FILE_ITEMS.filter((i) => !latest(i.types)).length;
  return (
    <Card className={className} title={<span>👤 {current === false ? 'Last driver' : 'Driver'} & file</span>}
      actions={<Link to={`/drivers/${d.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">Open driver <LuExternalLink /></Link>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link to={`/drivers/${d.id}`} className="text-lg font-bold text-slate-900 hover:text-blue-700">{d.name}</Link>
            {unit && <div className="text-sm text-slate-500">{current === false ? 'Last had' : 'Has'} unit <b>{unit}</b></div>}
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {d.phone && <a href={`tel:${d.phone}`} className="font-semibold text-blue-700">📞 {phone(d.phone)}</a>}
              {d.phone2 && <a href={`tel:${d.phone2}`} className="text-blue-700">📞 {phone(d.phone2)}</a>}
              {d.email && <a href={`mailto:${d.email}`} className="text-blue-700">✉️ {d.email}</a>}
            </div>
          </div>
          {missing ? <Badge tone="yellow">{missing} missing</Badge> : <Badge tone="green">File complete</Badge>}
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-3">
          <div><span className="text-slate-500">License #</span><div className="font-mono font-semibold">{d.cdl_number || '—'}</div></div>
          <div><span className="text-slate-500">State / class</span><div className="font-semibold">{[d.cdl_state, d.cdl_class && `Class ${d.cdl_class}`].filter(Boolean).join(' · ') || '—'}</div></div>
          <div><span className="text-slate-500">Date of birth</span><div className="font-semibold">{date(d.dob) || '—'}</div></div>
          <div><span className="text-slate-500">License expires</span><div className={cx('font-semibold', d.cdl_expiry && d.cdl_expiry < in30() && 'text-red-600')}>{date(d.cdl_expiry) || '—'}</div></div>
          <div><span className="text-slate-500">Medical expires</span><div className={cx('font-semibold', d.medical_expiry && d.medical_expiry < in30() && 'text-red-600')}>{date(d.medical_expiry) || '—'}</div></div>
          <div><span className="text-slate-500">Hired</span><div className="font-semibold">{date(d.hire_date) || '—'}</div></div>
        </div>
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {FILE_ITEMS.map((i) => {
            const x = latest(i.types);
            const expired = x?.expires_at && x.expires_at < today(), soon = x?.expires_at && !expired && x.expires_at < in30();
            const note = x?.notes ? String(x.notes).split('\n').find((l: string) => l && l !== 'From the Telegram docs group') : null;
            const all = allOf(i.types);
            return (
              <li key={i.key} className="px-3 py-2.5"><div className="flex items-center gap-3">
                <span className="text-xl">{i.emoji}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-800">{i.label}</div>
                  {x ? <div className="truncate text-xs text-slate-500">{[x.issued_at || x.created_at ? `Date ${date(x.issued_at || x.created_at)}` : '', x.expires_at ? `expires ${date(x.expires_at)}` : '', note].filter(Boolean).join(' · ')}</div>
                    : <div className="text-xs font-semibold text-red-600">Missing</div>}
                </div>
                {x ? (expired ? <Badge tone="red">Expired</Badge> : soon ? <Badge tone="yellow">Expires soon</Badge> : <span className="text-lg">✅</span>) : <span className="text-lg">❌</span>}
                {x?.file_id && <button type="button" onClick={() => openFile(x.file_id)} className="text-sm font-semibold text-blue-700">📄 View</button>}
                </div>
                {all.length > 1 && <button type="button" onClick={() => setOpen(open === i.key ? null : i.key)} className="ml-9 mt-1 text-xs font-semibold text-blue-700">{open === i.key ? 'Hide older' : `All ${all.length} ${i.label}${i.key === 'mvr' || i.key === 'psp' ? 's' : ''} ▾`}</button>}
                {open === i.key && (
                  <ul className="ml-9 mt-1 space-y-1">
                    {all.map((y, n) => {
                      const ynote = y.notes ? String(y.notes).split('\n').find((l: string) => l && l !== 'From the Telegram docs group') : null;
                      return (
                        <li key={y.id} className="flex items-center gap-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs">
                          <span className="font-semibold text-slate-700">{date(y.issued_at || y.created_at)}</span>
                          {n === 0 && <Badge tone="green">Newest</Badge>}
                          <span className="min-w-0 flex-1 truncate text-slate-500">{ynote}</span>
                          {y.file_id && <button type="button" onClick={() => openFile(y.file_id)} className="font-semibold text-blue-700">📄 View</button>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
