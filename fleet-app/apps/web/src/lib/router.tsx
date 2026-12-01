// Tiny client-side router (history API). Avoids an extra dependency.
import React, { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
window.addEventListener('popstate', notify);

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (to === location.pathname + location.search) return;
  if (opts.replace) history.replaceState(null, '', to); else history.pushState(null, '', to);
  window.scrollTo(0, 0);
  notify();
}

function subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); }
export function useLocation() {
  const href = useSyncExternalStore(subscribe, () => location.pathname + location.search);
  const u = new URL(href, location.origin);
  return { path: u.pathname, search: u.searchParams, href };
}

export function useSearchParam(key: string, fallback = ''): [string, (v: string) => void] {
  const { search } = useLocation();
  const value = search.get(key) ?? fallback;
  const set = (v: string) => {
    const s = new URLSearchParams(location.search);
    if (v && v !== fallback) s.set(key, v); else s.delete(key);
    const str = s.toString();
    history.replaceState(null, '', location.pathname + (str ? '?' + str : ''));
    notify();
  };
  return [value, set];
}

export function match(pattern: string, path: string): Record<string, string> | null {
  const keys: string[] = [];
  const re = new RegExp('^' + pattern.replace(/\/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
  const m = path.match(re);
  if (!m) return null;
  return Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
}

export function Link({ to, className, children, onClick, ...rest }: { to: string; className?: string; children: React.ReactNode; onClick?: () => void } & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={to} className={className} {...rest}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || rest.target) return;
        e.preventDefault(); onClick?.(); navigate(to);
      }}>{children}</a>
  );
}
