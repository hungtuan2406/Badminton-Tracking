const CACHE_NAME = 'badminton-vision-v47';
const ASSETS = [
  '/',
  '/index.html',
  '/css/styles.css?v=47',
  '/js/homography.js?v=47',
  '/js/court-detector.js?v=47',
  '/js/scoring.js?v=47',
  '/js/cv-engine.js?v=47',
  '/js/ai-pose.js?v=47',
  '/js/shuttle-ai.js?v=47',
  '/js/audio.js?v=47',
  '/js/webm-fix.js?v=47',
  '/js/app.js?v=47',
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
