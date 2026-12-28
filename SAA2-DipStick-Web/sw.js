/* sw.js — Service Worker offline-first para PWA en localhost y GitHub Pages */

const CACHE_NAME = 'saa2-dipstick-web-v18';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/protocol_v2.js',
  './js/rf_math.js',
  './js/bands.js',
  './js/cal_solt.js',
  './js/export_touchstone.js',
  './js/capture.js',
  './js/chart_zoom.js',
  './js/flasher_v2.js',
  './js/demo_sim.js',
  './js/mode_tune.js',
  './js/mode_filter.js',
  './js/mode_cable.js',
  './js/mode_choke.js',
  './js/mode_multiband.js',
  './js/i18n.js',
  './js/charts.js',
  './icon.svg',
  './manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
