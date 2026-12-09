import { q } from '../lib/db.js';
import { inProject, perm } from '../lib/auth.js';
import { now, required, badRequest, notFound, parseJson, normalizePhone, validPhone, isHttpUrl, HttpError } from '../lib/util.js';
import { checkLimit, getWa } from '../lib/core.js';
import * as wa from '../lib/wa.js';
import * as pacing from '../lib/pacing.js';
import { userView, INDUSTRIES, GROUPS } from '../lib/examples.js';
import { flowRowView } from '../lib/example-flows.js';
import { cleanGraph, stepsToGraph, execute } from '../lib/flowgraph.js';
import { flowEnv, fetchIncoming } from '../lib/engine.js';
import { queueOut, processQueue, windowOpen, startCampaign, audienceContacts, runFlow, matchRule, handleInbound, upsertContact, personalize } from '../lib/engine.js';

const tplView = (t) => ({ ...t, buttons: parseJson(t.buttons, []), sample_values: parseJson(t.sample_values, []), variables: wa.countVars(t.body) });

function validateTemplate(b) {
  required(b, ['name', 'body']);
  const name = String(b.name).trim();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw badRequest('Template name may only use lowercase letters, numbers and underscores');
  if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(b.category || 'MARKETING')) throw badRequest('Invalid category');
  if (b.body.length > 1024) throw badRequest('Body can be at most 1024 characters');
  if (b.footer && b.footer.length > 60) throw badRequest('Footer can be at most 60 characters');
  const header = b.header_type || 'NONE';
  if (!['NONE', 'TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'].includes(header)) throw badRequest('Invalid header type');
  if (header === 'TEXT' && (!b.header_text || b.header_text.length > 60)) throw badRequest('Header text is required (max 60 characters)');
  if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(header) && !b.header_media_url) throw badRequest(`Add a ${header.toLowerCase()} for the header (upload a file or paste a public URL)`);
  if (b.header_media_url && !String(b.header_media_url).startsWith('/uploads/') && !isHttpUrl(b.header_media_url)) throw badRequest('Header media must be an uploaded file or a public URL');
  const n = wa.countVars(b.body);
  const nums = [...b.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => +m[1]);
  for (let i = 1; i <= n; i++) if (!nums.includes(i)) throw badRequest(`Variables must be numbered in order ({{1}}, {{2}}, …). {{${i}}} is missing.`);
  if (/^\s*\{\{|\{\{\d+\}\}\s*$/.test(b.body)) throw badRequest('Meta rejects templates that start or end with a variable. Add some text before/after it.');
  const buttons = (b.buttons || []).filter((x) => x.text);
  if (buttons.length > 10) throw badRequest('At most 10 buttons');
  for (const bt of buttons) {
    if (bt.text.length > 25) throw badRequest('Button text can be at most 25 characters');
    if (bt.type === 'URL' && !isHttpUrl(bt.url)) throw badRequest(`Button "${bt.text}" needs a valid URL`);
    if (bt.type === 'PHONE_NUMBER' && !/^\+?\d{8,15}$/.test(String(bt.phone_number || '').replace(/[\s-]/g, ''))) throw badRequest(`Button "${bt.text}" needs a phone number with country code`);
  }
  return { name, category: b.category || 'MARKETING', language: b.language || 'en', header_type: header, header_text: header === 'TEXT' ? b.header_text : null, header_media_url: ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(header) ? b.header_media_url : null, body: b.body, footer: b.footer || null, buttons, sample_values: (b.sample_values || []).map(String), n };
}

export default function (app) {
  /* ================= templates ================= */
  app.get('/api/templates/examples', inProject, () => ({ examples: q.all('SELECT * FROM example_templates WHERE active=1 ORDER BY sort_order, id').map(userView), industries: INDUSTRIES.map(([k, l]) => ({ key: k, label: l })), groups: GROUPS.map(([k, l]) => ({ key: k, label: l })) }));
  app.get('/api/templates', inProject, (ctx) => {
    const where = ['project_id=?'], p = [ctx.project.id];
    if (ctx.query.status) { where.push('status=?'); p.push(ctx.query.status.toUpperCase()); }
    if (ctx.query.search) { where.push('(name LIKE ? OR body LIKE ?)'); p.push(`%${ctx.query.search}%`, `%${ctx.query.search}%`); }
    const rows = q.all(`SELECT * FROM templates WHERE ${where.join(' AND ')} ORDER BY id DESC`, ...p).map(tplView);
    const counts = Object.fromEntries(q.all('SELECT status AS k, COUNT(*) AS n FROM templates WHERE project_id=? GROUP BY status', ctx.project.id).map((r) => [r.k, r.n]));
    return { templates: rows, counts };
  });

  app.post('/api/templates', inProject, perm('templates.manage'), async (ctx) => {
    const t = validateTemplate(ctx.body);
    if (q.get('SELECT 1 FROM templates WHERE project_id=? AND name=? AND language=?', ctx.project.id, t.name, t.language)) throw new HttpError(409, 'A template with this name and language already exists');
    checkLimit(ctx.project.id, 'templates');
    q.run('DELETE FROM hidden_templates WHERE project_id=? AND name=? AND language=?', ctx.project.id, t.name, t.language); // creating it again un-hides the name
    const r = q.run('INSERT INTO templates(project_id,name,category,language,header_type,header_text,header_media_url,body,footer,buttons,sample_values,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ctx.project.id, t.name, t.category, t.language, t.header_type, t.header_text, t.header_media_url, t.body, t.footer, JSON.stringify(t.buttons), JSON.stringify(t.sample_values), 'DRAFT', now(), now());
    const id = Number(r.lastInsertRowid);
    if (ctx.body.submit === false) return { id, status: 'DRAFT' };
    return submit(ctx, id);
  });

  async function submit(ctx, id) {
    const row = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', id, ctx.project.id);
    const cfg = getWa(ctx.project.id);
    if (!cfg || cfg.status === 'not_configured') return { id, status: 'DRAFT', warning: 'Saved as draft. Connect WhatsApp (Settings → WhatsApp Configuration) to submit it to Meta.' };
    try {
      const r = await wa.submitTemplate(cfg, { ...row, buttons: parseJson(row.buttons, []), sample_values: parseJson(row.sample_values, []) });
      q.run('UPDATE templates SET status=?, meta_template_id=?, rejection_reason=NULL, updated_at=? WHERE id=?', r.status, r.id, now(), id);
      return { id, status: r.status };
    } catch (e) {
      return { id, status: 'DRAFT', warning: `Saved as draft, but Meta did not accept it: ${e.message}` };
    }
  }
  app.post('/api/templates/:id/submit', inProject, perm('templates.manage'), async (ctx) => {
    const t = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!t) throw notFound('Template not found');
    if (!['DRAFT', 'REJECTED'].includes(t.status)) throw badRequest(`A ${t.status} template cannot be resubmitted`);
    return submit(ctx, t.id);
  });

  app.put('/api/templates/:id', inProject, perm('templates.manage'), (ctx) => {
    const cur = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!cur) throw notFound('Template not found');
    if (!['DRAFT', 'REJECTED'].includes(cur.status)) throw badRequest('Only draft or rejected templates can be edited. Create a new template instead.');
    const t = validateTemplate({ ...ctx.body, language: cur.language });
    q.run('UPDATE templates SET name=?,category=?,header_type=?,header_text=?,header_media_url=?,body=?,footer=?,buttons=?,sample_values=?,status=?,meta_template_id=NULL,updated_at=? WHERE id=?', t.name, t.category, t.header_type, t.header_text, t.header_media_url, t.body, t.footer, JSON.stringify(t.buttons), JSON.stringify(t.sample_values), 'DRAFT', now(), cur.id);
    return { ok: true };
  });

  app.delete('/api/templates/:id', inProject, perm('templates.manage'), async (ctx) => {
    const t = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!t) throw notFound('Template not found');
    if (q.get(`SELECT 1 FROM campaigns WHERE template_id=? AND status IN ('scheduled','running')`, t.id)) throw badRequest('This template is used by an active campaign');
    if (t.meta_template_id && !String(t.meta_template_id).startsWith('MOCK')) { if (ctx.query.local !== '1') { try { await wa.deleteTemplate(getWa(ctx.project.id), t.name); } catch (e) { throw new HttpError(502, `Meta did not delete it: ${String(e.message).replace(/^WhatsApp API: /, '')}`, { code: 'META_DELETE_FAILED' }); } } }
    if (ctx.query.local === '1' && t.meta_template_id && !String(t.meta_template_id).startsWith('MOCK')) q.run('INSERT OR IGNORE INTO hidden_templates(project_id,name,language,created_at) VALUES(?,?,?,?)', ctx.project.id, t.name, t.language, now());
    q.run('DELETE FROM campaigns WHERE template_id=? AND status IN (?,?,?)', t.id, 'draft', 'cancelled', 'completed');
    try { q.run('DELETE FROM templates WHERE id=?', t.id); } catch { throw badRequest('This template is still referenced by campaigns. Delete those campaigns first.'); }
    return { ok: true };
  });

  /** Sync: pulls statuses/new templates from Meta. In test mode, moves PENDING → APPROVED (names containing "reject" → REJECTED). */
  app.post('/api/templates/sync', inProject, perm('templates.manage'), async (ctx) => {
    const cfg = getWa(ctx.project.id);
    if (!cfg || cfg.status === 'not_configured') throw badRequest('Connect WhatsApp first (Settings → WhatsApp Configuration)');
    const pid = ctx.project.id;
    const remote = await wa.fetchTemplates(cfg);
    const res = { added: 0, updated: 0, approved: 0, hidden: 0 };
    const hiddenSet = new Set(q.all('SELECT name, language FROM hidden_templates WHERE project_id=?', pid).map((r) => `${r.name}|${r.language}`));
    if (remote === null) {
      for (const t of q.all(`SELECT * FROM templates WHERE project_id=? AND status='PENDING'`, pid)) {
        const rej = t.name.includes('reject');
        q.run('UPDATE templates SET status=?, rejection_reason=?, updated_at=? WHERE id=?', rej ? 'REJECTED' : 'APPROVED', rej ? 'Test mode: name contains "reject"' : null, now(), t.id);
        res.updated++; if (!rej) res.approved++;
      }
      return res;
    }
    for (const m of remote) {
      const t = wa.metaToLocal(m);
      const ex = q.get('SELECT * FROM templates WHERE project_id=? AND name=? AND language=?', pid, t.name, t.language);
      if (!ex && hiddenSet.has(`${t.name}|${t.language}`)) { res.hidden++; continue; } // removed from this list on purpose: do not bring it back
      if (ex) {
        q.run('UPDATE templates SET status=?, category=?, meta_template_id=?, rejection_reason=?, updated_at=? WHERE id=?', t.status, t.category, t.meta_template_id, t.rejection_reason, now(), ex.id);
        if (ex.status !== t.status) res.updated++;
      } else {
        try { checkLimit(pid, 'templates'); } catch { continue; }
        q.run('INSERT INTO templates(project_id,name,category,language,header_type,header_text,header_media_url,body,footer,buttons,status,meta_template_id,rejection_reason,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          pid, t.name, t.category, t.language, t.header_type, t.header_text, t.header_media_url, t.body, t.footer, t.buttons, t.status, t.meta_template_id, t.rejection_reason, now(), now());
        res.added++;
      }
      if (t.status === 'APPROVED') res.approved++;
    }
    return res;
  });

  app.post('/api/templates/:id/send-test', inProject, perm('templates.manage'), async (ctx) => {
    const t = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!t) throw notFound('Template not found');
    if (t.status !== 'APPROVED') throw badRequest('Only APPROVED templates can be sent');
    required(ctx.body, ['to']);
    const phone = normalizePhone(ctx.body.to, ctx.project.default_country_code);
    if (!validPhone(phone)) throw badRequest('Enter a valid phone number with country code');
    const vars = (ctx.body.vars || []).map(String);
    if (vars.length < wa.countVars(t.body)) throw badRequest(`This template needs ${wa.countVars(t.body)} variable value(s)`);
    const { contact } = upsertContact(ctx.project.id, phone, null, 'test');
    const id = queueOut(ctx.project.id, contact, { type: 'template', template_name: t.name, body: wa.fillTemplate(t.body, vars), payload: { vars }, source: 'api', sent_by: ctx.user.id });
    await processQueue();
    return { message: q.get('SELECT id,status,error FROM messages WHERE id=?', id) };
  });

  /* ================= campaigns ================= */
  const stats = (id) => Object.fromEntries(q.all('SELECT status AS k, COUNT(*) AS n FROM messages WHERE campaign_id=? GROUP BY status', id).map((r) => [r.k, r.n]));
  const cView = (c) => {
    const s = stats(c.id);
    const queued = (s.queued || 0) + (s.sending || 0);
    return { ...c, pacing: c.status === 'running' ? pacing.info(c.project_id, getWa(c.project_id)) : null, audience: parseJson(c.audience, {}), variables: parseJson(c.variables, []), stats: { queued, sent: (s.sent || 0) + (s.delivered || 0) + (s.read || 0), delivered: (s.delivered || 0) + (s.read || 0), read: s.read || 0, failed: s.failed || 0 } };
  };
  app.get('/api/campaigns', inProject, (ctx) => {
    const campaigns = q.all(`SELECT c.*, t.name AS template_name FROM campaigns c JOIN templates t ON t.id=c.template_id WHERE c.project_id=? ORDER BY c.id DESC`, ctx.project.id).map(cView);
    const totals = { campaigns: campaigns.length, audience: 0, queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 };
    for (const c of campaigns) { totals.audience += c.total || 0; for (const k of ['queued', 'sent', 'delivered', 'read', 'failed']) totals[k] += c.stats[k]; }
    return { campaigns, totals };
  });
  app.get('/api/campaigns/:id', inProject, (ctx) => {
    const c = q.get(`SELECT c.*, t.name AS template_name, t.body AS template_body FROM campaigns c JOIN templates t ON t.id=c.template_id WHERE c.id=? AND c.project_id=?`, ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Campaign not found');
    return { campaign: cView(c), messages: q.all(`SELECT m.id,m.phone,m.status,m.error,m.created_at,m.updated_at,c.name AS contact_name FROM messages m LEFT JOIN contacts c ON c.id=m.contact_id WHERE m.campaign_id=? ORDER BY m.id LIMIT ?`, c.id, ctx.query.all ? -1 : 500),
      errors: q.all(`SELECT error AS reason, COUNT(*) AS n FROM messages WHERE campaign_id=? AND status='failed' AND error IS NOT NULL GROUP BY error ORDER BY n DESC LIMIT 5`, c.id) };
  });
  app.post('/api/campaigns/preview-audience', inProject, (ctx) => ({ count: audienceContacts(ctx.project.id, ctx.body.audience).length, total_contacts: q.val('SELECT COUNT(*) FROM contacts WHERE project_id=?', ctx.project.id) }));

  app.post('/api/campaigns', inProject, perm('campaigns.manage'), (ctx) => {
    required(ctx.body, ['name', 'template_id']);
    const tpl = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', ctx.body.template_id, ctx.project.id);
    if (!tpl) throw notFound('Template not found');
    if (tpl.status !== 'APPROVED') throw badRequest(`Template "${tpl.name}" is ${tpl.status}. Only APPROVED templates can be used in campaigns.`);
    const cfg = getWa(ctx.project.id);
    if (!cfg || cfg.status !== 'connected') throw badRequest('Connect and verify WhatsApp before sending campaigns (Settings → WhatsApp Configuration)');
    const audience = ctx.body.audience || { type: 'all' };
    const n = audienceContacts(ctx.project.id, audience).length;
    if (!n) throw badRequest('No subscribed contacts match this audience');
    checkLimit(ctx.project.id, 'campaigns_month');
    const need = wa.countVars(tpl.body);
    const variables = (ctx.body.variables || []).slice(0, need);
    if (variables.length < need || variables.some((v) => !v)) throw badRequest(`Choose a value for each of the ${need} template variable(s)`);
    let header = ctx.body.header_media_url ? String(ctx.body.header_media_url) : null;
    if (header) {
      if (!['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tpl.header_type)) header = null;
      else if (!header.startsWith('/uploads/') && !isHttpUrl(header)) throw badRequest('Use an uploaded file or a public https link for the picture');
    }
    let status = 'draft', scheduled = null;
    if (ctx.body.schedule_at) {
      scheduled = new Date(ctx.body.schedule_at);
      if (Number.isNaN(+scheduled)) throw badRequest('Invalid schedule time');
      if (scheduled.getTime() < Date.now() + 30000) throw badRequest('Schedule time must be in the future');
      status = 'scheduled'; scheduled = scheduled.toISOString();
    }
    const r = q.run('INSERT INTO campaigns(project_id,name,template_id,audience,variables,status,scheduled_at,total,created_by,created_at,header_media_url) VALUES(?,?,?,?,?,?,?,?,?,?,?)', ctx.project.id, ctx.body.name.trim(), tpl.id, JSON.stringify(audience), JSON.stringify(variables), status, scheduled, n, ctx.user.id, now(), header);
    const id = Number(r.lastInsertRowid);
    if (ctx.body.send_now) startCampaign(id);
    return { id, status: q.get('SELECT status FROM campaigns WHERE id=?', id).status, audience_size: n };
  });
  app.post('/api/campaigns/:id/start', inProject, perm('campaigns.manage'), (ctx) => {
    const c = q.get('SELECT * FROM campaigns WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Campaign not found');
    if (!['draft', 'scheduled'].includes(c.status)) throw badRequest(`A ${c.status} campaign cannot be started`);
    return { queued: startCampaign(c.id) };
  });
  app.post('/api/campaigns/:id/cancel', inProject, perm('campaigns.manage'), (ctx) => {
    const c = q.get('SELECT * FROM campaigns WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Campaign not found');
    if (!['scheduled', 'running', 'draft'].includes(c.status)) throw badRequest('Only draft, scheduled or running campaigns can be cancelled');
    q.run(`UPDATE messages SET status='failed', error='Campaign cancelled', updated_at=? WHERE campaign_id=? AND status='queued'`, now(), c.id);
    q.run(`UPDATE campaigns SET status='cancelled', completed_at=? WHERE id=?`, now(), c.id);
    return { ok: true };
  });
  app.delete('/api/campaigns/:id', inProject, perm('campaigns.manage'), (ctx) => {
    const c = q.get('SELECT * FROM campaigns WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Campaign not found');
    if (c.status === 'running') throw badRequest('Cancel the campaign before deleting it');
    q.run('UPDATE messages SET campaign_id=NULL WHERE campaign_id=?', c.id);
    q.run('DELETE FROM campaigns WHERE id=?', c.id);
    return { ok: true };
  });

  /* ================= inbox ================= */
  app.get('/api/inbox/conversations', inProject, perm('inbox.view'), (ctx) => {
    const where = ['project_id=?', 'last_message_at IS NOT NULL'], p = [ctx.project.id];
    const f = ctx.query.filter;
    if (f === 'unread') where.push('unread>0');
    if (f === 'mine') { where.push('assigned_to=?'); p.push(ctx.user.id); }
    if (f === 'unassigned') where.push('assigned_to IS NULL');
    if (f === 'replied') where.push(`EXISTS (SELECT 1 FROM messages m WHERE m.contact_id=contacts.id AND m.direction='out' AND m.source='agent')`);
    if (ctx.query.search) { where.push('(name LIKE ? OR phone LIKE ?)'); p.push(`%${ctx.query.search}%`, `%${ctx.query.search}%`); }
    const rows = q.all(`SELECT id,name,phone,photo_url,last_message_at,last_message_preview,unread,assigned_to,bot_paused,blocked,last_inbound_at FROM contacts WHERE ${where.join(' AND ')} ORDER BY last_message_at DESC LIMIT 200`, ...p);
    return { conversations: rows.map((c) => ({ ...c, window_open: windowOpen(c), bot_paused: !!c.bot_paused, blocked: !!c.blocked })), unread_total: q.val('SELECT COUNT(*) FROM contacts WHERE project_id=? AND unread>0', ctx.project.id) };
  });

  // tiny change-detector: the page asks this every 2 seconds and only reloads the chat when something really changed
  app.get('/api/inbox/version', inProject, perm('inbox.view'), (ctx) => {
    const r = q.get('SELECT COALESCE(MAX(id),0) AS i, COALESCE(MAX(updated_at),\'\') AS u, COUNT(*) AS n, COALESCE(MAX(CASE WHEN direction=\'in\' THEN id END),0) AS inbound FROM messages WHERE project_id=?', ctx.project.id);
    return { v: `${r.i}.${r.u}.${r.n}`, inbound: r.inbound }; // `inbound` = newest customer message, for the notification sound
  });

  app.get('/api/inbox/conversations/:id', inProject, perm('inbox.view'), (ctx) => {
    const c = q.get('SELECT * FROM contacts WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Conversation not found');
    q.run('UPDATE contacts SET unread=0 WHERE id=?', c.id);
    const messages = q.all(`SELECT id,direction,type,body,media_url,template_name,payload,status,source,error,created_at,reply_to,reaction,peer_reaction,edited_at,deleted_at,wa_message_id IS NOT NULL AS on_wa FROM messages WHERE contact_id=? AND hidden=0 ORDER BY id DESC LIMIT 150`, c.id).reverse();
    for (const m of messages) {
      if (m.reply_to) m.quote = q.get('SELECT id,direction,type,CASE WHEN deleted_at IS NULL THEN substr(body,1,160) END AS body,template_name FROM messages WHERE id=? AND contact_id=?', m.reply_to, c.id) || null;
      if (m.deleted_at) Object.assign(m, { type: 'text', body: null, media_url: null, payload: null, template_name: null });
    }
    // older template messages: look the template up so the chat can still show its picture, footer and buttons
    const tcache = {};
    for (const m of messages) if (m.type === 'template' && m.template_name) {
      const tp = tcache[m.template_name] ??= q.get('SELECT header_type,header_text,header_media_url,footer,buttons FROM templates WHERE project_id=? AND name=? ORDER BY id DESC', ctx.project.id, m.template_name) || null;
      if (!tp) continue;
      const pl = parseJson(m.payload, {});
      if (!pl.view) { pl.view = { header_type: tp.header_type, header_text: tp.header_text, footer: tp.footer, buttons: parseJson(tp.buttons, []) }; m.payload = JSON.stringify(pl); }
      m.media_url ||= tp.header_media_url || null;
    }
    const orders = q.all('SELECT id,status,total,currency,items,created_at FROM orders WHERE contact_id=? ORDER BY id DESC LIMIT 5', c.id).map((o) => ({ ...o, items: parseJson(o.items, []) }));
    return { contact: { ...c, tags: parseJson(c.tags, []), blocked: !!c.blocked, bot_paused: !!c.bot_paused, window_open: windowOpen(c) }, messages, orders, quick_replies: parseJson(q.get(`SELECT value FROM project_settings WHERE project_id=? AND key='automation'`, ctx.project.id)?.value, {}).quick_replies || [] };
  });

  const replyTo = (c, mid) => (mid ? q.val('SELECT id FROM messages WHERE id=? AND contact_id=? AND wa_message_id IS NOT NULL', mid, c.id) ?? null : null);
  const ownMessage = (ctx) => {
    const m = q.get('SELECT * FROM messages WHERE id=? AND project_id=? AND hidden=0', ctx.params.id, ctx.project.id);
    if (!m) throw notFound('Message not found');
    return m;
  };
  app.post('/api/inbox/messages/:id/reaction', inProject, perm('inbox.reply'), async (ctx) => {
    const m = ownMessage(ctx), emoji = String(ctx.body.emoji || '');
    if (emoji && (emoji.length > 16 || !/\p{Extended_Pictographic}/u.test(emoji))) throw badRequest('Choose an emoji');
    const c = q.get('SELECT * FROM contacts WHERE id=?', m.contact_id);
    if (!c || c.blocked) throw badRequest('This contact is blocked. Unblock to react.');
    if (!m.wa_message_id || m.deleted_at) throw badRequest('This message cannot be reacted to');
    if (!windowOpen(c)) throw new HttpError(422, 'More than 24 hours since this customer last wrote, so WhatsApp does not allow a reaction now.', { code: 'WINDOW_CLOSED' });
    await wa.sendReaction(getWa(ctx.project.id), m.phone, m.wa_message_id, emoji);
    q.run('UPDATE messages SET reaction=?, updated_at=? WHERE id=?', emoji || null, now(), m.id);
    return { ok: true };
  });
  // try again to fetch a customer's file (slow network, or the token was fixed afterwards)
  app.post('/api/inbox/messages/:id/media', inProject, perm('inbox.view'), async (ctx) => {
    const m = ownMessage(ctx);
    const url = m.deleted_at ? null : await fetchIncoming(ctx.project.id, m.wa_message_id);
    if (!url) throw badRequest('This file is not available any more. Ask the customer to send it again.');
    return { url };
  });
  // Removes the message from this panel only: the WhatsApp Business API has no "delete for everyone". Logs keep the record.
  app.delete('/api/inbox/messages/:id', inProject, perm('inbox.reply'), (ctx) => {
    const m = ownMessage(ctx);
    if (m.status === 'queued') throw badRequest('This message is still being sent. Try again in a moment.');
    q.run('UPDATE messages SET hidden=1, updated_at=? WHERE id=?', now(), m.id);
    const last = q.get('SELECT body,type,template_name FROM messages WHERE contact_id=? AND hidden=0 ORDER BY id DESC LIMIT 1', m.contact_id);
    q.run('UPDATE contacts SET last_message_preview=? WHERE id=?', last ? (last.body || (last.template_name ? `Template: ${last.template_name}` : last.type)).slice(0, 120) : null, m.contact_id);
    return { ok: true };
  });

  app.post('/api/inbox/conversations/:id/messages', inProject, perm('inbox.reply'), async (ctx) => {
    const c = q.get('SELECT * FROM contacts WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Conversation not found');
    if (c.blocked) throw badRequest('This contact is blocked. Unblock to reply.');
    const b = ctx.body;
    let id;
    if (b.template_id) {
      const t = q.get('SELECT * FROM templates WHERE id=? AND project_id=? AND status=?', b.template_id, ctx.project.id, 'APPROVED');
      if (!t) throw badRequest('Choose an APPROVED template');
      const vars = (b.vars || []).map(String);
      if (vars.length < wa.countVars(t.body)) throw badRequest(`This template needs ${wa.countVars(t.body)} variable value(s)`);
      id = queueOut(ctx.project.id, c, { type: 'template', template_name: t.name, body: wa.fillTemplate(t.body, vars), payload: { vars }, sent_by: ctx.user.id });
    } else {
      if (!windowOpen(c)) throw new HttpError(422, 'More than 24 hours since this customer last wrote. WhatsApp only allows an approved template now. Use the template button.', { code: 'WINDOW_CLOSED' });
      if (b.media_url) {
        const type = ['image', 'video', 'document', 'audio'].includes(b.type) ? b.type : 'image';
        const abs = b.media_url.startsWith('/uploads/') ? `${(process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '')}${b.media_url}` : b.media_url;
        if (!isHttpUrl(abs)) throw badRequest('Media must be an uploaded file or a public URL');
        const voice = type === 'audio' && b.voice === true && abs.endsWith('.ogg'); // recorded in the chat box: arrives as a voice note
        id = queueOut(ctx.project.id, c, { type, media_url: abs, body: type === 'audio' ? null : b.text || null, payload: voice ? { media: { kind: 'audio', voice: true } } : undefined, sent_by: ctx.user.id, reply_to: replyTo(c, b.reply_to) });
      } else {
        if (!b.text || !String(b.text).trim()) throw badRequest('Type a message first');
        if (String(b.text).length > 4096) throw badRequest('Message is too long (max 4096 characters)');
        id = queueOut(ctx.project.id, c, { body: personalize(String(b.text).trim(), c), sent_by: ctx.user.id, reply_to: replyTo(c, b.reply_to) });
      }
    }
    await processQueue();
    return { message: q.get('SELECT id,direction,type,body,media_url,template_name,payload,status,source,error,created_at FROM messages WHERE id=?', id) };
  });

  app.put('/api/inbox/conversations/:id', inProject, perm('inbox.reply'), (ctx) => {
    const c = q.get('SELECT * FROM contacts WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!c) throw notFound('Conversation not found');
    const b = ctx.body;
    if (b.assigned_to !== undefined && b.assigned_to !== null && !q.get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?', ctx.project.id, b.assigned_to)) throw badRequest('That person is not on the team');
    const tags = b.tags === undefined ? c.tags : JSON.stringify([...new Set((Array.isArray(b.tags) ? b.tags : []).map((t) => String(t).trim()).filter(Boolean))].slice(0, 20));
    q.run('UPDATE contacts SET assigned_to=?, bot_paused=?, blocked=?, tags=?, notes=?, name=? WHERE id=?',
      b.assigned_to === undefined ? c.assigned_to : b.assigned_to, b.bot_paused === undefined ? c.bot_paused : b.bot_paused ? 1 : 0, b.blocked === undefined ? c.blocked : b.blocked ? 1 : 0, tags, b.notes === undefined ? c.notes : b.notes, b.name === undefined ? c.name : b.name, c.id);
    return { ok: true };
  });

  /** Test helper: pretend a customer sent a message (sandbox/test-mode projects only). */
  app.post('/api/inbox/simulate', inProject, perm('inbox.reply'), async (ctx) => {
    const cfg = getWa(ctx.project.id);
    if (!wa.isMock(cfg)) throw new HttpError(409, 'Simulated messages are only available in test mode (access token starting with MOCK). Send a real WhatsApp message to your number instead.');
    required(ctx.body, ['phone', 'text']);
    const phone = normalizePhone(ctx.body.phone, ctx.project.default_country_code);
    if (!validPhone(phone)) throw badRequest('Enter a valid phone number');
    const c = await handleInbound({ projectId: ctx.project.id, phone, name: ctx.body.name, text: String(ctx.body.text).slice(0, 1000), waId: `wamid.SIM${Date.now()}${Math.random().toString(36).slice(2, 8)}` });
    await processQueue();
    return { contact_id: c?.id };
  });

  /* ================= automation flows ================= */
  const STEP_TYPES = ['send_text', 'send_image', 'send_template', 'wait', 'add_tag', 'assign_agent', 'pause_bot'];
  function cleanSteps(steps, pid) {
    if (!Array.isArray(steps) || !steps.length) throw badRequest('Add at least one step to the flow');
    if (steps.length > 20) throw badRequest('A flow can have at most 20 steps');
    return steps.map((s, i) => {
      if (!STEP_TYPES.includes(s.type)) throw badRequest(`Step ${i + 1}: unknown type`);
      if (s.type === 'send_text' && !String(s.text || '').trim()) throw badRequest(`Step ${i + 1}: message text is required`);
      if (s.type === 'send_image' && !s.media_url) throw badRequest(`Step ${i + 1}: add an image`);
      if (s.type === 'send_template' && !q.get('SELECT 1 FROM templates WHERE id=? AND project_id=?', s.template_id, pid)) throw badRequest(`Step ${i + 1}: choose a template`);
      if (s.type === 'wait' && !(Number(s.seconds) > 0)) throw badRequest(`Step ${i + 1}: wait time must be greater than 0 seconds`);
      if (s.type === 'add_tag' && !String(s.tag || '').trim()) throw badRequest(`Step ${i + 1}: tag name is required`);
      return s;
    });
  }
  const flowView = (f) => { const steps = parseJson(f.steps, []); return { ...f, steps, graph: f.graph ? parseJson(f.graph, null) : stepsToGraph(steps), legacy: !f.graph, active: !!f.active }; };
  app.get('/api/flows/examples', inProject, () => ({ examples: q.all('SELECT * FROM example_flows WHERE active=1 ORDER BY sort_order, id').map(flowRowView) }));
  app.get('/api/flows', inProject, (ctx) => ({ flows: q.all('SELECT * FROM flows WHERE project_id=? ORDER BY id DESC', ctx.project.id).map(flowView) }));
  const flowBody = (b, pid) => {
    required(b, ['name', 'trigger_type']);
    if (!['keyword', 'any_message', 'new_contact'].includes(b.trigger_type)) throw badRequest('Invalid trigger');
    if (b.trigger_type === 'keyword' && !String(b.trigger_value || '').trim()) throw badRequest('Enter at least one trigger keyword (comma separated)');
    const graph = b.graph ? cleanGraph(b.graph) : null;
    if (graph) for (const n of graph.nodes) { if (n.type === 'template' && !q.get('SELECT 1 FROM templates WHERE id=? AND project_id=?', n.template_id, pid)) throw badRequest('A Template block has no approved template chosen.'); }
    return { name: b.name.trim(), trigger_type: b.trigger_type, trigger_value: b.trigger_type === 'keyword' ? b.trigger_value.trim() : null, steps: graph ? '[]' : JSON.stringify(cleanSteps(b.steps, pid)), graph: graph ? JSON.stringify(graph) : null, active: b.active === false ? 0 : 1 };
  };
  app.post('/api/flows', inProject, perm('flows.manage'), (ctx) => {
    const f = flowBody(ctx.body, ctx.project.id);
    checkLimit(ctx.project.id, 'flows');
    return { id: Number(q.run('INSERT INTO flows(project_id,name,trigger_type,trigger_value,steps,graph,active,created_at) VALUES(?,?,?,?,?,?,?,?)', ctx.project.id, f.name, f.trigger_type, f.trigger_value, f.steps, f.graph, f.active, now()).lastInsertRowid) };
  });
  app.put('/api/flows/:id', inProject, perm('flows.manage'), (ctx) => {
    if (!q.get('SELECT 1 FROM flows WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id)) throw notFound('Flow not found');
    const f = flowBody(ctx.body, ctx.project.id);
    q.run('UPDATE flows SET name=?,trigger_type=?,trigger_value=?,steps=?,graph=?,active=? WHERE id=?', f.name, f.trigger_type, f.trigger_value, f.steps, f.graph, f.active, ctx.params.id);
    return { ok: true };
  });
  app.post('/api/flows/:id/toggle', inProject, perm('flows.manage'), (ctx) => {
    q.run('UPDATE flows SET active=1-active WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    return { active: !!q.get('SELECT active FROM flows WHERE id=?', ctx.params.id)?.active };
  });
  app.delete('/api/flows/:id', inProject, perm('flows.manage'), (ctx) => { q.run('DELETE FROM flows WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id); return { ok: true }; });
  /** Live demo / builder test: runs the graph for a pretend customer. Nothing is sent and nothing is saved. */
  app.post('/api/flows/simulate', inProject, (ctx) => {
    const b = ctx.body || {};
    const graph = cleanGraph(b.graph, { strict: false });
    const contact = { id: 0, name: String(b.name || 'Customer').slice(0, 40), phone: '919800000000', attrs: '{}' };
    const env = { ...flowEnv(ctx.project.id, contact), simulate: true };
    return execute(graph, b.state?.vars ? b.state : { vars: {}, awaiting: null }, b.input ? { text: String(b.input.text || '').slice(0, 500), replyId: b.input.replyId || null } : null, env)
      .then((r) => ({ out: r.out, state: r.state, done: r.done, unhandled: !!r.unhandled, business_name: env.vars.business_name, support_phone: env.vars.support_phone }));
  });
  /** Dry-run: shows exactly what the flow would send, without sending. */
  app.post('/api/flows/:id/test', inProject, perm('flows.manage'), async (ctx) => {
    const f = q.get('SELECT * FROM flows WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id);
    if (!f) throw notFound('Flow not found');
    const contact = ctx.body.contact_id ? q.get('SELECT * FROM contacts WHERE id=? AND project_id=?', ctx.body.contact_id, ctx.project.id) : { id: 0, name: 'Test Customer', phone: '910000000000', city: 'Mumbai' };
    if (f.graph) {
      const r = await execute(cleanGraph(parseJson(f.graph, null), { strict: false }), { vars: {}, awaiting: null }, null, { ...flowEnv(ctx.project.id, contact), simulate: true });
      const line = (o) => (o.kind === 'delay' ? `Wait ${o.seconds}s` : o.kind === 'template' ? 'Send template' : o.kind === 'media' ? `Send ${o.media_type}: ${o.caption || ''}` : `Send: ${o.text}${o.buttons ? `  [${o.buttons.map((x) => x.title).join(' | ')}]` : o.sections ? '  [list menu]' : ''}`);
      return { log: [...r.out.map(line), ...(r.state.awaiting ? ['…then waits for the customer to answer'] : [])] };
    }
    return { log: await runFlow(ctx.project.id, contact, f, { dryRun: true }) };
  });

  /* ================= chatbot rules ================= */
  const ruleView = (r) => ({ ...r, active: !!r.active });
  app.get('/api/chatbot/rules', inProject, (ctx) => ({
    rules: q.all('SELECT * FROM chatbot_rules WHERE project_id=? ORDER BY priority DESC, id', ctx.project.id).map(ruleView),
    stats: { replies: q.val(`SELECT COUNT(*) FROM messages WHERE project_id=? AND source IN ('bot','flow','ai')`, ctx.project.id), rule_hits: q.val('SELECT COALESCE(SUM(hits),0) FROM chatbot_rules WHERE project_id=?', ctx.project.id) },
  }));
  const ruleBody = (b) => {
    required(b, ['keywords', 'reply']);
    if (!['exact', 'contains', 'starts_with'].includes(b.match_type || 'contains')) throw badRequest('Invalid match type');
    if (b.media_url && !String(b.media_url).startsWith('/uploads/') && !isHttpUrl(b.media_url)) throw badRequest('Media must be an uploaded image or a public URL');
    return b;
  };
  app.post('/api/chatbot/rules', inProject, perm('flows.manage'), (ctx) => {
    const b = ruleBody(ctx.body);
    checkLimit(ctx.project.id, 'bot_replies');
    const mediaUrl = b.media_url?.startsWith('/uploads/') ? `${(process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '')}${b.media_url}` : b.media_url || null;
    return { id: Number(q.run('INSERT INTO chatbot_rules(project_id,keywords,match_type,reply,media_url,active,priority,created_at) VALUES(?,?,?,?,?,?,?,?)', ctx.project.id, b.keywords.trim(), b.match_type || 'contains', b.reply, mediaUrl, b.active === false ? 0 : 1, parseInt(b.priority || 0, 10) || 0, now()).lastInsertRowid) };
  });
  app.put('/api/chatbot/rules/:id', inProject, perm('flows.manage'), (ctx) => {
    const b = ruleBody(ctx.body);
    const mediaUrl = b.media_url?.startsWith('/uploads/') ? `${(process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '')}${b.media_url}` : b.media_url || null;
    q.run('UPDATE chatbot_rules SET keywords=?,match_type=?,reply=?,media_url=?,active=?,priority=? WHERE id=? AND project_id=?', b.keywords.trim(), b.match_type || 'contains', b.reply, mediaUrl, b.active === false ? 0 : 1, parseInt(b.priority || 0, 10) || 0, ctx.params.id, ctx.project.id);
    return { ok: true };
  });
  app.delete('/api/chatbot/rules/:id', inProject, perm('flows.manage'), (ctx) => { q.run('DELETE FROM chatbot_rules WHERE id=? AND project_id=?', ctx.params.id, ctx.project.id); return { ok: true }; });
  app.post('/api/chatbot/test', inProject, (ctx) => {
    const text = String(ctx.body.text || '');
    const flow = q.all('SELECT * FROM flows WHERE project_id=? AND active=1', ctx.project.id).find((f) => f.trigger_type === 'any_message' || (f.trigger_type === 'keyword' && matchRule({ keywords: f.trigger_value, match_type: 'contains' }, text)));
    if (flow) return { matched: 'flow', name: flow.name };
    const rule = q.all('SELECT * FROM chatbot_rules WHERE project_id=? AND active=1 ORDER BY priority DESC, id', ctx.project.id).find((r) => matchRule(r, text));
    return rule ? { matched: 'rule', name: rule.keywords, reply: personalize(rule.reply, { name: 'Test Customer' }) } : { matched: null };
  });
}
