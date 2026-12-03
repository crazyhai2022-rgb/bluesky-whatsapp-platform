// WhatsApp-like actions on a chat message: reactions, reply, copy, edit-and-resend, delete.
// Desktop: the small arrow or right click opens a menu. Phone: long press opens a bottom sheet.
import { h, icon } from './ui.js';

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const MORE = '🔥 🎉 👏 💯 ✅ 😍 😊 🤝 🙌 👌 💪 🤩 😎 🥳 🤔 😅 😡 👎 ⭐ 🎁 💰 🚀'.split(' ');
let openMenu = null;

export function closeMenu() { openMenu?.(); openMenu = null; }

export function attachMenu(bubble, show) {
  bubble.append(h('button', { type: 'button', class: 'msg-more', 'aria-label': 'Message options', title: 'Message options', onClick: (e) => { e.stopPropagation(); show(); } }, '⌄'));
  bubble.addEventListener('contextmenu', (e) => { if (e.target.closest('a,video')) return; e.preventDefault(); show(); });
  let timer = null, x = 0, y = 0;
  const stop = () => { clearTimeout(timer); timer = null; };
  bubble.addEventListener('touchstart', (e) => { ({ clientX: x, clientY: y } = e.touches[0]); stop(); timer = setTimeout(show, 450); }, { passive: true });
  bubble.addEventListener('touchmove', (e) => { if (Math.hypot(e.touches[0].clientX - x, e.touches[0].clientY - y) > 10) stop(); }, { passive: true });
  bubble.addEventListener('touchend', stop); bubble.addEventListener('touchcancel', stop);
}

export function messageMenu(bubble, m, a) {
  if (openMenu && bubble.classList.contains('picked')) return; // long press also fires "contextmenu" on Android
  closeMenu();
  const run = (fn) => () => { closeMenu(); fn(); };
  const emojiBtn = (x) => h('button', { type: 'button', class: m.reaction === x ? 'on' : '', 'aria-label': `React ${x}`, onClick: run(() => a.react(m.reaction === x ? '' : x)) }, x);
  const more = h('div', { class: 'mm-more hidden' }, MORE.map(emojiBtn));
  const item = (label, ico, fn, cls = '') => (fn ? h('button', { type: 'button', class: `mm-item ${cls}`, onClick: run(fn) }, icon(ico, 'sm'), label) : null);
  const box = h('div', { class: 'msg-menu', role: 'menu' },
    a.react ? h('div', { class: 'mm-react' }, QUICK.map(emojiBtn), h('button', { type: 'button', class: 'mm-plus', 'aria-label': 'More reactions', onClick: () => { more.classList.toggle('hidden'); place(); } }, '+')) : null,
    a.react ? more : null,
    h('div', { class: 'mm-list' }, item('Reply', 'reply', a.reply), item('Copy', 'copy', a.copy), item('Edit & send again', 'edit', a.edit), item('Delete', 'trash', a.remove, 'danger')));
  const back = h('div', { class: 'msg-back', onClick: closeMenu });
  function place() {
    if (window.matchMedia('(max-width: 800px)').matches) return; // phones use the bottom sheet from the stylesheet
    const r = bubble.getBoundingClientRect(), w = box.offsetWidth, tall = box.offsetHeight;
    box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, bubble.classList.contains('out') ? r.right - w : r.left))}px`;
    box.style.top = `${Math.max(8, Math.min(innerHeight - tall - 8, r.top + 28))}px`;
  }
  document.body.append(back, box);
  bubble.classList.add('picked');
  place();
  const onKey = (e) => e.key === 'Escape' && closeMenu();
  document.addEventListener('keydown', onKey);
  // ignore the tap that ends a long press, otherwise it would close the sheet at once
  const born = Date.now();
  back.onclick = () => Date.now() - born > 350 && closeMenu();
  openMenu = () => { back.remove(); box.remove(); bubble.classList.remove('picked'); document.removeEventListener('keydown', onKey); };
}

const label = (x) => x.body || (x.template_name ? `Template: ${x.template_name}` : { image: '📷 Photo', video: '🎥 Video', audio: '🎤 Audio', document: '📄 Document' }[x.type] || 'Message');

export function quoteView(x, contact, jump) {
  if (!x) return null;
  return h('div', { class: 'quote', onClick: jump ? () => jump(x.id) : null }, h('b', {}, x.direction === 'out' ? 'You' : contact.name || contact.phone), h('span', {}, label(x)));
}

export function reactionView(m) {
  const list = [m.peer_reaction, m.reaction].filter(Boolean);
  return list.length ? h('div', { class: 'reacts' }, list.join(' ')) : null;
}
