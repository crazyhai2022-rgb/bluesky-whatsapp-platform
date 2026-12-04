import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, rand } from './util.js';
import { DATA_DIR } from './crypto.js';

const GRAPH = `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || 'v21.0'}`;

/** Test mode: tokens that start with MOCK (or WA_MOCK=1) never touch Meta. */
export const isMock = (cfg) => process.env.WA_MOCK === '1' || String(cfg?.access_token || '').startsWith('MOCK');

async function graph(cfg, method, pathname, { body, query } = {}) {
  const url = new URL(`${GRAPH}/${pathname}`);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${cfg.access_token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new HttpError(502, `Could not reach WhatsApp Cloud API (${e.cause?.code || e.message}). Check your server's internet access.`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const er = json.error || {};
    throw new HttpError(502, `WhatsApp API: ${er.error_user_msg || er.message || res.statusText}`, { code: er.code, subcode: er.error_subcode, type: er.type });
  }
  return json;
}

export async function verifyConnection(cfg) {
  if (isMock(cfg)) {
    return { display_phone: '+91 90000 00000', verified_name: 'Test Business (sandbox)', quality_rating: 'GREEN', mock: true };
  }
  if (!cfg.access_token || !cfg.phone_number_id) throw new HttpError(400, 'Access Token and Phone Number ID are required');
  const phone = await graph(cfg, 'GET', cfg.phone_number_id, { query: { fields: 'display_phone_number,verified_name,quality_rating,code_verification_status' } });
  if (cfg.business_account_id) {
    // confirms the token can also read the WABA (needed for templates)
    await graph(cfg, 'GET', cfg.business_account_id, { query: { fields: 'id,name' } });
  }
  return { display_phone: phone.display_phone_number, verified_name: phone.verified_name, quality_rating: phone.quality_rating };
}

/** Business-initiated messaging limit (unique customers per 24h), e.g. "TIER_250", "TIER_2K". Null when Meta does not say. */
export async function messagingLimit(cfg) {
  if (isMock(cfg)) return 'TIER_250';
  try {
    const r = await graph(cfg, 'GET', cfg.phone_number_id, { query: { fields: 'whatsapp_business_manager_messaging_limit' } });
    const v = r.whatsapp_business_manager_messaging_limit;
    return typeof v === 'string' ? v : null;
  } catch { return null; }
}

// Meta downloads header pictures/videos itself and gives up quickly ("server hosting media content did not respond back in time").
// So we open the link once first (warms the host's cache), and if Meta still times out we try again a couple of times.
const mediaLinks = (o, out = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'link' && typeof v === 'string') out.push(v); else mediaLinks(v, out); } return out; };
const warmed = new Map(); // links we already opened in the last 10 minutes: no need to open them again before every send
const TIMEOUT_ERR = /did not respond back in time|media upload error|131053|timed? ?out/i;
export async function sendRaw(cfg, to, payload) {
  if (isMock(cfg)) return { id: 'wamid.MOCK' + rand(10), mock: true };
  payload = await useMediaIds(cfg, payload); // template / button header pictures uploaded here go to Meta directly too
  const links = mediaLinks(payload), cold = links.filter((u) => !(warmed.get(u) > Date.now() - 600000));
  await Promise.all(cold.map(async (u) => { try { const r = await fetch(u, { signal: AbortSignal.timeout(10000) }); await r.arrayBuffer(); if (r.ok) warmed.set(u, Date.now()); } catch { /* Meta will report it */ } }));
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await graph(cfg, 'POST', `${cfg.phone_number_id}/messages`, { body: { messaging_product: 'whatsapp', to, ...payload } });
      return { id: r.messages?.[0]?.id };
    } catch (e) {
      lastErr = e;
      if (!links.length || !TIMEOUT_ERR.test(String(e.message))) break;
      await new Promise((ok) => setTimeout(ok, 2500));
    }
  }
  throw lastErr;
}
export const sendText = (cfg, to, body, extra) => sendRaw(cfg, to, { type: 'text', text: { body, preview_url: true }, ...extra });
/** React to a message with an emoji; an empty string takes the reaction away. */
export const sendReaction = (cfg, to, messageId, emoji) => sendRaw(cfg, to, { type: 'reaction', reaction: { message_id: messageId, emoji } });
// Meta fetches media itself, so the link must be a full https:// address (uploads are stored as /uploads/…)
export const absUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}${String(u || '').startsWith('/') ? '' : '/'}${u || ''}`);
/** Tap-to-reply buttons (up to 3) or a list menu (up to 10 rows). `p` = { subtype:'buttons'|'list', buttons, button, sections, media } */
export function sendInteractive(cfg, to, body, p) {
  const text = String(body || ' ').slice(0, 1024);
  let interactive;
  if (p.subtype === 'list') {
    interactive = { type: 'list', body: { text }, action: { button: String(p.button || 'Select').slice(0, 20), sections: p.sections.map((s) => ({ ...(s.title ? { title: s.title.slice(0, 24) } : {}), rows: s.rows.map((r) => ({ id: r.id, title: r.title.slice(0, 24), ...(r.description ? { description: r.description.slice(0, 72) } : {}) })) })) } };
  } else {
    interactive = { type: 'button', body: { text }, action: { buttons: p.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })) } };
    if (p.media?.url) interactive.header = { type: p.media.type, [p.media.type]: { link: absUrl(p.media.url) } };
  }
  return sendRaw(cfg, to, { type: 'interactive', interactive });
}

// Files uploaded here are handed to Meta directly (media id). With only a link Meta has to download them from our host later,
// and when that is slow or blocked the message is accepted but never reaches the phone.
const MEDIA_TYPES = { '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };
const mediaIds = new Map(); // same file for many customers (bot, flow): upload once a day
const localUpload = (link) => {
  const m = String(link || '').match(/\/uploads\/([\w.-]+)(?:\?.*)?$/);
  const file = m && path.join(DATA_DIR, 'uploads', path.basename(m[1]));
  return file && fs.existsSync(file) ? file : null;
};
export async function uploadMedia(cfg, file) {
  const ext = path.extname(file).toLowerCase(), type = MEDIA_TYPES[ext];
  if (!type) throw new HttpError(400, `WhatsApp does not accept ${ext.slice(1).toUpperCase()} files here. Use JPG, PNG, MP4 or PDF`);
  const key = `${cfg.phone_number_id}:${file}`, hit = mediaIds.get(key);
  if (hit && hit.until > Date.now()) return hit.id;
  if (uploading.has(key)) return uploading.get(key);
  const job = postMedia(cfg, file, type, ext, key).finally(() => uploading.delete(key));
  uploading.set(key, job);
  return job;
}
const uploading = new Map();
async function postMedia(cfg, file, type, ext, key) {
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('type', type);
  form.set('file', new Blob([fs.readFileSync(file)], { type }), `file${ext}`);
  let res;
  try {
    res = await fetch(`${GRAPH}/${cfg.phone_number_id}/media`, { method: 'POST', headers: { Authorization: `Bearer ${cfg.access_token}` }, body: form, signal: AbortSignal.timeout(60000) });
  } catch (e) { throw new HttpError(502, `Could not upload the file to WhatsApp (${e.cause?.code || e.message})`); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.id) throw new HttpError(502, `WhatsApp could not accept the file: ${json.error?.error_user_msg || json.error?.message || res.statusText}`, { code: json.error?.code });
  mediaIds.set(key, { id: json.id, until: Date.now() + 86400000 });
  return json.id;
}
async function useMediaIds(cfg, o) {
  if (!o || typeof o !== 'object') return o;
  if (Array.isArray(o)) return Promise.all(o.map((x) => useMediaIds(cfg, x)));
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (['image', 'video', 'document'].includes(k) && v?.link && localUpload(v.link)) {
      const { link, ...rest } = v;
      try { out[k] = { id: await uploadMedia(cfg, localUpload(link)), ...rest }; continue; } catch { /* keep the link: Meta then reports what is wrong */ }
    }
    out[k] = await useMediaIds(cfg, v);
  }
  return out;
}
export async function sendMedia(cfg, to, kind, link, caption, extra, voice) {
  const file = !isMock(cfg) && localUpload(link);
  const media = file ? { id: await uploadMedia(cfg, file) } : { link: absUrl(link) };
  if (caption && kind !== 'audio') media.caption = caption;
  if (voice && kind === 'audio') media.voice = true; // OGG/Opus recording: shown as a voice note, not a file
  if (kind === 'document') media.filename = `document${path.extname(String(link).split('?')[0]) || '.pdf'}`;
  return sendRaw(cfg, to, { type: kind, [kind]: media, ...extra });
}

/** Build the "components" array for a template send, from stored template + variable values. */
export function buildComponents(tpl, vars = []) {
  const comps = [];
  if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tpl.header_type) && tpl.header_media_url) {
    const k = tpl.header_type.toLowerCase();
    comps.push({ type: 'header', parameters: [{ type: k, [k]: { link: absUrl(tpl.header_media_url) } }] });
  }
  if (vars.length) comps.push({ type: 'body', parameters: vars.map((v) => ({ type: 'text', text: String(v ?? '') || '-' })) });
  return comps;
}
export const sendTemplate = (cfg, to, tpl, vars) =>
  sendRaw(cfg, to, { type: 'template', template: { name: tpl.name, language: { code: tpl.language }, components: buildComponents(tpl, vars) } });

export const countVars = (text) => { const m = String(text || '').match(/\{\{(\d+)\}\}/g) || []; return m.length ? Math.max(...m.map((x) => +x.replace(/\D/g, ''))) : 0; };
export const fillTemplate = (text, vars) => String(text || '').replace(/\{\{(\d+)\}\}/g, (_, n) => vars[n - 1] ?? '');

/* ---------- templates ---------- */
export async function fetchTemplates(cfg) {
  if (isMock(cfg)) return null; // caller keeps local templates and simulates status movement
  if (!cfg.business_account_id) throw new HttpError(400, 'Messaging Account ID is required to sync templates');
  const out = [];
  let next = `${cfg.business_account_id}/message_templates`;
  let query = { limit: '100', fields: 'id,name,status,category,language,components,rejected_reason' };
  for (let i = 0; i < 10 && next; i++) {
    const r = await graph(cfg, 'GET', next, { query });
    out.push(...(r.data || []));
    const n = r.paging?.next;
    if (!n) break;
    const u = new URL(n);
    next = u.pathname.replace(/^\/v[\d.]+\//, '');
    query = Object.fromEntries(u.searchParams);
    delete query.access_token;
  }
  return out;
}

export function metaToLocal(t) {
  const get = (type) => (t.components || []).find((c) => c.type === type);
  const h = get('HEADER'), b = get('BODY'), f = get('FOOTER'), bt = get('BUTTONS');
  return {
    name: t.name, language: t.language, category: t.category, status: t.status, meta_template_id: t.id,
    rejection_reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null,
    header_type: h ? h.format : 'NONE', header_text: h?.format === 'TEXT' ? h.text : null,
    header_media_url: h?.example?.header_handle?.[0] || null,
    body: b?.text || '', footer: f?.text || null,
    buttons: JSON.stringify((bt?.buttons || []).map((x) => ({ type: x.type, text: x.text, url: x.url, phone_number: x.phone_number }))),
  };
}

export async function submitTemplate(cfg, tpl) {
  if (isMock(cfg)) return { id: 'MOCK' + rand(6), status: 'PENDING' };
  if (!cfg.business_account_id) throw new HttpError(400, 'Messaging Account ID is required to submit templates');
  const components = [];
  if (tpl.header_type === 'TEXT' && tpl.header_text) components.push({ type: 'HEADER', format: 'TEXT', text: tpl.header_text });
  if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tpl.header_type)) {
    const handle = await uploadSampleMedia(cfg, tpl.header_media_url);
    components.push({ type: 'HEADER', format: tpl.header_type, example: { header_handle: [handle] } });
  }
  const n = countVars(tpl.body);
  const samples = tpl.sample_values?.length ? tpl.sample_values : Array.from({ length: n }, (_, i) => `Sample ${i + 1}`);
  components.push({ type: 'BODY', text: tpl.body, ...(n ? { example: { body_text: [samples.slice(0, n)] } } : {}) });
  if (tpl.footer) components.push({ type: 'FOOTER', text: tpl.footer });
  if (tpl.buttons?.length) {
    components.push({
      type: 'BUTTONS',
      buttons: tpl.buttons.map((b) =>
        b.type === 'URL' ? { type: 'URL', text: b.text, url: b.url } :
        b.type === 'PHONE_NUMBER' ? { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone_number } :
        { type: 'QUICK_REPLY', text: b.text }),
    });
  }
  const r = await graph(cfg, 'POST', `${cfg.business_account_id}/message_templates`, { body: { name: tpl.name, language: tpl.language, category: tpl.category, components } });
  return { id: r.id, status: r.status || 'PENDING' };
}

/** Loads the header sample: files uploaded through this app come from disk, anything else must be a full https:// link. */
export async function readSampleMedia(url) {
  let buf, type;
  if (String(url).startsWith('/brand/')) {
    const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public', url.slice(1));
    if (!file.includes(`${path.sep}public${path.sep}brand${path.sep}`) || !fs.existsSync(file)) throw new HttpError(400, 'The template image was not found');
    buf = fs.readFileSync(file);
    type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }[path.extname(file).toLowerCase()] || 'application/octet-stream';
  } else if (String(url).startsWith('/uploads/')) {
    // a file uploaded through this app: read it straight from disk (a relative URL cannot be fetched from the server)
    const file = path.join(DATA_DIR, 'uploads', path.basename(url));
    if (!fs.existsSync(file)) throw new HttpError(400, 'The uploaded header file was not found. Upload it again');
    buf = fs.readFileSync(file);
    type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.pdf': 'application/pdf' }[path.extname(file).toLowerCase()] || 'application/octet-stream';
  } else {
    if (!/^https?:\/\//i.test(url)) throw new HttpError(400, 'Header media must be an uploaded file or a full https:// link');
    let fileRes;
    try { fileRes = await fetch(url, { signal: AbortSignal.timeout(20000) }); } catch { throw new HttpError(400, 'Could not download the header media from its URL. Upload the file instead'); }
    if (!fileRes.ok) throw new HttpError(400, 'Header media URL is not reachable');
    buf = Buffer.from(await fileRes.arrayBuffer());
    type = fileRes.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
  }
  return { buf, type };
}

/** Resumable Upload API: Meta needs a file handle (not a URL) as the template header example. */
async function uploadSampleMedia(cfg, url) {
  if (!cfg.app_id) throw new HttpError(400, 'App ID is required to upload template media samples');
  if (!url) throw new HttpError(400, 'Add a header media file or URL first');
  const { buf, type } = await readSampleMedia(url);
  const s = await graph(cfg, 'POST', `${cfg.app_id}/uploads`, { query: { file_length: String(buf.length), file_type: type } });
  const up = await fetch(`${GRAPH}/${s.id}`, { method: 'POST', headers: { Authorization: `OAuth ${cfg.access_token}`, file_offset: '0' }, body: buf, signal: AbortSignal.timeout(60000) });
  const j = await up.json().catch(() => ({}));
  if (!up.ok || !j.h) throw new HttpError(502, `Media upload to Meta failed: ${j.error?.message || up.statusText}`);
  return j.h;
}

export async function deleteTemplate(cfg, name) {
  if (isMock(cfg)) return;
  await graph(cfg, 'DELETE', `${cfg.business_account_id}/message_templates`, { query: { name } });
}

/* Files a customer sends: Meta only gives an id; the file has to be fetched with the token and kept here. */
const IN_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/amr': '.amr', 'video/mp4': '.mp4', 'video/3gpp': '.3gp', 'application/pdf': '.pdf',
  'text/plain': '.txt', 'text/csv': '.csv', 'application/msword': '.doc', 'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/zip': '.zip' };
const MAX_INCOMING = 25 * 1024 * 1024;
export async function downloadMedia(cfg, mediaId) {
  if (!/^\w{1,64}$/.test(String(mediaId))) throw new HttpError(400, 'Invalid media id');
  const info = await graph(cfg, 'GET', String(mediaId), {});
  const url = new URL(info.url);
  // the access token must only ever go to Meta's own file servers
  if (url.protocol !== 'https:' || !/(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/.test(url.hostname)) throw new HttpError(502, 'WhatsApp sent an unexpected file address');
  if (Number(info.file_size) > MAX_INCOMING) throw new HttpError(413, 'This file is larger than 25 MB');
  const res = await fetch(url, { headers: { Authorization: `Bearer ${cfg.access_token}` }, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new HttpError(502, `Could not download the file from WhatsApp (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > MAX_INCOMING) throw new HttpError(502, 'The file from WhatsApp was empty or too large');
  const name = rand(12) + (IN_EXT[String(info.mime_type || '').split(';')[0].trim()] || '.bin');
  fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, 'uploads', name), buf);
  return `/uploads/${name}`;
}

/** Subscribe our Meta app to the WABA so webhooks flow (best effort). */
export async function subscribeApp(cfg) {
  if (isMock(cfg) || !cfg.business_account_id) return { ok: true };
  await graph(cfg, 'POST', `${cfg.business_account_id}/subscribed_apps`);
  return { ok: true };
}

export function verifySignature(rawBody, header, appSecret) {
  if (!appSecret) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(String(header || '')), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export { graph };
