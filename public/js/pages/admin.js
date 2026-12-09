import { get, post, put, del } from '../api.js';
import { S } from '../state.js';
import { loadBrand, refreshChrome } from '../app.js';
import { h, mount, icon, btn, input, passwordField, textarea, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, statusBadge, badge, notice, toggle, check, tabs, mediaField, copyField, fmtDate, fmtDateTime, num, money, cap, debounce, openVideo } from '../ui.js';

const TABS = [['dashboard', 'Dashboard'], ['general', 'General & Branding'], ['website', 'Website'], ['users', 'Users'], ['plans', 'Plans & Pricing'], ['payments', 'Payment Gateways & Billing'], ['examples', 'Example Templates'], ['automations', 'Automation Flows'], ['tutorials', 'Tutorial Videos'], ['app', 'Mobile App'], ['google', 'Google Login']];

export default async function render({ el, params, onCleanup }) {
  const tab = TABS.some(([k]) => k === params.tab) ? params.tab : 'dashboard';
  const box = h('div');
  mount(el, h('div', {}, h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('h1', {}, 'Admin Panel'), h('p', {}, 'Platform-wide settings. Only platform admins can see this area.'))),
    h('div', { class: 'tabs' }, TABS.map(([k, l]) => h('a', { class: `tab ${k === tab ? 'active' : ''}`, href: `#/admin/${k}`, style: { textDecoration: 'none' } }, l))), box));
  mount(box, loading());
  await ({ dashboard: async (b) => (await import('./admin-dashboard.js')).default(b, onCleanup), general, website: async (b) => (await import('./admin-website.js')).default(b), users, plans, payments, tutorials, app: async (b) => (await import('./admin-app.js')).default(b), examples: async (b) => (await import('./admin-examples.js')).default(b), automations: async (b) => (await import('./admin-flows.js')).default(b), google: async (b) => (await import('./admin-google.js')).default(b) }[tab])(box);
}

