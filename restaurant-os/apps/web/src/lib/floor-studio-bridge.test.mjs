import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { initPtBrI18n, registerTsxHooks } from './testing/mount-tsx.mjs';

globalThis.__bridgeEditorLoads = 0;
registerTsxHooks({ stubs: {
  '/auth/use-auth.ts': `export function useAuth() { return globalThis.__bridgeAuth; }`,
  '/components/remote-data/use-online-status.ts': `export function useOnlineStatus() { return globalThis.__bridgeOnline; }`,
  '/lib/api.ts': `export { ApiError } from './api-error.ts'; export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__bridgeApi(method, args) });`,
  '/components/remote-data/RemoteDataBoundary.tsx': `import { createElement } from 'react'; import { isRemoteDataRenderable } from '../../lib/remote-data-state.ts'; export function RemoteDataBoundary(props) { return createElement('div', { 'data-remote-state': props.state }, isRemoteDataRenderable(props.state) ? props.children : null); }`,
  '/components/floor-map/SalonView.tsx': `import { createElement } from 'react'; export function SalonView(props) { globalThis.__bridgeSalon = props; return createElement('div', { 'data-salon': props.spatialRenderer }, props.spatialRenderer === 'studio' ? props.renderStudioScene?.({}) : createElement('div', { 'data-classic': true })); }`,
  '/components/floor-map/SalonStudioOperational.tsx': `import { createElement } from 'react'; export function SalonStudioOperational(props) { globalThis.__bridgeOperation = props; return createElement('div', { 'data-operation': props.document.mapId }); }`,
  '/components/floor-map/SalonStudio.tsx': `import { createElement } from 'react'; globalThis.__bridgeEditorLoads++; export function SalonStudio(props) { globalThis.__bridgeEditor = props; return createElement('div', { 'data-editor': props.initialDocument.mapId, 'data-writable': String(props.writable) }); }`,
} });
const React = await import('react');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { FloorStudioBridge } = await import('../features/floor/FloorStudioBridge.tsx');
const { FloorSection } = await import('../features/floor/FloorSection.tsx');
await initPtBrI18n();
await (await import('../i18n/index.ts')).ensureLocalePart('salonStudio');
const { ApiError } = await import('./api-error.ts');
const { deriveStudioDocument, serializeStudioLayout } = await import('../components/floor-map/salon-studio-persistence.ts');

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const sleepTick = () => new Promise(resolve => setTimeout(resolve, 8));
function fixture(mapId = 'map-a', version = 7) {
  const tables = [{ id: 'table-1', code: '01', name: 'Mesa 1', capacity: 4, sortOrder: 0, floorAreaId: null,
    status: 'AVAILABLE', currentSessionId: null }];
  const map = { id: mapId, name: 'Salão', version, tenantId: 'tenant-1', branchId: 'branch-1', isActive: true,
    createdAt: '2026-09-08', updatedAt: '2026-09-08', data: { width: 1200, height: 900 },
    objects: [{ id: 'obj-1', floorMapId: mapId, tableId: 'table-1', type: 'table', label: 'Mesa 1',
      x: 500, y: 350, width: 100, height: 100, rotation: 0, zIndex: 10, locked: false, metadata: {} }] };
  const doc = deriveStudioDocument(map, tables, { mapId, version, layout: null });
  return { map, tables, response: { mapId, version, layout: serializeStudioLayout(doc).layout } };
}
async function harness(t, overrides = {}, section = false) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/floor', pretendToBeVisual: true });
  const globals = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true,
    __bridgeAuth: { user: { id: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' }, sessionVersion: 3, authorizationIdentity: 4 }, __bridgeOnline: true,
    __bridgeOperation: null, __bridgeEditor: null, __bridgeApi: null, __bridgeSalon: null,
  };
  const originals = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  const f = fixture(), requests = [], sources = [];
  let refreshes = 0, mounted = true;
  let handler = async (method, args) => {
    if (method !== 'floorMapStudio') throw new Error('Unexpected method ' + method);
    return fixture(args[1], props.map.version).response;
  };
  globalThis.__bridgeApi = async (method, args) => { requests.push({ method, args }); return handler(method, args); };
  let props = { map: f.map, tables: f.tables, scope: 'tenant-1:branch-1', token: 'session-token', mapAuthority: 'ready',
    canEdit: true, editing: false, context: {}, onBack() {}, onUnavailable() {}, onCustomize() {},
    onRefreshMap: async () => { refreshes++; }, onRemoteSourcesChange: value => sources.push(value), ...overrides };
  const render = async () => { await React.act(async () => { root.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(section ? FloorSection : FloorStudioBridge, props))); await sleepTick(); }); };
  const flush = async () => { await React.act(async () => { await sleepTick(); }); };
  const update = async patch => { props = { ...props, ...patch }; await render(); await flush(); };
  const startSave = async doc => {
    let result;
    await React.act(async () => {
      result = globalThis.__bridgeEditor.onSave(doc ?? globalThis.__bridgeEditor.initialDocument);
      // Capture rejection immediately so node's runner does not treat expected
      // authorization/409 outcomes as an unhandled rejection while requests wait.
      result = result.then(value => ({ value }), error => ({ error }));
      await sleepTick();
    });
    return result;
  };
  const unmount = async () => { if (!mounted) return; await React.act(() => root.unmount()); mounted = false; };
  t.after(async () => {
    await unmount(); queryClient.clear(); dom.window.close();
    for (const [key, original] of originals) { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; }
  });
  return { dom, queryClient, requests, sources, render, update, flush, unmount, startSave,
    props: () => props, refreshes: () => refreshes, api: next => { handler = next; },
    state: () => dom.window.document.querySelector('[data-remote-state]')?.getAttribute('data-remote-state'),
    editor: () => globalThis.__bridgeEditor, operation: () => globalThis.__bridgeOperation,
    queryKey: (mapId = props.map.id, scope = props.scope, session = globalThis.__bridgeAuth) => ['floor-map', 'studio', `${scope}:${session.sessionVersion}:${session.authorizationIdentity}`, mapId],
  };
}

