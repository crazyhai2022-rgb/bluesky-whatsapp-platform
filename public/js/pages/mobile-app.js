// Settings → Mobile App: download the Android app the admin uploaded, or use the chat app from the browser.
import { get } from '../api.js';
import { h, mount, icon, btn, pageHead, loading, toast, fmtDate, copyField } from '../ui.js';

export const sizeText = (n) => (n ? `${(n / 1048576).toFixed(1)} MB` : '');
function qrBox(text) {
  if (!window.qrcode) return null;
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), s = 5, c = h('canvas', { width: (n + 4) * s, height: (n + 4) * s, class: 'app-qr', role: 'img', 'aria-label': 'QR code of the download link' });
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + 2) * s, (y + 2) * s, s, s);
  return c;
}

export default async function render({ el }) {
  mount(el, loading());
  const { app, chat_url: chat, base_url: base } = await get('/api/mobile-app');
  const href = app.url || app.link || '';
  const full = href.startsWith('/') ? `${base}${href}` : href;
  mount(el, pageHead({ title: 'Mobile App', subtitle: 'Reply to your customers from your phone.' }),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Android app')), h('div', { class: 'card-b col gap-12' },
        href ? [
          h('div', { class: 'muted' }, [app.version ? `Version ${app.version}` : null, app.url ? sizeText(app.size) : null, app.url && app.uploaded_at ? `Updated ${fmtDate(app.uploaded_at)}` : null].filter(Boolean).join(' · ') || 'Latest version'),
          h('a', { class: 'btn primary app-dl', href, ...(app.url ? { download: 'chat-app.apk' } : { target: '_blank', rel: 'noopener noreferrer' }) }, icon('download', 'sm'), app.url ? 'Download APK' : 'Download app'),
          app.notes ? h('div', { style: { whiteSpace: 'pre-line' } }, app.notes) : null,
          h('div', { class: 'small muted' }, 'Scan with your phone camera to download:'), qrBox(full),
          app.url ? h('div', { class: 'small muted' }, 'When Android asks, allow “Install unknown apps” for your browser, then open the downloaded file.') : null,
        ] : h('div', { class: 'muted' }, 'The Android app is not uploaded yet. Until then, use the web app on the right.'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Web app (Android and iPhone)')), h('div', { class: 'card-b col gap-12' },
        h('div', {}, 'Open this link on your phone. Chats, campaigns and contacts work like an app.'), copyField(chat),
        h('div', { class: 'row wrap' }, h('a', { class: 'btn', href: '/chat' }, icon('chat', 'sm'), 'Open chat app'), btn('Copy link', { icon: 'copy', onClick: async () => { try { await navigator.clipboard.writeText(chat); toast('Link copied', 'ok'); } catch { /* the field above can be copied */ } } })),
        h('div', { class: 'small muted' }, 'iPhone: open in Safari → Share → Add to Home Screen. Android: Chrome menu ⋮ → Add to Home screen.')))));
}
