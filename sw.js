/* TEMIS service worker — static application shell only.
   School data remains in IndexedDB and is synchronized by the application;
   authenticated, sync, and verification API responses must never enter the
   browser's static Cache Storage. */

/* AUDIT FIX (2026-08-09): this string was not bumped for the post-audit
   deploy (system_settings, login-history/device-sign-outs RBAC, the
   tryOfflineLogin() message split, the branding/logo update), so every
   device that had already installed the service worker kept being
   served the exact pre-upgrade index.html/sw.js indefinitely — the
   fetch handler below is cache-first with no revalidation (line ~80),
   so a stale cache is served forever until this constant changes and
   forces install/activate to fetch fresh files and purge the old
   cache. Confirmed via a side-by-side: incognito (no prior service
   worker) loaded the current build and logo immediately; the same
   browser's normal profile did not, until this bump. Bump this string
   on every future deploy that changes index.html/sw.js/shell assets —
   forgetting to is what caused this. */
/* AUDIT FIX (2026-08-09, take 2): got caught by exactly the bug this
   comment warns about — index.html's getSyncEndpoint() default-endpoint
   fix was deployed without bumping this constant, so devices with the
   service worker already installed kept serving the pre-fix index.html
   and the "no central server address" message persisted. Bumping this
   now to actually ship that fix. */
/* AUDIT FIX (2026-08-10): bumped for the teacher-login-creation fix
   (staff.controller.js now actually creates a `users` row when
   createLogin is set — teacher accounts created before this deploy
   never got a working login) and the removal of the dead client-only
   "Directors" screen in index.html. Per this file's own two prior
   comments above: forgetting to bump this on a deploy that changes
   index.html means every device with the service worker already
   installed keeps being served the exact pre-fix index.html
   indefinitely — this bump is what makes that NOT happen this time. */
/* 1.10.5 (2026-10): index.html and academic-record-offline.js changed (P0 offline-queue quarantine: refused edits are
   held for review instead of retrying forever) -> new cache name so devices that installed 1.10.4 re-download. Without
   this bump those devices keep serving the 1.10.4 files indefinitely (cache-first). No IndexedDB schema change.
   Backend frontendCompat / TEMIS_FRONTEND_VERSION must be set to 1.10.5 at deploy (docs/DEPLOY_CHECKLIST.md). */
/* 1.10.4 (2026-10): shell changed again -> new cache name so devices that already
   installed 1.10.3-doc-fit re-download. Adds storage-reliability.js (G1) to SHELL_ASSETS
   (it was loaded by index.html but never precached), the marks-save read error handling,
   removal of the unused officialLogoHTML(), and the extended shared-device warning.
   Keep in step with APP_VERSION (index.html) and package.json. The BACKEND's reported
   frontend version is NOT in this package and must be set to 1.10.4 at deploy. */
const CACHE_VERSION = 'temis-shell-v1.10.5-reliability-doc-fit';
const CACHE_NAME = CACHE_VERSION;

/* Every file needed to open each shipped first-party UI route offline.
   KaTeX is self-hosted so questions containing maths work without a CDN. */
const SHELL_ASSETS = [
  './',
  './index.html',
  './verify.html',
  './template-designer.html',
  './exam-editor.html',
  './temis-shared.js',
  './scripts/offlineSession.js',
  './scripts/syncEngine.js',
  './css/offline-ui.css',
  './storage-reliability.js',
  './academic-record-offline.js',
  './ai-questions.js',
  './temis-print-shared.css',
  './manifest.webmanifest',
  './icons/favicon-16.png',
  './icons/favicon-32.png',
  './icons/icon-192.png',
  './icons/icon-192-apple.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './vendor/purify.min.js',
  './vendor/katex/katex.min.css',
  './vendor/katex/katex.min.js',
  './vendor/katex/auto-render.min.js',
  './vendor/katex/fonts/KaTeX_AMS-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Main-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2',
  './vendor/katex/fonts/KaTeX_Main-Italic.woff2',
  './vendor/katex/fonts/KaTeX_Main-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2',
  './vendor/katex/fonts/KaTeX_Math-Italic.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Script-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size1-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size2-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size3-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size4-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.all(SHELL_ASSETS.map(url =>
        cache.add(url).catch(err => {
          // A single missing/renamed asset must never abort the whole
          // install — cache.addAll() is atomic and would otherwise leave
          // every device stuck on whatever version last installed
          // successfully, silently, forever. Log and move on instead.
          console.warn('[SW] Skipping uncacheable asset:', url, err && err.message);
        })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isLiveDataRequest(url) {
  return url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/sync/');
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isLiveDataRequest(url)) return;

  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;

      return fetch(request)
        .then(response => {
          /* Clone synchronously, before returning the network response to the
             browser. The previous event.waitUntil callback called clone()
             later; by then the browser could already have consumed response's
             body, causing "Response body is already used". */
          if (response && response.ok && response.type === "basic") {
            const responseForCache = response.clone();
            event.waitUntil(
              caches.open(CACHE_NAME)
                .then(cache => cache.put(request, responseForCache))
                .catch(() => { /* Cache failure must never fail navigation. */ })
            );
          }
          return response;
        })
        .catch(() => {
          if (request.mode === 'navigate') return caches.match('./index.html');
          return new Response('', {status: 504, statusText: 'Offline and not cached'});
        });
    })
  );
});
