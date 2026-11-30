import React from 'react';
import { LuBell, LuClipboardList, LuFileText, LuReceipt, LuSiren, LuTriangleAlert, LuTruck, LuWrench, LuClipboardCheck, LuContainer } from 'react-icons/lu';
import { useAuth } from '../lib/auth';
import { ago, dateTime, label, miles, money } from '../lib/format';
import { useApi } from '../lib/hooks';
import { Link, navigate } from '../lib/router';
import { Badge, Card, Empty, LinkButton, Loadable, PageHeader, Stat, StatusBadge, Table } from '../components/ui';

export function Dashboard() {
  const { isDriverOnly } = useAuth();
  return isDriverOnly ? <DriverHome /> : <OfficeDashboard />;
}

function OfficeDashboard() {
  const { can, user } = useAuth();
  const { data, loading, error, reload } = useApi<any>('/api/dashboard', { poll: 60_000 });
  const hour = new Date().getHours();
  return (
    <>
      <PageHeader title={`Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, ${user?.name.split(' ')[0]}`} subtitle="Everything that needs attention, at a glance."
        actions={<>
          {can('checkin.submit') && <LinkButton to="/check" icon={<LuTruck />}>Check In / Out</LinkButton>}
          {can('pm.inspect') && <LinkButton to="/pm" variant="secondary" icon={<LuClipboardCheck />}>New Inspection</LinkButton>}
          {can('yard.submit') && <LinkButton to="/yard/new" variant="secondary" icon={<LuClipboardList />}>Yard Check</LinkButton>}
        </>} />
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => {
        const c = data.cards;
        return (
          <div className="space-y-5">
            {(c.critical_defects > 0 || c.oos > 0) && (
              <Link to="/defects?severity=critical" className="flex items-center gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 hover:bg-red-100">
                <LuSiren className="shrink-0 text-2xl text-red-600" />
                <div className="text-sm"><b>{c.oos} unit{c.oos === 1 ? '' : 's'} out of service</b> · {c.critical_defects} critical defect{c.critical_defects === 1 ? '' : 's'} open. Tap to review.</div>
              </Link>
            )}
            {!c.yard_done_today && can('yard.submit') && (
              <Link to="/yard/new" className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 hover:bg-amber-100">
                <LuClipboardList className="shrink-0 text-2xl text-amber-600" /><div className="text-sm"><b>Today's yard check is not done yet.</b> Last one: {c.last_yard_check ? ago(c.last_yard_check) : 'never'}.</div>
              </Link>
            )}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Units out" value={c.units_out} sub={`${c.active_units} active units${c.out_too_long ? ` · ${c.out_too_long} out too long` : ''}`} to="/board" icon={<LuTruck />} tone={c.out_too_long ? 'yellow' : 'default'} />
              <Stat label="In shop / OOS" value={<>{c.in_shop}<span className="text-slate-300"> / </span><span className={c.oos ? 'text-red-600' : ''}>{c.oos}</span></>} sub="In shop / out of service" to="/equipment?status=in_shop,oos" icon={<LuWrench />} tone={c.oos ? 'red' : 'default'} />
              {can('pm.view') && <Stat label="PM overdue" value={c.pm_overdue} sub={`${c.pm_due_soon} due soon${c.pm_unknown ? ` · ${c.pm_unknown} need baseline` : ''}`} to="/pm" icon={<LuClipboardCheck />} tone={c.pm_overdue ? 'red' : c.pm_due_soon ? 'yellow' : 'green'} />}
              <Stat label="Open defects" value={c.open_defects} sub={`${c.critical_defects} critical`} to="/defects" icon={<LuTriangleAlert />} tone={c.critical_defects ? 'red' : c.open_defects ? 'yellow' : 'green'} />
              {can('alerts.view') && <Stat label="Unreviewed alerts" value={c.unreviewed_alerts} sub={`${c.high_alerts} high severity`} to="/alerts" icon={<LuBell />} tone={c.high_alerts ? 'red' : c.unreviewed_alerts ? 'yellow' : 'green'} />}
              {can('invoices.view') && <Stat label="Invoices to approve" value={c.invoices_to_approve} sub={c.invoices_to_approve_cents !== undefined ? money(c.invoices_to_approve_cents) : undefined} to="/invoices?status=submitted" icon={<LuReceipt />} tone={c.invoices_to_approve ? 'blue' : 'green'} />}
              {can('workorders.view') && <Stat label="Open work orders" value={c.open_work_orders} to="/work-orders" icon={<LuWrench />} />}
              {can('documents.view') && <Stat label="Docs expiring (30d)" value={c.docs_expiring} sub={`${c.docs_expired} expired · ${c.driver_docs_expiring} driver CDL/medical`} to="/documents" icon={<LuFileText />} tone={c.docs_expired ? 'red' : c.docs_expiring ? 'yellow' : 'green'} />}
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              {data.myWorkOrders.length > 0 && (
                <Card title="My work orders" pad={false}>
                  <Table rows={data.myWorkOrders} onRow={(r: any) => navigate(`/work-orders/${r.id}`)} cols={[
                    { key: 'wo', header: 'WO', render: (r: any) => `#${r.wo_number}`, mobile: 'title' }, { key: 'unit_number', header: 'Unit' },
                    { key: 'description', header: 'Work' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
                </Card>
              )}
              {data.openDefects.length > 0 && (
                <Card title="Open defects" actions={<Link to="/defects" className="text-sm font-semibold text-blue-700">All →</Link>} pad={false}>
                  <Table rows={data.openDefects} onRow={(r: any) => navigate(`/defects/${r.id}`)} cols={[
                    { key: 'unit_number', header: 'Unit', mobile: 'title' }, { key: 'description', header: 'Problem' },
                    { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> }, { key: 'reported_at', header: 'Reported', render: (r: any) => ago(r.reported_at) }]} />
                </Card>
              )}
              {can('checkin.viewAll') && (
                <Card title="Today's check-ins / check-outs" actions={<Link to="/board" className="text-sm font-semibold text-blue-700">Board →</Link>} pad={false}>
                  <Table rows={data.activity} empty="No activity yet today." onRow={(r: any) => navigate(`/equipment/${r.equipment_id}`)} cols={[
                    { key: 'occurred_at', header: 'Time', render: (r: any) => dateTime(r.occurred_at), mobile: 'title' },
                    { key: 'type', header: '', render: (r: any) => <StatusBadge value={r.type} text={r.type === 'out' ? 'Checked out' : 'Checked in'} /> },
                    { key: 'unit_number', header: 'Unit' }, { key: 'driver_name', header: 'Driver' },
                    { key: 'odometer', header: 'Odometer', render: (r: any) => <>{miles(r.odometer)}{r.flagged_reasons?.length > 0 && <Badge tone="yellow" className="ml-1">Flagged</Badge>}</> }]} />
                </Card>
              )}
              {can('alerts.view') && (
                <Card title="Latest Samsara alerts" actions={<Link to="/alerts" className="text-sm font-semibold text-blue-700">All →</Link>} pad={false}>
                  <Table rows={data.alerts} empty="No alerts." onRow={(r: any) => navigate(`/alerts?id=${r.id}`)} cols={[
                    { key: 'event_type', header: 'Alert', mobile: 'title', render: (r: any) => <span className="font-medium">{r.event_type}</span> },
                    { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge value={r.severity} /> },
                    { key: 'unit_number', header: 'Unit' }, { key: 'driver_name', header: 'Driver' },
                    { key: 'occurred_at', header: 'When', render: (r: any) => ago(r.occurred_at) },
                    { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
                </Card>
              )}
            </div>
          </div>
        );
      }}</Loadable>
    </>
  );
}

function DriverHome() {
  const { user } = useAuth();
  const { data, loading, error, reload } = useApi<any>('/api/checkin/mine');
  const { data: docs } = useApi<any[]>('/api/documents');
  const { data: defects } = useApi<any[]>('/api/defects?status=active');
  return (
    <>
      <PageHeader title={`Hi, ${user?.name.split(' ')[0]}`} />
      <Loadable loading={loading} error={error} onRetry={reload}>{() => (
        <div className="space-y-4">
          {data.trip ? (
            <div className="rounded-2xl bg-blue-600 p-5 text-white shadow">
              <div className="text-sm text-blue-100">You have checked out</div>
              <div className="text-3xl font-bold">Unit {data.trip.unit_number}{data.trip.trailer_number && <span className="text-xl font-semibold text-blue-100"> + {data.trip.trailer_number}</span>}</div>
              <div className="mt-1 text-sm text-blue-100">Since {dateTime(data.trip.out_at)} ({ago(data.trip.out_at)})</div>
              <LinkButton to={`/check?unit=${data.trip.equipment_id}`} variant="secondary" size="lg" className="mt-4 w-full" icon={<LuTruck />}>Check In Unit {data.trip.unit_number}</LinkButton>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-sm text-slate-500">No unit checked out</div>
              <LinkButton to="/check" size="lg" className="mt-3 w-full" icon={<LuTruck />}>Check Out a Unit</LinkButton>
            </div>
          )}
          <LinkButton to="/report-defect" variant="danger" size="lg" className="w-full" icon={<LuSiren />}>Report a Problem</LinkButton>
          {docs?.some((d) => d.expiry_status !== 'valid' && d.expiry_status !== 'no_expiry') && (
            <Card title="Your documents">
              <ul className="space-y-2 text-sm">{docs.filter((d) => d.expiry_status !== 'no_expiry').map((d) => <li key={d.id} className="flex justify-between"><span>{d.doc_type}</span><span>expires {d.expires_at} <StatusBadge value={d.expiry_status} /></span></li>)}</ul>
            </Card>
          )}
          {!!defects?.length && (
            <Card title="Problems you reported (still open)" pad={false}>
              <Table rows={defects} onRow={(r: any) => navigate(`/defects/${r.id}`)} cols={[{ key: 'unit_number', header: 'Unit', mobile: 'title' }, { key: 'description', header: 'Problem' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge value={r.status} /> }]} />
            </Card>
          )}
          <Card title="Recent activity" pad={false}>
            {data.recent.length ? (
              <ul className="divide-y divide-slate-100">{data.recent.map((r: any) => <li key={r.id} className="flex items-center justify-between px-4 py-3 text-sm"><span><StatusBadge value={r.type} text={r.type === 'out' ? 'Out' : 'In'} /> <b className="ml-1">Unit {r.unit_number}</b></span><span className="text-slate-500">{dateTime(r.occurred_at)}</span></li>)}</ul>
            ) : <Empty>No activity yet.</Empty>}
          </Card>
        </div>
      )}</Loadable>
    </>
  );
}

export function Notifications() {
  const { data, loading, error, reload } = useApi<any>('/api/notifications');
  const markAll = async () => { const { post } = await import('../lib/api'); await post('/api/notifications/read', {}); reload(); };
  return (
    <>
      <PageHeader title="Notifications" actions={data?.unread ? <button onClick={markAll} className="text-sm font-semibold text-blue-700">Mark all read</button> : null} />
      <Card pad={false}>
        <Loadable loading={loading} error={error} onRetry={reload}>{() => data.items.length ? (
          <ul className="divide-y divide-slate-100">
            {data.items.map((n: any) => (
              <li key={n.id}>
                <Link to={n.link || '/'} onClick={async () => { if (!n.read_at) { const { post } = await import('../lib/api'); post('/api/notifications/read', { ids: [n.id] }); } }}
                  className={`block px-4 py-3 hover:bg-slate-50 ${n.read_at ? '' : 'bg-blue-50/60'}`}>
                  <div className="flex items-start justify-between gap-3"><div className={`text-sm ${n.read_at ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</div><div className="shrink-0 text-xs text-slate-500">{ago(n.created_at)}</div></div>
                  {n.body && <div className="mt-0.5 text-sm text-slate-600">{n.body}</div>}
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty>You're all caught up.</Empty>}</Loadable>
      </Card>
    </>
  );
}
export { label };
