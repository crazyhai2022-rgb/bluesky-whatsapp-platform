import { get, post, store, setUnauthorizedHandler } from './api.js';
import { S, can, navigate, hooks } from './state.js';
import { CHAT_APP, CHAT_PAGES, NEEDS_WHATSAPP, renderTabs, renderHead, setupScreen, morePage } from './chatapp.js';
import { soundButton, stopPush } from './notify.js';
import { h, mount, icon, btn, field, input, select, passwordField, toast, openModal, loading, errorBox, avatar, empty, fmtDate, textarea } from './ui.js';

/* ------------------------------------------------------------------ routes */
// Sidebar mirrors the ChatMitra layout: a short list of main areas. Everything else lives inside these pages as tabs.
// [key, full label, icon, permission (string | array = any | null), short label]
const NAV = [
  ['dashboard', 'Dashboard', 'grid', 'dashboard.view', 'Dashboard'],
  ['contacts', 'Contacts & Groups', 'users', 'contacts.view', 'Contacts'],
  ['inbox', 'Live Chat (Inbox)', 'message', 'inbox.view', 'Live Chat'],
  ['templates', 'Message Templates', 'file', null, 'Templates'],
  ['campaigns', 'Campaigns & Message Logs', 'send', null, 'Campaigns'],
  ['subscription', 'Bill & Pay (Subscription)', 'card', 'billing.manage', 'Bill & Pay'],
  ['settings', 'Settings, WhatsApp & QR', 'settings', null, 'Settings'],
  ['integrations', 'Integrations & Orders', 'plug', ['integrations.manage', 'orders.view'], 'Integrations'],
  ['chatbot', 'AI Chatbot & Rules', 'sparkles', null, 'AI Chatbot'],
  ['flows', 'Automation Flows', 'flowtree', null, 'Automation'],
  '---',
  ['referral', 'Invite & Earn (Referrals)', 'gift', null, 'Invite & Earn'],
  ['team', 'Team Role (Team Management)', 'shield', 'team.manage', 'Team Role'],
  ['projects', 'All Projects', 'folder', null, 'All Projects'],
];
const ADMIN_NAV = [['admin/dashboard', 'Dashboard', 'grid', null, 'Dashboard'], ['admin/general', 'General & Branding', 'palette', null, 'Branding'], ['admin/website', 'Website (public pages)', 'globe', null, 'Website'], ['admin/users', 'Users', 'users', null, 'Users'], ['admin/plans', 'Plans & Pricing', 'rupee', null, 'Plans'], ['admin/payments', 'Payment Gateways & Billing', 'card', null, 'Payments'], ['admin/examples', 'Example Templates', 'file', null, 'Examples'], ['admin/automations', 'Automation Flows', 'loopflow', null, 'Automations'], ['admin/tutorials', 'Tutorial Videos', 'video', null, 'Tutorials'], ['admin/app', 'Mobile App', 'phone', null, 'App'], '---', ['projects', 'All Projects', 'folder', null, 'All Projects']];

// Pages that hold several features as tabs: [tab key, label, loader, permission]
const HUBS = {
  campaigns: [['list', 'Campaigns', () => import('./pages/campaigns.js')], ['logs', 'Message Logs', () => import('./pages/logs.js'), 'logs.view']],
  chatbot: [['rules', 'Chatbot Rules', () => import('./pages/chatbot.js')], ['ai', 'AI Chatbot', () => import('./pages/settings-ai.js'), 'settings.manage']],
  integrations: [['overview', 'Overview & API', () => import('./pages/integrations.js'), 'integrations.manage'], ['shopify', 'Shopify', () => import('./pages/store.js'), 'integrations.manage'], ['woocommerce', 'WooCommerce', () => import('./pages/store.js'), 'integrations.manage'], ['sheets', 'Google Sheets', () => import('./pages/google-sheets.js'), 'integrations.manage'], ['orders', 'WhatsApp Orders', () => import('./pages/orders.js'), 'orders.view']],
  settings: [['whatsapp', 'WhatsApp Configuration', () => import('./pages/settings-whatsapp.js'), 'settings.manage', 'chat'], ['welcome', 'Welcome & Away', () => import('./pages/automation-welcome.js'), null, 'zap'], ['quick', 'Quick Replies', () => import('./pages/automation-quick.js'), null, 'message'], ['sending', 'Smart Sending', () => import('./pages/settings-sending.js'), 'settings.manage', 'zap'], ['tags', 'Tags', () => import('./pages/tags.js'), 'contacts.view', 'tag'], ['qr', 'QR Code', () => import('./pages/qr.js'), null, 'qr'], ['api', 'API Key & Webhooks', () => import('./pages/settings-api.js'), 'integrations.manage', 'key'], ['mobile', 'Mobile App', () => import('./pages/mobile-app.js'), null, 'phone']],
};
const HUB_SIDE = new Set(['settings']); // these hubs show their sections as a left menu instead of top tabs
const SINGLE = {
  referral: [() => import('./pages/referral.js')], flows: [() => import('./pages/flows.js')], profile: [() => import('./pages/settings-general.js')],
  dashboard: [() => import('./pages/dashboard.js'), 'dashboard.view'], inbox: [() => import('./pages/inbox.js'), 'inbox.view'], templates: [() => import('./pages/templates.js')],
  contacts: [() => import('./pages/contacts.js'), 'contacts.view'], team: [() => import('./pages/team.js'), 'team.manage'], subscription: [() => import('./pages/subscription.js'), 'billing.manage'],
};
// Old direct links keep working and land on the right tab
const ALIAS = { 'google-sheets': 'integrations/sheets', automation: 'settings/welcome', 'settings/automation': 'settings/welcome', 'settings/general': 'profile', qr: 'settings/qr', 'settings/ai': 'chatbot/ai', 'chatbot/flows': 'flows', logs: 'campaigns/logs', orders: 'integrations/orders', shopify: 'integrations/shopify', woocommerce: 'integrations/woocommerce' };
const allowed = (perm) => !perm || (Array.isArray(perm) ? perm.some(can) : can(perm));
const WIDE = new Set(['inbox']);

