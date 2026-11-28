import { get, post } from '../api.js';
import { navigate } from '../state.js';
import { h, mount, icon, btn, pageHead, loading, statusBadge, notice, copyField, openModal, toast, fmtDate } from '../ui.js';

const ICON = { whatsapp: 'chat', shopify: 'bag', woocommerce: 'cart' };

export default async function render({ el }) {
  mount(el, loading());
  const { integrations } = await get('/api/integrations');
  mount(el, pageHead({ title: 'Integrations', subtitle: 'Connect your channels and stores.', tutorial: 'integrations' }),
    h('div', { class: 'grid g3 mb' }, integrations.map((i) => h('div', { class: 'card' }, h('div', { class: 'card-b col' }, h('div', { class: 'row' }, h('span', { class: 'avatar brand-av' }, ['whatsapp', 'shopify', 'woocommerce', 'google_sheets'].includes(i.type) ? h('img', { src: `/brand/int/${i.type === 'google_sheets' ? 'googlesheets' : i.type}.svg`, alt: i.name }) : icon(ICON[i.type] || 'plug')), h('b', { class: 'grow' }, i.name), statusBadge(i.status)), h('div', { class: 'muted' }, i.description),
      btn(['connected'].includes(i.status) ? 'Manage' : 'Connect', { kind: i.status === 'connected' ? '' : 'primary', onClick: () => navigate(i.route) }))))));
}
