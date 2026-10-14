import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { serveMedia } from '../src/entrypoint.mjs';

const origin = 'https://restaurant-os.up.railway.app';
const key = 'tenants/tenant-1/branches/branch-1/product_video/0123456789abcdef.mp4';
const url = `https://media.example/${key}`;
function fixture(overrides = {}) {
  const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const meta = { size: bytes.length, etag: 'v1', httpEtag: '"v1"', uploaded: new Date('2026-09-15T00:00:00Z'), httpMetadata: { contentType: 'video/mp4' }, ...overrides };
  const calls = [];
  return { calls, env: { ALLOWED_ORIGINS: origin, MEDIA_BUCKET: {
    async head(k) { calls.push(['head', k]); return meta; },
    async get(k, options) { calls.push(['get', k, options]); const range = options?.range; return { ...meta, body: new Blob([range ? bytes.slice(range.offset, range.offset + range.length) : bytes]).stream() }; },
  } } };
}
test('full GET streams matching metadata with safe MIME and version condition', async () => {
  const { env, calls } = fixture(); const response = await serveMedia(new Request(url), env);
  assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('content-length'), '10'); assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal((await response.arrayBuffer()).byteLength, 10); assert.deepEqual(calls[1][2], { onlyIf: { etagMatches: 'v1' } });
});
test('quarantine is private for GET, HEAD and OPTIONS without consulting storage', async () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    const { env, calls } = fixture();
    const response = await serveMedia(new Request(`https://media.example/pending/${key}`, { method }), env);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
    assert.deepEqual(calls, []);
  }
});
for (const [range, expected, body] of [['bytes=2-5', 'bytes 2-5/10', [2,3,4,5]], ['bytes=7-', 'bytes 7-9/10', [7,8,9]], ['bytes=-3', 'bytes 7-9/10', [7,8,9]]]) {
  test(`video seek ${range} sends only requested bytes and never a shared partial cache`, async () => {
    const { env } = fixture(); const response = await serveMedia(new Request(url, { headers: { Range: range } }), env);
    assert.equal(response.status, 206); assert.equal(response.headers.get('content-range'), expected);
    assert.equal(response.headers.get('cache-control'), 'private, max-age=3600');
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], body);
  });
}
test('HEAD ignores Range and never reads the body', async () => {
  const { env, calls } = fixture(); const response = await serveMedia(new Request(url, { method: 'HEAD', headers: { Range: 'bytes=2-3' } }), env);
  assert.equal(response.status, 200); assert.equal(response.headers.get('content-length'), '10'); assert.equal(await response.text(), ''); assert.equal(calls.length, 1);
});
test('conditional GET preserves validator precedence and weak If-None-Match', async () => {
  const { env, calls } = fixture(); const response = await serveMedia(new Request(url, { headers: { 'If-None-Match': 'W/"v1"' } }), env);
  assert.equal(response.status, 304); assert.equal(await response.text(), ''); assert.equal(calls.length, 1);
  const modified = await serveMedia(new Request(url, { headers: { 'If-None-Match': '"v2"', 'If-Modified-Since': 'Wed, 16 Sep 2026 00:00:00 GMT' } }), env);
  assert.equal(modified.status, 200);
});
test('If-Match rejects mismatching/weak validators before opening stream', async () => {
  for (const value of ['"v2"', 'W/"v1"']) {
    const { env, calls } = fixture(); const response = await serveMedia(new Request(url, { headers: { 'If-Match': value } }), env);
    assert.equal(response.status, 412); assert.equal(calls.length, 1); assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});
test('If-Range mismatch returns full representation', async () => {
  const { env } = fixture(); const response = await serveMedia(new Request(url, { headers: { Range: 'bytes=0-1', 'If-Range': '"v2"' } }), env);
  assert.equal(response.status, 200); assert.equal(response.headers.get('content-length'), '10');
});
test('invalid or multiple ranges reject without reading whole video', async () => {
  for (const range of ['bytes=20-', 'bytes=-0', 'bytes=4-2', 'bytes=0-1,4-5', 'bytes=999999999999999999999-', 'bytes=-']) {
    const { env, calls } = fixture(); const response = await serveMedia(new Request(url, { headers: { Range: range } }), env);
    assert.equal(response.status, 416); assert.equal(response.headers.get('content-range'), 'bytes */10'); assert.equal(calls.length, 1);
  }
});
test('malformed paths, executable MIME, wrong kind, and metadata over budget never expose content', async () => {
  for (const path of ['/', '/mawall-backups/file.dump', `/${key}.svg`, `/${key}?token=x`, `/${key.replace('product_video', 'product_photo')}`, `/${key.replace('tenant-1', 'tenant%2F1')}`]) {
    const { env, calls } = fixture(); const response = await serveMedia(new Request(`https://media.example${path}`), env);
    assert.ok([400,404].includes(response.status)); assert.equal(calls.length, 0);
  }
  for (const overrides of [{ httpMetadata: { contentType: 'text/html' } }, { size: 50 * 1024 * 1024 + 1 }, { size: 0 }]) {
    const { env, calls } = fixture(overrides); assert.equal((await serveMedia(new Request(url), env)).status, 404); assert.equal(calls.length, 1);
  }
});
test('write verbs and credential-bearing requests never touch storage', async () => {
  for (const method of ['PUT','POST','DELETE','PATCH']) { const { env, calls } = fixture(); assert.equal((await serveMedia(new Request(url, { method }), env)).status, 405); assert.equal(calls.length, 0); }
  for (const header of ['Authorization','Cookie']) { const { env, calls } = fixture(); assert.equal((await serveMedia(new Request(url, { headers: { [header]: 'private' } }), env)).status, 400); assert.equal(calls.length, 0); }
});
test('CORS grants only configured origins and keeps reflected headers out of shared cache', async () => {
  const { env, calls } = fixture(); const response = await serveMedia(new Request(url, { headers: { Origin: origin } }), env);
  assert.equal(response.headers.get('access-control-allow-origin'), origin); assert.equal(response.headers.get('vary'), 'Origin'); assert.equal(response.headers.get('cache-control'), 'private, max-age=3600');
  const before = calls.length;
  const preflight = await serveMedia(new Request(url, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' } }), env);
  assert.equal(preflight.status, 204); assert.equal(calls.length, before);
  const denied = await serveMedia(new Request(url, { method: 'OPTIONS', headers: { Origin: 'https://evil.invalid', 'Access-Control-Request-Method': 'GET' } }), env);
  assert.equal(denied.status, 403); assert.equal(denied.headers.get('access-control-allow-origin'), null);
});
test('missing object and concurrent replacement fail closed without cacheable errors', async () => {
  const { env } = fixture(); env.MEDIA_BUCKET.head = async () => null; assert.equal((await serveMedia(new Request(url), env)).status, 404);
  const second = fixture(); second.env.MEDIA_BUCKET.get = async () => ({ etag: 'v2' });
  const response = await serveMedia(new Request(url), second.env); assert.equal(response.status, 412); assert.equal(response.headers.get('content-length'), null); assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('production binding and browser upload CORS exclude backup and localhost', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.deepEqual(config.r2_buckets, [{ binding: 'MEDIA_BUCKET', bucket_name: 'mawall-media-production' }]);
  assert.equal(config.cache.enabled, true); assert.equal(config.preview_urls, false);
  assert.equal(config.limits, undefined, 'use native Free CPU ceiling; custom limit requires a paid plan');
  assert.equal(config.vars.ALLOWED_ORIGINS, `${origin},https://storefront-production-aa20.up.railway.app`);
  const cors = JSON.parse(fs.readFileSync(new URL('../cors.production.json', import.meta.url), 'utf8'));
  assert.deepEqual(cors.rules[0].allowed.origins, config.vars.ALLOWED_ORIGINS.split(','));
  assert.deepEqual(cors.rules[0].allowed.headers, ['Content-Type','If-None-Match','Range']);
});
