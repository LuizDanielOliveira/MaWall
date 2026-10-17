import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/StudioShadowCache.tsx', import.meta.url);
const require = createRequire(sourceUrl);
const ts = require('typescript'), React = require('react');
const { JSDOM } = require('jsdom');
const runtimeKey = '__mawallShadowCacheTestRuntime';
const compile = (source, replacements = {}) => {
  let javascript = ts.transpileModule(prepareStudioFixtureSource(source), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  for (const [name, url] of Object.entries({ react: import.meta.resolve('react'), ...replacements })) {
    javascript = javascript.replaceAll(`from '${name}'`, `from ${JSON.stringify(url)}`).replaceAll(`from "${name}"`, `from ${JSON.stringify(url)}`);
  }
  return 'data:text/javascript;base64,' + Buffer.from(javascript).toString('base64');
};
const bridgeUrl = compile(`
  export function useThree(selector) { return selector(globalThis.${runtimeKey}); }
  export function isStudioSVGRenderer(renderer) { return renderer?.isStudioSVGRenderer === true; }
`);
const { StudioShadowCache } = await import(compile(await readFile(sourceUrl, 'utf8'), {
  '@react-three/fiber': bridgeUrl, './studio-renderer-kind': bridgeUrl,
}));

function renderer(autoUpdate = true) {
  let dirty = false;
  const writes = [];
  return {
    writes,
    shadowMap: {
      autoUpdate,
      get needsUpdate() { return dirty; },
      set needsUpdate(value) { dirty = value; writes.push(value); },
    },
    // WebGL consumes the dirty flag once it has rendered the shadow texture.
    consume() { dirty = false; writes.length = 0; },
  };
}

/** Exercise actual React effects with a demand-renderer and controlled RAF. */
async function harness(t, { gl = renderer(), strict = false } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/' });
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame', runtimeKey];
  const originals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const frames = new Map(), cancelled = [];
  let frameId = 0, invalidations = 0, closed = false;
  const runtime = { gl, invalidate: () => { invalidations++; } };
  const values = {
    window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    [runtimeKey]: runtime,
    requestAnimationFrame: callback => { const id = ++frameId; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { cancelled.push(id); frames.delete(id); },
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = require('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  let props = { layout: { mapId: 'main' }, room: { id: 'main' }, occupancy: {}, trips: [], editing: false, assets: [] };
  const render = async next => {
    props = { ...props, ...next };
    const content = React.createElement(StudioShadowCache, props);
    await React.act(() => root.render(strict ? React.createElement(React.StrictMode, null, content) : content));
  };
  const flush = async () => {
    const pending = [...frames]; frames.clear();
    await React.act(() => { for (const [, callback] of pending) callback(100); });
  };
  const close = async () => {
    if (closed) return; closed = true;
    await React.act(() => root.unmount());
    assert.equal(frames.size, 0, 'unmount removes all deferred refresh work');
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  };
  t.after(close);
  await render();
  return { runtime, frames, cancelled, render, flush, close, props: () => props, invalidations: () => invalidations };
}

test('moving-character render invalidations keep the room shadow texture cached', async t => {
  const h = await harness(t), gl = h.runtime.gl;
  assert.equal(gl.shadowMap.autoUpdate, false);
  assert.equal(gl.shadowMap.needsUpdate, true);
  assert.equal(h.frames.size, 1);
  await h.flush();
  gl.consume();
  for (let frame = 0; frame < 120; frame++) h.runtime.invalidate();
  await h.render();
  assert.equal(gl.shadowMap.autoUpdate, false);
  assert.equal(gl.shadowMap.needsUpdate, false);
  assert.deepEqual(gl.writes, [], 'animation frames never request expensive shadow rendering');
  assert.equal(h.frames.size, 0, 'unchanged rerenders do not start a refresh loop');
});

test('layout, seated groups, trips, editing and assets each refresh once after the scene commit', async t => {
  const h = await harness(t), gl = h.runtime.gl;
  await h.flush();
  const changes = [
    { layout: { mapId: 'main', brightness: 1.8 } },
    { occupancy: { tables: { 'table-1': { guestIds: ['guest-1'] } } } },
    { trips: [{ id: 'arriving', guestIds: ['guest-1'] }] },
    { editing: true },
    { assets: [{ id: 'new-model' }] },
    { geometryKey: 'low:selected-table' },
  ];
  for (const change of changes) {
    gl.consume();
    const before = h.invalidations();
    await h.render(change);
    assert.equal(gl.shadowMap.needsUpdate, true, `${Object.keys(change)[0]} marks the scene dirty`);
    assert.equal(h.frames.size, 1);
    await h.flush();
    assert.equal(h.invalidations(), before + 1, 'one deferred demand-render request');
    assert.equal(h.frames.size, 0);
    gl.consume();
    await h.render();
    assert.equal(gl.shadowMap.needsUpdate, false);
    assert.equal(h.frames.size, 0);
  }
});

test('rapid scene changes replace outstanding refreshes instead of accumulating frame work', async t => {
  const h = await harness(t), firstFrame = [...h.frames.keys()][0];
  await h.render({ layout: { version: 2 } });
  assert.ok(h.cancelled.includes(firstFrame));
  const nextFrame = [...h.frames.keys()][0];
  await h.render({ layout: { version: 3 }, occupancy: { updated: true } });
  assert.ok(h.cancelled.includes(nextFrame));
  assert.equal(h.frames.size, 1);
  await h.flush();
  assert.equal(h.invalidations(), 1);
  assert.equal(h.frames.size, 0);
});

test('changing the active room refreshes shadows even when the document and occupancy stay the same', async t => {
  const h = await harness(t), gl = h.runtime.gl;
  await h.flush(); gl.consume();
  const before = h.props();
  await h.render({ room: { id: 'terrace' } });
  assert.equal(h.props().layout, before.layout);
  assert.equal(h.props().occupancy, before.occupancy);
  assert.equal(gl.shadowMap.needsUpdate, true);
  assert.equal(h.frames.size, 1);
  await h.flush();
  assert.equal(h.frames.size, 0);
});

test('SVG compatibility rendering never touches shadow properties or schedules frames', async t => {
  const gl = { isStudioSVGRenderer: true };
  Object.defineProperty(gl, 'shadowMap', { get() { throw new Error('SVG does not own WebGL shadow textures'); } });
  const h = await harness(t, { gl });
  await h.render({ layout: {}, room: { id: 'terrace' }, occupancy: {}, trips: [], editing: true, assets: [] });
  assert.equal(h.frames.size, 0);
  assert.equal(h.invalidations(), 0);
  await h.close();
});

for (const initialAutoUpdate of [true, false]) {
  test(`cleanup restores the renderer's original autoUpdate=${initialAutoUpdate}`, async t => {
    const gl = renderer(initialAutoUpdate), h = await harness(t, { gl });
    assert.equal(gl.shadowMap.autoUpdate, false);
    gl.consume();
    await h.close();
    assert.equal(gl.shadowMap.autoUpdate, initialAutoUpdate);
    assert.equal(gl.shadowMap.needsUpdate, true, 'next owner can rebuild current shadows');
    assert.equal(h.invalidations(), 0, 'unmount cannot leave a render request behind');
  });
}

test('renderer replacement releases the old renderer and cancels its deferred callback', async t => {
  const old = renderer(), h = await harness(t, { gl: old }), replacement = renderer(false);
  const previousFrame = [...h.frames.keys()][0];
  h.runtime.gl = replacement;
  await h.render();
  assert.equal(old.shadowMap.autoUpdate, true);
  assert.equal(replacement.shadowMap.autoUpdate, false);
  assert.ok(h.cancelled.includes(previousFrame));
  assert.equal(h.frames.size, 1);
  await h.flush();
  assert.equal(h.invalidations(), 1);
  await h.close();
  assert.equal(replacement.shadowMap.autoUpdate, false);
});

test('StrictMode rehearsal leaves one live refresh and still restores renderer ownership', async t => {
  const gl = renderer(), h = await harness(t, { gl, strict: true });
  assert.equal(gl.shadowMap.autoUpdate, false);
  assert.equal(h.frames.size, 1);
  assert.ok(h.cancelled.length >= 1);
  await h.flush();
  assert.equal(h.invalidations(), 1);
  await h.close();
  assert.equal(gl.shadowMap.autoUpdate, true);
});
