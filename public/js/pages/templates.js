import { get, post, put, del } from '../api.js';
import { can, navigate, S as AppS } from '../state.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, statusBadge, badge, pills, notice, cap, fmtDate, mediaField, num } from '../ui.js';

const st = { tab: 'ALL', industry: 'All', filter: 'g:trending', q: '' };
let view = null; // { el, head, box }: lets the full-page editor hand control back to the list
const fill = (t, vals = []) => String(t || '').replace(/\{\{(\d+)\}\}/g, (_, n) => vals[n - 1] || `{{${n}}}`);

/** WhatsApp text styling for previews: *bold* _italic_ ~strike~ ```mono``` */
// A template you just submitted shows "Preparing" for 5 seconds, then "In review" (Meta's PENDING status).
const PREP_MS = 5000, prepKey = (id) => `bsa.tplprep.${id}`;
const markPrep = (id) => { if (id) sessionStorage.setItem(prepKey(id), String(Date.now())); };
const prepLeft = (t) => (t.status === 'PENDING' ? PREP_MS - (Date.now() - (Number(sessionStorage.getItem(prepKey(t.id))) || 0)) : 0);
const tplBadge = (t) => (t.status !== 'PENDING' ? statusBadge(t.status) : prepLeft(t) > 0 ? badge('Preparing…', 'info') : badge('In review', 'warn'));
const STATUS_WORD = { PENDING: 'in review', APPROVED: 'approved', REJECTED: 'rejected', DRAFT: 'draft' };

export function waFormat(text) {
  const out = [], s = String(text ?? '');
  const re = /```([\s\S]+?)```|\*([^\s*](?:[^*\n]*[^\s*])?)\*|_([^\s_](?:[^_\n]*[^\s_])?)_|~([^\s~](?:[^~\n]*[^\s~])?)~/g;
  let i = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > i) out.push(s.slice(i, m.index));
    out.push(m[1] != null ? h('code', {}, m[1]) : m[2] != null ? h('b', {}, waFormat(m[2])) : m[3] != null ? h('i', {}, waFormat(m[3])) : h('s', {}, waFormat(m[4])));
    i = m.index + m[0].length;
  }
  if (i < s.length) out.push(s.slice(i));
  return out;
}

export function waPreview(t, vals = []) {
  const head = t.header_type === 'TEXT' ? h('b', {}, fill(t.header_text, vals)) : ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_type) ? (t.header_media_url && t.header_type === 'IMAGE' ? h('img', { src: t.header_media_url, alt: '' }) : h('div', { class: 'small muted', style: { background: '#f0f0f0', padding: '18px', borderRadius: '4px', textAlign: 'center', marginBottom: '4px' } }, `${cap(t.header_type.toLowerCase())} header`)) : null;
  return h('div', { class: 'wa-preview' }, h('div', { class: 'bubble' }, head, h('div', { class: 'wa-body' }, (t.body ? waFormat(fill(t.body, vals)) : null) || h('span', { class: 'muted' }, 'Your message appears here')), t.footer ? h('div', { class: 'small muted', style: { marginTop: '4px' } }, t.footer) : null),
    (t.buttons || []).filter((b) => b.text).map((b) => h('div', { class: 'wa-btn' }, b.type === 'URL' ? '↗ ' : b.type === 'PHONE_NUMBER' ? '☎ ' : '↩ ', b.text)));
}

