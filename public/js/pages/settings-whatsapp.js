import { get, post, put } from '../api.js';
import { can, hooks } from '../state.js';
import { h, mount, icon, btn, input, select, field, pageHead, toast, openModal, confirmDialog, loading, statusBadge, badge, notice, copyField, tabs, fmtDateTime, cap } from '../ui.js';

let tab = 'cloud', lastResult = null;

export default async function render({ el }) {
  mount(el, loading());
  const [{ whatsapp: w }, { events }] = await Promise.all([get('/api/settings/whatsapp'), get('/api/settings/whatsapp/events')]);
  const ro = !can('settings.manage');
  const refresh = async () => { await hooks.reloadProject?.(); await render({ el }); };
  mount(el, pageHead({ title: 'WhatsApp Configuration', subtitle: 'Connect a WhatsApp Business number. Use the direct Cloud API now; Meta Tech Partner onboarding switches on later without any data migration.', tutorial: 'settings-whatsapp' }),
    w.test_mode ? notice('warn', h('b', {}, 'Sandbox connection. '), 'This project uses a test access token (starts with MOCK), so messages are simulated and never reach WhatsApp. Replace the token with your real one to go live.') : null, w.test_mode ? h('div', { class: 'mb' }) : null,
    tabs([['cloud', 'Path A: Direct Cloud API'], ['partner', 'Path B: Meta Tech Partner']], tab, (t) => { tab = t; render({ el }); }),
    tab === 'cloud' ? cloudTab(w, events, ro, refresh) : partnerTab(w, ro, refresh),
    h('div', { class: 'mt' }), pacingCard(w, ro, refresh));
}

/* Smart sending: campaigns go out in small batches with a pause, until the number's limit grows */
const OFF_TIERS = [['TIER_2K', '2,000 customers / 24h'], ['TIER_10K', '10,000 customers / 24h'], ['TIER_100K', '1,00,000 customers / 24h'], ['TIER_UNLIMITED', 'Unlimited'], ['NEVER', 'Never (always keep it on)']];
function pacingCard(w, ro, refresh) {
  const p = w.pacing, m = { mode: p.mode, batch: p.batch, delay: p.delay, off_tier: p.off_tier };
  const now = p.now || {};
  const status = now.on ? badge(`ON: ${now.batch} messages every ${now.delay >= 60 ? `${Math.round((now.delay / 60) * 10) / 10} min` : `${now.delay} sec`} (about ${now.per_min}/min)`, 'ok')
    : badge(now.reason === 'warmed' ? 'Switched off automatically: your number is warmed up' : 'OFF', now.reason === 'warmed' ? 'info' : '');
  const custom = h('div', { class: 'grid g3 mt' }, field('Messages per batch', input({ type: 'number', min: 1, max: 5000, value: m.batch, disabled: ro, onInput: (e) => (m.batch = e.target.value) })), field('Pause between batches (seconds)', input({ type: 'number', min: 5, max: 3600, value: m.delay, disabled: ro, onInput: (e) => (m.delay = e.target.value) })), h('div'));
  const showCustom = () => { custom.style.display = m.mode === 'custom' ? '' : 'none'; };
  showCustom();
  return h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Smart sending (rate-limit protection)'), status),
    h('div', { class: 'card-b' },
      h('p', { class: 'muted small' }, 'New or low-limit numbers (like 250 per day) get a “rate limit” error if a campaign goes out all at once. With this on, campaign messages are sent in small batches with a pause in between, and the campaign continues until everyone is done. Chat replies and automations are never slowed down.'),
      h('div', { class: 'grid g2 mt' },
        field('Mode', select([['auto', 'Auto: pick batch size and pause from my Meta limit'], ['custom', 'Custom: I choose batch size and pause'], ['off', 'Off: send everything at once']], m.mode, { disabled: ro, onChange: (e) => { m.mode = e.target.value; showCustom(); } })),
        field('Switch off automatically when my limit reaches', select(OFF_TIERS, m.off_tier, { disabled: ro, onChange: (e) => (m.off_tier = e.target.value) }), { hint: 'Once your number is warmed up and Meta raises the limit, batching stops by itself.' })),
      custom,
      h('div', { class: 'small muted mt' }, `Your Meta limit now: ${w.messaging_limit ? limitText(w.messaging_limit) : 'not known yet (treated like a new 250 number)'}. Auto uses about 50 messages / 3 min for 250, 100 / 2 min for 1K, 150 / 1.5 min for 2K.`),
      !ro ? h('div', { class: 'mt' }, btn('Save', { kind: 'primary', onClick: async () => { await put('/api/settings/pacing', m); toast('Smart sending saved', 'ok'); refresh(); } })) : null));
}

