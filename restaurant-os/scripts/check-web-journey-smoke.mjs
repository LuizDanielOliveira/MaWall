#!/usr/bin/env node
/**
 * SMOKE DE JORNADA EM NAVEGADOR — o salão ponta a ponta, na UI real.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * O QUE É REAL E O QUE É DUBLÊ (leia isto antes de citar este gate como prova)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * REAL — sem simulação de nenhum tipo:
 *   • O ARTEFATO. `apps/web/dist` construído, servido pelo mesmo preview
 *     comprimido do gate de qualidade (`startCompressedPreview`).
 *   • O NAVEGADOR. Chromium headless de verdade, dirigido por CDP cru.
 *   • O TOQUE. Cada passo é `Input.dispatchMouseEvent` nas coordenadas do
 *     elemento, com verificação de `elementFromPoint` ANTES do clique: se algo
 *     estiver por cima do botão, o passo falha em vez de "clicar através".
 *     Nenhum passo chama handler de React na mão.
 *   • O APP. Router, React Query, i18n, fila offline, formatação de dinheiro,
 *     estado de sessão — tudo é o código que vai para produção. A troca explícita
 *     garçom/caixa recarrega o app conservando o estado do dublê.
 *   • O ROTEIRO. A sequência é a do salão: abrir mesa → lançar item → enviar →
 *     produção/entrega → pedir conta → garçom informa recebimento → caixa
 *     confere e confirma → fechar. As afirmações são de
 *     EFEITO VISÍVEL (o que apareceu na tela), não de "a requisição saiu 200".
 *
 * DUBLÊ — declarado, não escondido:
 *   • O BACKEND. `/api/*` é atendido por uma MÁQUINA DE ESTADO no próprio
 *     documento (`journeyApiDouble`), não pelo NestJS. Ela é ENCADEADA: cada
 *     resposta depende do que os passos anteriores escreveram, então a
 *     progressão de estado é real dentro da jornada — o que ela NÃO prova é o
 *     comportamento do servidor.
 *   • As regras de negócio que o dublê reproduz foram copiadas do serviço real,
 *     com a referência ao lado (ex.: conta só nasce com a sessão —
 *     `table-sessions.service.ts:361`; item só entra na conta no ENVIO —
 *     `orders.service.ts:1310`; pedir conta com produção pendente é recusado —
 *     `bills.service.ts:402`). Se o serviço mudar e o dublê não, este gate fica
 *     verde medindo um contrato velho: quem prova o servidor é
 *     `services/api/src/journey/salon-journey.integration.spec.ts`.
 *   • A COZINHA. O passo que leva o ticket a READY é do KDS — outra tela, outro
 *     ator. Aqui ele é executado pelo dublê e aparece no relatório com
 *     `kind: "double"`, separado dos passos de UI. Nenhum passo de UI é
 *     simulado.
 *   • O TEMPO. Relógio congelado (mesma técnica do gate de qualidade), senão
 *     "há 3 minutos" muda a cada execução.
 *
 * Ou seja: isto NÃO é e2e. É a metade que faltava — o FLUXO no navegador. A
 * outra metade (servidor, banco, journal) já existe e roda em integração.
 * `journey-harness.ts` declara este smoke como o follow-up honesto das
 * dimensões de UI (idioma/tema) que um teste de Node não pode afirmar.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * AS TRÊS DIMENSÕES QUE ESTE GATE FECHA (§9.6 do veredito pré-W2)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * nº17 JORNADA EM NAVEGADOR. O gate de qualidade visita rotas ISOLADAS: prova
 *      as TELAS, nunca o FLUXO. Aqui a mesa aberta no passo 1 é a mesma que
 *      recebe item no 3, conta no 10 e liberação no 13.
 *
 * nº16 pt-BR / en-US. A jornada INTEIRA roda duas vezes, uma por idioma — o
 *      idioma vem de onde vem em produção: `locale` das configurações da filial
 *      (`settings-context.tsx:53` → `setAppLanguage`). Cada passo afirma que o
 *      rótulo-âncora mudou de idioma e que NENHUMA chave crua
 *      (`waiter.detail.openTable`) vazou para a tela — o modo de falha real do
 *      catálogo dividido em partes lazy.
 *
 * nº18 ESTADO VAZIO. Uma passagem dedicada por mesa sem pedido, lista sem
 *      resultado, rascunho sem item e conta sem valor, afirmando que aparece o
 *      ESTADO VAZIO — e não erro, nem tela branca.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * CUSTO DE CI — a decisão, e por que ela é esta
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * UM viewport do garçom (`waiter-360`), caixa em desktop e UM tema (claro).
 * A matriz do gate de qualidade
 * já cobre 9 larguras × 2 temas × ~26 rotas do garçom e do admin: repetir isso
 * aqui multiplicaria por 4 o passo mais caro do CI para reprovar as mesmas
 * coisas com outro nome. O que este gate mede — sequência, transição de estado
 * e texto — é INVARIANTE de largura e de tema; o que varia com largura e tema
 * (geometria, contraste, overflow) continua sendo autoridade daquele gate.
 * A dimensão que este gate acrescenta é IDIOMA, e essa roda duas vezes.
 *
 * `--viewport=` e `--theme=dark` existem para investigação local; o CI usa o
 * padrão.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * COMO ELE FALHA
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Cada passo tem um EFEITO esperado com prazo. Estourou o prazo, o relatório
 * mostra o passo, o seletor, a URL, o texto visível no momento e a transcrição
 * HTTP completa da jornada (inclusive as chamadas que o dublê NÃO reconheceu —
 * um endpoint novo no app sem par aqui reprova em vez de virar 503 silencioso).
 */

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} from "./check-web-browser-quality.mjs";
import {
  JOURNEY_ANCHORS,
  JOURNEY_STEP_CONTRACT,
  EMPTY_STATE_CONTRACT,
  detectForeignLabels,
  detectRawI18nKeys,
  moneyCents,
  moneyDigits,
} from "./lib/journey-smoke-contract.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

const VIEWPORTS = {
  "waiter-360": { width: 360, height: 800, deviceScaleFactor: 1, mobile: true },
  "waiter-430": { width: 430, height: 932, deviceScaleFactor: 1, mobile: true },
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
};

const requestedViewport =
  process.argv
    .find((argument) => argument.startsWith("--viewport="))
    ?.slice("--viewport=".length) ?? "waiter-360";
const requestedTheme = process.argv.includes("--theme=dark") ? "dark" : "light";
const requestedLocales = process.argv
  .find((argument) => argument.startsWith("--locale="))
  ?.slice("--locale=".length)
  .split(",")
  .filter(Boolean) ?? ["pt-BR", "en-US"];
const screenshotsDirectory = process.argv
  .find((argument) => argument.startsWith("--screenshots-dir="))
  ?.slice("--screenshots-dir=".length);

const STEP_TIMEOUT_MS = 15_000;
const FROZEN_NOW = "2026-07-14T12:00:00.000Z";

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(
      `FAIL web journey smoke: ${
        error instanceof Error ? (error.stack ?? error.message) : String(error)
      }`,
    );
    process.exit(1);
  });
}

async function main() {
  const viewport = VIEWPORTS[requestedViewport];
  if (!viewport) {
    throw new Error(
      `WEB_JOURNEY_UNKNOWN_VIEWPORT:${requestedViewport}. Disponíveis: ${Object.keys(VIEWPORTS).join(", ")}`,
    );
  }
  if (!existsSync(resolve(root, "apps/web/dist/index.html"))) {
    throw new Error(
      "WEB_JOURNEY_BUILD_MISSING: execute `pnpm --filter @restaurant-os/web build` antes do smoke",
    );
  }

  let preview;
  let browser;
  let browserProfile;

  try {
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort);
    await waitForHttp(
      `${previewUrl}/waiter/tables`,
      20_000,
      "WEB_JOURNEY_PREVIEW_NOT_READY",
    );

    const debuggingPort = await availablePort();
    browserProfile = await mkdtemp(join(tmpdir(), "restaurant-os-journey-"));
    browser = launchBrowser({
      debuggingPort,
      userDataDirectory: browserProfile,
    });
    const browserOutput = captureOutput(browser);
    const version = await waitForBrowserJson({
      url: `http://127.0.0.1:${debuggingPort}/json/version`,
      timeoutMs: 60_000,
      code: "WEB_JOURNEY_BROWSER_NOT_READY",
      browser,
      browserOutput,
    });

    const runs = [];
    for (const locale of requestedLocales) {
      runs.push(
        await runScenario({
          browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
          previewUrl,
          viewport,
          locale,
          scenario: "journey",
        }),
      );
      runs.push(
        await runScenario({
          browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
          previewUrl,
          viewport,
          locale,
          scenario: "empty",
        }),
      );
    }

    const failures = runs.flatMap((run) =>
      run.failures.map(
        (failure) => `${run.locale}/${run.scenario}: ${failure}`,
      ),
    );
    failures.push(...crossLocaleFailures(runs));

    if (failures.length > 0) {
      console.error(
        [
          "FAIL web journey smoke",
          ...failures.map((failure) => `- ${failure}`),
          `STEPS:${JSON.stringify(
            runs.map((run) => ({
              locale: run.locale,
              scenario: run.scenario,
              steps: run.steps,
            })),
            null,
            2,
          )}`,
          `HTTP:${JSON.stringify(
            runs.map((run) => ({
              locale: run.locale,
              scenario: run.scenario,
              requests: run.requests,
            })),
          )}`,
        ].join("\n"),
      );
      // Preserve the finally block: a failed browser step must also stop
      // Chromium and the preview instead of orphaning their processes.
      process.exitCode = 1;
      return;
    }

    console.log(
      JSON.stringify(
        {
          gate: "web-journey-smoke",
          browser: version.Browser,
          honesty: {
            real: [
              "built apps/web artifact served by the quality preview",
              "headless Chromium driven over raw CDP",
              "hit-tested pointer input (elementFromPoint before every tap)",
              "router, react-query, i18n and offline queue are production code",
              "assertions are on rendered effect, not on HTTP status",
            ],
            doubled: [
              "the /api backend is an in-page chained state machine, not NestJS",
              "kitchen READY transition (KDS actor) is applied by the double and reported as kind=double",
              "cashier/waiter identities switch explicitly in the fixture; login security is covered by API integration tests",
              "the clock is frozen",
            ],
            notProven: [
              "server behaviour, database state and event journal — that is services/api/src/journey/salon-journey.integration.spec.ts",
              "geometry, colour and contrast — that is check-web-browser-quality.mjs",
            ],
          },
          matrix: {
            viewport: requestedViewport,
            cashierViewport: "desktop",
            theme: requestedTheme,
            locales: requestedLocales,
            rationale:
              "The waiter uses the selected viewport and the cashier uses desktop, as required by the app viewport gate. One theme; geometry remains covered by the browser quality matrix. This gate adds chained role handoff and LANGUAGE.",
          },
          runs: runs.map((run) => ({
            locale: run.locale,
            scenario: run.scenario,
            steps: run.steps.map((step) => ({
              id: step.id,
              kind: step.kind,
              effect: step.effect,
              durationMs: step.durationMs,
            })),
            requestCount: run.requests.length,
            // Quanto o app levou para terminar de trocar de idioma. Fica no
            // relatório porque é a medida que mostraria uma regressão nessa
            // corrida voltando a crescer.
            languageSettledMs: run.languageSettledMs ?? null,
            anchors: run.anchors,
            screenshots: run.screenshots,
          })),
        },
        null,
        2,
      ),
    );
  } finally {
    if (browser && !browser.killed) browser.kill("SIGTERM");
    await stopPreview(preview);
    if (browserProfile) {
      await rm(browserProfile, { recursive: true, force: true }).catch(
        () => {},
      );
    }
  }
}

/**
 * Rótulos-âncora colhidos em idiomas diferentes têm de DIVERGIR. Sem esta
 * afirmação, um catálogo `en-US` que caísse no fallback pt-BR passaria — que é
 * exatamente o modo de falha do carregamento por partes: a parte `waiter` do
 * idioma novo não chega, e a tela continua em português sem erro nenhum.
 */
function crossLocaleFailures(runs) {
  const failures = [];
  const byScenario = new Map();
  for (const run of runs) {
    const bucket = byScenario.get(run.scenario) ?? [];
    bucket.push(run);
    byScenario.set(run.scenario, bucket);
  }
  for (const [scenario, bucket] of byScenario) {
    if (bucket.length < 2) continue;
    const [first, ...rest] = bucket;
    for (const other of rest) {
      for (const key of Object.keys(first.anchors)) {
        const left = first.anchors[key];
        const right = other.anchors[key];
        if (right === undefined) continue;
        if (left === right) {
          failures.push(
            `${scenario}: o rótulo "${key}" é idêntico em ${first.locale} e ${other.locale} ("${left}") — o catálogo do segundo idioma não foi aplicado`,
          );
        }
      }
    }
  }
  return failures;
}

