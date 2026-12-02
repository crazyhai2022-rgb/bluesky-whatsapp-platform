import { q, tx, setClause } from '../lib/db.js';
import { adminOnly } from '../lib/auth.js';
import { encrypt, decrypt, mask, hashPassword } from '../lib/crypto.js';
import { now, required, badRequest, notFound, parseJson, youtubeId, isHttpUrl, HttpError } from '../lib/util.js';
import { rowView, INDUSTRIES, GROUPS } from '../lib/examples.js';
import { flowRowView } from '../lib/example-flows.js';
import { cleanGraph } from '../lib/flowgraph.js';
import { getSettings, setSettings, metaAppSecret, saveMetaAppSecret, parsePlan, projectPlan, usage, audit, publicUrl } from '../lib/core.js';

export const GATEWAY_FIELDS = {
  razorpay: [{ k: 'key_id', label: 'Key ID', secret: false }, { k: 'key_secret', label: 'Key Secret', secret: true }, { k: 'webhook_secret', label: 'Webhook Secret', secret: true }],
  cashfree: [{ k: 'app_id', label: 'App ID (Client ID)', secret: false }, { k: 'secret_key', label: 'Secret Key', secret: true }, { k: 'webhook_secret', label: 'Webhook Secret (optional)', secret: true }],
  stripe: [{ k: 'publishable_key', label: 'Publishable Key', secret: false }, { k: 'secret_key', label: 'Secret Key', secret: true }, { k: 'webhook_secret', label: 'Webhook Signing Secret', secret: true }],
  manual: [{ k: 'upi_id', label: 'UPI ID (e.g. yourname@okhdfcbank)', secret: false }, { k: 'payee_name', label: 'Name shown to the customer', secret: false }, { k: 'qr_url', label: 'UPI QR code image', secret: false, image: true }, { k: 'instructions', label: 'Extra instructions (optional)', secret: false, textarea: true }],
};

const gatewayView = (g) => {
  const cfg = parseJson(g.config, {});
  const fields = GATEWAY_FIELDS[g.key] || [];
  const view = {};
  for (const f of fields) view[f.k] = f.secret ? mask(cfg[f.k]) : cfg[f.k] || '';
  return { key: g.key, name: g.name, scope: g.scope, methods: parseJson(g.methods, []), enabled: !!g.enabled, mode: g.mode, fields, config: view, configured: fields.filter((f) => f.k !== 'webhook_secret' && f.k !== 'instructions').every((f) => !!cfg[f.k]) || g.key === 'manual' };
};

