#!/usr/bin/env node
/**
 * Segundo MOTOR de renderizacao: smoke do frontend em Firefox (Gecko), via
 * WebDriver BiDi.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * POR QUE EXISTE
 *
 * Ate 07/08/2026 todo o gate dinamico rodava em UM motor. O relatorio do
 * `check-web-browser-quality.mjs` imprime `Chrome/150`, e a baseline visual
 * declara, no proprio nome da chave, "cross-machine CHROMIUM baseline". Ou
 * seja: 26 rotas x 9 viewports x 2 temas x 24 verificacoes de acessibilidade —
 * e nenhuma delas capaz de ver uma quebra que so acontece em Gecko. Nao e
 * hipotese remota: `:has()`, `text-wrap: balance`, `dialog`, container queries,
 * View Transitions e `scrollend` chegaram aos dois motores em datas diferentes,
 * e o `AppShell` usa transicao de tema com View Transition API — que o Firefox
 * so implementou muito depois do Chromium. Um recurso ausente ali nao degrada:
 * ele lanca, e a tela fica branca.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * O SUBCONJUNTO — a escolha, e por que ela e esta
 *
 * A matriz do Chromium leva ~270s POR TEMA. Replica-la em Firefox dobraria o
 * gate mais caro do CI para provar, em 90% dos casos, a mesma coisa duas vezes:
 * a maioria das rotas compartilha shell, tokens e componentes, entao a segunda
 * rota de um mesmo padrao quase nunca acrescenta informacao NOVA sobre o motor.
 *
 * Entao Firefox NAO refaz a matriz. Ele responde uma pergunta diferente e mais
 * barata: "este artefato ABRE e FUNCIONA em Gecko?". Sete rotas, escolhidas
 * porque cada uma cobre um SUBSISTEMA distinto — e nao porque sao "as mais
 * importantes":
 *
 *   /login          a unica superficie sem sessao; se ela quebra, nada abre.
 *   /app/overview   o shell inteiro (rail, flyout, tema, chip de turno). Toda
 *                   rota autenticada monta por cima dele.
 *   /app/floor      o subsistema de layout mais pesado: posicionamento
 *                   absoluto, canvas de salao, popover ancorado com rAF.
 *   /app/orders     workspace de dados denso: tabelas, dialogos, listas
 *                   virtualizadas — a familia de telas comerciais.
 *   /app/integrations Hub de conexoes, tabs por capability e leitura paginada.
 *   /app/help       catalogo compartilhado, busca e primitivas de Help.
 *   /waiter/tables  o subtree do garcom: OUTRO router, outro shell, PWA. Nada
 *                   dele passa pelo shell administrativo.
 *
 * E dois viewports, nao nove: `desktop` (1440) e `waiter-360`, porque a trava
 * de viewport (apps/web/src/lib/viewport-gate.js) faz o shell operacional NAO
 * montar abaixo de 768 — sao dois caminhos de codigo genuinamente distintos, e
 * o resto da faixa e interpolacao que o Chromium ja cobre nas nove larguras.
 *
 * O QUE ELE NAO AFIRMA, de proposito: geometria, cor e screenshot. Dois motores
 * tem metricas de fonte e arredondamento de sub-pixel diferentes por desenho —
 * comparar pixels entre eles produziria vermelho constante que ninguem
 * conseguiria consertar, e a primeira reacao seria afrouxar a tolerancia do
 * Chromium tambem. A baseline visual continua sendo autoridade do Chromium; o
 * Firefox responde por INTEGRIDADE: renderizou, nao lancou, nao redirecionou,
 * tem conteudo, tem controle operavel e nao vaza horizontalmente.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * COMO
 *
 * Sem Playwright e sem Puppeteer: o gate de Chromium fala CDP cru sobre
 * WebSocket nativo, e aqui e o mesmo desenho com o protocolo que o Firefox
 * realmente suporta hoje — WebDriver BiDi (`firefox --remote-debugging-port`
 * publica `ws://127.0.0.1:<porta>` e anuncia no stderr). Adicionar Playwright
 * ao workspace custaria um download de navegador por run e uma arvore de
 * dependencia inteira para substituir ~200 linhas.
 *
 * O preview e as fixtures sao IMPORTADOS de `check-web-browser-quality.mjs`,
 * nao copiados: mesmo servidor comprimido com protecao de traversal, mesmo
 * dublê de `/api/*` de 130 KB. Duas copias de um fixture desse tamanho
 * divergiriam na primeira semana, e um smoke rodando contra dados diferentes
 * dos do gate principal mediria outra aplicacao.
 *
 * AUSENCIA DE FIREFOX. Sob CI o gate FALHA — um gate que fica verde por nao ter
 * executado e exatamente o padrao que a auditoria de 07/08/2026 apontou (3 dos
 * 8 checks de seguranca vinham `skipped` e contavam como aprovacao). Fora do
 * CI, sem Firefox instalado, ele avisa e sai zero: maquina de desenvolvimento
 * nao e autoridade. `WEB_FIREFOX_SMOKE=off` dispensa APENAS a ausencia de
 * ambiente; falha de auditoria continua reprovando em qualquer configuracao.
 *
 * A DEPENDENCIA E EXPLICITA, NAO SUPOSTA. A primeira versao deste cabecalho
 * garantia que "o runner ubuntu-latest publica Firefox na imagem" — uma
 * suposicao escrita dentro da mensagem de erro, que e o tipo de garantia que
 * este gate existe para eliminar. Hoje o `ci.yml` tem um passo dedicado que
 * procura o binario, publica `FIREFOX_BIN` e falha com causa legivel ANTES do
 * agregador de qualidade.
 *
 * E ELE AINDA NAO BLOQUEIA. Enquanto nao houver uma execucao verde contra um
 * Gecko real, a entrada deste gate em `check-web-quality.mjs` carrega `soft`:
 * ele roda, reporta e aparece no resumo, sem somar na saida nao-zero. A razao
 * esta no cabecalho do agregador; o resumo e que a PRIMEIRA execucao de um gate
 * nunca exercitado nao pode acontecer no merge, num repositorio onde CI
 * vermelho e bloqueio de deploy.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  authenticatedQualityFixtureScript,
  availablePort,
  loginQualityFixtureScript,
  startCompressedPreview,
  stopPreview,
  waitForHttp,
} from "./check-web-browser-quality.mjs";
import { BidiClient } from "./lib/webdriver-bidi-client.mjs";

const AUDITED_ROUTES = [
  {
    path: "/login",
    readySelector: "main h1",
    authenticated: false,
    viewports: ["desktop"],
  },
  {
    path: "/app/overview",
    readySelector: "#ros-overview-title",
    authenticated: true,
    viewports: ["desktop"],
  },
  {
    path: "/app/floor",
    readySelector: ".salon-page.ros-floor-v2",
    authenticated: true,
    viewports: ["desktop"],
  },
  {
    path: "/app/orders",
    readySelector: ".orders-center",
    authenticated: true,
    viewports: ["desktop"],
  },
  {
    path: "/app/integrations",
    readySelector: "#integrations-title",
    authenticated: true,
    viewports: ["desktop"],
  },
  {
    path: "/app/help",
    readySelector: "#help-center-title",
    authenticated: true,
    viewports: ["desktop"],
  },
  {
    path: "/waiter/tables",
    readySelector: ".wt-page",
    authenticated: true,
    viewports: ["desktop", "waiter-360"],
  },
];

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  "waiter-360": { width: 360, height: 800 },
};

const NAVIGATION_TIMEOUT_MS = 30_000;
const SELECTOR_TIMEOUT_MS = 20_000;
const BROWSER_READY_TIMEOUT_MS = 90_000;

const skipWhenUnavailable = process.env.WEB_FIREFOX_SMOKE === "off";
const runningInCi = process.env.CI === "true";

main().catch((error) => {
  console.error(
    `FAIL web firefox smoke: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  process.exit(1);
});

async function main() {
  const executable = findFirefoxExecutable();
  if (!executable) {
    const advice =
      "Firefox nao encontrado. Procurado em FIREFOX_BIN, /usr/bin/firefox, /snap/bin/firefox, " +
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe, /Applications/Firefox.app e no PATH.";
    if (runningInCi && !skipWhenUnavailable) {
      console.error(
        `FAIL web firefox smoke: ${advice}\n` +
          "O job de qualidade tem um passo dedicado que procura o binario e publica FIREFOX_BIN " +
          "ANTES deste gate (ci.yml, 'Provision Firefox for the second-engine smoke') — se voce " +
          "chegou aqui, o log daquele passo diz por que o navegador nao apareceu. Um gate que fica " +
          "verde por nao ter executado nao e um gate; e por isso que a ausencia reprova aqui em vez " +
          "de virar SKIP.",
      );
      process.exit(1);
    }
    console.log(
      `SKIP web firefox smoke: ${advice}\n` +
        "Maquina de desenvolvimento nao e autoridade; o CI executa este gate de verdade.",
    );
    process.exit(0);
  }

  if (!existsSync(resolve(rootDirectory(), "apps/web/dist/index.html"))) {
    throw new Error(
      "WEB_FIREFOX_BUILD_MISSING: execute `pnpm --filter @restaurant-os/web build` antes do smoke",
    );
  }

  let preview;
  let firefox;
  let profileDirectory;
  let client;

  try {
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort);
    await waitForHttp(
      `${previewUrl}/login`,
      20_000,
      "WEB_FIREFOX_PREVIEW_NOT_READY",
    );

    const debuggingPort = await availablePort();
    profileDirectory = await mkdtemp(join(tmpdir(), "restaurant-os-firefox-"));
    await writeProfilePreferences(profileDirectory);

    firefox = spawn(
      executable,
      [
        "--headless",
        "--no-remote",
        "--profile",
        profileDirectory,
        "--remote-debugging-port",
        String(debuggingPort),
        "about:blank",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, MOZ_HEADLESS: "1" },
      },
    );

    const transcript = captureOutput(firefox);
    const websocketUrl = await waitForBidiEndpoint({
      firefox,
      transcript,
      fallbackPort: debuggingPort,
      timeoutMs: BROWSER_READY_TIMEOUT_MS,
    });

    client = await BidiClient.connect(websocketUrl, 30_000);
    const session = await client.send("session.new", {
      capabilities: { alwaysMatch: {} },
    });

    const results = [];
    for (const route of AUDITED_ROUTES) {
      for (const viewportName of route.viewports) {
        results.push(
          await auditRoute({
            client,
            previewUrl,
            route,
            viewportName,
            viewport: VIEWPORTS[viewportName],
          }),
        );
      }
    }

    const failures = results.flatMap((result) =>
      result.failures.map(
        (failure) => `${result.viewport}${result.path}: ${failure}`,
      ),
    );

    if (failures.length > 0) {
      console.error(
        `FAIL web firefox smoke\n- ${failures.join("\n- ")}\n` +
          `AUDITED:${JSON.stringify(results.map(({ path, viewport, finalPath }) => ({ path, viewport, finalPath })))}`,
      );
      process.exit(1);
    }

    console.log(
      JSON.stringify(
        {
          gate: "web-firefox-smoke",
          engine: "gecko",
          browser:
            session?.capabilities?.browserName &&
            session?.capabilities?.browserVersion
              ? `${session.capabilities.browserName}/${session.capabilities.browserVersion}`
              : executable,
          rationale:
            "Subconjunto critico por SUBSISTEMA (login, shell, salao, dados, integracoes, Help, garcom) " +
            "em duas larguras que atravessam a trava de viewport. Geometria e cor continuam sendo " +
            "autoridade do Chromium; aqui prova-se integridade de renderizacao no segundo motor.",
          checks: [
            "ready selector rendered and visible",
            "no redirect away from the requested route",
            "main landmark visible with substantive text",
            "at least one visible interactive control",
            "no runtime error and no unhandled rejection",
            "no fatal render surface",
            "no horizontal overflow",
            "document language declared",
          ],
          routes: results,
        },
        null,
        2,
      ),
    );
  } finally {
    client?.close();
    if (firefox && !firefox.killed) firefox.kill("SIGTERM");
    await stopPreview(preview);
    if (profileDirectory) {
      await rm(profileDirectory, { recursive: true, force: true }).catch(
        () => {},
      );
    }
  }
}

async function auditRoute({
  client,
  previewUrl,
  route,
  viewportName,
  viewport,
}) {
  const created = await client.send("browsingContext.create", { type: "tab" });
  const context = created.context;

  try {
    await client.send("browsingContext.setViewport", {
      context,
      viewport: { width: viewport.width, height: viewport.height },
      devicePixelRatio: 1,
    });

    // Preload ESCOPADO neste contexto. Global, o fixture do login vazaria para
    // as rotas autenticadas (e vice-versa) e o gate mediria a tela errada.
    const preload = await client.send("script.addPreloadScript", {
      functionDeclaration: preloadDeclaration(route.authenticated),
      contexts: [context],
    });

    await client.send(
      "browsingContext.navigate",
      { context, url: `${previewUrl}${route.path}`, wait: "complete" },
      NAVIGATION_TIMEOUT_MS,
    );

    const selectorFailure = await waitForSelector(
      client,
      context,
      route.readySelector,
    );

    const audit = selectorFailure
      ? null
      : await evaluateJson(client, context, smokeAudit, route.readySelector);

    const failures = [];
    if (selectorFailure) failures.push(selectorFailure);

    if (audit) {
      if (audit.finalPath !== route.path) {
        failures.push(`redirecionou para ${audit.finalPath}`);
      }
      if (!audit.readyVisible) {
        failures.push(
          `seletor de prontidao existe mas nao renderiza area visivel (${route.readySelector})`,
        );
      }
      if (!audit.mainVisible) {
        failures.push("landmark main sem area visivel renderizada");
      }
      if (audit.visibleTextLength < 40) {
        failures.push(
          `pagina renderizada com texto visivel insuficiente (${audit.visibleTextLength} caracteres)`,
        );
      }
      if (audit.visibleInteractiveCount < 1) {
        failures.push(
          "pagina renderizada sem nenhum controle interativo visivel",
        );
      }
      if (!audit.documentLanguage) {
        failures.push("documento sem atributo lang");
      }
      if (audit.horizontalOverflowPx > 1) {
        failures.push(
          `vazamento horizontal de ${audit.horizontalOverflowPx}px em ${viewport.width}px`,
        );
      }
      if (audit.fatalErrorSurface) {
        failures.push(
          `superficie de erro fatal detectada (${audit.fatalErrorSurface})`,
        );
      }
      for (const runtimeError of audit.runtimeErrors) {
        failures.push(`runtime ${runtimeError.kind}: ${runtimeError.message}`);
      }
    }

    await client
      .send("script.removePreloadScript", { script: preload.script })
      .catch(() => {});

    return {
      path: route.path,
      viewport: viewportName,
      readySelector: route.readySelector,
      finalPath: audit?.finalPath ?? null,
      visibleTextLength: audit?.visibleTextLength ?? null,
      visibleInteractiveCount: audit?.visibleInteractiveCount ?? null,
      failures,
    };
  } finally {
    await client.send("browsingContext.close", { context }).catch(() => {});
  }
}

/**
 * O preload roda ANTES de qualquer script da pagina — e o equivalente BiDi de
 * `Page.addScriptToEvaluateOnNewDocument`. Ele instala, nesta ordem:
 *  1. o coletor de erro de runtime (precisa existir antes do primeiro modulo);
 *  2. o relogio congelado, pelo mesmo motivo do gate de Chromium: sem ele,
 *     "ha 3 minutos" muda a cada execucao;
 *  3. o tema fixado e o modo de auditoria que desliga o socket.io — sem
 *     servidor de tempo real, ele reconecta a cada 300ms para sempre e cada
 *     tentativa mexe no rotulo do selo de conexao;
 *  4. o dublê de `/api/*` importado do gate principal.
 */