let shell = null, cleanup = null, navToken = 0;

/* ------------------------------------------------------------------ branding */
function applyBrand() {
  const b = S.brand; if (!b) return;
  document.documentElement.style.setProperty('--accent', b.accent_color);
  const c = b.accent_color.replace('#', ''), [r, g, bl] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
  document.documentElement.style.setProperty('--accent-ink', (0.299 * r + 0.587 * g + 0.114 * bl) > 170 ? '#1b2330' : '#ffffff');
  document.title = b.name;
  if (b.favicon_url) { let l = document.querySelector('link[rel=icon]'); if (!l) { l = h('link', { rel: 'icon' }); document.head.append(l); } l.href = b.favicon_url; }
}
const navMode = () => (window.innerWidth <= 800 ? 'full' : localStorage.getItem('bsa.nav') === 'full' ? 'full' : 'rail');
const applyNavMode = () => { if (shell?.app) shell.app.dataset.nav = navMode(); };
window.addEventListener('resize', applyNavMode);
const brandMark = (wide) => {
  const b = S.brand;
  if (wide && b.logo_url) return [h('img', { class: 'brand-wide', src: b.logo_url, alt: b.name })];
  return (b.mark_url || b.logo_url) ? [h('img', { class: 'brand-img', src: b.mark_url || b.logo_url, alt: b.name })] : [h('span', { class: 'mark' }, b.name[0].toUpperCase()), h('span', { class: 'bname' }, b.name)];
};
export async function loadBrand() { const { brand } = await get('/api/public/config', { noProject: true, silent401: true }); S.brand = brand; applyBrand(); }

/* ------------------------------------------------------------------ theme picker */
const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['liquid', 'Liquid']];
export function themePicker(extra = '') {
  const wrap = h('div', { class: `theme-pick ${extra}`, role: 'radiogroup', 'aria-label': 'Theme' });
  const draw = () => mount(wrap, THEMES.map(([k, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(window.BSATheme.get() === k), class: window.BSATheme.get() === k ? 'active' : '', title: `${label} theme`,
    onClick: (e) => { e.stopPropagation(); window.BSATheme.set(k); draw(); } }, h('span', { class: `theme-swatch ${k}` }), label, k === 'liquid' ? h('span', { class: 'new-tag' }, 'New') : null)));
  draw();
  return wrap;
}

/* ------------------------------------------------------------------ auth */
function logout(silent) {
  stopPush(); // a signed-out device must not keep receiving customer messages
  store.token = null; S.user = null; S.project = null; S.perms = []; shell = null;
  if (!silent) toast('Signed out');
  navigate('/login');
}
setUnauthorizedHandler(() => { if (S.user) { toast('Your session ended. Please sign in again.', 'err'); logout(true); } });

