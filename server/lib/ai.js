import { HttpError } from './util.js';
import { providerByKey, ROLES } from './ai-providers.js';

export const AI_DEFAULTS = {
  enabled: false, provider: 'groq', model: '', base_url: '', api_key: '',
  bot_name: '', role: 'general', audience: { gender: '', age: '' },
  business_name: '', phone: '', industry: '', description: '', tone: 'Friendly', style: 'WhatsApp-style', human_tone: true, website: '',
  system_prompt: '', max_tokens: 300, handoff_keyword: 'agent',
  memory_minutes: 60, memory_messages: 20, rate_per_min: 10, fallbacks: [], fallback_message: '', step: 1, validated: false,
};

/** Builds the instructions the AI follows from the answers given in the setup wizard (the customer can edit the result). */
export function generatePrompt(c) {
  const role = ROLES.find((r) => r.key === c.role) || ROLES[0];
  const lines = [];
  lines.push(`You are ${c.bot_name ? `“${c.bot_name}”, ` : ''}the WhatsApp assistant of {{business_name}}${c.industry ? `, a business in the ${c.industry} industry` : ''}.`);
  lines.push(role.prompt.replace('{{business}}', '{{business_name}}'));
  if (c.description) lines.push(`About the business: {{company_description}}`);
  if (c.phone) lines.push('If the customer needs a person, they can call or WhatsApp {{phone}}.');
  const aud = [];
  if (c.audience?.gender && c.audience.gender !== 'All Genders') aud.push(c.audience.gender.toLowerCase() === 'children' ? 'children' : c.audience.gender.toLowerCase() + ' customers');
  if (c.audience?.age) aud.push(`mostly ${c.audience.age.toLowerCase()}`);
  if (aud.length) lines.push(`Your customers are ${aud.join(', ')}. Speak in a way that suits them.`);
  lines.push(`Tone: ${String(c.tone || 'Friendly').toLowerCase()}. Style: ${String(c.style || 'WhatsApp-style').toLowerCase()}.`);
  if (c.human_tone) lines.push('Write like a real person, warm and natural. Never say you are an AI unless asked directly.');
  lines.push('Reply in the same language the customer writes in. Keep replies short enough for WhatsApp (under 60 words) unless the customer asks for detail.');
  lines.push('Only use facts given here. If you do not know something or the customer is upset, say a team member will follow up. Never invent prices, offers or policies.');
  return lines.join('\n');
}
const fill = (s, c) => String(s || '')
  .replaceAll('{{business_name}}', c.business_name || 'our business').replaceAll('{{business}}', c.business_name || 'our business')
  .replaceAll('{{phone}}', c.phone || '').replaceAll('{{industry}}', c.industry || '').replaceAll('{{company_description}}', c.description || '');

const authHeaders = (p, key) => (p.native === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' } : { Authorization: `Bearer ${key}`, 'content-type': 'application/json' });
const baseOf = (p, base_url) => String(base_url || p.base || '').replace(/\/$/, '');
const fail = (provider, r, j) => new HttpError(502, `${provider} error: ${j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '') || r.statusText}`);

/** One request to one provider. history: [{role:'user'|'assistant', content}] */
async function callProvider(c, system, history, maxTokens) {
  const p = providerByKey(c.provider) || providerByKey('custom');
  const key = c.api_key, base = baseOf(p, c.base_url);
  if (!key) throw new HttpError(400, `Add your ${p.name} API key first`);
  if (!base) throw new HttpError(400, 'Enter the provider’s API address (base URL)');
  if (!c.model) throw new HttpError(400, 'Choose a model first');
  if (key.startsWith('MOCK')) {
    const last = history.filter((m) => m.role === 'user').pop()?.content || '';
    return `(AI test mode) Thanks for your message: "${last.slice(0, 80)}". A team member will confirm shortly.`;
  }
  let r;
  try {
    if (p.native === 'anthropic') {
      r = await fetch(`${base}/messages`, { method: 'POST', headers: authHeaders(p, key), body: JSON.stringify({ model: c.model, max_tokens: maxTokens || 300, system, messages: history }), signal: AbortSignal.timeout(30000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw fail(p.name, r, j);
      return (j.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim();
    }
    r = await fetch(`${base}/chat/completions`, { method: 'POST', headers: authHeaders(p, key), body: JSON.stringify({ model: c.model, max_tokens: maxTokens || 300, messages: [{ role: 'system', content: system }, ...history] }), signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw fail(p.name, r, j);
    return String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `Could not reach ${p.name} (${e.cause?.code || e.message})`);
  }
}

/** Main entry: the bot's own AI first, then each backup AI in order. */
export async function aiReply(cfg, history) {
  const system = fill(cfg.system_prompt || generatePrompt(cfg), cfg);
  const chain = [{ provider: cfg.provider, model: cfg.model, api_key: cfg.api_key, base_url: cfg.base_url }, ...(cfg.fallbacks || []).filter((f) => f.api_key && f.model)];
  let last;
  for (const c of chain) {
    try { const out = await callProvider(c, system, history, cfg.max_tokens); if (out) return out; last = new HttpError(502, 'The AI returned an empty reply'); }
    catch (e) { last = e; }
  }
  throw last || new HttpError(400, 'Add an API key in AI Chatbot first');
}

/** Checks a key and returns the models it can use (live list when the provider offers one, our catalogue otherwise). */
export async function validateKey({ provider, api_key, base_url }) {
  const p = providerByKey(provider);
  if (!p) throw new HttpError(400, 'Unknown AI provider');
  const key = String(api_key || '').trim();
  if (!key) throw new HttpError(400, `Paste your ${p.name} API key first`);
  const catalogue = p.models.map((x) => ({ id: x.id, label: x.label, free: !!x.free }));
  if (key.startsWith('MOCK')) return { ok: true, models: catalogue, live: false };
  const base = baseOf(p, base_url);
  if (!base) throw new HttpError(400, 'Enter the provider’s API address (base URL) first');
  let r, j;
  try { r = await fetch(`${base}/models`, { headers: authHeaders(p, key), signal: AbortSignal.timeout(20000) }); j = await r.json().catch(() => ({})); }
  catch (e) { throw new HttpError(502, `Could not reach ${p.name} (${e.cause?.code || e.message})`); }
  if (r.status === 401 || r.status === 403) throw new HttpError(400, `${p.name} rejected this key: ${j?.error?.message || 'invalid or expired'}. Create a new key and paste it again`);
  let live = [];
  if (r.ok) {
    const raw = Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [];
    live = raw.map((x) => (typeof x === 'string' ? x : x.id || x.name || '')).map((id) => String(id).replace(/^models\//, '')).filter((id) => id && !/embed|whisper|tts|audio|moderation|image|vision-preview|guard|rerank|dall|speech|transcribe/i.test(id));
  } else {
    // this provider has no model list: prove the key with a one-word request instead
    const model = catalogue[0]?.id;
    if (!model) throw new HttpError(502, `${p.name} did not answer: ${j?.error?.message || r.statusText}`);
    await callProvider({ provider, model, api_key: key, base_url }, 'Reply with one word.', [{ role: 'user', content: 'Hi' }], 5);
  }
  const known = new Map(catalogue.map((m) => [m.id, m]));
  const models = [...catalogue.filter((m) => !live.length || live.includes(m.id)), ...live.filter((id) => !known.has(id)).slice(0, 60).map((id) => ({ id, label: id, free: /:free$/.test(id) }))];
  return { ok: true, models: models.length ? models : catalogue, live: live.length > 0 };
}
