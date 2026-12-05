// Everwake · the QR waiting page's service worker.
// It does one thing: when the kitchen marks an order ready, the dashboard
// sends a web push and this shows it, even with the screen locked or the
// customer in another app. A tap opens their waiting page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '🔔', {
    body: d.body || '',
    icon: d.icon || '/notify-icon.png',
    badge: '/notify-badge.png',
    tag: d.tag || 'everwake-order',
    renotify: true,                 // the reminder rings again, it doesn't replace silently
    requireInteraction: true,       // it stays on screen until they tap it
    vibrate: [500, 200, 500, 200, 900, 300, 500],
    dir: 'auto',
    data: { url: d.url || '/' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.split('?')[0] === url.split('?')[0] && 'focus' in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
