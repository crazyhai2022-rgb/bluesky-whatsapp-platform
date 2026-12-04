// A short "ding" when a customer message arrives, on any page of the dashboard and the chat app.
// The sound is generated in the browser (no audio file). Browsers allow sound only after the first tap or key press.
// When the tab or app is in the background, a phone / desktop notification is shown too (after the person allows it).
import { get, store } from './api.js';
import { S, can, hooks } from './state.js';
import { h, icon, toast } from './ui.js';

const KEY = 'bsa.sound', SEEN = 'bsa.sound.seen';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };
export const soundOn = () => read(KEY) !== 'off';

let audio = null;
const unlock = () => {
  const A = window.AudioContext || window.webkitAudioContext;
  if (!A) return;
  audio ||= new A();
  if (audio.state !== 'running') audio.resume().catch(() => {});
};
['pointerdown', 'keydown', 'touchend'].forEach((e) => window.addEventListener(e, unlock, { capture: true, passive: true }));

export function ding() {
  if (!audio || audio.state !== 'running') return false;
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
async function popup(title, body, contactId) {
  if (!canNotify() || Notification.permission !== 'granted') return;
  const url = `${location.pathname}#/inbox${contactId ? `?contact=${contactId}` : ''}`;
  const opts = { body, icon: '/brand/app-192.png', badge: '/brand/app-192.png', tag: `chat-${contactId || 'new'}`, renotify: true, silent: soundOn(), data: { url } };
  try { const reg = await worker(); if (reg) return await reg.showNotification(title, opts); } catch { /* fall back below */ }
  try { const n = new Notification(title, opts); n.onclick = () => { window.focus(); location.href = url; n.close(); }; } catch { /* not supported here */ }
}
async function announce() {
  const { conversations } = await get('/api/inbox/conversations').catch(() => ({ conversations: [] }));
  const c = [...conversations].sort((x, y) => String(y.last_inbound_at || '').localeCompare(String(x.last_inbound_at || '')))[0];
  const title = c ? c.name || c.phone : 'New WhatsApp message', body = c?.last_message_preview || 'Open the chat to read it';
  if (document.hidden) popup(title, body, c?.id);
  else if (c) toast(`💬 ${title}: ${body.slice(0, 60)}`, 'ok');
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
      if (p === 'granted') worker();
    } else {
      write(KEY, soundOn() ? 'off' : 'on');
      toast(soundOn() ? 'Message sound is on' : 'Message sound and notifications are off', 'ok');
    }
    paint(); if (soundOn()) setTimeout(ding, 80);
  } });
  paint();
  return b;
}

let project = null, last = 0, busy = false;
async function check() {
  if (busy || !S.project || !store.token || !can('inbox.view')) return;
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
