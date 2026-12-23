// Small, dependency-free charts for the dashboard: weekly bars and a driver score list. Hover / tap a bar for its numbers.
import React, { useState } from 'react';
import { cx } from './ui';

export type Bar = { label: string; value: number | null; tip?: React.ReactNode; partial?: boolean };

/** Vertical bars, one hue. The newest bar is labelled; the rest show their numbers on hover / tap. */
export function WeekBars({ data, color = '#2563eb', format = (v: number) => Math.round(v).toLocaleString('en-US'), height = 150, empty = 'No data yet' }:
  { data: Bar[]; color?: string; format?: (v: number) => string; height?: number; empty?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = data.map((d) => d.value ?? 0);
  const max = Math.max(1, ...vals);
  if (!data.some((d) => d.value)) return <div className="flex items-center justify-center text-sm text-slate-400" style={{ height }}>{empty}</div>;
  const show = hover ?? data.length - 1;
  return (
    <div>
      <div className="relative flex items-end gap-1.5 border-b border-slate-200" style={{ height }} onMouseLeave={() => setHover(null)}>
        {/* recessive grid line at half */}
        <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-100" style={{ bottom: height / 2 }} />
        {data.map((d, i) => {
          const h = d.value ? Math.max(3, (d.value / max) * (height - 22)) : 0;
          return (
            <button key={i} type="button" className="group relative flex h-full flex-1 flex-col items-center justify-end focus:outline-none"
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)} aria-label={`${d.label}: ${d.value == null ? 'no data' : format(d.value)}`}>
              {show === i && d.value != null && <span className="mb-1 whitespace-nowrap text-xs font-semibold text-slate-800">{format(d.value)}</span>}
              <span className={cx('w-full max-w-10 rounded-t transition-opacity', hover != null && hover !== i && 'opacity-60')}
                style={{ height: h, background: color, opacity: d.partial ? 0.45 : undefined }} />
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1.5">{data.map((d, i) => <div key={i} className={cx('flex-1 text-center text-[11px] text-slate-500', show === i && 'font-semibold text-slate-800')}>{d.label}</div>)}</div>
      {show != null && data[show]?.tip && <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{data[show].tip}</div>}
    </div>
  );
}

const GRADE: Record<string, string> = { A: '#059669', B: '#2563eb', C: '#d97706', D: '#ea580c', F: '#dc2626' };
/** Driver safety scores as horizontal bars (0–100), coloured by grade with the letter shown. */
export function DriverScores({ rows, onRow }: { rows: { driver: string; units: string[]; miles: number; events: number; score: number; grade: string }[]; onRow?: (r: any) => void }) {
  if (!rows.length) return <div className="py-6 text-center text-sm text-slate-400">No drivers with miles last week</div>;
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <button key={r.driver} type="button" onClick={() => onRow?.(r)} className="block w-full text-left">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate font-medium text-slate-800">{r.driver}</span>
            <span className="shrink-0 text-xs text-slate-500">{r.events} event{r.events === 1 ? '' : 's'} · {Math.round(r.miles).toLocaleString('en-US')} mi</span>
          </div>
          <div className="mt-0.5 flex items-center gap-2">
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${Math.max(2, r.score)}%`, background: GRADE[r.grade] || '#64748b' }} /></div>
            <span className="w-14 shrink-0 text-right text-sm font-semibold text-slate-800">{r.grade} {r.score}</span>
          </div>
        </button>
      ))}
    </div>
  );
}
