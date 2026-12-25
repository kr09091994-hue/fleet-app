import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { LuCircleAlert, LuCircleCheck, LuSearch, LuX } from 'react-icons/lu';
import { label } from '../lib/format';
import { Link } from '../lib/router';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ── Buttons ──
type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'success'; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: React.ReactNode };
export function Button({ variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest }: BtnProps) {
  const v = {
    primary: 'bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800 shadow-sm',
    secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 active:bg-slate-100',
    danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
    success: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm',
    ghost: 'text-slate-700 hover:bg-slate-100',
  }[variant];
  const s = { sm: 'h-8 px-3 text-sm', md: 'h-10 px-4 text-sm', lg: 'h-14 px-6 text-base' }[size];
  return (
    <button {...rest} disabled={disabled || loading}
      className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed select-none', v, s, className)}>
      {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : icon}
      {children}
    </button>
  );
}
export function LinkButton({ to, variant = 'primary', size = 'md', icon, children, className }: { to: string; variant?: BtnProps['variant']; size?: BtnProps['size']; icon?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const v = { primary: 'bg-blue-600 text-white hover:bg-blue-700 shadow-sm', secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50', danger: 'bg-red-600 text-white', success: 'bg-emerald-600 text-white', ghost: 'text-slate-700 hover:bg-slate-100' }[variant];
  const s = { sm: 'h-8 px-3 text-sm', md: 'h-10 px-4 text-sm', lg: 'h-14 px-6 text-base' }[size];
  return <Link to={to} className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition', v, s, className)}>{icon}{children}</Link>;
}

// ── Layout bits ──
export function PageHeader({ title, subtitle, actions, back }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; back?: string }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back && <Link to={back} className="mb-1 inline-block text-sm font-medium text-blue-700 hover:underline">← Back</Link>}
        <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-slate-500">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
export function Card({ title, actions, children, className, pad = true }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('rounded-xl border border-slate-200 bg-white shadow-sm', className)}>
      {(title || actions) && <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h2 className="font-semibold text-slate-800">{title}</h2>{actions}</div>}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  );
}
export function Stat({ label: l, value, sub, tone = 'default', to, icon, onClick, active }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'default' | 'red' | 'yellow' | 'green' | 'blue'; to?: string; icon?: React.ReactNode; onClick?: () => void; active?: boolean }) {
  const t = { default: 'text-slate-900', red: 'text-red-600', yellow: 'text-amber-600', green: 'text-emerald-600', blue: 'text-blue-700' }[tone];
  const ring = active ? 'ring-2 ring-blue-500 border-blue-500' : tone === 'red' ? 'ring-1 ring-red-200 bg-red-50/40' : '';
  const body = (
    <div className={cx('h-full rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition', (to || onClick) && 'hover:border-blue-300 hover:shadow', ring)}>
      <div className="flex items-start justify-between gap-2"><span className="text-[15px] font-semibold leading-snug text-slate-800">{l}</span><span className="mt-0.5 shrink-0 text-lg text-slate-400">{icon}</span></div>
      <div className={cx('mt-1 text-2xl font-bold leading-tight', t)}>{value}</div>
      {sub && <div className="mt-1 text-sm leading-snug text-slate-600">{sub}</div>}
    </div>
  );
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={!!active} className="block w-full">{body}</button>;
  return to ? <Link to={to} className="block">{body}</Link> : body;
}

