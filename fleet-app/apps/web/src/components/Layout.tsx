import { QuickSearch } from './QuickSearch';
import React, { useEffect, useState } from 'react';
import {
  LuBell, LuChartColumn, LuClipboardCheck, LuClipboardList, LuContainer, LuEllipsis, LuFileText, LuHouse, LuLayoutDashboard, LuLogOut, LuMapPin,
  LuReceipt, LuSettings, LuTriangleAlert, LuTruck, LuUser, LuUsers, LuWifiOff, LuWrench, LuSiren, LuX, LuHeartPulse, LuMap, LuCpu, LuGauge, LuFuel, LuScale,
} from 'react-icons/lu';
import { useAuth } from '../lib/auth';
import { useApi, useOnline } from '../lib/hooks';
import { flushQueue, onQueueChange, pendingItems } from '../lib/offline';
import { Link, useLocation } from '../lib/router';
import { cx } from './ui';

type NavItem = { to: string; label: string; icon: React.ReactNode; perm?: string; any?: string[]; badge?: number; badgeTone?: 'red' | 'blue' };

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, can, logout, isDriverOnly } = useAuth();
  const { path } = useLocation();
  const online = useOnline();
  const [moreOpen, setMoreOpen] = useState(false);
  const [queued, setQueued] = useState(pendingItems().length);
  useEffect(() => onQueueChange(() => setQueued(pendingItems().length)), []);
  const { data: alertCount } = useApi<{ new: number; high: number; fault_units?: number }>(can('alerts.view') ? '/api/alerts/count' : null, { poll: 60_000 });
  const { data: notes } = useApi<{ unread: number }>('/api/notifications', { poll: 60_000 });
  const { data: dash } = useApi<any>(!isDriverOnly ? '/api/dashboard' : null, { poll: 120_000 });
  const c = dash?.cards;

  const nav: NavItem[] = [
    { to: '/', label: isDriverOnly ? 'Home' : 'Dashboard', icon: isDriverOnly ? <LuHouse /> : <LuLayoutDashboard /> },
    { to: '/check', label: 'Check In / Out', icon: <LuTruck />, perm: 'checkin.submit' },
    { to: '/report-defect', label: 'Report a Problem', icon: <LuSiren />, perm: 'defects.report' },
    { to: '/board', label: 'Status Board', icon: <LuMapPin />, perm: 'board.view' },
    { to: '/yard', label: 'Yard map', icon: <LuMap />, perm: 'board.view' },
    { to: '/equipment', label: 'Equipment', icon: <LuContainer />, perm: 'board.view' },
    { to: '/drivers', label: 'Drivers', icon: <LuUsers />, perm: 'drivers.view' },
    { to: '/medical-cards', label: 'Medical Cards', icon: <LuHeartPulse />, perm: 'drivers.view', badge: (c?.med_expired || 0) + (c?.med_expiring || 0), badgeTone: c?.med_expired ? 'red' : 'blue' },
    { to: '/defects', label: 'Defects', icon: <LuTriangleAlert />, perm: 'defects.viewAll', badge: c?.critical_defects || c?.open_defects, badgeTone: c?.critical_defects ? 'red' : 'blue' },
    { to: '/shop', label: 'Shop Tracking', icon: <LuWrench />, perm: 'board.view', badge: c?.in_shop + c?.oos || 0, badgeTone: 'blue' },
    { to: '/work-orders', label: 'Work Orders', icon: <LuWrench />, perm: 'workorders.view', badge: c?.open_work_orders, badgeTone: 'blue' },
    { to: '/pm', label: 'PM & Inspections', icon: <LuClipboardCheck />, perm: 'pm.view', badge: c?.pm_overdue, badgeTone: 'red' },
    { to: '/yard', label: 'Yard Check', icon: <LuClipboardList />, any: ['yard.submit', 'yard.view'], badge: c && !c.yard_done_today ? 1 : 0, badgeTone: 'red' },
    { to: '/invoices', label: 'Invoices', icon: <LuReceipt />, perm: 'invoices.view', badge: can('invoices.approve') ? c?.invoices_to_approve : 0, badgeTone: 'blue' },
    { to: '/repair-prices', label: 'Repair prices', icon: <LuScale />, perm: 'costs.view' },
    { to: '/alerts', label: 'Driving alerts', icon: <LuBell />, perm: 'alerts.view', badge: alertCount?.new, badgeTone: alertCount?.high ? 'red' : 'blue' },
    { to: '/performance', label: 'Performance', icon: <LuGauge />, perm: 'alerts.view' },
    { to: '/fuel', label: 'Fuel', icon: <LuFuel />, perm: 'costs.view' },
    { to: '/faults', label: 'Fault codes', icon: <LuCpu />, perm: 'alerts.view', badge: alertCount?.fault_units, badgeTone: 'red' },
    { to: '/documents', label: 'Documents', icon: <LuFileText />, perm: 'documents.view', badge: (c?.docs_expired || 0) + (c?.driver_docs_expiring || 0) || c?.docs_expiring, badgeTone: c?.docs_expired ? 'red' : 'blue' },
    { to: '/reports', label: 'Reports', icon: <LuChartColumn />, any: ['reports.ops', 'reports.maintenance'] },
    { to: '/settings', label: 'Settings', icon: <LuSettings />, any: ['settings.manage', 'users.managePartial', 'pm.configure'] },
  ].filter((n) => (!n.perm || can(n.perm)) && (!n.any || n.any.some(can)));
  if (!isDriverOnly) nav.splice(nav.findIndex((n) => n.to === '/report-defect'), 1);

  const isActive = (to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(to + '/'));
  const mobileMain = isDriverOnly
    ? nav.filter((n) => ['/', '/check', '/report-defect'].includes(n.to))
    : nav.filter((n) => ['/', '/check', '/board', '/defects'].includes(n.to)).slice(0, 4);
  const mobileMore = nav.filter((n) => !mobileMain.includes(n));
  const Badge = ({ n, tone }: { n?: number; tone?: string }) => (n ? <span className={cx('ml-auto rounded-full px-1.5 py-px text-[11px] font-bold leading-4', tone === 'red' ? 'bg-red-500 text-white' : 'bg-blue-400/30 text-blue-100')}>{n > 99 ? '99+' : n}</span> : null);

  return (
    <div className="min-h-screen md:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-[#0f1f3a] text-slate-200 md:flex">
        <div className="px-5 pb-4 pt-5">
          <img src="/logo-light.png" alt="Atlantic Union Inc" className="h-auto w-full max-w-[200px]" />
          <div className="mt-1.5 text-xs font-semibold uppercase tracking-wider text-[#b39a3f]">Fleet App</div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
          {nav.map((n) => (
            <Link key={n.to} to={n.to} className={cx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition', isActive(n.to) ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white')}>
              <span className="text-lg">{n.icon}</span>{n.label}<Badge n={n.badge} tone={n.badgeTone} />
            </Link>
          ))}
        </nav>
        <div className="border-t border-white/10 p-3">
          <Link to="/account" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-white/10"><LuUser className="text-lg" /><div className="min-w-0"><div className="truncate font-medium text-white">{user?.name}</div><div className="truncate text-xs text-slate-400">{user?.roles.join(', ')}</div></div></Link>
          <button onClick={logout} className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-white/10"><LuLogOut className="text-lg" /> Sign out</button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur pt-[max(0.625rem,env(safe-area-inset-top))]">
          <Link to="/" className="flex shrink-0 items-center gap-2 md:hidden"><img src="/logo.png" alt="Atlantic Union Inc" className="h-8 w-auto" /></Link>
          {can('equipment.view') ? <QuickSearch /> : <div className="flex-1" />}
          {!online && <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900"><LuWifiOff /> Offline</span>}
          {queued > 0 && <button onClick={() => flushQueue()} className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-800">Pending sync ({queued})</button>}
          <Link to="/notifications" className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100" aria-label="Notifications">
            <LuBell size={22} />
            {!!notes?.unread && <span className="absolute right-0.5 top-0.5 min-w-[18px] rounded-full bg-red-500 px-1 text-center text-[11px] font-bold leading-[18px] text-white">{notes.unread > 99 ? '99+' : notes.unread}</span>}
          </Link>
          <Link to="/account" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden" aria-label="Account"><LuUser size={22} /></Link>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 pb-28 md:px-8 md:pb-10">{children}</main>
      </div>

      {/* Mobile bottom tabs */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {mobileMain.map((n) => (
          <Link key={n.to} to={n.to} className={cx('relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-semibold', isActive(n.to) ? 'text-blue-700' : 'text-slate-500')}>
            <span className="text-2xl">{n.icon}</span>{n.label.replace('Check In / Out', 'Check In/Out').replace('Report a Problem', 'Report').replace('Status Board', 'Board')}
            {!!n.badge && <span className={cx('absolute right-[22%] top-1 min-w-[16px] rounded-full px-1 text-[10px] font-bold leading-4 text-white', n.badgeTone === 'red' ? 'bg-red-500' : 'bg-blue-600')}>{n.badge}</span>}
          </Link>
        ))}
        {mobileMore.length > 0 && <button onClick={() => setMoreOpen(true)} className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-semibold text-slate-500"><span className="text-2xl"><LuEllipsis /></span>More</button>}
      </nav>
      {moreOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 md:hidden" onClick={() => setMoreOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-white p-3 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between px-2"><span className="font-semibold">Menu</span><button onClick={() => setMoreOpen(false)} className="p-1"><LuX size={22} /></button></div>
            <div className="grid grid-cols-3 gap-2">
              {mobileMore.map((n) => (
                <Link key={n.to} to={n.to} onClick={() => setMoreOpen(false)} className="relative flex flex-col items-center gap-1 rounded-xl bg-slate-50 px-2 py-3 text-center text-xs font-semibold text-slate-700 active:bg-blue-50">
                  <span className="text-2xl text-blue-700">{n.icon}</span>{n.label}
                  {!!n.badge && <span className={cx('absolute right-2 top-2 rounded-full px-1.5 text-[10px] font-bold leading-4 text-white', n.badgeTone === 'red' ? 'bg-red-500' : 'bg-blue-600')}>{n.badge}</span>}
                </Link>
              ))}
              <button onClick={logout} className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 px-2 py-3 text-xs font-semibold text-slate-700"><span className="text-2xl text-slate-500"><LuLogOut /></span>Sign out</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
