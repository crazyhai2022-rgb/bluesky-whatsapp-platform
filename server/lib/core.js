import { q } from './db.js';
import { decrypt, encrypt } from './crypto.js';
import { now, parseJson, HttpError, monthStart } from './util.js';

/* ---------- platform settings (Admin → General & Branding) ---------- */
export const SETTING_DEFAULTS = {
  brand_name: 'Code of X',
  tagline: 'WhatsApp Business & Automation',
  logo_url: '/brand/logo-v2.png',             // full logo (website header, sign-in page, invoices)
  mark_url: '/brand/mark-v2.png',             // square icon (app side menu)
  favicon_url: '/brand/favicon-v3.png',
  logo_hide_name: true,                    // the logo already carries the lettering, so the website does not repeat the name next to it
  accent_color: '#0b5d52',
  support_email: 'info@BlueSkyAge.in',      // existing real mailbox; change to your new address in Admin → General & Branding
  support_phone: '+91 95071 96648',   // shown as "Help: …" in the app's top bar (edit in Admin → General & Branding)
  website_url: 'https://codeofx.com',
  footer_links: [
    { label: 'Terms', url: 'https://codeofx.com/terms' },
    { label: 'Privacy', url: 'https://codeofx.com/privacy' },
    { label: 'Help Center', url: 'https://codeofx.com/help' },
  ],
  white_label: false, // true = hide "Powered by Code of X" and platform credits
  company_name: 'Code of X',
  company_address: '',
  tax_enabled: true, tax_label: 'GST', tax_rate: 18, tax_number: '', prices_include_tax: false,
  currency: 'INR',
  // ----- public website (managed in Admin → Website)
  popular_plan: 'professional',             // plan slug that gets the MOST POPULAR badge on the pricing section
  site_enabled: true,                       // false = "/" sends visitors straight to the app sign-in
  site_theme: 'green',                      // green (deep green + mint, default) | dark (charcoal)
  site_primary: '#0b5d52', site_accent: '#18b07d', site_bg: '',   // empty background = the theme's own
  site_login_label: 'Log in', site_cta_label: 'Get Started',
  contact_email: 'info@BlueSkyAge.in', contact_phone: '+91 9507196648', contact_address: 'Patna, Boring Road,', contact_whatsapp: '919507196648',
  footer_about: 'WhatsApp Business API Platform - Send bulk messages, automate replies, manage team inbox',
  footer_copyright: '© {year} Code of X. All rights reserved.', footer_powered: 'Powered by Official WhatsApp Business API',
  social_facebook: '', social_x: '', social_instagram: '', social_linkedin: '', social_youtube: '',
  floating_whatsapp: true, floating_message: 'Hi! I want to know more about Code of X',
  site_title: 'Code of X - WhatsApp Business API Platform - Send bulk messages, automate replies, manage team inbox',
  site_description: 'Official WhatsApp Business API platform: bulk broadcasts, AI chatbot, team inbox, campaigns and templates.',
  referral_rate: 20, // % of a referred customer's first payment credited to the referrer's wallet
  tech_partner_enabled: false, // flip on (Admin → General) once Meta approves Tech Partner status
  meta_app_id: '', meta_config_id: '', // platform-level Meta app (needed only for Tech Partner / Embedded Signup; secret goes in META_APP_SECRET env)
};
export function getSettings() {
  const out = { ...SETTING_DEFAULTS };
  for (const r of q.all('SELECT key, value FROM settings')) out[r.key] = parseJson(r.value, r.value);
  return out;
}
// Meta App Secret for Tech Partner onboarding: saved encrypted from Admin → General (falls back to the META_APP_SECRET env variable)
export function metaAppSecret() {
  const r = q.get(`SELECT value FROM platform_secrets WHERE key='meta_app_secret'`)?.value;
  if (r) { try { return decrypt(r); } catch { /* fall through */ } }
  return process.env.META_APP_SECRET || '';
}
export function saveMetaAppSecret(v) {
  if (!v) q.run(`DELETE FROM platform_secrets WHERE key='meta_app_secret'`);
  else q.run(`INSERT INTO platform_secrets(key,value) VALUES('meta_app_secret',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, encrypt(v));
}
export function setSettings(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (!(k in SETTING_DEFAULTS)) continue;
    q.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));
  }
}

/* ---------- per-project settings ---------- */
export const getPS = (pid, key, fallback = {}) => parseJson(q.get('SELECT value FROM project_settings WHERE project_id=? AND key=?', pid, key)?.value, fallback);
export const setPS = (pid, key, value) =>
  q.run('INSERT INTO project_settings(project_id,key,value) VALUES(?,?,?) ON CONFLICT(project_id,key) DO UPDATE SET value=excluded.value', pid, key, JSON.stringify(value));

/* ---------- roles & permissions ---------- */
export const PERMISSIONS = {
  'dashboard.view': 'View dashboard',
  'inbox.view': 'View inbox', 'inbox.reply': 'Reply in inbox',
  'contacts.view': 'View contacts', 'contacts.manage': 'Add / edit / import / delete contacts',
  'templates.manage': 'Create & sync templates',
  'campaigns.manage': 'Create & send campaigns',
  'flows.manage': 'Manage automation flows & chatbot',
  'orders.view': 'View orders', 'orders.manage': 'Update orders',
  'logs.view': 'View message logs',
  'integrations.manage': 'Manage integrations',
  'team.manage': 'Manage team & roles',
  'settings.manage': 'Change settings & WhatsApp configuration',
  'billing.manage': 'Manage subscription & payments',
};
const ALL = Object.keys(PERMISSIONS);
export const ROLE_DEFAULTS = {
  owner: ALL,
  admin: ALL.filter((p) => p !== 'billing.manage'),
  agent: ['dashboard.view', 'inbox.view', 'inbox.reply', 'contacts.view', 'contacts.manage', 'orders.view', 'logs.view'],
  viewer: ['dashboard.view', 'inbox.view', 'contacts.view', 'orders.view', 'logs.view'],
};
export const memberPerms = (m) => (m.role === 'owner' ? ALL : parseJson(m.permissions, null) || ROLE_DEFAULTS[m.role] || []);

/* ---------- plans, limits & usage ---------- */
export const parsePlan = (p) => p && ({ ...p, limits: parseJson(p.limits, {}), features: parseJson(p.features, []), visible: !!p.visible, is_default: !!p.is_default });

export function projectPlan(projectId) {
  let sub = q.get(`SELECT * FROM subscriptions WHERE project_id=? AND status IN ('active','trial') ORDER BY id DESC LIMIT 1`, projectId);
  if (sub && sub.ends_at && new Date(sub.ends_at) < new Date()) {
    q.run(`UPDATE subscriptions SET status='expired' WHERE id=?`, sub.id);
    sub = null;
  }
  const plan = parsePlan(sub ? q.get('SELECT * FROM plans WHERE id=?', sub.plan_id) : q.get('SELECT * FROM plans WHERE is_default=1 ORDER BY id LIMIT 1'));
  return { plan, subscription: sub || null, hasSubscription: !!sub };
}
export function usage(projectId) {
  return {
    contacts: q.val('SELECT COUNT(*) FROM contacts WHERE project_id=?', projectId),
    templates: q.val('SELECT COUNT(*) FROM templates WHERE project_id=?', projectId),
    team_members: q.val('SELECT COUNT(*) FROM project_members WHERE project_id=?', projectId),
    messages: q.val(`SELECT COUNT(*) FROM messages WHERE project_id=? AND direction='out' AND status!='failed' AND created_at>=?`, projectId, monthStart()),
    campaigns: q.val('SELECT COUNT(*) FROM campaigns WHERE project_id=?', projectId),
    campaigns_month: q.val('SELECT COUNT(*) FROM campaigns WHERE project_id=? AND created_at>=?', projectId, monthStart()),
    bot_replies: q.val('SELECT COUNT(*) FROM chatbot_rules WHERE project_id=?', projectId),
    flows: q.val('SELECT COUNT(*) FROM flows WHERE project_id=?', projectId),
    collaborators: q.val(`SELECT COUNT(*) FROM project_members WHERE project_id=? AND role!='owner'`, projectId),
  };
}
const LIMIT_LABELS = { contacts: 'contacts', templates: 'templates', team_members: 'team members', messages: 'messages this month', projects: 'projects', campaigns_month: 'campaigns per month', bot_replies: 'bot replies', flows: 'bot flows' };
const USAGE_KEY = { team_members: 'collaborators' };
export function checkLimit(projectId, key, adding = 1) {
  const { plan } = projectPlan(projectId);
  const limit = plan?.limits?.[key];
  if (limit === undefined || limit === null || limit < 0) return;
  const used = usage(projectId)[USAGE_KEY[key] || key] ?? 0;
  if (used + adding > limit) {
    throw new HttpError(402, `Your ${plan.name} plan allows ${limit} ${LIMIT_LABELS[key] || key}. Upgrade your plan in My Subscription to add more.`, { limit, used, plan: plan.name });
  }
}

/* ---------- WhatsApp config (decrypted, server-side only) ---------- */
export function getWa(projectId) {
  const r = q.get('SELECT * FROM wa_config WHERE project_id=?', projectId);
  if (!r) return null;
  return { ...r, app_secret: decrypt(r.app_secret), access_token: decrypt(r.access_token) };
}

export const audit = (userId, projectId, action, detail) =>
  q.run('INSERT INTO audit_log(user_id,project_id,action,detail,created_at) VALUES(?,?,?,?,?)', userId ?? null, projectId ?? null, action, typeof detail === 'string' ? detail : JSON.stringify(detail ?? {}), now());

export const publicUrl = () => (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

/* ---------- referrals & wallet ---------- */
export function referralCode(userId) {
  let r = q.get('SELECT code FROM referral_codes WHERE user_id=?', userId);
  if (!r) {
    const u = q.get('SELECT name FROM users WHERE id=?', userId);
    const base = String(u?.name || 'USER').replace(/[^a-z]/gi, '').toUpperCase().slice(0, 3).padEnd(3, 'X');
    for (let i = 0; i < 20; i++) {
      const code = `COX-${base}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      try { q.run('INSERT INTO referral_codes(user_id, code) VALUES(?,?)', userId, code); r = { code }; break; } catch { /* collision, retry */ }
    }
  }
  return r.code;
}
export const walletBalance = (userId) => Math.round((q.val('SELECT COALESCE(SUM(amount),0) FROM wallet_tx WHERE user_id=?', userId) || 0) * 100) / 100;
