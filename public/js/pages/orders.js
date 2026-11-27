import { get, post, put, del } from '../api.js';
import { can } from '../state.js';
import { h, mount, icon, btn, input, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, statusBadge, num, money, fmtDateTime, pills, cap, debounce, check } from '../ui.js';

const STATUSES = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'];
const st = { status: '', source: '', search: '' };

export default async function render({ el }) {
  const box = h('div');
  mount(el, pageHead({ title: 'WhatsApp Orders', subtitle: 'Orders taken on WhatsApp plus orders imported from Shopify and WooCommerce.', tutorial: 'orders', actions: can('orders.manage') ? [btn('New order', { kind: 'primary', icon: 'plus', onClick: () => newOrder(load) })] : [] }), box);
  async function load() {
    const qs = new URLSearchParams(st);
    const d = await get(`/api/orders?${qs}`);
    const search = input({ class: 'input search', placeholder: 'Search customer, phone or order id', value: st.search, 'aria-label': 'Search orders', onInput: debounce(() => { st.search = search.value; load(); }, 300) });
    mount(box, h('div', { class: 'grid g4 mb' }, [['Total orders', Object.values(d.summary).reduce((a, b) => a + b, 0)], ['Pending', d.summary.pending || 0], ['Shipped', d.summary.shipped || 0]].map(([l, n]) => h('div', { class: 'card stat' }, h('div', { class: 'l' }, l), h('div', { class: 'n' }, num(n)))), h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Revenue (excl. cancelled)'), h('div', { class: 'n' }, money(d.revenue)))),
      h('div', { class: 'card' }, h('div', { class: 'toolbar' }, search, select([['', 'All statuses'], ...STATUSES.map((s) => [s, cap(s)])], st.status, { 'aria-label': 'Status', onChange: (e) => { st.status = e.target.value; load(); } }), select([['', 'All sources'], ['whatsapp', 'WhatsApp'], ['shopify', 'Shopify'], ['woocommerce', 'WooCommerce']], st.source, { 'aria-label': 'Source', onChange: (e) => { st.source = e.target.value; load(); } })),
        d.orders.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Order', 'Customer', 'Items', 'Total', 'Source', 'Status', 'Placed', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, d.orders.map((o) => h('tr', {}, h('td', { class: 'mono' }, `#${o.external_id || o.id}`), h('td', {}, h('b', {}, o.customer_name || '—'), h('div', { class: 'small muted' }, o.phone || '')), h('td', { class: 'small' }, o.items.map((i) => `${i.qty}× ${i.name}`).join(', ')), h('td', {}, money(o.total, o.currency)), h('td', {}, cap(o.source)),
            h('td', {}, can('orders.manage') ? select(STATUSES.map((s) => [s, cap(s)]), o.status, { 'aria-label': 'Order status', style: { width: '130px', height: '28px' }, onChange: (e) => setStatus(o, e.target.value) }) : statusBadge(o.status)), h('td', { class: 'muted nowrap' }, fmtDateTime(o.created_at)),
            h('td', {}, can('orders.manage') ? btn('', { icon: 'trash', kind: 'icon ghost', aria: 'Delete order', onClick: async () => { if (await confirmDialog({ title: 'Delete order', message: 'Delete this order record?', confirmLabel: 'Delete', danger: true })) { await del(`/api/orders/${o.id}`); load(); } } }) : null)))))) :
          empty({ title: 'No orders found', text: 'Orders appear here when you add them manually or connect Shopify / WooCommerce.' })));
  }
  async function setStatus(o, status) {
    const notify = { v: false };
    if (o.phone && ['confirmed', 'shipped', 'delivered'].includes(status)) {
      const c = check('Also notify the customer on WhatsApp (uses the template chosen in the Shopify/WooCommerce settings)', false, (v) => (notify.v = v));
      await new Promise((res) => openModal({ title: `Mark order #${o.external_id || o.id} as ${status}`, body: c, onClose: res, actions: [{ label: 'Cancel', onClick: () => { load(); } }, { label: 'Update', primary: true, onClick: async () => { const r = await put(`/api/orders/${o.id}`, { status, notify: notify.v }); toast(r.notified ? `Updated. Notification: ${r.notified}` : 'Order updated', 'ok'); load(); } }] }));
      return;
    }
    await put(`/api/orders/${o.id}`, { status }); toast('Order updated', 'ok'); load();
  }
  await load();
}

function newOrder(done) {
  const m = { customer_name: '', phone: '', address: '', items: [{ name: '', qty: 1, price: 0 }] };
  const items = h('div'), draw = () => mount(items, m.items.map((it, i) => h('div', { class: 'row mb' }, input({ placeholder: 'Item', value: it.name, onInput: (e) => (it.name = e.target.value) }), input({ type: 'number', min: 1, value: it.qty, style: { width: '70px' }, 'aria-label': 'Qty', onInput: (e) => (it.qty = +e.target.value) }), input({ type: 'number', min: 0, value: it.price, style: { width: '100px' }, 'aria-label': 'Price', onInput: (e) => (it.price = +e.target.value) }), btn('', { icon: 'x', kind: 'icon ghost', aria: 'Remove item', onClick: () => { m.items.splice(i, 1); draw(); } }))));
  draw();
  openModal({ title: 'New order', body: h('div', {}, h('div', { class: 'grid g2' }, field('Customer name', input({ onInput: (e) => (m.customer_name = e.target.value) })), field('WhatsApp number', input({ onInput: (e) => (m.phone = e.target.value) }))), field('Address', input({ onInput: (e) => (m.address = e.target.value) })), h('div', { class: 'lbl mb' }, 'Items (name · qty · unit price)'), items, btn('Add item', { size: 'sm', icon: 'plus', onClick: () => { m.items.push({ name: '', qty: 1, price: 0 }); draw(); } })),
    actions: [{ label: 'Cancel' }, { label: 'Create order', primary: true, onClick: async () => { await post('/api/orders', m); toast('Order created', 'ok'); done(); } }] });
  void icon; void loading; void pills;
}
