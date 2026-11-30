// Flow Builder: a visual canvas. Drag blocks from the left, join them with lines, edit the selected block on the right,
// press Test to chat with your flow on a phone. The same canvas (read-only) powers "Flow Preview" in the gallery.
import { h, mount, btn, input, textarea, select, field, toast, confirmDialog, mediaField, notice } from './ui.js';
import { mi, flowPhone } from './flowphone.js';

const NODE = {
  text: { label: 'Text + buttons', icon: 'smart_button', color: '#0b5d52' }, media: { label: 'Media + buttons', icon: 'image', color: '#7c3aed' },
  list: { label: 'List', icon: 'list', color: '#2563eb' }, template: { label: 'Template', icon: 'bolt', color: '#0891b2' },
  question: { label: 'Ask a question', icon: 'help_outline', color: '#d97706' }, condition: { label: 'Condition', icon: 'call_split', color: '#db2777' },
  set_attr: { label: 'Set attribute', icon: 'edit', color: '#4b5563' }, add_tag: { label: 'Add tag', icon: 'label', color: '#059669' },
  api: { label: 'API request', icon: 'cloud_sync', color: '#475569' }, connect: { label: 'Connect flow', icon: 'account_tree', color: '#9333ea' },
  intervention: { label: 'Request intervention', icon: 'support_agent', color: '#dc2626' }, delay: { label: 'Delay', icon: 'schedule', color: '#ca8a04' },
  assign: { label: 'Assign agent', icon: 'person_add', color: '#0d9488' },
};
const PALETTE = [
  ['Message types', [['text', 'Text + buttons'], ['media', 'Media + buttons'], ['list', 'List'], ['template', 'Template']]],
  ['Actions', [['question', 'Ask question'], ['ask_address', 'Ask address', 'home'], ['ask_location', 'Ask location', 'place'], ['ask_media', 'Ask media', 'attach_file'], ['condition', 'Condition'], ['set_attr', 'Set attribute'], ['add_tag', 'Add tag'], ['api', 'API request'], ['connect', 'Connect flow'], ['intervention', 'Request intervention'], ['delay', 'Delay'], ['assign', 'Assign agent']]],
];
const DEFAULTS = {
  text: () => ({ type: 'text', text: '', buttons: [] }), media: () => ({ type: 'media', media_type: 'image', media_url: '', text: '', buttons: [] }),
  list: () => ({ type: 'list', text: '', button_label: 'Select', sections: [{ title: '', rows: [{ id: 'r1', title: 'Option 1', description: '' }] }] }),
  template: () => ({ type: 'template', template_id: null, variables: [] }), question: () => ({ type: 'question', text: '', attr: '', format: 'any', invalid_text: '' }),
  ask_address: () => ({ type: 'question', text: 'Please send your full address.', attr: 'address', format: 'address', invalid_text: '' }),
  ask_location: () => ({ type: 'question', text: 'Please share your location or area name.', attr: 'location', format: 'location', invalid_text: '' }),
  ask_media: () => ({ type: 'question', text: 'Please send a photo or document.', attr: 'attachment', format: 'media', invalid_text: '' }),
  condition: () => ({ type: 'condition', attr: '', op: 'equals', value: '' }), set_attr: () => ({ type: 'set_attr', attr: '', value: '' }), add_tag: () => ({ type: 'add_tag', tag: '' }),
  api: () => ({ type: 'api', method: 'GET', url: '', headers: '', body: '', saves: [] }), connect: () => ({ type: 'connect', flow_id: null }),
  intervention: () => ({ type: 'intervention', text: 'Connecting you with our team. Someone will reply here shortly.' }), delay: () => ({ type: 'delay', seconds: 3 }), assign: () => ({ type: 'assign', user_id: null }),
};
const FORMATS = [['any', 'Any text'], ['number', 'Number'], ['email', 'Email'], ['phone', 'Phone number'], ['date', 'Date'], ['address', 'Address'], ['location', 'Location'], ['media', 'Photo / document']];
const W = 262;
const rid = () => Math.random().toString(36).slice(2, 8);

export const portsOf = (n) => {
  if (n.type === 'start') return [{ id: 'out' }];
  if (n.type === 'text' || n.type === 'media') return n.buttons.length ? n.buttons.map((b) => ({ id: b.id, label: b.title || 'Button' })) : [{ id: 'out', label: 'Next' }];
  if (n.type === 'list') return n.sections.flatMap((s) => s.rows.map((r) => ({ id: r.id, label: r.title || 'Item' })));
  if (n.type === 'condition') return [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];
  if (n.type === 'api') return [{ id: 'ok', label: 'Success' }, { id: 'error', label: 'Failed' }];
  if (n.type === 'connect' || n.type === 'intervention') return [];
  return [{ id: 'out', label: 'Next' }];
};
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const preview = (n) => ({
  text: () => n.text, media: () => `${n.media_type}: ${n.text || n.media_url}`, list: () => n.text, template: () => (n.template_id ? 'Approved template' : 'Choose a template →'),
  question: () => `${n.text}${n.attr ? `\nSaves to {{${n.attr}}}` : ''}`, condition: () => (n.attr ? `If {{${n.attr}}} ${n.op.replace('_', ' ')} ${n.value}` : 'Choose what to check →'),
  set_attr: () => (n.attr ? `{{${n.attr}}} = ${n.value}` : 'Choose an attribute →'), add_tag: () => n.tag || 'Enter a tag →', api: () => (n.url ? `${n.method} ${n.url}` : 'Add your API address →'),
  connect: () => (n.flow_id ? 'Jump to another flow' : 'Choose a flow →'), intervention: () => n.text || 'Pauses the bot so your team can reply', delay: () => `Wait ${n.seconds} seconds`, assign: () => (n.user_id ? 'Assign to a team member' : 'Choose a team member →'),
}[n.type]?.() || '');

