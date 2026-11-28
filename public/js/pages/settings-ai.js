import { get, post, put } from '../api.js';
import { can } from '../state.js';
import { h, mount, icon, btn, input, textarea, select, field, pageHead, toast, loading, notice, toggle } from '../ui.js';

const STEPS = [['basic', 'Basic Info', 'Enter your bot name'], ['ai', 'Choose AI', 'Select provider & model'], ['persona', 'Personality', 'Teach your AI how to behave'], ['memory', 'Memory & Replies', 'Set memory & reply format'], ['review', 'Review & Activate', 'Check and switch it on']];
const AGES = ['Teens (13–17)', 'Young Adults (18–25)', 'Adults (26–35)', 'Middle Age (36–50)', 'Senior (50+)'];
const GENDERS = ['Male', 'Female', 'Children', 'All Genders'];
const MEMORY = [[30, '30 min', 'Short conversations'], [60, '1 hour', 'Standard support'], [360, '6 hours', 'Extended sessions'], [1440, '24 hours', 'Day-long context']];
const FILTERS = [['all', 'All'], ['free', 'Free'], ['fast', 'Fast'], ['open', 'Open Source'], ['paid', 'Paid']];

export default async function render({ el }) {
  const root = h('div');
  mount(el, pageHead({ title: 'AI Chatbot', subtitle: 'Your own AI assistant that answers customers on WhatsApp when no flow or rule matches. Set it up in 5 short steps.', tutorial: 'settings-ai' }), root);
  mount(root, loading());
  const data = await get('/api/settings/ai');
  const { providers, roles, industries, tones, styles } = data;
  const ro = !can('settings.manage');
  let m = data.config, step = Math.min(5, Math.max(1, m.step || 1));
  const st = { filter: 'all', picking: !m.has_key, models: null, modelsFor: null, keyInput: '', validating: false, saved: 'All changes saved', sim: [], simBusy: false, tab: 'setup' };
  const prov = () => providers.find((p) => p.key === m.provider) || providers[0];
  const done = { 1: () => !!m.bot_name, 2: () => !!(m.has_key && m.model), 3: () => !!m.system_prompt, 4: () => (m.step || 1) > 4, 5: () => !!m.enabled };
  const ready = (n) => (n === 5 ? [1, 2, 3, 4].every((i) => done[i]()) : true);

  /* ---------- saving ---------- */
  async function save(patch = {}, { quiet = true } = {}) {
    st.saved = 'Saving…'; paintStatus();
    try {
      const r = await put('/api/settings/ai', { ...m, ...patch, api_key: patch.api_key });
      m = r.config; st.saved = 'All changes saved'; paintStatus();
      if (!quiet) toast('Saved', 'ok');
      return true;
    } catch (e) { st.saved = 'Could not save'; paintStatus(); toast(e.message, 'err'); return false; }
  }
  const statusEl = h('span', { class: 'aiw-saved' });
  const paintStatus = () => { statusEl.textContent = st.saved; statusEl.classList.toggle('err', /Could not/.test(st.saved)); };

  /* ---------- left: steps ---------- */
  function stepList() {
    return h('div', { class: 'aiw-steps card' }, STEPS.map(([k, label, sub], i) => {
      const n = i + 1, ok = n < 5 ? done[n]() && n !== step : done[5](), locked = n === 5 && !ready(5), now = n === step;
      const subText = n === 1 && m.bot_name ? `${m.bot_name}${m.role ? ` · ${(roles.find((r) => r.key === m.role) || {}).name || ''}` : ''}` : n === 2 && m.model ? `${prov().name} · ${m.model}` : n === 3 && m.system_prompt ? m.system_prompt.slice(0, 34) + '…' : n === 4 && done[4]() ? `${(MEMORY.find((x) => x[0] === m.memory_minutes) || [0, `${m.memory_minutes} min`])[1]} · ${m.memory_messages} msgs · Text` : sub;
      return h('button', { type: 'button', class: `aiw-step${now ? ' now' : ''}${locked ? ' locked' : ''}`, disabled: locked, onClick: () => { step = n; draw(); } },
        h('span', { class: `aiw-dot${ok ? ' ok' : ''}` }, ok ? icon('check', 'sm') : locked ? icon('lock', 'sm') : String(n)), h('span', { class: 'grow' }, h('b', {}, label), h('small', {}, subText)), h('span', { class: `aiw-pill ${now ? 'now' : ok ? 'ok' : locked ? '' : 'pending'}` }, now ? 'Now' : ok ? 'Done' : locked ? '' : 'Pending'));
    }), h('div', { class: 'aiw-auto' }, h('i', {}), 'Auto-saving enabled'));
  }

  /* ---------- step 1 ---------- */
  function stepBasic() {
    const name = input({ value: m.bot_name || '', placeholder: 'e.g. My Support Bot', maxlength: 60, disabled: ro, onInput: () => { m.bot_name = name.value; const b = root.querySelector('.aiw-navr .btn.primary'); if (b) b.disabled = !name.value.trim(); const hnt = root.querySelector('.aiw-hint'); if (hnt) hnt.style.display = name.value.trim() ? 'none' : ''; } });
    const roleBox = h('div', { class: 'aiw-roles' }, roles.map((r) => h('button', { type: 'button', class: `aiw-role${m.role === r.key ? ' on' : ''}`, disabled: ro, onClick: () => { m.role = r.key; m.system_prompt = ''; draw(); } }, h('b', {}, r.name), h('span', {}, r.hint))));
    const chips = (list, key) => h('div', { class: 'aiw-chips' }, list.map((x) => h('button', { type: 'button', class: `aiw-chip${m.audience?.[key] === x ? ' on' : ''}`, disabled: ro, onClick: () => { m.audience = { ...m.audience, [key]: m.audience?.[key] === x ? '' : x }; m.system_prompt = ''; draw(); } }, x)));
    return panel('Basic Info', 'Give your chatbot a name and choose what it does',
      field('Bot Name', name), h('div', { class: 'field' }, h('label', {}, 'What will your chatbot do? ', h('span', { class: 'muted small' }, '(optional)')), h('div', { class: 'small muted', style: { marginBottom: '8px' } }, 'Choose a role: your AI personality in Step 3 is set up for it automatically'), roleBox),
      h('div', { class: 'field' }, h('label', {}, 'Who are your customers?'), h('div', { class: 'small muted', style: { marginBottom: '8px' } }, 'Optional: helps your AI speak in the right tone for your audience'), h('div', { class: 'aiw-cap' }, 'GENDER'), chips(GENDERS, 'gender'), h('div', { class: 'aiw-cap' }, 'AGE GROUP'), chips(AGES, 'age')),
      nav(null, { label: 'Choose AI', disabled: !m.bot_name?.trim(), hint: m.bot_name?.trim() ? '' : 'Enter a bot name to continue', next: async () => { if (await save({ bot_name: m.bot_name.trim(), role: m.role, audience: m.audience, step: Math.max(m.step || 1, 2) })) { step = 2; draw(); } } }));
  }

  /* ---------- step 2 ---------- */
  const logo = (p, size = 44) => (p.logo ? h('span', { class: 'aiw-logo', style: { width: `${size}px`, height: `${size}px` } }, h('img', { src: p.logo, alt: '' })) : h('span', { class: 'aiw-logo', style: { width: `${size}px`, height: `${size}px`, background: p.color, color: '#fff' } }, p.initial));
  const tags = (p) => h('div', { class: 'aiw-tags' }, p.free ? h('span', { class: 'aiw-tag free' }, icon('gift', 'sm'), 'FREE') : h('span', { class: 'aiw-tag paid' }, 'PAID'), p.fast ? h('span', { class: 'aiw-tag fast' }, icon('zap', 'sm'), 'Fast') : null, p.open ? h('span', { class: 'aiw-tag open' }, 'Open source') : null);
  function providerGrid() {
    const match = (p) => st.filter === 'all' || (st.filter === 'free' && p.free) || (st.filter === 'fast' && p.fast) || (st.filter === 'open' && p.open) || (st.filter === 'paid' && !p.free);
    const card = (p) => h('button', { type: 'button', class: `aiw-prov${m.provider === p.key ? ' on' : ''}`, disabled: ro, onClick: async () => { if (m.provider !== p.key) { m.provider = p.key; m.model = ''; m.has_key = false; m.api_key = ''; st.models = null; st.modelsFor = null; st.keyInput = ''; } st.picking = false; draw(); } }, logo(p), h('span', { class: 'grow' }, h('b', {}, p.name), h('small', {}, p.tagline), tags(p)), h('span', { class: 'aiw-radio' }));
    const rec = providers.filter((p) => p.recommended && match(p)), more = providers.filter((p) => !p.recommended && match(p));
    return h('div', {}, h('h3', { style: { margin: '0 0 4px' } }, 'Which AI do you want to use?'), h('p', { class: 'muted', style: { margin: '0 0 14px' } }, 'Don’t worry, you can always change this later. We recommend starting with a free one.'),
      h('div', { class: 'aiw-chips' }, FILTERS.map(([k, l]) => h('button', { type: 'button', class: `aiw-chip${st.filter === k ? ' on' : ''}`, onClick: () => { st.filter = k; draw(); } }, l))),
      rec.length ? [h('div', { class: 'aiw-cap' }, 'RECOMMENDED: FREE TO START'), h('div', { class: 'aiw-grid' }, rec.map(card))] : null,
      more.length ? [h('div', { class: 'aiw-cap' }, 'MORE PROVIDERS'), h('div', { class: 'aiw-grid' }, more.map(card))] : null,
      !rec.length && !more.length ? h('div', { class: 'muted' }, 'No providers match this filter.') : null);
  }
  async function loadModels(useSaved) {
    st.validating = true; draw();
    try {
      const r = await post('/api/settings/ai/validate', { provider: m.provider, api_key: useSaved ? undefined : st.keyInput, base_url: m.base_url });
      st.models = r.models; st.modelsFor = m.provider;
      if (!useSaved) { await save({ provider: m.provider, api_key: st.keyInput, base_url: m.base_url, validated: true }); st.keyInput = ''; toast('API key is valid', 'ok'); }
      if (!m.model) { const first = r.models.find((x) => x.free) || r.models[0]; if (first) m.model = first.id; }
    } catch (e) { st.models = null; toast(e.message, 'err'); }
    st.validating = false; draw();
  }
  function stepAi() {
    if (st.picking) return panel('Choose AI', 'Pick an AI provider, enter your API key, and choose a model', providerGrid(), nav(1));
    const p = prov(), saved = m.has_key && st.modelsFor !== m.provider && !st.keyInput;
    if (m.has_key && !st.models && !st.validating && st.modelsFor !== m.provider) setTimeout(() => loadModels(true), 30);
    const keyIn = input({ type: 'password', placeholder: m.has_key ? `${p.name} key saved ${m.api_key || ''}. Paste a new one to replace it` : `Paste your ${p.name} API key`, autocomplete: 'off', spellcheck: 'false', disabled: ro, value: st.keyInput, onInput: () => { st.keyInput = keyIn.value; vb.disabled = !keyIn.value.trim(); } });
    const eye = h('button', { type: 'button', class: 'aiw-eye', 'aria-label': 'Show or hide key', onClick: () => { keyIn.type = keyIn.type === 'password' ? 'text' : 'password'; } }, icon('eye', 'sm'));
    const vb = btn(st.validating ? 'Checking…' : 'Validate', { kind: 'primary', disabled: ro || st.validating || !st.keyInput.trim(), onClick: () => loadModels(false) });
    const baseIn = p.custom_base ? field('API address (base URL)', input({ value: m.base_url || '', placeholder: 'https://api.example.com/v1', disabled: ro, onInput: (e) => (m.base_url = e.target.value) }), { hint: 'The address that ends with /v1 in the provider’s documentation.' }) : null;
    const modelBox = (st.models && st.modelsFor === m.provider) ? h('div', { class: 'aiw-box' }, h('div', { class: 'aiw-boxh' }, h('span', { class: 'aiw-n' }, '2'), h('b', {}, 'Choose a model')),
      h('div', { class: 'aiw-models' }, st.models.map((x) => h('label', { class: `aiw-model${m.model === x.id ? ' on' : ''}` }, h('input', { type: 'radio', name: 'aimodel', checked: m.model === x.id, disabled: ro, onChange: () => { m.model = x.id; draw(); } }), h('span', { class: 'grow' }, h('b', {}, x.label), x.label !== x.id ? h('small', {}, x.id) : null), x.free ? h('span', { class: 'aiw-tag free' }, 'FREE') : h('span', { class: 'aiw-tag paid' }, 'PAID')))),
      field('Or type a model ID', input({ value: st.models.some((x) => x.id === m.model) ? '' : m.model || '', placeholder: 'Any model ID your account can use', disabled: ro, onInput: (e) => { m.model = e.target.value.trim(); nextBtn.disabled = !m.model; } }))) : null;
    const nextBtn = btn('Personality', { kind: 'primary', disabled: !m.model || !m.has_key, onClick: async () => { if (await save({ provider: m.provider, model: m.model, base_url: m.base_url, validated: true, step: Math.max(m.step || 1, 3) })) { step = 3; draw(); } } });
    return panel('Choose AI', 'Pick an AI provider, enter your API key, and choose a model',
      h('div', { class: 'aiw-chosen' }, logo(p, 52), h('span', { class: 'grow' }, h('b', {}, p.name), h('small', {}, p.tagline), tags(p)), btn('Change provider', { icon: 'back', disabled: ro, onClick: () => { st.picking = true; draw(); } })),
      h('div', { class: 'aiw-box' }, h('div', { class: 'aiw-boxh' }, h('span', { class: 'aiw-n' }, '1'), h('b', {}, 'Connect your API key')),
        h('p', { class: 'muted', style: { margin: '2px 0 12px' } }, p.freeNote || '', p.keyUrl ? [' ', h('a', { class: 'aiw-get', href: p.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Get your key →')] : null),
        baseIn, h('div', { class: 'aiw-key' }, keyIn, eye, vb),
        h('div', { class: `aiw-keystate${m.has_key && st.models && st.modelsFor === m.provider ? ' ok' : ''}` }, m.has_key && st.models && st.modelsFor === m.provider ? `Key is valid. ${st.models.length} model(s) available.` : saved ? 'A key is saved. Checking it…' : 'Paste your API key above, then click Validate')),
      modelBox,
      h('div', { class: 'aiw-nav' }, btn('Basic Info', { icon: 'back', onClick: () => { step = 1; draw(); } }), h('div', { class: 'aiw-navr' }, nextBtn, !m.model ? h('div', { class: 'aiw-hint' }, icon('alert', 'sm'), m.has_key ? 'Choose a model to continue' : 'Validate your API key first') : null)));
  }

  /* ---------- step 3 ---------- */
  function stepPersona() {
    const pr = textarea({ value: m.system_prompt || '', rows: 11, disabled: ro, class: 'input mono', onInput: () => { m.system_prompt = pr.value; cnt.textContent = `${pr.value.length} characters`; const b = root.querySelector('.aiw-navr .btn.primary'); if (b) b.disabled = !pr.value.trim(); } });
    const cnt = h('span', { class: 'muted small' }, `${(m.system_prompt || '').length} characters`);
    const t = (key, label, opts = {}) => field(label, input({ value: m[key] || '', disabled: ro, ...opts, onInput: (e) => { m[key] = e.target.value; } }), opts.fieldOpts);
    const chipRow = (key, list) => h('div', { class: 'aiw-chips' }, list.map((x) => h('button', { type: 'button', class: `aiw-chip${m[key] === x ? ' on' : ''}`, disabled: ro, onClick: () => { m[key] = x; draw(); } }, x)));
    const gen = async () => {
      try { const r = await post('/api/settings/ai/generate-prompt', { bot_name: m.bot_name, role: m.role, audience: m.audience, business_name: m.business_name, phone: m.phone, industry: m.industry, description: m.description, tone: m.tone, style: m.style, human_tone: m.human_tone }); m.system_prompt = r.prompt; draw(); toast('Personality generated. You can edit it below.', 'ok'); } catch (e) { toast(e.message, 'err'); }
    };
    if (!m.system_prompt && !ro) setTimeout(gen, 30);
    return panel('Personality', 'Teach your AI about your business. It uses these details to reply accurately',
      h('div', { class: 'grid g2' }, t('business_name', 'Business name', { placeholder: 'e.g. Code of X', maxlength: 100 }), t('phone', 'Customer support mobile number', { placeholder: '+91 95071 96648', maxlength: 30 })),
      field('Industry', select([['', 'Select your industry'], ...industries.map((x) => [x, x])], m.industry || '', { disabled: ro, onChange: (e) => { m.industry = e.target.value; } })),
      field('Company description', textarea({ value: m.description || '', rows: 3, maxlength: 1200, placeholder: 'What you sell or do, your timings, delivery, return policy…', disabled: ro, onInput: (e) => { m.description = e.target.value; } }), { hint: 'The AI only knows what you write here. Keep it factual.' }),
      h('div', { class: 'field' }, h('label', {}, 'Tone'), chipRow('tone', tones)), h('div', { class: 'field' }, h('label', {}, 'Language style'), chipRow('style', styles)),
      h('div', { class: 'aiw-human' }, h('div', {}, h('b', {}, 'Human tone'), h('div', { class: 'small muted' }, 'Talk like a real person')), toggle(!!m.human_tone, (v) => { m.human_tone = v; }, m.human_tone ? 'On' : 'Off')),
      h('div', { class: 'row', style: { justifyContent: 'space-between', marginTop: '14px' } }, h('b', {}, 'Your AI prompt'), btn('Generate AI personality', { icon: 'zap', disabled: ro, onClick: gen })),
      h('p', { class: 'small muted', style: { margin: '2px 0 8px' } }, 'Built from the answers above. You can edit it freely. Use {{business_name}}, {{phone}}, {{industry}} and {{company_description}} as placeholders.'), pr, h('div', { style: { textAlign: 'right' } }, cnt),
      nav(2, { label: 'Memory & Replies', disabled: !m.system_prompt?.trim(), hint: m.system_prompt?.trim() ? '' : 'Generate or write the AI prompt first', next: async () => { if (await save({ ...m, step: Math.max(m.step || 1, 4) })) { step = 4; draw(); } } }));
  }

  /* ---------- step 4 ---------- */
  function stepMemory() {
    const memRow = h('div', { class: 'aiw-mem' }, MEMORY.map(([v, l, d]) => h('button', { type: 'button', class: `aiw-memc${m.memory_minutes === v ? ' on' : ''}`, disabled: ro, onClick: () => { m.memory_minutes = v; draw(); } }, h('b', {}, l), h('small', {}, d))));
    const num = (key, lo, hi) => input({ type: 'number', min: lo, max: hi, value: m[key], disabled: ro, style: { maxWidth: '140px' }, onInput: (e) => { m[key] = Number(e.target.value); } });
    const fbBox = h('div', { class: 'col', style: { gap: '10px' } });
    const drawFb = () => mount(fbBox, [...(m.fallbacks || []).map((f, i) => {
      const fp = providers.find((x) => x.key === f.provider) || providers[0];
      const dl = `fbm${i}`;
      return h('div', { class: 'aiw-fb' }, h('div', { class: 'grid g3' },
        field('Backup AI', select(providers.map((x) => [x.key, x.name]), f.provider, { disabled: ro, onChange: (e) => { f.provider = e.target.value; const np = providers.find((x) => x.key === f.provider); f.model = np.models[0]?.id || ''; f.api_key = ''; drawFb(); } })),
        field('Model', h('div', {}, input({ value: f.model || '', list: dl, disabled: ro, onInput: (e) => { f.model = e.target.value; } }), h('datalist', { id: dl }, fp.models.map((x) => h('option', { value: x.id }, x.label))))),
        field('API key', input({ type: 'password', value: f.api_key || '', placeholder: 'Paste the backup AI key', autocomplete: 'off', disabled: ro, onInput: (e) => { f.api_key = e.target.value; } }))),
        fp.custom_base ? field('API address (base URL)', input({ value: f.base_url || '', placeholder: 'https://api.example.com/v1', onInput: (e) => { f.base_url = e.target.value; } })) : null,
        h('div', { class: 'row', style: { justifyContent: 'space-between' } }, fp.keyUrl ? h('a', { class: 'aiw-get', href: fp.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, `Get a ${fp.name} key →`) : h('span'), btn('Remove', { size: 'sm', kind: 'danger', disabled: ro, onClick: () => { m.fallbacks.splice(i, 1); drawFb(); } })));
    }), (m.fallbacks || []).length < 3 ? btn('+ Add backup AI', { disabled: ro, onClick: () => { m.fallbacks = [...(m.fallbacks || []), { provider: 'groq', model: providers[0].models[0].id, api_key: '', base_url: '' }]; drawFb(); } }) : null]);
    drawFb();
    return panel('Memory & Replies', 'Configure how your AI remembers conversations and formats replies',
      notice('info', 'Tokens are like the “brain fuel” of the AI. The longer it remembers, the more fuel it uses.'),
      h('div', { class: 'field' }, h('label', {}, 'Memory duration'), h('div', { class: 'small muted', style: { marginBottom: '8px' } }, 'How long should your AI remember what a customer said in the same chat?'), memRow),
      h('div', { class: 'grid g2' }, field('Message history', num('memory_messages', 1, 100), { hint: 'How many previous messages the AI reads before replying (1–100). Default: 20.' }), field('Max messages per customer per minute', num('rate_per_min', 1, 60), { hint: 'Extra messages from one customer in a minute are ignored. Protects you from spam and cost. Default: 10.' })),
      h('div', { class: 'grid g2' }, field('Hand-off word', input({ value: m.handoff_keyword || '', disabled: ro, onInput: (e) => { m.handoff_keyword = e.target.value; } }), { hint: 'If a customer writes this word the bot stops for that chat and your team takes over.' }), field('Max reply length (tokens)', num('max_tokens', 50, 1000), { hint: 'About 300 tokens is a short WhatsApp answer.' })),
      h('div', { class: 'field' }, h('label', {}, 'Reply format'), h('div', { class: 'aiw-fmt' }, icon('chat', 'sm'), 'Text only: the AI replies as a plain WhatsApp text message.')),
      h('div', { class: 'field' }, h('label', {}, 'Fallback configuration ', h('span', { class: 'muted small' }, '(optional)')), h('p', { class: 'small muted', style: { margin: '0 0 8px' } }, 'Backup AIs take over automatically if your main AI stops working (server issue, limit reached…), so customers never see an error.'), fbBox),
      field('Fallback message (optional)', textarea({ value: m.fallback_message || '', rows: 2, placeholder: 'Sorry, we are facing a delay. Please call us on…', disabled: ro, onInput: (e) => { m.fallback_message = e.target.value; } }), { hint: 'Sent to the customer only if ALL AIs fail. Leave empty to send nothing.' }),
      nav(3, { label: 'Review & Activate', next: async () => { if (await save({ ...m, step: 5 })) { step = 5; draw(); } } }));
  }

  /* ---------- step 5 ---------- */
  function stepReview() {
    const row = (l, v) => h('div', { class: 'aiw-sum' }, h('span', {}, l), h('b', {}, v || '—'));
    return panel('Review & Activate', 'Check everything, then switch your chatbot on',
      h('div', { class: 'aiw-box' }, row('Chatbot', `${m.bot_name} (${(roles.find((r) => r.key === m.role) || {}).name || ''})`), row('AI', `${prov().name} · ${m.model}`), row('Business', m.business_name), row('Tone', `${m.tone} · ${m.style}${m.human_tone ? ' · human tone' : ''}`), row('Memory', `${(MEMORY.find((x) => x[0] === m.memory_minutes) || [0, m.memory_minutes + ' min'])[1]} · last ${m.memory_messages} messages`), row('Limit', `${m.rate_per_min} messages per customer per minute`), row('Backup AIs', String((m.fallbacks || []).length)), row('Hand-off word', m.handoff_keyword)),
      m.enabled ? notice('ok', h('b', {}, 'Your chatbot is LIVE. '), 'It answers customers when no flow or chatbot rule matches.') : notice('warn', h('b', {}, 'Not live yet. '), 'Press Activate to let it reply to your customers.'),
      notice('warn', h('b', {}, 'Heads up: '), 'AI answers are generated automatically and can be wrong. Keep your instructions specific, do not give it authority over prices or refunds, and review chats in Live Chat (bot messages are labelled).'),
      h('div', { class: 'aiw-nav' }, btn('Memory & Replies', { icon: 'back', onClick: () => { step = 4; draw(); } }),
        m.enabled ? btn('Turn off chatbot', { kind: 'danger', disabled: ro, onClick: async () => { if (await save({ enabled: false })) { toast('Chatbot turned off', 'ok'); draw(); } } }) : btn('Activate chatbot', { kind: 'primary', icon: 'zap', disabled: ro || !ready(5), onClick: async () => { if (await save({ enabled: true })) { toast('Your chatbot is live', 'ok'); draw(); } } })));
  }

  /* ---------- shared bits ---------- */
  function panel(title, sub, ...kids) {
    return h('div', { class: 'aiw-panel card' }, h('div', { class: 'aiw-ph' }, h('div', {}, h('h2', {}, title), h('p', { class: 'muted' }, sub)), h('span', { class: 'aiw-stepno' }, `Step ${step} of 5`)), h('div', { class: 'aiw-pb' }, kids));
  }
  function nav(prev, nextSpec) {
    const pl = prev ? STEPS[prev - 1][1] : null;
    return h('div', { class: 'aiw-nav' }, pl ? btn(pl, { icon: 'back', onClick: () => { step = prev; draw(); } }) : h('span'),
      nextSpec ? h('div', { class: 'aiw-navr' }, btn(nextSpec.label, { kind: 'primary', disabled: ro || nextSpec.disabled, onClick: nextSpec.next }), nextSpec.hint ? h('div', { class: 'aiw-hint' }, icon('alert', 'sm'), nextSpec.hint) : null) : h('span'));
  }

  /* ---------- right: chat simulator ---------- */
  function simulator() {
    const log = h('div', { class: 'aiw-simlog' });
    const msg = input({ placeholder: done[2]() ? 'Type a message to your chatbot…' : 'Finish “Choose AI” to test', disabled: !done[2]() || ro, 'aria-label': 'Test message' });
    const paint = () => { mount(log, st.sim.length ? st.sim.map((x) => h('div', { class: `aiw-bubble ${x.role}${x.err ? ' err' : ''}` }, x.content)) : h('div', { class: 'aiw-simempty' }, h('b', {}, 'Test your chatbot'), h('span', {}, 'Type any message below to see how your chatbot responds in real time.')), st.simBusy ? h('div', { class: 'aiw-bubble assistant' }, '…') : null); log.scrollTop = log.scrollHeight; };
    const send = async () => {
      const text = msg.value.trim(); if (!text || st.simBusy) return;
      st.sim.push({ role: 'user', content: text }); msg.value = ''; st.simBusy = true; paint();
      try { const r = await post('/api/settings/ai/test', { messages: st.sim.filter((x) => !x.err).map(({ role, content }) => ({ role, content })) }); st.sim.push({ role: 'assistant', content: r.reply || '(empty reply)' }); }
      catch (e) { st.sim.push({ role: 'assistant', content: e.message, err: true }); }
      st.simBusy = false; paint();
    };
    msg.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
    paint();
    return h('aside', { class: 'aiw-sim card' }, h('div', { class: 'aiw-simh' }, h('div', {}, h('b', {}, m.bot_name || 'Chat simulator'), h('small', {}, 'Simulator · test mode')), btn('', { icon: 'refresh', kind: 'icon ghost', aria: 'Clear chat', onClick: () => { st.sim = []; paint(); } })), log,
      h('div', { class: 'aiw-simin' }, msg, btn('', { icon: 'send', kind: 'primary', aria: 'Send', disabled: !done[2]() || ro, onClick: send })), h('div', { class: 'aiw-simnote' }, 'Simulator only. No messages are sent to real customers. Uses your saved settings.'));
  }

  function draw() {
    const body = [stepBasic, stepAi, stepPersona, stepMemory, stepReview][step - 1]();
    mount(root,
      h('div', { class: 'aiw-top card' }, h('div', { class: 'row', style: { gap: '12px' } }, h('b', { style: { fontSize: '18px' } }, m.bot_name || 'New chatbot'), m.enabled ? h('span', { class: 'aiw-live' }, 'LIVE') : h('span', { class: 'aiw-draft' }, 'Draft'), statusEl),
        h('div', { class: 'row', style: { gap: '10px' } }, h('div', { class: 'aiw-prog' }, h('i', { style: { width: `${([1, 2, 3, 4, 5].filter((n) => done[n]()).length / 5) * 100}%` } })), h('span', { class: 'small muted' }, `${[1, 2, 3, 4, 5].filter((n) => done[n]()).length} of 5`))),
      ro ? h('div', { style: { margin: '12px 0' } }, notice('info', 'You can view the chatbot. Ask the project owner for the “settings.manage” permission to change it.')) : null,
      h('div', { class: 'aiw' }, stepList(), body, simulator()));
    paintStatus();
  }
  draw();
}
