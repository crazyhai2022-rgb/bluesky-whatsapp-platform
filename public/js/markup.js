// Tiny, safe text-to-DOM renderer for pages and blog posts.
//   ## Heading   ### Sub-heading   - bullet   **bold**   [label](https://link)   blank line = new paragraph
// Everything goes through textContent / createElement, so content can never inject HTML or scripts.
const SAFE = /^(https?:\/\/|mailto:|tel:|\/|#)/i;
function inline(parent, text) {
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.append(document.createTextNode(text.slice(last, m.index)));
    if (m[1] !== undefined) { const b = document.createElement('strong'); b.textContent = m[1]; parent.append(b); }
    else if (SAFE.test(m[3])) { const a = document.createElement('a'); a.href = m[3]; a.textContent = m[2]; if (/^https?:/i.test(m[3])) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } parent.append(a); }
    else parent.append(document.createTextNode(m[0]));
    last = re.lastIndex;
  }
  if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}
export function renderMarkup(text) {
  const root = document.createElement('div'); root.className = 'prose';
  let para = [], list = null;
  const flushPara = () => { if (!para.length) return; const p = document.createElement('p'); para.forEach((l, i) => { if (i) p.append(document.createElement('br')); inline(p, l); }); root.append(p); para = []; };
  const flushList = () => { if (list) { root.append(list); list = null; } };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { flushPara(); flushList(); continue; }
    const h = line.match(/^(#{2,3})\s+(.*)$/);
    if (h) { flushPara(); flushList(); const e = document.createElement(h[1].length === 2 ? 'h2' : 'h3'); inline(e, h[2]); root.append(e); continue; }
    if (/^-\s+/.test(line)) { flushPara(); if (!list) list = document.createElement('ul'); const li = document.createElement('li'); inline(li, line.replace(/^-\s+/, '')); list.append(li); continue; }
    flushList(); para.push(line);
  }
  flushPara(); flushList();
  return root;
}
