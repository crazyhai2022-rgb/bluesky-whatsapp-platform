// Admin → Website: pages, navigation & footer, blog and contact messages for the public site at "/".
import { get, post, put, del } from '../api.js';
import { renderMarkup } from '../markup.js';
import { h, mount, icon, btn, input, textarea, select, field, toggle, toast, openModal, confirmDialog, empty, loading, badge, notice, mediaField, tabs, fmtDate, fmtDateTime, cap } from '../ui.js';

let tab = 'pages';
const ICONS = ['broadcast', 'bot', 'users', 'chart', 'file', 'userplus', 'grid', 'plug', 'zap', 'send', 'chat', 'message', 'shield', 'card', 'cart', 'qr', 'globe', 'star', 'mail', 'phone', 'tag', 'key', 'clock', 'sparkles'];
const MARKUP_HELP = 'Formatting: "## Heading", "### Sub-heading", "- bullet", "**bold**", "[link text](https://…)", a blank line starts a new paragraph.';

/* ---------- schema-driven editor for home-page sections ---------- */
const T = (key, label, extra = {}) => ({ key, label, type: 'text', ...extra });
const A = (key, label, extra = {}) => ({ key, label, type: 'area', ...extra });
const LK = (key, label) => ({ key, label, type: 'text', hint: 'Use /page, #section, https://…, mailto:, tel: or @whatsapp' });
const SL = (key, label, hint) => ({ key, label, type: 'strlist', hint: hint || 'One per line' });
const OL = (key, label, fields, blank) => ({ key, label, type: 'objlist', fields, blank });
const SCHEMA = {
  hero: ['Hero (top of page)', [T('badge', 'Small badge', { hint: 'e.g. NEW' }), T('pill', 'Label above headline'), T('title', 'Headline'), A('subtitle', 'Sub-headline'), T('primary_label', 'Main button text'), LK('primary_link', 'Main button link'), T('secondary_label', 'Second button text'), LK('secondary_link', 'Second button link'), SL('chips', 'Highlights under the buttons'), T('demo_name', 'Chat demo: business name'), T('demo_status', 'Chat demo: status'),
    OL('demo_messages', 'Chat demo messages', [{ key: 'from', label: 'From', type: 'select', options: ['user', 'bot'] }, A('text', 'Message'), T('time', 'Time'), { key: 'buttons', label: 'Quick-reply buttons', type: 'csv', hint: 'Comma separated' }], { from: 'bot', text: '', time: '' }), OL('demo_badges', 'Floating stat badges (two)', [T('value', 'Value'), T('label', 'Label')], { value: '', label: '' })]],
  stats: ['Numbers strip', [OL('items', 'Numbers', [T('value', 'Value'), T('label', 'Label')], { value: '', label: '' })]],
  integrations: ['Integrations strip', [T('title', 'Heading'), SL('items', 'Names')]],
  features: ['Features grid', [T('eyebrow', 'Small label'), T('title', 'Heading'), A('subtitle', 'Sub-heading'), OL('items', 'Features', [{ key: 'icon', label: 'Icon', type: 'select', options: ICONS }, T('title', 'Title'), A('text', 'Text')], { icon: 'zap', title: '', text: '' })]],
  steps: ['How it works (steps)', [T('eyebrow', 'Small label'), T('title', 'Heading'), OL('items', 'Steps', [T('title', 'Title'), A('text', 'Text')], { title: '', text: '' })]],
  showcase: ['Feature showcase with dashboard preview', [T('eyebrow', 'Small label'), T('title', 'Heading'), A('text', 'Text'), SL('bullets', 'Bullet points'), T('panel_title', 'Preview panel title'), T('panel_note', 'Preview panel note'), OL('metrics', 'Preview numbers (sample data)', [T('label', 'Label'), T('value', 'Value'), T('delta', 'Change')], { label: '', value: '', delta: '' })]],
  pricing: ['Pricing (plans come from Plans & Pricing)', [T('eyebrow', 'Small label'), T('title', 'Heading'), A('subtitle', 'Sub-heading'), T('note', 'Note under each price', { hint: 'e.g. + WhatsApp Cloud Messaging Charges' })]],
  testimonials: ['Customer reviews', [T('eyebrow', 'Small label'), T('title', 'Heading'), A('subtitle', 'Sub-heading'), OL('items', 'Reviews', [A('quote', 'Quote'), T('name', 'Name'), T('role', 'Role / company')], { quote: '', name: '', role: '' })]],
  about: ['About the company', [T('eyebrow', 'Small label'), T('title', 'Heading'), A('text', 'Text'), T('mission_title', 'Mission title'), A('mission', 'Mission'), T('vision_title', 'Vision title'), A('vision', 'Vision'), OL('stats', 'Numbers', [T('value', 'Value'), T('label', 'Label')], { value: '', label: '' })]],
  faq: ['Questions & answers', [T('eyebrow', 'Small label'), T('title', 'Heading'), OL('items', 'Questions', [T('q', 'Question'), A('a', 'Answer')], { q: '', a: '' })]],
  cta: ['Call-to-action banner', [T('title', 'Heading'), A('text', 'Text'), T('primary_label', 'Main button text'), LK('primary_link', 'Main button link'), T('secondary_label', 'Second button text'), LK('secondary_link', 'Second button link')]],
};

