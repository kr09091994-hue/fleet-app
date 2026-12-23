import React, { useEffect } from 'react';
import { useAuth } from './lib/auth';
import { flushQueue } from './lib/offline';
import { match, useLocation } from './lib/router';
import { Layout } from './components/Layout';
import { Empty, LinkButton, Spinner } from './components/ui';
import { FirstPassword, Join, Login } from './pages/Login';
import { ShopPage } from './pages/Shop';
import { AlertsByUnit } from './pages/AlertsByUnit';
import { PerformancePage } from './pages/Performance';
import { FuelPage } from './pages/Fuel';
import { RepairPricesPage } from './pages/RepairPrices';
import { Dashboard, Notifications } from './pages/Dashboard';
import { CheckInOut, ReportDefect } from './pages/CheckIn';
import { Board, DriverDetail, Drivers, EquipmentDetail, EquipmentList } from './pages/Equipment';
import { DefectDetail, DefectsList, WorkOrderDetail, WorkOrderNew, WorkOrdersList } from './pages/Repairs';
import { InspectionForm, PmBoard, YardCheckNew, YardDetail, YardHistory } from './pages/Inspections';
import { Documents, InvoiceDetail, InvoiceForm, InvoicesList, Reports } from './pages/Office';
import { Account, Settings } from './pages/Settings';
import { MedicalCardsPage } from './pages/MedicalCards';
import { YardMapPage } from './pages/YardMap';

/** One Yard page: the map for the office, the yard-check list for people who only do yard checks. */
function YardHome() {
  const { can } = useAuth();
  return can('board.view') ? <YardMapPage /> : <YardHistory />;
}

type R = [string, (p: Record<string, string>) => React.ReactNode, string?];
const ROUTES: R[] = [
  ['/', () => <Dashboard />],
  ['/check', () => <CheckInOut />, 'checkin.submit'],
  ['/report-defect', () => <ReportDefect />, 'defects.report'],
  ['/board', () => <Board />, 'board.view'],
  ['/equipment', () => <EquipmentList />, 'equipment.view'],
  ['/equipment/:id', (p) => <EquipmentDetail key={p.id} id={p.id} />, 'equipment.view'],
  ['/drivers', () => <Drivers />, 'drivers.view'],
  ['/drivers/:id', (p) => <DriverDetail key={p.id} id={p.id} />],
  ['/medical-cards', () => <MedicalCardsPage />, 'drivers.view'],
  ['/yard', () => <YardHome />],
  ['/defects', () => <DefectsList />, 'defects.viewAll'],
  ['/defects/:id', (p) => <DefectDetail key={p.id} id={p.id} />],
  ['/shop', () => <ShopPage />, 'board.view'],
  ['/work-orders', () => <WorkOrdersList />, 'workorders.view'],
  ['/work-orders/new', () => <WorkOrderNew />, 'workorders.edit'],
  ['/work-orders/:id', (p) => <WorkOrderDetail key={p.id} id={p.id} />, 'workorders.view'],
  ['/pm', () => <PmBoard />, 'pm.view'],
  ['/inspections/:id', (p) => <InspectionForm key={p.id} id={p.id} />, 'pm.view'],
  ['/yard/checks', () => <YardHistory />, 'yard.view'],
  ['/yard/new', () => <YardCheckNew />, 'yard.submit'],
  ['/yard/:id', (p) => <YardDetail key={p.id} id={p.id} />, 'yard.view'],
  ['/invoices', () => <InvoicesList />, 'invoices.view'],
  ['/invoices/new', () => <InvoiceForm />, 'invoices.enter'],
  ['/invoices/:id/edit', (p) => <InvoiceForm key={p.id} id={p.id} />, 'invoices.enter'],
  ['/invoices/:id', (p) => <InvoiceDetail key={p.id} id={p.id} />, 'invoices.view'],
  ['/alerts', () => <AlertsByUnit kind="driving" />, 'alerts.view'],
  ['/faults', () => <AlertsByUnit kind="fault" />, 'alerts.view'],
  ['/performance', () => <PerformancePage />, 'alerts.view'],
  ['/fuel', () => <FuelPage />, 'costs.view'],
  ['/repair-prices', () => <RepairPricesPage />, 'costs.view'],
  ['/documents', () => <Documents />, 'documents.view'],
  ['/reports', () => <Reports />],
  ['/settings', () => <Settings />],
  ['/account', () => <Account />],
  ['/notifications', () => <Notifications />],
];

export function App() {
  const { user, loading, can } = useAuth();
  const { path } = useLocation();
  useEffect(() => { if (user) flushQueue(); }, [user]);
  if (path === '/join') return <Join />;
  if (loading) return <Spinner className="min-h-screen items-center" />;
  if (!user) return <Login />;
  if (user.mustChangePassword) return <FirstPassword />;
  let page: React.ReactNode = <Empty>Page not found. <LinkButton to="/" variant="secondary">Go home</LinkButton></Empty>;
  for (const [pattern, render, perm] of ROUTES) {
    const params = match(pattern, path);
    if (params) {
      page = perm && !can(perm) ? <Empty>You don't have access to this page. <LinkButton to="/" variant="secondary">Go home</LinkButton></Empty> : render(params);
      break;
    }
  }
  return <Layout>{page}</Layout>;
}
