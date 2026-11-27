import { HttpError } from './util.js';

export const AI_DEFAULTS = {
  enabled: false, provider: 'anthropic', model: 'claude-sonnet-5-5', base_url: '', api_key: '',
  system_prompt: 'You are a friendly customer support assistant for {{business}}. Answer briefly (under 60 words) in the customer\'s language. If you do not know, say a team member will follow up.',
  max_tokens: 300, handoff_keyword: 'agent', business_name: '',
};

/** history: [{role:'user'|'assistant', content}] */
export async function aiReply(cfg, history) {
  const key = cfg.api_key;
  if (!key) throw new HttpError(400, 'Add an API key in AI Bot Settings first');
  const system = String(cfg.system_prompt || '').replace('{{business}}', cfg.business_name || 'our business');
  if (key.startsWith('MOCK')) {
    const last = history.filter((m) => m.role === 'user').pop()?.content || '';
    return `(AI test mode) Thanks for your message: "${last.slice(0, 80)}". A team member will confirm shortly.`;
  }
  if (cfg.provider === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, max_tokens: cfg.max_tokens || 300, system, messages: history }),
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(502, `AI provider error: ${j.error?.message || r.statusText}`);
    return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
  }
  // OpenAI-compatible
  const base = (cfg.base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
  const r = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: cfg.model, max_tokens: cfg.max_tokens || 300, messages: [{ role: 'system', content: system }, ...history] }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, `AI provider error: ${j.error?.message || r.statusText}`);
  return (j.choices?.[0]?.message?.content || '').trim();
}
