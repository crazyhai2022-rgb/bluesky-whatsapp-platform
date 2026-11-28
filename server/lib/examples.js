// Platform-managed "Example Templates" gallery (the admin edits it; every project sees it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q } from './db.js';
import { now, parseJson } from './util.js';
import { getSettings } from './core.js';

export const INDUSTRIES = [['ecommerce', 'Ecommerce'], ['education', 'Education'], ['banking', 'Banking'], ['webinar', 'Webinar'], ['health', 'Health Care'], ['auto', 'Auto Mobile'], ['realestate', 'Real Estate'], ['services', 'Services'], ['nonprofit', 'Non Profit'], ['general', 'General']];
export const GROUPS = [['trending', 'Trending'], ['general', 'General'], ['top', 'Top Rated']];
const here = path.dirname(fileURLToPath(import.meta.url));

/** Fills the gallery on first run only; after that the admin owns it (edits are never overwritten). */
export function seedExamples() {
  if (q.val('SELECT COUNT(*) FROM example_templates') > 0) return;
  const rows = JSON.parse(fs.readFileSync(path.join(here, '../example-templates.json'), 'utf8'));
  const t = now();
  for (const r of rows) {
    q.run(`INSERT INTO example_templates(slug,title,industries,groups,category,language,header_type,image_url,body,footer,buttons,sample_values,sort_order,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
      r.slug, r.title, r.industries, r.groups, r.category, r.language || 'en_US', r.header_type, r.image_url, r.body, r.footer || '', JSON.stringify(r.buttons), JSON.stringify(r.sample_values), r.sort_order, t, t);
  }
}

/** Brings databases seeded by an earlier release up to date (each step runs once; admin edits are left alone). */
export function upgradeExamples() {
  const rows = JSON.parse(fs.readFileSync(path.join(here, '../example-templates.json'), 'utf8'));
  const done = (k) => q.get('SELECT 1 FROM settings WHERE key=?', k), mark = (k) => q.run(`INSERT OR REPLACE INTO settings(key,value) VALUES(?, '"1"')`, k);
  if (!done('migrated_photos1')) {   // illustrated banners -> real photos, only where the admin has not chosen another image
    for (const r of rows) if (r.legacy_image && r.legacy_image !== r.image_url) q.run('UPDATE example_templates SET image_url=? WHERE slug=? AND image_url=?', r.image_url, r.slug, r.legacy_image);
    mark('migrated_photos1');
  }
  if (!done('migrated_examples2')) { // two templates added so every filter has as many entries as the reference gallery
    const t = now();
    for (const r of rows.filter((x) => ['webinar-reminder-2', 'real-estate-promotion'].includes(x.slug))) {
      if (q.get('SELECT 1 FROM example_templates WHERE slug=?', r.slug)) continue;
      q.run(`INSERT INTO example_templates(slug,title,industries,groups,category,language,header_type,image_url,body,footer,buttons,sample_values,sort_order,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
        r.slug, r.title, r.industries, r.groups, r.category, r.language || 'en_US', r.header_type, r.image_url, r.body, r.footer || '', JSON.stringify(r.buttons), JSON.stringify(r.sample_values), r.sort_order, t, t);
    }
    mark('migrated_examples2');
  }
}

const splitList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
export const rowView = (r) => ({ id: r.id, slug: r.slug, title: r.title, industries: splitList(r.industries), groups: splitList(r.groups), category: r.category, language: r.language, header_type: r.header_type, image_url: r.image_url || '', body: r.body, footer: r.footer || '', buttons: parseJson(r.buttons, []), sample_values: parseJson(r.sample_values, []), sort_order: r.sort_order, active: !!r.active });

/** What a project sees: {website} and {phone} in buttons become this platform's real website and number. */
export function userView(r) {
  const s = getSettings(), website = String(s.website_url || '').replace(/\/+$/, '') || 'https://codeofx.com';
  const digits = String(s.contact_phone || s.support_phone || '').replace(/\D/g, '');
  const phone = digits ? `+${digits.length === 10 ? '91' + digits : digits}` : '';
  const v = rowView(r);
  v.buttons = v.buttons.map((b) => ({ ...b, ...(b.url ? { url: b.url.replace('{website}', website) } : {}), ...(b.phone_number ? { phone_number: b.phone_number.replace('{phone}', phone) } : {}) })).filter((b) => b.type !== 'PHONE_NUMBER' || b.phone_number);
  return { ...v, name: v.slug.replace(/-/g, '_'), header_media_url: v.image_url };
}
