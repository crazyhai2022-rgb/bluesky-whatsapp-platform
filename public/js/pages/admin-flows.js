import { get, post, put, del } from '../api.js';
import { flowCanvas } from '../flowcanvas.js';
import { h, mount, btn, input, textarea, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, badge, notice, toggle } from '../ui.js';

const TRIGGER = { keyword: 'Customer sends a keyword', any_message: 'Any incoming message', new_contact: 'A new contact messages you first' };
const STEPS = { send_text: 'Send text message', wait: 'Wait', add_tag: 'Add tag', pause_bot: 'Hand over to a human' };
const summary = (s) => `${STEPS[s.type]}${s.type === 'send_text' ? `: “${String(s.text).slice(0, 70)}${String(s.text).length > 70 ? '…' : ''}”` : s.type === 'wait' ? ` ${s.seconds}s` : s.type === 'add_tag' ? `: ${s.tag}` : ''}`;

// Admin → Automation Flows: the ready-made automations every project can copy from its Automation Flows page.
export default async function render(box) {
  let flows = [];
  const load = async () => { mount(box, loading()); flows = (await get('/api/admin/example-flows')).flows; draw(); };
  function draw() {
    mount(box, pageHead({ title: 'Automation Flows', subtitle: 'Ready-made automations customers can copy into their own project with one click (Automation Flows → Ready-made automations). Edit the wording, triggers and steps here, or add new ones.', actions: [btn('Add Automation', { kind: 'primary', icon: 'plus', onClick: () => editor(null) })] }),
      notice('info', 'Customers get their own editable copy. Changes you make here do not alter copies they already created. Use {{first_name}}, {{name}}, {{phone}} and {{city}} as placeholders in messages.'), h('div', { class: 'mb' }),
      flows.length ? h('div', { class: 'grid g2' }, flows.map((f) => h('div', { class: `card${f.active ? '' : ' example off'}` }, h('div', { class: 'card-h' }, h('h3', {}, f.title), f.active ? badge('Visible', 'ok') : badge('Hidden', 'warn')),
        h('div', { class: 'card-b col' }, h('p', { class: 'muted', style: { margin: 0 } }, f.description || '—'),
          h('div', {}, h('span', { class: 'muted' }, 'Trigger: '), TRIGGER[f.trigger_type], f.trigger_value ? [': ', ...f.trigger_value.split(',').map((k) => h('span', { class: 'tag', style: { marginLeft: '4px' } }, k.trim()))] : null),
          flowCanvas({ trigger: f, steps: f.steps, compact: true }),
          h('div', { class: 'row wrap' }, btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(f) }),
            btn(f.active ? 'Hide' : 'Show', { size: 'sm', onClick: async () => { await put(`/api/admin/example-flows/${f.id}`, { ...f, active: !f.active }); await load(); } }),
            btn('', { size: 'sm', icon: 'trash', kind: 'icon danger', aria: `Delete ${f.title}`, onClick: async () => { if (await confirmDialog({ title: 'Delete automation', message: `Delete “${f.title}” from the ready-made list? Copies customers already made are kept.`, confirmLabel: 'Delete', danger: true })) { await del(`/api/admin/example-flows/${f.id}`); toast('Deleted', 'ok'); await load(); } } })))))) : h('div', { class: 'card' }, empty({ title: 'No ready-made automations', text: 'Add one so customers can start from a working example.' })));
  }
  function editor(f) {
    const m = f ? JSON.parse(JSON.stringify(f)) : { title: '', description: '', trigger_type: 'keyword', trigger_value: '', steps: [{ type: 'send_text', text: '' }], active: true };
    const title = input({ value: m.title, maxlength: 80, placeholder: 'e.g. Book a demo', onInput: () => (m.title = title.value) });
    const desc = textarea({ value: m.description, rows: 2, maxlength: 300, placeholder: 'One or two lines explaining what it does', onInput: () => (m.description = desc.value) });
    const kw = h('div', { class: m.trigger_type === 'keyword' ? '' : 'hidden' }, field('Keywords', input({ value: m.trigger_value, placeholder: 'price, pricing, cost', onInput: (e) => (m.trigger_value = e.target.value) }), { hint: 'Comma separated.' }));
    const tt = select(Object.entries(TRIGGER), m.trigger_type, { onChange: () => { m.trigger_type = tt.value; kw.classList.toggle('hidden', tt.value !== 'keyword'); paint(); } });
    const list = h('div'), canvasBox = h('div', { style: { margin: '6px 0 14px' } });
    const paint = () => mount(canvasBox, flowCanvas({ trigger: m, steps: m.steps, onSelect: focusStep, onAdd: addStep }));
    const focusStep = (i) => { const el = list.children[i]; if (!el) return; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200); };
    const addStep = () => { if (m.steps.length >= 12) return toast('Up to 12 steps', 'err'); m.steps.push({ type: 'send_text', text: '' }); draw(); setTimeout(() => focusStep(m.steps.length - 1), 60); };
    const drawList = () => mount(list, [...m.steps.map((s, i) => h('div', { class: 'step-card' }, h('span', { class: 'no' }, i + 1), h('div', { class: 'grow col' },
      select(Object.entries(STEPS), s.type, { onChange: (e) => { const t = e.target.value; Object.keys(s).forEach((k) => delete s[k]); s.type = t; if (t === 'wait') s.seconds = 5; draw(); } }),
      s.type === 'send_text' ? textarea({ value: s.text || '', rows: 3, placeholder: 'Hi {{first_name}}! …', onInput: (e) => (s.text = e.target.value) }) : null,
      s.type === 'wait' ? h('div', { class: 'row' }, input({ type: 'number', min: 1, max: 300, value: s.seconds || 5, style: { width: '100px' }, onInput: (e) => (s.seconds = +e.target.value) }), h('span', { class: 'muted' }, 'seconds (max 300)')) : null,
      s.type === 'add_tag' ? input({ value: s.tag || '', placeholder: 'Tag name', onInput: (e) => (s.tag = e.target.value) }) : null,
      s.type === 'pause_bot' ? h('div', { class: 'small muted' }, 'Stops the bot for this chat so your team can reply in Live Chat.') : null),
      h('div', { class: 'col gap-4' }, btn('', { icon: 'up', kind: 'icon ghost', size: 'sm', aria: 'Move up', disabled: i === 0, onClick: () => { [m.steps[i - 1], m.steps[i]] = [m.steps[i], m.steps[i - 1]]; draw(); } }),
        btn('', { icon: 'down', kind: 'icon ghost', size: 'sm', aria: 'Move down', disabled: i === m.steps.length - 1, onClick: () => { [m.steps[i + 1], m.steps[i]] = [m.steps[i], m.steps[i + 1]]; draw(); } }),
        btn('', { icon: 'trash', kind: 'icon ghost', size: 'sm', aria: 'Remove step', disabled: m.steps.length === 1, onClick: () => { m.steps.splice(i, 1); draw(); } })))),
      btn('Add step', { size: 'sm', icon: 'plus', onClick: () => { if (m.steps.length >= 12) return toast('Up to 12 steps', 'err'); m.steps.push({ type: 'send_text', text: '' }); draw(); } })]);
    const draw = () => { drawList(); paint(); };
    draw();
    openModal({ title: f ? `Edit “${f.title}”` : 'Add ready-made automation', size: 'xl', body: h('div', { onInput: paint }, field('Title', title), field('Description', desc), h('div', { class: 'grid g2' }, field('When should it start?', tt), kw), canvasBox, h('div', { class: 'lbl', style: { margin: '4px 0 8px' } }, 'Steps (run in order)'), list, h('div', { class: 'mt' }, toggle(m.active, (v) => (m.active = v), 'Visible to customers'))),
      actions: [{ label: 'Cancel' }, { label: 'Save automation', primary: true, onClick: async () => { try { if (f) await put(`/api/admin/example-flows/${f.id}`, m); else await post('/api/admin/example-flows', m); } catch (e) { toast(e.message, 'err'); return false; } toast('Saved', 'ok'); await load(); } }] });
  }
  await load();
}