async function settled(h) { await h.render(); await h.flush(); }

test('operation fetches its scoped graphic resource once and imports the editor only on customization', async t => {
  const h = await harness(t);
  assert.equal(globalThis.__bridgeEditorLoads, 0, 'the lazy editor module is not evaluated by the operational import');
  await settled(h);
  assert.equal(h.state(), 'ready'); assert.ok(h.operation());
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].method, 'floorMapStudio');
  assert.equal(h.requests[0].args[1], 'map-a'); assert.equal(h.requests[0].args[2].aborted, false);
  assert.equal(globalThis.__bridgeEditorLoads, 0);
  assert.ok(h.queryClient.getQueryData(h.queryKey()));
  await h.update({ editing: true }); await h.flush();
  assert.equal(globalThis.__bridgeEditorLoads, 1);
  assert.equal(h.editor().allowLocalAssets, false); assert.equal(h.editor().requireWebGL, true);
  assert.equal(h.editor().writable, true); assert.equal(h.requests.length, 1);
});

test('status and payment snapshots reuse the exact document, while real table inventory changes stay explicit', async t => {
  const h = await harness(t); await settled(h);
  const doc = h.operation().document;
  const tables = h.props().tables.map(table => ({ ...table, status: 'OCCUPIED', currentSessionId: 'session-1',
    sessions: [{ id: 'session-1', partySize: 4, bill: { totalCents: 20000, paidCents: 100 } }] }));
  await h.update({ tables, map: structuredClone(h.props().map) });
  assert.equal(h.operation().document, doc);
  assert.equal(h.requests.length, 1);
  await h.update({ tables: [...tables, { ...tables[0], id: 'new-table', code: '02' }] });
  assert.notEqual(h.operation().document, doc);
  assert.deepEqual(h.operation().document.objects, doc.objects);
  assert.equal(h.operation().document.objects.some(object => object.tableId === 'new-table'), false);
});

test('a newer studio version refreshes classic authority and blocks writes until versions agree', async t => {
  const h = await harness(t, { editing: true });
  h.api(async () => fixture('map-a', 8).response);
  await settled(h);
  assert.equal(h.state(), 'stale-refetch'); assert.equal(h.editor().writable, false);
  assert.equal(h.refreshes(), 1);
  await h.update({ map: { ...h.props().map, version: 8 } });
  assert.equal(h.state(), 'ready'); assert.equal(h.editor().writable, true);
});

test('a newer classic version refetches studio authority without pretending an older layout is writable', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  const pending = deferred(); h.api(() => pending.promise);
  await h.update({ map: { ...h.props().map, version: 8 } });
  assert.equal(h.state(), 'stale-refetch'); assert.equal(h.editor().writable, false);
  assert.equal(h.requests.length, 2);
  await React.act(async () => { pending.resolve(fixture('map-a', 8).response); await sleepTick(); }); await h.flush();
  assert.equal(h.state(), 'ready'); assert.equal(h.editor().writable, true);
});

