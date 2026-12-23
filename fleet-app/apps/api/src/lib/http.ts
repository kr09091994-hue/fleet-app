// Small, dependency-free HTTP router: routing, JSON bodies, cookies, errors, security headers, rate limits.
import http from 'node:http';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}
export const badRequest = (m: string, d?: unknown) => new HttpError(400, m, d);
export const forbidden = (m = 'You do not have permission to do this.') => new HttpError(403, m);
export const notFound = (m = 'Not found') => new HttpError(404, m);
export const conflict = (m: string, d?: unknown) => new HttpError(409, m, d);

export type SessionUser = { id: string; name: string; email: string | null; phone: string | null; roles: string[]; driverId: string | null; sessionId: string; perms?: Set<string> };

export type Ctx = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;
  rawBody: Buffer | null;
  cookies: Record<string, string>;
  ip: string;
  user: SessionUser | null;
  /** set to true when a handler has already written the response */
  handled?: boolean;
};

export type Handler = (ctx: Ctx) => Promise<unknown> | unknown;

type Route = { method: string; re: RegExp; keys: string[]; handlers: Handler[]; raw: boolean };

export class Router {
  routes: Route[] = [];
  add(method: string, path: string, handlers: Handler[], raw = false) {
    const keys: string[] = [];
    const re = new RegExp('^' + path.replace(/\/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, handlers, raw });
  }
  get(p: string, ...h: Handler[]) { this.add('GET', p, h); }
  post(p: string, ...h: Handler[]) { this.add('POST', p, h); }
  patch(p: string, ...h: Handler[]) { this.add('PATCH', p, h); }
  put(p: string, ...h: Handler[]) { this.add('PUT', p, h); }
  delete(p: string, ...h: Handler[]) { this.add('DELETE', p, h); }
  /** route that receives the raw request body (webhooks, file uploads) */
  raw(method: string, p: string, ...h: Handler[]) { this.add(method, p, h, true); }
  match(method: string, path: string) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = path.match(r.re);
      if (m) {
        const params: Record<string, string> = {};
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
        return { route: r, params };
      }
    }
    return null;
  }
}

export function parseCookies(h?: string) {
  const out: Record<string, string> = {};
  (h || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

export function setCookie(res: http.ServerResponse, name: string, value: string, opts: { maxAgeSec?: number; secure: boolean }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (opts.secure) parts.push('Secure');
  if (opts.maxAgeSec !== undefined) parts.push(`Max-Age=${opts.maxAgeSec}`);
  const prev = res.getHeader('Set-Cookie');
  const list = Array.isArray(prev) ? prev : prev ? [String(prev)] : [];
  res.setHeader('Set-Cookie', [...list, parts.join('; ')]);
}

export function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function sendJson(res: http.ServerResponse, status: number, data: unknown) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

export function securityHeaders(res: http.ServerResponse, isProd: boolean) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

// Simple in-memory fixed-window rate limiter (per process). Good enough for a single-instance app.
const buckets = new Map<string, { count: number; reset: number }>();
export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { count: 1, reset: now + windowMs }); return; }
  b.count++;
  if (b.count > max) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60_000).unref();

export function errorToResponse(e: unknown): { status: number; body: any } {
  if (e instanceof HttpError) return { status: e.status, body: { error: e.message, details: e.details } };
  if (e instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const i of e.issues) fields[i.path.join('.') || '_'] = i.message;
    return { status: 400, body: { error: 'Please check the highlighted fields.', fields } };
  }
  const pgErr = e as { code?: string; constraint?: string; message?: string };
  if (pgErr?.code === '23505') return { status: 409, body: { error: 'A record with these details already exists.', constraint: pgErr.constraint } };
  if (pgErr?.code === '23503') return { status: 400, body: { error: 'A linked record was not found.', constraint: pgErr.constraint } };
  if (pgErr?.code === '23514') return { status: 400, body: { error: 'One of the values is not allowed.', constraint: pgErr.constraint } };
  if (pgErr?.code === '22P02') return { status: 400, body: { error: 'Invalid value or ID format.' } };
  console.error('[error]', e);
  return { status: 500, body: { error: 'Something went wrong on the server. It has been logged.' } };
}
