import React, { useEffect, useState } from 'react';
import { LuDownload, LuPlus, LuRefreshCw, LuTrash2, LuUpload } from 'react-icons/lu';
import { patch, post, put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, dateTime, label, money } from '../lib/format';
import { useApi } from '../lib/hooks';
import { useSearchParam } from '../lib/router';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, KV, Loadable, Modal, PageHeader, Segmented, Select, Spinner, StatusBadge, Table, Tabs, Textarea, useToast } from '../components/ui';
import { VendorModal } from './Office';

const ROLES = ['owner', 'driver', 'yard', 'fleet_assistant', 'dispatcher', 'mechanic', 'manager', 'admin'];
const ROLE_HELP: Record<string, string> = { owner: 'Business owner: sees and can do everything — all companies, reports, costs, users, settings', driver: 'Check in/out, report problems', yard: 'Yard checks, check-in/out for drivers', fleet_assistant: 'All fleet work: trucks, trailers, drivers, oil changes & PM, shop tracking, defects, work orders, invoices, documents', dispatcher: 'Board, alerts, check-ins', mechanic: 'Defects, work orders, PM, invoices', manager: 'Everything + approvals, reports', admin: 'Users, settings, integrations' };

export function Settings() {
  const { can } = useAuth();
  const tabs = [
    can('users.managePartial') && { value: 'users', label: 'Users' },
    can('vendors.edit') && { value: 'vendors', label: 'Vendors' },
    can('pm.configure') && { value: 'pm', label: 'PM schedules' },
    can('pm.configure') && { value: 'checklists', label: 'Checklists' },
    can('settings.manage') && { value: 'rules', label: 'Rules & alerts' },
    can('settings.manage') && { value: 'terminals', label: 'Terminals' },
    can('settings.manage') && { value: 'telegram', label: 'Telegram' },
    can('alerts.view') && { value: 'integrations', label: 'Samsara' },
    can('integrations.manage') && { value: 'models3d', label: '3D models' },
    can('import.run') && { value: 'import', label: 'Import data' },
    can('audit.view') && { value: 'audit', label: 'Audit log' },
  ].filter(Boolean) as { value: string; label: string }[];
  const [tab, setTab] = useSearchParam('tab', tabs[0]?.value || 'users');
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'users' && <Users />}
      {tab === 'vendors' && <Vendors />}
      {tab === 'pm' && <PmSchedules />}
      {tab === 'checklists' && <Checklists />}
      {tab === 'rules' && <Rules />}
      {tab === 'terminals' && <Terminals />}
      {tab === 'telegram' && <Telegram />}
      {tab === 'integrations' && <Integrations />}
      {tab === 'models3d' && <Models3D />}
      {tab === 'import' && <Import />}
      {tab === 'audit' && <AuditLog />}
    </>
  );
}

function Users() {
  const { data, loading, error, reload } = useApi<any[]>('/api/users');
  const [edit, setEdit] = useState<any>(null);
  const [temp, setTemp] = useState<{ name: string; email: string; password?: string; link?: string; sent?: boolean; error?: string | null } | null>(null);
  const toast = useToast();
  return (
    <Card title="Users & roles" actions={<Button size="sm" icon={<LuPlus />} onClick={() => setEdit({ roles: ['fleet_assistant'], status: 'active' })}>Add user</Button>} pad={false}>
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => (
        <Table rows={data!} onRow={setEdit} cols={[
          { key: 'name', header: 'Name', mobile: 'title', render: (r: any) => <span className="font-semibold">{r.name}</span> }, { key: 'login', header: 'Login', render: (r: any) => r.email || r.phone || '—' },
          { key: 'roles', header: 'Roles', render: (r: any) => <div className="flex flex-wrap gap-1">{r.roles.map((x: string) => <Badge key={x} tone={x === 'owner' ? 'green' : x === 'admin' ? 'purple' : x === 'manager' ? 'blue' : 'gray'}>{label(x)}</Badge>)}</div> },
          { key: 'status', header: 'Status', render: (r: any) => <>{<StatusBadge value={r.status} />}{r.locked_until && new Date(r.locked_until) > new Date() && <Badge tone="red" className="ml-1">Locked</Badge>}</> },
          { key: 'last_login_at', header: 'Last login', render: (r: any) => (r.last_login_at ? ago(r.last_login_at) : r.invite_pending_since ? <Badge tone="blue">Invited {ago(r.invite_pending_since)}</Badge> : r.must_change_password ? <Badge tone="yellow">Waiting for first sign-in</Badge> : r.email && !r.has_password ? <Badge tone="yellow">Invitation expired</Badge> : 'Never') }]} />
      )}</Loadable>
      <UserModal user={edit} onClose={() => setEdit(null)} onTemp={setTemp} onSaved={() => { setEdit(null); reload(); toast('User saved'); }} />
      <TempPasswordModal temp={temp} onClose={() => setTemp(null)} />
    </Card>
  );
}

/** Opens the user's own email app with the invitation already written (sent from their own address). */
function mailtoInvite(email: string, name: string, link: string) {
  const subject = 'Your invitation to the Atlantic Union Fleet App';
  const body = `Hi ${name.split(' ')[0]},\n\nYou've been added to the Atlantic Union Fleet App.\n\nOpen this link to choose your password and sign in:\n${link}\n\nYour sign-in email is ${email}. The link works once and expires in 7 days.\n\nThank you`;
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function TempPasswordModal({ temp, onClose }: { temp: { name: string; email: string; password?: string; link?: string; sent?: boolean; error?: string | null } | null; onClose: () => void }) {
  const toast = useToast();
  if (!temp) return null;
  if (temp.link) {
    const msg = `You're invited to the Atlantic Union Fleet App. Open this link to set your password and sign in (works once, 7 days):\n${temp.link}`;
    return (
      <Modal open onClose={onClose} title={temp.sent ? `Invitation sent to ${temp.name}` : `Invitation link for ${temp.name}`} footer={<>
        <Button variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(msg); toast('Copied'); } catch { /* blocked */ } }}>Copy invitation</Button>
        {!temp.sent && <Button onClick={() => { window.location.href = mailtoInvite(temp.email, temp.name, temp.link!); }}>Send from my email</Button>}
        <Button variant={temp.sent ? 'primary' : 'secondary'} onClick={onClose}>Done</Button></>}>
        <div className="space-y-3 text-sm">
          {temp.sent
            ? <p>✅ An email was sent to <b>{temp.email}</b> with a link to set their password. If it doesn't arrive (check spam), copy the invitation below and send it by text or Telegram.</p>
            : <p>{temp.error ? <>The automatic email could not be sent ({temp.error}). </> : null}Click <b>Send from my email</b>: your email app (Gmail, Outlook, Mail) opens with the invitation already written to <b>{temp.email}</b>. Just press Send. Or copy it and send by text or Telegram.</p>}
          <div className="break-all rounded-lg bg-slate-50 p-3 font-mono text-xs">{temp.link}</div>
          <p className="text-slate-600">The link works once and expires in 7 days. They choose their own password; nobody else sees it. To send a new link later, open the user and click <b>Resend invitation</b>.</p>
        </div>
      </Modal>
    );
  }
  const mine = (temp as any).mine;
  const text = mine ? `Atlantic Union Fleet App: ${location.origin}\nEmail: ${temp.email}\nPassword: ${temp.password}`
    : `Fleet App: ${location.origin}\nEmail: ${temp.email}\nTemporary password: ${temp.password}\nYou will choose your own password when you sign in.`;
  return (
    <Modal open onClose={onClose} title={mine ? `${temp.name} can sign in now` : `Temporary password for ${temp.name}`} footer={<>
      <Button variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { /* clipboard blocked */ } }}>Copy sign-in message</Button>
      <Button onClick={onClose}>Done</Button></>}>
      <div className="space-y-3 text-sm">
        <p>Send these to {temp.name} (text, Telegram or email).{mine ? ' They open the link and sign in with this email and password.' : <b> This password is shown only once.</b>}</p>
        <div className="select-all rounded-lg bg-slate-50 p-3 font-mono text-sm leading-6">
          <div>Link: {location.origin}</div><div>Email: {temp.email}</div><div>Password: <b className="text-base">{temp.password}</b></div>
        </div>
        <p className="text-slate-600">{mine ? <>They can change it later under My account. If they forget it, open their user here and type a new password.</> : <>When they sign in, the app asks them to choose their own password. If they forget it, open their user here and click <b>Reset password</b>.</>}</p>
      </div>
    </Modal>
  );
}