const COUNTRIES = [['91', 'India'], ['971', 'United Arab Emirates'], ['1', 'United States / Canada'], ['44', 'United Kingdom'], ['65', 'Singapore'], ['61', 'Australia'], ['966', 'Saudi Arabia'], ['974', 'Qatar'], ['968', 'Oman'], ['965', 'Kuwait'], ['973', 'Bahrain'], ['92', 'Pakistan'], ['880', 'Bangladesh'], ['977', 'Nepal'], ['94', 'Sri Lanka'], ['60', 'Malaysia'], ['62', 'Indonesia'], ['63', 'Philippines'], ['27', 'South Africa'], ['234', 'Nigeria'], ['254', 'Kenya'], ['49', 'Germany'], ['33', 'France'], ['55', 'Brazil']];
const IN_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'];
const INDUSTRIES = ['Fashion & Apparel', 'Electronics', 'Home & Furniture', 'Beauty & Personal Care', 'Grocery & Food', 'Books & Stationery', 'Jewelry & Accessories', 'Sports & Fitness', 'Toys & Games', 'Health & Wellness', 'Automotive Parts', 'Pet Supplies', 'Handmade & Craft Supplies', 'Real Estate & Property Management', 'Education & Online Learning', 'Finance & Banking', 'Event Planning & Entertainment', 'Manufacturing & Industrial Supplies', 'IT & Software Services', 'Marketing & Advertising', 'Government & Non-Profit Organizations', 'Travel Business', 'Other'];
const TILES = [['bot', 'AI Chatbot', 'Answers common questions using your own instructions'], ['message', 'Team inbox', 'Assign chats, add notes and reply as a team'], ['send', 'Campaigns', 'Send approved templates now or schedule them'], ['file', 'Templates', 'Create, submit and track Meta approval'], ['zap', 'Auto & quick replies', 'Welcome, away messages and saved replies'], ['plug', 'Developer API + webhooks', 'Send messages and receive events'], ['refresh', 'Failed-message retry', 'See why a message failed and retry it'], ['cart', 'Orders & stores', 'Import Shopify and WooCommerce orders']];

function authShell(title, subtitle, form, foot) {
  document.body.className = '';
  const b = S.brand;
  mount(document.getElementById('root'), h('div', { class: 'auth2' },
    h('aside', { class: 'auth-side' },
      h('div', { class: 'brandrow' }, h('a', { class: 'b', href: '/', style: { textDecoration: 'none' } }, b.logo_url ? h('img', { class: 'auth-logo', src: b.logo_url, alt: b.name }) : b.name), h('small', {}, 'Official Meta Cloud API')),
      h('div', { class: 'hero-card' }, h('div', { class: 'kicker' }, 'WHATSAPP BUSINESS API'), h('h2', {}, 'Start messaging your customers on WhatsApp'), h('p', {}, 'Create your account, connect your WhatsApp Business number and send your first campaign today.')),
      h('div', { class: 'tiles' }, TILES.map(([ic, t, d]) => h('div', { class: 'tile' }, h('div', { class: 'ti' }, icon(ic, 'sm')), h('div', {}, h('b', {}, t), h('span', {}, d)))))),
    h('main', { class: 'auth-main' }, h('a', { class: 'back', href: '/' }, icon('back', 'sm'), `Back to ${b.name} website`), h('h1', {}, title), h('p', { class: 'sub' }, subtitle), form, foot)));
}

