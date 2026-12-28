// Service worker del shell: cachea solo recursos propios, nunca API ni streams.
const CACHE = "iptv-shell-v48";
const CORE = [
  "./",
  "./index.html",
  "./styles.css?v=48",
  "./app.js?v=48",
  "./components/ChannelGrid.js?v=48",
  "./components/Home.js?v=48",
  "./components/MediaPlayer.js?v=48",
  "./components/MovieInfo.js?v=48",
  "./components/RemoteFocus.js?v=48",
  "./components/SearchResults.js?v=48",
  "./components/SeriesBrowser.js?v=48",
  "./components/UpdateDialog.js?v=48",
  "./components/WatchHistory.js?v=48",
  "./services/api.js?v=48",
  "./services/search.js?v=48",
  "./services/seriesStore.js?v=48",
  "./vendor/hls.min.js?v=48",
  "./assets/icon.svg",
  "./manifest.webmanifest",
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.all(CORE.map(url => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const request = e.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api") || url.pathname.startsWith("/stream")) return;

  if (request.mode === "navigate") {
    e.respondWith(
      fetch(request)
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put("./index.html", copy));
          return response;
        })
        .catch(() => caches.match("./index.html").then(hit => hit || caches.match("./")))
    );
    return;
  }

  e.respondWith(
    caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    }))
  );
});