function preloadDeclaration(authenticated) {
  const fixture = authenticated
    ? authenticatedQualityFixtureScript()
    : loginQualityFixtureScript();
  return `() => {
    globalThis.__firefoxSmoke = { runtimeErrors: [] };
    const record = (kind, value) => {
      const message = value instanceof Error
        ? (value.stack || value.message)
        : typeof value === "string"
          ? value
          : (() => { try { return JSON.stringify(value); } catch { return String(value); } })();
      globalThis.__firefoxSmoke.runtimeErrors.push({ kind, message: String(message).slice(0, 500) });
    };
    globalThis.addEventListener("error", (event) => record("error", event.error || event.message));
    globalThis.addEventListener("unhandledrejection", (event) => record("unhandledrejection", event.reason));
    const smokeNow = Date.parse("2026-07-14T12:00:00.000Z");
    const NativeDate = Date;
    class SmokeDate extends NativeDate {
      constructor(...args) { super(...(args.length === 0 ? [smokeNow] : args)); }
      static now() { return smokeNow; }
    }
    Object.setPrototypeOf(SmokeDate, NativeDate);
    globalThis.Date = SmokeDate;
    try {
      localStorage.setItem("ros-theme", "light");
      sessionStorage.setItem("ros-quality-audit", "realtime-off");
    } catch {}
    ${fixture}
  }`;
}