function control(def, obj, onChange) {
  const set = (v) => { obj[def.key] = v; onChange?.(); };
  const hint = def.hint ? { hint: def.hint } : {};
  if (def.type === 'text') return field(def.label, input({ value: obj[def.key] ?? '', onInput: (e) => set(e.target.value) }), hint);
  if (def.type === 'area') return field(def.label, textarea({ value: obj[def.key] ?? '', rows: 3, onInput: (e) => set(e.target.value) }), hint);
  if (def.type === 'select') return field(def.label, select(def.options.map((o) => [o, o]), obj[def.key] ?? def.options[0], { onChange: (e) => set(e.target.value) }), hint);
  if (def.type === 'csv') return field(def.label, input({ value: (obj[def.key] || []).join(', '), onInput: (e) => set(e.target.value.split(',').map((x) => x.trim()).filter(Boolean)) }), hint);
  if (def.type === 'strlist') return field(def.label, textarea({ value: (obj[def.key] || []).join('\n'), rows: 4, onInput: (e) => set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean)) }), hint);
  if (def.type === 'objlist') {
    const list = (obj[def.key] ||= []), box = h('div', { class: 'col' });
    const draw = () => mount(box, list.map((row, i) => h('div', { class: 'step-card', style: { flexDirection: 'column' } },
      h('div', { class: 'row' }, h('b', { class: 'grow small' }, `#${i + 1}`), btn('', { icon: 'up', kind: 'icon ghost', size: 'sm', aria: 'Move up', disabled: i === 0, onClick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); } }), btn('', { icon: 'down', kind: 'icon ghost', size: 'sm', aria: 'Move down', disabled: i === list.length - 1, onClick: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); } }), btn('', { icon: 'trash', kind: 'icon ghost', size: 'sm', aria: 'Remove', onClick: () => { list.splice(i, 1); draw(); } })),
      def.fields.map((fd) => control(fd, row, onChange)))));
    draw();
    return h('div', { class: 'field' }, h('label', {}, def.label), box, btn('Add', { size: 'sm', icon: 'plus', onClick: () => { list.push({ ...def.blank }); draw(); } }));
  }
  return null;
}

