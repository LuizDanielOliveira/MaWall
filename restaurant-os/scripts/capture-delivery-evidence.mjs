#!/usr/bin/env node
/**
 * CAPTURAS DE EVIDENCIA DA CENTRAL DE ENTREGAS (27/09/2026).
 *
 * O build de producao do painel, o mesmo preview e o mesmo duble de
 * `bench-delivery-dock.mjs` (instantaneo sintetico de `delivery-fixtures.mjs`,
 * sem rede), num Chromium headless real. Cada captura e um ESTADO da tela
 * alcancado por gestos de verdade (clique, tecla), nunca por DOM montado a mao;
 * as respostas que o estado pede (Sinapse em ASSIST, recolhimento pendente ou
 * recusado, motor do mapa fora do ar) vem de um duble por cima do duble,
 * declarado em cada caso no indice.
 *
 * Saida: docs/reviews/entregas-v2-2026-09-26/evidencias/<nn>-<caso>.jpg e
 * `indice.md`. Flags: --only=a,b --out=<dir>
 *
 * O QUE NAO PROVA: Mapbox e tiles (sem rede: Leaflet com tiles falhando),
 * aparelho real, portal do entregador e KDS (apps/rotas nao capturados aqui;
 * cobertos pelos testes de comportamento), servidor real (o instantaneo nao
 * muda depois de um comando).
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateDeliverySnapshot } from "../apps/web/src/lib/testing/delivery-fixtures.mjs";
import {
  ROUTE,
  benchFixtureScript,
  clickSelector,
  delay,
  evaluate,
  key,
  launchChromium,
  resolveChromium,
  stopBrowser,
  storagePinScript,
  waitCount,
  waitForDocument,
  waitForMark,
  withTimeout,
} from "./bench-delivery-dock.mjs";
import {
  CdpClient,
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} from "./check-web-browser-quality.mjs";
import {
  environmentInfo,
  environmentLines,
  parseFlags,
  parseList,
} from "./lib/bench-report.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_OUT = "docs/reviews/entregas-v2-2026-09-26/evidencias";
const DESKTOP = { width: 1440, height: 900, mobile: false };

/** O duble por cima do duble: so os caminhos que o caso pede. */
function overrideScript({ sinapse = null, collect = null }) {
  return `(() => {
    const SINAPSE = ${JSON.stringify(sinapse)};
    const COLLECT = ${JSON.stringify(collect)};
    const previous = globalThis.fetch;
    const json = (payload, status = 200) => Promise.resolve(new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } }));
    globalThis.fetch = (input, init = {}) => {
      const raw = typeof input === "string" ? input : input.url;
      const url = new URL(raw, globalThis.location.href);
      const method = String(init.method || "GET").toUpperCase();
      if (SINAPSE && method === "GET" && url.pathname === "/api/delivery/sinapse/departures") {
        const now = Date.now();
        return json({ ...SINAPSE, basedOnNow: new Date(now).toISOString(), computedAt: new Date(now).toISOString(), expiresAt: new Date(now + 120000).toISOString() });
      }
      if (COLLECT && method === "POST" && /^\\/api\\/delivery\\/runs\\/[^/]+\\/collect$/.test(url.pathname)) {
        const runId = decodeURIComponent(url.pathname.split("/")[4]);
        const at = new Date().toISOString();
        if (COLLECT === "pending") {
          return json({ ok: true, receiptId: "evid-" + runId, runId, collectedAt: at, returnedAt: at, settlement: "PENDING", settlementPendingReason: "CASH_REGISTER_CLOSED", cashCollectedCents: 0, changeFundReturnedCents: 0, differenceCents: 0, closed: false, stops: [] });
        }
        if (COLLECT === "conflict") {
          return json({ statusCode: 409, code: "DELIVERY_RUN_SUMMARY_CHANGED", message: "O resumo da corrida mudou." }, 409);
        }
      }
      return previous(input, init);
    };
  })();`;
}

