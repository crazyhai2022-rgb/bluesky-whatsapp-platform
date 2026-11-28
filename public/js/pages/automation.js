import { get, put } from '../api.js';
import { can } from '../state.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, toggle, notice, check, loading } from '../ui.js';

const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

export async function build(el, which = 'all') {
  mount(el, loading());
  const { automation: a } = await get('/api/settings/automation');
  const ro = !can('flows.manage');
  const m = JSON.parse(JSON.stringify(a));
  const wText = textarea({ value: m.welcome.text, rows: 3, disabled: ro, onInput: () => (m.welcome.text = wText.value) });
  const aText = textarea({ value: m.away.text, rows: 3, disabled: ro, onInput: () => (m.away.text = aText.value) });
  const days = new Set(m.away.hours.days);
  const qrBox = h('div');
  const drawQr = () => mount(qrBox, m.quick_replies.map((q, i) => h('div', { class: 'row mb', style: { alignItems: 'flex-start' } }, input({ value: q.title, placeholder: 'Title', style: { maxWidth: '180px' }, disabled: ro, onInput: (e) => (q.title = e.target.value) }), textarea({ value: q.text, rows: 2, placeholder: 'Message text', disabled: ro, onInput: (e) => (q.text = e.target.value), style: { minHeight: '38px' } }), !ro ? btn('', { icon: 'trash', kind: 'icon ghost', aria: 'Remove', onClick: () => { m.quick_replies.splice(i, 1); drawQr(); } }) : null)));
  drawQr();
  const titles = { welcome: ['Welcome & Away Message', 'Automatic replies for new customers and for messages outside your business hours.'], quick: ['Quick Replies', 'Saved answers your team can insert in one click from the Live Chat composer.'], all: ['WhatsApp Automation', 'Welcome message, away message and quick replies.'] };
  const cards = { welcome: [
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Welcome message'), toggle(m.welcome.enabled, (v) => (m.welcome.enabled = v), m.welcome.enabled ? 'On' : 'Off')),
        h('div', { class: 'card-b' }, h('p', { class: 'muted' }, 'Sent once when a brand-new customer messages you first (unless a flow or chatbot rule already replied).'), field('Message', wText, { hint: 'Placeholders: {{name}} {{first_name}} {{phone}} {{city}}' }))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Away message'), toggle(m.away.enabled, (v) => (m.away.enabled = v), m.away.enabled ? 'On' : 'Off')),
        h('div', { class: 'card-b' }, h('p', { class: 'muted' }, 'Sent when someone writes outside your business hours. Each customer gets it at most once every 12 hours.'), field('Message', aText),
          h('div', { class: 'grid g2' }, field('Opens', input({ type: 'time', value: m.away.hours.start, disabled: ro, onInput: (e) => (m.away.hours.start = e.target.value) })), field('Closes', input({ type: 'time', value: m.away.hours.end, disabled: ro, onInput: (e) => (m.away.hours.end = e.target.value) }))),
          field('Time zone', select(ZONES, m.away.hours.tz, { disabled: ro, onChange: (e) => (m.away.hours.tz = e.target.value) })), h('div', { class: 'field' }, h('label', {}, 'Open days'), h('div', { class: 'row wrap' }, DAYS.map(([k, l]) => check(l, days.has(k), (v) => (v ? days.add(k) : days.delete(k))))))))
  ], quick: [
      h('div', { class: 'card', }, h('div', { class: 'card-h' }, h('h2', {}, 'Quick replies'), !ro ? btn('Add quick reply', { size: 'sm', icon: 'plus', onClick: () => { m.quick_replies.push({ title: '', text: '' }); drawQr(); } }) : null),
        h('div', { class: 'card-b' }, h('p', { class: 'muted' }, 'Saved answers your team can insert in one click from the Inbox composer.'), m.quick_replies.length ? null : h('div', { class: 'muted small' }, 'None yet.'), qrBox))
  ] };
  cards.all = [...cards.welcome, ...cards.quick];
  mount(el, pageHead({ title: titles[which][0], subtitle: titles[which][1], tutorial: 'automation',
    actions: !ro ? [btn('Save changes', { kind: 'primary', icon: 'check', onClick: async () => { m.away.hours.days = [...days]; await put('/api/settings/automation', m); toast('Automation settings saved', 'ok'); } })] : [] }),
    h('div', { class: which === 'quick' ? '' : 'grid g2' }, cards[which]),
    ro ? notice('info', 'You can view these settings. Ask the project owner for the “flows.manage” permission to change them.') : null);
  void icon;
}
