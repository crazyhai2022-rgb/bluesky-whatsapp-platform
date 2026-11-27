import { get, post, store, setUnauthorizedHandler } from './api.js';
import { S, can, navigate, hooks } from './state.js';
import { h, mount, icon, btn, field, input, toast, openModal, loading, errorBox, avatar, empty, fmtDate, textarea } from './ui.js';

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
  ['chatbot', 'AI Chatbot & Flows', 'sparkles', null, 'AI Chatbot'],
  '---',
  ['referral', 'Invite & Earn (Referrals)', 'gift', null, 'Invite & Earn'],
  ['team', 'Role (Team Management)', 'shield', 'team.manage', 'Role'],
  ['projects', 'All Projects', 'folder', null, 'All Projects'],
];
const ADMIN_NAV = [['admin/general', 'General & Branding', 'palette', null, 'Branding'], ['admin/users', 'Users', 'users', null, 'Users'], ['admin/plans', 'Plans & Pricing', 'rupee', null, 'Plans'], ['admin/payments', 'Payment Gateways & Billing', 'card', null, 'Payments'], ['admin/tutorials', 'Tutorial Videos', 'video', null, 'Tutorials'], '---', ['projects', 'All Projects', 'folder', null, 'All Projects']];

// Pages that hold several features as tabs: [tab key, label, loader, permission]
const HUBS = {
  campaigns: [['list', 'Campaigns', () => import('./pages/campaigns.js')], ['logs', 'Message Logs', () => import('./pages/logs.js'), 'logs.view']],
  chatbot: [['rules', 'Chatbot Rules', () => import('./pages/chatbot.js')], ['flows', 'Automation Flows', () => import('./pages/flows.js')], ['ai', 'AI Bot Settings', () => import('./pages/settings-ai.js'), 'settings.manage']],
  integrations: [['overview', 'Overview & API', () => import('./pages/integrations.js'), 'integrations.manage'], ['shopify', 'Shopify', () => import('./pages/store.js'), 'integrations.manage'], ['woocommerce', 'WooCommerce', () => import('./pages/store.js'), 'integrations.manage'], ['orders', 'WhatsApp Orders', () => import('./pages/orders.js'), 'orders.view']],
  settings: [['general', 'General', () => import('./pages/settings-general.js'), null, 'settings'], ['whatsapp', 'WhatsApp Configuration', () => import('./pages/settings-whatsapp.js'), 'settings.manage', 'chat'], ['automation', 'Welcome, Away & Quick Replies', () => import('./pages/automation.js'), null, 'zap'], ['tags', 'Tags', () => import('./pages/tags.js'), 'contacts.view', 'tag'], ['qr', 'QR Code', () => import('./pages/qr.js'), null, 'qr'], ['api', 'API Key & Webhooks', () => import('./pages/settings-api.js'), 'integrations.manage', 'key']],
};
const HUB_SIDE = new Set(['settings']); // these hubs show their sections as a left menu instead of top tabs
const SINGLE = {
  referral: [() => import('./pages/referral.js')],
  dashboard: [() => import('./pages/dashboard.js'), 'dashboard.view'], inbox: [() => import('./pages/inbox.js'), 'inbox.view'], templates: [() => import('./pages/templates.js')],
  contacts: [() => import('./pages/contacts.js'), 'contacts.view'], team: [() => import('./pages/team.js'), 'team.manage'], subscription: [() => import('./pages/subscription.js'), 'billing.manage'],
};
// Old direct links keep working and land on the right tab
const ALIAS = { automation: 'settings/automation', qr: 'settings/qr', 'settings/ai': 'chatbot/ai', flows: 'chatbot/flows', logs: 'campaigns/logs', orders: 'integrations/orders', shopify: 'integrations/shopify', woocommerce: 'integrations/woocommerce' };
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
const brandMark = () => (S.brand.logo_url ? [h('img', { src: S.brand.logo_url, alt: '' }), h('span', { class: 'bname' }, S.brand.name)] : [h('span', { class: 'mark' }, S.brand.name[0].toUpperCase()), h('span', { class: 'bname' }, S.brand.name)]);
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
  store.token = null; S.user = null; S.project = null; S.perms = []; shell = null;
  if (!silent) toast('Signed out');
  navigate('/login');
}
setUnauthorizedHandler(() => { if (S.user) { toast('Your session ended. Please sign in again.', 'err'); logout(true); } });

