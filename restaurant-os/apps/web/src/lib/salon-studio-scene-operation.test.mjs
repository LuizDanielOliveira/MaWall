import './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';
const require = createRequire(import.meta.url), React = require('react');
const { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client'), { renderToStaticMarkup } = require('react-dom/server');
function load(name, overrides = {}) {
  return loadCompiledFixture(new URL(`../components/floor-map/${name}`, import.meta.url), { overrides });
}
const lifecycle = await load('studio-renderer-lifecycle.ts'), { studioOperationalTone, studioOperationalStationSignal, studioStationSignalAnchors } = await load('studio-operational-marker.ts');
const { StudioTableBadge } = await load('StudioTableBadge.tsx', { './studio-table-badge.css': {} });
const telemetry = { id: 't1', code: '01', name: 'Mesa da janela', statusLabel: 'Pronto para servir', capacity: 4, partySize: 2, stateKey: 'ready', tone: 'var(--status-ready)', detailLabel: '18 min · R$ 95,00', riskLevel: 'high', riskScore: 73, heat: .8, predictionLabel: 'Atenção ao atendimento', customerName: 'Nome protegido', showCustomer: false };
const table = { id: 't1', code: '01', status: 'OCCUPIED', sessions: [] };

test('operational marker uses real derived state, transfer eligibility, risk and details without leaking a hidden customer name', () => {
  const html = renderToStaticMarkup(React.createElement(StudioTableBadge, { table, label: 'Mesa', selected: false, editing: false, status: { name: 'Ocupada', color: '#e0ae52' }, telemetry, viewMode: 'xray', dimmed: true, eligible: false, picking: true, pulsing: true, tone: '#f36a67', onSelect() {} }));
  for (const part of ['state-ready', 'risk-high', 'is-dimmed', 'is-pulsing', 'aria-disabled="true"', 'Mesa da janela', 'Pronto para servir', 'Risco 73', '18 min · R$ 95,00', 'data-floor-table-id="t1"']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes('Nome protegido')); assert.ok(!html.includes('Ocupada'));
  const basic = renderToStaticMarkup(React.createElement(StudioTableBadge, { table, label: 'Mesa', selected: false, editing: false, status: { name: 'Ocupada', color: '#e0ae52' }, onSelect() {} }));
  assert.ok(basic.includes('Ocupada')); assert.ok(!basic.includes('Risco'));
});

test('Three status, risks and heat colors are finite hex values independent of DOM CSS variable references', () => {
  for (const stateKey of ['free', 'occupied', 'waiting', 'producing', 'ready', 'payment', 'cleaning', 'blocked', 'attention']) {
    const color = studioOperationalTone({ ...telemetry, stateKey }, 'operation'); assert.match(color, /^#[0-9a-f]{6}$/);
  }
  // Pronto e Lima desde 24/09/2026 (`--ros-table-ready` do tema escuro), nao mais o verde de sucesso.
  assert.equal(studioOperationalTone(telemetry, 'operation'), '#a6db43');
  assert.equal(studioOperationalTone(telemetry, 'xray'), '#f36a67');
  assert.equal(studioOperationalTone({ ...telemetry, riskLevel: 'attention' }, 'xray'), '#e9ae46');
  for (const heat of [-Infinity, Infinity, NaN, -4, 0, .5, 1, 5]) assert.match(studioOperationalTone({ ...telemetry, heat }, 'heatmap'), /^#[0-9a-f]{6}$/);
  assert.notEqual(studioOperationalTone({ ...telemetry, heat: 0 }, 'heatmap'), studioOperationalTone({ ...telemetry, heat: 1 }, 'heatmap'));
});

test('GPU context loss reports once, disconnects on unmount and never polls for recovery', () => {
  const dom = new JSDOM('<canvas></canvas>'), canvas = dom.window.document.querySelector('canvas'); let reports = 0;
  const cleanup = lifecycle.observeStudioContextLoss(canvas, () => reports++);
  canvas.dispatchEvent(new dom.window.Event('webglcontextlost')); canvas.dispatchEvent(new dom.window.Event('webglcontextlost'));
  assert.equal(reports, 1); cleanup(); canvas.dispatchEvent(new dom.window.Event('webglcontextlost')); assert.equal(reports, 1); dom.window.close();
});

async function domTest(run) {
  const dom = new JSDOM('<div id="host"></div>'), previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(dom.window.document.getElementById('host'));
  try { await run(dom, root); } finally { await React.act(async () => root.unmount()); globalThis.window = previous.window; globalThis.document = previous.document; globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act; dom.window.close(); }
}

test('badge opens the existing table action on keyboard/double click, while transfer picking only selects', async () => domTest(async (dom, root) => {
  let selected = 0, opened = 0;
  const props = { table, label: 'Mesa', selected: false, editing: false, telemetry, onSelect: () => selected++, onOpen: () => opened++ };
  await React.act(async () => root.render(React.createElement(StudioTableBadge, props)));
  const key = () => dom.window.document.querySelector('button').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const click = type => dom.window.document.querySelector('button').dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true }));
  await React.act(async () => { key(); click('dblclick'); }); assert.equal(opened, 2);
  await React.act(async () => root.render(React.createElement(StudioTableBadge, { ...props, picking: true, eligible: true })));
  await React.act(async () => { key(); click('dblclick'); click('click'); }); assert.equal(opened, 2); assert.equal(selected, 1);
}));

