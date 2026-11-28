import { get, post } from '../api.js';
import { can } from '../state.js';
import { h, mount, icon, btn, input, field, pageHead, toast, openModal, confirmDialog, empty, loading, num } from '../ui.js';

export default async function render({ el }) {
  mount(el, loading());
  const { tags } = await get('/api/tags');
  const mg = can('contacts.manage');
  const addTag = () => {
    const n = input({ placeholder: 'e.g. VIP customer', maxlength: 40 });
    openModal({ title: 'Add a tag', body: field('Tag name', n, { hint: 'Use tags to group contacts, then filter or send campaigns to them. Up to 40 characters.' }),
      actions: [{ label: 'Cancel' }, { label: 'Add tag', primary: true, onClick: async () => { if (!n.value.trim()) { toast('Enter a tag name', 'err'); return false; } await post('/api/tags', { name: n.value }); toast('Tag added', 'ok'); render({ el }); } }] });
    setTimeout(() => n.focus(), 50);
  };
  const rename = (t) => { const n = input({ value: t.name }); openModal({ title: `Rename tag “${t.name}”`, body: field('New name', n, { hint: 'If the new name already exists, the two tags are merged.' }), actions: [{ label: 'Cancel' }, { label: 'Rename', primary: true, onClick: async () => { const r = await post('/api/tags/rename', { from: t.name, to: n.value }); toast(`Updated ${r.updated} contact(s)`, 'ok'); render({ el }); } }] }); };
  mount(el, pageHead({ title: 'Tags', subtitle: 'Tags group your contacts for filtering and campaigns. Add tags on a contact, in the Inbox, or from an automation flow.', tutorial: 'settings-tags', actions: mg ? [btn('Add Tag', { kind: 'primary', icon: 'plus', onClick: addTag })] : [] }),
    h('div', { class: 'card' }, tags.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Tag', 'Contacts', ''].map((x) => h('th', {}, x)))), h('tbody', {}, tags.map((t) => h('tr', {}, h('td', {}, h('span', { class: 'tag' }, t.name)), h('td', {}, num(t.count)),
      h('td', {}, h('div', { class: 'row' }, h('a', { class: 'btn sm', href: `#/contacts?tag=${encodeURIComponent(t.name)}` }, 'View contacts'), mg ? [btn('Rename', { size: 'sm', icon: 'edit', onClick: () => rename(t) }), btn('', { icon: 'trash', kind: 'icon ghost', aria: `Delete tag ${t.name}`, onClick: async () => { if (await confirmDialog({ title: 'Delete tag', message: `Remove “${t.name}” from ${t.count} contact(s)? The contacts themselves are kept.`, confirmLabel: 'Delete tag', danger: true })) { await post('/api/tags/delete', { name: t.name }); render({ el }); } } })] : null)))))) : empty({ title: 'No tags yet', text: 'Create your first tag, or add tags to contacts and they appear here.', actions: mg ? [btn('Add Tag', { kind: 'primary', icon: 'plus', onClick: addTag })] : [] })));
  void icon;
}
