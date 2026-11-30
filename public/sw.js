const CACHE_NAME = 'badminton-vision-v46';
const ASSETS = [
  '/',
  '/index.html',
  '/css/styles.css',
  '/js/homography.js',
  '/js/court-detector.js',
  '/js/scoring.js',
  '/js/cv-engine.js',
  '/js/ai-pose.js',
  '/js/shuttle-ai.js',
  '/js/audio.js',
  '/js/webm-fix.js',
  '/js/app.js',
  '/manifest.json',
  '/icon.svg'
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
  if (
    event.request.method !== 'GET' ||
    event.request.url.includes('/api/') ||
    event.request.url.endsWith('.onnx')
  ) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
