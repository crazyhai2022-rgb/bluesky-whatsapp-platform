import { get, post, put } from '../api.js';
import { can } from '../state.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, loading, notice, toggle, badge } from '../ui.js';

export default async function render({ el }) {
  mount(el, loading());
  const { config: c, providers } = await get('/api/settings/ai');
  const ro = !can('settings.manage');
  const m = { ...c };
  const prov = select(providers.map((p) => [p.key, p.label]), m.provider, { disabled: ro, onChange: () => { m.provider = prov.value; const p = providers.find((x) => x.key === prov.value); model.value = m.model = p.models[0]; base.parentElement.classList.toggle('hidden', prov.value === 'anthropic'); } });
  const model = input({ value: m.model, disabled: ro, list: 'models', onInput: () => (m.model = model.value) });
  const base = input({ value: m.base_url || '', placeholder: 'https://api.openai.com/v1', disabled: ro, onInput: () => (m.base_url = base.value) });
  const key = input({ type: 'password', value: m.api_key, autocomplete: 'off', disabled: ro, onInput: () => (m.api_key = key.value) });
  const sys = textarea({ value: m.system_prompt, rows: 5, disabled: ro, onInput: () => (m.system_prompt = sys.value) });
  const out = h('div', { class: 'mt' });
  const tmsg = input({ placeholder: 'e.g. What are your opening hours?', 'aria-label': 'Test message' });
  const baseField = field('API base URL (optional)', base, { hint: 'For OpenAI-compatible providers.' }); baseField.classList.toggle('hidden', m.provider === 'anthropic');
  mount(el, pageHead({ title: 'AI Bot Settings', subtitle: 'When no flow or chatbot rule matches, the AI answers the customer. Customers can type a hand-off word to reach a human.', tutorial: 'settings-ai', actions: !ro ? [btn('Save settings', { kind: 'primary', icon: 'check', onClick: async () => { const r = await put('/api/settings/ai', m); toast('AI settings saved', 'ok'); render({ el }); void r; } })] : [] }),
    h('div', { class: 'split' }, h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Configuration'), toggle(m.enabled, (v) => (m.enabled = v), m.enabled ? 'AI replies on' : 'AI replies off')), h('div', { class: 'card-b' },
      h('div', { class: 'grid g2' }, field('Provider', prov), field('Model', model, { hint: 'Type any model id your account can use.' })), h('datalist', { id: 'models' }, providers.flatMap((p) => p.models).map((x) => h('option', { value: x }))), baseField,
      field('API key', key, { hint: 'Stored encrypted. Replies cost tokens on your own provider account. A key starting with MOCK runs a free built-in test responder.' }),
      field('Business name', input({ value: m.business_name || '', disabled: ro, onInput: (e) => (m.business_name = e.target.value) }), { hint: 'Replaces {{business}} in the instructions.' }),
      field('Instructions for the AI', sys, { hint: 'Describe your business, products, tone and what it must not do. It only knows what you tell it here.' }),
      h('div', { class: 'grid g2' }, field('Hand-off word', input({ value: m.handoff_keyword || '', disabled: ro, onInput: (e) => (m.handoff_keyword = e.target.value) }), { hint: 'If the customer writes this word the bot pauses for that chat and a human takes over.' }), field('Max reply length (tokens)', input({ type: 'number', min: 50, max: 1000, value: m.max_tokens, disabled: ro, onInput: (e) => (m.max_tokens = +e.target.value) }))))),
      h('div', { class: 'col gap-16' }, h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Try it')), h('div', { class: 'card-b' }, h('p', { class: 'muted' }, 'Sends one test message with the saved settings. Nothing goes to WhatsApp.'), h('div', { class: 'input-group' }, tmsg, btn('Ask', { disabled: ro, onClick: async () => { const r = await post('/api/settings/ai/test', { message: tmsg.value }); mount(out, notice('info', r.reply || '(empty reply)')); } })), out)),
        notice('warn', h('b', {}, 'Heads up: '), 'AI answers are generated automatically and can be wrong. Keep the instructions specific, avoid giving it authority over prices or refunds, and review conversations in the Inbox (bot messages are labelled).'))));
  void icon; void badge;
}