/**
 * openBuilder({ flow:{name,trigger_type,trigger_value,graph}, templates, agents, flows, readOnly, title, onSave(body), extra })
 * readOnly = preview only (no palette, no editing).
 */
export function openBuilder({ flow, templates = [], agents = [], flows = [], readOnly = false, title = '', onSave, onUse, onDemo, extraTop = null }) {
  const g = JSON.parse(JSON.stringify(flow.graph || { nodes: [], edges: [] }));
  const m = { name: flow.name || '', trigger_type: flow.trigger_type || 'keyword', trigger_value: flow.trigger_value || '' };
  const nodes = g.nodes.map((n) => ({ ...n }));
  const startNode = { id: 'start', type: 'start', x: g.startPos?.x ?? (Math.min(...nodes.map((n) => n.x), 0) - 320), y: g.startPos?.y ?? (nodes.find((n) => n.id === g.start)?.y ?? 0) };
  const edges = [...(g.start ? [{ from: 'start', port: 'out', to: g.start }] : []), ...(g.edges || []).map((e) => ({ ...e }))];
  const view = { x: 60, y: 60, k: 0.9 };
  let selected = null, dirty = false, phone = null;
  const el = {};
  const all = () => [startNode, ...nodes];
  const byId = (id) => all().find((n) => n.id === id);
  const touch = () => { dirty = true; };

  /* ---------- canvas ---------- */
  const world = h('div', { class: 'fb-world' }), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'fb-edges'); world.append(svg);
  const canvas = h('div', { class: 'fb-canvas' }, world);
  const applyView = () => { world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`; canvas.style.backgroundPosition = `${view.x}px ${view.y}px`; canvas.style.backgroundSize = `${22 * view.k}px ${22 * view.k}px`; };

  const portPos = (nodeId, port) => {
    const p = world.querySelector(`.fb-port[data-n="${nodeId}"][data-p="${port}"]`); if (!p) return null;
    const r = p.getBoundingClientRect(), wr = world.getBoundingClientRect();
    return { x: (r.left + r.width / 2 - wr.left) / view.k, y: (r.top + r.height / 2 - wr.top) / view.k };
  };
  const inPos = (nodeId) => {
    const p = world.querySelector(`.fb-in[data-n="${nodeId}"]`); if (!p) return null;
    const r = p.getBoundingClientRect(), wr = world.getBoundingClientRect();
    return { x: (r.left + r.width / 2 - wr.left) / view.k, y: (r.top + r.height / 2 - wr.top) / view.k };
  };
  const curve = (a, b) => { const dx = Math.max(50, Math.abs(b.x - a.x) / 2); return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`; };
  function redrawEdges() {
    svg.querySelectorAll('.fb-edge').forEach((x) => x.remove());
    for (const e of edges) {
      const a = portPos(e.from, e.port), b = inPos(e.to); if (!a || !b) continue;
      const d = curve(a, b), grp = document.createElementNS('http://www.w3.org/2000/svg', 'g'); grp.setAttribute('class', 'fb-edge');
      const vis = document.createElementNS('http://www.w3.org/2000/svg', 'path'); vis.setAttribute('d', d); vis.setAttribute('class', 'fb-line');
      const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path'); hit.setAttribute('d', d); hit.setAttribute('class', 'fb-hit');
      if (!readOnly) { hit.addEventListener('click', () => { edges.splice(edges.indexOf(e), 1); touch(); redrawEdges(); toast('Line removed', 'ok'); }); const t = document.createElementNS('http://www.w3.org/2000/svg', 'title'); t.textContent = 'Click to remove this line'; hit.append(t); }
      grp.append(vis, hit); svg.append(grp);
    }
  }

  function cardFor(n) {
    if (n.type === 'start') {
      return h('div', { class: 'fb-node start', 'data-n': 'start', style: { left: `${n.x}px`, top: `${n.y}px`, width: '230px' } },
        h('div', { class: 'fb-nh', style: { background: '#f97316' } }, mi('flash_on'), h('b', {}, 'Flow start')),
        h('div', { class: 'fb-nb' }, m.trigger_type === 'keyword' ? `When a customer sends: ${m.trigger_value || '(add keywords)'}` : m.trigger_type === 'new_contact' ? 'When a new contact messages you first' : 'On any incoming message'),
        h('div', { class: 'fb-ports' }, h('div', { class: 'fb-pr' }, h('span', {}, 'Begin'), h('i', { class: 'fb-port', 'data-n': 'start', 'data-p': 'out' }))));
    }
    const meta = NODE[n.type];
    const ports = portsOf(n);
    const bad = !readOnly && issue(n);
    const card = h('div', { class: `fb-node${selected === n.id ? ' sel' : ''}${bad ? ' bad' : ''}`, 'data-n': n.id, style: { left: `${n.x}px`, top: `${n.y}px`, width: `${W}px` } },
      h('i', { class: 'fb-in', 'data-n': n.id, title: 'Connect a line here' }),
      h('div', { class: 'fb-nh', style: { background: meta.color } }, mi(meta.icon), h('b', {}, meta.label), bad ? h('span', { class: 'fb-warn', title: bad }, mi('error_outline')) : null,
        readOnly ? null : h('button', { type: 'button', class: 'fb-x', 'aria-label': 'Delete block', title: 'Delete block', onClick: (e) => { e.stopPropagation(); removeNode(n.id); } }, mi('delete'))),
      h('div', { class: 'fb-nb' }, clip(preview(n), 110) || h('em', {}, 'Empty')),
      ports.length ? h('div', { class: 'fb-ports' }, ports.map((p) => h('div', { class: 'fb-pr' }, h('span', {}, clip(p.label, 22)), h('i', { class: 'fb-port', 'data-n': n.id, 'data-p': p.id })))) : h('div', { class: 'fb-end' }, 'Flow ends here'));
    return card;
  }

  /* message-style blocks are edited right on the card: type the text, rename buttons, add or remove them */
  function editableCard(n) {
    const meta = NODE[n.type], bad = !readOnly && issue(n), ro = readOnly ? { readonly: true } : {};
    const sync = () => { if (selected === n.id) drawDrawer(); touch(); };
    const counter = (v, max) => h('span', { class: 'fb-cnt' }, `${String(v).length}/${max}`);
    const cnt = counter(n.text, 1024);
    const ta = h('textarea', { class: 'fb-ta', rows: 3, maxlength: 1024, placeholder: n.type === 'question' ? 'Type your question…' : 'Type your message…', value: n.text, ...ro,
      onInput: (e) => { n.text = e.target.value; cnt.textContent = `${n.text.length}/1024`; e.target.style.height = 'auto'; e.target.style.height = `${e.target.scrollHeight}px`; redrawEdges(); sync(); } });
    const dropEdges = (port) => { for (let j = edges.length - 1; j >= 0; j--) if (edges[j].from === n.id && edges[j].port === port) edges.splice(j, 1); };
    const optRow = (opt, max, onType, onRemove) => {
      const c = counter(opt.title, max);
      return h('div', { class: 'fb-pr edit' }, readOnly ? null : h('button', { type: 'button', class: 'fb-rm', title: 'Remove', 'aria-label': 'Remove', onClick: onRemove }, mi('close')),
        h('input', { class: 'fb-bi', value: opt.title, maxlength: max, placeholder: n.type === 'list' ? 'Item title' : 'Button name', ...ro, onInput: (e) => { onType(e.target.value); c.textContent = `${e.target.value.length}/${max}`; redrawEdges(); sync(); } }), c,
        h('i', { class: 'fb-port', 'data-n': n.id, 'data-p': opt.id }));
    };
    const rows = [];
    if (n.type === 'text' || n.type === 'media') {
      n.buttons.forEach((b, i) => rows.push(optRow(b, 20, (v) => { b.title = v; }, () => { dropEdges(b.id); n.buttons.splice(i, 1); touch(); renderNode(n); if (selected === n.id) drawDrawer(); })));
      if (!n.buttons.length) rows.push(h('div', { class: 'fb-pr' }, h('span', {}, 'Next'), h('i', { class: 'fb-port', 'data-n': n.id, 'data-p': 'out' })));
      if (!readOnly && n.buttons.length < 3) rows.push(h('button', { type: 'button', class: 'fb-add', onClick: () => { dropEdges('out'); n.buttons.push({ id: `b${rid()}`, title: '' }); touch(); renderNode(n); if (selected === n.id) drawDrawer(); } }, '+ Add Button'));
    } else if (n.type === 'list') {
      const all = n.sections.flatMap((sec) => sec.rows.map((r) => ({ sec, r })));
      all.forEach(({ sec, r }) => rows.push(optRow(r, 24, (v) => { r.title = v; }, () => { dropEdges(r.id); sec.rows.splice(sec.rows.indexOf(r), 1); if (!sec.rows.length && n.sections.length > 1) n.sections.splice(n.sections.indexOf(sec), 1); touch(); renderNode(n); if (selected === n.id) drawDrawer(); })));
      if (!readOnly && all.length < 10) rows.push(h('button', { type: 'button', class: 'fb-add', onClick: () => { n.sections.at(-1).rows.push({ id: `r${rid()}`, title: '', description: '' }); touch(); renderNode(n); if (selected === n.id) drawDrawer(); } }, '+ Add Item'));
    } else {
      rows.push(h('div', { class: 'fb-attr' }, h('span', {}, 'Save answer as'), h('input', { class: 'fb-bi', value: n.attr, placeholder: 'e.g. city', ...ro, onInput: (e) => { n.attr = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'); e.target.value = n.attr; sync(); } })));
      rows.push(h('div', { class: 'fb-pr' }, h('span', {}, 'Next'), h('i', { class: 'fb-port', 'data-n': n.id, 'data-p': 'out' })));
    }
    return h('div', { class: `fb-node${selected === n.id ? ' sel' : ''}${bad ? ' bad' : ''}`, 'data-n': n.id, style: { left: `${n.x}px`, top: `${n.y}px`, width: `${W}px` } },
      h('i', { class: 'fb-in', 'data-n': n.id, title: 'Connect a line here' }),
      h('div', { class: 'fb-nh', style: { background: meta.color } }, mi(meta.icon), h('b', {}, meta.label), bad ? h('span', { class: 'fb-warn', title: bad }, mi('error_outline')) : null,
        readOnly ? null : h('button', { type: 'button', class: 'fb-x', 'aria-label': 'Delete block', title: 'Delete block', onClick: (e) => { e.stopPropagation(); removeNode(n.id); } }, mi('delete'))),
      h('div', { class: 'fb-edit' }, n.type === 'media' ? h('div', { class: 'fb-media' }, mi(n.media_type === 'image' ? 'image' : n.media_type === 'video' ? 'videocam' : 'description'), n.media_url ? n.media_type : 'Add the file on the right →') : null, ta, h('div', { class: 'fb-cntrow' }, cnt)), ...rows);
  }
  function issue(n) {
    if (['text', 'list', 'question'].includes(n.type) && !String(n.text).trim()) return 'Write the message';
    if (n.type === 'question' && !n.attr) return 'Choose where to save the answer';
    if (n.type === 'template' && !n.template_id) return 'Choose a template';
    if (n.type === 'media' && !n.media_url) return 'Add the file';
    if (n.type === 'add_tag' && !n.tag) return 'Enter the tag';
    if (n.type === 'condition' && !n.attr) return 'Choose what to check';
    if (n.type === 'set_attr' && !n.attr) return 'Choose an attribute';
    if (n.type === 'connect' && !n.flow_id) return 'Choose a flow';
    if ((n.type === 'text' || n.type === 'media') && n.buttons.some((b) => !b.title.trim())) return 'A button has no name';
    return '';
  }
  function renderNode(n) {
    const old = world.querySelector(`.fb-node[data-n="${n.id}"]`), neu = cardFor(n);
    if (old) old.replaceWith(neu); else world.append(neu);
    wireNode(neu, n); requestAnimationFrame(redrawEdges);
  }
  function wireNode(card, n) {
    card.querySelectorAll('.fb-ta').forEach((t) => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; });
        // the whole block is a handle: press anywhere on it to select it, drag to move it anywhere
    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.fb-port,.fb-x')) return;
      if (!readOnly && n.type !== 'start') select(n.id);
      if (readOnly) return;
      e.preventDefault(); e.stopPropagation();
      const sx = e.clientX, sy = e.clientY, ox = n.x, oy = n.y; card.setPointerCapture(e.pointerId); card.classList.add('moving');
      const mv = (ev) => { n.x = Math.round(ox + (ev.clientX - sx) / view.k); n.y = Math.round(oy + (ev.clientY - sy) / view.k); card.style.left = `${n.x}px`; card.style.top = `${n.y}px`; redrawEdges(); touch(); };
      const up = () => { card.classList.remove('moving'); card.removeEventListener('pointermove', mv); card.removeEventListener('pointerup', up); card.removeEventListener('pointercancel', up); };
      card.addEventListener('pointermove', mv); card.addEventListener('pointerup', up); card.addEventListener('pointercancel', up);
    });
    card.querySelectorAll('.fb-port').forEach((p) => p.addEventListener('pointerdown', (e) => {
      if (readOnly) return;
      e.preventDefault(); e.stopPropagation();
      const from = p.dataset.n, port = p.dataset.p, a = portPos(from, port);
      const tmp = document.createElementNS('http://www.w3.org/2000/svg', 'path'); tmp.setAttribute('class', 'fb-line tmp'); svg.append(tmp); p.setPointerCapture(e.pointerId);
      const toWorld = (ev) => { const wr = world.getBoundingClientRect(); return { x: (ev.clientX - wr.left) / view.k, y: (ev.clientY - wr.top) / view.k }; };
      const mv = (ev) => { tmp.setAttribute('d', curve(a, toWorld(ev))); world.querySelectorAll('.fb-node.drop').forEach((x) => x.classList.remove('drop')); document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.fb-node:not(.start)')?.classList.add('drop'); };
      const up = (ev) => {
        p.removeEventListener('pointermove', mv); p.removeEventListener('pointerup', up); tmp.remove();
        world.querySelectorAll('.fb-node.drop').forEach((x) => x.classList.remove('drop'));
        const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.fb-node:not(.start)');
        if (target && target.dataset.n !== from) {
          const i = edges.findIndex((x) => x.from === from && x.port === port); if (i >= 0) edges.splice(i, 1);
          edges.push({ from, port, to: target.dataset.n }); touch(); redrawEdges();
        }
      };
      p.addEventListener('pointermove', mv); p.addEventListener('pointerup', up); mv(e);
    }));
  }
  function drawAll() { world.querySelectorAll('.fb-node').forEach((x) => x.remove()); for (const n of all()) { const c = cardFor(n); world.append(c); wireNode(c, n); } requestAnimationFrame(redrawEdges); }

  /* pan + zoom */
  canvas.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.fb-node') || e.target.closest('.fb-hit')) return;
    const sx = e.clientX, sy = e.clientY, ox = view.x, oy = view.y; canvas.setPointerCapture(e.pointerId); canvas.classList.add('pan');
    if (!readOnly && selected) select(null);
    const mv = (ev) => { view.x = ox + ev.clientX - sx; view.y = oy + ev.clientY - sy; applyView(); };
    const up = () => { canvas.classList.remove('pan'); canvas.removeEventListener('pointermove', mv); canvas.removeEventListener('pointerup', up); };
    canvas.addEventListener('pointermove', mv); canvas.addEventListener('pointerup', up);
  });
  const zoomAt = (f, cx, cy) => { const k2 = Math.max(0.25, Math.min(1.6, view.k * f)), r = canvas.getBoundingClientRect(); const px = (cx ?? r.width / 2), py = (cy ?? r.height / 2); view.x = px - (px - view.x) * (k2 / view.k); view.y = py - (py - view.y) * (k2 / view.k); view.k = k2; applyView(); requestAnimationFrame(redrawEdges); };
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); const r = canvas.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const fit = () => {
    const ns = all(); const r = canvas.getBoundingClientRect(); if (!ns.length || !r.width) return;
    const x1 = Math.min(...ns.map((n) => n.x)), y1 = Math.min(...ns.map((n) => n.y)), x2 = Math.max(...ns.map((n) => n.x + W + 40)), y2 = Math.max(...ns.map((n) => n.y + 200));
    view.k = Math.max(0.25, Math.min(1, Math.min((r.width - 60) / (x2 - x1), (r.height - 60) / (y2 - y1)))); view.x = 30 - x1 * view.k + (r.width - 60 - (x2 - x1) * view.k) / 2; view.y = 30 - y1 * view.k; applyView(); requestAnimationFrame(redrawEdges);
  };

  /* ---------- editing ---------- */
  function addNode(kind, at) {
    if (nodes.length >= 80) return toast('A flow can have up to 80 blocks', 'err');
    const r = canvas.getBoundingClientRect(), cx = at ? at.x : (r.width / 2 - view.x) / view.k - W / 2, cy = at ? at.y : (r.height / 2 - view.y) / view.k - 60;
    const n = { id: `n${rid()}`, x: Math.round(cx + (at ? 0 : (nodes.length % 5) * 24)), y: Math.round(cy + (at ? 0 : (nodes.length % 5) * 24)), ...DEFAULTS[kind]() };
    nodes.push(n); touch(); renderNode(n); select(n.id);
  }
  function removeNode(id) {
    const i = nodes.findIndex((n) => n.id === id); if (i < 0) return;
    nodes.splice(i, 1); for (let j = edges.length - 1; j >= 0; j--) if (edges[j].from === id || edges[j].to === id) edges.splice(j, 1);
    if (selected === id) selected = null; touch(); drawAll(); drawDrawer();
  }
  function select(id) {
    selected = id;
    world.querySelectorAll('.fb-node').forEach((c) => c.classList.toggle('sel', c.dataset.n === id));
    drawDrawer();
  }
  const attrs = () => [...new Set(['name', 'phone', 'city', 'email', ...nodes.flatMap((n) => (['question', 'set_attr', 'condition'].includes(n.type) && n.attr ? [n.attr] : []))])];

  function drawDrawer() {
    const n = selected && nodes.find((x) => x.id === selected);
    if (!n) return mount(el.drawer, h('div', { class: 'fb-empty' }, mi('touch_app'), h('b', {}, 'Select a block'), h('span', {}, 'Click any block on the canvas to edit it. Drag from the dot on its right edge to the next block to join them.'), h('span', { class: 'small' }, 'Tip: use {{name}}, {{first_name}}, {{business_name}} or any saved answer inside messages.')));
    const upd = () => { touch(); renderNode(n); };
    const meta = NODE[n.type], body = [];
    const chips = (ta) => h('div', { class: 'fb-chips' }, ['first_name', 'business_name', ...attrs().filter((a) => !['name', 'phone'].includes(a)).slice(0, 8)].map((v) => h('button', { type: 'button', onClick: () => { const s = ta.selectionStart ?? ta.value.length; ta.value = `${ta.value.slice(0, s)}{{${v}}}${ta.value.slice(s)}`; ta.dispatchEvent(new Event('input')); ta.focus(); } }, `{{${v}}}`)));
    const msg = (label = 'Message', max = 1024) => { const ta = textarea({ rows: 5, maxlength: max, value: n.text || '', placeholder: 'Type your message…', onInput: () => { n.text = ta.value; cnt.textContent = `${ta.value.length}/${max}`; upd(); } }); const cnt = h('span', { class: 'small muted' }, `${(n.text || '').length}/${max}`); return h('div', { class: 'field' }, h('label', {}, label), ta, h('div', { class: 'row', style: { justifyContent: 'space-between' } }, chips(ta), cnt)); };
    const buttonsEd = () => h('div', { class: 'field' }, h('label', {}, `Buttons (${n.buttons.length}/3)`), n.buttons.map((b, i) => h('div', { class: 'row', style: { marginBottom: '6px' } }, input({ value: b.title, maxlength: 20, placeholder: `Button ${i + 1} (max 20 letters)`, onInput: (e) => { b.title = e.target.value; upd(); } }),
      btn('', { icon: 'x', kind: 'icon ghost', size: 'sm', aria: 'Remove button', onClick: () => { edges.splice(0, edges.length, ...edges.filter((x) => !(x.from === n.id && x.port === b.id))); n.buttons.splice(i, 1); upd(); drawDrawer(); } }))),
      n.buttons.length < 3 ? btn('Add button', { size: 'sm', icon: 'plus', onClick: () => { n.buttons.push({ id: `b${rid()}`, title: '' }); upd(); drawDrawer(); } }) : null, h('div', { class: 'hint' }, 'Each button gets its own exit dot on the card, so every choice can lead somewhere different.'));
    const attrIn = (label, key, hint) => { const dl = `dl${rid()}`; return h('div', { class: 'field' }, h('label', {}, label), input({ value: n[key] || '', list: dl, placeholder: 'e.g. city', onInput: (e) => { n[key] = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'); e.target.value = n[key]; upd(); } }), h('datalist', { id: dl }, attrs().map((a) => h('option', { value: a }))), hint ? h('div', { class: 'hint' }, hint) : null); };
    if (n.type === 'text') body.push(msg(), buttonsEd());
    else if (n.type === 'media') body.push(field('File type', select([['image', 'Image'], ['video', 'Video'], ['document', 'Document']], n.media_type, { onChange: (e) => { n.media_type = e.target.value; upd(); } })), mediaField({ label: 'File', value: n.media_url, kind: n.media_type === 'image' ? 'image' : 'file', accept: 'image/png,image/jpeg,image/webp,video/mp4,application/pdf', onChange: (v) => { n.media_url = v; upd(); } }), msg('Caption'), buttonsEd());
    else if (n.type === 'list') {
      body.push(msg(), field('Menu button label', input({ value: n.button_label, maxlength: 20, onInput: (e) => { n.button_label = e.target.value; upd(); } })));
      const total = () => n.sections.reduce((a, s) => a + s.rows.length, 0);
      body.push(h('div', { class: 'field' }, h('label', {}, `List items (${total()}/10)`), n.sections.map((s, si) => h('div', { class: 'fb-sec' },
        input({ value: s.title, maxlength: 24, placeholder: 'Section title (optional)', onInput: (e) => { s.title = e.target.value; upd(); } }),
        s.rows.map((r, ri) => h('div', { class: 'fb-row' }, input({ value: r.title, maxlength: 24, placeholder: 'Item title', onInput: (e) => { r.title = e.target.value; upd(); } }), input({ value: r.description, maxlength: 72, placeholder: 'Short description (optional)', onInput: (e) => { r.description = e.target.value; } }),
          btn('', { icon: 'x', kind: 'icon ghost', size: 'sm', aria: 'Remove item', onClick: () => { edges.splice(0, edges.length, ...edges.filter((x) => !(x.from === n.id && x.port === r.id))); s.rows.splice(ri, 1); if (!s.rows.length && n.sections.length > 1) n.sections.splice(si, 1); upd(); drawDrawer(); } }))),
        total() < 10 ? btn('Add item', { size: 'sm', icon: 'plus', onClick: () => { s.rows.push({ id: `r${rid()}`, title: '', description: '' }); upd(); drawDrawer(); } }) : null))));
    } else if (n.type === 'template') {
      body.push(field('Approved template', select([['', 'Choose a template'], ...templates.map((t) => [t.id, t.name])], n.template_id || '', { onChange: (e) => { n.template_id = +e.target.value || null; upd(); } })), templates.length ? null : notice('info', 'You have no approved templates yet. Create one in Templates first.'));
      if (n.template_id) { const t = templates.find((x) => x.id === n.template_id); const cnt = (String(t?.body || '').match(/\{\{\d+\}\}/g) || []).length; for (let i = 0; i < cnt; i++) body.push(field(`Value for {{${i + 1}}}`, input({ value: n.variables[i] || '', placeholder: '{{first_name}}', onInput: (e) => { n.variables[i] = e.target.value; touch(); } }))); }
    } else if (n.type === 'question') {
      body.push(msg('Question'), attrIn('Save the answer as', 'attr', 'Use it later as {{attribute}} in messages, conditions or the contact details.'), field('Accept', select(FORMATS, n.format, { onChange: (e) => { n.format = e.target.value; upd(); } }), { hint: 'If the answer is not in this format, the customer is asked again.' }), field('Message when the answer is wrong (optional)', input({ value: n.invalid_text, onInput: (e) => { n.invalid_text = e.target.value; touch(); } })));
    } else if (n.type === 'condition') {
      body.push(attrIn('If this attribute…', 'attr'), field('Check', select([['equals', 'equals'], ['not_equals', 'does not equal'], ['contains', 'contains'], ['gt', 'is greater than'], ['lt', 'is less than'], ['exists', 'has been answered']], n.op, { onChange: (e) => { n.op = e.target.value; upd(); } })), n.op !== 'exists' ? field('Value', input({ value: n.value, onInput: (e) => { n.value = e.target.value; upd(); } })) : null, h('div', { class: 'hint' }, 'The Yes dot continues when the check is true, the No dot when it is not.'));
    } else if (n.type === 'set_attr') body.push(attrIn('Attribute', 'attr'), field('Value', input({ value: n.value, placeholder: 'Anything, or {{another_attribute}}', onInput: (e) => { n.value = e.target.value; upd(); } })));
    else if (n.type === 'add_tag') body.push(field('Tag', input({ value: n.tag, maxlength: 40, placeholder: 'e.g. interested', onInput: (e) => { n.tag = e.target.value; upd(); } }), { hint: 'The contact gets this tag. Use tags to find or message them later.' }));
    else if (n.type === 'api') {
      body.push(field('Method', select([['GET', 'GET'], ['POST', 'POST']], n.method, { onChange: (e) => { n.method = e.target.value; upd(); } })), field('Address (https://…)', input({ value: n.url, placeholder: 'https://api.yoursite.com/order?id={{order_id}}', onInput: (e) => { n.url = e.target.value; upd(); } })),
        field('Headers (one per line, optional)', textarea({ rows: 2, value: n.headers, placeholder: 'Authorization: Bearer …', onInput: (e) => { n.headers = e.target.value; } })), n.method === 'POST' ? field('Body (JSON)', textarea({ rows: 3, value: n.body, onInput: (e) => { n.body = e.target.value; } })) : null,
        h('div', { class: 'field' }, h('label', {}, 'Save from the response'), n.saves.map((s, i) => h('div', { class: 'row', style: { marginBottom: '6px' } }, input({ value: s.path, placeholder: 'data.status', onInput: (e) => { s.path = e.target.value; } }), h('span', {}, '→'), input({ value: s.attr, placeholder: 'status', style: { maxWidth: '110px' }, onInput: (e) => { s.attr = e.target.value; } }), btn('', { icon: 'x', kind: 'icon ghost', size: 'sm', aria: 'Remove', onClick: () => { n.saves.splice(i, 1); drawDrawer(); } }))), btn('Add field', { size: 'sm', icon: 'plus', onClick: () => { n.saves.push({ path: '', attr: '' }); drawDrawer(); } }), h('div', { class: 'hint' }, 'Then use {{status}} in your next message. The Success dot runs when the call works, Failed when it does not.')));
    } else if (n.type === 'connect') body.push(field('Continue in flow', select([['', 'Choose a flow'], ...flows.filter((f) => f.id !== flow.id).map((f) => [f.id, f.name])], n.flow_id || '', { onChange: (e) => { n.flow_id = +e.target.value || null; upd(); } }), { hint: 'The customer is moved into that flow, starting from its first block.' }));
    else if (n.type === 'intervention') body.push(msg('Message to the customer (optional)'), notice('info', 'The bot stops for this customer. Your team continues in Live Chat.'));
    else if (n.type === 'delay') body.push(field('Wait (seconds, up to 30)', input({ type: 'number', min: 1, max: 30, value: n.seconds, onInput: (e) => { n.seconds = Math.max(1, Math.min(30, +e.target.value || 3)); upd(); } })));
    else if (n.type === 'assign') body.push(field('Assign the chat to', select([['', 'Choose a team member'], ...agents.map((a) => [a.id, a.name])], n.user_id || '', { onChange: (e) => { n.user_id = +e.target.value || null; upd(); } })));
    mount(el.drawer, h('div', { class: 'fb-dh' }, h('span', { class: 'fb-dic', style: { background: meta.color } }, mi(meta.icon)), h('b', {}, meta.label), btn('', { icon: 'trash', kind: 'icon ghost', aria: 'Delete block', onClick: () => removeNode(n.id) })), h('div', { class: 'fb-db' }, body));
  }

  /* ---------- save / test ---------- */
  const graphOut = () => ({ start: edges.find((e) => e.from === 'start')?.to, nodes: nodes.map((n) => ({ ...n })), edges: edges.map((e) => ({ ...e })), startPos: { x: startNode.x, y: startNode.y } });
  async function save() {
    if (m.trigger_type === 'keyword' && !m.trigger_value.trim()) return toast('Add at least one keyword that starts this flow', 'err');
    if (!m.name.trim()) return toast('Give the flow a name', 'err');
    if (!edges.some((e) => e.from === 'start')) return toast('Join “Flow start” to your first block with a line', 'err');
    try { await onSave({ name: m.name.trim(), trigger_type: m.trigger_type, trigger_value: m.trigger_type === 'keyword' ? m.trigger_value.trim() : '', graph: graphOut(), active: flow.active !== false }); dirty = false; toast('Flow saved', 'ok'); close(true); }
    catch (e) { toast(e.message || 'Could not save', 'err'); }
  }
  function test() {
    if (!edges.some((e) => e.from === 'start')) return toast('Join “Flow start” to your first block first', 'err');
    phone = flowPhone({ graph: graphOut() });
    mount(el.phone, h('div', { class: 'fb-ph-h' }, h('b', {}, 'Test your flow'), h('span', {}, btn('', { icon: 'refresh', kind: 'icon ghost', aria: 'Restart', onClick: () => phone.restart() }), btn('', { icon: 'x', kind: 'icon ghost', aria: 'Close test', onClick: () => { el.phone.classList.add('hidden'); } }))), phone, h('div', { class: 'fb-ph-n' }, 'A safe test. Nothing is sent to anyone.'));
    el.phone.classList.remove('hidden');
  }
  const root = h('div', { class: 'fb', role: 'dialog', 'aria-modal': 'true' });
  async function close(force) {
    if (!force && dirty && !readOnly && !(await confirmDialog({ title: 'Leave without saving?', message: 'Your changes to this flow will be lost.', confirmLabel: 'Leave', danger: true }))) return;
    document.removeEventListener('keydown', onKey); root.remove(); document.body.classList.remove('co-open');
  }
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-back, .modal')) close(); if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !e.target.closest('input,textarea,select,[contenteditable]') && !readOnly) { e.preventDefault(); removeNode(selected); } };

  /* ---------- layout ---------- */
  el.drawer = h('aside', { class: 'fb-drawer' }); el.phone = h('aside', { class: 'fb-phone hidden' });
  const kw = input({ value: m.trigger_value, placeholder: 'e.g. hi, price, book', onInput: () => { m.trigger_value = kw.value; renderNode(startNode); touch(); } });
  const tt = select([['keyword', 'Customer sends a keyword'], ['any_message', 'Any incoming message'], ['new_contact', 'A new contact messages first']], m.trigger_type, { onChange: () => { m.trigger_type = tt.value; kw.classList.toggle('hidden', tt.value !== 'keyword'); renderNode(startNode); touch(); } });
  kw.classList.toggle('hidden', m.trigger_type !== 'keyword');
  const nameIn = input({ value: m.name, placeholder: 'Flow name', maxlength: 80, onInput: () => { m.name = nameIn.value; touch(); } });
  const bar = readOnly
    ? h('div', { class: 'fb-bar' }, h('button', { type: 'button', class: 'fb-back', onClick: () => close(true), 'aria-label': 'Close' }, mi('close')), h('b', { class: 'fb-title' }, title || flow.name), h('span', { class: 'grow' }), extraTop, onDemo ? btn('Live demo', { icon: 'play', onClick: onDemo }) : null, onUse ? btn('Use this template', { kind: 'primary', onClick: () => { close(true); onUse(); } }) : null)
    : h('div', { class: 'fb-bar' }, h('button', { type: 'button', class: 'fb-back', onClick: () => close(), 'aria-label': 'Back' }, mi('arrow_back')), nameIn, tt, kw, h('span', { class: 'grow' }), btn('Test', { icon: 'play', onClick: test }), btn('Save flow', { kind: 'primary', icon: 'check', onClick: save }));
  const pal = h('aside', { class: 'fb-pal' }, PALETTE.map(([cap, items]) => h('div', {}, h('div', { class: 'fb-cap' }, cap), h('div', { class: 'fb-pg' }, items.map(([k, label, icon]) => h('button', { type: 'button', class: 'fb-pi', draggable: 'true', title: 'Click to add, or drag onto the canvas',
    onClick: () => addNode(k), onDragstart: (e) => { e.dataTransfer.setData('text/plain', k); } }, mi(icon || NODE[DEFAULTS[k]().type].icon), h('span', {}, label)))))));
  canvas.addEventListener('dragover', (e) => e.preventDefault());
  canvas.addEventListener('drop', (e) => { e.preventDefault(); const k = e.dataTransfer.getData('text/plain'); if (!DEFAULTS[k]) return; const r = world.getBoundingClientRect(); addNode(k, { x: (e.clientX - r.left) / view.k - W / 2, y: (e.clientY - r.top) / view.k - 20 }); });
  const zoom = h('div', { class: 'fb-zoom' }, btn(mi('add'), { kind: 'icon', aria: 'Zoom in', onClick: () => zoomAt(1.2) }), btn(mi('remove'), { kind: 'icon', aria: 'Zoom out', onClick: () => zoomAt(0.83) }), btn(mi('fit_screen'), { kind: 'icon', aria: 'Fit to screen', onClick: fit }));
  mount(root, bar, h('div', { class: `fb-body${readOnly ? ' ro' : ''}` }, readOnly ? null : pal, h('div', { class: 'fb-main' }, canvas, zoom, readOnly ? null : null), readOnly ? null : el.drawer, el.phone));
  document.body.append(root); document.body.classList.add('co-open'); document.addEventListener('keydown', onKey);
  applyView(); drawAll(); if (!readOnly) drawDrawer();
  requestAnimationFrame(() => { fit(); });
  return { close, root };
}