test('first opening accepts classic geometry serialized as Prisma Decimal strings and confirms the resource', async t => {
  const { map, tables } = fixture();
  map.objects = map.objects.map(object => ({ ...object,
    x: '500.125', y: '350.25', width: '100', height: '100.5', rotation: '15.75',
  }));
  const original = structuredClone(map);
  const h = await harness(t, { map, tables });
  h.api(async () => ({ mapId: map.id, version: map.version, layout: null }));
  await settled(h);
  assert.equal(h.state(), 'ready');
  assert.ok(h.operation(), 'a successful first GET must reach the operational scene');
  const object = h.operation().document.objects.find(item => item.id === 'obj-1');
  assert.deepEqual([object.x, object.y, object.width, object.height, object.rotation], [500.125, 350.25, 100, 100.5, 15.75]);
  assert.deepEqual(map, original, 'the classic query cache must not be mutated');
  assert.equal(h.requests.length, 1);
  assert.equal(h.queryClient.getQueryData(h.queryKey()).layout, null);
  await h.update({ editing: true }); await h.flush();
  assert.equal(h.editor().writable, true);
  assert.deepEqual(h.editor().initialDocument.objects, h.operation().document.objects);
});

test('corrupt studio data is never marked authoritative or rendered as a replacement layout', async t => {
  const h = await harness(t, { editing: true });
  h.api(async () => ({ mapId: 'map-a', version: 7, layout: { schema: 1 } }));
  await settled(h);
  assert.equal(h.state(), 'failed'); assert.equal(h.editor(), null);
  assert.equal(h.queryClient.getQueryData(h.queryKey()), undefined);
});

test('403 revokes a previously rendered cached project and disables scene access', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  h.api(async () => { throw new ApiError('Forbidden', 403, null); });
  await React.act(async () => { await h.queryClient.invalidateQueries({ queryKey: h.queryKey(), exact: true }); await sleepTick(); }); await h.flush();
  assert.equal(h.state(), 'forbidden'); assert.equal(h.dom.window.document.querySelector('[data-editor]'), null);
});

test('offline, read-only and non-authoritative states refuse API writes', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  for (const patch of [{ canEdit: false }, { canEdit: true, mapAuthority: 'stale-refetch' }]) {
    await h.update(patch);
    const result = await h.startSave(); assert.match(result.error.message, /conexão|salão/i);
  }
  globalThis.__bridgeOnline = false;
  await h.update({ mapAuthority: 'ready' });
  const result = await h.startSave(); assert.ok(result.error);
  assert.equal(h.requests.filter(request => request.method === 'saveFloorMapStudio').length, 0);
});

test('confirmed saves use compare-and-swap, isolate graphic data, then refresh classic authority', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  let saved;
  h.api(async (method, args) => {
    if (method === 'saveFloorMapStudio') { saved = args[2]; return { mapId: 'map-a', version: 8, layout: saved.layout }; }
    return { mapId: 'map-a', version: 8, layout: saved.layout };
  });
  const original = h.editor().initialDocument, draft = structuredClone(original); draft.brand = 'RESTAURANTE';
  const result = await h.startSave(draft); await h.flush();
  assert.equal(result.value.baseVersion, 8);
  assert.equal(saved.expectedVersion, 7); assert.equal(saved.layout.brand, 'RESTAURANTE');
  assert.equal('mapId' in saved.layout, false); assert.equal('baseVersion' in saved.layout, false);
  assert.equal(original.baseVersion, 7); assert.equal(original.brand, 'MAWALL');
  assert.equal(h.queryClient.getQueryData(h.queryKey()).version, 8);
  assert.ok(h.refreshes() >= 1);
  assert.equal(h.editor().writable, false, 'classic version has not been re-certified by a successful refresh');
});

test('409 preserves the caller draft and original base while refreshing the remote authority', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  const original = h.editor().initialDocument, draft = structuredClone(original); draft.brand = 'RASCUNHO';
  h.api(async method => { if (method === 'saveFloorMapStudio') throw new ApiError('Conflict', 409, null); return fixture('map-a', 8).response; });
  const result = await h.startSave(draft); await h.flush();
  assert.match(result.error.message, /Outra sessão/);
  assert.equal(draft.baseVersion, 7); assert.equal(draft.brand, 'RASCUNHO');
  assert.equal(h.queryClient.getQueryData(h.queryKey()).version, 8);
  assert.equal(h.requests.filter(request => request.method === 'saveFloorMapStudio').length, 1);
});