type Access = { full_access: boolean; sections: { key: string; label: string; help: string; has_view: boolean; has_edit: boolean; role_level: 'none' | 'view' | 'edit'; level: 'none' | 'view' | 'edit' | null }[] };
const LEVEL_TEXT: Record<string, string> = { none: 'No access', view: 'View only', edit: 'Can edit' };

/** Per-person access by section. Only the controller sees this. Changes are kept here and saved with the user. */
function AccessPanel({ data, value, onChange }: { data: Access; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  if (data.full_access) return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">✅ <b>Full access.</b> Fleet assistants and owners always see and edit every fleet section. Nothing to set here.</div>
  );
  const cur = (k: string) => value[k] ?? data.sections.find((s) => s.key === k)!.level ?? 'default';
  const setAll = (lv: string) => onChange(Object.fromEntries(data.sections.map((s) => [s.key, lv === 'view' && !s.has_view ? 'none' : lv === 'edit' && !s.has_edit ? (s.has_view ? 'view' : 'none') : lv])));
  return (
    <div className="rounded-xl border border-slate-200">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
        <span className="mr-auto text-sm font-semibold text-slate-700">Quick set:</span>
        <Button size="sm" variant="secondary" onClick={() => setAll('default')}>↩️ As their role</Button>
        <Button size="sm" variant="secondary" onClick={() => setAll('view')}>👁 Everything view only</Button>
        <Button size="sm" variant="secondary" onClick={() => setAll('none')}>🚫 Nothing</Button>
      </div>
      <ul className="divide-y divide-slate-100">
        {data.sections.map((s) => {
          const v = cur(s.key);
          const eff = v === 'default' ? s.role_level : v;
          return (
            <li key={s.key} className="grid gap-2 px-3 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><b className="text-[15px] text-slate-900">{s.label}</b>
                  <Badge tone={eff === 'edit' ? 'green' : eff === 'view' ? 'blue' : 'gray'}>{LEVEL_TEXT[eff]}</Badge></div>
                <div className="text-xs text-slate-500">{s.help}</div>
              </div>
              <Segmented value={v} onChange={(x: any) => onChange({ ...value, [s.key]: x })} options={[
                { value: 'default', label: `Role (${LEVEL_TEXT[s.role_level].toLowerCase()})` },
                { value: 'none', label: '🚫 None', tone: 'red' },
                ...(s.has_view ? [{ value: 'view', label: '👁 View' }] : []),
                ...(s.has_edit ? [{ value: 'edit', label: '✏️ Edit', tone: 'green' }] : []),
              ] as any} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const newPassword = () => {
  const w = ['Truck', 'Diesel', 'Road', 'Fleet', 'Mile', 'Cargo', 'Route', 'Wheel', 'Union', 'Atlas'];
  const r = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  return `${w[r(w.length)]}-${1000 + r(9000)}-${w[r(w.length)]}`;
};

function UserModal({ user, onClose, onSaved, onTemp }: { user: any; onClose: () => void; onSaved: () => void; onTemp: (t: { name: string; email: string; password?: string; link?: string; sent?: boolean; error?: string | null }) => void }) {
  const { can, user: me } = useAuth();
  const [f, setF] = useState<any>({});
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const { data: appSettings } = useApi<any>('/api/settings');
  const showAccess = !!me?.controller && !!user?.id && user.id !== me.id;
  const { data: access } = useApi<Access>(showAccess ? `/api/users/${user.id}/access` : null);
  const [acc, setAcc] = useState<Record<string, string>>({});
  useEffect(() => { setAcc({}); }, [user?.id]);
  const driverLogin = !!appSettings?.driver_login_enabled;
  useEffect(() => { if (user) { setF({ ...user, password: '', pin: '' }); setErr(null); } }, [user]);
  if (!user) return null;
  const isNew = !user.id;
  const office = f.roles?.some((r: string) => r !== 'driver');
  const toggle = (r: string) => setF({ ...f, roles: f.roles.includes(r) ? f.roles.filter((x: string) => x !== r) : [...f.roles, r] });
  return (
    <Modal open onClose={onClose} title={isNew ? 'Add user' : `Edit ${user.name}`} footer={<>
      {!isNew && user.locked_until && <Button variant="ghost" className="mr-auto" onClick={async () => { await post(`/api/users/${user.id}/unlock`); onSaved(); }}>Unlock account</Button>}
      {!isNew && user.email && !user.has_password && <Button variant="ghost" className="mr-auto" onClick={async () => {
        setErr(null);
        try { const r: any = await post(`/api/users/${user.id}/invite`); onSaved(); onTemp({ name: user.name, email: r.email, link: r.link, sent: r.sent, error: r.error }); } catch (e) { setErr(e); }
      }}>Resend invitation</Button>}
      {!isNew && user.email && user.has_password && <Button variant="ghost" className={user.locked_until ? '' : 'mr-auto'} onClick={async () => {
        setErr(null);
        try { const r: any = await post(`/api/users/${user.id}/reset-password`); onSaved(); onTemp({ name: user.name, email: user.email, password: r.temp_password }); } catch (e) { setErr(e); }
      }}>Reset password</Button>}
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button loading={busy} onClick={async () => {
        setBusy(true); setErr(null);
        const body: any = { name: f.name, email: f.email || null, phone: f.phone || null, roles: f.roles, status: f.status };
        if (f.password) body.password = f.password;
        if (isNew && office && (f.access || 'password') === 'password') {
          if (!f.email) { setBusy(false); setErr(new Error('Enter their email. It is their sign-in.')); return; }
          if (!f.password || f.password.length < 10) { setBusy(false); setErr(new Error('Enter a password of at least 10 characters.')); return; }
        }
        if (isNew && f.email && !f.password) body.access = 'invite';
        if (f.pin) body.pin = f.pin;
        try {
          const r: any = isNew ? await post('/api/users', body) : await patch(`/api/users/${user.id}`, body);
          if (showAccess && Object.keys(acc).length) await put(`/api/users/${user.id}/access`, acc);
          onSaved();
          if ((isNew || f.password) && f.password && f.email) onTemp({ name: r.name, email: r.email, password: f.password, mine: true } as any);
          else if (r?.temp_password) onTemp({ name: r.name, email: r.email, password: r.temp_password });
          else if (r?.invite) onTemp({ name: r.name, email: r.invite.email, link: r.invite.link, sent: r.invite.sent, error: r.invite.error });
        } catch (e) { setErr(e); } finally { setBusy(false); }
      }}>Save</Button></>}>
      <div className="space-y-3">
        {!isNew && user.status === 'inactive' && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-300 bg-slate-100 p-3">
            <span className="text-2xl">💤</span>
            <div className="min-w-0 flex-1 text-sm"><b>{user.name} is deactivated.</b> Only you can see this person. Activate to give access back; all their information is kept.</div>
            <Button variant="success" loading={busy} onClick={async () => { setBusy(true); setErr(null); try { await patch(`/api/users/${user.id}`, { status: 'active' }); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>✅ Activate</Button>
          </div>
        )}
        <Field label="Full name" required error={err?.fields?.name}><Input value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Roles" required>
          <div className="grid grid-cols-2 gap-2">{ROLES.filter((r) => (can('users.manage') || !['admin', 'manager', 'owner'].includes(r)) && (r !== 'driver' || driverLogin || f.roles?.includes('driver'))).map((r) => (
            <label key={r} className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" checked={f.roles?.includes(r)} onChange={() => toggle(r)} /><span><b>{label(r)}</b><br /><span className="text-xs text-slate-500">{ROLE_HELP[r]}</span></span></label>
          ))}</div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Email (office login)" error={err?.fields?.email}><Input type="email" value={f.email || ''} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Mobile phone"><Input type="tel" value={f.phone || ''} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          {(office || f.email) && isNew && (
            <Field label="How do they get access?" className="sm:col-span-2">
              <Segmented value={f.access || 'password'} onChange={(v) => setF({ ...f, access: v })} options={[{ value: 'password', label: 'I set the password' }, { value: 'invite', label: 'Invitation link' }] as any} />
            </Field>
          )}
          {(office || f.email) && (!isNew || (f.access || 'password') === 'password') && (
            <Field label={isNew ? 'Password' : '🔑 Change password'} required={isNew} className={isNew ? '' : 'sm:col-span-2'} hint={isNew ? 'At least 10 characters. Send them the app link, their email and this password; they can sign in right away.' : 'Type a new password (10+ characters) or tap Generate, then Save. Their old password stops working and they are signed out. Leave blank to keep it.'}>
              <div className="flex gap-2"><Input type="text" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder={isNew ? '' : 'New password'} />
                <Button type="button" variant="secondary" onClick={() => setF({ ...f, password: newPassword() })}>🎲 Generate</Button></div>
            </Field>
          )}
          {(f.roles?.includes('driver') || f.phone) && <Field label={isNew ? '6-digit PIN' : 'New PIN'} hint="Driver signs in with phone + PIN"><Input inputMode="numeric" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></Field>}
        </div>
        {!isNew && <Field label="Status" hint={f.status === 'inactive' && user.status !== 'inactive' ? 'After saving, this person can no longer sign in and disappears for everyone except you. Their information is kept.' : undefined}><Segmented value={f.status} onChange={(v) => setF({ ...f, status: v })} options={[{ value: 'active', label: '✅ Active', tone: 'green' }, { value: 'inactive', label: '💤 Deactivated' }] as any} /></Field>}
        {showAccess && (
          <Field label="🔐 What they can see and do">
            {access ? <AccessPanel data={access} value={acc} onChange={setAcc} /> : <Spinner />}
            {access && !access.full_access && <p className="mt-1 text-xs text-slate-500"><b>Role</b> = what their role gives. <b>View</b> = they can open and read it but not change anything. Saved with the Save button.</p>}
          </Field>
        )}
        {isNew && me?.controller && <p className="text-xs text-slate-500">🔐 After saving, open this person again to set exactly what they can see and edit.</p>}
        {isNew && f.roles?.includes('driver') && <p className="text-xs text-slate-500">A driver profile is created automatically (or linked to an existing driver with the same phone number).</p>}
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function Vendors() {
  const { data, loading, error, reload } = useApi<any[]>('/api/vendors');
  const [edit, setEdit] = useState<any>(null);
  return (
    <Card title="Vendors / outside shops" actions={<Button size="sm" icon={<LuPlus />} onClick={() => setEdit({})}>Add vendor</Button>} pad={false}>
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => <Table rows={data!} onRow={setEdit} cols={[{ key: 'name', header: 'Vendor', mobile: 'title' }, { key: 'phone', header: 'Phone' }, { key: 'email', header: 'Email' }, { key: 'spend', header: 'Total spend', render: (r: any) => money(r.spend_cents) }]} />}</Loadable>
      <VendorModal open={!!edit} initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />
    </Card>
  );
}

function PmSchedules() {
  const { data, loading, error, reload } = useApi<any[]>('/api/pm/schedules');
  const { data: templates } = useApi<any[]>('/api/checklists');
  const [edit, setEdit] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const toast = useToast();
  return (
    <>
      <Card title="PM schedules" actions={<Button size="sm" icon={<LuPlus />} onClick={() => setEdit({ equipment_type: 'tractor', active: true })}>Add schedule</Button>} pad={false}>
        <p className="border-b border-slate-100 px-4 py-2.5 text-sm text-slate-600">A PM is due when <b>any</b> interval is reached (miles, days or engine hours). "Due soon" warnings start before that.</p>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => <Table rows={data!} onRow={setEdit} cols={[
          { key: 'name', header: 'PM', mobile: 'title', render: (r: any) => <span className="font-semibold">{r.name}</span> }, { key: 'equipment_type', header: 'Applies to', render: (r: any) => label(r.equipment_type) },
          { key: 'int', header: 'Every', render: (r: any) => [r.interval_miles && `${r.interval_miles.toLocaleString()} mi`, r.interval_days && `${r.interval_days} days`, r.interval_engine_hours && `${r.interval_engine_hours} engine h`].filter(Boolean).join(' or ') },
          { key: 'soon', header: 'Warn before', render: (r: any) => [r.interval_miles && `${r.due_soon_miles} mi`, r.interval_days && `${r.due_soon_days} days`, r.interval_engine_hours && `${r.due_soon_hours} h`].filter(Boolean).join(' / ') },
          { key: 'template_name', header: 'Checklist' }, { key: 'active', header: 'Active', render: (r: any) => (r.active ? <Badge tone="green">Yes</Badge> : <Badge>No</Badge>) }]} />}</Loadable>
      </Card>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Edit PM schedule' : 'Add PM schedule'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={async () => {
          setErr(null);
          const body = { name: edit.name, equipment_type: edit.equipment_type, interval_miles: edit.interval_miles || null, interval_days: edit.interval_days || null, interval_engine_hours: edit.interval_engine_hours || null,
            due_soon_miles: edit.due_soon_miles || null, due_soon_days: edit.due_soon_days || null, due_soon_hours: edit.due_soon_hours || null, checklist_template_id: edit.checklist_template_id || null, active: edit.active !== false };
          try { edit.id ? await patch(`/api/pm/schedules/${edit.id}`, body) : await post('/api/pm/schedules', body); setEdit(null); reload(); toast('Schedule saved'); } catch (e) { setErr(e); }
        }}>Save</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required className="sm:col-span-2"><Input value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. PM-A Service" /></Field>
            <Field label="Applies to"><Select value={edit.equipment_type} onChange={(e) => setEdit({ ...edit, equipment_type: e.target.value })}>{['tractor', 'straight_truck', 'trailer', 'reefer', 'other'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</Select></Field>
            <Field label="Checklist"><Select value={edit.checklist_template_id || ''} onChange={(e) => setEdit({ ...edit, checklist_template_id: e.target.value })}><option value="">—</option>{(templates || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
            <Field label="Every … miles"><Input inputMode="numeric" value={edit.interval_miles ?? ''} onChange={(e) => setEdit({ ...edit, interval_miles: e.target.value })} /></Field>
            <Field label="Warn … miles before"><Input inputMode="numeric" value={edit.due_soon_miles ?? ''} onChange={(e) => setEdit({ ...edit, due_soon_miles: e.target.value })} placeholder="1500" /></Field>
            <Field label="Every … days"><Input inputMode="numeric" value={edit.interval_days ?? ''} onChange={(e) => setEdit({ ...edit, interval_days: e.target.value })} /></Field>
            <Field label="Warn … days before"><Input inputMode="numeric" value={edit.due_soon_days ?? ''} onChange={(e) => setEdit({ ...edit, due_soon_days: e.target.value })} placeholder="14" /></Field>
            <Field label="Every … engine hours"><Input inputMode="numeric" value={edit.interval_engine_hours ?? ''} onChange={(e) => setEdit({ ...edit, interval_engine_hours: e.target.value })} /></Field>
            <Field label="Warn … hours before"><Input inputMode="numeric" value={edit.due_soon_hours ?? ''} onChange={(e) => setEdit({ ...edit, due_soon_hours: e.target.value })} placeholder="50" /></Field>
            <div className="sm:col-span-2"><Checkbox label="Active" checked={edit.active !== false} onChange={(v) => setEdit({ ...edit, active: v })} /></div>
          </div>
          <div className="mt-3"><ErrorBox error={err} /></div>
        </Modal>
      )}
    </>
  );
}

function Checklists() {
  const { data, loading, error, reload } = useApi<any[]>('/api/checklists');
  const [edit, setEdit] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const toast = useToast();
  const toText = (items: any[]) => items.map((i) => `${i.section} | ${i.label}${i.is_dot_item ? ' | DOT' : ''}`).join('\n');
  const parse = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const p = l.split('|').map((x) => x.trim()); return p.length === 1 ? { section: 'General', label: p[0], is_dot_item: false } : { section: p[0] || 'General', label: p[1], is_dot_item: /dot/i.test(p[2] || '') }; });
  return (
    <>
      <Card title="Inspection checklists" actions={<Button size="sm" icon={<LuPlus />} onClick={() => setEdit({ name: '', kind: 'pm', text: '' })}>Add checklist</Button>} pad={false}>
        <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => <Table rows={data!} onRow={(r: any) => setEdit({ ...r, text: toText(r.items) })} cols={[
          { key: 'name', header: 'Checklist', mobile: 'title', render: (r: any) => <span className="font-semibold">{r.name}</span> }, { key: 'equipment_type', header: 'For', render: (r: any) => (r.equipment_type ? label(r.equipment_type) : 'All') },
          { key: 'items', header: 'Items', render: (r: any) => r.items.length }, { key: 'version', header: 'Version', render: (r: any) => `v${r.version}` }]} />}</Loadable>
      </Card>
      {edit && (
        <Modal open wide onClose={() => setEdit(null)} title={edit.id ? `Edit "${edit.name}"` : 'Add checklist'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={async () => {
          setErr(null);
          try {
            const items = parse(edit.text);
            if (edit.id) await put(`/api/checklists/${edit.id}/items`, { items }); else await post('/api/checklists', { name: edit.name, kind: edit.kind, equipment_type: edit.equipment_type || null, items });
            setEdit(null); reload(); toast('Checklist saved');
          } catch (e) { setErr(e); }
        }}>Save</Button></>}>
          <div className="space-y-3">
            {!edit.id && <div className="grid gap-3 sm:grid-cols-2"><Field label="Name" required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="For equipment type"><Select value={edit.equipment_type || ''} onChange={(e) => setEdit({ ...edit, equipment_type: e.target.value })}><option value="">All</option>{['tractor', 'straight_truck', 'trailer', 'reefer'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</Select></Field></div>}
            <Field label="Items — one per line: Section | Item | DOT (optional)" hint="Editing creates a new version. Past inspections keep the items they were done with.">
              <Textarea rows={14} className="font-mono text-xs" value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} placeholder={'Brakes | Check brake adjustment | DOT\nTires | Tread depth & pressures'} />
            </Field>
            <ErrorBox error={err} />
          </div>
        </Modal>
      )}
    </>
  );
}

function Rules() {
  const { data, loading, error, reload } = useApi<any>('/api/settings');
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const toast = useToast();
  useEffect(() => { if (data) setF({ ...data, pretrip_text: data.pretrip_items.join('\n'), auto_dollars: data.invoice_auto_approve_under_cents / 100 }); }, [data]);
  if (loading || !f) return <Loadable loading error={error} onRetry={reload}>{() => null}</Loadable>;
  const n = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(null);
    try {
      await patch('/api/settings', {
        driver_login_enabled: !!f.driver_login_enabled, odometer_jump_miles: Number(f.odometer_jump_miles), out_too_long_hours: Number(f.out_too_long_hours), block_checkout_expired_driver_docs: !!f.block_checkout_expired_driver_docs,
        invoice_auto_approve_under_cents: Math.round(Number(f.auto_dollars || 0) * 100), yard_check_required_daily: !!f.yard_check_required_daily, yard_check_due_hour: Number(f.yard_check_due_hour),
        daily_digest_hour: Number(f.daily_digest_hour), samsara_add_new_units: !!f.samsara_add_new_units, pretrip_items: f.pretrip_text.split('\n').map((x: string) => x.trim()).filter(Boolean), samsara_import_types: f.samsara_import_types,
      });
      reload(); toast('Settings saved');
    } catch (e) { setErr(e); }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Check-in / check-out">
        <div className="space-y-3">
          <Field label="Flag odometer jumps larger than (miles)"><Input inputMode="numeric" value={f.odometer_jump_miles} onChange={n('odometer_jump_miles')} /></Field>
          <Field label="Flag units checked out longer than (hours)"><Input inputMode="numeric" value={f.out_too_long_hours} onChange={n('out_too_long_hours')} /></Field>
          <Checkbox label="Drivers sign in to the app themselves (phone + PIN). Off = office/yard staff record check-ins for drivers." checked={!!f.driver_login_enabled} onChange={(v) => setF({ ...f, driver_login_enabled: v })} />
          <Checkbox label="Block check-out when the driver's CDL or medical card is expired" checked={!!f.block_checkout_expired_driver_docs} onChange={(v) => setF({ ...f, block_checkout_expired_driver_docs: v })} />
          <Field label="Pre-trip / post-trip checklist items (one per line)"><Textarea rows={8} value={f.pretrip_text} onChange={n('pretrip_text')} /></Field>
        </div>
      </Card>
      <div className="space-y-4">
        <Card title="Invoices"><Field label="Auto-approve invoices under ($)" hint="0 = every invoice needs manager approval"><Input inputMode="decimal" value={f.auto_dollars} onChange={n('auto_dollars')} /></Field></Card>
        <Card title="Yard check & reminders">
          <div className="space-y-3">
            <Checkbox label="A yard check is required every day" checked={!!f.yard_check_required_daily} onChange={(v) => setF({ ...f, yard_check_required_daily: v })} />
            <Field label="Remind if not done by (hour, 0–23)"><Input inputMode="numeric" value={f.yard_check_due_hour} onChange={n('yard_check_due_hour')} /></Field>
            <Field label="Daily summary email to managers at (hour, 0–23)"><Input inputMode="numeric" value={f.daily_digest_hour} onChange={n('daily_digest_hour')} /></Field>
          </div>
        </Card>
        <Card title="Samsara trucks">
          <Checkbox label="Add trucks/trailers from Samsara that aren't in the app yet (off = only update trucks already in the app)" checked={!!f.samsara_add_new_units} onChange={(v) => setF({ ...f, samsara_add_new_units: v })} />
        </Card>
        <Card title="Samsara alert types to import">
          <div className="grid grid-cols-2 gap-2">{['safety', 'fault', 'hos', 'dvir', 'geofence'].map((t) => <Checkbox key={t} label={label(t)} checked={f.samsara_import_types.includes(t)} onChange={(v) => setF({ ...f, samsara_import_types: v ? [...f.samsara_import_types, t] : f.samsara_import_types.filter((x: string) => x !== t) })} />)}</div>
        </Card>
        <ErrorBox error={err} />
        <div className="flex justify-end"><Button onClick={save}>Save settings</Button></div>
      </div>
    </div>
  );
}

function Telegram() {
  const toast = useToast();
  const { data, loading, reload } = useApi<any>('/api/telegram');
  const [err, setErr] = useState<any>(null);
  if (loading || !data) return <Spinner />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="🚨 Samsara / Motive alerts bot" className="lg:col-span-2">
        {data.alerts?.enabled ? <div className="grid gap-4 text-sm md:grid-cols-2">
          <div className="space-y-3">
            <KV items={[['Bot', data.alerts.bot ? <a className="font-semibold text-blue-700" href={`https://t.me/${data.alerts.bot}`} target="_blank" rel="noreferrer">@{data.alerts.bot}</a> : <Badge tone="red">Token not working</Badge>], ['Linked chats', data.alerts.chats.filter((c: any) => c.active).length]]} />
            <p className="text-slate-600">Driving violations (with the dashcam video), HOS violations and ELD / gateway disconnects from Samsara and Motive. These do not go to the PM service group.</p>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-slate-700">
              <b>To link a group:</b> add <b>@{data.alerts.bot || 'the bot'}</b> to the group, then send in the group:
              <div className="mt-1 font-mono text-lg font-bold text-blue-800">/start {data.linkCode}</div>
            </div>
          </div>
          <Table rows={data.alerts.chats.map((c: any) => ({ ...c, id: c.chat_id }))} empty="No chats linked to this bot yet." cols={[
            { key: 'name', header: 'Chat', mobile: 'title' }, { key: 'linked_at', header: 'Linked', render: (r: any) => dateTime(r.linked_at) },
            { key: 'active', header: 'Status', render: (r: any) => r.active ? <Badge tone="green">Active</Badge> : <Badge>Removed</Badge> },
            { key: 'x', header: '', render: (r: any) => r.active && <Button size="sm" variant="ghost" onClick={async () => { await post(`/api/telegram/chats/${r.chat_id}/remove?bot=alerts`); reload(); }}>Remove</Button> }]} />
        </div> : <div className="grid gap-4 text-sm md:grid-cols-2">
          <div className="space-y-3 text-slate-700">
            <p>Driving violations (with the dashcam video), HOS violations and ELD / gateway disconnects go to their own group — <b>not</b> the PM service group.</p>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
              <b>Quick way:</b> make a Telegram group (e.g. "Samsara alert"), add <b>@{data.bot || 'the PM bot'}</b> to it, then send in that group:
              <div className="mt-1 font-mono text-lg font-bold text-blue-800">/alerts {data.linkCode}</div>
            </div>
            <p className="text-xs text-slate-500">Want the messages to come from a bot with its own name? Create one with @BotFather and add its token in Railway as <code>TELEGRAM_ALERTS_BOT_TOKEN</code>.</p>
          </div>
          <Table rows={(data.alerts?.chats || []).map((c: any) => ({ ...c, id: c.chat_id }))} empty="No alerts group linked yet." cols={[
            { key: 'name', header: 'Chat', mobile: 'title' }, { key: 'linked_at', header: 'Linked', render: (r: any) => dateTime(r.linked_at) },
            { key: 'active', header: 'Status', render: (r: any) => r.active ? <Badge tone="green">Active</Badge> : <Badge>Removed</Badge> },
            { key: 'x', header: '', render: (r: any) => r.active && <Button size="sm" variant="ghost" onClick={async () => { await post(`/api/telegram/chats/${r.chat_id}/remove?bot=alerts`); reload(); }}>Remove</Button> }]} />
        </div>}
      </Card>
      <ShopBotCard shop={data.shop} />
      <DocsBotCard docs={data.docs} reload={reload} />
      {data.checkin?.enabled && <Card title="📷 Check-in / check-out bot" className="lg:col-span-2">
        <div className="grid gap-4 text-sm md:grid-cols-2">
          <div className="space-y-3">
            <KV items={[['Bot', data.checkin.bot ? <a className="font-semibold text-blue-700" href={`https://t.me/${data.checkin.bot}`} target="_blank" rel="noreferrer">@{data.checkin.bot}</a> : <Badge tone="red">Token not working</Badge>], ['Linked chats', data.checkin.chats.filter((c: any) => c.active).length]]} />
            <p className="text-slate-600">Every check-out and check-in (truck photos, miles, fuel, damage) is sent by this bot, right when the driver presses the button.</p>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-slate-700">
              <b>To link a group:</b> add <b>@{data.checkin.bot || 'the bot'}</b> to the group, then send in the group:
              <div className="mt-1 font-mono text-lg font-bold text-blue-800">/start {data.linkCode}</div>
            </div>
          </div>
          <Table rows={data.checkin.chats.map((c: any) => ({ ...c, id: c.chat_id }))} empty="No chats linked to this bot yet." cols={[
            { key: 'name', header: 'Chat', mobile: 'title' }, { key: 'linked_at', header: 'Linked', render: (r: any) => dateTime(r.linked_at) },
            { key: 'active', header: 'Status', render: (r: any) => r.active ? <Badge tone="green">Active</Badge> : <Badge>Removed</Badge> },
            { key: 'x', header: '', render: (r: any) => r.active && <Button size="sm" variant="ghost" onClick={async () => { await post(`/api/telegram/chats/${r.chat_id}/remove?bot=checkin`); reload(); }}>Remove</Button> }]} />
        </div>
      </Card>}
      <Card title={data.checkin?.enabled ? 'Telegram oil change bot' : 'Telegram bot — oil changes & check-in photos'}>
        <div className="space-y-3 text-sm">
          <KV items={[['Bot token', data.enabled ? <Badge tone="green">Connected</Badge> : <Badge tone="red">Not set</Badge>], ['Bot', data.bot ? <a className="font-semibold text-blue-700" href={`https://t.me/${data.bot}`} target="_blank" rel="noreferrer">@{data.bot}</a> : '—'], ['Linked chats', data.chats.filter((c: any) => c.active).length]]} />
          {!data.enabled && <p className="rounded-lg bg-slate-50 p-3 text-slate-600">In Telegram, message <b>@BotFather</b> → <code>/newbot</code> → pick a name. Copy the token it gives you into Railway as <code>TELEGRAM_BOT_TOKEN</code> (fleet-app → Variables), then redeploy.</p>}
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
            <div className="text-slate-700">To link your Telegram, open your bot and send:</div>
            <div className="mt-1 font-mono text-lg font-bold text-blue-800">/start {data.linkCode}</div>
            <button className="mt-1 text-xs font-semibold text-blue-700" onClick={async () => { await post('/api/telegram/code'); reload(); }}>Make a new code</button>
          </div>
          <p className="text-slate-600">The bot messages linked chats when a truck is <b>3,000 miles</b> from its oil change, again if it goes <b>overdue</b>, and every morning while anything is due. Commands: <code>/oil</code>, <code>/all</code>, <code>/unit 103</code>, <code>/done 103</code>.</p>
          {!data.checkin?.enabled && <p className="text-slate-600">It also sends every <b>check-out and check-in</b> right away: unit, driver, miles, fuel, damage, and all the truck photos. To get them in a group: add the bot to the group, then send the <code>/start</code> code above in the group.</p>}
          <ErrorBox error={err} />
          <Button disabled={!data.enabled} onClick={async () => { setErr(null); try { const r = await post('/api/telegram/test'); toast(`Sent to ${r.sent} chat(s)`); } catch (e) { setErr(e); } }}>Send oil change summary now</Button>
        </div>
      </Card>
      <Card title="Linked chats" pad={false}>
        <Table rows={data.chats.map((c: any) => ({ ...c, id: c.chat_id }))} empty="No chats linked yet." cols={[
          { key: 'name', header: 'Name', mobile: 'title' }, { key: 'linked_at', header: 'Linked', render: (r: any) => dateTime(r.linked_at) },
          { key: 'active', header: 'Status', render: (r: any) => r.active ? <Badge tone="green">Active</Badge> : <Badge>Removed</Badge> },
          { key: 'x', header: '', render: (r: any) => r.active && <Button size="sm" variant="ghost" onClick={async () => { await post(`/api/telegram/chats/${r.chat_id}/remove`); reload(); }}>Remove</Button> }]} />
      </Card>
    </div>
  );
}

function Terminals() {
  const { data, reload } = useApi<any[]>('/api/terminals');
  const [name, setName] = useState('');
  return (
    <Card title="Terminals / yards" pad={false}>
      <Table rows={data || []} cols={[{ key: 'name', header: 'Name', mobile: 'title' }, { key: 'address', header: 'Address' }, { key: 'timezone', header: 'Time zone' }]} />
      <div className="flex gap-2 border-t border-slate-100 p-3"><Input placeholder="New terminal name" value={name} onChange={(e) => setName(e.target.value)} /><Button disabled={name.trim().length < 2} onClick={async () => { await post('/api/terminals', { name }); setName(''); reload(); }}>Add</Button></div>
    </Card>
  );
}

/** Shop bot: each repair shop's own Telegram group gets its completed work orders. */
function DocsBotCard({ docs, reload }: { docs: any; reload: () => void }) {
  const [code, setCode] = useState<string | null>(docs?.code || null);
  if (!docs) return null;
  return (
    <Card title="🪪 Driver documents bot — licenses, MVR, PSP, medical cards" className="lg:col-span-2">
      <div className="grid gap-4 text-sm md:grid-cols-2">
        <div className="space-y-3 text-slate-700">
          <KV items={[
            ['Bot', !docs.enabled ? <Badge tone="gray">Not added yet</Badge> : docs.bot ? <a className="font-semibold text-blue-700" href={`https://t.me/${docs.bot}`} target="_blank" rel="noreferrer">@{docs.bot}</a> : <Badge tone="red">Token not working</Badge>],
            ['AI reader', docs.ai ? <Badge tone="green">Ready</Badge> : <Badge tone="red">Add ANTHROPIC_API_KEY</Badge>],
            ['Group', docs.chat ? <span><Badge tone="green">Linked</Badge> <span className="text-slate-500">{docs.chat.name}</span></span> : <span className="text-slate-400">Not linked</span>],
            ['Last 30 days', `${docs.done || 0} filed · ${docs.unmatched || 0} waiting for a name · ${docs.waiting || 0} in progress`],
            ['Last message seen', docs.last_seen ? `${docs.last_seen.what} in ${docs.last_seen.chat}${docs.last_seen.linked ? '' : ' (not the linked group)'} · ${new Date(docs.last_seen.at).toLocaleString()}` : 'Nothing yet'],
          ]} />
          <p>Post a driver's <b>license</b>, <b>MVR</b>, <b>PSP report</b> or <b>medical card</b> in the group (photo or PDF). The AI reads it, finds the driver (or adds him, for a license), saves it on his page and answers in the group. For a license it answers with name, date of birth, license # and state, and buttons to order the <b>PSP (FMCSA)</b> and the <b>MVR (StarPoint)</b>.</p>
        </div>
        <div className="space-y-3">
          {!docs.enabled && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">1. In Telegram open <b>@BotFather</b> → <code>/newbot</code> and make a bot (e.g. "Atlantic Union Docs").<br />2. In Railway → Variables add <code>TELEGRAM_DOCS_BOT_TOKEN</code> with its token.<br />3. Come back here and press <b>Link group</b>.</div>}
          {docs.enabled && !docs.chat && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
            <b>To link the group:</b> add <b>@{docs.bot || 'the bot'}</b> to the group, <b>make it an admin</b> (so it can see photos), then send this in the group:
            <div className="mt-2 font-mono text-base font-bold text-blue-800">{code ? `/start ${code}` : '—'}</div>
            <Button size="sm" variant="secondary" className="mt-2" onClick={async () => { const x = await post('/api/telegram/docs/code'); setCode(x.code); }}>{code ? 'New code' : 'Link group'}</Button>
            <button className="ml-3 text-blue-700" onClick={() => reload()}>Check again</button>
          </div>}
          {docs.chat && <Button size="sm" variant="ghost" onClick={async () => { await post('/api/telegram/docs/unlink'); reload(); }}>Unlink group</Button>}
        </div>
      </div>
    </Card>
  );
}

function ShopBotCard({ shop }: { shop: { enabled: boolean; bot: string | null } }) {
  const { data: shops, reload } = useApi<any[]>('/api/shops');
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const list = (shops || []).filter((s) => showAll || s.short_name || s.linked || codes[s.id]);
  return (
    <Card title="🔧 Shop bot — finished work orders to the shop's group" className="lg:col-span-2">
      <div className="grid gap-4 text-sm md:grid-cols-2">
        <div className="space-y-3 text-slate-700">
          <KV items={[['Bot', !shop?.enabled ? <Badge tone="gray">Not added yet</Badge> : shop.bot ? <a className="font-semibold text-blue-700" href={`https://t.me/${shop.bot}`} target="_blank" rel="noreferrer">@{shop.bot}</a> : <Badge tone="red">Token not working</Badge>]]} />
          <p>When a work order is completed &amp; signed, its details (unit, work done, parts, labor, total) go to the Telegram group of the shop picked on that work order.</p>
          {!shop?.enabled && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">1. Create a bot with <b>@BotFather</b> in Telegram.<br />2. In Railway → Variables add <code>TELEGRAM_SHOP_BOT_TOKEN</code> with the bot's token.<br />3. Come back here and press <b>Link group</b> for the shop.</div>}
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3"><b>To link a shop's group:</b> press <b>Link group</b>, add <b>@{shop?.bot || 'the shop bot'}</b> to that shop's Telegram group, then send the code shown in the group.</div>
        </div>
        <div>
          <Table rows={list} empty="No shops yet." cols={[
            { key: 'label', header: 'Shop', mobile: 'title' },
            { key: 'linked', header: 'Telegram group', render: (r: any) => r.linked ? <span><Badge tone="green">Linked</Badge> <span className="text-slate-500">{r.telegram_chat_name}</span></span>
              : codes[r.id] ? <span className="font-mono font-bold text-blue-800">/start {codes[r.id]}</span> : <span className="text-slate-400">Not linked</span> },
            { key: 'x', header: '', render: (r: any) => r.linked
              ? <Button size="sm" variant="ghost" onClick={async () => { await post(`/api/shops/${r.id}/unlink`); reload(); }}>Unlink</Button>
              : <Button size="sm" variant="secondary" onClick={async () => { const x = await post(`/api/shops/${r.id}/link-code`); setCodes((c) => ({ ...c, [r.id]: x.code })); }}>Link group</Button> }]} />
          <button className="mt-2 text-sm text-blue-700" onClick={() => { setShowAll(!showAll); reload(); }}>{showAll ? 'Show fewer shops' : 'Show all shops'}</button>
        </div>
      </div>
    </Card>
  );
}

function FaultPhotosCard() {
  const { data, reload } = useApi<any>('/api/integrations/meshy/fault-images', { poll: 15_000 });
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const rows: any[] = data?.rows || [];
  const ready = rows.filter((r) => r.status === 'ready').length, working = rows.filter((r) => ['pending', 'working'].includes(r.status)).length, failed = rows.filter((r) => r.status === 'failed');
  const make = async (again = false) => { setBusy(true); try { const r = await post('/api/integrations/meshy/fault-images', { again }); toast(`${r.queued} photos started`); reload(); } catch (e: any) { toast(e.message || 'Could not start'); } finally { setBusy(false); } };
  return (
    <Card title="📷 Fault photos (realistic, for the fault-code explainer)" className="lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div>
          <div><b>{ready}</b> of {data?.total ?? '…'} photos ready{working ? ` · ${working} being made` : ''}{failed.length ? ` · ${failed.length} failed` : ''}</div>
          <div className="text-slate-500">Each code shows a photo of where the part is on the truck and a close-up of the problem. Made with your Meshy credits.</div>
          {failed.slice(0, 3).map((f) => <div key={f.key} className="text-xs text-red-600">{f.key}: {f.error}</div>)}
        </div>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => make(false)}>{ready ? 'Make missing photos' : 'Make all photos'}</Button>
          {ready > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => make(true)}>Make all again</Button>}
        </div>
      </div>
    </Card>
  );
}

const MODEL_NAMES: Record<string, string> = { dry_van: '🚛 Dry van trailer', reefer: '❄️ Reefer trailer', tree: '🌳 Tree', part_engine: '🔧 Engine (DD15)', part_aftertreatment: '🔧 Aftertreatment (DPF / SCR)', part_def_tank: '🔧 DEF tank', part_turbo: '🔧 Turbocharger', part_egr: '🔧 EGR valve & cooler', part_injector: '🔧 Fuel injector', part_radiator: '🔧 Radiator', part_fan_clutch: '🔧 Fan & fan clutch', part_clutch: '🔧 Clutch', part_transmission: '🔧 Transmission', part_battery: '🔧 Batteries', part_brakes: '🔧 Brakes & ABS', part_mirror: '🔧 Side mirror (heated)' };
const MODEL_STEP: Record<string, string> = { pending: 'Starting…', preview: 'Making the shape', refine: 'Painting it', ready: 'Ready — in the 3D yard', failed: 'Failed' };
function Models3D() {
  const { data, loading, reload } = useApi<any>('/api/integrations/meshy/status', { poll: 15_000 });
  const toast = useToast();
  const [busy, setBusy] = useState('');
  if (loading || !data) return <Spinner />;
  const byKind = Object.fromEntries((data.models || []).map((m: any) => [m.kind, m]));
  const make = async (kind: string) => {
    setBusy(kind);
    try { await post('/api/integrations/meshy/models', { kind }); toast('Started — Meshy takes about 5–10 minutes.'); reload(); }
    catch (e: any) { toast(e.message || 'Could not start'); } finally { setBusy(''); }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Meshy connection">
        <KV items={[['API key', !data.configured ? <Badge tone="red">Not set in Railway</Badge> : data.ok ? <Badge tone="green">Connected</Badge> : <Badge tone="red">Not working</Badge>],
          ['Credits left', data.ok ? <b>{data.balance}</b> : '—'],
          ['Credits renew', data.ok && data.monthly_resets_at ? dateTime(new Date(data.monthly_resets_at).toISOString()) : '—']]} />
        {data.error && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{data.error}</p>}
        <p className="mt-3 text-sm text-slate-600">The app uses Meshy to make the real 3D models in the yard map. Each new model uses about 30 credits. The key stays in Railway (<code>MESHY_API_KEY</code>) and is never shown here.</p>
      </Card>
      <FaultPhotosCard />
      <Card title="Yard map models" pad={false}>
        <div className="divide-y">
          <div className="flex items-center justify-between gap-3 p-4"><div><div className="font-semibold">🚚 Truck (Freightliner Cascadia)</div><div className="text-sm text-slate-500">Ready — in the 3D yard</div></div></div>
          {(data.presets || []).map((k: string) => { const m = byKind[k]; const working = m && ['pending', 'preview', 'refine'].includes(m.status);
            return <div key={k} className="flex items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-3">
                {m?.thumbnail_url && <img src={m.thumbnail_url} alt="" className="h-12 w-12 rounded-lg bg-slate-100 object-contain" />}
                <div><div className="font-semibold">{MODEL_NAMES[k] || label(k)}</div>
                  <div className="text-sm text-slate-500">{m ? `${MODEL_STEP[m.status] || m.status}${working ? ` · ${m.progress}%` : ''}` : 'Not made yet'}</div>
                  {m?.error && <div className="text-xs text-red-600">{m.error}</div>}</div>
              </div>
              <div className="flex gap-2">
                {m?.status === 'ready' && <Button size="sm" variant="ghost" onClick={async () => { await post(`/api/integrations/meshy/models/${k}/turn`); toast('Turned around — refresh the yard map.'); reload(); }}>↻ Turn around</Button>}
                {!working && <Button size="sm" variant={m?.status === 'ready' ? 'secondary' : 'primary'} disabled={!data.ok || busy === k} onClick={() => make(k)}>{m ? 'Make again' : 'Make it'}</Button>}
              </div>
            </div>; })}
        </div>
      </Card>
    </div>
  );
}

function Integrations() {
  const { can } = useAuth();
  const { data, loading, reload } = useApi<any>('/api/integrations/samsara');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null);
  if (loading || !data) return <Spinner />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Samsara connection">
        <KV items={[['API token', data.enabled ? <Badge tone="green">Connected</Badge> : <Badge tone="red">Not set</Badge>], ['Webhook secret', data.webhookConfigured ? <Badge tone="green">Set</Badge> : <Badge tone="yellow">Not set</Badge>],
          ['Webhook URL', <code className="break-all text-xs">{data.webhookUrl}</code>], ['Mode', data.enabled ? 'Live' : data.demoMode ? 'Demo data' : 'Off']]} />
        {!data.enabled && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">To connect: in Samsara go to <b>Settings → API Tokens</b>, create a read-only token (Vehicles, Drivers, Vehicle Statistics, Safety Events, DVIRs/Defects, HOS), then set <code>SAMSARA_API_TOKEN</code> on the server and restart. For real-time alerts, add a webhook in Samsara pointing to the URL above and set <code>SAMSARA_WEBHOOK_SECRET</code>.</p>}
        {data.enabled && can('integrations.manage') && <Button className="mt-3" icon={<LuRefreshCw />} loading={busy} onClick={async () => { setBusy(true); try { setRes(await post('/api/integrations/samsara/sync')); reload(); } catch (e) { setRes([{ resource: 'sync', ok: false, error: (e as Error).message }]); } finally { setBusy(false); } }}>Sync now</Button>}
        {res && <ul className="mt-3 space-y-1 text-sm">{res.map((r: any) => <li key={r.resource}>{r.ok ? '✅' : '❌'} {r.resource}{r.error && <span className="text-red-700"> — {r.error}</span>}</li>)}</ul>}
      </Card>
      <Card title="Sync status" pad={false}>
        <Table rows={data.state} empty="No sync has run yet." cols={[{ key: 'resource', header: 'Data', mobile: 'title', render: (r: any) => label(r.resource) }, { key: 'last_success_at', header: 'Last success', render: (r: any) => (r.last_success_at ? ago(r.last_success_at) : 'Never') },
          { key: 'err', header: 'Last error', render: (r: any) => (r.last_error ? <span className="text-red-700">{r.last_error.slice(0, 120)}</span> : '—') }]} />
      </Card>
    </div>
  );
}

const TEMPLATES: Record<string, string> = {
  equipment: 'unit_number,type,year,make,model,vin,plate,plate_state,ownership,odometer,in_service_date\n101,tractor,2021,Freightliner,Cascadia,1FUJHHDR0MLM00001,TX123456,TX,owned,412300,2021-02-15\nT-201,trailer,2020,Utility,4000D-X,,TX654321,TX,owned,,2020-05-01\n',
  drivers: 'name,phone,employee_id,cdl_number,cdl_state,cdl_class,cdl_expiry,medical_expiry,hire_date\nJames Wilson,2145550101,E101,TX4400000,TX,A,2027-12-31,2027-06-30,2022-03-01\n',
  pm_baseline: 'unit_number,pm_name,last_done_date,last_done_odometer\n101,PM-A Service,2026-10-01,405000\n101,DOT Annual Inspection,2026-05-10,\n',
  documents: 'owner_type,owner,doc_type,number,expires_at\nequipment,101,Registration / IRP cab card,IRP-101,2027-03-31\ndriver,James Wilson,DOT medical card,MED-1,2027-06-30\ncompany,,IFTA license,IFTA-TX-4410,2026-12-31\n',
};

function Import() {
  const [kind, setKind] = useState('equipment');
  const [csv, setCsv] = useState('');
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const run = async (dry: boolean) => { setBusy(true); setErr(null); try { setRes(await post(`/api/import/${kind}`, { csv, dry_run: dry })); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const download = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([TEMPLATES[kind]], { type: 'text/csv' })); a.download = `template-${kind}.csv`; a.click(); };
  return (
    <Card title="Import from spreadsheets">
      <div className="space-y-4">
        <p className="text-sm text-slate-600">Move your existing records in. Save your Excel sheet as <b>CSV</b>, upload it, and run a <b>test import</b> first — nothing is saved until you confirm. Import units before PM history and documents.</p>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="What are you importing?"><Select value={kind} onChange={(e) => { setKind(e.target.value); setRes(null); }} className="w-56"><option value="equipment">Units (trucks & trailers)</option><option value="drivers">Drivers</option><option value="pm_baseline">PM history (last done)</option><option value="documents">Documents & expirations</option></Select></Field>
          <Button variant="secondary" icon={<LuDownload />} onClick={download}>Download template</Button>
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50"><LuUpload /> Choose CSV file<input type="file" accept=".csv,text/csv" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setCsv(await f.text()); setRes(null); } e.target.value = ''; }} /></label>
        </div>
        <Textarea rows={8} className="font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="…or paste CSV here (first line = column headers)" />
        <ErrorBox error={err} />
        <div className="flex gap-2"><Button variant="secondary" loading={busy} disabled={!csv.trim()} onClick={() => run(true)}>Test import</Button>{res?.dry_run && res.ok > 0 && <Button loading={busy} onClick={() => run(false)}>Import {res.ok} rows for real</Button>}</div>
        {res && (
          <div>
            <p className="mb-2 text-sm"><b>{res.dry_run ? 'Test result' : 'Imported'}:</b> {res.ok} OK · <span className={res.failed ? 'font-semibold text-red-700' : ''}>{res.failed} with errors</span> of {res.total}{!res.dry_run && ' ✅'}</p>
            <div className="max-h-72 overflow-auto rounded-lg border border-slate-200"><Table rows={res.results.map((r: any, i: number) => ({ ...r, id: String(i) }))} cols={[{ key: 'row', header: 'Row' }, { key: 'ok', header: '', render: (r: any) => (r.ok ? '✅' : '❌') }, { key: 'message', header: 'Result', mobile: 'title' }]} /></div>
          </div>
        )}
      </div>
    </Card>
  );
}

function AuditLog() {
  const [table, setTable] = useState('');
  const { data, loading, error, reload } = useApi<any[]>(`/api/audit${table ? `?table=${table}` : ''}`);
  return (
    <Card title="Audit log — every change, by whom, when" actions={<Select value={table} onChange={(e) => setTable(e.target.value)} className="h-9 w-48"><option value="">All records</option>{['equipment', 'drivers', 'defects', 'work_orders', 'inspections', 'invoices', 'documents', 'users', 'check_events', 'yard_checks', 'samsara_events', 'settings'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</Select>} pad={false}>
      <Loadable loading={loading && !data} error={error} onRetry={reload}>{() => <Table rows={data!.map((r) => ({ ...r, id: String(r.id) }))} cols={[
        { key: 'changed_at', header: 'When', render: (r: any) => dateTime(r.changed_at), mobile: 'title' }, { key: 'changed_by_name', header: 'Who', render: (r: any) => r.changed_by_name || 'System' },
        { key: 'action', header: 'Action', render: (r: any) => label(r.action) }, { key: 'table_name', header: 'Record', render: (r: any) => label(r.table_name) },
        { key: 'changes', header: 'Changes', render: (r: any) => <span className="line-clamp-2 text-xs text-slate-600">{r.action === 'create' ? 'Created' : Object.keys(r.after || {}).filter((k) => k !== 'locked_at').slice(0, 5).map((k) => `${k.replace(/_/g, ' ')}: ${JSON.stringify(r.before?.[k] ?? null)} → ${JSON.stringify(r.after[k])}`).join('; ')}</span> },
        { key: 'reason', header: 'Reason', render: (r: any) => r.reason || '' }]} />}</Loadable>
    </Card>
  );
}

export function Account() {
  const { user, logout, refresh } = useAuth();
  const toast = useToast();
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pin, setPin] = useState({ current: '', next: '' });
  const [err, setErr] = useState<any>(null);
  const prefs = user?.notification_prefs || {};
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageHeader title="My account" subtitle={`${user?.name} · ${user?.roles.map(label).join(', ')}`} />
      <Card title="Notifications"><div className="space-y-2"><Checkbox label="Email me important alerts" checked={prefs.email !== false} onChange={async (v) => { await patch('/api/auth/preferences', { email: v }); refresh(); toast('Saved'); }} /></div></Card>
      {user?.email && (
        <Card title="Change password">
          <div className="space-y-3"><Field label="Current password"><Input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field><Field label="New password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
            <Button onClick={async () => { setErr(null); try { await post('/api/auth/change-password', pw); setPw({ current: '', next: '' }); toast('Password changed'); } catch (e) { setErr(e); } }}>Change password</Button></div>
        </Card>
      )}
      {user?.phone && (
        <Card title="Change PIN">
          <div className="space-y-3"><Field label="Current PIN"><Input inputMode="numeric" type="password" value={pin.current} onChange={(e) => setPin({ ...pin, current: e.target.value })} /></Field><Field label="New 6-digit PIN"><Input inputMode="numeric" type="password" maxLength={6} value={pin.next} onChange={(e) => setPin({ ...pin, next: e.target.value.replace(/\D/g, '') })} /></Field>
            <Button onClick={async () => { setErr(null); try { await post('/api/auth/change-pin', pin); setPin({ current: '', next: '' }); toast('PIN changed'); } catch (e) { setErr(e); } }}>Change PIN</Button></div>
        </Card>
      )}
      <ErrorBox error={err} />
      <Button variant="secondary" className="w-full" onClick={logout}>Sign out</Button>
    </div>
  );
}
export { LuTrash2 };
