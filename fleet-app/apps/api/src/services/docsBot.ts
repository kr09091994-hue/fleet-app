// Driver documents bot (Telegram). In the linked group people post a driver's license, MVR, PSP report or DOT medical card.
// The AI reads it, finds the driver in the Fleet App (or adds him, for a license), files the document on him and answers in
// the group. For a license it answers with everything needed to order the PSP (FMCSA) and the MVR (StarPoint).
// Railway variable: TELEGRAM_DOCS_BOT_TOKEN. The bot must be an admin of the group (so it sees photos, not only commands).
import crypto from 'node:crypto';
import { audit } from '../lib/audit.js';
import { config } from '../lib/config.js';
import { one, pool, q } from '../lib/db.js';
import { newStorageKey, writeStored } from '../lib/storage.js';
import { aiEnabled, readDriverDoc, type DriverDocRead } from '../integrations/ai.js';
import { publicBase } from '../integrations/telegram.js';

const PSP_URL = 'https://www.psp.fmcsa.dot.gov/';
const STARPOINT_URL = 'https://www.starpointscreening.com/';
const DOC_TYPE: Record<string, string> = { license: 'CDL', mvr: 'MVR', psp: 'PSP report', medical: 'DOT medical card', contract: 'Contract', drug_test: 'Drug test' };
const KIND_NAME: Record<string, string> = { license: "Driver's license", mvr: 'MVR', psp: 'PSP report', medical: 'Medical card', contract: 'Contract', drug_test: 'Drug test' };
const OK_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

export const docsBotEnabled = () => !!config.telegram.docsToken;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

async function tg(method: string, body: Record<string, unknown>) {
  let r: Response | undefined;
  for (let i = 0; i < 3; i++) {
    try {
      r = await fetch(`https://api.telegram.org/bot${config.telegram.docsToken}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      break;
    } catch (e) { if (i === 2) throw e; await new Promise((res) => setTimeout(res, 1500 * (i + 1))); }
  }
  const j: any = await r!.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram (docs bot) ${method}: ${j.description || r!.status}`);
  return j.result;
}
const say = (chatId: number, text: string, extra: Record<string, unknown> = {}) =>
  tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });

let botName: string | null = null;
export async function docsBotUsername() {
  if (!docsBotEnabled()) return null;
  if (!botName) botName = (await tg('getMe', {}).catch(() => null))?.username ?? null;
  return botName;
}

