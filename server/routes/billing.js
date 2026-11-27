import crypto from 'node:crypto';
import { q } from '../lib/db.js';
import { inProject, perm } from '../lib/auth.js';
import { decrypt } from '../lib/crypto.js';
import { now, required, badRequest, notFound, parseJson, HttpError } from '../lib/util.js';
import { getSettings, projectPlan, parsePlan, usage, publicUrl, audit, walletBalance } from '../lib/core.js';
import { activate, markPaid, GATEWAY_FIELDS } from './admin.js';

const r2 = (n) => Math.round(n * 100) / 100;
const CYCLE_FIELD = { monthly: 'price_monthly', quarterly: 'price_quarterly', yearly: 'price_yearly' };

export function priceFor(plan, cycle, settings) {
  const base = Number(plan[CYCLE_FIELD[cycle]] || 0);
  if (!settings.tax_enabled || !settings.tax_rate || base === 0) return { subtotal: r2(base), tax: 0, total: r2(base) };
  const rate = Number(settings.tax_rate) / 100;
  if (settings.prices_include_tax) { const sub = base / (1 + rate); return { subtotal: r2(sub), tax: r2(base - sub), total: r2(base) }; }
  return { subtotal: r2(base), tax: r2(base * rate), total: r2(base + base * rate) };
}

const gwConfig = (g) => {
  const c = parseJson(g.config, {});
  const out = {};
  for (const f of GATEWAY_FIELDS[g.key] || []) out[f.k] = f.secret ? decrypt(c[f.k]) : c[f.k];
  return out;
};

