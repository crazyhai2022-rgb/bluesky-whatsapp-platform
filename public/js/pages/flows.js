import { get, post, put, del } from '../api.js';
import { can } from '../state.js';
import { flowCanvas } from '../flowcanvas.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, badge, notice, toggle, mediaField, num, cap } from '../ui.js';

const STEP_LABEL = { send_text: 'Send text message', send_image: 'Send image', send_template: 'Send template', wait: 'Wait', add_tag: 'Add tag', assign_agent: 'Assign to team member', pause_bot: 'Hand over to a human' };
const TRIGGER_SHORT = { keyword: 'Keyword', any_message: 'Any message', new_contact: 'New contact' };
const TRIGGER = { keyword: 'Customer sends a keyword', any_message: 'Any incoming message', new_contact: 'A new contact messages you first' };

const stepSummary = (s) => `${STEP_LABEL[s.type] || s.type}${s.type === 'send_text' ? `: “${String(s.text || '').slice(0, 60)}${String(s.text || '').length > 60 ? '…' : ''}”` : s.type === 'wait' ? ` ${s.seconds}s` : s.type === 'add_tag' ? `: ${s.tag}` : ''}`;

export default async function render({ el }) {
  const box = h('div'), st = { tab: null };
  mount(el, pageHead({ title: 'Automation Flows', subtitle: 'Message sequences that start when a customer writes in. Pick a ready-made automation, or build your own. Flows run before chatbot rules and the AI bot.', tutorial: 'flows',
    actions: can('flows.manage') ? [btn('Create Flow', { kind: 'primary', icon: 'plus', onClick: () => editor(null, load) })] : [] }), box);
  async function load() {
    mount(box, loading());
    const [{ flows }, { examples }] = await Promise.all([get('/api/flows'), get('/api/flows/examples')]);
    st.tab ||= flows.length ? 'mine' : 'ready';
    const tabs = h('div', { class: 'tabs bar' }, h('div', { class: 'row wrap grow' }, [['ready', `Ready-made automations (${examples.length})`], ['mine', `My flows (${flows.length})`]].map(([k, l]) => h('button', { class: `tab ${st.tab === k ? 'active' : ''}`, onClick: () => { st.tab = k; load(); } }, l))));
    if (st.tab === 'ready') {
      return mount(box, tabs, examples.length ? h('div', { class: 'grid g2' }, examples.map((x) => h('div', { class: 'card flow-ready' }, h('div', { class: 'card-h' }, h('h3', {}, x.title), badge(TRIGGER_SHORT[x.trigger_type], 'info')),
        h('div', { class: 'card-b col' }, h('p', { class: 'muted', style: { margin: 0 } }, x.description),
          x.trigger_type === 'keyword' ? h('div', { class: 'row wrap', style: { gap: '4px' } }, h('span', { class: 'muted small' }, 'Keywords:'), ...x.trigger_value.split(',').map((k) => h('span', { class: 'tag' }, k.trim()))) : null,
          flowCanvas({ trigger: x, steps: x.steps, compact: true }),
          btn('Use this automation', { kind: 'primary', icon: 'zap', disabled: !can('flows.manage'), onClick: () => editor({ name: x.title, trigger_type: x.trigger_type, trigger_value: x.trigger_value, steps: x.steps, active: true, id: null }, () => { st.tab = 'mine'; load(); }) }))))) : h('div', { class: 'card' }, empty({ title: 'No ready-made automations yet', text: 'Create your own flow with the button above.' })));
    }
    mount(box, tabs, flows.length ? h('div', { class: 'grid g2' }, flows.map((f) => h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, f.name), toggle(f.active, async (v) => { await post(`/api/flows/${f.id}/toggle`); toast(v ? 'Flow turned on' : 'Flow turned off', 'ok'); }, f.active ? 'On' : 'Off')),
      h('div', { class: 'card-b col' }, h('div', {}, h('span', { class: 'muted' }, 'Trigger: '), TRIGGER[f.trigger_type], f.trigger_value ? [': ', ...f.trigger_value.split(',').map((k) => h('span', { class: 'tag', style: { marginLeft: '4px' } }, k.trim()))] : null),
        flowCanvas({ trigger: f, steps: f.steps, compact: true }),
        h('div', { class: 'small muted' }, `${num(f.runs)} run(s)`),
        h('div', { class: 'row' }, btn('Test', { size: 'sm', icon: 'play', onClick: async () => { const r = await post(`/api/flows/${f.id}/test`, {}); openModal({ title: `Dry run: ${f.name}`, body: h('div', {}, notice('info', 'Nothing was sent. This is what the flow would do for a sample customer.'), h('ol', { class: 'mt' }, r.log.map((l) => h('li', {}, l)))), actions: [{ label: 'Close', primary: true }] }); } }),
          can('flows.manage') ? [btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(f, load) }), btn('', { size: 'sm', icon: 'trash', kind: 'icon danger', aria: `Delete ${f.name}`, onClick: async () => { if (await confirmDialog({ title: 'Delete flow', message: `Delete "${f.name}"?`, confirmLabel: 'Delete', danger: true })) { await del(`/api/flows/${f.id}`); toast('Flow deleted', 'ok'); load(); } } })] : null)))))
      : h('div', { class: 'card' }, empty({ title: 'No flows yet', text: 'Start from a ready-made automation, or build your own: when a customer sends "price", reply with your price list, wait, then ask a follow-up question.', actions: can('flows.manage') ? [btn('Browse ready-made automations', { kind: 'primary', onClick: () => { st.tab = 'ready'; load(); } }), btn('Create Flow', { onClick: () => editor(null, load) })] : [] })));
  }
  await load();
}

