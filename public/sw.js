const CACHE_NAME = 'badminton-vision-v49';
const ASSETS = [
  '/',
  '/index.html',
  '/css/styles.css?v=49',
  '/js/homography.js?v=49',
  '/js/court-detector.js?v=49',
  '/js/scoring.js?v=49',
  '/js/cv-engine.js?v=49',
  '/js/ai-pose.js?v=49',
  '/js/shuttle-ai.js?v=49',
  '/js/audio.js?v=49',
  '/js/webm-fix.js?v=49',
  '/js/landing-demo.js?v=49',
  '/js/app.js?v=49',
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