// ── Badges ──
const TONES: Record<string, string> = {
  green: 'bg-emerald-100 text-emerald-800 ring-emerald-200', yellow: 'bg-amber-100 text-amber-900 ring-amber-200', red: 'bg-red-100 text-red-800 ring-red-200',
  blue: 'bg-blue-100 text-blue-800 ring-blue-200', gray: 'bg-slate-100 text-slate-700 ring-slate-200', purple: 'bg-violet-100 text-violet-800 ring-violet-200', orange: 'bg-orange-100 text-orange-800 ring-orange-200',
};
const STATUS_TONE: Record<string, string> = { on_road: 'orange',
  active: 'green', in_shop: 'yellow', oos: 'red', parked: 'purple', inactive: 'gray', sold: 'gray', terminated: 'gray',
  open: 'red', assigned: 'orange', in_repair: 'yellow', repaired: 'blue', closed: 'green', no_repair_needed: 'gray',
  in_progress: 'yellow', waiting_parts: 'purple', completed: 'green', cancelled: 'gray',
  critical: 'red', major: 'orange', minor: 'yellow', urgent: 'red', high: 'red', normal: 'blue', low: 'gray', medium: 'yellow',
  ok: 'green', due_soon: 'yellow', overdue: 'red', unknown: 'gray',
  submitted: 'yellow', approved: 'blue', rejected: 'red', paid: 'green',
  new: 'red', reviewed: 'gray', actioned: 'green', dismissed: 'gray',
  out: 'blue', in: 'green', in_yard: 'green', draft: 'yellow', signed: 'green', pass: 'green', fail: 'red', na: 'gray',
  valid: 'green', expiring: 'yellow', expired: 'red', no_expiry: 'gray', present: 'green', missing: 'red', unexpected: 'orange', good: 'green', damage: 'red', needs_attention: 'yellow',
};
export function Badge({ tone = 'gray', children, className }: { tone?: string; children: React.ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', TONES[tone] ?? TONES.gray, className)}>{children}</span>;
}
export function StatusBadge({ value, text }: { value: string | null | undefined; text?: string }) {
  if (!value) return <span className="text-slate-400">—</span>;
  return <Badge tone={STATUS_TONE[value] ?? 'gray'}>{text ?? label(value)}</Badge>;
}

// ── Form controls ──
export function Field({ label: l, error, hint, children, required, className }: { label: React.ReactNode; error?: string; hint?: React.ReactNode; children: React.ReactNode; required?: boolean; className?: string }) {
  const id = useId();
  // Only real form controls get a <label for>; button groups (Segmented etc.) are announced as a labelled group.
  const control = React.isValidElement(children) && [Input, Select, Textarea].includes(children.type as any);
  const child = control ? React.cloneElement(children as React.ReactElement<any>, { id: (children as any).props.id ?? id, 'aria-invalid': error ? true : undefined }) : children;
  return (
    <div className={cx('block', className)} role={control ? undefined : 'group'} aria-labelledby={control ? undefined : id + '-l'}>
      {control
        ? <label htmlFor={(children as any).props.id ?? id} className="mb-1 block text-sm font-medium text-slate-700">{l}{required && <span className="text-red-600"> *</span>}</label>
        : <span id={id + '-l'} className="mb-1 block text-sm font-medium text-slate-700">{l}{required && <span className="text-red-600"> *</span>}</span>}
      {child}
      {hint && !error && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs font-medium text-red-600">{error}</span>}
    </div>
  );
}
const inputCls = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50 md:text-sm';
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} {...p} className={cx(inputCls, 'h-11 md:h-10', className)} />);
export function Textarea({ className, ...p }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea rows={3} {...p} className={cx(inputCls, className)} />; }
export function Select({ className, children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) { return <select {...p} className={cx(inputCls, 'h-11 md:h-10 pr-8', className)}>{children}</select>; }
export function Checkbox({ label: l, checked, onChange }: { label: React.ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="h-5 w-5 rounded border-slate-300 accent-blue-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />{l}</label>;
}
/** Big segmented control (good for gloves / phones). */
export function Segmented<T extends string>({ value, onChange, options, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode; tone?: string }[]; size?: 'md' | 'lg' }) {
  return (
    <div className="inline-flex w-full rounded-xl bg-slate-100 p-1">
      {options.map((o) => {
        const on = o.value === value;
        const tone = on ? (o.tone === 'red' ? 'bg-red-600 text-white' : o.tone === 'green' ? 'bg-emerald-600 text-white' : o.tone === 'yellow' ? 'bg-amber-500 text-white' : o.tone === 'blue' ? 'bg-blue-600 text-white' : 'bg-white text-slate-900 shadow') : 'text-slate-600';
        return <button key={o.value} type="button" onClick={() => onChange(o.value)} className={cx('flex-1 rounded-lg px-3 font-semibold transition', size === 'lg' ? 'h-12 text-base' : 'h-9 text-sm', tone)}>{o.label}</button>;
      })}
    </div>
  );
}
export function SearchBox({ value, onChange, placeholder = 'Search…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative w-full sm:w-72">
      <LuSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-9" />
    </div>
  );
}
export function Chips<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={cx('rounded-full border px-3 py-1 text-sm font-medium transition', o.value === value ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50')}>
          {o.label}{o.count !== undefined && <span className="ml-1 opacity-75">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ── Table (collapses to cards on phones) ──
export type Col<T> = { key: string; header: React.ReactNode; render?: (row: T) => React.ReactNode; className?: string; mobile?: boolean | 'title' };
export function Table<T extends { id?: string }>({ rows, cols, onRow, empty = 'No records yet', rowClass }: { rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; empty?: React.ReactNode; rowClass?: (r: T) => string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  const val = (c: Col<T>, r: T) => (c.render ? c.render(r) : ((r as any)[c.key] ?? '—'));
  const title = cols.find((c) => c.mobile === 'title') ?? cols[0];
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>{cols.map((c) => <th key={c.key} className={cx('whitespace-nowrap px-3 py-2.5', c.className)}>{c.header}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} className={cx(i % 2 ? 'bg-slate-50/50' : 'bg-white', onRow && 'cursor-pointer hover:bg-blue-50', rowClass?.(r))}>
                {cols.map((c) => <td key={c.key} className={cx('px-3 py-2.5 align-top text-slate-700', c.className)}>{val(c, r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-slate-100 md:hidden">
        {rows.map((r, i) => (
          <li key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} className={cx('px-4 py-3', onRow && 'active:bg-blue-50', rowClass?.(r))}>
            <div className="font-semibold text-slate-900">{val(title, r)}</div>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              {cols.filter((c) => c !== title && c.mobile !== false).map((c) => (
                <div key={c.key} className="min-w-0"><dt className="text-xs text-slate-500">{c.header}</dt><dd className="truncate text-slate-800">{val(c, r)}</dd></div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Empty({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center text-sm text-slate-500">{icon}{children}</div>;
}
export function Spinner({ className }: { className?: string }) {
  return <div className={cx('flex justify-center py-10', className)}><span className="h-7 w-7 animate-spin rounded-full border-[3px] border-blue-600 border-t-transparent" /></div>;
}
export function ErrorBox({ error, onRetry }: { error: { message: string } | null | undefined; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800" role="alert">
      <LuCircleAlert className="mt-0.5 shrink-0" /><div className="flex-1">{error.message}</div>
      {onRetry && <button className="font-semibold underline" onClick={onRetry}>Retry</button>}
    </div>
  );
}
export function Loadable({ loading, error, onRetry, children }: { loading: boolean; error: any; onRetry?: () => void; children: () => React.ReactNode }) {
  if (error) return <ErrorBox error={error} onRetry={onRetry} />;
  if (loading) return <Spinner />;
  return <>{children()}</>;
}

export function Tabs({ tabs, value, onChange }: { tabs: { value: string; label: React.ReactNode; count?: number }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="-mx-4 mb-4 overflow-x-auto border-b border-slate-200 px-4 md:mx-0 md:px-0">
      <div className="flex gap-1">
        {tabs.map((t) => (
          <button key={t.value} onClick={() => onChange(t.value)}
            className={cx('whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition', t.value === value ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
            {t.label}{t.count ? <span className="ml-1.5 rounded-full bg-slate-200 px-1.5 text-xs text-slate-700">{t.count}</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide, huge }: { open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; huge?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = ''; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={cx('flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl', huge ? 'sm:max-w-6xl' : wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close"><LuX size={20} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}

/** Ask for a reason (used for reopen/reject/dismiss/status changes — every reason goes into the audit log). */
export function ReasonModal({ open, onClose, title, label: l = 'Reason', confirm = 'Confirm', danger, onSubmit, children }: { open: boolean; onClose: () => void; title: string; label?: string; confirm?: string; danger?: boolean; onSubmit: (reason: string) => Promise<void>; children?: React.ReactNode }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  useEffect(() => { if (open) { setReason(''); setErr(null); } }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={reason.trim().length < 3} onClick={async () => { setBusy(true); setErr(null); try { await onSubmit(reason.trim()); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>{confirm}</Button>
    </>}>
      <div className="space-y-3">{children}<Field label={l} required><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field><ErrorBox error={err} /></div>
    </Modal>
  );
}

// ── Toasts ──
type Toast = { id: number; text: string; tone: 'ok' | 'error' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'error') => void>(() => {});
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const n = useRef(0);
  const push = (text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = ++n.current;
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === 'error' ? 6000 : 3500);
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
        {items.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto flex max-w-md items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg', t.tone === 'ok' ? 'bg-slate-900' : 'bg-red-600')}>
            {t.tone === 'ok' ? <LuCircleCheck className="shrink-0 text-emerald-400" /> : <LuCircleAlert className="shrink-0" />}{t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function KV({ items }: { items: [React.ReactNode, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
      {items.map(([k, v], i) => <div key={i} className="flex justify-between gap-3 border-b border-slate-100 pb-2 sm:block sm:border-0 sm:pb-0"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium text-slate-900 sm:text-left">{v ?? '—'}</dd></div>)}
    </dl>
  );
}
