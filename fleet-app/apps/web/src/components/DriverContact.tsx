import React, { useEffect, useState } from 'react';
import { patch } from '../lib/api';
import { Button, ErrorBox, Field, Input, Modal } from './ui';

/** Quick edit of a driver's phone numbers and email, from a truck, the main page or the driver's page. */
export function DriverContactModal({ driver, unit, onClose, onDone }: { driver: { id: string; name: string; phone?: string | null; phone2?: string | null; email?: string | null } | null; unit?: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ phone: '', phone2: '', email: '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (driver) { setF({ phone: driver.phone || '', phone2: driver.phone2 || '', email: driver.email || '' }); setErr(null); } }, [driver?.id]);
  if (!driver) return null;
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const email = f.email.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setErr({ message: 'That email address doesn\'t look right.' }); return; }
    setBusy(true); setErr(null);
    try { await patch(`/api/drivers/${driver.id}`, { phone: f.phone.trim() || null, phone2: f.phone2.trim() || null, email: email || null }); onClose(); onDone(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${driver.name}${unit ? ` — truck ${unit}` : ''}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Phone"><Input type="tel" autoFocus value={f.phone} onChange={set('phone')} placeholder="e.g. 773 555 0123" /></Field>
        <Field label="Second phone"><Input type="tel" value={f.phone2} onChange={set('phone2')} placeholder="optional" /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={set('email')} placeholder="name@example.com" /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
