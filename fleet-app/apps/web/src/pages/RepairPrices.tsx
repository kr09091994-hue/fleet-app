// Repair prices: what we pay for each kind of repair vs the market, which shops are cheap / expensive, and what to negotiate.
import React, { useState } from 'react';
import { LuScale } from 'react-icons/lu';
import { put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, money, toCents } from '../lib/format';
import { useApi } from '../lib/hooks';
import { Link, navigate } from '../lib/router';
import { Badge, Button, Card, ErrorBox, Field, Input, Loadable, Modal, PageHeader, Stat, Table, cx, useToast } from '../components/ui';

export function RepairPricesPage() {
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<any>('/api/repair-prices');
  const [edit, setEdit] = useState<any>(null);
  const laborBm = data?.categories?.find((c: any) => c.category === 'labor_shop');
  return (
    <>
      <PageHeader title={<span className="flex items-center gap-2"><LuScale /> Repair prices</span>}
        subtitle="Every invoice line (tires, batteries, oil changes, labor, parts, fees) compared with the market price and what you paid before — so you know where it is expensive, where it is cheap, and what to negotiate." />
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Paid too much (found so far)" value={money(data.possible_saving_cents)} sub={`${data.flagged.length} line${data.flagged.length === 1 ? '' : 's'} above market / your usual price`} tone={data.flagged.length ? 'red' : 'green'} />
            <Stat label="Lines checked" value={data.categories.reduce((a: number, c: any) => a + c.times, 0)} sub="invoice lines + work-order parts" />
            <Stat label="Shops used" value={data.vendors.length} />
            <Stat label="Invoices without lines" value={data.invoices_without_lines} sub={data.invoices_without_lines ? 'open one → “Read the lines” to check it' : 'all invoices are checked'} tone={data.invoices_without_lines ? 'yellow' : 'default'} />
          </div>

          <Card title="🔴 To negotiate — paid above the market or your usual price">
            {data.flagged.length === 0 ? <p className="text-sm text-slate-500">Nothing above the market yet. As invoices come in (upload the PDF — the AI reads every line), expensive lines show up here.</p> : (
              <Table rows={data.flagged.map((f: any, i: number) => ({ ...f, id: String(i) }))} onRow={(f: any) => f.invoice_id && navigate(`/invoices/${f.invoice_id}`)} cols={[
                { key: 'label', header: 'What', mobile: 'title', render: (f: any) => <div><b>{f.label}</b>{f.description && <div className="text-sm text-slate-700">{f.description}</div>}<div className="text-xs text-slate-500">{f.day ? date(f.day) : ''}{f.unit_number ? ` · unit ${f.unit_number}` : ''}{f.invoice_number ? ` · #${f.invoice_number}` : f.wo_number ? ` · WO #${f.wo_number}` : ''}</div></div> },
                { key: 'vendor', header: 'Shop', render: (f: any) => f.vendor },
                { key: 'unit', header: 'Paid (each)', render: (f: any) => <b className="text-red-700 tabular-nums">{money(f.unit)}</b> },
                { key: 'limit', header: 'Should be about', render: (f: any) => <span className="tabular-nums">≤ {money(f.limit)}</span> },
                { key: 'over', header: 'Too much', render: (f: any) => <b className="tabular-nums text-red-700">{money(Math.max(0, f.over_cents))}</b> },
              ]} />
            )}
          </Card>

          <Card title="Prices by type of repair" pad={false}>
            <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500">Market range = what a fair shop charges (2026). “You usually pay” = the middle of what you paid. Cheapest / most expensive = average per shop.{can('costs.manage') ? ' Tap a market range to change it.' : ''}</p>
            <Table rows={data.categories.map((c: any) => ({ ...c, id: c.category }))} cols={[
              { key: 'label', header: 'Repair', mobile: 'title', render: (c: any) => <div><b>{c.label}</b><div className="text-xs text-slate-500">{c.unit}{c.times ? ` · ${c.times} time${c.times > 1 ? 's' : ''}` : ''}</div></div> },
              { key: 'market', header: 'Market range', render: (c: any) => {
                const t = c.market_low != null ? <span className="tabular-nums">{money(c.market_low)} – {money(c.market_high)}</span> : <span className="text-slate-400">not set</span>;
                return <div>{can('costs.manage') ? <button className="text-left hover:underline" onClick={() => setEdit(c)}>{t} <span className="text-xs text-blue-600">✎</span></button> : t}
                  {c.source && <div className="max-w-[14rem] text-xs text-slate-400">{c.updated_by ? `set by ${c.updated_by}` : c.source}</div>}</div>; } },
              { key: 'median', header: 'You usually pay', render: (c: any) => c.median == null ? <span className="text-slate-400">—</span> : !c.same_each_time ? <span className="text-xs text-slate-400">different parts each time</span> : <div>
                <b className={cx('tabular-nums', c.market_high != null && c.median > c.market_high ? 'text-red-700' : c.market_low != null && c.median < c.market_low ? 'text-blue-700' : 'text-emerald-700')}>{money(c.median)}</b>
                {c.times > 1 && <div className="text-xs text-slate-500 tabular-nums">{money(c.min)} – {money(c.max)}</div>}</div> },
              { key: 'cheapest', header: 'Cheapest shop', render: (c: any) => c.cheapest ? <div className="text-sm"><b className="text-emerald-800">{c.cheapest.name}</b><div className="text-xs text-slate-500">{money(c.cheapest.avg)} avg · {c.cheapest.n}×</div></div> : '—' },
              { key: 'exp', header: 'Most expensive', render: (c: any) => c.most_expensive ? <div className="text-sm"><b className="text-red-700">{c.most_expensive.name}</b><div className="text-xs text-slate-500">{money(c.most_expensive.avg)} avg · {c.most_expensive.n}×</div></div> : '—' },
              { key: 'above', header: 'Above market', render: (c: any) => c.above_market ? <Badge tone="red">{c.above_market}×</Badge> : c.times ? <span className="text-emerald-700">0</span> : '—' },
            ]} />
          </Card>

          <Card title="Shops" pad={false}>
            <Table rows={data.vendors} empty="No invoices yet." cols={[
              { key: 'name', header: 'Shop', mobile: 'title', render: (v: any) => <div><b>{v.name}</b><div className="text-xs text-slate-500">last {date(v.last_date)}</div></div> },
              { key: 'invoices', header: 'Invoices', render: (v: any) => v.invoices },
              { key: 'spent', header: 'Spent', render: (v: any) => <b className="tabular-nums">{money(v.spent_cents)}</b> },
              { key: 'labor', header: 'Labor rate', render: (v: any) => v.labor_rate_cents == null ? '—' : <span className={cx('font-semibold tabular-nums', laborBm && v.labor_rate_cents > laborBm.market_high ? 'text-red-700' : 'text-emerald-700')}>{money(v.labor_rate_cents)}/h</span> },
              { key: 'above', header: 'Lines above market', render: (v: any) => v.lines ? (v.above_market ? <Badge tone="red">{v.above_market} of {v.lines}</Badge> : <span className="text-emerald-700">0 of {v.lines}</span>) : <span className="text-slate-400">no lines</span> },
            ]} />
          </Card>
          <p className="text-xs text-slate-500">Market labor: median shop rate $149/h and mobile $160/h (Fullbay State of Heavy-Duty Repair 2026). Oil change $250–$500, road call-out $150–$400, tires ~$420 each (2026 guides). Ranges marked “estimate” are starting points — set them to what you see in your area. The more invoices you upload, the better “you usually pay” and the shop comparison get.</p>
          <p className="text-sm"><Link className="font-semibold text-blue-700" to="/invoices/new">+ Add an invoice (upload the PDF — the AI reads every line)</Link></p>
        </div>
      )}</Loadable>
      {edit && <EditRange c={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function EditRange({ c, onClose, onSaved }: { c: any; onClose: () => void; onSaved: () => void }) {
  const [lo, setLo] = useState(c.market_low != null ? (c.market_low / 100).toFixed(2) : '');
  const [hi, setHi] = useState(c.market_high != null ? (c.market_high / 100).toFixed(2) : '');
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async () => {
    setBusy(true); setErr(null);
    try { await put(`/api/repair-prices/benchmarks/${c.category}`, { low_cents: toCents(lo), high_cents: toCents(hi), label: c.label, unit: c.unit }); toast('Saved'); onSaved(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Fair price — ${c.label} (${c.unit})`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!toCents(lo) && lo !== '0' || !toCents(hi)} onClick={save}>Save</Button></>}>
      <p className="mb-3 text-sm text-slate-600">Anything above the high price is marked “High — negotiate”. Anything below the low price is a good price.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Low $"><Input inputMode="decimal" value={lo} onChange={(e) => setLo(e.target.value.replace(/[^0-9.]/g, ''))} /></Field>
        <Field label="High $"><Input inputMode="decimal" value={hi} onChange={(e) => setHi(e.target.value.replace(/[^0-9.]/g, ''))} /></Field>
      </div>
      <ErrorBox error={err} />
    </Modal>
  );
}
