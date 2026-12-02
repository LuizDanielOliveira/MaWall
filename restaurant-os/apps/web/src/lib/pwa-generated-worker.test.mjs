import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { webWorkboxPolicy } from '../../pwa-policy.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));

test('the actual VitePWA worker registers online navigation without its default invalid shell route', async t => {
  const prefix = join(tmpdir(), 'mawall-pwa-policy-');
  const directory = await mkdtemp(prefix);
  t.after(async () => {
    assert.ok(resolve(directory).startsWith(resolve(prefix)), 'remove only this generated fixture');
    await rm(directory, { recursive: true, force: true });
  });
  await mkdir(join(directory, 'public'));
  await Promise.all([
    writeFile(join(directory, 'index.html'), '<!doctype html><html><head></head><body><script type="module" src="/entry.js"></script></body></html>'),
    writeFile(join(directory, 'dono.html'), '<!doctype html><html><head></head><body><script type="module" src="/dono-entry.js"></script></body></html>'),
    writeFile(join(directory, 'dono-entry.js'), 'document.body.dataset.app = "dono";'),
    writeFile(join(directory, 'entry.js'),'document.addEventListener("click", () => import("./screen.js"));\ndocument.addEventListener("dblclick", () => import("./studio-three-core.js"));'),
    writeFile(join(directory, 'screen.js'), 'document.body.dataset.screen = "lazy-screen";'),
    writeFile(join(directory, 'studio-three-core.js'), 'document.body.dataset.salon = "optional-3d";'),
    writeFile(join(directory, 'public', 'push-sw.js'), 'self.addEventListener("push", () => {});'),
  ]);
  const [{ build }, { VitePWA }] = await Promise.all([
    import(pathToFileURL(require.resolve('vite')).href),
    import(pathToFileURL(require.resolve('vite-plugin-pwa')).href),
  ]);
  // The gate runs node --test with NODE_ENV=test, which VitePWA would copy
  // into an unminified development worker. Production ships the minified one.
  await build({
    configFile: false,
    root: directory,
    mode: 'production',
    logLevel: 'silent',
    build: { rollupOptions: { input: { index: join(directory, 'index.html'), dono: join(directory, 'dono.html') } } },
    plugins: VitePWA({ mode: 'production', registerType: 'prompt', injectRegister: 'script', manifest: false, includeAssets: ['push-sw.js'], workbox: webWorkboxPolicy }),
  });
  const generated = await readFile(join(directory, 'dist', 'sw.js'), 'utf8');
  assert.doesNotMatch(generated, /new\s+\w+\.NavigationRoute\(/, 'VitePWA must not inject a route ahead of our NetworkOnly strategy');
  assert.doesNotMatch(generated, /createHandlerBoundToURL/, 'an unprecached default index aborts the worker before runtime routes register');
  assert.match(generated, /new\s+\w+\.NetworkOnly\(/);
  assert.match(generated, /PrecacheFallbackPlugin\(\{fallbackURL:["']\/index\.html\?__mawall_offline_shell=1["']/);
  // The owner app falls back to ITS shell, and its route literal survives the
  // serialization of urlPattern into sw.js (a module constant would not).
  assert.match(generated, /PrecacheFallbackPlugin\(\{fallbackURL:["']\/dono\.html\?__mawall_offline_shell=1["']/);
  assert.match(generated, /url:["']dono\.html\?__mawall_offline_shell=1["']/);
  assert.ok(generated.includes('/^\\/dono(?:\\.html)?$/'), 'the owner path literal is inlined in sw.js');
  assert.doesNotMatch(generated, /OWNER_DOCUMENT_PATH/);
  assert.match(generated, /url:["']index\.html\?__mawall_offline_shell=1["']/);
  const files = await readdir(join(directory, 'dist', 'assets'));
  const lazyChunk = files.find(file => /^screen-.*\.js$/.test(file));
  assert.ok(lazyChunk, 'the test must emit a genuinely lazy chunk');
  assert.ok(generated.includes(`assets/${lazyChunk}`), 'an unvisited route must already be precached');
  const studioChunk = files.find(file => /^studio-three-core-.*\.js$/.test(file));
  assert.ok(studioChunk, 'the test must emit a genuinely lazy 3D chunk');
  assert.ok(!generated.includes(`assets/${studioChunk}`), 'the optional 3D salon is fetched on use, never precached');
});