const getS = async (key: string) => (await one(`SELECT value FROM settings WHERE key = $1`, [key]))?.value ?? null;
const setS = (key: string, value: unknown) => q(`INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(value)]);

export async function docsBotStatus() {
  const chat = await getS('tg_docs_chat');
  const counts = await one(`SELECT count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status = 'unmatched')::int AS unmatched,
    count(*) FILTER (WHERE status IN ('new','failed'))::int AS waiting FROM tg_doc_inbox WHERE created_at > now() - interval '30 days'`);
  return { enabled: docsBotEnabled(), ai: aiEnabled(), bot: await docsBotUsername(), chat, code: chat ? null : await getS('tg_docs_link_code'), last_seen: await getS('tg_docs_last'), ...counts };
}
export async function newDocsLinkCode() {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await setS('tg_docs_link_code', code);
  return code;
}
export async function unlinkDocsChat() { await q(`DELETE FROM settings WHERE key = 'tg_docs_chat'`); }

let offset = 0;
export async function pollDocsUpdates() {
  if (!docsBotEnabled()) return;
  const off = Number(await getS('tg_docs_offset')) || offset;
  const updates: any[] = await tg('getUpdates', { offset: off, timeout: 0, allowed_updates: ['message'] });
  const chat = await getS('tg_docs_chat');
  for (const u of updates) {
    offset = u.update_id + 1;
    await setS('tg_docs_offset', offset);
    const m = u.message;
    if (!m?.chat) continue;
    const chatId: number = m.chat.id;
    // The group was upgraded to a supergroup (its id changes): move the link to the new id.
    if (chat && (Number(m.migrate_from_chat_id) === Number(chat.id) || (m.migrate_to_chat_id && Number(chat.id) === chatId))) {
      chat.id = m.migrate_to_chat_id ? Number(m.migrate_to_chat_id) : chatId;
      await setS('tg_docs_chat', chat);
      continue;
    }
    const linked = chat && Number(chat.id) === chatId;
    // What the bot saw last (shown in Settings, to see if photos reach it).
    await setS('tg_docs_last', { at: new Date().toISOString(), chat: m.chat.title || String(chatId), linked: !!linked, what: m.photo ? 'photo' : m.document ? 'file' : m.text ? 'text' : 'other' });
    try {
      // commands: link the group
      if (m.text && m.text.trim().startsWith('/')) {
        const [cmdRaw, ...args] = m.text.trim().split(/\s+/);
        const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
        if (cmd !== '/start' && cmd !== '/help') continue;
        if (linked && !args[0]) { await say(chatId, '✅ This group is linked to the Atlantic Union Fleet App.\nPost a driver\'s license, MVR, PSP report or medical card here — I read it and put it on the driver.'); continue; }
        const code = await getS('tg_docs_link_code');
        if (!args[0] || !code || String(args[0]) !== String(code)) { await say(chatId, '🔒 This bot is private to Atlantic Union.\nTo link this group send <code>/start CODE</code> — the code is in the Fleet App under <b>Settings → Telegram → Driver documents bot</b>.'); continue; }
        const name = m.chat.title || [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || String(chatId);
        await setS('tg_docs_chat', { id: chatId, name, linked_at: new Date().toISOString() });
        await q(`DELETE FROM settings WHERE key = 'tg_docs_link_code'`);
        await say(chatId, '✅ Linked to the Atlantic Union Fleet App!\nPost a driver\'s <b>license</b>, <b>MVR</b>, <b>PSP report</b>, <b>drug test</b>, <b>medical card</b> or <b>contract</b> (photo or PDF). I read it, find the driver and save it on his page.\n<i>If I don\'t answer photos: in @BotFather → Bot Settings → Group Privacy → Turn off, then add me again.</i>');
        continue;
      }
      if (!linked) continue;
      // a reply to one of my "who is this?" messages: the name of the driver
      if (m.text && m.reply_to_message?.from?.is_bot) {
        const row = await one(`SELECT * FROM tg_doc_inbox WHERE chat_id = $1 AND reply_message_id = $2 AND status = 'unmatched'`, [chatId, m.reply_to_message.message_id]);
        if (row) await fileUnmatched(row, m.text, m.message_id);
        continue;
      }
      // a photo or a file
      let fileId: string | null = null, mime = 'image/jpeg', filename = `telegram_${m.message_id}.jpg`;
      if (Array.isArray(m.photo) && m.photo.length) fileId = m.photo[m.photo.length - 1].file_id;
      else if (m.document) {
        mime = String(m.document.mime_type || '').toLowerCase(); filename = m.document.file_name || `telegram_${m.message_id}`;
        if (!OK_MIME.includes(mime)) { if (/heic|heif/.test(mime)) await say(chatId, '📷 Please send iPhone photos as a normal photo (not a file), or as PDF.', { reply_parameters: { message_id: m.message_id } }); continue; }
        fileId = m.document.file_id;
      }
      if (!fileId) continue;
      await q(`INSERT INTO tg_doc_inbox (chat_id, message_id, tg_file_id, mime, filename, caption, from_name) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (chat_id, message_id) DO NOTHING`,
        [chatId, m.message_id, fileId, mime, filename, m.caption || null, [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || null]);
    } catch (e) { console.error('[docs bot]', (e as Error).message); }
  }
  await refreshCards().catch(() => {});
  await recheckHeldBack().catch((e) => console.error('[docs bot] recheck', (e as Error).message));
  await processInbox();
}

/** Documents held back — the driver was not found yet (MVR posted before his license, name spelled another way), or it
 *  did not match his record — are tried again: once he is in the Fleet App / his record is fixed, they save by themselves
 *  and the bot's question in the group is taken away. */
async function recheckHeldBack() {
  const rows = await q(`SELECT * FROM tg_doc_inbox WHERE status = 'unmatched' AND (error IS NULL OR error LIKE 'mismatch:%') AND extracted IS NOT NULL AND file_id IS NOT NULL
                          AND created_at > now() - interval '30 days' ORDER BY created_at LIMIT 10`);
  for (const r of rows) {
    const read: DriverDocRead = r.extracted;
    const driver = await findDriver(read, r.caption);
    if (!driver || (await mismatch(driver.id, read)).length) continue;
    await fileOnDriver(r, read, driver, r.file_id, false);
    if (r.reply_message_id) await removePosted(Number(r.chat_id), Number(r.reply_message_id));
  }
}

async function processInbox() {
  const rows = await q(`SELECT * FROM tg_doc_inbox WHERE status IN ('new','failed') AND tries < 3 AND created_at > now() - interval '2 days' ORDER BY created_at LIMIT 4`);
  for (const r of rows) {
    try { await processOne(r); }
    catch (e) {
      const msg = (e as Error).message;
      console.error('[docs bot] process', msg);
      const left = await one(`UPDATE tg_doc_inbox SET status = 'failed', tries = tries + 1, error = $2, updated_at = now() WHERE id = $1 RETURNING tries`, [r.id, msg.slice(0, 500)]);
      if (left?.tries >= 3) await say(Number(r.chat_id), `⚠️ I could not read this file (${esc(msg.slice(0, 120))}). Please add it in the Fleet App by hand.`, { reply_parameters: { message_id: Number(r.message_id) } }).catch(() => {});
    }
  }
}

async function download(fileId: string): Promise<Buffer> {
  const f = await tg('getFile', { file_id: fileId });
  if (!f?.file_path) throw new Error('Telegram did not give the file');
  const r = await fetch(`https://api.telegram.org/file/bot${config.telegram.docsToken}/${f.file_path}`, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function processOne(r: any) {
  if (!aiEnabled()) throw new Error('AI reader not set up (ANTHROPIC_API_KEY)');
  const data = await download(r.tg_file_id);
  const read = await readDriverDoc(data, r.mime || 'image/jpeg');
  await q(`UPDATE tg_doc_inbox SET kind = $2, extracted = $3, updated_at = now() WHERE id = $1`, [r.id, read.kind, read]);
  if (read.kind === 'other') { await q(`UPDATE tg_doc_inbox SET status = 'skipped', updated_at = now() WHERE id = $1`, [r.id]); return; }
  // keep the file
  const key = newStorageKey(r.filename || 'doc.jpg');
  await writeStored(key, data, r.mime || 'image/jpeg');
  const file = await one(`INSERT INTO files (storage_key, filename, mime_type, size_bytes, status) VALUES ($1,$2,$3,$4,'uploaded') RETURNING id`,
    [key, docFilename(read, r.filename, r.mime), r.mime || 'image/jpeg', data.length]);
  await q(`UPDATE tg_doc_inbox SET file_id = $2 WHERE id = $1`, [r.id, file.id]);
  let driver = await findDriver(read, r.caption);
  let created = false;
  if (!driver && read.kind === 'license' && read.last_name && read.first_name && read.confidence !== 'low') {
    const name = `${read.first_name} ${read.last_name}`.toUpperCase().replace(/\s+/g, ' ').trim();
    driver = await one(`INSERT INTO drivers (name, cdl_number, cdl_state, cdl_class, endorsements, cdl_expiry, dob) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name`,
      [name, read.license_number, read.license_state, read.license_class, read.endorsements, read.license_expires, read.dob]);
    await audit(pool, { user: null, ip: 'telegram' }, 'drivers', driver.id, 'create', null, { name, from: 'Telegram docs bot' });
    created = true;
  }
  if (!driver) {
    const who = [read.first_name, read.last_name].filter(Boolean).join(' ') || 'this driver';
    const sent = await say(Number(r.chat_id), `📄 ${KIND_NAME[read.kind]} read — <b>${esc(who)}</b>, but I could not find him in the Fleet App.\n<b>Reply to this message</b> with his name as it is in the app (or post his license first).`, { reply_parameters: { message_id: Number(r.message_id) } });
    await q(`UPDATE tg_doc_inbox SET status = 'unmatched', reply_message_id = $2, updated_at = now() WHERE id = $1`, [r.id, sent?.message_id ?? null]);
    return;
  }
  // Cross-check: the name matched, but does the rest (license #, date of birth, state) agree with what we have on him?
  if (!created) {
    const bad = await mismatch(driver.id, read);
    if (bad.length) {
      const sent = await say(Number(r.chat_id), `⚠️ <b>${KIND_NAME[read.kind]} — does not match ${esc(driver.name)}</b>\n${bad.map((b) => `• ${b}`).join('\n')}\n\nNot saved. If it really is him, <b>reply to this message</b> with his name to save it anyway. Otherwise post the right file.`,
        { reply_parameters: { message_id: Number(r.message_id), allow_sending_without_reply: true } });
      await q(`UPDATE tg_doc_inbox SET status = 'unmatched', reply_message_id = $2, error = $3, updated_at = now() WHERE id = $1`, [r.id, sent?.message_id ?? null, 'mismatch: ' + bad.join('; ')]);
      return;
    }
  }
  await fileOnDriver(r, read, driver, file.id, created);
}

