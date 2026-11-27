import { get, post } from '../api.js';
import { h, mount, icon, btn, pageHead, loading, notice, copyField, openModal, fmtDate } from '../ui.js';

export default async function render({ el }) {
  mount(el, loading());
  const [{ api_key }, { whatsapp: w }] = await Promise.all([get('/api/integrations'), get('/api/settings/whatsapp')]);
  mount(el, pageHead({ title: 'API Key & Webhooks', subtitle: 'Send messages from your own website or CRM, and see the webhook address Meta calls.', tutorial: 'settings-api' }),
    h('div', { class: 'card mb' }, h('div', { class: 'card-h' }, h('h2', {}, 'API key'), btn(api_key ? 'Regenerate key' : 'Create key', { size: 'sm', kind: 'primary', icon: 'key', onClick: async () => {
      const r = await post('/api/integrations/api-key');
      openModal({ title: 'Your API key', body: h('div', {}, notice('warn', r.note), h('div', { class: 'mt' }, copyField(r.api_key))), actions: [{ label: 'Done', primary: true }], onClose: () => render({ el }) });
    } })), h('div', { class: 'card-b' }, api_key ? h('p', {}, 'Active key: ', h('span', { class: 'mono' }, api_key.prefix), ` (created ${fmtDate(api_key.created_at)}). Regenerating invalidates the old key.`) : h('p', { class: 'muted' }, 'No key yet. Create one to send messages from your own website or CRM.'),
      h('div', { class: 'lbl' }, 'Send a text message (the customer must have written to you in the last 24 hours)'),
      h('pre', { class: 'mono', style: { background: 'var(--bg-soft)', padding: '12px', borderRadius: '8px', overflow: 'auto', margin: '6px 0 0' } }, `curl -X POST ${location.origin}/api/v1/messages \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"to":"919876543210","text":"Hello from our website"}'`))),
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'WhatsApp webhook'), h('a', { class: 'btn sm', href: '#/settings/whatsapp' }, 'Open WhatsApp Configuration')), h('div', { class: 'card-b' },
      h('div', { class: 'lbl' }, 'Callback URL (paste in Meta → WhatsApp → Configuration)'), copyField(w.callback_url), h('div', { class: 'lbl mt' }, 'Verify token'), copyField(w.verify_token),
      h('p', { class: 'muted small mt' }, w.webhook_verified_at ? 'Meta has verified this webhook.' : 'Not verified by Meta yet.'))));
  void icon;
}
