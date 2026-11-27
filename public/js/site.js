// Public website renderer. All text goes through textContent (via h()), never innerHTML.
import { h, mount } from './ui.js';
import { icon } from './icons.js';
import { renderMarkup } from './markup.js';

const root = document.getElementById('root');
let SITE = null;
const hasToken = () => { try { return !!localStorage.getItem('bsa.token'); } catch { return false; } };

async function getJson(url, opts) {
  const r = await fetch(url, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Request failed'), { status: r.status });
  return d;
}
const digits = (s) => String(s || '').replace(/\D/g, '');
const waLink = () => `https://wa.me/${digits(SITE.site.contact_whatsapp)}?text=${encodeURIComponent(SITE.site.floating_message || '')}`;
const resolve = (link) => (link === '@whatsapp' ? waLink() : link || '#');
const external = (u) => /^https?:\/\//i.test(u);
const money = (n) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const initials = (n) => String(n).split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase();

/** Link that navigates inside the site without a full reload. */
function A(href, props, ...kids) {
  const url = resolve(href);
  const a = h('a', { href: url, ...props }, ...kids);
  if (external(url)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  else if (/^\/(?!app)/.test(url) || url === '/') a.addEventListener('click', (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(url); });
  else if (url.startsWith('#')) a.addEventListener('click', (e) => { e.preventDefault(); if (location.pathname !== '/') go('/' + url); else scrollTo(url.slice(1)); });
  return a;
}
function scrollTo(id) { history.replaceState(null, '', '#' + id); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); }
function go(url) {
  const u = new URL(url, location.origin);
  if (u.pathname === location.pathname && u.search === location.search) { if (u.hash) scrollTo(u.hash.slice(1)); else window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  history.pushState(null, '', u.pathname + u.search + u.hash);
  renderRoute();
}

/* ------------------------------------------------------------------ chrome */
function logo() {
  const b = SITE.brand, words = b.name.trim().split(/\s+/);
  return h('a', { class: 's-logo', href: '/', 'aria-label': `${b.name} home` }, b.logo_url ? h('img', { src: b.logo_url, alt: b.hide_name ? b.name : '' }) : h('span', { class: 'mk' }, b.name[0].toUpperCase()),
    b.hide_name && b.logo_url ? null : h('span', {}, h('b', {}, words[0]), words.length > 1 ? ` ${words.slice(1).join(' ')}` : ''));
}
function nav() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const logged = hasToken();
  const links = h('nav', { class: 's-links', id: 's-links', 'aria-label': 'Main' }, SITE.nav.map((n) => A(n.path, { class: n.path === path ? 'on' : '', onClick: () => links.classList.remove('open') }, n.label)),
    // on phones the two account buttons live inside the menu instead of crowding the top bar
    logged ? h('a', { class: 'mob-only btn-s primary', href: '/app#/projects' }, 'Dashboard') : [h('a', { class: 'mob-only btn-s', href: '/app#/login' }, SITE.site.site_login_label || 'Log in'), h('a', { class: 'mob-only btn-s primary', href: '/app#/register' }, SITE.site.site_cta_label || 'Get Started')]);
  links.addEventListener('click', () => links.classList.remove('open'));
  return h('header', { class: 's-nav' }, h('div', { class: 'wrap' }, logo(), links,
    h('div', { class: 's-actions' }, logged ? h('a', { class: 'btn-s primary', href: '/app#/projects' }, icon('grid'), 'Dashboard') : [h('a', { class: 'btn-s login-l', href: '/app#/login' }, SITE.site.site_login_label || 'Log in'), h('a', { class: 'btn-s primary', href: '/app#/register' }, SITE.site.site_cta_label || 'Get Started', icon('arrow'))]),
    h('button', { class: 's-burger s-burger', 'aria-label': 'Menu', 'aria-controls': 's-links', onClick: () => links.classList.toggle('open') }, icon('menu'))));
}
function footer() {
  const s = SITE.site, col = (title, items) => h('div', {}, h('h4', {}, title), items.map((i) => A(i.path, {}, i.label)));
  const socials = [['social_facebook', 'facebook', 'Facebook'], ['social_x', 'xsocial', 'X'], ['social_instagram', 'instagram', 'Instagram'], ['social_linkedin', 'linkedin', 'LinkedIn'], ['social_youtube', 'youtube', 'YouTube']].filter(([k]) => s[k]);
  return h('footer', { class: 's-foot' }, h('div', { class: 'wrap' },
    h('div', { class: 'foot-grid' },
      h('div', {}, logo(), h('p', { class: 'about-t' }, s.footer_about), s.contact_address ? h('div', { class: 'addr' }, icon('pin', 'sm'), s.contact_address) : null,
        socials.length ? h('div', { class: 'socials' }, socials.map(([k, ic, label]) => A(s[k], { 'aria-label': label }, icon(ic)))) : null),
      col('QUICK LINKS', SITE.footer.quick), col('RESOURCES', [...SITE.footer.resources, { label: 'Log in', path: '/app#/login' }]), col('LEGAL', SITE.footer.legal),
      h('div', {}, h('h4', {}, 'SUPPORT'), s.contact_email ? h('a', { class: 'contact-i', href: `mailto:${s.contact_email}` }, icon('mail'), s.contact_email) : null, s.contact_phone ? h('a', { class: 'contact-i', href: `tel:${digits(s.contact_phone) ? '+' + digits(s.contact_phone) : ''}` }, icon('phone'), s.contact_phone) : null)),
    h('div', { class: 'foot-bar' }, h('span', {}, String(s.footer_copyright || '').replace('{year}', new Date().getFullYear())), s.footer_powered ? h('span', {}, icon('shield', 'sm'), ' ', s.footer_powered) : null)));
}
function fab() {
  if (!SITE.site.floating_whatsapp || !digits(SITE.site.contact_whatsapp)) return null;
  return h('a', { class: 'fab', href: waLink(), target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Chat on WhatsApp', title: 'Chat on WhatsApp' }, h('img', { src: '/brand/int/whatsapp-white.svg', alt: '', width: 30, height: 30 }));
}

/* ------------------------------------------------------------------ home sections */
const head = (s) => h('div', { class: 'sec-head' }, s.eyebrow ? h('span', { class: 'eyebrow' }, s.eyebrow) : null, s.title ? h('h2', {}, s.title) : null, s.subtitle ? h('p', {}, s.subtitle) : null);
const wrapSec = (cls, s, ...kids) => h('section', { class: `sec ${cls}`, id: s.id || undefined }, h('div', { class: 'wrap' }, ...kids));

const SECTIONS = {
  hero(s) {
    const words = String(s.title || '').split(' '), last = Math.max(2, Math.ceil(words.length / 2));
    return h('section', { class: 'hero', id: s.id || undefined }, h('div', { class: 'wrap' },
      h('div', {}, h('div', { class: 'pillrow' }, s.badge ? h('span', { class: 'newtag' }, s.badge) : null, s.pill ? h('span', { class: 'eyebrow' }, s.pill) : null),
        h('h1', {}, words.slice(0, words.length - last).join(' '), ' ', h('em', {}, words.slice(words.length - last).join(' '))), h('p', { class: 'lead' }, s.subtitle),
        h('div', { class: 'cta' }, s.primary_label ? A(s.primary_link, { class: 'btn-s primary lg' }, icon('zap'), s.primary_label) : null, s.secondary_label ? A(s.secondary_link, { class: 'btn-s lg' }, s.secondary_label) : null),
        (s.chips || []).length ? h('div', { class: 'chips' }, s.chips.map((c) => h('span', {}, icon('check'), c))) : null),
      h('div', { class: 'phone', 'aria-hidden': 'true' },
        h('div', { class: 'phone-head' }, h('div', { class: 'av' }, (s.demo_name || 'B')[0]), h('div', {}, h('b', {}, s.demo_name), h('small', {}, `● ${s.demo_status || 'online'}`))),
        h('div', { class: 'chat' }, (s.demo_messages || []).map((m) => h('div', { class: `msg ${m.from === 'user' ? 'user' : 'bot'}` }, m.text, (m.buttons || []).length ? h('div', { class: 'qr' }, m.buttons.map((b) => h('span', {}, b))) : null, m.time ? h('time', {}, `${m.time}${m.from === 'user' ? ' ✓✓' : ''}`) : null))),
        (s.demo_badges || [])[0] ? h('div', { class: 'float-badge a' }, h('b', {}, s.demo_badges[0].value), h('small', {}, s.demo_badges[0].label)) : null,
        (s.demo_badges || [])[1] ? h('div', { class: 'float-badge b' }, h('b', {}, s.demo_badges[1].value), h('small', {}, s.demo_badges[1].label)) : null)));
  },
  stats: (s) => h('section', { class: 'stats', id: s.id || undefined }, h('div', { class: 'wrap' }, h('div', { class: 'grid-s' }, (s.items || []).map((i) => h('div', { class: 'stat' }, h('b', {}, i.value), h('small', {}, i.label)))))),
  integrations(s) {
    const ICONS = { shopify: 'shopify', woocommerce: 'woocommerce', stripe: 'stripe', razorpay: 'razorpay', webhook: 'webhooks', 'rest api': 'api', api: 'api', whatsapp: 'whatsapp' };
    const iconFor = (n) => { const k = Object.keys(ICONS).find((x) => n.toLowerCase().includes(x)); return k ? `/brand/int/${ICONS[k]}.svg` : null; };
    const items = (s.items || []), tile = (n) => { const src = iconFor(n); return h('span', { class: 'chip-i' }, src ? h('img', { class: 'bi', src, alt: '', loading: 'lazy' }) : h('i', {}, n[0].toUpperCase()), n); };
    return h('section', { class: 'integ', id: s.id || undefined }, h('h3', {}, s.title), h('div', { class: 'marquee' }, items.map(tile), items.map(tile)));
  },
  features: (s) => wrapSec('features', s, head(s), h('div', { class: 'grid-s' }, (s.items || []).map((i) => h('div', { class: 'card-s' }, h('div', { class: 'ico' }, icon(i.icon || 'zap')), h('h3', {}, i.title), h('p', {}, i.text))))),
  steps: (s) => wrapSec('steps-s', s, head(s), h('div', { class: 'grid-s' }, (s.items || []).map((i, n) => h('div', { class: 'card-s' }, h('div', { class: 'step-n' }, String(n + 1).padStart(2, '0')), h('h3', {}, i.title), h('p', {}, i.text))))),
  showcase: (s) => h('section', { class: 'sec showcase', id: s.id || undefined }, h('div', { class: 'wrap' },
    h('div', {}, s.eyebrow ? h('span', { class: 'eyebrow' }, s.eyebrow) : null, h('h2', {}, s.title), h('p', {}, s.text), h('ul', { class: 'ticks' }, (s.bullets || []).map((b) => h('li', {}, icon('check'), b)))),
    h('div', { class: 'panel' }, h('div', { class: 'panel-top' }, h('span', {}, `● ${s.panel_title || ''}`), s.panel_note ? h('small', {}, s.panel_note) : null),
      h('div', { class: 'metrics' }, (s.metrics || []).map((m) => h('div', { class: 'metric' }, h('small', {}, m.label), h('b', {}, m.value), m.delta ? h('em', {}, m.delta) : null))), h('div', { class: 'bars-s' }, [38, 52, 44, 66, 58, 80, 72].map((v) => h('i', { style: { height: `${v}%` } })))))),
  pricing(s) {
    let yearly = false;
    const body = h('div', { class: 'grid-s plans' });
    const draw = () => {
      toggle.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', (i === 1) === yearly));
      mount(body, SITE.plans.map((p) => {
        const free = !p.price_monthly && !p.price_yearly, y = yearly && p.price_yearly > 0, price = free ? 0 : y ? p.price_yearly / 12 : p.price_monthly;
        const lim = (v, label) => (v === undefined || v === null ? null : h('li', {}, icon('check'), h('span', {}, h('b', {}, v < 0 ? 'Unlimited' : new Intl.NumberFormat('en-IN').format(v)), ` ${label}`)));
        const L = p.limits || {};
        return h('div', { class: `plan-s ${p.slug === SITE.site.popular_plan ? 'pop' : ''}` },
          p.slug === SITE.site.popular_plan ? h('span', { class: 'badge-pop' }, icon('star'), 'MOST POPULAR') : null, h('h3', {}, p.name),
          h('div', { class: 'price-s' }, `₹${money(price)} `, h('small', {}, SITE.currency || 'INR')), !free ? h('p', { class: 'per' }, 'per month') : null, y ? h('p', { class: 'bill' }, `Billed yearly · ₹${money(p.price_yearly)} ${SITE.currency || 'INR'}`) : null,
          s.note ? h('p', { class: 'per' }, s.note) : null, h('hr'),
          h('ul', {}, lim(L.contacts, 'Contacts'), lim(L.campaigns_month, 'Campaigns Per Month'), lim(L.bot_replies, 'Bot Replies'), lim(L.flows, 'Bot Flows'), lim(L.team_members, 'Team Collaboration'), (p.features || []).map((f) => h('li', {}, icon('check'), f))),
          A('/app#/register', { class: `btn-s ${p.slug === SITE.site.popular_plan ? 'primary' : ''}` }, free ? 'Get Started Free' : `Choose ${p.name}`));
      }));
    };
    const toggle = h('div', { class: 'toggle', role: 'group', 'aria-label': 'Billing period' }, h('button', { onClick: () => { yearly = false; draw(); } }, 'Monthly'), h('button', { onClick: () => { yearly = true; draw(); } }, 'Yearly ', h('small', {}, 'Save more')));
    draw();
    return wrapSec('pricing', s, h('div', { class: 'sec-head', style: { marginBottom: '40px' } }, s.eyebrow ? h('span', { class: 'eyebrow' }, s.eyebrow) : null, h('h2', {}, s.title), s.subtitle ? h('p', {}, s.subtitle) : null, toggle), body);
  },
  testimonials: (s) => wrapSec('testis', s, head(s), h('div', { class: 'grid-s' }, (s.items || []).map((t) => h('div', { class: 'card-s' }, h('p', { class: 'quote' }, `“${t.quote}”`), h('div', { class: 'who' }, h('i', {}, initials(t.name)), h('div', {}, h('b', {}, t.name), h('small', {}, t.role))))))),
  about: (s) => h('section', { class: 'sec about', id: s.id || undefined }, h('div', { class: 'wrap' },
    h('div', {}, s.eyebrow ? h('span', { class: 'eyebrow' }, s.eyebrow) : null, h('h2', {}, s.title), h('p', {}, s.text),
      h('div', { class: 'mv' }, h('div', { class: 'card-s' }, h('h3', {}, s.mission_title || 'Our Mission'), h('p', {}, s.mission)), h('div', { class: 'card-s' }, h('h3', {}, s.vision_title || 'Our Vision'), h('p', {}, s.vision)))),
    h('div', {}, h('div', { class: 'grid-s', style: { gridTemplateColumns: '1fr 1fr' } }, (s.stats || []).map((i) => h('div', { class: 'card-s stat', style: { textAlign: 'center' } }, h('b', {}, i.value), h('small', {}, i.label)))),
      h('ul', { class: 'contact-lines' }, SITE.site.contact_address ? h('li', {}, h('span', { class: 'ico' }, icon('pin')), SITE.site.contact_address) : null, SITE.site.contact_phone ? h('li', {}, h('span', { class: 'ico' }, icon('phone')), SITE.site.contact_phone) : null, SITE.site.contact_email ? h('li', {}, h('span', { class: 'ico' }, icon('mail')), SITE.site.contact_email) : null)))),
  faq: (s) => wrapSec('faq', s, head(s), h('div', { class: 'list' }, (s.items || []).map((f, i) => h('details', { class: 'q', open: i === 0 }, h('summary', {}, f.q), h('p', {}, f.a))))),
  cta: (s) => h('section', { class: 'sec', id: s.id || undefined }, h('div', { class: 'wrap' }, h('div', { class: 'cta-band' }, h('h2', {}, s.title), s.text ? h('p', {}, s.text) : null,
    h('div', { class: 'cta' }, s.primary_label ? A(s.primary_link, { class: 'btn-s light lg' }, icon('zap'), s.primary_label) : null, s.secondary_label ? A(s.secondary_link, { class: 'btn-s ghost lg' }, icon('chat'), s.secondary_label) : null)))),
};

/* ------------------------------------------------------------------ pages */
const ctaBand = (title = 'Ready to Get Started?', text = 'Start using WhatsApp Business API today and scale your customer operations.') => SECTIONS.cta({ title, text, primary_label: 'Register Now', primary_link: '/app#/register', secondary_label: 'Contact Us', secondary_link: '/contact' });
const crumbs = (...items) => h('div', { class: 'crumbs' }, items.flatMap((i, n) => [n ? h('span', {}, '/') : null, i.path ? A(i.path, {}, i.label) : h('span', {}, i.label)]));

function homePage(page) { return (page.content.sections || []).filter((s) => !s.hidden && SECTIONS[s.type]).map((s) => SECTIONS[s.type](s)); }

function textPage(page) {
  const c = page.content;
  return [h('div', { class: 'page-top wrap' }, crumbs({ label: 'Home', path: '/' }, { label: page.title }), c.eyebrow ? h('span', { class: 'eyebrow' }, c.eyebrow) : null, h('h1', {}, page.title), c.subtitle ? h('p', {}, c.subtitle) : null, c.updated ? h('p', { style: { fontSize: '14px', marginTop: '8px' } }, c.updated) : null),
    h('section', { class: 'wrap', style: { paddingBottom: '48px' } }, h('div', { class: 'prose-box' }, renderMarkup(c.text))), ctaBand()];
}

function contactPage(page) {
  const c = page.content, s = SITE.site;
  const status = h('div'), form = h('form', { class: 'form-s', novalidate: true });
  const f = { name: h('input', { class: 'inp', required: true, maxlength: 120, autocomplete: 'name', 'aria-label': 'Full name' }), email: h('input', { class: 'inp', type: 'email', required: true, autocomplete: 'email', 'aria-label': 'Email address' }), subject: h('input', { class: 'inp', maxlength: 200, 'aria-label': 'Subject' }), message: h('textarea', { class: 'inp', required: true, maxlength: 4000, 'aria-label': 'Message' }), hp: h('input', { class: 'hp', name: 'company_hp', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' }) };
  const send = h('button', { class: 'btn-s primary lg', type: 'submit' }, icon('send'), 'Send Message');
  form.append(h('h2', {}, c.form_title || 'Send Us a Message'), status, h('div', { class: 'two row' }, h('div', {}, h('label', {}, 'FULL NAME'), f.name), h('div', {}, h('label', {}, 'EMAIL ADDRESS'), f.email)), h('div', { class: 'row' }, h('label', {}, 'SUBJECT'), f.subject), h('div', { class: 'row' }, h('label', {}, 'MESSAGE'), f.message), f.hp, h('div', { style: { textAlign: 'center' } }, send));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); mount(status);
    if (!f.name.value.trim() || !f.email.value.trim() || !f.message.value.trim()) return mount(status, h('div', { class: 'flash bad', role: 'alert' }, 'Please fill in your name, email and message.'));
    send.disabled = true;
    try { await getJson('/api/public/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: f.name.value, email: f.email.value, subject: f.subject.value, message: f.message.value, company_hp: f.hp.value }) }); form.reset(); mount(status, h('div', { class: 'flash ok', role: 'status' }, 'Thank you! Your message has been sent. We will get back to you soon.')); }
    catch (err) { mount(status, h('div', { class: 'flash bad', role: 'alert' }, err.message)); } finally { send.disabled = false; }
  });
  const card = (ic, title, note, value, href) => h('div', { class: 'card-s' }, h('div', { class: 'ico' }, icon(ic)), h('h3', {}, title), h('p', {}, note), href ? h('b', {}, h('a', { href }, value)) : h('b', {}, value));
  return [h('div', { class: 'page-top wrap' }, c.eyebrow ? h('span', { class: 'eyebrow' }, c.eyebrow) : null, h('h1', {}, c.heading || page.title), c.intro ? h('p', {}, c.intro) : null),
    h('section', { class: 'wrap', style: { paddingBottom: '64px' } }, h('div', { class: 'grid-s contact-cards' }, card('mail', 'EMAIL US', c.email_note, s.contact_email, `mailto:${s.contact_email}`), card('phone', 'CALL / WHATSAPP', c.phone_note, s.contact_phone, `tel:+${digits(s.contact_phone)}`), card('pin', 'VISIT US', c.visit_note, s.contact_address)), form)];
}

async function blogListPage(page) {
  const c = page.content, { posts } = await getJson('/api/public/blog');
  const date = (d) => new Date(d).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  return [h('div', { class: 'page-top wrap' }, c.eyebrow ? h('span', { class: 'eyebrow' }, c.eyebrow) : null, h('h1', {}, c.heading || 'Blog'), c.intro ? h('p', {}, c.intro) : null, c.cta_label ? h('div', { style: { marginTop: '26px' } }, A(c.cta_link || '/app#/register', { class: 'btn-s primary lg' }, c.cta_label)) : null),
    h('section', { class: 'wrap', style: { paddingBottom: '64px' } }, posts.length ? h('div', { class: 'grid-s blog-grid' }, posts.map((p) => h('article', { class: 'card-s post-card' }, p.category ? h('span', { class: 'tagpill' }, p.category) : null, h('h3', {}, A(`/blog/${p.slug}`, {}, p.title)), h('p', {}, p.excerpt || ''), h('small', { class: 'muted' }, date(p.published_at)), A(`/blog/${p.slug}`, { class: 'more' }, 'Read Article ', icon('arrow', 'sm'))))) : h('div', { class: 'empty-s' }, 'No articles yet. Check back soon.')), ];
}
async function blogPostPage(slug) {
  const { post, more } = await getJson(`/api/public/blog/${encodeURIComponent(slug)}`);
  document.title = `${post.title} | ${SITE.brand.name}`;
  const when = new Date(post.published_at).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  return [h('div', { class: 'page-top wrap' }, crumbs({ label: 'Home', path: '/' }, { label: 'Blog', path: '/blog' }, { label: post.title.length > 40 ? post.title.slice(0, 40) + '…' : post.title }), post.category ? h('span', { class: 'eyebrow' }, post.category) : null, h('h1', { style: { fontSize: 'clamp(30px, 4.4vw, 46px)', maxWidth: '900px', margin: '18px auto 12px' } }, post.title), h('p', { style: { fontSize: '15px' } }, `Published: ${when}${post.author ? ` | By ${post.author}` : ''}`)),
    h('section', { class: 'wrap', style: { paddingBottom: '48px' } }, h('div', { class: 'prose-box' }, post.cover_url ? h('img', { class: 'cover', src: post.cover_url, alt: '' }) : null, renderMarkup(post.content))),
    more.length ? h('section', { class: 'wrap', style: { paddingBottom: '32px' } }, h('div', { class: 'sec-head', style: { marginBottom: '24px' } }, h('h2', { style: { fontSize: '28px' } }, 'More Articles')), h('div', { class: 'grid-s blog-grid' }, more.map((p) => h('article', { class: 'card-s post-card' }, p.category ? h('span', { class: 'tagpill' }, p.category) : null, h('h3', {}, A(`/blog/${p.slug}`, {}, p.title)), A(`/blog/${p.slug}`, { class: 'more' }, 'Read Article ', icon('arrow', 'sm')))))) : null, ctaBand()];
}
function notFound() {
  document.title = `Page not found | ${SITE.brand.name}`;
  return h('div', { class: 'page-top wrap', style: { padding: '120px 0' } }, h('span', { class: 'eyebrow' }, '404'), h('h1', {}, 'Page not found'), h('p', {}, 'The page you are looking for does not exist or has moved.'), h('div', { style: { marginTop: '28px' } }, A('/', { class: 'btn-s primary lg' }, 'Back to Home')));
}

/* ------------------------------------------------------------------ router */
let view;
async function renderRoute() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/auth/login') return location.replace('/app#/login');
  if (path.startsWith('/auth/register')) return location.replace('/app#/register');
  if (!SITE.site.site_enabled) return location.replace('/app');
  mount(view, h('div', { class: 'empty-s' }, '…'));
  try {
    let content;
    const post = path.match(/^\/blog\/([a-z0-9-]+)$/);
    if (post) content = await blogPostPage(post[1]);
    else {
      const { page } = await getJson(`/api/public/page?path=${encodeURIComponent(path)}`);
      if (page.content.redirect) return location.replace(page.content.redirect);
      document.title = page.meta_title || (page.kind === 'home' ? SITE.site.site_title || SITE.brand.name : `${page.title} - ${SITE.brand.name}`);
      content = page.kind === 'home' ? homePage(page) : page.kind === 'contact' ? contactPage(page) : page.kind === 'blog' ? await blogListPage(page) : textPage(page);
    }
    mount(view, content);
  } catch (e) { mount(view, e.status === 404 ? notFound() : h('div', { class: 'empty-s' }, 'This page could not be loaded. Please try again.')); }
  document.querySelectorAll('.s-nav .s-links a').forEach((a) => a.classList.toggle('on', new URL(a.href, location.origin).pathname === path && !a.hash));
  if (location.hash && !location.hash.startsWith('#/')) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView()); else window.scrollTo({ top: 0 });
}

async function boot() {
  try { SITE = await getJson('/api/public/site'); }
  catch { mount(root, h('div', { class: 'empty-s' }, 'The site is temporarily unavailable. Please try again in a minute.')); return; }
  const s = SITE.site, r = document.documentElement.style;
  document.documentElement.dataset.site = s.site_theme === 'dark' ? 'dark' : 'green';
  r.setProperty('--sp', s.site_primary || '#0b5d52'); r.setProperty('--sacc', s.site_accent || '#18b07d'); if (s.site_bg) r.setProperty('--sbg', s.site_bg);
  if (SITE.brand.favicon_url) { let l = document.querySelector('link[rel=icon]'); if (!l) { l = h('link', { rel: 'icon' }); document.head.append(l); } l.href = SITE.brand.favicon_url; }
  view = h('main', { id: 'main' });
  mount(root, nav(), view, footer(), fab());
  window.addEventListener('popstate', renderRoute);
  await renderRoute();
}
boot();
