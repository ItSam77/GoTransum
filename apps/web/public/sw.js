/* eslint-disable no-restricted-globals */
const SHELL_CACHE = "gotransum-shell-v2";
const STATIC_CACHE = "gotransum-static-v2";
const API_CACHE = "gotransum-api-v2";
const TILE_CACHE = "gotransum-tiles-v2";
const ACTIVE_CACHES = new Set([SHELL_CACHE, STATIC_CACHE, API_CACHE, TILE_CACHE]);

const IS_LOCAL_DEV =
  self.location.hostname === "localhost" ||
  self.location.hostname === "127.0.0.1" ||
  self.location.hostname === "[::1]";

const MAX_TILE_ENTRIES = 150;

const PRECACHE_URLS = [
  "/",
  "/peta",
  "/tarif",
  "/kartu",
  "/kalkulator",
  "/berita",
  "/offline",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

const TILE_HOSTS = new Set([
  "tiles.openfreemap.org",
  "tile.openstreetmap.org",
]);

function isTileHost(hostname) {
  return (
    TILE_HOSTS.has(hostname) || hostname.endsWith(".basemaps.cartocdn.com")
  );
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const toDelete = keys.slice(0, keys.length - maxEntries);
    await Promise.all(toDelete.map((req) => cache.delete(req)));
  } catch {
  }
}

self.addEventListener("install", (event) => {
  if (IS_LOCAL_DEV) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map(async (url) => {
            const resp = await fetch(url, { cache: "no-store" });
            if (resp && resp.ok) {
              await cache.put(url, resp);
            }
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => IS_LOCAL_DEV || !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request, cacheName, trimLimit) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && (response.ok || response.type === "opaque")) {
    cache.put(request, response.clone()).catch(() => {});
    if (trimLimit) {
      trimCache(cacheName, trimLimit);
    }
  }
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }
  const net = await networkPromise;
  if (net) return net;
  return new Response(JSON.stringify({ error: "Sedang offline." }), {
    status: 503,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const exact = await cache.match(request);
    if (exact) return exact;
    const ignoreSearch = await cache.match(request, { ignoreSearch: true });
    if (ignoreSearch) return ignoreSearch;
    const offlinePage = await cache.match("/offline");
    if (offlinePage) return offlinePage;
    return new Response("GoTransum sedang offline.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}

self.addEventListener("fetch", (event) => {
  if (IS_LOCAL_DEV) return;
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  if (url.origin !== self.location.origin) {
    if (isTileHost(url.hostname)) {
      event.respondWith(cacheFirst(request, TILE_CACHE, MAX_TILE_ENTRIES));
    }
    return;
  }

  const { pathname } = url;

  if (
    pathname.startsWith("/api/banjirku/") ||
    pathname.startsWith("/api/reports/") ||
    pathname === "/api/geocode" ||
    pathname === "/api/reverse" ||
    pathname === "/healthz" ||
    pathname === "/sw.js"
  ) {
    return;
  }

  if (
    pathname === "/api/meta" ||
    pathname === "/api/network" ||
    pathname === "/api/stops-index" ||
    pathname === "/api/stop" ||
    pathname === "/api/line"
  ) {
    event.respondWith(staleWhileRevalidate(request, API_CACHE));
    return;
  }

  if (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/icon.svg"
  ) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
  }
});
