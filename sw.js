// Service worker: makes the site work offline on stage.
//   app shell          cache-first, refreshed in the background (next visit gets the update)
//   manifest.json      network-first with a timeout, cache as fallback
//   data.enc, p/*.enc  cache-first; their URLs carry the file hash (?v=...), so a new build
//                      means a new URL and old entries are pruned by the app
const SHELL = "bandboard-shell-v9";
const DATA = "bandboard-data";
const NETWORK_TIMEOUT_MS = 5000;
const SHELL_FILES = [
  "./", "app.js", "api.js", "config.js", "crypto.js", "data.js", "podium.js", "store.js",
  "ui.js", "upload.js", "editors.js", "beheer.js", "style.css", "tokens.css", "components.css", "icon.svg", "icon-180.png", "icon-512.png", "app.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith("bandboard-shell") && k !== SHELL) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  const path = url.pathname.slice(new URL(self.registration.scope).pathname.length);

  if (path === "manifest.json") event.respondWith(networkFirst(req));
  else if (path === "data.enc" || path.startsWith("p/")) event.respondWith(cacheFirst(req));
  else if (req.mode === "navigate") event.respondWith(shell(new Request("./"), event));
  else event.respondWith(shell(req, event));
});

async function networkFirst(req) {
  const cache = await caches.open(DATA);
  try {
    const res = await Promise.race([
      fetch(req, { cache: "no-cache" }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS)),
    ]);
    if (res.ok) await cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(DATA);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

async function shell(req, event) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreSearch: true });
  const refresh = fetch(req, { cache: "no-cache" }).then(async (res) => {
    if (res.ok) await cache.put(req, res.clone());
    return res;
  });
  if (hit) {
    event.waitUntil(refresh.catch(() => {}));
    return hit;
  }
  return refresh.catch(() => Response.error());
}
