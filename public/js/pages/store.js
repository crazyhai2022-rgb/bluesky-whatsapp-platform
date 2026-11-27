import { get, post, put } from '../api.js';
import { h, mount, icon, btn, input, select, field, pageHead, toast, openModal, confirmDialog, loading, statusBadge, notice, copyField, check, fmtDateTime, cap } from '../ui.js';

const CFG = {
  shopify: { title: 'Shopify Integration', tutorial: 'shopify', label: 'Shopify', fields: [['store_domain', 'Store domain', 'mystore.myshopify.com', false], ['access_token', 'Admin API access token', 'shpat_…', true], ['webhook_secret', 'Webhook signing secret (API secret key)', '', true]],
    steps: ['In Shopify admin go to Settings → Apps and sales channels → Develop apps → Create an app.', 'Under Configuration → Admin API scopes enable read_orders (and read_customers).', 'Install the app and copy the Admin API access token. Paste it below.', 'Under Settings → Notifications → Webhooks add events “Order creation” and “Order update” in JSON format pointing to the webhook URL shown below, then copy the webhook signing secret into the field.'] },
  woocommerce: { title: 'WooCommerce', tutorial: 'woocommerce', label: 'WooCommerce', fields: [['store_url', 'Store URL', 'https://shop.example.com', false], ['consumer_key', 'Consumer key', 'ck_…', true], ['consumer_secret', 'Consumer secret', 'cs_…', true], ['webhook_secret', 'Webhook secret', '', true]],
    steps: ['In WordPress go to WooCommerce → Settings → Advanced → REST API → Add key (permission: Read).', 'Paste the consumer key and secret below. Your store must use HTTPS.', 'Go to WooCommerce → Settings → Advanced → Webhooks → Add webhook: topic “Order created” (and “Order updated”), delivery URL = the webhook URL below, and set a secret. Paste the same secret below.'] },
};

export default async function render({ el, params }) {
  const type = params.tab === 'woocommerce' ? 'woocommerce' : 'shopify', C = CFG[type];
  mount(el, loading());
  const [{ config }, { templates }] = await Promise.all([get(`/api/integrations/${type}`), get('/api/templates?status=APPROVED')]);
  const vals = Object.fromEntries(C.fields.map(([k]) => [k, config[k] || '']));
  const notifyOn = new Set(config.notify_on);
  const tpl = select([['', 'Do not send order updates'], ...templates.map((t) => [t.id, t.name])], config.notify_template_id || '');
  const body = (c) => h('div', {},
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Connection'), statusBadge(c.status === 'connected' ? 'connected' : c.status === 'saved' ? 'saved' : 'disconnected')),
        h('div', { class: 'card-b' }, C.fields.map(([k, label, ph, secret]) => field(label, input({ type: secret ? 'password' : 'text', value: vals[k], placeholder: ph, autocomplete: 'off', onInput: (e) => (vals[k] = e.target.value) }), secret ? { hint: 'Stored encrypted. Shown masked after saving.' } : {})),
          c.shop_name ? h('p', { class: 'small' }, icon('check', 'sm'), ' Connected to ', h('b', {}, c.shop_name), c.last_sync_at ? `. Last synced ${fmtDateTime(c.last_sync_at)}` : '') : null,
          h('div', { class: 'row wrap' }, btn('Save', { kind: 'primary', onClick: async () => { await put(`/api/integrations/${type}`, { ...vals, notify_template_id: tpl.value ? +tpl.value : null, notify_on: [...notifyOn] }); toast('Saved', 'ok'); render({ el, params }); } }),
            btn('Test connection', { icon: 'zap', onClick: async () => { await put(`/api/integrations/${type}`, { ...vals, notify_template_id: tpl.value ? +tpl.value : null, notify_on: [...notifyOn] }); const r = await post(`/api/integrations/${type}/test`); toast(`Connected to ${r.name}`, 'ok'); render({ el, params }); } }),
            btn('Sync orders now', { icon: 'refresh', disabled: c.status !== 'connected', onClick: async () => { const r = await post(`/api/integrations/${type}/sync-orders`); toast(`${r.added} new, ${r.updated} updated`, 'ok'); render({ el, params }); } }),
            c.status !== 'disconnected' ? btn('Disconnect', { kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Disconnect', message: `Remove the ${C.label} connection and its saved credentials? Imported orders are kept.`, confirmLabel: 'Disconnect', danger: true })) { await post(`/api/integrations/${type}/disconnect`); render({ el, params }); } } }) : null))),
      h('div', { class: 'col gap-16' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'How to connect')), h('div', { class: 'card-b' }, h('ol', { style: { paddingLeft: '18px', margin: 0 } }, C.steps.map((s) => h('li', { style: { marginBottom: '6px' } }, s))), h('div', { class: 'lbl mt' }, 'Webhook URL'), copyField(c.webhook_url), h('p', { class: 'small muted mt' }, 'This must be reachable from the internet (set PUBLIC_URL to your domain in production).'))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Order updates on WhatsApp')), h('div', { class: 'card-b' }, h('p', { class: 'muted' }, 'Choose an approved template. Variables are filled as {{1}} customer name, {{2}} order number, {{3}} order status.'), field('Template', tpl),
          h('div', { class: 'lbl' }, 'Send when status becomes'), h('div', { class: 'row wrap' }, ['confirmed', 'shipped', 'delivered', 'cancelled'].map((s) => check(cap(s), notifyOn.has(s), (v) => (v ? notifyOn.add(s) : notifyOn.delete(s))))))))));
  mount(el, pageHead({ title: C.title, subtitle: `Import ${C.label} orders and keep customers updated over WhatsApp.`, tutorial: C.tutorial }), body(config));
}
