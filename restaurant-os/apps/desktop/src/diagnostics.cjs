'use strict';

// "Diagnóstico de desempenho" (menu MaWall, Windows e Mac): mede o próprio computador por alguns
// segundos e copia um texto simples para o dono colar na conversa com o suporte. Existe porque
// não temos um Mac com chip Intel para medir: o número tem de vir do Mac de quem usa.
// Sem dado pessoal: nada de nome de usuário, de computador ou de impressora, nada do conteúdo
// da tela e, da página do painel, só a seção (/app/orders), nunca o endereço inteiro.

const SAMPLE_MS = 5000;
const FRAME_SAMPLE_MS = 3000;
// Mundo isolado só da medição: o código não enxerga nem altera as variáveis do painel.
const DIAGNOSTICS_WORLD_ID = 1081;
// Cada aviso cabe em até 2 linhas a 360-390 px (regra do dono).
const DIAGNOSTICS_COPIED = Object.freeze({
  title: 'Diagnóstico de desempenho',
  message: 'Diagnóstico copiado.',
  detail: 'Cole o texto na conversa com o suporte do MaWall.',
});
const DIAGNOSTICS_FAILED = Object.freeze({
  title: 'Diagnóstico de desempenho',
  message: 'Não foi possível gerar o diagnóstico.',
  detail: 'Tente de novo em alguns segundos.',
});

// Quadros por segundo e animações do painel. requestAnimationFrame conta os quadros que o
// Chromium de fato entrega; getAnimations() inclui animações e transições CSS e as da Web
// Animations API (as de JavaScript puro, com requestAnimationFrame, aparecem só nos quadros).
// Tarefas longas (> 50 ms) e quadros lentos (long-animation-frame) no mesmo intervalo mostram
// se o clique demora porque o painel está ocupado.
const PANEL_PROBE = `new Promise((resolve) => {
  let frames = 0;
  let stop = false;
  const tick = () => { if (stop) return; frames += 1; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const slow = { longTasks: 0, longTaskMs: 0, slowFrames: 0, worstFrameMs: 0 };
  const observers = [];
  const watch = (type, take) => {
    try {
      const observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) take(entry); });
      observer.observe({ type });
      observers.push(observer);
    } catch { /* Tipo não suportado: fica 0. */ }
  };
  watch('longtask', (entry) => { slow.longTasks += 1; slow.longTaskMs += entry.duration; });
  watch('long-animation-frame', (entry) => { slow.slowFrames += 1; slow.worstFrameMs = Math.max(slow.worstFrameMs, entry.duration); });
  const all = document.getAnimations();
  const running = all.filter((animation) => animation.playState === 'running');
  const infinite = running.filter((animation) => {
    try { return animation.effect.getComputedTiming().iterations === Infinity; } catch { return false; }
  });
  const facts = { visibility: document.visibilityState, animations: all.length, running: running.length,
    infinite: infinite.length };
  setTimeout(() => {
    stop = true;
    for (const observer of observers) observer.disconnect();
    resolve({ ...facts, frames, longTasks: slow.longTasks, longTaskMs: Math.round(slow.longTaskMs),
      slowFrames: slow.slowFrames, worstFrameMs: Math.round(slow.worstFrameMs) });
  }, ${FRAME_SAMPLE_MS});
})`;

/** Só a seção do painel ("/app/orders"); ids, buscas e o resto do endereço ficam de fora. */
function panelSection(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'mawall-local:') return `página local (${parsed.pathname.replace(/^\//, '')})`;
    if (parsed.protocol !== 'https:') return 'outra página';
    const segments = parsed.pathname.split('/').filter(Boolean).slice(0, 2)
      .map((segment) => (/^[a-z][a-z-]{0,30}$/.test(segment) ? segment : '…'));
    return `/${segments.join('/')}`;
  } catch { return 'sem página'; }
}

function round(value, digits = 1) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * CPU de cada processo entre duas leituras de app.getAppMetrics(). A unidade é "% de um núcleo"
 * (100% = um núcleo inteiro ocupado): sai do cumulativeCPUUsage (segundos de CPU) quando existe;
 * senão do percentCPUUsage, que o Electron divide pelo número de núcleos.
 */
