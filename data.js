// Loading and decrypting content, sheet music, personal files and offline downloads.
//
// Versioned URLs: data.enc and p/<id>.enc are requested as "<path>?v=<hash>" with the hash
// from manifest.json. The service worker can then serve them cache-first: a new build gives
// a new URL. Only manifest.json is fetched network-first.
import { decryptBytes, decryptJson, importKey } from "./crypto.js";

export const DATA_CACHE = "bandboard-data"; // same name as in sw.js

// The stored key no longer matches the site (key rotated or data unreadable).
export class AccessError extends Error {}
// Neither network nor cache could deliver the content.
export class OfflineError extends Error {}

let state = null; // {manifest, key, bundle, urls: {path: versioned url}}
const blobUrls = new Map(); // "p/<id>.enc" -> blob: URL
const MIME = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png" };

async function fetchOk(url, opts) {
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new OfflineError("Geen verbinding en nog niets offline opgeslagen.");
  }
  if (!res.ok) throw new OfflineError(`Kon ${url.split("?")[0]} niet laden (${res.status}).`);
  return res;
}

export async function load(session) {
  const res = await fetchOk("manifest.json", { cache: "no-cache" });
  const manifest = await res.clone().json();
  // On the very first visit the service worker is not in control yet: store it ourselves.
  if ("caches" in window) {
    caches.open(DATA_CACHE).then((c) => c.put("manifest.json", res)).catch(() => {});
  }
  if (manifest.kid !== session.kid) throw new AccessError();
  const urls = Object.fromEntries(
    manifest.files.map((f) => [f.path, `${f.path}?v=${f.sha256.slice(0, 16)}`]));
  let key, bundle;
  const buf = await (await cachedFetch(urls["data.enc"])).arrayBuffer();
  try {
    key = await importKey(session.key);
    bundle = await decryptJson(key, buf);
  } catch {
    throw new AccessError();
  }
  for (const u of blobUrls.values()) URL.revokeObjectURL(u);
  blobUrls.clear();
  state = { manifest, key, bundle, urls };
  pruneCache(urls).catch(() => {});
  return { manifest, bundle };
}

// Remove cached files from older builds.
async function pruneCache(urls) {
  if (!("caches" in window)) return;
  const keep = new Set(Object.values(urls).map((u) => new URL(u, location.href).href));
  keep.add(new URL("manifest.json", location.href).href);
  const cache = await caches.open(DATA_CACHE);
  for (const req of await cache.keys()) {
    if (!keep.has(req.url)) await cache.delete(req);
  }
}

const pdfPath = (name) => `p/${state.bundle.partituren[name]}.enc`;
const filePath = (bestand) => `p/${bestand.id}.enc`;

// Fetch (cache-first), store for offline use and decrypt; returns a blob: URL.
async function decryptToUrl(path, mime) {
  if (blobUrls.has(path)) return blobUrls.get(path);
  const url = state.urls[path];
  if (!url) throw new Error("Bestand niet gevonden.");
  const res = await cachedFetch(url);
  const plain = await decryptBytes(state.key, await res.arrayBuffer());
  const blobUrl = URL.createObjectURL(new Blob([plain], { type: mime }));
  blobUrls.set(path, blobUrl);
  return blobUrl;
}

// A sheet-music pdf of the band, by file name.
export const pdfUrl = (name) => decryptToUrl(pdfPath(name), MIME.pdf);

// A file in a personal space: item.bestand = {naam, type, id}.
export const fileUrl = (bestand) => decryptToUrl(filePath(bestand), MIME[bestand.type]);

// Cache-first fetch that also stores the response, so it works without an active service worker.
async function cachedFetch(url) {
  if (!("caches" in window)) return fetchOk(url);
  const cache = await caches.open(DATA_CACHE);
  const hit = await cache.match(url);
  if (hit) return hit;
  const res = await fetchOk(url);
  await cache.put(url, res.clone());
  return res;
}

// Files to keep offline for a setlist: the band's sheet music of its songs, plus `extra`
// (e.g. your own files for those songs, as item.bestand objects). `songs`: the songs as shown
// (the build plus own changes not built yet); only sheet music that is in a build is listed.
export function setlistFiles(setlist, extra = () => [], songs = state.bundle.songs) {
  const paths = new Set();
  for (const set of setlist.sets) {
    for (const slug of set.songs) {
      for (const p of songs[slug]?.partituren || []) if (state.bundle.partituren[p]) paths.add(pdfPath(p));
      for (const b of extra(slug)) paths.add(filePath(b));
    }
  }
  return [...paths];
}

// All band sheet music plus the given personal files.
export function allFiles(extra = []) {
  return [...new Set([...Object.keys(state.bundle.partituren).map(pdfPath), ...extra.map(filePath)])];
}

export async function offlineStatus(paths) {
  if (!("caches" in window)) return { done: 0, total: paths.length };
  const cache = await caches.open(DATA_CACHE);
  let done = 0;
  for (const p of paths) if (state.urls[p] && await cache.match(state.urls[p])) done++;
  return { done, total: paths.length };
}

export async function downloadForOffline(paths, onProgress) {
  let done = 0;
  onProgress(done, paths.length);
  for (const p of paths) {
    if (state.urls[p]) await cachedFetch(state.urls[p]);
    onProgress(++done, paths.length);
  }
}

export async function shellReady() {
  if (!("serviceWorker" in navigator) || !("caches" in window)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return Boolean(reg?.active) && (await caches.keys()).some((k) => k.startsWith("bandboard-shell"));
}

export async function wipe() {
  for (const u of blobUrls.values()) URL.revokeObjectURL(u);
  blobUrls.clear();
  state = null;
  if ("caches" in window) {
    for (const k of await caches.keys()) if (k.startsWith("bandboard")) await caches.delete(k);
  }
}