/* ---------- pages ---------- */
function pageCommon(p) {
  const m = p;
  return h('div', {}, h('div', { class: 'grid g3' }, field('Page title', input({ value: m.title, onInput: (e) => (m.title = e.target.value) })), field('Menu / link label', input({ value: m.nav_label || '', onInput: (e) => (m.nav_label = e.target.value) })), field('URL path', input({ value: m.path, disabled: m.system, onInput: (e) => (m.path = e.target.value.toLowerCase()) }), { hint: m.system ? 'Built-in page: path is fixed' : 'e.g. /shipping-policy' })),
    h('div', { class: 'grid g3' }, h('div', { class: 'field' }, h('label', {}, 'Show in top menu'), toggle(m.in_nav, (v) => (m.in_nav = v), m.in_nav ? 'Yes' : 'No')), field('Menu order', input({ type: 'number', value: m.nav_order, onInput: (e) => (m.nav_order = +e.target.value) })), field('Footer column', select([['', 'Not in footer'], ['quick', 'Quick Links'], ['resources', 'Resources'], ['legal', 'Legal']], m.footer_group || '', { onChange: (e) => (m.footer_group = e.target.value) }))),
    h('div', { class: 'grid g3' }, field('Footer order', input({ type: 'number', value: m.footer_order, onInput: (e) => (m.footer_order = +e.target.value) })), h('div', { class: 'field' }, h('label', {}, 'Published'), toggle(m.published, (v) => (m.published = v), m.published ? 'Visible to visitors' : 'Hidden')), h('div')),
    field('SEO title (optional)', input({ value: m.meta_title || '', onInput: (e) => (m.meta_title = e.target.value) })), field('SEO description (optional)', textarea({ value: m.meta_description || '', rows: 2, onInput: (e) => (m.meta_description = e.target.value) })));
}

