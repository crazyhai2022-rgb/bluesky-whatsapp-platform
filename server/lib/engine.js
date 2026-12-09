/**
 * Messaging engine: outbound queue, campaign runner, inbound handling, chatbot rules, flows, AI fallback.
 * Everything funnels through the `messages` table so Inbox, Logs and Dashboard stay consistent.
 */
import { sheetEvent } from './gsheets.js';
import { q } from './db.js';
import { now, parseJson, normalizePhone, validPhone, rand } from './util.js';
import { getWa, getPS, projectPlan, usage } from './core.js';
import * as wa from './wa.js';
import * as pacing from './pacing.js';
import { pushNewMessage } from './push.js';
import { aiReply, AI_DEFAULTS } from './ai.js';
import { decrypt } from './crypto.js';
import dns from 'node:dns/promises';
import net from 'node:net';
import { execute, cleanGraph, fmt } from './flowgraph.js';

const WAIT_SCALE = Number(process.env.WAIT_SCALE ?? 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ helpers */
const preview = (m) => (m.body || (m.template_name ? `Template: ${m.template_name}` : m.type)).slice(0, 120);

export function personalize(text, contact) {
  const name = contact?.name || '';
  return String(text || '')
    .replace(/\{\{\s*first_name\s*\}\}/gi, name.split(' ')[0] || 'there')
    .replace(/\{\{\s*name\s*\}\}/gi, name || 'there')
    .replace(/\{\{\s*phone\s*\}\}/gi, contact?.phone || '')
    .replace(/\{\{\s*city\s*\}\}/gi, contact?.city || '');
}

function touchContact(contactId, { text, inbound }) {
  const t = now();
  if (inbound) q.run('UPDATE contacts SET last_message_at=?, last_inbound_at=?, last_message_preview=?, unread=unread+1 WHERE id=?', t, t, text, contactId);
  else q.run('UPDATE contacts SET last_message_at=?, last_message_preview=? WHERE id=?', t, text, contactId);
}

/** Queue an outbound message. It is delivered by the worker (processQueue). */
export function queueOut(projectId, contact, spec) {
  const t = now();
  // remember how a template looks (header picture/video, footer, buttons) so the chat can show it like WhatsApp does
  if (spec.type === 'template' && spec.template_name) {
    const tp = q.get('SELECT header_type,header_text,header_media_url,footer,buttons FROM templates WHERE project_id=? AND name=? ORDER BY id DESC', projectId, spec.template_name);
    if (tp) spec = { ...spec, media_url: spec.media_url ?? tp.header_media_url ?? null, payload: { ...(spec.payload || {}), view: { header_type: tp.header_type, header_text: tp.header_text, footer: tp.footer, buttons: parseJson(tp.buttons, []) } } };
  }
  const r = q.run(
    `INSERT INTO messages(project_id,contact_id,phone,direction,type,body,media_url,template_name,payload,status,source,campaign_id,sent_by,created_at,updated_at,reply_to)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    projectId, contact.id, contact.phone, 'out', spec.type || 'text', spec.body ?? null, spec.media_url ?? null, spec.template_name ?? null,
    spec.payload ? JSON.stringify(spec.payload) : null, 'queued', spec.source || 'agent', spec.campaign_id ?? null, spec.sent_by ?? null, t, t, spec.reply_to ?? null,
  );
  touchContact(contact.id, { text: preview({ body: spec.body, template_name: spec.template_name, type: spec.type }), inbound: false });
  return Number(r.lastInsertRowid);
}

export function windowOpen(contact) {
  return !!contact.last_inbound_at && Date.now() - new Date(contact.last_inbound_at).getTime() < 24 * 3600 * 1000;
}

/* ------------------------------------------------------------------ outbound worker */
let busy = false;
export async function processQueue(limit = 40) {
  if (busy) return 0;
  busy = true;
  let done = 0;
  try {
    const held = pacing.heldProjects(); // campaign messages of these projects wait for their next batch
    const rows = held.length
      ? q.all(`SELECT * FROM messages WHERE status='queued' AND NOT (source='campaign' AND project_id IN (${held.map(() => '?').join(',')})) ORDER BY id LIMIT ?`, ...held, limit)
      : q.all(`SELECT * FROM messages WHERE status='queued' ORDER BY id LIMIT ?`, limit);
    const cfgCache = new Map(), usedCache = new Map();
    for (const m of rows) {
      if (m.source === 'campaign') {
        if (!cfgCache.has(m.project_id)) cfgCache.set(m.project_id, getWa(m.project_id));
        const c0 = cfgCache.get(m.project_id);
        if (c0 && !pacing.gate(m.project_id, c0)) continue; // paused between batches: stays queued
      }
      q.run(`UPDATE messages SET status='sending' WHERE id=? AND status='queued'`, m.id);
      try {
        if (!cfgCache.has(m.project_id)) cfgCache.set(m.project_id, getWa(m.project_id));
        const cfg = cfgCache.get(m.project_id);
        if (!cfg || !cfg.access_token || !cfg.phone_number_id) throw new Error('WhatsApp is not configured for this project (Settings → WhatsApp Configuration)');
        if (!['connected', 'saved'].includes(cfg.status)) throw new Error('WhatsApp connection has errors. Re-verify it in Settings → WhatsApp Configuration');
        const contact = m.contact_id ? q.get('SELECT * FROM contacts WHERE id=?', m.contact_id) : null;
        if (contact?.blocked) throw new Error('Contact is blocked');
        if (contact && !contact.subscribed && ['campaign'].includes(m.source)) throw new Error('Contact has unsubscribed from broadcasts');
        // plan message limit
        const { plan } = projectPlan(m.project_id);
        const lim = plan?.limits?.messages;
        if (lim !== undefined && lim >= 0) {
          if (!usedCache.has(m.project_id)) usedCache.set(m.project_id, usage(m.project_id).messages);
          if (usedCache.get(m.project_id) >= lim) throw new Error(`Monthly message limit of ${lim} reached for the ${plan.name} plan`);
        }
        let res;
        if (m.type === 'template') {
          const p = parseJson(m.payload, {});
          const tpl = q.get('SELECT * FROM templates WHERE project_id=? AND name=? ORDER BY id DESC', m.project_id, m.template_name);
          if (!tpl) throw new Error(`Template "${m.template_name}" no longer exists`);
          if (tpl.status !== 'APPROVED') throw new Error(`Template "${tpl.name}" is ${tpl.status}, only APPROVED templates can be sent`);
          res = await wa.sendTemplate(cfg, m.phone, p.header_url ? { ...tpl, header_media_url: p.header_url } : tpl, p.vars || []);
        } else if (m.type === 'interactive') {
          res = await wa.sendInteractive(cfg, m.phone, m.body, parseJson(m.payload, {}));
        } else {
          // a reply quotes the earlier message on the customer's phone too
          const quoted = m.reply_to && q.val('SELECT wa_message_id FROM messages WHERE id=?', m.reply_to);
          const extra = quoted ? { context: { message_id: quoted } } : {};
          res = m.type === 'text' ? await wa.sendText(cfg, m.phone, m.body, extra) : await wa.sendMedia(cfg, m.phone, m.type, m.media_url, m.body, extra, !!parseJson(m.payload, {}).media?.voice);
        }
        q.run(`UPDATE messages SET status='sent', wa_message_id=?, updated_at=? WHERE id=?`, res.id, now(), m.id);
        usedCache.set(m.project_id, (usedCache.get(m.project_id) ?? 0) + 1);
        if (res.mock) simulateDelivery(m.id);
      } catch (e) {
        q.run(`UPDATE messages SET status='failed', error=?, updated_at=? WHERE id=?`, String(e.message).slice(0, 500), now(), m.id);
      }
      done++;
    }
    finishCampaigns();
  } finally {
    busy = false;
  }
  return done;
}

/** Test-mode only: walk sent → delivered → read like Meta's status webhooks would. */
function simulateDelivery(id) {
  const scale = process.env.SIM_FAST === '1' ? 0.02 : 1;
  const t1 = setTimeout(() => {
    q.run(`UPDATE messages SET status='delivered', updated_at=? WHERE id=? AND status='sent'`, now(), id);
    if (Math.random() < 0.65) {
      const t2 = setTimeout(() => q.run(`UPDATE messages SET status='read', updated_at=? WHERE id=? AND status='delivered'`, now(), id), (3000 + Math.random() * 7000) * scale);
      t2.unref?.();
    }
  }, (1000 + Math.random() * 2000) * scale);
  t1.unref?.();
}

/** The customer reacted to, edited or deleted an earlier message: change that message instead of adding a new bubble. */
export function applyChange(projectId, m) {
  const set = (waId, sql, ...v) => waId && q.run(`UPDATE messages SET ${sql}, updated_at=? WHERE project_id=? AND wa_message_id=?`, ...v, now(), projectId, waId);
  if (m.type === 'reaction') set(m.reaction?.message_id, 'peer_reaction=?', String(m.reaction?.emoji || '').slice(0, 16) || null);
  else if (m.type === 'revoke') set(m.revoke?.original_message_id, 'deleted_at=?', now());
  else if (m.type === 'edit') {
    const n = m.edit?.message || {}, body = n.text?.body ?? n[n.type]?.caption;
    if (body !== undefined) set(m.edit.original_message_id, 'body=?, edited_at=?', String(body).slice(0, 4096), now());
  } else return false;
  return true;
}

/** Save the picture / voice note / sticker / file a customer sent, so the chat can show it. */
export async function fetchIncoming(projectId, waId) {
  const m = q.get(`SELECT id,payload,media_url FROM messages WHERE project_id=? AND wa_message_id=? AND direction='in'`, projectId, waId);
  const media = parseJson(m?.payload, {}).media;
  if (!m || !media?.id) return null;
  if (m.media_url) return m.media_url;
  const url = await wa.downloadMedia(getWa(projectId), media.id);
  q.run('UPDATE messages SET media_url=?, updated_at=? WHERE id=?', url, now(), m.id);
  return url;
}

const STATUS_RANK = { queued: 0, sending: 0, sent: 1, delivered: 2, read: 3 };
/** Called from the Meta status webhook. */
export function applyStatus(waId, status, errorText) {
  const m = q.get('SELECT id,status FROM messages WHERE wa_message_id=?', waId);
  if (!m) return false;
  if (status === 'failed') {
    q.run(`UPDATE messages SET status='failed', error=?, updated_at=? WHERE id=?`, errorText || 'Failed to deliver', now(), m.id);
  } else if ((STATUS_RANK[status] ?? -1) > (STATUS_RANK[m.status] ?? 0) || m.status === 'failed') {
    q.run('UPDATE messages SET status=?, updated_at=? WHERE id=?', status, now(), m.id);
  }
  return true;
}

/* ------------------------------------------------------------------ campaigns */
export function audienceContacts(projectId, audience) {
  const a = audience || { type: 'all' };
  let rows;
  if (a.type === 'group' && a.group_ids?.length) {
    rows = q.all(`SELECT DISTINCT c.* FROM contacts c JOIN contact_groups g ON g.contact_id=c.id WHERE c.project_id=? AND g.group_id IN (${a.group_ids.map(() => '?').join(',')})`, projectId, ...a.group_ids);
  } else if (a.type === 'tags' && a.tags?.length) {
    rows = q.all('SELECT * FROM contacts WHERE project_id=?', projectId).filter((c) => {
      const tg = parseJson(c.tags, []).map((x) => x.toLowerCase());
      return a.tags.some((t) => tg.includes(String(t).toLowerCase()));
    });
  } else rows = q.all('SELECT * FROM contacts WHERE project_id=?', projectId);
  return rows.filter((c) => c.subscribed && !c.blocked);
}

export function campaignVars(contact, variables) {
  return (variables || []).map((src) => {
    if (src === 'name') return contact.name || 'there';
    if (src === 'first_name') return (contact.name || 'there').split(' ')[0];
    if (src === 'phone') return contact.phone;
    if (src === 'city') return contact.city || '';
    if (typeof src === 'string' && src.startsWith('text:')) return src.slice(5);
    return '';
  });
}

export function startCampaign(campaignId) {
  const c = q.get('SELECT * FROM campaigns WHERE id=?', campaignId);
  if (!c || !['draft', 'scheduled'].includes(c.status)) return 0;
  const tpl = q.get('SELECT * FROM templates WHERE id=?', c.template_id);
  const contacts = audienceContacts(c.project_id, parseJson(c.audience, {}));
  const variables = parseJson(c.variables, []);
  for (const ct of contacts) {
    queueOut(c.project_id, ct, { type: 'template', template_name: tpl.name, body: wa.fillTemplate(tpl.body, campaignVars(ct, variables)), payload: { vars: campaignVars(ct, variables), ...(c.header_media_url ? { header_url: c.header_media_url } : {}) }, media_url: c.header_media_url || undefined, source: 'campaign', campaign_id: c.id, sent_by: c.created_by });
  }
  q.run(`UPDATE campaigns SET status=?, started_at=?, total=?, completed_at=? WHERE id=?`, contacts.length ? 'running' : 'completed', now(), contacts.length, contacts.length ? null : now(), c.id);
  return contacts.length;
}

function finishCampaigns() {
  for (const c of q.all(`SELECT id FROM campaigns WHERE status='running'`)) {
    const pending = q.val(`SELECT COUNT(*) FROM messages WHERE campaign_id=? AND status IN ('queued','sending')`, c.id);
    if (!pending) q.run(`UPDATE campaigns SET status='completed', completed_at=? WHERE id=?`, now(), c.id);
  }
}
export function runScheduler() {
  for (const c of q.all(`SELECT id FROM campaigns WHERE status='scheduled' AND scheduled_at<=?`, now())) startCampaign(c.id);
}

export function startWorkers() {
  const a = setInterval(() => processQueue().catch((e) => console.error('[queue]', e)), 1000);
  const b = setInterval(() => { try { runScheduler(); } catch (e) { console.error('[scheduler]', e); } }, 15000);
  a.unref?.(); b.unref?.();
}

/* ------------------------------------------------------------------ inbound */
export function upsertContact(projectId, phone, name, source = 'whatsapp', opts = {}) {
  let c = q.get('SELECT * FROM contacts WHERE project_id=? AND phone=?', projectId, phone);
  let created = false;
  if (!c) {
    const r = q.run('INSERT INTO contacts(project_id,name,phone,source,created_at) VALUES(?,?,?,?,?)', projectId, name || null, phone, source, now());
    c = q.get('SELECT * FROM contacts WHERE id=?', Number(r.lastInsertRowid));
    created = true;
    if (!opts.quiet) sheetEvent(projectId, 'contacts', { ...c, tags: [] });
  } else if (name && !c.name) {
    q.run('UPDATE contacts SET name=? WHERE id=?', name, c.id);
    c.name = name;
  }
  return { contact: c, created };
}

export async function handleInbound({ projectId, phone, name, text, type = 'text', mediaUrl = null, waId = null, replyId = null, contextId = null, media = null, preview: shownAs = null }) {
  phone = normalizePhone(phone, '');
  if (!validPhone(phone)) return null;
  if (waId && q.get('SELECT 1 FROM messages WHERE wa_message_id=?', waId)) return null; // Meta retries webhooks
  const { contact, created } = upsertContact(projectId, phone, name);
  const t = now();
  const quoted = contextId ? q.val('SELECT id FROM messages WHERE project_id=? AND contact_id=? AND wa_message_id=?', projectId, contact.id, contextId) : null;
  q.run(
    `INSERT INTO messages(project_id,contact_id,phone,direction,type,body,media_url,status,source,wa_message_id,created_at,updated_at,reply_to,payload) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    projectId, contact.id, phone, 'in', type, text, mediaUrl, 'received', 'customer', waId, t, t, quoted ?? null, media ? JSON.stringify({ media }) : null,
  );
  if (media && waId) fetchIncoming(projectId, waId).catch((e) => console.error('[media]', e.message)); // not awaited: Meta's webhook must be answered fast
  touchContact(contact.id, { text: (shownAs || text || type).slice(0, 120), inbound: true });
  sheetEvent(projectId, 'messages', { phone, name: contact.name, type, text });
  const fresh = q.get('SELECT * FROM contacts WHERE id=?', contact.id);
  if (fresh.blocked) return fresh;
  pushNewMessage(projectId, fresh, shownAs || text || type).catch((e) => console.error('[push]', e.message)); // not awaited: Meta's webhook must be answered fast
  // opt-out keywords
  if (/^\s*(stop|unsubscribe)\s*$/i.test(text || '')) {
    q.run('UPDATE contacts SET subscribed=0 WHERE id=?', contact.id);
    queueOut(projectId, fresh, { body: 'You have been unsubscribed from broadcast messages. Reply START to subscribe again.', source: 'bot' });
    return fresh;
  }
  if (/^\s*start\s*$/i.test(text || '') && !fresh.subscribed) {
    q.run('UPDATE contacts SET subscribed=1 WHERE id=?', contact.id);
    queueOut(projectId, fresh, { body: 'You are subscribed again. Thank you!', source: 'bot' });
    return fresh;
  }
  if (!fresh.bot_paused) await runAutomation(projectId, fresh, text || '', created, { replyId, mediaUrl, type }).catch((e) => console.error('[automation]', e.message));
  return fresh;
}

const norm = (s) => String(s || '').toLowerCase().trim();

export function matchRule(rule, text) {
  const t = norm(text);
  return String(rule.keywords).split(',').map(norm).filter(Boolean).some((k) =>
    rule.match_type === 'exact' ? t === k : rule.match_type === 'starts_with' ? t.startsWith(k) : t.includes(k));
}

function inBusinessHours(auto) {
  const h = auto?.away?.hours;
  if (!h) return true;
  const tz = h.tz || 'Asia/Kolkata';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const day = get('weekday').toLowerCase().slice(0, 3);
  if (h.days?.length && !h.days.includes(day)) return false;
  const cur = `${get('hour')}:${get('minute')}`;
  return cur >= (h.start || '00:00') && cur <= (h.end || '23:59');
}

export async function runAutomation(projectId, contact, text, isNewContact, extra = {}) {
  // 1. flows. A keyword (or a new contact) starts a flow; otherwise a flow that is waiting for this customer's answer continues.
  const flows = q.all('SELECT * FROM flows WHERE project_id=? AND active=1 ORDER BY id', projectId);
  const session = q.get('SELECT * FROM flow_sessions WHERE contact_id=?', contact.id);
  const live = session && Date.now() - new Date(session.updated_at).getTime() < 24 * 3600e3 && flows.find((f) => f.id === session.flow_id && f.graph);
  const starts = (f) => (f.trigger_type === 'new_contact' && isNewContact) || (f.trigger_type === 'keyword' && matchRule({ keywords: f.trigger_value, match_type: 'contains' }, text));
  let flow = flows.find(starts);
  if (!flow && live) {
    const r = await continueGraphFlow(projectId, contact, live, session, { text, ...extra });
    if (r !== 'unhandled') return 'flow';
  }
  if (session && !live) q.run('DELETE FROM flow_sessions WHERE contact_id=?', contact.id);
  flow ||= flows.find((f) => f.trigger_type === 'any_message');
  if (flow) { if (flow.graph) await startGraphFlow(projectId, contact, flow); else await runFlow(projectId, contact, flow); return 'flow'; }
  // 2. chatbot rules
  const rules = q.all('SELECT * FROM chatbot_rules WHERE project_id=? AND active=1 ORDER BY priority DESC, id', projectId);
  const rule = rules.find((r) => matchRule(r, text));
  if (rule) {
    queueOut(projectId, contact, { type: rule.media_url ? 'image' : 'text', body: personalize(rule.reply, contact), media_url: rule.media_url, source: 'bot' });
    q.run('UPDATE chatbot_rules SET hits=hits+1 WHERE id=?', rule.id);
    return 'rule';
  }
  const auto = getPS(projectId, 'automation', {});
  // 3. welcome message for brand new contacts
  if (isNewContact && auto.welcome?.enabled && auto.welcome.text) {
    queueOut(projectId, contact, { body: personalize(auto.welcome.text, contact), source: 'bot' });
    return 'welcome';
  }
  // 4. away message (once per 12h per contact)
  if (auto.away?.enabled && auto.away.text && !inBusinessHours(auto)) {
    const recent = q.get(`SELECT 1 FROM messages WHERE contact_id=? AND source='bot' AND body=? AND created_at>?`, contact.id, personalize(auto.away.text, contact), new Date(Date.now() - 12 * 3600e3).toISOString());
    if (!recent) { queueOut(projectId, contact, { body: personalize(auto.away.text, contact), source: 'bot' }); return 'away'; }
    return 'away-suppressed';
  }
  // 5. AI fallback
  const ai = getAiConfig(projectId);
  if (ai.enabled && ai.api_key) {
    if (ai.handoff_keyword && norm(text).includes(norm(ai.handoff_keyword))) {
      q.run('UPDATE contacts SET bot_paused=1 WHERE id=?', contact.id);
      queueOut(projectId, contact, { body: 'Sure, connecting you with a team member. They will reply here shortly.', source: 'bot' });
      return 'handoff';
    }
    const burst = q.val(`SELECT COUNT(*) FROM messages WHERE contact_id=? AND direction='in' AND created_at>?`, contact.id, new Date(Date.now() - 60000).toISOString());
    if (burst > (ai.rate_per_min || 10)) return 'ai-rate-limited'; // one customer flooding the bot: ignore the extra messages
    const hist = q.all(`SELECT direction, body FROM messages WHERE contact_id=? AND body IS NOT NULL AND type IN ('text','template') AND created_at>? ORDER BY id DESC LIMIT ?`, contact.id, new Date(Date.now() - (ai.memory_minutes || 60) * 60000).toISOString(), Math.min(100, Math.max(1, ai.memory_messages || 20))).reverse();
    const messages = [];
    for (const h of hist) {
      const role = h.direction === 'in' ? 'user' : 'assistant';
      if (messages.length && messages[messages.length - 1].role === role) messages[messages.length - 1].content += '\n' + h.body;
      else messages.push({ role, content: h.body });
    }
    while (messages.length && messages[0].role !== 'user') messages.shift();
    try {
      const reply = await aiReply(ai, messages);
      if (reply) queueOut(projectId, contact, { body: reply, source: 'ai' });
      return 'ai';
    } catch (e) {
      console.error('[ai]', e.message);
      if (ai.fallback_message) { queueOut(projectId, contact, { body: personalize(ai.fallback_message, contact), source: 'bot' }); return 'ai-fallback'; }
    }
  }
  return null;
}

export function getAiConfig(projectId) {
  const s = { ...AI_DEFAULTS, ...getPS(projectId, 'ai_bot', {}) };
  s.api_key = decrypt(s.api_key);
  s.fallbacks = (s.fallbacks || []).map((f) => ({ ...f, api_key: decrypt(f.api_key) }));
  return s;
}

/* ------------------------------------------------------------------ flows */
export async function runFlow(projectId, contact, flow, { dryRun = false } = {}) {
  const steps = parseJson(flow.steps, []);
  const log = [];
  if (!dryRun) q.run('UPDATE flows SET runs=runs+1 WHERE id=?', flow.id);
  for (const s of steps) {
    try {
      if (s.type === 'send_text') {
        log.push(`Send text: ${personalize(s.text, contact)}`);
        if (!dryRun) queueOut(projectId, contact, { body: personalize(s.text, contact), source: 'flow' });
      } else if (s.type === 'send_image') {
        log.push(`Send image: ${s.media_url}`);
        if (!dryRun) queueOut(projectId, contact, { type: 'image', media_url: s.media_url, body: personalize(s.text || '', contact), source: 'flow' });
      } else if (s.type === 'send_template') {
        const tpl = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', s.template_id, projectId);
        if (!tpl) { log.push('Skipped: template not found'); continue; }
        const vars = campaignVars(contact, s.variables || []);
        log.push(`Send template: ${tpl.name}`);
        if (!dryRun) queueOut(projectId, contact, { type: 'template', template_name: tpl.name, body: wa.fillTemplate(tpl.body, vars), payload: { vars }, source: 'flow' });
      } else if (s.type === 'wait') {
        const sec = Math.min(Number(s.seconds) || 0, 300);
        log.push(`Wait ${sec}s`);
        if (!dryRun && sec > 0) await sleep(sec * 1000 * WAIT_SCALE);
      } else if (s.type === 'add_tag') {
        log.push(`Add tag: ${s.tag}`);
        if (!dryRun && s.tag) {
          const c = q.get('SELECT tags FROM contacts WHERE id=?', contact.id);
          const tags = parseJson(c.tags, []);
          if (!tags.includes(s.tag)) q.run('UPDATE contacts SET tags=? WHERE id=?', JSON.stringify([...tags, s.tag]), contact.id);
        }
      } else if (s.type === 'assign_agent') {
        log.push(`Assign to user #${s.user_id}`);
        if (!dryRun) q.run('UPDATE contacts SET assigned_to=? WHERE id=?', s.user_id || null, contact.id);
      } else if (s.type === 'pause_bot') {
        log.push('Hand over to human (bot paused)');
        if (!dryRun) q.run('UPDATE contacts SET bot_paused=1 WHERE id=?', contact.id);
      }
    } catch (e) { log.push(`Error in step ${s.type}: ${e.message}`); }
  }
  return log;
}

export { rand };


/* ------------------------------------------------------------------ flow builder (graph flows) */
async function safeHttp({ method, url, headers, body }) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('bad protocol');
  const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true });
  const priv = (a) => /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fd|fe80)/i.test(a) || a === '::';
  if (!addrs.length || addrs.some((a) => priv(a.address))) throw new Error('blocked address');
  const h = Object.fromEntries(String(headers || '').split('\n').map((l) => l.split(/:(.*)/s).map((x) => x?.trim())).filter((p) => p[0] && p[1]));
  const res = await fetch(url, { method, headers: { ...(method === 'POST' && body ? { 'Content-Type': 'application/json' } : {}), ...h }, body: method === 'POST' && body ? body : undefined, redirect: 'error', signal: AbortSignal.timeout(8000) });
  const txt = (await res.text()).slice(0, 200000);
  let data; try { data = JSON.parse(txt); } catch { data = { text: txt }; }
  return { ok: res.ok, data };
}

