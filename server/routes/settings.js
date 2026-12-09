import { q } from '../lib/db.js';
import { inProject, perm } from '../lib/auth.js';
import { encrypt, mask, decrypt } from '../lib/crypto.js';
import { now, badRequest, parseJson, rand, normalizePhone, validPhone, required, HttpError, isHttpUrl } from '../lib/util.js';
import { getSettings, metaAppSecret, getWa, getPS, setPS, publicUrl, audit } from '../lib/core.js';
import * as wa from '../lib/wa.js';
import * as pacing from '../lib/pacing.js';
import { aiReply, AI_DEFAULTS, generatePrompt, validateKey } from '../lib/ai.js';
import { providerByKey, publicProviders, ROLES, INDUSTRIES, TONES, STYLES } from '../lib/ai-providers.js';
import { getAiConfig, upsertContact, queueOut, handleInbound } from '../lib/engine.js';

const isMasked = (v) => typeof v === 'string' && v.startsWith('••••');
const digits = (v, label) => {
  const s = String(v ?? '').trim();
  if (s && !/^\d{5,25}$/.test(s)) throw badRequest(`${label} must be numeric (digits only)`);
  return s;
};

export function waView(pid, project) {
  const c = getWa(pid);
  const s = getSettings();
  return {
    mode: c.mode, status: c.status, status_message: c.status_message,
    app_id: c.app_id || '', app_secret: mask(q.get('SELECT app_secret FROM wa_config WHERE project_id=?', pid).app_secret),
    access_token: mask(q.get('SELECT access_token FROM wa_config WHERE project_id=?', pid).access_token),
    business_account_id: c.business_account_id || '', phone_number_id: c.phone_number_id || '', verify_token: c.verify_token,
    display_phone: c.display_phone, verified_name: c.verified_name, quality_rating: c.quality_rating,
    webhook_verified_at: c.webhook_verified_at, last_checked_at: c.last_checked_at,
    messaging_limit: c.messaging_limit || null,
    pacing: { ...pacing.settingsOf(c), now: pacing.resolve(c) },
    // our own count of customers sent a template in the last 24h (messages sent outside this software are not included)
    used_24h: q.val(`SELECT COUNT(DISTINCT phone) FROM messages WHERE project_id=? AND direction='out' AND type='template' AND status IN ('sent','delivered','read') AND created_at>=?`, pid, new Date(Date.now() - 864e5).toISOString()),
    callback_url: `${publicUrl()}/webhooks/whatsapp/${pid}`, test_mode: wa.isMock(c),
    tech_partner: { available: !!(s.tech_partner_enabled && s.meta_app_id && s.meta_config_id && metaAppSecret()), status: c.tp_status, meta_app_id: s.meta_app_id, config_id: s.meta_config_id },
    project: { id: project.id, name: project.name },
  };
}