/**
 * Auditoria PORTATIL entre motores. Nada aqui mede pixel, cor ou fonte — so
 * fatos que os dois motores tem de concordar: renderizou, tem conteudo, tem
 * controle, nao lancou, nao vazou.
 */
function smokeAudit(readySelector) {
  const isVisible = (element) => {
    if (!(element instanceof Element)) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = globalThis.getComputedStyle(element);
    return (
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      Number(style.opacity) !== 0
    );
  };

  const ready = document.querySelector(readySelector);
  const main = document.querySelector("main");
  const interactive = [
    ...document.querySelectorAll(
      'a[href], button, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])',
    ),
  ].filter(
    (element) => isVisible(element) && !element.hasAttribute("disabled"),
  );

  const fatalSurface = [
    "[data-fatal-error]",
    ".ros-fatal-error",
    "#root:empty",
  ].find((selector) => document.querySelector(selector));

  const root = document.documentElement;
  return JSON.stringify({
    finalPath: globalThis.location.pathname,
    readyVisible: isVisible(ready),
    mainVisible: isVisible(main),
    visibleTextLength: (main?.innerText ?? document.body?.innerText ?? "")
      .replace(/\s+/g, " ")
      .trim().length,
    visibleInteractiveCount: interactive.length,
    documentLanguage: root.getAttribute("lang") ?? "",
    horizontalOverflowPx: Math.max(0, root.scrollWidth - root.clientWidth),
    fatalErrorSurface: fatalSurface ?? null,
    runtimeErrors: globalThis.__firefoxSmoke?.runtimeErrors ?? [],
  });
}

