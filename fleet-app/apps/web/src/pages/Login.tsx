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
          <img src="/logo-light.png" alt="Atlantic Union Inc" className="mb-3 h-auto w-72 max-w-full" />
          <h1 className="text-xl font-bold">Fleet App</h1>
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

/** Shown right after signing in with a temporary password: the user picks their own. */
export function FirstPassword() {
  const { user, refresh, logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (next.length < 10) { setErr(new Error('Your new password must be at least 10 characters.')); return; }
    if (next !== again) { setErr(new Error('The two new passwords do not match.')); return; }
    setBusy(true);
    try { await post('/api/auth/change-password', { current, next }); await refresh(); }
    catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Welcome, {user?.name.split(' ')[0]}</h1>
          <p className="mt-1 text-sm text-slate-600">You signed in with a temporary password. Choose your own password to continue. Only you will know it.</p>
        </div>
        <Field label="Temporary password"><Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
        <Field label="New password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Field label="New password again"><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        <ErrorBox error={err} />
        <Button type="submit" size="lg" className="w-full" loading={busy}>Save my password</Button>
        <button type="button" onClick={logout} className="w-full text-center text-sm text-slate-500">Sign out</button>
      </form>
    </div>
  );
}

/** /join?token=…: a new user opens the emailed invitation and sets their own password. */
export function Join() {
  const { refresh } = useAuth();
  const token = new URLSearchParams(location.search).get('token') || '';
  const [info, setInfo] = useState<{ name: string; email: string } | null>(null);
  const [bad, setBad] = useState<any>(null);
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  useEffect(() => { get(`/api/auth/invite/${encodeURIComponent(token)}`).then(setInfo).catch(setBad); }, [token]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (pw.length < 10) { setErr(new Error('Your password must be at least 10 characters.')); return; }
    if (pw !== again) { setErr(new Error('The two passwords do not match.')); return; }
    setBusy(true);
    try { await post(`/api/auth/invite/${encodeURIComponent(token)}`, { password: pw }); history.replaceState(null, '', '/'); await refresh(); location.href = '/'; }
    catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
        <img src="/logo.png" alt="Atlantic Union Inc" className="mx-auto h-auto w-60" />
        <h1 className="text-center text-xl font-bold text-slate-900">Fleet App</h1>
        {bad ? <><ErrorBox error={bad} /><a href="/" className="block text-center text-sm font-semibold text-blue-700">Go to sign in</a></>
          : !info ? <p className="text-sm text-slate-500">Checking your invitation…</p> : <>
            <p className="text-sm text-slate-600">Welcome, <b>{info.name}</b>. Choose a password for <b>{info.email}</b>. You'll use this email and password to sign in.</p>
            <Field label="Password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <Field label="Password again"><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
            <ErrorBox error={err} />
            <Button type="submit" size="lg" className="w-full" loading={busy}>Join and sign in</Button>
          </>}
      </form>
    </div>
  );
}