async function editPage(slug, reload) {
  const { page } = await get(`/api/admin/site/pages/${slug}`);
  const c = (page.content ||= {}), body = h('div');
  if (page.kind === 'home') {
    const secs = (c.sections ||= []), list = h('div', { class: 'col' }), addSel = select(Object.entries(SCHEMA).map(([k, v]) => [k, v[0]]), 'features');
    const draw = () => mount(list, secs.map((s, i) => {
      const [label, defs] = SCHEMA[s.type] || [s.type, []];
      const det = h('details', { class: 'card', style: { padding: 0 } },
        h('summary', { style: { cursor: 'pointer', padding: '12px 16px', display: 'flex', gap: '10px', alignItems: 'center', listStyle: 'none' } }, h('b', { class: 'grow' }, `${i + 1}. ${label}`), s.hidden ? badge('Hidden') : badge('Shown', 'ok'),
          btn('', { icon: 'up', kind: 'icon ghost', size: 'sm', aria: 'Move section up', disabled: i === 0, onClick: (e) => { e.preventDefault(); [secs[i - 1], secs[i]] = [secs[i], secs[i - 1]]; draw(); } }), btn('', { icon: 'down', kind: 'icon ghost', size: 'sm', aria: 'Move section down', disabled: i === secs.length - 1, onClick: (e) => { e.preventDefault(); [secs[i + 1], secs[i]] = [secs[i], secs[i + 1]]; draw(); } })),
        h('div', { class: 'card-b' }, h('div', { class: 'grid g2' }, field('Anchor id (for #links)', input({ value: s.id || '', onInput: (e) => (s.id = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')) }), { hint: 'e.g. features gives the link /#features' }), h('div', { class: 'field' }, h('label', {}, 'Visibility'), toggle(!s.hidden, (v) => (s.hidden = !v), 'Show this section'))), defs.map((d) => control(d, s)),
          btn('Remove this section', { size: 'sm', kind: 'danger', icon: 'trash', onClick: async () => { if (await confirmDialog({ title: 'Remove section', message: `Remove "${label}" from the home page?`, confirmLabel: 'Remove', danger: true })) { secs.splice(i, 1); draw(); } } })));
      return det;
    }));
    draw();
    mount(body, notice('info', 'The home page is built from sections. Open a section to edit its text, reorder sections with the arrows, or hide ones you do not need. Plans in the pricing section come from Admin → Plans & Pricing.'), h('div', { class: 'mt' }), list,
      h('div', { class: 'row mt' }, addSel, btn('Add section', { icon: 'plus', onClick: () => { secs.push({ type: addSel.value, id: '' }); draw(); } })));
  } else if (page.kind === 'contact') {
    mount(body, h('div', { class: 'grid g2' }, [['eyebrow', 'Small label'], ['heading', 'Heading'], ['form_title', 'Form title'], ['email_note', 'Email card text'], ['phone_note', 'Phone card text'], ['visit_note', 'Visit card text']].map(([k, l]) => field(l, input({ value: c[k] || '', onInput: (e) => (c[k] = e.target.value) }))), field('Intro text', textarea({ value: c.intro || '', rows: 3, onInput: (e) => (c.intro = e.target.value) }))), notice('info', 'Phone, email and address come from Website → Navigation & Footer.'));
  } else if (page.kind === 'blog') {
    mount(body, h('div', { class: 'grid g2' }, [['eyebrow', 'Small label'], ['heading', 'Heading'], ['cta_label', 'Button text'], ['cta_link', 'Button link']].map(([k, l]) => field(l, input({ value: c[k] || '', onInput: (e) => (c[k] = e.target.value) }))), field('Intro text', textarea({ value: c.intro || '', rows: 3, onInput: (e) => (c.intro = e.target.value) }))), notice('info', 'Articles are managed in the Blog tab.'));
  } else if (c.redirect !== undefined) {
    mount(body, field('Opens this address', input({ value: c.redirect || '', onInput: (e) => (c.redirect = e.target.value) }), { hint: 'This menu item jumps to a section, e.g. /#features' }));
  } else {
    const prev = h('div', { class: 'card-b', style: { border: '1px solid var(--line)', borderRadius: '8px', maxHeight: '260px', overflow: 'auto' } }), paint = () => mount(prev, renderMarkup(c.text));
    mount(body, h('div', { class: 'grid g2' }, field('Small label above title', input({ value: c.eyebrow || '', onInput: (e) => (c.eyebrow = e.target.value) })), field('Line under title', input({ value: c.subtitle || '', onInput: (e) => (c.subtitle = e.target.value) }))), field('"Last updated" line (optional)', input({ value: c.updated || '', onInput: (e) => (c.updated = e.target.value) })),
      field('Page text', textarea({ value: c.text || '', rows: 16, class: 'input mono', onInput: (e) => { c.text = e.target.value; paint(); } }), { hint: MARKUP_HELP }), h('div', { class: 'lbl mb' }, 'Preview'), prev);
    paint();
  }
  openModal({ title: `Edit page: ${page.title}`, size: 'xl', body: h('div', {}, pageCommon(page), h('hr', { style: { border: 0, borderTop: '1px solid var(--line)', margin: '16px 0' } }), body),
    actions: [{ label: 'Cancel' }, { label: 'Save page', primary: true, onClick: async () => { await put(`/api/admin/site/pages/${slug}`, page); toast('Page saved. The live site is updated.', 'ok'); reload(); } }] });
}

function newPage(reload) {
  const m = { title: '', path: '', nav_label: '', in_nav: false, nav_order: 0, footer_group: 'legal', footer_order: 9, published: true, content: { eyebrow: '', subtitle: '', updated: '', text: '' } };
  const p = pageCommon({ ...m, system: false }), c = m.content;
  openModal({ title: 'Add page', size: 'lg', body: h('div', {}, notice('info', 'A simple text page (policy, terms, about, shipping…). Fill in the details below; you can add the text right after.'), h('div', { class: 'mt' }), (() => { const f = h('div'); mount(f, h('div', { class: 'grid g2' }, field('Page title', input({ onInput: (e) => (m.title = e.target.value) })), field('URL path', input({ placeholder: '/shipping-policy', onInput: (e) => (m.path = e.target.value.toLowerCase()) }))), h('div', { class: 'grid g2' }, field('Footer column', select([['', 'Not in footer'], ['quick', 'Quick Links'], ['resources', 'Resources'], ['legal', 'Legal']], 'legal', { onChange: (e) => (m.footer_group = e.target.value) })), h('div', { class: 'field' }, h('label', {}, 'Show in top menu'), toggle(false, (v) => (m.in_nav = v)))), field('Page text', textarea({ rows: 10, onInput: (e) => (c.text = e.target.value) }), { hint: MARKUP_HELP })); return f; })()),
    actions: [{ label: 'Cancel' }, { label: 'Create page', primary: true, onClick: async () => { await post('/api/admin/site/pages', m); toast('Page created', 'ok'); reload(); } }] });
  void p;
}

async function pagesTab(box) {
  const { pages } = await get('/api/admin/site/pages');
  const where = (p) => [p.in_nav ? 'Menu' : null, p.footer_group ? cap(p.footer_group) : null].filter(Boolean).join(' + ') || '—';
  mount(box, h('div', { class: 'row mb' }, h('p', { class: 'muted grow', style: { margin: 0 } }, 'Everything visitors see at your domain. Edit the text, links and images of each page; changes go live immediately.'), btn('Add page', { kind: 'primary', icon: 'plus', onClick: () => newPage(() => pagesTab(box)) }), h('a', { class: 'btn', href: '/', target: '_blank', rel: 'noopener' }, icon('external', 'sm'), 'View site')),
    h('div', { class: 'card' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Page', 'Address', 'Shown in', 'Status', 'Updated', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, pages.map((p) => h('tr', {}, h('td', {}, h('b', {}, p.title), p.system ? h('span', { class: 'badge', style: { marginLeft: '6px' } }, 'built-in') : null), h('td', { class: 'mono' }, p.content?.redirect || p.path), h('td', { class: 'small muted' }, where(p)), h('td', {}, p.published ? badge('Published', 'ok') : badge('Hidden', 'warn')), h('td', { class: 'muted' }, fmtDate(p.updated_at)),
        h('td', {}, h('div', { class: 'row' }, btn('Edit', { size: 'sm', icon: 'edit', onClick: () => editPage(p.slug, () => pagesTab(box)) }), !p.system ? btn('', { icon: 'trash', kind: 'icon ghost', aria: `Delete ${p.title}`, onClick: async () => { if (await confirmDialog({ title: 'Delete page', message: `Delete "${p.title}"? Its address will stop working.`, confirmLabel: 'Delete', danger: true })) { await del(`/api/admin/site/pages/${p.slug}`); pagesTab(box); } } }) : null))))))));
}

/* ---------- navigation, footer, contact details, look ---------- */
async function settingsTab(box) {
  const [{ settings: s }, { plans }] = await Promise.all([get('/api/admin/settings'), get('/api/admin/plans')]);
  const m = { ...s };
  const t = (k, label, o = {}) => field(label, input({ value: m[k] ?? '', placeholder: o.ph, type: o.type, onInput: (e) => (m[k] = e.target.value) }), o.hint ? { hint: o.hint } : {});
  const color = (k, label) => { const hex = input({ value: m[k], style: { maxWidth: '110px' } }), pick = h('input', { type: 'color', value: m[k], 'aria-label': label, style: { width: '44px', height: '36px', padding: '2px', border: '1px solid var(--input-line)', borderRadius: '8px', background: 'var(--input-bg)' } }); pick.addEventListener('input', () => { m[k] = pick.value; hex.value = pick.value; }); hex.addEventListener('input', () => { if (/^#[0-9a-fA-F]{6}$/.test(hex.value)) { m[k] = hex.value; pick.value = hex.value; } }); return field(label, h('div', { class: 'row' }, pick, hex)); };
  mount(box, h('div', { class: 'row mb' }, h('p', { class: 'muted grow', style: { margin: 0 } }, 'Logo, favicon and brand name are in General & Branding. Everything else about the public site is here.'), h('a', { class: 'btn', href: '#/admin/general' }, icon('palette', 'sm'), 'Logo & brand name'), btn('Save changes', { kind: 'primary', icon: 'check', onClick: async () => { await put('/api/admin/settings', m); toast('Website settings saved', 'ok'); } })),
    h('div', { class: 'grid g2' }, h('div', { class: 'col gap-16' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Site')), h('div', { class: 'card-b' }, h('div', { class: 'field' }, toggle(m.site_enabled, (v) => (m.site_enabled = v), 'Show the public website at "/"'), h('div', { class: 'hint' }, 'Off = visitors go straight to the sign-in page.')), t('site_login_label', 'Login button text'), t('site_cta_label', 'Get-started button text'),
        field('Plan with the "Most popular" badge', select(plans.map((p) => [p.slug, p.name]), m.popular_plan || '', { onChange: (e) => (m.popular_plan = e.target.value) })), h('div', { class: 'grid g2' }, color('site_primary', 'Accent colour'), color('site_bg', 'Page background')))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Search engines & sharing')), h('div', { class: 'card-b' }, t('site_title', 'Home page title'), field('Home page description', textarea({ value: m.site_description || '', rows: 3, onInput: (e) => (m.site_description = e.target.value) })))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'WhatsApp chat button')), h('div', { class: 'card-b' }, h('div', { class: 'field' }, toggle(m.floating_whatsapp, (v) => (m.floating_whatsapp = v), 'Show the floating WhatsApp button')), t('contact_whatsapp', 'WhatsApp number', { hint: 'Country code + number, digits only (e.g. 919507196648)' }), t('floating_message', 'Pre-filled message')))),
    h('div', { class: 'col gap-16' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Contact details (footer, contact page)')), h('div', { class: 'card-b' }, t('contact_email', 'Email', { type: 'email' }), t('contact_phone', 'Phone'), t('contact_address', 'Address'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Footer')), h('div', { class: 'card-b' }, field('About text', textarea({ value: m.footer_about || '', rows: 3, onInput: (e) => (m.footer_about = e.target.value) })), t('footer_copyright', 'Copyright line', { hint: '{year} becomes the current year' }), t('footer_powered', 'Right-hand footer text'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Social links')), h('div', { class: 'card-b' }, [['social_facebook', 'Facebook'], ['social_x', 'X (Twitter)'], ['social_instagram', 'Instagram'], ['social_linkedin', 'LinkedIn'], ['social_youtube', 'YouTube']].map(([k, l]) => t(k, l, { ph: 'https://…' })), h('div', { class: 'hint' }, 'Leave a link empty to hide its icon. Menu and footer links are managed per page in the Pages tab.'))))));
}

/* ---------- blog ---------- */
async function blogTab(box) {
  const { posts } = await get('/api/admin/site/blog');
  const edit = async (id) => {
    const m = id ? (await get(`/api/admin/site/blog/${id}`)).post : { title: '', slug: '', category: '', author: 'BlueSky Agency Team', excerpt: '', content: '', cover_url: '', published: true, published_at: new Date().toISOString() };
    const prev = h('div', { class: 'card-b', style: { border: '1px solid var(--line)', borderRadius: '8px', maxHeight: '240px', overflow: 'auto' } }), paint = () => mount(prev, renderMarkup(m.content));
    openModal({ title: id ? 'Edit article' : 'New article', size: 'xl', body: h('div', {},
      h('div', { class: 'grid g2' }, field('Title', input({ value: m.title, onInput: (e) => (m.title = e.target.value) })), field('URL name', input({ value: m.slug, placeholder: 'made from the title if empty', onInput: (e) => (m.slug = e.target.value) }), { hint: 'Article address: /blog/your-url-name' })),
      h('div', { class: 'grid g3' }, field('Category', input({ value: m.category || '', onInput: (e) => (m.category = e.target.value) })), field('Author', input({ value: m.author || '', onInput: (e) => (m.author = e.target.value) })), field('Publish date', input({ type: 'date', value: String(m.published_at).slice(0, 10), onInput: (e) => (m.published_at = e.target.value ? new Date(e.target.value + 'T09:00:00Z').toISOString() : m.published_at) }))),
      mediaField({ label: 'Cover image (optional)', value: m.cover_url || '', purpose: 'brand', onChange: (v) => (m.cover_url = v) }), field('Short summary (shown on the blog list)', textarea({ value: m.excerpt || '', rows: 2, onInput: (e) => (m.excerpt = e.target.value) })),
      field('Article text', textarea({ value: m.content, rows: 14, class: 'input mono', onInput: (e) => { m.content = e.target.value; paint(); } }), { hint: MARKUP_HELP }), h('div', { class: 'lbl mb' }, 'Preview'), prev, h('div', { class: 'mt' }, toggle(m.published, (v) => (m.published = v), 'Published'))),
      actions: [{ label: 'Cancel' }, { label: 'Save article', primary: true, onClick: async () => { if (id) await put(`/api/admin/site/blog/${id}`, m); else await post('/api/admin/site/blog', m); toast('Article saved', 'ok'); blogTab(box); } }] });
    paint();
  };
  mount(box, h('div', { class: 'row mb' }, h('p', { class: 'muted grow', style: { margin: 0 } }, `${posts.length} article(s). They appear on the Blog page and in the sitemap.`), btn('New article', { kind: 'primary', icon: 'plus', onClick: () => edit() })),
    h('div', { class: 'card' }, posts.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Title', 'Category', 'Date', 'Status', ''].map((x) => h('th', {}, x)))), h('tbody', {}, posts.map((p) => h('tr', {}, h('td', {}, h('b', {}, p.title), h('div', { class: 'small muted mono' }, `/blog/${p.slug}`)), h('td', {}, p.category || '—'), h('td', { class: 'muted' }, fmtDate(p.published_at)), h('td', {}, p.published ? badge('Published', 'ok') : badge('Draft', 'warn')),
      h('td', {}, h('div', { class: 'row' }, btn('Edit', { size: 'sm', icon: 'edit', onClick: () => edit(p.id) }), btn('', { icon: 'trash', kind: 'icon ghost', aria: `Delete ${p.title}`, onClick: async () => { if (await confirmDialog({ title: 'Delete article', message: `Delete "${p.title}"?`, confirmLabel: 'Delete', danger: true })) { await del(`/api/admin/site/blog/${p.id}`); blogTab(box); } } }))))))) : empty({ title: 'No articles yet', text: 'Write your first article to show it on the Blog page.' })));
}

/* ---------- contact-form messages ---------- */
async function messagesTab(box) {
  const { messages, unread } = await get('/api/admin/site/messages');
  mount(box, h('p', { class: 'muted mb' }, `${messages.length} message(s) from the Contact Us form${unread ? `, ${unread} new` : ''}. Reply by email.`),
    h('div', { class: 'card' }, messages.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['From', 'Subject', 'Message', 'Received', ''].map((x) => h('th', {}, x)))), h('tbody', {}, messages.map((m) => h('tr', {}, h('td', {}, h('b', {}, m.name), h('div', { class: 'small' }, h('a', { href: `mailto:${m.email}` }, m.email))), h('td', {}, m.subject || '—', m.status === 'new' ? h('span', { class: 'badge info', style: { marginLeft: '6px' } }, 'new') : null), h('td', { style: { maxWidth: '420px', whiteSpace: 'pre-wrap' } }, m.message), h('td', { class: 'muted nowrap' }, fmtDateTime(m.created_at)),
      h('td', {}, h('div', { class: 'row' }, m.status === 'new' ? btn('Mark read', { size: 'sm', onClick: async () => { await post(`/api/admin/site/messages/${m.id}/read`); messagesTab(box); } }) : null, btn('', { icon: 'trash', kind: 'icon ghost', aria: 'Delete message', onClick: async () => { if (await confirmDialog({ title: 'Delete message', message: 'Delete this message?', confirmLabel: 'Delete', danger: true })) { await del(`/api/admin/site/messages/${m.id}`); messagesTab(box); } } }))))))) : empty({ title: 'No messages yet', text: 'Messages sent from the website contact form appear here.' })));
}

export default async function website(box) {
  const body = h('div');
  const draw = async () => {
    mount(box, h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('h1', {}, 'Website'), h('p', {}, 'Customise the public website visitors see before they sign up: pages, menu, footer, blog and contact details.'))),
      tabs([['pages', 'Pages'], ['settings', 'Navigation & Footer'], ['blog', 'Blog'], ['messages', 'Contact Messages']], tab, (t) => { tab = t; draw(); }), body);
    mount(body, loading());
    try { await ({ pages: pagesTab, settings: settingsTab, blog: blogTab, messages: messagesTab }[tab])(body); } catch (e) { mount(body, h('div', { class: 'card' }, empty({ title: 'Could not load', text: e.message }))); }
  };
  await draw();
}
