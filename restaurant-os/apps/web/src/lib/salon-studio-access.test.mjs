import { prepareStudioFixtureSource, studioTestI18n } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
const sourceUrl = new URL('../components/floor-map/SalonStudio.tsx', import.meta.url);
const require = createRequire(sourceUrl), ts = require('typescript'), React = require('react');
const { JSDOM } = require('jsdom');
const runtimeKey = '__mawallStudioAccessRuntime';
function compile(source, replacements = {}) {
  let js = ts.transpileModule(prepareStudioFixtureSource(source.replace(/^import ['"][^'"]+\.css['"];?$/gm, '')), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  for (const [name, url] of Object.entries({ react: import.meta.resolve('react'), 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), 'lucide-react': import.meta.resolve('lucide-react'), ...replacements }))
    js = js.replaceAll(`from '${name}'`, `from ${JSON.stringify(url)}`).replaceAll(`from "${name}"`, `from ${JSON.stringify(url)}`);
  return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
}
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
const { ApiError } = await import(apiErrorUrl);
const typesUrl = compile(await read('./floor-object-types.ts'));
const modelUrl = compile(await read('./salon-studio-model.ts'), { './floor-object-types': typesUrl });
const staffUrl = compile(await read('./salon-staff-model.ts'), { './salon-studio-model': modelUrl });
const draftsUrl = compile(await read('./salon-studio-drafts.ts'), { './salon-studio-model': modelUrl });
const statusUrl = compile(await read('./studio-status.ts'));
const editingUrl = compile(await read('./salon-studio-editing.ts'), { './salon-studio-model': modelUrl });
const services = compile(`
  import { createElement } from 'react';
  export function SalonStudioScene(props) { globalThis.${runtimeKey}.scene = props; return null; }
  export const STUDIO_STATUS = new Proxy({}, {get: (_, name) => ({name,color:'#abcabc'})});
  export function FloorModal(props) { return createElement('div',{role:'dialog'},createElement('p',null,props.title),props.actions.map(action=>createElement('button',{key:action.id,onClick:action.onSelect},action.label))); }
  export function StudioCatalogThumbnails() { return null; }
  export function StudioStaffControls() { return null; }
  const t = key => key;
  export function useTranslation() { return { t }; }
  export function useSalonArcade() { return { guests:{tables:{}}, trips:[] }; }
  export const arcadeAnimationsEnabled = () => true, arcadeRoomEntrance = () => 'front';
  export const readStudioAssets = async () => { globalThis.${runtimeKey}.assetReads++; return []; };
  export const saveStudioAsset = async () => { globalThis.${runtimeKey}.assetWrites++; };
  export const validateStudioGlb = value => value, base64ToBytes = value => value, bytesToBase64 = value => value;
  export const MAX_STUDIO_ASSET_BYTES = 4e6;
`);
const { studioDraftStorageKey, restoreStudioDraft, checkpointStudioDraft } = await import(draftsUrl);
const { SalonStudio } = await import(compile(await readFile(sourceUrl, 'utf8'), {
  '../../lib/operator-error': operatorErrorUrl, '../../ui/formatters': formattingUrl, 'react-i18next': import.meta.resolve('react-i18next'),
  './studio-status': statusUrl, './salon-studio-drafts': draftsUrl, './salon-studio-model': modelUrl, './salon-staff-model': staffUrl, './salon-studio-editing': editingUrl,
  './StudioStaffControls': services, './SalonStudioScene': services, './studio-status': services, './FloorModal': services,
  './StudioCatalogThumbnails': services, './useSalonArcade': services, './salon-studio-assets': services,
}));
const { CATALOG, createCatalogObject } = await import(modelUrl);
const makeDocument = (mapId = 'map-a', baseVersion = 1) => ({ schema: 1, mapId, baseVersion, brightness: 1.2, brand: 'MAWALL', data: {},
  rooms: [{ id: 'main', name: 'Salão', width: 1200, depth: 900, floor: 'walnut', wallColor: '#343531', boundary: true }],
  objects: [createCatalogObject(CATALOG.find(item => item.id === 'kitchen-bistro'), 'main', 450, 300)] });