function cpuRows(first, second, { elapsedSeconds, cores, labelFor = () => null }) {
  const before = new Map((Array.isArray(first) ? first : []).map((metric) => [metric?.pid, metric]));
  const rows = (Array.isArray(second) ? second : []).map((metric) => {
    const previous = before.get(metric?.pid);
    const now = metric?.cpu?.cumulativeCPUUsage;
    const then = previous?.cpu?.cumulativeCPUUsage;
    let cpu = null;
    if (previous && Number.isFinite(now) && Number.isFinite(then) && elapsedSeconds > 0) cpu = ((now - then) / elapsedSeconds) * 100;
    else if (Number.isFinite(metric?.cpu?.percentCPUUsage)) cpu = metric.cpu.percentCPUUsage * (cores > 0 ? cores : 1);
    const memoryKB = metric?.memory?.workingSetSize;
    const wakeups = metric?.cpu?.idleWakeupsPerSecond;
    return { type: String(metric?.type ?? '?'), label: labelFor(metric?.pid) ?? null,
      service: typeof metric?.serviceName === 'string' ? metric.serviceName : null,
      cpu: round(Math.max(0, cpu ?? 0)), memoryMB: Number.isFinite(memoryKB) ? Math.round(memoryKB / 1024) : null,
      wakeups: Number.isFinite(wakeups) ? Math.round(wakeups) : null };
  });
  return rows.sort((a, b) => b.cpu - a.cpu);
}

const GPU_DETAIL_KEYS = ['glRenderer', 'glVendor', 'glVersion', 'amdSwitchable', 'optimus', 'displayType',
  'skiaBackendType', 'softwareRendering', 'passthroughCmdDecoder', 'targetCpuBits'];

function gpuFacts(info) {
  if (!info || typeof info !== 'object') return { model: null, devices: [], details: [] };
  const model = [info.machineModelName, info.machineModelVersion].filter((part) => typeof part === 'string' && part).join('');
  const hex = (value) => (Number.isFinite(value) ? value.toString(16).padStart(4, '0') : '?');
  const devices = (Array.isArray(info.gpuDevice) ? info.gpuDevice : []).map((device) =>
    `${hex(device?.vendorId)}:${hex(device?.deviceId)}${device?.active ? ' (ativa)' : ''}`);
  const aux = info.auxAttributes && typeof info.auxAttributes === 'object' ? info.auxAttributes : {};
  const details = GPU_DETAIL_KEYS.filter((key) => ['string', 'number', 'boolean'].includes(typeof aux[key]))
    .map((key) => `${key}=${String(aux[key]).slice(0, 120)}`);
  return { model: model || null, devices, details };
}

function yesNo(value) {
  return value ? 'sim' : 'não';
}

/** Texto final, em linhas curtas, pronto para colar. */
function formatReport(facts) {
  const lines = ['MaWall — diagnóstico de desempenho'];
  lines.push(`Gerado em: ${facts.generatedAt}`);
  lines.push(`App: MaWall ${facts.version} para ${facts.systemName} · Electron ${facts.electron} · Chromium ${facts.chrome}`);
  lines.push(`Sistema: ${facts.osName} ${facts.osVersion} · app ${facts.arch ?? '?'} · Rosetta: ${yesNo(facts.rosetta)}` +
    (facts.onBattery === null ? '' : ` · na bateria: ${yesNo(facts.onBattery)}`) +
    (facts.thermal ? ` · temperatura: ${facts.thermal}` : ''));
  lines.push(`Computador: ${facts.machine ?? 'modelo desconhecido'} · ${facts.cpuModel} · ${facts.cores} núcleos lógicos · ` +
    `memória ${facts.memoryGB} GB`);
  if (facts.display) {
    const d = facts.display;
    lines.push(`Tela: ${d.width}×${d.height} · escala ${d.scaleFactor}x · ${d.frequency ? `${d.frequency} Hz` : 'Hz desconhecido'}` +
      `${d.internal === true ? ' · tela do próprio Mac/notebook' : ''}`);
  }
  if (facts.window) {
    const w = facts.window;
    lines.push(`Janela: ${w.width}×${w.height} · visível: ${yesNo(w.visible)} · em foco: ${yesNo(w.focused)} · ` +
      `tela cheia: ${yesNo(w.fullScreen)} · zoom ${w.zoomPercent}%`);
  }
  const p = facts.panel;
  if (p?.error) lines.push(`Painel: ${p.section} · medição indisponível (${p.error})`);
  else if (p) {
    lines.push(`Painel: ${p.section} · ${p.visibility === 'visible' ? 'visível' : 'oculto'} · ` +
      `${p.framesPerSecond} quadros/s entregues em ${FRAME_SAMPLE_MS / 1000} s · animações rodando: ${p.running} ` +
      `(infinitas: ${p.infinite}) de ${p.animations}`);
    if (Number.isFinite(p.longTasks)) {
      lines.push(`Painel ocupado em ${FRAME_SAMPLE_MS / 1000} s: ${p.longTasks} tarefas longas (${p.longTaskMs} ms) · ` +
        `${p.slowFrames} quadros lentos (pior: ${p.worstFrameMs} ms)`);
    }
  }
  if (facts.background) lines.push(`Painel com a janela escondida: ${facts.background}`);
  lines.push(`GPU (recursos): ${facts.gpuStatus.length ? facts.gpuStatus.join('; ') : 'indisponível'}`);
  lines.push(`GPU (placas): ${facts.gpu.devices.length ? facts.gpu.devices.join(', ') : 'indisponível'}`);
  if (facts.gpu.details.length) lines.push(`GPU (detalhes): ${facts.gpu.details.join('; ')}`);
  lines.push(`Processos (CPU média em ${facts.sampleSeconds} s, 100% = um núcleo inteiro · memória):`);
  for (const row of facts.processes) {
    const service = row.service && row.service !== row.type ? ` ${row.service}` : '';
    const name = row.label ? `${row.label} (${row.type})` : `${row.type}${service}`;
    lines.push(`  ${name}: ${row.cpu}%` + (row.memoryMB === null ? '' : ` · ${row.memoryMB} MB`) +
      (row.wakeups ? ` · ${row.wakeups} despertares/s` : ''));
  }
  lines.push(`Total: ${facts.totalCpu}% · ${facts.totalMemoryMB} MB`);
  return `${lines.join('\n')}\n`;
}

