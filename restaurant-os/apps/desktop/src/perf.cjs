'use strict';

// Desempenho da janela (sobretudo no Mac com chip Intel). Funções puras, testáveis sem Electron.
// Medições que motivaram cada regra: auditoria/desktop-mac-20261004-desempenho/shell.md.

// Mesma chave do painel (apps/web/src/lib/channel-auto-print.js, AUTO_PRINT_ENABLED_KEY). O
// contrato do painel (channel-merchant-contract.test.mjs) trava o nome; mudou lá, muda aqui.
const AUTO_PRINT_STORAGE_KEY = 'mawall.orders.channel-auto-print';
// Argumento que o processo principal acrescenta ao renderer do painel (webPreferences.additionalArguments)
// quando quer saber do interruptor. Sem ele, o preload não observa nada (é o caso do Windows).
const AUTO_PRINT_REPORT_ARGUMENT = '--mawall-report=auto-print';
// A tela de Pedidos é /app/orders (apps/web/src/lib/dashboard-route.js). Só ela monta a consulta
// da impressão automática; em qualquer outra tela não há o que imprimir sozinho.
const ORDERS_PATH = '/app/orders';
// Um quadro a 60 Hz. Um 'resize' que chega antes disso espera o fim do quadro (no máximo 16 ms).
const RELAYOUT_FRAME_MS = 16;
// Mac: a abertura só sai depois que o painel desenha o primeiro quadro após carregar. Medido (2
// núcleos, Mac emulado): o painel termina de carregar (did-finish-load) ~115 ms ANTES de pintar
// qualquer coisa, porque o React ainda está montando; tirar a abertura no did-finish-load mostrava
// esse intervalo como tela vazia entre o logotipo e o painel (auditoria/desktop-mac-20261004-
// desempenho/lisura-casca.md). O script espera um quadro (requestAnimationFrame) e a tarefa
// seguinte, quando o quadro já foi desenhado. Roda num mundo isolado: o painel não o vê.
const FIRST_FRAME_SCRIPT = 'new Promise((resolve) => { requestAnimationFrame(() => { setTimeout(resolve, 0); }); })';
// Mundo isolado só desta espera (o diagnóstico usa o 1081).
const FIRST_FRAME_WORLD_ID = 1082;
// Um painel travado não segura a abertura: depois disso ela sai de qualquer jeito.
const FIRST_FRAME_WAIT_MS = 1000;

/**
 * O painel precisa continuar rodando com a janela escondida? Só quando a impressão automática
 * pode acontecer: tela de Pedidos aberta E o interruptor do aparelho ligado. Em qualquer dúvida
 * de endereço (outra origem, página local, URL inválida), não.
 */
function panelKeepsRunning(url, autoPrintEnabled) {
  if (autoPrintEnabled !== true || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return parsed.protocol === 'https:' && pathname === ORDERS_PATH;
  } catch { return false; }
}

function sameBounds(a, b) {
  return Boolean(a && b) && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * No máximo uma execução por quadro. A primeira chamada depois de um quadro inteiro roda na hora
 * (sem atraso perceptível); as que chegam no meio do quadro viram UMA execução no fim dele.
 * Uma chamada que chega com o quadro já vencido roda na hora e cancela a pendente, então nada
 * depende do temporizador disparar durante o redimensionamento ao vivo.
 */
function createFrameCoalescer(run, { intervalMs = RELAYOUT_FRAME_MS, now = Date.now,
  timers = { setTimeout, clearTimeout } } = {}) {
  let last = Number.NEGATIVE_INFINITY;
  let timer = null;
  const execute = () => {
    if (timer) { timers.clearTimeout(timer); timer = null; }
    last = now();
    run();
  };
  return {
    request() {
      if (now() - last >= intervalMs) {
        execute();
        return;
      }
      if (!timer) timer = timers.setTimeout(() => { timer = null; execute(); }, intervalMs);
    },
    cancel() {
      if (timer) { timers.clearTimeout(timer); timer = null; }
    },
    pending: () => timer !== null,
  };
}

/**
 * Chaves do Chromium para o Mac. Nenhuma no Windows.
 *
 * --process-per-site (todo Mac; modelo de processos do Chromium, switches::kProcessPerSite): um
 * processo por site em vez de um por janela. Junta o que é do mesmo site e da mesma sessão: a
 * barra, a abertura e Dispositivos (as três em mawall-local://desktop) e o service worker do painel
 * com o próprio painel. Medido no Electron 44, 2 núcleos, Mac emulado (lisura-casca.md):
 *  - sem ela, a abertura nascia num processo próprio disputando a CPU com o painel, e o primeiro
 *    quadro do painel saía ~150 ms mais tarde;
 *  - o service worker do painel (instalado no app de verdade) rodava num processo a mais, sem
 *    janela (~120 MB de working set, ~30 MB privados), acordado a cada pedido do painel; com a
 *    chave, roda dentro do painel;
 *  - Dispositivos abria em 391 ms num processo novo; com a chave, 219 ms no processo da barra.
 * O isolamento entre sites continua: o painel (outra sessão e outro site) nunca divide processo
 * com as páginas locais, e um iframe de outro site segue no próprio processo.
 *
 * --force_high_performance_gpu (só Mac com chip Intel), documentada pelo Electron
 * (https://www.electronjs.org/docs/latest/api/command-line-switches): "Force using discrete GPU
 * when there are multiple GPUs available." MacBook Pro 15"/16" Intel (2016-2019) têm a Intel
 * integrada (UHD 630) e uma Radeon.
 * DECISÃO INVERTIDA EM 04/10/2026, PELO DADO REAL DO DONO. A primeira versão desta chave forçava a
 * INTEGRADA (--force_low_power_gpu) para poupar bateria. No MacBook Pro 16" i9 do dono
 * (brave://gpu: Radeon Pro 5500M + UHD 630, a UHD *ACTIVE*), a UHD ia a 93-95% assim que o painel
 * abria e travava ao mexer no mapa, enquanto a Radeon (que já desenha a tela, sobretudo com
 * monitor externo) ficava parada — e o macOS ainda copia cada quadro de uma placa para a outra.
 * O dono pediu o painel "liso" acima de bateria: com duas placas, o app usa a dedicada. Com uma
 * placa só (MacBook Air, Pro 13", Mac com chip Apple) a chave não muda nada. A aceleração por GPU
 * continua ligada.
 */
function chromiumSwitchesFor(platform, arch) {
  if (platform !== 'darwin') return [];
  return [['process-per-site'], ...(arch === 'x64' ? [['force_high_performance_gpu']] : [])];
}

module.exports = { AUTO_PRINT_STORAGE_KEY, AUTO_PRINT_REPORT_ARGUMENT, ORDERS_PATH, RELAYOUT_FRAME_MS,
  FIRST_FRAME_SCRIPT, FIRST_FRAME_WORLD_ID, FIRST_FRAME_WAIT_MS,
  panelKeepsRunning, sameBounds, createFrameCoalescer, chromiumSwitchesFor };
