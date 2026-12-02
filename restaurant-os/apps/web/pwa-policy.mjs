/**
 * An installed release owns its complete code graph until its last tab closes.
 * The one exception is the optional 3D salon (OPTIONAL_STUDIO_ASSET), fetched
 * on first use: offline, a device that has not loaded this release's 3D chunks
 * gets the 3D failure screen, whose retry imports them again once the network
 * is back (FloorStudioBoundary). New documents use the network, while offline
 * documents use that release's shell. Neither installing a release nor
 * reconnecting reloads a working tab.
 */
export const OFFLINE_SHELL_URL = '/index.html?__mawall_offline_shell=1';

/**
 * The owner app (`/dono`) is its own document (`dono.html`, entry
 * `src/dono/entry.tsx`). Its navigations stay on the network like every other
 * document; offline they fall back to THIS release's owner shell, never to the
 * panel's `index.html` (which would boot the panel and show its sign-in). The
 * owner app then paints its on-device snapshot with "no connection".
 */
export const OWNER_OFFLINE_SHELL_URL = '/dono.html?__mawall_offline_shell=1';
/** Mirrors the literal inside both navigation routes (tests compare them). */
export const OWNER_DOCUMENT_PATH = /^\/dono(?:\.html)?$/;

/**
 * The 3D salon is optional (#227): its runtime, scene, artwork and entry
 * modules are fetched on first use and then kept by the runtime code cache,
 * never precached on every installed device. Names follow STUDIO_RUNTIME_CHUNKS
 * in vite.config.ts; scripts/check-salon-studio-bundle.mjs independently checks
 * the built worker by name and by 3D source signatures.
 */
export const OPTIONAL_STUDIO_ASSET = /^assets\/(?:studio-(?:three-|fiber[-~]|react-reconciler[-~]|scene(?:-controls)?[-~]|art-|renderer-)|FloorStudioBridge-|SalonStudio-|StudioImportedModel-)/;

export function withoutOptionalStudio(manifest) {
  return { manifest: manifest.filter((entry) => !OPTIONAL_STUDIO_ASSET.test(entry.url)), warnings: [] };
}

/**
 * The login's live illustration is decorative: its worker (film + artwork,
 * src/auth/brand-motion) is fetched after the vector poster painted, and only
 * when the device may animate. It never rides along in the precache every
 * installed device downloads; offline, the worker fails to load and the login
 * keeps the poster.
 */
export const LOGIN_MOTION_ASSET = /^assets\/login-motion\.worker-/;

export function withoutLoginMotion(manifest) {
  return { manifest: manifest.filter((entry) => !LOGIN_MOTION_ASSET.test(entry.url)), warnings: [] };
}

/**
 * The Sinapse mascot is decorative too: its native renderer and textures
 * src/components/brain/sinapse-mascot-runtime.ts) is fetched only when the
 * mascot may move, after the still image painted. It stays out of the precache;
 * offline, the chunk fails to load and the mascot keeps the still image.
 */
export const SINAPSE_MASCOT_ASSET = /^assets\/(?:sinapse-mascot-(?:runtime|native)-|sinapse\/native\/)/;

export function withoutSinapseMascot(manifest) {
  return { manifest: manifest.filter((entry) => !SINAPSE_MASCOT_ASSET.test(entry.url)), warnings: [] };
}

// Local OCR is an explicit first-use download. Its language model, worker and
// WASM live under /ocr and are not covered by globPatterns either.
export const MARKETING_OCR_ASSET = /^assets\/marketing-ocr-runtime-/;
export function withoutMarketingOcr(manifest) {
  return { manifest: manifest.filter((entry) => !MARKETING_OCR_ASSET.test(entry.url)), warnings: [] };
}

export function offlineShellManifest(manifest) {
  return {
    manifest: manifest.map((entry) => entry.url === 'index.html'
      ? { ...entry, url: OFFLINE_SHELL_URL.slice(1) }
      : entry.url === 'dono.html'
        ? { ...entry, url: OWNER_OFFLINE_SHELL_URL.slice(1) }
        : entry),
    warnings: [],
  };
}

