// A phone that runs a flow like WhatsApp would: used for "Live Demo" in the gallery and "Test" inside the builder.
// It asks the server to interpret the flow (POST /api/flows/simulate), so it behaves exactly like the real thing.
import { post } from './api.js';
import { h, mount } from './ui.js';

export const mi = (name, cls = '') => h('span', { class: `mi ${cls}`, 'aria-hidden': 'true' }, name);

// WhatsApp-style formatting: *bold*, _italic_, ~strike~
const rich = (t) => String(t ?? '').split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g).map((x) => (/^\*[^*\n]+\*$/.test(x) ? h('b', {}, x.slice(1, -1)) : /^_[^_\n]+_$/.test(x) ? h('em', {}, x.slice(1, -1)) : /^~[^~\n]+~$/.test(x) ? h('s', {}, x.slice(1, -1)) : x));

export function flowPhone({ graph, businessName = '', autoStart = true }) {
  const st = { state: null, busy: false, brand: businessName || 'Your Business', done: false, awaiting: null };
  const log = h('div', { class: 'fp-log' }), sheet = h('div', { class: 'fp-sheet hidden' });
  const field = h('input', { class: 'fp-in', placeholder: 'Type a message', autocomplete: 'off', 'aria-label': 'Message' });
  const sendBtn = h('button', { class: 'fp-send', 'aria-label': 'Send', type: 'button' }, mi('send'));
  const av = h('span', { class: 'fp-av' }, st.brand.slice(0, 1).toUpperCase());
  const title = h('b', {}, st.brand), sub = h('small', {}, 'online');
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const bubble = (side, ...kids) => { const b = h('div', { class: `fp-b ${side}` }, ...kids, h('i', {}, new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))); log.append(b); scroll(); return b; };
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  async function show(out) {
    for (const o of out) {
      if (o.kind === 'delay') { await pause(500); continue; }
      const typing = h('div', { class: 'fp-b in fp-typing' }, h('span'), h('span'), h('span')); log.append(typing); scroll(); await pause(550); typing.remove();
      if (o.kind === 'text') bubble('in', rich(o.text));
      else if (o.kind === 'media') bubble('in', o.media_type === 'image' ? h('img', { src: o.url, alt: '' }) : h('div', { class: 'fp-file' }, mi(o.media_type === 'video' ? 'videocam' : 'description'), o.media_type), rich(o.caption));
      else if (o.kind === 'template') bubble('in', h('i', { style: { display: 'block', margin: 0, color: '#667781' } }, 'Template message'));
      else if (o.kind === 'buttons') {
        const b = bubble('in', o.media?.type === 'image' ? h('img', { src: o.media.url, alt: '' }) : null, rich(o.text));
        const row = h('div', { class: 'fp-btns' }, o.buttons.map((x) => h('button', { type: 'button', class: 'fp-btn', onClick: () => choose(x.title, x.id, row) }, x.title)));
        log.append(row); b.classList.add('has-btns'); scroll();
      } else if (o.kind === 'list') {
        bubble('in', rich(o.text));
        const row = h('div', { class: 'fp-btns' }, h('button', { type: 'button', class: 'fp-btn', onClick: () => openList(o, row) }, mi('list'), o.button));
        log.append(row); scroll();
      }
    }
  }
  function openList(o, row) {
    mount(sheet, h('div', { class: 'fp-sheet-h' }, h('b', {}, o.button), h('button', { type: 'button', 'aria-label': 'Close', onClick: () => sheet.classList.add('hidden') }, mi('close'))),
      h('div', { class: 'fp-sheet-b' }, o.sections.map((s) => [s.title ? h('div', { class: 'fp-sec' }, s.title) : null, ...s.rows.map((r) => h('button', { type: 'button', class: 'fp-row', onClick: () => { sheet.classList.add('hidden'); choose(r.title, r.id, row); } }, h('span', {}, h('b', {}, r.title), r.description ? h('small', {}, r.description) : null)))])));
    sheet.classList.remove('hidden');
  }
  async function step(input) {
    if (st.busy) return;
    st.busy = true; field.disabled = true;
    try {
      const r = await post('/api/flows/simulate', { graph, state: st.state, input, name: 'Customer' });
      if (r.business_name && st.brand !== r.business_name && !businessName) { st.brand = r.business_name; title.textContent = r.business_name; av.textContent = r.business_name.slice(0, 1).toUpperCase(); }
      if (r.unhandled) bubble('in', 'Sorry, I did not understand that. (In real life your normal chatbot or team would reply here.)');
      await show(r.out);
      st.state = r.state; st.done = r.done; st.awaiting = r.state?.awaiting;
      field.placeholder = st.awaiting?.kind === 'question' ? 'Type your answer' : st.done ? 'Flow finished' : 'Type a message';
      if (st.done) log.append(h('div', { class: 'fp-end' }, 'Flow finished. ', h('button', { type: 'button', onClick: restart }, 'Start again')));
    } catch (e) { bubble('in', e.message || 'Something went wrong'); }
    st.busy = false; field.disabled = false; scroll();
  }
  function choose(titleText, id, row) {
    row?.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    bubble('out', titleText);
    step({ text: titleText, replyId: id });
  }
  function send() {
    const t = field.value.trim(); if (!t || st.busy) return;
    field.value = ''; bubble('out', t);
    if (!st.state) { step(null).then(() => {}); return; }
    step({ text: t });
  }
  async function restart() { mount(log); st.state = null; st.done = false; field.disabled = false; field.placeholder = 'Type a message'; await step(null); }
  sendBtn.addEventListener('click', send);
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  const el = h('div', { class: 'fp' }, h('div', { class: 'fp-notch' }),
    h('div', { class: 'fp-head' }, av, h('span', { class: 'fp-name' }, h('span', { class: 'fp-nm' }, title, mi('verified', 'fp-tick')), sub)),
    log, sheet, h('div', { class: 'fp-foot' }, field, sendBtn));
  if (autoStart) setTimeout(() => step(null), 250);
  el.restart = restart;
  return el;
}
