import { post } from './api';

/** Shrink photos on the phone before upload (max 1600px, JPEG ~80%) so uploads are fast on 4G. */
export async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/heic' || file.type === 'image/heif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.8));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

/** Upload a file and return its id. Works with local storage (server) or S3/R2 (pre-signed URL). */
export async function uploadFile(file: File | Blob, filename?: string): Promise<{ id: string; filename: string }> {
  const name = filename || (file instanceof File ? file.name : 'upload.jpg');
  const blob = file instanceof File && file.type.startsWith('image/') ? await compressImage(file) : file;
  const type = blob.type || 'application/octet-stream';
  const finalName = type === 'image/jpeg' && !/\.jpe?g$/i.test(name) ? name.replace(/\.[^.]+$/, '') + '.jpg' : name;
  const meta = await post<{ id: string; upload_url: string; headers: Record<string, string> }>('/api/files', { filename: finalName, mime_type: type, size_bytes: blob.size });
  const res = await fetch(meta.upload_url, { method: 'PUT', body: blob, headers: { ...meta.headers, ...(meta.upload_url.startsWith('/') ? { 'X-Fleet-App': '1' } : {}) }, credentials: meta.upload_url.startsWith('/') ? 'same-origin' : 'omit' });
  if (!res.ok) throw new Error('Upload failed. Try again.');
  if (!meta.upload_url.startsWith('/')) await post(`/api/files/${meta.id}/complete`);
  return { id: meta.id, filename: finalName };
}

export async function fileUrl(id: string): Promise<string> {
  const r = await fetch(`/api/files/${id}`, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('File not available');
  return (await r.json()).url;
}
