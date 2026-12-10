// Generates the service worker source at build time (scripts/build-sw.ts). Kept as a pure,
// tested function so the offline behavior is verified without a browser.

export interface ServiceWorkerInput {
  /** Changes whenever any shipped file changes; names the cache. */
  version: string;
  /**
   * Root-relative URLs to precache. Must include "/" (the app shell) and must NOT include "/index.html":
   * the static host answers it with a 301, and browsers refuse to serve redirected responses to navigations.
   */
  files: readonly string[];
}

export const CACHE_PREFIX = 'lumet-';

export function renderServiceWorker({ version, files }: ServiceWorkerInput): string {
  return `'use strict';
const CACHE = ${JSON.stringify(CACHE_PREFIX + version)};
const PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const FILES = ${JSON.stringify(files)};

self.addEventListener('install', (event) => {
  // No skipWaiting: a new version activates the next time the app is opened, never mid-session.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request, { ignoreSearch: true });
      if (hit) return hit;
      if (request.mode === 'navigate') {
        const shell = await cache.match('/');
        if (shell) return shell;
      }
      return fetch(request);
    }),
  );
});
`;
}

/** Stable short id derived from file paths and contents (hex digests supplied by the caller). */
export function versionFrom(entries: readonly { path: string; digest: string }[]): string {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  let h = 0x811c9dc5; // FNV-1a over "path:digest;" — only a cache label, not security
  for (const e of sorted) {
    for (const ch of `${e.path}:${e.digest};`) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return h.toString(16).padStart(8, '0');
}
