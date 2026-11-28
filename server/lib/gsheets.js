// Google Sheets integration. The customer creates a Google "service account", shares a spreadsheet with it and pastes the key;
// we sign a JWT (RS256, node:crypto only), trade it for an access token and use the Sheets REST API. No SDK, no OAuth screen.
import crypto from 'node:crypto';
import { getPS, setPS } from './core.js';
import { encrypt, decrypt } from './crypto.js';
import { q } from './db.js';
import { now, HttpError } from './util.js';

const TOKEN_URL = () => process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const API = () => process.env.GOOGLE_SHEETS_API || 'https://sheets.googleapis.com/v4';
export const TABS = { contacts: 'Contacts', messages: 'Messages', orders: 'Orders' };
const HEADERS = {
  contacts: ['Date', 'Name', 'Phone', 'Email', 'City', 'Tags', 'Source'],
  messages: ['Date', 'Direction', 'Phone', 'Name', 'Type', 'Message'],
  orders: ['Date', 'Order ID', 'Customer', 'Phone', 'Total', 'Currency', 'Status', 'Source'],
};
const b64u = (b) => Buffer.from(b).toString('base64url');
const stamp = () => new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false }).replace(',', '');

export function parseServiceAccount(text) {
  let j; try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new HttpError(400, 'The key is not valid JSON. Paste the whole contents of the file you downloaded from Google'); }
  if (!j || j.type !== 'service_account' || !j.client_email || !j.private_key) throw new HttpError(400, 'This does not look like a Google service-account key (it needs "type": "service_account", "client_email" and "private_key")');
  try { crypto.createPrivateKey(j.private_key); } catch { throw new HttpError(400, 'The private key inside the file could not be read. Download a fresh JSON key and paste it again'); }
  return { client_email: j.client_email, private_key: j.private_key };
}
export function extractSpreadsheetId(input) {
  const s = String(input || '').trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || s.match(/^([a-zA-Z0-9_-]{20,})$/);
  if (!m) throw new HttpError(400, 'Paste the Google Sheet link (docs.google.com/spreadsheets/d/…) or its ID');
  return m[1];
}

