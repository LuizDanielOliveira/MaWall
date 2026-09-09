import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/SalonStudio.tsx', import.meta.url);
const require = createRequire(sourceUrl), ts = require('typescript'), React = require('react');
const { JSDOM } = require('jsdom');
const { Raycaster, Vector3 } = require('three');
const runtimeKey = '__mawallStaffEditorTestRuntime';
const compile = (source, replacements = {}) => {
  let javascript = ts.transpileModule(prepareStudioFixtureSource(source.replace(/^import ['"][^'"]+\.css['"];?$/gm, '')), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  for (const [name, url] of Object.entries({ react: import.meta.resolve('react'), 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), three: import.meta.resolve('three'), 'lucide-react': import.meta.resolve('lucide-react'), ...replacements })) {
    javascript = javascript.replaceAll(`from '${name}'`, `from ${JSON.stringify(url)}`).replaceAll(`from "${name}"`, `from ${JSON.stringify(url)}`);
  }
  return 'data:text/javascript;base64,' + Buffer.from(javascript).toString('base64');
};
const read = name => readFile(new URL(name, sourceUrl), 'utf8');
const httpContractUrl = compile(await read('../../lib/http-contract.ts'));
const apiErrorUrl = compile(await read('../../lib/api-error.ts'), { './http-contract.ts': httpContractUrl });
const operatorErrorUrl = compile(await read('../../lib/operator-error.ts'), { './api-error.ts': apiErrorUrl });
const formattingUrl = compile(await read('../../ui/formatters.ts'), {
  '../i18n': compile('export default { t: key => key };'),
  '@restaurant-os/money-core': import.meta.resolve('@restaurant-os/money-core'),
});
const { configureFormatting } = await import(formattingUrl);
configureFormatting({ locale: 'en-US', currency: 'USD', timeZone: 'UTC' });
const typesUrl = compile(await read('./floor-object-types.ts'));
const modelUrl = compile(await read('./salon-studio-model.ts'), { './floor-object-types': typesUrl });
const staffUrl = compile(await read('./salon-staff-model.ts'), { './salon-studio-model': modelUrl });
const draftsUrl = compile(await read('./salon-studio-drafts.ts'), { './salon-studio-model': modelUrl });
const statusUrl = compile(await read('./studio-status.ts'));
const controlsUrl = compile(await read('./StudioStaffControls.tsx'), { './salon-staff-model': staffUrl });
const editingUrl = compile(await read('./salon-studio-editing.ts'), { './salon-studio-model': modelUrl });

