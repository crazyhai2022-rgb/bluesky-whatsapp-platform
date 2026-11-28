import { icon } from './icons.js';
import { get, post, uploadFile, ApiError } from './api.js';

/* ---------- DOM builder (always uses textContent, so user data can never inject HTML) ---------- */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected' || k === 'readOnly' || k === 'indeterminate') el[k] = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  add(el, children);
  return el;
}
function add(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const mount = (el, ...children) => { clear(el); add(el, children); return el; };
export { icon };

/* ---------- formatting ---------- */
const dtf = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const dttf = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
const tf = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
export const fmtDate = (d) => (d ? dtf.format(new Date(d)) : '—');
export const fmtDateTime = (d) => (d ? dttf.format(new Date(d)) : '—');
export const fmtTime = (d) => tf.format(new Date(d));
export const num = (n) => new Intl.NumberFormat('en-IN').format(n ?? 0);
export const money = (n, cur = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n ?? 0);
export const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
export function timeAgo(d) {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m`; if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`; return fmtDate(d);
}
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '');

export function download(filename, content, mime = 'text/csv') {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = h('a', { href: url, download: filename }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function copyText(text, label = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(label, 'ok'); }
  catch { const t = h('textarea', { style: { position: 'fixed', opacity: 0 } }); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); toast(label, 'ok'); }
}

