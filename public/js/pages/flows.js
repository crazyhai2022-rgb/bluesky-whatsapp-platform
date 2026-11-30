import { get, post, put, del } from '../api.js';
import { can, S } from '../state.js';
import { openBuilder } from '../flowbuilder.js';
import { flowPhone, mi } from '../flowphone.js';
import { h, mount, btn, input, field, pageHead, toast, confirmDialog, openModal, empty, loading, toggle, num } from '../ui.js';

const TRIGGER = { keyword: 'Keyword', any_message: 'Any message', new_contact: 'New contact' };
const PER_PAGE = 12;
export const BLANK = () => ({ name: '', trigger_type: 'keyword', trigger_value: '', graph: { start: 'n1', nodes: [{ id: 'n1', type: 'text', x: 0, y: 0, text: 'Hi {{first_name}}! 👋 Welcome to *{{business_name}}*.\n\nHow can we help you today?', buttons: [{ id: 'b1', title: 'Our services' }, { id: 'b2', title: 'Talk to team' }] }], edges: [], startPos: { x: -300, y: 0 } } });

/* Full-screen live demo: a phone that runs the flow with your own business name. */
export function openDemo({ title, graph, onUse }) {
  const root = h('div', { class: 'fd', role: 'dialog', 'aria-modal': 'true' });
  const close = () => { root.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  let phone = flowPhone({ graph });
  const side = h('div', { class: 'fd-side' }, h('h2', {}, title), h('p', {}, 'This is exactly how your customers will chat with this flow on WhatsApp. Tap the buttons or type your own answers. Nothing is sent to anyone.'),
    h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, btn('Start again', { icon: 'refresh', onClick: () => phone.restart() }), onUse ? btn('Use this template', { kind: 'primary', onClick: () => { close(); onUse(); } }) : null));
  mount(root, h('button', { type: 'button', class: 'fd-x', 'aria-label': 'Close', onClick: close }, mi('close')), h('div', { class: 'fd-in' }, side, phone));
  document.body.append(root); document.addEventListener('keydown', esc);
}

