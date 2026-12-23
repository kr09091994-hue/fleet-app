import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { get, post } from './api';

export type User = {
  id: string; name: string; email: string | null; phone: string | null; roles: string[]; driverId: string | null;
  permissions: string[]; controller?: boolean; notification_prefs?: any; terminal_id?: string | null; mustChangePassword?: boolean;
};

type Auth = { user: User | null; loading: boolean; can: (p: string) => boolean; refresh: () => Promise<void>; logout: () => Promise<void>; isDriverOnly: boolean };
const Ctx = createContext<Auth>(null as any);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { setUser((await get<{ user: User | null }>('/api/auth/me')).user); } catch { setUser(null); } finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const h = () => setUser(null);
    window.addEventListener('fleet:unauthorized', h);
    return () => window.removeEventListener('fleet:unauthorized', h);
  }, []);
  const logout = async () => { await post('/api/auth/logout').catch(() => {}); setUser(null); };
  const can = (p: string) => !!user?.permissions.includes(p);
  const isDriverOnly = !!user && user.roles.length === 1 && user.roles[0] === 'driver';
  return <Ctx.Provider value={{ user, loading, can, refresh, logout, isDriverOnly }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