const makeTable = (id, code, capacity = 4) => ({ id, code, capacity, name: null, status: 'AVAILABLE', tenantId: 'tenant-a', branchId: 'branch-a', floorAreaId: null, minCapacity: null, currentSessionId: null, sortOrder: 0 });

async function harness(t, options = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/' });
  const keys = ['window', 'document', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT', runtimeKey];
  const originals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const runtime = { assetReads: 0, assetWrites: 0, saves: [], blobs: [] };
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, sessionStorage: dom.window.sessionStorage, IS_REACT_ACT_ENVIRONMENT: true, [runtimeKey]: runtime }))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const createURL = URL.createObjectURL, revokeURL = URL.revokeObjectURL;
  URL.createObjectURL = blob => { runtime.blobs.push(blob); return 'blob:studio-access'; }; URL.revokeObjectURL = () => {};
  dom.window.HTMLAnchorElement.prototype.click = () => {};
  const initial = options.initialDocument ?? makeDocument();
  let props = { initialDocument: initial, tables: [], canEdit: true, writable: true, draftScope: 'user-a/tenant-a/branch-a', startEditing: true,
    onSave: async document => { runtime.saves.push(document); return { ...document, baseVersion: document.baseVersion + 1 }; }, ...options };
  const root = require('react-dom/client').createRoot(dom.window.document.getElementById('root'));
  let closed = false;
  const render = async patch => { props = { ...props, ...patch }; await React.act(async () => root.render(React.createElement(SalonStudio, props))); };
  const close = async () => { if (closed) return; closed = true; await React.act(() => root.unmount()); dom.window.close(); URL.createObjectURL = createURL; URL.revokeObjectURL = revokeURL; for (const [key, old] of originals) { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; } };
  t.after(close);
  if (options.beforeRender) options.beforeRender({ storage: dom.window.sessionStorage, initial, props });
  await render();
  const button = label => [...dom.window.document.querySelectorAll('button')].find(el => el.getAttribute('aria-label') === label || el.textContent.trim() === label);
  const click = async label => { const el = button(label); assert.ok(el, label); await React.act(async () => el.click()); };
  const move = async (x = 600) => { await React.act(() => { runtime.scene.onDragStart(); runtime.scene.onMove(runtime.scene.document.objects[0].id, x, 400); }); await React.act(() => runtime.scene.onDragEnd()); };
  const importJSON = async bundle => { const input = dom.window.document.querySelector('input[accept=".json,application/json"]'); Object.defineProperty(input, 'files', { configurable: true, value: [{ size: 1000, text: async () => JSON.stringify(bundle) }] }); await React.act(async () => input.dispatchEvent(new dom.window.Event('change', { bubbles: true }))); };
  return { dom, runtime, initial, render, close, button, click, move, importJSON, document: () => runtime.scene.document,
    key: scope => studioDraftStorageKey(initial.mapId, scope ?? props.draftScope, !!props.local, true) };
}

test('draft storage is scoped to operator/restaurant/map, ignores legacy keys, and cannot restore without edit access', async t => {
  const h = await harness(t, { canEdit: false, beforeRender: ({ storage, initial }) => {
    const draft = { ...initial, brand: 'PRIVATE DRAFT' };
    storage.setItem('mawall-studio-draft-v1:map-a', JSON.stringify(draft));
    storage.setItem(studioDraftStorageKey('map-a', 'user-a/tenant-a/branch-a', false, true), JSON.stringify(draft));
  } });
  assert.equal(h.document().brand, 'MAWALL'); assert.equal(h.runtime.scene.editing, false);
  assert.equal(studioDraftStorageKey('map-a', undefined, false, true), null);
  assert.equal(studioDraftStorageKey('map-a', 'known', false, false), null);
  assert.notEqual(studioDraftStorageKey('map-a', 'a:b', false, true), studioDraftStorageKey('a', 'b:map-a', false, true));
  assert.equal(restoreStudioDraft(h.initial, null), h.initial);
  await h.render({ canEdit: true }); assert.equal(h.document().brand, 'PRIVATE DRAFT');
});

