/**
 * Public website (served at "/") and its admin CMS.
 * Pages are structured data (sections / text) rendered by the browser with textContent only, so stored content can never inject HTML.
 */
import { assetVersions } from '../lib/assets.js';
import { q } from '../lib/db.js';
import { adminOnly, throttle } from '../lib/auth.js';
import { now, required, badRequest, notFound, parseJson, HttpError, isHttpUrl } from '../lib/util.js';
import { getSettings, parsePlan, publicUrl } from '../lib/core.js';

const RESERVED = ['/app', '/api', '/uploads', '/webhooks', '/auth', '/css', '/js', '/vendor', '/brand', '/sitemap.xml', '/robots.txt'];
const SAFE_PATH = /^\/[a-z0-9][a-z0-9\-_/]*$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
const GROUPS = ['', 'quick', 'resources', 'legal'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Allow only relative, anchor, http(s), mailto and tel links. */
export const safeLink = (u) => {
  const v = String(u ?? '').trim();
  if (!v) return '';
  if (/^(\/|#)/.test(v) && !v.startsWith('//')) return v;
  if (/^(mailto:|tel:)/i.test(v) || v === '@whatsapp') return v;
  if (isHttpUrl(v)) return v;
  throw badRequest(`Link "${v.slice(0, 40)}" is not allowed. Use /path, #section, https://…, mailto:, tel: or @whatsapp`);
};
function checkLinks(node, depth = 0) {
  if (depth > 6 || node == null) return;
  if (Array.isArray(node)) return node.forEach((n) => checkLinks(n, depth + 1));
  if (typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (/(^|_)(link|url|href)$/.test(k) && typeof v === 'string') node[k] = safeLink(v);
    else checkLinks(v, depth + 1);
  }
}

const pageRow = (p, withContent = true) => ({
  slug: p.slug, title: p.title, kind: p.kind, path: p.path, nav_label: p.nav_label, in_nav: !!p.in_nav, nav_order: p.nav_order,
  footer_group: p.footer_group, footer_order: p.footer_order, published: !!p.published, system: !!p.system,
  meta_title: p.meta_title, meta_description: p.meta_description, updated_at: p.updated_at,
  ...(withContent ? { content: parseJson(p.content, {}) } : {}),
});

export function siteSummary() {
  const s = getSettings();
  const pages = q.all('SELECT * FROM site_pages WHERE published=1').map((p) => ({ ...pageRow(p, false), link: parseJson(p.content, {}).redirect || p.path }));
  const nav = pages.filter((p) => p.in_nav).sort((a, b) => a.nav_order - b.nav_order).map((p) => ({ label: p.nav_label || p.title, path: p.link }));
  const footer = {};
  for (const g of ['quick', 'resources', 'legal']) footer[g] = pages.filter((p) => p.footer_group === g).sort((a, b) => a.footer_order - b.footer_order).map((p) => ({ label: p.nav_label || p.title, path: p.link }));
  const pick = ['site_enabled', 'site_theme', 'site_primary', 'site_accent', 'site_bg', 'site_login_label', 'site_cta_label', 'contact_email', 'contact_phone', 'contact_address', 'contact_whatsapp', 'footer_about', 'footer_copyright', 'footer_powered', 'social_facebook', 'social_x', 'social_instagram', 'social_linkedin', 'social_youtube', 'floating_whatsapp', 'floating_message', 'popular_plan', 'site_title', 'site_description'];
  return {
    brand: { name: s.brand_name, tagline: s.tagline, logo_url: s.logo_url, mark_url: s.mark_url, favicon_url: s.favicon_url, accent_color: s.accent_color, white_label: s.white_label, hide_name: !!s.logo_hide_name },
    site: Object.fromEntries(pick.map((k) => [k, s[k]])),
    nav, footer, currency: s.currency,
    plans: q.all('SELECT * FROM plans WHERE visible=1 ORDER BY sort_order,id').map(parsePlan).map((p) => ({ id: p.id, slug: p.slug, name: p.name, tagline: p.tagline, price_monthly: p.price_monthly, price_quarterly: p.price_quarterly, price_yearly: p.price_yearly, limits: p.limits, features: p.features })),
  };
}

/** Meta tags injected into index.html for crawlers and link previews. */
export function htmlTransform(pathname, html) {
  const { v, importMap } = assetVersions();
  html = html.replace(/__V__/g, v).replace('<!--IMPORTMAP-->', `<script type="importmap">${importMap}</script>`);
  const s = getSettings();
  let title = s.brand_name, desc = s.site_description;
  if (pathname === '/app' || pathname.startsWith('/app/')) { title = s.brand_name; desc = s.tagline; }
  else {
    const clean = pathname.replace(/\/+$/, '') || '/';
    const m = clean.match(/^\/blog\/([a-z0-9-]+)$/);
    if (m) { const b = q.get('SELECT title, excerpt FROM blog_posts WHERE slug=? AND published=1', m[1]); if (b) { title = `${b.title} | ${s.brand_name}`; desc = b.excerpt || desc; } }
    else {
      const p = q.get('SELECT * FROM site_pages WHERE path=? AND published=1', clean);
      if (p) { title = p.meta_title || (p.kind === 'home' ? s.site_title : `${p.title} - ${s.brand_name}`); desc = p.meta_description || desc; }
    }
  }
  const og = (s.logo_url || '').startsWith('/') ? `${publicUrl()}${s.logo_url}` : s.logo_url || '';
  return html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website">${og ? `<meta property="og:image" content="${esc(og)}">` : ''}`);
}

export default function (app) {
  /* ---------------- public ---------------- */
  app.get('/api/public/site', () => siteSummary());

  app.get('/api/public/page', (ctx) => {
    const path = String(ctx.query.path || '/').replace(/\/+$/, '') || '/';
    const p = q.get('SELECT * FROM site_pages WHERE path=? AND published=1', path);
    if (!p) throw notFound('Page not found');
    return { page: pageRow(p) };
  });

  app.get('/api/public/blog', () => ({
    posts: q.all('SELECT slug,title,category,excerpt,author,cover_url,published_at FROM blog_posts WHERE published=1 ORDER BY published_at DESC, id DESC'),
  }));
  app.get('/api/public/blog/:slug', (ctx) => {
    const b = q.get('SELECT * FROM blog_posts WHERE slug=? AND published=1', ctx.params.slug);
    if (!b) throw notFound('Article not found');
    return { post: b, more: q.all('SELECT slug,title,category FROM blog_posts WHERE published=1 AND slug!=? ORDER BY published_at DESC LIMIT 3', b.slug) };
  });

  app.post('/api/public/contact', (ctx) => {
    const b = ctx.body;
    if (b.company_hp) return { ok: true }; // honeypot: bots fill hidden fields, humans do not
    throttle('contact:' + ctx.ip, 5, 3600e3);
    required(b, ['name', 'email', 'message']);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.email)) throw badRequest('Enter a valid email address');
    if (String(b.message).length > 4000) throw badRequest('Message is too long (max 4000 characters)');
    q.run('INSERT INTO contact_messages(name,email,subject,message,ip,created_at) VALUES(?,?,?,?,?,?)', String(b.name).slice(0, 120), String(b.email).slice(0, 200), String(b.subject || '').slice(0, 200), String(b.message), ctx.ip, now());
    return { ok: true };
  });

  app.get('/sitemap.xml', (ctx) => {
    const base = publicUrl();
    const urls = [...q.all(`SELECT path, updated_at FROM site_pages WHERE published=1 AND content NOT LIKE '%"redirect"%'`).map((p) => [p.path, p.updated_at]), ...q.all('SELECT slug, published_at FROM blog_posts WHERE published=1').map((b) => [`/blog/${b.slug}`, b.published_at])];
    ctx.rawResponse = { type: 'application/xml; charset=utf-8', body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, d]) => `  <url><loc>${esc(base + (u === '/' ? '/' : u))}</loc>${d ? `<lastmod>${esc(String(d).slice(0, 10))}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n` };
  });
  app.get('/robots.txt', (ctx) => {
    ctx.rawResponse = { type: 'text/plain; charset=utf-8', body: `User-agent: *\nAllow: /\nDisallow: /app\nDisallow: /api/\nSitemap: ${publicUrl()}/sitemap.xml\n` };
  });

  /* ---------------- admin: pages ---------------- */
  app.get('/api/admin/site/pages', adminOnly, () => ({ pages: q.all('SELECT * FROM site_pages ORDER BY system DESC, nav_order, footer_order, title').map((p) => pageRow(p, false)) }));
  app.get('/api/admin/site/pages/:slug', adminOnly, (ctx) => {
    const p = q.get('SELECT * FROM site_pages WHERE slug=?', ctx.params.slug);
    if (!p) throw notFound('Page not found');
    return { page: pageRow(p) };
  });

  const pageFields = (b, existing) => {
    required(b, ['title']);
    const out = {
      title: String(b.title).trim().slice(0, 120), nav_label: String(b.nav_label || '').trim().slice(0, 40) || null,
      in_nav: b.in_nav ? 1 : 0, nav_order: parseInt(b.nav_order, 10) || 0,
      footer_group: GROUPS.includes(b.footer_group || '') ? b.footer_group || '' : (() => { throw badRequest('Invalid footer group'); })(),
      footer_order: parseInt(b.footer_order, 10) || 0, published: b.published === false ? 0 : 1,
      meta_title: String(b.meta_title || '').slice(0, 160) || null, meta_description: String(b.meta_description || '').slice(0, 320) || null,
    };
    let content = b.content ?? parseJson(existing?.content, {});
    if (typeof content !== 'object' || Array.isArray(content)) throw badRequest('Invalid page content');
    content = JSON.parse(JSON.stringify(content));
    checkLinks(content);
    const text = JSON.stringify(content);
    if (text.length > 250000) throw badRequest('Page content is too large');
    out.content = text;
    return out;
  };
  const checkPath = (path, slug) => {
    const v = String(path || '').trim().toLowerCase().replace(/\/+$/, '');
    if (!SAFE_PATH.test(v)) throw badRequest('Path must look like /my-page (lowercase letters, numbers, - and _)');
    if (RESERVED.some((r) => v === r || v.startsWith(r + '/'))) throw badRequest(`"${v}" is reserved by the system`);
    if (v === '/blog' || v.startsWith('/blog/')) throw badRequest('Paths starting with /blog are used by the blog');
    const clash = q.get('SELECT slug FROM site_pages WHERE path=? AND slug!=?', v, slug || '');
    if (clash) throw new HttpError(409, 'Another page already uses this path');
    return v;
  };

  app.put('/api/admin/site/pages/:slug', adminOnly, (ctx) => {
    const p = q.get('SELECT * FROM site_pages WHERE slug=?', ctx.params.slug);
    if (!p) throw notFound('Page not found');
    const f = pageFields(ctx.body, p);
    const path = p.system ? p.path : checkPath(ctx.body.path ?? p.path, p.slug);
    q.run('UPDATE site_pages SET title=?,nav_label=?,in_nav=?,nav_order=?,footer_group=?,footer_order=?,published=?,meta_title=?,meta_description=?,content=?,path=?,updated_at=? WHERE slug=?',
      f.title, f.nav_label, f.in_nav, f.nav_order, f.footer_group, f.footer_order, p.system && p.kind === 'home' ? 1 : f.published, f.meta_title, f.meta_description, f.content, path, now(), p.slug);
    return { ok: true };
  });
  app.post('/api/admin/site/pages', adminOnly, (ctx) => {
    const f = pageFields({ ...ctx.body, content: ctx.body.content || { eyebrow: '', subtitle: '', updated: '', text: '' } }, null);
    const slug = String(ctx.body.slug || ctx.body.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    if (!SLUG.test(slug)) throw badRequest('Could not make a page id from that title');
    if (q.get('SELECT 1 FROM site_pages WHERE slug=?', slug)) throw new HttpError(409, 'A page with this id already exists');
    const path = checkPath(ctx.body.path || `/${slug}`, slug);
    q.run('INSERT INTO site_pages(slug,title,kind,path,nav_label,in_nav,nav_order,footer_group,footer_order,published,system,meta_title,meta_description,content,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)',
      slug, f.title, 'text', path, f.nav_label, f.in_nav, f.nav_order, f.footer_group, f.footer_order, f.published, f.meta_title, f.meta_description, f.content, now());
    return { slug };
  });
  app.delete('/api/admin/site/pages/:slug', adminOnly, (ctx) => {
    const p = q.get('SELECT * FROM site_pages WHERE slug=?', ctx.params.slug);
    if (!p) throw notFound('Page not found');
    if (p.system) throw badRequest('Built-in pages (Home, Contact, Blog) can be edited or hidden but not deleted');
    q.run('DELETE FROM site_pages WHERE slug=?', p.slug);
    return { ok: true };
  });

  /* ---------------- admin: blog ---------------- */
  app.get('/api/admin/site/blog', adminOnly, () => ({ posts: q.all('SELECT id,slug,title,category,author,published,published_at FROM blog_posts ORDER BY published_at DESC, id DESC').map((p) => ({ ...p, published: !!p.published })) }));
  app.get('/api/admin/site/blog/:id', adminOnly, (ctx) => {
    const p = q.get('SELECT * FROM blog_posts WHERE id=?', ctx.params.id);
    if (!p) throw notFound('Article not found');
    return { post: { ...p, published: !!p.published } };
  });
  const postFields = (b, id) => {
    required(b, ['title', 'content']);
    const slug = String(b.slug || b.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
    if (!SLUG.test(slug)) throw badRequest('Could not make a URL from that title');
    if (q.get('SELECT 1 FROM blog_posts WHERE slug=? AND id!=?', slug, id || 0)) throw new HttpError(409, 'Another article already uses this URL');
    const cover = String(b.cover_url || '').trim();
    if (cover && !cover.startsWith('/uploads/') && !isHttpUrl(cover)) throw badRequest('Cover image must be an uploaded file or a valid URL');
    const when = b.published_at ? new Date(b.published_at) : new Date();
    if (Number.isNaN(+when)) throw badRequest('Invalid publish date');
    return { slug, title: String(b.title).trim().slice(0, 200), category: String(b.category || '').slice(0, 40) || null, excerpt: String(b.excerpt || '').slice(0, 400) || null, content: String(b.content).slice(0, 100000), author: String(b.author || '').slice(0, 80) || null, cover_url: cover || null, published: b.published === false ? 0 : 1, published_at: when.toISOString() };
  };
  app.post('/api/admin/site/blog', adminOnly, (ctx) => {
    const f = postFields(ctx.body);
    const r = q.run('INSERT INTO blog_posts(slug,title,category,excerpt,content,author,cover_url,published,published_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', f.slug, f.title, f.category, f.excerpt, f.content, f.author, f.cover_url, f.published, f.published_at, now());
    return { id: Number(r.lastInsertRowid) };
  });
  app.put('/api/admin/site/blog/:id', adminOnly, (ctx) => {
    if (!q.get('SELECT 1 FROM blog_posts WHERE id=?', ctx.params.id)) throw notFound('Article not found');
    const f = postFields(ctx.body, Number(ctx.params.id));
    q.run('UPDATE blog_posts SET slug=?,title=?,category=?,excerpt=?,content=?,author=?,cover_url=?,published=?,published_at=? WHERE id=?', f.slug, f.title, f.category, f.excerpt, f.content, f.author, f.cover_url, f.published, f.published_at, ctx.params.id);
    return { ok: true };
  });
  app.delete('/api/admin/site/blog/:id', adminOnly, (ctx) => { q.run('DELETE FROM blog_posts WHERE id=?', ctx.params.id); return { ok: true }; });

  /* ---------------- admin: contact-form messages ---------------- */
  app.get('/api/admin/site/messages', adminOnly, () => ({
    messages: q.all('SELECT id,name,email,subject,message,status,created_at FROM contact_messages ORDER BY id DESC LIMIT 300'),
    unread: q.val(`SELECT COUNT(*) FROM contact_messages WHERE status='new'`),
  }));
  app.post('/api/admin/site/messages/:id/read', adminOnly, (ctx) => { q.run(`UPDATE contact_messages SET status='read' WHERE id=?`, ctx.params.id); return { ok: true }; });
  app.delete('/api/admin/site/messages/:id', adminOnly, (ctx) => { q.run('DELETE FROM contact_messages WHERE id=?', ctx.params.id); return { ok: true }; });
}
