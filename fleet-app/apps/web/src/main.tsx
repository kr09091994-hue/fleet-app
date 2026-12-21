import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App';
import { AuthProvider } from './lib/auth';
import { ToastProvider } from './components/ui';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </AuthProvider>
  </React.StrictMode>,
);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker?.register('/sw.js').catch(() => {}));
}

// New version check: when the app is updated on the server, phones that still have the old page open get a bar
// to reload (it never reloads by itself, so a check-in in progress is not lost). Checked on open, every 5 min and when the app comes back to the front.
const myBundle = Array.from(document.scripts).map((s) => s.src).find((s) => /\/assets\/index-[^/]+\.js/.test(s))?.match(/index-[^/]+\.js/)?.[0];
let shown = false;
async function checkForUpdate() {
  if (!myBundle || shown) return;
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const live = html.match(/index-[^"'/]+\.js/)?.[0];
    if (!live || live === myBundle) return;
    shown = true;
    const bar = document.createElement('button');
    bar.textContent = '🔄 New version of the app is ready — tap here to update';
    bar.setAttribute('style', 'position:fixed;left:12px;right:12px;bottom:84px;z-index:9999;padding:14px 16px;border:0;border-radius:14px;background:#2563eb;color:#fff;font:600 15px system-ui,-apple-system,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25)');
    bar.onclick = async () => {
      try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch { /* no cache API */ }
      location.reload();
    };
    document.body.appendChild(bar);
  } catch { /* offline */ }
}
setTimeout(checkForUpdate, 3000);
setInterval(checkForUpdate, 5 * 60_000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