/**
 * Coleta tudo em paralelo (≈5 s) e devolve o texto. `deps` vem do processo principal; cada
 * leitura que falha vira "indisponível" no texto, nunca um erro para quem pediu.
 */
async function collectDiagnostics(deps) {
  const { app, now = Date.now, sleep, panel, labelFor, cores, cpuModel, memoryGB, osName, osVersion, systemName,
    versions, arch, display, window, background, onBattery, thermal } = deps;
  const first = app.getAppMetrics();
  const startedAt = now();
  const framesTask = panel?.contents
    ? Promise.resolve().then(() => panel.contents.executeJavaScriptInIsolatedWorld(DIAGNOSTICS_WORLD_ID, [{ code: PANEL_PROBE }]))
      .then((value) => value, () => ({ error: 'o painel não respondeu' }))
    : Promise.resolve({ error: 'painel fechado' });
  const gpuInfoTask = Promise.resolve().then(() => app.getGPUInfo('basic')).catch(() => null);
  await sleep(SAMPLE_MS);
  const second = app.getAppMetrics();
  const elapsedSeconds = (now() - startedAt) / 1000;
  const [frames, gpuInfo] = await Promise.all([framesTask, gpuInfoTask]);
  let gpuStatus = [];
  try {
    gpuStatus = Object.entries(app.getGPUFeatureStatus() ?? {}).map(([key, value]) => `${key}=${value}`);
  } catch { gpuStatus = []; }
  const processes = cpuRows(first, second, { elapsedSeconds, cores, labelFor });
  const panelFacts = { section: panel ? panelSection(panel.url) : 'sem página' };
  if (frames && typeof frames === 'object' && !frames.error && Number.isFinite(frames.frames)) {
    Object.assign(panelFacts, { visibility: frames.visibility, framesPerSecond: Math.round(frames.frames / (FRAME_SAMPLE_MS / 1000)),
      animations: frames.animations, running: frames.running, infinite: frames.infinite,
      ...(Number.isFinite(frames.longTasks) ? { longTasks: frames.longTasks, longTaskMs: frames.longTaskMs,
        slowFrames: frames.slowFrames, worstFrameMs: frames.worstFrameMs } : {}) });
  } else panelFacts.error = frames?.error ?? 'sem resposta';
  const gpu = gpuFacts(gpuInfo);
  return formatReport({
    generatedAt: new Date(startedAt).toISOString(), version: versions.app, systemName, electron: versions.electron,
    chrome: versions.chrome, osName, osVersion, arch, rosetta: deps.rosetta === true, onBattery, thermal,
    machine: gpu.model, cpuModel, cores, memoryGB, display, window, panel: panelFacts, background, gpuStatus, gpu,
    sampleSeconds: round(elapsedSeconds), processes,
    totalCpu: round(processes.reduce((sum, row) => sum + row.cpu, 0)),
    totalMemoryMB: processes.reduce((sum, row) => sum + (row.memoryMB ?? 0), 0),
  });
}

module.exports = { SAMPLE_MS, FRAME_SAMPLE_MS, DIAGNOSTICS_WORLD_ID, DIAGNOSTICS_COPIED, DIAGNOSTICS_FAILED, PANEL_PROBE,
  panelSection, cpuRows, gpuFacts, formatReport, collectDiagnostics };
