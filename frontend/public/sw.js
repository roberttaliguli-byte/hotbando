// This worker provides notifications and PWA installability. The captive
// portal must always load live responses so detection probes never get stale.
const CACHE = 'hotbando-v13';
const BYPASS_PREFIXES = ['/api/', '/captive/', '/generate_204', '/ncsi.txt', '/hotspotdetect.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('hotbando-')).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Network-only pass-through for same-origin navigation/assets; never intercept
// cross-origin video streams, API calls, or OS captive portal detection probes.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  let url;
  try {
    url = new URL(event.request.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;

  event.respondWith(
    fetch(event.request).catch(() => {
      if (event.request.mode === 'navigate') {
        return new Response(
          '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HotBando</title></head><body style="background:#0a0a0f;color:#fff;font-family:sans-serif;text-align:center;padding:48px 20px"><h2>HotBando WiFi</h2><p style="color:#a1a1aa">Mtandao haupatikani kwa sasa. Hakikisha umeunganishwa na HotBando WiFi.</p><p><a href="http://10.5.50.1/status" style="display:inline-block;margin-top:16px;background:#FF7A30;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:600">Fungua Portal / Dashboard</a></p></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
      return Response.error();
    })
  );
});

self.addEventListener('push', (event) => {
  let data = { title: 'HotBando', body: 'Angalia data yako!' };
  try { data = { ...data, ...(event.data?.json() || {}) }; } catch (_) { /* use the default notification */ }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: '/logo.png',
    badge: '/logo.png',
    vibrate: [200, 100, 200],
    data: { url: data.url || '/hotspot/dashboard' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/hotspot/dashboard';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    for (const client of clients) {
      if (client.url.includes(self.location.host) && 'focus' in client) return client.focus();
    }
    return self.clients.openWindow ? self.clients.openWindow(url) : undefined;
  }));
});