test('switching users on the same map checkpoints only the previous authorized scope and resets visible draft/history', async t => {
  const h = await harness(t); await h.move(700);
  assert.equal(h.document().objects[0].x, 700);
  const oldKey = h.key();
  await h.render({ draftScope: 'user-b/tenant-a/branch-a' });
  assert.equal(h.document().objects[0].x, 450); assert.equal(h.button('Desfazer').disabled, true);
  assert.equal(JSON.parse(h.dom.window.sessionStorage.getItem(oldKey)).objects[0].x, 700);
  assert.equal(h.dom.window.sessionStorage.getItem(h.key()), null);
  await h.move(800);
  await h.render({ draftScope: 'user-a/tenant-a/branch-a' });
  assert.equal(h.document().objects[0].x, 700); assert.equal(h.button('Desfazer').disabled, true);
});

test('losing edit permission hides the draft immediately but keeps it only under its previous authorized key', async t => {
  const h = await harness(t); await h.move(690);
  const key = h.key();
  await h.render({ canEdit: false });
  assert.equal(h.document().objects[0].x, 450); assert.equal(h.runtime.scene.editing, false);
  assert.equal(JSON.parse(h.dom.window.sessionStorage.getItem(key)).objects[0].x, 690);
  await React.act(() => h.runtime.scene.onMove(h.initial.objects[0].id, 990, 990));
  assert.equal(h.document().objects[0].x, 450);
  await h.render({ canEdit: true }); assert.equal(h.document().objects[0].x, 690);
});

test('offline authority freezes direct mutation and saving while preserving draft and undo history', async t => {
  const h = await harness(t); await h.move(710);
  await h.render({ writable: false });
  assert.equal(h.runtime.scene.editing, false); assert.equal(h.button('Salvar layout').disabled, true);
  await React.act(() => h.runtime.scene.onMove(h.initial.objects[0].id, 1000, 1000));
  assert.equal(h.document().objects[0].x, 710);
  await h.click('Salvar layout'); assert.equal(h.runtime.saves.length, 0);
  await h.render({ writable: true }); await h.click('Desfazer'); assert.equal(h.document().objects[0].x, 450);
  await h.click('Refazer'); assert.equal(h.document().objects[0].x, 710);
});

test('foreign versions block saving, export the old-base draft, and require explicit discard before reloading canonical', async t => {
  const h = await harness(t); await h.move(740);
  const canonical = { ...h.initial, baseVersion: 2, brand: 'NEW CANONICAL' };
  await h.render({ initialDocument: canonical });
  assert.equal(h.document().baseVersion, 1); assert.equal(h.document().objects[0].x, 740);
  assert.equal(h.button('Salvar layout').disabled, true);
  await h.click('Exportar rascunho');
  assert.equal(JSON.parse(await h.runtime.blobs[0].text()).document.baseVersion, 1);
  await h.click('Recarregar versão salva'); assert.ok(h.dom.window.document.querySelector('[role="dialog"]'));
  assert.equal(h.document().baseVersion, 1);
  await h.click('Manter rascunho'); assert.equal(h.document().objects[0].x, 740);
  await h.click('Recarregar versão salva'); await h.click('Descartar e recarregar');
  assert.equal(h.document().baseVersion, 2); assert.equal(h.document().brand, 'NEW CANONICAL');
  assert.equal(h.button('Desfazer').disabled, true); assert.equal(h.dom.window.sessionStorage.getItem(h.key()), null);
});

test('late save response cannot overwrite another operator or erase the former operator draft', async t => {
  let finish;
  const h = await harness(t, { onSave: document => new Promise(resolve => { finish = () => resolve({ ...document, baseVersion: 2 }); }) });
  await h.move(770); const oldKey = h.key(); await h.click('Salvar layout');
  assert.ok(finish); await h.render({ draftScope: 'user-b/tenant-a/branch-a' });
  await React.act(async () => finish());
  assert.equal(h.document().objects[0].x, 450); assert.equal(h.document().baseVersion, 1);
  assert.equal(JSON.parse(h.dom.window.sessionStorage.getItem(oldKey)).objects[0].x, 770);
});