function authView(mode) {
  document.body.className = '';
  const root = document.getElementById('root');
  const isLogin = mode === 'login';
  const err = h('div', { class: 'notice bad hidden', role: 'alert' });
  const f = { name: input({ placeholder: 'Your name', autocomplete: 'name' }), email: input({ type: 'email', placeholder: 'you@company.com', autocomplete: 'email' }), password: input({ type: 'password', placeholder: isLogin ? 'Password' : 'At least 8 characters', autocomplete: isLogin ? 'current-password' : 'new-password' }) };
  const submit = btn(isLogin ? 'Sign in' : 'Create account', { kind: 'primary', type: 'submit', onClick: async () => {
    err.classList.add('hidden');
    try {
      const ref = isLogin ? undefined : (new URLSearchParams(location.hash.split('?')[1] || '').get('ref') || sessionStorage.getItem('bsa.ref') || undefined);
      const r = await post(isLogin ? '/api/auth/login' : '/api/auth/register', { name: f.name.value, email: f.email.value, password: f.password.value, ref }, { noProject: true, silent401: true });
      store.token = r.token; S.user = r.user; shell = null; navigate('/projects');
    } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); throw new Error(e.message); }
  } });
  const form = h('form', { onSubmit: (e) => { e.preventDefault(); submit.click(); } },
    err, !isLogin && field('Name', f.name), field('Email', f.email), field('Password', f.password), h('div', { style: { marginTop: '16px' } }, submit));
  submit.style.width = '100%';
  mount(root, h('div', { class: 'auth' }, h('div', { class: 'box' },
    h('div', { class: 'brand-top' }, brandMark()),
    h('div', { class: 'card' }, h('div', { class: 'card-b' }, h('h2', { style: { marginBottom: '14px' } }, isLogin ? 'Sign in to your account' : 'Create your account'), form)),
    h('p', { class: 'center muted small mt' }, isLogin ? 'New here? ' : 'Already have an account? ', h('a', { href: isLogin ? '#/register' : '#/login' }, isLogin ? 'Create an account' : 'Sign in')),
    themePicker('solo'),
    S.brand.support_email && h('p', { class: 'center muted small' }, 'Need help? ', h('a', { href: `mailto:${S.brand.support_email}` }, S.brand.support_email)))));
  f.email.focus();
}