async function runScenario({
  browserHttpUrl,
  previewUrl,
  viewport,
  locale,
  scenario,
}) {
  const target = await requestJson(
    `${browserHttpUrl}/json/new?${encodeURIComponent("about:blank")}`,
    { method: "PUT" },
  );
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const run = {
    locale,
    scenario,
    steps: [],
    anchors: {},
    requests: [],
    screenshots: [],
    failures: [],
  };

  try {
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Network.enable"),
    ]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    // Keep the real app/network journey isolated from a host-level Kaspersky
    // response rewrite. Its parser-blocking script is injected before the
    // built document CSP and hangs under restricted network access; it is not
    // emitted by this artifact or allowed by the product policy. Only those
    // known antivirus URLs are blocked, before the first navigation.
    await cdp.send("Network.setBlockedURLs", {
      urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor,
      mobile: viewport.mobile,
      screenWidth: viewport.width,
      screenHeight: viewport.height,
    });
    // Emulação de TOQUE fica desligada de propósito. A largura do celular é o
    // que importa aqui (é ela que decide qual shell monta — viewport-gate.js);
    // ligar a emulação de dispositivo faria o Chromium converter o ponteiro em
    // gesto, e o que este gate precisa do clique é determinismo, não semântica
    // de toque. Alvo de toque, `pointer: coarse` e gesto continuam sendo
    // auditados nos três viewports de celular do gate de qualidade.
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: false,
      maxTouchPoints: 1,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: environmentScript(requestedTheme),
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(${journeyApiDouble.toString()})(${JSON.stringify(
        seedFor(locale, scenario),
      )});`,
    });

    await cdp.send("Page.navigate", { url: `${previewUrl}/waiter/tables` });
    await waitForCondition(
      cdp,
      () => document.readyState === "complete",
      undefined,
      20_000,
      "document.readyState",
    );

    const context = { cdp, run, previewUrl, viewport };
    await waitForLanguageSettled(context);
    if (scenario === "journey") await driveJourney(context);
    else await driveEmptyStates(context);

    run.requests = await evaluate(
      cdp,
      () => globalThis.__journey?.log ?? [],
      undefined,
    );
    const unmatched = run.requests.filter((entry) => entry.matched === false);
    if (unmatched.length > 0) {
      run.failures.push(
        `o dublê não reconheceu ${unmatched.length} chamada(s) do app: ${unmatched
          .map((entry) => `${entry.method} ${entry.path}`)
          .join(
            ", ",
          )}. Um endpoint novo sem par aqui não pode passar como 503 silencioso.`,
      );
    }
  } catch (error) {
    await captureJourneyScreenshot({ cdp, run }, "failure").catch(() => {});
    const diagnostic = await snapshot(cdp).catch(() => null);
    run.failures.push(
      `${error instanceof Error ? error.message : String(error)}${
        diagnostic
          ? ` | url=${diagnostic.path} | visível="${diagnostic.text.slice(0, 400)}"`
          : ""
      }`,
    );
    run.requests = await evaluate(
      cdp,
      () => globalThis.__journey?.log ?? [],
      undefined,
    ).catch(() => []);
  } finally {
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }

  return run;
}

// ────────────────────────────────────────────────────────────────── idioma ──

/**
 * ESPERA A TROCA DE IDIOMA CONVERGIR — e prova que ela converge.
 *
 * O idioma não vem de uma flag do teste: vem do `locale` das configurações da
 * filial, exatamente como em produção (`settings-context.tsx:53`). Ou seja, o
 * app SOBE em pt-BR e troca quando as configurações chegam, e a troca é
 * assíncrona em duas frentes — o catálogo NÚCLEO e a PARTE `waiter`, que é lazy
 * e chega junto com a rota.
 *
 * Enquanto as duas não se encontram, a tela fica MISTURADA: foi o que este gate
 * flagrou na segunda execução em inglês (cartão de prioridade em inglês, chips
 * de filtro em português, zero erros no console). Por isso a jornada só começa
 * depois que a convergência acontece — e o prazo para convergir é uma
 * afirmação, não uma cortesia: se em 10s ainda houver rótulo do outro idioma na
 * tela, isso é defeito e o gate reprova, mostrando o texto misturado.
 */
async function waitForLanguageSettled(context) {
  const { locale } = context.run;
  const expectedFilterChip = JOURNEY_ANCHORS[locale]["tables.filters.all"];
  const startedAt = Date.now();
  const deadline = startedAt + 10_000;
  let last = null;
  while (Date.now() < deadline) {
    const state = await snapshot(context.cdp);
    const foreign = detectForeignLabels(state.text, locale);
    const chips = await textsOf(context.cdp, ".wt-filter-chips .wt-chip");
    if (foreign.length === 0 && chips[2] === expectedFilterChip) {
      context.run.languageSettledMs = Date.now() - startedAt;
      return;
    }
    last = { foreign, chips, text: state.text.slice(0, 300) };
    await delay(120);
  }
  throw new Error(
    `LANGUAGE_NEVER_SETTLED:${locale}: a tela seguiu com rótulo do outro idioma depois de 10s — ${JSON.stringify(last)}`,
  );
}

// ───────────────────────────────────────────────────────────────── jornada ──

/**
 * A JORNADA. Cada `step` declara o efeito que espera VER; se ele não aparecer
 * no prazo, o passo lança com a tela do momento em anexo. A ordem é a do salão
 * e o estado é acumulado: a mesa aberta no passo 1 é a que fecha no passo 12.
 */
async function driveJourney(context) {
  const { locale } = context.run;
  const anchors = JOURNEY_ANCHORS[locale];
  const totalCents = 4890;

  await step(context, "01-floor-list", "ui", async () => {
    await waitForSelector(context.cdp, ".wt-page.wt-floor-page");
    // Garçom "puro" abre no filtro "Minhas mesas" (waiter-data.ts:78). A mesa
    // livre não é de ninguém: o filtro precisa ser trocado na UI, como no
    // tablet — e a troca é também a primeira âncora de idioma.
    const chips = await textsOf(context.cdp, ".wt-filter-chips .wt-chip");
    assertEqual(
      chips[2],
      anchors["tables.filters.all"],
      "terceiro chip de filtro («todas», WaiterTables.tsx:30)",
    );
    context.run.anchors["tables.filters.all"] = chips[2];
    await tap(context.cdp, ".wt-filter-chips .wt-chip:nth-of-type(3)");
    await waitForCondition(
      context.cdp,
      () => document.querySelectorAll(".wt-table-rows .wt-table-row").length,
      undefined,
      STEP_TIMEOUT_MS,
      "linhas de mesa",
      (value) => value === 3,
    );
    return "salão lista as 3 mesas do cenário no filtro «todas»";
  });

  await step(context, "02-open-table", "ui", async () => {
    const rowAction = await text(
      context.cdp,
      ".wt-table-rows .wt-table-row:nth-of-type(1) .wt-table-row-action",
    );
    assertEqual(
      rowAction,
      anchors["tables.action.open"],
      "ação primária da mesa livre",
    );
    context.run.anchors["tables.action.open"] = rowAction;
    await tap(
      context.cdp,
      ".wt-table-rows .wt-table-row:nth-of-type(1) .wt-table-row-action",
    );
    await waitForSelector(context.cdp, ".wt-open-panel");
    const cta = await text(context.cdp, ".wt-open-panel .wt-primary-cta");
    assertIncludes(
      [cta],
      anchors["detail.openTable"],
      "CTA de abertura da mesa",
    );
    context.run.anchors["detail.openTable"] = cta;
    // Duas pessoas é o padrão; o incremento prova que o stepper é operável no
    // toque e que o valor sai daqui para o corpo da requisição.
    await tap(context.cdp, ".wt-open-panel .wt-stepper button:nth-of-type(2)");
    await waitForCondition(
      context.cdp,
      () =>
        document.querySelector(".wt-open-panel .wt-stepper strong")
          ?.textContent,
      undefined,
      STEP_TIMEOUT_MS,
      "contador de pessoas",
      (value) => String(value).trim() === "3",
    );
    await tap(context.cdp, ".wt-open-panel .wt-primary-cta");
    await waitForCondition(
      context.cdp,
      () => globalThis.location.pathname,
      undefined,
      STEP_TIMEOUT_MS,
      "rota após abrir a mesa",
      (value) => String(value).endsWith("/order"),
    );
    const world = await world_(context.cdp);
    assertEqual(world.tables[0].status, "OCCUPIED", "status da mesa no dublê");
    assertEqual(world.sessions[0].partySize, 3, "pessoas gravadas na sessão");
    return "sessão aberta com 3 pessoas, mesa OCCUPIED e app na tela de pedido";
  });

  await step(context, "03-empty-draft", "ui", async () => {
    await waitForSelector(context.cdp, ".wt-page-cart");
    await assertCartReview(
      context.cdp,
      false,
      "revisão antes do primeiro item",
    );
    const cartItems = await evaluate(
      context.cdp,
      () => document.querySelectorAll(".wt-cart-review .wt-cart-item").length,
      undefined,
    );
    assertEqual(cartItems, 0, "itens antes do primeiro lançamento");
    const world = await world_(context.cdp);
    assertEqual(
      world.orders.length,
      0,
      "pedido não pode nascer sem lançamento",
    );
    await waitForCondition(
      context.cdp,
      () => document.querySelectorAll(".wt-product-list .wt-product").length,
      undefined,
      STEP_TIMEOUT_MS,
      "cardápio",
      (value) => value === 2,
    );
    return "cardápio com 2 produtos e nenhum rascunho — mesa recém-aberta não inventa pedido";
  });

  await step(context, "04-add-item", "ui", async () => {
    await tap(context.cdp, ".wt-product-list .wt-product:nth-of-type(1)");
    await waitForSelector(context.cdp, ".wt-cartbar-info");
    await assertCartReview(
      context.cdp,
      false,
      "adicionar não expande a revisão",
    );
    await tap(context.cdp, ".wt-cartbar-info");
    await assertCartReview(context.cdp, true, "revisão aberta pela barra");
    await waitForSelector(context.cdp, ".wt-cart-panel .wt-cart-item");
    const cartLine = await text(context.cdp, ".wt-cart-panel .wt-cart-item");
    assertIncludes([cartLine], "Risoto", "linha do carrinho");
    // A barra traz "1 item · R$ 48,90": o dinheiro é o FIM da sequência de
    // dígitos, e a contagem é o começo.
    const cartBar = await text(context.cdp, ".wt-cartbar .wt-cartbar-info");
    assertEqual(
      moneyDigits(cartBar).endsWith(String(totalCents)),
      true,
      `total do rascunho na barra do carrinho (visto: "${cartBar}")`,
    );
    const world = await world_(context.cdp);
    assertEqual(world.orders[0].items.length, 1, "itens no pedido do dublê");
    assertEqual(world.orders[0].status, "DRAFT", "status do pedido");
    assertEqual(
      world.bills[0].totalCents,
      0,
      "conta ANTES do envio (item só entra na conta no envio — orders.service.ts:1310)",
    );
    await tap(context.cdp, ".wt-cart-review > summary");
    await assertCartReview(context.cdp, false, "revisão recolhida pelo resumo");
    return "item no rascunho, barra do carrinho com o preço e conta ainda zerada";
  });

  await step(context, "05-send-order", "ui", async () => {
    const sendLabel = await text(context.cdp, ".wt-cartbar .wt-btn-primary");
    assertEqual(sendLabel, anchors["order.send"], "botão de enviar");
    context.run.anchors["order.send"] = sendLabel;
    await tap(context.cdp, ".wt-cartbar .wt-btn-primary");
    await waitForSelector(context.cdp, ".wt-order-receipt.is-sent");
    const receipt = await text(context.cdp, ".wt-order-receipt");
    assertIncludes([receipt], anchors["order.sentTitle"], "recibo de envio");
    context.run.anchors["order.sentTitle"] = anchors["order.sentTitle"];
    const world = await world_(context.cdp);
    assertEqual(
      world.orders[0].status,
      "IN_PREPARATION",
      "status do pedido após envio",
    );
    assertEqual(
      world.bills[0].totalCents,
      totalCents,
      "conta depois do envio (agora o item vale dinheiro)",
    );
    return "pedido enviado, recibo visível e conta passou a valer o preço do item";
  });

  await step(context, "06-back-to-table", "ui", async () => {
    await tap(context.cdp, ".wt-order-receipt button");
    await waitForSelector(context.cdp, ".wt-table-detail-page");
    const items = await text(context.cdp, ".wt-order-items-panel");
    assertIncludes([items], "Risoto", "painel de itens da mesa");
    await assertSummaryMoney(context.cdp, {
      total: totalCents,
      paid: 0,
      remaining: totalCents,
    });
    await waitForSelector(context.cdp, ".wt-business-rule");
    return "mesa mostra o item lançado, o total da conta e a regra de produção pendente";
  });

  /*
    A REGRA É DITA ANTES DA VIAGEM, e o dinheiro não se move.

    Este passo afirmava o contrário: tocar em «Fechar conta» com prato em
    produção, levar 400 do servidor (bills.service.ts:402) e ler a recusa numa
    faixa vermelha. A tela mudou de postura — a mesma regra que o servidor
    aplica ela agora consulta na filial (`blockBillRequestWithPendingProduction`)
    e ENUNCIA: a ação continua listada, desabilitada, com o motivo escrito ao
    lado dela, e a faixa do passo 06 explica a regra. Levar o cliente até um
    botão que devolve 400 deixou de ser o comportamento correto.

    O que se prova aqui NÃO afrouxou; mudou de lugar. Antes: «a recusa chega».
    Agora: «a recusa é anunciada, o motivo é legível na tela — não em tooltip,
    que numa PWA de toque ninguém dispara — NENHUMA requisição de fechamento
    sai do navegador, e a conta continua OPEN». A prova de que o servidor
    também recusa é do servidor, e vive nos testes dele.
  */
  await step(context, "07-bill-blocked-by-production", "ui", async () => {
    await tap(context.cdp, ".wt-secondary-actions summary");
    const actions = await textsOf(
      context.cdp,
      ".wt-secondary-action-list .wt-action-tile",
    );
    assertIncludes(
      actions,
      anchors["checkout.handoff.reviewBill"],
      "ação «pedir conta»",
    );
    context.run.anchors["checkout.handoff.reviewBill"] =
      anchors["checkout.handoff.reviewBill"];
    const tile = await evaluate(
      context.cdp,
      ({ needle }) => {
        const element = [
          ...document.querySelectorAll(
            ".wt-secondary-action-list .wt-action-tile",
          ),
        ].find((candidate) =>
          (candidate.textContent ?? "").replace(/\s+/g, " ").includes(needle),
        );
        if (!element) return null;
        const hint = element.querySelector(".wt-action-tile-hint");
        return {
          disabled: element.disabled === true,
          hint: (hint?.textContent ?? "").trim(),
        };
      },
      { needle: anchors["checkout.handoff.reviewBill"] },
    );
    assertEqual(Boolean(tile), true, "ação «pedir conta» na lista");
    assertEqual(
      tile.disabled,
      true,
      "«pedir conta» com produção pendente continua clicável e leva 400 na frente do cliente",
    );
    assertEqual(
      tile.hint.length > 0,
      true,
      "«pedir conta» está bloqueada sem dizer por quê (motivo visível ao lado da ação)",
    );
    assertEqual(
      detectRawI18nKeys([tile.hint]).length,
      0,
      `motivo do bloqueio mostra chave crua de i18n: ${JSON.stringify(tile.hint)}`,
    );
    // A regra que o servidor aplica está enunciada na tela ANTES da tentativa.
    await waitForSelector(context.cdp, ".wt-business-rule");
    const calls = await evaluate(
      context.cdp,
      () =>
        (globalThis.__journey?.log ?? []).filter((entry) =>
          entry.path.includes("/request-payment"),
        ).length,
      undefined,
    );
    assertEqual(calls, 0, "requisições de fechamento de conta emitidas");
    const world = await world_(context.cdp);
    assertEqual(
      world.bills[0].status,
      "OPEN",
      "conta continua OPEN com produção pendente",
    );
    return "produção pendente bloqueia «pedir conta» NA TELA, com motivo legível, sem requisição e com a conta ainda OPEN";
  });

  await step(context, "08-kitchen-ready", "double", async () => {
    const ready = await evaluate(
      context.cdp,
      () => globalThis.__journey.kitchen.markReady(),
      undefined,
    );
    assertEqual(ready, true, "cozinha marcou o ticket como pronto");
    return "PASSO DE DUBLÊ: o KDS (outra tela, outro ator) levou o ticket a READY";
  });

  await step(context, "09-deliver-ready", "ui", async () => {
    // Voltar ao salão e reabrir a mesa é o que o garçom faz — e é também o que
    // remonta as consultas, trazendo o ticket pronto sem inventar refetch.
    //
    // A volta é pela ABA INFERIOR, não pela seta de voltar da tela. Motivo
    // registrado, porque foi este gate que o descobriu: com o aviso de conexão
    // na tela (`.wt-connection-notice`, `position: fixed; top: 4.1rem`,
    // waiter-v3.css:318) o `elementFromPoint` do alvo devolve o ícone do aviso
    // — ou seja, a seta de voltar do detalhe da mesa fica COBERTA enquanto o
    // tablet está sem tempo real, que é exatamente quando o aviso existe. A
    // aba inferior é o caminho canônico no celular e não depende disso; a
    // sobreposição está reportada à parte e NÃO é tratada aqui como esperada.
    await tap(context.cdp, ".wt-bottomnav .wt-tab:nth-of-type(1)");
    await waitForSelector(context.cdp, ".wt-floor-page");
    await tap(
      context.cdp,
      ".wt-table-rows .wt-table-row:nth-of-type(1) .wt-table-row-main",
    );
    await waitForSelector(context.cdp, ".wt-table-detail-page");
    await waitForCondition(
      context.cdp,
      () =>
        document.querySelector(".wt-now-action .wt-primary-cta")?.textContent ??
        "",
      undefined,
      STEP_TIMEOUT_MS,
      "CTA de entrega",
      (value) => /1/.test(String(value)),
    );
    await tap(context.cdp, ".wt-now-action .wt-primary-cta");
    await waitForSelector(context.cdp, ".wt-toast-info");
    const notice = await text(context.cdp, ".wt-toast-info");
    assertEqual(
      notice,
      anchors["detail.deliveryConfirmed"],
      "aviso de entrega confirmada",
    );
    context.run.anchors["detail.deliveryConfirmed"] = notice;
    const world = await world_(context.cdp);
    assertEqual(world.tickets[0].status, "DELIVERED", "ticket entregue");
    return "entrega confirmada pelo garçom e ticket em DELIVERED";
  });

  await step(context, "10-request-bill", "ui", async () => {
    await tap(context.cdp, ".wt-secondary-actions summary");
    await tapByText(
      context.cdp,
      ".wt-secondary-action-list .wt-action-tile",
      anchors["checkout.handoff.reviewBill"],
    );
    await waitForSelector(context.cdp, ".wt-cashier-handoff");
    await tapByText(
      context.cdp,
      ".wt-checkout-page .wt-btn-primary",
      anchors["detail.closeBill"],
    );
    await waitForCondition(
      context.cdp,
      () => globalThis.__journey.snapshot().bills[0]?.status,
      undefined,
      STEP_TIMEOUT_MS,
      "conta encaminhada ao caixa",
      (value) => value === "PAYMENT_REQUESTED",
    );
    const world = await world_(context.cdp);
    assertEqual(world.bills[0].paidCents, 0, "encaminhar não recebe dinheiro");
    assertEqual(
      world.bills[0].payments.length,
      0,
      "encaminhar não cria pagamento",
    );
    assertEqual(
      world.tables[0].status,
      "WAITING_PAYMENT",
      "mesa aguardando o caixa",
    );
    const handoff = await text(context.cdp, ".wt-cashier-handoff");
    assertIncludes(
      [handoff],
      anchors["checkout.handoff.waitingTitle"],
      "estado de espera pelo caixa",
    );
    context.run.anchors["checkout.handoff.waitingTitle"] =
      anchors["checkout.handoff.waitingTitle"];
    const balance = await evaluate(context.cdp, () =>
      [...document.querySelectorAll(".wt-payment-balance strong")].map(
        (node) => node.textContent ?? "",
      ),
    );
    assertEqual(
      balance.some((value) => moneyCents(value) === totalCents),
      true,
      "saldo integral preservado no handoff",
    );
    const financialWrites = await evaluate(context.cdp, () =>
      globalThis.__journey.log.filter(
        (entry) =>
          entry.method !== "GET" &&
          /\/bills\/[^/]+\/(payments|close|split)(?:\/|$)/.test(entry.path),
      ),
    );
    assertEqual(
      financialWrites.length,
      0,
      "garçom não escreveu pagamento, fechamento financeiro ou divisão",
    );
    return "garçom encaminhou ao caixa: saldo integral, nenhum pagamento e mesa em WAITING_PAYMENT";
  });

  await step(context, "11-declare-receipt", "ui", async () => {
    await waitForSelector(context.cdp, ".wt-receipt-declaration-form");
    const method = await evaluate(
      context.cdp,
      () => document.querySelector('select[name="receiptMethod"]')?.value,
    );
    assertEqual(method, "CASH", "forma informada pelo garçom");
    await typeInto(
      context.cdp,
      'input[name="receiptAmount"]',
      (totalCents / 100)
        .toFixed(2)
        .replace(".", locale === "pt-BR" ? "," : "."),
    );
    await typeInto(
      context.cdp,
      'input[name="receiptReference"]',
      "REC-JOURNEY-01",
    );
    await typeInto(
      context.cdp,
      'textarea[name="receiptNote"]',
      "Mesa 01 · recebido do cliente",
    );
    const declareLabel = await text(
      context.cdp,
      '.wt-receipt-declaration-form button[type="submit"]',
    );
    assertEqual(
      declareLabel,
      anchors["checkout.receipt.submit"],
      "ação de informar recebimento",
    );
    context.run.anchors["checkout.receipt.submit"] = declareLabel;
    await tap(
      context.cdp,
      '.wt-receipt-declaration-form button[type="submit"]',
    );
    await waitForSelector(
      context.cdp,
      '[data-receipt-status="PENDING_REVIEW"]',
    );
    const world = await world_(context.cdp);
    assertEqual(world.bills[0].paidCents, 0, "declaração não baixa o saldo");
    assertEqual(
      world.bills[0].payments.length,
      0,
      "declaração não cria pagamento",
    );
    assertEqual(
      world.bills[0].status,
      "PAYMENT_REQUESTED",
      "declaração não quita a conta",
    );
    assertEqual(
      world.tables[0].status,
      "WAITING_PAYMENT",
      "mesa ainda aguarda caixa",
    );
    assertEqual(
      world.bills[0].receiptDeclarations.length,
      1,
      "um recebimento informado",
    );
    const receipt = world.bills[0].receiptDeclarations[0];
    assertEqual(
      receipt.status,
      "PENDING_REVIEW",
      "recebimento aguarda conferência",
    );
    assertEqual(receipt.amountCents, totalCents, "valor informado preservado");
    assertEqual(receipt.declaredBy, "journey-waiter", "autoria da declaração");
    assertEqual(
      receipt.proofReference,
      "REC-JOURNEY-01",
      "referência informada preservada",
    );
    const visible = await text(context.cdp, ".wt-receipt-declarations");
    assertIncludes(
      [visible],
      anchors["checkout.receipt.allDeclared"],
      "não cobrar novamente enquanto aguarda conferência",
    );
    context.run.anchors["checkout.receipt.allDeclared"] =
      anchors["checkout.receipt.allDeclared"];
    const financialWrites = await evaluate(context.cdp, () =>
      globalThis.__journey.log.filter(
        (entry) =>
          entry.method !== "GET" &&
          /\/bills\/[^/]+\/(payments|close|split)(?:\/|$)/.test(entry.path),
      ),
    );
    assertEqual(
      financialWrites.length,
      0,
      "garçom informou recebimento sem escrita financeira",
    );
    return "garçom informou o recebimento e sua referência; saldo integral, nenhum Payment e aviso para não cobrar novamente";
  });

  await step(context, "12-confirm-receipt", "ui", async () => {
    // Outro ator, outra sessão da UI; a mesma declaração chega ao caixa.
    await switchJourneyActor(context, "cashier", "/app/billing");
    const reviewSelector = '[data-testid="bill-receipt-review"]';
    await waitForSelector(context.cdp, reviewSelector);
    const before = await world_(context.cdp);
    assertEqual(
      before.bills[0].paidCents,
      0,
      "caixa abre declaração ainda sem baixa",
    );
    assertEqual(
      before.bills[0].payments.length,
      0,
      "abrir conferência não cria pagamento",
    );
    const receipt = before.bills[0].receiptDeclarations[0];
    const itemSelector = `${reviewSelector} [data-receipt-declaration-id="${receipt.id}"]`;
    const item = await text(context.cdp, itemSelector);
    assertIncludes([item], "REC-JOURNEY-01", "caixa vê a referência original");
    assertIncludes([item], "Garçom da jornada", "caixa vê quem declarou");
    const title = await text(context.cdp, `${reviewSelector} .bil-eyebrow`);
    assertEqual(
      title,
      anchors["billing.receiptReview.title"],
      "título da conferência",
    );
    context.run.anchors["billing.receiptReview.title"] = title;
    await tapByText(
      context.cdp,
      `${itemSelector} .bil-receipt-actions button`,
      anchors["billing.receiptReview.review"],
    );
    const confirmSelector = `${itemSelector} .bil-receipt-decision .is-primary`;
    const disabledBeforeCheck = await evaluate(
      context.cdp,
      (selector) => document.querySelector(selector)?.disabled,
      confirmSelector,
    );
    assertEqual(
      disabledBeforeCheck,
      true,
      "caixa deve conferir antes de confirmar",
    );
    await tap(context.cdp, `${itemSelector} input[type="checkbox"]`);
    const confirmLabel = await text(context.cdp, confirmSelector);
    assertEqual(
      confirmLabel,
      anchors["billing.receiptReview.confirm"],
      "ação de confirmação do caixa",
    );
    context.run.anchors["billing.receiptReview.confirm"] = confirmLabel;
    await captureJourneyScreenshot(
      context,
      "12-cashier-review-before-confirmation",
    );
    await tap(context.cdp, confirmSelector);
    await waitForCall(context.cdp, "POST", "/payments", async () => ({
      tela: await text(context.cdp, ".billing-center"),
    }));
    await waitForCondition(
      context.cdp,
      () => document.querySelector(".bil-pay-v")?.textContent ?? "",
      undefined,
      STEP_TIMEOUT_MS,
      "recibo do caixa",
      (value) => moneyCents(value) === totalCents,
    );
    const balance = await evaluate(context.cdp, () =>
      [...document.querySelectorAll(".bil-progress-legend b")].map(
        (node) => node.textContent ?? "",
      ),
    );
    assertEqual(
      moneyCents(balance[0]),
      totalCents,
      "aplicado no comprovante do caixa",
    );
    assertEqual(moneyCents(balance[1]), 0, "restante no comprovante do caixa");
    const world = await world_(context.cdp);
    assertEqual(world.bills[0].paidCents, totalCents, "pago no dublê");
    assertEqual(world.bills[0].status, "PAID", "conta quitada pelo caixa");
    assertEqual(
      world.bills[0].payments[0].createdBy,
      "journey-cashier",
      "autoria do recebimento",
    );
    assertEqual(
      world.bills[0].payments.length,
      1,
      "um único pagamento canônico",
    );
    const confirmed = world.bills[0].receiptDeclarations[0];
    assertEqual(confirmed.status, "CONFIRMED", "declaração confirmada");
    assertEqual(
      confirmed.reviewedBy,
      "journey-cashier",
      "autoria da conferência",
    );
    assertEqual(
      confirmed.paymentId,
      world.bills[0].payments[0].id,
      "declaração vinculada ao pagamento",
    );
    await tap(context.cdp, `${reviewSelector} details summary`);
    const confirmation = await text(
      context.cdp,
      `${itemSelector} .bil-receipt-status`,
    );
    assertEqual(
      confirmation,
      anchors["billing.receiptReview.confirmed"],
      "conferência confirmada na tela",
    );
    context.run.anchors["billing.receiptReview.confirmed"] = confirmation;
    return "caixa conferiu o recebimento do garçom e criou um único pagamento canônico; saldo zerado e autoria do caixa";
  });

  await step(context, "13-release-table", "ui", async () => {
    // A conclusão financeira acontece na tela do caixa antes de liberar o salão.
    await tapByText(
      context.cdp,
      ".bil-rc-actions .bil-primary",
      anchors["billing.detail.closeBill"],
    );
    await waitForSelector(context.cdp, ".billing-confirmation");
    await tapByText(
      context.cdp,
      ".billing-confirmation .is-primary",
      anchors["billing.detail.confirm"],
    );
    await waitForCondition(
      context.cdp,
      () => globalThis.__journey.snapshot().bills[0]?.status,
      undefined,
      STEP_TIMEOUT_MS,
      "conta concluída pelo caixa",
      (value) => value === "CLOSED",
    );
    context.run.anchors["billing.detail.closeBill"] =
      anchors["billing.detail.closeBill"];
    const paidWorld = await world_(context.cdp);
    assertEqual(
      paidWorld.sessions[0].status,
      "OPEN",
      "fechar conta não libera a mesa silenciosamente",
    );
    assertEqual(
      paidWorld.bills[0].closedBy,
      "journey-cashier",
      "autoria da conclusão financeira",
    );

    await switchJourneyActor(
      context,
      "waiter",
      `/waiter/tables/${paidWorld.tables[0].id}`,
    );
    await waitForSelector(context.cdp, ".wt-now-action .wt-primary-cta");
    await tapByText(
      context.cdp,
      ".wt-now-action .wt-primary-cta",
      anchors["detail.finishTable"],
    );
    await waitForSelector(context.cdp, ".wt-floor-page");
    const world = await world_(context.cdp);
    assertEqual(world.bills[0].status, "CLOSED", "conta fechada");
    assertEqual(
      world.sessions[0].status,
      "CLOSED",
      "sessão encerrada pelo garçom",
    );
    assertEqual(world.tables[0].status, "DIRTY", "mesa liberada para limpeza");
    const financialWrites = await evaluate(context.cdp, () =>
      globalThis.__journey.log.filter(
        (entry) =>
          entry.method !== "GET" &&
          /\/bills\/[^/]+\/(payments|close)(?:\/|$)/.test(entry.path),
      ),
    );
    assertEqual(
      financialWrites.length,
      2,
      "uma cobrança e uma conclusão financeira",
    );
    assertEqual(
      financialWrites.every((entry) => entry.actor === "cashier"),
      true,
      "somente o caixa executou as escritas financeiras",
    );
    // O garçom puro volta a «Minhas mesas»; a mesa liberada já não tem responsável.
    await tapByText(
      context.cdp,
      ".wt-filter-chips .wt-chip",
      anchors["tables.filters.all"],
    );
    await waitForCondition(
      context.cdp,
      () =>
        document.querySelector(
          ".wt-table-rows .wt-table-row:nth-of-type(1) .wt-table-row-action",
        )?.textContent ?? "",
      undefined,
      STEP_TIMEOUT_MS,
      "ação de limpeza no salão",
      (value) => String(value).includes(anchors["detail.cleanAction"]),
    );
    context.run.anchors["detail.cleanAction"] = anchors["detail.cleanAction"];
    return "caixa concluiu a conta; garçom encerrou atendimento e a mesa voltou ao salão pedindo limpeza";
  });

  const covered = context.run.steps
    .filter((entry) => entry.kind === "ui")
    .map((entry) => entry.id);
  for (const required of JOURNEY_STEP_CONTRACT) {
    if (!covered.some((id) => id.includes(required.id))) {
      context.run.failures.push(
        `passo obrigatório da jornada não executado: ${required.id} (${required.label})`,
      );
    }
  }
}

// ────────────────────────────────────────────────────────── estado vazio ──

/**
 * ESTADO VAZIO (nº18). Nem os specs de integração nem o gate de navegador
 * cobriam isto: as fixtures do gate são POPULADAS, então a tela sem dado nunca
 * foi exercitada. Cada tela aqui afirma três coisas: o estado vazio APARECE,
 * nenhum `role="alert"` aparece junto (vazio não é erro) e a página continua
 * com conteúdo (não é tela branca).
 */
async function driveEmptyStates(context) {
  const { locale } = context.run;
  const anchors = JOURNEY_ANCHORS[locale];

  await step(context, "empty-01-table-list", "ui", async () => {
    await waitForSelector(context.cdp, ".wt-floor-page");
    // A mesa aberta do cenário pertence a OUTRO garçom, então a fila pessoal
    // deste está calma — que é, ela mesma, um estado vazio do salão.
    const calm = await text(context.cdp, "#wt-now-title");
    assertEqual(calm, anchors["tables.nowCalm"], "salão sem pendência");
    context.run.anchors["tables.nowCalm"] = anchors["tables.nowCalm"];
    await tap(context.cdp, ".wt-filter-chips .wt-chip:nth-of-type(3)");
    await tap(context.cdp, ".wt-search-trigger");
    await typeInto(context.cdp, ".wt-search input", "zzzzz");
    await waitForCondition(
      context.cdp,
      () =>
        document.querySelector(".wt-table-directory .wt-empty")?.textContent ??
        "",
      undefined,
      STEP_TIMEOUT_MS,
      "estado vazio da lista de mesas",
      (value) => String(value).includes(anchors["tables.emptyFilter"]),
      { anchor: anchors["tables.emptyFilter"] },
    );
    context.run.anchors["tables.emptyFilter"] = anchors["tables.emptyFilter"];
    await assertNoErrorSurface(context, "lista de mesas sem resultado");
    return "salão calmo e busca sem resultado mostram estados vazios, não erro nem tela branca";
  });

  await step(context, "empty-02-priorities", "ui", async () => {
    await navigate(context, "/waiter/orders");
    await waitForSelector(context.cdp, ".wt-priorities-page");
    await waitForCondition(
      context.cdp,
      () => document.querySelector(".wt-calm-state")?.textContent ?? "",
      undefined,
      STEP_TIMEOUT_MS,
      "estado calmo das prioridades",
      (value) => String(value).includes(anchors["priorities.calmTitle"]),
      { anchor: anchors["priorities.calmTitle"] },
    );
    context.run.anchors["priorities.calmTitle"] =
      anchors["priorities.calmTitle"];
    await assertNoErrorSurface(context, "fila de prioridades vazia");
    return "fila de prioridades sem nada pendente mostra o estado calmo, não uma lista quebrada";
  });

  await step(context, "empty-03-table-without-order", "ui", async () => {
    await navigate(context, "/waiter/tables");
    await waitForSelector(context.cdp, ".wt-floor-page");
    await tap(context.cdp, ".wt-filter-chips .wt-chip:nth-of-type(3)");
    await waitForCondition(
      context.cdp,
      () => document.querySelectorAll(".wt-table-rows .wt-table-row").length,
      undefined,
      STEP_TIMEOUT_MS,
      "lista de mesas",
      (value) => value === 2,
    );
    await tap(
      context.cdp,
      ".wt-table-rows .wt-table-row:nth-of-type(1) .wt-table-row-main",
    );
    await waitForSelector(context.cdp, ".wt-items-empty");
    const empty = await text(context.cdp, ".wt-items-empty");
    assertIncludes(
      [empty],
      anchors["detail.itemsEmptyTitle"],
      "estado vazio de itens da mesa",
    );
    context.run.anchors["detail.itemsEmptyTitle"] =
      anchors["detail.itemsEmptyTitle"];
    // Conta sem itens: nenhum valor, e por isso NENHUM detalhamento de conta —
    // o resumo mostra zero em vez de esconder a mesa atrás de um erro.
    const hasBillDisclosure = await evaluate(
      context.cdp,
      () =>
        Boolean(
          document
            .querySelector(".wt-bill-lines")
            ?.closest("details.wt-disclosure"),
        ),
      undefined,
    );
    assertEqual(hasBillDisclosure, false, "detalhamento de conta sem valor");
    await assertSummaryMoney(context.cdp, {
      total: 0,
      paid: 0,
      remaining: 0,
    });
    await assertNoErrorSurface(context, "mesa sem pedido");
    return "mesa aberta sem pedido mostra «nenhum item lançado» e conta zerada, sem erro";
  });

  await step(context, "empty-04-empty-draft", "ui", async () => {
    await tap(context.cdp, ".wt-now-action .wt-primary-cta");
    await waitForSelector(context.cdp, ".wt-page-cart");
    // O rascunho vazio nasce de um caminho REAL: o garçom lança e desiste.
    await tap(context.cdp, ".wt-product-list .wt-product:nth-of-type(1)");
    await waitForSelector(context.cdp, ".wt-cartbar-info");
    await assertCartReview(
      context.cdp,
      false,
      "lançamento mantém revisão recolhida",
    );
    await tap(context.cdp, ".wt-cartbar-info");
    await assertCartReview(context.cdp, true, "revisão para remover o item");
    await waitForSelector(context.cdp, ".wt-cart-panel .wt-cart-item");
    await tap(context.cdp, ".wt-cart-quantity .is-remove");
    await waitForSelector(context.cdp, ".wt-cart-review[open] .wt-hint");
    await waitForCondition(
      context.cdp,
      () =>
        document.querySelector(".wt-cart-panel .wt-hint")?.textContent ?? "",
      undefined,
      STEP_TIMEOUT_MS,
      "rascunho sem itens",
      (value) => String(value).includes(anchors["order.draftEmpty"]),
      { anchor: anchors["order.draftEmpty"] },
    );
    context.run.anchors["order.draftEmpty"] = anchors["order.draftEmpty"];
    await assertNoErrorSurface(context, "rascunho vazio");
    return "rascunho que ficou sem itens mostra o próprio estado vazio, com o cardápio operável ao lado";
  });

  const covered = context.run.steps.map((entry) => entry.id);
  for (const required of EMPTY_STATE_CONTRACT) {
    if (!covered.some((id) => id.includes(required.id))) {
      context.run.failures.push(
        `estado vazio obrigatório não coberto: ${required.id} (${required.label})`,
      );
    }
  }
}

/**
 * As três linhas financeiras do resumo são total, pago e a receber.
 * A comparação é por DÍGITOS: em en-US o
 * mesmo valor sai com ponto no lugar da vírgula, e comparar a string reprovaria
 * a jornada em inglês por causa do separador — não do dinheiro.
 */
async function assertSummaryMoney(cdp, { total, paid, remaining }) {
  const rows = await evaluate(
    cdp,
    () =>
      [...document.querySelectorAll(".wt-summary-rich > div")].map(
        (row) => row.querySelector("strong")?.textContent ?? "",
      ),
    undefined,
  );
  if (rows.length !== 3) {
    throw new Error(
      `SUMMARY_ROWS_MISSING: esperado 3 linhas financeiras no resumo da mesa, obtido ${rows.length} (${JSON.stringify(rows)})`,
    );
  }
  assertEqual(moneyCents(rows[0]), total, "total da conta no resumo");
  assertEqual(moneyCents(rows[1]), paid, "pago no resumo");
  assertEqual(moneyCents(rows[2]), remaining, "a receber no resumo");
}

async function assertCartReview(cdp, expectedOpen, label) {
  const state = await evaluate(
    cdp,
    () => {
      const panel = document.querySelector("details.wt-cart-review");
      return panel instanceof HTMLDetailsElement ? panel.open : null;
    },
    undefined,
  );
  assertEqual(state, expectedOpen, label);
}

async function assertNoErrorSurface(context, where) {
  const state = await snapshot(context.cdp);
  if (state.alerts.length > 0) {
    throw new Error(
      `EMPTY_STATE_SHOWS_ERROR:${where}: ${state.alerts.join(" | ")}`,
    );
  }
  if (state.fatal) {
    throw new Error(`EMPTY_STATE_FATAL_SURFACE:${where}:${state.fatal}`);
  }
  if (state.text.length < 40) {
    throw new Error(
      `EMPTY_STATE_BLANK_SCREEN:${where}: apenas ${state.text.length} caracteres visíveis`,
    );
  }
}

// ─────────────────────────────────────────────────────────────── mecânica ──

/**
 * Executa um passo e, ao fim dele, cobra as invariantes que valem em TODA a
 * jornada: nenhuma chave crua de i18n na tela, nenhum erro de runtime, nenhuma
 * superfície fatal. Elas são cobradas por passo — e não só no fim — porque uma
 * chave crua que aparece no meio do fluxo some na navegação seguinte.
 */
async function step(context, id, kind, body) {
  const startedAt = Date.now();
  let effect;
  try {
    effect = await body();
  } catch (error) {
    const state = await snapshot(context.cdp).catch(() => null);
    const tail = await evaluate(
      context.cdp,
      () => (globalThis.__journey?.log ?? []).slice(-6),
      undefined,
    ).catch(() => []);
    throw new Error(
      `STEP_FAILED:${id}: ${error instanceof Error ? error.message : String(error)}` +
        (state
          ? ` | url=${state.path} | alertas=${JSON.stringify(state.alerts)} | erros=${JSON.stringify(state.errors)} | últimas chamadas=${JSON.stringify(tail)} | visível="${state.text.replace(/\s+/g, " ").slice(0, 400)}"`
          : ""),
    );
  }

  const state = await snapshot(context.cdp);
  const rawKeys = detectRawI18nKeys(state.text);
  if (rawKeys.length > 0) {
    context.run.failures.push(
      `${id}: chave crua de i18n na tela (${rawKeys.slice(0, 5).join(", ")}) — o catálogo da parte não chegou antes do render`,
    );
  }
  // A dimensão IDIOMA é invariante de passo, não de tela: uma parte do catálogo
  // que volta ao idioma anterior no meio do fluxo (memo não recalculado, parte
  // lazy que chegou tarde) não aparece no fim, só naquele instante.
  const foreign = detectForeignLabels(state.text, context.run.locale);
  if (foreign.length > 0) {
    context.run.failures.push(
      `${id}: rótulo do outro idioma na tela em ${context.run.locale} (${foreign.join(", ")})`,
    );
  }
  for (const runtimeError of state.errors) {
    context.run.failures.push(
      `${id}: runtime ${runtimeError.kind}: ${runtimeError.message}`,
    );
  }
  if (state.fatal) {
    context.run.failures.push(
      `${id}: superfície de erro fatal (${state.fatal})`,
    );
  }

  context.run.steps.push({
    id,
    kind,
    effect,
    path: state.path,
    durationMs: Date.now() - startedAt,
  });
  if (kind === "ui") await captureJourneyScreenshot(context, id);
}

/** Capturas opcionais da UI real; não criam nem atualizam baselines. */
async function captureJourneyScreenshot(context, id) {
  if (!screenshotsDirectory) return;
  const directory = resolve(screenshotsDirectory);
  await mkdir(directory, { recursive: true });
  const file = join(
    directory,
    `${context.run.locale}-${context.run.scenario}-${id}.png`,
  );
  let timeout;
  try {
    const result = await Promise.race([
      context.cdp.send("Page.captureScreenshot", {
        format: "png",
        fromSurface: false,
        captureBeyondViewport: false,
      }),
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`JOURNEY_SCREENSHOT_TIMEOUT:${id}`)),
          10_000,
        );
      }),
    ]);
    const bytes = Buffer.from(result.data, "base64");
    if (
      bytes.length < 2_048 ||
      !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    ) {
      throw new Error(`JOURNEY_SCREENSHOT_INVALID:${id}`);
    }
    await writeFile(file, bytes);
    context.run.screenshots.push({ step: id, file, bytes: bytes.length });
  } finally {
    clearTimeout(timeout);
  }
}

function environmentScript(theme) {
  return `(() => {
    globalThis.__journeyRuntime = { errors: [] };
    const record = (kind, value) => {
      const message = value instanceof Error
        ? (value.stack || value.message)
        : typeof value === "string"
          ? value
          : (() => { try { return JSON.stringify(value); } catch { return String(value); } })();
      globalThis.__journeyRuntime.errors.push({ kind, message: String(message).slice(0, 400) });
    };
    globalThis.addEventListener("error", (event) => record("error", event.error || event.message));
    globalThis.addEventListener("unhandledrejection", (event) => record("unhandledrejection", event.reason));
    const frozen = Date.parse(${JSON.stringify(FROZEN_NOW)});
    const NativeDate = Date;
    class JourneyDate extends NativeDate {
      constructor(...args) { super(...(args.length === 0 ? [frozen] : args)); }
      static now() { return frozen; }
    }
    Object.setPrototypeOf(JourneyDate, NativeDate);
    globalThis.Date = JourneyDate;
    try {
      localStorage.setItem("ros-theme", ${JSON.stringify(theme)});
      // Sem servidor de tempo real o socket.io reconecta a cada 300ms para
      // sempre, e cada tentativa mexe no selo de conexão do shell do garçom.
      sessionStorage.setItem("ros-quality-audit", "realtime-off");
    } catch {}
  })();`;
}

async function snapshot(cdp) {
  return evaluate(
    cdp,
    () => {
      const main = document.querySelector("main") ?? document.body;
      const fatal = [
        "[data-fatal-error]",
        ".ros-fatal-error",
        "#root:empty",
      ].find((selector) => document.querySelector(selector));
      const alerts = [...document.querySelectorAll('[role="alert"]')]
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .map((element) => (element.textContent ?? "").trim())
        .filter(Boolean);
      return {
        path: globalThis.location.pathname,
        text: (main.innerText ?? "").replace(/\s+/g, " ").trim(),
        alerts,
        fatal: fatal ?? null,
        errors: globalThis.__journeyRuntime?.errors ?? [],
      };
    },
    undefined,
  );
}

function world_(cdp) {
  return evaluate(cdp, () => globalThis.__journey.snapshot(), undefined);
}

async function switchJourneyActor(context, actor, path) {
  const viewport = actor === "cashier" ? VIEWPORTS.desktop : context.viewport;
  await context.cdp.send("Emulation.setDeviceMetricsOverride", {
    ...viewport,
    screenWidth: viewport.width,
    screenHeight: viewport.height,
  });
  await evaluate(
    context.cdp,
    (nextActor) => globalThis.__journey.continueAs(nextActor),
    actor,
  );
  await navigate(context, path);
}

async function navigate(context, path) {
  await context.cdp.send("Page.navigate", {
    url: `${context.previewUrl}${path}`,
  });
  await waitForCondition(
    context.cdp,
    () => document.readyState === "complete",
    undefined,
    20_000,
    "document.readyState",
  );
}

async function evaluate(cdp, callback, argument) {
  const expression =
    argument === undefined
      ? `(${callback.toString()})()`
      : `(${callback.toString()})(${JSON.stringify(argument)})`;
  const response = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `EVALUATION_FAILED:${response.exceptionDetails.text ?? "desconhecido"}:${
        response.exceptionDetails.exception?.description?.slice(0, 300) ?? ""
      }`,
    );
  }
  return response.result.value;
}

async function waitForCondition(
  cdp,
  callback,
  argument,
  timeoutMs,
  label,
  predicate = Boolean,
  extra = {},
) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await evaluate(cdp, callback, argument);
    if (predicate(last)) return last;
    await delay(80);
  }
  throw new Error(
    `TIMEOUT_WAITING:${label}: último valor ${JSON.stringify(last)?.slice(0, 300)}${
      extra.anchor ? ` | esperado conter "${extra.anchor}"` : ""
    }`,
  );
}

function waitForSelector(cdp, selector, timeoutMs = STEP_TIMEOUT_MS) {
  return waitForCondition(
    cdp,
    (candidate) => {
      const element = document.querySelector(candidate);
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    },
    selector,
    timeoutMs,
    `seletor visível ${selector}`,
  );
}

/**
 * Espera a CHAMADA aparecer na transcrição do dublê. É a diferença entre "o
 * botão foi tocado" e "o botão fez alguma coisa" — e falha no lugar certo.
 */
async function waitForCall(cdp, method, pathIncludes, diagnose) {
  try {
    await waitForCondition(
      cdp,
      ({ verb, needle }) =>
        (globalThis.__journey?.log ?? []).some(
          (entry) => entry.method === verb && entry.path.includes(needle),
        ),
      { verb: method, needle: pathIncludes },
      STEP_TIMEOUT_MS,
      `chamada ${method} ${pathIncludes}`,
    );
  } catch (error) {
    const extra = diagnose ? await diagnose().catch(() => null) : null;
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}${
        extra ? ` | estado=${JSON.stringify(extra)}` : ""
      }`,
    );
  }
}

