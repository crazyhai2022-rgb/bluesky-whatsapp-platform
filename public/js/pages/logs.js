import { get, post } from '../api.js';
import { can } from '../state.js';
import { h, mount, icon, btn, input, select, field, pageHead, toast, empty, loading, statusBadge, pager, num, fmtDateTime, cap, debounce, download } from '../ui.js';

const st = { page: 1, limit: 50, status: '', direction: '', source: '', search: '', from: '', to: '', campaign_id: '' };

export default async function render({ el }) {
  const c = new URLSearchParams(location.hash.split('?')[1] || '').get('campaign');
  if (c) st.campaign_id = c;
  const box = h('div');
  mount(el, pageHead({ title: 'Message Logs', subtitle: 'Every message with its delivery status: queued, sent, delivered, read or failed.', tutorial: 'logs',
    actions: [btn('Export CSV', { icon: 'download', onClick: async () => { const r = await get(`/api/logs/export?${qs()}`); download('message-logs.csv', r.csv); } })] }), box);
  const qs = () => new URLSearchParams(Object.fromEntries(Object.entries(st).filter(([k, v]) => v && !['page', 'limit'].includes(k)))).toString();
  async function load() {
    const d = await get(`/api/logs?${qs()}&page=${st.page}&limit=${st.limit}`);
    const search = input({ class: 'input search', placeholder: 'Search phone, name or text', value: st.search, 'aria-label': 'Search logs', onInput: debounce(() => { st.search = search.value; st.page = 1; load(); }, 300) });
    const f = (key, opts, label) => select([['', label], ...opts.map((o) => [o, cap(o)])], st[key], { 'aria-label': label, onChange: (e) => { st[key] = e.target.value; st.page = 1; load(); } });
    mount(box, h('div', { class: 'grid g6 mb' }, ['queued', 'sent', 'delivered', 'read', 'failed', 'received'].map((s) => h('button', { class: `card stat`, style: { textAlign: 'left', cursor: 'pointer', borderColor: st.status === s ? 'var(--accent)' : '' }, onClick: () => { st.status = st.status === s ? '' : s; st.page = 1; load(); } }, h('div', { class: 'l' }, cap(s)), h('div', { class: 'n' }, num((d.summary[s] || 0) + (s === 'queued' ? d.summary.sending || 0 : 0)))))),
      h('div', { class: 'card' }, h('div', { class: 'toolbar' }, search, f('status', ['queued', 'sent', 'delivered', 'read', 'failed', 'received'], 'All statuses'), f('direction', ['in', 'out'], 'Both directions'), f('source', ['campaign', 'agent', 'bot', 'flow', 'ai', 'customer', 'api'], 'All sources'),
        h('label', { class: 'row small muted' }, 'From', input({ type: 'date', value: st.from, onChange: (e) => { st.from = e.target.value; st.page = 1; load(); } })), h('label', { class: 'row small muted' }, 'To', input({ type: 'date', value: st.to, onChange: (e) => { st.to = e.target.value; st.page = 1; load(); } })),
        st.campaign_id ? btn('Clear campaign filter', { size: 'sm', onClick: () => { st.campaign_id = ''; history.replaceState(null, '', '#/logs'); load(); } }) : null),
        d.logs.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Time', 'Dir', 'Contact', 'Message', 'Source', 'Status', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, d.logs.map((m) => h('tr', {}, h('td', { class: 'muted nowrap' }, fmtDateTime(m.created_at)), h('td', {}, m.direction === 'in' ? icon('down', 'sm') : icon('up', 'sm')), h('td', {}, h('b', {}, m.contact_name || '—'), h('div', { class: 'small muted mono' }, m.phone)),
            h('td', { style: { maxWidth: '380px' } }, m.template_name ? h('span', { class: 'badge', style: { marginRight: '6px' } }, m.template_name) : null, (m.body || '').slice(0, 100), m.error ? h('div', { class: 'small', style: { color: 'var(--bad)' } }, m.error) : null),
            h('td', {}, cap(m.source), m.campaign_name ? h('div', { class: 'small muted' }, m.campaign_name) : null), h('td', {}, statusBadge(m.status)),
            h('td', {}, m.status === 'failed' && m.direction === 'out' && can('campaigns.manage') ? btn('Retry', { size: 'sm', onClick: async () => { const r = await post(`/api/logs/${m.id}/retry`); toast(r.status.status === 'failed' ? `Failed again: ${r.status.error}` : `Retried: ${r.status.status}`, r.status.status === 'failed' ? 'err' : 'ok'); load(); } }) : null)))))) :
          empty({ title: 'No messages match', text: 'Try changing or clearing the filters.' }),
        pager({ page: d.page, limit: d.limit, total: d.total }, (p) => { st.page = p; load(); })));
  }
  mount(box, loading());
  await load();
}
