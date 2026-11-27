import { get } from '../api.js';
import { h, mount, icon, btn, pageHead, loading, tabs, empty, copyField, copyText, statusBadge, fmtDate, fmtDateTime, money, num } from '../ui.js';

let tab = 'referrals';

export default async function render({ el }) {
  mount(el, loading());
  const d = await get('/api/referral', { noProject: true });
  const share = `https://wa.me/?text=${encodeURIComponent(`I use this platform for WhatsApp Business messaging. Sign up with my code ${d.code}: ${d.link}`)}`;
  const body = h('div');
  const draw = () => {
    if (tab === 'referrals') mount(body, h('div', { class: 'card' }, d.referrals.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Name', 'Joined', 'Status', 'Earned'].map((x) => h('th', {}, x)))), h('tbody', {}, d.referrals.map((r) => h('tr', {}, h('td', {}, r.name), h('td', {}, fmtDate(r.created_at)), h('td', {}, statusBadge(r.status === 'paid' ? 'paid' : 'pending')), h('td', {}, money(r.earned, d.currency)))))) : empty({ title: 'No referrals yet', text: 'Share your code to get started!' })));
    else mount(body, h('div', { class: 'card' }, d.activity.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Date', 'Details', 'Amount'].map((x) => h('th', {}, x)))), h('tbody', {}, d.activity.map((a) => h('tr', {}, h('td', {}, fmtDateTime(a.created_at)), h('td', {}, a.note || a.type), h('td', { style: { color: a.amount < 0 ? 'var(--bad)' : 'var(--ok)', fontWeight: 600 } }, `${a.amount < 0 ? '−' : '+'}${money(Math.abs(a.amount), d.currency)}`))))) : empty({ title: 'No wallet activity yet' })));
  };
  mount(el, pageHead({ title: 'Invite & Earn', subtitle: `Earn ${d.rate}% of a friend's first payment as wallet money.`, tutorial: 'referral' }),
    h('div', { class: 'grid g2 mb', style: { alignItems: 'stretch' } },
      h('div', { class: 'card' }, h('div', { class: 'card-h band' }, h('div', {}, h('h2', {}, 'Your Referral Code'), h('div', { class: 'small', style: { opacity: .85 } }, `Earn ${d.rate}% of a friend's first payment as wallet money`))),
        h('div', { class: 'card-b col' }, h('div', { style: { border: '2px dashed var(--accent-line)', borderRadius: '12px', padding: '16px', textAlign: 'center', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '22px', fontWeight: 700, color: 'var(--title)', letterSpacing: '.04em' } }, d.code),
          h('div', { class: 'row wrap' }, btn('Copy Link', { icon: 'copy', onClick: () => copyText(d.link, 'Referral link copied') }), h('a', { class: 'btn primary', href: share, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 'sm'), 'Share on WhatsApp')), copyField(d.link))),
      h('div', { class: 'card' }, h('div', { class: 'card-h', style: { background: 'var(--head-bg)' } }, icon('card'), h('h2', {}, 'Wallet')),
        h('div', { class: 'card-b col' }, h('div', { class: 'small muted' }, 'Available to use'), h('div', { style: { fontSize: '32px', fontWeight: 700, color: 'var(--title)' } }, money(d.wallet, d.currency)),
          h('p', { class: 'muted small', style: { margin: 0 } }, 'Wallet money is applied at checkout: tick “Use wallet balance” when you pay for a plan in Bill & Pay.')))),
    h('div', { class: 'grid g4 mb' }, [['Referred', d.stats.referred, 'users'], ['Paid', d.stats.paid, 'check'], ['Conversion', `${d.stats.conversion}%`, 'chart'], ['Total Earned', money(d.stats.earned, d.currency), 'rupee']].map(([l, n, ic]) => h('div', { class: 'card stat', style: { textAlign: 'center' } }, h('div', { class: 'l', style: { justifyContent: 'center' } }, icon(ic, 'sm'), l), h('div', { class: 'n' }, typeof n === 'number' ? num(n) : n)))),
    tabs([['referrals', 'Referrals'], ['wallet', 'Wallet Activity']], tab, (t) => { tab = t; draw(); }), body,
    h('div', { class: 'card mt-lg', style: { marginTop: '16px' } }, h('div', { class: 'card-b' }, h('h2', { style: { color: 'var(--title)', marginBottom: '8px' } }, 'How it works'), h('ol', { style: { paddingLeft: '20px', margin: 0, lineHeight: 1.8 } },
      h('li', {}, 'Share your referral code or link with other businesses.'), h('li', {}, `When they make their first payment (a plan), you earn ${d.rate}% of it as wallet money.`), h('li', {}, 'Use the wallet balance to pay for a plan in Bill & Pay.'), h('li', {}, 'The new user pays the normal price, so nothing changes for them.')))));
  draw();
}
