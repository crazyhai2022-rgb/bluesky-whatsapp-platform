import { get, post, put, del } from '../api.js';
import { can, navigate, S as AppS } from '../state.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, statusBadge, badge, pills, notice, cap, fmtDate, mediaField, num } from '../ui.js';

const st = { tab: 'ALL', industry: 'All' };
const fill = (t, vals = []) => String(t || '').replace(/\{\{(\d+)\}\}/g, (_, n) => vals[n - 1] || `{{${n}}}`);

export function waPreview(t, vals = []) {
  const head = t.header_type === 'TEXT' ? h('b', {}, fill(t.header_text, vals)) : ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_type) ? (t.header_media_url && t.header_type === 'IMAGE' ? h('img', { src: t.header_media_url, alt: '' }) : h('div', { class: 'small muted', style: { background: '#f0f0f0', padding: '18px', borderRadius: '4px', textAlign: 'center', marginBottom: '4px' } }, `${cap(t.header_type.toLowerCase())} header`)) : null;
  return h('div', { class: 'wa-preview' }, h('div', { class: 'bubble' }, head, h('div', {}, fill(t.body, vals) || h('span', { class: 'muted' }, 'Your message appears here')), t.footer ? h('div', { class: 'small muted', style: { marginTop: '4px' } }, t.footer) : null),
    (t.buttons || []).filter((b) => b.text).map((b) => h('div', { class: 'wa-btn' }, b.type === 'URL' ? '↗ ' : b.type === 'PHONE_NUMBER' ? '☎ ' : '↩ ', b.text)));
}

export default async function render({ el }) {
  const box = h('div');
  mount(el, pageHead({ title: 'Message Templates', subtitle: 'WhatsApp only lets you start conversations with Meta-approved templates. Approval usually takes 24–48 hours.', tutorial: 'templates' }), box);
  async function sync() { const r = await post('/api/templates/sync'); toast(r.added || r.updated ? `Synced: ${r.added} new, ${r.updated} updated, ${r.approved} approved` : 'Already up to date', 'ok'); load(); }
  async function load() {
    mount(box, loading());
    const [{ templates, counts }, ex] = await Promise.all([get('/api/templates'), get('/api/templates/examples')]);
    const tabsDef = [['EXAMPLES', 'Example Templates'], ['ALL', `All (${templates.length})`], ['PENDING', `Pending (${counts.PENDING || 0})`], ['APPROVED', `Approved (${counts.APPROVED || 0})`], ['REJECTED', `Rejected (${counts.REJECTED || 0})`], ['DRAFT', `Drafts (${counts.DRAFT || 0})`]];
    const body = h('div');
    const draw = () => {
      if (st.tab === 'EXAMPLES') {
        const inds = ['All', ...new Set(ex.examples.map((e) => e.industry))];
        return mount(body, h('div', { class: 'row mb' }, pills(inds.map((i) => [i, i]), st.industry, (k) => { st.industry = k; draw(); })),
          h('div', { class: 'grid g3' }, ex.examples.filter((e) => st.industry === 'All' || e.industry === st.industry).map((e) => h('div', { class: 'example' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, e.title), badge(e.category, 'info')), waPreview({ ...e, header_type: e.header_type || 'NONE' }, e.sample_values), btn('Edit & Use Template', { kind: 'primary', disabled: !can('templates.manage'), onClick: () => editor({ ...e, id: null }, load) })))));
      }
      const list = templates.filter((t) => st.tab === 'ALL' || t.status === st.tab);
      mount(body, list.length ? h('div', { class: 'grid g3' }, list.map((t) => h('div', { class: 'example' },
        h('div', { class: 'row' }, h('b', { class: 'grow mono' }, t.name), statusBadge(t.status)), h('div', { class: 'small muted' }, `${t.category} · ${t.language} · ${t.variables} variable(s) · ${fmtDate(t.created_at)}`),
        waPreview(t, t.sample_values), t.rejection_reason ? notice('bad', h('b', {}, 'Rejected: '), t.rejection_reason) : null,
        h('div', { class: 'row wrap' }, can('templates.manage') && ['DRAFT', 'REJECTED'].includes(t.status) ? [btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(t, load) }), btn('Submit to Meta', { size: 'sm', kind: 'primary', onClick: async () => { const r = await post(`/api/templates/${t.id}/submit`); toast(r.warning || `Submitted: ${r.status}`, r.warning ? 'err' : 'ok'); load(); } })] : null,
          t.status === 'APPROVED' && can('templates.manage') ? btn('Send test', { size: 'sm', icon: 'send', onClick: () => testSend(t) }) : null,
          t.status === 'APPROVED' && can('campaigns.manage') ? btn('Use in campaign', { size: 'sm', onClick: () => { sessionStorage.setItem('bsa.tpl', t.id); navigate('/campaigns'); } }) : null,
          can('templates.manage') ? btn('', { size: 'sm', icon: 'trash', kind: 'icon danger', aria: `Delete ${t.name}`, onClick: async () => { if (await confirmDialog({ title: 'Delete template', message: `Delete "${t.name}"? ${t.meta_template_id ? 'It will also be removed from Meta.' : ''}`, confirmLabel: 'Delete', danger: true })) { await del(`/api/templates/${t.id}`); toast('Template deleted', 'ok'); load(); } } }) : null)))) :
        h('div', { class: 'card' }, empty({ title: st.tab === 'ALL' ? 'No templates yet' : `No ${st.tab.toLowerCase()} templates available`, text: st.tab === 'ALL' || st.tab === 'APPROVED' ? 'Use Sync Templates to pull existing ones from Meta, or create your first template. Example Templates has ready-made starters.' : 'Nothing here right now.',
          actions: can('templates.manage') ? [btn('Create New Template', { kind: 'primary', onClick: () => editor(null, load) }), btn('Sync Templates', { onClick: sync }), btn('Browse examples', { onClick: () => { st.tab = 'EXAMPLES'; load(); } })] : [] })));
    };
    mount(box, h('div', { class: 'tabs bar' }, h('div', { class: 'row wrap grow' }, tabsDef.map(([k, l]) => h('button', { class: `tab ${st.tab === k ? 'active' : ''}`, onClick: () => { st.tab = k; load(); } }, l))),
      can('templates.manage') ? h('div', { class: 'row' }, btn('Create New Template', { kind: 'primary', onClick: () => editor(null, load) }), btn('Sync Templates', { kind: 'primary', onClick: sync })) : null), body);
    draw();
  }
  await load();
}

