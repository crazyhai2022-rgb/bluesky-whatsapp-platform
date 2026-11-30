// Admin → Dashboard: visitors, sign-ups, logins, purchases and who is online right now.
import { q } from '../lib/db.js';
import { adminOnly, throttle } from '../lib/auth.js';
import { rand } from '../lib/util.js';

const day = (offset = 0) => new Date(Date.now() - offset * 864e5).toISOString().slice(0, 10);
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();

export default function (app) {
  // anonymous page-view beacon from the website and the app (random id saved in the visitor's browser, no IP, no cookies)
  app.post('/api/public/hit', (ctx) => {
    const b = ctx.body || {};
    const vid = String(b.vid || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);
    if (vid.length < 8) return { ok: true };
    throttle(`hit:${vid}`, 60, 60 * 1000);
    const area = b.area === 'app' ? 'app' : 'site', t = new Date().toISOString();
    let ref = '';
    try { ref = b.ref ? new URL(String(b.ref)).hostname.slice(0, 80) : ''; } catch { /* ignore */ }
    q.run('INSERT INTO site_visits(vid,area,path,ref,day,created_at) VALUES(?,?,?,?,?,?)', vid, area, String(b.path || '/').slice(0, 120), ref, t.slice(0, 10), t);
    return { ok: true };
  });

  app.get('/api/admin/dashboard', adminOnly, () => {
    const d0 = day(0), d7 = day(6), d30 = day(29);
    const uniq = (from, area) => q.val(`SELECT COUNT(DISTINCT vid) FROM site_visits WHERE day>=?${area ? ' AND area=?' : ''}`, ...(area ? [from, area] : [from]));
    const views = (from) => q.val('SELECT COUNT(*) FROM site_visits WHERE day>=?', from);
    const users = (where, ...p) => q.val(`SELECT COUNT(*) FROM users WHERE is_admin=0 ${where}`, ...p);
    const paidUsers = q.val(`SELECT COUNT(DISTINCT user_id) FROM payments WHERE status='paid' AND total>0`);
    const rev = (from) => q.val(`SELECT COALESCE(SUM(total),0) FROM payments WHERE status='paid' AND substr(paid_at,1,10)>=?`, from);
    const setupDone = q.val(`SELECT COUNT(DISTINCT p.owner_id) FROM projects p JOIN wa_config w ON w.project_id=p.id WHERE w.status='connected'`);
    const series = [];
    for (let i = 13; i >= 0; i--) {
      const d = day(i);
      series.push({ date: d, visitors: q.val('SELECT COUNT(DISTINCT vid) FROM site_visits WHERE day=?', d), signups: q.val(`SELECT COUNT(*) FROM users WHERE is_admin=0 AND substr(created_at,1,10)=?`, d), logins: q.val(`SELECT COUNT(*) FROM users WHERE is_admin=0 AND substr(last_login_at,1,10)=?`, d), paid: q.val(`SELECT COUNT(*) FROM payments WHERE status='paid' AND total>0 AND substr(paid_at,1,10)=?`, d) });
    }
    const planName = `(SELECT pl.name FROM subscriptions s JOIN plans pl ON pl.id=s.plan_id JOIN projects pr ON pr.id=s.project_id WHERE pr.owner_id=u.id AND s.status IN ('active','trial') ORDER BY s.id DESC LIMIT 1)`;
    const online = q.all(`SELECT u.id,u.name,u.email,u.phone,u.last_seen_at,u.last_login_at,${planName} AS plan FROM users u WHERE u.is_admin=0 AND u.last_seen_at>=? ORDER BY u.last_seen_at DESC LIMIT 100`, ago(5));
    const recent = q.all(`SELECT u.id,u.name,u.email,u.phone,u.created_at,u.last_login_at,${planName} AS plan,(SELECT COUNT(*) FROM projects p JOIN wa_config w ON w.project_id=p.id WHERE p.owner_id=u.id AND w.status='connected') AS wa FROM users u WHERE u.is_admin=0 ORDER BY u.id DESC LIMIT 12`);
    const payments = q.all(`SELECT p.id,p.total,p.currency,p.gateway,p.status,p.created_at,p.paid_at,u.name,u.email,pl.name AS plan,p.cycle FROM payments p JOIN users u ON u.id=p.user_id JOIN plans pl ON pl.id=p.plan_id WHERE p.status IN ('paid','pending_manual') ORDER BY p.id DESC LIMIT 10`);
    const planSplit = q.all(`SELECT pl.name, COUNT(*) AS n FROM subscriptions s JOIN plans pl ON pl.id=s.plan_id WHERE s.status IN ('active','trial') AND s.id IN (SELECT MAX(id) FROM subscriptions GROUP BY project_id) GROUP BY pl.id ORDER BY n DESC`);
    const sources = q.all(`SELECT CASE WHEN ref='' THEN 'Direct' ELSE ref END AS source, COUNT(DISTINCT vid) AS n FROM site_visits WHERE day>=? GROUP BY source ORDER BY n DESC LIMIT 6`, d30);
    return {
      visitors: { today: uniq(d0), week: uniq(d7), month: uniq(d30), views_today: views(d0), views_month: views(d30), site_today: uniq(d0, 'site') },
      users: { total: users(''), today: users('AND substr(created_at,1,10)>=?', d0), week: users('AND substr(created_at,1,10)>=?', d7), logged_in_today: users('AND substr(last_login_at,1,10)>=?', d0), logged_in_week: users('AND substr(last_login_at,1,10)>=?', d7), online: online.length, setup_done: setupDone, paying: paidUsers },
      money: { today: rev(d0), week: rev(d7), month: rev(d30), total: rev('0000'), pending: q.val(`SELECT COUNT(*) FROM payments WHERE status='pending_manual' AND proof_at IS NOT NULL`) },
      series, online, recent, payments, plans: planSplit, sources,
    };
  });
  void rand;
}
