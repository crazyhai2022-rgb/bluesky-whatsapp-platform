import { get, post, put, del } from '../api.js';
import { can, navigate } from '../state.js';
import { h, mount, icon, btn, input, textarea, select, field, check, pageHead, avatar, toast, openModal, confirmDialog, pager, fmtDate, empty, loading, badge, mediaField, download, debounce, notice, tabs, num, cap } from '../ui.js';

const S = { page: 1, limit: 25, search: '', tag: '', group: '', sort: 'created', dir: 'desc', sel: new Set(), data: null, tab: 'contacts' };

export default async function render({ el }) {
  { const t = new URLSearchParams(location.hash.split('?')[1] || '').get('tag'); if (t !== null) { S.tag = t; S.page = 1; S.tab = 'contacts'; history.replaceState(null, '', '#/contacts'); } }
  const box = h('div');
  mount(el, pageHead({ title: 'Contacts', subtitle: 'Manage contacts and groups. Import or export CSV and Excel files.', tutorial: 'contacts' }),
    tabs([['contacts', 'Contacts'], ['groups', 'Groups']], S.tab, (t) => { S.tab = t; render({ el }); }), box);
  if (S.tab === 'groups') return groupsView(box);
  async function refresh() { await load(); }
  async function load() {
    const qs = new URLSearchParams({ page: S.page, limit: S.limit, search: S.search, tag: S.tag, group: S.group, sort: S.sort, dir: S.dir });
    try { S.data = await get(`/api/contacts?${qs}`); } catch (e) { return mount(box, h('div', { class: 'card' }, empty({ title: 'Could not load contacts', text: e.message }))); }
    draw();
  }
  function draw() {
    const d = S.data, ids = d.contacts.map((c) => c.id), allSel = ids.length && ids.every((i) => S.sel.has(i));
    const search = input({ class: 'input search', placeholder: 'Search name, phone or email', value: S.search, 'aria-label': 'Search contacts', onInput: debounce(() => { S.search = search.value; S.page = 1; load(); }, 300) });
    const tagSel = select([['', 'All tags'], ...d.tags.map((t) => [t, t])], S.tag, { 'aria-label': 'Filter by tag', onChange: () => { S.tag = tagSel.value; S.page = 1; load(); } });
    const grpSel = select([['', 'All groups'], ...d.groups.map((g) => [g.id, g.name])], S.group, { 'aria-label': 'Filter by group', onChange: () => { S.group = grpSel.value; S.page = 1; load(); } });
    const n = S.sel.size, mg = can('contacts.manage');
    const bulk = (action, value) => async () => { await post('/api/contacts/bulk', { action, ids: [...S.sel], value }); toast('Done', 'ok'); S.sel.clear(); load(); };
    const sortTh = (key, label) => h('th', { style: { cursor: 'pointer' }, onClick: () => { S.dir = S.sort === key && S.dir === 'asc' ? 'desc' : 'asc'; S.sort = key; load(); } }, label, S.sort === key ? (S.dir === 'asc' ? ' ▲' : ' ▼') : '');
    mount(box, h('div', { class: 'card' },
      h('div', { class: 'toolbar' }, search, tagSel, grpSel),
      h('div', { class: 'toolbar' }, n ? h('span', { class: 'muted' }, `${n} selected`) : null,
          btn(['Broadcast', h('span', { class: 'count-pill' }, n)], { size: 'sm', icon: 'send', disabled: !n, onClick: () => { sessionStorage.setItem('bsa.audience', JSON.stringify([...S.sel])); navigate('/campaigns'); } }),
          mg && btn('Manage Tags', { size: 'sm', icon: 'tag', onClick: () => navigate('/settings/tags') }),
          btn('Direct Message', { size: 'sm', icon: 'message', disabled: n !== 1, onClick: () => navigate(`/inbox?contact=${[...S.sel][0]}`) }),
          mg && btn('Tag selected', { size: 'sm', icon: 'tag', disabled: !n, onClick: () => promptDialog('Add tag to selected contacts', 'Tag name', (v) => bulk('tag', v)()) }),
          mg && btn('Add to group', { size: 'sm', icon: 'folder', disabled: !n || !d.groups.length, onClick: () => { const g = select(d.groups.map((x) => [x.id, x.name])); openModal({ title: 'Add to group', body: field('Group', g), actions: [{ label: 'Cancel' }, { label: 'Add', primary: true, onClick: () => bulk('group', +g.value)() }] }); } }),
          mg && btn(['Delete', h('span', { class: 'count-pill' }, n)], { size: 'sm', kind: 'danger', icon: 'trash', disabled: !n, onClick: async () => { if (await confirmDialog({ title: 'Delete contacts', message: `Delete ${n} contact(s) and their conversations? This cannot be undone.`, confirmLabel: 'Delete', danger: true })) bulk('delete')(); } }),
          h('span', { class: 'right row' }, mg && btn('Import', { size: 'sm', kind: 'primary', icon: 'upload', onClick: () => importDialog(load) }), mg && btn('Add Contact', { size: 'sm', kind: 'primary', icon: 'plus', onClick: () => contactDialog(null, load) }), btn('Export', { size: 'sm', icon: 'download', onClick: exportContacts }))),
      d.contacts.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {},
        h('th', { style: { width: '36px' } }, h('input', { type: 'checkbox', checked: allSel, 'aria-label': 'Select all', onChange: (e) => { ids.forEach((i) => (e.target.checked ? S.sel.add(i) : S.sel.delete(i))); draw(); } })),
        sortTh('name', 'Name'), sortTh('phone', 'Mobile'), h('th', {}, 'Email'), h('th', {}, 'Tags'), h('th', {}, 'Unsubscribe'), h('th', {}, 'City'), sortTh('created', 'Added'), h('th', {}))),
        h('tbody', {}, d.contacts.map((c) => h('tr', { class: S.sel.has(c.id) ? 'sel' : '' },
          h('td', {}, h('input', { type: 'checkbox', checked: S.sel.has(c.id), 'aria-label': `Select ${c.name || c.phone}`, onChange: (e) => { e.target.checked ? S.sel.add(c.id) : S.sel.delete(c.id); draw(); } })),
          h('td', {}, h('div', { class: 'row' }, avatar(c, 'sm'), h('a', { href: `#/inbox?contact=${c.id}`, title: 'Open conversation' }, c.name || '—'))), h('td', { class: 'mono' }, c.phone), h('td', {}, c.email || '—'),
          h('td', {}, h('div', { class: 'row gap-4 wrap' }, c.tags.map((t) => h('span', { class: 'tag' }, t)))), h('td', {}, c.subscribed ? badge('Subscribed', 'ok') : badge('Unsubscribed', 'bad')), h('td', {}, c.city || '—'), h('td', { class: 'muted nowrap' }, fmtDate(c.created_at)),
          h('td', {}, mg ? h('div', { class: 'row' }, btn('', { icon: 'edit', kind: 'icon ghost', aria: `Edit ${c.name || c.phone}`, onClick: () => contactDialog(c, load) }),
            btn('', { icon: 'trash', kind: 'icon ghost', aria: `Delete ${c.name || c.phone}`, onClick: async () => { if (await confirmDialog({ title: 'Delete contact', message: `Delete ${c.name || c.phone}?`, confirmLabel: 'Delete', danger: true })) { await del(`/api/contacts/${c.id}`); toast('Deleted', 'ok'); load(); } } })) : null)))))) :
        empty({ title: S.search || S.tag || S.group ? 'No contacts match' : 'No contacts yet', text: S.search || S.tag || S.group ? 'Try clearing the filters.' : 'Add your first contact or import a CSV / Excel file.', actions: mg && !S.search ? [btn('Add Contact', { kind: 'primary', icon: 'plus', onClick: () => contactDialog(null, load) }), btn('Import Contacts', { icon: 'upload', onClick: () => importDialog(load) })] : [] }),
      pager({ page: S.page, limit: S.limit, total: d.total }, (p) => { S.page = p; load(); })));
  }
  await load();
}