test('a failed refresh cannot erase the actionable 409 conflict message', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  await h.update({ onRefreshMap: async () => { throw new Error('Map refresh offline'); } });
  h.api(async method => { if (method === 'saveFloorMapStudio') throw new ApiError('Conflict', 409, null); throw new ApiError('Network', 0, null); });
  const result = await h.startSave();
  assert.match(result.error.message, /Outra sessão/);
});

for (const change of ['scope', 'map', 'session', 'authorization', 'permission', 'unmount']) {
  test(`a late PUT after ${change} change cannot repopulate removed session cache`, async t => {
    const h = await harness(t, { editing: true }); await settled(h);
    const oldKey = h.queryKey(), oldDraft = structuredClone(h.editor().initialDocument), pending = deferred();
    let putSignal;
    h.api(async (method, args) => {
      if (method === 'saveFloorMapStudio') { putSignal = args[3]; return pending.promise; }
      return fixture(args[1], 7).response;
    });
    let outcome;
    await React.act(async () => {
      outcome = h.editor().onSave(oldDraft).then(value => ({ value }), error => ({ error })); await sleepTick();
    });
    assert.ok(putSignal);
    if (change === 'scope') await h.update({ scope: 'tenant-1:branch-2' });
    if (change === 'map') await h.update({ map: fixture('map-b').map });
    if (change === 'session') { globalThis.__bridgeAuth = { ...globalThis.__bridgeAuth, sessionVersion: 5 }; await h.update({}); }
    if (change === 'authorization') { globalThis.__bridgeAuth = { ...globalThis.__bridgeAuth, authorizationIdentity: 6 }; await h.update({}); }
    if (change === 'permission') await h.update({ canEdit: false });
    if (change === 'unmount') await h.unmount();
    await React.act(async () => { h.queryClient.removeQueries({ queryKey: oldKey, exact: true }); await sleepTick(); });
    const refreshes = h.refreshes();
    let result;
    await React.act(async () => { pending.resolve({ mapId: 'map-a', version: 8, layout: serializeStudioLayout(oldDraft).layout }); result = await outcome; await sleepTick(); });
    assert.ok(result.error, 'the old edit cannot be presented as saved in the new context');
    assert.equal(h.queryClient.getQueryData(oldKey), undefined, 'a revoked cache stays empty after the delayed PUT response');
    assert.equal(h.refreshes(), refreshes, 'the old response cannot refresh another active map');
    if (change !== 'permission') assert.equal(putSignal.aborted, true);
  });
}

/*
 * A REGRA MUDOU DE FORMA, NAO DE APERTO (10/09/2026).
 *
 * Antes: o modo classico nao pedia a planta do estudio, porque ela era dado
 * exclusivo do 3D. Isso deixou de ser verdade — `PUT /floor-maps/:id/studio`
 * grava numa tabela propria e nunca escreve nas linhas de `FloorObject`, entao
 * o mapa 2D SO consegue mostrar a planta do dono se ler aquela gaveta.
 *
 * O que a regra protegia era trafego, e isso continua protegido: a chave da
 * consulta e a MESMA do bridge, e nenhum dos dois usa `refetchInterval` no lado
 * classico. O total do percurso classico -> 3D -> classico continua sendo UMA
 * requisicao, como antes; o que mudou foi quem a faz primeiro.
 */
test('the studio layout is fetched once and shared between the classic map and the 3D room', async t => {
  const h = await harness(t, { selectedTableId: 'table-1', canEditMap: true, onSelectTable() {}, onOpenTable() {}, onChangeStatus: async () => {}, onRefresh: async () => {} }, true);
  h.api(async (method, args) => {
    if (method === 'activeFloorMap') return fixture().map;
    if (method === 'floorMapStudio') return fixture(args[1]).response;
    throw new Error('Unexpected write ' + method);
  });
  await settled(h);
  assert.equal(h.dom.window.document.querySelector('[data-salon]')?.getAttribute('data-salon'), 'classic');
  // O classico agora depende da planta do estudio para desenhar o salao do dono.
  assert.deepEqual(h.requests.map(request => request.method), ['activeFloorMap', 'floorMapStudio']);
  assert.equal(globalThis.__bridgeSalon.externalSelectedTableId, 'table-1');
  await React.act(async () => { globalThis.__bridgeSalon.onSpatialRendererChange('studio'); await sleepTick(); }); await h.flush();
  assert.ok(h.dom.window.document.querySelector('[data-operation]'));
  assert.equal(h.requests.filter(request => request.method === 'floorMapStudio').length, 1);
  assert.equal(h.dom.window.document.querySelector('[data-classic]'), null);
  await React.act(async () => { globalThis.__bridgeSalon.onSpatialRendererChange('classic'); await sleepTick(); }); await h.flush();
  assert.ok(h.dom.window.document.querySelector('[data-classic]'));
  assert.equal(h.dom.window.document.querySelector('[data-operation]'), null);
  assert.equal(h.requests.filter(request => request.method === 'floorMapStudio').length, 1);
  assert.equal(globalThis.__bridgeSalon.externalSelectedTableId, 'table-1');
  // O TETO QUE IMPORTA: uma requisicao no percurso inteiro. Se o classico e o
  // 3D deixarem de compartilhar a chave, este numero vira 2 e o teste reprova.
  assert.equal(h.requests.filter(request => request.method === 'floorMapStudio').length, 1,
    'classic -> 3D -> classic custa uma leitura da planta, nao uma por tela');
  // E o observador que sobra no classico nao pode vigiar em segundo plano.
  const classicos = h.queryClient.getQueryCache().getAll()
    .filter(query => query.queryKey.includes('studio') && query.getObserversCount() > 0);
  assert.ok(classicos.every(query => [...query.observers].every(observer => !observer.options.refetchInterval)),
    'nenhum observador do estudio pode poll no modo classico');
});

