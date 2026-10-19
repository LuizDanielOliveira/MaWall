import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks({ stubs: {
  "/auth/permissions.ts": `export function usePermissions() { return { can: permission => !['report.view', 'reservation.manage', 'waitlist.manage'].includes(permission) }; }`,
  "/app/use-branch-settings-context.ts": `export function useBranchSettingsContext() { return { regionalization: { locale: 'pt-BR', currency: 'BRL', timeZone: 'America/Sao_Paulo' }, settings: null }; }`,
  "/app/use-effective-feature-flags.ts": `export function useEffectiveFeatureFlags() { return { status: 'ready', releaseCapabilitiesKnown: true, releaseCapabilities: { AI_MODE: 'off' } }; }`,
  "/realtime/use-realtime.ts": `export function useRealtimeConnection() { return { connected: true }; }`,
  "/lib/api.ts": `export { ApiError } from './api-error.ts'; export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__salonOperationRequests(method, args) });`,
  "/components/floor-map/SalonLiveScene.tsx": `import { createElement } from 'react'; export function SalonLiveScene(props) { globalThis.__salonClassicObjectSignals = props.objectSignals; return createElement('div', { 'data-classic-scene': true }, props.geometry.tables.map(table => createElement('button', { key: table.id, onClick: () => props.onSelectTable(table.id) }, 'Classic ' + table.id))); }`,
} });
// The mounted operational component sees the production branch of Vite's flag.
registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); }
  catch (error) {
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      try { return nextResolve(`${specifier}.js`, context); } catch { /* Keep the original resolution error. */ }
    }
    throw error;
  }
}, load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  return url.endsWith('/SalonView.tsx') ? { ...result, source: String(result.source).replaceAll('import.meta.env.DEV', 'false') } : result;
} });

const React = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { SalonRendererSwitch } = await import("../components/floor-map/SalonRendererSwitch.tsx");
const { SalonView } = await import("../components/floor-map/SalonView.tsx");
const { buildSalonDemoTables } = await import("../components/floor-map/salon-demo.ts");
const { buildFloorCockpit } = await import("./floor-intel.ts");
const { configureFormatting } = await import("../ui/formatters.ts");
await initPtBrI18n();
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

async function domHarness(t) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/dashboard/floor', pretendToBeVisual: true });
  const intervals = new Map();
  let intervalId = 0;
  dom.window.setInterval = (callback, delay) => { const id = ++intervalId; intervals.set(id, { callback, delay }); return id; };
  dom.window.clearInterval = id => intervals.delete(id);
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement, Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: element => new Proxy(dom.window.getComputedStyle(element), {
      get: (target, key) => key === 'scrollbarGutter' ? 'stable' : Reflect.get(target, key),
    }),
    localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
    __salonOperationRequests: async () => { throw new Error('unexpected request'); },
    __salonClassicObjectSignals: null,
  };
  const originals = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById('root'));
  const render = content => React.act(() => root.render(content));
  const click = element => { assert.ok(element, 'the requested control exists'); return React.act(() => element.click()); };
  t.after(async () => {
    await React.act(() => root.unmount());
    dom.window.close();
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key];
    }
  });
  const tickInterval = delay => React.act(() => {
    for (const timer of [...intervals.values()]) if (timer.delay === delay) timer.callback();
  });
  return { dom, render, click, tickInterval, document: dom.window.document };
}

test('renderer switch has one tab stop and arrows wrap selection while moving keyboard focus', async t => {
  const h = await domHarness(t), changes = [];
  function Harness() {
    const [value, setValue] = React.useState('classic');
    return React.createElement(SalonRendererSwitch, { value, onChange: next => { changes.push(next); setValue(next); } });
  }
  await h.render(React.createElement(Harness));
  const radios = [...h.document.querySelectorAll('[role="radio"]')];
  assert.deepEqual(radios.map(node => node.tabIndex), [0, -1]);
  radios[0].focus();
  await React.act(() => radios[0].dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })));
  assert.equal(h.document.activeElement, radios[1]);
  assert.equal(radios[1].getAttribute('aria-checked'), 'true');
  await React.act(() => radios[1].dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })));
  assert.equal(h.document.activeElement, radios[0]);
  assert.deepEqual(radios.map(node => node.tabIndex), [0, -1]);
  assert.deepEqual(changes, ['studio', 'classic']);
});