test('actual Scene intercepts factory failures outside Fiber boundaries, unmounts its canvas and requests classic fallback', async () => domTest(async (dom, root) => {
  let unavailable = 0, mounted = 0, cleaned = 0, pending;
  const noop = () => null, modules = {};
  for (const [module, names] of Object.entries({
    StudioDecor: ['StudioModel'], StudioContactShadow: ['StudioContactShadow'], StudioArchitecture: ['StudioArchitecture'],
    SalonStudioFloor: ['StudioFloorSurface'], StudioMaterialLighting: ['StudioMaterialLighting', 'StudioSceneLighting'],
    StudioSurfaceMaterial: ['StudioSurfaceLibrary'], StudioTableBadge: ['StudioTableBadge'], StudioArcadeOverlay: ['StudioArcadeOverlay'],
    StudioStaffAvatar: ['StudioStaffAvatar'], StudioStaffPlacement: ['StudioStaffPlacement'], StudioShadowCache: ['StudioShadowCache'],
    StudioStationEffects: ['StudioStationEffects'], 'salon-staff-model': ['studioStaffRole', 'studioStaffSettings'], 'salon-arcade-model': ['arcadeGuestIndex'],
  })) modules[`./${module}`] = Object.fromEntries(names.map(name => [name, noop]));
  const { SalonStudioScene } = await load('SalonStudioScene.tsx', {
    ...modules,
    './StudioRetainedCanvas': { StudioRetainedCanvas: props => { React.useEffect(() => { mounted++; pending = props.gl({ canvas: dom.window.document.createElement('canvas') }); return () => cleaned++; }, []); return null; } },
    '@react-three/fiber': { useThree: noop },
    './StudioAdaptiveDpr': { StudioAdaptiveDpr: noop },
    '@react-three/drei': { Html: noop, OrbitControls: noop },
    './studio-status': await load('studio-status.ts'),
    '../../lib/retryable-lazy': { retryableLazyComponent: () => noop },
    './studio-webgl-renderer': { createStudioWebGLRenderer: () => { throw new Error('GPU unavailable'); }, createStudioRenderer: () => { throw new Error('must not fall back to SVG'); } },
    './studio-renderer-lifecycle': lifecycle, './studio-operational-marker': { studioOperationalTone, studioOperationalStationSignal, studioStationSignalAnchors },
  });
  const room = { id: 'main', width: 800, depth: 600 };
  await React.act(async () => root.render(React.createElement(SalonStudioScene, { document: { objects: [], rooms: [room], brightness: 1 }, room, tables: [], arcade: { trips: [], guests: { tables: {} } }, editing: false, requireWebGL: true, onRendererUnavailable: () => unavailable++, onSelect() {}, onMove() {}, onDragStart() {}, onDragEnd() {}, onSelectStaff() {}, onMoveStaff() {}, fitKey: 0, zoom: 1, grid: false, labels: true })));
  assert.equal(unavailable, 1); assert.equal(mounted, 1); assert.equal(cleaned, 1); assert.ok(pending instanceof Promise);
  assert.match(dom.window.document.body.textContent, /A planta continua disponível/);
}));


