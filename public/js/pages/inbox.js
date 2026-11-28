import { get, post, put, uploadFile } from '../api.js';
import { S, can, hooks } from '../state.js';
import { h, mount, clear, icon, btn, input, textarea, select, field, pageHead, avatar, toast, openModal, fmtTime, fmtDate, timeAgo, badge, pills, empty, loading, cap, notice, debounce } from '../ui.js';

const dayKey = (d) => new Date(d).toDateString();
const tick = (m) => (m.direction !== 'out' ? null : m.status === 'failed' ? h('span', { title: m.error, style: { color: 'var(--bad)' } }, '⚠ failed') : m.status === 'queued' || m.status === 'sending' ? '🕓' : m.status === 'sent' ? '✓' : h('span', { style: { color: m.status === 'read' ? '#2563eb' : 'inherit' } }, '✓✓'));

export default async function render({ el, onCleanup }) {
  const st = { filter: 'all', search: '', convs: [], active: null, data: null, timer: null };
  const listBox = h('div', { class: 'list' }), chatBox = h('div', { class: 'chat' }), infoBox = h('div', { class: 'info' });
  const wrap = h('div', { class: 'inbox' }, listBox, chatBox, infoBox);
  const head = pageHead({ title: 'Inbox', subtitle: 'Shared team inbox: reply to customers, assign chats and add notes.', tutorial: 'inbox', actions: [] });
  const diag = h('div');
  mount(el, head, diag, wrap);
  // tell the owner why customer messages are not arriving (the usual causes are on the Meta side)
  (async () => {
    if (!can('settings.manage') || S.status?.test_mode) return;
    try {
      const { events } = await get('/api/settings/whatsapp/events');
      const lastMsg = events.find((e) => e.kind === 'message');
      const fix = btn('Open WhatsApp Configuration', { size: 'sm', onClick: () => { location.hash = '#/settings/whatsapp'; } });
      if (lastMsg && !lastMsg.ok) mount(diag, notice('warn', h('b', {}, 'WhatsApp messages are being rejected: '), lastMsg.summary, ' ', fix), h('div', { class: 'mb' }));
      else if (!events.length) mount(diag, notice('info', h('b', {}, 'Nothing has reached the webhook yet. '), 'In Meta → WhatsApp → Configuration set the Callback URL and Verify Token, click Verify, then subscribe to the “messages” field. ', fix), h('div', { class: 'mb' }));
    } catch { /* not allowed or offline */ }
  })();

  async function loadList() {
    const r = await get(`/api/inbox/conversations?filter=${st.filter}&search=${encodeURIComponent(st.search)}`);
    st.convs = r.conversations; drawList(); hooks.refreshStatus();
  }
  // the search box, filters and refresh button are built ONCE so polling never steals focus or resets scrolling
  const searchIn = input({ placeholder: 'Search by Name and Mobile', value: st.search, 'aria-label': 'Search conversations', onInput: debounce(() => { st.search = searchIn.value; loadList(); }, 300) });
  const pillBox = h('div', { class: 'conv-pills' }), rowsBox = h('div', { class: 'conv-rows' });
  const menu = h('div', { class: 'conv-menu hidden' }, [['mine', 'Assigned to me'], ['unassigned', 'Unassigned']].map(([k, l]) => h('button', { type: 'button', onClick: () => { st.filter = st.filter === k ? 'all' : k; menu.classList.add('hidden'); drawPills(); loadList(); } }, l)));
  const filterBtn = h('button', { type: 'button', class: 'conv-fbtn', 'aria-label': 'More filters', title: 'More filters', onClick: () => menu.classList.toggle('hidden') }, icon('sliders'));
  function drawPills() {
    mount(pillBox, [['all', 'All'], ['unread', 'Unread'], ['replied', 'Replied']].map(([k, l]) => h('button', { type: 'button', class: `cpill ${st.filter === k ? 'on' : ''}`, onClick: () => { st.filter = k; drawPills(); loadList(); } }, l)),
      ['mine', 'unassigned'].includes(st.filter) ? h('button', { type: 'button', class: 'cpill on', onClick: () => { st.filter = 'all'; drawPills(); loadList(); } }, st.filter === 'mine' ? 'Mine ×' : 'Unassigned ×') : null);
    filterBtn.classList.toggle('on', ['mine', 'unassigned'].includes(st.filter));
  }
  mount(listBox, h('div', { class: 'conv-top' }, h('div', { class: 'conv-search' }, icon('search', 'sm'), searchIn), filterBtn, menu),
    h('div', { class: 'conv-bar' }, pillBox, btn('', { icon: 'refresh', kind: 'icon ghost', aria: 'Refresh', onClick: loadList })), rowsBox);
  drawPills();
  function drawList() {
    const keep = rowsBox.scrollTop;
    mount(rowsBox, st.convs.length ? st.convs.map((c) => h('div', { class: `conv ${st.active === c.id ? 'active' : ''}`, tabindex: '0', role: 'button', onClick: () => open(c.id), onKeydown: (e) => e.key === 'Enter' && open(c.id) },
        avatar(c), h('div', { class: 'meta' }, h('b', {}, c.name || c.phone), h('span', {}, c.last_message_preview || '')), h('div', { class: 'col', style: { alignItems: 'flex-end', gap: '4px' } }, h('span', { class: 'small muted' }, timeAgo(c.last_message_at)), c.unread ? h('span', { class: 'unread' }, c.unread) : null)))
        : empty({ title: 'No conversations', text: st.filter === 'all' && !st.search ? 'Messages from customers will show up here.' : 'Nothing matches this filter.' }));
    rowsBox.scrollTop = keep;
    const sim = S.status?.test_mode && can('inbox.reply');
    const act = head.querySelector('.actions');
    if (sim && act && !act.querySelector('[data-sim]')) { const b = btn('Simulate customer message', { icon: 'chat', onClick: simulate }); b.dataset.sim = '1'; act.append(b); }
  }
  function simulate() {
    const phone = input({ value: st.data?.contact.phone || '919812345678' }), name = input({ placeholder: 'Customer name (optional)' }), text = textarea({ placeholder: 'e.g. What is the price?  (try: hello, price, hours, STOP)' });
    openModal({ title: 'Simulate an incoming customer message', body: h('div', {}, notice('info', 'Test mode only. This behaves exactly like a message arriving from WhatsApp: it creates the contact, shows in the Inbox and triggers your flows, chatbot rules and AI bot.'), h('div', { class: 'mt' }), field('Customer phone', phone), field('Name', name), field('Message', text)),
      actions: [{ label: 'Cancel' }, { label: 'Receive message', primary: true, onClick: async () => { const r = await post('/api/inbox/simulate', { phone: phone.value, name: name.value, text: text.value }); await loadList(); if (r.contact_id) open(r.contact_id); } }] });
  }

  async function open(id) {
    st.active = id; wrap.classList.add('chat-open');
    st.data = await get(`/api/inbox/conversations/${id}`);
    drawChat(); drawInfo(); drawList(); hooks.refreshStatus();
  }

  function drawChat() {
    const { contact, messages, quick_replies } = st.data;
    const prevTa = chatBox.querySelector('textarea.msg-in'), prevBody = chatBox.querySelector('#chat-body');
    const draft = prevTa && prevTa.dataset.cid === String(contact.id) ? prevTa.value : '';
    const sameChat = prevBody && prevBody.dataset.cid === String(contact.id);
    const nearBottom = !sameChat || prevBody.scrollHeight - prevBody.scrollTop - prevBody.clientHeight < 90, keepTop = sameChat ? prevBody.scrollTop : 0;
    const body = h('div', { class: 'chat-body', id: 'chat-body', 'data-cid': String(contact.id) });
    let last = null;
    for (const m of messages) {
      if (dayKey(m.created_at) !== last) { last = dayKey(m.created_at); body.append(h('div', { class: 'day-sep' }, fmtDate(m.created_at))); }
      body.append(h('div', { class: `bubble ${m.direction === 'out' ? 'out' : ''} ${['bot', 'flow', 'ai'].includes(m.source) ? 'bot' : ''} ${m.status === 'failed' ? 'failed' : ''}` },
        m.type === 'image' && m.media_url ? h('img', { src: m.media_url, alt: 'Image', loading: 'lazy' }) : null,
        m.type === 'video' && m.media_url ? h('video', { src: m.media_url, controls: true }) : null,
        ['document', 'audio'].includes(m.type) && m.media_url ? h('a', { href: m.media_url, target: '_blank', rel: 'noopener' }, `${cap(m.type)} attachment`) : null,
        m.template_name ? h('div', { class: 'small muted' }, `Template: ${m.template_name}`) : null, m.body,
        h('div', { class: 'm' }, ['bot', 'flow', 'ai'].includes(m.source) ? h('span', {}, `${cap(m.source)} · `) : null, fmtTime(m.created_at), tick(m)), m.error ? h('div', { class: 'small', style: { color: 'var(--bad)' } }, m.error) : null));
    }
    const closed = !contact.window_open;
    const ta = textarea({ placeholder: closed ? 'More than 24 hours since the customer wrote. Send a template to restart the chat.' : 'Type a message', disabled: closed || contact.blocked || !can('inbox.reply'), 'aria-label': 'Message', rows: 1, class: 'input msg-in', 'data-cid': String(contact.id),
      onKeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } } });
    ta.value = draft;
    const emojiPop = h('div', { class: 'emoji-pop up hidden' }, ['😊', '😀', '😍', '🙏', '👍', '👋', '🎉', '🔥', '✨', '❤️', '✅', '⭐', '🎁', '💰', '📦', '🚚', '📞', '📍', '⏰', '👉', '❗', '🛍️', '💯', '🙌'].map((x) => h('button', { type: 'button', onClick: () => { const a = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, a) + x + ta.value.slice(ta.selectionEnd ?? a); ta.focus(); ta.setSelectionRange(a + x.length, a + x.length); emojiPop.classList.add('hidden'); } }, x)));
    const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,video/mp4,application/pdf', class: 'hidden', onChange: async () => {
      const f = fileIn.files[0]; if (!f) return;
      try { const up = await uploadFile(f); const type = f.type.startsWith('video') ? 'video' : f.type === 'application/pdf' ? 'document' : 'image'; await post(`/api/inbox/conversations/${contact.id}/messages`, { media_url: up.url, type, text: ta.value }); await open(contact.id); loadList(); } catch (e) { toast(e.message, 'err'); }
      fileIn.value = '';
    } });
    async function send() {
      const text = ta.value.trim(); if (!text) return;
      try { await post(`/api/inbox/conversations/${contact.id}/messages`, { text }); ta.value = ''; await open(contact.id); loadList(); }
      catch (e) { toast(e.message, 'err'); if (e.details?.code === 'WINDOW_CLOSED') open(contact.id); }
    }
    const qr = quick_replies.length ? select([['', 'Quick replies…'], ...quick_replies.map((q, i) => [String(i), q.title])], '', { style: { width: '150px' }, 'aria-label': 'Quick replies', onChange: (e) => { if (e.target.value !== '') { ta.value = quick_replies[+e.target.value].text; ta.focus(); } e.target.value = ''; } }) : null;
    mount(chatBox,
      h('div', { class: 'chat-head' }, h('button', { class: 'btn icon ghost', style: { display: window.innerWidth < 800 ? '' : 'none' }, 'aria-label': 'Back to conversations', onClick: () => wrap.classList.remove('chat-open') }, icon('back')), avatar(contact),
        h('div', { class: 'grow' }, h('b', {}, contact.name || contact.phone), h('div', { class: 'small muted' }, contact.phone)),
        closed ? badge('24h window closed', 'warn') : badge('Replies allowed', 'ok'), contact.bot_paused ? badge('Bot paused', 'info') : null, contact.blocked ? badge('Blocked', 'bad') : null),
      body,
      closed && !contact.blocked ? h('div', { style: { padding: '8px 12px 0' } }, notice('warn', 'WhatsApp only allows free-text replies within 24 hours of the customer\'s last message. Use an approved template to message them now.')) : null,
      h('div', { class: 'composer-wrap' }, emojiPop, h('div', { class: 'composer' },
        h('button', { type: 'button', class: 'cbtn', 'aria-label': 'Emoji', title: 'Emoji', disabled: closed || !can('inbox.reply'), onClick: () => emojiPop.classList.toggle('hidden') }, icon('smile')), ta,
        qr, h('button', { type: 'button', class: 'cbtn', 'aria-label': 'Attach file', title: 'Attach file', disabled: closed || !can('inbox.reply'), onClick: () => fileIn.click() }, icon('clip')), fileIn,
        btn('Template', { icon: 'file', size: 'sm', disabled: !can('inbox.reply') || contact.blocked, kind: closed ? 'primary' : '', onClick: () => sendTemplate(contact) }),
        h('button', { type: 'button', class: 'csend', 'aria-label': 'Send', title: 'Send', disabled: closed || contact.blocked || !can('inbox.reply'), onClick: send }, icon('send'))),
        h('div', { class: 'chat-brand' }, S.brand?.logo_url ? h('img', { src: S.brand.logo_url, alt: '' }) : null, h('span', {}, `${S.brand?.name || 'Code of X'} · Live Chat`))));
    body.scrollTop = nearBottom ? body.scrollHeight : keepTop;
  }

  async function sendTemplate(contact) {
    const { templates } = await get('/api/templates?status=APPROVED');
    if (!templates.length) return toast('No approved templates yet. Create and sync one in Message Templates.', 'err');
    const sel = select(templates.map((t) => [t.id, t.name]), templates[0].id), varsBox = h('div'), prev = h('div', { class: 'wa-preview mt' });
    let vals = [];
    const draw = () => {
      const t = templates.find((x) => String(x.id) === String(sel.value));
      vals = Array.from({ length: t.variables }, (_, i) => vals[i] ?? (i === 0 ? contact.name?.split(' ')[0] || '' : ''));
      mount(varsBox, vals.map((v, i) => field(`Value for {{${i + 1}}}`, input({ value: v, onInput: (e) => { vals[i] = e.target.value; paint(t); } }))));
      paint(t);
    };
    const paint = (t) => mount(prev, h('div', { class: 'bubble' }, t.body.replace(/\{\{(\d+)\}\}/g, (_, n) => vals[n - 1] || `{{${n}}}`)));
    sel.addEventListener('change', draw); draw();
    openModal({ title: `Send template to ${contact.name || contact.phone}`, body: h('div', {}, field('Template', sel), varsBox, prev),
      actions: [{ label: 'Cancel' }, { label: 'Send template', primary: true, onClick: async () => { await post(`/api/inbox/conversations/${contact.id}/messages`, { template_id: +sel.value, vars: vals }); toast('Template queued', 'ok'); await open(contact.id); loadList(); } }] });
  }

  async function drawInfo() {
    const { contact, orders } = st.data;
    let agents = [];
    try { agents = (await get('/api/team/agents')).agents; } catch { /* viewer */ }
    const tags = [...contact.tags];
    const tagBox = h('div', { class: 'row gap-4 wrap' });
    const drawTags = () => mount(tagBox, tags.map((t) => h('span', { class: 'tag' }, t, can('inbox.reply') ? h('button', { 'aria-label': `Remove ${t}`, onClick: () => { tags.splice(tags.indexOf(t), 1); drawTags(); } }, '×') : null)));
    drawTags();
    const tagIn = input({ placeholder: 'Add tag and press Enter', onKeydown: (e) => { if (e.key === 'Enter' && tagIn.value.trim()) { tags.push(tagIn.value.trim()); tagIn.value = ''; drawTags(); } } });
    const notes = textarea({ value: contact.notes || '', placeholder: 'Internal notes' });
    const assign = select([['', 'Unassigned'], ...agents.map((a) => [a.id, a.name])], contact.assigned_to ?? '', { 'aria-label': 'Assign to', disabled: !can('inbox.reply'), onChange: async () => { await put(`/api/inbox/conversations/${contact.id}`, { assigned_to: assign.value ? +assign.value : null }); toast('Assigned', 'ok'); loadList(); } });
    const update = async (patch, msg) => { await put(`/api/inbox/conversations/${contact.id}`, patch); toast(msg, 'ok'); await open(contact.id); loadList(); };
    mount(infoBox, h('div', { class: 'card-b col', style: { alignItems: 'center', textAlign: 'center', borderBottom: '1px solid var(--line)' } }, avatar(contact, 'lg'), h('b', {}, contact.name || '(no name)'), h('span', { class: 'muted' }, contact.phone),
      h('div', { class: 'row' }, btn(contact.blocked ? 'Unblock' : 'Block', { size: 'sm', kind: 'danger', icon: 'x', disabled: !can('inbox.reply'), onClick: () => update({ blocked: !contact.blocked }, contact.blocked ? 'Unblocked' : 'Blocked') }),
        btn(contact.bot_paused ? 'Resume bot' : 'Pause bot', { size: 'sm', icon: 'bot', disabled: !can('inbox.reply'), onClick: () => update({ bot_paused: !contact.bot_paused }, contact.bot_paused ? 'Bot resumed' : 'Bot paused for this contact') }))),
      h('div', { class: 'card-b' }, field('Assigned to', assign), h('div', { class: 'field' }, h('label', {}, 'Tags'), tagBox, can('inbox.reply') ? tagIn : null), field('Notes', notes),
        can('inbox.reply') ? btn('Save', { kind: 'primary', onClick: async () => { await put(`/api/inbox/conversations/${contact.id}`, { tags, notes: notes.value }); toast('Saved', 'ok'); loadList(); } }) : null),
      h('div', { class: 'card-b', style: { borderTop: '1px solid var(--line)' } }, h('h3', { style: { marginBottom: '8px' } }, 'Details'), h('dl', { class: 'kv' }, h('dt', {}, 'City'), h('dd', {}, contact.city || '—'), h('dt', {}, 'Email'), h('dd', {}, contact.email || '—'), h('dt', {}, 'Source'), h('dd', {}, cap(contact.source)), h('dt', {}, 'Broadcasts'), h('dd', {}, contact.subscribed ? 'Subscribed' : 'Unsubscribed'))),
      h('div', { class: 'card-b', style: { borderTop: '1px solid var(--line)' } }, h('h3', { style: { marginBottom: '8px' } }, 'Order history'),
        orders.length ? orders.map((o) => h('div', { class: 'small', style: { marginBottom: '8px' } }, h('b', {}, `₹${o.total}`), ' · ', cap(o.status), h('div', { class: 'muted' }, o.items.map((i) => i.name).join(', '), ' · ', fmtDate(o.created_at)))) : h('span', { class: 'muted small' }, 'No orders yet')));
  }

  mount(chatBox, h('div', { class: 'chat-empty' }, S.brand?.logo_url ? h('img', { src: S.brand.logo_url, alt: S.brand.name }) : null, h('h3', {}, 'Select a conversation'), h('p', {}, 'Choose a chat on the left to read and reply.')));
  mount(infoBox, h('div', { class: 'empty small' }, 'Contact details appear here.'));
  await loadList();
  const q = new URLSearchParams(location.hash.split('?')[1] || '').get('contact');
  if (q) open(+q);
  st.timer = setInterval(async () => { if (document.hidden) return; try { await loadList(); if (st.active && !document.activeElement?.matches?.('textarea,input')) { const prev = st.data?.messages.length; const r = await get(`/api/inbox/conversations/${st.active}`); if (r.messages.length !== prev || r.messages.at(-1)?.status !== st.data.messages.at(-1)?.status) { st.data = r; drawChat(); } } } catch { /* ignore transient */ } }, 6000);
  onCleanup(() => clearInterval(st.timer));
  void clear; void loading;
}
