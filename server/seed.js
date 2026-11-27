import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { q, tx, db } from './lib/db.js';
import { hashPassword, encrypt, DATA_DIR } from './lib/crypto.js';
import { now, rand } from './lib/util.js';
import { setPS } from './lib/core.js';
import { TUTORIAL_PAGES } from './routes/admin.js';

export const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@blueskyagency.site';
const PROD = process.env.NODE_ENV === 'production';
const GENERATED = !process.env.ADMIN_PASSWORD && PROD;
// Production never uses a well-known password: set ADMIN_PASSWORD, or a random one is generated and printed once.
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (PROD ? crypto.randomBytes(9).toString('base64url') : 'ChangeMe@123');
const DEMO = { email: 'demo@blueskyagency.site', password: 'Demo@12345' };
const AGENT = { email: 'agent@blueskyagency.site', password: 'Agent@12345' };

/* placeholder tutorial video: replace from Admin → Tutorial Videos */
const PLACEHOLDER_VIDEO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

/** Plans, gateways, tutorials, admin account. Safe for production. */
export function seedBase() {
  tx(() => {
    q.run('INSERT INTO users(name,email,password_hash,is_admin,created_at) VALUES(?,?,?,1,?)', 'Platform Admin', ADMIN_EMAIL, hashPassword(ADMIN_PASSWORD), now());
    const plans = [
      ['Starter', 'starter', 'Try the platform with core features', 0, 0, 0, { projects: 1, messages: 1000, contacts: 500, team_members: 2, templates: 5 }, ['Shared team inbox', 'Campaigns & templates', 'Keyword chatbot', 'CSV import / export'], 1],
      ['Growth', 'growth', 'For growing businesses', 999, 2699, 9999, { projects: 3, messages: 20000, contacts: 10000, team_members: 5, templates: 25 }, ['Everything in Starter', 'Automation flows', 'Shopify & WooCommerce', 'AI bot replies'], 0],
      ['Pro', 'pro', 'For teams and agencies', 2499, 6999, 24999, { projects: 10, messages: 100000, contacts: 100000, team_members: 20, templates: 100 }, ['Everything in Growth', 'Role-based permissions', 'Priority support', 'API access'], 0],
      ['Enterprise', 'enterprise', 'No limits', 5999, 16999, 59999, { projects: -1, messages: -1, contacts: -1, team_members: -1, templates: -1 }, ['Unlimited everything', 'Dedicated onboarding', 'Custom integrations'], 0],
    ];
    plans.forEach((p, i) => q.run('INSERT INTO plans(name,slug,tagline,price_monthly,price_quarterly,price_yearly,limits,features,trial_days,visible,is_default,sort_order,created_at) VALUES(?,?,?,?,?,?,?,?,0,1,?,?,?)', p[0], p[1], p[2], p[3], p[4], p[5], JSON.stringify(p[6]), JSON.stringify(p[7]), p[8], i, now()));
    const gw = [
      ['razorpay', 'Razorpay', 'domestic', ['UPI', 'Cards', 'Netbanking', 'Wallets']],
      ['cashfree', 'Cashfree', 'domestic', ['UPI', 'Cards', 'Netbanking', 'Wallets']],
      ['stripe', 'Stripe', 'international', ['International cards']],
      ['manual', 'Bank transfer / UPI (manual)', 'offline', ['Bank transfer', 'UPI']],
    ];
    gw.forEach((g, i) => q.run('INSERT INTO gateways(key,name,scope,methods,enabled,mode,sort_order) VALUES(?,?,?,?,0,?,?)', g[0], g[1], g[2], JSON.stringify(g[3]), 'test', i));
    TUTORIAL_PAGES.forEach((p, i) =>
      q.run('INSERT INTO tutorials(page_key,title,description,youtube_url,language,sort_order,active,created_at) VALUES(?,?,?,?,?,?,1,?)', p.key, `How ${p.label} works`, `A short walkthrough of ${p.label}. (Placeholder video: replace it in Admin → Tutorial Videos.)`, PLACEHOLDER_VIDEO, 'English', i, now()));
  });
  console.log(`[seed] Created admin ${ADMIN_EMAIL}${GENERATED ? `  (generated password, shown once: ${ADMIN_PASSWORD})` : ''}`);
  if ((process.env.SEED_DEMO ?? (PROD ? '0' : '1')) === '1') seedDemo();
}

