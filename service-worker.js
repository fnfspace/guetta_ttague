const CACHE_NAME = "graddag-v23";
const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./samples/%EA%B7%80%EC%97%AC%EC%9A%B4%20%EB%B0%94%EB%8B%A4%EA%B1%B0%EB%B6%81%20%EC%82%B0%ED%98%B8%EC%B4%88%20%ED%83%90%ED%97%98.png",
  "./samples/%EA%B7%80%EC%97%AC%EC%9A%B4%20%EC%82%AC%EC%9E%90%EB%AC%BC%EA%B3%A0%EA%B8%B0%20%EC%82%B0%ED%98%B8%EC%B4%88%20%EB%AA%A8%ED%97%98.png",
  "./samples/%EB%8F%84%ED%86%A0%EB%A6%AC%20%EC%88%B2%EC%86%8D%20%EB%8B%A4%EB%9E%8C%EC%A5%90%20%EC%82%BC%EC%B4%9D%EC%82%AC.png",
  "./samples/%EC%82%B0%ED%98%B8%EC%B4%88%20%EC%86%8D%20%ED%99%94%EB%A0%A4%ED%95%9C%20%EC%8F%A0%EB%B0%B0%EA%B0%90%ED%8E%AD.png",
  "./samples/%EC%84%A0%EC%82%AC%EC%8B%9C%EB%8C%80%20%ED%98%B8%EC%88%98%EC%9D%98%20%EB%B8%8C%EB%9D%BC%ED%82%A4%EC%98%A4%EC%82%AC%EC%9A%B0%EB%A3%A8%EC%8A%A4.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request)),
  );
});
