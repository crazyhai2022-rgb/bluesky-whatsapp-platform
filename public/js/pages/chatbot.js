import { get, post, put, del } from '../api.js';
import { can, navigate } from '../state.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, badge, notice, toggle, mediaField, num, cap } from '../ui.js';

const MATCH = [['contains', 'Message contains keyword'], ['exact', 'Message is exactly the keyword'], ['starts_with', 'Message starts with keyword']];

export default async function render({ el }) {
  const box = h('div');
  mount(el, pageHead({ title: 'Chatbot', subtitle: 'Automatic replies to keywords. Order of handling: Automation Flows → Chatbot rules → welcome / away message → AI bot.', tutorial: 'chatbot',
    actions: can('flows.manage') ? [btn('Add Rule', { kind: 'primary', icon: 'plus', onClick: () => editor(null, load) })] : [] }), box);
  async function load() {
    mount(box, loading());
    const { rules, stats } = await get('/api/chatbot/rules');
    const tester = input({ placeholder: 'Type a customer message to test, e.g. hello', 'aria-label': 'Test message' }), out = h('div', { class: 'mt small' });
    mount(box, h('div', { class: 'grid g3 mb' }, h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Automatic replies sent'), h('div', { class: 'n' }, num(stats.replies))), h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Rule matches'), h('div', { class: 'n' }, num(stats.rule_hits))), h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Active rules'), h('div', { class: 'n' }, rules.filter((r) => r.active).length))),
      h('div', { class: 'card mb' }, h('div', { class: 'card-b' }, h('b', {}, 'Test the chatbot'), h('div', { class: 'input-group mt' }, tester, btn('Test', { onClick: async () => { const r = await post('/api/chatbot/test', { text: tester.value }); mount(out, r.matched === 'rule' ? notice('ok', h('b', {}, 'Rule matched '), `(${r.name}). Reply: “${r.reply}”`) : r.matched === 'flow' ? notice('info', `Flow "${r.name}" would run.`) : notice('warn', 'No flow or rule matches. The welcome message, away message or AI bot would handle it.')); } })), out)),
      h('div', { class: 'card' }, rules.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Keywords', 'Match', 'Reply', 'Hits', 'Active', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, rules.map((r) => h('tr', {}, h('td', {}, h('div', { class: 'row gap-4 wrap' }, r.keywords.split(',').map((k) => h('span', { class: 'tag' }, k.trim())))), h('td', { class: 'small' }, cap(r.match_type)), h('td', { style: { maxWidth: '360px' } }, r.media_url ? icon('image', 'sm') : null, ' ', r.reply.slice(0, 90), r.reply.length > 90 ? '…' : ''), h('td', {}, r.hits),
          h('td', {}, toggle(r.active, async (v) => { await put(`/api/chatbot/rules/${r.id}`, { ...r, active: v }); load(); })), h('td', {}, can('flows.manage') ? h('div', { class: 'row' }, btn('', { icon: 'edit', kind: 'icon ghost', aria: 'Edit rule', onClick: () => editor(r, load) }), btn('', { icon: 'trash', kind: 'icon ghost', aria: 'Delete rule', onClick: async () => { if (await confirmDialog({ title: 'Delete rule', message: 'Delete this chatbot rule?', confirmLabel: 'Delete', danger: true })) { await del(`/api/chatbot/rules/${r.id}`); load(); } } })) : null)))))) :
        empty({ title: 'No chatbot rules yet', text: 'Add a rule like: keywords “hours, timing” → reply with your opening hours.', actions: can('flows.manage') ? [btn('Add Rule', { kind: 'primary', onClick: () => editor(null, load) })] : [] })),
      h('p', { class: 'muted small mt' }, 'Want smarter replies? Turn on the ', h('a', { href: '#/settings/ai' }, 'AI bot'), ' to answer anything the rules do not cover.'));
  }
  await load();
}

function editor(r, done) {
  const m = { keywords: r?.keywords || '', match_type: r?.match_type || 'contains', reply: r?.reply || '', media_url: r?.media_url || '', priority: r?.priority || 0, active: r ? r.active : true };
  const kw = input({ value: m.keywords, placeholder: 'hi, hello, hey', onInput: () => (m.keywords = kw.value) }), mt = select(MATCH, m.match_type, { onChange: () => (m.match_type = mt.value) }), reply = textarea({ value: m.reply, rows: 4, placeholder: 'Hi {{first_name}}! How can we help?', onInput: () => (m.reply = reply.value) });
  openModal({ title: r ? 'Edit rule' : 'Add chatbot rule', size: 'lg', body: h('div', {}, field('Keywords', kw, { hint: 'Comma separated. Matching ignores upper/lower case.' }), field('Match type', mt), field('Reply', reply, { hint: 'Placeholders: {{name}} {{first_name}} {{phone}} {{city}}' }),
    mediaField({ label: 'Image (optional)', value: m.media_url, onChange: (v) => (m.media_url = v), hint: 'If set, the reply is sent as an image with the text as its caption.' }), field('Priority', input({ type: 'number', value: m.priority, style: { width: '100px' }, onInput: (e) => (m.priority = +e.target.value) }), { hint: 'Higher numbers are checked first.' }), toggle(m.active, (v) => (m.active = v), 'Rule is active')),
    actions: [{ label: 'Cancel' }, { label: r ? 'Save' : 'Add rule', primary: true, onClick: async () => { if (r) await put(`/api/chatbot/rules/${r.id}`, m); else await post('/api/chatbot/rules', m); toast('Rule saved', 'ok'); done(); } }] });
  void navigate; void badge;
}
