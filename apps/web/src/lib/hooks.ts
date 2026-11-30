import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, get } from './api';

/** Fetch JSON from the API. Re-fetches when `path` changes; optional polling; `reload()` after edits. */
export function useApi<T = any>(path: string | null, opts: { poll?: number } = {}) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async (silent = false) => {
    if (!path) { setLoading(false); return; }
    const n = ++seq.current;
    if (!silent) setLoading(true);
    try {
      const d = await get<T>(path);
      if (n === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (n === seq.current) setError(e as ApiError);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!opts.poll || !path) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, opts.poll);
    return () => clearInterval(t);
  }, [opts.poll, path, load]);
  return { data, error, loading, reload: () => load(true), setData };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}
