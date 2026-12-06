import { get, post, del } from '../api.js';
import { can, navigate, hooks } from '../state.js';
import { h, mount, icon, btn, input, select, field, pageHead, tutorialParts, toast, openModal, confirmDialog, empty, loading, statusBadge, badge, notice, fmtDateTime, num, check, pills, mediaField } from '../ui.js';
import { waPreview } from './templates.js';

const VAR_SOURCES = [['name', 'Contact name'], ['first_name', 'First name'], ['phone', 'Phone number'], ['city', 'City'], ['text', 'Fixed text…']];

export default async function render({ el, onCleanup }) {
  const st = { tab: 'all', page: 0, size: Number(localStorage.getItem('bsa.camp.rows')) || 10 };
  const tut = tutorialParts('campaigns'), box = h('div');
  tut.showBtn.classList.add('topbar-tut'); hooks.topExtra = tut.showBtn; hooks.refreshStatus();
  onCleanup?.(() => { clearTimeout(box.t); hooks.topExtra = null; tut.showBtn.remove(); hooks.refreshStatus(); });
  const panel = detailPanel();
  mount(el, tut.card, panel.el, box);
  let all = [], totals = null;
  const isShopify = (c) => (c.audience?.tags || []).some((t) => /shopify/i.test(t)) || /shopify/i.test(c.name);
  async function load() {
    const { campaigns, totals: t } = await get('/api/campaigns');
    all = campaigns; totals = t; panel.update(campaigns);
    const pend = sessionStorage.getItem('bsa.tpl'), aud = sessionStorage.getItem('bsa.audience');
    if ((pend || aud) && can('campaigns.manage')) { sessionStorage.removeItem('bsa.tpl'); sessionStorage.removeItem('bsa.audience'); create(load, { template_id: pend, contact_ids: aud }); }
    draw();
    clearTimeout(box.t);
    if (all.some((c) => ['running', 'scheduled'].includes(c.status))) box.t = setTimeout(() => { if (document.body.contains(box)) load(); }, 4000);
  }
  function draw() {
    const list = st.tab === 'shopify' ? all.filter(isShopify) : all;
    const pages = Math.max(1, Math.ceil(list.length / st.size)); st.page = Math.min(st.page, pages - 1);
    const rows = list.slice(st.page * st.size, st.page * st.size + st.size);
    const from = list.length ? st.page * st.size + 1 : 0, to = Math.min(list.length, (st.page + 1) * st.size);
    const tabBtn = (k, l) => h('button', { type: 'button', class: `camp-tab${st.tab === k ? ' on' : ''}`, onClick: () => { st.tab = k; st.page = 0; draw(); } }, l);
    const cols = [['Campaign Name', 240], ['Template Name', 220], ['Created Date', 170], ['Scheduled Date', 170], ['Total Audience', 140], ['Status', 130], ['Action', 200]];
    const table = h('table', { class: 't camp-table' }, h('thead', {}, h('tr', {}, cols.map(([l]) => h('th', {}, l)))),
      h('tbody', {}, rows.map((c) => h('tr', {}, h('td', {}, h('a', { href: '#', onClick: (e) => { e.preventDefault(); { panel.update(all, c.id); panel.root.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; } }, c.name)), h('td', { class: 'mono' }, c.template_name), h('td', { class: 'muted nowrap' }, fmtDateTime(c.created_at)),
        h('td', { class: 'muted nowrap' }, c.scheduled_at ? fmtDateTime(c.scheduled_at) : '—'), h('td', {}, num(c.total)), h('td', {}, statusBadge(c.status)),
        h('td', {}, h('div', { class: 'row' }, btn('Details', { size: 'sm', onClick: () => { panel.update(all, c.id); panel.root.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }),
          can('campaigns.manage') && ['scheduled', 'running', 'draft'].includes(c.status) ? btn('Cancel', { size: 'sm', kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Cancel campaign', message: 'Queued messages that have not been sent yet will be cancelled. Messages already sent stay as they are.', confirmLabel: 'Cancel campaign', danger: true })) { await post(`/api/campaigns/${c.id}/cancel`); toast('Campaign cancelled', 'ok'); load(); } } }) : null,
          can('campaigns.manage') && c.status !== 'running' ? btn('', { icon: 'trash', kind: 'icon ghost', size: 'sm', aria: `Delete ${c.name}`, onClick: async () => { if (await confirmDialog({ title: 'Delete campaign', message: `Delete "${c.name}"? Message logs are kept.`, confirmLabel: 'Delete', danger: true })) { await del(`/api/campaigns/${c.id}`); toast('Campaign deleted', 'ok'); load(); } } }) : null))))));
    resizable(table, 'campaigns', cols.map(([, w]) => w));
    const sizeSel = select([10, 25, 50, 100].map((n) => [String(n), String(n)]), String(st.size), { 'aria-label': 'Rows per page', onChange: (e) => { st.size = Number(e.target.value); localStorage.setItem('bsa.camp.rows', st.size); st.page = 0; draw(); } });
    mount(box, h('div', { class: 'camp-top' }, h('div', { class: 'camp-tabs' }, tabBtn('all', 'All Campaigns'), tabBtn('shopify', 'Shopify Campaigns')),
        can('campaigns.manage') ? btn('Create Campaign', { kind: 'primary', onClick: () => create(load) }) : null),
      totals ? h('div', { class: 'grid g4 mb' }, [['Campaigns', totals.campaigns], ['Total audience', totals.audience], ['Templates sent', totals.sent], ['Delivered', totals.delivered, pct(totals.delivered, totals.sent)], ['Seen (read)', totals.read, pct(totals.read, totals.delivered)], ['Failed', totals.failed, pct(totals.failed, totals.sent + totals.failed)], ['Waiting to send', totals.queued]].map(([l, n, p]) => h('div', { class: 'card stat' }, h('div', { class: 'l' }, l), h('div', { class: 'n' }, num(n)), p ? h('div', { class: 'small muted' }, p) : null))) : null,
      h('div', { class: 'camp-stat-row' }, h('div', { class: 'camp-stat' }, h('span', { class: 'camp-ic' }, icon('megaphone')), h('div', {}, h('div', { class: 'muted' }, st.tab === 'shopify' ? 'Shopify Campaigns' : 'Total Campaigns'), h('b', {}, num(list.length)))),
        btn('Refresh', { kind: 'primary', onClick: load })),
      h('div', { class: 'camp-card' }, h('div', { class: 'camp-hint' }, icon('grip', 'sm'), 'Drag column edges to resize • widths are saved automatically'),
        list.length ? h('div', { class: 'table-wrap' }, table) : h('div', { class: 'camp-empty' }, h('div', { class: 'camp-empty-ic' }, icon('inbox')), h('b', {}, st.tab === 'shopify' ? 'No Shopify campaigns yet' : 'No campaigns yet'),
          h('span', { class: 'muted' }, st.tab === 'shopify' ? 'Tag your Shopify customers with “shopify” and create a campaign for them.' : 'Create your first campaign to get started')),
        h('div', { class: 'camp-foot' }, h('label', { class: 'camp-rows' }, 'Rows per page:', sizeSel), h('span', { class: 'muted' }, `${from}–${to} of ${list.length}`),
          h('div', { class: 'row', style: { gap: '6px' } }, btn('', { icon: 'back', kind: 'icon', aria: 'Previous page', disabled: st.page === 0, onClick: () => { st.page--; draw(); } }), btn('', { icon: 'chevronr', kind: 'icon', aria: 'Next page', disabled: st.page >= pages - 1, onClick: () => { st.page++; draw(); } })))));
  }
  await load();
}

/** Drag a column edge to resize; the widths are remembered per browser. */
function resizable(table, key, defaults) {
  let saved; try { saved = JSON.parse(localStorage.getItem(`bsa.cols.${key}`) || 'null'); } catch { saved = null; }
  const widths = Array.isArray(saved) && saved.length === defaults.length ? saved : [...defaults];
  const colgroup = h('colgroup', {}, widths.map((w) => h('col', { style: { width: `${w}px` } })));
  const apply = () => { table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`; widths.forEach((w, i) => { colgroup.children[i].style.width = `${w}px`; }); };
  table.prepend(colgroup); table.style.tableLayout = 'fixed'; apply();
  [...table.querySelectorAll('th')].forEach((th, i) => {
    const grip = h('span', { class: 'col-rs', title: 'Drag to resize' }); th.append(grip);
    grip.addEventListener('mousedown', (e) => {
      e.preventDefault(); const x0 = e.clientX, w0 = widths[i];
      const move = (ev) => { widths[i] = Math.max(90, w0 + ev.clientX - x0); apply(); };
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); document.body.classList.remove('col-resizing'); localStorage.setItem(`bsa.cols.${key}`, JSON.stringify(widths)); };
      document.body.classList.add('col-resizing'); document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  });
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '');

/** Live detail panel shown at the top of the page: newest campaign by default, pick any other from the dropdown. */
function detailPanel() {
  const root = h('div', { class: 'card mb' }), f = { status: '' };
  let id = null, list = [], data = null;
  const sel = (st) => ['queued', 'sending'].includes(st) ? 'queued' : st;
  const match = (m) => !f.status || (f.status === 'queued' ? sel(m.status) === 'queued' : f.status === 'sent' ? ['sent', 'delivered', 'read'].includes(m.status) : f.status === 'delivered' ? ['delivered', 'read'].includes(m.status) : m.status === f.status);
  function paint() {
    if (!list.length) return mount(root, h('div', { class: 'muted' }, 'No campaigns yet. Create one and its numbers will show here.'));
    const picker = select(list.map((c) => [String(c.id), `${c.name} — ${fmtDateTime(c.created_at)}`]), String(id), { 'aria-label': 'Choose campaign', style: { maxWidth: '420px' }, onChange: (e) => { id = Number(e.target.value); f.status = ''; fetchOne(); } });
    const head = h('div', { class: 'row wrap', style: { justifyContent: 'space-between', gap: '10px', marginBottom: '10px' } }, h('div', { class: 'row', style: { gap: '10px' } }, h('b', {}, 'Campaign report'), picker), btn('Refresh', { size: 'sm', onClick: () => refresh() }));
    if (!data) return mount(root, head, loading());
    const { campaign: c, messages, errors } = data, s2 = c.stats;
    const card = ([l, n, p, k]) => h('button', { type: 'button', class: 'card stat', style: { textAlign: 'left', cursor: k ? 'pointer' : 'default', outline: k && f.status === k ? '2px solid var(--primary, #0f6b5a)' : 'none' }, onClick: () => { if (!k) return; f.status = f.status === k ? '' : k; paint(); } }, h('div', { class: 'l' }, l), h('div', { class: 'n' }, num(n)), p ? h('div', { class: 'small muted' }, p) : null);
    const rows = messages.filter(match);
    mount(root, head,
      h('div', { class: 'row wrap small muted mb', style: { gap: '16px' } }, [['Template', c.template_name], ['Status', c.status], ['Created', fmtDateTime(c.created_at)], ['Scheduled', c.scheduled_at ? fmtDateTime(c.scheduled_at) : '—']].map(([k, v]) => h('span', {}, `${k}: `, h('b', {}, v)))),
      h('div', { class: 'grid g4 mb' }, [['Audience', c.total, '', ''], ['Sent', s2.sent, pct(s2.sent, c.total), 'sent'], ['Delivered', s2.delivered, pct(s2.delivered, s2.sent), 'delivered'], ['Seen (read)', s2.read, pct(s2.read, s2.delivered), 'read'], ['Failed', s2.failed, pct(s2.failed, c.total), 'failed'], ['Waiting', s2.queued, '', 'queued']].map(card)),
      errors?.length ? notice('bad', `Why messages failed: ${errors.map((e) => `${e.reason} (${e.n})`).join(' • ')}`) : null,
      h('div', { class: 'small muted mb' }, `Messages${messages.length >= 500 ? ' (first 500)' : ''} — tap a box above to filter${f.status ? ` (showing: ${f.status})` : ''}`),
      h('div', { class: 'table-wrap', style: { maxHeight: '320px', overflow: 'auto' } }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Contact', 'Phone', 'Status', 'Last update', 'Detail'].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.length ? rows.map((m) => h('tr', {}, h('td', {}, m.contact_name || '—'), h('td', { class: 'mono' }, m.phone), h('td', {}, statusBadge(m.status)), h('td', { class: 'small muted nowrap' }, fmtDateTime(m.updated_at || m.created_at)), h('td', { class: 'small muted' }, m.error || ''))) : [h('tr', {}, h('td', { colspan: 5, class: 'muted' }, 'No messages in this filter.'))]))),
      h('div', { class: 'mt' }, h('a', { href: `#/logs?campaign=${c.id}` }, 'Open in Message Logs →')));
  }
  async function fetchOne() { data = null; paint(); try { data = await get(`/api/campaigns/${id}`); } catch { data = null; } paint(); }
  async function refresh() { if (id == null) return; try { data = await get(`/api/campaigns/${id}`); } catch { /* keep old */ } paint(); }
  return {
    el: root,
    /** campaigns = newest first; keeps the user's pick, otherwise shows the newest. */
    update(campaigns, pick) {
      list = campaigns;
      const want = pick ?? (list.some((c) => c.id === id) ? id : list[0]?.id ?? null);
      const changed = want !== id; id = want;
      if (changed) { f.status = ''; return id == null ? paint() : fetchOne(); }
      return refresh();
    },
    root,
  };
}

async function create(done, prefill = {}) {
  const [{ templates }, { groups }, cts] = await Promise.all([get('/api/templates?status=APPROVED'), get('/api/groups'), get('/api/contacts?limit=5')]);
  if (!templates.length) return openModal({ title: 'Create a template first', body: h('div', {}, h('p', {}, 'You need an approved WhatsApp message template before creating a campaign. Templates make sure your messages follow WhatsApp\'s guidelines.'), notice('warn', 'Template approval by Meta usually takes 24–48 hours.')), actions: [{ label: 'Maybe later' }, { label: 'Create Template', primary: true, onClick: () => navigate('/templates') }] });
  const m = { header_media_url: '', name: '', template_id: prefill.template_id ? +prefill.template_id : templates[0].id, audience: { type: 'all', group_ids: [], tags: [] }, variables: [], texts: [], when: 'now', schedule_at: '' };
  const name = input({ placeholder: 'e.g. Diwali Sale Announcement', onInput: () => (m.name = name.value) }), tpl = select(templates.map((t) => [t.id, t.name]), m.template_id, { onChange: () => { m.template_id = +tpl.value; m.variables = []; m.header_media_url = ''; drawVars(); drawMedia(); } });
  const varsBox = h('div'), prev = h('div'), audBox = h('div'), count = h('div', { class: 'muted small' }), when = h('div');
  const cur = () => templates.find((t) => t.id === m.template_id);
  const drawVars = () => {
    const t = cur(); m.variables = Array.from({ length: t.variables }, (_, i) => m.variables[i] || (i === 0 ? 'first_name' : 'name'));
    mount(varsBox, t.variables ? [h('div', { class: 'lbl' }, 'Fill template variables for each contact'), m.variables.map((v, i) => {
      const kind = v.startsWith('text:') ? 'text' : v;
      const txt = input({ value: v.startsWith('text:') ? v.slice(5) : '', placeholder: 'Fixed text, e.g. SAVE20', class: `input ${kind === 'text' ? '' : 'hidden'}`, onInput: () => { m.variables[i] = 'text:' + txt.value; paintPrev(); } });
      const s = select(VAR_SOURCES, kind, { style: { maxWidth: '190px' }, onChange: () => { m.variables[i] = s.value === 'text' ? 'text:' + txt.value : s.value; txt.classList.toggle('hidden', s.value !== 'text'); paintPrev(); } });
      return h('div', { class: 'row mb' }, h('span', { class: 'mono', style: { width: '48px' } }, `{{${i + 1}}}`), s, txt);
    })] : h('div', { class: 'muted small' }, 'This template has no variables.'));
    paintPrev();
  };
  const sample = () => m.variables.map((v) => (v.startsWith('text:') ? v.slice(5) || '…' : { name: 'Priya Sharma', first_name: 'Priya', phone: '919876543210', city: 'Mumbai' }[v]));
  const mediaBox = h('div');
  const drawMedia = () => {
    const t = cur(), kind = t.header_type;
    if (!['IMAGE', 'VIDEO', 'DOCUMENT'].includes(kind)) return mount(mediaBox);
    mount(mediaBox, mediaField({ label: `${kind === 'IMAGE' ? 'Picture' : kind === 'VIDEO' ? 'Video' : 'File'} for this campaign`, value: m.header_media_url || '', purpose: 'media', kind: kind === 'IMAGE' ? 'image' : 'file', accept: kind === 'IMAGE' ? 'image/png,image/jpeg,image/webp' : kind === 'VIDEO' ? 'video/mp4' : 'application/pdf', hint: 'Optional. Leave empty to use the template\'s own picture. Pick a new one to send a different picture only in this campaign.', onChange: (v) => { m.header_media_url = v || ''; paintPrev(); } }));
  };
  const paintPrev = () => mount(prev, waPreview(m.header_media_url ? { ...cur(), header_media_url: m.header_media_url } : cur(), sample()));
  const drawAud = () => {
    const sel = new Set(m.audience.group_ids);
    mount(audBox, pills([['all', 'All contacts'], ['group', 'Groups'], ['tags', 'Tags']], m.audience.type, (k) => { m.audience.type = k; drawAud(); }),
      m.audience.type === 'group' ? h('div', { class: 'row wrap mt' }, groups.length ? groups.map((g) => check(`${g.name} (${g.members})`, sel.has(g.id), (v) => { v ? sel.add(g.id) : sel.delete(g.id); m.audience.group_ids = [...sel]; refreshCount(); })) : h('span', { class: 'muted' }, 'No groups yet. Create one in Contacts → Groups.')) : null,
      m.audience.type === 'tags' ? h('div', { class: 'mt' }, input({ placeholder: 'Comma-separated tags, e.g. VIP, Lead', onInput: (e) => { m.audience.tags = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); refreshCount(); } })) : null, count);
    refreshCount();
  };
  let tmr; const refreshCount = () => { clearTimeout(tmr); tmr = setTimeout(async () => { try { const r = await post('/api/campaigns/preview-audience', { audience: m.audience }); count.textContent = `${num(r.count)} contact(s) will receive this (unsubscribed and blocked contacts are skipped).`; } catch { /* */ } }, 200); };
  const sched = input({ type: 'datetime-local', onInput: () => (m.schedule_at = sched.value) });
  const drawWhen = () => mount(when, pills([['now', 'Send now'], ['later', 'Schedule']], m.when, (k) => { m.when = k; drawWhen(); }), m.when === 'later' ? h('div', { class: 'mt' }, sched, h('div', { class: 'small muted' }, 'Uses your browser\'s local time.')) : null);
  drawVars(); drawMedia(); drawAud(); drawWhen();
  void cts;
  openModal({ title: 'Create campaign', size: 'xl', body: h('div', { class: 'grid split-modal' }, h('div', {}, field('Campaign name', name), field('Template', tpl), mediaBox, varsBox, h('div', { class: 'field mt' }, h('label', {}, 'Audience'), audBox), h('div', { class: 'field' }, h('label', {}, 'When'), when)), h('div', {}, h('div', { class: 'lbl', style: { marginBottom: '6px' } }, 'Preview'), prev,
    prefill.contact_ids ? notice('info', 'Opened from Contacts: choose an audience above (selected contacts are not filtered automatically; tag them first to target them).') : null)),
    actions: [{ label: 'Cancel' }, { label: 'Create campaign', primary: true, onClick: async () => {
      if (!m.name.trim()) { toast('Give the campaign a name', 'err'); return false; }
      let schedule_at; if (m.when === 'later') { if (!m.schedule_at) { toast('Pick a date and time', 'err'); return false; } schedule_at = new Date(m.schedule_at).toISOString(); }
      const r = await post('/api/campaigns', { name: m.name, template_id: m.template_id, audience: m.audience, variables: m.variables, header_media_url: m.header_media_url || undefined, schedule_at, send_now: m.when === 'now' });
      toast(m.when === 'now' ? `Sending to ${r.audience_size} contact(s)` : `Scheduled for ${r.audience_size} contact(s)`, 'ok'); done();
    } }] });
  void badge;
}