test('renderer switch announces intent for the closed view only, before any click', async t => {
  const h = await domHarness(t), intents = [], changes = [];
  function Harness() {
    const [value, setValue] = React.useState('classic');
    return React.createElement(SalonRendererSwitch, { value, onIntent: next => intents.push(next), onChange: next => { changes.push(next); setValue(next); } });
  }
  await h.render(React.createElement(Harness));
  const [classic, studio] = h.document.querySelectorAll('[role="radio"]');
  // React listens to pointerover/out to synthesize pointerenter.
  const hover = node => React.act(() => node.dispatchEvent(new h.dom.window.MouseEvent('pointerover', { bubbles: true })));
  await hover(classic);
  assert.deepEqual(intents, [], 'the open view has nothing to preload');
  await hover(studio);
  assert.deepEqual(intents, ['studio']);
  assert.deepEqual(changes, [], 'intent never switches the view');
  await React.act(() => studio.click());
  await hover(classic);
  await React.act(() => studio.focus());
  assert.deepEqual(intents, ['studio', 'classic'], 'after the switch only the other view is preloaded');
});

async function operationHarness(t, overrides = {}) {
  const h = await domHarness(t);
  const tables = buildSalonDemoTables(0);
  const now = new Date().toISOString();
  const map = { id: 'map-1', tenantId: 'tenant-1', branchId: 'branch-1', version: 2,
    name: 'Salão principal', isActive: true, createdAt: now, updatedAt: now, data: { width: 1400, height: 900 }, objects: [] };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  t.after(() => queryClient.clear());
  const calls = { open: [], status: [], customize: 0, classicEdit: 0, selected: [] };
  let context = null;
  let current = { renderer: 'classic', selected: null, ...overrides };
  const props = { token: null, tables, canEdit: true,
    activeMap: map, activeMapAuthority: 'ready', activeMapUpdatedAt: Date.now(),
    onRetryActiveMap: () => undefined,
    onOpenTable: id => calls.open.push(id),
    onChangeStatus: async (table, status) => calls.status.push([table.id, status]),
    onEditMap: () => calls.classicEdit++, onCustomizeStudio: () => calls.customize++,
  };
  function Harness() {
    const [renderer, setRenderer] = React.useState(current.renderer);
    const [selected, setSelected] = React.useState(current.selected);
    return React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(SalonView, {
      ...props, spatialRenderer: renderer, onSpatialRendererChange: setRenderer,
      externalSelectedTableId: selected, onSelectedTableChange: id => { calls.selected.push(id); setSelected(id); },
      renderStudioScene: next => {
        context = next;
        return React.createElement('div', { 'data-studio-scene': next.fullscreen ? 'fullscreen' : 'operation' },
          next.tables.map(table => React.createElement('button', { key: table.id, onClick: () => next.onSelectTable(table.id) }, 'Studio ' + table.id)));
      },
    }));
  }
  await h.render(React.createElement(Harness));
  const button = text => [...h.document.querySelectorAll('button')].find(node => node.textContent.trim() === text);
  return { ...h, tables, calls, button, context: () => context };
}

