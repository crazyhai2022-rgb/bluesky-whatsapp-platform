import { get, post, put, del } from '../api.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, badge, notice, toggle, mediaField } from '../ui.js';
import { waPreview, wrapSel, insertAt, htmlToWa } from './templates.js';

// Admin → Example Templates: the gallery every project sees under Message Templates → Example Templates.
export default async function render(box) {
  const state = { q: '', ind: 'all' };
  let data;
  const load = async () => { mount(box, loading()); data = await get('/api/admin/example-templates'); draw(); };
  const label = (list, k) => list.find((x) => x.key === k)?.label || k;

  function draw() {
    const items = data.templates.filter((t) => (state.ind === 'all' || t.industries.includes(state.ind) || t.groups.includes(state.ind)) && (!state.q || `${t.title} ${t.body}`.toLowerCase().includes(state.q.toLowerCase())));
    const q = input({ placeholder: 'Search templates', value: state.q, onInput: (e) => { state.q = e.target.value; clearTimeout(state.t); state.t = setTimeout(draw, 250); } });
    const sel = select([['all', 'All industries & groups'], ...data.groups.map((g) => [g.key, g.label]), ...data.industries.map((i) => [i.key, i.label])], state.ind, { onChange: (e) => { state.ind = e.target.value; draw(); } });
    mount(box, pageHead({ title: 'Example Templates', subtitle: 'Ready-made WhatsApp templates every customer sees under Message Templates → Example Templates. Edit the wording, graphics, buttons and filters here, or add your own.',
      actions: [btn('Add Template', { kind: 'primary', icon: 'plus', onClick: () => editor(null) })] }),
      notice('info', 'In button values, {website} and {phone} are replaced with the website address and phone number saved under Admin → Website. Update them there once and every template follows.'), h('div', { class: 'mb' }),
      h('div', { class: 'row wrap mb' }, q, sel, h('span', { class: 'muted small' }, `${items.length} of ${data.templates.length} templates`)),
      items.length ? h('div', { class: 'grid g3 tpl-cards' }, items.map((t) => h('div', { class: `example${t.active ? '' : ' off'}` },
        h('div', { class: 'row' }, h('b', { class: 'grow' }, t.title), t.active ? badge(t.category, 'info') : badge('Hidden', 'warn')),
        h('div', { class: 'small muted' }, [...t.groups.map((g) => label(data.groups, g)), ...t.industries.map((i) => label(data.industries, i))].join(' · ')),
        waPreview({ ...t, header_media_url: t.image_url }, t.sample_values),
        h('div', { class: 'row wrap' }, btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(t) }),
          btn(t.active ? 'Hide' : 'Show', { size: 'sm', onClick: async () => { await put(`/api/admin/example-templates/${t.id}`, { ...t, active: !t.active }); await load(); } }),
          btn('', { size: 'sm', icon: 'trash', kind: 'icon danger', aria: `Delete ${t.title}`, onClick: async () => { if (await confirmDialog({ title: 'Delete template', message: `Delete “${t.title}” from the gallery? Customers who already used it keep their copy.`, confirmLabel: 'Delete', danger: true })) { await del(`/api/admin/example-templates/${t.id}`); toast('Deleted', 'ok'); await load(); } } }))))) : h('div', { class: 'card' }, empty({ title: 'No templates match', text: 'Change the filter or add a new template.' })));
  }

  function editor(t) {
    const isEdit = !!t;
    const m = t ? JSON.parse(JSON.stringify(t)) : { title: '', industries: [], groups: [], category: 'MARKETING', language: 'en_US', header_type: 'IMAGE', image_url: '', body: '', footer: 'Reply STOP to opt out', buttons: [], sample_values: [], active: true };
    const prev = h('div'), samples = h('div'), btns = h('div', { class: 'col' }), media = h('div');
    const nvars = () => { const x = String(m.body).match(/\{\{(\d+)\}\}/g) || []; return x.length ? Math.max(...x.map((v) => +v.replace(/\D/g, ''))) : 0; };
    const paint = () => mount(prev, waPreview({ ...m, header_media_url: m.image_url }, m.sample_values));
    const title = input({ value: m.title, maxlength: 80, placeholder: 'e.g. Birthday Promotion', onInput: () => (m.title = title.value) });
    const cat = select([['MARKETING', 'Marketing'], ['UTILITY', 'Utility'], ['AUTHENTICATION', 'Authentication']], m.category, { onChange: () => (m.category = cat.value) });
    const type = select([['IMAGE', 'Image header'], ['NONE', 'Text only']], m.header_type === 'IMAGE' ? 'IMAGE' : 'NONE', { onChange: () => { m.header_type = type.value; drawMedia(); paint(); } });
    const body = textarea({ value: m.body, rows: 9, class: 'input tpl-body', onInput: () => { m.body = body.value; drawSamples(); paint(); } });
    body.addEventListener('paste', (e) => { const cd = e.clipboardData; if (!cd) return; const html = cd.getData('text/html'), plain = cd.getData('text/plain'); let text = plain; if (html && /<(b|strong|i|em|s|strike|del|br|p|div|li)[\s>]/i.test(html)) { try { text = htmlToWa(html) || plain; } catch { text = plain; } } if (!text) return; e.preventDefault(); insertAt(body, text.replace(/\r\n?/g, '\n')); });
    const footer = input({ value: m.footer, maxlength: 60, onInput: () => { m.footer = footer.value; paint(); } });
    const tb = (lbl, ttl, fn, cls = '') => h('button', { type: 'button', class: `tb ${cls}`, title: ttl, 'aria-label': ttl, onMousedown: (e) => e.preventDefault(), onClick: fn }, lbl);
    const toolbar = h('div', { class: 'tpl-tools' }, tb(h('b', {}, 'B'), 'Bold', () => wrapSel(body, '*')), tb(h('i', {}, 'I'), 'Italic', () => wrapSel(body, '_')), tb(h('s', {}, 'S'), 'Strikethrough', () => wrapSel(body, '~')), tb('{{ }} Add variable', 'Insert the next variable', () => insertAt(body, `{{${nvars() + 1}}}`), 'wide'));
    const drawSamples = () => { const n = nvars(); m.sample_values.length = n; for (let i = 0; i < n; i++) m.sample_values[i] ||= ''; mount(samples, n ? h('div', {}, h('div', { class: 'lbl' }, 'Example value for each variable'), h('div', { class: 'grid g3' }, m.sample_values.map((v, i) => field(`{{${i + 1}}}`, input({ value: v, onInput: (e) => { m.sample_values[i] = e.target.value; paint(); } }))))) : null); };
    const drawMedia = () => mount(media, m.header_type === 'IMAGE' ? mediaField({ label: 'Header image (JPG or PNG)', value: m.image_url, accept: 'image/png,image/jpeg', kind: 'image', purpose: 'brand', onChange: (v) => { m.image_url = v; paint(); } }) : null);
    const drawBtns = () => mount(btns, [...m.buttons.map((b, i) => h('div', { class: 'row wrap' }, select([['QUICK_REPLY', 'Quick reply'], ['URL', 'Website link'], ['PHONE_NUMBER', 'Call number']], b.type, { style: { width: '150px' }, onChange: (e) => { b.type = e.target.value; if (b.type === 'URL') b.url ||= '{website}'; if (b.type === 'PHONE_NUMBER') b.phone_number ||= '{phone}'; drawBtns(); paint(); } }),
      input({ value: b.text || '', maxlength: 25, placeholder: 'Button text', style: { width: '170px' }, onInput: (e) => { b.text = e.target.value; paint(); } }),
      b.type === 'URL' ? input({ value: b.url || '', placeholder: '{website} or https://…', onInput: (e) => (b.url = e.target.value) }) : null, b.type === 'PHONE_NUMBER' ? input({ value: b.phone_number || '', placeholder: '{phone} or +919876543210', onInput: (e) => (b.phone_number = e.target.value) }) : null,
      btn('', { icon: 'x', kind: 'icon ghost', aria: 'Remove button', onClick: () => { m.buttons.splice(i, 1); drawBtns(); paint(); } }))),
      btn('Add button', { size: 'sm', icon: 'plus', onClick: () => { if (m.buttons.length >= 10) return toast('Maximum 10 buttons', 'err'); m.buttons.push({ type: 'URL', text: '', url: '{website}' }); drawBtns(); } })]);
    const checks = (list, key) => h('div', { class: 'row wrap', style: { gap: '6px 16px' } }, list.map((x) => h('label', { class: 'tpl-radio' }, h('input', { type: 'checkbox', checked: m[key].includes(x.key), onChange: (e) => { m[key] = e.target.checked ? [...m[key], x.key] : m[key].filter((k) => k !== x.key); } }), x.label)));
    drawSamples(); drawMedia(); drawBtns(); paint();
    openModal({ title: isEdit ? `Edit “${t.title}”` : 'Add example template', size: 'xl',
      body: h('div', { class: 'grid split-modal' }, h('div', {},
        h('div', { class: 'grid g2' }, field('Title (shown under the card)', title), field('Category', cat)), field('Show under industries', checks(data.industries, 'industries')), field('Show under filters', checks(data.groups, 'groups')),
        field('Header', type), media,
        h('div', { class: 'field' }, h('label', {}, 'Message'), toolbar, body, h('div', { class: 'hint' }, 'Use *bold*, _italic_, ~strike~. Variables are {{1}}, {{2}}… (the message cannot start or end with one).')), samples,
        field('Footer (optional)', footer), h('div', { class: 'field' }, h('label', {}, 'Buttons'), btns), toggle(m.active, (v) => (m.active = v), 'Visible to customers')),
        h('div', {}, h('div', { class: 'lbl', style: { marginBottom: '6px' } }, 'Preview'), prev)),
      actions: [{ label: 'Cancel' }, { label: 'Save template', primary: true, onClick: async () => {
        const payload = { ...m, buttons: m.buttons.filter((b) => b.text) };
        try { if (isEdit) await put(`/api/admin/example-templates/${t.id}`, payload); else await post('/api/admin/example-templates', payload); } catch (e) { toast(e.message, 'err'); return false; }
        toast('Template saved', 'ok'); await load();
      } }] });
  }
  await load();
}