/** Dois quadros: o tempo que o compositor leva para enxergar a rolagem. */
function settleFrames(cdp) {
  return evaluate(
    cdp,
    () =>
      new Promise((resolvePromise) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolvePromise(true)),
        ),
      ),
    undefined,
  );
}

function text(cdp, selector) {
  return evaluate(
    cdp,
    (candidate) =>
      (document.querySelector(candidate)?.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim(),
    selector,
  );
}

function textsOf(cdp, selector) {
  return evaluate(
    cdp,
    (candidate) =>
      [...document.querySelectorAll(candidate)].map((element) =>
        (element.textContent ?? "").replace(/\s+/g, " ").trim(),
      ),
    selector,
  );
}

/**
 * TOQUE COM HIT-TEST. A checagem `elementFromPoint` antes do clique é o que
 * separa "o botão existe no DOM" de "o dedo do garçom alcança o botão": um
 * overlay, um `position: fixed` fora de lugar ou uma barra que cobre a ação
 * reprovam aqui, e não em produção.
 */
async function tap(cdp, selector, index = 0) {
  let lastReason = "nunca tentado";
  // Até quatro tentativas. O motivo não é flakiness tolerada: entre MEDIR o
  // alvo e DESPACHAR o ponteiro existe uma janela de milissegundos em que uma
  // consulta pode chegar e mover o layout — e aí o clique cai no vizinho. A
  // repetição só acontece quando NADA mudou (nem tela, nem requisição), o que
  // torna impossível repetir um efeito que já ocorreu: um segundo pagamento
  // nunca sai de um primeiro que deu certo.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const before = await evaluate(
      cdp,
      () => ({
        calls: (globalThis.__journey?.log ?? []).length,
        path: globalThis.location.pathname,
        length: (document.body?.innerText ?? "").length,
      }),
      undefined,
    );
    const outcome = await attemptTap(cdp, selector, index);
    if (outcome.ok) return;
    lastReason = outcome.reason;
    const after = await evaluate(
      cdp,
      () => ({
        calls: (globalThis.__journey?.log ?? []).length,
        path: globalThis.location.pathname,
        length: (document.body?.innerText ?? "").length,
      }),
      undefined,
    );
    if (
      after.calls !== before.calls ||
      after.path !== before.path ||
      after.length !== before.length
    ) {
      throw new Error(
        `TAP_UNCERTAIN:${selector}[${index}]: ${outcome.reason}. A tela mudou entre a medição e a verificação (${JSON.stringify(before)} → ${JSON.stringify(after)}), então repetir o toque poderia repetir um efeito já aplicado.`,
      );
    }
    await delay(150);
  }
  throw new Error(`TAP_FAILED:${selector}[${index}]: ${lastReason}`);
}