// Keep real React component effects and event handlers. Only Three's render
// primitives become DOM elements: geometry, transforms and picking still use
// the actual staff helpers and a real Three raycaster below.
const rendererBridge = compile(`
  import { Fragment } from 'react';
  import { jsx as originalJsx, jsxs as originalJsxs } from 'react/jsx-runtime';
  export { Fragment };
  export function useThree() { return globalThis.${runtimeKey}; }
  function render(type, props, key, original) {
    if (typeof type === 'string' && (type === 'group' || type === 'mesh' || /Geometry$|Material$/.test(type))) {
      const events = Object.fromEntries(Object.entries(props ?? {}).filter(([key]) => key.startsWith('onPointer')));
      return original('div', { ...events, 'data-three': type,
        ...(props?.onPointerDown ? { 'data-staff-target': true } : {}), children: props?.children }, key);
    }
    return original(type, props, key);
  }
  export const jsx = (type, props, key) => render(type, props, key, originalJsx);
  export const jsxs = (type, props, key) => render(type, props, key, originalJsxs);
`);
const placementUrl = compile(await read('./StudioStaffPlacement.tsx'), {
  './salon-staff-model': staffUrl, '@react-three/fiber': rendererBridge, 'react/jsx-runtime': rendererBridge,
});
const sceneBridge = compile(`
  import { createElement, useCallback } from 'react';
  import { StudioStaffPlacement } from 'placement';
  export const STUDIO_STATUS = new Proxy({}, { get: (_, name) => ({ name, color: '#567867' }) });
  export function SalonStudioScene(props) {
    const runtime = globalThis.${runtimeKey}; runtime.scene = props;
    const start = useCallback(() => { runtime.starts++; props.onDragStart(); }, [props.onDragStart, runtime]);
    const end = useCallback(() => { runtime.ends++; props.onDragEnd(); }, [props.onDragEnd, runtime]);
    const object = props.document.objects[0];
    return createElement('div', { 'data-parent': true, onPointerDown: () => { runtime.parentDown++; } },
      createElement(StudioStaffPlacement, { object, editing: props.editing, selected: props.staffSelectedId === object.id,
        onSelect: props.onSelectStaff, onMove: props.onMoveStaff, onDragStart: start, onDragEnd: end,
        setDragging: runtime.setDragging }, createElement('span', null, 'Funcionário')));
  }
`, { placement: placementUrl });
const servicesBridge = compile(`
  const t = key => key;
  export function useTranslation() { return { t }; }
  export function FloorModal() { return null; }
  export function StudioCatalogThumbnails() { return null; }
  export function useSalonArcade() { return { guests: { tables: {} }, trips: [] }; }
  export const arcadeAnimationsEnabled = () => true;
  export const arcadeRoomEntrance = () => 'front';
  export const readStudioAssets = async () => [];
  export const saveStudioAsset = async () => {};
  export const validateStudioGlb = value => value;
  export const base64ToBytes = value => value;
  export const bytesToBase64 = value => value;
  export const MAX_STUDIO_ASSET_BYTES = 4e6;
`);
const { SalonStudio } = await import(compile(await readFile(sourceUrl, 'utf8'), {
  '../../lib/operator-error': operatorErrorUrl, '../../ui/formatters': formattingUrl, 'react-i18next': import.meta.resolve('react-i18next'),
  './studio-status': statusUrl, './salon-studio-drafts': draftsUrl, './salon-studio-model': modelUrl, './salon-staff-model': staffUrl, './StudioStaffControls': controlsUrl,
  './salon-studio-editing': editingUrl, './SalonStudioScene': sceneBridge, './studio-status': sceneBridge,
  './FloorModal': servicesBridge, './StudioCatalogThumbnails': servicesBridge, './useSalonArcade': servicesBridge,
  './salon-studio-assets': servicesBridge,
}));
const { CATALOG, createCatalogObject } = await import(modelUrl);
const { studioStaffAnchor, studioStaffLocalToWorld } = await import(staffUrl);

