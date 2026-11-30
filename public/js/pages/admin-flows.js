import { get, post, put, del } from '../api.js';
import { openBuilder } from '../flowbuilder.js';
import { openDemo, BLANK } from './flows.js';
import { mi } from '../flowphone.js';
import { h, mount, btn, input, textarea, field, pageHead, toast, openModal, confirmDialog, empty, loading, badge, notice, toggle } from '../ui.js';

// Admin → Automation Flows: the template gallery every project sees under Automation → Templates.
export default async function render(box) {
  let flows = [], q = '', cat = 'All';
  const load = async () => { mount(box, loading()); flows = (await get('/api/admin/example-flows')).flows; draw(); };
  const save = async (f, body) => { try { if (f?.id) await put(`/api/admin/example-flows/${f.id}`, body); else await post('/api/admin/example-flows', body); toast('Template saved', 'ok'); await load(); return true; } catch (e) { toast(e.message, 'err'); return false; } };

  function editor(f) {
    const m = f ? JSON.parse(JSON.stringify(f)) : { ...BLANK(), title: '', description: '', category: 'General', badge: '', tagline: '', tags: [], perks: [], active: true };
    m.graph ||= BLANK().graph;
    const t = (label, key, props = {}) => field(label, input({ value: m[key] || '', ...props, onInput: (e) => (m[key] = e.target.value) }), props.hint ? { hint: props.hint } : {});
    const tags = input({ value: (m.tags || []).join(', '), placeholder: 'Booking, Clinic', onInput: (e) => (m.tags = e.target.value.split(',').map((x) => x.trim()).filter(Boolean)) });
    const perks = [0, 1, 2].map((i) => { const p = (m.perks[i] ||= { icon: '', label: '' }); return h('div', { class: 'row' }, input({ value: p.icon, placeholder: 'icon e.g. event_available', style: { maxWidth: '200px' }, onInput: (e) => (p.icon = e.target.value.trim()) }), input({ value: p.label, placeholder: `Highlight ${i + 1}`, onInput: (e) => (p.label = e.target.value) })); });
    const edit = btn('Open flow builder', { icon: 'edit', onClick: () => openBuilder({ flow: { name: m.title, trigger_type: m.trigger_type, trigger_value: m.trigger_value, graph: m.graph }, onSave: async (b) => { m.graph = b.graph; m.trigger_type = b.trigger_type; m.trigger_value = b.trigger_value; toast('Blocks updated. Press Save template to publish.', 'ok'); } }) });
    openModal({ title: f ? `Edit “${f.title}”` : 'Add a template', size: 'lg', body: h('div', {},
      h('div', { class: 'grid g2' }, t('Title', 'title', { maxlength: 80 }), t('Card badge', 'badge', { maxlength: 20, placeholder: 'Essential' })),
      t('Short line under the title', 'tagline', { maxlength: 80 }), field('Description', textarea({ value: m.description, rows: 2, maxlength: 300, onInput: (e) => (m.description = e.target.value) })),
      h('div', { class: 'grid g2' }, t('Category (filter)', 'category', { maxlength: 40, placeholder: 'Healthcare' }), field('Tags', tags)),
      h('div', { class: 'field' }, h('label', {}, 'Three highlights shown on the card'), h('div', { class: 'col', style: { gap: '6px' } }, perks), h('div', { class: 'hint' }, 'Icon names come from Google Material Icons (fonts.google.com/icons), for example event_available, shopping_cart, support_agent.')),
      h('div', { class: 'row', style: { gap: '10px', marginTop: '6px' } }, edit, h('span', { class: 'muted small' }, `${m.graph.nodes.length} block(s). Keywords that start it: ${m.trigger_value || '—'}`))),
      actions: [{ label: 'Cancel' }, { label: 'Save template', primary: true, onClick: async () => { const ok = await save(f, { ...m, perks: m.perks.filter((p) => p.label) }); return ok ? undefined : false; } }] });
  }

  const row = (f) => h('tr', {}, h('td', {}, h('b', {}, f.title), h('div', { class: 'muted small' }, f.tagline || f.description)), h('td', {}, f.category), h('td', {}, String(f.graph?.nodes?.length || 0)),
    h('td', {}, toggle(f.active, async (v) => { await put(`/api/admin/example-flows/${f.id}`, { ...f, active: v }); f.active = v; toast(v ? 'Visible to customers' : 'Hidden', 'ok'); })),
    h('td', { class: 'right nowrap' }, btn('Demo', { size: 'sm', icon: 'play', onClick: () => openDemo({ title: f.title, graph: f.graph }) }), btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(f) }),
      btn('', { size: 'sm', icon: 'trash', kind: 'icon danger', aria: `Delete ${f.title}`, onClick: async () => { if (await confirmDialog({ title: 'Delete template', message: `Delete “${f.title}”? Copies customers already made are not affected.`, confirmLabel: 'Delete', danger: true })) { await del(`/api/admin/example-flows/${f.id}`); toast('Template deleted', 'ok'); await load(); } } })));
  const table = (list) => h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Template', 'Category', 'Blocks', 'Visible', ''].map((x) => h('th', {}, x)))), h('tbody', {}, list.map(row)));

  function draw() {
    const cats = ['All', ...[...new Set(flows.map((f) => f.category))].sort()];
    const list = flows.filter((f) => (cat === 'All' || f.category === cat) && (!q || `${f.title} ${f.description}`.toLowerCase().includes(q.toLowerCase())));
    const search = input({ type: 'search', value: q, placeholder: 'Search templates', 'aria-label': 'Search templates', style: { maxWidth: '320px' }, onInput: () => { q = search.value; clearTimeout(search._t); search._t = setTimeout(() => { draw(); document.querySelector('input[aria-label="Search templates"]')?.focus(); }, 250); } });
    mount(box, pageHead({ title: 'Automation Flow Templates', subtitle: 'The ready-made flows customers see under Automation → Templates. Edit the blocks in the flow builder, change the card, hide or delete templates, or add new ones.', actions: [btn('Add template', { kind: 'primary', icon: 'plus', onClick: () => editor(null) })] }),
      notice('info', 'Customers get their own editable copy when they press “Use this Template”. Changes here do not alter copies they already made.'), h('div', { class: 'mb' }),
      h('div', { class: 'row wrap mb' }, search, h('select', { class: 'input', style: { maxWidth: '220px' }, 'aria-label': 'Category', onChange: (e) => { cat = e.target.value; draw(); } }, cats.map((c) => h('option', { value: c, selected: c === cat }, c)))),
      list.length ? h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, table(list))) : h('div', { class: 'card' }, empty({ title: 'No templates match' })));
    void badge; void mi;
  }
  await load();
}