/* ================================================================ General & Branding */
async function general(box) {
  const { settings: s } = await get('/api/admin/settings');
  const m = { ...s, footer_links: (s.footer_links || []).map((l) => ({ ...l })) };
  const links = h('div'), drawLinks = () => mount(links, m.footer_links.map((l, i) => h('div', { class: 'row mb' }, input({ value: l.label, placeholder: 'Label', style: { maxWidth: '160px' }, onInput: (e) => (l.label = e.target.value) }), input({ value: l.url, placeholder: 'https://…', onInput: (e) => (l.url = e.target.value) }), btn('', { icon: 'x', kind: 'icon ghost', aria: 'Remove link', onClick: () => { m.footer_links.splice(i, 1); drawLinks(); } }))));
  drawLinks();
  const sw = h('span', { class: 'sw' }), hex = input({ value: m.accent_color, style: { maxWidth: '110px' }, onInput: () => { if (/^#[0-9a-fA-F]{6}$/.test(hex.value)) { m.accent_color = hex.value; col.value = hex.value; sw.style.background = hex.value; } } });
  const col = h('input', { type: 'color', value: m.accent_color, 'aria-label': 'Accent colour', style: { width: '44px', height: '34px', padding: '2px', border: '1px solid #cdd2da', borderRadius: '6px', background: '#fff' }, onInput: () => { m.accent_color = col.value; hex.value = col.value; sw.style.background = col.value; } });
  sw.style.background = m.accent_color;
  const t = (k, label, props = {}) => field(label, input({ value: m[k] || '', ...props, onInput: (e) => (m[k] = e.target.value) }), props.hint ? { hint: props.hint } : {});
  mount(box, pageHead({ title: 'General & Branding', subtitle: 'White-label the platform: name, logo, colours and contact details shown to your customers.', tutorial: null, actions: [btn('Save changes', { kind: 'primary', icon: 'check', onClick: async () => { await put('/api/admin/settings', m); await loadBrand(); refreshChrome(); toast('Branding saved', 'ok'); } })] }),
    h('div', { class: 'grid g2' }, h('div', { class: 'col gap-16' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Brand')), h('div', { class: 'card-b' }, t('brand_name', 'Platform / brand name'), t('tagline', 'Tagline'),
        mediaField({ label: 'Logo', value: m.logo_url, purpose: 'brand', onChange: (v) => (m.logo_url = v), hint: 'Shown in the sidebar and login page. PNG/JPG/WebP, wide logos work best (about 150×30). Leave empty to show the brand name with an initial.' }),
        mediaField({ label: 'Favicon', value: m.favicon_url, purpose: 'brand', accept: 'image/png,image/x-icon,image/vnd.microsoft.icon,image/jpeg', onChange: (v) => (m.favicon_url = v), hint: 'Square PNG or ICO, at least 32×32.' }),
        h('div', { class: 'field' }, h('label', {}, 'Accent colour'), h('div', { class: 'row' }, col, hex, sw), h('div', { class: 'hint' }, 'Used for buttons, links and highlights. Text colour on buttons adjusts automatically.')),
        toggle(m.white_label, (v) => (m.white_label = v), 'White-label: hide “Powered by Code of X” in the footer'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Footer links')), h('div', { class: 'card-b' }, links, btn('Add link', { size: 'sm', icon: 'plus', onClick: () => { m.footer_links.push({ label: '', url: '' }); drawLinks(); } })))),
      h('div', { class: 'col gap-16' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Support & company')), h('div', { class: 'card-b' }, t('support_email', 'Support email', { type: 'email' }), t('support_phone', 'Support phone', { hint: 'Shown as “Help: …” in the top bar.' }), t('website_url', 'Website URL'), t('company_name', 'Company name (on invoices)'), field('Company address (on invoices)', textarea({ value: m.company_address || '', rows: 3, onInput: (e) => (m.company_address = e.target.value) })))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Meta Tech Partner (Path B)'), badge(m.tech_partner_enabled ? 'On' : 'Off', m.tech_partner_enabled ? 'ok' : '')), h('div', { class: 'card-b' }, notice('info', 'Leave this off until Meta approves Tech Partner status. Turning it on shows the “Connect with Facebook” embedded-signup button to customers. Paste the three values from your Meta app below.'), h('div', { class: 'mt' }), t('meta_app_id', 'App ID', { placeholder: 'e.g. 1234567890123456', hint: 'Meta for Developers → your app → App settings → Basic.' }), t('meta_app_secret', 'App Secret', { type: 'password', autocomplete: 'new-password', placeholder: 'Paste the App Secret', hint: m.meta_app_secret_set ? 'A secret is saved (hidden). Paste a new one only to replace it. It is stored encrypted.' : 'Meta for Developers → App settings → Basic → App secret → Show. It is stored encrypted and never shown again.' }), t('meta_config_id', 'Configuration ID', { placeholder: 'e.g. 987654321098765', hint: 'Facebook Login for Business → Configurations → your Embedded Signup configuration.' }), toggle(m.tech_partner_enabled, (v) => (m.tech_partner_enabled = v), 'Enable Tech Partner onboarding'))))));
  void S;
}

/* ================================================================ Users */
async function users(box) {
  let search = '';
  async function load() {
    const { users: list } = await get(`/api/admin/users?search=${encodeURIComponent(search)}`);
    const s = input({ class: 'input search', placeholder: 'Search name or email', value: search, 'aria-label': 'Search users', onInput: debounce(() => { search = s.value; load(); }, 300) });
    const head = ['User', 'Role', 'Status', 'Projects', 'Messages (30d)', 'Last sign-in', 'Joined', ''].map((x) => h('th', {}, x));
    const toggleStatus = async (u) => {
      if (u.status === 'active') {
        const ok = await confirmDialog({ title: 'Suspend user', message: `${u.email} will be signed out and unable to log in.`, confirmLabel: 'Suspend', danger: true });
        if (!ok) return;
      }
      await put(`/api/admin/users/${u.id}`, { status: u.status === 'active' ? 'suspended' : 'active' });
      toast('Updated', 'ok');
      load();
    };
    const rowFor = (u) => {
      const actions = h('div', { class: 'row' }, btn('View', { size: 'sm', onClick: () => view(u, load) }));
      if (u.id !== S.user.id) actions.append(btn(u.status === 'active' ? 'Suspend' : 'Activate', { size: 'sm', kind: u.status === 'active' ? 'danger' : '', onClick: () => toggleStatus(u) }));
      return h('tr', {},
        h('td', {}, h('b', {}, u.name), h('div', { class: 'small muted' }, u.email)),
        h('td', {}, u.is_admin ? badge('Platform admin', 'info') : 'Customer'),
        h('td', {}, statusBadge(u.status)),
        h('td', {}, `${u.projects} owned / ${u.memberships} member`),
        h('td', {}, num(u.messages_30d)),
        h('td', { class: 'muted' }, u.last_login_at ? fmtDateTime(u.last_login_at) : 'Never'),
        h('td', { class: 'muted' }, fmtDate(u.created_at)),
        h('td', {}, actions));
    };
    mount(box, pageHead({ title: 'Users', subtitle: 'Accounts on the platform. Plan and billing data lives under Plans and Payments.' }),
      h('div', { class: 'card' },
        h('div', { class: 'toolbar' }, s, h('span', { class: 'right muted' }, `${list.length} user(s)`)),
        h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, head)), h('tbody', {}, list.map(rowFor))))));
  }
  async function view(u, reload) {
    const d = await get(`/api/admin/users/${u.id}`), { plans } = await get('/api/admin/plans');
    const pw = passwordField({ placeholder: 'New password (min 8)', autocomplete: 'new-password' });
    openModal({ title: d.user.name, size: 'lg', body: h('div', {}, h('p', { class: 'muted' }, `${d.user.email} · joined ${fmtDate(d.user.created_at)}`),
      h('h3', { class: 'mb' }, 'Projects'), d.projects.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Project', 'Role', 'Plan', 'Contacts', 'Messages (month)', ''].map((x) => h('th', {}, x)))), h('tbody', {}, d.projects.map((p) => h('tr', {}, h('td', {}, p.name), h('td', {}, cap(p.role)), h('td', {}, p.plan || '—'), h('td', {}, num(p.usage.contacts)), h('td', {}, num(p.usage.messages)),
        h('td', {}, p.role === 'owner' ? btn('Assign plan', { size: 'sm', onClick: () => { const sel = select(plans.map((x) => [x.id, x.name]), plans[0].id), days = input({ type: 'number', value: 365, min: 1 }); openModal({ title: `Assign plan to ${p.name}`, body: h('div', {}, notice('info', 'Activates the plan without payment (for support, partnerships or manual deals).'), h('div', { class: 'mt' }), field('Plan', sel), field('Days', days)), actions: [{ label: 'Cancel' }, { label: 'Assign', primary: true, onClick: async () => { await post(`/api/admin/users/${u.id}/assign-plan`, { project_id: p.id, plan_id: +sel.value, days: +days.value }); toast('Plan assigned', 'ok'); } }] }); } }) : null))))) : h('p', { class: 'muted' }, 'No projects.'),
      h('h3', { class: 'mt-lg', style: { margin: '16px 0 8px' } }, 'Recent activity'), d.activity.length ? h('ul', { class: 'small' }, d.activity.map((a) => h('li', {}, `${fmtDateTime(a.created_at)}: ${a.action}`))) : h('p', { class: 'muted small' }, 'None recorded.'),
      u.id !== S.user.id ? h('div', { class: 'mt-lg', style: { marginTop: '16px' } }, h('h3', { class: 'mb' }, 'Account'), h('div', { class: 'input-group' }, pw, btn('Reset password', { onClick: async () => { await put(`/api/admin/users/${u.id}`, { new_password: pw.value }); toast('Password reset', 'ok'); pw.value = ''; } })), h('div', { class: 'mt' }, check('Platform admin', !!d.user.is_admin, async (v) => { await put(`/api/admin/users/${u.id}`, { is_admin: v }); toast('Updated', 'ok'); reload(); }))) : null),
      actions: [{ label: 'Close', primary: true }] });
  }
  await load();
}