function statusPanel(w) {
  const kind = { connected: 'ok', error: 'bad', saved: 'warn', not_configured: '' }[w.status];
  return h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Connection status'), statusBadge(w.status)),
    h('div', { class: 'card-b' }, h('dl', { class: 'kv' }, h('dt', {}, 'Mode'), h('dd', {}, w.mode === 'tech_partner' ? 'Meta Tech Partner' : 'Direct Cloud API'), h('dt', {}, 'Number'), h('dd', {}, w.display_phone || '—'), h('dt', {}, 'Business name'), h('dd', {}, w.verified_name || '—'), h('dt', {}, 'Message limit'), h('dd', {}, w.messaging_limit ? badge(limitText(w.messaging_limit), 'info') : '—', h('div', { class: 'small muted' }, `Used in last 24h: ${w.used_24h || 0}${limitNum(w.messaging_limit) ? ` of ${limitNum(w.messaging_limit).toLocaleString('en-IN')}` : ''}`)), h('dt', {}, 'Quality'), h('dd', {}, w.quality_rating ? badge(w.quality_rating, w.quality_rating === 'GREEN' ? 'ok' : 'warn') : '—'),
      h('dt', {}, 'Webhook'), h('dd', {}, w.webhook_verified_at ? badge(`Verified ${fmtDateTime(w.webhook_verified_at)}`, 'ok') : badge('Not verified yet', 'warn')), h('dt', {}, 'Last check'), h('dd', {}, fmtDateTime(w.last_checked_at))),
      w.business_account_id ? h('div', { class: 'mt' }, h('a', { class: 'btn', href: `https://business.facebook.com/latest/whatsapp_manager/phone_numbers/?asset_id=${encodeURIComponent(w.business_account_id)}`, target: '_blank', rel: 'noopener noreferrer' }, 'Change display name on Meta →'), h('div', { class: 'small muted', style: { marginTop: '6px' } }, 'Opens WhatsApp Manager → Phone numbers. Click your number → Profile → Display name.')) : null,
      w.status_message && w.status !== 'connected' ? h('div', { class: `notice ${kind === 'bad' ? 'bad' : 'info'} mt` }, icon('info'), w.status_message) : null));
}

/* Meta's tier names -> numbers: customers you can start a chat with in 24 hours */
const LIMITS = { TIER_50: 50, TIER_250: 250, TIER_1K: 1000, TIER_2K: 2000, TIER_10K: 10000, TIER_100K: 100000 };
const limitNum = (t) => LIMITS[t] || 0;
const limitText = (t) => (LIMITS[t] ? `${LIMITS[t].toLocaleString('en-IN')} / 24 hours` : t === 'TIER_UNLIMITED' ? 'Unlimited' : t === 'TIER_NOT_SET' ? 'Not set yet' : t);