test('new operational tables can be placed once; deleted bindings require an explicit undoable removal', async t => {
  const table = makeTable('actual-table', '09', 6);
  const h = await harness(t, { tables: [table] });
  await h.click('No salão 1'); await h.click('Mesa 096 lugares · adicionar em Salão');
  const bound = h.document().objects.find(object => object.tableId === table.id);
  assert.ok(bound); assert.equal(bound.appearance.seats, 6); assert.equal(h.document().objects.length, 2);
  assert.equal(h.button('Mesa 096 lugares · adicionar em Salão'), undefined);
  await h.render({ tables: [] }); assert.equal(h.button('Salvar layout').disabled, true);
  assert.equal(h.document().objects[1].tableId, table.id);
  await h.click('Remover vínculos de mesas removidas'); assert.equal(h.document().objects[1].tableId, null); assert.equal(h.document().objects.length, 2);
  await h.click('Desfazer'); assert.equal(h.document().objects[1].tableId, table.id);
  await h.click('Refazer'); assert.equal(h.document().objects[1].tableId, null);
  await h.click('Salvar layout'); assert.equal(h.runtime.saves.length, 1); assert.equal(h.document().baseVersion, 2);
});

test('real editor rejects bundled/referenced local GLB before storage writes but accepts a plain JSON layout', async t => {
  const h = await harness(t);
  assert.equal(h.button('Importar modelo 3D'), undefined); assert.equal(h.runtime.assetReads, 0);
  const custom = structuredClone(h.initial); custom.objects[0].appearance.assetId = 'asset-local';
  await h.importJSON({ document: custom, assets: [{ id: 'asset-local', name: 'Model', data: 'AAAA' }] });
  assert.equal(h.runtime.assetWrites, 0); assert.equal(h.document().objects[0].appearance.assetId, undefined);
  assert.match(h.dom.window.document.querySelector('[role="alert"]').textContent, /sem modelos 3D locais/);
  await h.importJSON({ document: { ...h.initial, brand: 'IMPORTED', mapId: 'other-map', baseVersion: 88 }, assets: [] });
  assert.equal(h.document().brand, 'IMPORTED'); assert.equal(h.document().mapId, 'map-a'); assert.equal(h.document().baseVersion, 1);
  await h.click('Desfazer'); assert.equal(h.document().brand, 'MAWALL');
  assert.ok(h.dom.window.document.querySelector('[data-studio-catalog-id]'));
});

test('prototype retains opt-in local assets and local-scoped draft restoration', async t => {
  const h = await harness(t, { local: true, draftScope: undefined, beforeRender: ({ storage, initial }) => checkpointStudioDraft({ ...initial, brand: 'LOCAL DRAFT' }, true, studioDraftStorageKey(initial.mapId, undefined, true, true)) });
  assert.equal(h.document().brand, 'LOCAL DRAFT'); assert.ok(h.button('Importar modelo 3D'));
});

test('own-save acknowledgement survives the brief writable pause while canonical query authority catches up', async t => {
  let finish;
  const h = await harness(t, { onSave: document => new Promise(resolve => { finish = () => resolve({ ...document, baseVersion: 2 }); }) });
  await h.move(780); await h.click('Salvar layout');
  await h.render({ writable: false });
  assert.equal(h.runtime.scene.editing, false);
  await React.act(async () => finish());
  assert.equal(h.document().baseVersion, 2); assert.equal(h.document().objects[0].x, 780);
  assert.equal(h.dom.window.sessionStorage.getItem(h.key()), null);
  await h.render({ writable: true, initialDocument: { ...h.document() } });
  assert.equal(h.button('Salvar layout').disabled, true, 'confirmed save is clean');
  assert.equal(h.button('Recarregar versão salva'), undefined, 'own acknowledgement is not a foreign conflict');
});

