import fs from 'node:fs';
import path from 'node:path';
import { q, tx } from '../lib/db.js';
import { authed, inProject, perm, throttle, clearThrottle } from '../lib/auth.js';
import { hashPassword, verifyPassword, signToken, DATA_DIR } from '../lib/crypto.js';
import { now, required, badRequest, notFound, rand, parseJson, youtubeId, HttpError, normalizePhone, validPhone, isHttpUrl } from '../lib/util.js';
import { getSettings, projectPlan, parsePlan, usage, checkLimit, audit, PERMISSIONS, ROLE_DEFAULTS, memberPerms, getWa, referralCode, walletBalance, publicUrl, setPS } from '../lib/core.js';

export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, avatar: u.avatar || null, is_admin: !!u.is_admin });
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const pwOk = (p) => typeof p === 'string' && p.length >= 8;

export function projectCard(p, userId) {
  const m = q.get('SELECT role FROM project_members WHERE project_id=? AND user_id=?', p.id, userId);
  const setup = setupProgress(p.id);
  return { id: p.id, name: p.name, description: p.description, status: p.status, created_at: p.created_at, role: m?.role, setup };
}

/** The onboarding steps shown in Quick Start: WhatsApp API in four small steps, content, payment, then "setup complete". */
export function setupProgress(pid) {
  const wa = getWa(pid);
  const has = (v) => !!String(v || '').trim();
  const creds = !!wa && has(wa.app_id) && has(wa.app_secret) && has(wa.access_token) && has(wa.business_account_id) && has(wa.phone_number_id);
  const webhook = !!wa?.webhook_verified_at;
  const connected = !!wa && wa.status === 'connected';
  const tested = q.val(`SELECT COUNT(*) FROM messages WHERE project_id=? AND direction='out' AND status IN ('sent','delivered','read')`, pid) > 0;
  const tpl = q.val('SELECT COUNT(*) FROM templates WHERE project_id=?', pid);
  const ct = q.val('SELECT COUNT(*) FROM contacts WHERE project_id=?', pid);
  const au = q.val('SELECT COUNT(*) FROM flows WHERE project_id=?', pid) + q.val('SELECT COUNT(*) FROM chatbot_rules WHERE project_id=?', pid);
  const { plan, hasSubscription } = projectPlan(pid);
  const steps = [
    { key: 'credentials', title: 'Add WhatsApp API credentials', short: 'Credentials', done: creds, route: '/settings/whatsapp', hint: 'Enter your App ID, App Secret, Access Token, Messaging Account ID and Phone Number ID, then press Save.' },
    { key: 'webhook', title: 'Connect the webhook', short: 'Webhook', done: webhook, route: '/settings/whatsapp', hint: 'Paste the Callback URL and Verify Token in Meta, press Verify, and subscribe to the “messages” field.' },
    { key: 'whatsapp', title: 'Verify the connection', short: 'Verify', done: connected, route: '/settings/whatsapp', hint: 'Press “Verify connection” until every check is green.' },
    { key: 'test', title: 'Send your first test message', short: 'Test message', done: tested, route: '/inbox', hint: 'Reply to a chat in Live Chat, or use “Send test message” in WhatsApp settings.' },
    { key: 'content', title: 'Templates, contacts & automation', short: 'Content', done: tpl > 0 && ct > 0 && au > 0, route: tpl === 0 ? '/templates' : ct === 0 ? '/contacts' : '/flows',
      hint: `${tpl} template(s), ${ct} contact(s), ${au} automation(s) so far.`, partial: { templates: tpl > 0, contacts: ct > 0, automation: au > 0 } },
    { key: 'plan', title: 'Plan & payment setup', short: 'Payment', done: hasSubscription, route: '/subscription', hint: 'Choose a plan and complete checkout.' },
  ];
  steps.push({ key: 'complete', title: 'Setup complete', short: 'Done', done: steps.every((s) => s.done), route: '/dashboard', hint: 'Finish the steps above and your account is ready to go.' });
  const doneCount = steps.filter((s) => s.done).length;
  const current = steps.findIndex((s) => !s.done);
  return { steps, done: doneCount, total: steps.length, percent: Math.round((doneCount / steps.length) * 100), current: current === -1 ? null : current, complete: steps[steps.length - 1].done, free: !hasSubscription, plan_name: plan?.name || null };
}

