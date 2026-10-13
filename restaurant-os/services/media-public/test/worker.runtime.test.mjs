import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Reuse the pinned Wrangler/Miniflare toolchain already installed for watchdog.
const watchdogRequire = createRequire(new URL('../../external-watchdog/package.json', import.meta.url));
const wranglerRequire = createRequire(watchdogRequire.resolve('wrangler'));
const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } = wranglerRequire('miniflare');

test('real workerd/R2 binding streams images and video ranges with conditional requests', async () => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    workers: [{
      name: 'media-public-localtest',
      modules: true,
      scriptPath: fileURLToPath(new URL('../src/entrypoint.mjs', import.meta.url)),
      compatibilityDate: '2026-09-15',
      compatibilityFlags: ['nodejs_compat'],
      r2Buckets: ['MEDIA_BUCKET'],
      bindings: { ALLOWED_ORIGINS: 'http://127.0.0.1:52440' },
    }],
    r2Persist: false,
    host: '127.0.0.1', port: 0, inspectorPort: 0,
    log: new Log(LogLevel.ERROR),
  }));
  try {
    const bucket = await mf.getR2Bucket('MEDIA_BUCKET');
    const key = 'tenants/test/branches/test/product_video/0123456789abcdef.mp4';
    await bucket.put(key, new Uint8Array([0,1,2,3,4,5,6,7,8,9]), { httpMetadata: { contentType: 'video/mp4' } });
    const url = `http://localhost/${key}`;
    const full = await mf.dispatchFetch(url);
    assert.equal(full.status, 200); assert.equal((await full.arrayBuffer()).byteLength, 10);
    const etag = full.headers.get('etag'); assert.match(etag, /^".+"$/);
    const part = await mf.dispatchFetch(url, { headers: { Range: 'bytes=2-4' } });
    assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
    assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [2,3,4]);
    const head = await mf.dispatchFetch(url, { method: 'HEAD' });
    assert.equal(head.status, 200); assert.equal(head.headers.get('content-length'), '10'); assert.equal(await head.text(), '');
    const unchanged = await mf.dispatchFetch(url, { headers: { 'If-None-Match': etag } });
    assert.equal(unchanged.status, 304); assert.equal(await unchanged.text(), '');
    const denied = await mf.dispatchFetch(url, { method: 'PUT', body: 'not permitted' });
    assert.equal(denied.status, 405);
    const stored = await bucket.get(key); assert.equal(stored.size, 10);
    const imageKey = key.replace('product_video', 'product_photo').replace('.mp4', '.png');
    await bucket.put(imageKey, new Uint8Array([137,80,78,71,13,10,26,10]), { httpMetadata: { contentType: 'image/png' } });
    const image = await mf.dispatchFetch(`http://localhost/${imageKey}`, { headers: { Origin: 'http://127.0.0.1:52440' } });
    assert.equal(image.status, 200); assert.equal(image.headers.get('access-control-allow-origin'), 'http://127.0.0.1:52440');
    assert.equal(image.headers.get('content-type'), 'image/png'); assert.equal((await image.arrayBuffer()).byteLength, 8);
    await bucket.put(`pending/${imageKey}`, new Uint8Array([137,80,78,71,13,10,26,10]), { httpMetadata: { contentType: 'image/png' } });
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const quarantine = await mf.dispatchFetch(`http://localhost/pending/${imageKey}`, { method });
      assert.equal(quarantine.status, 404);
      assert.equal(quarantine.headers.get('cache-control'), 'no-store');
      assert.equal(await quarantine.text(), '');
    }
  } finally { await mf.dispose(); }
});