export default function (app) {
  /* ---------- WhatsApp configuration (Path A: direct Cloud API) ---------- */
  const limitAsked = new Map(); // project -> time of the last limit lookup, so Meta is asked at most every 10 minutes
  const refreshLimit = async (pid) => {
    const cfg = getWa(pid);
    if (cfg.status !== 'connected' || Date.now() - (limitAsked.get(pid) || 0) < 600000) return;
    limitAsked.set(pid, Date.now());
    const v = await wa.messagingLimit(cfg);
    if (v) q.run('UPDATE wa_config SET messaging_limit=? WHERE project_id=?', v, pid);
  };
  app.get('/api/settings/whatsapp', inProject, async (ctx) => { await refreshLimit(ctx.project.id); return { whatsapp: waView(ctx.project.id, ctx.project) }; });

  app.put('/api/settings/whatsapp', inProject, perm('settings.manage'), (ctx) => {
    const b = ctx.body, pid = ctx.project.id;
    const cur = q.get('SELECT * FROM wa_config WHERE project_id=?', pid);
    const upd = {
      app_id: digits(b.app_id, 'App ID'), business_account_id: digits(b.business_account_id, 'Messaging Account ID'), phone_number_id: digits(b.phone_number_id, 'Phone Number ID'),
    };
    if (b.verify_token !== undefined && String(b.verify_token).length < 6) throw badRequest('Webhook Verify Token must be at least 6 characters');
    const appSecret = b.app_secret === undefined || isMasked(b.app_secret) ? cur.app_secret : encrypt(String(b.app_secret).trim());
    const token = b.access_token === undefined || isMasked(b.access_token) ? cur.access_token : encrypt(String(b.access_token).trim());
    const credsChanged = token !== cur.access_token || upd.phone_number_id !== (cur.phone_number_id || '') || upd.business_account_id !== (cur.business_account_id || '');
    const complete = !!(decrypt(token) && upd.phone_number_id && upd.business_account_id);
    q.run(`UPDATE wa_config SET mode='cloud_api', app_id=?, app_secret=?, access_token=?, business_account_id=?, phone_number_id=?, verify_token=?, status=?, status_message=?, updated_at=? WHERE project_id=?`,
      upd.app_id, appSecret, token, upd.business_account_id, upd.phone_number_id, b.verify_token ?? cur.verify_token,
      !complete ? 'not_configured' : credsChanged ? 'saved' : cur.status, !complete ? 'Fill all required fields' : credsChanged ? 'Saved. Click "Verify connection" to test.' : cur.status_message, now(), pid);
    if (credsChanged) { q.run('UPDATE wa_config SET messaging_limit=NULL WHERE project_id=?', pid); limitAsked.delete(pid); }
    audit(ctx.user.id, pid, 'wa.config.save', { phone_number_id: upd.phone_number_id });
    return { whatsapp: waView(pid, ctx.project) };
  });

  /** Smart sending: batch size / pause between batches for campaigns (Settings -> WhatsApp). */
  app.put('/api/settings/pacing', inProject, perm('settings.manage'), (ctx) => {
    const b = ctx.body || {}, pid = ctx.project.id;
    const mode = ['auto', 'custom', 'off'].includes(b.mode) ? b.mode : null;
    if (!mode) throw badRequest('Choose Auto, Custom or Off');
    const off = b.off_tier === 'NEVER' || pacing.TIERS.includes(b.off_tier) ? b.off_tier : pacing.DEFAULTS.off_tier;
    const batch = Math.round(Number(b.batch)), delay = Math.round(Number(b.delay));
    if (mode === 'custom' && !(batch >= 1 && batch <= 5000)) throw badRequest('Messages per batch must be between 1 and 5000');
    if (mode === 'custom' && !(delay >= 5 && delay <= 3600)) throw badRequest('Pause between batches must be between 5 seconds and 60 minutes');
    q.run('UPDATE wa_config SET pace_mode=?, pace_batch=?, pace_delay=?, pace_off_tier=? WHERE project_id=?', mode, batch >= 1 ? Math.min(batch, 5000) : null, delay >= 5 ? Math.min(delay, 3600) : null, off, pid);
    pacing.reset(pid);
    audit(ctx.user.id, pid, 'wa.pacing.save', { mode, batch, delay, off });
    return { whatsapp: waView(pid, ctx.project) };
  });

  /** Disconnect: forget the saved Meta credentials so another number/account can be set up. Chats, contacts and templates stay. */
  app.post('/api/settings/whatsapp/disconnect', inProject, perm('settings.manage'), (ctx) => {
    q.run(`UPDATE wa_config SET app_id=NULL, app_secret=NULL, access_token=NULL, business_account_id=NULL, phone_number_id=NULL, verify_token=?, status='not_configured', status_message='Disconnected', display_phone=NULL, verified_name=NULL, quality_rating=NULL, messaging_limit=NULL, webhook_verified_at=NULL, last_checked_at=NULL, updated_at=? WHERE project_id=?`, 'cox_' + rand(12), now(), ctx.project.id);
    audit(ctx.user.id, ctx.project.id, 'wa.config.disconnect', {});
    return { whatsapp: waView(ctx.project.id, ctx.project) };
  });

  /** Last webhook calls from Meta (verification handshakes, messages, statuses): helps debug setup. */
  app.get('/api/settings/whatsapp/events', inProject, perm('settings.manage'), (ctx) => ({
    events: q.all('SELECT kind, ok, summary, created_at FROM webhook_events WHERE project_id=? ORDER BY id DESC LIMIT 10', ctx.project.id),
  }));

  app.post('/api/settings/whatsapp/regenerate-verify-token', inProject, perm('settings.manage'), (ctx) => {
    q.run('UPDATE wa_config SET verify_token=?, webhook_verified_at=NULL WHERE project_id=?', 'cox_' + rand(12), ctx.project.id);
    return { whatsapp: waView(ctx.project.id, ctx.project) };
  });

  /** "Verify connection": runs each check and reports it, so the user can see exactly what is wrong. */
  app.post('/api/settings/whatsapp/test', inProject, perm('settings.manage'), async (ctx) => {
    const pid = ctx.project.id, cfg = getWa(pid);
    const checks = [];
    const has = (v) => !!v;
    checks.push({ name: 'Access Token saved', ok: has(cfg.access_token), message: has(cfg.access_token) ? '' : 'Add a permanent System User access token' });
    checks.push({ name: 'Phone Number ID saved', ok: has(cfg.phone_number_id), message: has(cfg.phone_number_id) ? '' : 'Copy it from WhatsApp → API Setup' });
    checks.push({ name: 'Messaging Account ID saved', ok: has(cfg.business_account_id), message: has(cfg.business_account_id) ? '' : 'Needed to sync/create templates' });
    checks.push({ name: 'App Secret saved', ok: has(cfg.app_secret), message: has(cfg.app_secret) ? '' : 'Needed to verify webhook signatures from Meta' });
    let info = null, status = 'error', message = '';
    if (checks.slice(0, 3).every((c) => c.ok)) {
      try {
        info = await wa.verifyConnection(cfg);
        checks.push({ name: 'Cloud API reachable & token valid', ok: true, message: info.mock ? 'Test mode (sandbox) — Meta was not contacted' : `${info.verified_name || ''} ${info.display_phone || ''}`.trim() });
        try { await wa.subscribeApp(cfg); checks.push({ name: 'App subscribed to WhatsApp Business Account', ok: true, message: '' }); }
        catch (e) { checks.push({ name: 'App subscribed to WhatsApp Business Account', ok: false, message: e.message }); }
        status = 'connected'; message = 'Connected';
      } catch (e) {
        checks.push({ name: 'Cloud API reachable & token valid', ok: false, message: e.message });
        message = e.message;
      }
    } else message = 'Missing required fields';
    checks.push({ name: 'Webhook verified by Meta', ok: !!cfg.webhook_verified_at, message: cfg.webhook_verified_at ? `Verified ${cfg.webhook_verified_at}` : 'Paste the Callback URL and Verify Token in Meta → WhatsApp → Configuration → Webhook, then click "Verify and save"', optional: true });
    q.run('UPDATE wa_config SET status=?, status_message=?, display_phone=?, verified_name=?, quality_rating=?, last_checked_at=? WHERE project_id=?', status, message, info?.display_phone ?? cfg.display_phone, info?.verified_name ?? cfg.verified_name, info?.quality_rating ?? cfg.quality_rating, now(), pid);
    limitAsked.delete(pid); await refreshLimit(pid);
    return { ok: status === 'connected', checks, whatsapp: waView(pid, ctx.project) };
  });

  /** Send a real or simulated test message to your own number. */
  app.post('/api/settings/whatsapp/send-test', inProject, perm('settings.manage'), async (ctx) => {
    required(ctx.body, ['to']);
    const cfg = getWa(ctx.project.id);
    if (cfg.status !== 'connected') throw badRequest('Verify the connection first');
    const phone = normalizePhone(ctx.body.to, ctx.project.default_country_code);
    if (!validPhone(phone)) throw badRequest('Enter a valid phone number with country code');
    const { contact } = upsertContact(ctx.project.id, phone, null, 'test');
    let res;
    try {
      res = ctx.body.use_hello_world === false && ctx.body.text
        ? await wa.sendText(cfg, phone, String(ctx.body.text).slice(0, 1000))
        : await wa.sendRaw(cfg, phone, { type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } });
    } catch (e) {
      q.run(`INSERT INTO messages(project_id,contact_id,phone,direction,type,body,template_name,status,source,error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ctx.project.id, contact.id, phone, 'out', 'template', 'hello_world', 'hello_world', 'failed', 'api', e.message, now(), now());
      throw e;
    }
    q.run(`INSERT INTO messages(project_id,contact_id,phone,direction,type,body,template_name,status,source,wa_message_id,sent_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, ctx.project.id, contact.id, phone, 'out', ctx.body.use_hello_world === false ? 'text' : 'template', ctx.body.use_hello_world === false ? ctx.body.text : 'hello_world', ctx.body.use_hello_world === false ? null : 'hello_world', 'sent', 'api', res.id, ctx.user.id, now(), now());
    return { ok: true, wa_message_id: res.id, note: res.mock ? 'Test mode: message simulated, not sent to WhatsApp' : 'Sent. Check the phone, then see Message Logs for delivery status.' };
  });

  /* ---------- Path B: Meta Tech Partner / Embedded Signup (activates when admin enables it) ---------- */
  app.post('/api/settings/whatsapp/embedded-signup', inProject, perm('settings.manage'), async (ctx) => {
    const s = getSettings();
    if (!(s.tech_partner_enabled && s.meta_app_id && s.meta_config_id && metaAppSecret()))
      throw new HttpError(409, 'Meta Tech Partner onboarding is not active yet. Use the direct Cloud API setup, or ask the platform admin to enable it.');
    required(ctx.body, ['code', 'waba_id', 'phone_number_id']);
    const url = new URL(`https://graph.facebook.com/${process.env.META_GRAPH_VERSION || 'v21.0'}/oauth/access_token`);
    url.searchParams.set('client_id', s.meta_app_id); url.searchParams.set('client_secret', metaAppSecret()); url.searchParams.set('code', ctx.body.code);
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new HttpError(502, `Meta token exchange failed: ${j.error?.message || r.statusText}`);
    q.run(`UPDATE wa_config SET mode='tech_partner', access_token=?, app_id=?, app_secret=?, business_account_id=?, phone_number_id=?, tp_status='onboarded', status='saved', status_message='Onboarded via Meta. Verify connection.', updated_at=? WHERE project_id=?`,
      encrypt(j.access_token), s.meta_app_id, encrypt(metaAppSecret()), digits(ctx.body.waba_id, 'WABA ID'), digits(ctx.body.phone_number_id, 'Phone Number ID'), now(), ctx.project.id);
    return { whatsapp: waView(ctx.project.id, ctx.project) };
  });

  /* ---------- AI chatbot (setup wizard) ---------- */
  const aiView = (pid) => {
    const c = { ...AI_DEFAULTS, ...getPS(pid, 'ai_bot', {}) };
    return { ...c, api_key: c.api_key ? mask(decrypt(c.api_key)) : '', has_key: !!c.api_key, fallbacks: (c.fallbacks || []).map((f) => ({ provider: f.provider, model: f.model, base_url: f.base_url || '', api_key: f.api_key ? mask(decrypt(f.api_key)) : '' })) };
  };
  app.get('/api/settings/ai', inProject, (ctx) => ({ config: aiView(ctx.project.id), providers: publicProviders(), roles: ROLES.map(({ prompt, ...r }) => r), industries: INDUSTRIES, tones: TONES, styles: STYLES }));
  const clean = (v, n) => String(v ?? '').trim().slice(0, n);
  app.put('/api/settings/ai', inProject, perm('settings.manage'), (ctx) => {
    const b = ctx.body, cur = { ...AI_DEFAULTS, ...getPS(ctx.project.id, 'ai_bot', {}) };
    const provider = b.provider ?? cur.provider;
    if (!providerByKey(provider)) throw badRequest('Unknown AI provider');
    if (b.base_url && !isHttpUrl(b.base_url)) throw badRequest('The API address must be a valid http(s) URL');
    const num = (v, lo, hi, d) => Math.min(hi, Math.max(lo, parseInt(v, 10) || d));
    const next = { ...cur, provider, model: clean(b.model ?? cur.model, 200), base_url: clean(b.base_url ?? cur.base_url, 300),
      bot_name: clean(b.bot_name ?? cur.bot_name, 60), role: ROLES.some((r) => r.key === (b.role ?? cur.role)) ? (b.role ?? cur.role) : 'general',
      audience: { gender: clean(b.audience?.gender ?? cur.audience?.gender, 30), age: clean(b.audience?.age ?? cur.audience?.age, 40) },
      business_name: clean(b.business_name ?? cur.business_name, 100), phone: clean(b.phone ?? cur.phone, 30), industry: clean(b.industry ?? cur.industry, 60), description: clean(b.description ?? cur.description, 1200),
      tone: TONES.includes(b.tone) ? b.tone : cur.tone, style: STYLES.includes(b.style) ? b.style : cur.style, human_tone: b.human_tone === undefined ? cur.human_tone : !!b.human_tone, website: clean(b.website ?? cur.website, 200),
      system_prompt: String(b.system_prompt ?? cur.system_prompt).slice(0, 6000), max_tokens: num(b.max_tokens ?? cur.max_tokens, 50, 1000, 300), handoff_keyword: clean(b.handoff_keyword ?? cur.handoff_keyword, 40),
      memory_minutes: [30, 60, 360, 1440].includes(+b.memory_minutes) ? +b.memory_minutes : cur.memory_minutes, memory_messages: num(b.memory_messages ?? cur.memory_messages, 1, 100, 20), rate_per_min: num(b.rate_per_min ?? cur.rate_per_min, 1, 60, 10),
      fallback_message: clean(b.fallback_message ?? cur.fallback_message, 500), step: num(b.step ?? cur.step, 1, 5, 1), validated: b.validated === undefined ? cur.validated : !!b.validated };
    if (b.provider && b.provider !== cur.provider && b.api_key === undefined) { next.api_key = ''; next.validated = false; } // a different provider needs its own key
    if (b.api_key !== undefined && !isMasked(b.api_key)) { next.api_key = b.api_key ? encrypt(String(b.api_key).trim()) : ''; if (b.validated === undefined) next.validated = false; }
    if (Array.isArray(b.fallbacks)) {
      next.fallbacks = b.fallbacks.slice(0, 3).filter((f) => providerByKey(f?.provider)).map((f, i) => {
        const old = (cur.fallbacks || [])[i];
        const keyIn = f.api_key === undefined || isMasked(f.api_key) ? old?.api_key || '' : f.api_key ? encrypt(String(f.api_key).trim()) : '';
        return { provider: f.provider, model: clean(f.model, 200), base_url: clean(f.base_url, 300), api_key: keyIn };
      });
    }
    next.enabled = !!(b.enabled ?? cur.enabled);
    if (next.enabled && !decrypt(next.api_key)) throw badRequest('Add and validate your API key before activating the chatbot');
    if (next.enabled && !next.model) throw badRequest('Choose a model before activating the chatbot');
    if (!next.system_prompt.trim() && next.business_name) next.system_prompt = generatePrompt(next);
    setPS(ctx.project.id, 'ai_bot', next);
    return { config: aiView(ctx.project.id) };
  });
  app.post('/api/settings/ai/validate', inProject, perm('settings.manage'), async (ctx) => {
    const cur = { ...AI_DEFAULTS, ...getPS(ctx.project.id, 'ai_bot', {}) };
    const provider = ctx.body.provider || cur.provider;
    const keyIn = ctx.body.api_key;
    const key = !keyIn || isMasked(keyIn) ? (provider === cur.provider && cur.api_key ? decrypt(cur.api_key) : '') : String(keyIn).trim();
    return validateKey({ provider, api_key: key, base_url: ctx.body.base_url ?? cur.base_url });
  });
  app.post('/api/settings/ai/generate-prompt', inProject, perm('settings.manage'), (ctx) => ({ prompt: generatePrompt({ ...AI_DEFAULTS, ...getPS(ctx.project.id, 'ai_bot', {}), ...ctx.body }) }));
  app.post('/api/settings/ai/test', inProject, perm('settings.manage'), async (ctx) => {
    const cfg = getAiConfig(ctx.project.id);
    const msgs = Array.isArray(ctx.body.messages) && ctx.body.messages.length ? ctx.body.messages.slice(-20).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 1000) })) : (required(ctx.body, ['message']), [{ role: 'user', content: String(ctx.body.message).slice(0, 1000) }]);
    return { reply: await aiReply(cfg, msgs) };
  });

  /* ---------- WhatsApp Automation (welcome / away / quick replies) ---------- */
  const autoDefault = { welcome: { enabled: false, text: 'Hi {{first_name}}! Thanks for contacting us. How can we help?' }, away: { enabled: false, text: 'We are away right now. We will reply when we are back.', hours: { tz: 'Asia/Kolkata', start: '10:00', end: '19:00', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] } }, quick_replies: [] };
  app.get('/api/settings/automation', inProject, (ctx) => ({ automation: { ...autoDefault, ...getPS(ctx.project.id, 'automation', {}) } }));
  app.put('/api/settings/automation', inProject, perm('flows.manage'), (ctx) => {
    const b = ctx.body;
    const out = { welcome: { enabled: !!b.welcome?.enabled, text: String(b.welcome?.text || '').slice(0, 1000) }, away: { enabled: !!b.away?.enabled, text: String(b.away?.text || '').slice(0, 1000), hours: { tz: b.away?.hours?.tz || 'Asia/Kolkata', start: b.away?.hours?.start || '10:00', end: b.away?.hours?.end || '19:00', days: (b.away?.hours?.days || []).filter((d) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(d)) } }, quick_replies: (b.quick_replies || []).filter((r) => r.title && r.text).map((r) => ({ title: String(r.title).slice(0, 40), text: String(r.text).slice(0, 1000) })).slice(0, 50) };
    if (out.welcome.enabled && !out.welcome.text) throw badRequest('Welcome message text is required');
    if (out.away.enabled && !out.away.text) throw badRequest('Away message text is required');
    try { new Intl.DateTimeFormat('en', { timeZone: out.away.hours.tz }); } catch { throw badRequest('Unknown time zone'); }
    setPS(ctx.project.id, 'automation', out);
    return { automation: out };
  });

  void getSettings; void handleInbound; void queueOut;
}