/* ================================================================ Plans */
async function plans(box) {
  async function load() {
    const { plans: list } = await get('/api/admin/plans');
    mount(box, pageHead({ title: 'Plans & Pricing', subtitle: 'Set prices, limits and visibility. Trial days of 0 means no trial is offered or shown anywhere.', actions: [btn('New plan', { kind: 'primary', icon: 'plus', onClick: () => editor(null, load) })] }),
      h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Plan', 'Monthly', 'Quarterly', 'Yearly', 'Limits', 'Trial', 'Subscribers', 'Visible', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, list.map((p) => h('tr', {}, h('td', {}, h('b', {}, p.name), p.is_default ? badge('Default', 'info') : null, h('div', { class: 'small muted' }, p.tagline)), h('td', {}, p.price_monthly ? money(p.price_monthly) : 'Free'), h('td', {}, p.price_quarterly ? money(p.price_quarterly) : '—'), h('td', {}, p.price_yearly ? money(p.price_yearly) : '—'),
          h('td', { class: 'small' }, ['contacts', 'campaigns_month', 'bot_replies', 'flows', 'team_members', 'projects'].map((k) => `${k.replace(/_/g, ' ')}: ${p.limits[k] < 0 ? '∞' : num(p.limits[k])}`).join(' · ')), h('td', {}, p.trial_days ? `${p.trial_days} days` : 'None'), h('td', {}, p.subscribers), h('td', {}, p.visible ? badge('Visible', 'ok') : badge('Hidden')),
          h('td', {}, h('div', { class: 'row' }, btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(p, load) }), !p.is_default ? btn('', { icon: 'trash', kind: 'icon ghost', aria: `Delete ${p.name}`, onClick: async () => { if (await confirmDialog({ title: 'Delete plan', message: `Delete "${p.name}"? Plans with history are hidden instead.`, confirmLabel: 'Delete', danger: true })) { const r = await del(`/api/admin/plans/${p.id}`); toast(r.note || 'Deleted', 'ok'); load(); } } }) : null)))))))));
  }
  function editor(p, done) {
    const m = { name: p?.name || '', tagline: p?.tagline || '', price_monthly: p?.price_monthly ?? 0, price_quarterly: p?.price_quarterly ?? 0, price_yearly: p?.price_yearly ?? 0, trial_days: p?.trial_days || 0, visible: p ? p.visible : true, is_default: p?.is_default || false, sort_order: p?.sort_order || 0, limits: { ...(p?.limits || { projects: 1, messages: 1000, contacts: 500, team_members: 2, templates: 5 }) }, features: (p?.features || []).join('\n') };
    const num_ = (k, label, hint) => field(label, input({ type: 'number', min: 0, value: m[k], onInput: (e) => (m[k] = +e.target.value) }), { hint });
    const lim = (k, label) => field(label, input({ type: 'number', min: -1, value: m.limits[k] < 0 ? '' : m.limits[k], placeholder: 'Unlimited', onInput: (e) => (m.limits[k] = e.target.value === '' ? -1 : +e.target.value) }));
    openModal({ title: p ? `Edit plan: ${p.name}` : 'New plan', size: 'lg', body: h('div', {}, h('div', { class: 'grid g2' }, field('Name', input({ value: m.name, onInput: (e) => (m.name = e.target.value) })), field('Tagline', input({ value: m.tagline, onInput: (e) => (m.tagline = e.target.value) }))),
      h('div', { class: 'grid g3' }, num_('price_monthly', 'Monthly price (₹, excl. tax)', '0 = free'), num_('price_quarterly', 'Quarterly price'), num_('price_yearly', 'Yearly price')),
      h('div', { class: 'lbl mb' }, 'Limits (leave blank for unlimited)'), h('div', { class: 'grid g3' }, lim('projects', 'Projects'), lim('messages', 'Messages per month'), lim('contacts', 'Contacts'), lim('team_members', 'Team members'), lim('templates', 'Templates'), lim('campaigns_month', 'Campaigns per month'), lim('bot_replies', 'Bot replies'), lim('flows', 'Bot flows')),
      h('div', { class: 'grid g3' }, num_('trial_days', 'Free trial (days)', '0 = no trial'), num_('sort_order', 'Sort order'), h('div', {})), field('Features (one per line)', textarea({ value: m.features, rows: 4, onInput: (e) => (m.features = e.target.value) })),
      h('div', { class: 'row wrap' }, toggle(m.visible, (v) => (m.visible = v), 'Visible to customers'), toggle(m.is_default, (v) => (m.is_default = v), 'Default plan for new projects'))),
      actions: [{ label: 'Cancel' }, { label: 'Save plan', primary: true, onClick: async () => { const body = { ...m, features: m.features.split('\n').map((x) => x.trim()).filter(Boolean) }; if (p) await put(`/api/admin/plans/${p.id}`, body); else await post('/api/admin/plans', body); toast('Plan saved', 'ok'); done(); } }] });
  }
  await load();
}

