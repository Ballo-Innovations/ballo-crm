// BalloCRM service worker (E21-19). It does two things and nothing else:
//  1. keeps the offline screen (/offline) and the files it needs, so the installed app opens
//     with no signal;
//  2. answers a page request that cannot reach the server with that screen.
// It never caches a page of the app itself or an API answer: what is readable offline is the
// copy the app keeps on the device (IndexedDB), written while signed in.

const VERSION = "v1";
const SHELL = `ballocrm-shell-${VERSION}`;
const STATIC = `ballocrm-static-${VERSION}`;
const OFFLINE_URL = "/offline";

/** The /offline page and every script, style and font it names. */
async function cacheOfflineScreen() {
  const response = await fetch(OFFLINE_URL, { cache: "no-store", credentials: "omit" });
  if (!response.ok) return;
  const html = await response.clone().text();
  const shell = await caches.open(SHELL);
  await shell.put(OFFLINE_URL, response);
  const assets = new Set();
  for (const match of html.matchAll(/["'(](\/_next\/static\/[^"')\s\\]+)/g)) assets.add(match[1]);
  const store = await caches.open(STATIC);
  await Promise.all(
    [...assets].map(async (url) => {
      if (await store.match(url)) return;
      try {
        const asset = await fetch(url);
        if (asset.ok) await store.put(url, asset);
      } catch {
        // One file missing is not a reason to fail the rest.
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(cacheOfflineScreen().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, STATIC]);
      for (const name of await caches.keys()) {
        if (name.startsWith("ballocrm-") && !keep.has(name)) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

// The app asks for a fresh copy of the offline screen after each visit, so a new release's
// files are kept too.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "refresh-offline") event.waitUntil(cacheOfflineScreen());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Build files are named by their content: the kept copy is always right.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/pwa-icon-")) {
    event.respondWith(
      (async () => {
        const store = await caches.open(STATIC);
        const kept = await store.match(request);
        if (kept) return kept;
        const fresh = await fetch(request);
        if (fresh.ok) store.put(request, fresh.clone());
        return fresh;
      })(),
    );
    return;
  }

  // A page: the server when it answers, the offline screen when it cannot be reached.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch (err) {
          const kept = await (await caches.open(SHELL)).match(OFFLINE_URL);
          if (kept) return kept;
          throw err;
        }
      })(),
    );
  }
});
