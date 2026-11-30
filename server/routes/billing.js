import crypto from 'node:crypto';
import { q } from '../lib/db.js';
import { inProject, perm, throttle } from '../lib/auth.js';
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

// The UPI ID is read from its own field; if the admin typed it into the instructions box instead, find it there.
const upiOf = (cfg) => {
  const found = (cfg.upi_id || String(cfg.instructions || '').match(/[\w.\-]{2,}@[a-zA-Z][\w.\-]{1,}/)?.[0] || '').trim();
  const instructions = cfg.upi_id ? cfg.instructions || '' : String(cfg.instructions || '').replace(found, '').replace(/^[\s:·\-–]+|[\s:·\-–]+$/g, '');
  return { upi_id: found, payee_name: cfg.payee_name || '', qr_url: cfg.qr_url || '', instructions };
};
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
    const gateways = q.all('SELECT * FROM gateways WHERE enabled=1 ORDER BY sort_order').map((g) => ({ key: g.key, name: g.name, scope: g.scope, mode: g.key === 'manual' ? 'manual' : g.mode, methods: parseJson(g.methods, []), instructions: g.key === 'manual' ? upiOf(parseJson(g.config, {})).instructions : undefined, upi: g.key === 'manual' ? upiOf(parseJson(g.config, {})) : undefined }));
    const used = usage(ctx.project.id);
    return {
      meta_billing_url: (() => { const wid = q.get('SELECT business_account_id FROM wa_config WHERE project_id=?', ctx.project.id)?.business_account_id; return wid ? `https://business.facebook.com/billing_hub/accounts/details/?asset_id=${encodeURIComponent(wid)}&account_type=whatsapp-business-account` : 'https://business.facebook.com/billing_hub/payment_methods'; })(),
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
    if (g.key === 'manual') { const u = upiOf(parseJson(g.config, {})); return { ...out, instructions: u.instructions, upi: u }; }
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

  /* ---------- UPI / QR: the customer uploads proof, the amount is checked, the plan activates, the admin re-checks later ---------- */
  app.post('/api/billing/payments/:id/proof', inProject, perm('billing.manage'), (ctx) => {
    throttle('proof:' + ctx.user.id, 12, 3600e3);
    const p = q.get('SELECT * FROM payments WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!p) throw notFound('Payment not found');
    if (p.gateway !== 'manual') throw badRequest('Proof is only needed for UPI / QR payments');
    if (p.status === 'paid') return { ok: true, status: 'paid', already: true };
    if (!['pending_manual', 'rejected'].includes(p.status)) throw badRequest('This payment can no longer take a proof. Start a new payment.');
    const b = ctx.body || {};
    const shot = String(b.screenshot_url || '');
    const file = shot.startsWith('/uploads/') ? shot.slice(9) : '';
    if (!file || !q.get('SELECT 1 FROM uploads WHERE filename=? AND user_id=? AND mime LIKE ?', file, ctx.user.id, 'image/%')) throw badRequest('Upload a screenshot of your payment (PNG or JPG)');
    const amount = Number(b.amount);
    if (!(amount > 0) || amount > 10000000) throw badRequest('Enter the amount you paid');
    const utr = String(b.utr || '').replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z0-9]{8,30}$/.test(utr)) throw badRequest('Enter the UPI reference / UTR number from your payment app (12 digits)');
    if (q.get(`SELECT 1 FROM payments WHERE utr=? AND id<>? AND (status='paid' OR proof_at IS NOT NULL)`, utr, p.id)) throw badRequest('This UTR was already used for another payment. Check the number or contact support.');
    q.run('UPDATE payments SET proof_url=?, proof_amount=?, utr=?, proof_at=?, payer_name=?, payer_phone=?, status=?, review_note=NULL WHERE id=?',
      shot, amount, utr, now(), String(b.name || ctx.user.name || '').slice(0, 80), String(b.phone || ctx.user.phone || '').replace(/[^\d+ ]/g, '').slice(0, 20), 'pending_manual', p.id);
    audit(ctx.user.id, ctx.project.id, 'billing.proof', { payment: p.id, amount, utr });
    const fresh = q.get('SELECT * FROM payments WHERE id=?', p.id);
    if (amount + 0.01 >= p.total) {
      const invoice = markPaid(fresh, utr);
      q.run(`UPDATE payments SET review='auto' WHERE id=?`, p.id);
      return { ok: true, status: 'paid', invoice, message: 'Payment received. Your plan is active and your invoice is ready.' };
    }
    q.run(`UPDATE payments SET review_note=? WHERE id=?`, `Customer paid ${amount}, plan costs ${p.total}`, p.id);
    return { ok: true, status: 'review', message: `You entered ₹${amount}, but this plan costs ₹${p.total}. Our team will check it and activate your plan.`, short_by: Math.round((p.total - amount) * 100) / 100 };
  });

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n, cur = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(n || 0);
  app.get('/api/billing/invoices/:id/download', inProject, (ctx) => {
    const inv = q.get('SELECT * FROM invoices WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!inv) throw notFound('Invoice not found');
    const s = getSettings(), pay = q.get('SELECT * FROM payments WHERE id=?', inv.payment_id) || {};
    const owner = q.get('SELECT name,email,phone FROM users WHERE id=?', ctx.project.owner_id) || {};
    const name = pay.payer_name || owner.name, phone = pay.payer_phone || owner.phone;
    const logo = s.logo_url ? (s.logo_url.startsWith('/') ? publicUrl() + s.logo_url : s.logo_url) : '';
    const row = (l, v, b) => `<tr><td>${l}</td><td class="r${b ? ' b' : ''}">${v}</td></tr>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${esc(inv.number)}</title><style>
*{box-sizing:border-box}body{font:14px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1b2330;margin:0;background:#f3f5f7}.pg{max-width:780px;margin:24px auto;background:#fff;padding:44px;border-radius:14px;box-shadow:0 8px 40px rgba(0,0,0,.08)}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:3px solid #0b5d52;padding-bottom:20px}.top img{height:54px}h1{margin:0;font-size:30px;color:#0b5d52;letter-spacing:.04em}.m{color:#6b7686}.st{display:inline-block;padding:3px 12px;border-radius:99px;font-weight:700;font-size:12px;background:#dcfce7;color:#166534}.st.void{background:#fee2e2;color:#991b1b}
.cols{display:flex;gap:30px;margin:26px 0}.cols>div{flex:1}.cap{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#6b7686;margin-bottom:4px}
table{width:100%;border-collapse:collapse;margin-top:6px}th{background:#0b5d52;color:#fff;text-align:left;padding:10px 12px;font-size:12px;text-transform:uppercase;letter-spacing:.05em}th.r,td.r{text-align:right}td{padding:11px 12px;border-bottom:1px solid #e6e9ee}td.b{font-weight:800;font-size:17px}tfoot td{border:0}
.tot{margin-left:auto;width:320px;margin-top:10px}.foot{margin-top:34px;padding-top:16px;border-top:1px solid #e6e9ee;color:#6b7686;font-size:12px;text-align:center}
@media print{body{background:#fff}.pg{box-shadow:none;margin:0;padding:20px}.np{display:none}}</style></head><body><div class="pg">
<div class="top"><div>${logo ? `<img src="${esc(logo)}" alt="">` : `<b style="font-size:22px">${esc(s.company_name || s.brand_name)}</b>`}<div class="m" style="margin-top:8px;white-space:pre-line">${esc(s.company_name || s.brand_name)}\n${esc(s.company_address || '')}${s.tax_number ? `\n${esc(s.tax_label || 'GST')} No: ${esc(s.tax_number)}` : ''}\n${esc(s.support_email || '')}</div></div>
<div style="text-align:right"><h1>INVOICE</h1><div class="b" style="font-weight:700">${esc(inv.number)}</div><div class="m">${new Date(inv.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</div><div style="margin-top:6px"><span class="st ${inv.status === 'void' ? 'void' : ''}">${inv.status === 'void' ? 'VOID' : 'PAID'}</span></div></div></div>
<div class="cols"><div><div class="cap">Billed to</div><b>${esc(name)}</b><div class="m">${esc(owner.email)}${phone ? `<br>${esc(phone)}` : ''}<br>Project: ${esc(ctx.project.name)}</div></div>
<div><div class="cap">Payment</div><div>Method: <b>${esc(String(inv.gateway || '').replace('manual', 'UPI / QR'))}</b></div>${pay.utr ? `<div>UPI ref / UTR: <b>${esc(pay.utr)}</b></div>` : ''}${pay.paid_at ? `<div class="m">Paid on ${new Date(pay.paid_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</div>` : ''}</div></div>
<table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody><tr><td><b>${esc(inv.plan_name)}</b> plan, ${esc(inv.cycle)} subscription</td><td class="r">${inr(inv.subtotal, inv.currency)}</td></tr></tbody></table>
<table class="tot"><tbody>${inv.tax ? row(esc(s.tax_label || 'Tax') + (s.tax_rate ? ` (${esc(s.tax_rate)}%)` : ''), inr(inv.tax, inv.currency)) : ''}${row('Total paid', inr(inv.total, inv.currency), true)}</tbody></table>
<div class="foot">This is a computer-generated invoice and needs no signature. Thank you for choosing ${esc(s.brand_name)}.<br><a class="np" href="#" onclick="window.print();return false">Print / Save as PDF</a></div></div></body></html>`;
    ctx.rawResponse = { body: html, type: 'text/html; charset=utf-8', headers: { 'Content-Disposition': `attachment; filename="${inv.number}.html"`, 'Cache-Control': 'no-store' } };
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
