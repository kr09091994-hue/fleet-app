// Pick one of our companies (or all). The choice is shared by every page that shows this picker.
import React from 'react';
import { COMPANIES, companyDot, companyShort } from '../lib/companies';
import { cx } from './ui';

export function CompanyPicker({ value, onChange, counts }: { value: string; onChange: (v: string) => void; counts?: Record<string, number> }) {
  const opts = [
    { value: 'all', label: 'All companies', dot: '' },
    ...COMPANIES.map((c) => ({ value: c.value, label: c.short, dot: c.dot })),
    ...(counts && counts.other ? [{ value: 'other', label: 'No company set', dot: 'bg-slate-400' }] : []),
  ];
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : undefined;
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Company">
      {opts.map((o) => {
        const on = o.value === value;
        const n = o.value === 'all' ? total : counts?.[o.value];
        return (
          <button key={o.value} type="button" role="tab" aria-selected={on} onClick={() => onChange(o.value)}
            className={cx('flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition', on ? 'bg-slate-900 text-white shadow' : 'text-slate-600 hover:bg-slate-100')}>
            {o.dot ? <span className={cx('h-2.5 w-2.5 rounded-full', o.dot, on && 'ring-2 ring-white/60')} /> : <span aria-hidden>🏢</span>}
            {o.label}
            {n !== undefined && <span className={cx('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-white/20' : 'bg-slate-100 text-slate-500')}>{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Small colored company tag for rows and cards. */
export function CompanyTag({ company, className }: { company?: string | null; className?: string }) {
  if (!company) return null;
  return <span className={cx('inline-flex items-center gap-1.5 text-xs font-medium text-slate-600', className)}><span className={cx('h-2 w-2 rounded-full', companyDot(company))} />{companyShort(company)}</span>;
}
