// File storage. Production: any S3-compatible private bucket (AWS S3, Cloudflare R2, Backblaze B2...)
// using short-lived pre-signed URLs (AWS Signature V4, no SDK needed). Development: local disk.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (k: Buffer | string, d: string) => crypto.createHmac('sha256', k).update(d).digest();
const sha = (d: string) => crypto.createHash('sha256').update(d).digest('hex');

export function presignS3(method: 'GET' | 'PUT', key: string, expiresSec = 600, extra: Record<string, string> = {}) {
  const s = config.storage;
  const endpoint = new URL(s.s3Endpoint);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${s.s3Region}/s3/aws4_request`;
  const canonicalUri = '/' + [s.s3Bucket, ...key.split('/')].map(enc).join('/');
  const params: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${s.s3AccessKey}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSec),
    'X-Amz-SignedHeaders': 'host',
    ...extra,
  };
  const qs = Object.keys(params).sort().map((k) => `${enc(k)}=${enc(params[k])}`).join('&');
  const canonical = [method, canonicalUri, qs, `host:${endpoint.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha(canonical)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac('AWS4' + s.s3SecretKey, day), s.s3Region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(toSign).digest('hex');
  return `${endpoint.origin}${canonicalUri}?${qs}&X-Amz-Signature=${signature}`;
}

export function newStorageKey(filename: string) {
  const ext = path.extname(filename).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
  const d = new Date();
  return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}${ext}`;
}

export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf', 'text/csv'];

/** Where the browser should PUT the file bytes. */
export function uploadUrl(fileId: string, key: string, mime: string) {
  if (config.storage.driver === 's3') return presignS3('PUT', key, 900);
  return `/api/files/${fileId}/content`;
}

/** Short-lived URL to view/download a file. */
export function downloadUrl(fileId: string, key: string, filename: string) {
  if (config.storage.driver === 's3') {
    return presignS3('GET', key, 600, { 'response-content-disposition': `inline; filename="${filename.replace(/"/g, '')}"` });
  }
  return `/api/files/${fileId}/content`;
}

function localPath(key: string) {
  const base = path.resolve(config.storage.localDir);
  const p = path.resolve(base, key);
  if (!p.startsWith(base + path.sep)) throw new Error('bad key');
  return p;
}
export async function writeLocal(key: string, data: Buffer) {
  const p = localPath(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, data);
}
export async function readLocal(key: string) {
  return fs.readFile(localPath(key));
}
/** Save bytes made on the server (not uploaded by a browser) to whichever storage is in use. */
export async function writeStored(key: string, data: Buffer, mime: string) {
  if (config.storage.driver === 's3') {
    const r = await fetch(presignS3('PUT', key, 300), { method: 'PUT', headers: { 'Content-Type': mime }, body: data });
    if (!r.ok) throw new Error(`storage ${r.status}`);
    return;
  }
  await writeLocal(key, data);
}
/** Read a stored file's bytes from whichever storage is in use. */
export async function readStored(key: string): Promise<Buffer> {
  if (config.storage.driver === 's3') {
    const r = await fetch(presignS3('GET', key, 300));
    if (!r.ok) throw new Error(`storage ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  return readLocal(key);
}