/**
 * DOIS SISTEMAS DE COORDENADAS, e a conversão entre eles. Medido aqui, não
 * suposto — e registrado porque o sintoma ficava três passos à frente da causa.
 *
 * `getBoundingClientRect` e `elementFromPoint` falam na janela de LAYOUT.
 * `Input.dispatchMouseEvent` fala na janela VISUAL. Sob
 * `Emulation.setDeviceMetricsOverride`, as duas não coincidem: a janela de
 * layout ficou com 916px de altura (a janela real do headless) enquanto a
 * visual tem os 800px emulados, e ao rolar a tela a visual desliza DENTRO da de
 * layout — no flagrante, `visualViewport.offsetTop = 89` com
 * `document.scrollingElement.scrollTop = 0`. Resultado: um clique despachado em
 * y=489 chegava à página como `clientY=578`.
 *
 * Botão grande absorve 89px (linha de mesa, cartão de produto); botão de 45px
 * não: o toque em "Pagamento total" caía em "Exato", duas posições abaixo, a
 * tela seguia coerente — e a jornada só quebrava lá na frente, sem causa
 * visível. Por isso o ponto de entrada é sempre `cliente − offset da janela
 * visual`, lido no MESMO instante da medição (ele muda a cada rolagem), e a
 * rolagem espera dois quadros antes de qualquer medida.
 */