test('changing renderer preserves the operational inspector and uses its real status callback', async t => {
  const h = await operationHarness(t), dirty = h.tables.find(table => table.status === 'DIRTY');
  assert.equal(h.document.querySelectorAll('[data-classic-scene]').length, 1);
  assert.equal(h.document.querySelectorAll('[data-studio-scene]').length, 0);
  await h.click(h.button('Classic ' + dirty.id));
  const inspector = h.document.querySelector('[data-floor-inspector]');
  assert.equal(inspector?.getAttribute('data-floor-inspector'), dirty.id);
  await h.click(h.button('Salão 3D'));
  assert.equal(h.document.querySelectorAll('[data-classic-scene]').length, 0);
  assert.equal(h.document.querySelector('[data-floor-inspector]'), inspector, 'switching presentation keeps the existing inspector mounted');
  assert.equal(h.context().selectedTableId, dirty.id);
  await h.click(h.document.querySelector('.salon-inspector-primary'));
  assert.deepEqual(h.calls.status, [[dirty.id, 'AVAILABLE']]);
  assert.deepEqual(h.calls.selected, [dirty.id], 'no selection notification loop on renderer changes');
});

test('3D table selection uses the existing command path and retains both editors', async t => {
  const h = await operationHarness(t, { renderer: 'studio' }), occupied = h.tables.find(table => table.status === 'OCCUPIED');
  await h.click(h.button('Studio ' + occupied.id));
  assert.equal(h.document.querySelector('[data-floor-inspector]')?.getAttribute('data-floor-inspector'), occupied.id);
  await h.click(h.document.querySelector('.salon-inspector-primary'));
  assert.deepEqual(h.calls.open, [occupied.id]);
  await h.click(h.button('Personalizar'));
  assert.equal(h.calls.customize, 1);
  await h.click(h.document.querySelector('.salon-more-anchor > button'));
  await h.click(h.button('Editar mapa atual'));
  assert.equal(h.calls.classicEdit, 1);
});

test('fullscreen owns the only scene and returns to the same renderer', async t => {
  const h = await operationHarness(t, { renderer: 'studio' });
  await h.click(h.document.querySelector('.salon-more-anchor > button'));
  await h.click([...h.document.querySelectorAll('.salon-more-menu button')].find(node => node.textContent.includes('Tela cheia')));
  assert.equal(h.document.querySelectorAll('[data-studio-scene]').length, 1);
  assert.equal(h.context().fullscreen, true);
  await h.click(h.document.querySelector('.salon-fs-exit'));
  assert.equal(h.document.querySelectorAll('[data-studio-scene]').length, 1);
  assert.equal(h.document.querySelector('.salon-fs-overlay').hasAttribute('inert'), true);
  assert.equal(h.document.body.style.overflow, '', 'logical close releases the scroll lock');
  await React.act(() => new Promise(resolve => setTimeout(resolve, 175)));
  assert.equal(h.document.querySelector('.salon-fs-overlay') == null, true);
  assert.equal(h.document.querySelectorAll('[data-studio-scene]').length, 1);
  assert.equal(h.context().fullscreen, false);
});

test('recommendation rotation keeps both 3D surface contexts stable without losing selection', async t => {
  const h = await operationHarness(t, { renderer: 'studio' });
  const initial = h.context();
  await h.tickInterval(4800);
  assert.equal(h.context(), initial, 'cosmetic hero rotation does not reconfigure the canvas');
  const occupied = h.tables.find(table => table.status === 'OCCUPIED');
  await h.click(h.button('Studio ' + occupied.id));
  const selected = h.context();
  assert.notEqual(selected, initial);
  assert.equal(selected.selectedTableId, occupied.id);
  await h.tickInterval(4800);
  assert.equal(h.context(), selected);
  await h.click(h.document.querySelector('.salon-more-anchor > button'));
  await h.click([...h.document.querySelectorAll('.salon-more-menu button')].find(node => node.textContent.includes('Tela cheia')));
  const fullscreen = h.context();
  assert.equal(fullscreen.fullscreen, true);
  assert.equal(fullscreen.selectedTableId, occupied.id);
  await h.tickInterval(4800);
  assert.equal(h.context(), fullscreen);
});

