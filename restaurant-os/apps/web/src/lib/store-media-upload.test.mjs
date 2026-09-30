import assert from "node:assert/strict";
import test from "node:test";
import { deferred, flush, loadComponent } from "./test-support/component-harness.mjs";

const media = loadComponent("lib/store-media-upload.ts");
const photo = () => new File(["picture"], "cover.png", { type: "image/png" });
function imageEnvironment(encode = (callback) => queueMicrotask(() => callback(new Blob(["webp"], { type: "image/webp" })))) {
  const previousImage = globalThis.Image; const previousCreate = document.createElement; const draws = []; const canvases = [];
  globalThis.Image = class { naturalWidth = 2400; naturalHeight = 1800; set src(value) { if (value) queueMicrotask(() => this.onload?.()); } };
  document.createElement = function (tag, ...args) {
    if (tag !== 'canvas') return previousCreate.call(this, tag, ...args);
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (...args) => draws.push(args) }), toBlob: encode }; canvases.push(canvas); return canvas;
  };
  return { draws, canvases, restore() { globalThis.Image = previousImage; document.createElement = previousCreate; } };
}
test("cover and logo crop the chosen pixels, resize to their own limits and release canvases", async () => {
  const env = imageEnvironment();
  try {
    await media.prepareStorePhoto(photo(), 'STORE_COVER', new AbortController().signal, { x: .5, y: 1, aspect: 16/9 });
    assert.deepEqual(env.draws[0].slice(1), [0, 450, 2400, 1350, 0, 0, 1600, 900]);
    await media.prepareStorePhoto(photo(), 'STORE_LOGO', new AbortController().signal, { x: 1, y: .5, aspect: 1 });
    assert.deepEqual(env.draws[1].slice(1), [600, 0, 1800, 1800, 0, 0, 512, 512]);
    assert.ok(env.canvases.every((canvas) => canvas.width === 0 && canvas.height === 0));
    await assert.rejects(media.prepareStorePhoto(photo(), 'STORE_COVER', new AbortController().signal, { x: 2, y: .5, aspect: 1 }), { code: 'image' });
  } finally { env.restore(); }
});
test("cancel while encoding settles immediately and a late encoder callback cannot restore the upload", async () => {
  const encoded = deferred(); let callback; const env = imageEnvironment((next) => { callback = next; encoded.resolve(); }); const controller = new AbortController();
  try {
    const task = media.prepareStorePhoto(photo(), 'STORE_COVER', controller.signal); const rejection = assert.rejects(task, { name: 'AbortError' }); await encoded.promise; controller.abort(); await rejection;
    callback(new Blob(['late'], { type: 'image/webp' })); await flush(); assert.equal(env.canvases[0].width, 0);
  } finally { env.restore(); }
});
class FakeXhr { static instances = []; constructor() { this.upload = {}; this.headers = {}; FakeXhr.instances.push(this); } open(method, url) { this.method = method; this.url = url; } setRequestHeader(key, value) { this.headers[key] = value; } send(blob) { this.blob = blob; } abort() { this.onabort?.(); } finish(status = 200) { this.status = status; this.onload(); } }
test("upload waits for PUT and confirmation, never sends app credentials to storage, and returns only a confirmed HTTPS URL", async () => {
  const env = imageEnvironment(); const previous = globalThis.XMLHttpRequest; globalThis.XMLHttpRequest = FakeXhr; const calls = []; const stages = []; const confirmed = deferred();
  const helper = loadComponent('lib/store-media-upload.ts', { './api': { api: { request: async (path, options) => { calls.push({ path, options }); return path.endsWith('/confirm') ? confirmed.promise : { storageKey: 'tenants/t/branches/b/store_cover/image.webp', uploadUrl: 'https://objects.example.com/signed', requiredHeaders: { 'Content-Type': 'image/webp', 'If-None-Match': '*' } }; } } } });
  try {
    let done = false; const task = helper.uploadStoreMedia(photo(), 'STORE_COVER', { signal: new AbortController().signal, crop: { x: .5, y: .5, aspect: 16/9 }, onProgress: (stage) => stages.push(stage) }).then((value) => { done = true; return value; });
    await flush(); const xhr = FakeXhr.instances.at(-1); assert.equal(xhr.withCredentials, false); assert.equal(xhr.method, 'PUT'); assert.equal(xhr.headers.Authorization, undefined); assert.equal(xhr.headers['If-None-Match'], '*'); assert.equal(done, false); assert.equal(calls.length, 1); assert.equal(calls[0].options.body.kind, 'STORE_COVER'); assert.equal(calls[0].options.body.contentType, 'image/webp');
    xhr.finish(); await flush(); assert.equal(calls.length, 2); assert.equal(done, false); assert.deepEqual(calls[1].options.body, { kind: 'STORE_COVER', storageKey: 'tenants/t/branches/b/store_cover/image.webp' });
    confirmed.resolve({ publicUrl: 'https://media.example.com/cover.webp' }); assert.equal(await task, 'https://media.example.com/cover.webp'); assert.deepEqual(stages, ['preparing', 'uploading', 'confirming']);
  } finally { env.restore(); globalThis.XMLHttpRequest = previous; }
});
test("cancel during PUT does not call confirm; type, size and configured storage errors remain actionable", async () => {
  const env = imageEnvironment(); const previous = globalThis.XMLHttpRequest; globalThis.XMLHttpRequest = FakeXhr; const calls = [];
  const helper = loadComponent('lib/store-media-upload.ts', { './api': { api: { request: async (path) => { calls.push(path); return { storageKey: 'store_logo/logo.webp', uploadUrl: 'https://objects.example.com/signed', requiredHeaders: {} }; } } } });
  try { const controller = new AbortController(); const task = helper.uploadStoreMedia(photo(), 'STORE_LOGO', { signal: controller.signal, onProgress() {} }); const rejection = assert.rejects(task, { name: 'AbortError' }); await flush(); controller.abort(); await rejection; assert.equal(calls.length, 1);
    assert.throws(() => media.validateStoreMedia({ type: 'image/svg+xml', size: 1 }, 'STORE_LOGO'), { code: 'type' }); assert.throws(() => media.validateStoreMedia({ type: 'image/png', size: 20*1024*1024+1 }, 'STORE_COVER'), { code: 'size' }); assert.equal(media.storeUploadErrorKey({ payload: { code: 'STOREFRONT_IMAGE_STORAGE_UNAVAILABLE' } }), 'configuration'); assert.equal(media.storeUploadErrorKey({ payload: { code: 'STOREFRONT_IMAGE_ORIGIN_REJECTED' } }), 'origin');
  } finally { env.restore(); globalThis.XMLHttpRequest = previous; }
});
