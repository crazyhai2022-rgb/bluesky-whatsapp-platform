import { q } from './db.js';
import { verifyToken } from './crypto.js';
import { unauthorized, forbidden, notFound, HttpError } from './util.js';
import { memberPerms } from './core.js';

/** Guard: requires a valid Bearer token. Sets ctx.user. */
export function authed(ctx) {
  const h = ctx.req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : null;
  const p = verifyToken(tok);
  if (!p) throw unauthorized('Your session has expired. Please sign in again.');
  const user = q.get('SELECT id,name,email,phone,avatar,is_admin,status FROM users WHERE id=?', p.uid);
  if (!user || user.status !== 'active') throw unauthorized('This account is not active.');
  ctx.user = user;
  // "online now" for the admin dashboard: stamp at most once a minute
  const t = Date.now(), seen = lastSeen.get(user.id) || 0;
  if (t - seen > 60000) { lastSeen.set(user.id, t); try { q.run('UPDATE users SET last_seen_at=? WHERE id=?', new Date(t).toISOString(), user.id); } catch { /* ignore */ } }
}
const lastSeen = new Map();

export function adminOnly(ctx) {
  authed(ctx);
  if (!ctx.user.is_admin) throw forbidden('Admin access required');
}

/** Guard: resolves the active project from X-Project-Id and checks membership. */
export function inProject(ctx) {
  authed(ctx);
  const pid = Number(ctx.req.headers['x-project-id'] || ctx.query.projectId);
  if (!pid) throw new HttpError(400, 'No project selected');
  const project = q.get('SELECT * FROM projects WHERE id=?', pid);
  if (!project) throw notFound('Project not found');
  const member = q.get('SELECT * FROM project_members WHERE project_id=? AND user_id=?', pid, ctx.user.id);
  if (!member) throw forbidden('You are not a member of this project');
  if (project.status !== 'active') throw forbidden('This project is suspended. Contact support.');
  ctx.project = project;
  ctx.member = member;
  ctx.perms = memberPerms(member);
}

export const perm = (key) => (ctx) => {
  if (!ctx.perms.includes(key)) throw forbidden(`Your role does not include "${key}". Ask the project owner for access.`);
};

/* simple in-memory throttle (login / webhook abuse) */
const hits = new Map();
export function throttle(key, max, windowMs) {
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  if (arr.length >= max) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
  arr.push(t);
  hits.set(key, arr);
}
export const clearThrottle = (key) => hits.delete(key);