async function attemptTap(cdp, selector, index) {
  await evaluate(
    cdp,
    ({ candidate, position }) => {
      const element = document.querySelectorAll(candidate)[position];
      element?.scrollIntoView({
        block: "center",
        inline: "center",
        behavior: "instant",
      });
      return null;
    },
    { candidate: selector, position: index },
  );
  await settleFrames(cdp);

  const spot = await evaluate(
    cdp,
    ({ candidate, position }) => {
      const element = document.querySelectorAll(candidate)[position];
      if (!element) return { ok: false, reason: "elemento inexistente" };
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return { ok: false, reason: "elemento sem área visível" };
      }
      if (element.disabled)
        return { ok: false, reason: "controle desabilitado" };
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);
      // O alvo tem de ser o PRÓPRIO elemento (ou um filho dele). Aceitar um
      // ancestral pareceria tolerância inofensiva e não é: um controle com
      // `pointer-events: none`, ou coberto por um irmão transparente, devolve
      // justamente o ancestral — e o toque "passa" sem nunca chamar o handler.
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(element === hit || element.contains(hit))) {
        return {
          ok: false,
          reason: `o ponto (${x},${y}) pertence a <${hit?.tagName?.toLowerCase() ?? "nada"} class="${hit?.getAttribute?.("class") ?? ""}">, não ao alvo <${element.tagName.toLowerCase()} class="${element.getAttribute("class") ?? ""}">`,
        };
      }
      // Sentinela do clique: prova que o EVENTO chegou ao controle. Sem ela,
      // "o ponteiro caiu no lugar certo" e "o controle reagiu" seriam a mesma
      // afirmação — e não são.
      //
      // Ela escuta no DOCUMENTO, não no elemento: o React pode recriar o nó
      // entre a medição e o despacho, e um ouvinte preso ao nó antigo sumiria
      // junto — reportando "não recebeu" para um clique que funcionou. No
      // documento, o clique é visto de qualquer jeito, e o alvo é comparado no
      // momento do evento.
      globalThis.__journeyLastClick = null;
      const sentinel = (event) => {
        const current = document.querySelectorAll(candidate)[position];
        const currentRect = current?.getBoundingClientRect();
        globalThis.__journeyLastClick = {
          selector: candidate,
          onTarget: Boolean(
            current &&
            (current === event.target || current.contains(event.target)),
          ),
          tag: event.target?.tagName?.toLowerCase() ?? null,
          class: event.target?.getAttribute?.("class") ?? null,
          text: (event.target?.textContent ?? "")
            .replace(/\s+/g, " ")
            .slice(0, 60),
          point: {
            x,
            y,
            clientX: event.clientX,
            clientY: event.clientY,
            pageY: event.pageY,
            screenY: event.screenY,
            vvOffsetTop: globalThis.visualViewport?.offsetTop ?? null,
            vvPageTop: globalThis.visualViewport?.pageTop ?? null,
            vvHeight: globalThis.visualViewport?.height ?? null,
            vvScale: globalThis.visualViewport?.scale ?? null,
            innerHeight: globalThis.innerHeight,
            docScrollTop: document.scrollingElement?.scrollTop ?? null,
          },
          targetNow: currentRect
            ? {
                top: Math.round(currentRect.top),
                bottom: Math.round(currentRect.bottom),
                left: Math.round(currentRect.left),
                right: Math.round(currentRect.right),
              }
            : null,
          scrollY: Math.round(globalThis.scrollY),
        };
        document.removeEventListener("click", sentinel, true);
      };
      document.addEventListener("click", sentinel, true);
      return {
        ok: true,
        x,
        y,
        // Conversão para a janela VISUAL, que é onde o ponteiro é despachado.
        inputX: Math.round(x - (globalThis.visualViewport?.offsetLeft ?? 0)),
        inputY: Math.round(y - (globalThis.visualViewport?.offsetTop ?? 0)),
      };
    },
    { candidate: selector, position: index },
  );
  if (!spot.ok) return { ok: false, reason: spot.reason };

  const base = {
    x: spot.inputX,
    y: spot.inputY,
    button: "left",
    clickCount: 1,
    buttons: 1,
  };
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    ...base,
    buttons: 0,
  });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...base });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...base,
    buttons: 0,
  });
  await delay(60);
  const received = await evaluate(
    cdp,
    () => globalThis.__journeyLastClick,
    undefined,
  );
  if (received?.onTarget) return { ok: true };
  return {
    ok: false,
    reason: `o ponteiro caiu em (${spot.x},${spot.y}), que era o alvo na medição, e o clique não chegou ao controle (sentinela: ${JSON.stringify(received)})`,
  };
}

