// Minimal service worker so the chat app can be installed. Nothing is cached: chats must always be live.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">No internet connection. Please try again.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});

// a push from the server: shows even when the app is closed
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* show a plain notice */ }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    if (list.some((c) => c.visibilityState === 'visible')) return; // the open page already rings and shows it
    const chat = list.find((c) => new URL(c.url).pathname.startsWith('/app')) ? '/app' : '/chat';
    await self.registration.showNotification(d.title || 'New WhatsApp message', {
      body: d.body || 'Open the chat to read it', icon: '/brand/app-192.png', badge: '/brand/app-192.png', tag: `chat-${d.contactId || 'new'}`, renotify: true, vibrate: [200, 100, 200],
      data: { url: `${chat}#/inbox${d.contactId ? `?contact=${d.contactId}&project=${d.projectId}` : ''}` },
    });
  }));
});
// tapping a "new message" notification opens that chat
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || '/chat';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    const w = list.find((c) => new URL(c.url).pathname === new URL(url, self.location.origin).pathname) || list[0];
    if (!w) return self.clients.openWindow(url);
    await w.focus();
    return w.navigate(url).catch(() => self.clients.openWindow(url));
  }));
});
