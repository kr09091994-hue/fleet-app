// Our three companies. Every truck runs under one of them (equipment.company).
import { useEffect, useState } from 'react';

export const COMPANIES = [
  { value: 'Atlantic Union Inc', short: 'Atlantic Union', dot: 'bg-blue-600' },
  { value: 'Atlantic Union Express', short: 'AU Express', dot: 'bg-amber-500' },
  { value: 'Dreamline', short: 'Dreamline', dot: 'bg-violet-600' },
] as const;

export const isOurCompany = (c?: string | null) => COMPANIES.some((x) => x.value === c);
/** Short name for lists and badges ("AU Express"). Other company names are shown as they are. */
export const companyShort = (c?: string | null) => COMPANIES.find((x) => x.value === c)?.short ?? (c || '');
export const companyDot = (c?: string | null) => COMPANIES.find((x) => x.value === c)?.dot ?? 'bg-slate-400';

/** 'all', one of the company names, or 'other' (no company / an owner-operator's own company). */
export const inCompany = (sel: string, c?: string | null) => sel === 'all' || (sel === 'other' ? !isOurCompany(c) : c === sel);

// The company picked on one page stays picked on the other pages (and after a reload).
const KEY = 'fleet.company';
const EVT = 'fleet-company';
const read = () => { try { const v = localStorage.getItem(KEY) || 'all'; return v === 'all' || v === 'other' || isOurCompany(v) ? v : 'all'; } catch { return 'all'; } };
export function useCompany(): [string, (v: string) => void] {
  const [v, setV] = useState(read);
  useEffect(() => {
    const on = () => setV(read());
    window.addEventListener(EVT, on); window.addEventListener('storage', on);
    return () => { window.removeEventListener(EVT, on); window.removeEventListener('storage', on); };
  }, []);
  const set = (x: string) => { try { localStorage.setItem(KEY, x); } catch { /* private mode */ } setV(x); window.dispatchEvent(new Event(EVT)); };
  return [v, set];
}
