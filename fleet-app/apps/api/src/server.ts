// Fleet App API server + static web app host.
import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './lib/config.js';
import { pool } from './lib/db.js';
import { loadSessionUser } from './lib/auth.js';
import { Ctx, HttpError, Router, errorToResponse, parseCookies, readBody, securityHeaders, sendJson } from './lib/http.js';
import { migrate } from './db/migrate.js';
import { registerAuth } from './routes/auth.js';
import { registerUsers } from './routes/users.js';
import { registerEquipment } from './routes/equipment.js';
import { registerOperations } from './routes/operations.js';
import { registerMaintenance } from './routes/maintenance.js';
import { registerRecords } from './routes/records.js';
import { registerReports } from './routes/reports.js';
import { registerTelegram } from './routes/telegram.js';
import { registerShop } from './routes/shop.js';
import { startScheduler } from './jobs/scheduler.js';

const router = new Router();
registerAuth(router);
registerUsers(router);
registerEquipment(router);
registerOperations(router);
registerMaintenance(router);
registerRecords(router);
registerReports(router);
registerTelegram(router);
registerShop(router);
router.get('/api/health', async () => { await pool.query('SELECT 1'); return { ok: true, time: new Date().toISOString() }; });

const WEB_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain', '.woff2': 'font/woff2' };

async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string) {
  if (!existsSync(WEB_DIST)) { res.writeHead(404); res.end('Web app not built. Run: npm run build'); return; }
  let file = path.resolve(WEB_DIST, '.' + decodeURIComponent(urlPath));
  if (!file.startsWith(WEB_DIST)) { res.writeHead(400); res.end(); return; }
  let stat = await fs.stat(file).catch(() => null);
  if (!stat || stat.isDirectory()) { file = path.join(WEB_DIST, 'index.html'); stat = await fs.stat(file); } // SPA fallback
  const ext = path.extname(file);
  const immutable = urlPath.startsWith('/assets/');
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}

export const server = http.createServer(async (req, res) => {
  const started = Date.now();
  securityHeaders(res, config.isProd);
  const url = new URL(req.url || '/', 'http://x');
  const method = (req.method || 'GET').toUpperCase();
  if (url.pathname.startsWith('/api/') && !config.isProd && process.env.LOG_REQUESTS !== '0') {
    res.on('finish', () => console.log(`${method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`));
  }
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return await serveStatic(req, res, url.pathname);
    }
    const m = router.match(method, url.pathname);
    if (!m) throw new HttpError(404, 'Not found');
    const ip = (config.isProd ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '') || req.socket.remoteAddress || '';
    const ctx: Ctx = { req, res, method, path: url.pathname, params: m.params, query: Object.fromEntries(url.searchParams), body: undefined, rawBody: null,
      cookies: parseCookies(req.headers.cookie), ip, user: null };
    // CSRF protection: state-changing requests from the web app must send this header (browsers block it cross-site).
    const isWebhook = url.pathname.startsWith('/api/integrations/samsara/webhook');
    if (!['GET', 'HEAD'].includes(method) && !isWebhook && req.headers['x-fleet-app'] !== '1') throw new HttpError(403, 'Missing app header');
    if (m.route.raw) ctx.rawBody = await readBody(req, config.storage.maxBytes);
    else if (!['GET', 'HEAD'].includes(method)) {
      const buf = await readBody(req, 6 * 1024 * 1024);
      if (buf.length) { try { ctx.body = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); } }
      else ctx.body = {};
    }
    if (!isWebhook) ctx.user = await loadSessionUser(ctx);
    let result: unknown;
    for (const h of m.route.handlers) result = await h(ctx);
    if (!ctx.handled && !res.writableEnded) sendJson(res, 200, result ?? { ok: true });
  } catch (e) {
    const { status, body } = errorToResponse(e);
    if (!res.headersSent) sendJson(res, status, body); else res.end();
  }
});

async function main() {
  await migrate();
  // First start on a new database: create the admin (ADMIN_EMAIL / ADMIN_PASSWORD) + standard PM schedules & checklists.
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM users`);
  if (rows[0].n === 0) {
    if (config.isProd && (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD)) {
      console.error('[server] New database: set ADMIN_EMAIL and ADMIN_PASSWORD so the first admin can be created.');
    } else {
      const { seedBase } = await import('./db/seed.js');
      await seedBase();
      console.log(`[server] First start: admin ${process.env.ADMIN_EMAIL || 'admin@fleet.local'} and standard PM schedules created.`);
    }
  }
  server.listen(config.port, () => console.log(`[server] Fleet App listening on http://localhost:${config.port}`));
  startScheduler();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e); process.exit(1); });
  const shutdown = () => { server.close(); pool.end().finally(() => process.exit(0)); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