async function harness(t, { locked = false, canEdit = true, rotation = 0 } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div><canvas></canvas>', { url: 'https://mawall.test/' });
  const originals = new Map(['window', 'document', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT', runtimeKey]
    .map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const raycaster = new Raycaster(new Vector3(0, 20, 0), new Vector3(0, -1, 0));
  const runtime = { raycaster, gl: { domElement: dom.window.document.querySelector('canvas') },
    starts: 0, ends: 0, parentDown: 0, invalidations: 0, dragging: [], captures: [], releases: [],
    invalidate() { runtime.invalidations++; }, setDragging(value) { runtime.dragging.push(value); } };
  const nativeListeners = new Set();
  for (const target of [runtime.gl.domElement, dom.window]) {
    const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
    target.addEventListener = (name, callback, options) => {
      if (['pointercancel', 'lostpointercapture', 'blur'].includes(name)) nativeListeners.add(`${name}:${String(callback)}`);
      add(name, callback, options);
    };
    target.removeEventListener = (name, callback, options) => {
      if (['pointercancel', 'lostpointercapture', 'blur'].includes(name)) nativeListeners.delete(`${name}:${String(callback)}`);
      remove(name, callback, options);
    };
  }
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    sessionStorage: dom.window.sessionStorage, IS_REACT_ACT_ENVIRONMENT: true, [runtimeKey]: runtime })) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  dom.window.HTMLElement.prototype.setPointerCapture = function(id) { runtime.captures.push(id); };
  dom.window.HTMLElement.prototype.releasePointerCapture = function(id) { runtime.releases.push(id); };
  const object = createCatalogObject(CATALOG.find(item => item.id === 'kitchen-bistro'), 'main', 450, 300);
  Object.assign(object, { locked, rotation });
  object.appearance.staff = { uniform: '#123abc', animated: true };
  const document = { schema: 1, baseVersion: 1, mapId: 'staff-editor', objects: [object],
    rooms: [{ id: 'main', name: 'Salão', width: 1200, depth: 900, floor: 'walnut', wallColor: '#343531', boundary: true }],
    brightness: 1.2, brand: 'MAWALL', data: {} };
  const root = require('react-dom/client').createRoot(dom.window.document.getElementById('root'));
  let props = { initialDocument: document, tables: [], canEdit, writable: true, onSave: async () => {} }, closed = false;
  const render = async patch => { props = { ...props, ...patch }; await React.act(async () => root.render(React.createElement(SalonStudio, props))); };
  const close = async () => {
    if (closed) return; closed = true;
    await React.act(() => root.unmount()); dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  };
  t.after(close);
  await render();
  const query = selector => dom.window.document.querySelector(selector);
  const button = label => [...dom.window.document.querySelectorAll('button')].find(element => element.getAttribute('aria-label') === label || element.textContent.trim() === label);
  const click = async label => { const element = button(label); assert.ok(element, `button ${label}`); await React.act(() => element.click()); };
  const staff = () => runtime.scene.document.objects[0].appearance.staff;
  const select = async () => { await React.act(() => runtime.scene.onSelectStaff(object.id)); };
  const point = (x, z) => raycaster.ray.origin.set(x, 20, z);
  const pointer = async (type, { id = 1, button = 0, x, z, native = false } = {}) => {
    if (x !== undefined && z !== undefined) point(x, z);
    const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, button });
    Object.defineProperty(event, 'pointerId', { value: id });
    await React.act(() => (native ? runtime.gl.domElement : query('[data-staff-target]')).dispatchEvent(event));
  };
  const input = async (selector, value) => {
    const element = query(selector); assert.ok(element, selector);
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    await React.act(() => { setter.call(element, value); element.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
  };
  return { dom, runtime, object, document, nativeListeners, render, close, query, button, click, select, staff, pointer, input,
    enter: async () => { await click('Personalizar'); await select(); } };
}

test('the actual editor offers four placement sides, 5cm nudges, clockwise turns and reset with one-step undo', async t => {
  const h = await harness(t); await h.enter();
  for (const [label, expected] of [['Frente', { x: -.54, z: .825, rotation: 180 }], ['Atrás', { x: -.54, z: -.825, rotation: 0 }], ['Esquerda', { x: -2.1, z: 0, rotation: 270 }], ['Direita', { x: 2.1, z: 0, rotation: 90 }]]) {
    await h.click(label);
    assert.equal(h.staff().placement, 'custom');
    for (const [key, value] of Object.entries(expected)) assert.ok(Math.abs(h.staff()[key] - value) < 1e-8, `${label} ${key}`);
    assert.equal(h.staff().uniform, '#123abc');
  }
  await h.click('Mover funcionário 5 centímetros para direita');
  assert.ok(Math.abs(h.staff().x - 2.15) < 1e-8);
  await h.click('Girar funcionário para direita'); assert.equal(h.staff().rotation, 135);
  await h.click('Girar funcionário para esquerda'); assert.equal(h.staff().rotation, 90);
  const before = structuredClone(h.staff());
  await h.click('Voltar à posição automática');
  assert.equal(h.staff().placement, 'auto'); assert.equal(h.staff().x, undefined); assert.equal(h.staff().offset, undefined);
  assert.equal(h.staff().uniform, '#123abc');
  await h.click('Desfazer'); assert.deepEqual(h.staff(), before);
  await h.click('Refazer'); assert.equal(h.staff().placement, 'auto');
});

test('numeric placement inputs persist bounded meters and facing without moving or resizing their station', async t => {
  const h = await harness(t); await h.enter();
  const inputs = '.studio-staff-properties input[type="number"]';
  await h.input(`${inputs}:first-of-type`, '-1.3');
  assert.equal(h.staff().x, -1.3);
  const depth = h.query('.studio-staff-properties .studio-field-pair label:last-child input');
  depth.setAttribute('data-depth', 'true');
  await h.input('[data-depth]', '88'); assert.equal(h.staff().z, 50);
  await h.input('[aria-label="Direção do funcionário em graus"]', '360'); assert.equal(h.staff().rotation, 0);
  await h.input('[aria-label="Direção do funcionário em graus"]', '75'); assert.equal(h.staff().rotation, 75);
  const current = h.runtime.scene.document.objects[0];
  for (const key of ['x', 'y', 'width', 'height', 'rotation']) assert.equal(current[key], h.object[key]);
});

test('visibility, animation and uniform controls remain independent and undoable', async t => {
  const h = await harness(t); await h.enter();
  const check = text => [...h.dom.window.document.querySelectorAll('.studio-staff-properties label')].find(label => label.textContent.trim() === text).querySelector('input');
  await React.act(() => check('Mostrar funcionário').click());
  assert.equal(h.staff().visible, false); assert.equal(h.staff().animated, true);
  assert.equal(h.button('Frente'), undefined);
  await React.act(() => check('Animar no modo Operação').click());
  assert.equal(h.staff().animated, false); assert.equal(h.staff().visible, false);
  await React.act(() => check('Mostrar funcionário').click());
  await h.input('.studio-staff-properties input[type="color"]', '#8a234b');
  assert.equal(h.staff().uniform, '#8a234b'); assert.equal(h.staff().animated, false);
  await h.click('Desfazer'); assert.equal(h.staff().uniform, '#123abc');
});

test('dragging the employee uses the rotated station transform, never moves its parent, and creates exactly one undo step', async t => {
  const h = await harness(t, { rotation: 90 }); await h.enter();
  const anchor = studioStaffAnchor(h.object.appearance, h.object.width / 100, h.object.height / 100);
  const world = studioStaffLocalToWorld(h.object, { x: anchor.position[0], z: anchor.position[2] });
  await h.pointer('pointerdown', { x: world.x, z: world.z });
  assert.equal(h.runtime.starts, 1); assert.deepEqual(h.runtime.captures, [1]);
  for (let i = 1; i <= 15; i++) await h.pointer('pointermove', { x: world.x + i * .02, z: world.z + i * .01 });
  const moved = structuredClone(h.staff());
  assert.equal(moved.placement, 'custom'); assert.equal(moved.x, -.4); assert.equal(moved.z, .55);
  assert.equal(h.runtime.parentDown, 0); assert.equal(h.runtime.ends, 0);
  for (const key of ['x', 'y', 'width', 'height', 'rotation']) assert.equal(h.runtime.scene.document.objects[0][key], h.object[key]);
  await h.pointer('pointerup'); assert.equal(h.runtime.ends, 1); assert.deepEqual(h.runtime.releases, [1]);
  await h.click('Desfazer'); assert.deepEqual(h.staff(), h.object.appearance.staff);
  assert.equal(h.button('Desfazer').disabled, true, '15 pointer moves produce only one history checkpoint');
  await h.click('Refazer'); assert.deepEqual(h.staff(), moved);
});

test('click jitter and wrong mouse buttons cannot change a pose or create an undo checkpoint', async t => {
  const h = await harness(t); await h.enter();
  await h.pointer('pointerdown', { button: 2, x: 1, z: 1 });
  assert.equal(h.runtime.starts, 0);
  await h.pointer('pointerdown', { x: 1, z: 1 });
  await h.pointer('pointermove', { x: 1.003, z: 1.004 });
  await h.pointer('pointerup');
  assert.deepEqual(h.staff(), h.object.appearance.staff);
  assert.equal(h.button('Desfazer').disabled, true);
  assert.equal(h.runtime.invalidations, 0);
});

for (const cancel of ['pointercancel', 'lostpointercapture', 'blur']) {
  test(`${cancel} ends a staff drag once, releases capture and preserves a single undo checkpoint`, async t => {
    const h = await harness(t); await h.enter();
    await h.pointer('pointerdown', { x: 2, z: 2 });
    await h.pointer('pointermove', { x: 2.2, z: 2.2 });
    if (cancel === 'blur') await React.act(() => h.dom.window.dispatchEvent(new h.dom.window.Event('blur')));
    else await h.pointer(cancel, { native: true });
    await h.pointer('pointerup');
    assert.equal(h.runtime.ends, 1); assert.deepEqual(h.runtime.dragging, [true, false]);
    assert.deepEqual(h.runtime.releases, [1]);
    await h.click('Desfazer'); assert.deepEqual(h.staff(), h.object.appearance.staff);
    assert.equal(h.button('Desfazer').disabled, true);
    await h.close(); assert.equal(h.runtime.ends, 1, 'unmount must not finish the same gesture again');
  });
}

test('secondary pointers cannot replace or terminate an employee drag', async t => {
  const h = await harness(t); await h.enter();
  await h.pointer('pointerdown', { id: 3, x: 2, z: 2 });
  await h.pointer('pointerdown', { id: 8, x: 2.1, z: 2.1 });
  await h.pointer('pointermove', { id: 8, x: 3, z: 3 });
  await h.pointer('pointerup', { id: 8 });
  await h.pointer('pointercancel', { id: 8, native: true });
  await h.pointer('lostpointercapture', { id: 8, native: true });
  assert.equal(h.runtime.starts, 1); assert.equal(h.runtime.ends, 0);
  assert.deepEqual(h.staff(), h.object.appearance.staff);
  await h.pointer('pointermove', { id: 3, x: 2.3, z: 2.3 });
  await h.pointer('pointerup', { id: 3 });
  assert.equal(h.runtime.ends, 1); assert.deepEqual(h.runtime.captures, [3]);
});

test('locked or read-only stations reject employee mutations in both controls and scene callbacks', async t => {
  const h = await harness(t, { locked: true }); await h.enter();
  assert.equal(h.query('.studio-staff-properties').disabled, true);
  await h.click('Frente');
  await h.pointer('pointerdown', { x: 1, z: 1 });
  await h.pointer('pointermove', { x: 2, z: 2 });
  await React.act(() => h.runtime.scene.onMoveStaff(h.object.id, 12, 12));
  assert.equal(h.runtime.starts, 0); assert.deepEqual(h.staff(), h.object.appearance.staff);
  await h.render({ canEdit: false });
  await React.act(() => h.runtime.scene.onMoveStaff(h.object.id, 3, 3));
  assert.equal(h.query('.studio-staff-properties').disabled, true);
  assert.deepEqual(h.staff(), h.object.appearance.staff);
});

test('losing edit access during a drag releases capture and blocks subsequent position updates', async t => {
  const h = await harness(t); await h.enter();
  await h.pointer('pointerdown', { x: 1, z: 1 });
  await h.pointer('pointermove', { x: 1.2, z: 1.2 });
  const stopped = structuredClone(h.staff());
  await h.render({ canEdit: false });
  assert.equal(h.runtime.ends, 1); assert.deepEqual(h.runtime.releases, [1]);
  await h.pointer('pointermove', { x: 3, z: 3 });
  await React.act(() => h.runtime.scene.onMoveStaff(h.object.id, 20, 20));
  assert.notDeepEqual(stopped, h.object.appearance.staff, 'drag produced an unsaved pose before permission loss');
  assert.deepEqual(h.staff(), h.object.appearance.staff, 'read-only access restores the canonical pose and hides the draft');
  assert.equal(h.query('.studio-staff-properties').disabled, true);
});

test('employee keyboard shortcuts and floating tools cannot rotate, remove or duplicate their station', async t => {
  const h = await harness(t); await h.enter();
  const key = async (key, options = {}, target = h.query('.mawall-studio')) => {
    await React.act(() => target.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key, ...options, bubbles: true, cancelable: true })));
  };
  await key('ArrowRight'); assert.ok(Math.abs(h.staff().x + .49) < 1e-8);
  await key('ArrowDown', { shiftKey: true }); assert.ok(Math.abs(h.staff().z - 1.075) < 1e-8);
  await key('r'); assert.equal(h.staff().rotation, 225);
  await h.click('Girar funcionário'); assert.equal(h.staff().rotation, 270);
  await key('d', { ctrlKey: true }); assert.equal(h.runtime.scene.document.objects.length, 1);
  const beforeInput = structuredClone(h.staff());
  await key('ArrowRight', {}, h.query('.studio-staff-properties input[type="number"]'));
  assert.deepEqual(h.staff(), beforeInput, 'typing inside a numeric field cannot trigger scene shortcuts');
  await key('Delete'); assert.equal(h.staff().visible, false); assert.equal(h.runtime.scene.document.objects.length, 1);
  await key('z', { ctrlKey: true }); assert.deepEqual(h.staff(), beforeInput);
  for (const property of ['x', 'y', 'rotation', 'width', 'height']) assert.equal(h.runtime.scene.document.objects[0][property], h.object[property]);
  await h.click('Concluir posição do funcionário');
  assert.equal(h.runtime.scene.staffSelectedId, null);
});

test('unmounting during a drag releases pointer capture and removes every native cancellation listener', async t => {
  const h = await harness(t); await h.enter();
  await h.pointer('pointerdown', { id: 2, x: 1, z: 1 });
  await h.pointer('pointermove', { id: 2, x: 1.2, z: 1.2 });
  assert.equal(h.nativeListeners.size, 3);
  await h.close();
  assert.equal(h.nativeListeners.size, 0);
  assert.equal(h.runtime.ends, 1); assert.deepEqual(h.runtime.releases, [2]);
  h.runtime.gl.domElement.dispatchEvent(new h.dom.window.Event('pointercancel'));
  h.runtime.gl.domElement.dispatchEvent(new h.dom.window.Event('lostpointercapture'));
  h.dom.window.dispatchEvent(new h.dom.window.Event('blur'));
  assert.equal(h.runtime.ends, 1, 'detached canvas cannot call into an unmounted editor');
});