async function editor(f, done) {
  const [{ templates }, ag] = await Promise.all([get('/api/templates?status=APPROVED'), get('/api/team/agents').catch(() => ({ agents: [] }))]);
  const m = { name: f?.name || '', trigger_type: f?.trigger_type || 'keyword', trigger_value: f?.trigger_value || '', steps: (f?.steps || [{ type: 'send_text', text: '' }]).map((s) => ({ ...s })), active: f ? f.active : true };
  const name = input({ value: m.name, placeholder: 'e.g. Pricing enquiry', onInput: () => (m.name = name.value) });
  const tt = select(Object.entries(TRIGGER), m.trigger_type, { onChange: () => { m.trigger_type = tt.value; kw.classList.toggle('hidden', tt.value !== 'keyword'); paint(); } });
  const kw = h('div', { class: m.trigger_type === 'keyword' ? '' : 'hidden' }, field('Keywords', input({ value: m.trigger_value, placeholder: 'price, pricing, cost', onInput: (e) => (m.trigger_value = e.target.value) }), { hint: 'Comma separated. The flow starts if the message contains any of these.' }));
  const list = h('div'), canvasBox = h('div', { style: { margin: '6px 0 14px' } });
  const paint = () => mount(canvasBox, flowCanvas({ trigger: m, steps: m.steps, onSelect: focusStep, onAdd: addStep }));
  const focusStep = (i) => { const el = list.children[i]; if (!el) return; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200); };
  const addStep = () => { if (m.steps.length >= 20) return toast('Up to 20 steps', 'err'); m.steps.push({ type: 'send_text', text: '' }); draw(); setTimeout(() => focusStep(m.steps.length - 1), 60); };
  const drawList = () => mount(list, m.steps.map((s, i) => h('div', { class: 'step-card' }, h('span', { class: 'no' }, i + 1), h('div', { class: 'grow col' },
    select(Object.entries(STEP_LABEL), s.type, { onChange: (e) => { const t = e.target.value; Object.keys(s).forEach((k) => delete s[k]); s.type = t; if (t === 'wait') s.seconds = 5; draw(); } }),
    s.type === 'send_text' ? textarea({ value: s.text || '', rows: 3, placeholder: 'Hi {{first_name}}! …', onInput: (e) => (s.text = e.target.value) }) : null,
    s.type === 'send_text' ? h('div', { class: 'small muted' }, 'Placeholders: {{name}} {{first_name}} {{phone}} {{city}}') : null,
    s.type === 'send_image' ? [mediaField({ label: 'Image', value: s.media_url || '', onChange: (v) => (s.media_url = v) }), input({ value: s.text || '', placeholder: 'Caption (optional)', onInput: (e) => (s.text = e.target.value) })] : null,
    s.type === 'send_template' ? select([['', 'Choose approved template'], ...templates.map((t) => [t.id, t.name])], s.template_id || '', { onChange: (e) => { s.template_id = +e.target.value; s.variables = []; } }) : null,
    s.type === 'wait' ? h('div', { class: 'row' }, input({ type: 'number', min: 1, max: 300, value: s.seconds || 5, style: { width: '100px' }, onInput: (e) => (s.seconds = +e.target.value) }), h('span', { class: 'muted' }, 'seconds (max 300)')) : null,
    s.type === 'add_tag' ? input({ value: s.tag || '', placeholder: 'Tag name', onInput: (e) => (s.tag = e.target.value) }) : null,
    s.type === 'assign_agent' ? select([['', 'Unassigned'], ...ag.agents.map((a) => [a.id, a.name])], s.user_id || '', { onChange: (e) => (s.user_id = e.target.value ? +e.target.value : null) }) : null),
    h('div', { class: 'col gap-4' }, btn('', { icon: 'up', kind: 'icon ghost', size: 'sm', aria: 'Move up', disabled: i === 0, onClick: () => { [m.steps[i - 1], m.steps[i]] = [m.steps[i], m.steps[i - 1]]; draw(); } }), btn('', { icon: 'down', kind: 'icon ghost', size: 'sm', aria: 'Move down', disabled: i === m.steps.length - 1, onClick: () => { [m.steps[i + 1], m.steps[i]] = [m.steps[i], m.steps[i + 1]]; draw(); } }), btn('', { icon: 'trash', kind: 'icon ghost', size: 'sm', aria: 'Remove step', onClick: () => { m.steps.splice(i, 1); draw(); } })))));
  const draw = () => { drawList(); paint(); };
  draw();
  openModal({ title: f?.id ? 'Edit flow' : 'Create flow', size: 'xl', body: h('div', { onInput: paint }, field('Flow name', name), h('div', { class: 'grid g2' }, field('When should it start?', tt), kw), canvasBox, h('div', { class: 'lbl', style: { margin: '4px 0 8px' } }, 'Steps (run in order)'), list, btn('Add step', { icon: 'plus', size: 'sm', onClick: () => { m.steps.push({ type: 'send_text', text: '' }); draw(); } }), h('div', { class: 'mt' }, toggle(m.active, (v) => (m.active = v), 'Turn this flow on'))),
    actions: [{ label: 'Cancel' }, { label: f?.id ? 'Save flow' : 'Create flow', primary: true, onClick: async () => { const body = { ...m }; if (f?.id) await put(`/api/flows/${f.id}`, body); else await post('/api/flows', body); toast('Flow saved', 'ok'); done(); } }] });
  void badge; void cap; void icon;
}
