import { get } from '../api.js';
import { S, navigate } from '../state.js';
import { h, mount, icon, btn, pageHead, num, fmtDate, fmtDateTime, badge, notice, cap, loading, errorBox, empty } from '../ui.js';

const STATUS_ORDER = { message: ['queued', 'sent', 'delivered', 'read', 'failed'], campaign: ['draft', 'scheduled', 'running', 'completed', 'cancelled'] };

function bars(data, order, total) {
  const keys = order.filter((k) => data[k] !== undefined);
  const sum = total ?? keys.reduce((s, k) => s + data[k], 0);
  if (!keys.length) return h('div', { class: 'muted small' }, 'No data yet');
  return h('div', { class: 'bars' }, keys.map((k) => h('div', { class: 'bar-row' }, h('span', {}, cap(k)), h('div', { class: 'track' }, h('i', { style: { width: `${sum ? (data[k] / sum) * 100 : 0}%` } })), h('b', { class: 'right' }, num(data[k])))));
}

function activityChart(points) {
  const W = 760, H = 220, pad = { l: 34, r: 8, t: 10, b: 26 };
  const max = Math.max(5, ...points.flatMap((p) => [p.incoming, p.outgoing]));
  const ceil = Math.ceil(max / 5) * 5;
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / (points.length - 1), y = (v) => pad.t + (1 - v / ceil) * (H - pad.t - pad.b);
  const line = (key) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join('');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', '30-day message activity, incoming versus outgoing');
  let inner = '';
  for (let g = 0; g <= 4; g++) { const v = (ceil / 4) * g; inner += `<line class="grid-line" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`; }
  [0, 7, 14, 21, 29].forEach((i) => { inner += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${new Date(points[i].date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</text>`; });
  inner += `<path d="${line('incoming')}" fill="none" stroke="#7a8699" stroke-width="2"/><path d="${line('outgoing')}" fill="none" stroke="var(--accent)" stroke-width="2"/>`;
  points.forEach((p, i) => { inner += `<circle cx="${x(i)}" cy="${y(p.outgoing)}" r="2.5" fill="var(--accent)"><title>${p.date}: ${p.outgoing} outgoing, ${p.incoming} incoming</title></circle>`; });
  svg.innerHTML = inner;
  return h('div', { class: 'chart' }, svg);
}

const upgradeBtn = () => h('button', { type: 'button', class: 'btn-gold', title: 'See plans and upgrade', onClick: () => navigate('/subscription') }, icon('crown', 'sm'), 'Upgrade plan');

function quickStart(setup) {
  if (setup.complete) {
    // the celebration is shown once, for 5 seconds after setup is complete, then it goes away for good
    const key = `bsa.congrats.${S.project?.id}`, SHOW_MS = 5000;
    const first = Number(localStorage.getItem(key)) || Date.now();
    localStorage.setItem(key, String(first));
    const left = SHOW_MS - (Date.now() - first);
    if (left <= 0) return null;
    const card = celebrate(setup);
    setTimeout(() => { card.classList.add('leaving'); setTimeout(() => card.remove(), 600); }, left);
    return card;
  }
  return quickList(setup);
}
function celebrate(setup) {
  {
    return h('div', { class: 'card congrats' }, h('div', { class: 'card-b' },
      h('div', { class: 'cg-top' }, h('div', { class: 'cg-badge' }, '🎉'), h('div', { class: 'grow' }, h('h2', {}, 'Congratulations! Your setup is complete'), h('div', { class: 'muted' }, 'WhatsApp is connected and your plan is active. From here you can send test messages, add templates and contacts, and start growing.'))),
      h('div', { class: 'cg-chips' }, setup.steps.map((s) => h('span', { class: 'cg-chip' }, icon('check', 'sm'), s.short))),
      h('div', { class: 'row wrap mt' }, btn('Send a campaign', { kind: 'primary', icon: 'send', onClick: () => navigate('/campaigns') }), btn('Open Live Chat', { icon: 'message', onClick: () => navigate('/inbox') }), btn('Add an automation', { icon: 'zap', onClick: () => navigate('/flows') }))));
  }
}
function quickList(setup) {
  return h('div', { class: 'card' },
    h('div', { class: 'card-h band' }, h('h2', {}, 'Quick Setup'), h('div', { class: 'row', style: { gap: '10px' } }, setup.free ? upgradeBtn() : null, badge(`${setup.done} of ${setup.total} done`, setup.done ? 'info' : 'warn'))),
    h('div', { class: 'card-b' },
      h('div', { class: 'steps compact', role: 'list' }, setup.steps.map((s, i) => h('div', { class: `step ${s.done ? 'done' : i === setup.current ? 'current' : ''}`, role: 'listitem' },
        h('div', { class: 'dot' }, s.done ? icon('check', 'sm') : i + 1), h('b', {}, s.short || s.title)))),
      h('div', { class: 'check-list mt-lg' }, setup.steps.map((s, i) => h('div', {},
        h('span', { class: `tick ${s.done ? 'done' : ''}` }, s.done ? icon('check', 'sm') : null),
        h('div', { class: 'grow' }, h('b', {}, `Step ${i + 1}: ${s.title}`), h('div', { class: 'muted small' }, s.done ? 'Done' : s.hint),
          s.partial ? h('div', { class: 'row gap-4 mt', style: { marginTop: '4px' } }, Object.entries(s.partial).map(([k, v]) => badge(`${cap(k)} ${v ? '✓' : '—'}`, v ? 'ok' : ''))) : null),
        s.done ? btn('Review', { size: 'sm', onClick: () => navigate(s.route) }) : btn(i === setup.current ? 'Continue Setup' : 'Apply Now', { size: 'sm', kind: i === setup.current ? 'primary' : '', onClick: () => navigate(s.route) }))))));
}

export default async function render({ el }) {
  mount(el, loading());
  let d;
  try { d = await get('/api/dashboard'); } catch (e) { return mount(el, errorBox(e, () => render({ el }))); }
  const cards = [['Total Contacts', 'contacts', 'users', '/contacts'], ['Total Groups', 'groups', 'folder', '/contacts'], ['Total Campaigns', 'campaigns', 'send', '/campaigns'], ['Total Templates', 'templates', 'file', '/templates'], ['Bot Replies', 'bot_replies', 'bot', '/chatbot'], ['Team Members', 'team_members', 'userplus', '/team']];
  const waState = d.status.api;
  mount(el,
    pageHead({ title: 'Dashboard', subtitle: `${S.project.name} · Plan: ${d.plan.name || 'Not selected'}`, tutorial: 'dashboard', actions: [btn('Refresh', { icon: 'refresh', onClick: () => render({ el }) })] }),
    d.plan.trial ? notice('warn', h('b', {}, 'Trial active. '), `Ends ${fmtDate(d.plan.trial.ends_at)}. `, h('a', { href: '#/subscription' }, 'Choose a plan')) : null,
    !S.project.setup?.complete && waState !== 'connected'
      ? h('div', { class: 'notice warn mb' }, icon('alert'), h('div', { class: 'grow' }, h('b', {}, 'WhatsApp is not connected yet. '), 'Project status: setup in progress.'), btn('Continue Setup', { kind: 'primary', size: 'sm', onClick: () => navigate('/settings/whatsapp') })) : null,
    h('div', { class: 'grid g6 mb' }, cards.map(([label, key, ic, route]) => h('a', { class: 'card stat', href: `#${route}`, style: { color: 'inherit', textDecoration: 'none' } }, h('div', { class: 'l' }, icon(ic, 'sm'), label), h('div', { class: 'n' }, num(d.cards[key]))))),
    h('div', { class: 'grid g4 mb' },
      h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Messages in queue'), h('div', { class: 'n' }, num(d.queue.queued))),
      h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Messages processed'), h('div', { class: 'n' }, num(d.queue.processed))),
      h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Incoming'), h('div', { class: 'n' }, num(d.direction.in || 0))),
      h('div', { class: 'card stat' }, h('div', { class: 'l' }, 'Outgoing'), h('div', { class: 'n' }, num(d.direction.out || 0)))),
    h('div', { class: 'split mb' },
      h('div', { class: 'col gap-16' },
        quickStart(d.setup),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Message activity, last 30 days'), h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: 'var(--accent)' } }), 'Outgoing'), h('span', {}, h('i', { style: { background: '#7a8699' } }), 'Incoming'))), h('div', { class: 'card-b' }, activityChart(d.activity)))),
      h('div', { class: 'col gap-16' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, 'Message direction')), h('div', { class: 'card-b' }, bars({ incoming: d.direction.in || 0, outgoing: d.direction.out || 0 }, ['incoming', 'outgoing']))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, 'Message status (outgoing)')), h('div', { class: 'card-b' }, bars(d.message_status, STATUS_ORDER.message.concat(['sending'])))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, 'Campaign status')), h('div', { class: 'card-b' }, bars(d.campaign_status, STATUS_ORDER.campaign))))),
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Recent contacts'), btn('View all', { size: 'sm', onClick: () => navigate('/contacts') })),
      d.recent_contacts.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Name', 'Phone', 'Source', 'Tags', 'Added'].map((x) => h('th', {}, x)))),
        h('tbody', {}, d.recent_contacts.map((c) => h('tr', {}, h('td', {}, c.name || '—'), h('td', { class: 'mono' }, c.phone), h('td', {}, cap(c.source)), h('td', {}, h('div', { class: 'row gap-4 wrap' }, c.tags.map((t) => h('span', { class: 'tag' }, t)))), h('td', { class: 'muted' }, fmtDateTime(c.created_at))))))) :
        empty({ title: 'No contacts yet', text: 'Add or import contacts to start messaging.', actions: [btn('Add contacts', { kind: 'primary', onClick: () => navigate('/contacts') })] })));
}