function promptDialog(title, label, onOk) {
  const i = input({ placeholder: label });
  openModal({ title, body: field(label, i), actions: [{ label: 'Cancel' }, { label: 'OK', primary: true, onClick: () => { if (!i.value.trim()) return false; return onOk(i.value.trim()); } }] });
}

function contactDialog(c, done) {
  const f = { name: input({ value: c?.name || '' }), phone: input({ value: c?.phone || '', placeholder: '9876543210 or +91 98765 43210', disabled: !!c && false }), email: input({ type: 'email', value: c?.email || '' }), city: input({ value: c?.city || '' }), tags: input({ value: (c?.tags || []).join(', '), placeholder: 'VIP, Lead' }), notes: textarea({ value: c?.notes || '' }) };
  let photo = c?.photo_url || '';
  let groups = [];
  const gBox = h('div', { class: 'row wrap' });
  get('/api/groups').then((r) => { groups = r.groups; const sel = new Set(c?.group_ids || []); mount(gBox, r.groups.map((g) => check(g.name, sel.has(g.id), (v) => (v ? sel.add(g.id) : sel.delete(g.id))))); gBox.sel = sel; });
  const sub = c ? check('Subscribed to broadcasts', c.subscribed, (v) => (c.subscribedNext = v)) : null;
  openModal({ title: c ? 'Edit contact' : 'Add contact', size: 'lg', body: h('div', {}, h('div', { class: 'grid g2' }, field('Name', f.name), field('WhatsApp number', f.phone, { hint: 'Include the country code, or enter a 10-digit number to use your project default.' }), field('Email', f.email), field('City', f.city)),
    field('Tags', f.tags, { hint: 'Comma separated' }), mediaField({ label: 'Photo (optional)', value: photo, onChange: (v) => (photo = v), hint: 'Shown as the contact avatar in the inbox. PNG/JPG up to 5 MB.' }), field('Notes', f.notes), groups.length || true ? field('Groups', gBox) : null, sub),
    actions: [{ label: 'Cancel' }, { label: c ? 'Save changes' : 'Add contact', primary: true, onClick: async () => {
      const body = { name: f.name.value, phone: f.phone.value, email: f.email.value, city: f.city.value, tags: f.tags.value, notes: f.notes.value, photo_url: photo || null, group_ids: [...(gBox.sel || [])] };
      if (c) await put(`/api/contacts/${c.id}`, { ...body, subscribed: c.subscribedNext ?? c.subscribed }); else await post('/api/contacts', body);
      toast(c ? 'Contact updated' : 'Contact added', 'ok'); done();
    } }] });
}

