// Node-graph view of an automation flow: a trigger node followed by one node per step, joined by curved links.
import { h } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const ICON = {
  trigger_keyword: '<path d="M13 2 3 14h9l-1 8 10-12h-9z" fill="currentColor" stroke="none"/>',
  trigger_new_contact: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-6 6.5-6s6.5 2.4 6.5 6"/><path d="M19 8v6M16 11h6"/>',
  trigger_any_message: '<path d="M21 12a9 9 0 1 1-3.5-7.1L21 3l-1.1 4.4A9 9 0 0 1 21 12z"/>',
  send_text: '<path d="M21 12a9 9 0 1 1-3.5-7.1L21 3l-1.1 4.4A9 9 0 0 1 21 12z"/><path d="M8 11h8M8 15h5"/>',
  send_image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 9"/>',
  send_template: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  wait: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  add_tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/>',
  assign_agent: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  pause_bot: '<path d="M7 12V5a1.5 1.5 0 0 1 3 0v6M10 11V3.5a1.5 1.5 0 0 1 3 0V11M13 11V5a1.5 1.5 0 0 1 3 0v8"/><path d="M7 12a1.5 1.5 0 0 0-3 0v3c0 4 3 6 6 6h2c3 0 5-2 5-5v-3a1.5 1.5 0 0 0-3 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const COLOR = { trigger_keyword: '#ff7a45', trigger_new_contact: '#ff7a45', trigger_any_message: '#ff7a45', send_text: '#7a93ff', send_image: '#f472b6', send_template: '#2dd4bf', wait: '#f5b53d', add_tag: '#35e0a1', assign_agent: '#b197fc', pause_bot: '#ff6b6b', plus: '#8b93a7' };
const LABEL = { send_text: 'Send message', send_image: 'Send image', send_template: 'Send template', wait: 'Wait', add_tag: 'Add tag', assign_agent: 'Assign agent', pause_bot: 'Human takeover' };
const TRIG = { keyword: 'Keyword', any_message: 'Any message', new_contact: 'New contact' };
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const sub = (s) => (s.type === 'send_text' ? clip(s.text, 20) : s.type === 'wait' ? `${s.seconds || 5} seconds` : s.type === 'add_tag' ? clip(s.tag, 20) : s.type === 'send_image' ? clip(s.text, 20) : '');
const svg = (name, size) => { const e = document.createElementNS(NS, 'svg'); e.setAttribute('viewBox', '0 0 24 24'); e.setAttribute('width', size); e.setAttribute('height', size); e.setAttribute('fill', 'none'); e.setAttribute('stroke', 'currentColor'); e.setAttribute('stroke-width', '1.8'); e.setAttribute('stroke-linecap', 'round'); e.setAttribute('stroke-linejoin', 'round'); e.innerHTML = ICON[name]; return e; };

/**
 * flowCanvas({ trigger: { trigger_type, trigger_value }, steps: [...], compact, onSelect(i), onAdd })
 * Interactive when onSelect/onAdd are given (editor); read-only otherwise (cards).
 */
export function flowCanvas({ trigger, steps, compact = false, onSelect, onAdd }) {
  const S = compact ? 54 : 70, GAP = compact ? 112 : 150, PADX = compact ? 40 : 56, LBL = compact ? 40 : 46;
  const items = [{ kind: 'trigger', key: `trigger_${trigger.trigger_type}`, label: TRIG[trigger.trigger_type] || 'Trigger', sub: trigger.trigger_type === 'keyword' ? clip((trigger.trigger_value || '').split(',').slice(0, 2).join(', '), 20) : trigger.trigger_type === 'new_contact' ? 'First message' : 'Every chat' },
    ...steps.map((s, i) => ({ kind: 'step', i, key: s.type, label: LABEL[s.type] || s.type, sub: sub(s) }))];
  if (onAdd) items.push({ kind: 'add', key: 'plus', label: '', sub: '' });
  const wave = compact ? 16 : 26, cy = wave + S / 2 + 6;
  const pos = items.map((it, i) => ({ x: PADX + i * GAP, y: cy + (i % 2 ? wave : -wave * .0) }));
  const width = PADX * 2 + (items.length - 1) * GAP + S, height = cy + wave + S / 2 + LBL + 14;
  const root = h('div', { class: `fc${compact ? ' compact' : ''}` });
  const scroller = h('div', { class: 'fc-scroll' }); root.appendChild(scroller);
  const stage = h('div', { class: 'fc-stage', style: { width: `${width}px`, height: `${height}px` } }); scroller.appendChild(stage);
  const edges = document.createElementNS(NS, 'svg'); edges.setAttribute('width', width); edges.setAttribute('height', height); edges.setAttribute('class', 'fc-edges'); stage.appendChild(edges);
  for (let i = 0; i < items.length - 1; i++) {
    const a = pos[i], b = pos[i + 1], x1 = a.x + S, y1 = a.y, x2 = b.x, y2 = b.y, dx = (x2 - x1) * .5;
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`); p.setAttribute('class', items[i + 1].kind === 'add' ? 'fc-link dash' : 'fc-link'); edges.appendChild(p);
    for (const [x, y] of [[x1, y1], [x2, y2]]) { const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 3.2); c.setAttribute('class', 'fc-port'); edges.appendChild(c); }
  }
  items.forEach((it, i) => {
    const p = pos[i], color = COLOR[it.key] || '#8b93a7';
    const interactive = (it.kind === 'step' && onSelect) || (it.kind === 'add' && onAdd);
    const node = h('button', { type: 'button', class: `fc-node ${it.kind}`, style: { left: `${p.x}px`, top: `${p.y - S / 2}px`, width: `${S}px`, height: `${S}px`, color }, tabindex: interactive ? '0' : '-1' });
    node.appendChild(svg(it.key, compact ? 24 : 30));
    if (it.kind === 'trigger') node.appendChild(h('span', { class: 'fc-bolt', style: { height: `${S * .5}px` } }, ''));
    if (it.kind === 'step' && onSelect) { node.dataset.i = it.i; node.addEventListener('click', () => onSelect(it.i)); }
    if (it.kind === 'add') { node.setAttribute('aria-label', 'Add a step'); node.title = 'Add a step'; node.addEventListener('click', () => onAdd()); }
    if (it.kind === 'step') node.title = `${it.label}${it.sub ? `: ${it.sub}` : ''}`;
    stage.appendChild(node);
    if (it.kind !== 'add') stage.appendChild(h('div', { class: 'fc-label', style: { left: `${p.x + S / 2 - GAP / 2 + 8}px`, top: `${p.y + S / 2 + 8}px`, width: `${GAP - 16}px` } }, h('b', {}, it.label), it.sub ? h('span', {}, it.sub) : null));
  });
  return root;
}