export default function (app) {
  /* ---------- public ---------- */
  app.get('/api/public/config', () => {
    const s = getSettings();
    const plans = q.all('SELECT * FROM plans WHERE visible=1 ORDER BY sort_order,id').map(parsePlan);
    return {
      brand: { name: s.brand_name, tagline: s.tagline, logo_url: s.logo_url, mark_url: s.mark_url, favicon_url: s.favicon_url, accent_color: s.accent_color, support_email: s.support_email, support_phone: s.support_phone, website_url: s.website_url, footer_links: s.footer_links, white_label: s.white_label },
      plans: plans.map((p) => ({ id: p.id, name: p.name, price_monthly: p.price_monthly })),
    };
  });

  /* ---------- auth ---------- */
  /** Creates a project and its WhatsApp config row (shared by signup and "Create New Project"). */
  const createProjectFor = (userId, name, description, countryCode) => {
    const r = q.run('INSERT INTO projects(owner_id,name,description,default_country_code,created_at) VALUES(?,?,?,?,?)', userId, name, description || null, String(countryCode || '91').replace(/\D/g, '') || '91', now());
    const id = Number(r.lastInsertRowid);
    q.run(`INSERT INTO project_members(project_id,user_id,role,created_at) VALUES(?,?,'owner',?)`, id, userId, now());
    q.run('INSERT INTO wa_config(project_id,verify_token,updated_at) VALUES(?,?,?)', id, 'cox_' + rand(12), now());
    audit(userId, id, 'project.create', { name });
    return id;
  };

  app.post('/api/auth/register', (ctx) => {
    const b = ctx.body;
    required(b, ['name', 'email', 'password']);
    if (b.website_hp) throw badRequest('Invalid request'); // honeypot field, hidden from people
    if (!emailOk(b.email)) throw badRequest('Enter a valid email address');
    if (!pwOk(b.password)) throw badRequest('Password must be at least 8 characters');
    if (b.confirm_password !== undefined && b.confirm_password !== b.password) throw badRequest('Passwords do not match');
    const full = b.company_name !== undefined; // the sign-up form sends business details; plain API clients may omit them
    let phone = b.phone ? String(b.phone).trim() : null, cc = '91', website = '';
    if (full) {
      required(b, ['company_name']);
      if (b.accept_terms !== true) throw badRequest('Please accept the Terms and Conditions');
      cc = String(b.phone_cc || '91').replace(/\D/g, '') || '91';
      phone = normalizePhone(b.phone, cc);
      if (!validPhone(phone)) throw badRequest('Enter a valid WhatsApp number (digits only, without the country code)');
      website = String(b.website || '').trim();
      if (website) { if (!/^https?:\/\//i.test(website)) website = 'https://' + website; if (!isHttpUrl(website)) throw badRequest('Website URL looks invalid'); }
    }
    if (q.get('SELECT 1 FROM users WHERE email=?', b.email.toLowerCase())) throw new HttpError(409, 'An account with this email already exists');
    throttle('reg:' + ctx.ip, 30, 3600e3); // counts only well-formed sign-ups, so typos never lock anyone out
    return tx(() => {
      const r = q.run('INSERT INTO users(name,email,phone,password_hash,created_at) VALUES(?,?,?,?,?)', b.name.trim(), b.email.toLowerCase().trim(), phone, hashPassword(b.password), now());
      const user = q.get('SELECT * FROM users WHERE id=?', Number(r.lastInsertRowid));
      if (b.ref) {
        const owner = q.get('SELECT user_id FROM referral_codes WHERE code=?', String(b.ref).trim().toUpperCase());
        if (owner && owner.user_id !== user.id) q.run('INSERT OR IGNORE INTO referrals(referrer_id, referred_id, created_at) VALUES(?,?,?)', owner.user_id, user.id, now());
      }
      let project = null;
      if (full) {
        const pid = createProjectFor(user.id, String(b.company_name).trim().slice(0, 100), null, cc);
        setPS(pid, 'business_profile', { company: String(b.company_name).trim(), industry: String(b.industry || '').slice(0, 80), country: String(b.country || '').slice(0, 60), state: String(b.state || '').slice(0, 60), website, whatsapp: phone });
        project = projectCard(q.get('SELECT * FROM projects WHERE id=?', pid), user.id);
      }
      return { token: signToken({ uid: user.id }), user: publicUser(user), project };
    });
  });

  app.post('/api/auth/login', (ctx) => {
    const email = String(ctx.body.email || '').toLowerCase().trim();
    required(ctx.body, ['email', 'password']);
    const key = 'login:' + ctx.ip + ':' + email;
    throttle(key, 8, 15 * 60e3);
    const user = q.get('SELECT * FROM users WHERE email=?', email);
    if (!user || !verifyPassword(ctx.body.password, user.password_hash)) throw new HttpError(401, 'Incorrect email or password');
    if (user.status !== 'active') throw new HttpError(403, 'This account has been suspended. Contact support.');
    clearThrottle(key);
    q.run('UPDATE users SET last_login_at=? WHERE id=?', now(), user.id);
    return { token: signToken({ uid: user.id }), user: publicUser(user) };
  });

  app.get('/api/auth/me', authed, (ctx) => ({ user: publicUser(ctx.user) }));

  app.post('/api/auth/change-password', authed, (ctx) => {
    const { current_password, new_password } = ctx.body;
    const u = q.get('SELECT * FROM users WHERE id=?', ctx.user.id);
    if (!verifyPassword(current_password || '', u.password_hash)) throw badRequest('Current password is incorrect');
    if (!pwOk(new_password)) throw badRequest('New password must be at least 8 characters');
    q.run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(new_password), u.id);
    return { ok: true };
  });

  app.put('/api/auth/profile', authed, (ctx) => {
    required(ctx.body, ['name']);
    const av = ctx.body.avatar === undefined ? ctx.user.avatar : (ctx.body.avatar === null || ctx.body.avatar === '' ? null : String(ctx.body.avatar));
    if (av && !/^av([1-9]|10)$/.test(av)) throw badRequest('Choose one of the available avatars');
    q.run('UPDATE users SET name=?, phone=?, avatar=? WHERE id=?', ctx.body.name.trim(), ctx.body.phone || null, av, ctx.user.id);
    return { user: publicUser(q.get('SELECT * FROM users WHERE id=?', ctx.user.id)) };
  });

  /* ---------- Invite & Earn ---------- */
  app.get('/api/referral', authed, (ctx) => {
    const code = referralCode(ctx.user.id), s = getSettings();
    const rows = q.all(`SELECT r.id, r.status, r.earned, r.created_at, r.paid_at, u.name FROM referrals r JOIN users u ON u.id=r.referred_id WHERE r.referrer_id=? ORDER BY r.id DESC`, ctx.user.id);
    const referred = rows.length, paid = rows.filter((r) => r.status === 'paid').length;
    return {
      code, link: `${publicUrl()}/app#/register?ref=${code}`, rate: s.referral_rate, wallet: walletBalance(ctx.user.id), currency: s.currency,
      stats: { referred, paid, conversion: referred ? Math.round((paid / referred) * 100) : 0, earned: rows.reduce((a, r) => a + r.earned, 0) },
      referrals: rows.map((r) => ({ ...r, name: r.name.split(' ')[0] + (r.name.includes(' ') ? ' ' + r.name.split(' ')[1][0] + '.' : '') })),
      activity: q.all('SELECT amount, type, note, created_at FROM wallet_tx WHERE user_id=? ORDER BY id DESC LIMIT 50', ctx.user.id),
    };
  });

  /* ---------- projects ---------- */
  app.get('/api/projects', authed, (ctx) => {
    const rows = q.all('SELECT p.* FROM projects p JOIN project_members m ON m.project_id=p.id WHERE m.user_id=? ORDER BY p.id DESC', ctx.user.id);
    return { projects: rows.map((p) => projectCard(p, ctx.user.id)) };
  });

  app.post('/api/projects', authed, (ctx) => {
    required(ctx.body, ['name']);
    const owned = q.val(`SELECT COUNT(*) FROM projects WHERE owner_id=?`, ctx.user.id);
    const defPlan = parsePlan(q.get('SELECT * FROM plans WHERE is_default=1 ORDER BY id LIMIT 1'));
    const lim = defPlan?.limits?.projects;
    // project limit = the highest plan across projects the user already owns (or default plan)
    const best = q.all(`SELECT id FROM projects WHERE owner_id=?`, ctx.user.id).map((p) => projectPlan(p.id).plan?.limits?.projects ?? lim);
    const allowed = best.length ? Math.max(...best.map((x) => (x < 0 ? Infinity : x ?? Infinity))) : lim ?? Infinity;
    if (!ctx.user.is_admin && owned >= allowed) throw new HttpError(402, `Your plan allows ${allowed} project(s). Upgrade a project's plan to create more.`);
    const id = tx(() => {
      const pid = createProjectFor(ctx.user.id, ctx.body.name.trim(), ctx.body.description, ctx.body.default_country_code);
      if (ctx.body.industry) setPS(pid, 'business_profile', { company: ctx.body.name.trim(), industry: String(ctx.body.industry).slice(0, 80) });
      return pid;
    });
    return { project: projectCard(q.get('SELECT * FROM projects WHERE id=?', id), ctx.user.id) };
  });

  app.get('/api/project', inProject, (ctx) => ({
    project: projectCard(ctx.project, ctx.user.id), permissions: ctx.perms, role: ctx.member.role, default_country_code: ctx.project.default_country_code,
  }));
  app.put('/api/project', inProject, perm('settings.manage'), (ctx) => {
    required(ctx.body, ['name']);
    q.run('UPDATE projects SET name=?, description=?, default_country_code=? WHERE id=?', ctx.body.name.trim(), ctx.body.description || null, String(ctx.body.default_country_code || ctx.project.default_country_code).replace(/\D/g, ''), ctx.project.id);
    return { ok: true };
  });
  app.delete('/api/project', inProject, (ctx) => {
    if (ctx.member.role !== 'owner') throw new HttpError(403, 'Only the project owner can delete a project');
    if (ctx.body.confirm_name !== ctx.project.name) throw badRequest('Type the project name to confirm deletion');
    q.run('DELETE FROM projects WHERE id=?', ctx.project.id);
    return { ok: true };
  });

  /* ---------- tutorials (read) ---------- */
  app.get('/api/tutorials', authed, (ctx) => {
    const rows = q.all('SELECT * FROM tutorials WHERE active=1 ' + (ctx.query.page ? 'AND page_key=? ' : '') + 'ORDER BY sort_order,id', ...(ctx.query.page ? [ctx.query.page] : []));
    const hidden = q.all('SELECT page_key FROM hidden_tutorials WHERE user_id=?', ctx.user.id).map((r) => r.page_key);
    return { hidden, tutorials: rows.map((t) => ({ id: t.id, page_key: t.page_key, title: t.title, description: t.description, language: t.language, video_id: youtubeId(t.youtube_url) })) };
  });
  // a hidden tutorial stays hidden for this user (on every device) until they bring it back themselves
  app.post('/api/tutorials/hide', authed, (ctx) => {
    const key = String(ctx.body.page_key || '').slice(0, 60);
    if (!/^[a-z0-9_\-\/]+$/i.test(key)) throw new HttpError(400, 'Invalid page');
    if (ctx.body.hidden) q.run('INSERT OR IGNORE INTO hidden_tutorials(user_id,page_key) VALUES(?,?)', ctx.user.id, key);
    else q.run('DELETE FROM hidden_tutorials WHERE user_id=? AND page_key=?', ctx.user.id, key);
    return { ok: true };
  });

  /* ---------- uploads (logos, media, photos) ---------- */
  const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico', 'video/mp4': '.mp4', 'application/pdf': '.pdf', 'audio/mpeg': '.mp3', 'audio/ogg': '.ogg' };
  app.post('/api/uploads', authed, (ctx) => {
    const { filename, mime, data, purpose, projectId } = ctx.body;
    required(ctx.body, ['filename', 'mime', 'data']);
    const ext = EXT[mime];
    if (!ext) throw badRequest('Unsupported file type. Allowed: PNG, JPG, WebP, GIF, ICO, MP4, PDF, MP3, OGG');
    const buf = Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64');
    if (!buf.length) throw badRequest('Empty file');
    const max = mime.startsWith('video/') || mime === 'application/pdf' ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
    if (buf.length > max) throw badRequest(`File too large (max ${max / 1048576} MB)`);
    if (projectId) {
      const mem = q.get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?', projectId, ctx.user.id);
      if (!mem) throw new HttpError(403, 'Not a member of this project');
    }
    if (purpose === 'brand' && !ctx.user.is_admin) throw new HttpError(403, 'Only admins can upload brand assets');
    const name = rand(12) + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    q.run('INSERT INTO uploads(user_id,project_id,filename,original_name,mime,size,purpose,created_at) VALUES(?,?,?,?,?,?,?,?)', ctx.user.id, projectId || null, name, String(filename).slice(0, 200), mime, buf.length, purpose || 'media', now());
    return { url: `/uploads/${name}`, absolute: `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/uploads/${name}`, size: buf.length };
  });

  /* ---------- team ---------- */
  app.get('/api/team', inProject, perm('team.manage'), (ctx) => {
    const rows = q.all(`SELECT u.id,u.name,u.email,u.phone,u.status,u.last_login_at,m.role,m.permissions,m.created_at FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? ORDER BY m.created_at`, ctx.project.id);
    const { plan } = projectPlan(ctx.project.id);
    return {
      members: rows.map((r) => ({ ...r, permissions: memberPerms(r), custom: !!r.permissions })),
      permissions: PERMISSIONS, role_defaults: ROLE_DEFAULTS, limit: plan?.limits?.team_members ?? -1,
    };
  });
  app.get('/api/team/agents', inProject, (ctx) =>
    ({ agents: q.all(`SELECT u.id,u.name FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=?`, ctx.project.id) }));

  app.post('/api/team', inProject, perm('team.manage'), (ctx) => {
    required(ctx.body, ['name', 'email', 'role']);
    if (!['admin', 'agent', 'viewer'].includes(ctx.body.role)) throw badRequest('Role must be admin, agent or viewer');
    if (!emailOk(ctx.body.email)) throw badRequest('Enter a valid email address');
    checkLimit(ctx.project.id, 'team_members');
    const email = ctx.body.email.toLowerCase().trim();
    let user = q.get('SELECT * FROM users WHERE email=?', email);
    let tempPassword = null;
    if (user && q.get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?', ctx.project.id, user.id)) throw new HttpError(409, 'This person is already on the team');
    if (!user) {
      tempPassword = ctx.body.password || 'Bs-' + rand(5);
      if (!pwOk(tempPassword)) throw badRequest('Password must be at least 8 characters');
      const r = q.run('INSERT INTO users(name,email,password_hash,created_at) VALUES(?,?,?,?)', ctx.body.name.trim(), email, hashPassword(tempPassword), now());
      user = q.get('SELECT * FROM users WHERE id=?', Number(r.lastInsertRowid));
    }
    const perms = Array.isArray(ctx.body.permissions) ? ctx.body.permissions.filter((p) => p in PERMISSIONS) : null;
    q.run('INSERT INTO project_members(project_id,user_id,role,permissions,invited_by,created_at) VALUES(?,?,?,?,?,?)', ctx.project.id, user.id, ctx.body.role, perms ? JSON.stringify(perms) : null, ctx.user.id, now());
    audit(ctx.user.id, ctx.project.id, 'team.add', { email, role: ctx.body.role });
    return { ok: true, user_id: user.id, temp_password: tempPassword, note: tempPassword ? 'Share this temporary password securely. It is shown only once.' : 'Existing user added to the project.' };
  });

  app.put('/api/team/:uid', inProject, perm('team.manage'), (ctx) => {
    const m = q.get('SELECT * FROM project_members WHERE project_id=? AND user_id=?', ctx.project.id, ctx.params.uid);
    if (!m) throw notFound('Team member not found');
    if (m.role === 'owner') throw new HttpError(400, 'The owner\'s role cannot be changed');
    const role = ctx.body.role ?? m.role;
    if (!['admin', 'agent', 'viewer'].includes(role)) throw badRequest('Invalid role');
    const perms = ctx.body.permissions === null ? null : Array.isArray(ctx.body.permissions) ? JSON.stringify(ctx.body.permissions.filter((p) => p in PERMISSIONS)) : m.permissions;
    q.run('UPDATE project_members SET role=?, permissions=? WHERE project_id=? AND user_id=?', role, perms, ctx.project.id, m.user_id);
    audit(ctx.user.id, ctx.project.id, 'team.update', { user: m.user_id, role });
    return { ok: true };
  });
  app.delete('/api/team/:uid', inProject, perm('team.manage'), (ctx) => {
    const m = q.get('SELECT * FROM project_members WHERE project_id=? AND user_id=?', ctx.project.id, ctx.params.uid);
    if (!m) throw notFound('Team member not found');
    if (m.role === 'owner') throw new HttpError(400, 'The owner cannot be removed');
    q.run('DELETE FROM project_members WHERE project_id=? AND user_id=?', ctx.project.id, m.user_id);
    q.run('UPDATE contacts SET assigned_to=NULL WHERE project_id=? AND assigned_to=?', ctx.project.id, m.user_id);
    return { ok: true };
  });

  void parseJson; void usage;
}