function googleBlock() {
  if (!S.brand?.google_login) return null;
  const ref = sessionStorage.getItem('bsa.ref');
  return h('div', { class: 'g-block' }, h('a', { class: 'btn g-btn', href: `/api/auth/google/start${ref ? `?ref=${encodeURIComponent(ref)}` : ''}` },
    h('img', { src: '/brand/google-g.svg', alt: '', width: '18', height: '18' }), 'Continue with Google'), h('div', { class: 'g-or' }, h('span', {}, 'or use your email')));
}
function authView(mode) {
  const isLogin = mode === 'login';
  const box = (label, control, key, errs) => { const f = field(label, control); f.dataset.key = key; return f; };
  const err = h('div', { class: 'notice bad hidden', role: 'alert', style: { marginBottom: '12px' } });
  const showErrors = (errors) => { document.querySelectorAll('.auth-main .field').forEach((f) => { const k = f.dataset.key, m = errors?.[k]; f.classList.toggle('has-err', !!m); f.querySelector('.err')?.remove(); if (m) f.append(h('div', { class: 'err' }, m)); }); };

  if (isLogin) {
    const email = input({ type: 'email', placeholder: 'you@company.com', autocomplete: 'email' }), pw = passwordField({ placeholder: 'Password' });
    const submit = btn('Sign in', { kind: 'primary submit', type: 'submit', onClick: async () => {
      err.classList.add('hidden');
      try { const r = await post('/api/auth/login', { email: email.value, password: pw.value }, { noProject: true, silent401: true }); store.token = r.token; S.user = r.user; shell = null; navigate('/projects'); }
      catch (e) { err.textContent = e.message; err.classList.remove('hidden'); throw new Error(e.message); }
    } });
    const form = h('form', { onSubmit: (e) => { e.preventDefault(); submit.click(); } }, err, googleBlock(), box('Email', email, 'email'), box('Password', pw, 'password'), submit);
    { const ge = new URLSearchParams(location.hash.split('?')[1] || '').get('google_error'); if (ge) { err.textContent = ge; err.classList.remove('hidden'); history.replaceState(null, '', '#/login'); } }
    authShell('Sign in to your account', 'Welcome back. Pick up where you left off.', form, h('div', {}, h('p', { class: 'muted small', style: { marginTop: '16px' } }, 'New here? ', h('a', { href: '#/register' }, 'Create an account')), S.brand.support_email ? h('p', { class: 'muted small' }, 'Forgot your password? Email ', h('a', { href: `mailto:${S.brand.support_email}` }, S.brand.support_email), ' and we will reset it.') : null));
    email.focus(); return;
  }

  const f = {
    name: input({ autocomplete: 'name' }), email: input({ type: 'email', autocomplete: 'email' }), pw: passwordField({ autocomplete: 'new-password' }), pw2: passwordField({ autocomplete: 'new-password' }),
    cc: select(COUNTRIES.map(([c, n]) => [c, `+${c}`]), '91', { 'aria-label': 'Country code' }), phone: input({ inputmode: 'tel', placeholder: 'Enter number without country code', autocomplete: 'tel-national' }),
    company: input({ autocomplete: 'organization' }), country: select(COUNTRIES.map(([, n]) => [n, n]), 'India'), industry: select([['', 'Select Industry'], ...INDUSTRIES.map((x) => [x, x])], ''), website: input({ type: 'url', placeholder: 'https://', autocomplete: 'url' }),
    hp: h('input', { class: 'hp', name: 'website_hp', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' }),
  };
  f.state = select([['', 'Select State'], ...IN_STATES.map((x) => [x, x])], ''); const stateText = input({ placeholder: 'State / region', class: 'input hidden' });
  f.country.addEventListener('change', () => { const india = f.country.value === 'India'; f.state.classList.toggle('hidden', !india); stateText.classList.toggle('hidden', india); const c = COUNTRIES.find(([, n]) => n === f.country.value); if (c) f.cc.value = c[0]; });
  const terms = h('input', { type: 'checkbox', id: 'terms' });
  const termsRow = h('div', { class: 'field', 'data-key': 'terms' }, h('label', { class: 'check', for: 'terms' }, terms, h('span', {}, 'I accept the ', h('a', { href: '/terms-and-policies/user_terms', target: '_blank', rel: 'noopener' }, 'Terms and Conditions'))));
  const refCode = new URLSearchParams(location.hash.split('?')[1] || '').get('ref') || sessionStorage.getItem('bsa.ref') || undefined;
  const submit = btn('Sign Up', { kind: 'primary submit', type: 'submit', onClick: async () => {
    err.classList.add('hidden');
    const E = {};
    if (!f.name.value.trim()) E.name = 'Name is required';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim())) E.email = 'Enter a valid email address';
    if (f.pw.value.length < 8) E.pw = 'Password must be at least 8 characters';
    if (f.pw2.value !== f.pw.value) E.pw2 = 'Passwords do not match';
    if (!/^\d{6,14}$/.test(f.phone.value.replace(/[\s-]/g, ''))) E.phone = 'Enter your WhatsApp number without the country code';
    if (!f.company.value.trim()) E.company = 'Company Name is required';
    if (!terms.checked) E.terms = 'Please accept the Terms and Conditions';
    showErrors(E);
    if (Object.keys(E).length) { document.querySelector('.has-err input, .has-err select')?.focus(); return; }
    try {
      const r = await post('/api/auth/register', { name: f.name.value, email: f.email.value, password: f.pw.value, confirm_password: f.pw2.value, phone_cc: f.cc.value, phone: f.phone.value.replace(/[\s-]/g, ''), company_name: f.company.value, country: f.country.value, state: f.country.value === 'India' ? f.state.value : stateText.value, industry: f.industry.value, website: f.website.value, accept_terms: true, ref: refCode, website_hp: f.hp.value }, { noProject: true, silent401: true });
      store.token = r.token; S.user = r.user; shell = null; sessionStorage.removeItem('bsa.ref');
      if (r.project) { store.projectId = String(r.project.id); S.project = null; navigate('/dashboard'); } else navigate('/projects');
      toast(`Welcome! Your project "${r.project?.name || ''}" is ready.`, 'ok');
    } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); throw new Error(e.message); }
  } });
  const form = h('form', { novalidate: true, onSubmit: (e) => { e.preventDefault(); submit.click(); } }, err,
    h('div', { class: 'sect' }, 'ACCOUNT'),
    h('div', { class: 'f2' }, box('Name', f.name, 'name'), box('Email Address', f.email, 'email'), box('Password', f.pw, 'pw'), box('Confirm Password', f.pw2, 'pw2')),
    h('div', { class: 'sect' }, 'BUSINESS'),
    h('div', { class: 'f2' }, box('WhatsApp Number', h('div', { class: 'phone-row' }, f.cc, f.phone), 'phone'), box('Company Name', f.company, 'company'),
      box('Country', f.country, 'country'), box('State', h('div', {}, f.state, stateText), 'state'), box('Industry', f.industry, 'industry'), box('Website URL', f.website, 'website')),
    termsRow, f.hp, submit);
  authShell(`Create your ${S.brand.name} account`, 'Takes about a minute. Your first project is created for you from your company name.', h('div', {}, googleBlock(), form), h('p', { class: 'muted small center', style: { marginTop: '16px' } }, 'Already have an account? ', h('a', { href: '#/login' }, h('b', {}, 'Login'))));
  f.name.focus();
}