const basic = (a, b) => 'Basic ' + Buffer.from(`${a}:${b}`).toString('base64');
async function call(url, opts) {
  let res;
  try { res = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) }); } catch (e) { throw new HttpError(502, `Payment provider unreachable (${e.cause?.code || e.message})`); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Payment provider error: ${j.error?.description || j.error?.message || j.message || res.statusText}`);
  return j;
}

export default function (app) {
  app.get('/api/billing/overview', inProject, (ctx) => {
    const s = getSettings();
    const { plan, subscription, hasSubscription } = projectPlan(ctx.project.id);
    const gateways = q.all('SELECT * FROM gateways WHERE enabled=1 ORDER BY sort_order').map((g) => ({ key: g.key, name: g.name, scope: g.scope, mode: g.key === 'manual' ? 'manual' : g.mode, methods: parseJson(g.methods, []), instructions: g.key === 'manual' ? parseJson(g.config, {}).instructions || '' : undefined }));
    const used = usage(ctx.project.id);
    return {
      current: { plan, subscription, hasSubscription, usage: used },
      plans: q.all('SELECT * FROM plans WHERE visible=1 ORDER BY sort_order,id').map(parsePlan).map((p) => ({ ...p, pricing: Object.fromEntries(Object.keys(CYCLE_FIELD).map((c) => [c, priceFor(p, c, s)])) })),
      gateways, tax: { enabled: !!s.tax_enabled, label: s.tax_label, rate: s.tax_rate, inclusive: !!s.prices_include_tax }, currency: s.currency,
      can_manage: ctx.perms.includes('billing.manage'), wallet: walletBalance(ctx.user.id),
      trial_used: !!q.get(`SELECT 1 FROM subscriptions WHERE project_id=? AND status IN ('trial') OR (project_id=? AND amount=0 AND status='expired' AND plan_id IN (SELECT id FROM plans WHERE trial_days>0))`, ctx.project.id, ctx.project.id),
    };
  });

  app.get('/api/billing/invoices', inProject, (ctx) => ({
    invoices: q.all('SELECT * FROM invoices WHERE project_id=? ORDER BY id DESC', ctx.project.id),
    history: q.all(`SELECT s.id, s.cycle, s.status, s.started_at, s.ends_at, s.amount, p.name AS plan_name FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.project_id=? ORDER BY s.id DESC`, ctx.project.id),
    payments: q.all(`SELECT pay.*, pl.name AS plan_name FROM payments pay JOIN plans pl ON pl.id=pay.plan_id WHERE pay.project_id=? ORDER BY pay.id DESC LIMIT 50`, ctx.project.id),
  }));
  app.get('/api/billing/invoices/:id', inProject, (ctx) => {
    const inv = q.get('SELECT * FROM invoices WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!inv) throw notFound('Invoice not found');
    const s = getSettings();
    const owner = q.get('SELECT name,email FROM users WHERE id=?', ctx.project.owner_id);
    return { invoice: inv, seller: { name: s.company_name, address: s.company_address, tax_number: s.tax_number, tax_label: s.tax_label, email: s.support_email }, buyer: { project: ctx.project.name, ...owner } };
  });

  /* Free plans and trials activate without a gateway. Trials exist only if the plan has trial_days > 0. */
  app.post('/api/billing/activate-free', inProject, perm('billing.manage'), (ctx) => {
    required(ctx.body, ['plan_id']);
    const plan = q.get('SELECT * FROM plans WHERE id=? AND visible=1', ctx.body.plan_id);
    if (!plan) throw notFound('Plan not found');
    const free = plan.price_monthly === 0 && plan.price_quarterly === 0 && plan.price_yearly === 0;
    if (free) { activate(ctx.project.id, plan.id, 'monthly', 0, 3650); audit(ctx.user.id, ctx.project.id, 'billing.free', plan.name); return { ok: true }; }
    if (ctx.body.trial && plan.trial_days > 0) {
      if (q.get('SELECT 1 FROM subscriptions WHERE project_id=? AND status=? ', ctx.project.id, 'trial') || q.get('SELECT 1 FROM subscriptions WHERE project_id=? AND plan_id=? AND amount=0 AND status IN (?,?)', ctx.project.id, plan.id, 'expired', 'cancelled'))
        throw badRequest('A trial was already used on this project');
      q.run(`UPDATE subscriptions SET status='cancelled' WHERE project_id=? AND status IN ('active','trial')`, ctx.project.id);
      q.run('INSERT INTO subscriptions(project_id,plan_id,cycle,status,started_at,ends_at,amount) VALUES(?,?,?,?,?,?,0)', ctx.project.id, plan.id, 'monthly', 'trial', now(), new Date(Date.now() + plan.trial_days * 86400e3).toISOString());
      return { ok: true, trial_days: plan.trial_days };
    }
    throw badRequest('This plan needs payment. Use checkout.');
  });

  app.post('/api/billing/checkout', inProject, perm('billing.manage'), async (ctx) => {
    required(ctx.body, ['plan_id', 'cycle', 'gateway']);
    if (!CYCLE_FIELD[ctx.body.cycle]) throw badRequest('Billing cycle must be monthly, quarterly or yearly');
    const plan = q.get('SELECT * FROM plans WHERE id=? AND visible=1', ctx.body.plan_id);
    if (!plan) throw notFound('Plan not found');
    const g = q.get('SELECT * FROM gateways WHERE key=? AND enabled=1', ctx.body.gateway);
    if (!g) throw badRequest('That payment method is not available');
    const s = getSettings();
    const price = priceFor(plan, ctx.body.cycle, s);
    if (price.total <= 0) throw badRequest('This plan is free. Activate it directly instead of paying.');
    const cur = projectPlan(ctx.project.id);
    if (cur.subscription?.plan_id === plan.id && cur.subscription.cycle === ctx.body.cycle && cur.subscription.status === 'active' && new Date(cur.subscription.ends_at) > new Date(Date.now() + 7 * 86400e3))
      throw badRequest('This plan and cycle are already active. You can renew within 7 days of expiry.');
    const mode = g.key === 'manual' ? 'manual' : g.mode;
    const wallet = ctx.body.use_wallet ? Math.min(walletBalance(ctx.user.id), price.total) : 0;
    const payable = Math.round((price.total - wallet) * 100) / 100;
    const ins = q.run('INSERT INTO payments(project_id,user_id,plan_id,cycle,gateway,mode,subtotal,tax,total,currency,status,created_at,wallet_used) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ctx.project.id, ctx.user.id, plan.id, ctx.body.cycle, payable <= 0 ? 'wallet' : g.key, payable <= 0 ? 'wallet' : mode, price.subtotal, price.tax, payable, s.currency, g.key === 'manual' && payable > 0 ? 'pending_manual' : 'created', now(), wallet);
    const id = Number(ins.lastInsertRowid);
    if (payable <= 0) { const pay = q.get('SELECT * FROM payments WHERE id=?', id); const invoice = markPaid(pay, 'wallet'); return { payment_id: id, gateway: 'wallet', mode: 'wallet', amount: 0, paid: true, invoice, currency: s.currency, plan: plan.name }; }
    price.total = payable;
    const out = { payment_id: id, gateway: g.key, mode, amount: payable, currency: s.currency, plan: plan.name, wallet_used: wallet };
    if (g.key === 'manual') return { ...out, instructions: parseJson(g.config, {}).instructions || 'Contact support to complete payment.' };
    if (mode === 'test') return out;

    const c = gwConfig(g);
    const paise = Math.round(price.total * 100);
    if (g.key === 'razorpay') {
      const o = await call('https://api.razorpay.com/v1/orders', { method: 'POST', headers: { Authorization: basic(c.key_id, c.key_secret), 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: paise, currency: s.currency, receipt: `bsa_${id}`, notes: { payment_id: String(id), project_id: String(ctx.project.id) } }) });
      q.run('UPDATE payments SET provider_order_id=? WHERE id=?', o.id, id);
      return { ...out, razorpay: { key_id: c.key_id, order_id: o.id, name: s.brand_name, description: `${plan.name} (${ctx.body.cycle})`, email: ctx.user.email, contact: ctx.body.phone || '' } };
    }
    if (g.key === 'cashfree') {
      const host = 'https://api.cashfree.com'; // live mode only reaches here
      const orderId = `bsa_${id}_${Date.now()}`;
      const o = await call(`${host}/pg/orders`, { method: 'POST', headers: { 'x-client-id': c.app_id, 'x-client-secret': c.secret_key, 'x-api-version': '2023-08-01', 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: orderId, order_amount: price.total, order_currency: s.currency, customer_details: { customer_id: `u${ctx.user.id}`, customer_email: ctx.user.email, customer_phone: String(ctx.body.phone || ctx.user.phone || '').replace(/\D/g, '').slice(-10) || '9999999999' }, order_meta: { return_url: `${publicUrl()}/app#/subscription?cf_payment=${id}` } }) });
      q.run('UPDATE payments SET provider_order_id=? WHERE id=?', o.order_id, id);
      return { ...out, cashfree: { payment_session_id: o.payment_session_id, mode: 'production' } };
    }
    if (g.key === 'stripe') {
      const form = new URLSearchParams({ mode: 'payment', 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': s.currency.toLowerCase(), 'line_items[0][price_data][unit_amount]': String(paise), 'line_items[0][price_data][product_data][name]': `${plan.name} plan (${ctx.body.cycle})`, success_url: `${publicUrl()}/app#/subscription?stripe_payment=${id}&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${publicUrl()}/app#/subscription`, customer_email: ctx.user.email, 'metadata[payment_id]': String(id) });
      const o = await call('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${c.secret_key}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
      q.run('UPDATE payments SET provider_order_id=? WHERE id=?', o.id, id);
      return { ...out, stripe: { url: o.url } };
    }
    throw badRequest('Unsupported gateway');
  });

  app.post('/api/billing/confirm', inProject, perm('billing.manage'), async (ctx) => {
    required(ctx.body, ['payment_id']);
    const p = q.get('SELECT * FROM payments WHERE id=? AND project_id=?', ctx.body.payment_id, ctx.project.id);
    if (!p) throw notFound('Payment not found');
    if (p.status === 'paid') return { ok: true, status: 'paid', already: true };
    if (p.gateway === 'manual') throw badRequest('This payment is awaiting manual confirmation by the admin.');
    if (p.mode === 'test') {
      if (ctx.body.outcome === 'failure') { q.run(`UPDATE payments SET status='failed' WHERE id=?`, p.id); return { ok: false, status: 'failed' }; }
      const invoice = markPaid(p, 'test_' + crypto.randomBytes(5).toString('hex'));
      return { ok: true, status: 'paid', invoice };
    }
    const g = q.get('SELECT * FROM gateways WHERE key=?', p.gateway);
    const c = gwConfig(g);
    let paid = false, providerId = null;
    if (p.gateway === 'razorpay') {
      const { razorpay_payment_id: pid, razorpay_order_id: oid, razorpay_signature: sig } = ctx.body;
      const expected = crypto.createHmac('sha256', c.key_secret).update(`${oid}|${pid}`).digest('hex');
      if (oid !== p.provider_order_id || !sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw badRequest('Payment signature could not be verified');
      paid = true; providerId = pid;
    } else if (p.gateway === 'cashfree') {
      const o = await call(`https://api.cashfree.com/pg/orders/${encodeURIComponent(p.provider_order_id)}`, { headers: { 'x-client-id': c.app_id, 'x-client-secret': c.secret_key, 'x-api-version': '2023-08-01' } });
      paid = o.order_status === 'PAID'; providerId = o.cf_order_id;
    } else if (p.gateway === 'stripe') {
      const o = await call(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(p.provider_order_id)}`, { headers: { Authorization: `Bearer ${c.secret_key}` } });
      paid = o.payment_status === 'paid'; providerId = o.payment_intent;
    }
    if (!paid) return { ok: false, status: 'pending', message: 'Payment not completed yet' };
    return { ok: true, status: 'paid', invoice: markPaid(p, providerId) };
  });

  /* ---------- provider webhooks (server-to-server) ---------- */
  const verifyAndPay = (providerOrderId, providerPaymentId) => {
    const p = q.get('SELECT * FROM payments WHERE provider_order_id=?', providerOrderId);
    if (p && p.status !== 'paid') markPaid(p, providerPaymentId);
  };
  const hmac = (alg, key, data, enc = 'hex') => crypto.createHmac(alg, key).update(data).digest(enc);
  const safeEq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  app.post('/webhooks/payments/razorpay', (ctx) => {
    const c = gwConfig(q.get('SELECT * FROM gateways WHERE key=?', 'razorpay'));
    if (!c.webhook_secret || !safeEq(hmac('sha256', c.webhook_secret, ctx.raw), ctx.req.headers['x-razorpay-signature'])) throw new HttpError(401, 'Bad signature');
    const e = ctx.body;
    if (e.event === 'payment.captured' || e.event === 'order.paid') {
      const pay = e.payload?.payment?.entity;
      if (pay) verifyAndPay(pay.order_id, pay.id);
    }
    return { ok: true };
  });
  app.post('/webhooks/payments/cashfree', (ctx) => {
    const c = gwConfig(q.get('SELECT * FROM gateways WHERE key=?', 'cashfree'));
    const secret = c.webhook_secret || c.secret_key;
    const ts = ctx.req.headers['x-webhook-timestamp'];
    if (!secret || !safeEq(hmac('sha256', secret, String(ts) + ctx.raw, 'base64'), ctx.req.headers['x-webhook-signature'])) throw new HttpError(401, 'Bad signature');
    const d = ctx.body.data;
    if (ctx.body.type === 'PAYMENT_SUCCESS_WEBHOOK' && d?.order?.order_id) verifyAndPay(d.order.order_id, d.payment?.cf_payment_id);
    return { ok: true };
  });
  app.post('/webhooks/payments/stripe', (ctx) => {
    const c = gwConfig(q.get('SELECT * FROM gateways WHERE key=?', 'stripe'));
    const parts = Object.fromEntries(String(ctx.req.headers['stripe-signature'] || '').split(',').map((x) => x.split('=')));
    if (!c.webhook_secret || !parts.t || Math.abs(Date.now() / 1000 - Number(parts.t)) > 600 || !safeEq(hmac('sha256', c.webhook_secret, `${parts.t}.${ctx.raw}`), parts.v1)) throw new HttpError(401, 'Bad signature');
    if (ctx.body.type === 'checkout.session.completed' && ctx.body.data?.object?.payment_status === 'paid') verifyAndPay(ctx.body.data.object.id, ctx.body.data.object.payment_intent);
    return { ok: true };
  });
}