/* ------------------------------------------------------------------ demo data */
function prng(seed) { let a = seed; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function seedDemo() {
  const R = prng(42), pick = (a) => a[Math.floor(R() * a.length)], between = (a, b) => a + Math.floor(R() * (b - a + 1));
  const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
  const H = 3600e3, D = 86400e3;

  tx(() => {
    const mkUser = (name, email, pw) => Number(q.run('INSERT INTO users(name,email,password_hash,created_at) VALUES(?,?,?,?)', name, email, hashPassword(pw), now()).lastInsertRowid);
    const owner = mkUser('Demo Owner', DEMO.email, DEMO.password);
    const agent = mkUser('Priya Agent', AGENT.email, AGENT.password);
    const viewer = mkUser('Vikram Viewer', 'viewer@blueskyagency.site', 'Viewer@12345');

    const pid = Number(q.run('INSERT INTO projects(owner_id,name,description,created_at) VALUES(?,?,?,?)', owner, 'Demo Store', 'Sample project with test data (sandbox WhatsApp connection)', iso(40 * D)).lastInsertRowid);
    q.run(`INSERT INTO project_members(project_id,user_id,role,created_at) VALUES(?,?,?,?)`, pid, owner, 'owner', now());
    q.run(`INSERT INTO project_members(project_id,user_id,role,created_at) VALUES(?,?,?,?)`, pid, agent, 'agent', now());
    q.run(`INSERT INTO project_members(project_id,user_id,role,created_at) VALUES(?,?,?,?)`, pid, viewer, 'viewer', now());
    // sandbox WhatsApp connection: token starts with MOCK so nothing reaches Meta
    q.run(`INSERT INTO wa_config(project_id,mode,app_id,app_secret,access_token,business_account_id,phone_number_id,verify_token,status,status_message,display_phone,verified_name,quality_rating,webhook_verified_at,last_checked_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      pid, 'cloud_api', '300000000000001', encrypt('mock_app_secret'), encrypt('MOCK_demo_token'), '200000000000001', '100000000000001', 'bsa_demo_verify', 'connected', 'Connected', '+91 90000 00000', 'Demo Store (sandbox)', 'GREEN', now(), now(), now());
    // demo project is on the Growth plan (paid, yearly) so limits are roomy; the empty project below has no plan yet
    const growth = q.get(`SELECT * FROM plans WHERE slug='growth'`);
    q.run('INSERT INTO subscriptions(project_id,plan_id,cycle,status,started_at,ends_at,amount) VALUES(?,?,?,?,?,?,?)', pid, growth.id, 'yearly', 'active', iso(30 * D), iso(-335 * D), 11798.82);
    const payId = Number(q.run(`INSERT INTO payments(project_id,user_id,plan_id,cycle,gateway,mode,subtotal,tax,total,currency,status,provider_payment_id,created_at,paid_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, pid, owner, growth.id, 'yearly', 'razorpay', 'test', 9999, 1799.82, 11798.82, 'INR', 'paid', 'test_seed', iso(30 * D), iso(30 * D)).lastInsertRowid);
    q.run('INSERT INTO invoices(number,project_id,payment_id,plan_name,cycle,subtotal,tax,total,currency,gateway,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', `BSA-${new Date().getFullYear()}-00001`, pid, payId, 'Growth', 'yearly', 9999, 1799.82, 11798.82, 'INR', 'razorpay', iso(30 * D));
    // second, empty project to test the "setup pending" experience
    const p2 = Number(q.run('INSERT INTO projects(owner_id,name,description,created_at) VALUES(?,?,?,?)', owner, 'New Project (empty)', 'Empty project: use it to walk through onboarding', iso(1 * D)).lastInsertRowid);
    q.run(`INSERT INTO project_members(project_id,user_id,role,created_at) VALUES(?,?,?,?)`, p2, owner, 'owner', now());
    q.run('INSERT INTO wa_config(project_id,verify_token,updated_at) VALUES(?,?,?)', p2, 'bsa_' + rand(12), now());

    // groups & contacts
    const groups = ['VIP Customers', 'Newsletter', 'Leads'].map((n) => Number(q.run('INSERT INTO groups_(project_id,name,description,created_at) VALUES(?,?,?,?)', pid, n, null, now()).lastInsertRowid));
    const names = ['Aarav Mehta', 'Priya Sharma', 'Rohan Verma', 'Ananya Iyer', 'Karan Patel', 'Sneha Reddy', 'Vivek Gupta', 'Neha Kapoor', 'Arjun Nair', 'Isha Malhotra', 'Rahul Joshi', 'Pooja Singh', 'Manish Kumar', 'Divya Menon', 'Sanjay Rao', 'Kavya Shah', 'Amit Bansal', 'Riya Desai', 'Nikhil Jain', 'Meera Pillai', 'Harsh Agarwal', 'Tanvi Kulkarni', 'Siddharth Bose', 'Aditi Chopra', 'Yash Thakur', 'Simran Kaur', 'Deepak Yadav', 'Lavanya Krishnan', 'Gaurav Saxena', 'Bhavna Trivedi'];
    const cities = ['Mumbai', 'Delhi', 'Bengaluru', 'Ahmedabad', 'Pune', 'Chennai', 'Hyderabad', 'Jaipur'];
    const tagPool = ['Repeat Buyer', 'COD', 'Lead', 'VIP', 'Newsletter', 'Earbuds'];
    const contacts = names.map((n, i) => {
      const phone = '9198' + String(10000000 + i * 137519).slice(0, 8);
      const id = Number(q.run(`INSERT INTO contacts(project_id,name,phone,email,city,tags,source,created_at) VALUES(?,?,?,?,?,?,?,?)`, pid, n, phone, `${n.split(' ')[0].toLowerCase()}@example.com`, pick(cities), JSON.stringify([...new Set([pick(tagPool), pick(tagPool)])]), pick(['manual', 'import', 'whatsapp']), iso(between(1, 38) * D)).lastInsertRowid);
      q.run('INSERT INTO contact_groups VALUES(?,?)', id, groups[i % 3]);
      if (i % 4 === 0) q.run('INSERT OR IGNORE INTO contact_groups VALUES(?,?)', id, groups[0]);
      return { id, phone, name: n };
    });
    q.run('UPDATE contacts SET subscribed=0 WHERE id=?', contacts[29].id);

    // templates
    const T = (name, cat, body, status, extra = {}) => Number(q.run(`INSERT INTO templates(project_id,name,category,language,header_type,header_media_url,body,footer,buttons,sample_values,status,meta_template_id,rejection_reason,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      pid, name, cat, 'en', extra.header || 'NONE', extra.media || null, body, extra.footer || null, JSON.stringify(extra.buttons || []), JSON.stringify(extra.samples || []), status, 'MOCK' + rand(4), extra.reason || null, iso(20 * D), now()).lastInsertRowid);
    const tWelcome = T('welcome_message', 'UTILITY', 'Hi {{1}}, welcome to Demo Store! Reply to this message any time and our team will help you.', 'APPROVED', { samples: ['Priya'] });
    const tOrder = T('order_confirmation', 'UTILITY', 'Hi {{1}}, your order #{{2}} is confirmed. We will notify you when it ships.', 'APPROVED', { samples: ['Priya', '10234'] });
    const tOffer = T('limited_time_offer', 'MARKETING', 'Hi {{1}}, get {{2}}% off on all orders today with code {{3}}. Offer ends tonight.', 'APPROVED', { footer: 'Reply STOP to opt out', buttons: [{ type: 'URL', text: 'Shop now', url: 'https://example.com/shop' }], samples: ['Priya', '20', 'SAVE20'] });
    T('event_invitation', 'MARKETING', 'Hi {{1}}, you are invited to our live session on {{2}} at {{3}}. Seats are limited.', 'PENDING', { samples: ['Priya', '3 Dec', '3 PM'] });
    T('feedback_request', 'MARKETING', 'Hi {{1}}, how was your experience with us? Reply and let us know.', 'REJECTED', { reason: 'Marketing template should include an opt-out line', samples: ['Priya'] });
    T('holiday_greeting', 'MARKETING', 'Warm wishes from all of us at Demo Store, {{1}}!', 'DRAFT', { samples: ['Priya'] });

    // campaigns + historical messages
    const camp = (name, tpl, status, daysAgo, count, vars) => {
      const cid = Number(q.run(`INSERT INTO campaigns(project_id,name,template_id,audience,variables,status,started_at,completed_at,total,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, pid, name, tpl, JSON.stringify({ type: 'all' }), JSON.stringify(vars), status, iso(daysAgo * D), status === 'completed' ? iso(daysAgo * D - 600e3) : null, count, owner, iso(daysAgo * D + H)).lastInsertRowid);
      return cid;
    };
    const c1 = camp('Diwali Sale Announcement', tOffer, 'completed', 18, 20, ['name', 'text:25', 'text:DIWALI25']);
    const c2 = camp('Welcome New Customers', tWelcome, 'completed', 9, 12, ['name']);
    camp('Weekend Flash Offer', tOffer, 'scheduled', -2, 0, ['name', 'text:15', 'text:WEEKEND15']);
    q.run(`UPDATE campaigns SET status='scheduled', scheduled_at=?, started_at=NULL WHERE name='Weekend Flash Offer'`, iso(-2 * D));

    const ins = db.prepare(`INSERT INTO messages(project_id,contact_id,phone,direction,type,body,template_name,status,source,campaign_id,error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const msg = (c, dir, body, status, source, at, extra = {}) => ins.run(pid, c.id, c.phone, dir, extra.type || 'text', body, extra.tpl || null, status, source, extra.campaign || null, extra.error || null, at, at);
    const outStatus = () => { const r = R(); return r < 0.08 ? 'failed' : r < 0.45 ? 'read' : r < 0.9 ? 'delivered' : 'sent'; };
    // campaign sends
    contacts.slice(0, 20).forEach((c, i) => { const s = outStatus(); msg(c, 'out', `Hi ${c.name.split(' ')[0]}, get 25% off on all orders today with code DIWALI25.`, s, 'campaign', iso(18 * D - i * 1000), { type: 'template', tpl: 'limited_time_offer', campaign: c1, error: s === 'failed' ? 'Message undeliverable (131026): recipient not on WhatsApp' : null }); });
    contacts.slice(0, 12).forEach((c, i) => msg(c, 'out', `Hi ${c.name.split(' ')[0]}, welcome to Demo Store!`, outStatus() === 'failed' ? 'delivered' : 'read', 'campaign', iso(9 * D - i * 1000), { type: 'template', tpl: 'welcome_message', campaign: c2 }));
    // 30 days of conversation traffic
    const bodiesIn = ['Hi, is this available?', 'What is the price?', 'Order status please', 'Do you deliver to my city?', 'Thanks!', 'Can I get a discount?', 'Need help with my order', 'Yes, please confirm.', 'When can I visit?'];
    const bodiesOut = ['Hello! Thanks for reaching out, how can we help?', 'Yes, it is available and ships within 2 days.', 'Your order is on the way.', 'Happy to help!', 'We deliver across India.'];
    for (let d = 29; d >= 2; d--) {
      const n = between(4, 14);
      for (let k = 0; k < n; k++) {
        const c = pick(contacts), at = iso(d * D - between(0, 20) * H);
        msg(c, 'in', pick(bodiesIn), 'received', 'customer', at);
        const bot = R() < 0.5;
        msg(c, 'out', bot ? 'Thanks for your message! Our team will reply shortly.' : pick(bodiesOut), outStatus() === 'failed' ? 'delivered' : outStatus(), bot ? pick(['bot', 'flow']) : 'agent', new Date(new Date(at).getTime() + 60e3).toISOString());
      }
    }
    // live inbox (inside the 24h window so replies work)
    const live = [['Hi, is the earphone available now?', 2], ['When can I visit the store?', 1], ['Payment done!', 0], ['Annual plan please', 3], ['4 PM works', 0], ['Can you share the price list?', 1]];
    live.forEach(([text, unread], i) => {
      const c = contacts[i + 1], at = iso((i + 1) * 1.5 * H);
      msg(c, 'out', 'Hello! Thanks for your interest. How can we help?', 'read', 'agent', iso((i + 1) * 1.5 * H + 3600e3));
      msg(c, 'in', text, 'received', 'customer', at);
      q.run('UPDATE contacts SET last_message_at=?, last_inbound_at=?, last_message_preview=?, unread=?, assigned_to=? WHERE id=?', at, at, text, unread, i % 2 ? agent : null, c.id);
    });
    // preview text for the rest
    for (const c of contacts) {
      const last = q.get('SELECT body,created_at,direction FROM messages WHERE contact_id=? ORDER BY id DESC LIMIT 1', c.id);
      if (last && !q.get('SELECT last_message_at FROM contacts WHERE id=? AND last_message_at IS NOT NULL', c.id)) q.run('UPDATE contacts SET last_message_at=?, last_message_preview=? WHERE id=?', last.created_at, last.body, c.id);
    }

    // automation
    q.run(`INSERT INTO flows(project_id,name,trigger_type,trigger_value,steps,active,runs,created_at) VALUES(?,?,?,?,?,1,14,?)`, pid, 'Pricing enquiry', 'keyword', 'price,pricing,cost', JSON.stringify([{ type: 'send_text', text: 'Hi {{first_name}}! Here is our price list. Prices start at ₹499.' }, { type: 'wait', seconds: 5 }, { type: 'send_text', text: 'Reply BUY to place an order or AGENT to talk to us.' }, { type: 'add_tag', tag: 'Price Enquiry' }]), now());
    q.run(`INSERT INTO flows(project_id,name,trigger_type,trigger_value,steps,active,runs,created_at) VALUES(?,?,?,?,?,1,6,?)`, pid, 'New contact welcome', 'new_contact', null, JSON.stringify([{ type: 'send_text', text: 'Welcome {{name}}! 👋 You are now connected with Demo Store.' }, { type: 'add_tag', tag: 'New' }]), now());
    const rule = (k, m, r, h) => q.run('INSERT INTO chatbot_rules(project_id,keywords,match_type,reply,hits,created_at) VALUES(?,?,?,?,?,?)', pid, k, m, r, h, now());
    rule('hi,hello,hey', 'exact', 'Hi {{first_name}}! How can we help you today?', 31);
    rule('hours,timing,open', 'contains', 'We are open Monday to Saturday, 10 AM to 7 PM.', 12);
    rule('address,location,where', 'contains', 'Visit us at 12 MG Road, Bengaluru. Maps: https://maps.example.com/demo', 9);
    rule('refund,return', 'contains', 'Returns are accepted within 7 days of delivery. Reply with your order number and we will help.', 4);
    setPS(pid, 'automation', { welcome: { enabled: true, text: 'Hi {{first_name}}! Thanks for contacting Demo Store. How can we help?' }, away: { enabled: false, text: 'We are away right now and will reply when we are back.', hours: { tz: 'Asia/Kolkata', start: '10:00', end: '19:00', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] } }, quick_replies: [{ title: 'Thanks', text: 'Thank you for contacting us!' }, { title: 'Share address', text: 'Our store: 12 MG Road, Bengaluru.' }] });

    // orders
    [['Priya Sharma', 1, 1799, 'delivered', 'whatsapp'], ['Rohan Verma', 2, 2398, 'shipped', 'shopify'], ['Ananya Iyer', 3, 699, 'confirmed', 'whatsapp'], ['Karan Patel', 4, 1299, 'pending', 'woocommerce'], ['Sneha Reddy', 5, 499, 'cancelled', 'shopify'], ['Vivek Gupta', 6, 3499, 'delivered', 'whatsapp']].forEach(([n, ci, total, status, src], i) => {
      const c = contacts[ci];
      q.run('INSERT INTO orders(project_id,contact_id,source,external_id,customer_name,phone,items,total,status,address,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', pid, c.id, src, src === 'whatsapp' ? null : String(1000 + i), n, c.phone, JSON.stringify([{ name: pick(['Wireless Earbuds', 'Smart Watch', 'Phone Case', 'Power Bank']), qty: 1, price: total }]), total, status, 'B-302, Shree Residency, Ahmedabad - 380009', iso((i + 1) * 3 * D));
    });
    q.run('INSERT INTO qr_codes(project_id,label,phone,message,created_at) VALUES(?,?,?,?,?)', pid, 'Store counter', '919000000000', 'Hi, I would like to know more', now());

    // tutorial pages already seeded; demo gateways: enable Razorpay in test mode so checkout can be tried
    q.run(`UPDATE gateways SET enabled=1, mode='test' WHERE key='razorpay'`);
    q.run(`UPDATE gateways SET enabled=1, mode='test', config=? WHERE key='manual'`, JSON.stringify({ instructions: 'Bank: Demo Bank · A/C 0000000000 · IFSC DEMO0000001 · UPI: demo@upi. Send the reference after paying.' }));
  });
  console.log(`[seed] Demo data ready. Demo login: ${DEMO.email} / ${DEMO.password}  ·  Agent: ${AGENT.email} / ${AGENT.password}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--reset')) {
    db.close();
    for (const f of ['app.db', 'app.db-wal', 'app.db-shm']) fs.rmSync(`${DATA_DIR}/${f}`, { force: true });
    console.log('[seed] Database deleted. Restart the server to recreate and seed it (npm start).');
  } else if (q.get('SELECT 1 FROM users LIMIT 1')) console.log('[seed] Database already has data. Use "npm run seed:reset" to start over.');
  else seedBase();
}