/* ------------------------------------------------------------------ shell */
function buildShell() {
  if (CHAT_APP) {
    const topbar = h('header', { class: 'ca-head' }), sidebar = h('nav', { class: 'ca-tabs', 'aria-label': 'Main navigation' });
    const banner = h('div', { class: 'test-banner hidden' }, 'Test mode: messages are simulated.');
    const content = h('main', { class: 'content', id: 'content', tabindex: '-1' });
    const appEl = h('div', { class: 'chatapp' }, topbar, banner, content, sidebar);
    mount(document.getElementById('root'), appEl);
    shell = { app: appEl, sidebar, topbar, banner, content, foot: h('div') };
    renderSidebar(); renderTopbar();
    return;
  }
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar', 'aria-label': 'Main navigation' });
  const topbar = h('header', { class: 'topbar' });
  const banner = h('div', { class: 'test-banner hidden' }, 'Test mode: WhatsApp is running in sandbox. Messages are simulated and nothing is sent to Meta.');
  const content = h('main', { class: 'content', id: 'content', tabindex: '-1' });
  const foot = h('footer', { class: 'footer' });
  const main = h('div', { class: 'main' }, topbar, banner, content, foot);
  const root = document.getElementById('root');
  const appEl = h('div', { class: 'app', 'data-nav': navMode() }, sidebar, main);
  mount(root, appEl);
  shell = { app: appEl, sidebar, topbar, banner, content, foot };
  renderSidebar(); renderTopbar(); renderFooter();
}

function renderSidebar() {
  if (CHAT_APP) return renderTabs(shell.sidebar, currentPath());
  const path = currentPath(), base = path.split('/')[0], onAdmin = path.startsWith('admin/');
  const link = (item) => {
    if (item === '---') return h('div', { class: 'nav-label' });
    const [key, label, ic, , short] = item;
    const active = onAdmin ? path === key : key === base;
    return h('a', { href: `#/${key}`, class: active ? 'active' : '', title: label, 'aria-label': label, 'aria-current': active ? 'page' : undefined, onClick: () => shell.sidebar.classList.remove('open') }, icon(ic),
      h('span', { class: 'short' }, short || label), h('span', { class: 'full' }, label),
      key === 'inbox' && S.status?.unread ? h('span', { class: 'badge-count' }, S.status.unread) : null);
  };
  const items = onAdmin ? ADMIN_NAV : NAV.filter((i) => i === '---' || allowed(i[3]));
  mount(shell.sidebar, h('a', { class: 'brand', href: '#/projects', title: S.brand.name, style: { textDecoration: 'none', color: 'inherit' } }, brandMark()), h('nav', { class: 'nav' }, items.map(link)));
}

