import { get, post, put, del, uploadFile } from '../api.js';
import { startVoice } from '../voice.js';
import { messageMenu, closeMenu, attachMenu, quoteView, reactionView } from '../msgactions.js';
import { S, can, hooks } from '../state.js';
import { h, mount, clear, icon, btn, input, textarea, select, field, pageHead, tutorialParts, avatar, toast, openModal, fmtTime, fmtDate, timeAgo, badge, pills, empty, loading, cap, notice, debounce } from '../ui.js';

const dayKey = (d) => new Date(d).toDateString();
// Meta errors can carry a link and need action in Meta (e.g. add a payment method): make the link clickable and add a clear button.
const META_BILLING = 'https://business.facebook.com/billing_hub/payment_methods';
const META_NAME = 'https://business.facebook.com/latest/whatsapp_manager/phone_numbers/';
function errView(text, showBtn = true) {
  // the raw Meta text is hard to read: say it in plain words (the original stays in the tooltip)
  if (/131037|display name|eligibility/i.test(text)) {
    const waba = S.status?.waba_id, pay = waba ? `https://business.facebook.com/billing_hub/accounts/details/?asset_id=${encodeURIComponent(waba)}&account_type=whatsapp-business-account` : META_BILLING;
    const name = /display name/i.test(text), money = /payment|eligib|currency/i.test(text) && !name;
    const why = name ? 'Meta has not approved the display name of this WhatsApp number yet.' : money ? 'Meta needs a payment method on the WhatsApp (Messaging) account.' : 'Meta is blocking this WhatsApp number until the account is ready.';
    return h('div', { class: 'small', title: String(text), style: { color: 'var(--bad)' } }, `Not sent: ${why}`,
      showBtn ? h('div', {}, h('div', { class: 'muted', style: { margin: '4px 0 6px' } }, name ? 'Open the number in WhatsApp Manager → Profile → Display name and check its status. Once it shows Approved, messages go out. Then resend the failed ones.' : 'Add it on the Messaging accounts tab (not Ad accounts). Then resend the failed messages.'),
        h('div', { class: 'row wrap', style: { gap: '6px' } }, name ? h('a', { class: 'btn sm primary', href: META_NAME, target: '_blank', rel: 'noopener noreferrer' }, 'Check display name →') : h('a', { class: 'btn sm primary', href: pay, target: '_blank', rel: 'noopener noreferrer' }, 'Add payment method on Meta →'), name ? null : h('a', { class: 'btn sm', href: META_NAME, target: '_blank', rel: 'noopener noreferrer' }, 'Check display name →'))) : null);
  }
  return errViewRaw(text);
}
function errViewRaw(text) {
  const parts = String(text).split(/(https:\/\/[^\s]+)/g), url = String(text).match(/https:\/\/(?:business|www)\.facebook\.com\/[^\s]+/)?.[0];
  const billing = /payment|billing|eligib|currency/i.test(text);
  return h('div', { class: 'small', style: { color: 'var(--bad)', overflowWrap: 'anywhere' } }, parts.map((x) => (/^https:\/\//.test(x) ? h('a', { href: x, target: '_blank', rel: 'noopener noreferrer', style: { color: 'inherit', textDecoration: 'underline' } }, 'open on Meta') : x)),
    billing ? h('div', { style: { marginTop: '6px' } }, h('a', { class: 'btn sm primary', href: url || META_BILLING, target: '_blank', rel: 'noopener noreferrer' }, 'Add payment method on Meta →')) : null);
}
// Tap-to-reply buttons and list menus sent by a flow, shown the way the customer sees them
function interactiveView(m) {
  let p = {}; try { p = JSON.parse(m.payload || '{}'); } catch { /* ignore */ }
  const items = p.subtype === 'list' ? [p.button || 'Select'] : (p.buttons || []).map((b) => b.title);
  return h('div', { class: 'ia-btns' }, items.map((t) => h('span', { class: 'ia-btn' }, p.subtype === 'list' ? `☰ ${t}` : t)),
    p.subtype === 'list' ? h('div', { class: 'ia-list' }, (p.sections || []).flatMap((s) => (s.rows || []).map((r) => h('span', {}, r.title)))) : null);
}
const tplView = (m) => { try { return (typeof m.payload === 'string' ? JSON.parse(m.payload) : m.payload)?.view || {}; } catch { return {}; } };
const EMOJIS = [
  ['Offers & Marketing', '🔥 🎉 🎊 🎁 🏷️ 💥 ⚡ 📢 📣 🚀 🆕 🆓 💯 ⭐ 🌟 ✨ 🏆 🥇 👑 💎 🎯 📈 📊 💡 🔔 ⏰ ⏳ 📅 ❗ ‼️ 🔴 🟢'],
  ['Shopping & Payment', '🛍️ 🛒 💰 💸 💵 💳 🪙 🧾 📦 🚚 🏪 🏬 👗 👟 📱 💻 🍔 🍕 ☕ 💄 💍 🏠 🚗 ✈️'],
  ['Contact & Action', '📞 📲 💬 📩 📧 🔗 📍 🗺️ 🌐 📝 📌 📎 🔒 🛡️ ✅ ☑️ ✔️ ❌ ➡️ 👉 👇 👆 🔽 ▶️'],
  ['Smileys & Hands', '😊 😀 😄 😍 🤩 😎 🥳 😉 🙂 🤝 🙏 👍 👏 🙌 👋 👌 💪 ❤️ 💚 💙 🧡 💜 🌹 🎂'],
];
// WhatsApp only takes JPG/PNG up to 5 MB: turn WebP or heavy pictures into a normal JPG before uploading
async function forWhatsApp(f) {
  if (!f.type.startsWith('image/') || (['image/jpeg', 'image/png'].includes(f.type) && f.size <= 1024 * 1024)) return f;
  const img = await createImageBitmap(f);
  const k = Math.min(1, 2048 / Math.max(img.width, img.height));
  const c = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
  return blob ? new File([blob], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : f;
}
const mediaInfo = (m) => { try { return JSON.parse(m.payload || '{}').media || null; } catch { return null; } };
function mediaView(m, players, retry) {
  const info = mediaInfo(m), url = m.media_url;
  if (url) {
    if (m.type === 'image') return h('img', { src: url, alt: info?.kind === 'sticker' ? 'Sticker' : 'Image', class: info?.kind === 'sticker' ? 'sticker' : undefined, loading: 'lazy' });
    if (m.type === 'video') return players.get(url) || h('video', { src: url, controls: true, preload: 'metadata' });
    if (m.type === 'audio') return h('div', { class: 'voice' }, h('span', {}, info?.voice ? '🎤' : '🎵'), players.get(url) || h('audio', { src: url, controls: true, preload: 'metadata' }));
    if (m.type === 'document') return h('a', { class: 'doc', href: url, target: '_blank', rel: 'noopener', download: info?.filename || undefined }, `📄 ${info?.filename || 'Document'}`);
    return null;
  }
  if (m.direction !== 'in' || !['image', 'video', 'audio', 'document'].includes(m.type)) return null;
  const name = { sticker: '💟 Sticker', image: '📷 Photo', video: '🎥 Video', audio: '🎤 Voice message', document: '📄 Document' }[info?.kind || m.type];
  return h('div', { class: 'media-wait' }, h('span', {}, name), info ? h('button', { type: 'button', class: 'btn sm', onClick: retry }, 'Download') : h('small', { class: 'muted' }, 'Not saved. Ask the customer to send it again.'));
}
const tplHead = (m) => { const v = tplView(m); return v.header_type === 'IMAGE' && m.media_url ? h('img', { src: m.media_url, alt: 'Template image', loading: 'lazy' }) : v.header_type === 'VIDEO' && m.media_url ? h('video', { src: m.media_url, controls: true }) : v.header_type === 'DOCUMENT' && m.media_url ? h('a', { href: m.media_url, target: '_blank', rel: 'noopener' }, 'Document attachment') : v.header_type === 'TEXT' && v.header_text ? h('b', { style: { display: 'block' } }, v.header_text) : null; };
const tplFoot = (m) => {
  const v = tplView(m); let vars = []; try { vars = (typeof m.payload === 'string' ? JSON.parse(m.payload) : m.payload)?.vars || []; } catch { /* ignore */ }
  const btnEl = (b) => { const label = b.text || b.title || b.label || 'Button'; const url = b.type === 'URL' && b.url ? String(b.url).replace(/\{\{\s*1\s*\}\}/g, encodeURIComponent(vars[0] ?? '')) : b.type === 'PHONE_NUMBER' && b.phone_number ? `tel:${b.phone_number}` : '';
    return url && /^(https?:|tel:)/i.test(url) ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'tpl-btn-link' }, b.type === 'URL' ? '↗ ' : '☎ ', label) : h('span', {}, b.type === 'QUICK_REPLY' ? '↩ ' : '', label); };
  return [v.footer ? h('div', { class: 'small muted' }, v.footer) : null, (v.buttons || []).length ? h('div', { class: 'tpl-btns' }, v.buttons.map(btnEl)) : null];
};
const ck = (cls) => { const e = document.createElement('span'); e.className = `ck ${cls}`; e.innerHTML = '<svg viewBox="0 0 18 11" width="17" height="11" aria-hidden="true"><path d="M1 5.8 4.6 9.4 11.2 1.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.2 8.2l.9.9L14.8 1.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="ck2"/></svg>'; return e; };
const tick = (m) => (m.direction !== 'out' ? null : m.status === 'failed' ? h('span', { title: m.error, style: { color: 'var(--bad)' } }, '⚠ failed') : m.status === 'queued' || m.status === 'sending' ? h('span', { class: 'ck wait', title: 'Sending' }, '🕓') : m.status === 'sent' ? ck('sent') : ck(m.status === 'read' ? 'read' : 'dlv'));

const EXAMPLE_LIST = [['Example Customer 1', 'Yes, please confirm.'], ['Example Customer 2', 'When can I visit?'], ['Example Customer 3', 'Payment done!'], ['Example Customer 4', 'Annual plan please'], ['Example Customer 5', '4 PM please']];
const exampleConvs = () => EXAMPLE_LIST.map(([name, p], i) => ({ id: `ex${i + 1}`, name, phone: '', last_message_preview: p, last_message_at: new Date(Date.now() - i * 3600e3).toISOString(), unread: 0, demo: true }));
function exampleData(id) {
  const i = Math.max(0, Number(String(id).replace('ex', '')) - 1), at = (h_, m_) => { const d = new Date(); d.setHours(h_, m_, 0, 0); return d.toISOString(); };
  return { demo: true, contact: { id, name: EXAMPLE_LIST[i]?.[0] || 'Example Customer', phone: '', window_open: false, blocked: false, bot_paused: false, tags: [], notes: '' }, quick_replies: [], orders: [],
    messages: [
      { id: 1, direction: 'out', type: 'image', media_url: '/brand/example-earbuds.svg', status: 'read', source: 'agent', created_at: at(16, 0), cta: 'Call Now',
        body: '🎧 Big Earphone Sale – Today Only! 🎧\n\nExperience powerful bass & crystal-clear calling. Perfect for music, calls & online meetings.\n\n✔ Deep Bass Sound\n✔ HD Mic for Clear Calls\n✔ Comfortable for Long Use\n✔ Works with Android & iPhone\n\n💰 Offer Price: ₹699\n🚚 Free Delivery\n🎁 Extra 10% OFF on Prepaid Orders\n\n⏳ Limited Stock Available!' },
      { id: 2, direction: 'in', type: 'text', status: 'received', source: 'customer', created_at: at(16, 2), body: 'Hi, is this earphone available now?' },
    ] };
}

export default async function render({ el, onCleanup }) {
  const st = { filter: 'all', search: '', convs: [], active: null, data: null, timer: null };
  const listBox = h('div', { class: 'list' }), chatBox = h('div', { class: 'chat' }), infoBox = h('div', { class: 'info' });
  const wrap = h('div', { class: 'inbox inbox-full' }, listBox, chatBox, infoBox);
  const diag = h('div', { class: 'inbox-diag' });
  const tut = tutorialParts('inbox');
  mount(el, diag, tut.card, wrap);
  // "Show tutorial" lives in the top bar (next to the logo and status chips) so the conversation list keeps its space
  tut.showBtn.classList.add('topbar-tut'); hooks.topExtra = tut.showBtn; hooks.refreshStatus();
  // tell the owner why customer messages are not arriving (the usual causes are on the Meta side)
  (async () => {
    if (!can('settings.manage') || S.status?.test_mode || !S.status || S.status.api === 'not_configured') return;
    try {
      const { events } = await get('/api/settings/whatsapp/events');
      const lastMsg = events.find((e) => e.kind === 'message');
      const fix = btn('Open WhatsApp Configuration', { size: 'sm', onClick: () => { location.hash = '#/settings/whatsapp'; } });
      if (lastMsg && !lastMsg.ok) mount(diag, notice('warn', h('b', {}, 'WhatsApp messages are being rejected: '), lastMsg.summary, ' ', fix), h('div', { class: 'mb' }));
      else if (!events.length) mount(diag, notice('info', h('b', {}, 'Nothing has reached the webhook yet. '), 'In Meta → WhatsApp → Configuration set the Callback URL and Verify Token, click Verify, then subscribe to the “messages” field. ', fix), h('div', { class: 'mb' }));
    } catch { /* not allowed or offline */ }
  })();

  const emptyChat = () => h('div', { class: 'chat-empty' }, S.brand?.logo_url ? h('img', { src: S.brand.logo_url, alt: S.brand.name }) : null, h('h3', {}, 'Select a conversation'), h('p', {}, 'Choose a chat on the left to read and reply.'));
  async function loadList() {
    const r = await get(`/api/inbox/conversations?filter=${st.filter}&search=${encodeURIComponent(st.search)}`);
    st.demo = !r.conversations.length && st.filter === 'all' && !st.search && S.status?.api !== 'connected';
    st.convs = st.demo ? exampleConvs() : r.conversations;
    if (!st.demo && String(st.active || '').startsWith('ex')) { st.active = null; st.data = null; mount(chatBox, emptyChat()); mount(infoBox, h('div', { class: 'empty small' }, 'Contact details appear here.')); wrap.classList.remove('chat-open'); }
    drawList(); hooks.refreshStatus();
  }
  // the search box, filters and refresh button are built ONCE so polling never steals focus or resets scrolling
  const searchIn = input({ placeholder: 'Search by Name and Mobile', value: st.search, 'aria-label': 'Search conversations', onInput: debounce(() => { st.search = searchIn.value; loadList(); }, 300) });
  const simSlot = h('span', { class: 'sim-slot' });
  const pillBox = h('div', { class: 'conv-pills' }), rowsBox = h('div', { class: 'conv-rows' });
  const menu = h('div', { class: 'conv-menu hidden' }, [['mine', 'Assigned to me'], ['unassigned', 'Unassigned']].map(([k, l]) => h('button', { type: 'button', onClick: () => { st.filter = st.filter === k ? 'all' : k; menu.classList.add('hidden'); drawPills(); loadList(); } }, l)));
  const filterBtn = h('button', { type: 'button', class: 'conv-fbtn', 'aria-label': 'More filters', title: 'More filters', onClick: () => menu.classList.toggle('hidden') }, icon('sliders'));
  function drawPills() {
    mount(pillBox, [['all', 'All'], ['unread', 'Unread'], ['replied', 'Replied']].map(([k, l]) => h('button', { type: 'button', class: `cpill ${st.filter === k ? 'on' : ''}`, onClick: () => { st.filter = k; drawPills(); loadList(); } }, l)),
      ['mine', 'unassigned'].includes(st.filter) ? h('button', { type: 'button', class: 'cpill on', onClick: () => { st.filter = 'all'; drawPills(); loadList(); } }, st.filter === 'mine' ? 'Mine ×' : 'Unassigned ×') : null);
    filterBtn.classList.toggle('on', ['mine', 'unassigned'].includes(st.filter));
  }
  mount(listBox, h('div', { class: 'conv-top' }, h('div', { class: 'conv-search' }, icon('search', 'sm'), searchIn), can('contacts.manage') ? h('button', { type: 'button', class: 'conv-fbtn add', 'aria-label': 'Add contact / new chat', title: 'Add contact / new chat', onClick: newChat }, icon('userplus')) : null, filterBtn, menu),
    h('div', { class: 'conv-bar' }, pillBox, simSlot, btn('', { icon: 'refresh', kind: 'icon ghost', aria: 'Refresh', onClick: () => refreshAll(true) })), rowsBox);
  drawPills();
  function drawList() {
    const keep = rowsBox.scrollTop;
    mount(rowsBox, st.convs.length ? st.convs.map((c) => h('div', { class: `conv ${st.active === c.id ? 'active' : ''}`, tabindex: '0', role: 'button', onClick: () => open(c.id), onKeydown: (e) => e.key === 'Enter' && open(c.id) },
        avatar(c), h('div', { class: 'meta' }, h('b', {}, c.name || c.phone), h('span', {}, c.last_message_preview || '')), h('div', { class: 'col', style: { alignItems: 'flex-end', gap: '4px' } }, h('span', { class: 'small muted' }, timeAgo(c.last_message_at)), c.unread && !(st.active === c.id && !document.hidden) ? h('span', { class: 'unread' }, c.unread) : null)))
        : empty({ title: 'No conversations', text: st.filter === 'all' && !st.search ? 'Messages from customers will show up here.' : 'Nothing matches this filter.' }));
    rowsBox.scrollTop = keep;
    const sim = S.status?.test_mode && can('inbox.reply');
    const act = simSlot;
    if (sim && act && !act.querySelector('[data-sim]')) { const b = btn('Simulate customer message', { icon: 'chat', onClick: simulate }); b.dataset.sim = '1'; act.append(b); }
  }
  const CODES = [['91', 'India +91'], ['1', 'USA / Canada +1'], ['44', 'UK +44'], ['971', 'UAE +971'], ['966', 'Saudi Arabia +966'], ['65', 'Singapore +65'], ['61', 'Australia +61'], ['880', 'Bangladesh +880'], ['977', 'Nepal +977'], ['94', 'Sri Lanka +94'], ['92', 'Pakistan +92']];
  function newChat() {
    const cc = select(CODES, String(S.project?.default_country_code || '91'), { 'aria-label': 'Country code', style: { maxWidth: '150px' } });
    const num = input({ inputmode: 'tel', placeholder: 'WhatsApp number', autocomplete: 'off' }), nm = input({ placeholder: 'Name (optional)', autocomplete: 'off' });
    num.addEventListener('input', () => { num.value = num.value.replace(/[^\d\s-]/g, ''); });
    openModal({ title: 'Add contact', body: h('div', {}, field('Name', nm, { hint: 'Leave empty: the WhatsApp profile name is picked up automatically once they message you.' }), field('WhatsApp number', h('div', { class: 'row', style: { gap: '8px' } }, cc, num)),
        notice('info', 'Adds the person to your Contacts and opens a chat. If they have not written to you in the last 24 hours, start with an approved template.')),
      actions: [{ label: 'Cancel' }, { label: 'Add & open chat', primary: true, onClick: async () => {
        const digits = num.value.replace(/\D/g, '');
        if (digits.length < 6) { toast('Enter a valid WhatsApp number', 'err'); return false; }
        const full = `${cc.value}${digits.replace(/^0+/, '')}`;
        let id;
        try { id = (await post('/api/contacts', { name: nm.value.trim() || undefined, phone: full })).id; toast('Contact added', 'ok'); }
        catch (e) {
          if (e.status !== 409) throw e;
          const f = await get(`/api/contacts?search=${encodeURIComponent(full)}&limit=1`).catch(() => null);
          id = f?.contacts?.[0]?.id; if (!id) throw e; toast('This number is already in your contacts. Opening the chat.', 'ok');
        }
        await loadList(); await open(id);
      } }] });
    setTimeout(() => num.focus(), 60);
  }
  function simulate() {
    const phone = input({ value: st.data?.contact.phone || '919812345678' }), name = input({ placeholder: 'Customer name (optional)' }), text = textarea({ placeholder: 'e.g. What is the price?  (try: hello, price, hours, STOP)' });
    openModal({ title: 'Simulate an incoming customer message', body: h('div', {}, notice('info', 'Test mode only. This behaves exactly like a message arriving from WhatsApp: it creates the contact, shows in the Inbox and triggers your flows, chatbot rules and AI bot.'), h('div', { class: 'mt' }), field('Customer phone', phone), field('Name', name), field('Message', text)),
      actions: [{ label: 'Cancel' }, { label: 'Receive message', primary: true, onClick: async () => { const r = await post('/api/inbox/simulate', { phone: phone.value, name: name.value, text: text.value }); await loadList(); if (r.contact_id) open(r.contact_id); } }] });
  }

  const isPhone = () => window.matchMedia('(max-width: 800px)').matches;
  function closeChat() {
    wrap.classList.remove('chat-open', 'info-open'); document.body.classList.remove('in-chat'); st.active = null; st.data = null;
    try { sessionStorage.removeItem(LASTKEY()); } catch { /* ignore */ }
    if (!isPhone()) history.replaceState(null, '', '#/inbox');
    mount(chatBox, emptyChat()); drawList();
  }
  const goBack = () => (history.state?.cxChat ? history.back() : closeChat());
  const onPop = () => { if (wrap.classList.contains('info-open') && history.state?.cxChat && !history.state.cxInfo) wrap.classList.remove('info-open'); else if (wrap.classList.contains('chat-open') && !history.state?.cxChat) closeChat(); };
  window.addEventListener('popstate', onPop);
  onCleanup(closeMenu);
  onCleanup(() => st.rec?.cancel()); // leaving the page switches the microphone off
  const showInfo = () => { if (!isPhone()) return; history.pushState({ cxChat: 1, cxInfo: 1 }, ''); wrap.classList.add('info-open'); };
  const LASTKEY = () => `inbox_last_${S.project?.id}`;
  async function open(id) {
    // on a phone the chat is its own screen: one history entry, same address, so Back returns to the list
    if (isPhone() && !history.state?.cxChat) history.pushState({ cxChat: 1 }, '');
    st.active = id; wrap.classList.add('chat-open'); document.body.classList.add('in-chat');
    if (!isPhone()) history.replaceState(null, '', `#/inbox?contact=${encodeURIComponent(id)}`); try { sessionStorage.setItem(LAST, String(id)); } catch { /* storage blocked */ } // a refresh (F5) reopens the same chat
    st.data = String(id).startsWith('ex') ? exampleData(id) : await get(`/api/inbox/conversations/${id}`);
    const row = st.convs.find((c) => c.id === id); if (row) row.unread = 0; // opened = read; don't bring the old badge back after switching chats
    drawChat(); drawInfo(); drawList(); hooks.refreshStatus();
  }

  function drawChat() {
    closeMenu();
    if (st.rec && st.rec.cid !== st.data.contact.id) st.rec.cancel(); // another chat was opened: drop the recording
    const { contact, messages, quick_replies } = st.data;
    const prevTa = chatBox.querySelector('textarea.msg-in'), prevBody = chatBox.querySelector('#chat-body');
    const draft = prevTa && prevTa.dataset.cid === String(contact.id) ? prevTa.value : '';
    const sameChat = prevBody && prevBody.dataset.cid === String(contact.id);
    const nearBottom = !sameChat || prevBody.scrollHeight - prevBody.scrollTop - prevBody.clientHeight < 90, keepTop = sameChat ? prevBody.scrollTop : 0;
    const body = h('div', { class: 'chat-body', id: 'chat-body', 'data-cid': String(contact.id) });
    let last = null;
    const players = new Map([...chatBox.querySelectorAll('audio,video')].map((x) => [x.getAttribute('src'), x])); // a redraw must not stop a voice note that is playing
    if (st.data.demo) body.append(h('div', { class: 'chat-label' }, 'Example: How conversations turn into sales'));
    const lastErrId = [...messages].reverse().find((x) => x.error)?.id;
    const replying = st.reply?.cid === contact.id ? messages.find((x) => x.id === st.reply.id) : null;
    const canReply = !st.data.demo && contact.window_open && !contact.blocked && can('inbox.reply');
    const actions = (m) => ({
      react: canReply && m.on_wa && !m.deleted_at && m.status !== 'failed' ? async (emoji) => { try { await post(`/api/inbox/messages/${m.id}/reaction`, { emoji }); await open(contact.id); } catch (e) { toast(e.message, 'err'); } } : null,
      reply: canReply && m.on_wa && !m.deleted_at ? () => { st.reply = { cid: contact.id, id: m.id }; drawChat(); chatBox.querySelector('textarea.msg-in')?.focus(); } : null,
      copy: m.body ? () => navigator.clipboard.writeText(m.body).then(() => toast('Copied', 'ok'), () => toast('Could not copy', 'err')) : null,
      edit: canReply && m.direction === 'out' && m.type === 'text' && m.body && !m.deleted_at ? () => { const t = chatBox.querySelector('textarea.msg-in'); t.value = m.body; t.dispatchEvent(new Event('input')); t.focus(); toast('Change the text and send: it goes as a new message', 'ok'); } : null,
      remove: can('inbox.reply') ? () => openModal({ title: 'Delete message?', body: h('p', {}, 'It is removed from this panel only. The WhatsApp Business API cannot delete it from the customer\'s phone.'),
        actions: [{ label: 'Cancel' }, { label: 'Delete from panel', primary: true, onClick: async () => { await del(`/api/inbox/messages/${m.id}`); await open(contact.id); loadList(); } }] }) : null,
    });
    for (const m of messages) {
      if (!st.data.demo && dayKey(m.created_at) !== last) { last = dayKey(m.created_at); body.append(h('div', { class: 'day-sep' }, fmtDate(m.created_at))); }
      const bubble = h('div', { class: `bubble ${m.direction === 'out' ? 'out' : ''} ${['bot', 'flow', 'ai'].includes(m.source) ? 'bot' : ''} ${m.status === 'failed' ? 'failed' : ''} ${m.reaction || m.peer_reaction ? 'has-react' : ''}`, 'data-mid': String(m.id) },
        quoteView(m.quote, contact, (id) => { const t = body.querySelector(`[data-mid="${id}"]`); if (!t) return; t.scrollIntoView({ block: 'center', behavior: 'smooth' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1200); }),
        m.deleted_at ? h('i', { class: 'muted' }, '🚫 This message was deleted') : null,
        mediaView(m, players, async () => { try { await post(`/api/inbox/messages/${m.id}/media`); await open(contact.id); } catch (e) { toast(e.message, 'err'); } }),
        m.type === 'template' ? tplHead(m) : null,
        m.template_name ? h('div', { class: 'small muted' }, `Template: ${m.template_name}`) : null, mediaInfo(m) && m.body === `[${mediaInfo(m).kind}]` ? null : m.body,
        m.type === 'template' ? tplFoot(m) : null,
        m.type === 'interactive' ? interactiveView(m) : null,
        h('div', { class: 'm' }, ['bot', 'flow', 'ai'].includes(m.source) ? h('span', {}, `${cap(m.source)} · `) : null, m.edited_at ? h('span', {}, 'Edited · ') : null, fmtTime(m.created_at), tick(m)), m.error ? errView(m.error, m.id === lastErrId) : null,
        reactionView(m));
      if (!st.data.demo) attachMenu(bubble, () => messageMenu(bubble, m, actions(m)));
      body.append(bubble);
    }
    const demo = !!st.data.demo, closed = !contact.window_open;
    if (demo) { const bs = body.querySelectorAll('.bubble'); messages.forEach((m, i) => { if (m.cta && bs[i]) bs[i].after(h('div', { class: 'wa-cta' }, icon('phone', 'sm'), m.cta)); }); }
    const ta = textarea({ placeholder: demo ? 'Message' : closed ? 'Send a template to chat' : 'Message', disabled: closed || contact.blocked || !can('inbox.reply'), 'aria-label': 'Message', rows: 1, class: 'input msg-in', 'data-cid': String(contact.id),
      onKeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } } });
    ta.value = draft;
    const putEmoji = (x) => { const a = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, a) + x + ta.value.slice(ta.selectionEnd ?? a); ta.focus(); ta.setSelectionRange(a + x.length, a + x.length); ta.dispatchEvent(new Event('input')); emojiPop.classList.add('hidden'); };
    const emojiPop = h('div', { class: 'emoji-pop up hidden' }, EMOJIS.flatMap(([title, list]) => [h('div', { class: 'emoji-h' }, title), ...list.split(' ').map((x) => h('button', { type: 'button', onClick: () => putEmoji(x) }, x))]));
    const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,video/mp4,application/pdf,audio/mpeg,audio/ogg,audio/mp4,audio/x-m4a,audio/aac,.m4a', class: 'hidden', onChange: () => sendFile(fileIn) });
    const camIn = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden', onChange: () => sendFile(camIn) });
    async function sendFile(from) {
      const f = from.files[0]; if (!f) return;
      try { const up = await uploadFile(await forWhatsApp(f)); const type = f.type.startsWith('video') ? 'video' : f.type.startsWith('audio') ? 'audio' : f.type === 'application/pdf' ? 'document' : 'image'; await post(`/api/inbox/conversations/${contact.id}/messages`, { media_url: up.url, type, text: type === 'audio' ? '' : ta.value, reply_to: replying?.id }); if (type !== 'audio') ta.value = ''; st.reply = null; await open(contact.id); loadList(); } catch (e) { toast(e.message, 'err'); }
      from.value = '';
    }
    async function send() {
      const text = ta.value.trim(); if (!text) return;
      try { await post(`/api/inbox/conversations/${contact.id}/messages`, { text, reply_to: replying?.id }); st.reply = null; ta.value = ''; syncBtn(); await open(contact.id); loadList(); }
      catch (e) { toast(e.message, 'err'); if (e.details?.code === 'WINDOW_CLOSED') open(contact.id); }
    }
    // like WhatsApp: the round button is a microphone while the box is empty, and "send" once something is typed
    const canType = !(demo || closed || contact.blocked || !can('inbox.reply'));
    const mainBtn = h('button', { type: 'button', class: 'cbtn csend', disabled: !canType, onClick: () => (ta.value.trim() ? send() : record()) });
    const syncBtn = () => { const mic = !ta.value.trim(), label = mic ? 'Record voice message' : 'Send'; if (mainBtn.dataset.mic === String(mic)) return; mainBtn.dataset.mic = String(mic); mainBtn.setAttribute('aria-label', label); mainBtn.title = label; mount(mainBtn, icon(mic ? 'mic' : 'send')); };
    ta.addEventListener('input', syncBtn); syncBtn();
    async function record() {
      if (st.rec || st.starting) return;
      st.starting = true;
      const cid = contact.id, replyId = replying?.id;
      const rec = await startVoice({
        onSend: async (file, voice) => { const up = await uploadFile(file); await post(`/api/inbox/conversations/${cid}/messages`, { media_url: up.url, type: 'audio', voice, reply_to: replyId }); st.reply = null; },
        onClose: async () => { st.rec = null; if (st.active === cid) { await open(cid); loadList(); } },
      });
      st.starting = false;
      if (!rec) return;
      if (st.active !== cid || !wrap.isConnected) { st.rec = { ...rec, cid }; rec.cancel(); return; }
      st.rec = { ...rec, cid }; drawChat();
    }
    const qr = quick_replies.length ? select([['', 'Quick replies…'], ...quick_replies.map((q, i) => [String(i), q.title])], '', { style: { width: '150px' }, 'aria-label': 'Quick replies', onChange: (e) => { if (e.target.value !== '') { ta.value = quick_replies[+e.target.value].text; ta.dispatchEvent(new Event('input')); ta.focus(); } e.target.value = ''; } }) : null;
    mount(chatBox,
      demo ? null : h('div', { class: 'chat-head' }, h('button', { type: 'button', class: 'btn icon ghost chat-back', 'aria-label': 'Back to conversations', onClick: goBack }, icon('back')), avatar(contact),
        h('div', { class: 'grow chat-who', onClick: showInfo }, h('b', {}, contact.name || contact.phone), h('div', { class: 'small muted' }, contact.phone)),
        closed ? badge('24h window closed', 'warn') : badge('Replies allowed', 'ok'), contact.bot_paused ? badge('Bot paused', 'info') : null, contact.blocked ? badge('Blocked', 'bad') : null,
        h('a', { class: 'btn icon ghost chat-call', href: `tel:+${String(contact.phone).replace(/\D/g, '')}`, 'aria-label': 'Call', title: 'Call' }, icon('phone'))),
      body,
      closed && !contact.blocked && !demo ? h('div', { class: 'window-note' }, notice('warn', 'WhatsApp only allows free-text replies within 24 hours of the customer\'s last message. Use an approved template to message them now.')) : null,
      quick_replies.length && !closed && !demo && !contact.blocked && can('inbox.reply') ? h('div', { class: 'qr-chips' }, quick_replies.map((x) => h('button', { type: 'button', onClick: () => { ta.value = x.text; ta.dispatchEvent(new Event('input')); ta.focus(); } }, x.title))) : null,
      replying && canReply ? h('div', { class: 'reply-bar' }, quoteView(replying, contact), h('button', { type: 'button', class: 'btn icon ghost', 'aria-label': 'Cancel reply', onClick: () => { st.reply = null; drawChat(); } }, icon('x'))) : null,
      h('div', { class: 'composer-wrap' }, emojiPop, st.rec?.cid === contact.id ? st.rec.bar : h('div', { class: 'composer' }, h('div', { class: 'cbox' },
        h('button', { type: 'button', class: 'cbtn', 'aria-label': 'Emoji', title: 'Emoji', disabled: demo || closed || !can('inbox.reply'), onClick: () => emojiPop.classList.toggle('hidden') }, icon('smile')), ta,
        qr, h('button', { type: 'button', class: 'cbtn', 'aria-label': 'Attach file', title: 'Attach file', disabled: demo || closed || !can('inbox.reply'), onClick: () => fileIn.click() }, icon('clip')), fileIn,
        h('button', { type: 'button', class: `cbtn${closed ? ' hot' : ''}`, 'aria-label': 'Send a template', title: 'Send a template', disabled: demo || !can('inbox.reply') || contact.blocked, onClick: () => sendTemplate(contact) }, icon('file')),
        h('button', { type: 'button', class: 'cbtn', 'aria-label': 'Camera / photo', title: 'Camera / photo', disabled: demo || closed || contact.blocked || !can('inbox.reply'), onClick: () => camIn.click() }, icon('camera')), camIn),
        mainBtn)));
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

  function drawInfoDemo() {
    const chip = (t) => h('span', { class: 'tag' }, t, h('button', { 'aria-label': `Remove ${t}`, disabled: true }, '×'));
    mount(infoBox, h('div', { class: 'ex-info' },
      h('div', { class: 'ex-top' }, h('div', { class: 'ex-av' }, 'P'), h('b', {}, 'Priya Sharma'), h('span', { class: 'muted' }, '+91 9876543210'),
        h('div', { class: 'row', style: { justifyContent: 'center' } }, btn('Block', { icon: 'x', kind: 'danger', disabled: true }), btn('Pause', { icon: 'bot', disabled: true }))),
      h('div', { class: 'ex-card' }, h('div', { class: 'muted small' }, 'Tags'), h('div', { class: 'row gap-4 wrap', style: { margin: '6px 0 10px' } }, ['Earbuds', 'Repeat Buyer', 'COD', 'Discount Lover'].map(chip)),
        input({ placeholder: 'Add tag...', disabled: true }), h('div', { style: { height: '10px' } }), textarea({ disabled: true, value: 'Customer prefers wireless earbuds with long battery life. Asked about warranty and replacement policy.', rows: 3 }), h('div', { class: 'row', style: { justifyContent: 'flex-end', marginTop: '10px' } }, btn('Save', { kind: 'primary', disabled: true }))),
      h('div', { class: 'ex-sec' }, h('h3', {}, 'Address'), h('div', { class: 'ex-card' }, h('b', {}, 'B-302, Shree Residency, Near Navrang Circle'), h('div', { class: 'muted small' }, 'Ahmedabad, Gujarat - 380009'))),
      h('div', { class: 'ex-sec' }, h('h3', {}, 'Order History'), h('div', { class: 'ex-card' }, h('div', { class: 'small' }, h('b', {}, 'Status: '), 'Delivered'), h('div', { class: 'small' }, h('b', {}, 'Total: '), '₹1799'), h('div', { class: 'small' }, h('b', {}, 'Products: '), '1'))),
      h('div', { class: 'small muted', style: { padding: '10px 16px' } }, 'This is an example. Connect your WhatsApp number to see your real customers here.')));
  }
  async function drawInfo() {
    if (st.data?.demo) return drawInfoDemo();
    const { contact, orders } = st.data;
    let agents = [];
    try { agents = (await get('/api/team/agents')).agents; } catch { /* viewer */ }
    const tags = [...contact.tags];
    const tagBox = h('div', { class: 'row gap-4 wrap' });
    const drawTags = () => mount(tagBox, tags.map((t) => h('span', { class: 'tag' }, t, can('inbox.reply') ? h('button', { 'aria-label': `Remove ${t}`, onClick: () => { tags.splice(tags.indexOf(t), 1); drawTags(); } }, '×') : null)));
    drawTags();
    const tagIn = input({ placeholder: 'Add tag and press Enter', onKeydown: (e) => { if (e.key === 'Enter' && tagIn.value.trim()) { tags.push(tagIn.value.trim()); tagIn.value = ''; drawTags(); } } });
    const notes = textarea({ value: contact.notes || '', placeholder: 'Internal notes' });
    const nameIn = input({ value: contact.name || '', placeholder: 'Add a name (WhatsApp profile name appears here once they message you)', disabled: !can('inbox.reply'), 'aria-label': 'Contact name' });
    const assign = select([['', 'Unassigned'], ...agents.map((a) => [a.id, a.name])], contact.assigned_to ?? '', { 'aria-label': 'Assign to', disabled: !can('inbox.reply'), onChange: async () => { await put(`/api/inbox/conversations/${contact.id}`, { assigned_to: assign.value ? +assign.value : null }); toast('Assigned', 'ok'); loadList(); } });
    const update = async (patch, msg) => { await put(`/api/inbox/conversations/${contact.id}`, patch); toast(msg, 'ok'); await open(contact.id); loadList(); };
    mount(infoBox, h('button', { type: 'button', class: 'btn ghost info-back', onClick: () => (history.state?.cxInfo ? history.back() : wrap.classList.remove('info-open')) }, icon('back'), 'Back to chat'),
      h('div', { class: 'card-b col', style: { alignItems: 'center', textAlign: 'center', borderBottom: '1px solid var(--line)' } }, avatar(contact, 'lg'), h('b', {}, contact.name || '(no name)'), h('span', { class: 'muted' }, contact.phone),
      h('div', { class: 'row' }, btn(contact.blocked ? 'Unblock' : 'Block', { size: 'sm', kind: 'danger', icon: 'x', disabled: !can('inbox.reply'), onClick: () => update({ blocked: !contact.blocked }, contact.blocked ? 'Unblocked' : 'Blocked') }),
        btn(contact.bot_paused ? 'Resume bot' : 'Pause bot', { size: 'sm', icon: 'bot', disabled: !can('inbox.reply'), onClick: () => update({ bot_paused: !contact.bot_paused }, contact.bot_paused ? 'Bot resumed' : 'Bot paused for this contact') }))),
      h('div', { class: 'card-b' }, field('Name', nameIn), field('Assigned to', assign), h('div', { class: 'field' }, h('label', {}, 'Tags'), tagBox, can('inbox.reply') ? tagIn : null), field('Notes', notes),
        can('inbox.reply') ? btn('Save', { kind: 'primary', onClick: async () => { await put(`/api/inbox/conversations/${contact.id}`, { tags, notes: notes.value, name: nameIn.value.trim() || null }); toast('Saved', 'ok'); await open(contact.id); loadList(); } }) : null),
      h('div', { class: 'card-b', style: { borderTop: '1px solid var(--line)' } }, h('h3', { style: { marginBottom: '8px' } }, 'Details'), h('dl', { class: 'kv' }, h('dt', {}, 'City'), h('dd', {}, contact.city || '—'), h('dt', {}, 'Email'), h('dd', {}, contact.email || '—'), h('dt', {}, 'Source'), h('dd', {}, cap(contact.source)), h('dt', {}, 'Broadcasts'), h('dd', {}, contact.subscribed ? 'Subscribed' : 'Unsubscribed'))),
      h('div', { class: 'card-b', style: { borderTop: '1px solid var(--line)' } }, h('h3', { style: { marginBottom: '8px' } }, 'Order history'),
        orders.length ? orders.map((o) => h('div', { class: 'small', style: { marginBottom: '8px' } }, h('b', {}, `₹${o.total}`), ' · ', cap(o.status), h('div', { class: 'muted' }, o.items.map((i) => i.name).join(', '), ' · ', fmtDate(o.created_at)))) : h('span', { class: 'muted small' }, 'No orders yet')));
  }

  mount(chatBox, emptyChat());
  mount(infoBox, h('div', { class: 'empty small' }, 'Contact details appear here.'));
  await loadList();
  const LAST = `inbox_last_${S.project?.id}`; let q = new URLSearchParams(location.hash.split('?')[1] || '').get('contact'); if (!q && !isPhone()) { try { q = sessionStorage.getItem(LAST); } catch { /* ignore */ } }
  if (q) { const id = /^ex\d+$/.test(q) ? q : +q; if (id) { try { await open(id); } catch { /* chat no longer exists */ } } }
  // one refresh for everything: list, open chat, top-bar status. Also runs by itself every 2s when the cheap change-check says something is new.
  async function refreshAll(manual) {
    if (st.refreshing) return; st.refreshing = true;
    try {
      if (st.active && !st.demo) { const r = await get(`/api/inbox/conversations/${st.active}`); const a = st.data?.messages, b = r.messages; if (manual || !a || JSON.stringify(a) !== JSON.stringify(b)) {
        // while typing in the message box the chat still updates; the cursor is put back where it was
        const el = document.activeElement, typing = el?.matches?.('textarea.msg-in') ? [el.selectionStart, el.selectionEnd] : null;
        if (manual || typing || !el?.matches?.('textarea,input')) { st.data = r; drawChat(); if (typing) { const t = chatBox.querySelector('textarea.msg-in'); t?.focus(); t?.setSelectionRange(...typing); } }
      } }
      await loadList();
      if (manual) toast('Refreshed', 'ok');
    } catch (e) { if (manual) toast(e.message || 'Could not refresh', 'err'); }
    st.refreshing = false;
  }
  hooks.pageRefresh = () => refreshAll(false);
  st.timer = setInterval(async () => { if (document.hidden || st.demo) return; try { const { v } = await get('/api/inbox/version'); if (v !== st.ver) { st.ver = v; await refreshAll(false); } } catch { /* ignore transient */ } }, 2000);
  onCleanup(() => { window.removeEventListener('popstate', onPop); document.body.classList.remove('in-chat'); clearInterval(st.timer); hooks.pageRefresh = null; hooks.topExtra = null; tut.showBtn.remove(); hooks.refreshStatus(); });
  void clear; void loading;
}