/** What on the document disagrees with the driver's record (empty = all good). */
async function mismatch(driverId: string, read: DriverDocRead): Promise<string[]> {
  const d = await one(`SELECT cdl_number, cdl_state, dob::text AS dob FROM drivers WHERE id = $1`, [driverId]);
  if (!d) return [];
  const norm = (x: any) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const out: string[] = [];
  if (read.license_number && d.cdl_number && norm(read.license_number) !== norm(d.cdl_number)) out.push(`License # on the file: <code>${esc(read.license_number)}</code> · in the Fleet App: <code>${esc(d.cdl_number)}</code>`);
  if (read.dob && d.dob && read.dob !== d.dob) out.push(`Date of birth on the file: ${us(read.dob)} · in the Fleet App: ${us(d.dob)}`);
  if (read.kind !== 'medical' && read.license_state && d.cdl_state && read.license_state !== d.cdl_state && read.license_number && d.cdl_number && norm(read.license_number) !== norm(d.cdl_number))
    out.push(`State on the file: ${esc(read.license_state)} · in the Fleet App: ${esc(d.cdl_state)}`);
  return out;
}

/** Someone answered "who is this?" with a name. */
async function fileUnmatched(row: any, text: string, replyTo: number) {
  const read: DriverDocRead = row.extracted;
  const driver = await findDriver({ ...read, first_name: null, last_name: null, license_number: null } as any, text);
  if (!driver) { await say(Number(row.chat_id), `❓ No driver named "${esc(text.slice(0, 60))}" in the Fleet App. Check the spelling, or add him in the app first.`, { reply_parameters: { message_id: replyTo } }); return; }
  const question = row.reply_message_id;
  await fileOnDriver(row, read, driver, row.file_id, false);
  if (question) await removePosted(Number(row.chat_id), Number(question));
  await removePosted(Number(row.chat_id), replyTo);
}