/** Toca no elemento cujo texto casa — como o garçom, que lê antes de tocar. */
async function tapByText(cdp, selector, expectedText, any = false) {
  const index = await evaluate(
    cdp,
    ({ candidate, needle, anyMatch }) => {
      const elements = [...document.querySelectorAll(candidate)];
      if (anyMatch) return elements.length > 0 ? 0 : -1;
      return elements.findIndex((element) =>
        (element.textContent ?? "").replace(/\s+/g, " ").includes(needle),
      );
    },
    { candidate: selector, needle: expectedText ?? "", anyMatch: any },
  );
  if (index < 0) {
    const seen = await textsOf(cdp, selector);
    throw new Error(
      `TAP_TEXT_NOT_FOUND:${selector}: nenhum elemento contém "${expectedText}" (vistos: ${JSON.stringify(seen)})`,
    );
  }
  await tap(cdp, selector, index);
}

async function typeInto(cdp, selector, value) {
  await tap(cdp, selector);
  await cdp.send("Input.insertText", { text: value });
  await delay(60);
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(
      `ASSERT_EQUAL:${label}: esperado ${JSON.stringify(expected)}, obtido ${JSON.stringify(actual)}`,
    );
  }
}

function assertIncludes(values, needle, label) {
  if (!values.some((value) => String(value).includes(needle))) {
    throw new Error(
      `ASSERT_INCLUDES:${label}: nenhum valor contém ${JSON.stringify(needle)} (vistos: ${JSON.stringify(values).slice(0, 400)})`,
    );
  }
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}

// ────────────────────────────────────────────────── semente e dublê de API ──

