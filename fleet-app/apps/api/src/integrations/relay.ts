// Relay Payments (fuel for all three companies). Key only in Railway: FUEL_API_KEY.
// Relay does not publish its API, so this first step only finds out how Relay answers.
// The key is sent ONLY to Relay's own servers (relaypayments.com) and never shown.

const KEY = () => (process.env.FUEL_API_KEY || '').trim();
export const relayEnabled = () => !!KEY();

const BASES = [
  (process.env.FUEL_API_URL || 'https://app.relaypayments.com/api/integrations/').replace(/\/?$/, '/'),
  'https://api.relaypayments.com/v2/',
];
const PATHS = ['', 'fuel', 'fuel/transactions', 'transactions', 'fuel-transactions', 'fuel/daily', 'carrier/transactions'];
const AUTH: [string, (k: string) => Record<string, string>][] = [
  ['x-api-key', (k) => ({ 'x-api-key': k })],
  ['Bearer', (k) => ({ Authorization: `Bearer ${k}` })],
  ['Authorization', (k) => ({ Authorization: k })],
  ['api-key', (k) => ({ 'api-key': k })],
];

async function hit(url: string, headers: Record<string, string>) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: ctl.signal, redirect: 'manual' });
    const text = await r.text().catch(() => '');
    const k = KEY();
    const body = (k ? text.split(k).join('[key]') : text).replace(/\s+/g, ' ').slice(0, 300);
    return { status: r.status, type: r.headers.get('content-type') || '', auth: r.headers.get('www-authenticate') || '', location: r.headers.get('location') || '', body };
  } catch (e: any) {
    return { status: 0, type: '', auth: '', location: '', body: e?.name === 'AbortError' ? 'timeout' : String(e?.message || e).slice(0, 120) };
  } finally { clearTimeout(t); }
}

/** Try Relay's addresses with each common way of sending a key. Only relaypayments.com hosts are called. */
export async function probeRelay() {
  const k = KEY();
  if (!k) return { enabled: false, results: [] };
  const urls = BASES.flatMap((b) => PATHS.map((p) => b + p)).filter((u) => /^https:\/\/[a-z0-9.-]*relaypayments\.com\//.test(u));
  const results: any[] = [];
  await Promise.all(urls.map(async (url) => {
    const noKey = await hit(url, {});
    const tries: any[] = [];
    for (const [name, h] of AUTH) {
      const r = await hit(url, h(k));
      tries.push({ auth: name, ...r });
      if (r.status && r.status !== 401 && r.status !== 403) break; // this way of sending the key got past the door
    }
    results.push({ url, no_key: { status: noKey.status, body: noKey.body.slice(0, 120) }, tries });
  }));
  results.sort((a, b) => a.url.localeCompare(b.url));
  return { enabled: true, results };
}