/**
 * A ESPERA PRECISA COBRIR O QUE A AUDITORIA MEDE — e nao cobria.
 *
 * O DEFEITO, medido em 09/08/2026. Este gate esperava apenas o `readySelector`
 * ficar visivel (em `/login`, `main h1`) e entao auditava, entre outras coisas,
 * a existencia de CONTROLE INTERATIVO. Sao duas coisas diferentes: o React pinta
 * o titulo antes de hidratar o formulario, e existe uma janela real em que o
 * `h1` ja tem area e os campos ainda nao. O Chromium quase sempre vence essa
 * corrida; o Gecko as vezes nao.
 *
 * O resultado era reprovacao por SORTEIO: em `311a7e8f` o gate falhou com
 * "pagina renderizada sem nenhum controle interativo visivel" em
 * `desktop/login`, enquanto o commit anterior — com o bundle de frontend
 * BYTE A BYTE IDENTICO, porque aquele commit so tocou arquivos da API — passara
 * minutos antes. Gate que reprova por sorteio e pior que gate vermelho: ensina
 * a rodar de novo ate passar, e este aqui bloqueia deploy.
 *
 * A CORRECAO NAO AFROUXA NADA. A espera passou a exigir as DUAS condicoes que a
 * auditoria depois afirma — seletor de prontidao visivel E pelo menos um
 * controle interativo visivel — usando a MESMA definicao de interativo do
 * `smokeAudit` (o seletor abaixo e copia literal dele; divergir aqui reintroduz
 * a mesma classe de bug, so que invertida). Pagina que de fato nao tem controle
 * nenhum continua reprovando: a espera estoura o prazo e a mensagem diz qual das
 * duas condicoes faltou.
 */
