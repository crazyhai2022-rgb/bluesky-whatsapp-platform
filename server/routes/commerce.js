import crypto from 'node:crypto';
import { q } from '../lib/db.js';
import { inProject, perm } from '../lib/auth.js';
import { encrypt, decrypt, mask } from '../lib/crypto.js';
import { now, required, badRequest, notFound, parseJson, normalizePhone, validPhone, isHttpUrl, rand, HttpError } from '../lib/util.js';
import { publicUrl, checkLimit, getPS, setPS } from '../lib/core.js';
import * as gs from '../lib/gsheets.js';
import { sheetEvent } from '../lib/gsheets.js';
import { upsertContact } from '../lib/engine.js';

const ORDER_STATUSES = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'];
const isMasked = (v) => typeof v === 'string' && v.startsWith('••••');
const isTest = (c) => String(c.token || c.secret || '').startsWith('MOCK');

const getInt = (pid, type) => {
  const row = q.get('SELECT * FROM integrations WHERE project_id=? AND type=?', pid, type);
  return { row, cfg: parseJson(row?.config, {}) };
};
const saveInt = (pid, type, status, cfg) =>
  q.run('INSERT INTO integrations(project_id,type,status,config,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(project_id,type) DO UPDATE SET status=excluded.status, config=excluded.config, updated_at=excluded.updated_at', pid, type, status, JSON.stringify(cfg), now());

const SPEC = {
  shopify: { fields: ['store_domain'], secrets: ['access_token', 'webhook_secret'], label: 'Shopify' },
  woocommerce: { fields: ['store_url'], secrets: ['consumer_key', 'consumer_secret', 'webhook_secret'], label: 'WooCommerce' },
};
function intView(pid, type) {
  const { row, cfg } = getInt(pid, type);
  const s = SPEC[type];
  return { status: row?.status || 'disconnected', last_sync_at: cfg.last_sync_at || null, shop_name: cfg.shop_name || '', ...Object.fromEntries(s.fields.map((f) => [f, cfg[f] || ''])), ...Object.fromEntries(s.secrets.map((f) => [f, mask(cfg[f])])), webhook_url: `${publicUrl()}/webhooks/${type}/${pid}`, notify_template_id: cfg.notify_template_id || null, notify_on: cfg.notify_on || ['confirmed', 'shipped'] };
}

function upsertOrder(pid, o, ccFallback) {
  const phone = normalizePhone(o.phone, ccFallback);
  let contactId = null;
  if (validPhone(phone)) contactId = upsertContact(pid, phone, o.customer_name, o.source).contact.id;
  const ex = o.external_id ? q.get('SELECT id FROM orders WHERE project_id=? AND source=? AND external_id=?', pid, o.source, o.external_id) : null;
  if (ex) { q.run('UPDATE orders SET status=?, total=?, items=? WHERE id=?', o.status, o.total, JSON.stringify(o.items), ex.id); return { id: ex.id, created: false }; }
  const r = q.run('INSERT INTO orders(project_id,contact_id,source,external_id,customer_name,phone,items,total,currency,status,address,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', pid, contactId, o.source, o.external_id || null, o.customer_name || null, validPhone(phone) ? phone : null, JSON.stringify(o.items), o.total, o.currency || 'INR', o.status || 'pending', o.address || null, o.created_at || now());
  sheetEvent(pid, 'orders', { ...o, id: Number(r.lastInsertRowid) });
  return { id: Number(r.lastInsertRowid), created: true };
}

