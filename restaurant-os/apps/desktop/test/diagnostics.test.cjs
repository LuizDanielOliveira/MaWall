'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SAMPLE_MS, FRAME_SAMPLE_MS, DIAGNOSTICS_WORLD_ID, DIAGNOSTICS_COPIED, DIAGNOSTICS_FAILED, PANEL_PROBE,
  panelSection, cpuRows, gpuFacts, formatReport, collectDiagnostics } = require('../src/diagnostics.cjs');

const ORIGIN = 'https://restaurant-os.up.railway.app';

test('only the panel section leaves the computer: no ids, searches or the rest of the address', () => {
  assert.equal(panelSection(`${ORIGIN}/app/orders`), '/app/orders');
  assert.equal(panelSection(`${ORIGIN}/app/orders?customer=Maria&phone=11999990000#x`), '/app/orders');
  assert.equal(panelSection(`${ORIGIN}/app/integrations/7f3c2a/orders`), '/app/integrations');
  assert.equal(panelSection(`${ORIGIN}/app/Clientes`), '/app/…');
  assert.equal(panelSection(`${ORIGIN}/c1a2b3/app`), '/…/app');
  assert.equal(panelSection(`${ORIGIN}/`), '/');
  assert.equal(panelSection('mawall-local://desktop/unavailable.html'), 'página local (unavailable.html)');
  assert.equal(panelSection('http://example.test/a'), 'outra página');
  assert.equal(panelSection('not a url'), 'sem página');
});

test('CPU per process is "% of one core": from cumulative CPU seconds, or percentCPUUsage times the cores', () => {
  const first = [{ pid: 1, type: 'Browser', cpu: { cumulativeCPUUsage: 10, percentCPUUsage: 0 }, memory: { workingSetSize: 150 * 1024 } },
    { pid: 2, type: 'Tab', cpu: { cumulativeCPUUsage: 3, percentCPUUsage: 0 }, memory: { workingSetSize: 300 * 1024 } }];
  const second = [{ pid: 1, type: 'Browser', cpu: { cumulativeCPUUsage: 10.1, percentCPUUsage: 0.1 }, memory: { workingSetSize: 151 * 1024 } },
    { pid: 2, type: 'Tab', cpu: { cumulativeCPUUsage: 5, percentCPUUsage: 2.5 }, memory: { workingSetSize: 310 * 1024 } },
    { pid: 3, type: 'GPU', cpu: { percentCPUUsage: 2 }, memory: { workingSetSize: 200 * 1024 }, serviceName: undefined },
    { pid: 4, type: 'Utility', serviceName: 'network.mojom.NetworkService', cpu: { percentCPUUsage: 0, idleWakeupsPerSecond: 12 },
      memory: { workingSetSize: 50 * 1024 } }];
  const rows = cpuRows(first, second, { elapsedSeconds: 5, cores: 8, labelFor: (pid) => ({ 1: 'Principal', 2: 'Painel' })[pid] ?? null });
  assert.deepEqual(rows.map((row) => [row.label ?? row.type, row.cpu, row.memoryMB]),
    [['Painel', 40, 310], ['GPU', 16, 200], ['Principal', 2, 151], ['Utility', 0, 50]]);
  assert.equal(rows.at(-1).service, 'network.mojom.NetworkService');
  assert.equal(rows.at(-1).wakeups, 12);
  assert.deepEqual(cpuRows(null, null, { elapsedSeconds: 5, cores: 4 }), []);
});

