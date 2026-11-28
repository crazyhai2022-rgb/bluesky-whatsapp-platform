import { get, post, put } from '../api.js';
import { h, mount, btn, input, textarea, field, pageHead, toast, openModal, loading, notice, toggle, confirmDialog, statusBadge, fmtDateTime } from '../ui.js';

const STEPS = [
  ['Create a Google service account', ['Open console.cloud.google.com and pick (or create) a project.', 'Go to APIs & Services → Library, search “Google Sheets API” and press Enable.', 'Go to IAM & Admin → Service Accounts → Create service account (any name, no roles needed).']],
  ['Download its key', ['Open the new service account → Keys → Add key → Create new key → JSON.', 'A .json file downloads. Keep it private: it is a password for your sheet.']],
  ['Share your sheet with it', ['Open your Google Sheet → Share.', 'Paste the service account email (it ends with .iam.gserviceaccount.com) and give it Editor access.']],
  ['Paste the key and the sheet link here', ['Copy the whole text of the .json file into the box below, add your sheet link and press Save & connect.']],
];

export default async function render({ el }) {
  const box = h('div');
  mount(el, pageHead({ title: 'Google Sheets', subtitle: 'Save new contacts, incoming messages and orders to a Google Sheet automatically, or import contacts from one.', tutorial: 'integrations' }), box);
  async function load() {
    mount(box, loading());
    const { google_sheets: g } = await get('/api/integrations/google-sheets');
    draw(g);
  }
  function draw(g) {
    const m = { events: { contacts: g.events?.contacts !== false, messages: g.events?.messages !== false, orders: g.events?.orders !== false }, enabled: g.enabled !== false };
    const sheet = input({ value: g.spreadsheet_url || '', placeholder: 'https://docs.google.com/spreadsheets/d/…', autocomplete: 'off', 'aria-label': 'Google Sheet link' });
    const key = textarea({ rows: 6, placeholder: g.has_key ? 'A key is saved (hidden). Paste a new one only if you want to replace it.' : '{ "type": "service_account", "client_email": "…", "private_key": "-----BEGIN PRIVATE KEY-----…" }', class: 'input mono', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Service account key' });
    const evs = h('div', { class: 'col', style: { gap: '10px' } }, [['contacts', 'New contacts', 'Every new contact is added to the “Contacts” tab'], ['messages', 'Incoming messages', 'Every message customers send is added to the “Messages” tab'], ['orders', 'New orders', 'Shopify / WooCommerce / WhatsApp orders are added to the “Orders” tab']].map(([k, l, d]) => h('div', { class: 'row', style: { justifyContent: 'space-between', gap: '14px' } }, h('div', {}, h('b', {}, l), h('div', { class: 'small muted' }, d)), toggle(m.events[k], (v) => (m.events[k] = v), m.events[k] ? 'On' : 'Off'))));
    mount(box,
      g.configured ? h('div', { class: `card mb` }, h('div', { class: 'card-b row wrap', style: { justifyContent: 'space-between', gap: '12px' } },
        h('div', {}, h('div', { class: 'row', style: { gap: '10px' } }, h('img', { src: '/brand/int/googlesheets.svg', alt: '', width: 28, height: 28 }), h('b', { style: { fontSize: '18px' } }, g.title || 'Google Sheet'), statusBadge(g.last_error ? 'error' : 'connected')),
          h('div', { class: 'small muted', style: { marginTop: '6px' } }, g.service_email ? `Connected as ${g.service_email}` : '', g.last_sync_at ? ` · Last rows added ${fmtDateTime(g.last_sync_at)}` : ' · No rows added yet'),
          g.last_error ? h('div', { class: 'small', style: { color: 'var(--bad)', marginTop: '6px' } }, g.last_error) : null),
        h('div', { class: 'row wrap' }, h('a', { class: 'btn', href: g.spreadsheet_url, target: '_blank', rel: 'noopener noreferrer' }, 'Open sheet'),
          btn('Test connection', { icon: 'refresh', onClick: async () => { try { const r = await post('/api/integrations/google-sheets/test'); toast(`Connected to “${r.title}”`, 'ok'); } catch (e) { toast(e.message, 'err'); } await load(); } }),
          btn('Import contacts', { icon: 'users', onClick: () => importContacts(load) }),
          btn('Disconnect', { kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Disconnect Google Sheets', message: 'Rows already in your sheet stay there. New contacts, messages and orders will no longer be added.', confirmLabel: 'Disconnect', danger: true })) { await post('/api/integrations/google-sheets/disconnect'); toast('Disconnected', 'ok'); await load(); } } })))) : null,
      h('div', { class: 'grid g2' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, g.configured ? 'Settings' : 'Connect your Google Sheet')), h('div', { class: 'card-b col' },
          field('Google Sheet link', sheet, { hint: 'Open your sheet and copy the address from the browser.' }),
          field('Service account key (JSON)', key, { hint: g.has_key ? 'Stored encrypted and never shown again.' : 'Stored encrypted. Never share this with anyone.' }),
          h('div', { class: 'field' }, h('label', {}, 'What should be saved?'), evs),
          h('div', { class: 'row', style: { gap: '10px' } }, btn(g.configured ? 'Save & test' : 'Save & connect', { kind: 'primary', icon: 'check', onClick: async () => {
            try { const r = await put('/api/integrations/google-sheets', { spreadsheet: sheet.value, service_account: key.value, events: m.events, enabled: true }); toast(`Connected to “${r.sheet_title}”`, 'ok'); } catch (e) { toast(e.message, 'err'); }
            await load();
          } })))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'How to set it up (5 minutes)')), h('div', { class: 'card-b' },
          h('ol', { class: 'gs-steps' }, STEPS.map(([t, items]) => h('li', {}, h('b', {}, t), h('ul', {}, items.map((x) => h('li', {}, x)))))),
          notice('info', 'Your sheet gets three tabs automatically: Contacts, Messages and Orders (with headers). To import people, use the “Import” tab: columns Name, Phone, Email, City, Tags.')))));
  }
  function importContacts(done) {
    openModal({ title: 'Import contacts from Google Sheets', body: notice('info', 'Fill the “Import” tab of your sheet (it is created for you): Name, Phone, Email, City, Tags, one person per row. Phone numbers without a country code use your project’s default code. People already in Contacts are skipped.'),
      actions: [{ label: 'Cancel' }, { label: 'Import now', primary: true, onClick: async () => {
        let r; try { r = await post('/api/integrations/google-sheets/import'); } catch (e) { toast(e.message, 'err'); return false; }
        toast(`Imported ${r.added} contact(s)${r.existing ? `, ${r.existing} already existed` : ''}${r.invalid ? `, ${r.invalid} had an invalid number` : ''}${r.stopped_by_plan ? '. Stopped: your plan’s contact limit was reached' : ''}`, r.stopped_by_plan ? 'err' : 'ok');
        done();
      } }] });
  }
  await load();
}
