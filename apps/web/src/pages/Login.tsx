import React, { useEffect, useState } from 'react';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, ErrorBox, Field, Input, Segmented } from '../components/ui';

export function Login() {
  const { refresh } = useAuth();
  const [driverLogin, setDriverLogin] = useState(false);
  const [mode, setMode] = useState<'driver' | 'office'>('office');
  useEffect(() => { get('/api/auth/options').then((o) => { setDriverLogin(!!o.driverLogin); if (o.driverLogin && localStorage.getItem('fleet.loginMode') === 'driver') setMode('driver'); }).catch(() => {}); }, []);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState(() => localStorage.getItem('fleet.lastPhone') || '');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      if (mode === 'office') await post('/api/auth/login', { email, password });
      else { await post('/api/auth/pin-login', { phone, pin }); try { localStorage.setItem('fleet.lastPhone', phone); } catch {} }
      try { localStorage.setItem('fleet.loginMode', mode); } catch {}
      await refresh();
    } catch (e2) { setErr(e2); setPin(''); } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0f1f3a] px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center text-white">
          <img src="/icon.svg" alt="" className="mb-3 h-16 w-16" />
          <h1 className="text-2xl font-bold">Atlantic Union Fleet</h1>
          <p className="text-sm text-blue-200">Sign in to continue</p>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-6 shadow-xl">
          {driverLogin && <Segmented value={mode} onChange={(v) => { setMode(v); setErr(null); }} options={[{ value: 'driver', label: 'Driver' }, { value: 'office', label: 'Office / Shop' }]} />}
          {mode === 'office' ? (
            <>
              <Field label="Email"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
              <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            </>
          ) : (
            <>
              <Field label="Phone number"><Input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(214) 555-0101" required /></Field>
              <Field label="6-digit PIN"><Input type="password" inputMode="numeric" pattern="\d*" maxLength={6} autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} required className="text-center text-2xl tracking-[0.5em]" /></Field>
            </>
          )}
          <ErrorBox error={err} />
          <Button type="submit" size="lg" className="w-full" loading={busy}>Sign in</Button>
          <p className="text-center text-xs text-slate-500">{mode === 'driver' ? 'Forgot your PIN? Ask dispatch or the fleet manager to reset it.' : 'Forgot your password? Ask an admin to reset it.'}</p>
        </form>
      </div>
    </div>
  );
}