/* ---- import: CSV or Excel, parsed in the browser, previewed, then sent as rows ---- */
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
const norm = (k) => String(k).trim().toLowerCase().replace(/[\s-]+/g, '_');

function importDialog(done) {
  let rows = [];
  const info = h('div'), fileIn = h('input', { type: 'file', accept: '.csv,.xlsx,.xls,text/csv', class: 'hidden' }), groupSel = select([['', 'Do not add to a group']], '');
  get('/api/groups').then(({ groups }) => groups.forEach((g) => groupSel.append(h('option', { value: g.id }, g.name))));
  const upd = check('Update existing contacts (name, email, city, tags)', false, () => {});
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0]; if (!f) return;
    try {
      let table;
      if (/\.xlsx?$/i.test(f.name)) { if (!window.XLSX) throw new Error('Excel support did not load. Save the file as CSV instead.'); const wb = window.XLSX.read(await f.arrayBuffer(), { type: 'array' }); table = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }); }
      else table = parseCsv(await f.text());
      table = table.filter((r) => r.some((c) => String(c).trim()));
      if (table.length < 2) throw new Error('The file needs a header row and at least one contact.');
      const head = table[0].map(norm);
      if (!head.some((k) => ['phone', 'mobile', 'number', 'whatsapp'].includes(k))) throw new Error('Could not find a "phone" column. Name the header "phone" (or mobile / number).');
      rows = table.slice(1).map((r) => Object.fromEntries(head.map((k, i) => [k, String(r[i] ?? '').trim()])));
      mount(info, notice('ok', `${rows.length} row(s) ready to import from ${f.name}.`), h('div', { class: 'table-wrap mt', style: { maxHeight: '160px', overflow: 'auto' } }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, head.map((k) => h('th', {}, k)))), h('tbody', {}, rows.slice(0, 5).map((r) => h('tr', {}, head.map((k) => h('td', {}, r[k]))))))));
    } catch (e) { rows = []; mount(info, notice('bad', e.message)); }
  });
  openModal({ title: 'Import contacts', size: 'lg', body: h('div', {},
    h('p', { class: 'muted' }, 'Upload a CSV or Excel (.xlsx) file. Columns: ', h('b', {}, 'phone'), ' (required), name, email, city, tags (comma or | separated).'),
    h('div', { class: 'row mb' }, btn('Download sample CSV', { size: 'sm', icon: 'download', onClick: () => download('contacts-sample.csv', 'name,phone,email,city,tags\nPriya Sharma,9876543210,priya@example.com,Mumbai,VIP|Lead\nRohan Verma,+91 98111 22233,,Delhi,Newsletter\n') })),
    h('div', { class: 'drop', role: 'button', tabindex: '0', onClick: () => fileIn.click(), onKeydown: (e) => e.key === 'Enter' && fileIn.click() }, icon('upload'), h('div', {}, 'Click to choose a CSV or Excel file')), fileIn, h('div', { class: 'mt' }, info), h('div', { class: 'mt' }, field('Add imported contacts to group', groupSel), upd)),
    actions: [{ label: 'Cancel' }, { label: 'Import', primary: true, onClick: async () => {
      if (!rows.length) { toast('Choose a file first', 'err'); return false; }
      const r = await post('/api/contacts/import', { rows, group_id: groupSel.value ? +groupSel.value : undefined, update_existing: upd.querySelector('input').checked });
      openModal({ title: 'Import finished', body: h('div', {}, h('p', {}, h('b', {}, `${r.added} added`), `, ${r.updated} updated, ${r.skipped} skipped.`), r.errors.length ? h('div', {}, h('b', {}, 'Skipped rows'), h('ul', { class: 'small' }, r.errors.map((e) => h('li', {}, e)))) : null), actions: [{ label: 'Close', primary: true }] });
      done();
    } }] });
}