/** @type {import('vite-plugin-pwa').VitePWAOptions['workbox']} */
export const webWorkboxPolicy = {
  importScripts: ['/push-sw.js'],
  // Code only: no API responses, customer data, drafts or large media assets.
  // Lazy routes are included so an open A tab still works after B replaces A;
  // the optional 3D salon is the one exception (see OPTIONAL_STUDIO_ASSET).
  globPatterns: ['index.html', 'dono.html', 'registerSW.js', 'theme-boot.js', 'assets/*.{js,css}'],
  manifestTransforms: [withoutOptionalStudio, withoutLoginMotion, withoutSinapseMascot, withoutMarketingOcr, offlineShellManifest],
  // The query alias stops precacheAndRoute from capturing / or /index.html
  // before our online navigation route. It is fetched from the same index file.
  directoryIndex: null,
  // Omitting this is unsafe: VitePWA defaults to "index.html" and registers
  // a NavigationRoute before runtimeCaching. That URL is deliberately not in
  // the manifest, so createHandlerBoundToURL would abort worker evaluation.
  navigateFallback: null,
  runtimeCaching: [
    {
      urlPattern: ({ request, url, sameOrigin }) => sameOrigin
        && request.mode === 'navigate'
        // A literal, never the exported constant: Workbox serializes this function
        // into sw.js by its source text, so a module constant would not exist.
        && !/^\/dono(?:\.html)?$/.test(url.pathname)
        && !/^\/(?:api|realtime|socket\.io)(?:\/|$)/.test(url.pathname),
      handler: 'NetworkOnly',
      options: {
        fetchOptions: { cache: 'no-store' },
        // NetworkFirst would persist HTML B under controller A, even when B's
        // offline graph is not installed. Falling back to A keeps it coherent.
        precacheFallback: { fallbackURL: OFFLINE_SHELL_URL },
        plugins: [{
          fetchDidSucceed: async ({ response }) => {
            if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
              throw new Error('NAVIGATION_DOCUMENT_UNAVAILABLE');
            }
            return response;
          },
        }],
      },
    },
    {
      urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/.*\.(?:js|css)$/.test(url.pathname),
      handler: 'CacheFirst',
      options: {
        cacheName: 'restaurant-os-runtime-code-v1',
        cacheableResponse: { statuses: [200] },
        plugins: [{
          // A may still control a newly opened B document. The waiting worker
          // already precached B, but A's route table only knows its own hashes.
          // Look up the exact immutable URL without touching session storage.
          cachedResponseWillBeUsed: async ({ cachedResponse, request }) => {
            if (cachedResponse) return cachedResponse;
            for (const name of await caches.keys()) {
              if (!name.startsWith('workbox-precache-') || !name.endsWith(self.registration.scope)) continue;
              const response = await (await caches.open(name)).match(request);
              if (response?.status === 200) return response;
            }
            return undefined;
          },
        }],
        expiration: { maxEntries: 128, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true },
      },
    },
    {
      urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/.*\.(?:woff2?|ttf|otf)$/.test(url.pathname),
      handler: 'CacheFirst',
      options: {
        cacheName: 'restaurant-os-runtime-fonts-v1',
        cacheableResponse: { statuses: [200] },
        expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 365, purgeOnQuotaError: true },
      },
    },
    {
      // Same network-only document policy as the panel; only the offline shell differs.
      urlPattern: ({ request, url, sameOrigin }) => sameOrigin
        && request.mode === 'navigate'
        && /^\/dono(?:\.html)?$/.test(url.pathname),
      handler: 'NetworkOnly',
      options: {
        fetchOptions: { cache: 'no-store' },
        precacheFallback: { fallbackURL: OWNER_OFFLINE_SHELL_URL },
        plugins: [{
          fetchDidSucceed: async ({ response }) => {
            if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
              throw new Error('NAVIGATION_DOCUMENT_UNAVAILABLE');
            }
            return response;
          },
        }],
      },
    },
  ],
  cleanupOutdatedCaches: true,
  skipWaiting: false,
  clientsClaim: false,
};
