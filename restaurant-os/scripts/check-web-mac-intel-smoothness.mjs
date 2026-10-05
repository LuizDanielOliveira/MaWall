#!/usr/bin/env node
/**
 * LISURA DO PAINEL NUM MAC INTEL — bancada com orcamento (04/10/2026).
 *
 * POR QUE EXISTE. O dono abriu o MaWall num Mac Intel e achou "meio travado":
 * abre devagar, clique/rolagem/troca de tela lentos e o Mac inteiro esquenta.
 * A regua dele e "liso liso liso". Esta bancada transforma essa regua em
 * numeros que REPROVAM: cada tela do painel tem orcamento de trabalho parado,
 * rolagem, clique, troca de tela, abertura fria e memoria, e o comando sai com
 * codigo 1 se qualquer um estourar. Medicao e decisoes em
 * auditoria/desktop-mac-20261004-desempenho/lisura-painel.md.
 *
 * PROXI DECLARADO DO MAC (nao ha Mac aqui). Chrome headless 1440x900 com
 * deviceScaleFactor 2 (Retina: 4x os pixels do gate) e a thread principal do
 * renderer desacelerada 4x pelo CDP. O painel se ve num Mac Intel de verdade:
 * `navigator.platform` "MacIntel" e dicas de cliente macOS + x86, o mesmo
 * caminho que liga o modo leve (lib/power-mode.js) no app de mesa. O app e o
 * bundle de producao (apps/web/dist) servido pelo MESMO preview e com as MESMAS
 * fixtures do gate check-web-browser-quality — importados dele, nunca copiados.
 *
 * Diferencas para o gate, todas de proposito:
 * - sem prefers-reduced-motion (o Mac do dono nao tem);
 * - relogio que ANDA (congelado, um relogio de 1 s nunca re-renderiza e o
 *   ocioso mente para menos), ancorado no instante do gate;
 * - GPU ligada; service worker fora (ele pre-carrega ~500 arquivos na primeira
 *   visita e isso cairia dentro das janelas de ocioso);
 * - TURNO CHEIO: 24 pedidos, 18 comandas na cozinha e 24 entregas (a fixture
 *   do gate tem zero pedidos e duas entregas: lista curta nao mostra o custo de
 *   rolar um turno de verdade);
 * - chip do turno CONECTADO: sem servidor de realtime o gate deixa o chip em
 *   "sincronizando" com um arco girando para sempre; em producao conectada ele
 *   fica parado. A bancada mede o conectado.
 *
 * O QUE SO O MAC RESPONDE: a GPU Intel Iris/UHD, o WindowServer, o Electron
 * com a janela de verdade e a temperatura. O Diagnostico de desempenho do app
 * de mesa (apps/desktop/src/diagnostics.cjs) fecha esses numeros la.
 *
 * Uso (na raiz restaurant-os, com apps/web/dist construido):
 *   pnpm bench:web:mac-intel
 *   node scripts/check-web-mac-intel-smoothness.mjs --screens=pedidos,cozinha
 *     --phases=idle,scroll,click,switch,cold,memory  --memory-minutes=5
 *     --cpu=4  --platform=mac-intel|mac-arm|windows  --theme=light|dark
 *     --out=<arquivo.json>  --report-only (nao reprova)
 *     --arms=rotulo:<dist>;rotulo:<dist>  (compara dists na MESMA rodada,
 *       tela a tela, para a deriva da maquina cair igual em todos)
 *     --reps=5 (cliques por alvo)  --switch-rounds=3  --cold-reps=3
 *     --cold-screens=inicio,pedidos  --idle-ms=10000  --settle-ms=8000
 *     --warm=0 (sem o aquecimento de cache antes das fases)
 *
 * Diagnostico (o que deixa um orcamento vermelho, e por que):
 *   --trace-clicks=1   tempo proprio da thread principal por clique e o
 *                      caminho do toque ate o 1o quadro (troca de tela tambem)
 *   --trace-extra=disabled-by-default-devtools.timeline.invalidationTracking
 *                      por que o estilo sujou (classe, atributo, pseudo)
 *   --selector-stats=1 seletores CSS mais caros do recalculo de estilo
 *   --cpu-profile=1    funcoes mais caras (dist sem minificar: nomes legiveis)
 *   --react-profile=1  componentes que renderizam a cada clique, com a linha
 *                      do tempo dos commits (dist de PERFIL: react-dom/profiling,
 *                      receita em lisura-painel.md)
 *   --trace-cold=1     tarefas longas da abertura fria
 *   --save-traces=<pasta>  guarda cada rastro cru (DevTools > Performance)
 *   --phases=explore   o que rola e o que parece aba numa tela nova
 *   --init=<js> / --eval=<js>  experimento A/B sem rebuild (antes do app /
 *                      depois da tela assentar)
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = Object.fromEntries(
  process.argv.slice(2).map((entry) => {
    const [key, ...rest] = entry.replace(/^--/, "").split("=");
    return [key, rest.length ? rest.join("=") : "1"];
  }),
);
const cpuRate = Number(argv.cpu ?? 4);
const theme = argv.theme ?? "light";
const platform = argv.platform ?? "mac-intel";
const idleMs = Number(argv["idle-ms"] ?? 10_000);
// Os sinais do modo leve pulsam tres vezes e param (o mais longo leva ~7 s).
// "Parado" e o que sobra DEPOIS disso: a tela que o dono deixa aberta.
const settleMs = Number(argv["settle-ms"] ?? 8_000);
const clickReps = Number(argv.reps ?? 5);
const switchRounds = Number(argv["switch-rounds"] ?? 3);
const memoryMinutes = Number(argv["memory-minutes"] ?? 5);
const coldReps = Number(argv["cold-reps"] ?? 3);
const reportOnly = argv["report-only"] === "1";
const reactProfile = argv["react-profile"] === "1";
// --trace-clicks: trace do primeiro e do ultimo clique de cada alvo, com o tempo
// PROPRIO da thread principal por tipo de trabalho (script, estilo, layout,
// pintura...). Responde "o clique e lento por causa de que".
const traceClicks = argv["trace-clicks"] === "1" || argv["selector-stats"] === "1" || argv["cpu-profile"] === "1";
// --selector-stats: nos cliques com trace, os seletores CSS que mais custaram
// no recalculo de estilo (o "Selector stats" do DevTools).
const selectorStats = argv["selector-stats"] === "1";
// --cpu-profile: perfil de JavaScript do primeiro e do ultimo clique de cada
// alvo (tempo proprio por funcao). Num dist sem minificar da nomes legiveis.
const cpuProfile = argv["cpu-profile"] === "1";
const phases = new Set(
  (argv.phases ?? "idle,scroll,click,switch,cold,memory").split(","),
);
const screensFilter = argv.screens ? argv.screens.split(",") : null;
const outFile = resolve(
  argv.out ?? join(tmpdir(), `mawall-mac-intel-smoothness-${Date.now()}.json`),
);
const VIEW = { width: 1440, height: 900, deviceScaleFactor: 2 };

/**
 * O ORCAMENTO. "Liso" no Mac Intel emulado (CPU 4x, Retina). Cada numero e a
 * regua que o dono pediu, nao o que a tela ja fazia.
 */
export const BUDGETS = Object.freeze({
  // Tela parada, depois de assentar: quase nada na thread principal e o
  // compositor no teto pedido pelo dono. O teste de repouso fica sem campo
  // de texto focado: cursor piscando nao pode mascarar redesenho do painel.
  idleMainPct: 1,
  idleFramesPerSec: 1,
  idleInfiniteAnimations: 0,
  // Laco de animacao em JavaScript (framer-motion, requestAnimationFrame) nao
  // aparece em getAnimations(); aparece aqui.
  idleRafPerSec: 1,
  // Rolagem das listas longas: ritmo da thread principal durante o gesto.
  scrollFpsP50: 55,
  scrollLongTaskMs: 50,
  // Clique principal (abrir pedido, gaveta, aba): ate o proximo quadro.
  clickInpP95: 100,
  // Troca de tela pelo trilho: clique ate o primeiro quadro da tela nova.
  // Rodada 3 (04/10/2026): as telas visitadas ficam guardadas, entao a VOLTA
  // a uma delas (revisita) tem teto proprio, mais apertado que a primeira
  // visita, que ainda monta a tela do zero.
  switchInpP95: 100,
  switchFirstPaintRevisitP95: 200,
  switchFirstPaintFirstVisit: 400,
  // Caminho critico explicitamente pedido: Todos os modulos -> Pedidos/Mesas.
  // firstPaint e um proxy rAF+MessageChannel com conteudo visivel; nao prova
  // a apresentacao nativa no Mac. O recibo nao deve chama-lo de pixels reais.
  criticalModuleReadyTurn: 100,
  // Abertura fria do painel logado com os arquivos ja no cache do aparelho.
  coldOpenTbt: 300,
  // 5 min de uso e parada: o heap nao pode crescer mais que isto.
  memoryGrowthPct: 20,
});

/**
 * As telas que o dono usa.
 * - `scroll.targets`: a lista longa que ele rola (o primeiro seletor que rola).
 *   `scroll.prepare`: o clique que leva a vista que rola (a Cozinha em Foco
 *   nao rola por regra do dono; a Grade, com 20 comandas, rola).
 *   `scroll.wheel`: no Salao a roda/trackpad sobre a planta da ZOOM e arrasta
 *   (nao e lista): o gesto vai para o centro da planta, vertical e horizontal.
 * - `clicks`: o clique principal e como desfaze-lo. `tab`: grupo de abas ou
 *   filtros — clica uma aba que nao esta ativa e volta para a ativa (duas
 *   amostras por repeticao).
 */
const SCREENS = [
  {
    id: "login",
    path: "/login",
    ready: ".login-access-form",
    fixture: "login",
  },
  {
    id: "inicio",
    path: "/app/overview",
    ready: "#ros-overview-title",
    scroll: { targets: ["html"] },
    clicks: [{ name: "todos-os-modulos", target: [".ros-rail-modules"], undo: "escape" }],
  },
  {
    id: "pedidos",
    path: "/app/orders",
    ready: ".orders-center .order-row[data-flip-id]",
    scroll: { targets: [".orders-list"] },
    clicks: [
      { name: "abrir-pedido", target: ["button.order-card"], undo: "escape" },
      { name: "filtro-origem", tab: "button.orders-origin-option" },
    ],
  },
  {
    id: "salao",
    path: "/app/floor",
    ready: ".salon-page",
    scroll: { targets: [".salon-live-viewport"], wheel: true },
    clicks: [{ name: "abrir-mesa", target: [".salon-live-table"], undo: "escape" }],
  },
  {
    id: "mesas",
    path: "/app/tables",
    ready: ".table-directory-page .tbl-row .tbl-code",
    clicks: [
      { name: "atender-mesa", target: [".tbl-act.is-primary"], undo: "escape" },
      { name: "filtro-mesas", tab: "button.tbl-chip" },
    ],
  },
  {
    id: "cozinha",
    path: "/app/kitchen",
    ready: ".kds-page-stack .kds-controlbar",
    scroll: {
      prepare: ".kds-view-switch [role=tab][id$='-grid']",
      targets: [".kds-column-scroll", ".kds-pass", ".kds-stage"],
    },
    clicks: [
      { name: "detalhe-comanda", target: [".kds-ticket-details-trigger"], undo: "escape" },
      { name: "trocar-vista", tab: ".kds-view-switch [role=tab]" },
    ],
  },
  {
    id: "entregas",
    path: "/app/delivery",
    ready: ".rd-page article.rd-row .rd-row-code",
    scroll: { targets: [".rd-dock-scroll", ".rd-list"] },
    clicks: [
      { name: "abrir-entrega", target: ["article.rd-row"], undo: "escape" },
      { name: "trocar-aba", tab: "button.rd-tab" },
    ],
  },
  {
    id: "loja",
    path: "/app/settings/storefront",
    ready: ".sfx-shell",
    clicks: [{ name: "trocar-area", tab: "button.sfx-navi" }],
  },
];
// A volta pelo trilho (troca de tela) e a ordem do turno.
const SWITCH_ORDER = ["pedidos", "salao", "cozinha", "entregas", "mesas", "inicio"];