test('GPU facts keep the model, the cards and a short list of renderer details', () => {
  const facts = gpuFacts({ machineModelName: 'MacBookPro', machineModelVersion: '15.2',
    gpuDevice: [{ vendorId: 0x8086, deviceId: 0x3ea5, active: true }, { vendorId: 0x1002, deviceId: 0x67ef, active: false }],
    auxAttributes: { glRenderer: 'Intel(R) Iris(TM) Plus Graphics 655', amdSwitchable: true, someHugeList: [1, 2, 3], hostname: 'x' } });
  assert.equal(facts.model, 'MacBookPro15.2');
  assert.deepEqual(facts.devices, ['8086:3ea5 (ativa)', '1002:67ef']);
  assert.deepEqual(facts.details, ['glRenderer=Intel(R) Iris(TM) Plus Graphics 655', 'amdSwitchable=true']);
  assert.deepEqual(gpuFacts(null), { model: null, devices: [], details: [] });
});

function sampleFacts(overrides = {}) {
  return { generatedAt: '2026-10-04T12:00:00.000Z', version: '0.1.0-beta.5', systemName: 'Mac', electron: '44.4.4',
    chrome: '152.0.0.0', osName: 'macOS', osVersion: '13.6.1', arch: 'x64', rosetta: false, onBattery: true, thermal: 'fair',
    machine: 'MacBookPro15.2', cpuModel: 'Intel(R) Core(TM) i5-8259U CPU @ 2.30GHz', cores: 8, memoryGB: 8,
    display: { width: 1440, height: 900, scaleFactor: 2, frequency: 60, internal: true },
    window: { width: 1440, height: 860, visible: true, focused: true, fullScreen: false, zoomPercent: 100 },
    panel: { section: '/app/orders', visibility: 'visible', framesPerSecond: 58, animations: 12, running: 4, infinite: 2,
      longTasks: 3, longTaskMs: 412, slowFrames: 5, worstFrameMs: 230 },
    background: 'pausado pelo Chromium (impressão automática de Pedidos desligada)',
    gpuStatus: ['gpu_compositing=enabled'], gpu: { model: 'MacBookPro15.2', devices: ['8086:3ea5 (ativa)'], details: [] },
    sampleSeconds: 5, processes: [{ type: 'Tab', label: 'Painel', service: null, cpu: 40, memoryMB: 300, wakeups: 120 },
      { type: 'GPU', label: null, service: 'GPU', cpu: 20, memoryMB: 150, wakeups: 0 },
      { type: 'Utility', label: null, service: 'network.mojom.NetworkService', cpu: 0, memoryMB: 80, wakeups: 0 }],
    totalCpu: 40, totalMemoryMB: 300, ...overrides };
}

test('the report is plain text with the facts support needs, and nothing personal', () => {
  const text = formatReport(sampleFacts());
  assert.match(text, /^MaWall — diagnóstico de desempenho\n/);
  for (const line of ['App: MaWall 0.1.0-beta.5 para Mac · Electron 44.4.4 · Chromium 152.0.0.0',
    'Sistema: macOS 13.6.1 · app x64 · Rosetta: não · na bateria: sim · temperatura: fair',
    'Computador: MacBookPro15.2 · Intel(R) Core(TM) i5-8259U CPU @ 2.30GHz · 8 núcleos lógicos · memória 8 GB',
    'Tela: 1440×900 · escala 2x · 60 Hz · tela do próprio Mac/notebook',
    'Janela: 1440×860 · visível: sim · em foco: sim · tela cheia: não · zoom 100%',
    'Painel: /app/orders · visível · 58 quadros/s entregues em 3 s · animações rodando: 4 (infinitas: 2) de 12',
    'Painel ocupado em 3 s: 3 tarefas longas (412 ms) · 5 quadros lentos (pior: 230 ms)',
    'Painel com a janela escondida: pausado pelo Chromium (impressão automática de Pedidos desligada)',
    'Processos (CPU média em 5 s, 100% = um núcleo inteiro · memória):',
    '  Painel (Tab): 40% · 300 MB · 120 despertares/s', '  GPU: 20% · 150 MB', '  Utility network.mojom.NetworkService: 0% · 80 MB',
    'Total: 40% · 300 MB']) {
    assert.ok(text.includes(`${line}\n`), line);
  }
  const failed = formatReport(sampleFacts({ panel: { section: 'sem página', error: 'painel fechado' }, display: null, window: null,
    thermal: null, onBattery: null }));
  assert.match(failed, /Painel: sem página · medição indisponível \(painel fechado\)/);
  assert.doesNotMatch(failed, /temperatura|na bateria|Tela:|Janela:/);
});