/* ================================================================ Payment gateways & billing */
async function payments(box) {
  const [g, pay] = await Promise.all([get('/api/admin/gateways'), get('/api/admin/payments')]);
  const tax = { ...g.settings };
  const taxCard = h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Tax / GST & invoicing')), h('div', { class: 'card-b' },
    toggle(tax.tax_enabled, (v) => (tax.tax_enabled = v), 'Charge and show tax on checkout and invoices'), h('div', { class: 'mt' }),
    h('div', { class: 'grid g3' }, field('Tax label', input({ value: tax.tax_label, onInput: (e) => (tax.tax_label = e.target.value) })), field('Rate (%)', input({ type: 'number', min: 0, max: 100, value: tax.tax_rate, onInput: (e) => (tax.tax_rate = +e.target.value) })), field('Currency', select(['INR', 'USD', 'EUR', 'GBP', 'AED'], tax.currency, { onChange: (e) => (tax.currency = e.target.value) }))),
    field('GST / Tax number (on invoices)', input({ value: tax.tax_number || '', onInput: (e) => (tax.tax_number = e.target.value) })), toggle(tax.prices_include_tax, (v) => (tax.prices_include_tax = v), 'Plan prices already include tax'),
    h('div', { class: 'mt' }, btn('Save tax settings', { kind: 'primary', onClick: async () => { await put('/api/admin/settings', tax); toast('Saved', 'ok'); } }))));
  const card = (gw) => {
    const m = { enabled: gw.enabled, mode: gw.mode, config: Object.fromEntries(gw.fields.map((f) => [f.k, gw.config[f.k]])) };
    const hook = g.webhook_urls[gw.key];
    return h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('span', { class: 'gw-logo' }, h('img', { src: `/brand/pay/${gw.key === 'manual' ? 'upi' : gw.key}.svg`, alt: '', onError: (e) => e.target.remove() })), h('h3', {}, gw.name), badge(cap(gw.scope), 'info'), toggle(m.enabled, (v) => (m.enabled = v), m.enabled ? 'Enabled' : 'Disabled')),
      h('div', { class: 'card-b' }, h('div', { class: 'small muted mb' }, `Methods: ${gw.methods.join(', ')}`),
        gw.key !== 'manual' ? field('Mode', select([['test', 'Test (simulated: no real payments)'], ['live', 'Live (real payments)']], m.mode, { onChange: (e) => (m.mode = e.target.value) }), { hint: 'Test mode needs no keys and never charges anyone, so you can try the whole checkout.' }) : null,
        gw.fields.map((f) => f.image ? mediaField({ label: f.label, value: m.config[f.k] || '', purpose: 'brand', onChange: (v) => (m.config[f.k] = v), hint: 'Upload the QR image from your UPI app (PhonePe / Google Pay / Paytm → My QR → Share).' }) : field(f.label, f.textarea ? textarea({ value: m.config[f.k], rows: 3, onInput: (e) => (m.config[f.k] = e.target.value) }) : input({ type: f.secret ? 'password' : 'text', value: m.config[f.k], autocomplete: 'off', onInput: (e) => (m.config[f.k] = e.target.value) }), f.secret ? { hint: 'Stored encrypted.' } : {})),
        hook ? h('div', { class: 'field' }, h('label', {}, 'Webhook URL (paste in the gateway dashboard)'), copyField(hook)) : null,
        btn('Save', { kind: 'primary', onClick: async () => { await put(`/api/admin/gateways/${gw.key}`, m); toast(`${gw.name} saved`, 'ok'); payments(box); } })));
  };
  mount(box, pageHead({ title: 'Payment Gateways & Billing', subtitle: 'Domestic and international gateways, tax settings and the payments log.' }),
    notice('info', 'Razorpay, Cashfree and Stripe are wired for live payments (order creation, signature verification, webhooks). Run in Test mode first; switch to Live only after adding real keys and testing one small payment end to end.'), h('div', { class: 'mb' }),
    h('h3', { class: 'mb' }, 'Domestic (India)'), h('div', { class: 'grid g2 mb' }, g.gateways.filter((x) => x.scope === 'domestic').map(card)),
    h('h3', { class: 'mb' }, 'International & offline'), h('div', { class: 'grid g2 mb' }, g.gateways.filter((x) => x.scope !== 'domestic').map(card)), taxCard,
    reviewCard());
  function reviewCard() {
    const todo = pay.payments.filter((p) => p.gateway === 'manual' && ((p.status === 'paid' && p.review === 'auto') || (p.status === 'pending_manual' && p.proof_at))).length;
    const ask = (title, label, run) => { const note = textarea({ rows: 2, placeholder: 'Reason (shown to the customer)' }); openModal({ title, body: h('div', {}, note), actions: [{ label: 'Cancel' }, { label, primary: true, onClick: async () => { await run(note.value); payments(box); } }] }); };
    const proofCell = (p) => (p.proof_url ? h('div', { class: 'small' }, h('a', { href: p.proof_url, target: '_blank', rel: 'noopener noreferrer' }, h('img', { src: p.proof_url, alt: 'Payment screenshot', style: { width: '54px', height: '54px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--line)', display: 'block' } })), h('div', { style: { marginTop: '4px' } }, `Paid ${money(p.proof_amount, p.currency)}`, p.proof_amount + 0.01 < p.total ? h('b', { style: { color: '#d33' } }, ' (short!)') : h('b', { style: { color: '#16a34a' } }, ' ✓')), h('div', { class: 'muted mono' }, `UTR ${p.utr}`)) : h('span', { class: 'muted small' }, p.gateway === 'manual' ? 'No proof yet' : '—'));
    const stateCell = (p) => h('div', {}, p.status === 'paid' && p.review === 'auto' ? badge('Check pending', 'warn') : p.review === 'revoked' ? badge('Revoked', 'bad') : statusBadge(p.status), p.review === 'confirmed' ? h('div', { class: 'small muted' }, 'Verified by admin') : null, p.review_note ? h('div', { class: 'small muted' }, p.review_note) : null);
    const acts = (p) => h('div', { class: 'col', style: { gap: '6px', alignItems: 'flex-start' } },
      p.status === 'pending_manual' ? btn(p.proof_at ? 'Approve & activate' : 'Mark paid', { size: 'sm', kind: 'primary', onClick: async () => { if (await confirmDialog({ title: 'Activate this plan?', message: 'Confirm you received this payment. The plan activates and an invoice is issued.', confirmLabel: 'Activate' })) { await post(`/api/admin/payments/${p.id}/mark-paid`); toast('Plan activated', 'ok'); payments(box); } } }) : null,
      p.status === 'paid' && p.review === 'auto' ? btn('Money received ✓', { size: 'sm', kind: 'primary', onClick: async () => { await post(`/api/admin/payments/${p.id}/mark-paid`, {}); toast('Marked as verified', 'ok'); payments(box); } }) : null,
      p.gateway === 'manual' && (p.status === 'pending_manual' || (p.status === 'paid' && p.review !== 'confirmed')) ? btn(p.status === 'paid' ? 'Not received: revoke' : 'Reject', { size: 'sm', kind: 'danger', onClick: () => ask(p.status === 'paid' ? 'Revoke plan and void invoice' : 'Reject payment', p.status === 'paid' ? 'Revoke' : 'Reject', async (note) => { await post(`/api/admin/payments/${p.id}/reject`, { note }); toast('Done', 'ok'); }) }) : null);
    return h('div', { class: 'card mt-lg', style: { marginTop: '16px' } }, h('div', { class: 'card-h' }, h('h2', {}, 'Payments'), todo ? badge(`${todo} to check`, 'warn') : badge('All checked', 'ok')),
      h('p', { class: 'small muted', style: { margin: '0 18px 8px' } }, 'UPI / QR payments activate automatically when the amount matches. Check your bank/UPI app and press “Money received”. If it never arrived, press “Not received” to take the plan back.'),
      pay.payments.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Date', 'Customer', 'Plan', 'Method', 'Total', 'Proof', 'Status', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, pay.payments.map((p) => h('tr', {}, h('td', { class: 'muted nowrap' }, fmtDateTime(p.created_at)), h('td', { class: 'small' }, h('b', {}, p.payer_name || p.project_name), h('div', { class: 'muted' }, p.user_email, p.payer_phone ? ` · ${p.payer_phone}` : ''), h('div', { class: 'muted' }, p.project_name)), h('td', {}, `${p.plan_name} (${p.cycle})`), h('td', {}, p.gateway === 'manual' ? 'UPI / QR' : cap(p.gateway), p.mode === 'test' ? h('span', { class: 'badge', style: { marginLeft: '6px' } }, 'test') : null), h('td', {}, money(p.total, p.currency)), h('td', {}, proofCell(p)), h('td', {}, stateCell(p)), h('td', {}, acts(p))))))) : empty({ title: 'No payments yet' }));
  }
}