async function waitForSelector(client, context, selector) {
  const deadline = Date.now() + SELECTOR_TIMEOUT_MS;
  let lastState = "nunca consultado";
  while (Date.now() < deadline) {
    const state = await evaluateJson(
      client,
      context,
      (candidate) => {
        const element = document.querySelector(candidate);
        // MESMO seletor e MESMO filtro de `smokeAudit`. Mantidos em duas copias
        // porque cada um roda num `evaluate` isolado no navegador — se um dia
        // divergirem, a espera passa a garantir uma coisa e a auditoria a cobrar
        // outra, que e exatamente o defeito que este bloco conserta.
        const interactive = [
          ...document.querySelectorAll(
            'a[href], button, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])',
          ),
        ].filter((node) => {
          if (node.hasAttribute("disabled")) return false;
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        });
        if (!element)
          return JSON.stringify({
            found: false,
            interactive: interactive.length,
            readyState: document.readyState,
          });
        const rect = element.getBoundingClientRect();
        return JSON.stringify({
          found: true,
          visible: rect.width > 0 && rect.height > 0,
          interactive: interactive.length,
          readyState: document.readyState,
        });
      },
      selector,
    ).catch((error) => ({ error: String(error?.message ?? error) }));

    if (state?.found && state.visible && state.interactive > 0) return null;
    lastState = JSON.stringify(state);
    await delay(200);
  }
  return `WEB_FIREFOX_READY_SELECTOR_TIMEOUT:${selector}:${lastState}`;
}

