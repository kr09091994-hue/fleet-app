// Repair price check: shows for every invoice line whether the price is high (negotiate), fair, or a good price.
import React from 'react';
import { money } from '../lib/format';
import { cx } from './ui';

const TONE: Record<string, [string, string]> = {
  high: ['bg-red-100 text-red-800 ring-red-200', '🔴 High — negotiate'],
  fair: ['bg-emerald-100 text-emerald-800 ring-emerald-200', '🟢 Fair price'],
  low: ['bg-blue-100 text-blue-800 ring-blue-200', '💙 Good price'],
  unknown: ['bg-slate-100 text-slate-600 ring-slate-200', 'No price to compare yet'],
};
export function Verdict({ v }: { v: string }) {
  const [c, t] = TONE[v] || TONE.unknown;
  return <span className={cx('inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1', c)}>{t}</span>;
}

export function PriceCheckSummary({ check }: { check: any }) {
  if (!check || !check.items?.length) return null;
  const compared = check.items.filter((x: any) => x.verdict !== 'unknown').length;
  if (check.high > 0) return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
      <b>⚠️ {check.high} line{check.high > 1 ? 's look' : ' looks'} expensive{check.possible_saving_cents > 0 ? ` — about ${money(check.possible_saving_cents)} too much` : ''}.</b>
      <div className="mt-1">Ask the shop to bring these down to the market price, or use the cheaper shop shown under the line next time.</div>
    </div>
  );
  return <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900"><b>✅ Prices look fair</b>{compared < check.items.length ? ` (${check.items.length - compared} line${check.items.length - compared > 1 ? 's' : ''} had nothing to compare with yet)` : ''}.</div>;
}

/** Read-only list of lines with their verdict. */
export function PriceCheckRows({ check }: { check: any }) {
  if (!check?.items?.length) return null;
  return (
    <div className="divide-y divide-slate-100">
      {check.items.map((x: any, i: number) => <PriceLine key={i} x={x} />)}
    </div>
  );
}

export function PriceLine({ x }: { x: any }) {
  const isLabor = x.kind === 'labor';
  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium text-slate-900">{x.description}</div>
          <div className="text-xs text-slate-500">{x.category_label}{x.unit_cents != null ? ` · ${isLabor ? `${x.qty} h × ${money(x.unit_cents)}/h` : `${x.qty} × ${money(x.unit_cents)}`}` : ''}</div>
        </div>
        <Verdict v={x.verdict} />
      </div>
      {(x.reasons?.length > 0 || x.cheapest || x.possible_saving_cents > 0) && (
        <div className="mt-1 text-xs text-slate-600">
          {x.reasons?.join(' · ')}
          {x.possible_saving_cents > 0 && <b className="text-red-700"> · about {money(x.possible_saving_cents)} too much</b>}
          {x.cheapest && <div className="text-emerald-800">Cheapest before: <b>{x.cheapest.name}</b> {money(x.cheapest.avg)}{isLabor ? '/h' : ''}</div>}
        </div>
      )}
    </div>
  );
}