test('imported station IDs and newly added 3D stations reuse the existing aggregate signals, while doors stay silent', () => {
  const kitchen = { value: '4', detail: 'Pedidos em preparo' }, cashier = { value: '2', detail: 'Contas aguardando' }, entrance = { value: '8', detail: 'Mesas livres' };
  const imported = { value: '3', detail: 'Fila da cozinha' };
  const byId = new Map([['classic-kitchen', imported]]), byKind = { kitchen, cashier, entrance };
  assert.equal(studioOperationalStationSignal('classic-kitchen', 'kitchen', byId, byKind), imported);
  assert.equal(studioOperationalStationSignal('new-kitchen', 'kitchen', byId, byKind), kitchen);
  assert.equal(studioOperationalStationSignal('new-register', 'cashier', byId, byKind), cashier);
  // Era `entrance`. Uma porta nao tem lotacao — o salao tem. Na tela do salao
  // quem segura esse numero e o KPI de ocupacao: `freeLabel`, montado em
  // SalonView.tsx:1067 e desenhado ao lado da barra de ocupacao por volta de
  // SalonView.tsx:2467. A faixa `gmap-area-pulse` de FloorMapCanvas.tsx:4962 e
  // de OUTRA tela — o mapa classico —, e citar ela aqui mandava quem lesse
  // procurar o numero numa tela que o operador do salao 3D nem abriu.
  assert.equal(studioOperationalStationSignal('new-door', 'door', byId, byKind), undefined);
  assert.equal(studioOperationalStationSignal('classic-kitchen', 'chair', byId, byKind), undefined);
  assert.equal(studioOperationalStationSignal('preview-kitchen', 'kitchen'), undefined);
  // Com a lista da sala na mao, so a ancora daquela familia fala: a segunda
  // cozinha cala, mesmo tendo um sinal gravado no proprio id.
  const anchors = new Map([['new-kitchen', 'kitchen']]);
  assert.equal(studioOperationalStationSignal('new-kitchen', 'kitchen', byId, byKind, anchors), kitchen);
  assert.equal(studioOperationalStationSignal('classic-kitchen', 'kitchen', byId, byKind, anchors), undefined);
});


test('asynchronous preview factory failures report unavailable without an unhandled rejection', async () => {
  let reports = 0, settled = false;
  const guarded = lifecycle.guardStudioRendererFactory(async () => { throw new Error('offline preview module'); }, () => reports++);
  const promise = guarded({});
  promise.then(() => { settled = true; }, () => { settled = true; });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(reports, 1); assert.equal(settled, false);
  const renderer = {};
  assert.equal(await lifecycle.guardStudioRendererFactory(async () => renderer, () => reports++)({}), renderer);
  assert.equal(reports, 1);
});


/*
 * A FIACAO DA ANCORA: a regra so vale se a CENA passar a lista da sala.
 *
 * `studioStationSignalAnchors` nasceu pura e testada, e a cena continuou
 * chamando `studioOperationalStationSignal` com QUATRO argumentos — sem o
 * quinto a funcao cai no modo antigo, em que responde pela FAMILIA, e as
 * quatro pecas de cozinha da captura do Luiz repetem a mesma frase byte a
 * byte. Unidade verde, aplicativo igual. Este teste monta a cena de verdade e
 * olha o que ela pergunta.
 */
