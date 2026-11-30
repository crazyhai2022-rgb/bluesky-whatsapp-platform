/**
 * Flow Builder engine. A flow is a graph: { start, nodes:[{id,type,x,y,...}], edges:[{from,port,to}] }.
 * `execute` is a pure interpreter: it takes the graph + the customer's saved state + the customer's reply and returns
 * what to send, what to change (tags, attributes, hand-over) and the new state. The live engine, the dry-run and the
 * "Live demo" phone all use it, so they always behave the same.
 */
import { badRequest } from './util.js';

export const NODE_LABEL = {
  text: 'Text + buttons', media: 'Media + buttons', list: 'List', template: 'Template', question: 'Ask a question', condition: 'Condition',
  set_attr: 'Set attribute', add_tag: 'Add tag', api: 'API request', connect: 'Connect flow', intervention: 'Request intervention', delay: 'Delay', assign: 'Assign agent',
};
const NODE_TYPES = Object.keys(NODE_LABEL);
export const QUESTION_FORMATS = ['any', 'number', 'email', 'phone', 'date', 'address', 'location', 'media'];
const MAX_NODES = 80, MAX_STEPS = 60;
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** {{name}} style placeholders. Unknown ones are left empty. */
export function fmt(text, vars = {}) {
  return String(text ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => (vars[k] ?? vars[k.toLowerCase()] ?? ''));
}

/* ---------------------------------------------------------------- validation */
export function portsOf(n) {
  if (n.type === 'text' || n.type === 'media') return (n.buttons || []).length ? n.buttons.map((b) => b.id) : ['out'];
  if (n.type === 'list') return (n.sections || []).flatMap((s) => (s.rows || []).map((r) => r.id));
  if (n.type === 'condition') return ['yes', 'no'];
  if (n.type === 'api') return ['ok', 'error'];
  return ['out'];
}