function testSend(t) {
  const to = input({ placeholder: 'Phone with country code' }), vals = Array.from({ length: t.variables }, (_, i) => t.sample_values[i] || '');
  openModal({ title: `Send test: ${t.name}`, body: h('div', {}, notice('info', 'Sends this template to one number. Counts toward your message usage.'), h('div', { class: 'mt' }), field('Send to', to), vals.map((v, i) => field(`Value for {{${i + 1}}}`, input({ value: v, onInput: (e) => (vals[i] = e.target.value) })))),
    actions: [{ label: 'Cancel' }, { label: 'Send', primary: true, onClick: async () => { const r = await post(`/api/templates/${t.id}/send-test`, { to: to.value, vars: vals }); toast(r.message.status === 'failed' ? `Failed: ${r.message.error}` : `Message ${r.message.status}. Check Message Logs`, r.message.status === 'failed' ? 'err' : 'ok'); } }] });
}

function editor(t, done) {
  const isEdit = !!t?.id;
  const m = { name: t?.name || '', category: t?.category || 'MARKETING', language: t?.language || 'en', header_type: t?.header_type || 'NONE', header_text: t?.header_text || '', header_media_url: t?.header_media_url || '', body: t?.body || '', footer: t?.footer || '', buttons: (t?.buttons || []).map((b) => ({ ...b })), sample_values: t?.sample_values ? [...t.sample_values] : [] };
  const prev = h('div'), samples = h('div'), btns = h('div', { class: 'col' }), mediaBox = h('div');
  const nameIn = input({ value: m.name, placeholder: 'e.g. order_confirmation', disabled: isEdit && false, onInput: () => { m.name = nameIn.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'); nameIn.value = m.name; } });
  const cat = select([['MARKETING', 'Marketing'], ['UTILITY', 'Utility'], ['AUTHENTICATION', 'Authentication']], m.category, { onChange: () => (m.category = cat.value) });
  const lang = select([['en', 'English'], ['en_US', 'English (US)'], ['hi', 'Hindi'], ['gu', 'Gujarati'], ['mr', 'Marathi'], ['ta', 'Tamil'], ['te', 'Telugu'], ['bn', 'Bengali']], m.language, { disabled: isEdit, onChange: () => (m.language = lang.value) });
  const ht = select([['NONE', 'None'], ['TEXT', 'Text'], ['IMAGE', 'Image'], ['VIDEO', 'Video'], ['DOCUMENT', 'Document']], m.header_type, { onChange: () => { m.header_type = ht.value; drawMedia(); paint(); } });
  const body = textarea({ value: m.body, rows: 5, placeholder: 'Hi {{1}}, your order {{2}} is confirmed.', onInput: () => { m.body = body.value; drawSamples(); paint(); } });
  const footer = input({ value: m.footer, maxlength: 60, placeholder: 'Optional footer, e.g. Reply STOP to opt out', onInput: () => { m.footer = footer.value; paint(); } });
  const count = (s) => { const x = String(s).match(/\{\{(\d+)\}\}/g) || []; return x.length ? Math.max(...x.map((v) => +v.replace(/\D/g, ''))) : 0; };
  function drawSamples() {
    const n = count(m.body); m.sample_values.length = n; for (let i = 0; i < n; i++) m.sample_values[i] ||= '';
    mount(samples, n ? h('div', {}, h('div', { class: 'lbl' }, 'Sample values (Meta needs examples for each variable)'), h('div', { class: 'grid g3' }, m.sample_values.map((v, i) => field(`{{${i + 1}}}`, input({ value: v, onInput: (e) => { m.sample_values[i] = e.target.value; paint(); } }))))) : null);
  }
  function drawMedia() {
    mount(mediaBox, m.header_type === 'TEXT' ? field('Header text', input({ value: m.header_text, maxlength: 60, onInput: (e) => { m.header_text = e.target.value; paint(); } }))
      : ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(m.header_type) ? mediaField({ label: `Header ${m.header_type.toLowerCase()}`, value: m.header_media_url, accept: m.header_type === 'IMAGE' ? 'image/png,image/jpeg' : m.header_type === 'VIDEO' ? 'video/mp4' : 'application/pdf', kind: m.header_type === 'IMAGE' ? 'image' : 'file', onChange: (v) => { m.header_media_url = v; paint(); }, hint: 'Upload a file or paste a public URL. Meta uses it as the sample; campaigns send it as the header.' }) : null);
  }
  function drawButtons() {
    mount(btns, m.buttons.map((b, i) => h('div', { class: 'row wrap' }, select([['QUICK_REPLY', 'Quick reply'], ['URL', 'Website URL'], ['PHONE_NUMBER', 'Call phone']], b.type, { style: { width: '150px' }, onChange: (e) => { b.type = e.target.value; drawButtons(); paint(); } }),
      input({ value: b.text || '', maxlength: 25, placeholder: 'Button text', style: { width: '160px' }, onInput: (e) => { b.text = e.target.value; paint(); } }),
      b.type === 'URL' ? input({ value: b.url || '', placeholder: 'https://…', onInput: (e) => (b.url = e.target.value) }) : null, b.type === 'PHONE_NUMBER' ? input({ value: b.phone_number || '', placeholder: '+919876543210', onInput: (e) => (b.phone_number = e.target.value) }) : null,
      btn('', { icon: 'x', kind: 'icon ghost', aria: 'Remove button', onClick: () => { m.buttons.splice(i, 1); drawButtons(); paint(); } }))));
  }
  const paint = () => mount(prev, waPreview(m, m.sample_values));
  drawSamples(); drawMedia(); drawButtons(); paint();
  const save = (submit) => async () => {
    const payload = { ...m, buttons: m.buttons.filter((b) => b.text), submit };
    if (isEdit) { await put(`/api/templates/${t.id}`, payload); if (submit) await post(`/api/templates/${t.id}/submit`); toast(submit ? 'Updated and submitted' : 'Draft updated', 'ok'); }
    else { const r = await post('/api/templates', payload); toast(r.warning || (submit ? `Submitted to Meta: ${r.status}` : 'Saved as draft'), r.warning ? 'err' : 'ok'); }
    done();
  };
  openModal({ title: isEdit ? 'Edit template' : 'Create message template', size: 'xl',
    body: h('div', { class: 'grid split-modal' }, h('div', {},
      h('div', { class: 'grid g3' }, field('Template name', nameIn, { hint: 'lowercase_with_underscores' }), field('Category', cat), field('Language', lang)),
      field('Header (optional)', ht), mediaBox, field('Body', body, { hint: 'Use {{1}}, {{2}} for variables. Max 1024 characters. Cannot start or end with a variable.' }), samples, field('Footer (optional)', footer),
      h('div', { class: 'field' }, h('div', { class: 'row' }, h('label', {}, 'Buttons (optional)'), btn('Add button', { size: 'sm', icon: 'plus', onClick: () => { if (m.buttons.length >= 10) return toast('Maximum 10 buttons', 'err'); m.buttons.push({ type: 'QUICK_REPLY', text: '' }); drawButtons(); } })), btns)),
      h('div', {}, h('div', { class: 'lbl', style: { marginBottom: '6px' } }, 'Preview'), prev, notice('info', 'Submitting sends the template to Meta for review. Until it is APPROVED you cannot use it in campaigns.'))),
    actions: [{ label: 'Cancel' }, { label: 'Save as draft', onClick: save(false) }, { label: 'Submit to Meta', primary: true, onClick: save(true) }] });
  void AppS; void num;
}
