// The stand-alone chat app at /chat: the same inbox, campaigns and contacts in a phone-app shell
// (green header, bottom tabs, installable). It can be added to the home screen or wrapped into an APK.
import { S, can, hooks } from './state.js';
import { h, mount, icon, btn, toast } from './ui.js';

export const CHAT_APP = /^\/chat(\/|$)/.test(location.pathname);
/* pages that open inside the chat app; everything else opens in the full dashboard */
export const CHAT_PAGES = new Set(['inbox', 'campaigns', 'contacts', 'templates', 'projects', 'more']);
export const NEEDS_WHATSAPP = new Set(['inbox', 'campaigns', 'contacts', 'templates']);

if (CHAT_APP) navigator.serviceWorker?.register('/sw.js').catch(() => { /* "Add to Home screen" still works from the browser menu */ });

const TABS = [['inbox', 'Chats', 'message', 'inbox.view'], ['campaigns', 'Campaigns', 'send', null], ['contacts', 'Contacts', 'users', 'contacts.view'], ['more', 'More', 'menu', null]];
const TITLES = { inbox: 'Live Chat', campaigns: 'Campaigns', contacts: 'Contacts', templates: 'Templates', more: 'More', projects: 'Your Projects' };

export function renderTabs(el, path) {
  const base = path.split('/')[0];
  el.classList.toggle('hidden', base === 'projects');
  mount(el, TABS.filter((t) => !t[3] || can(t[3])).map(([k, label, ic]) => h('a', { href: `#/${k}`, class: base === k || (k === 'more' && base === 'templates') ? 'on' : '', 'aria-current': base === k ? 'page' : undefined },
    h('span', { class: 'ca-ic' }, icon(ic), k === 'inbox' && S.status?.unread ? h('i', {}, S.status.unread) : null), h('span', {}, label))));
}

export function renderHead(el, path) {
  const base = path.split('/')[0], connected = S.status?.api === 'connected';
  mount(el, h('div', { class: 'ca-title' }, h('b', {}, TITLES[base] || S.brand?.name || ''), base !== 'projects' && S.project ? h('small', {}, h('i', { class: connected ? 'on' : '' }), S.project.name) : null),
    h('button', { type: 'button', class: 'ca-hbtn', 'aria-label': 'Refresh', onClick: async (e) => { const b = e.currentTarget; b.classList.add('busy'); try { await Promise.all([hooks.refreshStatus(), hooks.pageRefresh?.()]); } finally { b.classList.remove('busy'); } } }, icon('refresh', 'sm')));
}

/** Shown instead of chats / campaigns / contacts until a WhatsApp number is connected. */
export function setupScreen(el, base) {
  const what = { inbox: 'Live Chat needs a connected WhatsApp Business Account. You cannot receive or reply to customer chats until it is set up.', campaigns: 'Campaigns need a connected WhatsApp Business Account. You cannot create or send campaigns until it is set up.', contacts: 'Contacts need a connected WhatsApp Business Account. You cannot message contacts until it is set up.', templates: 'Templates need a connected WhatsApp Business Account.' }[base];
  mount(el, h('div', { class: 'ca-setup' }, h('div', { class: 'ca-logo' }, icon('chat')), h('h2', {}, 'Set up your WhatsApp Business Account'), h('p', {}, what),
    h('div', { class: 'ca-card' }, h('b', {}, 'What you will need'), h('span', {}, icon('check', 'sm'), 'A registered business and a working website'), h('span', {}, icon('check', 'sm'), 'A phone number that can get an OTP')),
    h('a', { class: 'ca-card link', href: '#/more' }, h('b', {}, 'Need help?'), h('span', {}, S.brand?.support_phone ? `Call or WhatsApp us: ${S.brand.support_phone}` : 'Contact our support team')),
    h('div', { class: 'ca-cta' }, can('settings.manage') ? h('a', { class: 'btn primary', href: '/app#/settings/whatsapp' }, 'Apply for WhatsApp Business API') : h('p', { class: 'muted' }, 'Ask the project owner to connect WhatsApp.'))));
}

export function morePage(el, { logout, themePicker }) {
  const row = (ic, title, sub, attrs) => h(attrs.href ? 'a' : 'button', { class: 'ca-row', type: attrs.href ? undefined : 'button', ...attrs }, h('span', { class: 'ca-rowic' }, icon(ic)), h('span', {}, h('b', {}, title), h('small', {}, sub)));
  const phone = String(S.brand?.support_phone || '').replace(/\D/g, '');
  mount(el, h('div', { class: 'ca-more' },
    row('file', 'Templates', 'Create and check Meta approval', { href: '#/templates' }),
    row('chat', 'WhatsApp settings', 'Number, API keys and webhook', { href: '/app#/settings/whatsapp' }),
    row('bot', 'Chatbot & automation', 'Auto replies and flows', { href: '/app#/chatbot' }),
    row('grid', 'Full dashboard', 'Everything else, on the web app', { href: '/app#/dashboard' }),
    row('folder', 'Switch project', S.project?.name || '', { href: '#/projects' }),
    row('download', 'Mobile app', 'Download or add to home screen', { href: '/app#/settings/mobile' }),
    row('link', 'Copy app link', `${location.origin}/chat`, { onClick: async () => { try { await navigator.clipboard.writeText(`${location.origin}/chat`); toast('Link copied', 'ok'); } catch { toast(`${location.origin}/chat`); } } }),
    phone ? row('phone', 'Help & support', S.brand.support_phone, { href: `https://wa.me/${phone}`, target: '_blank', rel: 'noopener' }) : null,
    h('div', { class: 'ca-theme' }, h('b', {}, 'Appearance'), themePicker()),
    btn('Sign out', { icon: 'logout', kind: 'danger', onClick: () => logout() })));
}
