import { sheetEvent } from '../lib/gsheets.js';
import { q, tx, setClause } from '../lib/db.js';
import { inProject, perm } from '../lib/auth.js';
import { now, required, badRequest, notFound, parseJson, normalizePhone, validPhone, toCsv, isHttpUrl, HttpError } from '../lib/util.js';
import { checkLimit, getWa, projectPlan, usage } from '../lib/core.js';
import { setupProgress } from './account.js';
import { queueOut, processQueue } from '../lib/engine.js';

const tagsOf = (c) => parseJson(c.tags, []);
const contactView = (c) => ({ ...c, tags: tagsOf(c), subscribed: !!c.subscribed, blocked: !!c.blocked, bot_paused: !!c.bot_paused });
const cleanTags = (t) => [...new Set((Array.isArray(t) ? t : String(t || '').split(',')).map((x) => String(x).trim()).filter(Boolean))].slice(0, 20);
const day = (d) => d.toISOString().slice(0, 10);

export default function (app) {
  /* top-bar status chips (API status, unread conversations, quality) */
  app.get('/api/status', inProject, (ctx) => {
    const wa = getWa(ctx.project.id);
    return { waba_id: wa?.business_account_id || '', api: wa?.status || 'not_configured', quality: wa?.quality_rating || null, display_phone: wa?.display_phone || null, unread: ctx.perms.includes('inbox.view') ? q.val('SELECT COUNT(*) FROM contacts WHERE project_id=? AND unread>0', ctx.project.id) : 0, test_mode: wa ? (wa.access_token || '').startsWith('MOCK') : false };
  });

  /* ================= dashboard ================= */
  app.get('/api/dashboard', inProject, perm('dashboard.view'), (ctx) => {
    const pid = ctx.project.id, u = usage(pid);
    const since = new Date(Date.now() - 29 * 86400e3); since.setUTCHours(0, 0, 0, 0);
    const msgs = q.all(`SELECT substr(created_at,1,10) AS d, direction, COUNT(*) AS n FROM messages WHERE project_id=? AND created_at>=? GROUP BY d, direction`, pid, since.toISOString());
    const activity = [];
    for (let i = 0; i < 30; i++) {
      const d = day(new Date(since.getTime() + i * 86400e3));
      activity.push({ date: d, incoming: msgs.find((m) => m.d === d && m.direction === 'in')?.n || 0, outgoing: msgs.find((m) => m.d === d && m.direction === 'out')?.n || 0 });
    }
    const count = (sql, ...p) => q.val(sql, pid, ...p);
    const by = (sql) => Object.fromEntries(q.all(sql, pid).map((r) => [r.k, r.n]));
    const wa = getWa(pid);
    return {
      cards: {
        contacts: u.contacts, groups: count('SELECT COUNT(*) FROM groups_ WHERE project_id=?'), campaigns: u.campaigns, templates: u.templates,
        bot_replies: count(`SELECT COUNT(*) FROM messages WHERE project_id=? AND source IN ('bot','flow','ai')`), team_members: u.team_members,
      },
      queue: { queued: count(`SELECT COUNT(*) FROM messages WHERE project_id=? AND status IN ('queued','sending')`), processed: count(`SELECT COUNT(*) FROM messages WHERE project_id=? AND direction='out' AND status NOT IN ('queued','sending')`) },
      direction: by(`SELECT direction AS k, COUNT(*) AS n FROM messages WHERE project_id=? GROUP BY direction`),
      message_status: by(`SELECT status AS k, COUNT(*) AS n FROM messages WHERE project_id=? AND direction='out' GROUP BY status`),
      campaign_status: by(`SELECT status AS k, COUNT(*) AS n FROM campaigns WHERE project_id=? GROUP BY status`),
      activity,
      recent_contacts: q.all('SELECT id,name,phone,source,tags,created_at,last_message_at FROM contacts WHERE project_id=? ORDER BY id DESC LIMIT 8', pid).map((c) => ({ ...c, tags: tagsOf(c) })),
      setup: setupProgress(pid),
      status: { api: wa?.status || 'not_configured', api_message: wa?.status_message, quality: wa?.quality_rating || null, display_phone: wa?.display_phone || null, unread: q.val('SELECT COUNT(*) FROM contacts WHERE project_id=? AND unread>0', pid), test_mode: wa ? (wa.access_token || '').startsWith('MOCK') : false },
      plan: (() => { const p = projectPlan(pid); return { name: p.plan?.name, trial: p.subscription?.status === 'trial' ? { ends_at: p.subscription.ends_at } : null, has_subscription: p.hasSubscription }; })(),
    };
  });

  /* ================= contacts ================= */
  app.get('/api/contacts', inProject, perm('contacts.view'), (ctx) => {
    const pid = ctx.project.id, { search, tag, group, subscribed } = ctx.query;
    const page = Math.max(1, +ctx.query.page || 1), limit = Math.min(200, Math.max(5, +ctx.query.limit || 25));
    const sortCol = { name: 'c.name', created: 'c.id', phone: 'c.phone' }[ctx.query.sort] || 'c.id';
    const dir = ctx.query.dir === 'asc' ? 'ASC' : 'DESC';
    const where = ['c.project_id=?'], p = [pid];
    if (search) { where.push('(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?)'); p.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (tag) { where.push(`c.tags LIKE ?`); p.push(`%${JSON.stringify(tag).slice(1, -1)}%`); }
    if (group) { where.push('EXISTS (SELECT 1 FROM contact_groups g WHERE g.contact_id=c.id AND g.group_id=?)'); p.push(group); }
    if (subscribed === '0' || subscribed === '1') { where.push('c.subscribed=?'); p.push(+subscribed); }
    const total = q.val(`SELECT COUNT(*) FROM contacts c WHERE ${where.join(' AND ')}`, ...p);
    const rows = q.all(`SELECT c.* FROM contacts c WHERE ${where.join(' AND ')} ORDER BY ${sortCol} ${dir} LIMIT ? OFFSET ?`, ...p, limit, (page - 1) * limit);
    const gm = rows.length ? q.all(`SELECT contact_id, group_id FROM contact_groups WHERE contact_id IN (${rows.map((r) => r.id).join(',')})`) : [];
    const allTags = new Set(); for (const r of q.all('SELECT tags FROM contacts WHERE project_id=?', pid)) tagsOf(r).forEach((t) => allTags.add(t));
    return {
      contacts: rows.map((c) => ({ ...contactView(c), group_ids: gm.filter((g) => g.contact_id === c.id).map((g) => g.group_id) })), total, page, limit,
      tags: [...allTags].sort(), groups: q.all('SELECT id,name FROM groups_ WHERE project_id=? ORDER BY name', pid),
    };
  });

  const contactFields = (b, cc) => {
    const phone = normalizePhone(b.phone, cc);
    if (!validPhone(phone)) throw badRequest('Enter a valid phone number including country code (e.g. 919876543210)');
    if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) throw badRequest('Email address looks invalid');
    if (b.photo_url && !String(b.photo_url).startsWith('/uploads/') && !isHttpUrl(b.photo_url)) throw badRequest('Photo must be an uploaded file or a valid URL');
    return { name: b.name?.trim() || null, phone, email: b.email?.trim() || null, city: b.city?.trim() || null, notes: b.notes?.trim() || null, photo_url: b.photo_url || null, tags: JSON.stringify(cleanTags(b.tags)) };
  };
  const setGroups = (cid, pid, ids) => {
    q.run('DELETE FROM contact_groups WHERE contact_id=?', cid);
    for (const g of ids || []) if (q.get('SELECT 1 FROM groups_ WHERE id=? AND project_id=?', g, pid)) q.run('INSERT OR IGNORE INTO contact_groups VALUES(?,?)', cid, g);
  };

  app.post('/api/contacts', inProject, perm('contacts.manage'), (ctx) => {
    const f = contactFields(ctx.body, ctx.project.default_country_code);
    if (q.get('SELECT 1 FROM contacts WHERE project_id=? AND phone=?', ctx.project.id, f.phone)) throw new HttpError(409, 'A contact with this phone number already exists');
    checkLimit(ctx.project.id, 'contacts');
    const r = q.run('INSERT INTO contacts(project_id,name,phone,email,city,notes,photo_url,tags,created_at) VALUES(?,?,?,?,?,?,?,?,?)', ctx.project.id, f.name, f.phone, f.email, f.city, f.notes, f.photo_url, f.tags, now());
    setGroups(Number(r.lastInsertRowid), ctx.project.id, ctx.body.group_ids);
    sheetEvent(ctx.project.id, 'contacts', { name: f.name, phone: f.phone, email: f.email, city: f.city, tags: JSON.parse(f.tags || '[]'), source: 'manual' });
    return { id: Number(r.lastInsertRowid) };
  });
  app.put('/api/contacts/:id', inProject, perm('contacts.manage'), (ctx) => {
    const c = q.get('SELECT * FROM contacts WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Contact not found');
    const f = contactFields({ ...c, ...ctx.body, tags: ctx.body.tags ?? tagsOf(c) }, ctx.project.default_country_code);
    if (f.phone !== c.phone && q.get('SELECT 1 FROM contacts WHERE project_id=? AND phone=?', ctx.project.id, f.phone)) throw new HttpError(409, 'Another contact already uses this phone number');
    q.run('UPDATE contacts SET name=?,phone=?,email=?,city=?,notes=?,photo_url=?,tags=?,subscribed=? WHERE id=?', f.name, f.phone, f.email, f.city, f.notes, f.photo_url, f.tags, ctx.body.subscribed === undefined ? c.subscribed : ctx.body.subscribed ? 1 : 0, c.id);
    if (ctx.body.group_ids) setGroups(c.id, ctx.project.id, ctx.body.group_ids);
    return { ok: true };
  });
  app.delete('/api/contacts/:id', inProject, perm('contacts.manage'), (ctx) => {
    q.run('DELETE FROM contacts WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    return { ok: true };
  });
  app.post('/api/contacts/bulk', inProject, perm('contacts.manage'), (ctx) => {
    const { action, ids, value } = ctx.body;
    if (!Array.isArray(ids) || !ids.length) throw badRequest('Select at least one contact');
    const rows = q.all(`SELECT * FROM contacts WHERE project_id=? AND id IN (${ids.map(() => '?').join(',')})`, ctx.project.id, ...ids);
    tx(() => {
      for (const c of rows) {
        if (action === 'delete') q.run('DELETE FROM contacts WHERE id=?', c.id);
        else if (action === 'tag') q.run('UPDATE contacts SET tags=? WHERE id=?', JSON.stringify(cleanTags([...tagsOf(c), ...cleanTags(value)])), c.id);
        else if (action === 'untag') q.run('UPDATE contacts SET tags=? WHERE id=?', JSON.stringify(tagsOf(c).filter((t) => !cleanTags(value).includes(t))), c.id);
        else if (action === 'group' && q.get('SELECT 1 FROM groups_ WHERE id=? AND project_id=?', value, ctx.project.id)) q.run('INSERT OR IGNORE INTO contact_groups VALUES(?,?)', c.id, value);
        else if (action === 'subscribe' || action === 'unsubscribe') q.run('UPDATE contacts SET subscribed=? WHERE id=?', action === 'subscribe' ? 1 : 0, c.id);
        else throw badRequest('Unknown action');
      }
    });
    return { ok: true, affected: rows.length };
  });

  app.post('/api/contacts/import', inProject, perm('contacts.manage'), (ctx) => {
    const { rows, group_id, update_existing } = ctx.body;
    if (!Array.isArray(rows) || !rows.length) throw badRequest('The file has no rows to import');
    if (rows.length > 20000) throw badRequest('Import at most 20,000 rows at a time');
    const pid = ctx.project.id, cc = ctx.project.default_country_code;
    const { plan } = projectPlan(pid);
    const lim = plan?.limits?.contacts ?? -1;
    let room = lim < 0 ? Infinity : lim - usage(pid).contacts;
    const res = { added: 0, updated: 0, skipped: 0, errors: [] };
    if (group_id && !q.get('SELECT 1 FROM groups_ WHERE id=? AND project_id=?', group_id, pid)) throw badRequest('Group not found');
    tx(() => {
      rows.forEach((raw, i) => {
        const line = i + 2; // header is line 1
        try {
          const phone = normalizePhone(raw.phone ?? raw.mobile ?? raw.number ?? raw.whatsapp, cc);
          if (!validPhone(phone)) throw new Error('invalid phone');
          const name = (raw.name ?? raw.full_name ?? '').toString().trim() || null, email = raw.email?.toString().trim() || null, city = raw.city?.toString().trim() || null;
          const tags = JSON.stringify(cleanTags(raw.tags));
          let c = q.get('SELECT * FROM contacts WHERE project_id=? AND phone=?', pid, phone);
          if (c) {
            if (update_existing) q.run('UPDATE contacts SET name=COALESCE(?,name), email=COALESCE(?,email), city=COALESCE(?,city), tags=? WHERE id=?', name, email, city, JSON.stringify(cleanTags([...tagsOf(c), ...cleanTags(raw.tags)])), c.id);
            res[update_existing ? 'updated' : 'skipped']++;
          } else {
            if (room <= 0) { res.skipped++; if (res.errors.length < 20) res.errors.push(`Row ${line}: plan contact limit reached`); return; }
            const r = q.run(`INSERT INTO contacts(project_id,name,phone,email,city,tags,source,created_at) VALUES(?,?,?,?,?,?,'import',?)`, pid, name, phone, email, city, tags, now());
            c = { id: Number(r.lastInsertRowid) }; room--; res.added++;
          }
          if (group_id) q.run('INSERT OR IGNORE INTO contact_groups VALUES(?,?)', c.id, group_id);
        } catch (e) { res.skipped++; if (res.errors.length < 20) res.errors.push(`Row ${line}: ${e.message}`); }
      });
    });
    return res;
  });

  app.get('/api/contacts/export', inProject, perm('contacts.view'), (ctx) => {
    const rows = q.all('SELECT name,phone,email,city,tags,notes,subscribed,created_at FROM contacts WHERE project_id=? ORDER BY id', ctx.project.id).map((r) => ({ ...r, tags: tagsOf(r).join('|'), subscribed: r.subscribed ? 'yes' : 'no' }));
    return { rows, csv: toCsv(rows, ['name', 'phone', 'email', 'city', 'tags', 'notes', 'subscribed', 'created_at']) };
  });

  /* ================= tags (derived from contacts) ================= */
  app.get('/api/tags', inProject, perm('contacts.view'), (ctx) => {
    const map = new Map();
    for (const r of q.all('SELECT tags FROM contacts WHERE project_id=?', ctx.project.id)) for (const t of tagsOf(r)) map.set(t, (map.get(t) || 0) + 1);
    for (const r of q.all('SELECT name FROM project_tags WHERE project_id=?', ctx.project.id)) if (!map.has(r.name)) map.set(r.name, 0); // tags created here before any contact uses them
    return { tags: [...map].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) };
  });
  app.post('/api/tags', inProject, perm('contacts.manage'), (ctx) => {
    const name = String(ctx.body.name || '').trim().replace(/\s+/g, ' ');
    if (!name) throw badRequest('Enter a tag name');
    if (name.length > 40) throw badRequest('Tag names can be up to 40 characters');
    if (/[|,]/.test(name)) throw badRequest('Tag names cannot contain commas or the | character');
    const exists = q.all('SELECT tags FROM contacts WHERE project_id=?', ctx.project.id).some((r) => tagsOf(r).some((t) => t.toLowerCase() === name.toLowerCase()))
      || q.get('SELECT 1 FROM project_tags WHERE project_id=? AND lower(name)=lower(?)', ctx.project.id, name);
    if (exists) throw new HttpError(409, `The tag “${name}” already exists`);
    if (q.val('SELECT COUNT(*) FROM project_tags WHERE project_id=?', ctx.project.id) >= 200) throw badRequest('You can create up to 200 tags');
    q.run('INSERT INTO project_tags(project_id,name,created_at) VALUES(?,?,?)', ctx.project.id, name, now());
    return { tag: { name, count: 0 } };
  });
  app.post('/api/tags/rename', inProject, perm('contacts.manage'), (ctx) => {
    required(ctx.body, ['from', 'to']);
    const to = String(ctx.body.to).trim(); if (!to) throw badRequest('Enter a new tag name');
    let n = 0;
    q.run('UPDATE OR IGNORE project_tags SET name=? WHERE project_id=? AND name=?', to, ctx.project.id, ctx.body.from); q.run('DELETE FROM project_tags WHERE project_id=? AND name=?', ctx.project.id, ctx.body.from);
    tx(() => { for (const c of q.all('SELECT id, tags FROM contacts WHERE project_id=?', ctx.project.id)) { const t = tagsOf(c); if (t.includes(ctx.body.from)) { q.run('UPDATE contacts SET tags=? WHERE id=?', JSON.stringify([...new Set(t.map((x) => (x === ctx.body.from ? to : x)))]), c.id); n++; } } });
    return { updated: n };
  });
  app.post('/api/tags/delete', inProject, perm('contacts.manage'), (ctx) => {
    required(ctx.body, ['name']); let n = 0;
    q.run('DELETE FROM project_tags WHERE project_id=? AND name=?', ctx.project.id, ctx.body.name);
    tx(() => { for (const c of q.all('SELECT id, tags FROM contacts WHERE project_id=?', ctx.project.id)) { const t = tagsOf(c); if (t.includes(ctx.body.name)) { q.run('UPDATE contacts SET tags=? WHERE id=?', JSON.stringify(t.filter((x) => x !== ctx.body.name)), c.id); n++; } } });
    return { updated: n };
  });

  /* ================= groups ================= */
  app.get('/api/groups', inProject, (ctx) => ({
    groups: q.all(`SELECT g.*, (SELECT COUNT(*) FROM contact_groups cg WHERE cg.group_id=g.id) AS members FROM groups_ g WHERE g.project_id=? ORDER BY g.name`, ctx.project.id),
  }));
  app.post('/api/groups', inProject, perm('contacts.manage'), (ctx) => {
    required(ctx.body, ['name']);
    if (q.get('SELECT 1 FROM groups_ WHERE project_id=? AND name=?', ctx.project.id, ctx.body.name.trim())) throw new HttpError(409, 'A group with this name already exists');
    return { id: Number(q.run('INSERT INTO groups_(project_id,name,description,created_at) VALUES(?,?,?,?)', ctx.project.id, ctx.body.name.trim(), ctx.body.description || null, now()).lastInsertRowid) };
  });
  app.put('/api/groups/:id', inProject, perm('contacts.manage'), (ctx) => {
    required(ctx.body, ['name']);
    q.run('UPDATE groups_ SET name=?, description=? WHERE id=? AND project_id=?', ctx.body.name.trim(), ctx.body.description || null, ctx.params.id, ctx.project.id);
    return { ok: true };
  });
  app.delete('/api/groups/:id', inProject, perm('contacts.manage'), (ctx) => { q.run('DELETE FROM groups_ WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id); return { ok: true }; });
  app.post('/api/groups/:id/members', inProject, perm('contacts.manage'), (ctx) => {
    if (!q.get('SELECT 1 FROM groups_ WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id)) throw notFound('Group not found');
    for (const cid of ctx.body.contact_ids || []) {
      if (!q.get('SELECT 1 FROM contacts WHERE id=? AND project_id=?', cid, ctx.project.id)) continue;
      if (ctx.body.mode === 'remove') q.run('DELETE FROM contact_groups WHERE group_id=? AND contact_id=?', ctx.params.id, cid);
      else q.run('INSERT OR IGNORE INTO contact_groups VALUES(?,?)', cid, ctx.params.id);
    }
    return { ok: true };
  });

  /* ================= message logs ================= */
  const logQuery = (ctx) => {
    const where = ['m.project_id=?'], p = [ctx.project.id], f = ctx.query;
    if (f.status) { where.push('m.status=?'); p.push(f.status); }
    if (f.direction) { where.push('m.direction=?'); p.push(f.direction); }
    if (f.source) { where.push('m.source=?'); p.push(f.source); }
    if (f.campaign_id) { where.push('m.campaign_id=?'); p.push(f.campaign_id); }
    if (f.from) { where.push('m.created_at>=?'); p.push(new Date(f.from).toISOString()); }
    if (f.to) { where.push('m.created_at<=?'); p.push(new Date(new Date(f.to).getTime() + 86400e3 - 1).toISOString()); }
    if (f.search) { where.push('(m.phone LIKE ? OR m.body LIKE ? OR c.name LIKE ?)'); p.push(`%${f.search}%`, `%${f.search}%`, `%${f.search}%`); }
    return { where: where.join(' AND '), p };
  };
  app.get('/api/logs', inProject, perm('logs.view'), (ctx) => {
    const { where, p } = logQuery(ctx);
    const page = Math.max(1, +ctx.query.page || 1), limit = Math.min(200, Math.max(10, +ctx.query.limit || 50));
    const base = `FROM messages m LEFT JOIN contacts c ON c.id=m.contact_id LEFT JOIN campaigns cp ON cp.id=m.campaign_id WHERE ${where}`;
    const summary = Object.fromEntries(q.all(`SELECT m.status AS k, COUNT(*) AS n ${base} GROUP BY m.status`, ...p).map((r) => [r.k, r.n]));
    return {
      total: q.val(`SELECT COUNT(*) ${base}`, ...p), page, limit, summary,
      logs: q.all(`SELECT m.id,m.phone,m.direction,m.type,m.body,m.template_name,m.status,m.source,m.error,m.created_at,m.updated_at,m.campaign_id,c.name AS contact_name,cp.name AS campaign_name ${base} ORDER BY m.id DESC LIMIT ? OFFSET ?`, ...p, limit, (page - 1) * limit),
    };
  });
  app.get('/api/logs/export', inProject, perm('logs.view'), (ctx) => {
    const { where, p } = logQuery(ctx);
    const rows = q.all(`SELECT m.id,m.created_at,m.direction,m.phone,c.name AS contact,m.type,m.source,m.status,m.template_name,m.body,m.error FROM messages m LEFT JOIN contacts c ON c.id=m.contact_id WHERE ${where} ORDER BY m.id DESC LIMIT 50000`, ...p);
    return { csv: toCsv(rows, ['id', 'created_at', 'direction', 'phone', 'contact', 'type', 'source', 'status', 'template_name', 'body', 'error']) };
  });
  app.post('/api/logs/:id/retry', inProject, perm('campaigns.manage'), async (ctx) => {
    const m = q.get(`SELECT * FROM messages WHERE id=? AND project_id=? AND direction='out' AND status='failed'`, ctx.params.id, ctx.project.id);
    if (!m) throw notFound('Only failed outgoing messages can be retried');
    q.run(`UPDATE messages SET status='queued', error=NULL, updated_at=? WHERE id=?`, now(), m.id);
    await processQueue();
    return { status: q.get('SELECT status,error FROM messages WHERE id=?', m.id) };
  });

  /* ================= QR codes ================= */
  app.get('/api/qr', inProject, (ctx) => {
    const wa = getWa(ctx.project.id);
    return { codes: q.all('SELECT * FROM qr_codes WHERE project_id=? ORDER BY id DESC', ctx.project.id), default_phone: (wa?.display_phone || '').replace(/\D/g, '') };
  });
  app.post('/api/qr', inProject, perm('settings.manage'), (ctx) => {
    required(ctx.body, ['label', 'phone']);
    const phone = normalizePhone(ctx.body.phone, ctx.project.default_country_code);
    if (!validPhone(phone)) throw badRequest('Enter a valid WhatsApp number with country code');
    return { id: Number(q.run('INSERT INTO qr_codes(project_id,label,phone,message,created_at) VALUES(?,?,?,?,?)', ctx.project.id, ctx.body.label.trim(), phone, String(ctx.body.message || '').slice(0, 500), now()).lastInsertRowid) };
  });
  app.delete('/api/qr/:id', inProject, perm('settings.manage'), (ctx) => { q.run('DELETE FROM qr_codes WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id); return { ok: true }; });

  void setClause; void queueOut;
}
