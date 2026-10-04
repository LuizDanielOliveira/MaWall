import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

// Exercise the production factory at its getContext boundary. A Node fixture
// verifies requested attributes; selecting the Radeon still needs a real Mac.
const renderer = await loadCompiledFixture(new URL('../components/floor-map/studio-webgl-renderer.ts', import.meta.url), {
  overrides: { three: { WebGLRenderer: class { constructor(parameters) { this.parameters = parameters; } } } },
});

function fixture(t, { platform = 'MacIntel', dpr = 2, lite = false, available = true } = {}) {
  const requests = [], context = {};
  class Canvas {
    dataset = {};
    getContext(name, attributes) { requests.push({ name, attributes }); return available ? context : null; }
  }
  for (const [name, value] of Object.entries({
    HTMLCanvasElement: Canvas, navigator: { platform }, window: { devicePixelRatio: dpr },
    document: { documentElement: { getAttribute: name => name === 'data-ros-power' && lite ? 'lite' : null } },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else delete globalThis[name]; });
  }
  return { canvas: new Canvas(), context, requests };
}

test('Mac Retina requests high-performance and no MSAA in the real context even with Fiber low-power defaults', t => {
  const f = fixture(t);
  const result = renderer.createStudioWebGLRenderer({ canvas: f.canvas, antialias: true, powerPreference: 'low-power' });
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].name, 'webgl2');
  const attributes = f.requests[0].attributes;
  assert.equal(attributes.powerPreference, 'high-performance'); assert.equal(attributes.antialias, false);
  assert.equal(attributes.preserveDrawingBuffer, false);
  assert.equal(result.parameters.context, f.context);
  assert.equal(result.parameters.powerPreference, attributes.powerPreference);
  assert.equal(result.parameters.antialias, attributes.antialias);
});

test('lite mode disables MSAA on a 1x Mac display and keeps an explicit thumbnail capture buffer', t => {
  const f = fixture(t, { dpr: 1, lite: true });
  const result = renderer.tryCreateStudioWebGLRenderer({ canvas: f.canvas, antialias: true }, true);
  assert.equal(f.requests[0].attributes.antialias, false);
  assert.equal(f.requests[0].attributes.powerPreference, 'high-performance');
  assert.equal(f.requests[0].attributes.preserveDrawingBuffer, true);
  assert.equal(result.parameters.preserveDrawingBuffer, true);
});

test('Windows 1x preserves requested smoothing and GPU preference', t => {
  const f = fixture(t, { platform: 'Win32', dpr: 1 });
  renderer.createStudioWebGLRenderer({ canvas: f.canvas, antialias: true, powerPreference: 'low-power' });
  assert.equal(f.requests[0].attributes.antialias, true);
  assert.equal(f.requests[0].attributes.powerPreference, 'low-power');
});

test('Retina disables MSAA on any platform while preserving its chosen GPU', t => {
  const f = fixture(t, { platform: 'Linux x86_64', dpr: 2 });
  renderer.createStudioWebGLRenderer({ canvas: f.canvas, antialias: true, powerPreference: 'default' });
  assert.equal(f.requests[0].attributes.antialias, false);
  assert.equal(f.requests[0].attributes.powerPreference, 'default');
});

test('GPU initialization failure stays recoverable and creates no renderer', t => {
  const f = fixture(t, { available: false });
  assert.equal(renderer.tryCreateStudioWebGLRenderer({ canvas: f.canvas }, false), null);
  assert.throws(() => renderer.createStudioWebGLRenderer({ canvas: f.canvas }), renderer.StudioWebGLUnavailableError);
  assert.equal(f.requests.length, 2);
});