const mapShopify = (o) => ({ source: 'shopify', external_id: String(o.id), customer_name: [o.customer?.first_name, o.customer?.last_name].filter(Boolean).join(' ') || o.shipping_address?.name, phone: o.phone || o.customer?.phone || o.shipping_address?.phone, items: (o.line_items || []).map((i) => ({ name: i.name, qty: i.quantity, price: Number(i.price) })), total: Number(o.total_price || 0), currency: o.currency, status: o.cancelled_at ? 'cancelled' : o.fulfillment_status === 'fulfilled' ? 'shipped' : o.financial_status === 'paid' ? 'confirmed' : 'pending', address: [o.shipping_address?.address1, o.shipping_address?.city, o.shipping_address?.zip].filter(Boolean).join(', '), created_at: o.created_at });
const mapWoo = (o) => ({ source: 'woocommerce', external_id: String(o.id), customer_name: [o.billing?.first_name, o.billing?.last_name].filter(Boolean).join(' '), phone: o.billing?.phone, items: (o.line_items || []).map((i) => ({ name: i.name, qty: i.quantity, price: Number(i.price) })), total: Number(o.total || 0), currency: o.currency, status: { completed: 'delivered', processing: 'confirmed', cancelled: 'cancelled', refunded: 'cancelled', 'on-hold': 'pending', pending: 'pending' }[o.status] || 'pending', address: [o.shipping?.address_1, o.shipping?.city, o.shipping?.postcode].filter(Boolean).join(', '), created_at: o.date_created_gmt ? o.date_created_gmt + 'Z' : now() });

async function http(url, opts, what) {
  let r;
  try { r = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) }); } catch (e) { throw new HttpError(502, `Could not reach ${what} (${e.cause?.code || e.message}). Check the store URL.`); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, `${what} said: ${j.errors || j.message || j.code || r.statusText}`);
  return j;
}

