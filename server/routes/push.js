import { q } from '../lib/db.js';
import { authed } from '../lib/auth.js';
import { verifyToken } from '../lib/crypto.js';
import { now, badRequest } from '../lib/util.js';
import { vapidKeys, validEndpoint, validKeys } from '../lib/push.js';

export default function (app) {
  app.get('/api/push/key', authed, () => ({ key: vapidKeys().publicKey }));
  // one row per browser/phone; it stops receiving when that sign-in expires
  app.post('/api/push/subscribe', authed, (ctx) => {
    const { endpoint, keys } = ctx.body;
    if (!validEndpoint(endpoint) || !validKeys(keys)) throw badRequest('This browser sent an unsupported notification address');
    const exp = verifyToken(ctx.req.headers.authorization.slice(7)).exp;
    q.run(`INSERT INTO push_subs(endpoint,user_id,p256dh,auth,expires_at,created_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, expires_at=excluded.expires_at`, endpoint, ctx.user.id, keys.p256dh, keys.auth, exp, now());
    // keep at most 10 devices per person
    q.run('DELETE FROM push_subs WHERE user_id=? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE user_id=? ORDER BY expires_at DESC, created_at DESC LIMIT 10)', ctx.user.id, ctx.user.id);
    return { ok: true };
  });
  app.post('/api/push/unsubscribe', authed, (ctx) => {
    q.run('DELETE FROM push_subs WHERE endpoint=? AND user_id=?', String(ctx.body.endpoint || ''), ctx.user.id);
    return { ok: true };
  });
}