/* ------------------------------------------------------------------ shell */
function buildShell() {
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
  const bare = currentPath() === 'projects';
  const st = S.status;
  const apiKind = st?.api === 'connected' ? 'ok' : st?.api === 'error' ? 'bad' : 'warn';
  const apiLabel = { connected: 'Connected', error: 'Error', saved: 'Not verified', not_configured: 'Not connected' }[st?.api] || 'Unknown';
  const menu = h('div', { class: 'dropdown-menu hidden', role: 'menu' });
  const dd = h('div', { class: 'dropdown' }, h('button', { class: 'row', style: { border: 0, background: 'none', cursor: 'pointer' }, 'aria-label': 'Account menu', onClick: (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); } }, avatar(S.user, 'sm')), menu);
  mount(menu, h('div', { class: 'head' }, h('b', {}, S.user.name), h('div', { class: 'muted small' }, S.user.email)), h('hr'),
    h('div', { class: 'menu-title' }, 'Appearance'), themePicker(), h('hr'),
    h('a', { href: '#/settings/general' }, icon('user', 'sm'), 'My profile'), h('a', { href: '#/projects' }, icon('folder', 'sm'), 'Switch project'),
    S.user.is_admin ? h('a', { href: '#/admin/general' }, icon('shield', 'sm'), 'Admin panel') : null, h('hr'),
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
    bare ? h('a', { class: 'topbar-brand', href: '#/projects' }, brandMark()) : h('button', { class: 'btn icon ghost menu-btn', 'aria-label': 'Toggle menu', title: 'Expand / collapse menu', onClick: () => { if (window.innerWidth <= 800) shell.sidebar.classList.toggle('open'); else { localStorage.setItem('bsa.nav', navMode() === 'full' ? 'rail' : 'full'); applyNavMode(); } } }, icon('menu')), pdd,
    S.project && !bare ? h('div', { class: 'chips' }, statusChip('API Status', apiLabel, apiKind, 'info'), statusChip('Conversations', String(st?.unread ?? 0), st?.unread ? 'warn' : '', 'message'), statusChip('Quality', st?.quality || 'N/A', st?.quality === 'GREEN' ? 'ok' : '', 'zap'),
      h('button', { class: 'btn icon ghost', 'aria-label': 'Refresh status', title: 'Refresh status', onClick: refreshStatus }, icon('refresh', 'sm'))) : null,
    h('div', { class: 'right row gap-12' },
      h('span', { class: 'help-phone' }, 'Help: ', phone ? h('b', {}, phone) : h('a', { href: `mailto:${S.brand.support_email}` }, S.brand.support_email)),
      h('a', { class: 'btn icon ghost', href: '#/inbox', 'aria-label': 'Notifications', title: st?.unread ? `${st.unread} unread conversation(s)` : 'No unread conversations' }, icon('bell')), dd));
  shell.banner.classList.toggle('hidden', !st?.test_mode);
}
function renderFooter() {
  const b = S.brand;
  mount(shell.foot, h('span', {}, `© ${new Date().getFullYear()} ${b.name}`), (b.footer_links || []).map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.label)),
    !b.white_label ? h('span', { class: 'right' }, 'Powered by BlueSky Agency') : null);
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
  const name = input({ placeholder: 'e.g. Acme Store' }), desc = textarea({ placeholder: 'Optional notes', style: { minHeight: '60px' } }), cc = input({ value: '91', style: { maxWidth: '100px' } });
  openModal({ title: 'Create new project', body: h('div', {}, field('Project name', name), field('Description', desc), field('Default country code', cc, { hint: 'Used when contacts are added without a country code (91 = India).' }),
    h('div', { class: 'notice info' }, icon('info'), 'No trial or plan is applied automatically. After creating the project, follow the Quick Start steps: connect WhatsApp, add templates and contacts, then choose a plan.')),
    actions: [{ label: 'Cancel' }, { label: 'Create project', primary: true, onClick: async () => {
      if (!name.value.trim()) { toast('Enter a project name', 'err'); return false; }
      const r = await post('/api/projects', { name: name.value, description: desc.value, default_country_code: cc.value }, { noProject: true });
      toast('Project created', 'ok'); await onCreated(r.project);
    } }] });
}

/* ------------------------------------------------------------------ router */
const currentPath = () => (location.hash.replace(/^#\/?/, '').split('?')[0] || '').replace(/\/$/, '');
const currentQuery = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));

async function route() {
  const my = ++navToken;
  { const r = new URLSearchParams(location.hash.split('?')[1] || '').get('ref'); if (r) sessionStorage.setItem('bsa.ref', r); }
  const path = currentPath();
  if (cleanup) { try { cleanup(); } catch { /* noop */ } cleanup = null; }
  if (!S.brand) await loadBrand();
  if (!store.token) { if (path !== 'register') { if (path !== 'login') return navigate('/login'); } return authView(path === 'register' ? 'register' : 'login'); }
  if (!S.user) { try { S.user = (await get('/api/auth/me', { noProject: true, silent401: true })).user; } catch { store.token = null; return navigate('/login'); } }
  if (path === 'login' || path === 'register' || path === '') return navigate('/projects');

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
loadBrand().catch(() => { S.brand = { name: 'BlueSky Agency', accent_color: '#0b5d52', footer_links: [] }; }).then(route);
setInterval(() => { if (S.project && store.token && !document.hidden) refreshStatus(); }, 30000);
export function refreshChrome() { if (shell) { renderSidebar(); renderTopbar(); renderFooter(); } }
export { logout, switchProject };