export default function (app) {
  /* ================= orders ================= */
  app.get('/api/orders', inProject, perm('orders.view'), (ctx) => {
    const where = ['o.project_id=?'], p = [ctx.project.id];
    if (ctx.query.status) { where.push('o.status=?'); p.push(ctx.query.status); }
    if (ctx.query.source) { where.push('o.source=?'); p.push(ctx.query.source); }
    if (ctx.query.search) { where.push('(o.customer_name LIKE ? OR o.phone LIKE ? OR o.external_id LIKE ?)'); p.push(`%${ctx.query.search}%`, `%${ctx.query.search}%`, `%${ctx.query.search}%`); }
    const orders = q.all(`SELECT o.* FROM orders o WHERE ${where.join(' AND ')} ORDER BY o.id DESC LIMIT 300`, ...p).map((o) => ({ ...o, items: parseJson(o.items, []) }));
    const summary = Object.fromEntries(q.all('SELECT status AS k, COUNT(*) AS n FROM orders WHERE project_id=? GROUP BY status', ctx.project.id).map((r) => [r.k, r.n]));
    return { orders, summary, revenue: q.val(`SELECT COALESCE(SUM(total),0) FROM orders WHERE project_id=? AND status!='cancelled'`, ctx.project.id) };
  });
  app.post('/api/orders', inProject, perm('orders.manage'), (ctx) => {
    required(ctx.body, ['customer_name', 'phone']);
    const items = (ctx.body.items || []).filter((i) => i.name).map((i) => ({ name: String(i.name), qty: Math.max(1, +i.qty || 1), price: Math.max(0, +i.price || 0) }));
    if (!items.length) throw badRequest('Add at least one item');
    const total = items.reduce((s, i) => s + i.qty * i.price, 0);
    const phone = normalizePhone(ctx.body.phone, ctx.project.default_country_code);
    if (!validPhone(phone)) throw badRequest('Enter a valid phone number');
    return { id: upsertOrder(ctx.project.id, { source: 'whatsapp', customer_name: ctx.body.customer_name, phone, items, total, address: ctx.body.address, status: 'pending' }, ctx.project.default_country_code).id };
  });
  app.put('/api/orders/:id', inProject, perm('orders.manage'), async (ctx) => {
    const o = q.get('SELECT * FROM orders WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!o) throw notFound('Order not found');
    if (!ORDER_STATUSES.includes(ctx.body.status)) throw badRequest('Invalid status');
    q.run('UPDATE orders SET status=?, notes=COALESCE(?,notes) WHERE id=?', ctx.body.status, ctx.body.notes ?? null, o.id);
    // optional WhatsApp notification using the template chosen in Shopify/WooCommerce settings
    let notified = null;
    if (ctx.body.notify) notified = await notifyOrder(ctx.project.id, { ...o, status: ctx.body.status }, o.source === 'woocommerce' ? 'woocommerce' : 'shopify');
    return { ok: true, notified };
  });
  app.delete('/api/orders/:id', inProject, perm('orders.manage'), (ctx) => { q.run('DELETE FROM orders WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id); return { ok: true }; });

  /** Send "order status" template: {{1}}=name, {{2}}=order id, {{3}}=status */
  async function notifyOrder(pid, order, type) {
    const { cfg } = getInt(pid, type);
    if (!cfg.notify_template_id || !order.phone) return 'skipped (no template or phone)';
    const { queueOut, processQueue } = await import('../lib/engine.js');
    const { countVars, fillTemplate } = await import('../lib/wa.js');
    const t = q.get('SELECT * FROM templates WHERE id=? AND project_id=? AND status=?', cfg.notify_template_id, pid, 'APPROVED');
    if (!t) return 'skipped (template not approved)';
    const contact = q.get('SELECT * FROM contacts WHERE project_id=? AND phone=?', pid, order.phone);
    if (!contact || !contact.subscribed || contact.blocked) return 'skipped (contact opted out)';
    const vals = [order.customer_name || 'there', order.external_id || String(order.id), order.status];
    const vars = vals.slice(0, countVars(t.body));
    queueOut(pid, contact, { type: 'template', template_name: t.name, body: fillTemplate(t.body, vars), payload: { vars }, source: 'api' });
    await processQueue();
    return 'sent';
  }

  /* ================= Shopify & WooCommerce ================= */
  for (const type of ['shopify', 'woocommerce']) {
    const S = SPEC[type];
    app.get(`/api/integrations/${type}`, inProject, (ctx) => ({ config: intView(ctx.project.id, type) }));
    app.put(`/api/integrations/${type}`, inProject, perm('integrations.manage'), (ctx) => {
      const { row, cfg } = getInt(ctx.project.id, type);
      for (const f of S.fields) {
        const v = String(ctx.body[f] ?? '').trim();
        if (v) {
          const url = type === 'shopify' ? `https://${v.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}` : v;
          if (!isHttpUrl(type === 'shopify' ? url : v)) throw badRequest(`${f} must be a valid ${type === 'shopify' ? 'domain like mystore.myshopify.com' : 'URL like https://shop.example.com'}`);
          cfg[f] = type === 'shopify' ? new URL(url).host : v.replace(/\/$/, '');
        } else cfg[f] = '';
      }
      for (const f of S.secrets) if (ctx.body[f] !== undefined && !isMasked(ctx.body[f])) cfg[f] = ctx.body[f] ? encrypt(String(ctx.body[f]).trim()) : '';
      if (ctx.body.notify_template_id !== undefined) cfg.notify_template_id = ctx.body.notify_template_id || null;
      if (Array.isArray(ctx.body.notify_on)) cfg.notify_on = ctx.body.notify_on.filter((s) => ORDER_STATUSES.includes(s));
      saveInt(ctx.project.id, type, row?.status === 'connected' ? 'connected' : 'saved', cfg);
      return { config: intView(ctx.project.id, type) };
    });
    app.post(`/api/integrations/${type}/test`, inProject, perm('integrations.manage'), async (ctx) => {
      const { cfg } = getInt(ctx.project.id, type);
      const creds = type === 'shopify' ? { token: decrypt(cfg.access_token), host: cfg.store_domain } : { key: decrypt(cfg.consumer_key), secret: decrypt(cfg.consumer_secret), host: cfg.store_url };
      if (!creds.host || !(creds.token || creds.key)) throw badRequest('Save the store address and credentials first');
      let name;
      if (isTest({ token: creds.token || creds.key })) name = 'Test store (sandbox)';
      else if (type === 'shopify') name = (await http(`https://${cfg.store_domain}/admin/api/2024-10/shop.json`, { headers: { 'X-Shopify-Access-Token': creds.token } }, 'Shopify')).shop?.name;
      else name = (await http(`${cfg.store_url}/wp-json/wc/v3/system_status`, { headers: { Authorization: 'Basic ' + Buffer.from(`${creds.key}:${creds.secret}`).toString('base64') } }, 'WooCommerce')).environment?.site_url || cfg.store_url;
      cfg.shop_name = name;
      saveInt(ctx.project.id, type, 'connected', cfg);
      return { ok: true, name, config: intView(ctx.project.id, type) };
    });
    app.post(`/api/integrations/${type}/sync-orders`, inProject, perm('integrations.manage'), async (ctx) => {
      const { row, cfg } = getInt(ctx.project.id, type);
      if (row?.status !== 'connected') throw badRequest('Test the connection first');
      const token = decrypt(cfg.access_token || cfg.consumer_key);
      let list;
      if (token.startsWith('MOCK')) {
        list = [1, 2, 3].map((n) => (type === 'shopify'
          ? { id: 9000 + n, customer: { first_name: 'Sample', last_name: `Buyer ${n}` }, phone: `+9199000000${n}0`, line_items: [{ name: 'Sample product', quantity: n, price: '499.00' }], total_price: String(499 * n), currency: 'INR', financial_status: 'paid', created_at: now() }
          : { id: 7000 + n, billing: { first_name: 'Sample', last_name: `Buyer ${n}`, phone: `+9199000000${n}0` }, line_items: [{ name: 'Sample product', quantity: n, price: 499 }], total: String(499 * n), currency: 'INR', status: 'processing', date_created_gmt: now().slice(0, 19) }));
      } else if (type === 'shopify') {
        list = (await http(`https://${cfg.store_domain}/admin/api/2024-10/orders.json?status=any&limit=50`, { headers: { 'X-Shopify-Access-Token': token } }, 'Shopify')).orders || [];
      } else {
        list = await http(`${cfg.store_url}/wp-json/wc/v3/orders?per_page=50`, { headers: { Authorization: 'Basic ' + Buffer.from(`${token}:${decrypt(cfg.consumer_secret)}`).toString('base64') } }, 'WooCommerce');
      }
      let added = 0, updated = 0;
      for (const o of list) { const r = upsertOrder(ctx.project.id, type === 'shopify' ? mapShopify(o) : mapWoo(o), ctx.project.default_country_code); r.created ? added++ : updated++; }
      cfg.last_sync_at = now(); saveInt(ctx.project.id, type, 'connected', cfg);
      return { added, updated };
    });
    app.post(`/api/integrations/${type}/disconnect`, inProject, perm('integrations.manage'), (ctx) => { q.run('DELETE FROM integrations WHERE project_id=? AND type=?', ctx.project.id, type); return { ok: true }; });
  }

  /* store → platform webhooks (order created/updated) */
  const safeEq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const orderHook = (type, sigHeader, map) => async (ctx) => {
    const pid = Number(ctx.params.pid);
    const { cfg } = getInt(pid, type);
    const secret = decrypt(cfg.webhook_secret);
    if (!secret) throw new HttpError(401, 'Webhook secret not configured');
    const sig = crypto.createHmac('sha256', secret).update(ctx.raw).digest('base64');
    if (!safeEq(sig, ctx.req.headers[sigHeader])) throw new HttpError(401, 'Invalid signature');
    if (!ctx.body.id) return { ok: true }; // woo sends a ping on creation
    const project = q.get('SELECT default_country_code FROM projects WHERE id=?', pid);
    const o = map(ctx.body);
    const r = upsertOrder(pid, o, project?.default_country_code);
    if ((cfg.notify_on || ['confirmed', 'shipped']).includes(o.status) && o.phone) await notifyOrder(pid, { ...o, id: r.id }, type);
    return { ok: true };
  };
  app.post('/webhooks/shopify/:pid', orderHook('shopify', 'x-shopify-hmac-sha256', mapShopify));
  app.post('/webhooks/woocommerce/:pid', orderHook('woocommerce', 'x-wc-webhook-signature', mapWoo));

  /* ================= Google Sheets ================= */
  const gsView = (pid) => {
    const c = getPS(pid, 'google_sheets', null);
    if (!c || !c.spreadsheet_id) return { configured: false, events: { contacts: true, messages: true, orders: true } };
    return { configured: true, enabled: c.enabled !== false, spreadsheet_id: c.spreadsheet_id, spreadsheet_url: `https://docs.google.com/spreadsheets/d/${c.spreadsheet_id}/edit`, service_email: c.service_email, events: c.events || {}, last_sync_at: c.last_sync_at, last_error: c.last_error, title: c.title, has_key: !!c.sa, tabs: gs.TABS };
  };
  const gsTest = async (pid) => {
    const cfg = gs.loadConfig(pid); if (!cfg) throw badRequest('Save your Google Sheets details first');
    try {
      const r = await gs.testConnection(cfg);
      setPS(pid, 'google_sheets', { ...getPS(pid, 'google_sheets', {}), title: r.title, last_error: null }); gs.setStatus(pid, 'connected');
      return r;
    } catch (e) { setPS(pid, 'google_sheets', { ...getPS(pid, 'google_sheets', {}), last_error: String(e.message).slice(0, 300) }); gs.setStatus(pid, 'error'); throw e; }
  };
  app.get('/api/integrations/google-sheets', inProject, perm('integrations.manage'), (ctx) => ({ google_sheets: gsView(ctx.project.id) }));
  app.put('/api/integrations/google-sheets', inProject, perm('integrations.manage'), async (ctx) => {
    const pid = ctx.project.id, b = ctx.body, old = getPS(pid, 'google_sheets', {});
    const spreadsheet_id = gs.extractSpreadsheetId(b.spreadsheet || old.spreadsheet_id);
    const keyText = typeof b.service_account === 'string' ? b.service_account.trim() : b.service_account;
    let sa = null;
    if (keyText && !(typeof keyText === 'string' && keyText.startsWith('••••'))) sa = gs.parseServiceAccount(keyText);
    else if (!old.sa) throw badRequest('Paste the service-account key (the JSON file from Google Cloud)');
    gs.saveConfig(pid, { spreadsheet_id, sa, events: b.events || {}, enabled: b.enabled !== false });
    const result = await gsTest(pid);
    return { google_sheets: gsView(pid), sheet_title: result.title };
  });
  app.post('/api/integrations/google-sheets/test', inProject, perm('integrations.manage'), async (ctx) => { const r = await gsTest(ctx.project.id); return { ok: true, title: r.title, tabs: r.tabs, google_sheets: gsView(ctx.project.id) }; });
  app.post('/api/integrations/google-sheets/disconnect', inProject, perm('integrations.manage'), (ctx) => {
    q.run('DELETE FROM project_settings WHERE project_id=? AND key=?', ctx.project.id, 'google_sheets'); gs.setStatus(ctx.project.id, 'disconnected'); return { ok: true };
  });
  app.post('/api/integrations/google-sheets/import', inProject, perm('integrations.manage'), async (ctx) => {
    const pid = ctx.project.id, cfg = gs.loadConfig(pid); if (!cfg) throw badRequest('Save your Google Sheets details first');
    await gs.ensureImportTab(cfg);
    const rows = await gs.readImportRows(cfg);
    const out = { rows: rows.length, added: 0, existing: 0, invalid: 0, stopped_by_plan: false };
    for (const r of rows) {
      const phone = normalizePhone(r.phone, ctx.project.default_country_code);
      if (!validPhone(phone)) { out.invalid++; continue; }
      if (q.get('SELECT 1 FROM contacts WHERE project_id=? AND phone=?', pid, phone)) { out.existing++; continue; }
      try { checkLimit(pid, 'contacts'); } catch { out.stopped_by_plan = true; break; }
      const { contact } = upsertContact(pid, phone, r.name || null, 'google_sheets', { quiet: true });
      q.run('UPDATE contacts SET email=?, city=?, tags=? WHERE id=?', r.email || null, r.city || null, JSON.stringify(r.tags.slice(0, 20)), contact.id);
      out.added++;
    }
    return out;
  });

  /* ================= integrations overview ================= */
  app.get('/api/integrations', inProject, (ctx) => {
    const rows = Object.fromEntries(q.all('SELECT type,status FROM integrations WHERE project_id=?', ctx.project.id).map((r) => [r.type, r.status]));
    const wa = q.get('SELECT status FROM wa_config WHERE project_id=?', ctx.project.id);
    return {
      integrations: [
        { type: 'whatsapp', name: 'WhatsApp Cloud API', status: wa?.status || 'not_configured', route: '/settings/whatsapp', description: 'Send and receive WhatsApp messages' },
        { type: 'shopify', name: 'Shopify', status: rows.shopify || 'disconnected', route: '/shopify', description: 'Import orders and send order updates' },
        { type: 'woocommerce', name: 'WooCommerce', status: rows.woocommerce || 'disconnected', route: '/woocommerce', description: 'Import orders and send order updates' },
        { type: 'google_sheets', name: 'Google Sheets', status: rows.google_sheets || 'disconnected', route: '/google-sheets', description: 'Save new contacts, messages and orders to a Google Sheet, or import contacts from one' },
      ],
      api_key: apiKeyInfo(ctx.project.id),
    };
  });

  /* simple project API key so websites/CRMs can push messages */
  const apiKeyInfo = (pid) => {
    const v = q.get(`SELECT value FROM project_settings WHERE project_id=? AND key='api_key'`, pid)?.value;
    return v ? { prefix: JSON.parse(v).prefix, created_at: JSON.parse(v).created_at } : null;
  };
  app.post('/api/integrations/api-key', inProject, perm('integrations.manage'), (ctx) => {
    const key = 'cox_live_' + rand(20);
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    q.run(`INSERT INTO project_settings(project_id,key,value) VALUES(?,'api_key',?) ON CONFLICT(project_id,key) DO UPDATE SET value=excluded.value`, ctx.project.id, JSON.stringify({ hash, prefix: key.slice(0, 13) + '…', created_at: now() }));
    return { api_key: key, note: 'Copy this key now. It will not be shown again.' };
  });
  /* send a text through the API key (inside the 24h window) */
  app.post('/api/v1/messages', async (ctx) => {
    const key = (ctx.req.headers.authorization || '').replace(/^Bearer\s+/, '');
    if (!/^(cox|bsa)_live_/.test(key)) throw new HttpError(401, 'Missing API key');
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    const row = q.all(`SELECT project_id, value FROM project_settings WHERE key='api_key'`).find((r) => safeEq(JSON.parse(r.value).hash, hash));
    if (!row) throw new HttpError(401, 'Invalid API key');
    required(ctx.body, ['to', 'text']);
    const project = q.get('SELECT * FROM projects WHERE id=?', row.project_id);
    const phone = normalizePhone(ctx.body.to, project.default_country_code);
    if (!validPhone(phone)) throw badRequest('Invalid phone number');
    const { queueOut, processQueue, windowOpen } = await import('../lib/engine.js');
    const { contact } = upsertContact(project.id, phone, null, 'api');
    if (!windowOpen(contact)) throw new HttpError(422, 'Outside the 24-hour window. Use a template campaign instead.');
    const id = queueOut(project.id, contact, { body: String(ctx.body.text).slice(0, 4096), source: 'api' });
    await processQueue();
    return { id, status: q.get('SELECT status,error FROM messages WHERE id=?', id) };
  });
}