test('a repeated save while a PUT is pending is refused instead of sending another mutation', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  const pending = deferred(), doc = h.editor().initialDocument;
  h.api(async method => method === 'saveFloorMapStudio' ? pending.promise : fixture().response);
  let first;
  await React.act(async () => { first = h.editor().onSave(doc).then(value => ({ value }), error => ({ error })); await sleepTick(); });
  const second = await h.startSave(doc);
  assert.ok(second.error);
  assert.equal(h.requests.filter(request => request.method === 'saveFloorMapStudio').length, 1);
  await React.act(async () => { pending.resolve({ mapId: 'map-a', version: 8, layout: serializeStudioLayout(doc).layout }); await first; await sleepTick(); });
});

test('a PUT with an unconfirmed version is re-read and never accepted as a saved draft', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  const doc = h.editor().initialDocument;
  h.api(async method => method === 'saveFloorMapStudio' ? fixture('map-a', 19).response : fixture().response);
  const result = await h.startSave(doc);
  assert.match(result.error.message, /confirmar o salvamento/);
  assert.equal(h.queryClient.getQueryData(h.queryKey()).version, 7);
  assert.equal(doc.baseVersion, 7);
});

for (const [authority, expectedState] of [['forbidden', 'forbidden'], ['failed', 'failed'], ['known-missing', 'unavailable']]) {
  test(`parent map authority ${authority} hides an already cached editor and operational scene`, async t => {
    const h = await harness(t, { editing: true }); await settled(h);
    assert.ok(h.dom.window.document.querySelector('[data-editor]'));
    const savedEditor = h.editor(), requestsBefore = h.requests.length;
    await h.update({ mapAuthority: authority });
    assert.equal(h.state(), expectedState);
    assert.equal(h.dom.window.document.querySelector('[data-editor]'), null);
    const rejected = await savedEditor.onSave(savedEditor.initialDocument).then(() => null, error => error);
    assert.ok(rejected, 'an old editor callback cannot bypass the parent map verdict');
    await h.update({ editing: false });
    assert.equal(h.dom.window.document.querySelector('[data-operation]'), null);
    assert.equal(h.requests.length, requestsBefore, 'the revoked/missing parent does not issue another studio request');
    assert.equal(h.sources.at(-1)[0].state, expectedState);
  });
}

test('known-missing parent maps never seed or fetch an independent studio project', async t => {
  const h = await harness(t, { editing: true, mapAuthority: 'known-missing' }); await settled(h);
  assert.equal(h.state(), 'unavailable');
  assert.equal(h.requests.length, 0);
  assert.equal(h.dom.window.document.querySelector('[data-editor]'), null);
  assert.equal(h.dom.window.document.querySelector('[data-operation]'), null);
});

test('stale or offline parent maps keep the project visible with writes paused even when studio GET is fresh', async t => {
  const h = await harness(t, { editing: true }); await settled(h);
  const doc = h.editor().initialDocument;
  for (const authority of ['stale-refetch', 'offline-stale']) {
    await h.update({ mapAuthority: authority });
    assert.equal(h.state(), authority);
    assert.ok(h.dom.window.document.querySelector('[data-editor]'));
    assert.equal(h.editor().initialDocument, doc);
    assert.equal(h.editor().writable, false);
    assert.ok((await h.startSave()).error);
  }
  assert.equal(h.requests.filter(request => request.method === 'saveFloorMapStudio').length, 0);
});