function cloudTab(w, events, ro, refresh) {
  const v = { app_id: w.app_id, app_secret: w.app_secret, access_token: w.access_token, business_account_id: w.business_account_id, phone_number_id: w.phone_number_id, verify_token: w.verify_token };
  const f = (key, label, hint, opts = {}) => field(label, input({ value: v[key], placeholder: opts.ph, type: opts.secret ? 'password' : 'text', autocomplete: 'off', disabled: ro, inputmode: opts.numeric ? 'numeric' : undefined, onInput: (e) => (v[key] = e.target.value) }), { hint });
  const results = h('div');
  const save = async () => { await put('/api/settings/whatsapp', v); toast('Saved. Now click “Verify connection”.', 'ok'); refresh(); };
  const drawResults = (r) => mount(results, h('div', { class: 'card mt' }, h('div', { class: 'card-h' }, h('h3', {}, r.ok ? 'Connected' : 'Connection problems found')), h('div', { class: 'card-b check-list' }, r.checks.map((c) => h('div', {}, h('span', { class: `tick ${c.ok ? 'done' : ''}`, style: !c.ok && !c.optional ? { borderColor: 'var(--bad)' } : {} }, c.ok ? icon('check', 'sm') : null), h('div', {}, h('b', {}, c.name), c.message ? h('div', { class: `small ${c.ok ? 'muted' : ''}`, style: c.ok ? {} : { color: c.optional ? 'var(--warn)' : 'var(--bad)' } }, c.message) : null))))));
  if (lastResult && lastResult.pid === w.project.id) drawResults(lastResult);
  const verify = async () => {
    await put('/api/settings/whatsapp', v);
    const r = await post('/api/settings/whatsapp/test');
    lastResult = { ...r, pid: w.project.id };
    toast(r.ok ? 'WhatsApp connected' : 'Some checks failed. See details below.', r.ok ? 'ok' : 'err');
    await refresh();
  };
  const sendTest = () => {
    const to = input({ placeholder: 'Your own number with country code, e.g. 919876543210' });
    openModal({ title: 'Send a test message', body: h('div', {}, notice('info', w.test_mode ? 'Sandbox: the message is simulated.' : 'Sends Meta\'s built-in “hello_world” template, which works on every new WhatsApp Business Account (no 24-hour window needed). Check Message Logs for delivery status.'), h('div', { class: 'mt' }), field('Send to', to)),
      actions: [{ label: 'Cancel' }, { label: 'Send test', primary: true, onClick: async () => { const r = await post('/api/settings/whatsapp/send-test', { to: to.value }); toast(r.note, 'ok'); } }] });
  };
  const steps = [
    ['Create a Facebook Developer account & app', h('span', {}, 'Go to ', h('a', { href: 'https://developers.facebook.com/apps/', target: '_blank', rel: 'noopener noreferrer' }, 'developers.facebook.com/apps'), ', log in with Facebook, click ', h('b', {}, 'Create App'), ' → use case “Other” → type ', h('b', {}, 'Business'), ' → add the ', h('b', {}, 'WhatsApp'), ' product.')],
    ['Copy your IDs', h('span', {}, 'Open ', h('b', {}, 'WhatsApp → API Setup'), '. Copy the ', h('b', {}, 'Phone Number ID'), ' and the ', h('b', {}, 'Messaging Account ID'), '. Add and verify the phone number you want to use there.')],
    ['Copy App ID and App Secret', h('span', {}, 'Open ', h('b', {}, 'App settings → Basic'), ' and copy the App ID and App Secret (click Show).')],
    ['Create a permanent access token', h('span', {}, 'In ', h('a', { href: 'https://business.facebook.com/settings/system-users', target: '_blank', rel: 'noopener noreferrer' }, 'Business Settings → System users'), ' add a system user (Admin), assign your app and WhatsApp account with full control, then ', h('b', {}, 'Generate token'), ' with the permissions ', h('code', {}, 'whatsapp_business_messaging'), ' and ', h('code', {}, 'whatsapp_business_management'), '. The temporary token on API Setup expires in 24 hours.')],
    ['Connect the webhook', h('span', {}, 'In ', h('b', {}, 'WhatsApp → Configuration → Webhook'), ' paste the Callback URL and Verify Token shown on this page, click ', h('b', {}, 'Verify and save'), ', then subscribe to the ', h('code', {}, 'messages'), ' field. Incoming messages and delivery receipts need this.')],
  ];
  return h('div', { class: 'split' }, h('div', { class: 'col gap-16' },
    h('div', { class: 'card' }, h('div', { class: 'card-h band' }, h('h2', {}, 'Connect WhatsApp Business API: Cloud API credentials')), h('div', { class: 'card-b' },
      h('div', { class: 'grid g2' }, f('app_id', 'App ID', 'App settings → Basic', { numeric: true, ph: '123456789012345' }), f('app_secret', 'App Secret', 'Stored encrypted. Used to verify that webhooks really come from Meta.', { secret: true })),
      f('access_token', 'Access Token', 'Permanent system-user token. Stored encrypted, never shown again after saving.', { secret: true, ph: 'EAAG…' }),
      h('div', { class: 'grid g2' }, f('business_account_id', 'Messaging Account ID', 'Needed to sync and create templates', { numeric: true }), f('phone_number_id', 'Phone Number ID', 'WhatsApp → API Setup', { numeric: true })),
      h('div', { class: 'field' }, h('label', {}, 'Webhook Callback URL'), copyField(w.callback_url), h('div', { class: 'hint' }, 'Must be a public HTTPS address in production. Set PUBLIC_URL on the server.')),
      f('verify_token', 'Webhook Verify Token', 'Any string you choose; paste the same value in Meta. Changing it needs re-verification in Meta.'),
      !ro ? h('div', { class: 'row wrap' }, btn('Save', { kind: 'primary', icon: 'check', onClick: save }), btn('Verify connection', { icon: 'zap', onClick: verify }), btn('Send test message', { icon: 'send', disabled: w.status !== 'connected', onClick: sendTest }),
        w.status !== 'not_configured' || w.phone_number_id ? btn('Disconnect', { size: 'sm', kind: 'ghost', icon: 'x', onClick: async () => { if (await confirmDialog({ title: 'Disconnect this WhatsApp number?', message: 'The saved Meta credentials are removed so you can connect a different number or account. Your chats, contacts and templates are kept. Messages cannot be sent until you connect again.', confirmLabel: 'Disconnect' })) { await post('/api/settings/whatsapp/disconnect'); toast('Disconnected. Enter the new credentials.', 'ok'); refresh(); } } }) : null,
        btn('New verify token', { size: 'sm', kind: 'ghost', onClick: async () => { if (await confirmDialog({ title: 'Generate a new verify token?', message: 'You will have to paste it into Meta and verify the webhook again.', confirmLabel: 'Generate' })) { await post('/api/settings/whatsapp/regenerate-verify-token'); refresh(); } } })) : notice('info', 'Only people with the “settings.manage” permission can change these.'), results)),
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Recent webhook activity')), events.length ? h('table', { class: 't' }, h('tbody', {}, events.map((e) => h('tr', {}, h('td', { class: 'muted nowrap' }, fmtDateTime(e.created_at)), h('td', {}, cap(e.kind)), h('td', {}, e.ok ? badge('OK', 'ok') : badge('Rejected', 'bad')), h('td', { class: 'small' }, e.summary))))) : h('div', { class: 'card-b muted' }, 'No webhook calls received yet. After you verify the webhook in Meta, handshakes and incoming messages are listed here.'))),
    h('div', { class: 'col gap-16' }, statusPanel(w), h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Setup guide')), h('div', { class: 'card-b' }, steps.map(([t, body], i) => h('div', { class: 'step-card' }, h('span', { class: 'no' }, i + 1), h('div', {}, h('b', {}, t), h('div', { class: 'small', style: { marginTop: '2px' } }, body))))))));
}

function partnerTab(w, ro, refresh) {
  const tp = w.tech_partner;
  const connect = async () => {
    if (!window.FB) await new Promise((res, rej) => { window.fbAsyncInit = res; const s = h('script', { src: 'https://connect.facebook.net/en_US/sdk.js', async: true, onError: () => rej(new Error('Could not load the Facebook SDK')) }); document.body.append(s); });
    window.FB.init({ appId: tp.meta_app_id, autoLogAppEvents: true, xfbml: false, version: 'v21.0' });
    let session = null;
    const onMsg = (e) => { if (!/facebook\.com$/.test(new URL(e.origin).hostname)) return; try { const d = JSON.parse(e.data); if (d.type === 'WA_EMBEDDED_SIGNUP' && d.event === 'FINISH') session = d.data; } catch { /* not ours */ } };
    window.addEventListener('message', onMsg);
    const code = await new Promise((res) => window.FB.login((r) => res(r.authResponse?.code), { config_id: tp.config_id, response_type: 'code', override_default_response_type: true, extras: { setup: {}, featureType: '', sessionInfoVersion: '3' } }));
    window.removeEventListener('message', onMsg);
    if (!code || !session) throw new Error('Onboarding was cancelled or did not finish');
    await post('/api/settings/whatsapp/embedded-signup', { code, waba_id: session.waba_id, phone_number_id: session.phone_number_id });
    toast('Number onboarded. Click “Verify connection” on the Direct tab to confirm.', 'ok'); refresh();
  };
  return h('div', { class: 'split' }, h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Meta Tech Partner (Embedded Signup)'), badge(tp.available ? 'Active' : 'Not active yet', tp.available ? 'ok' : 'warn')),
    h('div', { class: 'card-b' }, h('p', {}, 'Once Meta approves Code of X as a Tech Partner, customers can onboard their WhatsApp number in one pop-up (log in with Facebook, pick or create a business account, verify the number). No tokens to copy.'),
      tp.available ? [notice('ok', 'Tech Partner onboarding is enabled for this platform.'), h('div', { class: 'mt' }, btn('Connect with Facebook', { kind: 'primary', icon: 'facebook', disabled: ro, onClick: connect }))] :
        [notice('warn', h('b', {}, 'Not enabled on this platform yet. '), 'It switches on when the platform admin turns on “Meta Tech Partner” in Admin → General & Branding and the server has the Meta app credentials. Until then, use Path A (Direct Cloud API). Everything you set up there keeps working afterwards.'),
          h('div', { class: 'lbl mt' }, 'Server-side checklist (for the platform admin)'), h('ol', { class: 'small', style: { paddingLeft: '18px' } }, h('li', {}, 'Meta app is approved as Tech Partner and has an Embedded Signup configuration.'), h('li', {}, 'Admin → General: set App ID, App Secret and Configuration ID, tick “Enable Tech Partner onboarding”.'))],
      h('div', { class: 'mt' }, tp.status !== 'not_enabled' ? badge(`This project: ${cap(tp.status)}`, 'info') : null))), statusPanel(w));
}