export function seedFor(locale, scenario) {
  const now = FROZEN_NOW;
  const settings = {
    id: "journey-settings",
    branchId: "journey-branch",
    timezone: "America/Sao_Paulo",
    currency: "BRL",
    locale,
    serviceFeePercent: 0,
    allowDiscounts: true,
    defaultDiscountLimitPercent: 10,
    requireDiscountReason: true,
    allowCourtesy: false,
    requireCourtesyReason: true,
    allowPartialPayments: true,
    allowOverpayment: false,
    requireOpenCashRegisterForPayments: false,
    blockCashCloseWithPendingBills: true,
    requireCloseNoteOnCashDifference: true,
    allowCashRegisterReopen: false,
    allowNegativeStock: false,
    blockSaleWithoutStock: false,
    autoMarkProductUnavailableWithoutStock: false,
    lowStockAlertEnabled: true,
    stockConsumptionTiming: "ON_ORDER_SENT",
    blockBillRequestWithPendingProduction: true,
    allowNewOrdersAfterBillRequested: false,
    allowCancelSentOrderBeforePreparation: true,
    requireCancelReason: true,
    defaultReservationDurationMinutes: 90,
    reservationArrivalToleranceMinutes: 15,
    reservationNoShowAfterMinutes: 30,
    allowReservationWithoutCustomer: false,
    allowReservationWithoutTable: false,
    blockReservationConflict: true,
    lateOrderThresholdMinutes: 20,
    criticalOrderThresholdMinutes: 35,
    allowDirectReadyFromOpen: false,
    showDeliveredTicketsInKds: false,
    // Pronto pelo tempo (15/11/2026): os padroes do banco. O tempo de preparo
    // mora na Loja e chega aqui so para leitura.
    readyAuthority: "KITCHEN_SCREEN",
    readyClockCounter: false,
    readyOverdueAlert: "AT_DEADLINE",
    publicStorePrepMinutesMin: 20,
    publicStorePrepMinutesMax: 40,
    publicDeliveryExtraMinutes: 15,
    dirtyTableAlertMinutes: 10,
    occupiedTableAlertMinutes: 120,
    waitingPaymentAlertMinutes: 15,
    autoSetTableDirtyAfterSessionClose: true,
    requireCleanBeforeNewSession: true,
    printKitchenTickets: true,
    printBarTickets: true,
    printCustomerBill: true,
    autoPrintKitchenOnOrderSent: false,
    accentColor: null,
  };

  const station = {
    id: "journey-station-kitchen",
    tenantId: "journey-tenant",
    branchId: "journey-branch",
    name: "Cozinha principal",
    type: "KITCHEN",
    isActive: true,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
  };
  const category = {
    id: "journey-category",
    tenantId: "journey-tenant",
    branchId: "journey-branch",
    name: "Pratos do dia",
    description: null,
    sortOrder: 1,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  const products = [
    ["journey-product-risoto", "Risoto de cogumelos", 4890, 1800, 22],
    ["journey-product-suco", "Suco de laranja", 1200, 300, 4],
  ].map(([id, name, priceCents, costCents, preparationTimeMinutes]) => ({
    id,
    tenantId: "journey-tenant",
    branchId: "journey-branch",
    categoryId: category.id,
    kitchenStationId: station.id,
    type: "SIMPLE",
    sku: id.toUpperCase(),
    name,
    description: null,
    imageUrl: null,
    priceCents,
    costCents,
    preparationTimeMinutes,
    isActive: true,
    isAvailable: true,
    createdAt: now,
    updatedAt: now,
    category,
    kitchenStation: station,
    modifierGroups: [],
  }));

  // A jornada precisa de uma mesa LIVRE na primeira posição; o cenário de
  // estado vazio precisa de uma mesa ABERTA e SEM PEDIDO na primeira posição.
  // Os códigos ordenam a lista (WaiterTables.tsx:137), então a posição é
  // determinística nos dois casos.
  const tables =
    scenario === "journey"
      ? [
          { code: "01", status: "AVAILABLE", seat: false },
          { code: "02", status: "AVAILABLE", seat: false },
          { code: "03", status: "DIRTY", seat: false },
        ]
      : [
          // A sessão é de OUTRO garçom: a fila pessoal deste fica vazia (o
          // estado calmo), enquanto o filtro "todas" continua mostrando a mesa
          // — é assim que as duas telas vazias coexistem sem cenário artificial.
          {
            code: "01",
            status: "OCCUPIED",
            seat: true,
            waiterId: "journey-colega",
          },
          { code: "02", status: "AVAILABLE", seat: false },
        ];

  return {
    now,
    user: {
      id: "journey-waiter",
      tenantId: "journey-tenant",
      branchId: "journey-branch",
      email: "journey-waiter@example.invalid",
      name: "Garçom da jornada",
      roles: ["waiter"],
      permissions: [
        "system.access",
        "table.view",
        "table.manage",
        "table.session.open",
        "table.session.close",
        "order.view",
        "order.create",
        "order.manage",
        "order.item.add",
        "order.item.cancel",
        "order.send_to_kitchen",
        "bill.view",
        "bill.request_payment",
        "product.view",
        "category.view",
      ],
      isSuperAdmin: false,
    },
    settings,
    station,
    category,
    products,
    tables,
  };
}

/**
 * DUBLÊ DE `/api` — máquina de estado encadeada, dentro do documento.
 *
 * Cada regra abaixo tem o serviço real como referência. Onde o servidor
 * recusa, este dublê recusa com a MESMA mensagem, porque metade do valor deste
 * smoke é provar que a UI mostra a recusa em vez de engolir.
 *
 * `globalThis.__journey` expõe log, snapshot e o gancho da cozinha (o ator que
 * não tem tela aqui) — tudo o que o smoke lê para afirmar efeito.
 */
export function journeyApiDouble(seed) {
  const continuationKey = "ros-journey-continuation";
  const continuation = JSON.parse(
    sessionStorage.getItem(continuationKey) ?? "null",
  );
  sessionStorage.removeItem(continuationKey);
  const actor = continuation?.actor ?? "waiter";
  const currentUser =
    actor === "cashier"
      ? {
          ...seed.user,
          id: "journey-cashier",
          email: "journey-cashier@example.invalid",
          name: "Caixa da jornada",
          roles: ["cashier"],
          permissions: [
            "system.access",
            "bill.view",
            "bill.payment.register",
            "bill.close",
            "table.view",
          ],
        }
      : seed.user;
  const state = continuation?.state ?? {
    tables: [],
    sessions: [],
    orders: [],
    bills: [],
    tickets: [],
    payments: [],
  };
  let sequence = continuation?.sequence ?? 0;
  const nextId = (prefix) => `${prefix}-${(sequence += 1)}`;
  const nowIso = () => new Date(seed.now).toISOString();

  for (const [index, blueprint] of (continuation
    ? []
    : seed.tables
  ).entries()) {
    const table = {
      id: `journey-table-${blueprint.code}`,
      tenantId: "journey-tenant",
      branchId: "journey-branch",
      floorAreaId: "journey-area",
      code: blueprint.code,
      name: `Mesa ${blueprint.code}`,
      capacity: 4,
      minCapacity: 2,
      status: blueprint.status,
      currentSessionId: null,
      sortOrder: index + 1,
      createdAt: seed.now,
      updatedAt: seed.now,
      floorArea: { id: "journey-area", name: "Salão principal" },
    };
    state.tables.push(table);
    if (!blueprint.seat) continue;

    const session = {
      id: nextId("journey-session"),
      tenantId: "journey-tenant",
      branchId: "journey-branch",
      tableId: table.id,
      customerId: null,
      status: "OPEN",
      partySize: 2,
      openedBy: blueprint.waiterId ?? seed.user.id,
      closedBy: null,
      waiterId: blueprint.waiterId ?? seed.user.id,
      waiterName: blueprint.waiterId ? "Colega de turno" : seed.user.name,
      openedAt: seed.now,
      closedAt: null,
      createdAt: seed.now,
      updatedAt: seed.now,
      customer: null,
    };
    table.currentSessionId = session.id;
    state.sessions.push(session);
    state.bills.push(newBill(session.id));
  }

  function newBill(tableSessionId) {
    return {
      id: nextId("journey-bill"),
      tenantId: "journey-tenant",
      branchId: "journey-branch",
      tableSessionId,
      orderId: null,
      channel: "DINE_IN",
      status: "OPEN",
      subtotalCents: 0,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 0,
      paidCents: 0,
      openedAt: seed.now,
      closedAt: null,
      createdAt: seed.now,
      updatedAt: seed.now,
      items: [],
      payments: [],
      receiptDeclarations: [],
      splits: [],
    };
  }

  const sessionById = (id) => state.sessions.find((entry) => entry.id === id);
  const billOfSession = (sessionId) =>
    state.bills.find((entry) => entry.tableSessionId === sessionId) ?? null;
  const ordersOfSession = (sessionId) =>
    state.orders.filter((entry) => entry.tableSessionId === sessionId);
  const ticketsOfOrder = (orderId) =>
    state.tickets.filter((entry) => entry.orderId === orderId);

  const orderPayload = (order) => ({
    ...order,
    kitchenTickets: ticketsOfOrder(order.id),
  });
  const sessionPayload = (session) => ({
    ...session,
    table: tablePayload(
      state.tables.find((table) => table.id === session.tableId),
      false,
    ),
    bill: billOfSession(session.id),
    orders: ordersOfSession(session.id).map(orderPayload),
    events: [],
  });
  const billPayload = (bill) => ({
    ...bill,
    session: bill.tableSessionId
      ? sessionPayload(sessionById(bill.tableSessionId))
      : null,
  });
  function tablePayload(table, withSessions = true) {
    const session = table.currentSessionId
      ? sessionById(table.currentSessionId)
      : null;
    return {
      ...table,
      sessions:
        withSessions && session && session.status === "OPEN"
          ? [
              {
                id: session.id,
                partySize: session.partySize,
                waiterId: session.waiterId,
                waiterName: session.waiterName,
                openedAt: session.openedAt,
                status: session.status,
                customer: null,
                bill: billOfSession(session.id),
                orders: ordersOfSession(session.id).map(orderPayload),
              },
            ]
          : [],
    };
  }

  /** orders.service.ts:2168 — total = subtotal + taxa - desconto. */
  function recalculateBill(bill) {
    bill.subtotalCents = bill.items.reduce(
      (total, item) => total + item.totalCents,
      0,
    );
    bill.totalCents = Math.max(
      bill.subtotalCents + bill.serviceFeeCents - bill.discountCents,
      0,
    );
    bill.updatedAt = nowIso();
  }

  const log = continuation?.log ?? [];
  globalThis.__journey = {
    continueAs(nextActor) {
      if (!["cashier", "waiter"].includes(nextActor))
        throw new Error("Invalid journey actor");
      sessionStorage.setItem(
        continuationKey,
        JSON.stringify({ state, sequence, log, actor: nextActor }),
      );
    },
    log,
    snapshot: () => JSON.parse(JSON.stringify(state)),
    /** O KDS é outra tela e outro ator: aqui ele entra como dublê explícito. */
    kitchen: {
      markReady() {
        const ticket = state.tickets.find(
          (entry) => entry.status === "IN_PREPARATION",
        );
        if (!ticket) return false;
        ticket.status = "READY";
        ticket.updatedAt = nowIso();
        const order = state.orders.find((entry) => entry.id === ticket.orderId);
        if (order) {
          order.status = "READY";
          for (const item of order.items) {
            if (item.status === "IN_PREPARATION") item.status = "READY";
          }
        }
        return true;
      },
    },
  };

  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init = {}) => {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw, globalThis.location.href);
    if (
      url.origin !== globalThis.location.origin ||
      !url.pathname.startsWith("/api/")
    ) {
      return nativeFetch(input, init);
    }
    const method = String(init.method || "GET").toUpperCase();
    let body = null;
    if (typeof init.body === "string" && init.body.length > 0) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const entry = {
      method,
      actor,
      path: url.pathname,
      body,
      idempotencyKey: new Headers(init.headers).get("Idempotency-Key"),
      status: null,
      matched: false,
    };
    log.push(entry);

    const reply = (payload, status = 200) => {
      entry.status = status;
      entry.matched = true;
      return Promise.resolve(
        new Response(JSON.stringify(payload ?? null), {
          status,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        }),
      );
    };
    const refuse = (message, status = 400) => reply({ message }, status);

    const segments = url.pathname.split("/").filter(Boolean).slice(1);
    const at = (index) => segments[index];

    if (
      method !== "GET" &&
      at(0) === "bills" &&
      (["payments", "close", "split"].includes(at(2)) ||
        (at(2) === "receipt-declarations" && at(4) === "reject")) &&
      actor !== "cashier"
    ) {
      return refuse("O recebimento é responsabilidade do caixa", 403);
    }
    if (method === "GET") {
      if (url.pathname === "/api/auth/me") return reply(currentUser);
      if (
        at(0) === "fiscal" &&
        at(1) === "bills" &&
        at(3) === "document" &&
        segments.length === 4
      ) {
        // FiscalController.billDocument exige bill.view; FiscalDocumentsService
        // .forBill devolve este envelope quando a filial nao habilitou emissao.
        // A jornada do salao nao emite nota nem simula resposta de provedor.
        if (!currentUser.permissions.includes("bill.view")) {
          return refuse("Sem permissão para consultar a conta", 403);
        }
        return reply({
          billId: at(2),
          enabled: false,
          current: null,
          history: [],
        });
      }
      if (url.pathname === "/api/feature-flags/effective") {
        return reply({
          flags: {
            AI_LLM_ENABLED: false,
            AI_CONVERSATIONS_V2_ENABLED: false,
            AI_CONTEXTUAL_DRAWER_ENABLED: false,
            INTEGRATION_HUB_V2_ENABLED: false,
            HELP_CENTER_ENABLED: false,
          },
          releaseCapabilities: {
            PUBLIC_STOREFRONT: false,
            PUBLIC_PICKUP: false,
            PUBLIC_DELIVERY: false,
            PUBLIC_PIX_ONLINE: false,
            PUBLIC_CARD_ONLINE: false,
            PUBLIC_VOUCHER_ON_DELIVERY: false,
            AI_MODE: "off",
            IFOOD_ENABLED: false,
            INTEGRATION_WRITES_ENABLED: false,
            IMPERSONATION_ENABLED: false,
            SELF_SERVICE_ONBOARDING: false,
            DELIVERY_ENABLED: false,
            PUBLIC_COUPON: false,
            PUBLIC_ADDRESS_MAP: false,
          },
        });
      }
      if (url.pathname === "/api/settings/regionalization") {
        return reply({
          tenantId: seed.user.tenantId,
          branchId: seed.settings.branchId,
          timeZone: seed.settings.timezone,
          currency: seed.settings.currency,
          locale: seed.settings.locale,
        });
      }
      if (url.pathname === "/api/settings/branch") return reply(seed.settings);
      /*
        O RELOGIO DO PRONTO (`GET /kitchen/ready-clock`, pronto pelo tempo):
        a hora do servidor e o modo da filial, lidos da MESMA semente que
        `/api/settings/branch` afirma (como `order-ready.service.ts` le a linha
        de `BranchSettings`). Sem ele a Tela de Tudo e a cozinha caem no modo
        de antes por erro, e o gate mediria um caminho que a producao nao faz.
      */
      if (url.pathname === "/api/kitchen/ready-clock") {
        return reply({
          serverNow: nowIso(),
          authority: seed.settings.readyAuthority,
          counterOnClock: seed.settings.readyClockCounter,
          overdueAlert: seed.settings.readyOverdueAlert,
          lateAfterMinutes: seed.settings.lateOrderThresholdMinutes,
          prepMinutes: {
            min: seed.settings.publicStorePrepMinutesMin,
            max: seed.settings.publicStorePrepMinutesMax,
          },
          deliveryExtraMinutes: seed.settings.publicDeliveryExtraMinutes,
          snoozeMinutes: 5,
          snoozeUndoWindowMs: 15_000,
        });
      }
      /*
        AS FLAGS DA FILIAL SAO AS MESMAS QUE `/api/settings/branch` ja afirma.
        Este dublê devolvia `{}` — um corpo que producao nunca envia. A tela
        lia cada flag como `undefined`, e a regra de producao pendente sumia da
        mesa exatamente no passo em que ela morde. O gate media uma filial que
        nao existe.
      */
      if (url.pathname === "/api/settings/operational-flags") {
        return reply({
          allowCourtesy: seed.settings.allowCourtesy,
          requireCourtesyReason: seed.settings.requireCourtesyReason,
          allowDiscounts: seed.settings.allowDiscounts,
          requireDiscountReason: seed.settings.requireDiscountReason,
          allowPartialPayments: seed.settings.allowPartialPayments,
          allowOverpayment: seed.settings.allowOverpayment,
          requireOpenCashRegisterForPayments:
            seed.settings.requireOpenCashRegisterForPayments,
          blockBillRequestWithPendingProduction:
            seed.settings.blockBillRequestWithPendingProduction,
          allowNewOrdersAfterBillRequested:
            seed.settings.allowNewOrdersAfterBillRequested,
          allowNegativeStock: seed.settings.allowNegativeStock,
        });
      }
      if (url.pathname === "/api/tables") {
        return reply(state.tables.map((table) => tablePayload(table)));
      }
      if (url.pathname === "/api/categories") return reply([seed.category]);
      if (url.pathname === "/api/products") return reply(seed.products);
      if (url.pathname === "/api/customers") return reply([]);
      if (at(0) === "products" && at(2) === "modifier-groups") return reply([]);
      if (at(0) === "table-sessions" && segments.length === 2) {
        const session = sessionById(at(1));
        return session
          ? reply(sessionPayload(session))
          : refuse("Sessão de mesa não encontrada", 404);
      }
      if (url.pathname === "/api/bills/outstanding") {
        const live = state.bills.filter(
          (bill) => !["CLOSED", "CANCELLED"].includes(bill.status),
        );
        return reply({
          owedCents: live.reduce(
            (sum, bill) => sum + Math.max(0, bill.totalCents - bill.paidCents),
            0,
          ),
          overpaidCents: 0,
          counts: {
            open: live.filter((bill) => bill.status === "OPEN").length,
            paymentRequested: live.filter(
              (bill) => bill.status === "PAYMENT_REQUESTED",
            ).length,
            partiallyPaid: live.filter(
              (bill) => bill.status === "PARTIALLY_PAID",
            ).length,
          },
          measuredAt: nowIso(),
        });
      }
      if (url.pathname === "/api/bills") {
        const bills = state.bills.filter((bill) =>
          url.searchParams.get("scope") === "closed"
            ? ["CLOSED", "CANCELLED"].includes(bill.status)
            : !["CLOSED", "CANCELLED"].includes(bill.status),
        );
        return reply({
          data: bills.map(billPayload),
          total: bills.length,
          page: 1,
          limit: 30,
        });
      }
      if (at(0) === "bills" && at(1) === "session") {
        const bill = billOfSession(at(2));
        return bill
          ? reply(billPayload(bill))
          : refuse("Conta não encontrada", 404);
      }
      if (at(0) === "bills" && segments.length === 2) {
        const bill = state.bills.find((candidate) => candidate.id === at(1));
        return bill
          ? reply(billPayload(bill))
          : refuse("Conta não encontrada", 404);
      }
    }

    // table-sessions.service.ts:256 — abre sessão e a conta zerada na mesma
    // transação, e leva a mesa para OCCUPIED.
    if (method === "POST" && url.pathname === "/api/table-sessions/open") {
      const table = state.tables.find(
        (candidate) => candidate.id === body?.tableId,
      );
      if (!table) return refuse("Mesa não encontrada", 404);
      if (table.currentSessionId) return refuse("Mesa já possui sessão aberta");
      if (table.status === "BLOCKED") return refuse("Mesa bloqueada");
      if (
        table.status === "DIRTY" &&
        seed.settings.requireCleanBeforeNewSession
      ) {
        return refuse("Mesa suja. Marque como disponível antes de abrir");
      }
      const session = {
        id: nextId("journey-session"),
        tenantId: "journey-tenant",
        branchId: "journey-branch",
        tableId: table.id,
        customerId: body?.customerId ?? null,
        status: "OPEN",
        partySize: body?.partySize ?? null,
        openedBy: seed.user.id,
        closedBy: null,
        waiterId: seed.user.id,
        waiterName: seed.user.name,
        openedAt: nowIso(),
        closedAt: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        customer: null,
      };
      state.sessions.push(session);
      state.bills.push(newBill(session.id));
      table.status = "OCCUPIED";
      table.currentSessionId = session.id;
      table.updatedAt = nowIso();
      return reply(sessionPayload(session), 201);
    }

    if (method === "POST" && url.pathname === "/api/orders") {
      const session = sessionById(body?.tableSessionId);
      if (!session || session.status !== "OPEN") {
        return refuse("Sessão de mesa não encontrada", 404);
      }
      const order = {
        id: nextId("journey-order"),
        tenantId: "journey-tenant",
        branchId: "journey-branch",
        tableSessionId: session.id,
        channel: "DINE_IN",
        code: `J-${100 + state.orders.length}`,
        status: "DRAFT",
        sentAt: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        items: [],
      };
      state.orders.push(order);
      return reply(orderPayload(order), 201);
    }

    if (method === "POST" && at(0) === "orders" && at(2) === "items") {
      const order = state.orders.find((candidate) => candidate.id === at(1));
      const product = seed.products.find(
        (candidate) => candidate.id === body?.productId,
      );
      if (!order || order.status !== "DRAFT") {
        return refuse("Pedido não aceita mais itens");
      }
      if (!product) return refuse("Produto não encontrado", 404);
      const quantity = Math.max(1, Number(body?.quantity ?? 1));
      order.items.push({
        id: nextId("journey-item"),
        orderId: order.id,
        productId: product.id,
        kitchenStationId: product.kitchenStationId,
        quantity,
        unitPriceCents: product.priceCents,
        totalCents: product.priceCents * quantity,
        status: "DRAFT",
        notes: body?.notes ?? null,
        createdAt: nowIso(),
        product,
        modifiers: [],
        kitchenTicketItems: [],
      });
      order.updatedAt = nowIso();
      return reply(orderPayload(order), 201);
    }

    if (method === "PATCH" && at(0) === "orders" && at(2) === "items") {
      const order = state.orders.find((candidate) => candidate.id === at(1));
      const item = order?.items.find((candidate) => candidate.id === at(3));
      if (!order || !item) return refuse("Item não encontrado", 404);
      if (at(4) === "cancel") {
        order.items = order.items.filter(
          (candidate) => candidate.id !== item.id,
        );
        return reply(orderPayload(order));
      }
      const quantity = Math.max(0, Number(body?.quantity ?? item.quantity));
      if (quantity === 0) {
        order.items = order.items.filter(
          (candidate) => candidate.id !== item.id,
        );
      } else {
        item.quantity = quantity;
        item.totalCents = item.unitPriceCents * quantity;
      }
      order.updatedAt = nowIso();
      return reply(orderPayload(order));
    }

    // orders.service.ts:1260 — o envio cria o ticket da praça, transfere os
    // itens para a CONTA e só então recalcula o total.
    if (method === "PATCH" && at(0) === "orders" && at(2) === "send") {
      const order = state.orders.find((candidate) => candidate.id === at(1));
      if (!order || order.status !== "DRAFT") {
        return refuse("O pedido não está em rascunho", 409);
      }
      if (order.items.length === 0) {
        return refuse("O pedido nao possui mais itens em rascunho.", 409);
      }
      const bill = billOfSession(order.tableSessionId);
      if (!bill) return refuse("Conta não encontrada", 409);
      const sentAt = nowIso();
      const ticket = {
        id: nextId("journey-ticket"),
        tenantId: "journey-tenant",
        branchId: "journey-branch",
        orderId: order.id,
        kitchenStationId: seed.station.id,
        status: "IN_PREPARATION",
        priority: 0,
        startedAt: sentAt,
        createdAt: sentAt,
        updatedAt: sentAt,
        kitchenStation: seed.station,
        items: [],
      };
      state.tickets.push(ticket);
      for (const item of order.items) {
        item.status = "IN_PREPARATION";
        item.sentAt = sentAt;
        bill.items.push({
          id: nextId("journey-bill-item"),
          billId: bill.id,
          orderItemId: item.id,
          description: item.product.name,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          totalCents: item.totalCents,
          createdAt: sentAt,
        });
      }
      recalculateBill(bill);
      order.status = "IN_PREPARATION";
      order.sentAt = sentAt;
      order.updatedAt = sentAt;
      const table = state.tables.find(
        (candidate) => candidate.currentSessionId === order.tableSessionId,
      );
      if (table) {
        table.status = "ORDER_IN_PROGRESS";
        table.updatedAt = sentAt;
      }
      return reply(orderPayload(order));
    }

    if (
      method === "PATCH" &&
      at(0) === "table-sessions" &&
      at(2) === "tickets" &&
      at(4) === "deliver"
    ) {
      const ticket = state.tickets.find((candidate) => candidate.id === at(3));
      if (!ticket) return refuse("Ticket não encontrado", 404);
      if (ticket.status !== "READY") {
        return refuse("O item ainda não está pronto para entrega");
      }
      ticket.status = "DELIVERED";
      ticket.updatedAt = nowIso();
      const order = state.orders.find(
        (candidate) => candidate.id === ticket.orderId,
      );
      if (order) {
        order.status = "DELIVERED";
        for (const item of order.items) {
          if (item.status === "READY") item.status = "DELIVERED";
        }
        order.updatedAt = nowIso();
      }
      const table = state.tables.find(
        (candidate) => candidate.currentSessionId === ticket.tableSessionId,
      );
      if (table) table.status = "OCCUPIED";
      return reply(ticket);
    }

    // bills.service.ts:390 — rascunho aberto e produção pendente recusam a
    // solicitação de conta, com estas mensagens.
    if (
      method === "PATCH" &&
      at(0) === "bills" &&
      at(2) === "request-payment"
    ) {
      const bill = state.bills.find((candidate) => candidate.id === at(1));
      if (!bill) return refuse("Conta não encontrada", 404);
      const orders = ordersOfSession(bill.tableSessionId);
      if (orders.some((order) => order.status === "DRAFT")) {
        return refuse(
          "Existe um pedido em rascunho. Envie ou resolva o pedido antes de solicitar a conta.",
        );
      }
      if (seed.settings.blockBillRequestWithPendingProduction) {
        const pending = orders
          .flatMap((order) => ticketsOfOrder(order.id))
          .some((ticket) =>
            ["OPEN", "IN_PREPARATION", "READY"].includes(ticket.status),
          );
        if (pending) {
          return refuse(
            "Existem itens em produção ou aguardando entrega. Finalize a produção antes de solicitar a conta.",
          );
        }
      }
      bill.status = "PAYMENT_REQUESTED";
      bill.updatedAt = nowIso();
      const table = state.tables.find(
        (candidate) => candidate.currentSessionId === bill.tableSessionId,
      );
      if (table) {
        table.status = "WAITING_PAYMENT";
        table.updatedAt = nowIso();
      }
      return reply(billPayload(bill));
    }

    // Declaração não é Payment: conserva saldo/status e guarda a autoria do
    // garçom. A confirmação usa o mesmo endpoint canônico de pagamentos.
    if (
      method === "POST" &&
      at(0) === "bills" &&
      at(2) === "receipt-declarations" &&
      segments.length === 3
    ) {
      const bill = state.bills.find((candidate) => candidate.id === at(1));
      if (!bill) return refuse("Conta não encontrada", 404);
      const previous = bill.receiptDeclarations.find(
        (receipt) => receipt.intentId === body?.intentId,
      );
      if (previous) {
        if (
          previous.method !== body?.method ||
          previous.amountCents !== body?.amountCents ||
          previous.billSplitId !== (body?.billSplitId ?? null) ||
          previous.proofReference !== (body?.proofReference ?? null) ||
          previous.note !== (body?.note ?? null)
        ) {
          return refuse("O mesmo recebimento foi alterado", 409);
        }
        return reply(billPayload(bill), 201);
      }
      const remaining = Math.max(0, bill.totalCents - bill.paidCents);
      const pending = bill.receiptDeclarations
        .filter((receipt) => receipt.status === "PENDING_REVIEW")
        .reduce((sum, receipt) => sum + receipt.amountCents, 0);
      if (
        !["PAYMENT_REQUESTED", "PARTIALLY_PAID"].includes(bill.status) ||
        !body?.intentId ||
        !entry.idempotencyKey ||
        body.expectedRemainingCents !== remaining ||
        !Number.isInteger(body.amountCents) ||
        body.amountCents <= 0 ||
        body.amountCents > remaining - pending ||
        ![
          "CASH",
          "PIX_EXTERNAL",
          "CREDIT_MACHINE",
          "DEBIT_MACHINE",
          "VOUCHER",
        ].includes(body.method)
      ) {
        return refuse("Confira o saldo e os dados do recebimento", 409);
      }
      bill.receiptDeclarations.push({
        id: nextId("journey-receipt"),
        version: 1,
        intentId: body.intentId,
        billSplitId: body.billSplitId ?? null,
        method: body.method,
        amountCents: body.amountCents,
        status: "PENDING_REVIEW",
        note: body.note ?? null,
        proofReference: body.proofReference ?? null,
        declaredBy: currentUser.id,
        declaredByName: currentUser.name,
        declaredAt: nowIso(),
        reviewedBy: null,
        reviewedByName: null,
        reviewedAt: null,
        reviewNote: null,
        paymentId: null,
      });
      return reply(billPayload(bill), 201);
    }

    if (
      method === "POST" &&
      at(0) === "bills" &&
      at(2) === "receipt-declarations" &&
      at(4) === "reject"
    ) {
      const bill = state.bills.find((candidate) => candidate.id === at(1));
      const receipt = bill?.receiptDeclarations.find(
        (candidate) => candidate.id === at(3),
      );
      if (!receipt) return refuse("Recebimento não encontrado", 404);
      if (
        receipt.status !== "PENDING_REVIEW" ||
        !entry.idempotencyKey ||
        receipt.version !== body?.expectedVersion ||
        String(body?.reason ?? "").trim().length < 3
      ) {
        return refuse("Confira o recebimento e o motivo da rejeição", 409);
      }
      Object.assign(receipt, {
        status: "REJECTED",
        version: receipt.version + 1,
        reviewedBy: currentUser.id,
        reviewedByName: currentUser.name,
        reviewedAt: nowIso(),
        reviewNote: body.reason,
      });
      return reply(billPayload(bill), 201);
    }

    if (method === "POST" && at(0) === "bills" && at(2) === "payments") {
      const bill = state.bills.find((candidate) => candidate.id === at(1));
      if (!bill) return refuse("Conta não encontrada", 404);
      const declaration = body?.receiptDeclarationId
        ? bill.receiptDeclarations.find(
            (receipt) => receipt.id === body.receiptDeclarationId,
          )
        : null;
      if (body?.receiptDeclarationId) {
        if (
          !entry.idempotencyKey ||
          !declaration ||
          declaration.method !== body.method ||
          declaration.amountCents !== body.amountCents ||
          declaration.billSplitId !== (body.billSplitId ?? null)
        ) {
          return refuse("O recebimento mudou; confira novamente", 409);
        }
        if (declaration.status === "CONFIRMED") {
          return reply(billPayload(bill), 201);
        }
        if (
          declaration.status !== "PENDING_REVIEW" ||
          declaration.version !== body.expectedDeclarationVersion ||
          bill.totalCents - bill.paidCents !== body.expectedRemainingCents
        ) {
          return refuse("O recebimento mudou; confira novamente", 409);
        }
      }
      if (!["PAYMENT_REQUESTED", "PARTIALLY_PAID"].includes(bill.status)) {
        return refuse("A conta não está aguardando pagamento");
      }
      const received = Math.max(0, Number(body?.amountCents ?? 0));
      const remaining = Math.max(0, bill.totalCents - bill.paidCents);
      const applied = Math.min(received, remaining);
      if (applied <= 0) return refuse("Valor inválido para pagamento");
      bill.paidCents += applied;
      bill.status =
        bill.paidCents >= bill.totalCents ? "PAID" : "PARTIALLY_PAID";
      bill.payments.push({
        id: nextId("journey-payment"),
        tenantId: "journey-tenant",
        branchId: "journey-branch",
        billId: bill.id,
        billSplitId: body?.billSplitId ?? null,
        createdBy: currentUser.id,
        method: body?.method ?? "CASH",
        amountCents: applied,
        tenderedCents: received,
        changeCents: Math.max(0, received - applied),
        status: "CONFIRMED",
        note: body?.note ?? null,
        reversals: [],
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      if (declaration) {
        Object.assign(declaration, {
          status: "CONFIRMED",
          version: declaration.version + 1,
          reviewedBy: currentUser.id,
          reviewedByName: currentUser.name,
          reviewedAt: nowIso(),
          paymentId: bill.payments.at(-1).id,
        });
      }
      bill.updatedAt = nowIso();
      return reply(billPayload(bill), 201);
    }

    if (method === "PATCH" && at(0) === "bills" && at(2) === "close") {
      const bill = state.bills.find((candidate) => candidate.id === at(1));
      if (!bill) return refuse("Conta não encontrada", 404);
      if (
        bill.receiptDeclarations.some(
          (receipt) => receipt.status === "PENDING_REVIEW",
        )
      ) {
        return refuse(
          "Confira os recebimentos pendentes antes de fechar a conta",
          409,
        );
      }
      if (bill.paidCents < bill.totalCents) {
        return refuse("A conta ainda possui valor em aberto");
      }
      bill.status = "CLOSED";
      bill.closedBy = currentUser.id;
      bill.closedAt = nowIso();
      bill.updatedAt = nowIso();
      return reply(billPayload(bill));
    }

    // table-sessions.service.ts:606 — a sessão só fecha com a conta fechada.
    if (method === "PATCH" && at(0) === "table-sessions" && at(2) === "close") {
      const session = sessionById(at(1));
      if (!session) return refuse("Sessão de mesa não encontrada", 404);
      if (session.status !== "OPEN") return refuse("A sessão não está aberta");
      const bill = billOfSession(session.id);
      if (
        bill &&
        (bill.totalCents > 0 || bill.items.length > 0) &&
        bill.status !== "CLOSED"
      ) {
        return refuse(
          "A conta ainda não está fechada. Feche a conta antes de fechar a sessão.",
        );
      }
      session.status = "CLOSED";
      session.closedAt = nowIso();
      session.updatedAt = nowIso();
      const table = state.tables.find(
        (candidate) => candidate.id === session.tableId,
      );
      if (table) {
        table.status = seed.settings.autoSetTableDirtyAfterSessionClose
          ? "DIRTY"
          : "AVAILABLE";
        table.currentSessionId = null;
        table.updatedAt = nowIso();
      }
      return reply(session);
    }

    if (method === "PATCH" && at(0) === "tables" && at(2) === "status") {
      const table = state.tables.find((candidate) => candidate.id === at(1));
      if (!table) return refuse("Mesa não encontrada", 404);
      table.status = body?.status ?? table.status;
      table.updatedAt = nowIso();
      return reply(table);
    }

    entry.status = 503;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: "JOURNEY_DOUBLE_ENDPOINT_MISSING",
          message: `O dublê da jornada não implementa ${method} ${url.pathname}.`,
        }),
        {
          status: 503,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
  };
}