export default async function render({ el }) {
  const box = h('div');
  const head = pageHead({ title: 'Message Templates', subtitle: 'WhatsApp only lets you start conversations with Meta-approved templates. Approval usually takes 24–48 hours.', tutorial: 'templates' });
  view = { el, head, box };
  mount(el, head, box);
  async function sync() { const r = await post('/api/templates/sync'); toast((r.added || r.updated ? `Synced: ${r.added} new, ${r.updated} updated, ${r.approved} approved` : 'Already up to date') + (r.hidden ? ` · ${r.hidden} template(s) you removed stay hidden` : ''), 'ok'); load(); }
  async function load() {
    mount(box, loading());
    const [{ templates, counts }, ex] = await Promise.all([get('/api/templates'), get('/api/templates/examples')]);
    const tabsDef = [['EXAMPLES', 'Example Templates'], ['ALL', `All (${templates.length})`], ['PENDING', `In review (${counts.PENDING || 0})`], ['APPROVED', `Approved (${counts.APPROVED || 0})`], ['REJECTED', `Rejected (${counts.REJECTED || 0})`], ['DRAFT', `Drafts (${counts.DRAFT || 0})`]];
    const body = h('div');
    const draw = () => {
      if (st.tab === 'EXAMPLES') {
        const f = st.filter || 'g:trending', [kind, key] = f.split(':');
        const items = ex.examples.filter((e) => (kind === 'g' ? e.groups.includes(key) : e.industries.includes(key)) && (!st.q || `${e.title} ${e.body}`.toLowerCase().includes(st.q.toLowerCase())));
        const opt = (k, label, n) => h('button', { type: 'button', class: `ex-opt${f === k ? ' on' : ''}`, onClick: () => { st.filter = k; draw(); } }, h('span', {}, label), n != null ? h('small', {}, String(n)) : null);
        const count = (kk, kd) => ex.examples.filter((e) => (kk === 'g' ? e.groups : e.industries).includes(kd)).length;
        const search = input({ placeholder: 'Search templates', value: st.q || '', 'aria-label': 'Search templates', onInput: (e) => { st.q = e.target.value; clearTimeout(st.qt); st.qt = setTimeout(draw, 250); } });
        return mount(body, h('div', { class: 'ex-layout' },
          h('aside', { class: 'ex-filters' }, h('h3', {}, 'Filters'), ex.groups.map((g) => opt(`g:${g.key}`, g.label, count('g', g.key))), h('div', { class: 'ex-sep' }), h('div', { class: 'ex-cap' }, 'INDUSTRY'), ex.industries.filter((x) => x.key !== 'general' && count('i', x.key)).map((x) => opt(`i:${x.key}`, x.label, count('i', x.key)))),
          h('section', {}, h('div', { class: 'ex-search' }, search, h('span', { class: 'muted small' }, `${items.length} template${items.length === 1 ? '' : 's'}`)),
            items.length ? h('div', { class: 'ex-grid' }, items.map((e) => h('article', { class: 'ex-card' }, h('div', { class: 'ex-tile' }, waPreview({ ...e, header_type: e.header_type || 'NONE' }, e.sample_values)),
              h('h4', {}, e.title), btn('Edit & Use Template', { kind: 'primary', disabled: !can('templates.manage'), onClick: () => editor({ ...e, id: null }, load) })))) : h('div', { class: 'card' }, empty({ title: 'No templates here', text: 'Try another filter or clear your search.' })))));
      }
      const list = templates.filter((t) => st.tab === 'ALL' || t.status === st.tab);
      clearTimeout(st.prepTimer); const left = Math.max(0, ...templates.map(prepLeft)); if (left > 0) st.prepTimer = setTimeout(() => { if (document.body.contains(body)) draw(); }, left + 60);
      mount(body, list.length ? h('div', { class: 'grid g3 tpl-cards' }, list.map((t) => h('div', { class: 'example' },
        h('div', { class: 'row' }, h('b', { class: 'grow mono' }, t.name), tplBadge(t)), h('div', { class: 'small muted' }, `${t.category} · ${t.language} · ${t.variables} variable(s) · ${fmtDate(t.created_at)}`),
        waPreview(t, t.sample_values), t.rejection_reason ? notice('bad', h('b', {}, 'Rejected: '), t.rejection_reason) : null,
        h('div', { class: 'row wrap' }, can('templates.manage') && ['DRAFT', 'REJECTED'].includes(t.status) ? [btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editor(t, load) }), btn('Submit to Meta', { size: 'sm', kind: 'primary', onClick: async () => { const r = await post(`/api/templates/${t.id}/submit`); if (r.status === 'PENDING') markPrep(t.id); toast(r.warning || (r.status === 'PENDING' ? 'Submitted to Meta. It is now in review (usually 24–48 hours).' : `Submitted: ${r.status}`), r.warning ? 'err' : 'ok'); load(); } })] : null,
          t.status === 'APPROVED' && can('templates.manage') ? btn('Send test', { size: 'sm', icon: 'send', onClick: () => testSend(t) }) : null,
          t.status === 'APPROVED' && can('campaigns.manage') ? btn('Use in campaign', { size: 'sm', onClick: () => { sessionStorage.setItem('bsa.tpl', t.id); navigate('/campaigns'); } }) : null,
          can('templates.manage') ? btn('', { size: 'sm', icon: 'trash', kind: 'icon danger', aria: `Delete ${t.name}`, onClick: async () => { if (await confirmDialog({ title: 'Delete template', message: `Delete "${t.name}"? ${t.meta_template_id ? 'It will also be removed from Meta.' : ''}`, confirmLabel: 'Delete', danger: true })) { try { await del(`/api/templates/${t.id}`); toast('Template deleted', 'ok'); load(); } catch (e) { if (e.details?.code !== 'META_DELETE_FAILED') throw e; if (await confirmDialog({ title: 'Meta could not delete it', message: `${e.message}\n\nRemove it from this list anyway? It may stay on your Meta account.`, confirmLabel: 'Remove from list', danger: true })) { await del(`/api/templates/${t.id}?local=1`); toast('Removed from your list', 'ok'); load(); } } } } }) : null)))) :
        h('div', { class: 'card' }, empty({ title: st.tab === 'ALL' ? 'No templates yet' : `No ${STATUS_WORD[st.tab] || st.tab.toLowerCase()} templates`, text: st.tab === 'ALL' || st.tab === 'APPROVED' ? 'Use Sync Templates to pull existing ones from Meta, or create your first template. Example Templates has ready-made starters.' : 'Nothing here right now.',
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


/* ---------------------------------------------------------------- template editor (full page) */
const LANGS = [['en_US', 'English (US)'], ['en', 'English'], ['en_GB', 'English (UK)'], ['hi', 'Hindi'], ['gu', 'Gujarati'], ['mr', 'Marathi'], ['ta', 'Tamil'], ['te', 'Telugu'], ['bn', 'Bengali'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['pa', 'Punjabi'], ['ur', 'Urdu'], ['es', 'Spanish'], ['ar', 'Arabic']];
const CODES = [['91', 'India (+91)'], ['1', 'USA / Canada (+1)'], ['44', 'UK (+44)'], ['971', 'UAE (+971)'], ['966', 'Saudi Arabia (+966)'], ['65', 'Singapore (+65)'], ['61', 'Australia (+61)'], ['880', 'Bangladesh (+880)'], ['977', 'Nepal (+977)'], ['94', 'Sri Lanka (+94)'], ['92', 'Pakistan (+92)'], ['49', 'Germany (+49)'], ['33', 'France (+33)']];
const EMOJI = ['😊', '😀', '😍', '🙏', '👍', '👋', '🎉', '🔥', '✨', '❤️', '✅', '⭐', '🎁', '💰', '📦', '🚚', '📞', '📍', '⏰', '👉', '❗', '🛍️', '💯', '🙌'];
const TYPES = [['TEXT_ONLY', 'Text'], ['TEXT_HEADER', 'Text with header'], ['IMAGE', 'Image'], ['VIDEO', 'Video'], ['DOCUMENT', 'Document']];
const MAX_BODY = 1024;

/** Turns copied rich text (bold / italic / strike / line breaks) into WhatsApp markup so nothing is lost or shifted. */
export function htmlToWa(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const mark = (s, m) => { const t = s.trim(); if (!t || /\n/.test(t)) return s; const lead = s.slice(0, s.indexOf(t)); return lead + m + t + m + s.slice(lead.length + t.length); };
  const BLOCK = new Set(['p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote']);
  const walk = (n, c) => {
    if (n.nodeType === 3) return n.nodeValue.replace(/[\r\n]+/g, ' ');
    if (n.nodeType !== 1) return '';
    const tag = n.tagName.toLowerCase();
    if (['script', 'style', 'meta', 'head', 'title', 'link'].includes(tag)) return '';
    if (tag === 'br') return '\n';
    const sty = n.style || {};
    const bold = !c.b && (tag === 'b' || tag === 'strong' || /^(bold|[6-9]00)$/.test(sty.fontWeight || ''));
    const ital = !c.i && (tag === 'i' || tag === 'em' || sty.fontStyle === 'italic');
    const strike = !c.s && (['s', 'strike', 'del'].includes(tag) || /line-through/.test(sty.textDecoration || ''));
    const next = { b: c.b || bold, i: c.i || ital, s: c.s || strike };
    let inner = [...n.childNodes].map((k) => walk(k, next)).join('');
    if (bold) inner = mark(inner, '*'); if (ital) inner = mark(inner, '_'); if (strike) inner = mark(inner, '~');
    if (tag === 'li') inner = '• ' + inner;
    if (BLOCK.has(tag)) inner += '\n';
    return inner;
  };
  return walk(doc.body, {}).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

/** Bold / italic / strike / mono around the selection (toggles off if already applied). */
export function wrapSel(ta, mk) {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  let sel = value.slice(a, b), pre = value.slice(0, a), post = value.slice(b), s0 = a, e0 = b, out;
  if (sel.length >= mk.length * 2 && sel.startsWith(mk) && sel.endsWith(mk)) { out = sel.slice(mk.length, -mk.length); s0 = a; e0 = a + out.length; }
  else if (pre.endsWith(mk) && post.startsWith(mk)) { pre = pre.slice(0, -mk.length); post = post.slice(mk.length); out = sel; s0 = a - mk.length; e0 = s0 + sel.length; }
  else {
    const t = sel.trim() || 'text', lead = sel ? sel.slice(0, sel.indexOf(sel.trim() || ' ')) : '', trail = sel ? sel.slice(lead.length + sel.trim().length) : '';
    out = lead + mk + t + mk + trail; s0 = a + lead.length + mk.length; e0 = s0 + t.length;
  }
  ta.value = pre + out + post; ta.setSelectionRange(s0, e0); ta.focus(); ta.dispatchEvent(new Event('input'));
}
export function insertAt(ta, text) {
  const a = ta.selectionStart, b = ta.selectionEnd;
  ta.value = ta.value.slice(0, a) + text + ta.value.slice(b);
  const pos = a + text.length; ta.setSelectionRange(pos, pos); ta.focus(); ta.dispatchEvent(new Event('input'));
}

function editor(t, load) {
  const pg = view.el, isEdit = !!t?.id;
  const typeOf = (ht) => (ht === 'TEXT' ? 'TEXT_HEADER' : ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(ht) ? ht : 'TEXT_ONLY');
  const splitPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); const c = CODES.map(([x]) => x).sort((x, y) => y.length - x.length).find((x) => d.startsWith(x)) || '91'; return { cc: c, num: d.slice(c.length) }; };
  const m = {
    name: t?.name || '', category: t?.category || 'MARKETING', language: t?.language || 'en_US', type: typeOf(t?.header_type), header_text: t?.header_text || '', header_media_url: t?.header_media_url || '',
    body: t?.body || '', footer: t?.footer || '', sample_values: [...(t?.sample_values || [])],
    buttons: (t?.buttons || []).map((b) => ({ ...b, ...(b.type === 'PHONE_NUMBER' ? splitPhone(b.phone_number) : {}) })),
  };
  let mode = !m.buttons.length ? 'none' : m.buttons.every((b) => b.type === 'QUICK_REPLY') ? 'qr' : m.buttons.some((b) => b.type === 'QUICK_REPLY') ? 'all' : 'cta';
  const headerType = () => (m.type === 'TEXT_HEADER' ? 'TEXT' : ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(m.type) ? m.type : 'NONE');
  const view_ = () => ({ ...m, header_type: headerType() });

  const prev = h('div'), samples = h('div'), mediaBox = h('div'), btnBox = h('div', { class: 'col' }), counter = h('div', { class: 'tpl-count' });
  const paint = () => mount(prev, waPreview(view_(), m.sample_values));
  const nvars = () => { const x = String(m.body).match(/\{\{(\d+)\}\}/g) || []; return x.length ? Math.max(...x.map((v) => +v.replace(/\D/g, ''))) : 0; };

  const nameIn = input({ value: m.name, placeholder: 'e.g. first_message_offer', onInput: () => { m.name = nameIn.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'); nameIn.value = m.name; } });
  const cat = select([['MARKETING', 'Marketing'], ['UTILITY', 'Utility'], ['AUTHENTICATION', 'Authentication']], m.category, { onChange: () => (m.category = cat.value) });
  const lang = select(LANGS, m.language, { disabled: isEdit, onChange: () => (m.language = lang.value) });
  const type = select(TYPES, m.type, { onChange: () => { m.type = type.value; drawMedia(); paint(); } });
  const body = textarea({ value: m.body, rows: 7, class: 'input tpl-body', placeholder: 'Write your message here. Use the toolbar for bold, italic and variables.', onInput: () => { m.body = body.value; drawCount(); drawSamples(); paint(); } });
  const footer = input({ value: m.footer, maxlength: 60, placeholder: 'Optional footer, e.g. Reply STOP to unsubscribe', onInput: () => { m.footer = footer.value; paint(); } });

  // paste keeps layout: rich text becomes WhatsApp markup, plain text is inserted exactly as copied
  body.addEventListener('paste', (e) => {
    const cd = e.clipboardData; if (!cd) return;
    const html = cd.getData('text/html'), plain = cd.getData('text/plain');
    let text = plain;
    if (html && /<(b|strong|i|em|s|strike|del|br|p|div|li)[\s>]/i.test(html)) { try { text = htmlToWa(html) || plain; } catch { text = plain; } }
    if (!text) return;
    e.preventDefault(); insertAt(body, text.replace(/\r\n?/g, '\n'));
  });
  body.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); wrapSel(body, '*'); } else if (k === 'i') { e.preventDefault(); wrapSel(body, '_'); }
  });

  const emojiPop = h('div', { class: 'emoji-pop hidden' }, EMOJI.map((x) => h('button', { type: 'button', onClick: () => { insertAt(body, x); emojiPop.classList.add('hidden'); } }, x)));
  const tb = (label, title, fn, cls = '') => h('button', { type: 'button', class: `tb ${cls}`, title, 'aria-label': title, onMousedown: (e) => e.preventDefault(), onClick: fn }, label);
  const toolbar = h('div', { class: 'tpl-tools' },
    tb(h('b', {}, 'B'), 'Bold (Ctrl/Cmd+B)', () => wrapSel(body, '*')), tb(h('i', {}, 'I'), 'Italic (Ctrl/Cmd+I)', () => wrapSel(body, '_')), tb(h('s', {}, 'S'), 'Strikethrough', () => wrapSel(body, '~')),
    tb('</>', 'Monospace', () => wrapSel(body, '```'), 'mono'), tb('😊', 'Add emoji', () => emojiPop.classList.toggle('hidden')),
    tb('{{ }} Add variable', 'Insert the next variable', () => { insertAt(body, `{{${nvars() + 1}}}`); }, 'wide'), emojiPop);

  function drawCount() {
    const n = [...m.body].length, emojis = (m.body.match(/\p{Extended_Pictographic}/gu) || []).length, vars = new Set(m.body.match(/\{\{\d+\}\}/g) || []).size;
    counter.className = `tpl-count${n > MAX_BODY || emojis > 10 || vars > 20 ? ' over' : ''}`;
    mount(counter, h('span', {}, `${emojis}/10 emojis · ${vars}/20 variables`), h('b', {}, `${n}/${MAX_BODY}`));
  }
  function drawSamples() {
    const n = nvars(); m.sample_values.length = n; for (let i = 0; i < n; i++) m.sample_values[i] ||= '';
    mount(samples, n ? h('div', { class: 'tpl-samples' }, h('h3', {}, 'Preview with example data'), h('p', { class: 'hint' }, 'Meta needs an example for every variable. You can change the real values when you send.'),
      h('div', { class: 'grid g3' }, m.sample_values.map((v, i) => field(`{{${i + 1}}}`, input({ value: v, onInput: (e) => { m.sample_values[i] = e.target.value; paint(); } }))))) : null);
  }
  function drawMedia() {
    mount(mediaBox, m.type === 'TEXT_HEADER' ? field('Header text', input({ value: m.header_text, maxlength: 60, placeholder: 'Up to 60 characters', onInput: (e) => { m.header_text = e.target.value; paint(); } }))
      : ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(m.type) ? mediaField({ label: `Sample ${m.type.toLowerCase()} for Meta review`, value: m.header_media_url, accept: m.type === 'IMAGE' ? 'image/png,image/jpeg' : m.type === 'VIDEO' ? 'video/mp4' : 'application/pdf', kind: m.type === 'IMAGE' ? 'image' : 'file', onChange: (v) => { m.header_media_url = v; paint(); } }) : null);
  }

  /* buttons & quick replies */
  const cta = () => m.buttons.filter((b) => b.type !== 'QUICK_REPLY'), qrs = () => m.buttons.filter((b) => b.type === 'QUICK_REPLY');
  const setPhone = (b) => { b.phone_number = b.num ? `+${b.cc}${String(b.num).replace(/\D/g, '')}` : ''; };
  function drawButtons() {
    const rows = [];
    if (mode === 'cta' || mode === 'all') {
      if (mode === 'all') rows.push(h('h4', {}, 'Call to action'));
      cta().forEach((b) => rows.push(h('div', { class: 'tpl-btn' },
        h('div', { class: 'grid g3' },
          field('Action type', select([['URL', 'URL'], ['PHONE_NUMBER', 'Phone number']], b.type, { onChange: (e) => { b.type = e.target.value; if (b.type === 'PHONE_NUMBER') { b.cc ||= '91'; b.num ||= ''; } drawButtons(); paint(); } })),
          field('Button title', input({ value: b.text || '', maxlength: 25, placeholder: 'e.g. Buy now', onInput: (e) => { b.text = e.target.value; paint(); } })),
          b.type === 'PHONE_NUMBER' ? field('Country code', select(CODES, b.cc || '91', { onChange: (e) => { b.cc = e.target.value; setPhone(b); } })) : h('div')),
        b.type === 'PHONE_NUMBER' ? field('Button value (phone number)', input({ value: b.num || '', inputmode: 'tel', placeholder: '9876543210', onInput: (e) => { b.num = e.target.value.replace(/\D/g, ''); e.target.value = b.num; setPhone(b); } }))
          : field('Button value (URL)', input({ value: b.url || '', placeholder: 'https://example.com', onInput: (e) => (b.url = e.target.value) }), { hint: 'Put {{1}} at the end for a dynamic part, e.g. https://shop.com/order/{{1}}' }),
        btn('', { icon: 'trash', kind: 'icon ghost danger', aria: 'Remove button', onClick: () => { m.buttons.splice(m.buttons.indexOf(b), 1); drawButtons(); paint(); } }))));
      rows.push(btn('Call to action', { icon: 'plus', onClick: () => { if (cta().length >= 3) return toast('You can add up to 3 call-to-action buttons', 'err'); m.buttons.push({ type: 'URL', text: '', url: '' }); drawButtons(); } }));
    }
    if (mode === 'qr' || mode === 'all') {
      if (mode === 'all') rows.push(h('h4', { style: { marginTop: '14px' } }, 'Quick replies'));
      qrs().forEach((b) => rows.push(h('div', { class: 'row tpl-qr' }, input({ value: b.text || '', maxlength: 25, placeholder: 'Quick reply text (max 25 characters)', onInput: (e) => { b.text = e.target.value; paint(); } }),
        btn('', { icon: 'trash', kind: 'icon ghost danger', aria: 'Remove quick reply', onClick: () => { m.buttons.splice(m.buttons.indexOf(b), 1); drawButtons(); paint(); } }))));
      rows.push(btn('Quick reply', { icon: 'plus', onClick: () => { if (qrs().length >= 3) return toast('You can add up to 3 quick replies', 'err'); m.buttons.push({ type: 'QUICK_REPLY', text: '' }); drawButtons(); } }));
    }
    mount(btnBox, rows);
  }
  const radio = (key, label) => h('label', { class: 'tpl-radio' }, h('input', { type: 'radio', name: 'tplbtn', checked: mode === key, onChange: () => {
    mode = key;
    if (key === 'none') m.buttons = []; else if (key === 'cta') m.buttons = cta(); else if (key === 'qr') m.buttons = qrs();
    if (key === 'cta' && !m.buttons.length) m.buttons.push({ type: 'URL', text: '', url: '' });
    if (key === 'qr' && !m.buttons.length) m.buttons.push({ type: 'QUICK_REPLY', text: '' });
    drawButtons(); paint();
  } }), label);

  async function save(submit) {
    const buttons = m.buttons.filter((b) => b.text).map((b) => { const o = { ...b }; if (o.type === 'PHONE_NUMBER') { setPhone(b); o.phone_number = b.phone_number; } delete o.cc; delete o.num; return o; });
    const payload = { ...view_(), buttons, submit };
    delete payload.type;
    try {
      if (isEdit) { await put(`/api/templates/${t.id}`, payload); if (submit) { const sr = await post(`/api/templates/${t.id}/submit`); if (sr.status === 'PENDING') markPrep(t.id); } toast(submit ? 'Updated and submitted. It is now in review.' : 'Draft updated', 'ok'); }
      else { const r = await post('/api/templates', payload); if (submit && r.status === 'PENDING') markPrep(r.id); toast(r.warning || (submit ? (r.status === 'PENDING' ? 'Submitted to Meta. It is now in review (usually 24–48 hours).' : `Submitted to Meta: ${r.status}`) : 'Saved as draft'), r.warning ? 'err' : 'ok'); }
      back();
    } catch (e) { toast(e.message, 'err'); }
  }
  const back = () => { mount(view.el, view.head, view.box); load(); };

  drawCount(); drawSamples(); drawMedia(); drawButtons(); paint();
  mount(pg, h('div', { class: 'tpl-page card' },
    h('div', { class: 'tpl-top' }, h('button', { class: 'tpl-back', type: 'button', 'aria-label': 'Back to templates', onClick: back }, icon('back')), h('h2', {}, isEdit ? 'Edit WhatsApp Message Template' : 'Create a WhatsApp Message Template')),
    h('div', { class: 'tpl-grid' },
      h('div', { class: 'tpl-form' },
        h('div', { class: 'grid g2' }, field('Template category', cat), field('Template language', lang)),
        field('Template name', nameIn, { hint: 'Only lowercase letters, numbers and underscores. A space becomes “_”. e.g. first_message1' }),
        field('Template type', type, { hint: 'Your template type should fall under one of these categories' }), mediaBox,
        h('div', { class: 'field' }, h('label', {}, 'Write your message'), toolbar, body, counter,
          h('div', { class: 'hint' }, 'Select text and use B / I / S to format. You can also type *bold*, _italic_, ~strikethrough~ or ```monospace```. Pasting keeps your line breaks and formatting. e.g. Hello {{1}}, your code will expire in {{2}} mins.')),
        samples, field('Footer (optional)', footer, { hint: 'Up to 60 characters are allowed.' }),
        h('div', { class: 'field' }, h('h3', {}, 'Buttons & quick replies'), h('p', { class: 'hint' }, 'Add a phone number or URL button, or quick replies. Maximum 25 characters in a button title.'),
          h('div', { class: 'tpl-radios' }, radio('none', 'None'), radio('cta', 'Call to actions'), radio('qr', 'Quick replies'), radio('all', 'All')), btnBox),
        h('div', { class: 'row wrap mt' }, btn('Submit to Meta for Approval', { kind: 'primary', onClick: () => save(true) }), btn('Save as draft', { onClick: () => save(false) }), btn('Cancel', { kind: 'ghost', onClick: back }))),
      h('aside', { class: 'tpl-side' }, h('h3', {}, 'Live Preview'), h('div', { class: 'tpl-phone' }, prev), notice('info', 'Disclaimer: this is a visual representation. The actual message may look slightly different on WhatsApp. Until Meta approves the template you cannot use it in campaigns.')))));
  window.scrollTo({ top: 0 });
  void AppS; void num; void textarea;
}
