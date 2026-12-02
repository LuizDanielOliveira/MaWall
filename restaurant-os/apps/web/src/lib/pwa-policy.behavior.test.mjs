import assert from 'node:assert/strict';
import test from 'node:test';
import { HEAVY_STUDIO_CHUNK, STUDIO_ENTRY } from '../../../../scripts/check-salon-studio-bundle.mjs';
import { LOGIN_MOTION_ASSET, MARKETING_OCR_ASSET, OFFLINE_SHELL_URL, OWNER_DOCUMENT_PATH, OWNER_OFFLINE_SHELL_URL, SINAPSE_MASCOT_ASSET, offlineShellManifest, webWorkboxPolicy, withoutLoginMotion, withoutMarketingOcr, withoutOptionalStudio, withoutSinapseMascot } from '../../pwa-policy.mjs';

const [navigation, code, fonts, ownerNavigation] = webWorkboxPolicy.runtimeCaching;

test('the whole immutable route graph survives including unvisited lazy routes', () => {
  const entries = ['index.html', 'assets/WaiterApp-a.js', 'assets/ReportsCenter-a.js', 'assets/lazy-locale-a.js', 'assets/route-a.css']
    .map(url => ({ url, revision: url === 'index.html' ? 'html-a' : null, size: 200 }));
  const transformed = offlineShellManifest(entries);
  assert.equal(transformed.manifest.length, entries.length);
  assert.deepEqual(transformed.manifest.slice(1), entries.slice(1));
  assert.deepEqual(transformed.manifest[0], { ...entries[0], url: OFFLINE_SHELL_URL.slice(1) });
  assert.equal(entries[0].url, 'index.html', 'do not mutate the build manifest');
  assert.equal(webWorkboxPolicy.directoryIndex, null);
  assert.equal(webWorkboxPolicy.navigateFallback, null, 'disable the VitePWA default navigation route explicitly');
});

test('the optional 3D salon never enters the precache, and nothing else leaves it', () => {
  // Real chunk names from the integrated build, including the entry-aware
  // suffixes Rolldown appends. Unnamed, the scene chunk was useSalonArcade-*,
  // which no rule knew, so 158 KB of 3D-only code was precached. studio-copy
  // (0.2 KB) and studio-webgl-renderer (1.2 KB) stay precached although only 3D
  // chunks import them (not the classic map): they hold no Three code of their
  // own, and each also serves a path outside the scene (the GLTF importer, the
  // software preview), so the scene group leaves them out.
  const studio = [
    'assets/studio-three-namespace-PlatformUniverse-FloorStudioBridge-SalonStudio-a1.js',
    'assets/studio-three-core-PlatformUniverse-FloorStudioBridge-SalonStudio-StudioImportedModel-a2.js',
    'assets/studio-three-shaders-PlatformUniverse-FloorStudioBridge-SalonStudio-studio-renderer-StudioI-a3.js',
    'assets/studio-fiber-PlatformUniverse-FloorStudioBridge-SalonStudio-a4.js',
    'assets/studio-fiber~a5.js',
    'assets/studio-react-reconciler-a6.js',
    'assets/studio-scene-controls-PlatformUniverse-a7.js',
    'assets/studio-art-seating-a8.js',
    'assets/studio-renderer-a9.js',
    'assets/studio-scene-FloorStudioBridge-SalonStudio-a10.js',
    'assets/studio-scene~FloorStudioBridge~SalonStudio-a11.css',
    'assets/FloorStudioBridge-b1.js',
    'assets/SalonStudio-b2.js',
    'assets/StudioImportedModel-b3.js',
  ];
  const kept = [
    'index.html', 'assets/index-c1.js', 'assets/WaiterApp-c2.js', 'assets/FloorSection-c3.js',
    'assets/studio-copy-c4.js', 'assets/studio-webgl-renderer-c5.js', 'assets/PlatformUniverse-c6.js',
    'assets/react-dom-runtime-index-PlatformUniverse-FloorStudioBridge-SalonStudio-StudioImportedModel-c7.js',
    'assets/realtime-transport-c8.js', 'assets/pt-BR-c9.js', 'assets/route-c10.css',
    // The classic map's own scene, not the 3D one.
    'assets/SalonLiveScene-c11.js',
  ];
  for (const url of studio) {
    assert.ok(HEAVY_STUDIO_CHUNK.test(`/${url}`) || STUDIO_ENTRY.test(`/${url}`), `the 3D gate must also recognize ${url}`);
  }
  for (const url of kept.filter(url => url.endsWith('.js'))) {
    assert.ok(!HEAVY_STUDIO_CHUNK.test(`/${url}`) && !STUDIO_ENTRY.test(`/${url}`), `the 3D gate must not claim ${url}`);
  }
  const entries = [...kept, ...studio].map(url => ({ url, revision: null, size: 100 }));
  const transformed = withoutOptionalStudio(entries);
  assert.deepEqual(transformed.manifest.map(entry => entry.url), kept);
  assert.equal(entries.length, kept.length + studio.length, 'do not mutate the build manifest');
  assert.deepEqual(webWorkboxPolicy.manifestTransforms, [withoutOptionalStudio, withoutLoginMotion, withoutSinapseMascot, withoutMarketingOcr, offlineShellManifest]);
});