/** Uma sugestao ASSIST coerente com o instantaneo: 2 pedidos da fila. */
function assistPayload(snapshot) {
  const queue = snapshot.deliveries.filter((delivery) => delivery.status === "ASSIGNED").slice(0, 2);
  const courier = snapshot.couriers.find((item) => item.id === queue[0]?.courierId) ?? snapshot.couriers[0];
  const now = Date.now();
  const iso = (offsetMin) => new Date(now + offsetMin * 60_000).toISOString();
  return {
    mode: "ASSIST",
    decisionId: "evid-decision",
    plan: {
      id: "evid-plan",
      status: "FEASIBLE",
      runs: [
        {
          courierId: courier.id,
          departAt: iso(1),
          returnAt: iso(38),
          totalTravelSec: 1_860,
          totalLateSec: 0,
          loadUnits: queue.length,
          reasons: [`Sair agora com ${courier.name}`],
          reasonCodes: [{ code: "DEPART_NOW", params: { courierId: courier.id, count: queue.length } }],
          stops: queue.map((delivery, index) => ({
            id: delivery.id,
            sequence: index + 1,
            arriveAt: iso(12 + index * 9),
            departAt: iso(13 + index * 9),
            waitSec: 0,
            lateSec: 0,
            travelSecFromPrev: 600,
            metersFromPrev: 2_400,
          })),
        },
      ],
      unassigned: [],
      violations: [],
      dataQuality: { matrixSource: "estimate", missingArcs: 0, stopsWithoutReadyAt: 0, stopsWithoutPromise: 0 },
    },
    suggestion: {
      kind: "DEPART_NOW",
      courierId: courier.id,
      stopIds: queue.map((delivery) => delivery.id),
      departAt: iso(1),
      waitingForStopIds: [],
      reasons: [`Sair agora com ${courier.name}`],
      reasonCodes: [{ code: "DEPART_NOW", params: { courierId: courier.id, count: queue.length } }],
    },
    stops: queue.map((delivery) => ({
      id: delivery.id,
      readyAt: iso(-3),
      readyBasis: "observed",
      promisedAt: delivery.promisedAt ?? iso(40),
      quality: "HIGH",
    })),
    missing: [],
  };
}

/**
 * Os casos. `run` recebe a pagina pronta (doca com cartoes) e deixa a tela no
 * estado a capturar; `note` diz o que a captura prova e o que ela NAO prova.
 */
