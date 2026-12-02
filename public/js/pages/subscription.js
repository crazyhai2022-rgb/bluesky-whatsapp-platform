import { get, post } from '../api.js';
import { planLines, PLAN_LIMITS } from '../planlines.js';
import { openCheckout, downloadInvoice } from './checkout.js';
import { S, can, hooks } from '../state.js';
import { h, mount, icon, btn, input, select, field, check, pageHead, toast, openModal, confirmDialog, loading, statusBadge, badge, notice, tabs, fmtDate, num, money, cap, empty } from '../ui.js';

let tab = 'plans', cycle = 'monthly';
const CYCLE_LABEL = { monthly: 'month', quarterly: 'quarter', yearly: 'year' };
const LIMITS = [['contacts', 'Contacts'], ['messages', 'Messages / month'], ['templates', 'Templates'], ['team_members', 'Team members'], ['projects', 'Projects']];
const loadScript = (src) => new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = h('script', { src, onLoad: res, onError: () => rej(new Error('Could not load the payment window. Check your connection or ad blocker.')) }); document.body.append(s); });

export default async function render({ el, query }) {
  cycle = 'monthly'; // every visit starts on the Monthly price
  mount(el, loading());
  // return from a hosted payment page (Stripe / Cashfree redirect back here)
  const returned = query.stripe_payment || query.cf_payment;
  if (returned) {
    try { const r = await post('/api/billing/confirm', { payment_id: +returned }); toast(r.status === 'paid' ? 'Payment received. Your plan is active.' : 'Payment is still pending. Refresh in a minute.', r.status === 'paid' ? 'ok' : ''); } catch (e) { toast(e.message, 'err'); }
    history.replaceState(null, '', '#/subscription'); await hooks.reloadProject();
  }
  const [ov, inv] = await Promise.all([get('/api/billing/overview'), get('/api/billing/invoices')]);
  const cur = ov.current, plan = cur.plan, sub = cur.subscription;
  const reload = async () => { await hooks.reloadProject(); render({ el, query: {} }); };
  const canPay = can('billing.manage');
  const usageBar = ([k, label]) => {
    const lim = plan?.limits?.[k] ?? -1, used = cur.usage[k] ?? 0, pct = lim < 0 ? 0 : Math.min(100, Math.round((used / lim) * 100));
    return h('div', {}, h('div', { class: 'row small' }, h('span', { class: 'grow' }, label), h('b', {}, k === 'projects' ? (lim < 0 ? 'Unlimited' : `Max ${lim}`) : `${num(used)} / ${lim < 0 ? 'Unlimited' : num(lim)}`)), k !== 'projects' && lim >= 0 ? h('div', { class: `progress ${pct >= 100 ? 'bad' : pct >= 80 ? 'warn' : ''}` }, h('i', { style: { width: `${pct}%` } })) : null);
  };
  const body = h('div');
  const draw = () => {
    if (tab === 'plans') {
      mount(body, h('div', { class: 'row mb', style: { justifyContent: 'center', flexDirection: 'column' } }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Billing cycle' }, ['monthly', 'quarterly', 'yearly'].map((c) => h('button', { class: c === cycle ? 'active' : '', onClick: () => { cycle = c; draw(); } }, cap(c)))), h('div', { class: 'small muted' }, 'Quarterly and yearly plans are billed upfront for the full term.')),
        h('div', { class: 'grid g4' }, ov.plans.map((p) => {
          const pr = p.pricing[cycle], free = p.price_monthly === 0 && p.price_quarterly === 0 && p.price_yearly === 0, isCur = plan?.id === p.id && cur.hasSubscription;
          const monthly = p.price_monthly, save = cycle !== 'monthly' && monthly ? Math.round((1 - pr.subtotal / (monthly * (cycle === 'yearly' ? 12 : 3))) * 100) : 0;
          return h('div', { class: `card plan ${isCur ? 'current' : ''}` }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, p.name), isCur ? badge('Current', 'ok') : null), h('div', { class: 'muted' }, p.tagline),
            h('div', {}, h('span', { class: 'price' }, free ? 'Free' : money(pr.subtotal, ov.currency)), !free ? h('span', { class: 'muted' }, ` / ${CYCLE_LABEL[cycle]}`) : null), !free && ov.tax.enabled ? h('div', { class: 'small muted' }, `+ ${ov.tax.label} ${ov.tax.rate}% = ${money(pr.total, ov.currency)}`) : h('div', { class: 'small muted' }, ' '), save > 0 ? badge(`Save ${save}%`, 'ok') : null,
            h('ul', {}, planLines(p).map((l) => h('li', {}, icon('check', 'sm'), h('b', {}, l.value < 0 ? 'Unlimited' : num(l.value)), ` ${l.label}`)), p.features.map((f) => h('li', {}, icon('check', 'sm'), f))),
            h('div', { style: { marginTop: 'auto' } }, isCur ? btn('Current plan', { disabled: true }) : free ? btn('Activate Free', { disabled: !canPay, onClick: async () => { if (await confirmDialog({ title: `Switch to ${p.name}?`, message: 'Limits of the free plan apply immediately.', confirmLabel: 'Activate' })) { await post('/api/billing/activate-free', { plan_id: p.id }); toast('Plan activated', 'ok'); reload(); } } })
              : h('div', { class: 'col' }, btn(cur.plan && cur.hasSubscription && p.price_monthly > (plan.price_monthly || 0) ? 'Upgrade Now' : 'Choose plan', { kind: 'primary', disabled: !canPay, onClick: () => checkout(p, pr, reload) }),
                p.trial_days > 0 && !ov.trial_used ? btn(`Start ${p.trial_days}-day free trial`, { size: 'sm', disabled: !canPay, onClick: async () => { await post('/api/billing/activate-free', { plan_id: p.id, trial: true }); toast('Trial started', 'ok'); reload(); } }) : null)));
        })), !canPay ? notice('info', 'Only the project owner can change the plan.') : null, compareTable(ov.plans, plan?.id, cur.hasSubscription));
    } else if (tab === 'invoices') {
      mount(body, h('div', { class: 'card' }, inv.invoices.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Invoice', 'Date', 'Plan', 'Amount', 'Status', ''].map((x) => h('th', {}, x)))), h('tbody', {}, inv.invoices.map((i) => h('tr', {}, h('td', { class: 'mono' }, i.number), h('td', {}, fmtDate(i.created_at)), h('td', {}, `${i.plan_name} (${i.cycle})`), h('td', {}, money(i.total, i.currency)), h('td', {}, statusBadge(i.status)), h('td', { class: 'right nowrap' }, btn('View', { size: 'sm', onClick: () => viewInvoice(i.id) }), btn('Download', { size: 'sm', icon: 'download', onClick: () => downloadInvoice(i) })))))) : empty({ title: 'No invoices yet', text: 'An invoice is created after every successful payment.' })));
    } else if (tab === 'history') {
      mount(body, h('div', { class: 'card' }, inv.history.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Plan', 'Billing', 'Started', 'Ends', 'Amount', 'Status'].map((x) => h('th', {}, x)))), h('tbody', {}, inv.history.map((x) => h('tr', {}, h('td', {}, h('b', {}, x.plan_name)), h('td', {}, cap(x.cycle)), h('td', {}, fmtDate(x.started_at)), h('td', {}, fmtDate(x.ends_at)), h('td', {}, x.amount ? money(x.amount, ov.currency) : 'Free'), h('td', {}, statusBadge(x.status)))))) : empty({ title: 'No plan history yet', text: 'Your plan changes will be listed here.' })));
    } else {
      const PAY_LABEL = { pending_manual: (p) => (p.proof_at ? 'Under review' : 'Awaiting payment'), paid: () => 'Paid', failed: () => 'Failed', rejected: () => 'Rejected', created: () => 'Not completed' };
      mount(body, h('div', { class: 'card' }, inv.payments.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Date', 'Plan', 'Method', 'Amount', 'Status', ''].map((x) => h('th', {}, x)))), h('tbody', {}, inv.payments.map((p) => { const lab = (PAY_LABEL[p.status] || (() => cap(p.status)))(p), inv1 = inv.invoices.find((i) => i.payment_id === p.id); return h('tr', {}, h('td', {}, fmtDate(p.created_at)), h('td', {}, `${p.plan_name} (${p.cycle})`), h('td', {}, p.gateway === 'manual' ? 'UPI / QR' : cap(p.gateway), p.mode === 'test' ? h('span', { class: 'badge', style: { marginLeft: '6px' } }, 'test') : null), h('td', {}, money(p.total, p.currency)), h('td', {}, badge(lab, p.status === 'paid' ? 'ok' : p.status === 'pending_manual' ? 'warn' : 'bad'), p.review_note && p.status !== 'paid' ? h('div', { class: 'small muted' }, p.review_note) : null), h('td', { class: 'right nowrap' }, p.gateway === 'manual' && ['pending_manual', 'rejected'].includes(p.status) && !p.proof_at || p.status === 'rejected' ? btn('Upload proof', { size: 'sm', kind: 'primary', onClick: () => resumeProof(p) }) : null, inv1 ? btn('Invoice', { size: 'sm', icon: 'download', onClick: () => downloadInvoice(inv1) }) : null)); }))) : empty({ title: 'No payments yet' })));
    }
  };
  const days = sub?.ends_at ? Math.ceil((new Date(sub.ends_at) - Date.now()) / 86400000) : null;
  mount(el, pageHead({ title: 'Billing & Payments', subtitle: 'Your plan, usage, payments and invoices.', tutorial: 'subscription', actions: [h('a', { class: 'btn meta-bill', href: ov.meta_billing_url, target: '_blank', rel: 'noopener noreferrer', title: 'Opens your WhatsApp billing page on Meta, where you add a payment method' }, h('img', { src: '/brand/meta-logo.svg', alt: '', width: '26', height: '26' }), 'Check Your Meta Bill')] }),
    sub?.status === 'trial' ? notice('warn', h('b', {}, 'Trial: '), `${days} day(s) left (ends ${fmtDate(sub.ends_at)}). Choose a plan below to continue after that.`) : null, sub?.status === 'trial' ? h('div', { class: 'mb' }) : null,
    h('div', { class: 'grid g2 mb' }, h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Current plan'), cur.hasSubscription ? statusBadge(sub.status) : badge('No plan selected', 'warn')),
      h('div', { class: 'card-b' }, h('div', { class: 'row' }, h('div', { class: 'price', style: { fontSize: '22px', fontWeight: 650 } }, plan?.name || '—'), sub ? h('span', { class: 'muted' }, `${cap(sub.cycle)} · renews ${fmtDate(sub.ends_at)}${days !== null && days <= 14 ? ` (${days} days)` : ''}`) : null),
        !cur.hasSubscription ? h('p', { class: 'muted' }, `You are on the default ${plan?.name} limits. Select a plan below to complete Step 3 of setup.`) : null)),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Usage')), h('div', { class: 'card-b col gap-12' }, LIMITS.map(usageBar)))),
    tabs([['plans', 'Choose Plan'], ['payments', 'Payment history'], ['invoices', `Invoices (${inv.invoices.length})`], ['history', 'Plan History']], tab, (t) => { tab = t; render({ el, query: {} }); }), body);
  draw();

  function viewInvoice(id) {
    get(`/api/billing/invoices/${id}`).then(({ invoice: i, seller, buyer }) => openModal({ title: `Invoice ${i.number}`, size: 'lg', body: h('div', {},
      h('div', { class: 'row', style: { alignItems: 'flex-start' } }, h('div', { class: 'grow' }, h('b', {}, seller.name), h('div', { class: 'small muted', style: { whiteSpace: 'pre-line' } }, seller.address || ''), seller.tax_number ? h('div', { class: 'small' }, `${seller.tax_label} No: ${seller.tax_number}`) : null), h('div', { class: 'right' }, h('b', {}, i.number), h('div', { class: 'small muted' }, fmtDate(i.created_at)), statusBadge(i.status))),
      h('div', { class: 'mt' }, h('div', { class: 'small muted' }, 'Billed to'), h('b', {}, buyer.name), h('div', { class: 'small' }, `${buyer.email} · Project: ${buyer.project}`)),
      h('table', { class: 't mt' }, h('thead', {}, h('tr', {}, h('th', {}, 'Description'), h('th', { class: 'right' }, 'Amount'))), h('tbody', {}, h('tr', {}, h('td', {}, `${i.plan_name} plan, ${i.cycle}`), h('td', {}, money(i.subtotal, i.currency))), i.tax ? h('tr', {}, h('td', {}, seller.tax_label), h('td', {}, money(i.tax, i.currency))) : null, h('tr', {}, h('td', {}, h('b', {}, 'Total')), h('td', {}, h('b', {}, money(i.total, i.currency)))))), h('div', { class: 'small muted mt' }, `Paid via ${cap(i.gateway)}`)),
      actions: [{ label: 'Download', onClick: async () => { try { await downloadInvoice(i); } catch (e) { toast(e.message, 'err'); } return false; }, keepOpen: true }, { label: 'Print', onClick: () => { window.print(); return false; }, keepOpen: true }, { label: 'Close', primary: true }] }));
  }

  function checkout(p, pr, done) {
    if (!ov.gateways.length) return openModal({ title: 'No payment method available', body: notice('warn', 'The platform admin has not enabled a payment method yet. Contact ', S.brand.support_email, ' to activate your plan.'), actions: [{ label: 'Close', primary: true }] });
    openCheckout({ ov, plan: p, cycle, pricing: pr, onDone: (fin) => { if (fin) done(); else reloadQuiet(); }, payOther: (r) => pay(r, done) });
  }
  const reloadQuiet = () => hooks.reloadProject();
  const resumeProof = (pm) => openCheckout({ ov, plan: { name: pm.plan_name }, cycle: pm.cycle, pricing: { subtotal: pm.subtotal, tax: pm.tax, total: pm.total }, existing: { payment_id: pm.id, amount: pm.total, total: pm.total, plan_name: pm.plan_name, cycle: pm.cycle, upi: ov.gateways.find((g) => g.key === 'manual')?.upi || {} }, onDone: (fin) => { if (fin) reload(); } });

  async function pay(r, done) {
    const confirm = async (extra = {}) => { const c = await post('/api/billing/confirm', { payment_id: r.payment_id, ...extra }); if (c.status === 'paid') { toast(`Payment successful${c.invoice ? `. Invoice ${c.invoice}` : ''}`, 'ok'); done(); } else toast(c.message || 'Payment not completed', 'err'); };
    if (r.gateway === 'manual') return openModal({ title: 'Complete payment manually', body: h('div', {}, notice('info', 'Your plan activates after the admin confirms receipt of payment.'), h('p', { class: 'mt', style: { whiteSpace: 'pre-line' } }, r.instructions), h('p', { class: 'small muted' }, `Amount: ${money(r.amount, r.currency)} · Reference: payment #${r.payment_id}`)), actions: [{ label: 'Done', primary: true, onClick: done }] });
    if (r.mode === 'test') return openModal({ title: 'Test checkout', body: h('div', {}, notice('warn', h('b', {}, 'Test mode. '), 'No real money moves. This simulates the gateway returning a result.'), h('p', { class: 'mt' }, `${r.plan}: ${money(r.amount, r.currency)} via ${cap(r.gateway)}`)), actions: [{ label: 'Simulate failure', onClick: async () => { await post('/api/billing/confirm', { payment_id: r.payment_id, outcome: 'failure' }); toast('Payment failed (simulated)', 'err'); } }, { label: 'Simulate successful payment', primary: true, onClick: () => confirm() }] });
    if (r.razorpay) { await loadScript('https://checkout.razorpay.com/v1/checkout.js'); const o = r.razorpay; new window.Razorpay({ key: o.key_id, order_id: o.order_id, name: o.name, description: o.description, prefill: { email: o.email, contact: o.contact }, handler: (resp) => confirm(resp).catch((e) => toast(e.message, 'err')) }).open(); return; }
    if (r.cashfree) { await loadScript('https://sdk.cashfree.com/js/v3/cashfree.js'); const cf = window.Cashfree({ mode: r.cashfree.mode }); await cf.checkout({ paymentSessionId: r.cashfree.payment_session_id, redirectTarget: '_modal' }); return confirm(); }
    if (r.stripe) { location.href = r.stripe.url; }
  }
}

/** Compare Plans: every limit and feature of every plan side by side. Built from the same plans the Admin edits. */
function compareTable(plans, curId, hasSub) {
  const cell = (v) => (v < 0 ? 'Unlimited' : v === undefined || v === null ? '—' : num(v));
  const feats = [...new Set(plans.flatMap((p) => p.features || []))];
  const firstWith = (f) => plans.find((p) => (p.features || []).includes(f))?.name;
  const colCls = (p) => (hasSub && p.id === curId ? 'cmp-cur' : '');
  const limitRows = PLAN_LIMITS.filter(([k, , always]) => plans.some((p) => p.limits?.[k] !== undefined && (always || p.limits[k] >= 0))).map(([k, l]) => h('tr', {}, h('td', {}, l), plans.map((p) => h('td', { class: colCls(p) }, h('b', {}, cell(p.limits?.[k]))))));
  const featRows = feats.map((f) => h('tr', {}, h('td', {}, f), plans.map((p) => h('td', { class: colCls(p) }, (p.features || []).includes(f) ? icon('check', 'sm') : h('span', { class: 'small muted' }, `Available in ${firstWith(f)}`)))));
  return h('div', { class: 'mt' }, h('h2', { style: { margin: '24px 0 12px' } }, 'Compare Plans'), h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 't cmp' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Feature'), plans.map((p) => h('th', { class: colCls(p) }, p.name, ' ', h('span', { class: 'muted small' }, p.price_monthly ? `${money(p.price_monthly)}/mo` : 'Free'), hasSub && p.id === curId ? badge('Current', 'ok') : null)))),
    h('tbody', {}, h('tr', { class: 'cmp-sec' }, h('td', { colspan: plans.length + 1 }, 'Limits')), limitRows, feats.length ? h('tr', { class: 'cmp-sec' }, h('td', { colspan: plans.length + 1 }, 'Features')) : null, featRows)))));
}