function statusChip(label, value, kind, ic) { return h('div', { class: 'chip-stat' }, icon(ic || 'info', 'sm'), h('span', { class: 'muted' }, label), h('span', { class: `badge ${kind || ''}` }, value)); }
function renderTopbar() {
  if (CHAT_APP) { shell.banner.classList.toggle('hidden', !S.status?.test_mode); return renderHead(shell.topbar, currentPath()); }
  const bare = currentPath() === 'projects';
  const st = S.status;
  const apiKind = st?.api === 'connected' ? 'ok' : st?.api === 'error' ? 'bad' : 'warn';
  const apiLabel = { connected: 'Connected', error: 'Error', saved: 'Not verified', not_configured: 'Not connected' }[st?.api] || 'Unknown';
  const menu = h('div', { class: 'dropdown-menu hidden', role: 'menu' });
  const dd = h('div', { class: 'dropdown' }, h('button', { class: 'row', style: { border: 0, background: 'none', cursor: 'pointer' }, 'aria-label': 'Account menu', onClick: (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); } }, avatar(S.user, 'sm')), menu);
  mount(menu, h('div', { class: 'head' }, h('b', {}, S.user.name), h('div', { class: 'muted small' }, S.user.email)), h('hr'),
    h('div', { class: 'menu-title' }, 'Appearance'), themePicker(), h('hr'),
    h('a', { href: '#/profile' }, icon('user', 'sm'), 'My profile'), h('a', { href: '#/projects' }, icon('folder', 'sm'), 'Switch project'),
    S.user.is_admin ? h('a', { href: '#/admin/dashboard' }, icon('shield', 'sm'), 'Admin panel') : null, h('hr'),
    h('button', { onClick: () => logout() }, icon('logout', 'sm'), 'Sign out'));
  document.addEventListener('click', () => menu.classList.add('hidden'));
  const pm = h('div', { class: 'dropdown-menu hidden' });
  const pdd = S.project && !bare ? h('div', { class: 'dropdown' }, h('button', { class: 'btn', 'aria-haspopup': 'true', onClick: (e) => { e.stopPropagation(); pm.classList.toggle('hidden'); } }, icon('folder', 'sm'), S.project.name, icon('chevron', 'sm')), pm) : null;
  if (pdd) {
    mount(pm, S.projects.map((p) => h('button', { onClick: () => switchProject(p.id) }, p.id === S.project.id ? icon('check', 'sm') : h('span', { style: { width: '15px' } }), p.name)), h('hr'), h('a', { href: '#/projects' }, 'All projects'));
    document.addEventListener('click', () => pm.classList.add('hidden'));
  }
  const phone = S.brand.support_phone;
  mount(shell.topbar,
    bare ? h('a', { class: 'topbar-brand', href: '#/projects' }, brandMark(true)) : h('button', { class: 'btn icon ghost menu-btn', 'aria-label': 'Toggle menu', title: 'Expand / collapse menu', onClick: () => { if (window.innerWidth <= 800) shell.sidebar.classList.toggle('open'); else { localStorage.setItem('bsa.nav', navMode() === 'full' ? 'rail' : 'full'); applyNavMode(); } } }, icon('menu')), pdd,
    S.project && !bare ? h('div', { class: 'chips' }, statusChip('API Status', apiLabel, apiKind, 'info'), statusChip('Conversations', String(st?.unread ?? 0), st?.unread ? 'warn' : '', 'message'), statusChip('Quality', st?.quality || 'N/A', st?.quality === 'GREEN' ? 'ok' : '', 'zap'),
      h('button', { class: 'btn icon ghost', 'aria-label': 'Refresh status', title: 'Refresh status', onClick: async (e) => { const b = e.currentTarget; b.classList.add('spin'); try { await Promise.all([refreshStatus(), hooks.pageRefresh?.()]); } finally { b.classList.remove('spin'); } } }, icon('refresh', 'sm'))) : null,
    !bare && hooks.topExtra ? hooks.topExtra : null,
    h('div', { class: 'right row gap-12' },
      h('span', { class: 'help-phone' }, 'Help: ', phone ? h('b', {}, phone) : h('a', { href: `mailto:${S.brand.support_email}` }, S.brand.support_email)),
      S.project && !bare && can('inbox.view') ? soundButton() : null,
      h('a', { class: 'btn icon ghost', href: '#/inbox', 'aria-label': 'Notifications', title: st?.unread ? `${st.unread} unread conversation(s)` : 'No unread conversations' }, icon('bell')), dd));
  shell.banner.classList.toggle('hidden', !st?.test_mode);
}
function renderFooter() {
  if (CHAT_APP) return;
  const b = S.brand;
  mount(shell.foot, h('span', {}, `© ${new Date().getFullYear()} ${b.name}`), (b.footer_links || []).map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.label)),
    !b.white_label ? h('span', { class: 'right' }, 'Powered by Code of X') : null);
}

async function refreshStatus() {
  if (!S.project) { S.status = null; return; }
  try { S.status = await get('/api/status'); renderTopbar(); renderSidebar(); } catch { /* ignore */ }
}
hooks.refreshStatus = refreshStatus;

async function loadProject(id) {
  store.projectId = String(id);
  const r = await get('/api/project');
  S.project = r.project; S.perms = r.permissions; S.role = r.role;
}
hooks.reloadProject = async () => { await loadProject(S.project.id); const l = await get('/api/projects', { noProject: true }); S.projects = l.projects; await refreshStatus(); };
async function switchProject(id) { try { await loadProject(id); await refreshStatus(); navigate('/dashboard'); } catch (e) { toast(e.message, 'err'); } }

