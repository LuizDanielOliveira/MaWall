import assert from 'node:assert/strict';
import test from 'node:test';
import { OFFLINE_SHELL_URL, offlineShellManifest, webWorkboxPolicy } from '../../pwa-policy.mjs';

const [navigation, code, fonts] = webWorkboxPolicy.runtimeCaching;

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