/* ================================================================ Tutorial videos */
const ytId = (u) => (String(u).match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/) || [])[1] || (/^[\w-]{11}$/.test(u) ? u : null);
async function tutorials(box) {
  const d = await get('/api/admin/tutorials');
  const byPage = Object.fromEntries(d.pages.map((p) => [p.key, []])); d.tutorials.forEach((t) => byPage[t.page_key]?.push(t));
  const label = Object.fromEntries(d.pages.map((p) => [p.key, p.label]));
  mount(box, pageHead({ title: 'Tutorial Videos', subtitle: 'Each page shows a help card with the videos assigned to it. Users can hide it and bring it back.', actions: [btn('Add video', { kind: 'primary', icon: 'plus', onClick: () => editor(null) })] }),
    
    h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Page', 'Video', 'Language', 'Active', 'Order', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, d.pages.flatMap((p) => (byPage[p.key].length ? byPage[p.key] : [null]).map((t, i, arr) => t ? h('tr', {}, h('td', {}, i === 0 ? h('b', {}, p.label) : ''), h('td', {}, h('div', { class: 'row' }, t.video_id ? h('button', { class: 'thumb', style: { width: '72px', height: '40px' }, 'aria-label': `Preview ${t.title}`, onClick: () => openVideo({ title: t.title, description: t.description, video_id: t.video_id }) }, h('img', { src: `https://i.ytimg.com/vi/${t.video_id}/default.jpg`, alt: '' })) : badge('No video', 'warn'), h('div', {}, h('b', {}, t.title), h('div', { class: 'small muted' }, t.description || '')))), h('td', {}, t.language), h('td', {}, t.active ? badge('Shown', 'ok') : badge('Hidden')),
          h('td', {}, h('div', { class: 'row gap-4' }, btn('', { icon: 'up', kind: 'icon ghost', size: 'sm', aria: 'Move up', disabled: i === 0, onClick: () => move(byPage[p.key], i, -1) }), btn('', { icon: 'down', kind: 'icon ghost', size: 'sm', aria: 'Move down', disabled: i === arr.length - 1, onClick: () => move(byPage[p.key], i, 1) }))),
          h('td', {}, h('div', { class: 'row' }, btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(t) }), btn('', { icon: 'trash', kind: 'icon ghost', size: 'sm', aria: 'Delete video', onClick: async () => { if (await confirmDialog({ title: 'Delete video', message: `Remove "${t.title}" from ${p.label}?`, confirmLabel: 'Delete', danger: true })) { await del(`/api/admin/tutorials/${t.id}`); tutorials(box); } } })))) :
          h('tr', {}, h('td', {}, h('b', {}, p.label)), h('td', { class: 'muted', colspan: 4 }, 'No video assigned: this page shows no help card.'), h('td', {}, btn('Add', { size: 'sm', onClick: () => editor({ page_key: p.key }) }))))))))));
  async function move(list, i, dir) { const ids = list.map((t) => t.id); [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]]; await post('/api/admin/tutorials/reorder', { ids }); tutorials(box); }
  function editor(t) {
    const m = { page_key: t?.page_key || 'dashboard', title: t?.title || '', description: t?.description || '', youtube_url: t?.video_id ? `https://www.youtube.com/watch?v=${t.video_id}` : t?.youtube_url || '', language: t?.language || 'English', active: t ? t.active : true };
    const prev = h('div'), paint = () => { const id = ytId(m.youtube_url); mount(prev, id ? h('img', { src: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, alt: 'Video thumbnail', style: { width: '200px', borderRadius: '4px' } }) : m.youtube_url ? h('span', { class: 'small', style: { color: 'var(--bad)' } }, 'Not a recognised YouTube link') : null); };
    paint();
    openModal({ title: t?.id ? 'Edit tutorial video' : 'Add tutorial video', body: h('div', {}, field('Show on page', select(d.pages.map((p) => [p.key, p.label]), m.page_key, { onChange: (e) => (m.page_key = e.target.value) })), field('Title', input({ value: m.title, placeholder: 'e.g. How to send your first campaign', onInput: (e) => (m.title = e.target.value) })),
      field('Short description', input({ value: m.description, onInput: (e) => (m.description = e.target.value) })), field('YouTube link', input({ value: m.youtube_url, placeholder: 'https://www.youtube.com/watch?v=…  or  https://youtu.be/…', onInput: (e) => { m.youtube_url = e.target.value; paint(); } }), { hint: 'Public or unlisted videos both work.' }), prev,
      h('div', { class: 'grid g2 mt' }, field('Language', input({ value: m.language, onInput: (e) => (m.language = e.target.value) })), h('div', { style: { paddingTop: '22px' } }, toggle(m.active, (v) => (m.active = v), 'Shown to users')))),
      actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async () => { if (t?.id) await put(`/api/admin/tutorials/${t.id}`, m); else await post('/api/admin/tutorials', m); toast('Saved', 'ok'); tutorials(box); } }] });
  }
}