test('collecting measures for 5 s in an isolated world and survives a panel that does not answer', async () => {
  let reads = 0;
  const waits = [];
  const isolated = [];
  const app = {
    getAppMetrics: () => { reads++; return [{ pid: 7, type: 'Tab', cpu: { cumulativeCPUUsage: reads === 1 ? 1 : 3 }, memory: { workingSetSize: 1024 } }]; },
    getGPUFeatureStatus: () => ({ gpu_compositing: 'enabled', webgl: 'enabled' }),
    getGPUInfo: async () => ({ machineModelName: 'MacBookAir', machineModelVersion: '8.2', gpuDevice: [] }),
  };
  let clock = 0;
  const panel = { url: `${ORIGIN}/app/kitchen/x?y=1`, contents: { executeJavaScriptInIsolatedWorld: async (world, scripts) => {
    isolated.push([world, scripts]);
    return { visibility: 'visible', animations: 5, running: 3, infinite: 1, frames: 174 };
  } } };
  const base = { app, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; }, panel, labelFor: (pid) => (pid === 7 ? 'Painel' : null),
    cores: 4, cpuModel: 'Intel i5', memoryGB: 8, osName: 'macOS', osVersion: '13.6', systemName: 'Mac',
    versions: { app: '0.1.0', electron: '44.4.4', chrome: '152' }, arch: 'x64', display: null, window: null, background: null,
    onBattery: false, thermal: 'nominal' };
  const text = await collectDiagnostics(base);
  assert.deepEqual(waits, [SAMPLE_MS]);
  assert.equal(FRAME_SAMPLE_MS, 3000);
  assert.equal(isolated[0][0], DIAGNOSTICS_WORLD_ID);
  assert.equal(isolated[0][1][0].code, PANEL_PROBE);
  assert.match(PANEL_PROBE, /requestAnimationFrame/);
  assert.match(PANEL_PROBE, /getAnimations\(\)/);
  assert.match(PANEL_PROBE, /'longtask'/);
  assert.match(PANEL_PROBE, /'long-animation-frame'/);
  assert.doesNotMatch(text, /Painel ocupado/, 'an answer without the counters prints no busy line');
  assert.match(text, /Painel: \/app\/kitchen · visível · 58 quadros\/s entregues em 3 s · animações rodando: 3 \(infinitas: 1\) de 5/);
  assert.match(text, /  Painel \(Tab\): 40% · 1 MB/);
  assert.match(text, /GPU \(recursos\): gpu_compositing=enabled; webgl=enabled/);
  assert.match(text, /Computador: MacBookAir8\.2/);
  const silent = await collectDiagnostics({ ...base, panel: { url: `${ORIGIN}/`, contents: {
    executeJavaScriptInIsolatedWorld: async () => { throw new Error('gone'); } } } });
  assert.match(silent, /Painel: \/ · medição indisponível \(o painel não respondeu\)/);
  const closed = await collectDiagnostics({ ...base, panel: null, app: { ...app, getGPUInfo: async () => { throw new Error('no'); },
    getGPUFeatureStatus: () => { throw new Error('no'); } } });
  assert.match(closed, /Painel: sem página · medição indisponível \(painel fechado\)/);
  assert.match(closed, /GPU \(recursos\): indisponível/);
});

test('the confirmation and the failure fit in two short lines each (about 50 characters per line at 360–390 px)', () => {
  for (const notice of [DIAGNOSTICS_COPIED, DIAGNOSTICS_FAILED]) {
    assert.ok(notice.message.length <= 50, notice.message);
    assert.ok(notice.detail.length <= 100, notice.detail);
    assert.equal(Object.isFrozen(notice), true);
  }
});
