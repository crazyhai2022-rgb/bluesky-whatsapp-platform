import fs from 'node:fs';
import path from 'node:path';
import { q, tx } from '../lib/db.js';
import { authed, inProject, perm, throttle, clearThrottle } from '../lib/auth.js';
import { hashPassword, verifyPassword, signToken, DATA_DIR } from '../lib/crypto.js';
import { now, required, badRequest, notFound, rand, parseJson, youtubeId, HttpError } from '../lib/util.js';
import { getSettings, projectPlan, parsePlan, usage, checkLimit, audit, PERMISSIONS, ROLE_DEFAULTS, memberPerms, getWa, referralCode, walletBalance, publicUrl } from '../lib/core.js';

export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, is_admin: !!u.is_admin });
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const pwOk = (p) => typeof p === 'string' && p.length >= 8;

export function projectCard(p, userId) {
  const m = q.get('SELECT role FROM project_members WHERE project_id=? AND user_id=?', p.id, userId);
  const setup = setupProgress(p.id);
  return { id: p.id, name: p.name, description: p.description, status: p.status, created_at: p.created_at, role: m?.role, setup };
}

/** The 3 onboarding steps shown in Quick Start. */
export function setupProgress(pid) {
  const wa = getWa(pid);
  const step1 = !!wa && wa.status === 'connected';
  const tpl = q.val('SELECT COUNT(*) FROM templates WHERE project_id=?', pid);
  const ct = q.val('SELECT COUNT(*) FROM contacts WHERE project_id=?', pid);
  const au = q.val('SELECT COUNT(*) FROM flows WHERE project_id=?', pid) + q.val('SELECT COUNT(*) FROM chatbot_rules WHERE project_id=?', pid);
  const { hasSubscription } = projectPlan(pid);
  const steps = [
    { key: 'whatsapp', title: 'WhatsApp Cloud API / Account setup', done: step1, route: '/settings/whatsapp',
      hint: 'Add your Facebook Developer credentials and verify the webhook.' },
    { key: 'content', title: 'Templates, contacts & automation', done: tpl > 0 && ct > 0 && au > 0, route: tpl === 0 ? '/templates' : ct === 0 ? '/contacts' : '/flows',
      hint: `${tpl} template(s), ${ct} contact(s), ${au} automation(s) so far.`, partial: { templates: tpl > 0, contacts: ct > 0, automation: au > 0 } },
    { key: 'plan', title: 'Plan & payment setup', done: hasSubscription, route: '/subscription', hint: 'Choose a plan and complete checkout.' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const current = steps.findIndex((s) => !s.done);
  return { steps, done: doneCount, total: steps.length, percent: Math.round((doneCount / steps.length) * 100), current: current === -1 ? null : current, complete: doneCount === steps.length };
}

export default function (app) {
  /* ---------- public ---------- */
  app.get('/api/public/config', () => {
    const s = getSettings();
    const plans = q.all('SELECT * FROM plans WHERE visible=1 ORDER BY sort_order,id').map(parsePlan);
    return {
      brand: { name: s.brand_name, tagline: s.tagline, logo_url: s.logo_url, favicon_url: s.favicon_url, accent_color: s.accent_color, support_email: s.support_email, support_phone: s.support_phone, website_url: s.website_url, footer_links: s.footer_links, white_label: s.white_label },
      plans: plans.map((p) => ({ id: p.id, name: p.name, price_monthly: p.price_monthly })),
    };
  });

  /* ---------- auth ---------- */
  app.post('/api/auth/register', (ctx) => {
    const { name, email, password, phone } = ctx.body;
    required(ctx.body, ['name', 'email', 'password']);
    throttle('reg:' + ctx.ip, 10, 3600e3);
    if (!emailOk(email)) throw badRequest('Enter a valid email address');
    if (!pwOk(password)) throw badRequest('Password must be at least 8 characters');
    if (q.get('SELECT 1 FROM users WHERE email=?', email.toLowerCase())) throw new HttpError(409, 'An account with this email already exists');
    const r = q.run('INSERT INTO users(name,email,phone,password_hash,created_at) VALUES(?,?,?,?,?)', name.trim(), email.toLowerCase().trim(), phone || null, hashPassword(password), now());
    const user = q.get('SELECT * FROM users WHERE id=?', Number(r.lastInsertRowid));
    if (ctx.body.ref) {
      const owner = q.get('SELECT user_id FROM referral_codes WHERE code=?', String(ctx.body.ref).trim().toUpperCase());
      if (owner && owner.user_id !== user.id) q.run('INSERT OR IGNORE INTO referrals(referrer_id, referred_id, created_at) VALUES(?,?,?)', owner.user_id, user.id, now());
    }
    return { token: signToken({ uid: user.id }), user: publicUser(user) };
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
    q.run('UPDATE users SET name=?, phone=? WHERE id=?', ctx.body.name.trim(), ctx.body.phone || null, ctx.user.id);
    return { user: publicUser(q.get('SELECT * FROM users WHERE id=?', ctx.user.id)) };
  });

  /* ---------- Invite & Earn ---------- */
  app.get('/api/referral', authed, (ctx) => {
    const code = referralCode(ctx.user.id), s = getSettings();
    const rows = q.all(`SELECT r.id, r.status, r.earned, r.created_at, r.paid_at, u.name FROM referrals r JOIN users u ON u.id=r.referred_id WHERE r.referrer_id=? ORDER BY r.id DESC`, ctx.user.id);
    const referred = rows.length, paid = rows.filter((r) => r.status === 'paid').length;
    return {
      code, link: `${publicUrl()}/#/register?ref=${code}`, rate: s.referral_rate, wallet: walletBalance(ctx.user.id), currency: s.currency,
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
    return tx(() => {
      const r = q.run('INSERT INTO projects(owner_id,name,description,default_country_code,created_at) VALUES(?,?,?,?,?)', ctx.user.id, ctx.body.name.trim(), ctx.body.description || null, String(ctx.body.default_country_code || '91').replace(/\D/g, ''), now());
      const id = Number(r.lastInsertRowid);
      q.run(`INSERT INTO project_members(project_id,user_id,role,created_at) VALUES(?,?,'owner',?)`, id, ctx.user.id, now());
      q.run('INSERT INTO wa_config(project_id,verify_token,updated_at) VALUES(?,?,?)', id, 'bsa_' + rand(12), now());
      audit(ctx.user.id, id, 'project.create', { name: ctx.body.name });
      return { project: projectCard(q.get('SELECT * FROM projects WHERE id=?', id), ctx.user.id) };
    });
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
    return { tutorials: rows.map((t) => ({ id: t.id, page_key: t.page_key, title: t.title, description: t.description, language: t.language, video_id: youtubeId(t.youtube_url) })) };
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