async function exportContacts() {
  const { rows, csv } = await get('/api/contacts/export');
  const fmt = select([['csv', 'CSV (.csv)'], ['xlsx', 'Excel (.xlsx)']], 'csv');
  openModal({ title: `Export ${num(rows.length)} contacts`, body: field('Format', fmt), actions: [{ label: 'Cancel' }, { label: 'Download', primary: true, onClick: () => {
    if (fmt.value === 'xlsx' && window.XLSX) { const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(rows), 'Contacts'); window.XLSX.writeFile(wb, 'contacts.xlsx'); }
    else download('contacts.csv', csv);
  } }] });
}

async function groupsView(box) {
  const { groups } = await get('/api/groups');
  const edit = (g) => { const n = input({ value: g?.name || '' }), d = input({ value: g?.description || '' }); openModal({ title: g ? 'Rename group' : 'New group', body: h('div', {}, field('Group name', n), field('Description', d)), actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async () => { if (g) await put(`/api/groups/${g.id}`, { name: n.value, description: d.value }); else await post('/api/groups', { name: n.value, description: d.value }); toast('Saved', 'ok'); groupsView(box); } }] }); };
  mount(box, h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('b', {}, `${groups.length} group(s)`), can('contacts.manage') ? btn('New group', { kind: 'primary', size: 'sm', icon: 'plus', class: 'right', onClick: () => edit() }) : null),
    groups.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Group', 'Description', 'Members', 'Created', ''].map((x) => h('th', {}, x)))), h('tbody', {}, groups.map((g) => h('tr', {}, h('td', {}, h('b', {}, g.name)), h('td', { class: 'muted' }, g.description || '—'), h('td', {}, g.members), h('td', { class: 'muted' }, fmtDate(g.created_at)),
      h('td', {}, can('contacts.manage') ? h('div', { class: 'row' }, btn('', { icon: 'edit', kind: 'icon ghost', aria: 'Rename', onClick: () => edit(g) }), btn('', { icon: 'trash', kind: 'icon ghost', aria: 'Delete', onClick: async () => { if (await confirmDialog({ title: 'Delete group', message: `Delete "${g.name}"? Contacts stay; only the group is removed.`, confirmLabel: 'Delete', danger: true })) { await del(`/api/groups/${g.id}`); groupsView(box); } } })) : null))))) :
      empty({ title: 'No groups yet', text: 'Groups let you target campaigns at specific customers.' })));
  void loading; void cap;
}
