import { get, post, del } from '../api.js';
import { can } from '../state.js';
import { h, mount, icon, btn, input, textarea, field, pageHead, toast, loading, empty, confirmDialog, copyField, download, fmtDate, notice } from '../ui.js';

function makeQr(text, size = 240) {
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), cell = Math.max(2, Math.floor(size / (n + 8))), px = cell * (n + 8);
  const c = h('canvas', { width: px, height: px, role: 'img', 'aria-label': 'QR code' }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, px, px); g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) if (qr.isDark(r, q)) g.fillRect((q + 4) * cell, (r + 4) * cell, cell, cell);
  return { canvas: c, svg: qr.createSvgTag({ cellSize: 8, margin: 4, scalable: true }) };
}
const link = (phone, msg) => `https://wa.me/${phone.replace(/\D/g, '')}${msg ? `?text=${encodeURIComponent(msg)}` : ''}`;

export default async function render({ el }) {
  mount(el, loading());
  const { codes, default_phone } = await get('/api/qr');
  const phone = input({ value: default_phone, placeholder: 'WhatsApp number with country code', inputmode: 'tel' }), msg = textarea({ rows: 2, placeholder: 'Pre-filled message customers send, e.g. Hi, I want to know more', maxlength: 500 }), label = input({ placeholder: 'Label, e.g. Store counter' });
  const preview = h('div', { class: 'center' }), url = h('div');
  let current = null;
  const paint = () => {
    const p = phone.value.replace(/\D/g, '');
    if (p.length < 8) { current = null; mount(preview, h('div', { class: 'muted small', style: { padding: '40px 0' } }, 'Enter a valid number to generate the QR code')); mount(url); return; }
    if (!window.qrcode) { mount(preview, notice('bad', 'QR library did not load. Reload the page.')); return; }
    const l = link(p, msg.value.trim()); current = { l, ...makeQr(l) };
    mount(preview, current.canvas); mount(url, copyField(l));
  };
  [phone, msg].forEach((i) => i.addEventListener('input', paint));
  mount(el, pageHead({ title: 'QR Code', subtitle: 'Create a WhatsApp chat link and QR code customers can scan to message you. Print it or add it to your website.', tutorial: 'qr' }),
    h('div', { class: 'grid g2' }, h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Generate')), h('div', { class: 'card-b' }, field('WhatsApp number', phone, { hint: 'Include country code, e.g. 919876543210' }), field('Pre-filled message (optional)', msg), field('Label (to save it)', label),
      h('div', { class: 'row wrap' }, btn('Download PNG', { kind: 'primary', icon: 'download', onClick: () => { if (!current) return toast('Enter a number first', 'err'); current.canvas.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: 'whatsapp-qr.png' }); a.click(); }); } }), btn('Download SVG', { icon: 'download', onClick: () => { if (!current) return toast('Enter a number first', 'err'); download('whatsapp-qr.svg', current.svg, 'image/svg+xml'); } }),
        can('settings.manage') ? btn('Save', { icon: 'check', onClick: async () => { if (!label.value.trim()) return toast('Add a label to save this QR', 'err'); await post('/api/qr', { label: label.value, phone: phone.value, message: msg.value }); toast('Saved', 'ok'); render({ el }); } }) : null))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Preview')), h('div', { class: 'card-b col', style: { alignItems: 'center' } }, preview, h('div', { style: { width: '100%' } }, url)))),
    h('div', { class: 'card mt-lg', style: { marginTop: '16px' } }, h('div', { class: 'card-h' }, h('h2', {}, 'Saved QR codes')), codes.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Label', 'Number', 'Message', 'Created', ''].map((x) => h('th', {}, x)))), h('tbody', {}, codes.map((c) => h('tr', {}, h('td', {}, h('b', {}, c.label)), h('td', { class: 'mono' }, c.phone), h('td', { class: 'muted' }, c.message || '—'), h('td', { class: 'muted' }, fmtDate(c.created_at)),
      h('td', {}, h('div', { class: 'row' }, btn('Load', { size: 'sm', onClick: () => { phone.value = c.phone; msg.value = c.message || ''; label.value = c.label; paint(); window.scrollTo(0, 0); } }), can('settings.manage') ? btn('', { icon: 'trash', kind: 'icon ghost', aria: `Delete ${c.label}`, onClick: async () => { if (await confirmDialog({ title: 'Delete QR code', message: `Delete "${c.label}"?`, confirmLabel: 'Delete', danger: true })) { await del(`/api/qr/${c.id}`); render({ el }); } } }) : null)))))) : empty({ title: 'Nothing saved yet', text: 'Give your QR a label and click Save to keep it here.' })));
  paint();
  void icon;
}
