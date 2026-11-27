import { q } from '../lib/db.js';
import { inProject, perm } from '../lib/auth.js';
import { encrypt, mask, decrypt } from '../lib/crypto.js';
import { now, badRequest, parseJson, rand, normalizePhone, validPhone, required, HttpError, isHttpUrl } from '../lib/util.js';
import { getSettings, getWa, getPS, setPS, publicUrl, audit } from '../lib/core.js';
import * as wa from '../lib/wa.js';
import { aiReply, AI_DEFAULTS } from '../lib/ai.js';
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
    callback_url: `${publicUrl()}/webhooks/whatsapp/${pid}`, test_mode: wa.isMock(c),
    tech_partner: { available: !!(s.tech_partner_enabled && s.meta_app_id && s.meta_config_id && process.env.META_APP_SECRET), status: c.tp_status, meta_app_id: s.meta_app_id, config_id: s.meta_config_id },
    project: { id: project.id, name: project.name },
  };
}

export default function (app) {
  /* ---------- WhatsApp configuration (Path A: direct Cloud API) ---------- */
  app.get('/api/settings/whatsapp', inProject, (ctx) => ({ whatsapp: waView(ctx.project.id, ctx.project) }));

  app.put('/api/settings/whatsapp', inProject, perm('settings.manage'), (ctx) => {
    const b = ctx.body, pid = ctx.project.id;
    const cur = q.get('SELECT * FROM wa_config WHERE project_id=?', pid);
    const upd = {
      app_id: digits(b.app_id, 'WhatsApp App ID'), business_account_id: digits(b.business_account_id, 'Business Account ID'), phone_number_id: digits(b.phone_number_id, 'Phone Number ID'),
    };
    if (b.verify_token !== undefined && String(b.verify_token).length < 6) throw badRequest('Webhook Verify Token must be at least 6 characters');
    const appSecret = b.app_secret === undefined || isMasked(b.app_secret) ? cur.app_secret : encrypt(String(b.app_secret).trim());
    const token = b.access_token === undefined || isMasked(b.access_token) ? cur.access_token : encrypt(String(b.access_token).trim());
    const credsChanged = token !== cur.access_token || upd.phone_number_id !== (cur.phone_number_id || '') || upd.business_account_id !== (cur.business_account_id || '');
    const complete = !!(decrypt(token) && upd.phone_number_id && upd.business_account_id);
    q.run(`UPDATE wa_config SET mode='cloud_api', app_id=?, app_secret=?, access_token=?, business_account_id=?, phone_number_id=?, verify_token=?, status=?, status_message=?, updated_at=? WHERE project_id=?`,
      upd.app_id, appSecret, token, upd.business_account_id, upd.phone_number_id, b.verify_token ?? cur.verify_token,
      !complete ? 'not_configured' : credsChanged ? 'saved' : cur.status, !complete ? 'Fill all required fields' : credsChanged ? 'Saved. Click "Verify connection" to test.' : cur.status_message, now(), pid);
    audit(ctx.user.id, pid, 'wa.config.save', { phone_number_id: upd.phone_number_id });
    return { whatsapp: waView(pid, ctx.project) };
  });

  /** Last webhook calls from Meta (verification handshakes, messages, statuses): helps debug setup. */
  app.get('/api/settings/whatsapp/events', inProject, perm('settings.manage'), (ctx) => ({
    events: q.all('SELECT kind, ok, summary, created_at FROM webhook_events WHERE project_id=? ORDER BY id DESC LIMIT 10', ctx.project.id),
  }));

  app.post('/api/settings/whatsapp/regenerate-verify-token', inProject, perm('settings.manage'), (ctx) => {
    q.run('UPDATE wa_config SET verify_token=?, webhook_verified_at=NULL WHERE project_id=?', 'bsa_' + rand(12), ctx.project.id);
    return { whatsapp: waView(ctx.project.id, ctx.project) };
  });

  /** "Verify connection": runs each check and reports it, so the user can see exactly what is wrong. */
  app.post('/api/settings/whatsapp/test', inProject, perm('settings.manage'), async (ctx) => {
    const pid = ctx.project.id, cfg = getWa(pid);
    const checks = [];
    const has = (v) => !!v;
    checks.push({ name: 'Access Token saved', ok: has(cfg.access_token), message: has(cfg.access_token) ? '' : 'Add a permanent System User access token' });
    checks.push({ name: 'Phone Number ID saved', ok: has(cfg.phone_number_id), message: has(cfg.phone_number_id) ? '' : 'Copy it from WhatsApp → API Setup' });
    checks.push({ name: 'Business Account ID saved', ok: has(cfg.business_account_id), message: has(cfg.business_account_id) ? '' : 'Needed to sync/create templates' });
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
    if (!(s.tech_partner_enabled && s.meta_app_id && s.meta_config_id && process.env.META_APP_SECRET))
      throw new HttpError(409, 'Meta Tech Partner onboarding is not active yet. Use the direct Cloud API setup, or ask the platform admin to enable it.');
    required(ctx.body, ['code', 'waba_id', 'phone_number_id']);
    const url = new URL(`https://graph.facebook.com/${process.env.META_GRAPH_VERSION || 'v21.0'}/oauth/access_token`);
    url.searchParams.set('client_id', s.meta_app_id); url.searchParams.set('client_secret', process.env.META_APP_SECRET); url.searchParams.set('code', ctx.body.code);
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new HttpError(502, `Meta token exchange failed: ${j.error?.message || r.statusText}`);
    q.run(`UPDATE wa_config SET mode='tech_partner', access_token=?, app_id=?, app_secret=?, business_account_id=?, phone_number_id=?, tp_status='onboarded', status='saved', status_message='Onboarded via Meta. Verify connection.', updated_at=? WHERE project_id=?`,
      encrypt(j.access_token), s.meta_app_id, encrypt(process.env.META_APP_SECRET), digits(ctx.body.waba_id, 'WABA ID'), digits(ctx.body.phone_number_id, 'Phone Number ID'), now(), ctx.project.id);
    return { whatsapp: waView(ctx.project.id, ctx.project) };
  });

  /* ---------- AI bot ---------- */
  const aiView = (pid) => { const c = { ...AI_DEFAULTS, ...getPS(pid, 'ai_bot', {}) }; return { ...c, api_key: mask(c.api_key) }; };
  app.get('/api/settings/ai', inProject, (ctx) => ({ config: aiView(ctx.project.id), providers: [{ key: 'anthropic', label: 'Anthropic Claude', models: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'] }, { key: 'openai', label: 'OpenAI-compatible', models: ['gpt-4o-mini', 'gpt-4o'] }] }));
  app.put('/api/settings/ai', inProject, perm('settings.manage'), (ctx) => {
    const b = ctx.body, cur = { ...AI_DEFAULTS, ...getPS(ctx.project.id, 'ai_bot', {}) };
    if (!['anthropic', 'openai'].includes(b.provider ?? cur.provider)) throw badRequest('Unknown provider');
    if (b.base_url && !isHttpUrl(b.base_url)) throw badRequest('Base URL must be a valid http(s) URL');
    const next = { ...cur, enabled: !!(b.enabled ?? cur.enabled), provider: b.provider ?? cur.provider, model: String(b.model || cur.model).trim(), base_url: b.base_url ?? cur.base_url, system_prompt: String(b.system_prompt ?? cur.system_prompt).slice(0, 4000), max_tokens: Math.min(1000, Math.max(50, parseInt(b.max_tokens ?? cur.max_tokens, 10) || 300)), handoff_keyword: b.handoff_keyword ?? cur.handoff_keyword, business_name: b.business_name ?? cur.business_name };
    if (b.api_key !== undefined && !isMasked(b.api_key)) next.api_key = b.api_key ? encrypt(String(b.api_key).trim()) : '';
    if (next.enabled && !decrypt(next.api_key)) throw badRequest('Add an API key before enabling the AI bot');
    setPS(ctx.project.id, 'ai_bot', next);
    return { config: aiView(ctx.project.id) };
  });
  app.post('/api/settings/ai/test', inProject, perm('settings.manage'), async (ctx) => {
    required(ctx.body, ['message']);
    const cfg = getAiConfig(ctx.project.id);
    return { reply: await aiReply(cfg, [{ role: 'user', content: String(ctx.body.message).slice(0, 1000) }]) };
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
