// "Continue with Google": classic OAuth 2.0 authorization-code flow. The platform admin pastes the Google Client ID and
// Client Secret (Admin → Google Login); the secret is stored encrypted and never sent back to the browser.
import { q } from '../lib/db.js';
import { adminOnly } from '../lib/auth.js';
import { encrypt, decrypt, mask, hashPassword, signToken, verifyToken } from '../lib/crypto.js';
import { now, badRequest, rand, parseJson, HttpError } from '../lib/util.js';
import { audit, publicUrl } from '../lib/core.js';

const AUTH_URL = () => process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = () => process.env.GOOGLE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const KEY = 'google_login';
export const redirectUri = () => `${publicUrl()}/api/auth/google/callback`;

export function googleConfig() {
  const c = parseJson(q.get('SELECT value FROM platform_secrets WHERE key=?', KEY)?.value, {});
  let secret = '';
  try { secret = c.secret ? decrypt(c.secret) : ''; } catch { secret = ''; }
  return { enabled: !!c.enabled && !!c.client_id && !!secret, on: !!c.enabled, client_id: c.client_id || '', secret, allow_signup: c.allow_signup !== false };
}
export const googleEnabled = () => googleConfig().enabled;

const view = () => {
  const c = googleConfig();
  return { enabled: c.on, ready: c.enabled, client_id: c.client_id, secret: c.secret ? mask(c.secret) : '', has_secret: !!c.secret, allow_signup: c.allow_signup, redirect_uri: redirectUri(), origin: publicUrl() };
};

export default function (app) {
  app.get('/api/admin/google-login', adminOnly, () => ({ config: view() }));
  app.put('/api/admin/google-login', adminOnly, (ctx) => {
    const b = ctx.body, cur = googleConfig();
    const client_id = b.client_id !== undefined ? String(b.client_id).trim() : cur.client_id;
    if (client_id && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(client_id)) throw badRequest('Client ID should look like 1234567890-abc123.apps.googleusercontent.com');
    let secret = cur.secret;
    if (typeof b.secret === 'string' && b.secret.trim() && !b.secret.includes('•') && b.secret.trim() !== mask(cur.secret)) secret = b.secret.trim();
    if (secret && /\s/.test(secret)) throw badRequest('Client Secret must not contain spaces');
    const enabled = !!b.enabled;
    if (enabled && (!client_id || !secret)) throw badRequest('Add both the Client ID and the Client Secret before turning Google login on');
    const value = JSON.stringify({ enabled, client_id, secret: secret ? encrypt(secret) : '', allow_signup: b.allow_signup !== false });
    q.run('INSERT INTO platform_secrets(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', KEY, value);
    audit(ctx.user.id, null, 'admin.google_login', { enabled });
    return { config: view() };
  });

  const back = (ctx, params) => {
    ctx.res.writeHead(302, { Location: `/app#/login?${new URLSearchParams(params)}`, 'Cache-Control': 'no-store' });
    ctx.res.end(); ctx.sent = true;
  };

  app.get('/api/auth/google/start', (ctx) => {
    const c = googleConfig();
    if (!c.enabled) return back(ctx, { google_error: 'Google sign-in is not set up yet.' });
    const state = signToken({ g: 1, n: rand(8), ref: String(ctx.query.ref || '').slice(0, 40) }, 600);
    const u = new URL(AUTH_URL());
    u.search = new URLSearchParams({ client_id: c.client_id, redirect_uri: redirectUri(), response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account', access_type: 'online' }).toString();
    ctx.res.writeHead(302, { Location: u.toString(), 'Cache-Control': 'no-store' }); ctx.res.end(); ctx.sent = true;
  });

  app.get('/api/auth/google/callback', async (ctx) => {
    try {
      const c = googleConfig();
      if (!c.enabled) throw new HttpError(400, 'Google sign-in is not set up.');
      if (ctx.query.error) throw new HttpError(400, ctx.query.error === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in failed.');
      const st = verifyToken(String(ctx.query.state || ''));
      if (!st?.g || !ctx.query.code) throw new HttpError(400, 'Sign-in link expired. Please try again.');
      const r = await fetch(TOKEN_URL(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: String(ctx.query.code), client_id: c.client_id, client_secret: c.secret, redirect_uri: redirectUri(), grant_type: 'authorization_code' }) });
      const tok = await r.json().catch(() => ({}));
      if (!r.ok || !tok.id_token) throw new HttpError(400, tok.error === 'invalid_client' ? 'Google rejected the Client ID / Secret. Ask the admin to check them.' : 'Google could not confirm your sign-in. Please try again.');
      const p = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString('utf8'));
      const issOk = !!process.env.GOOGLE_OAUTH_TOKEN_URL || /^(https:\/\/)?accounts\.google\.com$/.test(p.iss || ''); // custom token URL = test server
      if (p.aud !== c.client_id || !issOk || p.exp * 1000 < Date.now() - 60e3) throw new HttpError(400, 'Google sign-in could not be verified.');
      const email = String(p.email || '').toLowerCase();
      if (!email || p.email_verified === false || p.email_verified === 'false') throw new HttpError(400, 'Your Google email is not verified.');
      let user = q.get('SELECT * FROM users WHERE email=?', email);
      if (user && user.status !== 'active') throw new HttpError(403, 'This account has been suspended. Contact support.');
      if (!user) {
        if (!c.allow_signup) throw new HttpError(403, 'No account exists for this Google email. Please sign up first.');
        const id = Number(q.run('INSERT INTO users(name,email,password_hash,created_at) VALUES(?,?,?,?)', String(p.name || email.split('@')[0]).slice(0, 80), email, hashPassword(rand(24)), now()).lastInsertRowid);
        user = q.get('SELECT * FROM users WHERE id=?', id);
        if (st.ref) { const o = q.get('SELECT user_id FROM referral_codes WHERE code=?', String(st.ref).toUpperCase()); if (o && o.user_id !== id) q.run('INSERT OR IGNORE INTO referrals(referrer_id, referred_id, created_at) VALUES(?,?,?)', o.user_id, id, now()); }
        audit(id, null, 'auth.google_signup', {});
      }
      q.run('UPDATE users SET last_login_at=? WHERE id=?', now(), user.id);
      return back(ctx, { google_token: signToken({ uid: user.id }) });
    } catch (e) {
      return back(ctx, { google_error: e instanceof HttpError ? e.message : 'Google sign-in failed. Please try again.' });
    }
  });
}