test('a cena passa as ancoras da sala: a captura do dono para de repetir a mesma frase', async () => domTest(async (dom, root) => {
  const marcador = await load('studio-operational-marker.ts');
  const perguntas = [];
  const espiao = (...args) => { perguntas.push(args); return marcador.studioOperationalStationSignal(...args); };
  let ancorasDeRotulo = null;
  const canvas = dom.window.document.createElement('canvas');
  const estado = {
    gl: { domElement: canvas }, size: { width: 1200, height: 800 }, invalidate() {},
    raycaster: { ray: { intersectPlane: () => null } },
    camera: { zoom: 1, position: { copy: () => ({ add() {} }) }, lookAt() {}, updateProjectionMatrix() {} },
  };
  const noop = () => null, modules = {};
  for (const [module, names] of Object.entries({
    StudioDecor: ['StudioModel'], StudioContactShadow: ['StudioContactShadow'], StudioArchitecture: ['StudioArchitecture'],
    SalonStudioFloor: ['StudioFloorSurface'], StudioMaterialLighting: ['StudioMaterialLighting', 'StudioSceneLighting'],
    StudioTableBadge: ['StudioTableBadge'], StudioArcadeOverlay: ['StudioArcadeOverlay'],
    StudioStaffAvatar: ['StudioStaffAvatar'], StudioStaffPlacement: ['StudioStaffPlacement'], StudioShadowCache: ['StudioShadowCache'],
    StudioStationEffects: ['StudioStationEffects'], StudioOccupancyGlow: ['StudioOccupancyGlow'],
    'salon-staff-model': ['studioStaffRole', 'studioStaffSettings'], 'salon-arcade-model': ['arcadeGuestIndex'],
  })) modules[`./${module}`] = Object.fromEntries(names.map(name => [name, noop]));
  const { SalonStudioScene } = await load('SalonStudioScene.tsx', {
    ...modules,
    // O StudioRetainedCanvas e a biblioteca de superficies deixam os filhos passar: sem isso
    // a arvore morre antes da camada de rotulos e o teste nao ve nada.
    './StudioRetainedCanvas': { StudioRetainedCanvas: props => props.children },
    '@react-three/fiber': { useThree: selector => selector ? selector(estado) : estado },
    './StudioAdaptiveDpr': { StudioAdaptiveDpr: noop },
    '@react-three/drei': { Html: noop, OrbitControls: noop },
    './StudioSurfaceMaterial': { StudioSurfaceLibrary: props => props.children },
    // A camada nao desenha nada: ela so conta quais rotulos a cena reservou.
    './StudioLabelLayer': { StudioLabelLayer: props => { ancorasDeRotulo = props.anchors; return null; } },
    './studio-theme': { useStudioTheme: () => ({ name: 'light', occupancyGlow: 0, glowColor: '#ff6b4a' }) },
    './studio-status': await load('studio-status.ts'),
    '../../lib/retryable-lazy': { retryableLazyComponent: () => noop },
    './studio-webgl-renderer': { createStudioWebGLRenderer: () => ({}) },
    './studio-renderer-lifecycle': lifecycle,
    './studio-operational-marker': {
      studioOperationalTone, studioOperationalStationSignal: espiao,
      studioStationSignalAnchors: marcador.studioStationSignalAnchors,
    },
  });
  const room = { id: 'main', width: 900, depth: 700 };
  const peca = (id, kind, width, height, extra = {}) => ({
    id, tableId: null, type: kind, label: id, x: 200, y: 200, width, height,
    rotation: 0, zIndex: 0, locked: false, metadata: {},
    appearance: { kind, roomId: 'main', height: 1.2 }, ...extra,
  });
  // A sala exata da captura: quatro moveis de cozinha e a porta de vidro.
  const objects = [
    peca('k-pia', 'kitchen', 180, 78), peca('k-geladeira', 'kitchen', 110, 78),
    peca('k-bancada', 'kitchen', 200, 85), peca('k-pizzaria', 'kitchen', 340, 130),
    peca('porta-vidro', 'door', 110, 20),
  ];
  const stationSignals = {
    kitchen: { value: '1', detail: '1 em preparo, 0 pronto(s)' },
    entrance: { value: '28', detail: '28 lugares livres' },
  };
  const operational = {
    objectSignals: new Map(), stationSignals, viewMode: 'operation',
    telemetry: new Map(), dimmedTableIds: new Set(), pulsingTableIds: new Set(),
  };
  await React.act(async () => root.render(React.createElement(SalonStudioScene, {
    document: { objects, rooms: [room], brightness: 1 }, room, tables: [],
    arcade: { trips: [], guests: { tables: {} } }, editing: false, operational,
    onSelect() {}, onMove() {}, onDragStart() {}, onDragEnd() {}, onSelectStaff() {}, onMoveStaff() {},
    fitKey: 0, zoom: 1, grid: false, labels: true,
  })));

  // 1. NENHUMA pergunta com quatro argumentos. Este e o defeito de hoje.
  assert.ok(perguntas.length >= objects.length, `a cena perguntou ${perguntas.length} vezes`);
  for (const args of perguntas) {
    assert.equal(args.length, 5, `chamada com ${args.length} argumentos: a lista da sala ficou para tras`);
    assert.ok(args[4] instanceof Map, 'o quinto argumento precisa ser o mapa de ancoras da sala');
  }
  // 2. E o mapa e o da sala: uma ancora por familia, a de maior pegada.
  assert.deepEqual(Object.fromEntries(perguntas[0][4]), { 'k-pizzaria': 'kitchen' });

  // 3. O efeito no aplicativo: so a cozinha de pizzaria fala, e a porta cala.
  const falantes = objects.filter(o => marcador.studioOperationalStationSignal(
    o.id, o.appearance.kind, operational.objectSignals, stationSignals, perguntas[0][4]));
  assert.deepEqual(falantes.map(o => o.id), ['k-pizzaria']);

  // 4. E a camada de rotulos reserva UM balao, nao quatro: sem isto as tres
  //    cozinhas caladas ficariam com um balao so de nome — outra poluicao.
  assert.ok(Array.isArray(ancorasDeRotulo), 'a camada de rotulos nao recebeu as caixas');
  assert.deepEqual(ancorasDeRotulo.map(a => a.id), ['k-pizzaria']);
}));