const gate = await import(new URL("./check-web-browser-quality.mjs", import.meta.url).href);
const {
  startCompressedPreview,
  stopPreview,
  availablePort,
  waitForHttp,
  authenticatedQualityFixtureScript,
  loginQualityFixtureScript,
  requestJson,
} = gate;

// ---------------------------------------------------------------- CDP
class Cdp {
  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error("CDP_TIMEOUT")), 15_000);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        ok();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        fail(new Error("CDP_CONNECT_FAILED"));
      });
    });
    return new Cdp(socket);
  }
  constructor(socket) {
    this.socket = socket;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        if (message.error) request.fail(new Error(`${request.method}: ${message.error.message}`));
        else request.ok(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((ok, fail) => {
      this.pending.set(id, { method, ok, fail });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, listener) {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
    return () =>
      this.listeners.set(
        method,
        (this.listeners.get(method) ?? []).filter((entry) => entry !== listener),
      );
  }
  close() {
    try {
      this.socket.close();
    } catch {}
  }
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function evaluate(cdp, expression) {
  const response = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `EVAL: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text}`,
    );
  }
  return response.result.value;
}

// ---------------------------------------------------------------- instrumentacao
function instrumentationScript(readySelector) {
  return `(() => {
  const P = globalThis.__perf = {
    raf: 0, longtasks: [], loafs: [], events: [], lcp: 0, ready: null,
    recording: false, frameTs: [], fetches: 0,
  };
  // Relogio que ANDA, ancorado no mesmo instante do gate.
  const anchor = Date.parse("2026-07-14T12:00:00.000Z");
  const startPerf = performance.now();
  const NativeDate = Date;
  const nowValue = () => anchor + (performance.now() - startPerf);
  class FlowDate extends NativeDate {
    constructor(...args) { super(...(args.length === 0 ? [nowValue()] : args)); }
    static now() { return Math.floor(nowValue()); }
  }
  Object.setPrototypeOf(FlowDate, NativeDate);
  globalThis.Date = FlowDate;
  const nativeRaf = globalThis.requestAnimationFrame.bind(globalThis);
  P.nativeRaf = nativeRaf;
  globalThis.requestAnimationFrame = function (callback) {
    return nativeRaf((stamp) => { P.raf++; return callback(stamp); });
  };
  const observe = (type, options, sink) => {
    try {
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) sink(entry); })
        .observe({ type, buffered: true, ...options });
    } catch {}
  };
  observe("longtask", {}, (entry) => P.longtasks.push({ t: Math.round(entry.startTime), d: Math.round(entry.duration) }));
  observe("long-animation-frame", {}, (entry) => P.loafs.push({
    t: Math.round(entry.startTime), d: Math.round(entry.duration),
    styleLayout: entry.styleAndLayoutStart ? Math.round(entry.startTime + entry.duration - entry.styleAndLayoutStart) : 0,
    scripts: (entry.scripts || []).slice(0, 4).map((s) => ({
      d: Math.round(s.duration), invoker: String(s.invoker || "").slice(0, 80),
      src: String(s.sourceURL || "").split("/").pop() + ":" + s.sourceCharPosition, fn: s.sourceFunctionName,
    })),
  }));
  observe("event", { durationThreshold: 16 }, (entry) => P.events.push({
    t: Math.round(entry.startTime), d: Math.round(entry.duration), n: entry.name, id: entry.interactionId || 0,
    // atraso de entrada | processamento dos ouvintes | apresentacao (estilo,
    // layout, pintura e o que mais rodou antes do quadro)
    delay: Math.round(entry.processingStart - entry.startTime),
    proc: Math.round(entry.processingEnd - entry.processingStart),
  }));
  observe("largest-contentful-paint", {}, (entry) => { P.lcp = Math.round(entry.startTime); });
  const readySelector = ${JSON.stringify(readySelector)};
  if (readySelector) {
    const check = () => {
      if (P.ready === null && document.querySelector(readySelector)) {
        P.ready = Math.round(performance.now());
        mo.disconnect();
      }
    };
    const mo = new MutationObserver(check);
    mo.observe(document, { childList: true, subtree: true });
  }
  P.startFrames = () => {
    P.frameTs = [];
    P.recording = true;
    const loop = (stamp) => { if (!P.recording) return; P.frameTs.push(stamp); nativeRaf(loop); };
    nativeRaf(loop);
  };
  P.stopFrames = () => {
    P.recording = false;
    const deltas = [];
    for (let i = 1; i < P.frameTs.length; i++) deltas.push(P.frameTs[i] - P.frameTs[i - 1]);
    return deltas;
  };
  // Troca de tela: conteudo da fixture real, visivel, seguido de rAF e mensagem.
  // E um proxy do turno de renderizacao; nao prova pixels apresentados pela
  // GPU/WindowServer do Mac. Casca e skeleton nao satisfazem ready.
  P.armSwitch = (selector) => {
    P.cancelSwitch?.();
    P.switchResult = null;
    let t0 = null;
    let frame = null;
    let finished = false;
    const cleanup = () => {
      finished = true;
      mo.disconnect();
      removeEventListener("pointerdown", onDown, true);
      if (frame !== null) cancelAnimationFrame(frame);
    };
    P.cancelSwitch = cleanup;
    const onDown = (event) => {
      if (t0 !== null) return;
      t0 = event.timeStamp;
      frame = nativeRaf(poll);
    };
    addEventListener("pointerdown", onDown, { capture: true, once: true });
    const done = () => {
      nativeRaf(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          P.switchResult = { t0, readyAt: P.switchReadyAt, paintAt: performance.now(),
            kind: "visible-content-render-turn-proxy" };
          channel.port1.close(); channel.port2.close();
        };
        channel.port2.postMessage(0);
      });
    };
    // A tela nova VISIVEL (rodada 3): com as telas visitadas guardadas e
    // ocultas no DOM (SectionSwap), o seletor de uma tela ja visitada existe
    // antes do toque — achar o elemento nao basta, ele tem de aparecer.
    // \`checkVisibility\` e falso dentro de \`display: none\` e de
    // \`content-visibility: hidden\`.
    const seen = () => {
      if (finished || t0 === null) return false;
      const visible = [...document.querySelectorAll(selector)].some(
        (el) => Boolean(el.textContent?.trim()) && (typeof el.checkVisibility !== "function"
          || el.checkVisibility({ opacityProperty: true, visibilityProperty: true })),
      );
      if (visible) {
        P.switchReadyAt = performance.now();
        cleanup();
        done();
        return true;
      }
      return false;
    };
    const mo = new MutationObserver(seen);
    mo.observe(document, { childList: true, subtree: true, attributes: true });
    // Uma animacao CSS pode revelar a opacidade sem mutacao DOM. Sondar so
    // durante a troca evita esperar o proximo tick e evita loop no repouso.
    function poll() {
      frame = null;
      if (!finished && !seen()) frame = nativeRaf(poll);
    }
  };
  // Animacao infinita PERSISTENTE: rodando no comeco E no fim da janela de
  // ocioso (o mesmo objeto). Um pulso de "carregando" que pisca durante uma
  // atualizacao de 15 s nao e a tela trabalhando parada.
  P.markInfinite = () => {
    P.infiniteAtStart = new Set(document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations === Infinity));
  };
  P.persistentInfinite = () => document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations === Infinity && P.infiniteAtStart && P.infiniteAtStart.has(a)).map((a) => {
    const t = a.effect.target;
    return (a.animationName || "") + " @ " + (t instanceof Element ? P.describe(t) + (a.effect.pseudoElement || "") : String(t));
  });
  // O que muda no DOM com a tela parada (quem pede quadro): alvo + tipo.
  P.watchMutations = () => {
    P.mutations = {};
    P.mutationObserver?.disconnect();
    P.mutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        const key = record.type + (record.attributeName ? "[" + record.attributeName + "]" : "") + " " + (target ? P.describe(target) : "?");
        P.mutations[key] = (P.mutations[key] || 0) + 1;
      }
    });
    P.mutationObserver.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  P.stopMutations = () => {
    P.mutationObserver?.disconnect();
    return Object.entries(P.mutations || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => n + "x " + k);
  };
  P.describe = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
    (el.classList && el.classList.length ? "." + [...el.classList].slice(0, 3).join(".") : "");
  P.animations = () => document.getAnimations().map((animation) => {
    const effect = animation.effect;
    const target = effect && effect.target;
    const timing = (effect && effect.getComputedTiming && effect.getComputedTiming()) || {};
    return {
      name: animation.animationName || animation.transitionProperty || animation.id || "",
      play: animation.playState,
      iterations: timing.iterations === Infinity ? "inf" : timing.iterations,
      duration: timing.duration,
      fill: effect?.getTiming?.().fill ?? null,
      currentTime: typeof animation.currentTime === "number" ? animation.currentTime : String(animation.currentTime),
      playbackRate: animation.playbackRate,
      timeline: animation.timeline?.constructor?.name ?? null,
      target: target instanceof Element ? P.describe(target) + ((effect && effect.pseudoElement) || "") : String(target),
    };
  });
})();
//# sourceURL=__lisura-instr.js`;
}

/**
 * --react-profile: QUEM RENDERIZA EM CADA CLIQUE. So funciona num dist de
 * PERFIL (react-dom/profiling, sem minificar; receita em lisura-painel.md):
 * um gancho no lugar do DevTools recebe cada commit e soma, por componente,
 * quantas vezes ele renderizou e o tempo proprio dele. Um fiber renderizou
 * NESTE commit quando o relogio de perfil dele comecou depois do commit
 * anterior (subarvores poupadas mantem o relogio velho) e o componente foi
 * chamado (bandeira PerformedWork; o ancestral que so repassa nao a tem).
 */
function reactProfileHookScript() {
  return `(() => {
  const commits = [];
  globalThis.__reactCommits = commits;
  let lastCommitEnd = 0;
  const nameOf = (fiber) => {
    const type = fiber.type;
    if (!type) return null;
    if (typeof type === "function") return type.displayName || type.name || "Anon";
    if (typeof type === "object") {
      if (type.displayName) return type.displayName;
      if (type.render) return "ForwardRef(" + (type.render.displayName || type.render.name || "") + ")";
      if (type.type) return "Memo(" + (type.type.displayName || type.type.name || "") + ")";
    }
    return null;
  };
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject(renderer) { const id = this.renderers.size + 1; this.renderers.set(id, renderer); return id; },
    checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, setStrictMode() {},
    onCommitFiberRoot(id, root, priority) {
      try {
        const by = {};
        let rendered = 0;
        const stack = [root.current];
        while (stack.length) {
          const fiber = stack.pop();
          // Visitado neste render (relogio novo) E com o componente chamado de
          // verdade (PerformedWork = 1): ancestral que so repassou o trabalho
          // (bailout) tem relogio novo mas nao tem a bandeira.
          if (typeof fiber.actualStartTime === "number" && fiber.actualStartTime >= lastCommitEnd && (fiber.flags & 1) === 1) {
            const name = nameOf(fiber);
            if (name) {
              const entry = (by[name] ??= { n: 0, self: 0 });
              entry.n++;
              entry.self += fiber.selfBaseDuration || 0;
              rendered++;
            }
          }
          if (fiber.child) stack.push(fiber.child);
          if (fiber.sibling) stack.push(fiber.sibling);
        }
        commits.push({ t: performance.now(), priority, total: root.current.actualDuration || 0, rendered, by });
      } catch (error) {
        commits.push({ t: performance.now(), error: String(error) });
      }
      lastCommitEnd = performance.now();
    },
  };
})();
//# sourceURL=__lisura-react.js`;
}

function summarizeCommits(commits) {
  const by = {};
  let total = 0;
  for (const commit of commits) {
    total += commit.total || 0;
    for (const [name, entry] of Object.entries(commit.by ?? {})) {
      const sum = (by[name] ??= { n: 0, self: 0 });
      sum.n += entry.n;
      sum.self += entry.self;
    }
  }
  return {
    commits: commits.length,
    // Cada commit: ms desde o toque, prioridade (1 = sincrono do evento,
    // 3 = normal/transicao), tempo de render e os 3 componentes mais caros.
    timeline: commits.map((c) => `+${Math.round(c.t - (commits.mark ?? c.t))}ms p${c.priority} ${Math.round(c.total)}ms ${Object.entries(c.by ?? {}).sort((a, b) => b[1].self - a[1].self).slice(0, 3).map(([n, e]) => n + "x" + e.n).join(",")}`),
    renderMs: Math.round(total),
    top: Object.entries(by)
      .sort((a, b) => b[1].self - a[1].self)
      .slice(0, 14)
      .map(([name, entry]) => `${name} x${entry.n} ${Math.round(entry.self)}ms`),
  };
}

function fetchCounterScript() {
  return `(() => {
  const P = globalThis.__perf;
  const previous = globalThis.fetch;
  globalThis.fetch = function () { P.fetches++; return previous.apply(this, arguments); };
})();
//# sourceURL=__lisura-fetch.js`;
}

/**
 * TURNO CHEIO. Responde /api/orders, /api/kitchen/tickets e a lista de
 * entregas com um turno de verdade, montado no relogio que anda. So leitura:
 * escrita continua indo para a fixture do gate.
 */
function loadedShiftScript() {
  return `(() => {
  const previous = globalThis.fetch;
  const products = [
    ["quality-product-1", "Risoto de cogumelos", 4890],
    ["quality-product-2", "Peixe grelhado", 5690],
    ["quality-product-3", "Limonada da casa", 1490],
    ["quality-product-4", "Tiramisu", 2290],
  ];
  const station = { id: "quality-station-main", tenantId: "quality-tenant", branchId: "quality-branch", name: "Cozinha principal", type: "KITCHEN", isActive: true, sortOrder: 0, createdAt: "2026-07-01T12:00:00.000Z", updatedAt: "2026-07-01T12:00:00.000Z" };
  const statuses = ["SENT", "IN_PREPARATION", "IN_PREPARATION", "PARTIALLY_READY", "READY", "SENT"];
  const origins = ["IFOOD", "PUBLIC_LINK", "INTERNAL"];
  let cache = null;
  const build = () => {
    if (cache) return cache;
    const now = Date.now();
    const orders = [];
    const tickets = [];
    for (let i = 0; i < 24; i++) {
      const id = "bench-order-" + i;
      const created = new Date(now - (2 + i * 3) * 60000).toISOString();
      const status = statuses[i % statuses.length];
      const origin = origins[i % origins.length];
      const itemStatus = status === "READY" ? "READY" : status === "SENT" ? "SENT" : "IN_PREPARATION";
      const items = [0, 1].map((k) => {
        const p = products[(i + k) % products.length];
        const quantity = 1 + (k % 2);
        return {
          id: id + "-item-" + k, tenantId: "quality-tenant", branchId: "quality-branch", orderId: id,
          productId: p[0], quantity, unitPriceCents: p[2], totalCents: p[2] * quantity, status: itemStatus,
          notes: k === 1 && i % 4 === 0 ? "sem cebola" : null, sentAt: created, createdAt: created, updatedAt: created,
          product: { id: p[0], name: p[1], priceCents: p[2], kitchenStationId: station.id, preparationTimeMinutes: 15 },
          modifiers: [],
        };
      });
      const totalCents = items.reduce((sum, item) => sum + item.totalCents, 0);
      const order = {
        id, tenantId: "quality-tenant", branchId: "quality-branch", tableSessionId: null,
        channel: origin === "INTERNAL" ? "COUNTER" : "DELIVERY", origin, originRef: origin === "IFOOD" ? "ifood-" + i : null,
        code: "B" + String(100 + i), customerName: "Cliente " + (i + 1), subtotalCents: totalCents, totalCents,
        status, sentAt: created, createdAt: created, updatedAt: created, items, kitchenTickets: [],
      };
      orders.push(order);
      if (status !== "READY") {
        const ticketId = "bench-ticket-" + i;
        tickets.push({
          id: ticketId, tenantId: "quality-tenant", branchId: "quality-branch", orderId: id, kitchenStationId: station.id,
          status: status === "SENT" ? "OPEN" : "IN_PREPARATION", priority: 0,
          startedAt: status === "SENT" ? null : created, readyAt: null, deliveredAt: null, createdAt: created, updatedAt: created,
          kitchenStation: station, order: { ...order, items: undefined },
          items: items.map((item) => ({ id: ticketId + "-" + item.id, kitchenTicketId: ticketId, orderItemId: item.id, status: item.status, orderItem: item })),
        });
      }
    }
    cache = { orders, tickets };
    return cache;
  };
  // Entregas: as duas da fixture do gate viram 24, com codigos, enderecos e
  // horarios proprios (a lista do turno, nao a do gate).
  const inflateDeliveries = (payload) => {
    if (!payload || !Array.isArray(payload.deliveries) || payload.deliveries.length === 0) return payload;
    const base = payload.deliveries;
    const deliveries = [];
    for (let i = 0; i < 24; i++) {
      const source = base[i % base.length];
      const dLat = ((i % 6) - 3) * 0.0031;
      const dLng = ((i % 5) - 2) * 0.0037;
      deliveries.push({
        ...source,
        id: i < base.length ? source.id : source.id + "-bench-" + i,
        code: i < base.length ? source.code : "DEL-" + (2000 + i),
        customerName: i < base.length ? source.customerName : "Cliente " + (i + 1),
        lat: typeof source.lat === "number" ? source.lat + dLat : source.lat,
        lng: typeof source.lng === "number" ? source.lng + dLng : source.lng,
        routeSeq: (i % 4) + 1,
      });
    }
    return { ...payload, deliveries };
  };
  const json = (payload) => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }));
  globalThis.fetch = function (input, init) {
    try {
      const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, location.origin);
      const path = url.pathname.slice(url.pathname.startsWith("/api/") ? 4 : 0);
      if (method === "GET" && !url.searchParams.has("connectionPublicId")) {
        if (path === "/orders") {
          const { orders } = build();
          if (url.searchParams.get("pagination") === "cursor") {
            return json({ items: orders, nextCursor: null, hasMore: false, asOf: new Date().toISOString() });
          }
          return json({ data: orders, total: orders.length, page: 1, limit: 50 });
        }
        if (path === "/kitchen/tickets") return json(build().tickets);
        if (path === "/kitchen-stations") return json([station]);
        if (path === "/delivery/overview" || path === "/delivery/map-snapshot") {
          return previous.apply(this, arguments).then(async (response) => {
            if (!response.ok) return response;
            const payload = await response.clone().json().catch(() => null);
            return payload ? json(inflateDeliveries(payload)) : response;
          });
        }
      }
    } catch {}
    return previous.apply(this, arguments);
  };
})();
//# sourceURL=__lisura-loaded.js`;
}

// Producao conectada: chip do turno parado (ver o topo deste arquivo).
const CONNECTED_CHIP_CSS = ".lsc-dot-wrap::before{animation:none!important;opacity:0!important}";

// ---------------------------------------------------------------- trace
async function startTrace(cdp, extra = []) {
  await cdp.send("Tracing.start", {
    transferMode: "ReturnAsStream",
    traceConfig: {
      recordMode: "recordAsMuchAsPossible",
      includedCategories: [
        ...extra,
        "devtools.timeline",
        "disabled-by-default-devtools.timeline.frame",
        "toplevel",
        "viz",
        "cc",
        "__metadata",
      ],
    },
  });
}

async function stopTrace(cdp) {
  const done = new Promise((ok) => {
    const off = cdp.on("Tracing.tracingComplete", (params) => {
      off();
      ok(params);
    });
  });
  await cdp.send("Tracing.end");
  const { stream } = await done;
  let data = "";
  for (;;) {
    const chunk = await cdp.send("IO.read", { handle: stream, size: 4 * 1024 * 1024 });
    data += chunk.base64Encoded ? Buffer.from(chunk.data, "base64").toString("utf8") : chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send("IO.close", { handle: stream });
  // --save-traces=<pasta>: guarda o rastro cru (abre no DevTools > Performance)
  // para olhar o que o resumo da bancada nao mostra.
  if (argv["save-traces"]) {
    savedTraces += 1;
    await writeFile(join(argv["save-traces"], `rastro-${String(savedTraces).padStart(3, "0")}.json`), data).catch(() => {});
  }
  const parsed = JSON.parse(data);
  return Array.isArray(parsed) ? parsed : parsed.traceEvents;
}
let savedTraces = 0;

/** Quadros que a tela realmente desenhou (Display::DrawAndSwap no viz). */
function framesDrawn(events) {
  let drawn = 0;
  let mainFrames = 0;
  const threadName = new Map();
  for (const event of events) {
    if (event.ph === "M" && event.name === "thread_name") threadName.set(`${event.pid}:${event.tid}`, event.args?.name);
  }
  for (const event of events) {
    if (event.ph !== "X") continue;
    if (event.name === "Display::DrawAndSwap") drawn++;
    else if (event.name === "ProxyMain::BeginMainFrame" && threadName.get(`${event.pid}:${event.tid}`) === "CrRendererMain") mainFrames++;
  }
  return { drawn, mainFrames };
}

/**
 * Tempo PROPRIO por nome de evento na thread principal do renderer (o
 * CrRendererMain com mais eventos): cada evento desconta os filhos aninhados.
 */
function topSelectors(events) {
  const by = {};
  for (const event of events) {
    const stats = event.args?.selector_stats?.selector_timings;
    if (!Array.isArray(stats)) continue;
    for (const entry of stats) {
      const key = entry.selector;
      const sum = (by[key] ??= { us: 0, attempts: 0, matches: 0 });
      sum.us += Number(entry["elapsed (us)"] ?? entry.elapsed ?? 0);
      sum.attempts += Number(entry.match_attempts ?? 0);
      sum.matches += Number(entry.match_count ?? 0);
    }
  }
  return Object.entries(by)
    .sort((a, b) => b[1].us - a[1].us)
    .slice(0, 15)
    .map(([selector, v]) => `${Math.round(v.us / 1000)}ms a${v.attempts} m${v.matches} ${selector.slice(0, 140)}`);
}

/**
 * O caminho do toque ate o primeiro quadro: as tarefas da thread principal
 * depois do evento de entrada, ate o primeiro "Paint", com o filho mais caro
 * de cada uma. Responde "o que segurou o quadro do clique".
 */
function clickToPaint(events) {
  const threadName = new Map();
  for (const event of events) {
    if (event.ph === "M" && event.name === "thread_name") threadName.set(`${event.pid}:${event.tid}`, event.args?.name);
  }
  const counts = new Map();
  for (const event of events) {
    const key = `${event.pid}:${event.tid}`;
    if (threadName.get(key) === "CrRendererMain") counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const list = events.filter((e) => e.ph === "X" && typeof e.dur === "number" && `${e.pid}:${e.tid}` === main).sort((a, b) => a.ts - b.ts);
  const input = list.find((e) => e.name === "EventDispatch" && /pointerdown|mousedown/.test(e.args?.data?.type ?? ""));
  if (!input) return ["sem pointerdown no trace"];
  const paint = list.find((e) => e.ts > input.ts && e.name === "Paint");
  const end = paint ? paint.ts + paint.dur : input.ts + 1e6;
  const tasks = list.filter((e) => e.name === "ThreadControllerImpl::RunTask" && e.ts + e.dur >= input.ts && e.ts <= end);
  const out = [`ate o 1o Paint: ${Math.round((end - input.ts) / 1000)} ms`];
  // Com --trace-extra=disabled-by-default-devtools.timeline.invalidationTracking:
  // POR QUE o estilo sujou (classe, atributo, pseudo) entre o toque e o quadro.
  const why = {};
  for (const e of events) {
    if (!/InvalidationTracking/.test(e.name) || e.ts < input.ts - 50000 || e.ts > end) continue;
    const d = e.args?.data ?? {};
    const key = [d.reason, d.changedClass, d.changedAttribute, d.changedPseudo, d.changedId, d.extraData, d.selectors?.[0]?.selector].filter(Boolean).join(" ").slice(0, 120) + " @" + (d.nodeName ?? "?");
    why[key] = (why[key] ?? 0) + 1;
  }
  for (const [key, n] of Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, Number(argv["why-top"] ?? 8))) out.push(`  sujou: ${n}x ${key}`);
  for (const task of tasks) {
    const children = list.filter((e) => e !== task && e.ts >= task.ts && e.ts + e.dur <= task.ts + task.dur && e.dur >= 2000 && e.name !== "ThreadControllerImpl::RunTask");
    const top = children.sort((a, b) => b.dur - a.dur).slice(0, 3).map((e) => `${e.name}${e.args?.data?.type ? "(" + e.args.data.type + ")" : ""}${e.args?.data?.functionName ? "(" + e.args.data.functionName + ")" : ""} ${Math.round(e.dur / 1000)}`);
    if (task.dur >= 3000) out.push(`+${Math.round((task.ts - input.ts) / 1000)}ms ${Math.round(task.dur / 1000)}ms: ${top.join(" | ")}`);
    // Recalculo de estilo FORCADO dentro da tarefa: quantos elementos e quem
    // pediu (pilha JS, com --trace-extra=disabled-by-default-devtools.timeline.stack).
    for (const style of children.filter((e) => e.name === "UpdateLayoutTree" && e.dur >= 5000)) {
      const stack = (style.args?.beginData?.stackTrace ?? []).slice(0, 3).map((frame) => `${frame.functionName || "?"}@${String(frame.url).split("/").pop()}:${frame.lineNumber}`).join(" < ");
      out.push(`    estilo ${Math.round(style.dur / 1000)}ms em +${Math.round((style.ts - input.ts) / 1000)}ms: ${style.args?.elementCount ?? style.args?.endData?.elementCount ?? "?"} elementos${stack ? " por " + stack : ""}`);
    }
  }
  return out;
}

/** --trace-cold: as tarefas longas da abertura, com os filhos mais caros. */
function longTasksOf(events, minUs = 50_000) {
  const threadName = new Map();
  for (const event of events) {
    if (event.ph === "M" && event.name === "thread_name") threadName.set(`${event.pid}:${event.tid}`, event.args?.name);
  }
  const counts = new Map();
  for (const event of events) {
    const key = `${event.pid}:${event.tid}`;
    if (threadName.get(key) === "CrRendererMain") counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const list = events.filter((e) => e.ph === "X" && typeof e.dur === "number" && `${e.pid}:${e.tid}` === main).sort((a, b) => a.ts - b.ts);
  const t0 = list[0]?.ts ?? 0;
  const out = [];
  for (const task of list.filter((e) => e.name === "ThreadControllerImpl::RunTask" && e.dur >= minUs)) {
    const children = list.filter((e) => e !== task && e.ts >= task.ts && e.ts + e.dur <= task.ts + task.dur && e.dur >= 4000 && e.name !== "ThreadControllerImpl::RunTask");
    const top = children.sort((a, b) => b.dur - a.dur).slice(0, 4).map((e) => `${e.name}${e.args?.data?.url ? "(" + String(e.args.data.url).split("/").pop().slice(0, 30) + ")" : ""}${e.args?.data?.functionName ? "(" + e.args.data.functionName + ")" : ""} ${Math.round(e.dur / 1000)}`);
    out.push(`+${Math.round((task.ts - t0) / 1000)}ms ${Math.round(task.dur / 1000)}ms: ${top.join(" | ")}`);
  }
  return out;
}

function mainThreadSelfTime(events) {
  const threadName = new Map();
  for (const event of events) {
    if (event.ph === "M" && event.name === "thread_name") threadName.set(`${event.pid}:${event.tid}`, event.args?.name);
  }
  const counts = new Map();
  for (const event of events) {
    const key = `${event.pid}:${event.tid}`;
    if (threadName.get(key) === "CrRendererMain") counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const list = events
    .filter((e) => e.ph === "X" && typeof e.dur === "number" && `${e.pid}:${e.tid}` === main)
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const self = {};
  const stack = [];
  for (const event of list) {
    while (stack.length && stack.at(-1).end <= event.ts) stack.pop();
    if (stack.length) stack.at(-1).childDur += event.dur;
    stack.push({ event, end: event.ts + event.dur, childDur: 0 });
    // O desconto dos filhos so fecha quando o evento sai da pilha: acumula
    // num objeto que a saida le no fim.
    event.__node = stack.at(-1);
  }
  for (const event of list) {
    const ms = Math.max(0, event.dur - event.__node.childDur) / 1000;
    self[event.name] = (self[event.name] ?? 0) + ms;
  }
  return Object.entries(self)
    .sort((a, b) => b[1] - a[1])
    .filter(([, ms]) => ms >= 2)
    .slice(0, 12)
    .map(([name, ms]) => `${name} ${Math.round(ms)}ms`);
}

// ---------------------------------------------------------------- utilidades
async function metrics(cdp) {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

const percentile = (values, q) => {
  const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  return list[Math.min(list.length - 1, Math.ceil(q * list.length) - 1)];
};
const median = (values) => percentile(values, 0.5);
const round1 = (value) => (value === null || value === undefined ? value : Math.round(value * 10) / 10);

async function clickAt(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function pressEscape(cdp) {
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
}

/** O primeiro elemento visivel e clicavel (o centro dele e ele mesmo). */
async function locate(cdp, selectors, { skip = 0, exclude = null } = {}) {
  return evaluate(
    cdp,
    `(() => {
      let skipped = 0;
      for (const selector of ${JSON.stringify(selectors)}) {
        for (const el of document.querySelectorAll(selector)) {
          if (${JSON.stringify(exclude)} && el.matches(${JSON.stringify(exclude ?? "")})) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!hit || !(el === hit || el.contains(hit))) continue;
          if (skipped++ < ${skip}) continue;
          return { selector, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), el: __perf.describe(el) };
        }
      }
      return null;
    })()`,
  );
}

function launchChrome(port, profile) {
  const exe =
    process.env.CHROME_BIN ??
    (process.platform === "win32"
      ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
      : "/usr/bin/google-chrome");
  const args = [
    "--headless=new",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--no-first-run",
    "--metrics-recording-only",
    `--window-size=${VIEW.width},${VIEW.height}`,
    "--enable-gpu",
    "--ignore-gpu-blocklist",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "about:blank",
  ];
  return spawn(exe, args, { stdio: ["ignore", "ignore", "ignore"], windowsHide: true });
}

async function openBrowser(profile) {
  const port = await availablePort();
  const child = launchChrome(port, profile);
  const http = `http://127.0.0.1:${port}`;
  let version = null;
  for (let i = 0; i < 150 && !version; i++) {
    try {
      version = await requestJson(`${http}/json/version`);
    } catch {
      await sleep(200);
    }
  }
  if (!version) {
    child.kill();
    throw new Error("Chrome nao respondeu ao CDP");
  }
  return { child, http, version };
}

async function closeBrowser(browser) {
  try {
    const cdp = await Cdp.connect(browser.version.webSocketDebuggerUrl);
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();
  } catch {}
  await new Promise((ok) => {
    if (browser.child.exitCode !== null) return ok();
    const timer = setTimeout(() => {
      browser.child.kill();
      ok();
    }, 5_000);
    browser.child.once("exit", () => {
      clearTimeout(timer);
      ok();
    });
  });
}

/** Uma aba nova, ja com o Mac, a CPU, a tela e as fixtures do caso. */
/*
 * CACHE LIGADO, COMO NO APP DE MESA. O painel no Electron abre com os arquivos
 * imutaveis e o cache de codigo do V8 ja no disco (o dono abre todo dia). Medir
 * clique e troca de tela com cache desligado cobraria rede e compilacao fria
 * em toda aba — custo de primeira instalacao, nao de uso (a abertura de
 * primeira visita e a do panel-bench.mjs da passada 1, com cache desligado).
 */
async function openTab(browser, screen, { cacheDisabled = false } = {}) {
  const target = await requestJson(`${browser.http}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" });
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  cdp.targetId = target.id;
  cdp.browser = browser;
  await Promise.all([
    cdp.send("Page.enable"),
    cdp.send("Runtime.enable"),
    cdp.send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => cdp.send("Performance.enable")),
    cdp.send("Network.enable"),
  ]);
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  await cdp.send("Network.setCacheDisabled", { cacheDisabled });
  await cdp.send("Network.setBlockedURLs", { urls: ["*/sw.js", "*/registerSW.js"] });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-reduced-motion", value: "no-preference" },
      { name: "prefers-color-scheme", value: theme },
    ],
  });
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: VIEW.width,
    height: VIEW.height,
    deviceScaleFactor: VIEW.deviceScaleFactor,
    mobile: false,
    screenWidth: VIEW.width,
    screenHeight: VIEW.height,
  });
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  if (cpuRate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  if (platform === "mac-intel" || platform === "mac-arm") {
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
      platform: "MacIntel",
      userAgentMetadata: {
        brands: [{ brand: "Chromium", version: "152" }],
        fullVersion: "152.0.0.0",
        platform: "macOS",
        platformVersion: "13.6.0",
        architecture: platform === "mac-intel" ? "x86" : "arm",
        model: "",
        mobile: false,
        bitness: "64",
      },
    });
  }
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: instrumentationScript(screen.ready) });
  if (reactProfile) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: reactProfileHookScript() });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `try {
      localStorage.setItem("ros-theme", ${JSON.stringify(theme)});
      sessionStorage.setItem("ros-quality-audit", "realtime-off");
      sessionStorage.setItem("ros-quality-storefront", "ready");
    } catch {}
    (() => {
      const style = () => {
        const tag = document.createElement("style");
        tag.dataset.lisura = "connected-chip";
        tag.textContent = ${JSON.stringify(CONNECTED_CHIP_CSS)};
        (document.head || document.documentElement).appendChild(tag);
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", style, { once: true });
      else style();
    })();`,
  });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: screen.fixture === "login" ? loginQualityFixtureScript() : authenticatedQualityFixtureScript(),
  });
  if (screen.fixture !== "login") {
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: loadedShiftScript() });
  }
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: fetchCounterScript() });
  // --init=<arquivo.js>: experimento A/B sem rebuild (roda antes do app).
  if (argv.init) {
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: (await import("node:fs")).readFileSync(argv.init, "utf8"),
    });
  }
  return cdp;
}

async function closeTab(cdp) {
  try {
    const response = await fetch(`${cdp.browser.http}/json/close/${cdp.targetId}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`TAB_CLOSE_HTTP_${response.status}:${cdp.targetId}`);
    // Ausencia so e prova apos uma lista HTTP/JSON valida. Erro, schema
    // invalido ou alvo ainda presente nao podem liberar a proxima medicao.
    const deadline = Date.now() + 5_000;
    let closed = false;
    for (let i = 0; i < 50 && Date.now() < deadline; i++) {
      const open = await requestJson(`${cdp.browser.http}/json/list`, {
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      if (!Array.isArray(open) || !open.every((entry) => entry && typeof entry.id === "string")) {
        throw new Error(`TAB_CLOSE_INVALID_TARGET_LIST:${cdp.targetId}`);
      }
      if (!open.some((entry) => entry.id === cdp.targetId)) {
        closed = true;
        break;
      }
      await sleep(Math.min(100, Math.max(0, deadline - Date.now())));
    }
    if (!closed) throw new Error(`TAB_CLOSE_TIMEOUT:${cdp.targetId}`);
    await sleep(500);
  } catch (error) {
    throw new Error(`TAB_CLOSE_FAILED:${cdp.targetId}: ${error?.message ?? String(error)}`, { cause: error });
  } finally {
    cdp.close();
  }
}

async function waitReady(cdp, timeoutMs = 45_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ready = await evaluate(cdp, "globalThis.__perf ? __perf.ready : null").catch(() => null);
    if (ready !== null && ready !== undefined) return ready;
    await sleep(100);
  }
  return null;
}

async function waitFetchQuiet(cdp, quietMs = 1500, maxMs = 15_000) {
  const started = Date.now();
  let last = -1;
  let since = Date.now();
  while (Date.now() - started < maxMs) {
    const count = await evaluate(cdp, "__perf.fetches");
    if (count !== last) {
      last = count;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) return;
    await sleep(250);
  }
}

async function openScreen(browser, screen, previewUrl, options) {
  const cdp = await openTab(browser, screen, options);
  await cdp.send("Page.navigate", { url: `${previewUrl}${screen.path}` });
  const readyMs = await waitReady(cdp);
  if (readyMs === null) {
    await closeTab(cdp);
    throw new Error(`${screen.id}: a tela nunca ficou pronta (${screen.ready})`);
  }
  await waitFetchQuiet(cdp);
  return { cdp, readyMs };
}

// ---------------------------------------------------------------- fases
async function idlePhase(cdp) {
  await sleep(settleMs);
  const animationInventoryAtStart = await evaluate(cdp, "__perf.animations()");
  const mark = await evaluate(cdp, "(__perf.markInfinite(), __perf.watchMutations(), { raf: __perf.raf, now: performance.now() })");
  const before = await metrics(cdp);
  await startTrace(cdp);
  const started = Date.now();
  await sleep(idleMs);
  const events = await stopTrace(cdp);
  const windowMs = Date.now() - started;
  const after = await metrics(cdp);
  const end = await evaluate(cdp, "({ raf: __perf.raf, now: performance.now() })");
  const animations = await evaluate(cdp, "__perf.animations()");
  const infinite = animations.filter((a) => a.play === "running" && a.iterations === "inf");
  const persistent = await evaluate(cdp, "__perf.persistentInfinite()");
  const mutations = await evaluate(cdp, "__perf.stopMutations()");
  const frames = framesDrawn(events);
  const taskMs = ((after.TaskDuration ?? 0) - (before.TaskDuration ?? 0)) * 1000;
  return {
    windowMs,
    mainPct: round1((taskMs * 100) / windowMs),
    framesPerSec: round1((frames.drawn * 1000) / windowMs),
    mainFramesPerSec: round1((frames.mainFrames * 1000) / windowMs),
    rafPerSec: round1(((end.raf - mark.raf) * 1000) / (end.now - mark.now)),
    styleRecalcs: (after.RecalcStyleCount ?? 0) - (before.RecalcStyleCount ?? 0),
    layouts: (after.LayoutCount ?? 0) - (before.LayoutCount ?? 0),
    infiniteAnimations: persistent.length,
    infiniteNames: [...new Set(persistent)].slice(0, 8),
    mutations,
    infiniteAtEnd: infinite.length,
    infiniteAtEndNames: [...new Set(infinite.map((a) => `${a.name} @ ${a.target}`))].slice(0, 8),
    animationInventoryAtStart,
    animationInventoryAtEnd: animations,
  };
}

async function findScroller(cdp, selectors) {
  return evaluate(
    cdp,
    `(() => {
      const fits = (el) => {
        const cs = getComputedStyle(el);
        if (!/(auto|scroll)/.test(cs.overflowY) && el !== document.scrollingElement) return null;
        const room = el.scrollHeight - el.clientHeight;
        if (room < 120) return null;
        const r = el.getBoundingClientRect();
        const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
        if (r.width < 160 || bottom - top < 120) return null;
        return { room, x: Math.round(r.left + r.width / 2), y: Math.round((top + bottom) / 2) };
      };
      for (const selector of ${JSON.stringify(selectors)}) {
        for (const el of document.querySelectorAll(selector)) {
          // O proprio seletor ou o primeiro ancestral/descendente que rola.
          const candidates = [el, ...el.querySelectorAll("*")];
          for (let node = el.parentElement; node; node = node.parentElement) candidates.push(node);
          for (const candidate of candidates) {
            const spot = fits(candidate);
            if (spot) return { selector, el: __perf.describe(candidate), ...spot };
          }
        }
      }
      const doc = document.scrollingElement;
      const room = doc.scrollHeight - doc.clientHeight;
      if (room >= 120) return { selector: "document", el: "document", room, x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) };
      return null;
    })()`,
  );
}

async function scrollPhase(cdp, screen) {
  if (!screen.scroll) return null;
  const config = screen.scroll;
  if (config.prepare) {
    const tab = await locate(cdp, [config.prepare]);
    if (tab) {
      await clickAt(cdp, tab.x, tab.y);
      await sleep(1500);
    }
  }
  let target;
  if (config.wheel) {
    const spot = await locate(cdp, config.targets);
    target = spot ? { ...spot, room: 600, wheel: true } : null;
  } else {
    target = await findScroller(cdp, config.targets);
  }
  if (!target) return { skipped: "nenhuma lista rolavel", tried: config.targets };
  const distance = Math.min(1800, target.room);
  const mark = await evaluate(cdp, "performance.now()");
  await evaluate(cdp, "__perf.startFrames()");
  const gesture = (extra) =>
    cdp.send("Input.synthesizeScrollGesture", {
      x: target.x,
      y: target.y,
      speed: 1400,
      gestureSourceType: "mouse",
      ...extra,
    });
  await gesture({ yDistance: -distance });
  await gesture({ yDistance: distance });
  // Na planta do Salao o gesto horizontal arrasta (o vertical da zoom).
  if (target.wheel) {
    await gesture({ xDistance: -distance });
    await gesture({ xDistance: distance });
  }
  const deltas = await evaluate(cdp, "__perf.stopFrames()");
  await sleep(300);
  const longtasks = await evaluate(cdp, `__perf.longtasks.filter((e) => e.t >= ${mark})`);
  const loafs = await evaluate(cdp, `__perf.loafs.filter((e) => e.t >= ${mark}).sort((a, b) => b.d - a.d).slice(0, 2)`);
  const sorted = [...deltas].sort((a, b) => a - b);
  const p50Delta = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  const p95Delta = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : null;
  return {
    target,
    distance,
    frames: deltas.length,
    fpsP50: p50Delta ? round1(1000 / p50Delta) : 0,
    fpsP5: p95Delta ? round1(1000 / p95Delta) : 0,
    worstFrameMs: Math.round(sorted.at(-1) ?? 0),
    longTaskMaxMs: Math.max(0, ...longtasks.map((e) => e.d)),
    longTasks: longtasks.length,
    loafTop: loafs,
  };
}

async function explorePhase(cdp) {
  return evaluate(
    cdp,
    `(() => {
      const scrollers = [];
      for (const el of document.querySelectorAll("*")) {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (r.width < 80 || r.height < 60) continue;
        const roomY = el.scrollHeight - el.clientHeight;
        const roomX = el.scrollWidth - el.clientWidth;
        if ((/(auto|scroll)/.test(cs.overflowY) && roomY > 20) || (/(auto|scroll)/.test(cs.overflowX) && roomX > 20)) {
          scrollers.push({ el: __perf.describe(el), roomY, roomX, rect: [r.x, r.y, r.width, r.height].map(Math.round), children: el.children.length });
        }
      }
      const doc = document.scrollingElement;
      const tabs = [...document.querySelectorAll("[role=tab], [aria-pressed], [aria-selected]")].slice(0, 30).map((el) => ({ el: __perf.describe(el), text: (el.textContent || "").trim().slice(0, 30) }));
      return { docRoom: doc.scrollHeight - doc.clientHeight, scrollers, tabs };
    })()`,
  );
}

async function interactionSince(cdp, mark) {
  return evaluate(
    cdp,
    `(() => {
      const events = __perf.events.filter((e) => e.t >= ${mark} && e.id);
      const byId = {};
      let worst = null;
      for (const e of events) {
        byId[e.id] = Math.max(byId[e.id] || 0, e.d);
        if (!worst || e.d > worst.d || (e.d === worst.d && e.proc > worst.proc)) worst = e;
      }
      const split = worst ? worst.n + " " + worst.delay + "+" + worst.proc + "+" + Math.max(0, worst.d - worst.delay - worst.proc) : null;
      const loafs = __perf.loafs.filter((e) => e.t >= ${mark}).sort((a, b) => b.d - a.d).slice(0, 2);
      // Arquivos que o clique foi buscar (chunk ou folha sob demanda): custo de
      // primeira vez que um aquecimento ocioso pode tirar do clique.
      const loaded = performance.getEntriesByType("resource").filter((r) => r.startTime >= ${mark} && /.(js|css)$/.test(r.name.split("?")[0])).map((r) => r.name.split("/").pop());
      return { inp: Math.max(0, ...Object.values(byId)), split, loafs, loaded };
    })()`,
  ).then(async (result) => ({ ...result, react: await commitsSince(cdp, mark) }));
}

/** Num grupo de abas: a ativa e a primeira visivel que nao esta ativa. */
async function locateTabs(cdp, selector) {
  return evaluate(
    cdp,
    `(() => {
      const visible = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return false;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return Boolean(hit && (el === hit || el.contains(hit)));
      });
      const isActive = (el) => el.matches('[aria-selected="true"], [aria-pressed="true"], [aria-current="page"], .is-active, .is-on');
      const active = visible.find(isActive);
      const other = visible.find((el) => !isActive(el));
      const spot = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), el: __perf.describe(el), text: (el.textContent || "").trim().slice(0, 24) }; };
      if (active && other) return { active: spot(active), other: spot(other) };
      // Filtro que liga e desliga (nenhum ativo): o mesmo chip, duas vezes.
      return visible[0] ? { active: spot(visible[0]), other: spot(visible[0]), toggle: true } : null;
    })()`,
  );
}

function summarizeProfile(profile, windowStartUs = 0, windowEndUs = Infinity) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parentOf = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parentOf.set(child, node.id);
  const self = new Map();
  let t = profile.startTime;
  for (let i = 0; i < profile.samples.length; i++) {
    t += profile.timeDeltas[i];
    if (t < windowStartUs || t > windowEndUs) continue;
    const node = byId.get(profile.samples[i]);
    const frame = node.callFrame;
    // Funcao nativa (sem arquivo, ex.: getBoundingClientRect) leva o nome de
    // quem a chamou: e ali que o layout forcado nasce.
    const name = (n) => n ? `${n.callFrame.functionName || "(anon)"} ${String(n.callFrame.url).split("/").pop()}:${n.callFrame.lineNumber + 1}` : "?";
    let key = name(node);
    if (!frame.url && parentOf.has(node.id)) {
      const parent = byId.get(parentOf.get(node.id));
      const grand = parent && parentOf.has(parent.id) ? byId.get(parentOf.get(parent.id)) : null;
      key += ` <- ${name(parent)} <- ${name(grand)}`;
    }
    self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i + 1] ?? profile.timeDeltas[i]));
  }
  return [...self.entries()]
    .filter(([key]) => !/^((idle|program|root))/.test(key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 18)
    .map(([key, us]) => `${Math.round(us / 1000)}ms ${key}`);
}

async function measureClick(cdp, x, y, { trace = false } = {}) {
  const mark = await evaluate(cdp, "performance.now()");
  const profiling = cpuProfile && trace;
  if (profiling) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  } else if (trace) {
    // --trace-extra=cat1,cat2: categorias a mais (ex.: v8 para compilacao).
    const extra = [...(selectorStats ? ["disabled-by-default-blink.debug"] : []), ...(argv["trace-extra"] ? argv["trace-extra"].split(",") : [])];
    await startTrace(cdp, extra);
  }
  await clickAt(cdp, x, y);
  await sleep(900);
  if (profiling) {
    const { profile } = await cdp.send("Profiler.stop");
    const result = await interactionSince(cdp, mark);
    return { ...result, selfTime: summarizeProfile(profile) };
  }
  const events = trace ? await stopTrace(cdp) : null;
  const result = await interactionSince(cdp, mark);
  if (!events) return result;
  return { ...result, toPaint: clickToPaint(events), selfTime: mainThreadSelfTime(events), ...(selectorStats ? { selectors: topSelectors(events) } : {}) };
}

async function commitsSince(cdp, mark) {
  if (!reactProfile) return null;
  const commits = await evaluate(cdp, `(globalThis.__reactCommits || []).filter((c) => c.t >= ${mark})`);
  commits.mark = mark;
  return summarizeCommits(commits);
}

async function clickPhase(cdp, screen) {
  if (!screen.clicks) return null;
  const out = {};
  for (const click of screen.clicks) {
    const samples = [];
    let worstLoaf = null;
    let error = null;
    const reactRuns = [];
    const traces = [];
    let loadedFiles = null;
    const splits = [];
    const keepWorst = (result) => {
      samples.push(result.inp);
      splits.push(result.split);
      if (result.react) reactRuns.push(result.react);
      if (result.selfTime) traces.push({ inp: result.inp, toPaint: result.toPaint, selfTime: result.selfTime, ...(result.selectors ? { selectors: result.selectors } : {}) });
      for (const name of result.loaded ?? []) (loadedFiles ??= new Set()).add(name);
      if (result.loafs[0] && (!worstLoaf || result.loafs[0].d > worstLoaf.d)) worstLoaf = result.loafs[0];
    };
    for (let rep = 0; rep < clickReps; rep++) {
      if (click.tab) {
        const tabs = await locateTabs(cdp, click.tab);
        if (!tabs) {
          error = `grupo de abas sem ativa/inativa visivel: ${click.tab}`;
          break;
        }
        const trace = traceClicks && (rep === 0 || rep === clickReps - 1);
        keepWorst(await measureClick(cdp, tabs.other.x, tabs.other.y, { trace }));
        await sleep(500);
        keepWorst(await measureClick(cdp, tabs.active.x, tabs.active.y, { trace }));
        await sleep(500);
        continue;
      }
      const spot = await locate(cdp, click.target);
      if (!spot) {
        error = `alvo nao visivel: ${click.target.join(", ")}`;
        break;
      }
      keepWorst(await measureClick(cdp, spot.x, spot.y, { trace: traceClicks && (rep === 0 || rep === clickReps - 1) }));
      if (click.undo === "escape") await pressEscape(cdp);
      await sleep(700);
    }
    out[click.name] = {
      samples,
      first: samples[0] ?? null,
      p95: percentile(samples, 0.95),
      worstLoaf,
      ...(reactRuns.length ? { react: reactRuns } : {}),
      ...(traces.length ? { traces } : {}),
      ...(loadedFiles ? { loaded: [...loadedFiles] } : {}),
      splits,
      ...(error ? { error } : {}),
    };
  }
  return out;
}

/**
 * A TELA GUARDADA NAO E ALCANCAVEL (rodada 3). Oculta, ela nao pode aparecer,
 * receber foco (nem por `focus()`, nem pelo Tab) ou ser lida pelo leitor de
 * tela. Prova no navegador de verdade, nao no jsdom.
 */
async function keptSectionsProbe(cdp) {
  const dom = await evaluate(
    cdp,
    `(() => {
      const frames = [...document.querySelectorAll('[data-section-kept="hidden"]')];
      const focusables = frames.flatMap((frame) => [...frame.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]);
      const before = document.activeElement;
      let focused = 0;
      for (const el of focusables.slice(0, 80)) {
        el.focus({ preventScroll: true });
        if (document.activeElement === el) focused += 1;
      }
      before?.focus?.({ preventScroll: true });
      const visible = focusables.filter((el) => typeof el.checkVisibility !== "function"
        || el.checkVisibility({ opacityProperty: true, visibilityProperty: true })).length;
      const boxes = frames.map((frame) => { const r = frame.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
      return { frames: frames.length, focusables: focusables.length, focused, visible, boxes };
    })()`,
  );
  // Tab percorre a pagina inteira: nenhum passo pode cair numa tela guardada.
  let tabIntoHidden = 0;
  for (let i = 0; i < 60; i++) {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    if (await evaluate(cdp, `Boolean(document.activeElement?.closest('[data-section-kept="hidden"]'))`)) tabIntoHidden += 1;
  }
  // Leitor de tela: o no de acessibilidade do primeiro botao guardado.
  let ax = null;
  const handle = await cdp.send("Runtime.evaluate", {
    expression: `document.querySelector('[data-section-kept="hidden"] button')`,
  });
  if (handle.result?.objectId) {
    await cdp.send("Accessibility.enable").catch(() => {});
    const tree = await cdp.send("Accessibility.getPartialAXTree", { objectId: handle.result.objectId, fetchRelatives: false });
    const node = tree.nodes?.[0];
    ax = node ? { ignored: node.ignored, reasons: (node.ignoredReasons ?? []).map((r) => r.name) } : null;
  }
  return { ...dom, tabIntoHidden, ax };
}

async function switchPhase(browser, previewUrl, keptReport = null) {
  const start = SCREENS.find((s) => s.id === "inicio");
  const { cdp } = await openScreen(browser, start, previewUrl);
  const steps = {};
  try {
    await sleep(2000);
    for (let round = 0; round < switchRounds; round++) {
      for (const id of SWITCH_ORDER) {
        const screen = SCREENS.find((s) => s.id === id);
        let link = await locate(cdp, [`a.ros-rail-link[href="${screen.path}"]`]);
        const entry = (steps[id] ??= { firstPaint: [], inp: [], errors: [] });
        // Fora do trilho (Pedidos e Mesas no perfil da fixture): o caminho do
        // dono e "Todos os modulos" -> o modulo. Mede so o clique no modulo.
        if (!link) {
          const modules = await locate(cdp, [".ros-rail-modules"]);
          if (modules) {
            await clickAt(cdp, modules.x, modules.y);
            await sleep(900);
            link = await locate(cdp, [`#ros-modules-center a[href="${screen.path}"]`, `[role=dialog] a[href="${screen.path}"]`, `a[href="${screen.path}"]`]);
            entry.via = "todos-os-modulos";
          }
        }
        if (!link) {
          entry.errors.push("sem link visivel para a tela");
          await pressEscape(cdp);
          continue;
        }
        (entry.before ??= []).push(await evaluate(cdp, `(() => {
          const targets = [...document.querySelectorAll(${JSON.stringify(screen.ready)})];
          return {
            round: ${round},
            existingTarget: targets.length > 0,
            hiddenByKept: targets.some((target) => Boolean(target.closest('[data-section-kept="hidden"]'))),
          };
        })()`));
        const mark = await evaluate(cdp, "performance.now()");
        await evaluate(cdp, `__perf.armSwitch(${JSON.stringify(screen.ready)})`);
        // --trace-clicks: a segunda volta (tela ja visitada) com o tempo
        // proprio da thread principal do toque ate o quadro da tela nova.
        const tracing = traceClicks && round === 1;
        if (tracing) await startTrace(cdp, argv["trace-extra"] ? argv["trace-extra"].split(",") : []);
        await clickAt(cdp, link.x, link.y);
        let result = null;
        const started = Date.now();
        while (!result && Date.now() - started < 15_000) {
          await sleep(50);
          result = await evaluate(cdp, "__perf.switchResult");
        }
        if (tracing) {
          const traceEvents = await stopTrace(cdp);
          entry.selfTime = mainThreadSelfTime(traceEvents);
          entry.toPaint = clickToPaint(traceEvents);
        }
        await sleep(600);
        const interaction = await interactionSince(cdp, mark);
        if (!result || result.t0 === null) {
          entry.errors.push("a tela nova nao apareceu em 15 s");
        } else {
          entry.firstPaint.push(Math.round(result.paintAt - result.t0));
          // Primeira visita (volta 0) e revisita (voltas seguintes) tem tetos
          // diferentes desde a rodada 3: a revisita revela a tela guardada.
          if (round === 0) entry.firstVisit = Math.round(result.paintAt - result.t0);
          else (entry.revisit ??= []).push(Math.round(result.paintAt - result.t0));
          entry.inp.push(interaction.inp);
          (entry.splits ??= []).push(interaction.split);
          if (interaction.react) (entry.react ??= []).push(interaction.react);
          if (interaction.loafs[0] && (!entry.worstLoaf || interaction.loafs[0].d > entry.worstLoaf.d)) entry.worstLoaf = interaction.loafs[0];
        }
        await waitFetchQuiet(cdp, 800, 6000);
        await sleep(400);
      }
    }
    // PARADO COM AS TELAS GUARDADAS (rodada 3): depois da volta, a ultima tela
    // fica na frente e as visitadas ficam ocultas no DOM. Oculta nao pode
    // trabalhar: nem thread principal, nem quadro, nem animacao infinita.
    if (keptReport) {
      keptReport.keptIdle = await idlePhase(cdp).catch((error) => ({ error: String(error.message ?? error) }));
      keptReport.keptIdle.kept = await evaluate(
        cdp,
        `[...document.querySelectorAll('.app-section-swap')].map((el) => el.getAttribute('data-section-kept') ?? 'ativa')`,
      ).catch(() => null);
      keptReport.keptProbe = await keptSectionsProbe(cdp).catch((error) => ({ error: String(error.message ?? error) }));
    }
  } finally {
    await closeTab(cdp);
  }
  for (const entry of Object.values(steps)) {
    entry.firstPaintP95 = percentile(entry.firstPaint, 0.95);
    entry.revisitP95 = entry.revisit?.length ? percentile(entry.revisit, 0.95) : null;
    entry.inpP95 = percentile(entry.inp, 0.95);
  }
  return steps;
}

/**
 * ABERTURA FRIA COM CACHE. Como o app de mesa reabrindo: um navegador NOVO
 * (processo novo, memoria vazia) sobre um perfil que ja visitou o painel (os
 * arquivos e o cache de codigo do V8 no disco). TBT da navegacao ate a tela
 * pronta e assentada.
 */
async function coldPhase(previewUrl, screenIds) {
  const profile = await mkdtemp(join(tmpdir(), "mawall-lisura-cold-"));
  const out = {};
  try {
    for (const id of screenIds) {
      const screen = SCREENS.find((s) => s.id === id);
      // Aquecimento: duas visitas (a segunda grava o cache de codigo do V8).
      const warm = await openBrowser(profile);
      try {
      for (let i = 0; i < 2; i++) {
        const { cdp } = await openScreen(warm, screen, previewUrl, { cacheDisabled: false });
        await sleep(1500);
        await closeTab(cdp);
      }
      } finally {
        await closeBrowser(warm);
      }
      const samples = [];
      for (let rep = 0; rep < coldReps; rep++) {
        const browser = await openBrowser(profile);
        try {
          const traceCold = argv["trace-cold"] === "1" && rep === 0;
          let coldCdp = null;
          if (traceCold) {
            // A aba nasce em branco: o trace comeca antes da navegacao.
            coldCdp = await openTab(browser, screen, { cacheDisabled: false });
            await startTrace(coldCdp, ["v8.execute", "disabled-by-default-devtools.timeline.stack"]);
            await coldCdp.send("Page.navigate", { url: `${previewUrl}${screen.path}` });
          }
          const opened = coldCdp
            ? { cdp: coldCdp, readyMs: await waitReady(coldCdp) }
            : await openScreen(browser, screen, previewUrl, { cacheDisabled: false });
          const { cdp, readyMs } = opened;
          if (coldCdp) await waitFetchQuiet(cdp);
          await sleep(2500);
          const coldTrace = coldCdp ? longTasksOf(await stopTrace(cdp)) : null;
          const load = await evaluate(
            cdp,
            `(() => {
              const lt = __perf.longtasks;
              const res = performance.getEntriesByType("resource");
              const nav = performance.getEntriesByType("navigation")[0];
              return {
                tbt: lt.reduce((s, e) => s + Math.max(0, e.d - 50), 0),
                longTaskMax: Math.max(0, ...lt.map((e) => e.d)),
                lcp: __perf.lcp,
                fromCache: res.filter((r) => r.transferSize === 0 && r.decodedBodySize > 0).length,
                fromNetwork: res.filter((r) => r.transferSize > 0).length,
                domContentLoaded: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
              };
            })()`,
          );
          samples.push({ readyMs, ...load, ...(coldTrace ? { longTasks: coldTrace } : {}) });
          await closeTab(cdp);
        } finally {
          await closeBrowser(browser);
        }
      }
      out[id] = {
        samples,
        tbtMedian: median(samples.map((s) => s.tbt)),
        readyMedian: median(samples.map((s) => s.readyMs)),
        lcpMedian: median(samples.map((s) => s.lcp)),
      };
    }
  } finally {
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
  return out;
}

/**
 * MEMORIA EM USO. Uma aba so, por `memoryMinutes`: volta pelo trilho, abre o
 * clique principal de cada tela e fica parada um pouco. Heap medido depois de
 * coleta de lixo forcada, no fim da primeira volta (base) e no fim.
 */
async function memoryPhase(browser, previewUrl) {
  const start = SCREENS.find((s) => s.id === "inicio");
  const { cdp } = await openScreen(browser, start, previewUrl);
  const samples = [];
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
    await sleep(300);
    await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
    const m = await metrics(cdp);
    const dom = await cdp.send("Memory.getDOMCounters").catch(() => ({}));
    return {
      t: Date.now(),
      heapMB: round1((m.JSHeapUsedSize ?? 0) / 1048576),
      nodes: dom.nodes ?? null,
      listeners: dom.jsEventListeners ?? null,
    };
  };
  try {
    await cdp.send("HeapProfiler.enable").catch(() => {});
    const deadline = Date.now() + memoryMinutes * 60_000;
    let loop = 0;
    while (Date.now() < deadline || loop < 2) {
      for (const id of SWITCH_ORDER) {
        const screen = SCREENS.find((s) => s.id === id);
        let link = await locate(cdp, [`a.ros-rail-link[href="${screen.path}"]`]);
        if (!link) {
          const modules = await locate(cdp, [".ros-rail-modules"]);
          if (modules) {
            await clickAt(cdp, modules.x, modules.y);
            await sleep(900);
            link = await locate(cdp, [`#ros-modules-center a[href="${screen.path}"]`, `a[href="${screen.path}"]`]);
          }
        }
        if (link) await clickAt(cdp, link.x, link.y);
        else await pressEscape(cdp);
        await evaluate(cdp, `new Promise((ok) => { const t0 = performance.now(); const tick = () => document.querySelector(${JSON.stringify(screen.ready)}) || performance.now() - t0 > 15000 ? ok() : setTimeout(tick, 50); tick(); })`);
        await sleep(1500);
        const click = screen.clicks?.find((entry) => entry.target);
        if (click) {
          const spot = await locate(cdp, click.target);
          if (spot) {
            await clickAt(cdp, spot.x, spot.y);
            await sleep(900);
            if (click.undo === "escape") await pressEscape(cdp);
            await sleep(500);
          }
        }
        await sleep(4000);
      }
      loop++;
      samples.push({ loop, ...(await heap()) });
      if (Date.now() >= deadline && loop >= 2) break;
    }
  } finally {
    await closeTab(cdp);
  }
  const base = samples[0];
  const last = samples.at(-1);
  return {
    minutes: memoryMinutes,
    samples,
    growthPct: base && last ? round1(((last.heapMB - base.heapMB) * 100) / base.heapMB) : null,
    nodesGrowth: base && last && base.nodes ? last.nodes - base.nodes : null,
  };
}

// ---------------------------------------------------------------- orcamento
function judge(report) {
  const misses = [];
  const check = (where, metric, value, budget, ok) => {
    const entry = { where, metric, value, budget, ok };
    report.checks.push(entry);
    if (!ok) misses.push(entry);
  };
  for (const screen of report.screens) {
    if (screen.error) {
      check(screen.id, "erro", screen.error, "-", false);
      continue;
    }
    const idle = screen.idle;
    if (idle) {
      check(screen.id, "parado: thread principal %", idle.mainPct, `<= ${BUDGETS.idleMainPct}`, idle.mainPct <= BUDGETS.idleMainPct);
      check(screen.id, "parado: quadros/s", idle.framesPerSec, `<= ${BUDGETS.idleFramesPerSec}`, idle.framesPerSec <= BUDGETS.idleFramesPerSec);
      check(screen.id, "parado: animacoes infinitas", idle.infiniteAnimations, `= ${BUDGETS.idleInfiniteAnimations}`, idle.infiniteAnimations <= BUDGETS.idleInfiniteAnimations);
      check(screen.id, "parado: rAF/s (animacao em JS)", idle.rafPerSec, `<= ${BUDGETS.idleRafPerSec}`, idle.rafPerSec <= BUDGETS.idleRafPerSec);
    }
    const scroll = screen.scroll;
    if (scroll) {
      if (scroll.skipped) check(screen.id, "rolagem", scroll.skipped, "lista rolavel", false);
      else {
        check(screen.id, "rolagem: quadros/s p50", scroll.fpsP50, `>= ${BUDGETS.scrollFpsP50}`, scroll.fpsP50 >= BUDGETS.scrollFpsP50);
        check(screen.id, "rolagem: maior tarefa longa ms", scroll.longTaskMaxMs, `<= ${BUDGETS.scrollLongTaskMs}`, scroll.longTaskMaxMs <= BUDGETS.scrollLongTaskMs);
      }
    }
    for (const [name, click] of Object.entries(screen.clicks ?? {})) {
      if (click.error && !click.samples.length) check(screen.id, `clique ${name}`, click.error, "-", false);
      else check(screen.id, `clique ${name}: INP p95 ms`, click.p95, `<= ${BUDGETS.clickInpP95}`, click.p95 <= BUDGETS.clickInpP95);
    }
  }
  for (const [id, step] of Object.entries(report.switch ?? {})) {
    if (!step.firstPaint.length) {
      check(id, "troca de tela", step.errors.join("; ") || "sem amostra", "-", false);
      continue;
    }
    check(id, "troca de tela: INP p95 ms", step.inpP95, `<= ${BUDGETS.switchInpP95}`, step.inpP95 <= BUDGETS.switchInpP95);
    if ((id === "pedidos" || id === "mesas") && step.via === "todos-os-modulos") {
      check(id, "modulo: turno com conteudo visivel p95 ms (proxy)", step.firstPaintP95,
        `<= ${BUDGETS.criticalModuleReadyTurn}`, step.firstPaintP95 <= BUDGETS.criticalModuleReadyTurn);
    }
    if (step.firstVisit !== undefined) {
      check(id, "troca de tela: 1o quadro 1a visita ms", step.firstVisit, `<= ${BUDGETS.switchFirstPaintFirstVisit}`, step.firstVisit <= BUDGETS.switchFirstPaintFirstVisit);
    }
    if (step.revisitP95 !== null && step.revisitP95 !== undefined) {
      check(id, "troca de tela: 1o quadro revisita p95 ms", step.revisitP95, `<= ${BUDGETS.switchFirstPaintRevisitP95}`, step.revisitP95 <= BUDGETS.switchFirstPaintRevisitP95);
    }
  }
  // A tela guardada nao e alcancavel (rodada 3): foco, Tab, leitor de tela.
  const probe = report.keptProbe;
  if (probe) {
    if (probe.error) check("guardadas", "tela guardada inalcancavel", probe.error, "-", false);
    else {
      check("guardadas", "guardada: elementos visiveis", probe.visible, "= 0", probe.visible === 0);
      check("guardadas", "guardada: recebe foco (focus/Tab)", probe.focused + probe.tabIntoHidden, "= 0", probe.focused + probe.tabIntoHidden === 0);
      if (probe.ax) check("guardadas", "guardada: fora do leitor de tela", probe.ax.ignored ? "ignorada" : "exposta", "ignorada", probe.ax.ignored === true);
    }
  }
  // Parado com as telas visitadas guardadas e ocultas (rodada 3).
  const kept = report.keptIdle;
  if (kept) {
    if (kept.error) check("guardadas", "parado com telas guardadas", kept.error, "-", false);
    else {
      check("guardadas", "parado: thread principal %", kept.mainPct, `<= ${BUDGETS.idleMainPct}`, kept.mainPct <= BUDGETS.idleMainPct);
      check("guardadas", "parado: quadros/s", kept.framesPerSec, `<= ${BUDGETS.idleFramesPerSec}`, kept.framesPerSec <= BUDGETS.idleFramesPerSec);
      check("guardadas", "parado: animacoes infinitas", kept.infiniteAnimations, `= ${BUDGETS.idleInfiniteAnimations}`, kept.infiniteAnimations <= BUDGETS.idleInfiniteAnimations);
      check("guardadas", "parado: rAF/s (animacao em JS)", kept.rafPerSec, `<= ${BUDGETS.idleRafPerSec}`, kept.rafPerSec <= BUDGETS.idleRafPerSec);
    }
  }
  for (const [id, cold] of Object.entries(report.cold ?? {})) {
    check(id, "abertura fria (cache): TBT ms", cold.tbtMedian, `<= ${BUDGETS.coldOpenTbt}`, cold.tbtMedian <= BUDGETS.coldOpenTbt);
  }
  if (report.memory) {
    check("painel", `memoria ${report.memory.minutes} min: crescimento %`, report.memory.growthPct, `<= ${BUDGETS.memoryGrowthPct}`, report.memory.growthPct <= BUDGETS.memoryGrowthPct);
  }
  return misses;
}

function printTable(report) {
  const lines = [`\n## ${report.label} (${report.platform}, CPU ${report.cpuRate}x, ${VIEW.width}x${VIEW.height}@${VIEW.deviceScaleFactor}x)`];
  for (const entry of report.checks) {
    lines.push(`${entry.ok ? "ok   " : "FALHA"} ${entry.where.padEnd(9)} ${String(entry.metric).padEnd(38)} ${String(entry.value).padStart(8)}  ${entry.budget}`);
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

// ---------------------------------------------------------------- principal
function parseArms() {
  if (!argv.arms) {
    const dist = resolve(argv.dist ?? join(root, "apps/web/dist"));
    return [{ label: argv.label ?? "painel", dist }];
  }
  return argv.arms
    .split(";")
    .filter(Boolean)
    .map((spec) => {
      const [label, ...rest] = spec.split(":");
      return { label, dist: resolve(rest.join(":")) };
    });
}

async function main() {
  // --help: so o uso (o cabecalho deste arquivo) — sem abrir navegador.
  if (argv.help || argv.h) {
    const header = (await import("node:fs")).readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0];
    const usage = header
      .split("\n")
      .map((line) => line.replace(/^\/\*\*|^ \* ?|^ \*$/, ""))
      .join("\n");
    process.stdout.write(`${usage}\n`);
    return;
  }
  const arms = parseArms();
  const profiles = [];
  const browsers = new Set();
  let fatalError = null;
  const saveFailure = async (error, cleanupErrors = []) => {
    const reports = Object.fromEntries(arms.map((arm) => {
      const report = arm.report ??= { label: arm.label, dist: arm.dist, screens: [], checks: [] };
      report.aborted = true;
      report.error = String(error.stack ?? error);
      if (cleanupErrors.length) report.cleanupErrors = cleanupErrors.map((entry) => String(entry.stack ?? entry));
      return [arm.label, report];
    }));
    await writeFile(outFile, `${JSON.stringify(arms.length === 1 ? reports[arms[0].label] : reports, null, 2)}\n`);
  };
  try {
  for (const arm of arms) {
    if (!existsSync(join(arm.dist, "index.html"))) {
      throw new Error(`dist sem index.html: ${arm.dist} (rode o build do painel antes)`);
    }
    const port = await availablePort();
    arm.preview = await startCompressedPreview(port, arm.dist);
    arm.url = `http://127.0.0.1:${port}`;
    await waitForHttp(`${arm.url}/login`, 20_000, "PREVIEW_NOT_READY");
    arm.report = {
      label: arm.label,
      dist: arm.dist,
      when: new Date().toISOString(),
      platform,
      cpuRate,
      theme,
      view: VIEW,
      budgets: BUDGETS,
      screens: [],
      checks: [],
    };
  }
  const screens = SCREENS.filter((s) => !screensFilter || screensFilter.includes(s.id));
  const profile = await mkdtemp(join(tmpdir(), "mawall-lisura-"));
  profiles.push(profile);
  const browser = await openBrowser(profile);
  browsers.add(browser);
  try {
    for (const arm of arms) arm.report.browser = browser.version.Browser;
    // Aquecimento do cache: cada tela aberta duas vezes (a segunda grava o
    // cache de codigo do V8), como um painel que ja foi usado neste aparelho.
    if (["idle", "scroll", "click", "switch", "memory"].some((p) => phases.has(p)) && argv.warm !== "0") {
      for (const arm of arms) {
        process.stderr.write(`[lisura ${arm.label}] aquecendo o cache...
`);
        for (const screen of SCREENS) {
          for (let i = 0; i < 2; i++) {
            // Sem esperar a rede assentar: o cache so precisa dos arquivos e
            // da execucao (a fixture sem realtime consulta a cada 5 s, e
            // esperar o silencio custava ate 15 s por visita).
            const cdp = await openTab(browser, screen);
            try {
              await cdp.send("Page.navigate", { url: `${arm.url}${screen.path}` });
              await waitReady(cdp, 30_000);
              await sleep(1000);
            } catch {
            } finally {
              await closeTab(cdp);
            }
          }
        }
      }
    }
    if (phases.has("idle") || phases.has("scroll") || phases.has("click") || phases.has("explore") || argv.eval) {
      for (const screen of screens) {
        for (const arm of arms) {
          process.stderr.write(`[lisura ${arm.label}] ${screen.id}...\n`);
          const result = { id: screen.id };
          try {
            const { cdp, readyMs } = await openScreen(browser, screen, arm.url);
            result.readyMs = readyMs;
            try {
              result.power = await evaluate(cdp, "document.documentElement.getAttribute('data-ros-power')");
              if (phases.has("idle")) result.idle = await idlePhase(cdp);
              if (phases.has("scroll")) result.scroll = await scrollPhase(cdp, screen);
              if (phases.has("click")) result.clicks = await clickPhase(cdp, screen);
              // --phases=explore: o que rola e o que parece aba, para escolher
              // os seletores de uma tela nova.
              if (phases.has("explore")) result.explore = await explorePhase(cdp);
              // --eval=<arquivo.js>: uma sonda propria depois da tela assentar
              // (diagnostico; o resultado vai para o relatorio).
              if (argv.eval) {
                await sleep(settleMs);
                result.eval = await evaluate(cdp, (await import("node:fs")).readFileSync(argv.eval, "utf8"));
              }
            } finally {
              await closeTab(cdp);
            }
          } catch (error) {
            result.error = String(error.message ?? error);
            if (result.error.startsWith("TAB_CLOSE_FAILED:")) {
              arm.report.screens.push(result);
              throw error;
            }
          }
          arm.report.screens.push(result);
          const idle = result.idle;
          process.stderr.write(
            `   ${result.error ? `ERRO ${result.error}` : `modo ${result.power ?? "cheio"} | parado ${idle?.mainPct ?? "-"}% ${idle?.framesPerSec ?? "-"} q/s inf ${idle?.infiniteAnimations ?? "-"} | rolagem ${result.scroll?.fpsP50 ?? "-"} q/s lt ${result.scroll?.longTaskMaxMs ?? "-"} | cliques ${Object.entries(result.clicks ?? {}).map(([k, v]) => `${k} ${v.p95}`).join(" ")}`}\n`,
          );
        }
      }
    }
    if (phases.has("switch") && (!screensFilter || screensFilter.includes("inicio"))) {
      for (const arm of arms) {
        process.stderr.write(`[lisura ${arm.label}] troca de tela pelo trilho...\n`);
        arm.report.switch = await switchPhase(browser, arm.url, arm.report).catch((error) => {
          if (String(error.message ?? error).startsWith("TAB_CLOSE_FAILED:")) throw error;
          return { erro: { firstPaint: [], inp: [], errors: [String(error.message)] } };
        });
      }
    }
  } finally {
    await closeBrowser(browser);
    browsers.delete(browser);
  }
  if (phases.has("cold")) {
    for (const arm of arms) {
      process.stderr.write(`[lisura ${arm.label}] abertura fria com cache...\n`);
      const ids = (argv["cold-screens"] ?? "inicio,pedidos").split(",");
      arm.report.cold = await coldPhase(arm.url, ids);
    }
  }
  if (phases.has("memory")) {
    for (const arm of arms) {
      process.stderr.write(`[lisura ${arm.label}] memoria ${memoryMinutes} min...\n`);
      const memoryProfile = await mkdtemp(join(tmpdir(), "mawall-lisura-mem-"));
      profiles.push(memoryProfile);
      const memoryBrowser = await openBrowser(memoryProfile);
      browsers.add(memoryBrowser);
      try {
        arm.report.memory = await memoryPhase(memoryBrowser, arm.url);
      } finally {
        await closeBrowser(memoryBrowser);
        browsers.delete(memoryBrowser);
      }
    }
  }
  let failed = 0;
  const out = {};
  for (const arm of arms) {
    const misses = judge(arm.report);
    arm.report.misses = misses.length;
    failed += misses.length;
    printTable(arm.report);
    out[arm.label] = arm.report;
  }
  await writeFile(outFile, `${JSON.stringify(arms.length === 1 ? arms[0].report : out, null, 2)}\n`);
  process.stdout.write(`\nrelatorio: ${outFile}\n`);
  if (failed && !reportOnly) {
    process.stdout.write(`\n${failed} orcamento(s) estourado(s).\n`);
    process.exitCode = 1;
  } else if (!failed) {
    process.stdout.write("\nTodos os orcamentos de lisura dentro.\n");
  }
  } catch (error) {
    fatalError = error;
    await saveFailure(error);
    throw error;
  } finally {
    const cleanupErrors = [];
    for (const browser of browsers) {
      try { await closeBrowser(browser); } catch (error) { cleanupErrors.push(error); }
    }
    for (const arm of arms) {
      if (!arm.preview) continue;
      try { await stopPreview(arm.preview); } catch (error) { cleanupErrors.push(error); }
    }
    for (const profile of profiles) {
      try {
        const target = resolve(profile);
        if (dirname(target) !== resolve(tmpdir()) || !target.startsWith(join(resolve(tmpdir()), "mawall-lisura-"))) {
          throw new Error(`Perfil fora do alvo seguro, nao removido: ${target}`);
        }
        await rm(target, { recursive: true, force: true });
      } catch (error) { cleanupErrors.push(error); }
    }
    if (cleanupErrors.length) {
      const error = fatalError ?? new AggregateError(cleanupErrors, "SMOOTHNESS_CLEANUP_FAILED");
      await saveFailure(error, cleanupErrors);
      if (!fatalError) throw error;
    }
  }
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) await main();