/* ------------------------------------------------------------------ projects page */
async function projectsView(el) {
  const { pageHead } = await import('./ui.js');
  mount(el, loading());
  const { projects } = await get('/api/projects', { noProject: true });
  S.projects = projects;
  const openProject = async (p) => { await loadProject(p.id); await refreshStatus(); navigate('/dashboard'); };
  const card = (p) => {
    const done = p.setup.complete;
    return h('div', { class: 'card' }, h('div', { class: 'card-b col' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, p.name), h('span', { class: `badge ${p.status === 'active' ? 'ok' : 'bad'}` }, p.status === 'active' ? 'Active' : 'Suspended')),
      h('div', { class: 'muted' }, done ? 'Setup complete' : `Setup ${p.setup.done} of ${p.setup.total} complete`),
      h('div', { class: 'progress' }, h('i', { style: { width: `${p.setup.percent}%` } })),
      h('div', { class: 'small muted' }, `Created ${fmtDate(p.created_at)} · Your role: ${p.role}`),
      h('div', { class: 'row mt wrap' }, btn(done ? 'Open' : 'Continue Setup', { kind: 'primary', icon: done ? 'arrow' : 'zap', onClick: () => openProject(p) }),
        !done && p.setup.steps[p.setup.current] ? h('span', { class: 'small muted' }, `Next: ${p.setup.steps[p.setup.current].title}`) : null)));
  };
  mount(el, pageHead({ title: 'Your Projects', subtitle: 'Each project has its own WhatsApp number, contacts, templates and billing.', tutorial: 'projects',
    actions: [btn('Create New Project', { kind: 'primary', icon: 'plus', onClick: () => createProjectDialog(openProject) })] }),
    projects.length ? h('div', { class: 'grid g3' }, projects.map(card)) : h('div', { class: 'card' }, empty({ title: 'No projects yet', text: 'Create your first project, then connect your WhatsApp number.', actions: [btn('Create New Project', { kind: 'primary', icon: 'plus', onClick: () => createProjectDialog(openProject) })] })));
}
function createProjectDialog(onCreated) {
  const name = input({ placeholder: 'e.g. Acme Store' }), industry = select([['', 'Select category'], ...INDUSTRIES.map((x) => [x, x])], '');
  openModal({ title: 'Create new project', body: h('div', {}, field('Project name', name), field('What does your company do?', industry),
    h('div', { class: 'notice info' }, icon('info'), 'No trial or plan is applied automatically. After creating the project, follow the Quick Setup steps: connect WhatsApp, then choose a plan.')),
    actions: [{ label: 'Cancel' }, { label: 'Create project', primary: true, onClick: async () => {
      if (!name.value.trim()) { toast('Enter a project name', 'err'); return false; }
      if (!industry.value) { toast('Select a category', 'err'); return false; }
      const r = await post('/api/projects', { name: name.value, industry: industry.value }, { noProject: true });
      toast('Project created', 'ok'); await onCreated(r.project);
    } }] });
}

/* ------------------------------------------------------------------ router */
const currentPath = () => (location.hash.replace(/^#\/?/, '').split('?')[0] || '').replace(/\/$/, '');
const currentQuery = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));

