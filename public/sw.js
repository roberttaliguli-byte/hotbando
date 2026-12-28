// HotBando PWA worker: the installed app opens on /hotspot/dashboard immediately
// and works anywhere. Captive-portal probes and session APIs always go to the
// network so HotBando WiFi verification is never stale.
const CACHE = 'hotbando-app-v37';
const APP_SHELL = [
  '/hotspot/dashboard',
  '/',
  '/app',
  '/manifest.json',
  '/logo.png',
  '/hot-bando-logo.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/vendor/fonts/poppins/poppins.css',
  '/vendor/css/font-awesome.min.css',
  '/vendor/js/tailwind.js'
];
const BYPASS_PREFIXES = ['/api/', '/captive/', '/uploads/', '/partner', '/generate_204', '/ncsi.txt', '/hotspotdetect.html'];
const CACHEABLE_API = ['/api/app/feed', '/api/app/soko/products', '/api/app/packages', '/api/hotspot/packages'];
const STATIC_PATTERN = /\.(?:js|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.allSettled(APP_SHELL.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('hotbando-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function putIfOk(cache, request, response) {
  if (response && response.ok && response.status === 200 && response.type === 'basic') {
    try { await cache.put(request, response.clone()); } catch (_) {}
  }
  return response;
}

async function handleApi(request, url) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(new Request(request, { cache: 'no-store' }));
    await putIfOk(cache, request, response);
    return response;
  } catch (_) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(JSON.stringify({ success: false, offline: true, message: 'Hakuna mtandao kwa sasa.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}

async function handleNavigate(event, request) {
  const cache = await caches.open(CACHE);
  const cached = (await cache.match(request))
    || (await cache.match('/hotspot/dashboard'))
    || (await cache.match('/app'));
  const networkFetch = fetch(request)
    .then(async (response) => {
      if (response && response.ok) {
        await putIfOk(cache, '/hotspot/dashboard', response);
        await putIfOk(cache, request, response);
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(networkFetch);
    return cached;
  }

  const response = await networkFetch;
  if (response) return response;

  return new Response(
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HotBando</title></head><body style="background:#0a0a0f;color:#fff;font-family:sans-serif;text-align:center;padding:48px 20px"><h2>HotBando App</h2><p style="color:#a1a1aa">Hakuna mtandao kwa sasa. Fungua tena ukiwa na intaneti.</p></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  let url;
  try {
    url = new URL(event.request.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (CACHEABLE_API.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(handleApi(event.request, url));
    return;
  }
  if (event.request.headers && event.request.headers.has('range')) return;
  if (event.request.destination === 'video' || event.request.destination === 'audio') return;
  if (/\.(?:mp4|webm|mov|m4v|m3u8|ts|mp3|ogg|wav)$/i.test(url.pathname)) return;
  if (BYPASS_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(handleNavigate(event, event.request));
    return;
  }
  if (STATIC_PATTERN.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(event.request);
      const network = fetch(event.request)
        .then(async (response) => {
          await putIfOk(cache, event.request, response);
          return response;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const response = await network;
      if (response) return response;
      return Response.error();
    })());
  }
});

self.addEventListener('push', (event) => {
  let data = { title: 'HotBando', body: 'Angalia ofa na vifurushi vyako!' };
  try { data = { ...data, ...(event.data?.json() || {}) }; } catch (_) { /* use the default notification */ }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: '/logo.png',
    badge: '/logo.png',
    vibrate: [200, 100, 200],
    data: { url: data.url || '/hotspot/dashboard' }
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