export function flowEnv(projectId, contact) {
  const prof = getPS(projectId, 'business_profile', {});
  const proj = q.get('SELECT name FROM projects WHERE id=?', projectId);
  const attrs = parseJson(contact?.attrs, {});
  const name = contact?.name || '';
  const settings = q.all(`SELECT key,value FROM settings WHERE key IN ('support_phone','website_url')`).reduce((a, r) => ({ ...a, [r.key]: parseJson(r.value, r.value) }), {});
  return { vars: { ...attrs, name: name || 'there', first_name: name.split(' ')[0] || 'there', phone: contact?.phone || '', city: contact?.city || '', email: contact?.email || '', business_name: prof.company || proj?.name || 'our team', support_phone: settings.support_phone || '', website: prof.website || settings.website_url || '' } };
}

async function applyGraphResult(projectId, contact, flow, res, { depth = 0 } = {}) {
  for (const o of res.out) {
    if (o.kind === 'delay') { await sleep(Math.min(o.seconds, 30) * 1000 * WAIT_SCALE); continue; }
    if (o.kind === 'text') queueOut(projectId, contact, { body: o.text, source: 'flow' });
    else if (o.kind === 'buttons') queueOut(projectId, contact, { type: 'interactive', body: o.text, payload: { subtype: 'buttons', buttons: o.buttons, media: o.media }, source: 'flow' });
    else if (o.kind === 'list') queueOut(projectId, contact, { type: 'interactive', body: o.text, payload: { subtype: 'list', button: o.button, sections: o.sections }, source: 'flow' });
    else if (o.kind === 'media') queueOut(projectId, contact, { type: o.media_type, media_url: o.url, body: o.caption, source: 'flow' });
    else if (o.kind === 'template') {
      const tpl = q.get('SELECT * FROM templates WHERE id=? AND project_id=?', o.template_id, projectId);
      if (tpl) queueOut(projectId, contact, { type: 'template', template_name: tpl.name, body: wa.fillTemplate(tpl.body, o.variables), payload: { vars: o.variables }, source: 'flow' });
    }
  }
  for (const e of res.effects) {
    if (e.type === 'add_tag' && e.tag) {
      const tags = parseJson(q.get('SELECT tags FROM contacts WHERE id=?', contact.id)?.tags, []);
      if (!tags.includes(e.tag)) q.run('UPDATE contacts SET tags=? WHERE id=?', JSON.stringify([...tags, e.tag]), contact.id);
    } else if (e.type === 'pause_bot') q.run('UPDATE contacts SET bot_paused=1 WHERE id=?', contact.id);
    else if (e.type === 'assign') q.run('UPDATE contacts SET assigned_to=? WHERE id=?', e.user_id || null, contact.id);
    else if (e.type === 'set_attr') {
      if (['name', 'email', 'city'].includes(e.attr)) q.run(`UPDATE contacts SET ${e.attr}=? WHERE id=?`, e.value, contact.id);
      const attrs = parseJson(q.get('SELECT attrs FROM contacts WHERE id=?', contact.id)?.attrs, {});
      attrs[e.attr] = e.value;
      q.run('UPDATE contacts SET attrs=? WHERE id=?', JSON.stringify(attrs), contact.id);
    }
  }
  if (res.done) q.run('DELETE FROM flow_sessions WHERE contact_id=?', contact.id);
  else q.run('INSERT INTO flow_sessions(contact_id,project_id,flow_id,state,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(contact_id) DO UPDATE SET flow_id=excluded.flow_id, state=excluded.state, updated_at=excluded.updated_at', contact.id, projectId, flow.id, JSON.stringify(res.state), now());
  const link = res.effects.find((e) => e.type === 'connect_flow' && e.flow_id);
  if (link && depth < 3) {
    const f2 = q.get('SELECT * FROM flows WHERE id=? AND project_id=? AND active=1', link.flow_id, projectId);
    if (f2?.graph) await startGraphFlow(projectId, q.get('SELECT * FROM contacts WHERE id=?', contact.id), f2, { depth: depth + 1 });
    else if (f2) await runFlow(projectId, contact, f2);
  }
}

export async function startGraphFlow(projectId, contact, flow, { depth = 0 } = {}) {
  const graph = cleanGraph(parseJson(flow.graph, null), { strict: false });
  q.run('UPDATE flows SET runs=runs+1 WHERE id=?', flow.id);
  const fresh = q.get('SELECT * FROM contacts WHERE id=?', contact.id) || contact;
  const env = { ...flowEnv(projectId, fresh), http: safeHttp };
  const res = await execute(graph, { vars: {}, awaiting: null }, null, env);
  await applyGraphResult(projectId, fresh, flow, res, { depth });
  return res;
}

export async function continueGraphFlow(projectId, contact, flow, session, input) {
  const graph = cleanGraph(parseJson(flow.graph, null), { strict: false });
  const fresh = q.get('SELECT * FROM contacts WHERE id=?', contact.id) || contact;
  const env = { ...flowEnv(projectId, fresh), http: safeHttp };
  const res = await execute(graph, parseJson(session.state, {}), input, env);
  if (res.unhandled) { q.run('DELETE FROM flow_sessions WHERE contact_id=?', contact.id); return 'unhandled'; }
  await applyGraphResult(projectId, fresh, flow, res);
  return 'ok';
}
