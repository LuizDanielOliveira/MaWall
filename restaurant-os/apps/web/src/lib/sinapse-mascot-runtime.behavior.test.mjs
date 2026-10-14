import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadComponent, waitFor } from './test-support/component-harness.mjs';

const approvedFile = readFileSync(new URL('../../public/assets/sinapse/sinapse-mascot.riv', import.meta.url));
const approvedSha = 'd5acf7a1700831fcc417681be09ba6c1dd14810422c5e2695d39e2f15c478260';
const asBuffer = (bytes) => Uint8Array.from(bytes).buffer;

function runtime({ autoLoad = true, approved = approvedSha, missingProperty = null } = {}) {
  const instances = [];
  class Rive {
    constructor(options) {
      this.options = options;
      this.cleanups = 0;
      this.plays = 0;
      this.pauses = 0;
      this.properties = new Map();
      this.contents = { artboards: [{ name: 'Mascot' }, { name: 'Watermark' }] };
      const property = (name) => {
        if (name === missingProperty) return null;
        if (!this.properties.has(name)) this.properties.set(name, { value: null });
        return this.properties.get(name);
      };
      this.viewModelInstance = { enum: property, number: property, boolean: property, trigger: () => ({ trigger() {} }) };
      instances.push(this);
      if (autoLoad) queueMicrotask(options.onLoad);
    }
    cleanup() { this.cleanups += 1; }
    resizeDrawingSurfaceToCanvas(dpr) { this.dpr = dpr; }
    play() { this.plays += 1; }
    pause() { this.pauses += 1; }
  }
  const { createSinapseMascot } = loadComponent('components/brain/sinapse-mascot-runtime.ts', {
    '@rive-app/canvas': {
      Alignment: { Center: 'center' }, Fit: { Contain: 'contain' }, Layout: class { constructor(value) { Object.assign(this, value); } },
      Rive, RuntimeLoader: { setWasmUrl() {}, setWasmFallbackUrl() {} },
    },
    '@rive-app/canvas/rive.wasm?url': { default: '/test.wasm', __esModule: true },
    '@rive-app/canvas/rive_fallback.wasm?url': { default: '/fallback.wasm', __esModule: true },
    './sinapse-mascot-asset-policy': { SINAPSE_MASCOT_APPROVED_SPLASH_SHA256: approved },
  });
  const create = (signal = new AbortController().signal) => createSinapseMascot({
    canvas: document.createElement('canvas'), variant: 'hero', status: 'idle', intensity: 1, devicePixelRatio: 1, signal,
  });
  return { instances, create };
}

test('only the approved bytes reach the normal high-level runtime, unchanged and contained', async () => {
  const originalFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => { fetches += 1; return { ok: true, arrayBuffer: async () => asBuffer(approvedFile) }; };
  const r = runtime();
  const controllers = [];
  try {
    controllers.push(...await Promise.all([r.create(), r.create()]));
    assert.equal(fetches, 1);
    assert.equal(r.instances.length, 2);
    for (const instance of r.instances) {
      assert.deepEqual(Buffer.from(instance.options.buffer), approvedFile);
      assert.equal(instance.options.artboard, 'Mascot');
      assert.equal(instance.options.stateMachine, 'Mascot');
      assert.equal(instance.options.layout.fit, 'contain');
      assert.equal(instance.options.enableRiveAssetCDN, false);
      assert.equal(instance.plays, 1);
    }
    controllers[0].setPaused(true);
    assert.equal(r.instances[0].pauses, 1);
    controllers[0].setPaused(false);
    assert.equal(r.instances[0].plays, 2);
    controllers[0].setStatus('searching');
    assert.equal(r.instances[0].properties.get('status').value, 'searching');
  } finally {
    for (const controller of controllers) controller.destroy();
    globalThis.fetch = originalFetch;
  }
});

test('changed or unapproved marked bytes are rejected before a Rive instance exists', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const [file, approval] of [[Buffer.concat([approvedFile, Buffer.from('changed')]), approvedSha], [approvedFile, null]]) {
      globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => asBuffer(file) });
      const r = runtime({ approved: approval });
      await assert.rejects(r.create(), /unapproved Rive splash/);
      assert.equal(r.instances.length, 0);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('aborting while the runtime loads cleans the pending instance without waiting for WASM', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => asBuffer(approvedFile) });
  try {
    const r = runtime({ autoLoad: false });
    const abort = new AbortController();
    const loading = r.create(abort.signal);
    await waitFor(() => r.instances.length === 1);
    abort.abort();
    await assert.rejects(loading, { name: 'AbortError' });
    assert.equal(r.instances[0].cleanups, 1);
    r.instances[0].options.onLoad();
    r.instances[0].options.onLoadError({ data: 'late error' });
    assert.equal(r.instances[0].cleanups, 1);
    assert.equal(r.instances[0].plays, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('invalid HTTP fallback is retryable and a missing view-model property cleans the instance', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => asBuffer(Buffer.from('<html>not a riv</html>')) });
    const r = runtime({ missingProperty: 'lookY' });
    await assert.rejects(r.create(), /not a Rive file/);
    assert.equal(r.instances.length, 0);
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => asBuffer(approvedFile) });
    await assert.rejects(r.create(), /contract mismatch \(lookY\)/);
    assert.equal(r.instances[0].cleanups, 1);
    assert.equal(r.instances[0].plays, 0);
  } finally { globalThis.fetch = originalFetch; }
});
