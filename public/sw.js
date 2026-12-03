// Minimal service worker so the chat app can be installed. Nothing is cached: chats must always be live.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">No internet connection. Please try again.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