/* ---------- toast / modal / confirm ---------- */
let toasts;
export function toast(msg, kind = '') {
  if (!toasts) { toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toasts); }
  const upgrade = kind === 'err' && /upgrade/i.test(String(msg));
  const t = h('div', { class: `toast ${kind}` }, msg, upgrade ? h('button', { class: 'toast-act', onClick: () => { location.hash = '#/subscription'; t.remove(); } }, 'Upgrade plan') : null);
  toasts.append(t);
  setTimeout(() => t.remove(), upgrade ? 12000 : kind === 'err' ? 7000 : 3500);
}
export function openModal({ title, body, actions = [], size = '', onClose }) {
  const prevFocus = document.activeElement;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); prevFocus?.focus?.(); onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const footer = actions.length ? h('div', { class: 'modal-f' }, actions.map((a) => btn(a.label, { kind: a.primary ? 'primary' : a.danger ? 'danger solid' : '', onClick: async () => { const r = await a.onClick?.(close, modal); if (r !== false && !a.keepOpen) close(); } }))) : null;
  const modal = h('div', { class: `modal ${size}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'modal-h' }, h('h2', {}, title), h('button', { class: 'btn icon ghost', 'aria-label': 'Close', onClick: close }, icon('x'))),
    h('div', { class: 'modal-b' }, body), footer);
  const overlay = h('div', { class: 'overlay', onMousedown: (e) => { if (e.target === overlay) close(); } }, modal);
  document.body.append(overlay); document.addEventListener('keydown', esc);
  modal.querySelector('input,textarea,select')?.focus();
  return { close, modal, overlay };
}
export const confirmDialog = ({ title = 'Are you sure?', message, confirmLabel = 'Confirm', danger = false }) =>
  new Promise((resolve) => {
    let done = false;
    openModal({ title, body: h('p', {}, message), onClose: () => { if (!done) resolve(false); },
      actions: [{ label: 'Cancel', onClick: () => { done = true; resolve(false); } }, { label: confirmLabel, primary: !danger, danger, onClick: () => { done = true; resolve(true); } }] });
  });

/* ---------- controls ---------- */
export function btn(label, opts = {}) {
  const b = h('button', { class: `btn ${opts.kind || ''} ${opts.size || ''}`.trim(), type: opts.type || 'button', title: opts.title, disabled: opts.disabled, 'aria-label': opts.aria },
    opts.icon && icon(opts.icon, 'sm'), label);
  if (opts.onClick) b.addEventListener('click', async (e) => {
    if (b.classList.contains('loading')) return;
    b.classList.add('loading');
    try { await opts.onClick(e, b); } catch (err) { toast(err.message || 'Something went wrong', 'err'); } finally { b.classList.remove('loading'); }
  });
  return b;
}
export const iconBtn = (name, title, onClick, kind = 'ghost') => btn('', { icon: name, kind: `icon ${kind}`, title, aria: title, onClick });
export const input = (props = {}) => h('input', { class: 'input', type: 'text', ...props });
/** Password input with a show/hide eye button. The returned node still exposes .value / .focus() like a plain input. */
export function passwordField(props = {}) {
  const i = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', ...props });
  const eye = h('button', { type: 'button', class: 'eye', 'aria-label': 'Show password', 'aria-pressed': 'false', title: 'Show / hide password' }, icon('eye', 'sm'));
  eye.addEventListener('click', () => { const show = i.type === 'password'; i.type = show ? 'text' : 'password'; eye.replaceChildren(icon(show ? 'eyeoff' : 'eye', 'sm')); eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); eye.setAttribute('aria-pressed', String(show)); });
  const w = h('div', { class: 'pw-wrap' }, i, eye);
  Object.defineProperty(w, 'value', { get: () => i.value, set: (v) => { i.value = v; } });
  w.focus = () => i.focus();
  w.inputEl = i;
  return w;
}
export const textarea = (props = {}) => h('textarea', { class: 'input', ...props });
export function select(options, value, props = {}) {
  const s = h('select', { class: 'input', ...props }, options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(v) === String(value) }, l); }));
  s.value = value ?? options[0]?.[0] ?? options[0]; return s;
}
export const field = (label, control, { hint, error } = {}) => h('div', { class: 'field' }, label && h('label', {}, label), control, hint && h('div', { class: 'hint' }, hint), error && h('div', { class: 'err' }, error));
export function toggle(checked, onChange, label) {
  const i = h('input', { type: 'checkbox', checked: !!checked, onChange: () => onChange?.(i.checked) });
  return h('label', { class: 'row', style: { cursor: 'pointer' } }, h('span', { class: 'switch' }, i, h('span')), label && h('span', {}, label));
}
export const check = (label, checked, onChange) => { const i = h('input', { type: 'checkbox', checked: !!checked, onChange: () => onChange?.(i.checked) }); return h('label', { class: 'check' }, i, label); };
export const badge = (text, kind = '') => h('span', { class: `badge ${kind}` }, text);
const STATUS_KIND = { APPROVED: 'ok', PENDING: 'warn', REJECTED: 'bad', DRAFT: '', PAUSED: 'warn', DISABLED: 'bad', connected: 'ok', error: 'bad', saved: 'warn', not_configured: '', disconnected: '', read: 'ok', delivered: 'info', sent: 'info', failed: 'bad', queued: 'warn', sending: 'warn', received: '', completed: 'ok', running: 'info', scheduled: 'warn', cancelled: '', draft: '', active: 'ok', suspended: 'bad', pending: 'warn', confirmed: 'info', shipped: 'info', delivered_o: 'ok', paid: 'ok', created: '', pending_manual: 'warn', trial: 'warn', expired: 'bad' };
export const statusBadge = (s) => badge(cap(String(s)), STATUS_KIND[s] ?? '');
export const notice = (kind, ...children) => h('div', { class: `notice ${kind}` }, icon(kind === 'ok' ? 'check' : kind === 'bad' || kind === 'warn' ? 'alert' : 'info'), h('div', { class: 'grow' }, children));
export const empty = ({ title, text, actions = [] }) => h('div', { class: 'empty' }, h('h3', {}, title), text && h('p', {}, text), actions.length ? h('div', { class: 'row' }, actions) : null);
export const loading = () => h('div', { class: 'empty' }, h('span', { class: 'spin' }));
export const avatar = (c, cls = '') => h('div', { class: `avatar ${cls}${c?.avatar ? ' has-img' : ''}` }, c?.avatar ? h('img', { src: `/brand/avatars/${c.avatar}.svg`, alt: '' }) : c?.photo_url ? h('img', { src: c.photo_url, alt: '' }) : initials(c?.name || c?.phone));
export const tabs = (items, active, onChange) => h('div', { class: 'tabs', role: 'tablist' }, items.map(([k, l]) => h('button', { class: `tab ${k === active ? 'active' : ''}`, role: 'tab', 'aria-selected': k === active, onClick: () => onChange(k) }, l)));
export const pills = (items, active, onChange) => h('div', { class: 'pills' }, items.map(([k, l]) => h('button', { class: `pill ${k === active ? 'active' : ''}`, onClick: () => onChange(k) }, l)));

export function copyField(value, { secret = false } = {}) {
  const i = h('input', { class: 'input', readOnly: true, value, onFocus: () => i.select() });
  return h('div', { class: 'copyable' }, i, btn('Copy', { icon: 'copy', size: 'sm', onClick: () => copyText(value) }));
}

export function pager({ page, limit, total }, onChange) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return h('div', { class: 'pager' }, h('span', {}, total ? `${(page - 1) * limit + 1}–${Math.min(page * limit, total)} of ${num(total)}` : '0 results'),
    h('span', { class: 'right row' }, btn('', { icon: 'back', kind: 'icon', disabled: page <= 1, aria: 'Previous page', onClick: () => onChange(page - 1) }), h('span', {}, `${page} / ${pages}`), btn('', { icon: 'arrow', kind: 'icon', disabled: page >= pages, aria: 'Next page', onClick: () => onChange(page + 1) })));
}

/** Upload field: choose a file (uploaded to the server) or paste a public URL. */
export function mediaField({ label, value = '', accept = 'image/png,image/jpeg,image/webp,image/gif', purpose = 'media', onChange, hint, kind = 'image' }) {
  let val = value;
  const urlInput = input({ placeholder: 'https://… or upload a file', value: val, onInput: () => { val = urlInput.value.trim(); preview(); onChange?.(val); } });
  const prev = h('div');
  const preview = () => mount(prev, val && kind === 'image' ? h('img', { class: 'preview-img', src: val, alt: 'Preview', onError: (e) => e.target.replaceWith(h('span', { class: 'muted small' }, 'Preview unavailable')) }) : val ? h('span', { class: 'small muted' }, val.split('/').pop()) : null);
  const fileIn = h('input', { type: 'file', accept, class: 'hidden', onChange: async () => {
    const f = fileIn.files[0]; if (!f) return;
    try { const r = await uploadFile(f, { purpose }); val = r.url; urlInput.value = val; preview(); onChange?.(val); toast('File uploaded', 'ok'); } catch (e) { toast(e.message, 'err'); }
    fileIn.value = '';
  } });
  preview();
  return field(label, h('div', { class: 'col gap-4' }, h('div', { class: 'input-group' }, urlInput, btn('Upload', { icon: 'upload', onClick: () => fileIn.click() }), fileIn), prev), { hint });
}

/* ---------- page header + per-page tutorial video ---------- */
const HIDE_KEY = 'bsa.tutorials.hidden';
const hiddenSet = () => { try { return new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]')); } catch { return new Set(); } };
const saveHidden = (s) => localStorage.setItem(HIDE_KEY, JSON.stringify([...s]));
const ytThumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

export function openVideo(v) {
  if (!v.video_id) return toast('No video has been added for this page yet', 'err');
  openModal({ title: v.title, size: 'lg', body: h('div', {}, h('div', { class: 'video-frame' }, h('iframe', { src: `https://www.youtube-nocookie.com/embed/${v.video_id}?autoplay=1&rel=0`, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, title: v.title, referrerpolicy: 'strict-origin-when-cross-origin' })), v.description && h('p', { class: 'muted mt' }, v.description)) });
}

export function tutorialParts(pageKey) {
  const card = h('div', { class: 'tutorial hidden', 'data-tutorial': pageKey });
  const showBtn = h('button', { class: 'help-toggle hidden', title: 'Show the tutorial video for this page', onClick: () => setHidden(false) }, icon('video2', 'sm'), 'Show tutorial');
  let videos = [];
  let hid = false;
  function setHidden(v) { hid = v; sync(); post('/api/tutorials/hide', { page_key: pageKey, hidden: v }, { noProject: true }).catch(() => {}); }
  function sync() {
    card.classList.toggle('hidden', hid || !videos.length);
    showBtn.classList.toggle('hidden', !hid || !videos.length);
  }
  get(`/api/tutorials?page=${encodeURIComponent(pageKey)}`, { noProject: true, silent401: true }).then(({ tutorials, hidden }) => {
    videos = tutorials;
    hid = (hidden || []).includes(pageKey);
    if (!hid && hiddenSet().has(pageKey)) { hid = true; post('/api/tutorials/hide', { page_key: pageKey, hidden: true }, { noProject: true }).catch(() => {}); } // carry over what was hidden before this change
    const old = hiddenSet(); if (old.delete(pageKey)) saveHidden(old);
    if (!videos.length) return;
    mount(card,
      h('div', { class: 'thumbs' }, videos.slice(0, 3).map((v) => h('button', { class: 'thumb', title: `Play: ${v.title}`, 'aria-label': `Play: ${v.title}`, onClick: () => openVideo(v) },
        v.video_id ? h('img', { src: ytThumb(v.video_id), alt: '', loading: 'lazy' }) : null, h('span', { class: 'play' }, h('span', {}, icon('play', 'fill sm')))))),
      h('div', { class: 'txt' }, h('b', {}, videos[0].title), h('span', {}, videos[0].description || 'Watch a short walkthrough of this page.'), ' ',
        h('a', { href: '#', onClick: (e) => { e.preventDefault(); openVideo(videos[0]); } }, 'Click here to watch')),
      h('button', { class: 'close', title: 'Hide this tutorial (you can bring it back from the page header)', 'aria-label': 'Hide tutorial', onClick: () => setHidden(true) }, icon('x', 'sm'), 'Hide tutorial'));
    sync();
  }).catch(() => {});
  return { card, showBtn };
}

export function pageHead({ title, subtitle, actions = [], tutorial }) {
  const t = tutorial ? tutorialParts(tutorial) : null;
  return h('div', {},
    h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('h1', {}, title), subtitle && h('p', {}, subtitle)), h('div', { class: 'actions' }, t?.showBtn, actions)),
    t?.card);
}

/** Show a friendly message for any thrown API error inside a page. */
export const errorBox = (err, retry) => h('div', { class: 'card' }, empty({ title: err instanceof ApiError && err.status === 403 ? 'No access' : 'Could not load this page', text: err.message, actions: retry ? [btn('Try again', { icon: 'refresh', onClick: retry })] : [] }));