test('elapsed table time advances on the clock even when the API snapshot retains its identity', async t => {
  const now = Date.now;
  let clock = now();
  Date.now = () => clock;
  t.after(() => { Date.now = now; });
  const h = await operationHarness(t, { renderer: 'studio' });
  const occupied = h.tables.find(table => table.status === 'OCCUPIED');
  const before = h.context().telemetry.get(occupied.id);
  const tables = h.context().tables;
  clock += 60_000;
  await h.tickInterval(30_000);
  const after = h.context().telemetry.get(occupied.id);
  assert.equal(h.context().tables, tables);
  assert.notEqual(after.elapsedLabel, before.elapsedLabel);
  assert.equal(after.stateKey, before.stateKey);
  assert.equal(after.billLabel, before.billLabel);
});

test('external selection survives mount without feedback loops and scene context carries operational filters', async t => {
  const tables = buildSalonDemoTables(0), selected = tables.find(table => table.status === 'WAITING_SERVICE').id;
  const h = await operationHarness(t, { renderer: 'studio', selected });
  assert.equal(h.context().selectedTableId, selected);
  assert.equal(h.document.querySelector('[data-floor-inspector]')?.getAttribute('data-floor-inspector'), selected);
  assert.deepEqual(h.calls.selected, []);
  assert.ok(h.context().telemetry.get(selected));
  assert.ok(h.context().dimmedTableIds instanceof Set);
  assert.ok(h.context().pulsingTableIds instanceof Set);
  assert.equal(h.context().drawerOpen, true);
});

test('3D transfer uses the shared eligibility guard and waits for the existing confirmation', async t => {
  const h = await operationHarness(t, { renderer: 'studio' });
  const from = h.tables.find(table => table.status === 'OCCUPIED');
  const target = h.tables.find(table => table.status === 'AVAILABLE');
  const invalid = h.tables.find(table => table.status === 'DIRTY');
  const requests = [];
  globalThis.__salonOperationRequests = async (method, args) => {
    requests.push([method, args]);
    return { ...from.sessions[0], tableId: target.id };
  };
  await h.click(h.button('Studio ' + from.id));
  await h.click(h.document.querySelector('.salon-inspector-menu-trigger'));
  await h.click([...h.document.querySelectorAll('.salon-inspector-menu button')].find(node => node.textContent.includes('Mover')));
  assert.ok(h.context().eligibleTableIds.has(target.id));
  assert.ok(!h.context().eligibleTableIds.has(invalid.id));
  await h.click(h.button('Studio ' + invalid.id));
  assert.ok(h.context().eligibleTableIds.has(target.id), 'an invalid destination does not cancel the move');
  assert.equal([...h.document.querySelectorAll('[role="dialog"]')].some(node =>
    !node.closest('[inert], [aria-hidden="true"]')), false);
  await h.click(h.button('Studio ' + target.id));
  assert.ok(h.document.querySelector('[role="dialog"]'));
  assert.equal(requests.length, 0, 'choosing a destination does not bypass confirmation');
  await h.click(h.button('Mover atendimento'));
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], 'transferTableSession');
  assert.equal(requests[0][1][1], from.currentSessionId);
  assert.equal(requests[0][1][2].toTableId, target.id);
  assert.equal(h.context().selectedTableId, target.id);
});

test('3D stations receive the same classic signals and current aggregates for newly added furniture', async t => {
  const h = await operationHarness(t);
  const classicSignals = globalThis.__salonClassicObjectSignals;
  assert.ok(classicSignals instanceof Map);
  await h.click(h.button('Salão 3D'));
  assert.equal(h.context().objectSignals, classicSignals, 'switching renderers reuses the same operational snapshot');
  const expected = buildFloorCockpit(h.tables).areaSignals;
  for (const kind of ['kitchen', 'bar', 'cashier', 'entrance']) {
    assert.equal(h.context().stationSignals[kind].value, expected[kind].value);
    assert.equal(h.context().stationSignals[kind].detail, expected[kind].detail);
  }
  assert.equal(h.context().objectSignals.get('new-studio-only-object'), undefined);
  assert.ok(h.context().stationSignals.kitchen, 'new 3D furniture has a type aggregate without requiring a classic object id');
});