const tokenCache = new Map();
async function accessToken(sa) {
  const hit = tokenCache.get(sa.client_email);
  if (hit && hit.exp > Date.now() + 60000) return hit.token;
  const t = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: TOKEN_URL(), iat: t, exp: t + 3600 }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${claim}`), sa.private_key).toString('base64url');
  let res;
  try { res = await fetch(TOKEN_URL(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }), signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new HttpError(502, `Could not reach Google (${e.cause?.code || e.message}). Check your server's internet access`); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new HttpError(502, `Google sign-in failed: ${j.error_description || j.error || res.statusText}. Check the service-account key`);
  tokenCache.set(sa.client_email, { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}
async function gapi(sa, method, path, body) {
  const token = await accessToken(sa);
  let res;
  try { res = await fetch(`${API()}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25000) }); }
  catch (e) { throw new HttpError(502, `Could not reach Google Sheets (${e.cause?.code || e.message})`); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = j.error?.message || res.statusText;
    if (res.status === 403) throw new HttpError(502, `Google says no access: ${msg}. Share the sheet with ${sa.client_email} as Editor and make sure the Google Sheets API is enabled`);
    if (res.status === 404) throw new HttpError(502, 'Spreadsheet not found. Check the link and share the sheet with the service-account email');
    throw new HttpError(502, `Google Sheets: ${msg}`);
  }
  return j;
}

/** Loads this project's saved settings with the key decrypted (null when nothing is saved). */
export function loadConfig(pid) {
  const c = getPS(pid, 'google_sheets', null);
  if (!c || !c.spreadsheet_id || !c.sa) return null;
  let sa; try { sa = JSON.parse(decrypt(c.sa)); } catch { return null; }
  return { ...c, sa };
}
export function saveConfig(pid, { spreadsheet_id, sa, events, enabled, keep }) {
  const old = getPS(pid, 'google_sheets', {});
  setPS(pid, 'google_sheets', { spreadsheet_id, sa: sa ? encrypt(JSON.stringify(sa)) : old.sa, service_email: sa ? sa.client_email : old.service_email, events: { contacts: !!events?.contacts, messages: !!events?.messages, orders: !!events?.orders }, enabled: enabled !== false, last_error: keep ? old.last_error || null : null, last_sync_at: keep ? old.last_sync_at || null : null, title: old.title || null });
}
export const setStatus = (pid, status) => q.run(`INSERT INTO integrations(project_id,type,status,config,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(project_id,type) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at`, pid, 'google_sheets', status, '{}', now());

const ensured = new Set();
async function ensureTab(cfg, kind) {
  const key = `${cfg.spreadsheet_id}:${cfg.sa.client_email}:${kind}`;
  if (ensured.has(key)) return;
  const meta = await gapi(cfg.sa, 'GET', `/spreadsheets/${cfg.spreadsheet_id}?fields=properties.title,sheets.properties.title`);
  const title = TABS[kind];
  if (!(meta.sheets || []).some((s) => s.properties?.title === title)) await gapi(cfg.sa, 'POST', `/spreadsheets/${cfg.spreadsheet_id}:batchUpdate`, { requests: [{ addSheet: { properties: { title } } }] });
  const first = await gapi(cfg.sa, 'GET', `/spreadsheets/${cfg.spreadsheet_id}/values/${encodeURIComponent(`'${title}'!A1:A1`)}`);
  if (!first.values?.length) await gapi(cfg.sa, 'PUT', `/spreadsheets/${cfg.spreadsheet_id}/values/${encodeURIComponent(`'${title}'!A1`)}?valueInputOption=RAW`, { values: [HEADERS[kind]] });
  ensured.add(key);
}
export async function testConnection(cfg) {
  const meta = await gapi(cfg.sa, 'GET', `/spreadsheets/${cfg.spreadsheet_id}?fields=properties.title,sheets.properties.title`);
  for (const kind of Object.keys(TABS)) if (cfg.events?.[kind]) await ensureTab(cfg, kind);
  return { title: meta.properties?.title || 'Untitled spreadsheet', tabs: (meta.sheets || []).map((s) => s.properties.title) };
}

/* ---------- live sync: rows are collected for a few seconds, then appended in one request per tab ---------- */
const pending = new Map(), timers = new Map();
const rowFor = {
  contacts: (c) => [stamp(), c.name || '', c.phone || '', c.email || '', c.city || '', Array.isArray(c.tags) ? c.tags.join(', ') : '', c.source || ''],
  messages: (m) => [stamp(), 'Incoming', m.phone || '', m.name || '', m.type || 'text', m.text || ''],
  orders: (o) => [stamp(), o.external_id || o.id || '', o.customer_name || '', o.phone || '', o.total ?? '', o.currency || '', o.status || '', o.source || ''],
};
export function sheetEvent(pid, kind, data) {
  try {
    const c = getPS(pid, 'google_sheets', null);
    if (!c || c.enabled === false || !c.events?.[kind] || !c.sa) return;
    const slot = pending.get(pid) || {}; (slot[kind] ||= []).push(rowFor[kind](data)); pending.set(pid, slot);
    if (!timers.has(pid)) timers.set(pid, setTimeout(() => { timers.delete(pid); flushNow(pid).catch(() => {}); }, Number(process.env.GSHEETS_FLUSH_MS || 4000)));
  } catch { /* never break the main flow */ }
}
export async function flushNow(pid) {
  clearTimeout(timers.get(pid)); timers.delete(pid);
  const slot = pending.get(pid); pending.delete(pid);
  if (!slot) return { sent: 0 };
  const cfg = loadConfig(pid); if (!cfg) return { sent: 0 };
  let sent = 0;
  try {
    for (const [kind, rows] of Object.entries(slot)) {
      await ensureTab(cfg, kind);
      await gapi(cfg.sa, 'POST', `/spreadsheets/${cfg.spreadsheet_id}/values/${encodeURIComponent(`'${TABS[kind]}'!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, { values: rows });
      sent += rows.length;
    }
    setPS(pid, 'google_sheets', { ...getPS(pid, 'google_sheets', {}), last_sync_at: now(), last_error: null }); setStatus(pid, 'connected');
  } catch (e) {
    setPS(pid, 'google_sheets', { ...getPS(pid, 'google_sheets', {}), last_error: String(e.message).slice(0, 300) }); setStatus(pid, 'error');
  }
  return { sent };
}

/** Reads contacts from the "Import" tab: Name | Phone | Email | City | Tags (first row is the header). */
export async function readImportRows(cfg, tab = 'Import') {
  const j = await gapi(cfg.sa, 'GET', `/spreadsheets/${cfg.spreadsheet_id}/values/${encodeURIComponent(`'${tab}'!A2:E5000`)}`);
  return (j.values || []).map((r) => ({ name: r[0] || '', phone: r[1] || '', email: r[2] || '', city: r[3] || '', tags: String(r[4] || '').split(/[,|]/).map((t) => t.trim()).filter(Boolean) }));
}
export async function ensureImportTab(cfg, tab = 'Import') {
  const meta = await gapi(cfg.sa, 'GET', `/spreadsheets/${cfg.spreadsheet_id}?fields=sheets.properties.title`);
  if (!(meta.sheets || []).some((s) => s.properties?.title === tab)) {
    await gapi(cfg.sa, 'POST', `/spreadsheets/${cfg.spreadsheet_id}:batchUpdate`, { requests: [{ addSheet: { properties: { title: tab } } }] });
    await gapi(cfg.sa, 'PUT', `/spreadsheets/${cfg.spreadsheet_id}/values/${encodeURIComponent(`'${tab}'!A1`)}?valueInputOption=RAW`, { values: [['Name', 'Phone', 'Email', 'City', 'Tags']] });
  }
}