test('preview-only editor offers visual preview without bill actions and retains the guarded exit', async t => {
  let exits = 0, opened = 0;
  const table = makeTable('preview-table', '03');
  const initial = makeDocument();
  initial.objects = [createCatalogObject(CATALOG.find(item => item.id === 'table-bistro'), 'main', 450, 300)];
  initial.objects[0].tableId = table.id;
  const h = await harness(t, { initialDocument: initial, tables: [table], previewOnly: true, onBack: () => exits++, onOpenTable: () => opened++ });
  assert.ok(h.button('Prévia')); assert.equal(h.button('Operação'), undefined);
  await h.move(740); await h.click('Prévia');
  await React.act(() => h.runtime.scene.onSelect(initial.objects[0].id));
  assert.equal(h.runtime.scene.editing, false); assert.equal(h.button('Ver comanda'), undefined);
  assert.match(h.dom.window.document.body.textContent, /Prévia da mesa/);
  await h.click('Voltar à planta'); assert.equal(exits, 0);
  await h.click('Continuar editando'); assert.equal(exits, 0);
  await h.click('Voltar à planta'); await h.click('Descartar e sair'); assert.equal(exits, 1); assert.equal(opened, 0);
  await h.render({ previewOnly: false });
  assert.ok(h.button('Operação')); assert.ok(h.button('Ver comanda'), 'standalone/default semantics remain available');
});

test('an unconfirmed offline save failure keeps the draft and never advances its base version', async t => {
  let fail;
  const h = await harness(t, { onSave: () => new Promise((_, reject) => { fail = () => reject(new Error('Não foi possível confirmar o salvamento.')); }) });
  await h.move(820); await h.click('Salvar layout'); await h.render({ writable: false });
  await React.act(async () => fail());
  assert.equal(h.document().baseVersion, 1); assert.equal(h.document().objects[0].x, 820);
  assert.match(h.dom.window.document.querySelector('[role="alert"]').textContent, /confirmar o salvamento/);
  await h.render({ canEdit: false });
  assert.equal(JSON.parse(h.dom.window.sessionStorage.getItem(h.key())).objects[0].x, 820);
  assert.equal(h.document().objects[0].x, 450);
});

for (const [kind, failure] of [
  ['internal', new Error('SQL Exception at private.server /floor-maps/studio')],
  ['server', new ApiError('HTTP 500 /floor-maps/studio', 500, { message: 'SQL Exception: private.server' })],
]) test(`the editor hides ${kind} diagnostics while preserving the unsaved layout`, async t => {
  const h = await harness(t, { onSave: async () => { throw failure; } });
  await h.move(810); await h.click('Salvar layout');
  const notice = h.dom.window.document.querySelector('[role="alert"]').textContent;
  if (kind === 'server') assert.equal(notice, studioTestI18n.t('api.errors.unavailable'));
  else assert.match(notice, /rascunho foi mantido/);
  assert.doesNotMatch(notice, /SQL|Exception|private\.server|HTTP|floor-maps/);
  assert.equal(h.document().baseVersion, 1);
  assert.equal(h.document().objects[0].x, 810);
});

test('the editor preserves a safe server refusal through the shared operator translator', async t => {
  const refusal = 'Este mapa foi alterado. Recarregue antes de salvar.';
  const h = await harness(t, { onSave: async () => { throw new ApiError('HTTP 409 /floor-maps/studio', 409, { message: refusal }); } });
  await h.move(800); await h.click('Salvar layout');
  assert.match(h.dom.window.document.querySelector('[role="alert"]').textContent, /Este mapa foi alterado/);
  assert.equal(h.document().baseVersion, 1);
});

test('changing the UI language updates the mounted editor and catalogue without changing the draft', async t => {
  const h = await harness(t);
  await h.move(830);
  const snapshot = JSON.stringify(h.document());
  await React.act(async () => studioTestI18n.changeLanguage('en-US'));
  try {
    assert.ok(h.button('Save layout'));
    assert.doesNotMatch(h.dom.window.document.body.textContent, /Buscar em todas as peças/);
    assert.equal(JSON.stringify(h.document()), snapshot);
  } finally {
    await React.act(async () => studioTestI18n.changeLanguage('pt-BR'));
  }
});
