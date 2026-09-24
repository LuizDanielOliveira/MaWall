import assert from 'node:assert/strict';
import test from 'node:test';
import { isStaleBundleError, installStaleBundleRecovery, recoverFromStaleBundle, recoveryDestination } from './stale-bundle-recovery.ts';

const origin = 'https://mawall.test';
const html = '<!doctype html><script type="module" crossorigin src="/assets/index-B.js"></script>';
function environment(t, path = '/app/settings/reservations?branch=a#hours') {
  const previous = globalThis.window;
  const navigations = [], replacements = [], listeners = [];
  const url = new URL(path, origin);
  const saved = new Map([['ros-stale-bundle-reload:preload','old'], ['draft','keep']]);
  globalThis.window = {
    location: { origin, href: url.href, pathname: url.pathname, search: url.search, hash: url.hash, replace: value => navigations.push(value), reload: () => assert.fail('no automatic reload') },
    navigator: { onLine: true },
    history: { state: { existing: true }, replaceState: (...args) => replacements.push(args) },
    addEventListener: (...args) => listeners.push(args),
    sessionStorage: { getItem: key => saved.get(key), setItem: () => assert.fail('storage must remain unchanged'), clear: () => assert.fail('no clear') },
  };
  t.after(() => { globalThis.window = previous; });
  return { navigations, replacements, listeners, saved };
}
const documentResponse = () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const scriptResponse = () => new Response('', { headers: { 'content-type': 'text/javascript' } });

test('only module-load failures use document recovery', () => {
  assert.equal(isStaleBundleError(new TypeError('Failed to fetch dynamically imported module: /assets/a.js')), true);
  assert.equal(isStaleBundleError(new Error('Unable to preload CSS for /assets/settings-old.css')), true);
  assert.equal(isStaleBundleError(new Error('Cannot read properties of null')), false);
  assert.equal(isStaleBundleError(null), false);
});

test('installation leaves ordinary tabs, drafts and preload events alone', t => {
  const env = environment(t);
  installStaleBundleRecovery();
  assert.deepEqual(env.listeners, [], 'no preload listener may reload or suppress the failure');
  assert.deepEqual(env.navigations, []);
  assert.deepEqual(env.replacements, []);
  assert.equal(env.saved.get('draft'), 'keep');
});

test('explicit recovery verifies fresh HTML and entry before bridging the exact local route', async t => {
  const env = environment(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options]);
    return calls.length === 1 ? documentResponse() : scriptResponse();
  });
  assert.equal(await recoverFromStaleBundle(), 'navigating');
  assert.equal(env.navigations[0], '/api/app-recovery?returnTo=%2Fapp%2Fsettings%2Freservations%3Fbranch%3Da%23hours');
  assert.equal(calls[0][0], '/api/app-recovery');
  assert.equal(calls[1][0], '/assets/index-B.js');
  assert.equal(calls[1][1].method, 'HEAD');
  assert.ok(calls.every(([, options]) => options.cache === 'no-store' && options.credentials === 'omit'));
  assert.equal(env.saved.get('draft'), 'keep');
});

test('offline and failed probes do not navigate; a later retry succeeds in the same session', async t => {
  const env = environment(t);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 1) return new Response('Unavailable', { status: 503 });
    return calls % 2 === 0 ? documentResponse() : scriptResponse();
  });
  window.navigator.onLine = false;
  assert.equal(await recoverFromStaleBundle(), 'offline');
  assert.equal(calls, 0);
  window.navigator.onLine = true;
  assert.equal(await recoverFromStaleBundle(), 'unavailable');
  assert.deepEqual(env.navigations, []);
  assert.equal(await recoverFromStaleBundle(), 'navigating');
  assert.equal(await recoverFromStaleBundle(), 'navigating', 'a later deployment is not blocked by an eternal surface marker');
  assert.equal(env.navigations.length, 2);
});

for (const [name, responses] of [
  ['bridge missing', [new Response('', { status: 404 })]],
  ['JSON at bridge', [new Response('{}', { headers: { 'content-type': 'application/json' } })]],
  ['invalid document', [new Response('<h1>Login</h1>', { headers: { 'content-type': 'text/html' } })]],
  ['external script', [new Response('<script type="module" src="https://evil.test/index.js"></script>', { headers: { 'content-type': 'text/html' } })]],
  ['entry missing', [documentResponse(), new Response('', { status: 404 })]],
  ['HTML instead of JS', [documentResponse(), documentResponse()]],
]) {
  test(`${name} keeps the current tab and allows retry`, async t => {
    const env = environment(t);
    t.mock.method(globalThis, 'fetch', async () => responses.shift());
    assert.equal(await recoverFromStaleBundle(), 'unavailable');
    assert.deepEqual(env.navigations, []);
  });
}

test('rejected network request remains actionable', async t => {
  const env = environment(t);
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(await recoverFromStaleBundle(), 'unavailable');
  assert.deepEqual(env.navigations, []);
});

test('bridge restores route before render without resetting history state', t => {
  const env = environment(t, '/api/app-recovery?returnTo=%2Fapp%2Fsettings%3Fa%3D1%23section');
  installStaleBundleRecovery();
  assert.deepEqual(env.replacements, [[{ existing: true }, '', '/app/settings?a=1#section']]);
  assert.deepEqual(env.navigations, []);
});

test('recovery cannot redirect off-origin or loop into API', () => {
  for (const value of [null, '//evil.test', 'https://evil.test/', '/\\evil.test', '/api/app-recovery', '/api/orders', '/realtime', '/socket.io/x', '/app/../api/app-recovery', '/app\n/anything']) {
    assert.equal(recoveryDestination(value, origin), '/', String(value));
  }
  assert.equal(recoveryDestination('/waiter/order?table=2#note', origin), '/waiter/order?table=2#note');
});

test('a slow recovery is cancelled before navigation when the user leaves the screen', async t => {
  const env = environment(t);
  const controller = new AbortController();
  let resolveAsset;
  t.mock.method(globalThis, 'fetch', async url => url === '/api/app-recovery'
    ? documentResponse()
    : new Promise(resolve => { resolveAsset = resolve; }));
  const pending = recoverFromStaleBundle(controller.signal);
  // Resolve the real async Response.text before the deferred asset response.
  while (!resolveAsset) await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  resolveAsset(scriptResponse());
  assert.equal(await pending, 'cancelled');
  assert.deepEqual(env.navigations, []);
});

test('route change during a pending recovery cannot reload the new page', async t => {
  const env = environment(t);
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/api/app-recovery') return documentResponse();
    window.location.href = `${origin}/app/orders`;
    return scriptResponse();
  });
  assert.equal(await recoverFromStaleBundle(), 'cancelled');
  assert.deepEqual(env.navigations, []);
});