export function cleanGraph(g, { strict = true } = {}) {
  if (!g || typeof g !== 'object') throw badRequest('The flow is empty. Add at least one message.');
  const nodes = Array.isArray(g.nodes) ? g.nodes : [];
  if (!nodes.length) throw badRequest('Add at least one message to your flow.');
  if (nodes.length > MAX_NODES) throw badRequest(`A flow can have up to ${MAX_NODES} blocks.`);
  const ids = new Set();
  const out = nodes.map((n, i) => {
    const id = String(n.id || '').slice(0, 24);
    if (!id || ids.has(id)) throw badRequest(`Block ${i + 1} has a missing or repeated ID.`);
    ids.add(id);
    if (!NODE_TYPES.includes(n.type)) throw badRequest(`Block ${i + 1}: unknown type.`);
    const c = { id, type: n.type, x: Math.round(Number(n.x) || 0), y: Math.round(Number(n.y) || 0) };
    const who = `“${NODE_LABEL[n.type]}” block ${i + 1}`;
    const str = (k, max, req) => { const v = String(n[k] ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max); if (strict && req && !v) throw badRequest(`${who}: ${req}`); return v; };
    const btns = () => (Array.isArray(n.buttons) ? n.buttons : []).slice(0, 3).map((b, j) => {
      const title = String(b.title ?? '').trim().slice(0, 20);
      if (strict && !title) throw badRequest(`${who}: button ${j + 1} needs a name (up to 20 letters).`);
      return { id: String(b.id || `b${j + 1}`).slice(0, 24), title };
    });
    if (n.type === 'text') Object.assign(c, { text: str('text', 1024, 'write the message.'), buttons: btns() });
    else if (n.type === 'media') {
      if (!['image', 'video', 'document'].includes(n.media_type)) throw badRequest(`${who}: choose image, video or document.`);
      if (strict && !/^(\/uploads\/|https?:\/\/)/.test(String(n.media_url || ''))) throw badRequest(`${who}: add the file (upload one or paste a link).`);
      Object.assign(c, { media_type: n.media_type, media_url: String(n.media_url || '').slice(0, 500), text: str('text', 1024), buttons: btns() });
    } else if (n.type === 'list') {
      const sections = (Array.isArray(n.sections) ? n.sections : []).slice(0, 10).map((s, si) => ({
        title: String(s.title ?? '').trim().slice(0, 24),
        rows: (Array.isArray(s.rows) ? s.rows : []).map((r, ri) => {
          const title = String(r.title ?? '').trim().slice(0, 24);
          if (strict && !title) throw badRequest(`${who}: every list item needs a title (up to 24 letters).`);
          return { id: String(r.id || `r${si + 1}_${ri + 1}`).slice(0, 24), title, description: String(r.description ?? '').trim().slice(0, 72) };
        }),
      }));
      const rows = sections.reduce((a, s) => a + s.rows.length, 0);
      if (strict && (rows < 1 || rows > 10)) throw badRequest(`${who}: a list needs 1 to 10 items in total.`);
      Object.assign(c, { text: str('text', 1024, 'write the message.'), button_label: str('button_label', 20) || 'Select', sections });
    } else if (n.type === 'template') Object.assign(c, { template_id: Number(n.template_id) || null, variables: (Array.isArray(n.variables) ? n.variables : []).slice(0, 10).map((v) => String(v).slice(0, 100)) });
    else if (n.type === 'question') {
      if (!QUESTION_FORMATS.includes(n.format || 'any')) throw badRequest(`${who}: unknown answer type.`);
      const attr = String(n.attr ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30);
      if (strict && !attr) throw badRequest(`${who}: choose the attribute that saves the answer.`);
      Object.assign(c, { text: str('text', 1024, 'write the question.'), attr, format: n.format || 'any', invalid_text: str('invalid_text', 300) });
    } else if (n.type === 'condition') {
      const attr = String(n.attr ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30);
      if (strict && !attr) throw badRequest(`${who}: choose the attribute to check.`);
      Object.assign(c, { attr, op: ['equals', 'not_equals', 'contains', 'gt', 'lt', 'exists'].includes(n.op) ? n.op : 'equals', value: str('value', 200) });
    } else if (n.type === 'set_attr') {
      const attr = String(n.attr ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30);
      if (strict && !attr) throw badRequest(`${who}: choose the attribute to set.`);
      Object.assign(c, { attr, value: str('value', 300) });
    } else if (n.type === 'add_tag') Object.assign(c, { tag: str('tag', 40, 'enter the tag name.') });
    else if (n.type === 'api') {
      const url = String(n.url ?? '').trim().slice(0, 500);
      if (url && !/^https?:\/\//i.test(url)) throw badRequest(`${who}: the address must start with https://`);
      Object.assign(c, { method: ['GET', 'POST'].includes(n.method) ? n.method : 'GET', url, headers: str('headers', 600), body: str('body', 2000), saves: (Array.isArray(n.saves) ? n.saves : []).slice(0, 8).map((s) => ({ path: String(s.path || '').slice(0, 80), attr: String(s.attr || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30) })).filter((s) => s.path && s.attr) });
    } else if (n.type === 'connect') Object.assign(c, { flow_id: Number(n.flow_id) || null });
    else if (n.type === 'intervention') Object.assign(c, { text: str('text', 1024) });
    else if (n.type === 'delay') Object.assign(c, { seconds: Math.max(1, Math.min(30, Number(n.seconds) || 3)) });
    else if (n.type === 'assign') Object.assign(c, { user_id: Number(n.user_id) || null });
    if (n.note) c.note = String(n.note).slice(0, 120);
    return c;
  });
  const byId = new Map(out.map((n) => [n.id, n]));
  const seen = new Set();
  const edges = (Array.isArray(g.edges) ? g.edges : []).filter((e) => {
    if (e.from === 'start') return byId.has(e.to);
    const from = byId.get(e.from);
    if (!from || !byId.has(e.to) || !portsOf(from).includes(e.port)) return false;
    const key = `${e.from}:${e.port}`;
    if (seen.has(key)) return false; // one link per output
    seen.add(key);
    return true;
  }).map((e) => ({ from: e.from, port: e.from === 'start' ? 'out' : e.port, to: e.to }));
  const startEdge = edges.find((e) => e.from === 'start');
  const start = startEdge?.to || (byId.has(g.start) ? g.start : out[0].id);
  const sp = g.startPos && Number.isFinite(+g.startPos.x) ? { startPos: { x: Math.round(+g.startPos.x), y: Math.round(+g.startPos.y || 0) } } : {};
  return { start, nodes: out, edges: edges.filter((e) => e.from !== 'start'), ...sp };
}

/** Old step-by-step flows become a straight line of blocks, so they can be opened in the builder. */
export function stepsToGraph(steps = []) {
  const nodes = [], edges = [];
  steps.forEach((s, i) => {
    const id = `s${i + 1}`, base = { id, x: i * 300, y: 0 };
    let n;
    if (s.type === 'send_text') n = { ...base, type: 'text', text: s.text || '', buttons: [] };
    else if (s.type === 'send_image') n = { ...base, type: 'media', media_type: 'image', media_url: s.media_url || '', text: s.text || '', buttons: [] };
    else if (s.type === 'send_template') n = { ...base, type: 'template', template_id: s.template_id || null, variables: s.variables || [] };
    else if (s.type === 'wait') n = { ...base, type: 'delay', seconds: Math.min(30, s.seconds || 3) };
    else if (s.type === 'add_tag') n = { ...base, type: 'add_tag', tag: s.tag || '' };
    else if (s.type === 'assign_agent') n = { ...base, type: 'assign', user_id: s.user_id || null };
    else if (s.type === 'pause_bot') n = { ...base, type: 'intervention', text: '' };
    else return;
    if (nodes.length) edges.push({ from: nodes[nodes.length - 1].id, port: 'out', to: n.id });
    nodes.push(n);
  });
  return { start: nodes[0]?.id, nodes, edges };
}

/* ---------------------------------------------------------------- interpreter */
const FORMAT_HELP = {
  number: 'Please reply with a number, for example 2.', email: 'That email does not look right. Please send it like name@example.com.',
  phone: 'Please send a valid mobile number (digits only).', date: 'Please send a date, for example 5 Dec or 05/12/2026.',
};
function validAnswer(format, text, input) {
  const t = String(text || '').trim();
  switch (format) {
    case 'number': return /^-?\d+(\.\d+)?$/.test(t.replace(/,/g, ''));
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t);
    case 'phone': return /^\+?\d[\d\s-]{6,16}$/.test(t);
    case 'date': return /\d/.test(t) || /(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.test(t);
    case 'media': return !!input?.mediaUrl || /^\[(image|video|audio|document)\]/i.test(t);
    case 'location': return /^\[location\]/i.test(t) || t.length >= 3;
    case 'address': return t.length >= 6;
    default: return t.length > 0;
  }
}

function pick(obj, path) {
  return String(path || '').split('.').filter(Boolean).reduce((o, k) => (o == null ? o : o[k]), obj);
}

function condition(n, vars) {
  const have = vars[n.attr], v = fmt(n.value, vars);
  switch (n.op) {
    case 'exists': return have !== undefined && String(have).trim() !== '';
    case 'not_equals': return norm(have) !== norm(v);
    case 'contains': return norm(have).includes(norm(v));
    case 'gt': return Number(have) > Number(v);
    case 'lt': return Number(have) < Number(v);
    default: return norm(have) === norm(v);
  }
}

const optionsOf = (n) => (n.type === 'list'
  ? n.sections.flatMap((s) => s.rows.map((r) => ({ id: r.id, title: r.title })))
  : (n.buttons || []).map((b) => ({ id: b.id, title: b.title })));

/**
 * @param graph   cleaned graph
 * @param state   { node, awaiting:{kind,node}|null, vars:{}, retries }
 * @param input   null to start the flow, or { text, replyId, mediaUrl } for the customer's reply
 * @param env     { vars: built-in values, http?: async ({method,url,headers,body}) => {ok,data}, simulate?: bool }
 */
export async function execute(graph, state, input, env = {}) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const next = (n, port = 'out') => graph.edges.find((e) => e.from === n.id && e.port === port)?.to || null;
  const vars = { ...(state?.vars || {}) };
  const scope = () => ({ ...(env.vars || {}), ...vars });
  const out = [], effects = [];
  let st = { node: null, awaiting: null, vars, retries: state?.retries || 0 };
  let cur = null, done = false, unhandled = false;
  const setAttr = (k, v) => { if (!k) return; vars[k] = String(v ?? ''); effects.push({ type: 'set_attr', attr: k, value: vars[k] }); };

  const render = (n) => {
    const text = fmt(n.text, scope());
    if (n.type === 'list') out.push({ kind: 'list', text, button: n.button_label || 'Select', sections: n.sections.map((s) => ({ title: s.title, rows: s.rows.map((r) => ({ id: r.id, title: r.title, description: r.description })) })) });
    else if (n.type === 'media') {
      if ((n.buttons || []).length) out.push({ kind: 'buttons', text, buttons: n.buttons, media: { type: n.media_type, url: n.media_url } });
      else out.push({ kind: 'media', media_type: n.media_type, url: n.media_url, caption: text });
    } else if ((n.buttons || []).length) out.push({ kind: 'buttons', text, buttons: n.buttons });
    else out.push({ kind: 'text', text });
  };

  if (input && state?.awaiting) {
    const n = nodes.get(state.awaiting.node);
    if (!n) return { out, effects, state: { node: null, awaiting: null, vars, retries: 0 }, done: true, unhandled: true };
    const text = String(input.text ?? '').trim();
    if (state.awaiting.kind === 'question') {
      if (validAnswer(n.format, text, input)) {
        setAttr(n.attr, input.mediaUrl || text);
        st.retries = 0; cur = next(n);
        if (!cur) done = true;
      } else if (st.retries >= 2) { st.retries = 0; return { out, effects, state: { node: null, awaiting: null, vars, retries: 0 }, done: true, unhandled: true }; }
      else { st.retries++; out.push({ kind: 'text', text: fmt(n.invalid_text, scope()) || FORMAT_HELP[n.format] || 'Sorry, I could not read that. Please try again.' }); st.node = n.id; st.awaiting = state.awaiting; return { out, effects, state: st, done: false }; }
    } else {
      const opts = optionsOf(n);
      const num = /^\d{1,2}$/.test(text) ? opts[Number(text) - 1] : null;
      const hit = opts.find((o) => o.id === input.replyId) || opts.find((o) => norm(o.title) === norm(text)) || num;
      if (hit) { st.retries = 0; cur = next(n, hit.id); if (!cur) done = true; }
      else if (st.retries >= 2) return { out, effects, state: { node: null, awaiting: null, vars, retries: 0 }, done: true, unhandled: true };
      else { st.retries++; out.push({ kind: 'text', text: 'Please tap one of the options below 👇' }); render(n); st.node = n.id; st.awaiting = state.awaiting; return { out, effects, state: st, done: false }; }
    }
  } else cur = graph.start;

  for (let steps = 0; cur && steps < MAX_STEPS; steps++) {
    const n = nodes.get(cur);
    if (!n) break;
    st.node = n.id;
    if (n.type === 'text' || n.type === 'media' || n.type === 'list') {
      render(n);
      if (optionsOf(n).length) { st.awaiting = { kind: n.type === 'list' ? 'list' : 'buttons', node: n.id }; return { out, effects, state: st, done: false }; }
      cur = next(n);
    } else if (n.type === 'question') {
      out.push({ kind: 'text', text: fmt(n.text, scope()) });
      st.awaiting = { kind: 'question', node: n.id };
      return { out, effects, state: st, done: false };
    } else if (n.type === 'template') { out.push({ kind: 'template', template_id: n.template_id, variables: n.variables.map((v) => fmt(v, scope())) }); cur = next(n); }
    else if (n.type === 'delay') { out.push({ kind: 'delay', seconds: n.seconds }); cur = next(n); }
    else if (n.type === 'set_attr') { setAttr(n.attr, fmt(n.value, scope())); cur = next(n); }
    else if (n.type === 'add_tag') { effects.push({ type: 'add_tag', tag: fmt(n.tag, scope()) }); cur = next(n); }
    else if (n.type === 'assign') { effects.push({ type: 'assign', user_id: n.user_id }); cur = next(n); }
    else if (n.type === 'condition') cur = next(n, condition(n, scope()) ? 'yes' : 'no');
    else if (n.type === 'intervention') {
      if (n.text) out.push({ kind: 'text', text: fmt(n.text, scope()) });
      effects.push({ type: 'pause_bot' }); done = true; cur = null;
    } else if (n.type === 'connect') { effects.push({ type: 'connect_flow', flow_id: n.flow_id }); done = true; cur = null; }
    else if (n.type === 'api') {
      let ok = false;
      if (env.simulate) ok = true;
      else if (n.url && env.http) {
        try {
          const res = await env.http({ method: n.method, url: fmt(n.url, scope()), headers: fmt(n.headers, scope()), body: fmt(n.body, scope()) });
          ok = !!res?.ok;
          if (ok) for (const s of n.saves) setAttr(s.attr, pick(res.data, s.path) ?? '');
        } catch { ok = false; }
      }
      cur = next(n, ok ? 'ok' : 'error') || (ok ? null : next(n, 'ok'));
    } else cur = next(n);
  }
  if (!cur || done) { st = { node: null, awaiting: null, vars, retries: 0 }; done = true; }
  return { out, effects, state: st, done, unhandled };
}
