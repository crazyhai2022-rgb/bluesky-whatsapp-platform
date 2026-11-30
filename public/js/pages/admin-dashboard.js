// Admin → Dashboard: visitors, sign-ups, logins, purchases and who is online right now. Refreshes itself every 30 seconds.
import { get } from '../api.js';
import { h, mount, loading, num, money, timeAgo, badge, empty, btn } from '../ui.js';

const tile = (label, value, sub, tone = '') => h('div', { class: `card stat ad-tile ${tone}` }, h('div', { class: 'l' }, label), h('div', { class: 'n' }, value), sub ? h('div', { class: 'small muted' }, sub) : null);

function chart(series) {
  const W = 760, H = 220, pad = { l: 34, r: 10, t: 12, b: 26 };
  const keys = [['visitors', '#7a8699', 'Visitors'], ['signups', 'var(--accent)', 'Sign-ups'], ['logins', '#2563eb', 'Logins'], ['paid', '#d97706', 'Paid']];
  const max = Math.max(4, ...series.flatMap((p) => keys.map(([k]) => p[k]))), ceil = Math.ceil(max / 4) * 4;
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / (series.length - 1), y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / ceil);
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Last 14 days: visitors, sign-ups, logins and paid customers');
  let inner = '';
  for (let g = 0; g <= 4; g++) { const v = (ceil / 4) * g; inner += `<line class="grid-line" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`; }
  [0, 4, 8, 13].forEach((i) => { inner += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${new Date(series[i].date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</text>`; });
  for (const [k, col] of keys) { inner += `<path d="${series.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p[k])}`).join('')}" fill="none" stroke="${col}" stroke-width="2"/>`; series.forEach((p, i) => { inner += `<circle cx="${x(i)}" cy="${y(p[k])}" r="2.5" fill="${col}"><title>${p.date}: ${p[k]} ${k}</title></circle>`; }); }
  svg.innerHTML = inner;
  return h('div', {}, h('div', { class: 'row wrap', style: { gap: '14px', marginBottom: '6px' } }, keys.map(([, col, l]) => h('span', { class: 'small' }, h('i', { style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', background: col, marginRight: '6px' } }), l))), h('div', { class: 'chart' }, svg));
}

const table = (head, rows, emptyText) => rows.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, head.map((x) => h('th', {}, x)))), h('tbody', {}, rows))) : h('div', { class: 'muted small', style: { padding: '14px 0' } }, emptyText);

export default async function render(box, onCleanup) {
  mount(box, loading());
  let alive = true; onCleanup?.(() => { alive = false; clearInterval(timer); });
  async function draw() {
    const d = await get('/api/admin/dashboard'); if (!alive) return;
    const v = d.visitors, u = d.users, m = d.money;
    mount(box,
      h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('h2', {}, 'Dashboard'), h('p', {}, 'How many people visit, sign up, log in and buy. Updates every 30 seconds.')), btn('Refresh', { icon: 'refresh', onClick: () => draw() })),
      h('h3', { class: 'ad-h' }, 'Visitors'),
      h('div', { class: 'grid g4' }, tile('Visitors today', num(v.today), `${num(v.views_today)} page views`), tile('Last 7 days', num(v.week), 'unique visitors'), tile('Last 30 days', num(v.month), `${num(v.views_month)} page views`), tile('Online now', num(u.online), 'signed in, active in last 5 min', 'ok')),
      h('h3', { class: 'ad-h' }, 'Customers'),
      h('div', { class: 'grid g4' }, tile('Total sign-ups', num(u.total), `+${num(u.today)} today · +${num(u.week)} this week`), tile('Logged in today', num(u.logged_in_today), `${num(u.logged_in_week)} in the last 7 days`), tile('Account set up', num(u.setup_done), 'WhatsApp connected'), tile('Purchased a plan', num(u.paying), 'paying customers')),
      h('h3', { class: 'ad-h' }, 'Money received'),
      h('div', { class: 'grid g4' }, tile('Today', money(m.today)), tile('Last 7 days', money(m.week)), tile('Last 30 days', money(m.month)), tile('All time', money(m.total), m.pending ? `${m.pending} UPI payment(s) waiting to be checked` : 'nothing waiting', m.pending ? 'warn' : '')),
      h('div', { class: 'card mt' }, h('div', { class: 'card-h' }, h('h2', {}, 'Last 14 days')), h('div', { class: 'card-b' }, chart(d.series))),
      h('div', { class: 'card mt' }, h('div', { class: 'card-h' }, h('h2', {}, 'Online now'), badge(String(d.online.length), d.online.length ? 'ok' : '')),
        h('div', { class: 'card-b' }, table(['Name', 'Email', 'Phone', 'Plan', 'Last active'], d.online.map((x) => h('tr', {}, h('td', {}, h('b', {}, x.name)), h('td', {}, x.email), h('td', {}, x.phone || '—'), h('td', {}, x.plan || 'Free'), h('td', {}, timeAgo(x.last_seen_at)))), 'Nobody is signed in right now.'))),
      h('div', { class: 'grid g2 mt' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Newest sign-ups')), h('div', { class: 'card-b' }, table(['Name', 'Plan', 'WhatsApp', 'Joined'], d.recent.map((x) => h('tr', {}, h('td', {}, h('b', {}, x.name), h('div', { class: 'small muted' }, x.email)), h('td', {}, x.plan || 'Free'), h('td', {}, x.wa ? badge('Connected', 'ok') : badge('Not yet', '')), h('td', {}, timeAgo(x.created_at)))), 'No customers yet.'))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Latest payments')), h('div', { class: 'card-b' }, table(['Customer', 'Plan', 'Amount', 'Status'], d.payments.map((x) => h('tr', {}, h('td', {}, h('b', {}, x.name), h('div', { class: 'small muted' }, timeAgo(x.paid_at || x.created_at))), h('td', {}, `${x.plan} (${x.cycle})`), h('td', {}, money(x.total, x.currency)), h('td', {}, x.status === 'paid' ? badge('Paid', 'ok') : badge('Check UPI', 'warn')))), 'No payments yet.')))),
      h('div', { class: 'grid g2 mt' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Plans in use')), h('div', { class: 'card-b' }, table(['Plan', 'Accounts'], d.plans.map((x) => h('tr', {}, h('td', {}, x.name), h('td', {}, num(x.n)))), 'No subscriptions yet.'))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Where visitors come from (30 days)')), h('div', { class: 'card-b' }, table(['Source', 'Visitors'], d.sources.map((x) => h('tr', {}, h('td', {}, x.source), h('td', {}, num(x.n)))), 'No visits recorded yet.')))));
  }
  const timer = setInterval(() => { if (!document.hidden) draw().catch(() => {}); }, 30000);
  await draw();
}
