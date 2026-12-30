const SHELL_CACHE = 'xuritang-app-shell-v19';
const RUNTIME_CACHE = 'xuritang-runtime-v19';
const scope = self.registration.scope;

function scoped(path) {
  return new URL(path, scope).href;
}

async function cacheResponse(cache, url) {
  try {
    const response = await fetch(url, { cache: 'reload' });
    if (response && response.ok) await cache.put(url, response);
    return response;
  } catch (_) {
    return null;
  }
}

async function warmShell() {
  const cache = await caches.open(SHELL_CACHE);
  const core = [
    scoped('./'),
    scoped('manifest.webmanifest'),
    scoped('icons/icon-192.png?v=2'),
    scoped('icons/icon-512.png?v=2'),
    scoped('icons/apple-touch-icon.png?v=2'),
    scoped('fonts/NotoSerifSC-VF.subset.woff2?v=2')
  ];

  await Promise.allSettled(core.map((url) => cacheResponse(cache, url)));

  const rootResponse = await cache.match(scoped('./'));
  if (!rootResponse) return;

  const html = await rootResponse.text();
  const assetUrls = new Set();
  const attrPattern = /(?:href|src)="([^"]+)"/g;
  let match;

  while ((match = attrPattern.exec(html))) {
    try {
      const url = new URL(match[1], scope);
      if (
        url.origin === self.location.origin &&
        url.href.startsWith(scope) &&
        /\.(?:css|js|woff2|png|svg)(?:$|\?)/i.test(url.href)
      ) {
        assetUrls.add(url.href);
      }
    } catch (_) {}
  }

  await Promise.allSettled(Array.from(assetUrls).map((url) => cacheResponse(cache, url)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(warmShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('xuritang-') && key !== SHELL_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(scope)) return;
  if (request.headers.has('range') || request.destination === 'video' || request.destination === 'audio') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const runtimeCache = await caches.open(RUNTIME_CACHE);
        const shellCache = await caches.open(SHELL_CACHE);
        const cached =
          (await runtimeCache.match(request, { ignoreSearch: true })) ||
          (await shellCache.match(request, { ignoreSearch: true }));
        const network = fetch(request)
          .then(async (response) => {
            if (response && response.ok) {
              await runtimeCache.put(request, response.clone());
              if (new URL(request.url).pathname === new URL(scope).pathname) {
                await shellCache.put(scoped('./'), response.clone());
              }
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(network);
          return cached;
        }

        const response = await network;
        if (response) return response;

        return (
          (await caches.match(request)) ||
          (await caches.match(scoped('./'))) ||
          Response.error()
        );
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      const network = fetch(request)
        .then(async (response) => {
          if (response && response.ok) {
            const cache = await caches.open(RUNTIME_CACHE);
            await cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      return cached || (await network) || Response.error();
    })()
  );
});
