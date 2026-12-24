import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";

import {
  CacheFirst,
  ExpirationPlugin,
  NetworkFirst,
  NetworkOnly,
  Serwist,
  StaleWhileRevalidate,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

self.addEventListener("notificationclick", (event) => {
  const url = event.notification.data?.url;
  if (typeof url !== "string" || !/^\/t\/[\w-]+\/inbox$/.test(url)) return;
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(url, self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => client.url === target);
    if (existing) await existing.focus();
    else await self.clients.openWindow(target);
  })());
});

/**
 * A per-session epoch derived from the request's cookies. Only the hash is used
 * (as a cache-key suffix) — the value itself never leaves the service worker —
 * so cached authenticated pages are partitioned per signed-in session and can
 * never be served to a different user on the same browser.
 */
function cookieEpoch(cookieHeader: string | null): string {
  if (!cookieHeader) return "anon";
  let hash = 0;

  for (let i = 0; i < cookieHeader.length; i += 1) {
    hash = (hash * 31 + cookieHeader.charCodeAt(i)) | 0;
  }

  return (hash >>> 0).toString(36);
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      matcher: ({ url, sameOrigin }) =>
        sameOrigin && url.pathname.startsWith("/_next/static/"),
      handler: new CacheFirst({
        cacheName: "verk-static",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 128,
            maxAgeSeconds: 60 * 60 * 24 * 365,
          }),
        ],
      }),
    },
    {
      matcher: ({ request, sameOrigin }) =>
        sameOrigin &&
        (request.destination === "script" ||
          request.destination === "style" ||
          request.destination === "font"),
      handler: new CacheFirst({
        cacheName: "verk-assets",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 64,
            maxAgeSeconds: 60 * 60 * 24 * 30,
          }),
        ],
      }),
    },
    {
      matcher: ({ request, sameOrigin }) =>
        sameOrigin && request.destination === "image",
      handler: new StaleWhileRevalidate({
        cacheName: "verk-images",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 64,
            maxAgeSeconds: 60 * 60 * 24 * 14,
          }),
        ],
      }),
    },
    {
      matcher: ({ request, url, sameOrigin }) =>
        sameOrigin &&
        request.mode === "navigate" &&
        url.pathname.startsWith("/t"),
      handler: new NetworkFirst({
        cacheName: "verk-pages",
        networkTimeoutSeconds: 3,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 32,
            maxAgeSeconds: 60 * 60 * 24,
          }),
          {
            // Partition every entry by the session epoch: the cache key carries
            // the cookie hash, so a page cached under one session is invisible
            // to the next (logout, user switch).
            cacheKeyWillBeUsed: ({ request }: { request: Request }) => {
              const url = new URL(request.url);

              url.searchParams.set(
                "__verk_epoch",
                cookieEpoch(request.headers.get("cookie")),
              );

              return new Request(url, request);
            },
          },
        ],
      }),
    },
    // External share views and authorized asset/share-link endpoints are
    // deliberately network-only: their responses must never sit in a cache.
    {
      matcher: ({ url, sameOrigin }) =>
        sameOrigin &&
        (url.pathname.startsWith("/share") ||
          url.pathname.includes("/share-links") ||
          url.pathname.includes("/assets/")),
      handler: new NetworkOnly(),
    },
    // Issue reads and sync responses deliberately stay network-only. Offline
    // issue state lives in IndexedDB; caching API responses here can replay an
    // old revision (or an empty comment list) immediately after a successful
    // write and undermine the outbox's concurrency guarantees.
    {
      matcher: ({ url, sameOrigin }) =>
        sameOrigin &&
        (url.pathname.startsWith("/api/auth") ||
          url.pathname.startsWith("/api/mcp")),
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ request, sameOrigin }) =>
        sameOrigin &&
        (request.method === "POST" ||
          request.method === "PATCH" ||
          request.method === "DELETE" ||
          request.method === "PUT"),
      handler: new NetworkOnly(),
    },
  ],
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

self.addEventListener("sync", (event) => {
  const syncEvent = event as ExtendableEvent & { tag?: string };

  if (syncEvent.tag === "verk-outbox") {
    syncEvent.waitUntil(
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((clients) => {
          for (const client of clients) {
            client.postMessage({ type: "verk-sync-outbox" });
          }
        }),
    );
  }
});

// Session-change detection: navigations carry cookies, so the worker is the one
// place that can see a sign-out or user switch happen. When the epoch changes
// between two real sessions, drop cached pages and tell open tabs to drop the
// offline cache (IndexedDB is origin-scoped, not user-scoped).
let lastEpoch: string | null = null;

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.mode !== "navigate") return;
  const epoch = cookieEpoch(request.headers.get("cookie"));
  const changed = lastEpoch !== null && epoch !== lastEpoch;

  lastEpoch = epoch;
  if (!changed) return;

  event.waitUntil(
    (async () => {
      await caches.delete("verk-pages");
      const clients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of clients) {
        client.postMessage({ type: "verk-purge-offline" });
      }
    })(),
  );
});

serwist.addEventListeners();