function editDistance(a: string, b: string) {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); // swapped letters
  }
  return d[a.length][b.length];
}
const tokens = (s: string | null | undefined) => (s || '').toUpperCase().replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1);
async function findDriver(read: DriverDocRead, extra?: string | null): Promise<{ id: string; name: string } | null> {
  const lic = read.license_number?.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (lic && lic.length >= 5) {
    const d = await one(`SELECT id, name FROM drivers WHERE deleted_at IS NULL AND upper(regexp_replace(coalesce(cdl_number,''), '[^A-Za-z0-9]', '', 'g')) = $1 LIMIT 1`, [lic]);
    if (d) return d;
  }
  const all = await q(`SELECT id, name, dob::text AS dob, status FROM drivers WHERE deleted_at IS NULL`);
  const pick = (list: any[]) => {
    if (list.length > 1 && read.dob) { const byDob = list.filter((d) => d.dob === read.dob); if (byDob.length === 1) return byDob[0]; }
    if (list.length > 1) { const act = list.filter((d) => d.status === 'active'); if (act.length === 1) return act[0]; }
    return list.length === 1 ? list[0] : null;
  };
  const want = [...tokens(read.first_name).slice(0, 1), ...tokens(read.last_name)];
  if (want.length >= 2) {
    const hit = pick(all.filter((d: any) => { const have = new Set(tokens(d.name)); return want.every((t) => have.has(t)); }));
    if (hit) return { id: hit.id, name: hit.name };
  }
  // Same person, name typed a bit differently in the app (ZAFAR EGAMBERIDEV vs ZAFARBEK EGAMBERDIEV):
  // first name starts the same way and the last name is off by a letter or two. Only drivers with no other license on file.
  if (want.length >= 2) {
    const first = want[0], lasts = want.slice(1);
    const near = (a: string, b: string) => a.length >= 5 && b.length >= 5 && editDistance(a, b) <= 2;
    const all2 = await q(`SELECT id, name, dob::text AS dob, status, cdl_number FROM drivers WHERE deleted_at IS NULL`);
    const hit = pick(all2.filter((d: any) => {
      if (d.cdl_number && lic && d.cdl_number.toUpperCase().replace(/[^A-Z0-9]/g, '') !== lic) return false;
      if (d.dob && read.dob && d.dob !== read.dob) return false;
      const t = tokens(d.name);
      const firstOk = t.some((x) => x.length >= 4 && first.length >= 4 && (x.startsWith(first) || first.startsWith(x)));
      const lastOk = lasts.every((l) => t.some((x) => x === l || near(x, l)));
      return firstOk && lastOk;
    }));
    if (hit) return { id: hit.id, name: hit.name };
  }
  const words = new Set(tokens(extra));
  if (words.size) {
    const hit = pick(all.filter((d: any) => { const t = tokens(d.name); return t.length >= 1 && t.every((x) => words.has(x)); }));
    if (hit) return { id: hit.id, name: hit.name };
  }
  return null;
}

