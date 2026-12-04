// Voice note recorder for the chat box: tap the mic, then send or throw away.
import { h, icon, toast } from './ui.js';
import { webmToOgg } from './ogg.js';

const TYPES = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'];
const MAX_SECONDS = 300;
export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

/** Starts recording. `onSend(file, isVoiceNote)` and `onClose()` are called from the bar's buttons. */
export async function startVoice({ onSend, onClose }) {
  if (!canRecord()) { toast('This browser cannot record sound. Update it, or attach an audio file.', 'err'); return null; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { toast(e.name === 'NotFoundError' ? 'No microphone was found' : 'Allow the microphone for this site to record a voice message', 'err'); return null; }
  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 });
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  rec.start();
  const began = Date.now();
  let ended = false, seconds = 0;
  const time = h('b', {}, '0:00'), note = h('span', { class: 'muted' }, 'Recording…');
  const tick = setInterval(() => {
    if (rec.state !== 'recording') return;
    seconds = Math.floor((Date.now() - began) / 1000);
    time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    if (seconds >= MAX_SECONDS) { rec.pause(); note.textContent = '5 minute limit: send or delete'; }
  }, 250);
  const release = () => { ended = true; clearInterval(tick); stream.getTracks().forEach((t) => t.stop()); };
  const cancel = () => { if (ended) return; release(); if (rec.state !== 'inactive') rec.stop(); onClose(); };
  async function send() {
    if (ended) return;
    if (Date.now() - began < 700) { toast('Hold on, record a little longer'); return; }
    sendBtn.disabled = true; note.textContent = 'Sending…';
    const done = new Promise((ok) => { rec.onstop = ok; });
    rec.stop(); await done; release();
    try {
      const got = (rec.mimeType || type || '').split(';')[0];
      let blob = new Blob(parts, { type: got }), voice = got === 'audio/ogg';
      if (got === 'audio/webm') { blob = new Blob([webmToOgg(new Uint8Array(await blob.arrayBuffer()))], { type: 'audio/ogg' }); voice = true; }
      const mime = voice ? 'audio/ogg' : 'audio/mp4';
      await onSend(new File([blob], `voice-${began}.${voice ? 'ogg' : 'm4a'}`, { type: mime }), voice);
    } catch (e) { toast(e.message || 'Could not send the voice message', 'err'); }
    onClose();
  }
  const sendBtn = h('button', { type: 'button', class: 'cbtn csend', 'aria-label': 'Send voice message', title: 'Send voice message', onClick: send }, icon('send'));
  const bar = h('div', { class: 'composer rec-bar' },
    h('button', { type: 'button', class: 'cbtn rec-del', 'aria-label': 'Delete recording', title: 'Delete recording', onClick: cancel }, icon('trash')),
    h('div', { class: 'rec-mid' }, h('i', {}), time, note), sendBtn);
  return { bar, cancel };
}
