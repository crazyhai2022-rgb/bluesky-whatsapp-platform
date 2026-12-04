// A message tone when a customer message arrives, on any page of the dashboard and the chat app.
// The tone is /brand/message-tone.mp3 (a generated beep if it cannot load). Browsers allow sound only after the first tap or key press.
// When the tab or app is in the background, a phone / desktop notification is shown too (after the person allows it).
import { get, post, store } from './api.js';
import { S, can, hooks } from './state.js';
import { h, icon, toast } from './ui.js';

const KEY = 'bsa.sound', SEEN = 'bsa.sound.seen';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };
export const soundOn = () => read(KEY) !== 'off';

let audio = null, tone = null, loading = null;
// the tone is downloaded and decoded once, ready before the first message
const loadTone = () => (loading ||= fetch('/brand/message-tone.mp3').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
  .then((b) => new Promise((ok, no) => audio.decodeAudioData(b, ok, no))).then((x) => { tone = x; }).catch(() => { loading = null; }));
const unlock = () => {
  const A = window.AudioContext || window.webkitAudioContext;
  if (!A) return;
  audio ||= new A();
  if (audio.state !== 'running') audio.resume().catch(() => {});
  loadTone();
};
['pointerdown', 'keydown', 'touchend'].forEach((e) => window.addEventListener(e, unlock, { capture: true, passive: true }));

export function ding() {
  if (!audio || audio.state !== 'running') return false;
  if (tone) { const s = audio.createBufferSource(); s.buffer = tone; s.connect(audio.destination); s.start(); return true; }
  const t = audio.currentTime;
  for (const [freq, at] of [[880, 0], [1318.5, 0.13]]) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(0.35, t + at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.32);
    o.connect(g).connect(audio.destination);
    o.start(t + at); o.stop(t + at + 0.34);
  }
  return true;
}

const canNotify = () => 'Notification' in window;
// Android only shows notifications through a service worker
const worker = () => navigator.serviceWorker?.register('/sw.js').then(() => navigator.serviceWorker.ready).catch(() => null);
// register this device with the server so notifications arrive even when the app is closed (or remove it)
export async function syncPush() {
  if (!canNotify() || !('PushManager' in window) || Notification.permission !== 'granted' || !store.token) return false;
  const reg = await worker(); if (!reg?.pushManager) return false;
  let sub = await reg.pushManager.getSubscription();
  if (!soundOn()) { if (sub) await stopPush(); return false; }
  const { key } = await get('/api/push/key', { noProject: true });
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const old = sub?.options?.applicationServerKey;
  if (old && String(new Uint8Array(old)) !== String(raw)) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  const j = sub.toJSON();
  await post('/api/push/subscribe', { endpoint: j.endpoint, keys: j.keys }, { noProject: true });
  pushing = true;
  return true;
}
export async function stopPush() {
  pushing = false;
  try {
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
    if (!sub) return;
    const told = store.token ? post('/api/push/unsubscribe', { endpoint: sub.endpoint }, { noProject: true, silent401: true }).catch(() => {}) : null; // read the token before sign-out clears it
    await Promise.all([told, sub.unsubscribe()]);
  } catch { /* nothing to remove */ }
}
let pushing = false;
async function popup(title, body, contactId) {
  if ((pushing && document.hidden) || !canNotify() || Notification.permission !== 'granted') return; // in the background the server's push is the one shown
  const url = `${location.pathname}#/inbox${contactId ? `?contact=${contactId}` : ''}`;
  const opts = { body, icon: '/brand/app-192.png', badge: '/brand/app-192.png', tag: `chat-${contactId || 'new'}`, renotify: true, silent: soundOn(), data: { url } };
  try { const reg = await worker(); if (reg) return await reg.showNotification(title, opts); } catch { /* fall back below */ }
  try { const n = new Notification(title, opts); n.onclick = () => { window.focus(); location.href = url; n.close(); }; } catch { /* not supported here */ }
}
async function announce() {
  const { conversations } = await get('/api/inbox/conversations').catch(() => ({ conversations: [] }));
  const c = [...conversations].sort((x, y) => String(y.last_inbound_at || '').localeCompare(String(x.last_inbound_at || '')))[0];
  const title = c ? c.name || c.phone : 'New WhatsApp message', body = c?.last_message_preview || 'Open the chat to read it';
  // reading that very chat right now: the ding is enough
  if (c && !document.hidden && document.hasFocus() && document.querySelector(`#chat-body[data-cid="${c.id}"]`)) return;
  if (!document.hidden) card(title, body, c?.id);
  popup(title, body, c?.id); // the phone / computer's own notification, also while the website is open
}

// WhatsApp-style banner inside the website: tap it to open that chat
let shown = null, hideTimer = null;
function card(title, body, contactId) {
  const close = () => { clearTimeout(hideTimer); shown?.remove(); shown = null; };
  close();
  shown = h('div', { class: 'msg-card', role: 'status' },
    h('button', { type: 'button', class: 'mc-open', onClick: () => { close(); location.hash = contactId ? `#/inbox?contact=${contactId}` : '#/inbox'; } },
      h('span', { class: 'mc-av' }, icon('message', 'sm')), h('span', { class: 'mc-text' }, h('b', {}, title), h('small', {}, body.slice(0, 120)))),
    h('button', { type: 'button', class: 'mc-x', 'aria-label': 'Close notification', onClick: close }, icon('x', 'sm')));
  document.body.append(shown);
  hideTimer = setTimeout(close, 7000);
}

export function soundButton(cls = 'btn icon ghost') {
  const ask = () => canNotify() && Notification.permission === 'default';
  const label = () => (!soundOn() ? 'Message sound is off' : ask() ? 'Turn on message notifications' : 'Message sound is on');
  const paint = () => { b.replaceChildren(icon(soundOn() ? 'volume' : 'mute', 'sm')); b.title = label(); b.setAttribute('aria-label', label()); };
  const b = h('button', { type: 'button', class: cls, onClick: async () => {
    unlock();
    // first tap: ask for notifications (the sound stays on); later taps switch sound and notifications off and on
    if (soundOn() && ask()) {
      const p = await Notification.requestPermission();
      toast(p === 'granted' ? 'Message notifications are on' : 'Notifications were not allowed. The message sound stays on.', 'ok');
      if (p === 'granted') await syncPush().catch(() => toast('This browser could not register for notifications while the app is closed', 'err'));
    } else {
      write(KEY, soundOn() ? 'off' : 'on');
      toast(soundOn() ? 'Message sound is on' : 'Message sound and notifications are off', 'ok');
      syncPush().catch(() => {});
    }
    paint(); if (soundOn()) setTimeout(ding, 80);
  } });
  paint();
  return b;
}

let project = null, last = 0, busy = false, synced = null;
async function check() {
  if (busy || !S.project || !store.token || !can('inbox.view')) return;
  if (synced !== store.token) { synced = store.token; syncPush().catch(() => {}); } // once per sign-in / page load
  busy = true;
  const id = S.project.id;
  try {
    const { inbound } = await get('/api/inbox/version');
    if (S.project?.id !== id) return;
    if (project === id && inbound > last) {
      const mark = `${id}:${inbound}`; // several open tabs: only one of them rings
      if (soundOn() && read(SEEN) !== mark) { write(SEEN, mark); ding(); announce(); }
      hooks.refreshStatus();
    }
    project = id; last = inbound;
  } catch { /* offline or signed out */ } finally { busy = false; }
}
setInterval(check, 3000);