export default async function render({ el }) {
  const box = h('div'), st = { tab: null, cat: 'All', q: '', page: 0, more: false };
  const manage = can('flows.manage');
  mount(el, pageHead({ title: 'Automation Flows', subtitle: 'Build a conversation visually, or start from one of 70+ ready-made flows. Flows run before chatbot rules and the AI bot.', tutorial: 'flows',
    actions: manage ? [btn('Create Flow', { kind: 'primary', icon: 'plus', onClick: () => edit(null) })] : [] }), box);
  let ctx = null;

  async function context() {
    if (ctx) return ctx;
    const [{ templates }, ag, { flows }] = await Promise.all([get('/api/templates?status=APPROVED').catch(() => ({ templates: [] })), get('/api/team/agents').catch(() => ({ agents: [] })), get('/api/flows')]);
    return (ctx = { templates, agents: ag.agents, flows });
  }
  async function edit(f, fromTemplate) {
    const c = await context();
    const base = f || BLANK();
    openBuilder({ flow: { ...base, id: f?.id }, templates: c.templates, agents: c.agents, flows: c.flows,
      onSave: async (body) => {
        if (f?.id) await put(`/api/flows/${f.id}`, { ...body, active: f.active });
        else { const r = await post('/api/flows', body); f = { ...body, id: r.id, active: true }; }
        ctx = null; st.tab = 'mine'; load();
      } });
    if (fromTemplate) toast('Added. Click a block to edit it on the right, drag blocks anywhere, then press Save flow.', 'ok');
  }
  // "Use this Template": first fill in your business details, so every message already carries your own name; then edit anything in the builder
  function useTemplate(x) {
    if (!manage) return toast('Only people who can manage flows can add templates', 'err');
    const biz = input({ value: S.project?.name || '', maxlength: 60, placeholder: 'Your business name' }), phone = input({ value: S.brand?.support_phone || '', placeholder: 'Contact number (optional)' }), site = input({ placeholder: 'https://yourwebsite.com (optional)' });
    openModal({ title: 'Make it yours', body: h('div', {}, h('p', { class: 'muted', style: { marginTop: 0 } }, `“${x.title}” will be added to your flows with your details filled in. You can then change every message, button and step.`),
      field('Business name', biz, { hint: 'Replaces the business name in all messages.' }), field('Contact number', phone), field('Website', site)),
      actions: [{ label: 'Cancel' }, { label: 'Add to my flows', primary: true, onClick: async () => {
        const put1 = (v) => String(v || '').replace(/\{\{\s*business_name\s*\}\}/g, biz.value.trim() || '{{business_name}}').replace(/\{\{\s*support_phone\s*\}\}/g, phone.value.trim() || '{{support_phone}}').replace(/\{\{\s*website\s*\}\}/g, site.value.trim() || '{{website}}');
        const graph = JSON.parse(JSON.stringify(x.graph));
        for (const n of graph.nodes) { for (const k of ['text', 'value', 'invalid_text']) if (typeof n[k] === 'string') n[k] = put1(n[k]); }
        try {
          const r = await post('/api/flows', { name: x.title, trigger_type: x.trigger_type, trigger_value: x.trigger_value, graph, active: false });
          ctx = null; const c = await context();
          const created = c.flows.find((f) => f.id === r.id) || { id: r.id, name: x.title, trigger_type: x.trigger_type, trigger_value: x.trigger_value, graph, active: false };
          st.tab = 'mine'; load(); edit(created, true);
        } catch (e) { toast(e.message, 'err'); return false; }
      } }] });
  }

  const perk = (p) => h('div', { class: 'gx-perk' }, mi(p.icon || 'bolt'), h('span', {}, p.label));
  const card = (x) => h('div', { class: 'gx-card' },
    h('div', { class: 'gx-top' }, h('h3', {}, x.title), x.badge ? h('span', { class: 'gx-badge' }, x.badge) : null),
    h('div', { class: 'gx-tag' }, x.tagline || x.category), h('p', { class: 'gx-desc' }, x.description),
    h('div', { class: 'gx-tags' }, (x.tags.length ? x.tags : [x.category]).slice(0, 4).map((t) => h('span', {}, t))),
    h('div', { class: 'gx-perks' }, x.perks.slice(0, 3).map(perk)),
    h('div', { class: 'gx-btns' }, btn('Flow Preview', { onClick: () => openBuilder({ flow: { name: x.title, graph: x.graph, trigger_type: x.trigger_type, trigger_value: x.trigger_value }, readOnly: true, title: x.title, onDemo: () => openDemo({ title: x.title, graph: x.graph, onUse: () => useTemplate(x) }), onUse: () => useTemplate(x) }) }),
      btn('Live Demo', { onClick: () => openDemo({ title: x.title, graph: x.graph, onUse: () => useTemplate(x) }) })),
    btn('Use this Template', { kind: 'primary gx-use', disabled: !manage, onClick: () => useTemplate(x) }));

  async function load() {
    mount(box, loading());
    const [{ flows }, { examples }] = await Promise.all([get('/api/flows'), get('/api/flows/examples')]);
    st.tab ||= flows.length ? 'mine' : 'templates';
    const tabs = h('div', { class: 'tabs bar' }, h('div', { class: 'row wrap grow' }, [['templates', `Templates (${examples.length})`], ['mine', `My flows (${flows.length})`]].map(([k, l]) => h('button', { class: `tab ${st.tab === k ? 'active' : ''}`, onClick: () => { st.tab = k; st.page = 0; load(); } }, l))));
    if (st.tab === 'templates') {
      const counts = examples.reduce((a, x) => ({ ...a, [x.category]: (a[x.category] || 0) + 1 }), {});
      const cats = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
      const shown = st.more ? cats : cats.slice(0, 7);
      const list = examples.filter((x) => (st.cat === 'All' || x.category === st.cat) && (!st.q || `${x.title} ${x.description} ${x.tags.join(' ')} ${x.category}`.toLowerCase().includes(st.q.toLowerCase())));
      const pages = Math.max(1, Math.ceil(list.length / PER_PAGE)); st.page = Math.min(st.page, pages - 1);
      const slice = list.slice(st.page * PER_PAGE, (st.page + 1) * PER_PAGE);
      const search = input({ type: 'search', value: st.q, placeholder: 'Search flow templates', 'aria-label': 'Search flow templates', onInput: () => { st.q = search.value; st.page = 0; clearTimeout(search._t); search._t = setTimeout(() => { load().then(() => document.querySelector('input[aria-label="Search flow templates"]')?.focus()); }, 250); } });
      return mount(box, tabs, h('div', { class: 'gx-bar' }, search),
        h('div', { class: 'gx-cats' }, ['All', ...shown].map((c) => h('button', { class: `gx-cat${st.cat === c ? ' on' : ''}`, onClick: () => { st.cat = c; st.page = 0; load(); } }, c)), cats.length > 7 ? h('button', { class: 'gx-cat', onClick: () => { st.more = !st.more; load(); } }, st.more ? 'Less' : '+ More') : null),
        slice.length ? h('div', { class: 'gx-grid' }, slice.map(card)) : h('div', { class: 'card' }, empty({ title: 'No templates match', text: 'Try a different word or pick another category.' })),
        h('div', { class: 'gx-pager' }, h('span', { class: 'muted' }, `${list.length ? st.page * PER_PAGE + 1 : 0}–${Math.min(list.length, (st.page + 1) * PER_PAGE)} of ${list.length}`),
          btn('', { icon: 'back', kind: 'icon ghost', aria: 'Previous page', disabled: st.page === 0, onClick: () => { st.page--; load(); window.scrollTo(0, 0); } }), btn('', { icon: 'chevronr', kind: 'icon ghost', aria: 'Next page', disabled: st.page >= pages - 1, onClick: () => { st.page++; load(); window.scrollTo(0, 0); } })));
    }
    mount(box, tabs, flows.length ? h('div', { class: 'grid g2' }, flows.map((f) => h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, f.name), toggle(f.active, async (v) => { await post(`/api/flows/${f.id}/toggle`); toast(v ? 'Flow turned on' : 'Flow turned off', 'ok'); }, f.active ? 'On' : 'Off')),
      h('div', { class: 'card-b col' },
        h('div', {}, h('span', { class: 'muted' }, 'Starts when: '), TRIGGER[f.trigger_type], f.trigger_value ? [': ', ...f.trigger_value.split(',').map((k) => h('span', { class: 'tag', style: { marginLeft: '4px' } }, k.trim()))] : null),
        h('div', { class: 'small muted' }, `${f.graph?.nodes?.length || 0} block(s) · ${num(f.runs)} run(s)${f.active ? '' : ' · turned off'}`),
        h('div', { class: 'row wrap' }, btn('Test', { size: 'sm', icon: 'play', onClick: () => openDemo({ title: f.name, graph: f.graph }) }),
          manage ? [btn('Edit', { size: 'sm', icon: 'edit', onClick: () => edit(f) }), btn('', { size: 'sm', icon: 'trash', kind: 'icon danger', aria: `Delete ${f.name}`, onClick: async () => { if (await confirmDialog({ title: 'Delete flow', message: `Delete "${f.name}"?`, confirmLabel: 'Delete', danger: true })) { await del(`/api/flows/${f.id}`); toast('Flow deleted', 'ok'); ctx = null; load(); } } })] : null)))))
      : h('div', { class: 'card' }, empty({ title: 'No flows yet', text: 'Start from a ready-made template, or build your own with blocks: send a message with buttons, ask a question, save the answer, tag the customer, or hand the chat to your team.', actions: manage ? [btn('Browse templates', { kind: 'primary', onClick: () => { st.tab = 'templates'; load(); } }), btn('Create Flow', { onClick: () => edit(null) })] : [] })));
  }
  await load();
}