test('the login live illustration worker is fetched on use, never precached', () => {
  const kept = ['index.html', 'assets/index-c1.js', 'assets/LoginPage-c2.js', 'assets/login-motion-assets-c3.js', 'assets/auth-c4.css'];
  const motion = ['assets/login-motion.worker-d1.js'];
  for (const url of motion) assert.ok(LOGIN_MOTION_ASSET.test(url), url);
  for (const url of kept) assert.ok(!LOGIN_MOTION_ASSET.test(url), url);
  const entries = [...kept, ...motion].map(url => ({ url, revision: null, size: 100 }));
  assert.deepEqual(withoutLoginMotion(entries).manifest.map(entry => entry.url), kept);
  assert.equal(entries.length, kept.length + motion.length, 'do not mutate the build manifest');
});

test('the Sinapse mascot runtime is fetched on use, never precached', () => {
  const kept = ['index.html', 'assets/index-c1.js', 'assets/BrainChat-c2.js', 'assets/SinapseMascot-c3.js', 'assets/SinapseMascot-c4.css', 'assets/sinapse-mascot-contract-c5.js', 'assets/sinapse-mascot-status-c6.js'];
  const runtime = ['assets/sinapse-mascot-runtime-d1.js', 'assets/sinapse-mascot-native-model-d2.js', 'assets/sinapse/native/body.webp?v=version', 'assets/sinapse/native/eye-left.webp'];
  for (const url of runtime) assert.ok(SINAPSE_MASCOT_ASSET.test(url), url);
  for (const url of kept) assert.ok(!SINAPSE_MASCOT_ASSET.test(url), url);
  const entries = [...kept, ...runtime].map(url => ({ url, revision: null, size: 100 }));
  assert.deepEqual(withoutSinapseMascot(entries).manifest.map(entry => entry.url), kept);
  assert.equal(entries.length, kept.length + runtime.length, 'do not mutate the build manifest');
});

test('the explicit OCR download stays lazy while marketing routes and review code remain precached', () => {
  const kept = [
    'index.html', 'assets/index-c1.js', 'assets/MarketingWorkspace-c2.js',
    'assets/MarketingMenuImport-c3.js', 'assets/marketing-import-ocr-c4.js',
    'assets/marketing-import-c5.js', 'assets/marketing-import-c6.css',
    'assets/marketing-ocr-runtimehelper-c7.js', 'assets/ReportsCenter-c8.js',
  ];
  const runtime = [
    'assets/marketing-ocr-runtime-d1.js',
    'assets/marketing-ocr-runtime-MarketingMenuImport-d2.js',
  ];
  for (const url of runtime) assert.ok(MARKETING_OCR_ASSET.test(url), url);
  for (const url of kept) assert.ok(!MARKETING_OCR_ASSET.test(url), url);
  const entries = [...kept, ...runtime].map(url => ({ url, revision: null, size: 100 }));
  assert.deepEqual(withoutMarketingOcr(entries).manifest.map(entry => entry.url), kept);
  const transformed = webWorkboxPolicy.manifestTransforms.reduce((manifest, transform) => {
    const result = transform(manifest);
    assert.deepEqual(result.warnings, []);
    return result.manifest;
  }, entries);
  assert.deepEqual(transformed.map(entry => entry.url), [OFFLINE_SHELL_URL.slice(1), ...kept.slice(1)]);
  assert.equal(entries.length, kept.length + runtime.length, 'do not mutate the build manifest');
  // The model, WASM and worker under /ocr are deliberately outside these
  // globs. Expanding precache media requires reviewing this contract too.
  assert.deepEqual(webWorkboxPolicy.globPatterns, ['index.html', 'dono.html', 'registerSW.js', 'theme-boot.js', 'assets/*.{js,css}']);
});

test('only same-origin document navigation has an offline shell, never API or sockets', () => {
  const match = (path, mode = 'navigate', sameOrigin = true) => navigation.urlPattern({
    url: new URL(path, 'https://app.test'), request: { mode }, sameOrigin,
  });
  for (const path of ['/', '/index.html', '/app/reports', '/waiter', '/delivery/driver']) assert.equal(match(path), true, path);
  for (const path of ['/api', '/api/app-recovery', '/api/auth/me', '/realtime/events', '/socket.io/']) assert.equal(match(path), false, path);
  assert.equal(match('/app/cash', 'cors'), false);
  assert.equal(match('/app/cash', 'navigate', false), false);
  assert.equal(navigation.handler, 'NetworkOnly');
  assert.equal(navigation.options.fetchOptions.cache, 'no-store');
  assert.equal(navigation.options.precacheFallback.fallbackURL, OFFLINE_SHELL_URL);
});