function docFilename(read: DriverDocRead, orig: string | null, mime: string | null) {
  const ext = mime === 'application/pdf' ? '.pdf' : mime === 'image/png' ? '.png' : '.jpg';
  const who = [read.first_name, read.last_name].filter(Boolean).join(' ').replace(/[^\w\s-]/g, '').trim();
  return `${DOC_TYPE[read.kind] || 'Document'}${who ? ' - ' + who : ''}${read.report_date ? ' ' + read.report_date : ''}${ext}` || orig || `document${ext}`;
}

const us = (d: string | null) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : '—');

async function fileOnDriver(r: any, read: DriverDocRead, driver: { id: string; name: string }, fileId: string | null, created: boolean) {
  const expires = read.kind === 'license' ? read.license_expires : read.kind === 'medical' ? read.medical_expires : null;
  const notes = [read.summary, ...read.items, 'From the Telegram docs group'].filter(Boolean).join('\n');
  const doc = await one(`INSERT INTO documents (owner_type, owner_id, doc_type, number, issued_at, expires_at, file_id, notes, share_token) VALUES ('driver',$1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [driver.id, DOC_TYPE[read.kind], read.kind === 'license' ? read.license_number : null, read.report_date, expires, fileId, notes, fileId ? crypto.randomBytes(18).toString('base64url') : null]);
  if (fileId) await q(`UPDATE files SET linked_type = 'document', linked_id = $2 WHERE id = $1`, [fileId, doc.id]);
  if (read.kind === 'license') {
    await q(`UPDATE drivers SET cdl_number = COALESCE($2, cdl_number), cdl_state = COALESCE($3, cdl_state), cdl_class = COALESCE($4, cdl_class),
      endorsements = COALESCE($5, endorsements), cdl_expiry = COALESCE($6, cdl_expiry), dob = COALESCE($7, dob), updated_at = now() WHERE id = $1`,
      [driver.id, read.license_number, read.license_state, read.license_class, read.endorsements, read.license_expires, read.dob]);
  }
  if (read.kind === 'medical' && read.medical_expires) await q(`UPDATE drivers SET medical_expiry = $2, updated_at = now() WHERE id = $1`, [driver.id, read.medical_expires]);
  await q(`UPDATE tg_doc_inbox SET status = 'done', driver_id = $2, document_id = $3, updated_at = now() WHERE id = $1`, [r.id, driver.id, doc.id]);

  await updateCard(r, read, driver, created);
}

/** Latest document of each kind on the driver, with its summary line. */
async function driverPapers(driverId: string) {
  const rows = await q(`SELECT d.doc_type, d.issued_at::text AS issued, d.expires_at::text AS expires, d.notes, d.created_at, d.share_token,
      (SELECT i.extracted FROM tg_doc_inbox i WHERE i.document_id = d.id LIMIT 1) AS extracted FROM documents d
    WHERE d.owner_type = 'driver' AND d.owner_id = $1 AND d.deleted_at IS NULL ORDER BY COALESCE(d.issued_at, d.created_at::date) DESC, d.created_at DESC`, [driverId]);
  const pick = (types: string[]) => rows.find((x: any) => types.includes(x.doc_type)) || null;
  return { mvr: pick(['MVR', 'MVR review']), psp: pick(['PSP report', 'PSP']), medical: pick(['DOT medical card']), contract: pick(['Contract']), drug: pick(['Drug test', 'Pre-employment drug test']) };
}
/** Link behind the ✅ button: opens that one PDF, no login needed (the link itself is the key). */
const docLink = (token: string) => `${publicBase()}/api/public/docs/${token}`;
/** Short, clean result line for the card, e.g. "1 crash · 2 inspections · 2 out-of-service". */
function shortResult(kind: 'mvr' | 'psp', x: any): { text: string; bad: boolean } | null {
  if (!x) return null;
  const n = (v: any) => (v == null ? null : Number(v));
  const pl = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
  if (kind === 'psp') {
    const c = n(x.crashes), i = n(x.inspections), o = n(x.oos);
    if (c == null && i == null && o == null) return null;
    const parts = [c != null ? (c ? pl(c, 'crash', 'crashes') : 'no crashes') : '', i != null ? pl(i, 'inspection', 'inspections') : '', o ? pl(o, 'out-of-service', 'out-of-service') : ''].filter(Boolean);
    return { text: parts.join(' · '), bad: (c ?? 0) > 0 || (o ?? 0) > 0 };
  }
  const v = n(x.violations), a = n(x.accidents), st = x.license_status ? String(x.license_status) : null;
  if (v == null && a == null && !st) return null;
  const bad = (v ?? 0) > 0 || (a ?? 0) > 0 || (!!st && !/valid/i.test(st));
  const parts = [st ? st.toUpperCase() : '', v != null ? (v ? pl(v, 'violation', 'violations') : 'no violations') : '', a != null ? (a ? pl(a, 'accident', 'accidents') : 'no accidents') : ''].filter(Boolean);
  return { text: parts.join(' · '), bad };
}
const firstLine = (notes?: string | null) => (notes || '').split('\n').find((l) => l && l !== 'From the Telegram docs group') || '';

/** The driver's card in the group: one tidy message per driver (the license reply). It is edited when his MVR, PSP,
 *  medical card or contract comes in: the "Order" button turns into ✅ and a short line shows what the report says. */
async function cardFor(driver: { id: string; name: string }, read: DriverDocRead | null, created: boolean) {
  const d = await one(`SELECT name, cdl_number, cdl_state, cdl_class, cdl_expiry::text AS exp, dob::text AS dob, medical_expiry::text AS med FROM drivers WHERE id = $1`, [driver.id]);
  const unit = await one(`SELECT e.unit_number FROM open_trips ot JOIN equipment e ON e.id = ot.equipment_id WHERE ot.driver_id = $1 LIMIT 1`, [driver.id]).catch(() => null);
  const p = await driverPapers(driver.id);
  const soon = (x?: string | null) => x && Date.parse(x) < Date.now() + 30 * 864e5;
  const res = { psp: shortResult('psp', p.psp?.extracted), mvr: shortResult('mvr', p.mvr?.extracted) };
  const line = (emoji: string, name: string, doc: any, r: { text: string; bad: boolean } | null) => doc
    ? `✅ <b>${name}</b> · ${us(doc.issued || String(doc.created_at).slice(0, 10))}${r ? ` — ${esc(r.text)}` : ''}${doc.issued && Date.parse(doc.issued) < Date.now() - 30 * 864e5 ? ' · <i>old report</i>' : ''}`
    : `${emoji} <b>${name}</b> — not yet`;
  const text = `🪪 <b>${esc(d?.name || driver.name)}</b>${unit?.unit_number ? ` · unit <b>${esc(unit.unit_number)}</b>` : ''}${created ? ' · 🆕 added to the Fleet App' : ''}\n\n`
    + `Date of birth: <code>${us(d?.dob ?? read?.dob ?? null)}</code>\n`
    + `License #: <code>${esc(d?.cdl_number ?? read?.license_number ?? '—')}</code>\n`
    + `State: <code>${esc(d?.cdl_state ?? read?.license_state ?? '—')}</code>${d?.cdl_class ? ` · Class ${esc(d.cdl_class)}` : ''}\n`
    + `License expires: ${us(d?.exp ?? null)}${soon(d?.exp) ? ' ⚠️' : ''}\n\n`
    + `${line('🔎', 'PSP', p.psp, res.psp)}\n${line('📋', 'MVR', p.mvr, res.mvr)}`
    + (p.medical ? `\n✅ <b>Medical card</b> · expires ${us(p.medical.expires)}${soon(p.medical.expires) ? ' ⚠️' : ''}` : '')
    + (p.drug ? `\n✅ <b>Drug test</b> · ${us(p.drug.issued || String(p.drug.created_at).slice(0, 10))}${p.drug.extracted?.test_result ? ` — ${esc(p.drug.extracted.test_result)}` : ''}` : '')
    + (p.contract ? `\n✅ <b>Contract</b> · ${us(p.contract.issued || String(p.contract.created_at).slice(0, 10))}` : '')
    + (read?.confidence === 'low' ? '\n\n⚠️ <i>The photo was hard to read — please check the numbers.</i>' : '')
    + (!p.psp || !p.mvr ? '\n\n<i>Tap a line to copy it. Post the PDF here when it comes.</i>' : '');
  const open = `${publicBase()}/drivers/${driver.id}`;
  const buttons = [[
    p.psp ? { text: '✅ PSP', url: p.psp.share_token ? docLink(p.psp.share_token) : open } : { text: '🔎 Order PSP (FMCSA)', url: PSP_URL },
    p.mvr ? { text: '✅ MVR', url: p.mvr.share_token ? docLink(p.mvr.share_token) : open } : { text: '📋 Order MVR (StarPoint)', url: STARPOINT_URL },
  ], [{ text: '👤 Open in Fleet App', url: open }]];
  return { text, reply_markup: { inline_keyboard: buttons }, complete: !!(p.psp && p.mvr) };
}

/** Take the posted file out of the group once it is saved in the Fleet App (works when the bot has the
 *  "Delete messages" right; otherwise the file just stays). */
const removePosted = (chatId: number, messageId: number) => tg('deleteMessage', { chat_id: chatId, message_id: messageId }).then(() => true).catch(() => false);

async function updateCard(r: any, read: DriverDocRead, driver: { id: string; name: string }, created: boolean) {
  const chatId = Number(r.chat_id), msgId = Number(r.message_id);
  if (read.kind === 'license') {
    // the license photo stays; the card goes right under it (as a reply). An older license photo of him goes away.
    const prev = await one(`SELECT license_message_id FROM tg_doc_cards WHERE chat_id = $1 AND driver_id = $2`, [chatId, driver.id]);
    if (prev?.license_message_id && Number(prev.license_message_id) !== msgId) await removePosted(chatId, Number(prev.license_message_id));
    await q(`INSERT INTO tg_doc_cards (chat_id, driver_id, message_id, license_message_id) VALUES ($1,$2,0,$3)
      ON CONFLICT (chat_id, driver_id) DO UPDATE SET license_message_id = EXCLUDED.license_message_id`, [chatId, driver.id, msgId]);
    await showCard(chatId, driver, read, created, true);
  } else {
    await showCard(chatId, driver, null, created);
    // MVR / PSP / medical / contract: the file is now in the Fleet App, take it out of the group (or 👌 if the bot may not delete)
    if (!(await removePosted(chatId, msgId))) await tg('setMessageReaction', { chat_id: chatId, message_id: msgId, reaction: [{ type: 'emoji', emoji: '👌' }] }).catch(() => {});
  }
  await q(`UPDATE tg_doc_inbox SET reply_message_id = (SELECT message_id FROM tg_doc_cards WHERE chat_id = $2 AND driver_id = $3) WHERE id = $1`, [r.id, chatId, driver.id]);
}

/** Keep exactly one card per driver in the group, right under his license photo: edit it if it is there; otherwise post a
 *  new one and delete the old one. When both the MVR and PSP are done, the license photo is removed (the card stays). */
async function showCard(chatId: number, driver: { id: string; name: string }, read: DriverDocRead | null, created: boolean, fresh = false) {
  const card = await cardFor(driver, read, created);
  const old = await one(`SELECT message_id, license_message_id FROM tg_doc_cards WHERE chat_id = $1 AND driver_id = $2`, [chatId, driver.id]);
  let ok = false;
  // a new license photo: post the card under it (and drop the old card); otherwise edit the card in place
  if (old?.message_id && !fresh) {
    ok = await tg('editMessageText', { chat_id: chatId, message_id: Number(old.message_id), text: card.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: card.reply_markup })
      .then(() => true).catch((e) => /not modified/i.test((e as Error).message));
  }
  if (ok) await q(`UPDATE tg_doc_cards SET updated_at = now(), refreshed = true WHERE chat_id = $1 AND driver_id = $2`, [chatId, driver.id]);
  else {
    const sent = await say(chatId, card.text, { reply_markup: card.reply_markup,
      ...(old?.license_message_id ? { reply_parameters: { message_id: Number(old.license_message_id), allow_sending_without_reply: true } } : {}) });
    await q(`INSERT INTO tg_doc_cards (chat_id, driver_id, message_id, refreshed) VALUES ($1,$2,$3,true) ON CONFLICT (chat_id, driver_id) DO UPDATE SET message_id = EXCLUDED.message_id, updated_at = now(), refreshed = true`,
      [chatId, driver.id, sent.message_id]);
    if (old?.message_id && Number(old.message_id) !== sent.message_id) await removePosted(chatId, Number(old.message_id));
  }
  // both reports in: the license photo is not needed in the group any more
  if (old?.license_message_id && card.complete) {
    await removePosted(chatId, Number(old.license_message_id));
    await q(`UPDATE tg_doc_cards SET license_message_id = NULL WHERE chat_id = $1 AND driver_id = $2`, [chatId, driver.id]);
  }
}

/** Two driver records were the same person and got merged: keep one card in the group (the kept driver's), redrawn. */
export async function mergeDriverCards(fromId: string, toId: string) {
  const rows = await q(`SELECT * FROM tg_doc_cards WHERE driver_id = $1`, [fromId]);
  for (const c of rows) {
    const keep = await one(`SELECT * FROM tg_doc_cards WHERE chat_id = $1 AND driver_id = $2`, [c.chat_id, toId]);
    if (keep) {
      if (c.message_id) await removePosted(Number(c.chat_id), Number(c.message_id));
      if (c.license_message_id && !keep.license_message_id) await q(`UPDATE tg_doc_cards SET license_message_id = $3 WHERE chat_id = $1 AND driver_id = $2`, [c.chat_id, toId, c.license_message_id]);
      await q(`DELETE FROM tg_doc_cards WHERE chat_id = $1 AND driver_id = $2`, [c.chat_id, fromId]);
    } else {
      await q(`UPDATE tg_doc_cards SET driver_id = $3 WHERE chat_id = $1 AND driver_id = $2`, [c.chat_id, fromId, toId]);
    }
  }
  const to = await one(`SELECT id, name FROM drivers WHERE id = $1`, [toId]);
  if (!to) return;
  for (const c of await q(`SELECT chat_id FROM tg_doc_cards WHERE driver_id = $1`, [toId]))
    await showCard(Number(c.chat_id), to, null, false).catch((e) => console.error('[docs bot] merge card', (e as Error).message));
}

/** Once after an update: redraw the cards so they all have the newest look. */
let refreshedOnce = false;
async function refreshCards() {
  if (refreshedOnce) return;
  refreshedOnce = true;
  const rows = await q(`SELECT c.chat_id, c.driver_id, d.name FROM tg_doc_cards c JOIN drivers d ON d.id = c.driver_id WHERE NOT c.refreshed AND c.updated_at > now() - interval '30 days' LIMIT 50`);
  for (const r of rows) await showCard(Number(r.chat_id), { id: r.driver_id, name: r.name }, null, false).catch((e) => console.error('[docs bot] refresh', (e as Error).message));
}
