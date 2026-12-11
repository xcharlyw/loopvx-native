// SAMPLEVX service worker: only Web Push for the community chats (no offline cache: samples live in IndexedDB).
// The payload comes from api/push.ts: { title, body, tag, url, call }.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'SAMPLEVX', body: event.data ? event.data.text() : '' };
  }
  const url = data.url || '/';
  // Always show it: Safari revokes a subscription whose pushes show nothing. The tag replaces an older
  // notification of the same room, so a busy chat does not pile up.
  event.waitUntil(
    self.registration.showNotification(data.title || 'SAMPLEVX', {
      body: data.body || '',
      tag: data.tag,
      renotify: true,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      requireInteraction: !!data.call,
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin) {
          await w.focus();
          w.postMessage({ type: 'loopvx-open', url });
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