const CASES = [
  {
    id: "saidas-desktop-claro",
    title: "Saidas (fila de despacho), desktop, tema claro",
    profile: "operacao",
    note: "Fila de Saidas com o motivo curto por pedido (U04), fichas dos entregadores e o mapa. Leaflet sem tiles (sem rede).",
    run: async () => {},
  },
  {
    id: "saidas-desktop-escuro",
    title: "Saidas, desktop, tema escuro",
    profile: "operacao",
    theme: "dark",
    note: "Mesma tela no tema escuro (tokens V2). Nao prova contraste medido; o gate de acessibilidade cobre os contratos deterministas.",
    run: async () => {},
  },
  {
    id: "na-rua-corridas",
    title: "Na rua: cartoes de corrida com a linha A -> B -> volta",
    profile: "operacao",
    note: "Cartoes por CORRIDA com as paradas na ordem da rua (2-3 paradas), fase e relogio do servidor.",
    run: async (page) => {
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "inspetor-corrida",
    title: "Inspetor da corrida aberto sobre o mapa",
    profile: "operacao",
    note: "Inspetor sobreposto ao mapa (M12), paradas com relato e posicao. O foco vai ao painel; Escape fecha e devolve o foco (P21 no bench).",
    run: async (page) => {
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await delay(400);
      await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-run-more");
      await waitCount(page, "#rd-inspector", (n) => n > 0, 5_000);
      await delay(600);
    },
  },
  {
    id: "recolher-lista",
    title: "Recolher: corridas na loja esperando o balcao",
    profile: "operacao",
    note: "Aba Recolher com o resumo do que o motoboy deve (dinheiro esperado, eletronico, ja acertado) e o botao unico Recolher.",
    run: async (page) => {
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="collect"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "recolher-sucesso",
    title: "Recolher concluido (servidor simulado: SETTLED)",
    profile: "operacao",
    mutations: true,
    note: "Depois do toque: 'Recolhido' no cartao e o recibo da sessao. O servidor e o duble (200 SETTLED); o instantaneo nao muda.",
    run: async (page) => collectOnce(page),
  },
  {
    id: "recolher-pendente",
    title: "Recolher com acerto pendente (caixa fechado)",
    profile: "operacao",
    mutations: true,
    collect: "pending",
    note: "200 com settlement PENDING e motivo CASH_REGISTER_CLOSED: a tela diz retorno registrado e acerto adiado — nunca 'recolhido'.",
    run: async (page) => collectOnce(page),
  },
  {
    id: "recolher-erro",
    title: "Recolher recusado: o resumo mudou (409)",
    profile: "operacao",
    mutations: true,
    collect: "conflict",
    note: "409 DELIVERY_RUN_SUMMARY_CHANGED: a tela explica que a base mudou e pede conferir de novo; nada e dado como recolhido.",
    run: async (page) => collectOnce(page),
  },
  {
    id: "planejador-rota",
    title: "Planejador de rota aberto (despachar)",
    profile: "operacao",
    mutations: true,
    note: "Do toque em 'Saiu' na linha: a doca da lugar ao planejador com a rota sintetica do duble e o confirmar habilitado.",
    run: async (page) => {
      await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-row .rd-btn-act:not([aria-expanded])");
      await waitCount(page, ".rd-route-planner footer .is-primary:not([disabled])", (n) => n > 0, 5_000);
      await delay(600);
    },
  },
  {
    id: "sinapse-sair-agora",
    title: "Sinapse em ASSIST: cartao 'Sair agora'",
    profile: "operacao",
    sinapse: true,
    note: "Resposta ASSIST montada pelo duble a partir do instantaneo (2 pedidos da fila, motivo DEPART_NOW traduzido). Nao prova a conta do planejador — essa e das suites da API.",
    run: async (page) => {
      await waitCount(page, ".rd-sinapse-head", (n) => n > 0, 8_000);
      await delay(800);
    },
  },
  {
    id: "modo-leve-pico",
    title: "Modo leve fixado, perfil pico (250 entregas)",
    profile: "pico",
    quality: "lite",
    note: "rd-map-quality=lite: marcadores leves e o selo do modo. Mesmos comandos na doca (P28 no bench).",
    run: async () => {
      await delay(1_500);
    },
  },
  {
    id: "mapa-indisponivel",
    title: "Motor do mapa fora do ar (chunk do Leaflet bloqueado)",
    profile: "operacao",
    blockMap: true,
    note: "Network.setBlockedURLs no chunk do motor: a doca, a fila e os comandos continuam; o lugar do mapa diz que ele esta indisponivel e oferece 'Tentar carregar o mapa' (P40). Antes da correcao de 27/09 a Central inteira caia no 'modo seguro'. Nao prova falha do SDK do Mapbox real.",
    run: async (page) => {
      await waitCount(page, '[data-map-unavailable="true"] [role="alert"]', (n) => n > 0, 10_000);
      await delay(800);
    },
  },
  {
    id: "mapa-recuperado",
    title: "Mapa de volta: chunk desbloqueado + 'Tentar carregar o mapa'",
    profile: "operacao",
    blockMap: true,
    note: "Mesmo bloqueio do caso anterior; o bloqueio sai e o operador toca 'Tentar carregar o mapa'. No Chromium a falha do import() fica guardada por endereco e a tentativa falha de novo: o aviso passa a 'Recarregar a tela' e, tocado, o mapa volta. A captura e o estado DEPOIS da recarga.",
    run: async (page) => {
      await waitCount(page, '[data-map-unavailable="true"] [role="alert"]', (n) => n > 0, 10_000);
      await page.send("Network.setBlockedURLs", { urls: [] });
      await clickSelector(page, '[data-map-unavailable="true"] .rd-map-retry');
      await delay(1_500);
      const still = await evaluate(page, `Boolean(document.querySelector('[data-map-unavailable="true"]'))`);
      if (still) {
        await clickSelector(page, '[data-map-unavailable="true"] .rd-map-retry');
        await delay(1_000);
        await waitForDocument(page);
      }
      await waitCount(page, ".leaflet-container", (n) => n > 0, 20_000);
      await delay(1_500);
    },
  },
  {
    id: "notebook-1366",
    title: "Notebook 1366x768",
    profile: "operacao",
    viewport: { width: 1366, height: 768, mobile: false },
    note: "Largura de notebook: doca, mapa e ilha de busca sem sobreposicao.",
    run: async () => {},
  },
  {
    id: "tablet-820",
    title: "Tablet 820x1180 (retrato)",
    profile: "operacao",
    viewport: { width: 820, height: 1180, mobile: true },
    note: "Tablet em retrato.",
    run: async () => {},
  },
  {
    id: "zoom-200",
    title: "Zoom de 200% (1440x900 com fator 2)",
    profile: "operacao",
    viewport: { width: 720, height: 450, mobile: false, scale: 2 },
    gate: true,
    note: "Mesma janela de 1440x900 com zoom de 200% (720x450 px CSS, fator 2). O painel operacional tem largura minima (aviso 'A operacao abre no tablet ou no computador', anterior a este trabalho): com zoom de 200% o operador ve o aviso, nao a Central. Registrado como achado de U17.",
    run: async () => {},
  },
  {
    id: "celular-390",
    title: "Celular 390x844: folha inferior",
    profile: "operacao",
    viewport: { width: 390, height: 844, mobile: true },
    gate: true,
    note: "No celular a operacao nao abre por decisao de produto anterior (largura minima do painel; o celular usa o modo garcom e o portal do entregador): a captura mostra o aviso que o operador ve.",
    run: async () => {},
  },
  // A DOCA REORGANIZADA (27/09/2026): o historico no cabecalho e a equipe em
  // grade. Casos no FIM da lista para nao renumerar as capturas anteriores.
  {
    id: "entregues-historico",
    title: "Entregues: o livro do dia, aberto pela pilula do cabecalho",
    profile: "operacao",
    note: "A pilula 'Entregues' no cabecalho alterna o historico do dia; as tres etapas ficam sem pressionar e a faixa diz 'N entregues hoje'. Tocar de novo volta para Saidas (coberto pelos testes de comportamento).",
    run: async (page) => {
      await clickSelector(page, '.rd-dock-header .rd-tab[data-tone="delivered"]');
      await waitCount(page, '.rd-panel [data-band="delivered"]', (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "equipe-aberta",
    title: "Entregadores abertos: barra de acoes e grade de fichas",
    profile: "operacao",
    note: "Resumo e Cadastrar na barra da equipe (antes eram fichas tracejadas no fim da lista); as pessoas em grade de duas colunas, com anel de estado, nome e noticia.",
    run: async (page) => {
      await clickSelector(page, ".rd-team > summary");
      await waitCount(page, ".rd-team[open] .rd-fiches .rd-courier", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "equipe-aberta-escuro",
    title: "Entregadores abertos, tema escuro",
    profile: "operacao",
    theme: "dark",
    note: "Mesma secao no tema escuro (tokens V2).",
    run: async (page) => {
      await clickSelector(page, ".rd-team > summary");
      await waitCount(page, ".rd-team[open] .rd-fiches .rd-courier", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "fila-vazia-escuro",
    title: "Fila vazia, tema escuro, equipe aberta (o estado das fotos do dono em producao)",
    profile: "vazio",
    theme: "dark",
    emptyQueue: true,
    note: "Sem entrega nenhuma: sem 'R$ 0,00', sem ordenar o nada, sem pilula de contagem; a pilula 'Entregues' fica no cabecalho e a equipe abre com a barra de acoes e a grade. O perfil sintetico tem 3 entregadores e nenhuma entrega no dia (a foto do dono tinha 1 e 2 entregues).",
    run: async (page) => {
      await clickSelector(page, ".rd-team > summary");
      await waitCount(page, ".rd-team[open] .rd-fiches .rd-courier", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
];

async function collectOnce(page) {
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="collect"]');
  await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-collect-cta:not([disabled])", (n) => n > 0, 5_000);
  await delay(400);
  await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-collect-cta:not([disabled])");
  await delay(1_600);
}

async function capture(context, testCase, outDir, index) {
  const { browserCdp, port, previewUrl } = context;
  const viewport = testCase.viewport ?? DESKTOP;
  const snapshot = generateDeliverySnapshot(testCase.profile, 1, { now: new Date().toISOString() });
  const { targetId } = await browserCdp.send("Target.createTarget", { url: "about:blank" });
  const page = await CdpClient.connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  try {
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.scale ?? 1,
      mobile: viewport.mobile,
    });
    if (viewport.mobile) {
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    }
    if (testCase.blockMap) {
      await page.send("Network.setBlockedURLs", { urls: ["*LeafletDeliveryMap-*", "*MapboxDeliveryMap-*"] });
    }
    await page.send("Storage.clearDataForOrigin", {
      origin: new URL(previewUrl).origin,
      storageTypes: "local_storage",
    });
    const scripts = [
      storagePinScript({ quality: testCase.quality ?? null }),
      ...(testCase.theme === "dark"
        ? [`try { localStorage.setItem("ros-theme", "dark"); } catch {}`]
        : []),
      context.fixtureScript,
      benchFixtureScript(snapshot, { mutations: Boolean(testCase.mutations) }),
      overrideScript({
        sinapse: testCase.sinapse ? assistPayload(snapshot) : null,
        collect: testCase.collect ?? null,
      }),
    ];
    for (const source of scripts) {
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
    }
    await page.send("Page.navigate", { url: `${previewUrl}${ROUTE}` });
    await waitForDocument(page);
    if (testCase.gate) {
      await delay(3_000);
    } else {
      await waitForMark(page, "page", "READY_SELECTOR_TIMEOUT");
      // Fila vazia nao tem cartao para esperar: espera a frase da fila limpa.
      if (testCase.emptyQueue) {
        await waitCount(page, '.rd-panel .rd-empty[data-empty="queue"]', (n) => n > 0, 10_000);
      } else {
        await waitForMark(page, "dockCards", "DOCK_CARDS_TIMEOUT");
      }
      if (!testCase.blockMap) {
        await waitForMark(page, "leaflet", "MAP_READY_TIMEOUT", { optional: true });
      }
      await delay(1_200);
      await testCase.run(page);
    }
    const facts = await evaluate(
      page,
      `JSON.stringify({
        theme: document.documentElement.dataset.theme ?? null,
        mapQuality: document.querySelector(".rd-page")?.dataset.mapQuality ?? null,
        leaflet: document.querySelectorAll(".leaflet-container").length,
        runCards: document.querySelectorAll(".rd-run-card").length,
        rows: document.querySelectorAll(".rd-row").length,
        planner: Boolean(document.querySelector(".rd-route-planner")),
        inspector: Boolean(document.querySelector("#rd-inspector")),
        collectDone: document.querySelectorAll(".rd-collect-done").length,
        status: [...document.querySelectorAll(".rd-run-card [role=status], .rd-run-card [role=alert]")].map((n) => n.textContent.replace(/\\s+/g, " ").trim()).slice(0, 3),
        errors: globalThis.__mawallBench?.errors?.length ?? null,
        mapUnavailable: Boolean(document.querySelector('[data-map-unavailable="true"]')),
        // Cartao de corrida: a linha das paradas comeca DEPOIS do cabecalho
        // (sobreposicao vista nas capturas de 27/09/2026).
        runCardOverlap: [...document.querySelectorAll(".rd-run-card")].filter((card) => {
          const head = card.querySelector(".rd-run-head")?.getBoundingClientRect();
          const line = card.querySelector(".rd-runline")?.getBoundingClientRect();
          return head && line && line.width > 0 && line.top < head.bottom - 1;
        }).length,
        horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        // A doca em andares (27/09/2026): as tres etapas numa fileira so e a
        // linha de contexto sem quebrar (1 = uma linha; 0 = nao montou).
        stageRows: new Set([...document.querySelectorAll(".rd-panel .rd-tabs .rd-tab")].map((tab) => Math.round(tab.getBoundingClientRect().top))).size,
        // Linhas de verdade: um item so abre linha nova se comeca abaixo do
        // fundo da linha atual (alturas diferentes nao contam como quebra).
        contextRows: [...document.querySelectorAll(".rd-panel .rd-dock-overview > *")]
          .map((node) => node.getBoundingClientRect())
          .sort((a, b) => a.top - b.top)
          .reduce((line, box) => box.top >= line.bottom - 1 ? { rows: line.rows + 1, bottom: box.bottom } : { rows: line.rows, bottom: Math.max(line.bottom, box.bottom) }, { rows: 0, bottom: -Infinity }).rows,
        gate: (document.querySelector("main")?.innerText || "").includes("Tela pequena") ? (document.body.innerText.match(/Largura atual[^\\n]*/)?.[0] ?? "aviso de tela pequena") : null,
      })`,
    );
    const { data } = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 78 });
    const file = `${String(index + 1).padStart(2, "0")}-${testCase.id}.jpg`;
    await writeFile(join(outDir, file), Buffer.from(data, "base64"));
    return { ...testCase, file, viewport, facts: JSON.parse(facts) };
  } finally {
    page.close();
    await withTimeout(browserCdp.send("Target.closeTarget", { targetId }), 5_000, "TARGET_CLOSE").catch(() => {});
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), ["only", "out"]);
  const only = parseList(flags.only);
  const outDir = resolve(root, typeof flags.out === "string" ? flags.out : DEFAULT_OUT);
  await mkdir(outDir, { recursive: true });
  const distIndex = resolve(root, "apps/web/dist/index.html");
  if (!existsSync(distIndex)) {
    process.stderr.write("WEB_BUILD_MISSING: gere o build antes (pnpm --filter web build)\n");
    process.exitCode = 2;
    return;
  }
  const distMtime = (await stat(distIndex)).mtime.toISOString();
  const environment = environmentInfo(root);
  const executable = resolveChromium();
  let preview = null;
  let browser = null;
  let browserCdp = null;
  let profileDirectory = null;
  let browserVersion = null;
  const results = [];
  try {
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort);
    await waitForHttp(`${previewUrl}/login`, 20_000, "PREVIEW_NOT_READY");
    const port = await availablePort();
    profileDirectory = await mkdtemp(join(tmpdir(), "restaurant-os-evidencias-"));
    browser = launchChromium({
      executable,
      debuggingPort: port,
      userDataDirectory: profileDirectory,
      headful: false,
      viewport: DESKTOP,
    });
    const browserOutput = captureOutput(browser);
    browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${port}/json/version`,
      timeoutMs: 60_000,
      code: "BROWSER_NOT_READY",
      browser,
      browserOutput,
    });
    browserCdp = await CdpClient.connect(browserVersion.webSocketDebuggerUrl);
    const context = { browserCdp, port, previewUrl, fixtureScript: authenticatedQualityFixtureScript() };
    const selected = CASES.filter((item) => !only || only.includes(item.id));
    for (const [index, testCase] of CASES.entries()) {
      if (!selected.includes(testCase)) continue;
      try {
        const result = await capture(context, testCase, outDir, index);
        results.push(result);
        process.stdout.write(`[evidencia] ${result.file}: ${JSON.stringify(result.facts)}\n`);
      } catch (error) {
        results.push({ ...testCase, file: null, error: String(error?.message ?? error).slice(0, 300) });
        process.stdout.write(`[evidencia] ${testCase.id}: FALHOU ${String(error?.message ?? error).slice(0, 200)}\n`);
      }
    }
  } finally {
    if (browserCdp) browserCdp.close();
    await stopBrowser(browser);
    await stopPreview(preview);
    if (profileDirectory) await rm(profileDirectory, { recursive: true, force: true }).catch(() => {});
  }
  const lines = [
    "# Evidencias visuais da Central de Entregas",
    "",
    "Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.",
    "",
    "## Ambiente",
    "",
    environmentLines(environment, {
      Chromium: `${browserVersion?.Browser ?? "?"} (${executable})`,
      "Build (dist/index.html)": distMtime,
      "Modo do mapa": "leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)",
    }),
    "",
    "## Capturas",
    "",
    "| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...results.map((item, index) => {
      const facts = item.facts
        ? `cartoes ${item.facts.runCards}, linhas ${item.facts.rows}, leaflet ${item.facts.leaflet}${item.facts.planner ? ", planejador" : ""}${item.facts.inspector ? ", inspetor" : ""}${item.facts.collectDone ? `, recolhido ${item.facts.collectDone}` : ""}${item.facts.mapQuality ? `, modo ${item.facts.mapQuality}` : ""}${item.facts.theme ? `, tema ${item.facts.theme}` : ""}${item.facts.status?.length ? `, status: "${item.facts.status.join(" / ")}"` : ""}${item.facts.runCards ? `, cartoes com a linha sobre o cabecalho ${item.facts.runCardOverlap}` : ""}${item.facts.mapUnavailable ? ", mapa indisponivel com a doca na tela" : ""}${item.facts.gate ? `, aviso: ${item.facts.gate}` : ""}${item.facts.stageRows ? `, etapas em ${item.facts.stageRows} fileira(s), linha de contexto em ${item.facts.contextRows} linha(s)` : ""}, rolagem horizontal ${item.facts.horizontalOverflowPx} px, erros de runtime ${item.facts.errors}`
        : `FALHOU: ${item.error}`;
      return `| ${index + 1} | ${item.file ? `[${item.file}](${item.file})` : "—"} | ${item.title} | ${item.profile} | ${(item.viewport ?? DESKTOP).width}x${(item.viewport ?? DESKTOP).height} | ${facts} | ${item.note} |`;
    }),
    "",
    "## Fora destas capturas",
    "",
    "- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.",
    "- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).",
    "- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.",
  ];
  await writeFile(join(outDir, "indice.md"), `${lines.join("\n")}\n`);
  process.stdout.write(`\nindice: ${join(outDir, "indice.md")}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