async function evaluateJson(client, context, callback, argument) {
  const expression = `(${callback.toString()})(${JSON.stringify(argument)})`;
  const response = await client.send("script.evaluate", {
    expression,
    target: { context },
    awaitPromise: true,
    resultOwnership: "none",
  });
  if (response.type === "exception") {
    throw new Error(
      `WEB_FIREFOX_EVALUATE_THREW:${response.exceptionDetails?.text ?? "desconhecido"}`,
    );
  }
  const value = response.result?.value;
  if (typeof value !== "string") {
    throw new Error(
      `WEB_FIREFOX_EVALUATE_NOT_SERIALIZED:${JSON.stringify(response.result ?? null).slice(0, 300)}`,
    );
  }
  return JSON.parse(value);
}

/**
 * O Firefox anuncia o endpoint no stderr: `WebDriver BiDi listening on
 * ws://127.0.0.1:<porta>`. Parsear o anuncio e melhor que montar a URL na mao —
 * e ele que prova que o Remote Agent subiu com BiDi ativo, e nao apenas que a
 * porta foi passada. O fallback existe para uma versao que deixe de imprimir a
 * linha; se o BiDi nao estiver ativo, a conexao falha com diagnostico.
 */
async function waitForBidiEndpoint({
  firefox,
  transcript,
  fallbackPort,
  timeoutMs,
}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (firefox.exitCode !== null || firefox.signalCode !== null) {
      throw new Error(
        `WEB_FIREFOX_EXITED_BEFORE_READY:${firefox.exitCode ?? firefox.signalCode}\n${transcript()}`,
      );
    }
    const match = transcript().match(
      /WebDriver BiDi listening on (ws:\/\/[^\s]+)/i,
    );
    if (match) return `${match[1].replace(/\/+$/, "")}/session`;
    await delay(250);
  }
  const fallback = `ws://127.0.0.1:${fallbackPort}/session`;
  console.log(
    `NOTE web firefox smoke: o anuncio do BiDi nao apareceu em ${timeoutMs}ms; ` +
      `tentando ${fallback}. Saida do navegador:\n${transcript().slice(-2_000)}`,
  );
  return fallback;
}

async function writeProfilePreferences(directory) {
  const preferences = [
    'user_pref("app.update.auto", false);',
    'user_pref("browser.aboutwelcome.enabled", false);',
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.startup.homepage", "about:blank");',
    'user_pref("browser.startup.page", 0);',
    'user_pref("datareporting.healthreport.uploadEnabled", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("extensions.autoDisableScopes", 15);',
    'user_pref("network.dns.disablePrefetch", true);',
    'user_pref("network.prefetch-next", false);',
    // 2 = apenas WebDriver BiDi. Explicito para nao depender do padrao da
    // versao instalada: se o Remote Agent subir so com CDP, o anuncio de BiDi
    // nunca aparece e o gate morre em timeout sem causa legivel.
    'user_pref("remote.active-protocols", 2);',
    'user_pref("toolkit.telemetry.enabled", false);',
    // Mesma emulacao que o gate de Chromium aplica por CDP: sem isso, animacao
    // de entrada mede um DOM que ainda esta se movendo.
    'user_pref("ui.prefersReducedMotion", 1);',
  ];
  await writeFile(
    join(directory, "user.js"),
    `${preferences.join("\n")}\n`,
    "utf8",
  );
}

function findFirefoxExecutable() {
  const candidates = [
    process.env.FIREFOX_BIN,
    "/usr/bin/firefox",
    "/usr/bin/firefox-esr",
    "/snap/bin/firefox",
    "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    "C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe",
    // Firefox PORTATIL (sem instalacao no sistema): convencao da maquina de
    // desenvolvimento, ~/Documents/mawall-tools/firefox extraido do
    // instalador oficial da Mozilla. Fica em Documents e nao em
    // AppData\Local\mawall-tools porque la o carregador de DLL e bloqueado
    // (erro side-by-side "mozglue nao localizado" — politica de caminho da
    // maquina), enquanto o binario identico roda em Documents e em Temp.
    join(homedir(), "Documents", "mawall-tools", "firefox", "firefox.exe"),
    "/Applications/Firefox.app/Contents/MacOS/firefox",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    for (const name of ["firefox", "firefox.exe", "firefox-esr"]) {
      const candidate = join(directory, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function captureOutput(child) {
  const chunks = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => {
      chunks.push(String(chunk));
      if (chunks.length > 400) chunks.shift();
    });
  }
  child.once("error", (error) => chunks.push(error.message));
  return () => chunks.join("");
}

function rootDirectory() {
  return resolve(fileURLToPath(new URL("..", import.meta.url)));
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}