test('failed or non-document navigation falls back to the matching offline shell', async () => {
  const accept = navigation.options.plugins[0].fetchDidSucceed;
  const document = new Response('<title>B</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  assert.equal(await accept({ response: document }), document);
  for (const response of [new Response('down', { status: 503 }), new Response('{}', { headers: { 'content-type': 'application/json' } })]) {
    await assert.rejects(accept({ response }), /NAVIGATION_DOCUMENT_UNAVAILABLE/);
  }
});

test('asset caching excludes private API data and cross-origin requests', () => {
  for (const route of [code, fonts]) {
    for (const path of ['/api/report.js', '/assets/not-a-code.json', '/customer/export.csv']) {
      assert.equal(route.urlPattern({ url: new URL(path, 'https://app.test'), sameOrigin: true }), false);
    }
    assert.equal(route.urlPattern({ url: new URL('https://other.test/assets/code.js'), sameOrigin: false }), false);
  }
  assert.equal(code.urlPattern({ url: new URL('https://app.test/assets/reports-b.js'), sameOrigin: true }), true);
});

test('an old controller can serve the waiting release exact hash without opening private caches', async t => {
  const previousCaches = globalThis.caches;
  const previousSelf = globalThis.self;
  t.after(() => { globalThis.caches = previousCaches; globalThis.self = previousSelf; });
  const opened = [];
  const requested = new Request('https://app.test/assets/reports-b.js');
  const expected = new Response('export const release="b"');
  globalThis.self = { registration: { scope: 'https://app.test/' } };
  globalThis.caches = {
    keys: async () => ['private-drafts', 'workbox-precache-v2-https://app.test/other/', 'workbox-precache-v2-https://app.test/'],
    open: async name => {
      opened.push(name);
      return { match: async request => request.url === requested.url ? expected : undefined };
    },
  };
  const lookup = code.options.plugins[0].cachedResponseWillBeUsed;
  assert.equal(await lookup({ request: requested }), expected);
  assert.deepEqual(opened, ['workbox-precache-v2-https://app.test/']);
  assert.equal(await lookup({ request: new Request('https://app.test/assets/reports-missing.js') }), undefined);
  opened.length = 0;
  assert.equal(await lookup({ request: requested, cachedResponse: expected }), expected);
  assert.deepEqual(opened, [], 'a cache hit needs no global lookup');
});

test('the owner app navigates by network and falls back offline to ITS shell, never the panel', async () => {
  const match = (route, path, mode = 'navigate', sameOrigin = true) => route.urlPattern({
    url: new URL(path, 'https://app.test'), request: { mode }, sameOrigin,
  });
  for (const path of ['/dono', '/dono.html']) {
    assert.equal(match(ownerNavigation, path), true, path);
    assert.equal(match(navigation, path), false, `the panel route must not answer ${path}`);
  }
  // Query string is the owner app's router; it never changes the document.
  assert.equal(match(ownerNavigation, '/dono?aba=lojas&folha=pausa'), true);
  for (const path of ['/', '/donos', '/dono/cardapio', '/app/reports', '/waiter', '/api/owner/home']) {
    assert.equal(match(ownerNavigation, path), false, path);
  }
  assert.equal(match(ownerNavigation, '/dono', 'cors'), false);
  assert.equal(match(ownerNavigation, '/dono', 'navigate', false), false);
  assert.equal(ownerNavigation.handler, 'NetworkOnly');
  assert.equal(ownerNavigation.options.fetchOptions.cache, 'no-store');
  assert.equal(ownerNavigation.options.precacheFallback.fallbackURL, OWNER_OFFLINE_SHELL_URL);
  // Workbox serializes urlPattern by source: the literal must be the exported one.
  assert.ok(ownerNavigation.urlPattern.toString().includes(OWNER_DOCUMENT_PATH.source));
  assert.ok(navigation.urlPattern.toString().includes(OWNER_DOCUMENT_PATH.source));
  assert.ok(!/OWNER_DOCUMENT_PATH/.test(ownerNavigation.urlPattern.toString() + navigation.urlPattern.toString()));
  const accept = ownerNavigation.options.plugins[0].fetchDidSucceed;
  await assert.rejects(accept({ response: new Response('down', { status: 503 }) }), /NAVIGATION_DOCUMENT_UNAVAILABLE/);

  const entries = ['index.html', 'dono.html', 'assets/dono-a.js'].map(url => ({ url, revision: url.endsWith('.html') ? 'h' : null, size: 1 }));
  assert.deepEqual(offlineShellManifest(entries).manifest.map(entry => entry.url), [OFFLINE_SHELL_URL.slice(1), OWNER_OFFLINE_SHELL_URL.slice(1), 'assets/dono-a.js']);
  assert.equal(entries[1].url, 'dono.html', 'do not mutate the build manifest');
});