async function route() {
  const my = ++navToken;
  { const r = new URLSearchParams(location.hash.split('?')[1] || '').get('ref'); if (r) sessionStorage.setItem('bsa.ref', r); }
  { const gt = new URLSearchParams(location.hash.split('?')[1] || '').get('google_token'); if (gt) { store.token = gt; S.user = null; shell = null; history.replaceState(null, '', '#/projects'); } }
  const path = currentPath();
  if (cleanup) { try { cleanup(); } catch { /* noop */ } cleanup = null; }
  if (!S.brand) await loadBrand();
  if (!store.token) { if (path !== 'register') { if (path !== 'login') return navigate('/login'); } return authView(path === 'register' ? 'register' : 'login'); }
  if (!S.user) { try { S.user = (await get('/api/auth/me', { noProject: true, silent401: true })).user; } catch { store.token = null; return navigate('/login'); } }
  if (path === 'login' || path === 'register' || path === '') return navigate(CHAT_APP ? '/inbox' : '/projects');
  if (CHAT_APP) {
    if (path === 'dashboard') return navigate('/inbox');
    // pages that do not belong in the phone app open in the full dashboard
    if (!CHAT_PAGES.has(path.split('/')[0])) return location.assign(`/app${location.hash}`);
    if (!store.projectId && path !== 'projects') { const l = await get('/api/projects', { noProject: true }); if (l.projects.length === 1) store.projectId = String(l.projects[0].id); }
  }

  // a tapped notification may belong to another project: switch to it first
  { const np = new URLSearchParams(location.hash.split('?')[1] || '').get('project'); if (np && /^\d+$/.test(np) && String(S.project?.id) !== np) { store.projectId = np; S.project = null; } }

  if (ALIAS[path]) { const q = location.hash.includes('?') ? '?' + location.hash.split('?')[1] : ''; return location.replace(`#/${ALIAS[path]}${q}`); }
  const onProjects = path === 'projects', onAdmin = path.startsWith('admin/');
  if (onAdmin && !S.user.is_admin) { toast('Admin access required', 'err'); return navigate('/projects'); }
  if (!onProjects && !onAdmin && !S.project) {
    const id = store.projectId;
    try { if (!id) throw new Error('none'); await loadProject(id); const l = await get('/api/projects', { noProject: true }); S.projects = l.projects; await refreshStatus(); }
    catch { store.projectId = null; S.project = null; return navigate('/projects'); }
  }
  if (S.project && !S.projects.length) S.projects = (await get('/api/projects', { noProject: true })).projects;
  if (my !== navToken) return;
  if (!shell || !document.body.contains(shell.content)) buildShell();
  renderSidebar(); renderTopbar(); renderFooter();
  shell.app.dataset.layout = onProjects ? 'bare' : '';
  shell.content.classList.toggle('wide', WIDE.has(path));
  mount(shell.content, loading());
  shell.sidebar.classList.remove('open');
  window.scrollTo(0, 0);

  const ctx = { el: shell.content, query: currentQuery(), params: {}, onCleanup: (fn) => { cleanup = fn; } };
  try {
    if (onProjects) return await projectsView(shell.content);
    if (CHAT_APP) {
      const base0 = path.split('/')[0];
      if (base0 === 'more') return morePage(shell.content, { logout, themePicker });
      if (NEEDS_WHATSAPP.has(base0) && S.status && !S.status.test_mode && S.status.api === 'not_configured') return setupScreen(shell.content, base0);
    }
    if (onAdmin) { ctx.params.tab = path.split('/')[1]; const mod = await import('./pages/admin.js'); if (my !== navToken) return; return await mod.default(ctx); }
    const [base, sub] = path.split('/');
    const noPage = () => mount(shell.content, h('div', { class: 'card' }, empty({ title: 'Page not found', text: `There is no page at "/${path}".`, actions: [btn('Go to dashboard', { kind: 'primary', onClick: () => navigate('/dashboard') })] })));
    const noAccess = (why) => mount(shell.content, h('div', { class: 'card' }, empty({ title: 'No access', text: `Your role does not include this section (${why}). Ask the project owner for access.` })));
    if (HUBS[base]) {
      const tabs = HUBS[base].filter((t) => allowed(t[3]));
      if (!tabs.length) return noAccess(HUBS[base].map((t) => t[3]).filter(Boolean).join(' / '));
      const tab = tabs.find((t) => t[0] === sub);
      if (!tab) { const q = location.hash.includes('?') ? '?' + location.hash.split('?')[1] : ''; return location.replace(`#/${base}/${tabs[0][0]}${q}`); }
      const subEl = h('div', { class: 'hub-body' });
      if (HUB_SIDE.has(base)) {
        mount(shell.content, h('div', { class: 'side-layout' }, h('nav', { class: 'side-menu', 'aria-label': 'Settings sections' }, h('div', { class: 'side-menu-title' }, 'Settings'),
          tabs.map((t) => h('a', { href: `#/${base}/${t[0]}`, class: t[0] === tab[0] ? 'active' : '', 'aria-current': t[0] === tab[0] ? 'page' : undefined }, icon(t[4] || 'settings', 'sm'), t[1]))), subEl));
      } else {
        mount(shell.content, tabs.length > 1 ? h('div', { class: 'tabs hub-tabs', role: 'tablist' }, tabs.map((t) => h('a', { class: `tab ${t[0] === tab[0] ? 'active' : ''}`, role: 'tab', 'aria-selected': String(t[0] === tab[0]), href: `#/${base}/${t[0]}` }, t[1]))) : null, subEl);
      }
      const mod = await tab[2]();
      if (my !== navToken) return;
      return await mod.default({ ...ctx, el: subEl, params: { tab: tab[0], hub: base } });
    }
    if (sub) return noPage();
    const single = SINGLE[base];
    if (!single) return noPage();
    if (!allowed(single[1])) return noAccess(single[1]);
    const mod = await single[0]();
    if (my !== navToken) return;
    await mod.default({ ...ctx, params: { tab: base } });
  } catch (e) {
    if (my !== navToken) return;
    console.error(e);
    mount(shell.content, errorBox(e, () => route()));
  }
}

// Any data table that is not already inside a scroll wrapper gets one, so wide tables scroll instead of breaking the page on small screens
const wrapTables = () => document.querySelectorAll('table.t').forEach((t) => { if (!t.parentElement.classList.contains('table-wrap')) { const w = h('div', { class: 'table-wrap' }); t.replaceWith(w); w.append(t); } });
new MutationObserver(wrapTables).observe(document.body, { childList: true, subtree: true });
window.addEventListener('hashchange', route);
loadBrand().catch(() => { S.brand = { name: 'Code of X', accent_color: '#0b5d52', footer_links: [] }; }).then(route);
setInterval(() => { if (S.project && store.token && !document.hidden) refreshStatus(); }, 30000);
export function refreshChrome() { if (shell) { renderSidebar(); renderTopbar(); renderFooter(); } }
export { logout, switchProject };