export default function (app) {
  /* ---------- general & branding ---------- */
  app.get('/api/admin/settings', adminOnly, () => { const sec = metaAppSecret(); return { settings: { ...getSettings(), meta_app_secret: sec ? mask(sec) : '', meta_app_secret_set: !!sec } }; });
  app.put('/api/admin/settings', adminOnly, (ctx) => {
    const b = ctx.body;
    if (typeof b.meta_app_secret === 'string') {
      const v = b.meta_app_secret.trim();
      if (/\s/.test(v)) throw badRequest('Meta App Secret must not contain spaces');
      if (!v.includes('•')) saveMetaAppSecret(v);
    }
    delete b.meta_app_secret; delete b.meta_app_secret_set;
    if (b.accent_color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(b.accent_color)) throw badRequest('Accent color must be a hex value like #1f6feb');
    if (b.brand_name !== undefined && !String(b.brand_name).trim()) throw badRequest('Brand name cannot be empty');
    for (const k of ['logo_url', 'mark_url', 'favicon_url', 'website_url']) if (b[k] && !String(b[k]).startsWith('/uploads/') && !isHttpUrl(b[k])) throw badRequest(`${k} must be a valid URL or an uploaded file`);
    if (b.footer_links !== undefined) {
      if (!Array.isArray(b.footer_links)) throw badRequest('footer_links must be a list');
      b.footer_links = b.footer_links.filter((l) => l.label && l.url).map((l) => ({ label: String(l.label).slice(0, 40), url: String(l.url) }));
    }
    for (const k of ['white_label', 'tax_enabled', 'prices_include_tax', 'tech_partner_enabled', 'site_enabled', 'floating_whatsapp', 'logo_hide_name']) if (b[k] !== undefined) b[k] = !!b[k];
    for (const k of ['site_primary', 'site_accent', 'site_bg']) if (b[k] !== undefined && b[k] !== '' && !/^#[0-9a-fA-F]{6}$/.test(b[k])) throw badRequest('Website colours must be hex values like #0b5d52');
    if (b.site_theme !== undefined && !['green', 'dark'].includes(b.site_theme)) throw badRequest('Website theme must be green or dark');
    for (const k of ['social_facebook', 'social_x', 'social_instagram', 'social_linkedin', 'social_youtube']) if (b[k]) { b[k] = String(b[k]).trim(); if (!isHttpUrl(b[k])) throw badRequest('Social links must start with https://'); }
    if (b.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.contact_email)) throw badRequest('Contact email looks invalid');
    if (b.contact_whatsapp !== undefined) { b.contact_whatsapp = String(b.contact_whatsapp).replace(/\D/g, ''); if (b.contact_whatsapp && !/^\d{8,15}$/.test(b.contact_whatsapp)) throw badRequest('WhatsApp number must be 8 to 15 digits with the country code'); }
    for (const k of ['site_title', 'site_description', 'footer_about', 'footer_copyright', 'footer_powered', 'floating_message', 'contact_phone', 'contact_address', 'site_login_label', 'site_cta_label']) if (b[k] !== undefined) b[k] = String(b[k]).slice(0, 400);
    if (b.tax_rate !== undefined) { b.tax_rate = Number(b.tax_rate); if (!(b.tax_rate >= 0 && b.tax_rate <= 100)) throw badRequest('Tax rate must be between 0 and 100'); }
    setSettings(b);
    audit(ctx.user.id, null, 'admin.settings', Object.keys(b));
    return { settings: getSettings() };
  });

  /* ---------- users ---------- */
  app.get('/api/admin/users', adminOnly, (ctx) => {
    const s = `%${ctx.query.search || ''}%`;
    const rows = q.all(`SELECT u.id,u.name,u.email,u.phone,u.is_admin,u.status,u.last_login_at,u.created_at,
        (SELECT COUNT(*) FROM projects p WHERE p.owner_id=u.id) AS projects,
        (SELECT COUNT(*) FROM project_members m WHERE m.user_id=u.id) AS memberships
      FROM users u WHERE (u.name LIKE ? OR u.email LIKE ?) ORDER BY u.id DESC LIMIT 500`, s, s);
    for (const r of rows) {
      const ids = q.all('SELECT id FROM projects WHERE owner_id=?', r.id).map((p) => p.id);
      r.messages_30d = ids.length ? q.val(`SELECT COUNT(*) FROM messages WHERE project_id IN (${ids.join(',')}) AND created_at>?`, new Date(Date.now() - 30 * 86400e3).toISOString()) : 0;
    }
    return { users: rows };
  });
  app.get('/api/admin/users/:id', adminOnly, (ctx) => {
    const u = q.get('SELECT id,name,email,phone,is_admin,status,last_login_at,created_at FROM users WHERE id=?', ctx.params.id);
    if (!u) throw notFound('User not found');
    const projects = q.all(`SELECT p.id,p.name,p.status,m.role,p.created_at FROM projects p JOIN project_members m ON m.project_id=p.id WHERE m.user_id=?`, u.id)
      .map((p) => ({ ...p, plan: projectPlan(p.id).plan?.name, usage: usage(p.id) }));
    const activity = q.all('SELECT action,detail,created_at FROM audit_log WHERE user_id=? ORDER BY id DESC LIMIT 20', u.id);
    return { user: u, projects, activity };
  });
  app.put('/api/admin/users/:id', adminOnly, (ctx) => {
    const u = q.get('SELECT * FROM users WHERE id=?', ctx.params.id);
    if (!u) throw notFound('User not found');
    if (u.id === ctx.user.id && (ctx.body.status === 'suspended' || ctx.body.is_admin === false)) throw badRequest('You cannot suspend or demote yourself');
    const { sql, params } = setClause({ name: ctx.body.name, phone: ctx.body.phone, status: ['active', 'suspended'].includes(ctx.body.status) ? ctx.body.status : undefined, is_admin: ctx.body.is_admin === undefined ? undefined : ctx.body.is_admin ? 1 : 0 }, ['name', 'phone', 'status', 'is_admin']);
    if (sql) q.run(`UPDATE users SET ${sql} WHERE id=?`, ...params, u.id);
    if (ctx.body.new_password) {
      if (String(ctx.body.new_password).length < 8) throw badRequest('Password must be at least 8 characters');
      q.run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(ctx.body.new_password), u.id);
    }
    audit(ctx.user.id, null, 'admin.user.update', { id: u.id, ...Object.fromEntries(Object.entries(ctx.body).filter(([k]) => k !== 'new_password')) });
    return { ok: true };
  });
  app.post('/api/admin/users/:id/assign-plan', adminOnly, (ctx) => {
    required(ctx.body, ['project_id', 'plan_id']);
    activate(ctx.body.project_id, ctx.body.plan_id, ctx.body.cycle || 'yearly', 0, ctx.body.days);
    return { ok: true };
  });

  /* ---------- plans ---------- */
  const planBody = (b, curLimits = {}) => {
    required(b, ['name']);
    const num = (v) => { const n = Number(v ?? 0); if (!(n >= 0)) throw badRequest('Prices must be zero or more'); return n; };
    const lim = {};
    for (const k of ['projects', 'messages', 'contacts', 'team_members', 'templates', 'campaigns_month', 'bot_replies', 'flows']) {
      const v = b.limits && k in b.limits ? b.limits[k] : curLimits[k];
      lim[k] = v === '' || v === null || v === undefined ? -1 : Number(v);
      if (Number.isNaN(lim[k])) throw badRequest(`Limit for ${k} must be a number (-1 = unlimited)`);
    }
    return {
      name: b.name.trim(), tagline: b.tagline || '', price_monthly: num(b.price_monthly), price_quarterly: num(b.price_quarterly), price_yearly: num(b.price_yearly),
      limits: JSON.stringify(lim), features: JSON.stringify((b.features || []).map(String).filter(Boolean)),
      trial_days: Math.max(0, parseInt(b.trial_days || 0, 10) || 0), visible: b.visible === false ? 0 : 1, sort_order: parseInt(b.sort_order || 0, 10) || 0,
    };
  };
  app.get('/api/admin/plans', adminOnly, () => ({
    plans: q.all('SELECT * FROM plans ORDER BY sort_order,id').map((p) => ({ ...parsePlan(p), subscribers: q.val(`SELECT COUNT(*) FROM subscriptions WHERE plan_id=? AND status IN ('active','trial')`, p.id) })),
  }));
  app.post('/api/admin/plans', adminOnly, (ctx) => {
    const p = planBody(ctx.body);
    const slug = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + (q.get('SELECT 1 FROM plans WHERE slug=?', p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')) ? '-' + Date.now() % 1000 : '');
    const r = q.run('INSERT INTO plans(name,slug,tagline,price_monthly,price_quarterly,price_yearly,limits,features,trial_days,visible,sort_order,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', p.name, slug, p.tagline, p.price_monthly, p.price_quarterly, p.price_yearly, p.limits, p.features, p.trial_days, p.visible, p.sort_order, now());
    return { id: Number(r.lastInsertRowid) };
  });
  app.put('/api/admin/plans/:id', adminOnly, (ctx) => {
    const old = q.get('SELECT limits FROM plans WHERE id=?', ctx.params.id);
    if (!old) throw notFound('Plan not found');
    const p = planBody(ctx.body, parseJson(old.limits, {}));
    q.run('UPDATE plans SET name=?,tagline=?,price_monthly=?,price_quarterly=?,price_yearly=?,limits=?,features=?,trial_days=?,visible=?,sort_order=? WHERE id=?', p.name, p.tagline, p.price_monthly, p.price_quarterly, p.price_yearly, p.limits, p.features, p.trial_days, p.visible, p.sort_order, ctx.params.id);
    if (ctx.body.is_default) tx(() => { q.run('UPDATE plans SET is_default=0'); q.run('UPDATE plans SET is_default=1 WHERE id=?', ctx.params.id); });
    return { ok: true };
  });
  app.delete('/api/admin/plans/:id', adminOnly, (ctx) => {
    const p = q.get('SELECT * FROM plans WHERE id=?', ctx.params.id);
    if (!p) throw notFound('Plan not found');
    if (p.is_default) throw badRequest('The default plan cannot be deleted. Make another plan the default first.');
    if (q.val('SELECT COUNT(*) FROM subscriptions WHERE plan_id=?', p.id)) {
      q.run('UPDATE plans SET visible=0 WHERE id=?', p.id);
      return { ok: true, hidden: true, note: 'This plan has subscription history, so it was hidden instead of deleted.' };
    }
    q.run('DELETE FROM plans WHERE id=?', p.id);
    return { ok: true };
  });

  /* ---------- payment gateways & billing ---------- */
  app.get('/api/admin/gateways', adminOnly, () => ({
    gateways: q.all('SELECT * FROM gateways ORDER BY sort_order').map(gatewayView),
    webhook_urls: { razorpay: `${publicUrl()}/webhooks/payments/razorpay`, cashfree: `${publicUrl()}/webhooks/payments/cashfree`, stripe: `${publicUrl()}/webhooks/payments/stripe` },
    settings: (({ tax_enabled, tax_label, tax_rate, tax_number, prices_include_tax, currency, company_name, company_address }) => ({ tax_enabled, tax_label, tax_rate, tax_number, prices_include_tax, currency, company_name, company_address }))(getSettings()),
  }));
  app.put('/api/admin/gateways/:key', adminOnly, (ctx) => {
    const g = q.get('SELECT * FROM gateways WHERE key=?', ctx.params.key);
    if (!g) throw notFound('Gateway not found');
    const cfg = parseJson(g.config, {});
    for (const f of GATEWAY_FIELDS[g.key] || []) {
      const v = ctx.body.config?.[f.k];
      if (v === undefined || v === null) continue;
      if (f.secret && String(v).startsWith('••••')) continue; // unchanged masked value
      cfg[f.k] = f.secret ? encrypt(String(v).trim()) : String(v).trim();
    }
    if (g.key === 'manual') {
      if (cfg.upi_id && !/^[\w.\-]{2,}@[a-zA-Z][\w.\-]{1,}$/.test(cfg.upi_id)) throw badRequest('UPI ID looks wrong. It should look like name@bank');
      if (cfg.qr_url && !/^(\/uploads\/|https:\/\/)/.test(cfg.qr_url)) throw badRequest('Upload the QR code image again');
      if (ctx.body.enabled && !cfg.upi_id && !cfg.qr_url) throw badRequest('Add your UPI ID or QR code before turning this on');
    }
    const mode = ['test', 'live'].includes(ctx.body.mode) ? ctx.body.mode : g.mode;
    const enabled = ctx.body.enabled === undefined ? !!g.enabled : !!ctx.body.enabled;
    if (enabled && mode === 'live' && g.key !== 'manual') {
      const missing = (GATEWAY_FIELDS[g.key] || []).filter((f) => !['webhook_secret', 'instructions'].includes(f.k) && !cfg[f.k]);
      if (missing.length) throw badRequest(`Live mode needs: ${missing.map((m) => m.label).join(', ')}`);
    }
    q.run('UPDATE gateways SET enabled=?, mode=?, config=? WHERE key=?', enabled ? 1 : 0, mode, JSON.stringify(cfg), g.key);
    audit(ctx.user.id, null, 'admin.gateway', { key: g.key, enabled, mode });
    return { gateway: gatewayView(q.get('SELECT * FROM gateways WHERE key=?', g.key)) };
  });
  app.get('/api/admin/payments', adminOnly, () => ({
    payments: q.all(`SELECT pay.*, p.name AS project_name, u.email AS user_email, pl.name AS plan_name FROM payments pay
      JOIN projects p ON p.id=pay.project_id JOIN users u ON u.id=pay.user_id JOIN plans pl ON pl.id=pay.plan_id ORDER BY pay.id DESC LIMIT 100`),
  }));
  app.post('/api/admin/payments/:id/mark-paid', adminOnly, (ctx) => {
    const p = q.get('SELECT * FROM payments WHERE id=?', ctx.params.id);
    if (!p) throw notFound('Payment not found');
    if (p.status === 'paid') {
      if (p.review === 'auto') { q.run(`UPDATE payments SET review='confirmed', review_note=? WHERE id=?`, String(ctx.body?.note || '').slice(0, 300) || null, p.id); audit(ctx.user.id, null, 'admin.payment_confirm', { id: p.id }); return { ok: true }; }
      throw badRequest('Already paid');
    }
    markPaid(p, p.utr || 'manual-' + Date.now());
    q.run(`UPDATE payments SET review='confirmed' WHERE id=?`, p.id);
    audit(ctx.user.id, null, 'admin.payment_confirm', { id: p.id });
    return { ok: true };
  });
  // The money never arrived (or the screenshot was fake): take the plan back and void the invoice.
  app.post('/api/admin/payments/:id/reject', adminOnly, (ctx) => {
    const p = q.get('SELECT * FROM payments WHERE id=?', ctx.params.id);
    if (!p) throw notFound('Payment not found');
    const note = String(ctx.body?.note || '').trim().slice(0, 300) || 'Payment could not be verified';
    tx(() => {
      if (p.status === 'paid') {
        const sub = q.get(`SELECT id FROM subscriptions WHERE project_id=? AND plan_id=? AND cycle=? AND status IN ('active','trial') ORDER BY id DESC LIMIT 1`, p.project_id, p.plan_id, p.cycle);
        if (sub) q.run(`UPDATE subscriptions SET status='cancelled' WHERE id=?`, sub.id);
        q.run(`UPDATE invoices SET status='void' WHERE payment_id=?`, p.id);
        if (p.wallet_used > 0) q.run(`INSERT INTO wallet_tx(user_id,amount,type,note,created_at) VALUES(?,?,?,?,?)`, p.user_id, p.wallet_used, 'refund', `Payment #${p.id} reversed`, now());
        q.run(`UPDATE payments SET status='failed', review='revoked', review_note=? WHERE id=?`, note, p.id);
      } else q.run(`UPDATE payments SET status='rejected', review='rejected', review_note=? WHERE id=?`, note, p.id);
    });
    audit(ctx.user.id, null, 'admin.payment_reject', { id: p.id, note });
    return { ok: true };
  });

  /* ---------- example templates (the gallery every project sees) ---------- */
  const IND_KEYS = INDUSTRIES.map(([k]) => k), GRP_KEYS = GROUPS.map(([k]) => k);
  function exampleBody(b) {
    required(b, ['title', 'body']);
    const title = String(b.title).trim().slice(0, 80), body = String(b.body).replace(/\r\n?/g, '\n');
    if (!title) throw badRequest('Enter a title');
    if (body.length > 1024) throw badRequest('The message can be up to 1024 characters');
    if (/^\s*\{\{|\{\{\d+\}\}\s*$/.test(body)) throw badRequest('The message cannot start or end with a variable. Add some text before/after it');
    const vars = (body.match(/\{\{(\d+)\}\}/g) || []).map((x) => +x.replace(/\D/g, '')), n = vars.length ? Math.max(...vars) : 0;
    const samples = Array.from({ length: n }, (_, i) => String((b.sample_values || [])[i] ?? '').slice(0, 60));
    if (samples.some((s) => !s.trim())) throw badRequest('Add an example value for every variable');
    const inds = (Array.isArray(b.industries) ? b.industries : []).filter((x) => IND_KEYS.includes(x)), grps = (Array.isArray(b.groups) ? b.groups : []).filter((x) => GRP_KEYS.includes(x));
    if (!inds.length && !grps.length) throw badRequest('Pick at least one industry or filter group so people can find it');
    const header = ['NONE', 'TEXT', 'IMAGE'].includes(b.header_type) ? b.header_type : 'NONE';
    if (header === 'IMAGE' && !/^(\/|https:\/\/)/.test(String(b.image_url || ''))) throw badRequest('Add a header image (upload one)');
    const buttons = (Array.isArray(b.buttons) ? b.buttons : []).filter((x) => x && String(x.text || '').trim()).slice(0, 10).map((x) => {
      const text = String(x.text).trim().slice(0, 25);
      if (x.type === 'URL') { if (!/^(https?:\/\/|\{website\})/.test(String(x.url || ''))) throw badRequest(`“${text}”: enter a full https:// link or {website}`); return { type: 'URL', text, url: String(x.url).slice(0, 2000) }; }
      if (x.type === 'PHONE_NUMBER') { if (!/^(\+?\d[\d ]{6,18}|\{phone\})$/.test(String(x.phone_number || ''))) throw badRequest(`“${text}”: enter a phone number with country code or {phone}`); return { type: 'PHONE_NUMBER', text, phone_number: String(x.phone_number).slice(0, 20) }; }
      return { type: 'QUICK_REPLY', text };
    });
    return { title, body, category: ['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(b.category) ? b.category : 'MARKETING', language: String(b.language || 'en_US').slice(0, 10),
      header_type: header, image_url: header === 'IMAGE' ? String(b.image_url) : '', footer: String(b.footer || '').slice(0, 60), buttons, samples, industries: inds.join(','), groups: grps.join(','), active: b.active === false ? 0 : 1 };
  }
  const slugFor = (title) => { const base = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'template'; let s = base, n = 2; while (q.get('SELECT 1 FROM example_templates WHERE slug=?', s)) s = `${base}-${n++}`; return s; };
  app.get('/api/admin/example-templates', adminOnly, () => ({ templates: q.all('SELECT * FROM example_templates ORDER BY sort_order, id').map(rowView), industries: INDUSTRIES.map(([key, label]) => ({ key, label })), groups: GROUPS.map(([key, label]) => ({ key, label })) }));
  app.post('/api/admin/example-templates', adminOnly, (ctx) => {
    const v = exampleBody(ctx.body), t = now(), order = q.val('SELECT COALESCE(MAX(sort_order),0)+1 FROM example_templates');
    const r = q.run('INSERT INTO example_templates(slug,title,industries,groups,category,language,header_type,image_url,body,footer,buttons,sample_values,sort_order,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', slugFor(v.title), v.title, v.industries, v.groups, v.category, v.language, v.header_type, v.image_url, v.body, v.footer, JSON.stringify(v.buttons), JSON.stringify(v.samples), order, v.active, t, t);
    audit(ctx.user.id, null, 'example_template.create', { title: v.title });
    return { template: rowView(q.get('SELECT * FROM example_templates WHERE id=?', Number(r.lastInsertRowid))) };
  });
  app.put('/api/admin/example-templates/:id', adminOnly, (ctx) => {
    if (!q.get('SELECT 1 FROM example_templates WHERE id=?', ctx.params.id)) throw notFound('Template not found');
    const v = exampleBody(ctx.body);
    q.run('UPDATE example_templates SET title=?,industries=?,groups=?,category=?,language=?,header_type=?,image_url=?,body=?,footer=?,buttons=?,sample_values=?,active=?,updated_at=? WHERE id=?', v.title, v.industries, v.groups, v.category, v.language, v.header_type, v.image_url, v.body, v.footer, JSON.stringify(v.buttons), JSON.stringify(v.samples), v.active, now(), ctx.params.id);
    return { template: rowView(q.get('SELECT * FROM example_templates WHERE id=?', ctx.params.id)) };
  });
  app.delete('/api/admin/example-templates/:id', adminOnly, (ctx) => { q.run('DELETE FROM example_templates WHERE id=?', ctx.params.id); audit(ctx.user.id, null, 'example_template.delete', { id: ctx.params.id }); return { ok: true }; });

  /* ---------- ready-made automations (copied into a project's flows by its owner) ---------- */
  const GALLERY_STEPS = ['send_text', 'wait', 'add_tag', 'pause_bot'];
  function exampleFlowBody(b) {
    required(b, ['title', 'trigger_type']);
    const title = String(b.title).trim().slice(0, 80);
    if (!title) throw badRequest('Enter a title');
    if (!['keyword', 'any_message', 'new_contact'].includes(b.trigger_type)) throw badRequest('Invalid trigger');
    const kw = String(b.trigger_value || '').trim();
    if (b.trigger_type === 'keyword' && !kw) throw badRequest('Enter at least one trigger keyword (comma separated)');
    const meta = { category: String(b.category || 'General').slice(0, 40), badge: String(b.badge || '').slice(0, 20), tagline: String(b.tagline || '').slice(0, 80), tags: JSON.stringify((Array.isArray(b.tags) ? b.tags : []).map((x) => String(x).slice(0, 24)).slice(0, 6)), perks: JSON.stringify((Array.isArray(b.perks) ? b.perks : []).slice(0, 3).map((x) => ({ icon: String(x.icon || '').slice(0, 40), label: String(x.label || '').slice(0, 40) }))) };
    if (b.graph) return { title, description: String(b.description || '').slice(0, 300), trigger_type: b.trigger_type, trigger_value: b.trigger_type === 'keyword' ? kw : '', steps: [], graph: JSON.stringify(cleanGraph(b.graph)), active: b.active === false ? 0 : 1, ...meta };
    const steps = (Array.isArray(b.steps) ? b.steps : []).map((s, i) => {
      if (!GALLERY_STEPS.includes(s?.type)) throw badRequest(`Step ${i + 1}: this step type is not available in ready-made automations`);
      if (s.type === 'send_text') { const text = String(s.text || '').trim(); if (!text) throw badRequest(`Step ${i + 1}: message text is required`); if (text.length > 1000) throw badRequest(`Step ${i + 1}: message is too long (max 1000 characters)`); return { type: 'send_text', text }; }
      if (s.type === 'wait') { const sec = Number(s.seconds); if (!(sec >= 1 && sec <= 300)) throw badRequest(`Step ${i + 1}: wait must be 1 to 300 seconds`); return { type: 'wait', seconds: Math.round(sec) }; }
      if (s.type === 'add_tag') { const tag = String(s.tag || '').trim().slice(0, 40); if (!tag) throw badRequest(`Step ${i + 1}: tag name is required`); return { type: 'add_tag', tag }; }
      return { type: 'pause_bot' };
    });
    if (!steps.length) throw badRequest('Add at least one step');
    if (steps.length > 12) throw badRequest('Up to 12 steps');
    return { title, description: String(b.description || '').slice(0, 300), trigger_type: b.trigger_type, trigger_value: b.trigger_type === 'keyword' ? kw : '', steps, graph: null, active: b.active === false ? 0 : 1, ...meta };
  }
  app.get('/api/admin/example-flows', adminOnly, () => ({ flows: q.all('SELECT * FROM example_flows ORDER BY sort_order, id').map(flowRowView) }));
  app.post('/api/admin/example-flows', adminOnly, (ctx) => {
    const v = exampleFlowBody(ctx.body), t = now();
    let slug = v.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'automation', n = 2; const base = slug;
    while (q.get('SELECT 1 FROM example_flows WHERE slug=?', slug)) slug = `${base}-${n++}`;
    const r = q.run('INSERT INTO example_flows(slug,title,description,trigger_type,trigger_value,steps,graph,category,badge,tagline,tags,perks,sort_order,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', slug, v.title, v.description, v.trigger_type, v.trigger_value, JSON.stringify(v.steps), v.graph, v.category, v.badge, v.tagline, v.tags, v.perks, q.val('SELECT COALESCE(MAX(sort_order),0)+1 FROM example_flows'), v.active, t, t);
    return { flow: flowRowView(q.get('SELECT * FROM example_flows WHERE id=?', Number(r.lastInsertRowid))) };
  });
  app.put('/api/admin/example-flows/:id', adminOnly, (ctx) => {
    if (!q.get('SELECT 1 FROM example_flows WHERE id=?', ctx.params.id)) throw notFound('Automation not found');
    const v = exampleFlowBody(ctx.body);
    q.run('UPDATE example_flows SET title=?,description=?,trigger_type=?,trigger_value=?,steps=?,graph=?,category=?,badge=?,tagline=?,tags=?,perks=?,active=?,updated_at=? WHERE id=?', v.title, v.description, v.trigger_type, v.trigger_value, JSON.stringify(v.steps), v.graph, v.category, v.badge, v.tagline, v.tags, v.perks, v.active, now(), ctx.params.id);
    return { flow: flowRowView(q.get('SELECT * FROM example_flows WHERE id=?', ctx.params.id)) };
  });
  app.delete('/api/admin/example-flows/:id', adminOnly, (ctx) => { q.run('DELETE FROM example_flows WHERE id=?', ctx.params.id); return { ok: true }; });

  /* ---------- tutorial videos manager ---------- */
  app.get('/api/admin/tutorials', adminOnly, () => ({ tutorials: q.all('SELECT * FROM tutorials ORDER BY page_key, sort_order, id').map((t) => ({ ...t, active: !!t.active, video_id: youtubeId(t.youtube_url) })), pages: TUTORIAL_PAGES }));
  const tutBody = (b) => {
    required(b, ['page_key', 'title']);
    if (!TUTORIAL_PAGES.some((p) => p.key === b.page_key)) throw badRequest('Unknown page');
    if (b.youtube_url && !youtubeId(b.youtube_url)) throw badRequest('Enter a valid YouTube link (youtube.com/watch?v=… or youtu.be/…)');
    return b;
  };
  app.post('/api/admin/tutorials', adminOnly, (ctx) => {
    const b = tutBody(ctx.body);
    const order = q.val('SELECT COALESCE(MAX(sort_order),0)+1 FROM tutorials WHERE page_key=?', b.page_key);
    const r = q.run('INSERT INTO tutorials(page_key,title,description,youtube_url,language,sort_order,active,created_at) VALUES(?,?,?,?,?,?,?,?)', b.page_key, b.title.trim(), b.description || '', b.youtube_url || '', b.language || 'English', b.sort_order ?? order, b.active === false ? 0 : 1, now());
    return { id: Number(r.lastInsertRowid) };
  });
  app.put('/api/admin/tutorials/:id', adminOnly, (ctx) => {
    if (!q.get('SELECT 1 FROM tutorials WHERE id=?', ctx.params.id)) throw notFound('Tutorial not found');
    const b = tutBody(ctx.body);
    q.run('UPDATE tutorials SET page_key=?,title=?,description=?,youtube_url=?,language=?,active=? WHERE id=?', b.page_key, b.title.trim(), b.description || '', b.youtube_url || '', b.language || 'English', b.active === false ? 0 : 1, ctx.params.id);
    return { ok: true };
  });
  app.post('/api/admin/tutorials/reorder', adminOnly, (ctx) => {
    if (!Array.isArray(ctx.body.ids)) throw badRequest('ids required');
    tx(() => ctx.body.ids.forEach((id, i) => q.run('UPDATE tutorials SET sort_order=? WHERE id=?', i + 1, id)));
    return { ok: true };
  });
  app.delete('/api/admin/tutorials/:id', adminOnly, (ctx) => { q.run('DELETE FROM tutorials WHERE id=?', ctx.params.id); return { ok: true }; });

  /* ---------- overview ---------- */
  app.get('/api/admin/overview', adminOnly, () => ({
    users: q.val('SELECT COUNT(*) FROM users'), projects: q.val('SELECT COUNT(*) FROM projects'),
    active_subscriptions: q.val(`SELECT COUNT(*) FROM subscriptions WHERE status IN ('active','trial')`),
    revenue: q.val(`SELECT COALESCE(SUM(total),0) FROM payments WHERE status='paid'`),
    messages_30d: q.val(`SELECT COUNT(*) FROM messages WHERE created_at>?`, new Date(Date.now() - 30 * 86400e3).toISOString()),
  }));

  void decrypt; void HttpError;
}

export const TUTORIAL_PAGES = [
  ['dashboard', 'Dashboard'], ['inbox', 'Inbox'], ['automation', 'WhatsApp Automation'], ['campaigns', 'Campaign Manager'], ['templates', 'Message Templates'],
  ['flows', 'Automation Flows'], ['orders', 'WhatsApp Orders'], ['shopify', 'Shopify Integration'], ['woocommerce', 'WooCommerce Integration'], ['chatbot', 'Chatbot'],
  ['contacts', 'Contacts'], ['team', 'Team Management'], ['integrations', 'Integrations'], ['logs', 'Message Logs'],
  ['settings-general', 'General Settings'], ['settings-whatsapp', 'WhatsApp Configuration'], ['settings-ai', 'AI Bot Settings'], ['settings-tags', 'Tags'], ['settings-api', 'API Key & Webhooks'], ['referral', 'Invite & Earn'], ['subscription', 'My Subscription'], ['qr', 'QR Code'], ['projects', 'Projects'],
].map(([key, label]) => ({ key, label }));

/* ---- shared with billing ---- */
export function activate(projectId, planId, cycle, amount, days) {
  const plan = q.get('SELECT * FROM plans WHERE id=?', planId);
  if (!plan) throw notFound('Plan not found');
  const d = days ?? ({ monthly: 30, quarterly: 91, yearly: 365 }[cycle] || 30);
  tx(() => {
    q.run(`UPDATE subscriptions SET status='cancelled' WHERE project_id=? AND status IN ('active','trial')`, projectId);
    q.run('INSERT INTO subscriptions(project_id,plan_id,cycle,status,started_at,ends_at,amount) VALUES(?,?,?,?,?,?,?)', projectId, planId, cycle, 'active', now(), new Date(Date.now() + d * 86400e3).toISOString(), amount || 0);
  });
}

export function markPaid(payment, providerPaymentId) {
  return tx(() => {
    q.run(`UPDATE payments SET status='paid', paid_at=?, provider_payment_id=? WHERE id=?`, now(), providerPaymentId || null, payment.id);
    activate(payment.project_id, payment.plan_id, payment.cycle, Math.round((payment.total + (payment.wallet_used || 0)) * 100) / 100);
    if (payment.wallet_used > 0) q.run(`INSERT INTO wallet_tx(user_id,amount,type,note,created_at) VALUES(?,?,?,?,?)`, payment.user_id, -payment.wallet_used, 'spent', `Plan payment #${payment.id}`, now());
    // Invite & Earn: first successful payment by a referred customer credits the referrer's wallet
    const ref = q.get(`SELECT * FROM referrals WHERE referred_id=? AND status='joined'`, payment.user_id);
    if (ref) {
      const rate = Number(getSettings().referral_rate || 0), earn = Math.round(payment.subtotal * rate) / 100;
      if (earn > 0) {
        q.run(`UPDATE referrals SET status='paid', earned=?, paid_at=? WHERE id=?`, earn, now(), ref.id);
        q.run(`INSERT INTO wallet_tx(user_id,amount,type,note,created_at) VALUES(?,?,?,?,?)`, ref.referrer_id, earn, 'referral', `Referral reward (${rate}% of first payment)`, now());
      }
    }
    const plan = q.get('SELECT name FROM plans WHERE id=?', payment.plan_id);
    const n = q.val('SELECT COUNT(*) FROM invoices') + 1;
    const number = `COX-${new Date().getFullYear()}-${String(n).padStart(5, '0')}`;
    q.run('INSERT INTO invoices(number,project_id,payment_id,plan_name,cycle,subtotal,tax,total,currency,gateway,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', number, payment.project_id, payment.id, plan.name, payment.cycle, payment.subtotal, payment.tax, Math.round((payment.total + (payment.wallet_used || 0)) * 100) / 100, payment.currency, payment.wallet_used > 0 && payment.gateway !== 'wallet' ? `${payment.gateway} + wallet` : payment.gateway, now());
    return number;
  });
}
