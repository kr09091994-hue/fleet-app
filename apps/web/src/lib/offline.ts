// Offline queue: check-ins, defect reports and yard checks submitted without signal are saved on the phone
// and sent automatically when back online. Each carries a client_id so retries never create duplicates.
import { ApiError, post } from './api';

type Item = { id: string; path: string; body: any; label: string; createdAt: string; lastError?: string };
const KEY = 'fleet.offlineQueue.v1';
const listeners = new Set<() => void>();

function read(): Item[] { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } }
function write(items: Item[]) { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage full/blocked */ } listeners.forEach((l) => l()); }

export const pendingItems = () => read();
export function onQueueChange(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** Try to submit now; if there is no connection, queue it. */
export async function submitOrQueue<T = any>(path: string, body: any, label: string): Promise<{ queued: true } | { queued: false; result: T }> {
  try {
    return { queued: false, result: await post<T>(path, body) };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) {
      write([...read(), { id: body.client_id, path, body, label, createdAt: new Date().toISOString() }]);
      return { queued: true };
    }
    throw e;
  }
}

let flushing = false;
export async function flushQueue() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    for (const item of read()) {
      try {
        await post(item.path, item.body);
        write(read().filter((x) => x.id !== item.id));
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break; // still offline
        // server rejected it (e.g. unit now OOS): keep it with the error so the user can see and discard
        write(read().map((x) => (x.id === item.id ? { ...x, lastError: (e as Error).message } : x)));
      }
    }
  } finally { flushing = false; }
}
export function discard(id: string) { write(read().filter((x) => x.id !== id)); }

window.addEventListener('online', () => flushQueue());
setInterval(() => flushQueue(), 60_000);
