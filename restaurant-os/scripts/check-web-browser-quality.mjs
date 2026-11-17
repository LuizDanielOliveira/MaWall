/**
 * Gate dinamico de qualidade do frontend (Chromium headless real via CDP).
 *
 * MEDICAO DOS ORCAMENTOS DE TEMPO (LCP ms, load ms). O teto numerico NUNCA
 * sobe para o gate passar — o que este arquivo melhora e a QUALIDADE da
 * amostra, nao a regua. Num runner de CI compartilhado a contencao de CPU/IO
 * so ADICIONA atraso: o valor medido = valor real + contencao, com contencao
 * >= 0. Duas consequencias, e a regra de decisao sai delas:
 *
 * - Uma amostra unica ABAIXO do teto ja prova que o valor real cabe no teto
 *   (ruido de contencao nao deflaciona a medida), entao o caso verde continua
 *   custando UMA navegacao — importante porque a matriz inteira roda dentro do
 *   timeout do job de CI.
 * - Uma amostra unica ACIMA do teto e AMBIGUA: pode ser regressao real ou um
 *   pico de contencao do runner (ja reprovou deploy com 2552ms contra teto de
 *   2500 — 2% — na PRIMEIRA rota da matriz, que paga sozinha o aquecimento do
 *   navegador e do preview). Nesse caso, e SO nesse caso, a rota e renavegada
 *   mais DUAS vezes a frio (cache HTTP desligado, mesmas fixtures, mesmo
 *   protocolo de espera) e a MEDIANA das tres amostras decide contra o MESMO
 *   teto. Mediana, e nao media: ela e robusta a exatamente um pico de
 *   contencao, e nao dilui uma regressao real — com contencao nao-negativa,
 *   uma regressao verdadeira poe as TRES amostras acima do teto e o gate
 *   continua vermelho. A regra vale para TODOS os orcamentos de tempo,
 *   identica nos dois temas, e cada escalada fica registrada no relatorio
 *   (`performance.timeSamples`) para auditoria.
 *
 * O preview tambem memoiza a compressao brotli por arquivo (ver
 * `startCompressedPreview`): recomprimir o mesmo asset imutavel a cada request
 * media o zlib sincrono do harness dentro do LCP, nao o app.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import {
  delimiter,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import {
  mergeStructuralBaselineEntries,
  structuralContractDifferences,
} from "./lib/structural-visual-contract.mjs";
import { createLayoutShiftRecorder } from "./lib/layout-shift-diagnostics.mjs";
import { createBrowserColorTools } from "./lib/browser-color-tools.mjs";
import { browserKdsTabIdentityAudit } from "./lib/kds-visual-identity.mjs";
import { browserMenuTabIdentityAudit } from "./lib/menu-visual-identity.mjs";
import {
  buildBrowserQualityCaseMatrix,
  createBrowserQualityThemeReport,
  createCaseEvidenceDocument,
  createEvidenceFingerprints,
  createShardEvidenceDocument,
  parseBrowserQualityOptions,
  partitionBrowserQualityCases,
  progressLine,
  WEB_BROWSER_ACCESSIBILITY_CHECKS,
  WEB_BROWSER_CASES_PER_THEME,
  writeCaseEvidence,
  writeShardEvidence,
} from "./lib/web-browser-quality-evidence.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
// D3: o gate audita os dois temas. "--theme=dark" roda a matriz completa em
// dark (localStorage ros-theme injetado antes do boot) contra uma baseline
// própria; sem a flag, comportamento idêntico ao histórico (light).
const visualBaselinePaths = Object.freeze({
  light: resolve(root, "scripts/baselines/web-browser-quality.json"),
  dark: resolve(root, "scripts/baselines/web-browser-quality.dark.json"),
});
let requestedTheme = "light";
let visualBaselinePath = visualBaselinePaths.light;
let updateVisualBaseline = false;
let previewUrl;
const testedPages = [
  { path: "/login", readySelector: "main h1", minimumInteractiveControls: 2 },
  { path: "/app/overview", readySelector: "#ros-overview-title" },
  { path: "/app/floor", readySelector: ".salon-page.ros-floor-v2" },
  // `.syn-center` era o painel "IA operacional", substituido pelo Comando do
  // turno em 16/08/2026. Seletor antigo aqui nao reprovava: fazia o gate abortar
  // por timeout ANTES de auditar, que e a forma silenciosa de perder cobertura.
  // Desde 11/10/2026 a Sinapse abre primeiro (o turno e uma aba dela): a rota
  // esta pronta quando o campo de pergunta da Sinapse existe.
  { path: "/app/ai", readySelector: ".brain-chat .bchat-composer" },
  { path: "/app/tables", readySelector: ".table-directory-page" },
  // Seletores alinhados ao KDS dual-mode (kds/KdsSection.tsx) e a torre de
  // controle (components/alerts/AlertsCenter.tsx). Os anteriores
  // (`.production-page-stack .production-board` e `.alr-page`) apontavam para
  // classes que os refactors removeram, entao estas quatro rotas — cozinha,
  // bar, alertas e o KDS inteiro — estavam sem cobertura real: o gate abortava
  // por timeout de seletor antes de auditar qualquer coisa.
  { path: "/app/kitchen", readySelector: ".kds-page-stack .kds-controlbar" },
  { path: "/app/bar", readySelector: ".kds-page-stack .kds-controlbar" },
  { path: "/app/alerts", readySelector: ".alerts-tower" },
  { path: "/app/delivery", readySelector: ".rd-page" },
  // Seletor DISJUNTO do estado de acesso negado. As tres telas renderizam
  // `commerce-v2--<area>` TANTO no conteudo real quanto no cartao de bloqueio
  // (OrdersCenter.tsx:514 vs :522, BillingCenter.tsx:175 vs :183,
  // CashCenter.tsx:477 vs :486). Com o seletor generico, perder uma permissao
  // no fixture deixava o gate VERDE auditando um aviso de acesso negado —
  // falso-verde. Menu, estoque e KDS ja usavam classes disjuntas.
  { path: "/app/orders", readySelector: ".orders-center" },
  // A VENDER ESTAVA FORA DA MATRIZ INTEIRA ate 17/09/2026.
  //
  // `sell` e uma das QUATRO secoes que a trava de viewport libera abaixo de
  // ADMIN_MIN_WIDTH (`mobile: "allow"` em lib/section-access.js: sell,
  // customers, reports, settings). As outras tres sempre estiveram aqui com
  // `consultation`. A Vender, nao — e ela e a unica das quatro que RECEBE
  // DINHEIRO com o cliente na frente. A tela do balcao nao tinha prova de
  // contraste, de foco visivel nem de estouro horizontal em viewport nenhum,
  // nos dois temas.
  //
  // `consultation` aqui nao quer dizer "tela de consulta": a flag marca o que
  // a trava permite no celular, e a Vender nasceu para o celular na rua.
  { path: "/app/sell", readySelector: ".sell-page", consultation: true },
  { path: "/app/billing", readySelector: ".billing-center" },
  { path: "/app/cash", readySelector: ".cash-center" },
  // `.menu-center` morreu no refactor do "menu workspace" (commit 4b2dff0a,
  // 27/07/2026): a raiz virou `<section className="mw">` em
  // components/menu/MenuCenter.tsx. A classe antiga sobreviveu so como CSS morto
  // em design-system/v2/design-100.css, entao o gate ficava esperando para
  // sempre um elemento que nenhum componente aplica e estourava
  // WEB_READY_SELECTOR_TIMEOUT — com a PAGINA renderizando normalmente. Isso
  // deixou `browser` e `browser:dark` vermelhos, e como o Railway so deploya com
  // check suite verde, um seletor obsoleto virou bloqueio de deploy.
  { path: "/app/menu", readySelector: "section.mw" },
  { path: "/app/inventory", readySelector: ".inventory-center" },
  // `consultation` marca as seções que a trava de viewport permite abaixo de
  // ADMIN_MIN_WIDTH (apps/web/src/lib/viewport-gate.js). Elas continuam sendo
  // auditadas nos viewports de celular; as operacionais, não — lá renderiza a
  // tela de contenção, e auditar a contenção é trabalho do contrato dedicado.
  { path: "/app/customers", readySelector: ".cust-page", consultation: true },
  { path: "/app/reservations", readySelector: ".rsv-page" },
  {
    path: "/app/reports/impact",
    readySelector: "#impact-title",
    consultation: true,
  },
  { path: "/app/integrations", readySelector: "#integration-catalog-title" },
  {
    path: "/app/help",
    readySelector: "#help-center-title",
    consultation: true,
  },
  { path: "/app/onboarding", readySelector: "#onboarding-title" },
  // The outer .set-page exists while its lazy editor still shows the fallback.
  // Capture only after the actual settings shell has mounted.
  { path: "/app/settings", readySelector: ".set-page .skit-shell", consultation: true },
  {
    path: "/app/settings/subscription",
    readySelector: "#subscription-title",
    consultation: true,
  },
  // A trava de viewport em si precisa ser auditada onde ela aparece: rota
  // operacional em largura de celular. Sem esta entrada, a tela de contenção
  // seria o único estado do produto sem prova de contraste, foco e overflow.
  // A chave do baseline é `viewport:path`; esta entrada e a operacional de
  // /app/floor rodam em viewports disjuntos, então não colidem.
  { path: "/app/floor", readySelector: ".ros-screen-gate", phoneOnly: true },
  { path: "/waiter/tables", readySelector: ".wt-page" },
  { path: "/waiter/orders", readySelector: ".wt-priorities-page" },
  {
    path: "/waiter/tables/quality-waiter-table-5",
    readySelector: ".wt-table-detail-page",
    waiterMobileOnly: true,
  },
  {
    path: "/waiter/tables/quality-waiter-table-3/order",
    readySelector: ".wt-page-cart",
    waiterMobileOnly: true,
  },
  {
    path: "/waiter/tables/quality-waiter-table-6/checkout",
    readySelector: ".wt-checkout-page",
    waiterMobileOnly: true,
  },
  {
    path: "/platform",
    readySelector: "h1.pc-title",
  },
  {
    path: "/platform/tenants/quality-tenant/plan",
    readySelector: "#pt-plan-title",
  },
];
/**
 * `phone: true` marca as larguras abaixo de ADMIN_MIN_WIDTH (768) —
 * apps/web/src/lib/viewport-gate.js. Lá o shell operacional não monta: só
 * /waiter, /login e as seções de consulta. `mobile: true` liga a emulação de
 * toque, que vale para celular E tablet.
 */
const viewports = [
  {
    name: "waiter-360",
    width: 360,
    height: 800,
    deviceScaleFactor: 1,
    mobile: true,
    phone: true,
    waiterOnly: true,
  },
  {
    name: "mobile",
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
    phone: true,
  },
  {
    name: "waiter-430",
    width: 430,
    height: 932,
    deviceScaleFactor: 1,
    mobile: true,
    phone: true,
    waiterOnly: true,
  },
  // A trava permite a operação de 768px para cima, então a faixa 768–1280
  // precisa ser provada — antes disso o gate saltava de 430 direto para 1280.
  //
  // `mobile` fica FALSO de propósito. A flag do CDP não significa "tela de
  // toque": ela emula um DISPOSITIVO móvel (UA, tratamento de viewport meta,
  // pointer coarse). Aqui a variável que queremos isolar é a LARGURA — se a
  // operação continua íntegra entre 768 e 1280. Alvo de toque e comportamento
  // de dispositivo móvel seguem cobertos pelos três viewports de celular acima.
  { name: "tablet-portrait", width: 768, height: 1024, deviceScaleFactor: 1 },
  { name: "tablet-landscape", width: 1024, height: 768, deviceScaleFactor: 1 },
  { name: "short", width: 1280, height: 640, deviceScaleFactor: 1 },
  { name: "compact", width: 1366, height: 768, deviceScaleFactor: 1 },
  { name: "desktop", width: 1440, height: 900, deviceScaleFactor: 1 },
  { name: "wide", width: 1920, height: 920, deviceScaleFactor: 1 },
];
const fullBrowserQualityCaseMatrix = buildBrowserQualityCaseMatrix(
  testedPages,
  viewports,
);
const budget = {
  cumulativeLayoutShift: 0.1,
  largestContentfulPaintMs: 2_500,
  loadMs: 5_000,
  transferBytes: 700 * 1024,
  scriptTransferBytes: 400 * 1024,
  stylesheetTransferBytes: 160 * 1024,
};

assert(
  fullBrowserQualityCaseMatrix.length === WEB_BROWSER_CASES_PER_THEME,
  `WEB_BROWSER_CANONICAL_MATRIX_SIZE:${fullBrowserQualityCaseMatrix.length}/${WEB_BROWSER_CASES_PER_THEME}`,
);

function browserQualityPolicyDescriptor() {
  return {
    version: 1,
    structuralBaselineVersion: 2,
    budgets: budget,
    accessibilityChecks: WEB_BROWSER_ACCESSIBILITY_CHECKS,
    cases: fullBrowserQualityCaseMatrix.map((entry) => ({
      id: entry.id,
      ordinal: entry.ordinal,
      path: entry.path,
      readySelector: entry.page.readySelector,
      minimumInteractiveControls: entry.page.minimumInteractiveControls ?? 1,
      viewport: {
        name: entry.viewport.name,
        width: entry.viewport.width,
        height: entry.viewport.height,
        deviceScaleFactor: entry.viewport.deviceScaleFactor,
        mobile: Boolean(entry.viewport.mobile),
        phone: Boolean(entry.viewport.phone),
      },
    })),
  };
}

async function main() {
  const options = parseBrowserQualityOptions(process.argv.slice(2), {
    cwd: root,
  });
  requestedTheme = options.theme;
  visualBaselinePath = visualBaselinePaths[requestedTheme];
  updateVisualBaseline = options.updateBaseline;
  const auditedPages = options.requestedRoutes.length
    ? testedPages.filter((page) => options.requestedRoutes.includes(page.path))
    : testedPages;
  const auditedViewports = options.requestedViewports.length
    ? viewports.filter((viewport) =>
        options.requestedViewports.includes(viewport.name),
      )
    : viewports;
  const scopedCaseMatrix = buildBrowserQualityCaseMatrix(
    auditedPages,
    auditedViewports,
  );
  const shard = options.shard ?? { index: 1, total: 1 };
  const auditCases = options.shard
    ? partitionBrowserQualityCases(fullBrowserQualityCaseMatrix, shard)
    : scopedCaseMatrix;
  let preview;
  let browser;
  let browserProfile;
  let visualArtifactsDirectory;
  let evidenceFingerprints;

  try {
    assert(
      existsSync(resolve(root, "apps/web/dist/index.html")),
      "WEB_BROWSER_BUILD_MISSING: execute o build antes do gate dinâmico",
    );

    const previewPort = await availablePort();
    previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort);
    await waitForHttp(`${previewUrl}/login`, 20_000, "WEB_PREVIEW_NOT_READY");
    await expectHttpStatus(
      `${previewUrl}/%2e%2e%2fpackage.json`,
      400,
      "WEB_PREVIEW_PATH_TRAVERSAL_ACCEPTED",
    );

    const debuggingPort = await availablePort();
    browserProfile = await mkdtemp(
      join(tmpdir(), "restaurant-os-browser-quality-"),
    );
    visualArtifactsDirectory = await mkdtemp(
      join(tmpdir(), "restaurant-os-visual-regression-"),
    );
    browser = launchBrowser({
      debuggingPort,
      userDataDirectory: browserProfile,
    });
    const browserOutput = captureOutput(browser);
    const browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${debuggingPort}/json/version`,
      timeoutMs: 60_000,
      code: "HEADLESS_BROWSER_NOT_READY",
      browser,
      browserOutput,
    });

    if (options.evidenceDir) {
      evidenceFingerprints = await createEvidenceFingerprints({
        root,
        theme: requestedTheme,
        sourceSha: sourceRevision(),
        distDirectory: resolve(root, "apps/web/dist"),
        baselinePaths: visualBaselinePaths,
        policy: browserQualityPolicyDescriptor(),
        browserVersion,
      });
    }

    const results = [];
    const caseEvidence = [];
    assert(auditedPages.length > 0, "WEB_BROWSER_UNKNOWN_ROUTE_FILTER");
    assert(auditedViewports.length > 0, "WEB_BROWSER_UNKNOWN_VIEWPORT_FILTER");
    for (const caseDefinition of auditCases) {
      const { page, viewport } = caseDefinition;
      emitProgress(options.progress, {
        event: "case-start",
        runId: options.runId,
        theme: requestedTheme,
        shard,
        case: {
          id: caseDefinition.id,
          ordinal: caseDefinition.ordinal,
        },
      });
      // A matriz ja foi filtrada por `buildBrowserQualityCaseMatrix`; daqui em
      // diante cada entrada atribuida ao shard precisa gerar evidencia.
      let result;
      try {
        result = await withCaseDeadline(
          caseDefinition,
          auditPage({
            browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
            visualArtifactsDirectory,
            ...page,
            viewport,
          }),
        );
      } catch (error) {
        if (options.evidenceDir) {
          const document = createCaseEvidenceDocument({
            runId: options.runId,
            theme: requestedTheme,
            shard,
            caseDefinition,
            fingerprints: evidenceFingerprints,
            error,
          });
          await writeCaseEvidence({
            evidenceDir: options.evidenceDir,
            document,
          });
        }
        emitProgress(options.progress, {
          event: "case-error",
          runId: options.runId,
          theme: requestedTheme,
          shard,
          case: {
            id: caseDefinition.id,
            ordinal: caseDefinition.ordinal,
          },
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      results.push(result);
      if (options.evidenceDir) {
        const document = createCaseEvidenceDocument({
          runId: options.runId,
          theme: requestedTheme,
          shard,
          caseDefinition,
          fingerprints: evidenceFingerprints,
          result,
        });
        await writeCaseEvidence({
          evidenceDir: options.evidenceDir,
          document,
        });
        caseEvidence.push(document);
      }
      emitProgress(options.progress, {
        event: "case-complete",
        runId: options.runId,
        theme: requestedTheme,
        shard,
        case: {
          id: caseDefinition.id,
          ordinal: caseDefinition.ordinal,
        },
        status: result.failures.length > 0 ? "failed" : "passed",
        completed: results.length,
        assigned: auditCases.length,
      });
    }
    assert(results.length > 0, "WEB_BROWSER_EMPTY_ROUTE_VIEWPORT_MATRIX");

    if (options.evidenceDir) {
      const shardDocument = createShardEvidenceDocument({
        runId: options.runId,
        theme: requestedTheme,
        shard,
        fingerprints: evidenceFingerprints,
        caseDocuments: caseEvidence,
      });
      const path = await writeShardEvidence({
        evidenceDir: options.evidenceDir,
        document: shardDocument,
      });
      emitProgress(options.progress, {
        event: "shard-complete",
        runId: options.runId,
        theme: requestedTheme,
        shard,
        status: shardDocument.status,
        cases: shardDocument.cases,
        evidence: path,
      });
    }

    const qualityFailures = results.flatMap((result) =>
      result.failures.map(
        (failure) => `${result.viewport}/${result.path}: ${failure}`,
      ),
    );
    const baseline =
      qualityFailures.length === 0 &&
      !options.evidenceDir &&
      (!options.scopedAudit || updateVisualBaseline)
        ? await auditStructuralBaseline(results, {
            baselinePath: visualBaselinePath,
            update: updateVisualBaseline,
            merge: options.scopedAudit,
            theme: requestedTheme,
          })
        : {
            failures: [],
            summary: {
              mode: "skipped",
              reason: options.evidenceDir
                ? "baseline evaluation is deferred to the exact two-theme evidence aggregator"
                : options.scopedAudit
                  ? "scoped route/viewport audit"
                  : "quality failures must be resolved before baseline evaluation",
            },
          };
    const failures = [...qualityFailures, ...baseline.failures];
    if (failures.length > 0) {
      const interactionDiagnostics = results
        .filter((result) => result.failures.length > 0)
        .map((result) => ({
          path: result.path,
          viewport: result.viewport,
          performance: result.performance,
          checks: result.interaction?.checks ?? [],
        }));
      throw new Error(
        `WEB_BROWSER_QUALITY_FAILED\n- ${failures.join("\n- ")}\nINTERACTION_DIAGNOSTICS:${JSON.stringify(interactionDiagnostics)}`,
      );
    }

    const report = options.evidenceDir
      ? {
          gate: "web-browser-quality",
          mode: "shard-evidence",
          runId: options.runId,
          theme: requestedTheme,
          shard,
          browser: browserVersion.Browser,
          cases: results.length,
          evidenceDirectory: options.evidenceDir,
          fingerprints: evidenceFingerprints,
        }
      : createBrowserQualityThemeReport({
          browser: browserVersion.Browser,
          baseline: baseline.summary,
          results,
          screenshotsDirectory:
            updateVisualBaseline || requestedTheme === "dark"
              ? visualArtifactsDirectory
              : null,
        });
    console.log(JSON.stringify(report, null, 2));

    void browserOutput;
  } finally {
    stop(browser);
    await stopPreview(preview);
    if (browserProfile) {
      await rm(browserProfile, { recursive: true, force: true }).catch(
        () => {},
      );
    }
    // Runs em dark também retêm PNGs: são a evidência que guia a limpeza de
    // hex hardcoded enquanto a baseline dark amadurece.
    if (
      visualArtifactsDirectory &&
      !updateVisualBaseline &&
      (options.evidenceDir || requestedTheme !== "dark")
    ) {
      await rm(visualArtifactsDirectory, {
        recursive: true,
        force: true,
      }).catch(() => {});
    }
  }
}

/*
 * NENHUM CASO PODE PENDURAR A EXECUCAO INTEIRA.
 *
 * Em 17/09/2026 uma regeracao de baseline ficou 50 minutos parada. O navegador
 * estava vivo e a pagina respondia na hora (rAF disparando, timers disparando,
 * modal aberto no estado certo); quem nunca voltou foi uma promessa do lado do
 * Node, com o processo dormindo em `ep_poll` e o laco de casos esperando por
 * ela para sempre. Sem prazo, o portao nao reprova: ele some, e quem espera
 * nao tem nem o nome da rota para investigar.
 *
 * O prazo e por CASO (rota x viewport) e generoso — a rota do salao 3D anda em
 * swiftshader e leva minutos. Ele nao existe para medir desempenho; existe
 * para que "travou" vire uma falha com nome. `WEB_BROWSER_CASE_TIMEOUT` sobe
 * pelo mesmo `catch` que ja grava evidencia do caso.
 */
const CASE_DEADLINE_MS =
  Number.parseInt(process.env.WEB_BROWSER_CASE_TIMEOUT_MS ?? "", 10) ||
  4 * 60_000;

/*
 * O RETRATO TAMBEM PRECISA DE PRAZO.
 *
 * `Page.captureScreenshot` com `fromSurface: true` espera o compositor
 * entregar um quadro. Numa pagina parada, sob swiftshader, esse quadro pode
 * nao vir — e a promessa do CDP nao rejeita: ela simplesmente nunca volta.
 * Foi assim que uma regeracao inteira ficou dormindo em `ep_poll` com o
 * navegador vivo e a pagina respondendo. O prazo do caso acabava pegando
 * isso, mas dizendo so a rota; aqui a falha diz QUAL retrato.
 */
const SHOT_DEADLINE_MS =
  Number.parseInt(process.env.WEB_BROWSER_SHOT_TIMEOUT_MS ?? "", 10) || 45_000;

async function captureScreenshotWithDeadline(cdp, params, label) {
  let timer;
  const deadline = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error(
          `WEB_BROWSER_SHOT_TIMEOUT ${label} nao devolveu quadro em ${Math.round(
            SHOT_DEADLINE_MS / 1000,
          )}s`,
        ),
      );
    }, SHOT_DEADLINE_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([
      cdp.send("Page.captureScreenshot", params),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function withCaseDeadline(caseDefinition, work) {
  let timer;
  const deadline = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error(
          `WEB_BROWSER_CASE_TIMEOUT ${caseDefinition.id} nao terminou em ${Math.round(
            CASE_DEADLINE_MS / 1000,
          )}s`,
        ),
      );
    }, CASE_DEADLINE_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/*
 * O CASO settings-storefront (SPEC §11 da aba Loja publica, R2).
 *
 * A aba Configuracoes › Loja publica nasceu com uma lei de desenho que nenhum
 * caso do portao media: SEM ROLAGEM. O quadro divide a altura que existe, a
 * gaveta encosta na previa (que nunca e coberta), nada fica cortado, nenhum
 * alvo tem menos de 44 px, nenhum campo menos de 16 px e o paginador da previa
 * fica no eixo do celular (o canto de 96 px que a aba guardava para o botao da
 * Sinapse acabou com o botao, desligado pelo dono em 03/10/2026). A bancada
 * do desenho (design-aba/final/tools/bench.mjs)
 * provou isso no prototipo em 696 estados; esta passada leva as MESMAS
 * assercoes para o app real, sobre fixtures da loja Design, em cada viewport
 * do caso /app/settings — e, no desktop, tambem no 1280x800 do desenho.
 *
 * Por que dentro do caso /app/settings e nao uma linha nova da matriz: a
 * matriz canonica (185 por tema) e o contrato do pipeline de promocao GO
 * (manifesto, agregador, testes), e cada linha nova exige baseline estrutural
 * revisada por gente. A passada nao muda a baseline: ela roda depois da
 * captura estrutural da pagina padrao, e cada falha sai com o nome do estado.
 *
 * A passada so LE: nenhum clique grava (a fixture recusa PUT com 409).
 */
/*
 * O QUE A LOJA MEDE PARA OS TEXTOS DOS ESTADOS ABAIXO (R4, E12): linhas no
 * celular de 360 px, na loja de verdade (`apps/menu/dist`), por
 * `apps/web/scripts/measure-storefront-phone-lines.mjs` (secao `gate` da
 * saida; 03/10/2026, sobre 93533cfd). A loja Design (fixture) traz textos
 * de duas linhas no banner. A descricao PADRAO do Clube dava TRES e a aba
 * mandava o dono encurtar um texto nosso (revisao de UX da R4, M3): o padrao
 * caiu para duas, e o caminho do aviso continua coberto digitando o antigo
 * (`clube-banner-passa`). Mudou a loja: o contrato
 * `storefront-phone-lines.contract.test.mjs` reprova e manda medir de novo.
 */
const STOREFRONT_PHONE_TEXTS = Object.freeze({
  noticeFits: "Hoje tem peixe frito com batata e refrigerante grátis para quem pedir",
  noticeOver:
    "Hoje tem peixe frito com batata e refrigerante grátis para quem pedir até as 20h no balcão da loja, aproveite a promoção da semana inteira com a família toda",
  // O padrao ANTIGO do Clube, digitado: 3 linhas a 360 px (medido).
  clubOver: "Peça o que você gosta e troque seus pontos por recompensas.",
});
const STOREFRONT_PHONE_LINES = Object.freeze({
  // "Retire na loja ou receba em casa." (a loja Design)
  notice: [{ surface: "notice", lines: 1 }],
  noticeFits: [{ surface: "notice", lines: 2 }],
  noticeOver: [{ surface: "notice", lines: 5 }],
  // "CUPOM BEMVINDO10" / "30% OFF no primeiro pedido" /
  // "Use BEMVINDO10 em pedidos a partir de R$ 20" (entrada Capa)
  banner: [
    { surface: "bannerEyebrow", lines: 1 },
    { surface: "bannerTitle", lines: 2 },
    { surface: "bannerSubtitle", lines: 2 },
  ],
  // "Na brasa"
  story: [{ surface: "storyLabel", lines: 1 }],
  // "CLUBE DA CASA" / "Seu pedido vale recompensas" / "Peça e troque seus
  // pontos por recompensas." (o banner padrao, sem arte propria)
  club: [
    { surface: "clubEyebrow", lines: 1 },
    { surface: "clubTitle", lines: 2 },
    { surface: "clubDescription", lines: 2 },
  ],
  clubOver: [{ surface: "clubDescription", lines: 3 }],
  // "Conhecer o Clube"
  clubButton: [{ surface: "clubButton", lines: 1 }],
});
const STOREFRONT_GATE_STATES = Object.freeze([
  { variant: "ready", name: "inicio", action: "home" },
  /*
   * A previa com o celular a mostra: coluna ao lado no computador, folha pelo
   * botao "Ver como o cliente ve" no tablet e no celular. E o estado em que a
   * bancada mede o paginador ("‹ Inicio da loja ›") no eixo do celular
   * (pedido do dono, 03/10/2026).
   */
  { variant: "ready", name: "previa", action: "preview" },
  { variant: "ready", name: "marca", action: "panel", area: "aparencia", panel: "marca", tab: "fotos" },
  { variant: "ready", name: "banners", action: "panel", area: "vitrine", panel: "banners" },
  { variant: "ready", name: "horarios", action: "panel", area: "pedidos", panel: "horarios", tab: "semana" },
  { variant: "ready", name: "pix", action: "panel", area: "pagamentos", panel: "pix" },
  { variant: "ready", name: "presente-quem-ganha", action: "panel", area: "clientes", panel: "boasvindas", tab: "regra" },
  { variant: "ready", name: "protecao", action: "panel", area: "avancado", panel: "protecao", tab: "modo" },
  { variant: "ready", name: "indice", action: "index" },
  /*
   * M1 da revisao de fidelidade (02/10): os estados em que o corpo da gaveta
   * rolava e que esta passada nao media. `then` sao os passos depois de abrir
   * o painel (clicar, digitar, trocar de aba), sempre por gancho estavel
   * (classe, data-field, id da aba), nunca por texto.
   */
  { variant: "ready", name: "presente", action: "panel", area: "clientes", panel: "boasvindas", tab: "presente" },
  { variant: "ready", name: "presente-testar", action: "panel", area: "clientes", panel: "boasvindas", tab: "testar" },
  { variant: "ready", name: "clube-programa", action: "panel", area: "clientes", panel: "clube", tab: "programa" },
  { variant: "ready", name: "clube-banner", action: "panel", area: "clientes", panel: "clube", tab: "banner", phone: STOREFRONT_PHONE_LINES.club },
  /*
   * O aviso do Clube quando o DONO escreve um texto longo (correcoes da R4):
   * o padrao agora cabe em 2 linhas, e sem este estado o caminho "passou de
   * 2" do banner do Clube deixaria de ser medido. Digitado sem foco e
   * devolvido depois da medida, como o aviso do dia.
   */
  { variant: "ready", name: "clube-banner-passa", action: "panel", area: "clientes", panel: "clube", tab: "banner", then: [{ wait: '[data-field="teaser.description"] input' }, { type: '[data-field="teaser.description"] input', value: STOREFRONT_PHONE_TEXTS.clubOver, focus: false, remember: true }, { wait: '[data-phone-surface="clubDescription"]' }], restore: ['[data-field="teaser.description"] input'], phone: STOREFRONT_PHONE_LINES.clubOver },
  { variant: "ready", name: "clube-banner-arte", action: "panel", area: "clientes", panel: "clube", tab: "banner", then: [{ click: ".sfc-editor > .sfk-f .sfk-seg [role=radio]", index: 1 }] },
  { variant: "ready", name: "clube-banner-acoes", action: "panel", area: "clientes", panel: "clube", tab: "banner", then: [{ click: ".sfc-editor > .sfk-f .sfk-seg [role=radio]", index: 2 }], phone: STOREFRONT_PHONE_LINES.clubButton },
  { variant: "ready", name: "recompensa-nova", action: "panel", area: "clientes", panel: "clube", tab: "recompensas", then: [{ wait: ".sfk-reward--add" }, { click: ".sfk-reward--add" }, { wait: "[data-part=\"reward-editor\"]" }] },
  { variant: "ready", name: "story-leva", action: "panel", area: "vitrine", panel: "stories", then: [{ wait: ".sfx-li__acts > .sfx-btn:not(.sfx-btn--icon)" }, { click: ".sfx-li__acts > .sfx-btn:not(.sfx-btn--icon)" }, { tab: "toque" }] },
  { variant: "ready", name: "sabado-editando", action: "panel", area: "pedidos", panel: "horarios", tab: "semana", then: [{ wait: ".sfx-tl__row" }, { click: ".sfx-tl__row", index: 5 }, { wait: ".sfx-tl__edit" }] },
  { variant: "ready", name: "pronta", action: "panel", area: "inicio", panel: "pronta" },
  /*
   * A LINHA "NO CELULAR" (R4, E12): o aviso do dia como esta na loja Design,
   * um que cabe em duas linhas e um que passa — digitados SEM foco (sem blur
   * nao ha gravacao) e devolvidos depois da medida —, o banner e o story que
   * a loja Design publica, e a faixa do Inicio (so onde a faixa existe: o
   * celular tem o Inicio proprio). Os numeros sao os da loja de verdade.
   */
  { variant: "ready", name: "aviso-celular", action: "panel", area: "aparencia", panel: "aviso", then: [{ wait: '[data-phone-surface="notice"]' }], phone: STOREFRONT_PHONE_LINES.notice },
  { variant: "ready", name: "aviso-celular-cabe", action: "panel", area: "aparencia", panel: "aviso", then: [{ wait: '[data-field="notice"] textarea' }, { type: '[data-field="notice"] textarea', value: STOREFRONT_PHONE_TEXTS.noticeFits, focus: false, remember: true }], restore: ['[data-field="notice"] textarea'], phone: STOREFRONT_PHONE_LINES.noticeFits },
  { variant: "ready", name: "aviso-celular-passa", action: "panel", area: "aparencia", panel: "aviso", then: [{ wait: '[data-field="notice"] textarea' }, { type: '[data-field="notice"] textarea', value: STOREFRONT_PHONE_TEXTS.noticeOver, focus: false, remember: true }], restore: ['[data-field="notice"] textarea'], phone: STOREFRONT_PHONE_LINES.noticeOver },
  { variant: "ready", name: "banner-celular", action: "panel", area: "vitrine", panel: "banners", then: [{ wait: ".sfx-li__acts > .sfx-btn:not(.sfx-btn--icon)" }, { click: ".sfx-li__acts > .sfx-btn:not(.sfx-btn--icon)" }, { wait: '[data-phone-surface="bannerTitle"]' }], phone: STOREFRONT_PHONE_LINES.banner },
  { variant: "ready", name: "story-celular", action: "panel", area: "vitrine", panel: "stories", then: [{ wait: ".sfx-li__acts > .sfx-btn:not(.sfx-btn--icon)" }, { click: ".sfx-li__acts > .sfx-btn:not(.sfx-btn--icon)" }, { wait: '[data-phone-surface="storyLabel"]' }], phone: STOREFRONT_PHONE_LINES.story },
  { variant: "ready", name: "aviso-celular-inicio", action: "home", minWidth: 768, then: [{ wait: ".sfx-strip__input" }, { type: ".sfx-strip__input", value: STOREFRONT_PHONE_TEXTS.noticeOver, focus: false, remember: true }, { wait: '[data-phone-surface="notice"]' }], restore: [".sfx-strip__input"], phone: STOREFRONT_PHONE_LINES.noticeOver },
  { variant: "ready", name: "lgpd-apagar", action: "panel", area: "clientes", panel: "privacidade", then: [{ wait: "[data-field=\"exactPhone\"] input" }, { type: "[data-field=\"exactPhone\"] input", value: "11999994821" }, { click: ".sfk-searchrow button[type=submit]" }, { wait: ".sfk-account" }, { click: ".sfk-account .sfk-btn--dangertext" }, { wait: ".sfk-account.is-acting" }] },
  { variant: "first", name: "primeira-vez", action: "home" },
  { variant: "couponsoff", name: "cupons-desligados", action: "home" },
]);
const STOREFRONT_GATE_VARIANTS = Object.freeze(["ready", "first", "couponsoff"]);
/** O 1280x800 do desenho (SPEC §11, "laptop"), medido dentro do caso desktop. */
const STOREFRONT_LAPTOP_VIEWPORT = Object.freeze({
  name: "laptop",
  width: 1280,
  height: 800,
  deviceScaleFactor: 1,
});

async function setStorefrontViewport(cdp, size, mobile) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: size.width,
    height: size.height,
    deviceScaleFactor: size.deviceScaleFactor ?? 1,
    mobile: Boolean(mobile),
    screenWidth: size.width,
    screenHeight: size.height,
  });
}

async function auditSettingsStorefront(cdp, viewport) {
  const failures = [];
  const states = [];
  const sizes =
    viewport.name === "desktop"
      ? [viewport, STOREFRONT_LAPTOP_VIEWPORT]
      : [viewport];
  try {
    for (const size of sizes) {
      if (size !== viewport)
        await setStorefrontViewport(cdp, size, viewport.mobile);
      for (const variant of STOREFRONT_GATE_VARIANTS) {
        await evaluateWithArgument(
          cdp,
          (value) => {
            sessionStorage.setItem("ros-quality-storefront", value);
            return true;
          },
          variant,
        );
        await cdp.send("Page.navigate", {
          url: `${previewUrl}/app/settings/storefront`,
        });
        await waitForDocument(cdp, 12_000);
        try {
          await waitForSelector(cdp, ".sfx-shell", 12_000, 1);
        } catch (error) {
          const message =
            error instanceof Error ? error.message.split("\n")[0] : String(error);
          failures.push(
            `settings-storefront ${size.name}/${variant}: a aba nao montou (${message})`,
          );
          continue;
        }
        await evaluate(cdp, installDeterministicVisualMode);
        for (const state of STOREFRONT_GATE_STATES.filter(
          (entry) =>
            entry.variant === variant && size.width >= (entry.minWidth ?? 0),
        )) {
          const label = `settings-storefront ${size.name}/${state.name}`;
          const step = await evaluateWithArgument(
            cdp,
            browserStorefrontStep,
            state,
          );
          if (!step.ok) {
            failures.push(`${label}: ${step.reason}`);
            continue;
          }
          const bench = await evaluateStorefrontBench(cdp, {
            allowPageScroll: size.height < 700,
            previewBesidePanel: size.width >= 1280 && !viewport.phone,
            // No estado da previa o celular esta na tela em todo tamanho: se o
            // paginador nao aparecer, a regra do eixo nao mediria nada e
            // passaria calada (verificacao de 03/10/2026).
            requirePager: state.action === "preview",
            // A REGRA DAS DUAS LINHAS NO PAINEL (R4): os avisos que o dono le
            // na aba cabem em duas linhas no celular de 390 px — a mesma regra
            // que a loja cumpre para o cliente (`messageLinesProbe`).
            messageLines: size.name === "mobile",
            // A linha "No celular" (R4, E12) diz o numero que a LOJA mede.
            phone: state.phone ?? [],
          });
          states.push({
            viewport: size.name,
            state: state.name,
            ...bench.summary,
          });
          for (const issue of bench.issues) failures.push(`${label}: ${issue}`);
          // Devolve o texto que o estado digitou (sem foco, sem gravar).
          if (state.restore)
            await evaluateWithArgument(cdp, browserStorefrontRestore, state.restore);
        }
        // A varredura dos avisos (R4): no celular de 390 px, toda area e todo
        // painel da loja pronta, so com a regra das duas linhas.
        if (variant === "ready" && size.name === "mobile") {
          const response = await cdp.send("Runtime.evaluate", {
            expression: `(${browserStorefrontMessageSweep.toString()})(${adminMessageLinesProbe.toString()}, ${browserStorefrontStep.toString()})`,
            returnByValue: true,
            awaitPromise: true,
          });
          if (response.exceptionDetails)
            throw new Error(
              `BROWSER_EVALUATION_FAILED: ${response.exceptionDetails.text ?? "unknown"}`,
            );
          const sweep = response.result.value;
          states.push({ viewport: size.name, state: "varredura-avisos", ...sweep.summary });
          for (const issue of sweep.issues)
            failures.push(`settings-storefront ${size.name}/varredura-avisos: ${issue}`);
        }
        if (variant === "ready" && size === viewport && viewport.name === "desktop") {
          const clicks = await auditStorefrontRealClicks(cdp);
          states.push({ viewport: size.name, state: "clique-real-cartoes", ...clicks.summary });
          for (const issue of clicks.issues)
            failures.push(`settings-storefront ${size.name}/clique-real: ${issue}`);
        }
        const runtimeErrors = await evaluate(
          cdp,
          () => globalThis.__restaurantQuality?.runtimeErrors ?? [],
        );
        for (const runtimeError of runtimeErrors)
          failures.push(
            `settings-storefront ${size.name}/${variant}: runtime ${runtimeError.kind}: ${runtimeError.message}`,
          );
      }
    }
  } finally {
    if (sizes.length > 1)
      await setStorefrontViewport(cdp, viewport, viewport.mobile);
    await evaluate(cdp, () => {
      try {
        sessionStorage.removeItem("ros-quality-storefront");
      } catch {
        // Sem sessionStorage nao ha variante a limpar.
      }
      return true;
    });
  }
  return { failures, check: { name: "settings-storefront", states } };
}

/*
 * O CLIQUE DE VERDADE NOS CARTOES (B1 da revisao de fidelidade R1+R2).
 *
 * O cartao do quadro abre o painel pelo `::after` do botao do titulo, que
 * cobre o cartao inteiro. Uma regra global (`button:active` com transform)
 * fazia o botao virar o bloco de contencao do proprio `::after` no
 * mousedown: a sobreposicao encolhia para o titulo, o mouseup caia fora do
 * botao e o clique ia para o <article>, que nao faz nada. Os passos desta
 * passada usam `element.click()`, que nao passa pelo `:active`, e por isso
 * nao viram — 30 de 30 cartoes so abriam pelo titulo.
 *
 * Aqui o clique e do CDP (Input.dispatchMouseEvent: mover, apertar, soltar),
 * no centro visual de cada cartao de cada area. Um cartao cujo centro cai num
 * controle proprio (os interruptores de "Como recebe") e pulado: ali o clique
 * e do controle, de proposito.
 */
async function auditStorefrontRealClicks(cdp) {
  const issues = [];
  let clicked = 0;
  let skipped = 0;
  const pause = (milliseconds) =>
    new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
  for (const area of ["aparencia", "vitrine", "pedidos", "pagamentos", "clientes", "avancado"]) {
    const cards = await evaluateWithArgument(cdp, browserStorefrontAreaCards, area);
    if (!cards.ok) {
      issues.push(`area ${area}: ${cards.reason}`);
      continue;
    }
    for (const card of cards.cards) {
      if (card.control) {
        skipped += 1;
        continue;
      }
      await evaluate(cdp, () => {
        document.querySelector(".sfx-drawer:not([hidden]) .sfx-drawer__close")?.click();
        return true;
      });
      await pause(350);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: card.x, y: card.y });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: card.x, y: card.y, button: "left", buttons: 1, clickCount: 1 });
      await pause(80);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: card.x, y: card.y, button: "left", buttons: 0, clickCount: 1 });
      await pause(600);
      const opened = await evaluate(
        cdp,
        () => document.querySelector(".sfx-drawer:not([hidden])")?.dataset.panel ?? null,
      );
      clicked += 1;
      if (opened !== card.card)
        issues.push(
          `clique real no meio do cartao ${area}/${card.card} nao abriu o painel (abriu: ${opened ?? "nada"})`,
        );
    }
  }
  await evaluate(cdp, () => {
    document.querySelector(".sfx-drawer:not([hidden]) .sfx-drawer__close")?.click();
    return true;
  });
  return { issues, summary: { clicked, skipped } };
}

/** Abre a area pelo trilho e devolve o centro visual de cada cartao. */
async function browserStorefrontAreaCards(area) {
  const pause = (milliseconds) =>
    new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
  const waitFor = async (probe, timeoutMs = 5_000) => {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      const value = probe();
      if (value) return value;
      await pause(50);
    }
    return null;
  };
  const shown = (element) =>
    element instanceof HTMLElement &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden" &&
    !element.closest("[hidden], [inert]");
  document.querySelector(".sfx-drawer:not([hidden]) .sfx-drawer__close")?.click();
  await waitFor(() => !document.querySelector(".sfx-drawer:not([hidden])"));
  const nav = document.querySelector(`.sfx-nav .sfx-navi.sfx-tone--${area}`);
  if (!shown(nav)) return { ok: false, reason: "a area nao esta no trilho" };
  nav.click();
  const ready = await waitFor(() => [...document.querySelectorAll("[data-card]")].find(shown));
  if (!ready) return { ok: false, reason: "o quadro nao mostrou cartoes" };
  await pause(300);
  const cards = [];
  for (const element of document.querySelectorAll("[data-card]")) {
    if (!shown(element)) continue;
    const box = (element.querySelector(".sfx-card__vis") ?? element).getBoundingClientRect();
    const x = Math.round(box.left + box.width / 2);
    const y = Math.round(box.top + box.height / 2);
    const hit = document.elementFromPoint(x, y);
    const control = hit?.closest(
      "button, a[href], input, select, textarea, label, summary, [role=switch], [role=radio], [role=slider]",
    );
    cards.push({
      card: element.dataset.card,
      x,
      y,
      control: Boolean(control && !control.matches(".sfx-card__open")),
    });
  }
  return { ok: true, cards };
}

/*
 * AVISO DO PAINEL EM NO MAXIMO DUAS LINHAS (R4, 03/10/2026) — a conta.
 *
 * A regra do dono ("mensagem com no maximo 2 linhas, botao sem aperto") e
 * medida na loja pelo `messageLinesProbe` do portao da loja. A aba onde ele
 * configura a loja falava com ele em notas de tres e quatro linhas no
 * celular. Aqui a MESMA conta: aviso e alerta, estado, nota, erro de campo, a
 * frase "No celular" e a pergunta de confirmacao; so a mensagem mais externa
 * conta, e o texto dos controles de dentro (o "Tentar de novo" do erro, o
 * "Ver cupons" do alerta) fica fora — botao e medido pelas regras de alvo.
 * Caixas de linha do texto (Range.getClientRects agrupado por linha), nunca
 * altura dividida por entrelinha. Roda dentro da pagina: `helpers` traz o
 * `shown`, o `visuallyHidden` e o `label` de quem chama.
 */
function adminMessageLinesProbe(root, { shown, visuallyHidden, label }) {
  const MESSAGE = [
    "[role=alert]",
    "[role=status]",
    ".sfx-note",
    ".sfx-field__error",
    ".sfk-f__err",
    ".sfk-err",
    ".sfx-lines",
    ".sfx-confirm__question",
  ].join(",");
  const CONTROL =
    "button, a[href], [role=button], [role=link], [role=tab], [role=switch], [role=radio], input, select, textarea, summary, label";
  const candidates = [...root.querySelectorAll(MESSAGE)].filter(
    (element) =>
      shown(element) &&
      !visuallyHidden(element) &&
      element.textContent.trim().length > 0,
  );
  const outermost = candidates.filter(
    (element) =>
      !candidates.some((other) => other !== element && other.contains(element)),
  );
  const overflow = [];
  let measured = 0;
  for (const element of outermost) {
    const boxes = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent.trim()) continue;
      const parent = node.parentElement;
      if (!parent || visuallyHidden(parent)) continue;
      const control = parent.closest(CONTROL);
      if (control && control !== element && element.contains(control)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects())
        if (box.width >= 1 && box.height >= 1)
          boxes.push({ top: box.top, bottom: box.bottom });
    }
    if (!boxes.length) continue;
    boxes.sort((a, b) => a.top + a.bottom - (b.top + b.bottom));
    const lines = [];
    for (const box of boxes) {
      const center = (box.top + box.bottom) / 2;
      const line = lines.find(
        (candidate) => center > candidate.top && center < candidate.bottom,
      );
      if (line) {
        line.top = Math.min(line.top, box.top);
        line.bottom = Math.max(line.bottom, box.bottom);
      } else lines.push({ ...box });
    }
    measured += 1;
    if (lines.length > 2)
      overflow.push(
        `aviso em ${lines.length} linhas a ${innerWidth} px (no maximo 2): ${label(element)}`,
      );
  }
  return { measured, overflow };
}

/*
 * A VARREDURA DOS AVISOS NO CELULAR (R4). Os estados acima visitam vinte e
 * poucos lugares da aba; a regra das duas linhas vale para TODOS. No celular
 * de 390 px, a varredura abre cada area pelo Inicio, mede as notas da propria
 * area e depois abre cada painel dela (na aba que ele abre), medindo so os
 * avisos — as outras regras da bancada continuam valendo nos estados acima.
 */
async function browserStorefrontMessageSweep(messageLinesProbe, openState) {
  const pause = (milliseconds) =>
    new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
  const waitFor = async (probe, timeoutMs = 5_000) => {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      const value = probe();
      if (value) return value;
      await pause(50);
    }
    return null;
  };
  const shell = () => document.querySelector(".sfx-shell");
  const outsideMeasure = (element) =>
    Boolean(element.closest("[hidden], [inert], .sfx-preview"));
  const shown = (element) => {
    if (!(element instanceof Element) || outsideMeasure(element)) return false;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none";
  };
  const visuallyHidden = (element) => {
    for (let node = element; node && node !== shell(); node = node.parentElement) {
      if (node.classList.contains("sr-only")) return true;
      if (getComputedStyle(node).clipPath === "inset(50%)") return true;
    }
    return false;
  };
  const label = (element) =>
    String(
      element.getAttribute("aria-label") ||
        element.textContent ||
        element.className ||
        element.tagName,
    )
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 48);
  const issues = [];
  const seen = new Set();
  let measured = 0;
  let panels = 0;
  // A varredura comeca do Inicio: o ultimo estado pode ter deixado um painel aberto.
  const start = await openState({ variant: "ready", name: "varredura", action: "home" });
  if (!start.ok) return { issues: [`varredura: ${start.reason}`], summary: {} };
  const areas = [...document.querySelectorAll(".sfx-mtile[data-area]")].map(
    (tile) => tile.dataset.area,
  );
  if (!areas.length)
    return { issues: ["o Inicio do celular nao mostrou as areas"], summary: {} };
  const record = (where, probe) => {
    measured += probe.measured;
    for (const item of probe.overflow) {
      const key = `${where}|${item}`;
      if (seen.has(key)) continue;
      seen.add(key);
      issues.push(`${where}: ${item}`);
    }
  };
  for (const area of areas) {
    const home = await openState({ variant: "ready", name: "varredura", action: "home" });
    if (!home.ok) {
      issues.push(`varredura: ${home.reason}`);
      continue;
    }
    document.querySelector(`.sfx-mtile[data-area="${area}"]`)?.click();
    const cards = await waitFor(() => {
      const found = [...document.querySelectorAll(".sfx-mcard[data-panel]")].filter(shown);
      return found.length ? found : null;
    });
    if (!cards) {
      issues.push(`varredura: a area ${area} nao mostrou os cartoes`);
      continue;
    }
    await pause(250);
    record(`area ${area}`, messageLinesProbe(shell(), { shown, visuallyHidden, label }));
    for (const panel of cards.map((card) => card.dataset.panel)) {
      const opened = await openState({ variant: "ready", name: "varredura", action: "panel", area, panel });
      if (!opened.ok) {
        issues.push(`varredura ${area}/${panel}: ${opened.reason}`);
        continue;
      }
      panels += 1;
      record(`${area}/${panel}`, messageLinesProbe(shell(), { shown, visuallyHidden, label }));
    }
  }
  return {
    issues,
    summary: { areas: areas.length, panels, messages: measured, overflow: seen.size },
  };
}

/** Devolve aos campos o valor que `remember` guardou, sem foco (nao grava). */
function browserStorefrontRestore(selectors) {
  for (const selector of selectors) {
    for (const field of document.querySelectorAll(selector)) {
      if (field.dataset.qualityOriginal === undefined) continue;
      const prototype =
        field instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(
        field,
        field.dataset.qualityOriginal,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
      delete field.dataset.qualityOriginal;
    }
  }
  return true;
}

async function evaluateStorefrontBench(cdp, options) {
  const response = await cdp.send("Runtime.evaluate", {
    expression: `(${browserStorefrontBench.toString()})(${createBrowserColorTools.toString()}, ${adminMessageLinesProbe.toString()}, ${JSON.stringify(options)})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `BROWSER_EVALUATION_FAILED: ${response.exceptionDetails.text ?? "unknown"}`,
    );
  }
  return response.result.value;
}

/**
 * Um estado da aba, pelo caminho que a pessoa faz: Inicio pelo trilho (ou o
 * "voltar" do celular), area -> cartao -> aba, ou o indice. Antes de cada
 * estado a passada fecha o que estiver aberto, como quem volta ao quadro.
 */
async function browserStorefrontStep(state) {
  const pause = (milliseconds) =>
    new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
  const waitFor = async (probe, timeoutMs = 5_000) => {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      const value = probe();
      if (value) return value;
      await pause(50);
    }
    return null;
  };
  const shown = (element) =>
    element instanceof HTMLElement &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden" &&
    !element.closest("[hidden], [inert]");
  const mobile = innerWidth < 768;
  const openDrawer = () => document.querySelector(".sfx-drawer:not([hidden])");
  // Os passos depois de chegar ao estado (`then`). Num painel o escopo e a
  // gaveta aberta; no Inicio, a aba inteira (a faixa do Aviso do dia, R4).
  const runSteps = async (scopeOf) => {
    for (const step of state.then ?? []) {
      const scope = scopeOf();
      if (!scope) return { ok: false, reason: "a gaveta fechou no meio dos passos" };
      if (step.tab) {
        const tab = document.getElementById(`sfx-tab-${state.panel}-${step.tab}`);
        if (!shown(tab))
          return { ok: false, reason: `a aba ${step.tab} nao apareceu` };
        tab.click();
        if (!(await waitFor(() => openDrawer()?.dataset.tab === step.tab)))
          return { ok: false, reason: `a aba ${step.tab} nao ficou selecionada` };
      } else if (step.wait) {
        if (!(await waitFor(() => [...scope.querySelectorAll(step.wait)].find(shown))))
          return { ok: false, reason: `${step.wait} nao apareceu` };
      } else if (step.type) {
        const field = [...scope.querySelectorAll(step.type)].find(shown);
        if (!field) return { ok: false, reason: `o campo ${step.type} nao existe` };
        // `focus: false` (R4, linha "No celular"): digita sem mexer no foco. Sem
        // foco nao ha blur, e sem blur o campo simples da aba nao grava — a
        // passada so le. `remember` guarda o valor de antes para o `restore`
        // do estado, que o devolve depois da medida.
        if (step.focus !== false) field.focus();
        if (step.remember) field.dataset.qualityOriginal = field.value;
        const prototype =
          field instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, step.value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      } else if (step.click) {
        const target = [...scope.querySelectorAll(step.click)].filter(shown)[step.index ?? 0];
        if (!target) return { ok: false, reason: `${step.click} nao existe` };
        target.click();
      }
      await pause(250);
    }
    return null;
  };

  if (openDrawer()) {
    document
      .querySelector(".sfx-drawer:not([hidden]) .sfx-drawer__close")
      ?.click();
    if (!(await waitFor(() => !openDrawer())))
      return { ok: false, reason: "a gaveta aberta nao fechou" };
  }
  if (document.querySelector(".sfx-index")) {
    document.querySelector(".sfx-index__close")?.click();
    await waitFor(() => !document.querySelector(".sfx-index"));
  }
  const previewSheet = () =>
    document.querySelector('.sfx-shell[data-preview-open="true"]');
  if (previewSheet()) {
    document.querySelector(".sfx-preview__close")?.click();
    if (!(await waitFor(() => !previewSheet())))
      return { ok: false, reason: "a folha da previa nao fechou" };
  }
  if (mobile) {
    const back = document.querySelector(".sfx-mahead button");
    if (shown(back)) {
      back.click();
      await waitFor(() => document.querySelector(".sfx-mhome"));
    }
  } else {
    const home = document.querySelector(".sfx-nav .sfx-navi.sfx-tone--inicio");
    if (home && !home.classList.contains("is-on")) {
      home.click();
      await waitFor(() => document.querySelector(".sfx-home, .sfx-journey"));
    }
  }

  if (state.action === "home") {
    const ready = await waitFor(() =>
      document.querySelector(
        mobile ? ".sfx-mhome" : ".sfx-home, .sfx-journey",
      ),
    );
    await pause(250);
    if (!ready) return { ok: false, reason: "o Inicio nao apareceu" };
    const failedHomeStep = await runSteps(() => document.querySelector(".sfx-shell"));
    if (failedHomeStep) return failedHomeStep;
    if (state.then?.length) await pause(350);
    return { ok: true };
  }

  if (state.action === "preview") {
    // No computador a previa ja e uma coluna; no tablet e no celular ela abre
    // em folha pelo botao "Ver como o cliente ve" (cabecalho da area no
    // tablet, rodape do Inicio no celular).
    const phoneOnScreen = () => {
      const phone = document.querySelector(".sfx-preview .sfs-phone");
      return phone && phone.getBoundingClientRect().width > 0 ? phone : null;
    };
    if (!phoneOnScreen()) {
      const opener = [
        ...document.querySelectorAll(
          ".sfx-ahead__preview, .sfx-mfoot .sfx-btn--primary",
        ),
      ].find(shown);
      if (!opener)
        return {
          ok: false,
          reason: "o botao Ver como o cliente ve nao esta visivel",
        };
      opener.click();
    }
    const phone = await waitFor(phoneOnScreen, 8_000);
    await pause(400);
    return phone
      ? { ok: true }
      : { ok: false, reason: "a previa nao mostrou o celular" };
  }

  if (state.action === "index") {
    const opener = [
      ...document.querySelectorAll('[data-sfx-action="index"]'),
    ].find(shown);
    if (!opener)
      return {
        ok: false,
        reason: "o botao Todas as configuracoes nao esta visivel",
      };
    opener.click();
    const item = await waitFor(() =>
      document.querySelector(".sfx-index .sfx-index__item"),
    );
    await pause(300);
    return item ? { ok: true } : { ok: false, reason: "o indice abriu vazio" };
  }

  if (state.area === "inicio") {
    const opener = [
      ...document.querySelectorAll(
        mobile ? ".sfx-mready" : ".sfx-tile--ready .sfx-tile__h .sfx-btn",
      ),
    ].find(shown);
    if (!opener)
      return { ok: false, reason: `o ${state.panel} nao abre pelo Inicio` };
    opener.click();
  } else if (mobile) {
    const tile = document.querySelector(`.sfx-mtile[data-area="${state.area}"]`);
    if (!shown(tile))
      return {
        ok: false,
        reason: `a area ${state.area} nao esta no Inicio do celular`,
      };
    tile.click();
    const card = await waitFor(() => {
      const candidate = document.querySelector(
        `.sfx-mcard[data-panel="${state.panel}"]`,
      );
      return shown(candidate) ? candidate : null;
    });
    if (!card)
      return {
        ok: false,
        reason: `o cartao ${state.panel} nao apareceu na area`,
      };
    card.click();
  } else {
    const area = document.querySelector(
      `.sfx-nav .sfx-navi.sfx-tone--${state.area}`,
    );
    if (!shown(area))
      return { ok: false, reason: `a area ${state.area} nao esta no trilho` };
    area.click();
    const card = await waitFor(() => {
      const candidate = document.querySelector(`[data-card="${state.panel}"]`);
      return shown(candidate) ? candidate : null;
    });
    if (!card)
      return {
        ok: false,
        reason: `o cartao ${state.panel} nao esta no quadro`,
      };
    (card.querySelector(".sfx-card__open") ?? card).click();
  }
  const drawer = await waitFor(() => {
    const open = openDrawer();
    return open?.dataset.panel === state.panel ? open : null;
  });
  if (!drawer)
    return { ok: false, reason: `o painel ${state.panel} nao abriu` };
  if (state.tab && drawer.dataset.tab !== state.tab) {
    const tab = document.getElementById(`sfx-tab-${state.panel}-${state.tab}`);
    if (!shown(tab))
      return {
        ok: false,
        reason: `a aba ${state.tab} do painel ${state.panel} nao existe`,
      };
    tab.click();
    if (!(await waitFor(() => openDrawer()?.dataset.tab === state.tab)))
      return {
        ok: false,
        reason: `a aba ${state.tab} nao ficou selecionada`,
      };
  }
  const failedStep = await runSteps(openDrawer);
  if (failedStep) return failedStep;
  await pause(350);
  return { ok: true };
}

/**
 * A BANCADA DO DESENHO, no app real (porta de tools/bench.mjs). Mede:
 * rolagem da pagina (vertical so e permitida abaixo de 700 px de altura;
 * horizontal nunca), transbordo do corpo do painel e do indice, caixa com
 * conteudo maior que ela, texto cortado, campo abaixo de 16 px, alvo abaixo
 * de 44 px, o botao flutuante da Sinapse fora da tela (desligado, decisao do
 * dono de 03/10/2026), o paginador da previa no eixo do celular (ate 2 px),
 * contraste dos selos (AA, 4,5:1 sobre o fundo real), ids repetidos e — de
 * 1280 px para cima — a previa visivel ao lado do painel aberto, sem se
 * cruzar com ele.
 *
 * Fica de fora o CELULAR DESENHADO da previa (.sfx-preview): ele e a loja em
 * escala, com as regras da loja, e nao um controle do painel.
 */
async function browserStorefrontBench(colorToolsFactory, messageLinesProbe, options) {
  await document.fonts?.ready;
  await new Promise((resolvePromise) =>
    requestAnimationFrame(() => requestAnimationFrame(resolvePromise)),
  );
  const convertedColors = new Map();
  let colorContext;
  const { parseColor, composite } = colorToolsFactory((value) => {
    if (convertedColors.has(value)) return convertedColors.get(value);
    if (!CSS.supports("color", value)) return null;
    if (!colorContext) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      colorContext = canvas.getContext("2d", { willReadFrequently: true });
    }
    if (!colorContext) return null;
    colorContext.clearRect(0, 0, 1, 1);
    colorContext.fillStyle = value;
    colorContext.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = colorContext.getImageData(0, 0, 1, 1)
      .data;
    const color = { red, green, blue, alpha: alpha / 255 };
    convertedColors.set(value, color);
    return color;
  });
  const issues = [];
  const shell = document.querySelector(".sfx-shell");
  if (!shell) return { issues: ["a aba nao esta na tela"], summary: {} };
  const outsideMeasure = (element) =>
    Boolean(element.closest("[hidden], [inert], .sfx-preview"));
  const shown = (element) => {
    if (!(element instanceof Element) || outsideMeasure(element)) return false;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none";
  };
  // Texto escondido de proposito (so para leitor de tela) nao e corte.
  const visuallyHidden = (element) => {
    for (let node = element; node && node !== shell; node = node.parentElement) {
      if (node.classList.contains("sr-only")) return true;
      if (getComputedStyle(node).clipPath === "inset(50%)") return true;
    }
    return false;
  };
  const label = (element) =>
    String(
      element.getAttribute("aria-label") ||
        element.textContent ||
        element.className ||
        element.tagName,
    )
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 48);

  const page = document.scrollingElement ?? document.documentElement;
  const horizontal = page.scrollWidth - innerWidth;
  const vertical = page.scrollHeight - innerHeight;
  if (horizontal > 1) issues.push(`rolagem horizontal de ${horizontal}px`);
  if (vertical > 1 && !options.allowPageScroll)
    issues.push(`a pagina rola ${vertical}px (o desenho nao rola)`);

  for (const selector of [
    ".sfx-drawer:not([hidden]) .sfx-drawer__body",
    ".sfx-index__main",
  ]) {
    const element = document.querySelector(selector);
    if (!element) continue;
    const overflow = element.scrollHeight - element.clientHeight;
    if (overflow > 1) issues.push(`${selector} transborda ${overflow}px`);
  }

  const boxes = [
    ".sfx-card",
    ".sfx-tile",
    ".sfx-hero",
    ".sfx-strip",
    ".sfx-jhero",
    ".sfx-jrow",
    ".sfx-mtile",
    ".sfx-mcard",
    ".sfx-mrow",
    ".sfx-li",
    ".sfx-index__item",
  ].join(",");
  const clipped = [];
  for (const element of shell.querySelectorAll(boxes)) {
    if (!shown(element)) continue;
    const down = element.scrollHeight - element.clientHeight;
    const across = element.scrollWidth - element.clientWidth;
    if (down > 2 || across > 2)
      clipped.push(
        `caixa ${label(element).slice(0, 30)} (+${Math.max(down, across)}px)`,
      );
  }
  for (const element of shell.querySelectorAll("*")) {
    if (element.children.length || !element.textContent.trim()) continue;
    if (!shown(element) || visuallyHidden(element)) continue;
    const style = getComputedStyle(element);
    const cuts =
      style.overflow === "hidden" ||
      style.overflowX === "hidden" ||
      style.overflowY === "hidden" ||
      style.textOverflow === "ellipsis";
    if (!cuts) continue;
    if (
      element.scrollWidth > element.clientWidth + 1 ||
      element.scrollHeight > element.clientHeight + 2
    )
      clipped.push(`texto cortado: ${label(element)}`);
  }
  issues.push(...clipped.slice(0, 8));

  const smallFields = [];
  for (const element of shell.querySelectorAll(
    "input:not([type=range]):not([type=color]):not([type=radio]):not([type=checkbox]), textarea, select",
  )) {
    if (!shown(element)) continue;
    const size = Number.parseFloat(getComputedStyle(element).fontSize);
    if (size < 16) smallFields.push(`campo com ${size}px: ${label(element)}`);
  }
  issues.push(...smallFields.slice(0, 6));

  /*
   * O BOTAO FLUTUANTE DA SINAPSE ESTA DESLIGADO (decisao do dono, 03/10/2026:
   * "vai ficar em outro lugar"). Ate entao esta bancada reprovava controle no
   * canto de 96 px dele, e a aba inteira recuava para esse canto — inclusive o
   * paginador da previa, que saia do eixo do celular. Agora a regra e a
   * inversa: o botao nao aparece, e o paginador fica centrado sob o celular.
   */
  const fab = document.querySelector(".sinapse-fab");
  const launcherShown =
    fab instanceof HTMLElement &&
    fab.getClientRects().length > 0 &&
    getComputedStyle(fab).display !== "none";
  if (launcherShown)
    issues.push(
      "o botao flutuante da Sinapse voltou ao painel (desligado por decisao do dono, 03/10/2026)",
    );
  // A previa fica fora de `shown` (o celular desenhado nao e controle do
  // painel); aqui so importa se ela esta desenhada na tela.
  const drawn = (element) =>
    element instanceof Element &&
    !element.closest("[hidden], [inert]") &&
    element.getClientRects().length > 0 &&
    element.getBoundingClientRect().width > 0;
  const middle = (element) => {
    const rect = element.getBoundingClientRect();
    return rect.left + rect.width / 2;
  };
  const phone = document.querySelector(".sfx-preview .sfs-phone");
  const pager = document.querySelector(".sfx-preview .sfx-pvnav");
  const pagerLabel = pager?.querySelector(".sfx-pvnav__scr");
  let pagerOffset = null;
  if (drawn(phone) && drawn(pager) && drawn(pagerLabel)) {
    const axis = middle(phone);
    pagerOffset =
      Math.round(
        Math.max(
          Math.abs(middle(pager) - axis),
          Math.abs(middle(pagerLabel) - axis),
        ) * 10,
      ) / 10;
    if (pagerOffset > 2)
      issues.push(
        `o paginador da previa esta ${pagerOffset}px fora do eixo do celular`,
      );
  } else if (options.requirePager) {
    issues.push("a previa nao mostrou o celular com o paginador embaixo");
  }

  /*
   * AVISO DO PAINEL EM NO MAXIMO DUAS LINHAS A 390 PX (R4, 03/10/2026).
   *
   * A regra do dono ("mensagem com no maximo 2 linhas, botao sem aperto") e
   * medida na loja pelo `messageLinesProbe` do portao da loja. A aba onde ele
   * configura a loja falava com ele em notas de cinco linhas no celular. Aqui
   * a MESMA conta: aviso e alerta, estado, nota, erro de campo, a linha "No
   * celular" e a pergunta de confirmacao; so a mensagem mais externa conta, e
   * o texto dos controles de dentro (o "Tentar de novo" do erro) fica fora —
   * botao e medido pelas regras de alvo. Caixas de linha do texto
   * (Range.getClientRects agrupado por linha), nunca altura dividida por
   * entrelinha.
   */
  const messageOverflow = [];
  let messagesMeasured = 0;
  if (options.messageLines) {
    const probe = messageLinesProbe(shell, { shown, visuallyHidden, label });
    messagesMeasured = probe.measured;
    messageOverflow.push(...probe.overflow);
    issues.push(...messageOverflow.slice(0, 12));
  }

  /*
   * A LINHA "NO CELULAR" DIZ O QUE A LOJA MEDE (R4, E12). O numero de cada
   * estado veio da loja de verdade (`apps/web/scripts/measure-storefront-
   * phone-lines.mjs`): a aba tem de mostrar exatamente ele, e o aviso (cor e
   * texto de "encurte") so quando passa de duas.
   */
  const phoneLines = [];
  for (const expected of options.phone ?? []) {
    const line = [
      ...shell.querySelectorAll(`[data-phone-surface="${expected.surface}"]`),
    ].find(shown);
    if (!line) {
      issues.push(`a linha No celular de ${expected.surface} nao apareceu`);
      continue;
    }
    const lines = Number(line.dataset.phoneLines);
    phoneLines.push(`${expected.surface}:${lines}`);
    if (lines !== expected.lines)
      issues.push(
        `a linha No celular de ${expected.surface} diz ${lines} linha(s); a loja quebra em ${expected.lines}`,
      );
    if (line.classList.contains("is-over") !== expected.lines > 2)
      issues.push(
        `a linha No celular de ${expected.surface} ${expected.lines > 2 ? "nao avisa" : "avisa"} com ${expected.lines} linha(s)`,
      );
  }

  /*
   * NENHUMA LINHA DE AGENDAMENTO OU SMS (R3, D-R3-1 e D-R3-2; conferido na
   * R4). A loja nao agenda nem entra por SMS; a aba nao pode voltar a mostrar
   * o campo de um nem do outro. O cartao "Pedidos agendados: indisponivel"
   * continua, de proposito: e ele que diz ao dono onde ficaram os antigos.
   */
  const retired = [
    ...shell.querySelectorAll(
      '[data-field^="schedule"], [data-field="publicScheduleEnabled"], [data-field="otpHourlyCap"], [data-panel="sms"], [data-card="sms"]',
    ),
  ].filter(shown);
  for (const element of retired.slice(0, 4))
    issues.push(`linha de agendamento ou SMS de volta na aba: ${label(element)}`);
  const smsText = [...shell.querySelectorAll("*")].filter(
    (element) =>
      !element.children.length &&
      /\bSMS\b/.test(element.textContent) &&
      shown(element),
  );
  for (const element of smsText.slice(0, 4))
    issues.push(`a aba voltou a falar de SMS: ${label(element)}`);

  const smallTargets = [];
  for (const element of shell.querySelectorAll(
    "button, a[href], input, select, textarea, summary, [role=tab], [role=switch], [role=radio]",
  )) {
    if (element.matches(".sfx-card__open")) continue;
    // O interruptor do design system e o rotulo inteiro; o input e invisivel.
    const target = element.matches("input[role=switch], input[type=checkbox]")
      ? element.closest("label.ds-toggle")
      : element;
    if (!target || !shown(target)) continue;
    const rect = target.getBoundingClientRect();
    if (rect.width < 43.5 || rect.height < 43.5)
      smallTargets.push(
        `${label(element)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
      );
  }
  for (const item of smallTargets.slice(0, 6))
    issues.push(`alvo abaixo de 44px: ${item}`);

  const luminance = (color) =>
    ["red", "green", "blue"]
      .map((key) => {
        const value = color[key] / 255;
        return value <= 0.03928
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      })
      .reduce(
        (sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index],
        0,
      );
  const backgroundOf = (element) => {
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const color = parseColor(getComputedStyle(node).backgroundColor);
      if (color && color.alpha > 0) {
        layers.push(color);
        if (color.alpha >= 0.99) break;
      }
    }
    let result = parseColor(
      getComputedStyle(document.body).backgroundColor,
    ) ?? { red: 255, green: 255, blue: 255, alpha: 1 };
    for (const layer of layers.reverse()) result = composite(layer, result);
    return result;
  };
  const lowContrast = [];
  for (const element of shell.querySelectorAll(
    ".sfx-pill, .sfx-count, .sfx-paychip, .sfx-savesum, .sfx-st, .sfx-hero__status, .sfx-alert, .sfx-todo, .sfx-mpays, .sfx-jrow__time",
  )) {
    if (!shown(element)) continue;
    const foreground = parseColor(getComputedStyle(element).color);
    if (!foreground) continue;
    const background = backgroundOf(element);
    const text = composite(foreground, background);
    const a = luminance(text);
    const b = luminance(background);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 4.5)
      lowContrast.push(`${label(element)} ${ratio.toFixed(2)}:1`);
  }
  for (const item of lowContrast.slice(0, 6))
    issues.push(`contraste abaixo de 4,5:1: ${item}`);

  const ids = new Map();
  for (const element of shell.querySelectorAll("[id]"))
    ids.set(element.id, (ids.get(element.id) ?? 0) + 1);
  for (const [id, count] of ids)
    if (count > 1) issues.push(`id repetido: ${id} (${count}x)`);

  if (options.previewBesidePanel) {
    const drawer = document.querySelector(".sfx-drawer:not([hidden])");
    const preview = document.querySelector(".sfx-preview");
    if (drawer && preview) {
      const panelRect = drawer.getBoundingClientRect();
      const previewRect = preview.getBoundingClientRect();
      if (previewRect.width <= 300)
        issues.push(
          `a previa sumiu ao lado do painel (${Math.round(previewRect.width)}px)`,
        );
      else if (
        panelRect.right > previewRect.left + 1 &&
        panelRect.left < previewRect.right - 1
      )
        issues.push("o painel cobre a previa");
    }
  }

  return {
    issues,
    summary: {
      pageScroll: Math.max(0, vertical),
      clipped: clipped.length,
      smallFields: smallFields.length,
      smallTargets: smallTargets.length,
      sinapseLauncher: launcherShown ? 1 : 0,
      pagerOffset,
      messages: messagesMeasured,
      messageOverflow: messageOverflow.length,
      phoneLines,
      retiredRows: retired.length + smsText.length,
      lowContrast: lowContrast.length,
    },
  };
}

async function auditPage({
  browserHttpUrl,
  path,
  readySelector,
  minimumInteractiveControls = 1,
  viewport,
  visualArtifactsDirectory,
}) {
  const target = await requestJson(
    `${browserHttpUrl}/json/new?${encodeURIComponent("about:blank")}`,
    { method: "PUT" },
  );
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);

  try {
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Performance.enable"),
      cdp.send("Network.enable"),
    ]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    // Every route gets a cold network budget. Reusing one browser profile is
    // useful for speed, but HTTP cache reuse would under-report later routes.
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    // Host isolation: Kaspersky can rewrite even a loopback HTTP response and
    // prepend its synchronous `gc.kis.v2.scr.kaspersky-labs.com/main.js`
    // before our document CSP. On restricted runners that injected request
    // never completes, so the HTML parser stops before `<body>` and the app
    // emits zero requests. This is not a product dependency (the app CSP does
    // not allow it); blocking only the known host mutation keeps every app
    // asset/API request and every quality assertion intact. The menu browser
    // gate applies the same machine-isolation rule.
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
      mobile: Boolean(viewport.mobile),
      screenWidth: viewport.width,
      screenHeight: viewport.height,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: Boolean(viewport.mobile),
      maxTouchPoints: viewport.mobile ? 5 : 1,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        globalThis.__restaurantQuality = { cls: 0, lcp: 0, runtimeErrors: [], canvasAlerts: [] };
        // SAUDE DE TELA DESENHADA EM CANVAS.
        //
        // Uma rota de canvas nao adoece no DOM: ela adoece no console. O salao
        // 3D entrou em producao redesenhando o mapa de sombra de 2048x2048 a
        // cada quadro, e este portao passou verde — o unico sintoma era um
        // console.warn do three, e aqui so se ouvia o que era LANÇADO.
        //
        // Nao e uma regra de "console limpo": ruido de terceiro nao reprova
        // ninguem. E uma lista curta de frases que significam trabalho perdido
        // por quadro, e cada nova entrada precisa dessa justificativa.
        const canvasAlertPatterns = [
          { id: "shadow-map-loop", test: /PCFSoftShadowMap has been deprecated/i },
          { id: "webgl-context-lost", test: /context lost|context was lost/i },
          { id: "shader-error", test: /WebGLProgram: Shader Error/i },
        ];
        for (const level of ["warn", "error"]) {
          const original = console[level].bind(console);
          console[level] = (...args) => {
            try {
              const text = args.map((value) => String(value)).join(" ");
              const match = canvasAlertPatterns.find((pattern) => pattern.test.test(text));
              if (match) {
                globalThis.__restaurantQuality.canvasAlerts.push({
                  id: match.id, level, message: text.slice(0, 300),
                });
              }
            } catch { /* Um argumento sem String() nao pode derrubar a pagina. */ }
            original(...args);
          };
        }
        const recordLayoutShift = (${createLayoutShiftRecorder.toString()})(globalThis.__restaurantQuality);
        const qualityNow = Date.parse("2026-07-14T12:00:00.000Z");
        const NativeDate = Date;
        class QualityDate extends NativeDate {
          constructor(...args) {
            super(...(args.length === 0 ? [qualityNow] : args));
          }
          static now() { return qualityNow; }
        }
        Object.setPrototypeOf(QualityDate, NativeDate);
        globalThis.Date = QualityDate;
        const recordRuntimeError = (kind, value) => {
          const message = value instanceof Error
            ? (value.stack || value.message)
            : typeof value === "string"
              ? value
              : (() => {
                  try { return JSON.stringify(value); } catch { return String(value); }
                })();
          globalThis.__restaurantQuality.runtimeErrors.push({ kind, message: String(message).slice(0, 1000) });
        };
        globalThis.addEventListener("error", (event) => {
          recordRuntimeError("error", event.error || event.message);
        });
        globalThis.addEventListener("unhandledrejection", (event) => {
          recordRuntimeError("unhandledrejection", event.reason);
        });
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              recordLayoutShift(entry);
            }
          }).observe({ type: "layout-shift", buffered: true });
        } catch {}
        try {
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            const last = entries[entries.length - 1];
            if (last) globalThis.__restaurantQuality.lcp = last.startTime;
          }).observe({ type: "largest-contentful-paint", buffered: true });
        } catch {}
      `,
    });
    // Determinismo: o default do app é "system", e o headless herda o tema do
    // SO da máquina. O gate SEMPRE pina o tema auditado via localStorage.
    //
    // A segunda chave desliga o transporte de tempo real. `fetch` é dublado por
    // inteiro aqui embaixo, mas o WebSocket não é — e sem servidor de realtime o
    // socket.io reconecta a cada 300ms para sempre (que é o comportamento certo
    // para um tablet que perde wifi). Cada tentativa muda o estado da conexão, e
    // cada mudança mexe no rótulo, na largura do selo e na contagem dos chips:
    // duas rodadas idênticas devolviam listas de falhas DIFERENTES. Ver
    // apps/web/src/realtime/quality-audit-mode.ts.
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `try {
        localStorage.setItem("ros-theme", ${JSON.stringify(requestedTheme)});
        sessionStorage.setItem("ros-quality-audit", "realtime-off");
      } catch {}`,
    });
    if (path === "/login") {
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: loginQualityFixtureScript(),
      });
    } else {
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: authenticatedQualityFixtureScript(),
      });
    }
    // Cada caso comeca sem memorias de casos anteriores (por exemplo, os
    // produtos recentes do garcom). Limpar uma unica vez preserva a memoria
    // exercitada pelas interacoes e renavegacoes DENTRO deste mesmo caso.
    await cdp.send("Storage.clearDataForOrigin", {
      origin: new URL(previewUrl).origin,
      storageTypes: "local_storage",
    });
    await cdp.send("Page.navigate", { url: `${previewUrl}${path}` });
    await waitForDocument(cdp, 12_000);
    // UM SELETOR PODRE NAO PODE APAGAR A MATRIZ INTEIRA.
    //
    // `waitForSelector` lanca no estouro e este bloco so tinha `finally`. Logo,
    // a PRIMEIRA rota cujo seletor de prontidao ficasse obsoleto matava a run e
    // as ~25 rotas seguintes deixavam de ser auditadas — sem ninguem saber, e
    // pior: com o gate reprovando por uma unica linha estatica em vez de por um
    // defeito de renderizacao. Ja aconteceu TRES vezes
    // (`.production-page-stack .production-board`, `.alr-page`, `.menu-center`),
    // e no ultimo caso virou bloqueio de DEPLOY, porque o Railway so publica com
    // check suite verde.
    //
    // Daqui em diante o estouro e falha DESTA rota. As outras continuam sendo
    // provadas e o relatorio mostra o que segue coberto. So o timeout de
    // seletor e capturado; qualquer outro erro continua subindo.
    try {
      await waitForSelector(
        cdp,
        readySelector,
        12_000,
        minimumInteractiveControls,
      );
      await evaluate(cdp, installDeterministicVisualMode);
      if (path === "/app/delivery") await waitForDeliveryMapReady(cdp);
      await waitForStableStructure(cdp);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.startsWith("WEB_READY_SELECTOR_TIMEOUT")) throw error;
      return {
        path,
        readySelector,
        viewport: viewport.name,
        finalUrl: `${previewUrl}${path}`,
        performance: null,
        visual: null,
        interaction: { pathname: path, checks: [], failures: [] },
        failures: [message],
      };
    }
    const accessibility = await evaluate(cdp, browserAccessibilityAudit);
    const kdsTabIdentity = await evaluate(cdp, browserKdsTabIdentityAudit);
    accessibility.failures.push(...kdsTabIdentity.failures);
    const menuTabIdentity = await evaluateWithArgument(cdp, browserMenuTabIdentityAudit, path);
    accessibility.failures.push(...menuTabIdentity.failures);
    const structure = await evaluateWithArgument(
      cdp,
      browserVisualStructureAudit,
      readySelector,
    );
    const screenshotResponse = await captureScreenshotWithDeadline(
      cdp,
      { format: "png", fromSurface: true, captureBeyondViewport: false },
      `${viewport.name}:${path}`,
    );
    const screenshot = Buffer.from(screenshotResponse.data ?? "", "base64");
    const screenshotName = `${viewport.name}-${routeArtifactName(path)}.png`;
    await writeFile(join(visualArtifactsDirectory, screenshotName), screenshot);
    const screenshotSha256 = sha256(screenshot);
    const structuralSha256 = sha256(Buffer.from(JSON.stringify(structure)));
    const visual = {
      screenshotBytes: screenshot.byteLength,
      screenshotSha256,
      structuralSha256,
      structure,
    };
    const focus = await auditKeyboardFocus(cdp);
    const performance = await evaluate(cdp, browserPerformanceAudit);
    const intermediateVisualFailures = [];
    if (
      updateVisualBaseline &&
      path === "/app/tables" &&
      ["desktop", "short", "mobile"].includes(viewport.name)
    ) {
      visual.intermediateScreenshots = {};
      const freeTableState = await evaluateWithArgument(
        cdp,
        browserOpenIntermediateVisualState,
        path,
      );
      if (freeTableState.ready) {
        const freeTableScreenshotResponse = await captureScreenshotWithDeadline(
          cdp,
          { format: "png", fromSurface: true, captureBeyondViewport: false },
          `${viewport.name}:${path}:mesa-livre`,
        );
        const freeTableScreenshot = Buffer.from(
          freeTableScreenshotResponse.data ?? "",
          "base64",
        );
        const freeTableScreenshotName = `${viewport.name}-${routeArtifactName(path)}-free-modal.png`;
        await writeFile(
          join(visualArtifactsDirectory, freeTableScreenshotName),
          freeTableScreenshot,
        );
        const dismissal = await evaluateWithArgument(
          cdp,
          browserCloseIntermediateVisualState,
          { pathname: path, state: "free" },
        );
        visual.intermediateScreenshots.tableFree = {
          name: freeTableScreenshotName,
          bytes: freeTableScreenshot.byteLength,
          sha256: sha256(freeTableScreenshot),
          state: freeTableState,
          dismissal,
        };
        if (
          freeTableScreenshot.byteLength < 2_048 ||
          !isPng(freeTableScreenshot)
        ) {
          intermediateVisualFailures.push(
            `free table intermediate screenshot is invalid (${freeTableScreenshot.byteLength} bytes)`,
          );
        }
        if (!dismissal.closed || !dismissal.bodyUnlocked) {
          intermediateVisualFailures.push(
            "free table intermediate modal did not close and unlock the page before occupied-flow capture",
          );
        }
      } else {
        visual.intermediateScreenshots.tableFree = {
          name: null,
          bytes: 0,
          sha256: null,
          state: freeTableState,
          dismissal: null,
        };
        intermediateVisualFailures.push(
          `free table intermediate screenshot could not be prepared (${freeTableState.reason ?? "unknown"})`,
        );
      }

      const occupiedComandaState = await evaluateWithArgument(
        cdp,
        browserOpenOccupiedComandaVisualState,
        path,
      );
      if (occupiedComandaState.ready) {
        const occupiedComandaScreenshotResponse =
          await captureScreenshotWithDeadline(
            cdp,
            { format: "png", fromSurface: true, captureBeyondViewport: false },
            `${viewport.name}:${path}:mesa-em-atendimento`,
          );
        const occupiedComandaScreenshot = Buffer.from(
          occupiedComandaScreenshotResponse.data ?? "",
          "base64",
        );
        const occupiedComandaScreenshotName = `${viewport.name}-${routeArtifactName(path)}-occupied-comanda.png`;
        await writeFile(
          join(visualArtifactsDirectory, occupiedComandaScreenshotName),
          occupiedComandaScreenshot,
        );
        const dismissal = await evaluateWithArgument(
          cdp,
          browserCloseIntermediateVisualState,
          { pathname: path, state: "occupied-comanda" },
        );
        visual.intermediateScreenshots.tableOccupiedComanda = {
          name: occupiedComandaScreenshotName,
          bytes: occupiedComandaScreenshot.byteLength,
          sha256: sha256(occupiedComandaScreenshot),
          state: occupiedComandaState,
          dismissal,
        };
        if (
          occupiedComandaScreenshot.byteLength < 2_048 ||
          !isPng(occupiedComandaScreenshot)
        ) {
          intermediateVisualFailures.push(
            `occupied table Comanda intermediate screenshot is invalid (${occupiedComandaScreenshot.byteLength} bytes)`,
          );
        }
        if (!occupiedComandaState.modern) {
          intermediateVisualFailures.push(
            "occupied table Comanda intermediate modal still uses the legacy design",
          );
        }
        if (!occupiedComandaState.contained) {
          intermediateVisualFailures.push(
            "occupied table Comanda intermediate modal escapes the viewport",
          );
        }
        if (!occupiedComandaState.pageDoesNotScroll) {
          intermediateVisualFailures.push(
            "occupied table Comanda screen lets the page scroll behind it",
          );
        }
        if (occupiedComandaState.productCount < 4) {
          intermediateVisualFailures.push(
            `occupied table Comanda intermediate modal renders only ${occupiedComandaState.productCount} products`,
          );
        }
        if (
          !occupiedComandaState.comandaTabSelected ||
          !occupiedComandaState.comandaPanelVisible
        ) {
          intermediateVisualFailures.push(
            "occupied table intermediate capture is not on the visible Comanda tab",
          );
        }
        if (!dismissal.closed || !dismissal.bodyUnlocked) {
          intermediateVisualFailures.push(
            "occupied table Comanda intermediate modal did not close and unlock the page before the original audit",
          );
        }
      } else {
        const dismissal = occupiedComandaState.modalOpened
          ? await evaluateWithArgument(
              cdp,
              browserCloseIntermediateVisualState,
              { pathname: path, state: "occupied-comanda" },
            )
          : null;
        visual.intermediateScreenshots.tableOccupiedComanda = {
          name: null,
          bytes: 0,
          sha256: null,
          state: occupiedComandaState,
          dismissal,
        };
        intermediateVisualFailures.push(
          `occupied table Comanda intermediate screenshot could not be prepared (${occupiedComandaState.reason ?? "unknown"})`,
        );
      }
    }
    const interaction = await evaluateWithArgument(
      cdp,
      browserInteractionAudit,
      path,
    );
    if (interaction.checks.length > 0) {
      await evaluate(cdp, () => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      });
      const interactionScreenshotResponse = await captureScreenshotWithDeadline(
        cdp,
        { format: "png", fromSurface: true, captureBeyondViewport: false },
        `${viewport.name}:${path}:interacao`,
      );
      const interactionScreenshot = Buffer.from(
        interactionScreenshotResponse.data ?? "",
        "base64",
      );
      const interactionScreenshotName = `${viewport.name}-${routeArtifactName(path)}-interaction.png`;
      await writeFile(
        join(visualArtifactsDirectory, interactionScreenshotName),
        interactionScreenshot,
      );
      visual.interactionScreenshot = {
        name: interactionScreenshotName,
        bytes: interactionScreenshot.byteLength,
        sha256: sha256(interactionScreenshot),
      };
    }
    const failures = [
      ...accessibility.failures,
      ...intermediateVisualFailures,
      ...interaction.failures,
    ];

    // O CASO settings-storefront (SPEC §11): a aba Loja publica inteira,
    // medida DEPOIS de tudo o que depende da pagina de Configuracoes padrao
    // (estrutura, foco, desempenho, interacao). Ver `auditSettingsStorefront`.
    if (path === "/app/settings") {
      const storefront = await auditSettingsStorefront(cdp, viewport);
      interaction.checks.push(storefront.check);
      failures.push(...storefront.failures);
    }

    if (screenshot.byteLength < 2_048 || !isPng(screenshot)) {
      failures.push(
        `visual screenshot is invalid (${screenshot.byteLength} bytes)`,
      );
    }
    if (!structure.readyVisible) {
      failures.push(
        `ready selector is not visibly rendered (${readySelector})`,
      );
    }
    if (!structure.mainVisible) {
      failures.push("main landmark has no visible rendered area");
    }
    if (structure.visibleTextLength < 40) {
      failures.push(
        `rendered page has insufficient visible text (${structure.visibleTextLength} characters)`,
      );
    }
    if (structure.visibleInteractiveCount < minimumInteractiveControls) {
      failures.push(
        `rendered page has ${structure.visibleInteractiveCount} visible interactive controls; expected at least ${minimumInteractiveControls}`,
      );
    }
    for (const runtimeError of structure.runtimeErrors) {
      failures.push(`runtime ${runtimeError.kind}: ${runtimeError.message}`);
    }
    for (const alert of structure.canvasAlerts ?? []) {
      failures.push(
        `canvas ${alert.id} (console.${alert.level}): ${alert.message}`,
      );
    }
    if (structure.fatalErrorSurface) {
      failures.push(
        `fatal render surface detected (${structure.fatalErrorSurface})`,
      );
    }

    const finalPath = new URL(accessibility.finalUrl).pathname;
    if (finalPath !== path) {
      failures.push(`unexpected redirect to ${finalPath}`);
    }

    if (!focus.reachedInteractiveControl) {
      failures.push("keyboard Tab did not reach an interactive control");
    } else if (!focus.visibleIndicator) {
      failures.push(
        `keyboard focus has no visible indicator (${focus.selector ?? "unknown"})`,
      );
    }

    // Escalada de amostragem dos orcamentos de TEMPO (ver cabecalho do
    // arquivo): amostra unica so decide quando esta ABAIXO do teto. Acima, a
    // rota e renavegada mais duas vezes a frio e a mediana das tres decide —
    // contra o MESMO teto. Roda depois de toda auditoria que depende do estado
    // da pagina (interacao inclusive), porque renavegar destroi esse estado.
    if (
      performance.largestContentfulPaintMs > budget.largestContentfulPaintMs ||
      performance.loadMs > budget.loadMs
    ) {
      const timeSamples = {
        largestContentfulPaintMs: [performance.largestContentfulPaintMs],
        loadMs: [performance.loadMs],
      };
      try {
        for (let sample = 0; sample < 2; sample += 1) {
          await cdp.send("Page.navigate", { url: `${previewUrl}${path}` });
          await waitForDocument(cdp, 12_000);
          await waitForSelector(
            cdp,
            readySelector,
            12_000,
            minimumInteractiveControls,
          );
          if (path === "/app/delivery") await waitForDeliveryMapReady(cdp);
          await waitForSettledLcp(cdp);
          const resample = await evaluate(cdp, browserPerformanceAudit);
          timeSamples.largestContentfulPaintMs.push(
            resample.largestContentfulPaintMs,
          );
          timeSamples.loadMs.push(resample.loadMs);
        }
        performance.largestContentfulPaintMs = median(
          timeSamples.largestContentfulPaintMs,
        );
        performance.loadMs = median(timeSamples.loadMs);
        performance.timeSamples = timeSamples;
      } catch (error) {
        // Fail-closed: se a renavegacao nao prova nada (seletor podre, pagina
        // instavel), a amostra original — que estourou o teto — decide.
        performance.timeSamples = timeSamples;
        performance.timeSampleEscalationError =
          error instanceof Error ? error.message.slice(0, 500) : String(error);
      }
    }

    enforceBudget(
      failures,
      performance.cumulativeLayoutShift,
      budget.cumulativeLayoutShift,
      "CLS",
    );
    enforceBudget(
      failures,
      performance.largestContentfulPaintMs,
      budget.largestContentfulPaintMs,
      "LCP ms",
    );
    enforceBudget(failures, performance.loadMs, budget.loadMs, "load ms");
    enforceBudget(
      failures,
      performance.transferBytes,
      budget.transferBytes,
      "transfer bytes",
    );
    enforceBudget(
      failures,
      performance.scriptTransferBytes,
      budget.scriptTransferBytes,
      "script transfer bytes",
    );
    enforceBudget(
      failures,
      performance.stylesheetTransferBytes,
      budget.stylesheetTransferBytes,
      "stylesheet transfer bytes",
    );

    return {
      path,
      readySelector,
      viewport: viewport.name,
      finalUrl: accessibility.finalUrl,
      performance,
      visual,
      interaction,
      failures,
    };
  } finally {
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }
}

function loginQualityFixtureScript() {
  return `
    (() => {
      const nativeFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = (input, init = {}) => {
        const raw = typeof input === "string" ? input : input.url;
        const url = new URL(raw, globalThis.location.href);
        if (url.origin !== globalThis.location.origin || !url.pathname.startsWith("/api/")) {
          return nativeFetch(input, init);
        }
        const method = String(init.method || "GET").toUpperCase();
        if (method === "POST" && url.pathname === "/api/auth/login") {
          return Promise.resolve(new Response(JSON.stringify({
            mfaRequired: true,
            challengeToken: "quality-mfa-challenge",
            // Login V5 (7f3fc8c4) honra o prazo do desafio: "desafio vencido
            // retorna ao login" (docs/login-v5-implementation.md). Uma data
            // fixa no passado fazia a tela voltar as credenciais antes de o
            // gate medir o MFA; o prazo nasce cinco minutos no futuro.
            expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          }), {
            status: 200,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          }));
        }
        return Promise.resolve(new Response(JSON.stringify({
          code: "QUALITY_UNAUTHENTICATED",
          message: "Sessao ausente no fixture deterministico do login.",
        }), {
          status: 401,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        }));
      };
    })();
  `;
}

/*
 * AS TRES LOJAS DO CASO settings-storefront (SPEC §11).
 *
 * Base: a loja Design como a API publica e o painel leem (payload publico +
 * configuracao do contrato R1), com telefone, endereco, chaves e imagens
 * ficticios (`scripts/fixtures/storefront-design-quality.fixture.json`). As
 * variantes mudam so o que o estado exige:
 *  - `ready`: no ar, aberta, Exigir conta ligado, cupom de boas-vindas visivel;
 *  - `first`: sem endereco, fora do ar, sem logo e capa (a jornada);
 *  - `couponsoff`: a capacidade de cupom desligada na plataforma.
 */
const STOREFRONT_QUALITY_FIXTURE = JSON.parse(
  readFileSync(
    resolve(root, "scripts/fixtures/storefront-design-quality.fixture.json"),
    "utf8",
  ),
);

function storefrontQualityFixtureVariants() {
  const base = STOREFRONT_QUALITY_FIXTURE;
  const paths = ({ config, published, coupons }) => ({
    "/api/v1/storefront/config": config,
    "/api/v1/storefront/config/opening-hours": base.hours,
    "/api/v1/storefront/coupons": coupons,
    "/api/v1/storefront/loyalty": base.loyalty,
    "/api/v1/storefront/banners": base.banners,
    "/api/v1/storefront/stories": base.stories,
    "/api/v1/storefront/reviews/summary": base.reviewsSummary,
    "/api/v1/storefront/reviews": base.reviews,
    "/api/v1/storefront/tables/qr": base.tablesQr,
    "/api/v1/storefront/accounts": base.accounts ?? { accounts: [] },
    "/api/branches/current": base.branch,
    __published: published,
    __refusals: base.refusals,
  });
  return {
    ready: paths({
      config: base.config,
      published: base.published,
      coupons: base.coupons,
    }),
    first: paths({
      config: {
        ...base.config,
        enabled: false,
        slug: null,
        retiredSlugs: [],
        logoUrl: null,
        coverUrl: null,
        funnel: { windowHours: 24, visits: 0, orders: 0, conversionPercent: null },
      },
      published: null,
      coupons: base.coupons,
    }),
    couponsoff: paths({
      config: base.config,
      published: {
        ...base.published,
        capabilities: { ...base.published.capabilities, coupon: false },
        welcomeCoupon: null,
      },
      coupons: {
        ...base.coupons,
        capabilities: { coupon: false },
      },
    }),
  };
}

function authenticatedQualityFixtureScript() {
  const now = "2026-07-14T12:00:00.000Z";
  const periodStart = "2026-07-01T03:00:00.000Z";
  const periodEnd = "2026-08-01T03:00:00.000Z";
  const integrationOrdersFixture = Array.from({ length: 57 }, (_, index) => {
    const sequence = String(index + 1).padStart(3, "0");
    const createdAt = new Date(Date.parse(now) - index * 60_000).toISOString();
    return {
      id: `quality-integration-order-${sequence}`,
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: null,
      channel: "DELIVERY",
      origin: "IFOOD",
      originRef: `ifood-${sequence}`,
      code: `Q${sequence}`,
      customerName: `Cliente ${sequence}`,
      subtotalCents: 2_000 + index,
      totalCents: 2_000 + index,
      status: index % 3 === 0 ? "READY" : "IN_PREPARATION",
      sentAt: createdAt,
      createdAt,
      items: [],
      kitchenTickets: [],
    };
  });
  const integrationRunsFixture = Array.from({ length: 31 }, (_, index) => {
    const sequence = String(index + 1).padStart(3, "0");
    const createdAt = new Date(Date.parse(now) - index * 60_000).toISOString();
    return {
      id: `quality-run-${sequence}`,
      stream: "channel-orders",
      trigger: "schedule:channel-poll",
      adapterVersion: 1,
      executionRevision: 7,
      replayFromStart: false,
      pagesProcessed: 1,
      sourceExhausted: true,
      tombstoned: 0,
      discarded: 0,
      availableAt: createdAt,
      status: "SUCCEEDED",
      cursorBefore: null,
      cursorAfter: `quality-cursor-${sequence}`,
      watermarkAfter: createdAt,
      received: 50,
      persisted: 50,
      deduplicated: 0,
      rejected: 0,
      errorCode: null,
      errorMessage: null,
      startedAt: createdAt,
      finishedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
    };
  });
  const commercialSubscription = {
    subscription: {
      id: "quality-subscription",
      status: "ACTIVE",
      planCode: "FOUNDATION",
      periodStart,
      periodEnd,
      trialEndsAt: null,
      graceEndsAt: null,
    },
    entitlements: [
      {
        capability: "ai.recommendations.monthly",
        enabled: true,
        limit: 300,
        config: null,
        source: "PLAN",
        subscriptionId: "quality-subscription",
        planCode: "FOUNDATION",
        periodStart,
        periodEnd,
      },
      {
        capability: "integrations.connections.max",
        enabled: true,
        limit: 3,
        config: null,
        source: "PLAN",
        subscriptionId: "quality-subscription",
        planCode: "FOUNDATION",
        periodStart,
        periodEnd,
      },
      {
        capability: "impact.analytics",
        enabled: true,
        limit: null,
        config: null,
        source: "PLAN",
        subscriptionId: "quality-subscription",
        planCode: "FOUNDATION",
        periodStart,
        periodEnd,
      },
    ],
    overrides: [
      {
        id: "quality-override",
        capability: "ai.recommendations.monthly",
        enabled: null,
        limit: 450,
        config: null,
        reason: "Capacidade adicional para o piloto auditado",
        expiresAt: "2026-08-15T03:00:00.000Z",
        createdAt: now,
      },
    ],
  };
  const commercialUsage = {
    periodStart,
    periodEnd,
    metrics: [
      {
        metric: "ai.recommendations.monthly",
        consumed: 128,
        activeReserved: 7,
      },
      {
        metric: "integrations.connections.max",
        consumed: 1,
        activeReserved: 1,
      },
    ],
  };
  const onboardingRun = {
    id: "quality-onboarding",
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    status: "BLOCKED",
    ownerId: "quality-user",
    startedAt: "2026-07-08T12:00:00.000Z",
    targetAt: "2026-07-22T12:00:00.000Z",
    completedAt: null,
    createdAt: "2026-07-08T12:00:00.000Z",
    updatedAt: now,
    steps: [
      onboardingStep("business_profile", "Perfil do negócio", 1, "COMPLETED"),
      onboardingStep("branch_operations", "Operação da filial", 2, "COMPLETED"),
      onboardingStep("catalog", "Cardápio e estoque", 3, "IN_PROGRESS"),
      onboardingStep(
        "team_access",
        "Equipe e permissões",
        4,
        "BLOCKED",
        true,
        "Revisar o acesso do gerente antes do go-live.",
      ),
      onboardingStep(
        "pos_integration",
        "Integração PDV em modo sombra",
        5,
        "SKIPPED",
        false,
      ),
      onboardingStep("impact_baseline", "Baseline de impacto", 6, "PENDING"),
      onboardingStep("go_live_review", "Revisão de go-live", 7, "PENDING"),
    ],
  };
  const qualityTenant = {
    id: "quality-tenant",
    name: "Restaurante Qualidade",
    slug: "restaurante-qualidade",
    createdAt: "2026-06-01T12:00:00.000Z",
    _count: { users: 8, branches: 2 },
  };
  /*
   * A SESSAO ABERTA E RELATIVA AO RELOGIO DE VERDADE (17/09/2026).
   *
   * Ate aqui ela nascia com uma data CRAVADA (`2026-07-14T09:12Z`) enquanto o
   * aplicativo conta o tempo pelo relogio do navegador. No dia em que a data
   * foi escrita a diferenca era pequena; dois meses depois toda sessao do
   * fixture tinha 1.500 horas de aberta, e a fila do salao — que separa "mesa
   * em atendimento" de "sessao que ninguem fechou" em 12 h — classificava as
   * CINCO como esquecidas. A faixa "Em atendimento" ficou vazia, a sonda que
   * procurava um sujeito nela caiu no descarte por posicao e abriu a mesa
   * errada: tres assercoes de trabalho falharam a quase uma hora de execucao,
   * apontando para a tela em vez de para o fixture.
   *
   * Os deslocamentos sao fixos (34 a 89 min) para o texto renderizado ter
   * sempre dois digitos: o fixture continua deterministico no que o portao
   * mede, sem mentir sobre ha quanto tempo a sessao existe.
   */
  const sessionOpenedAt = (index) =>
    new Date(Date.now() - (23 + index * 11) * 60_000).toISOString();

  /*
   * A CONTA PRECISA DE CONTAS (17/09/2026).
   *
   * `/api/bills` devolvia `{ data: [], total: 0 }` e `/api/bills/outstanding`
   * nao tinha chave nenhuma — entao o portao gravava a tela de Conta VAZIA,
   * com o saldo ausente, e as 12 linhas de base (6 recortes x 2 temas) nao
   * provavam nada sobre a fila: nem faixa, nem motivo, nem tempo de espera,
   * nem contraste de linha atrasada. A tela podia quebrar inteira sem mover um
   * unico byte da assinatura.
   *
   * Os instantes sao RELATIVOS ao relogio de verdade, pela mesma razao que os
   * da sessao logo acima: uma data cravada envelhece e, aqui, envelhecer muda
   * a CLASSIFICACAO — toda conta viraria "esquecida" (corte de 12 h) e as
   * faixas "pagas" e "em consumo" ficariam vazias.
   *
   * Os deslocamentos sao fixos para o texto renderizado ser deterministico:
   * 31 min passa dos 25 e pinta atraso; 4.200 min viram "2 dias" e exercitam o
   * plural; os demais ficam com dois digitos.
   */
  const billCreatedAt = (minutes) =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  const billTable = (id, code) => ({
    id: `quality-table-${id}`,
    code,
    name: `Mesa ${code}`,
  });
  const qualityBills = [
    {
      id: "quality-bill-a1b2c3",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: "quality-bill-session-1",
      orderId: null,
      channel: "DINE_IN",
      status: "PARTIALLY_PAID",
      subtotalCents: 12_000,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 12_000,
      paidCents: 12_500,
      createdAt: billCreatedAt(95),
      updatedAt: billCreatedAt(18),
      payments: [
        {
          id: "quality-bill-payment-1",
          method: "CASH",
          amountCents: 12_500,
          note: null,
          createdBy: "quality-user",
          createdAt: billCreatedAt(18),
        },
      ],
      session: {
        id: "quality-bill-session-1",
        status: "OPEN",
        table: billTable("b1", "04"),
        events: [],
      },
    },
    {
      id: "quality-bill-d4e5f6",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: "quality-bill-session-2",
      orderId: null,
      channel: "DINE_IN",
      status: "PAYMENT_REQUESTED",
      subtotalCents: 18_400,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 18_400,
      paidCents: 0,
      createdAt: billCreatedAt(142),
      updatedAt: billCreatedAt(31),
      payments: [],
      session: {
        id: "quality-bill-session-2",
        status: "OPEN",
        table: billTable("b2", "07"),
        events: [
          {
            id: "quality-bill-event-1",
            type: "bill.payment_requested",
            createdAt: billCreatedAt(31),
          },
        ],
      },
    },
    {
      id: "quality-bill-g7h8i9",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: "quality-bill-session-3",
      orderId: null,
      channel: "DINE_IN",
      status: "PARTIALLY_PAID",
      subtotalCents: 9_600,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 9_600,
      paidCents: 4_000,
      createdAt: billCreatedAt(77),
      updatedAt: billCreatedAt(12),
      payments: [
        {
          id: "quality-bill-payment-2",
          method: "PIX_EXTERNAL",
          amountCents: 4_000,
          note: null,
          createdBy: "quality-user",
          createdAt: billCreatedAt(12),
        },
      ],
      session: {
        id: "quality-bill-session-3",
        status: "OPEN",
        table: billTable("b3", "02"),
        events: [],
      },
    },
    {
      id: "quality-bill-j1k2l3",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: "quality-bill-session-4",
      orderId: null,
      channel: "DINE_IN",
      status: "OPEN",
      subtotalCents: 5_400,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 5_400,
      paidCents: 0,
      createdAt: billCreatedAt(4_200),
      updatedAt: billCreatedAt(4_200),
      payments: [],
      session: {
        id: "quality-bill-session-4",
        status: "OPEN",
        table: billTable("b4", "11"),
        events: [],
      },
    },
    {
      id: "quality-bill-m4n5o6",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: null,
      orderId: "quality-bill-order-5",
      channel: "COUNTER",
      status: "PAID",
      subtotalCents: 3_200,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 3_200,
      paidCents: 3_200,
      createdAt: billCreatedAt(49),
      updatedAt: billCreatedAt(9),
      payments: [
        {
          id: "quality-bill-payment-3",
          method: "CARD_TERMINAL_DEBIT",
          amountCents: 3_200,
          note: null,
          createdBy: "quality-user",
          createdAt: billCreatedAt(9),
        },
      ],
      order: { id: "quality-bill-order-5", code: "B-3312" },
      session: null,
    },
    {
      id: "quality-bill-p7q8r9",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: "quality-bill-session-6",
      orderId: null,
      channel: "DINE_IN",
      status: "OPEN",
      subtotalCents: 7_300,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: 7_300,
      paidCents: 0,
      createdAt: billCreatedAt(26),
      updatedAt: billCreatedAt(26),
      payments: [],
      session: {
        id: "quality-bill-session-6",
        status: "OPEN",
        table: billTable("b6", "09"),
        events: [],
      },
    },
  ];
  /*
   * O saldo e o do SERVIDOR, e aqui ele confere com a lista de proposito:
   * 18.400 + 5.600 + 5.400 + 7.300 = 36.700 devidos, e 500 pagos a mais na
   * primeira conta. Se o numero do topo e a fila contarem historias diferentes
   * no fixture, o portao grava a divergencia como se fosse o normal.
   */
  const qualityBillsOutstanding = {
    owedCents: 36_700,
    overpaidCents: 500,
    counts: { open: 2, paymentRequested: 1, partiallyPaid: 2 },
    measuredAt: new Date().toISOString(),
  };
  const operationalTables = [
    ["quality-table-1", "01", "AVAILABLE", null],
    ["quality-table-2", "02", "OCCUPIED", "quality-session-2"],
    ["quality-table-3", "03", "ORDER_IN_PROGRESS", "quality-session-3"],
    ["quality-table-4", "04", "WAITING_PAYMENT", "quality-session-4"],
    ["quality-table-5", "05", "AVAILABLE", null],
    ["quality-table-6", "06", "WAITING_SERVICE", "quality-session-6"],
    ["quality-table-7", "07", "OCCUPIED", "quality-session-7"],
    ["quality-table-8", "08", "AVAILABLE", null],
  ].map(([id, code, status, currentSessionId], index) => ({
    id,
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    floorAreaId: "quality-area-main",
    code,
    name: `Mesa ${code}`,
    capacity: index % 3 === 0 ? 6 : 4,
    minCapacity: 2,
    status,
    currentSessionId,
    sortOrder: index + 1,
    createdAt: now,
    updatedAt: now,
    floorArea: { id: "quality-area-main", name: "Salão principal" },
    sessions: currentSessionId
      ? [
          {
            id: currentSessionId,
            partySize: index % 3 === 0 ? 5 : 3,
            waiterId: "quality-user",
            openedAt: sessionOpenedAt(index),
            status: "OPEN",
            customer:
              index === 1
                ? { id: "quality-customer", name: "Marina Costa" }
                : null,
            bill: {
              id: `quality-bill-${index + 1}`,
              status:
                status === "WAITING_PAYMENT" ? "PAYMENT_REQUESTED" : "OPEN",
              totalCents: 2480 + index * 1370,
              paidCents: 0,
            },
            orders: [
              {
                id: `quality-order-${index + 1}`,
                status:
                  status === "ORDER_IN_PROGRESS" ? "IN_PREPARATION" : "OPEN",
                createdAt: now,
                items: [
                  {
                    id: `quality-item-${index + 1}`,
                    quantity: 2,
                    status:
                      status === "ORDER_IN_PROGRESS"
                        ? "IN_PREPARATION"
                        : "PENDING",
                  },
                ],
                kitchenTickets: [],
              },
            ],
          },
        ]
      : [],
  }));
  const operationalSessions = operationalTables.flatMap(
    (table) => table.sessions,
  );
  const operationalOrders = operationalSessions.flatMap(
    (session) => session.orders,
  );
  const operationalItems = operationalOrders.flatMap((order) => order.items);
  const orderWindowEndsAt = Date.parse(now);
  const orderWindowStartsAt = orderWindowEndsAt - 60 * 60_000;
  const activeOrders = operationalOrders.filter((order) =>
    ["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"].includes(
      order.status,
    ),
  ).length;
  // The order card reads the branch aggregate, independently of open tables.
  // Keep that API response coherent with this deterministic operational scene.
  const operationalBrainState = {
    capturedAt: now,
    orders: {
      activeCount: activeOrders,
      createdLastHour: operationalOrders.filter((order) => {
        const createdAt = Date.parse(order.createdAt);
        return (
          !["DRAFT", "CANCELLED"].includes(order.status) &&
          createdAt >= orderWindowStartsAt &&
          createdAt <= orderWindowEndsAt
        );
      }).length,
      windowStartsAt: new Date(orderWindowStartsAt).toISOString(),
      windowEndsAt: now,
    },
    riskLevel: "NORMAL",
    pulse: 0,
    stages: [
      {
        id: "mesas",
        label: "Mesas abertas",
        count: operationalSessions.length,
      },
      { id: "pedidos", label: "Pedidos ativos", count: activeOrders },
      {
        id: "cozinha",
        label: "Em preparo",
        count: operationalItems.filter(
          (item) => item.status === "IN_PREPARATION",
        ).length,
      },
      {
        id: "prontos",
        label: "Prontos",
        count: operationalItems.filter((item) => item.status === "READY")
          .length,
      },
      {
        id: "contas",
        label: "Aguardando pgto",
        count: operationalSessions.filter((session) =>
          ["PAYMENT_REQUESTED", "PARTIALLY_PAID"].includes(session.bill.status),
        ).length,
      },
      { id: "caixa", label: "Caixas abertos", count: 0 },
    ],
    flow: [],
  };
  const operationalFloorMap = {
    id: "quality-floor-map",
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    name: "Salão principal",
    version: 1,
    isActive: true,
    data: { width: 1180, height: 720 },
    createdAt: now,
    updatedAt: now,
    areas: [
      {
        id: "quality-area-main",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        name: "Salão principal",
        sortOrder: 1,
      },
    ],
    objects: [
      ...operationalTables.map((table, index) => ({
        id: `quality-floor-object-${index + 1}`,
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        tableId: table.id,
        type: "table",
        label: table.name,
        x: 70 + (index % 4) * 155,
        y: index < 4 ? 90 : 265,
        width: 112,
        height: 104,
        rotation: 0,
        zIndex: index + 1,
        locked: false,
        metadata: { shape: "rounded" },
      })),
      {
        id: "quality-floor-object-kitchen",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        tableId: null,
        type: "kitchen",
        label: "Cozinha",
        x: 760,
        y: 92,
        width: 320,
        height: 190,
        rotation: 0,
        zIndex: 10,
        locked: true,
        metadata: null,
      },
      {
        id: "quality-floor-object-bar",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        tableId: null,
        type: "bar",
        label: "Bar",
        x: 760,
        y: 318,
        width: 320,
        height: 165,
        rotation: 0,
        zIndex: 11,
        locked: true,
        metadata: null,
      },
      {
        id: "quality-floor-object-cash",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        floorMapId: "quality-floor-map",
        tableId: null,
        type: "cashier",
        label: "Caixa",
        x: 760,
        y: 515,
        width: 210,
        height: 90,
        rotation: 0,
        zIndex: 12,
        locked: true,
        metadata: null,
      },
    ],
  };
  const qualityCategory = {
    id: "quality-category-main",
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    name: "Destaques da casa",
    description: "Selecao operacional do turno",
    sortOrder: 1,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  const qualityProducts = [
    ["quality-product-1", "Risoto de cogumelos", 4890, 1800, 24],
    ["quality-product-2", "Peixe grelhado", 5690, 2100, 20],
    ["quality-product-3", "Limonada da casa", 1490, 320, 5],
    ["quality-product-4", "Tiramisu", 2290, 760, 8],
  ].map(([id, name, priceCents, costCents, preparationTimeMinutes], index) => ({
    id,
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    categoryId: qualityCategory.id,
    kitchenStationId: "quality-station-main",
    type: "SIMPLE",
    sku: `QUALITY-${index + 1}`,
    name,
    description: "Produto ativo no cardapio do turno",
    imageUrl: null,
    priceCents,
    costCents,
    preparationTimeMinutes,
    isActive: true,
    isAvailable: true,
    createdAt: now,
    updatedAt: now,
    category: qualityCategory,
    kitchenStation: {
      id: "quality-station-main",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      name: "Cozinha principal",
      type: "KITCHEN",
      isActive: true,
    },
    modifierGroups: [],
  }));
  const qualityModifierGroup = {
    id: "quality-modifier-group-1",
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    name: "Ponto do preparo",
    description: "Escolha como o prato deve chegar a mesa",
    minSelected: 1,
    maxSelected: 1,
    isRequired: true,
    isActive: true,
    sortOrder: 1,
    createdAt: now,
    updatedAt: now,
    modifiers: [
      {
        id: "quality-modifier-1",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        modifierGroupId: "quality-modifier-group-1",
        name: "Ao ponto",
        description: null,
        priceCents: 0,
        isActive: true,
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "quality-modifier-2",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        modifierGroupId: "quality-modifier-group-1",
        name: "Bem passado",
        description: null,
        priceCents: 300,
        isActive: true,
        sortOrder: 2,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  qualityProducts[0].modifierGroups = [
    {
      id: "quality-product-modifier-group-1",
      productId: qualityProducts[0].id,
      modifierGroupId: qualityModifierGroup.id,
      sortOrder: 1,
      createdAt: now,
      modifierGroup: qualityModifierGroup,
    },
  ];
  const occupiedSession = {
    id: "quality-session-2",
    tenantId: "quality-tenant",
    branchId: "quality-branch",
    tableId: "quality-table-2",
    customerId: "quality-customer",
    status: "OPEN",
    partySize: 3,
    openedBy: "quality-user",
    closedBy: null,
    waiterId: "quality-user",
    waiterName: "Auditoria de qualidade",
    openedAt: "2026-07-14T10:12:00.000Z",
    closedAt: null,
    createdAt: "2026-07-14T10:12:00.000Z",
    updatedAt: now,
    table: operationalTables[1],
    customer: { id: "quality-customer", name: "Marina Costa" },
    bill: {
      id: "quality-bill-2",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: "quality-session-2",
      orderId: "quality-order-2",
      channel: "DINE_IN",
      status: "OPEN",
      subtotalCents: 9780,
      serviceFeeCents: 978,
      discountCents: 0,
      totalCents: 10758,
      paidCents: 0,
      createdAt: "2026-07-14T10:12:00.000Z",
      updatedAt: now,
      items: [],
      payments: [],
    },
    orders: [
      {
        id: "quality-order-2",
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        tableSessionId: "quality-session-2",
        channel: "DINE_IN",
        code: "A-102",
        status: "OPEN",
        sentAt: null,
        createdAt: "2026-07-14T10:20:00.000Z",
        updatedAt: now,
        items: [],
        kitchenTickets: [],
      },
    ],
    events: [],
  };
  const waiterScenarios = [
    { code: "01", status: "DIRTY" },
    { code: "02", status: "AVAILABLE" },
    {
      code: "03",
      status: "OCCUPIED",
      partySize: 3,
      minutes: 8,
      billStatus: "OPEN",
      totalCents: 4890,
      paidCents: 0,
      orderStatus: "DRAFT",
      itemStatus: "DRAFT",
      ticketStatus: null,
    },
    {
      code: "04",
      status: "ORDER_IN_PROGRESS",
      partySize: 2,
      minutes: 24,
      billStatus: "OPEN",
      totalCents: 7860,
      paidCents: 0,
      orderStatus: "IN_PREPARATION",
      itemStatus: "IN_PREPARATION",
      ticketStatus: "IN_PREPARATION",
    },
    {
      code: "05",
      status: "ORDER_IN_PROGRESS",
      partySize: 5,
      minutes: 31,
      billStatus: "OPEN",
      totalCents: 15440,
      paidCents: 0,
      orderStatus: "READY",
      itemStatus: "READY",
      ticketStatus: "READY",
    },
    {
      code: "06",
      status: "WAITING_PAYMENT",
      partySize: 4,
      minutes: 66,
      billStatus: "PAYMENT_REQUESTED",
      totalCents: 13200,
      paidCents: 0,
      orderStatus: "DELIVERED",
      itemStatus: "DELIVERED",
      ticketStatus: "DELIVERED",
    },
    {
      code: "07",
      status: "WAITING_PAYMENT",
      partySize: 3,
      minutes: 58,
      billStatus: "PARTIALLY_PAID",
      totalCents: 13200,
      paidCents: 5200,
      orderStatus: "DELIVERED",
      itemStatus: "DELIVERED",
      ticketStatus: "DELIVERED",
    },
    {
      code: "08",
      status: "WAITING_SERVICE",
      partySize: 2,
      minutes: 17,
      billStatus: "OPEN",
      totalCents: 4800,
      paidCents: 0,
      orderStatus: "DELIVERED",
      itemStatus: "DELIVERED",
      ticketStatus: "DELIVERED",
    },
  ];
  const waiterOpenedAt = (minutes) =>
    new Date(Date.parse(now) - minutes * 60_000).toISOString();
  const waiterOrderFor = (scenario, index, sessionId) => {
    if (!scenario.orderStatus) return null;
    const product = qualityProducts[(index - 1) % qualityProducts.length];
    const orderId = `quality-waiter-order-${index}`;
    const item = {
      id: `quality-waiter-item-${index}`,
      orderId,
      productId: product.id,
      quantity: index === 5 ? 3 : 1,
      unitPriceCents: product.priceCents,
      totalCents: product.priceCents * (index === 5 ? 3 : 1),
      status: scenario.itemStatus,
      notes: null,
      createdAt: waiterOpenedAt(Math.max(2, scenario.minutes - 2)),
      product,
      modifiers: [],
      kitchenTicketItems: [],
    };
    return {
      id: orderId,
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: sessionId,
      channel: "DINE_IN",
      code: `W-${String(100 + index)}`,
      status: scenario.orderStatus,
      sentAt:
        scenario.orderStatus === "DRAFT"
          ? null
          : waiterOpenedAt(Math.max(1, scenario.minutes - 5)),
      createdAt: waiterOpenedAt(Math.max(2, scenario.minutes - 2)),
      updatedAt: now,
      items: [item],
      kitchenTickets: scenario.ticketStatus
        ? [
            {
              id: `quality-waiter-ticket-${index}`,
              tenantId: "quality-tenant",
              branchId: "quality-branch",
              orderId,
              kitchenStationId: "quality-station-main",
              status: scenario.ticketStatus,
              priority: 0,
              createdAt: waiterOpenedAt(Math.max(1, scenario.minutes - 5)),
              kitchenStation: {
                id: "quality-station-main",
                tenantId: "quality-tenant",
                branchId: "quality-branch",
                name: "Cozinha principal",
                type: "KITCHEN",
                isActive: true,
                sortOrder: 0,
                createdAt: now,
                updatedAt: now,
              },
              items: [],
            },
          ]
        : [],
    };
  };
  const waiterBillFor = (scenario, index, sessionId, order) => {
    if (!scenario.billStatus) return null;
    const payment =
      scenario.paidCents > 0
        ? {
            id: `quality-waiter-payment-${index}`,
            tenantId: "quality-tenant",
            branchId: "quality-branch",
            billId: `quality-waiter-bill-${index}`,
            method: "CREDIT_CARD",
            amountCents: scenario.paidCents,
            status: "CONFIRMED",
            note: "Parcial auditada",
            createdAt: waiterOpenedAt(12),
            updatedAt: waiterOpenedAt(12),
          }
        : null;
    return {
      id: `quality-waiter-bill-${index}`,
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      tableSessionId: sessionId,
      orderId: order?.id ?? null,
      channel: "DINE_IN",
      status: scenario.billStatus,
      subtotalCents: scenario.totalCents,
      serviceFeeCents: 0,
      discountCents: 0,
      totalCents: scenario.totalCents,
      paidCents: scenario.paidCents,
      openedAt: waiterOpenedAt(scenario.minutes),
      closedAt: null,
      createdAt: waiterOpenedAt(scenario.minutes),
      updatedAt: now,
      items: (order?.items ?? []).map((item) => ({
        id: `quality-waiter-bill-item-${index}`,
        billId: `quality-waiter-bill-${index}`,
        orderItemId: item.id,
        nameSnapshot: item.product.name,
        description: item.product.name,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        totalCents: item.totalCents,
        createdAt: item.createdAt,
      })),
      payments: payment ? [payment] : [],
    };
  };
  const waiterSessionDetails = [];
  const waiterTables = waiterScenarios.map((scenario, zeroIndex) => {
    const index = zeroIndex + 1;
    const sessionId =
      scenario.partySize == null ? null : `quality-waiter-session-${index}`;
    const order = sessionId ? waiterOrderFor(scenario, index, sessionId) : null;
    const bill = sessionId
      ? waiterBillFor(scenario, index, sessionId, order)
      : null;
    const compactSession = sessionId
      ? {
          id: sessionId,
          partySize: scenario.partySize,
          waiterId: "quality-waiter",
          waiterName: "Garcom de qualidade",
          openedAt: waiterOpenedAt(scenario.minutes),
          status: "OPEN",
          customer: null,
          bill,
          orders: order ? [order] : [],
        }
      : null;
    const table = {
      id: `quality-waiter-table-${index}`,
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      floorAreaId: "quality-area-main",
      code: scenario.code,
      name: `Mesa ${scenario.code}`,
      capacity: index === 5 ? 6 : index % 2 === 0 ? 4 : 2,
      minCapacity: 2,
      status: scenario.status,
      currentSessionId: sessionId,
      sortOrder: index,
      createdAt: now,
      updatedAt: now,
      floorArea: { id: "quality-area-main", name: "Salao principal" },
      sessions: compactSession ? [compactSession] : [],
    };
    if (compactSession) {
      waiterSessionDetails.push({
        ...compactSession,
        tenantId: "quality-tenant",
        branchId: "quality-branch",
        tableId: table.id,
        customerId: null,
        openedBy: "quality-waiter",
        closedBy: null,
        closedAt: null,
        createdAt: compactSession.openedAt,
        updatedAt: now,
        table: { ...table, sessions: [] },
        events: [
          {
            id: `quality-waiter-event-arrival-${index}`,
            type: "table.session.opened",
            createdAt: compactSession.openedAt,
          },
          ...(order
            ? [
                {
                  id: `quality-waiter-event-order-${index}`,
                  type: "order.created",
                  createdAt: order.createdAt,
                },
              ]
            : []),
          ...(scenario.billStatus === "PAYMENT_REQUESTED" ||
          scenario.billStatus === "PARTIALLY_PAID"
            ? [
                {
                  id: `quality-waiter-event-bill-${index}`,
                  type: "bill.payment_requested",
                  createdAt: waiterOpenedAt(14),
                },
              ]
            : []),
        ],
      });
    }
    return table;
  });
  const waiterFixtures = {
    "/api/auth/me": {
      id: "quality-waiter",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      email: "waiter-quality@example.invalid",
      name: "Garcom de qualidade",
      roles: ["waiter"],
      // Espelha o papel "Garçom" do seed (services/api/prisma/seed.ts). Faltavam
      // order.item.add, order.item.cancel e order.send_to_kitchen — sem elas
      // TODO botao de produto nasce disabled e o gate media um garcom que nao
      // consegue anotar pedido, o que fazia a falha parecer bug de tela.
      permissions: [
        "system.access",
        "floor_map.view",
        "table.view",
        "table.manage",
        "table.status.update",
        "table.session.open",
        "table.session.close",
        "table.session.transfer",
        "order.view",
        "order.create",
        "order.manage",
        "order.item.add",
        "order.item.cancel",
        "order.send_to_kitchen",
        "order.notify_ready",
        "bill.view",
        "bill.manage",
        "bill.request_payment",
        "product.view",
        "category.view",
        "customer.view",
      ],
      isSuperAdmin: false,
    },
    "/api/tables": waiterTables,
    "/api/table-sessions/open": waiterSessionDetails,
    "/api/categories": [qualityCategory],
    "/api/products": qualityProducts,
    // MONEY-01: o cliente recusa moeda/fuso presumidos — sem este endpoint o
    // app do garcom renderiza a tela fail-closed "Regionalizacao da filial
    // indisponivel" (comportamento de producao CORRETO; o harness fornece o
    // que producao fornece, nunca contorna).
    "/api/settings/regionalization": {
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      timeZone: "America/Sao_Paulo",
      currency: "BRL",
      locale: "pt-BR",
    },
    // As telas do garcom LEEM as flags da filial (`useOperationalFlags`):
    // `allowOverpayment` decide o troco no recebimento e
    // `blockBillRequestWithPendingProduction` decide a faixa da regra de
    // producao na mesa. Sem esta entrada o gate respondia 503 num endpoint que
    // producao sempre serve, e as duas telas passavam a auditoria inteira lendo
    // o fallback de erro. Os valores espelham `/api/settings/branch` do fixture
    // administrativo — a MESMA filial, respondida por rotas diferentes.
    "/api/settings/operational-flags": {
      allowCourtesy: true,
      requireCourtesyReason: true,
      allowDiscounts: true,
      requireDiscountReason: true,
      allowPartialPayments: true,
      allowOverpayment: false,
      requireOpenCashRegisterForPayments: true,
      blockBillRequestWithPendingProduction: true,
      allowNewOrdersAfterBillRequested: false,
      allowNegativeStock: false,
    },
    // O provider de flags roda em toda sessao autenticada, inclusive /waiter.
    // Capacidades fechadas: o garcom nao exercita IA/integracoes/delivery.
    "/api/feature-flags/effective": {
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
    },
  };
  for (const product of qualityProducts) {
    waiterFixtures[`/api/products/${product.id}`] = product;
    waiterFixtures[`/api/products/${product.id}/modifier-groups`] =
      product.modifierGroups ?? [];
  }
  for (const session of waiterSessionDetails) {
    waiterFixtures[`/api/table-sessions/${session.id}`] = session;
    waiterFixtures[`/api/bills/session/${session.id}`] = session.bill;
  }
  const fixtures = {
    "/api/auth/me": {
      id: "quality-user",
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      email: "quality@example.invalid",
      name: "Auditoria de qualidade",
      roles: ["owner"],
      // Espelha o papel "Proprietário" do seed (services/api/src/auth/
      // rbac-catalog.ts: owner = catálogo inteiro). AUTHZ-01 fez o manifesto
      // SECTION_ACCESS consultar a chave EXATA por seção/query/ação — chaves
      // que faltavam aqui (system.access, order.item.add, bill.request_payment,
      // shift.view...) reprovavam o gate auditando um 403 ou um workspace de
      // mesa sem produtos, coisa que o dono real nunca vê.
      permissions: [
        "system.access",
        "floor_map.view",
        "floor_map.edit",
        "table.view",
        "table.manage",
        "table.status.update",
        "table.session.open",
        "table.session.close",
        "table.session.transfer",
        "kitchen.queue.view",
        "kitchen.item.start",
        "kitchen.item.ready",
        "bar.queue.view",
        "bar.item.start",
        "bar.item.ready",
        "order.view",
        "order.create",
        "order.manage",
        "order.item.add",
        "order.item.cancel",
        "order.send_to_kitchen",
        "order.notify_ready",
        "bill.view",
        "bill.manage",
        "bill.request_payment",
        "bill.payment.register",
        "bill.payment.reverse",
        "bill.discount.apply",
        "bill.close",
        "cash_register.view",
        "cash_register.manage",
        "shift.view",
        "shift.manage",
        // Segregacao de funcao no caixa: sangria/saida e ajuste tem chave
        // propria. Esta sessao e do DONO (roles: ["owner"]), que fica com as
        // duas — o cargo Caixa de fabrica nasce sem `adjust` desde a postura de
        // seguranca. Aqui elas precisam estar para que a tela de Caixa renderize
        // os botoes e o gate exercite o que o operador de maior alcance ve.
        "cash_register.withdraw",
        "cash_register.adjust",
        "product.view",
        "product.manage",
        "category.view",
        "inventory.view",
        "inventory.manage",
        "ingredient.view",
        "supplier.manage",
        "customer.view",
        "customer.manage",
        "document.print_bill",
        "reservation.view",
        "reservation.manage",
        "waitlist.manage",
        "alert.view",
        "alert.manage",
        "report.view",
        "report.export",
        "menu.manage",
        // Sem `delivery.view` a secao nao entra em `visibleSections`
        // (pages/operational-shared.ts:128) e /app/delivery cai no fallback —
        // a rota respondia, mas renderizava o Mapa do salao. As demais liberam
        // as acoes que as checagens de interacao do gate exercitam.
        "delivery.view",
        "delivery.create",
        "delivery.manage",
        "delivery.assign",
        "delivery.dispatch",
        "delivery.deliver",
        "delivery.return",
        "delivery.courier.manage",
        "delivery.config.manage",
        "settings.view",
        "settings.manage",
        // Publicar o link publico e mais privilegiado que ajustar preferencia.
        "branch.manage",
        "user.view",
        "user.manage",
        "role.view",
        "role.manage",
        "tenant.manage",
      ],
      isSuperAdmin: false,
    },
    "/api/onboarding/current": onboardingRun,
    "/api/commercial/subscription": commercialSubscription,
    "/api/commercial/usage": commercialUsage,
    "/api/tables": operationalTables,
    // O contexto do pedido manual (S1): nenhum recurso extra e nenhuma loja
    // pausada, o mesmo que o 404 de um servidor anterior a ele. Sem esta
    // resposta o preview devolvia o index.html, e o Novo pedido mostrava "Sem
    // contato com o servidor" alguns segundos depois de abrir: a faixa entrava
    // no meio das medidas (a grade da Mesa mudava sozinha a 1280x640).
    "/api/orders/intake-context": { features: [], store: null, prepMinutes: null, brands: [] },
    "/api/floor-maps/active": operationalFloorMap,
    "/api/reservations": [],
    "/api/waitlist": [],
    "/api/customers": [],
    "/api/users": [
      {
        id: "quality-user",
        name: "Auditoria de qualidade",
        email: "quality@example.invalid",
        status: "ACTIVE",
        lastLoginAt: now,
        createdAt: "2026-06-01T12:00:00.000Z",
        updatedAt: now,
        roles: [
          { id: "quality-role-owner", key: "owner", name: "Proprietario" },
        ],
      },
    ],
    "/api/users/quality-user": {
      id: "quality-user",
      name: "Auditoria de qualidade",
      email: "quality@example.invalid",
      status: "ACTIVE",
      lastLoginAt: now,
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: now,
      roles: [{ id: "quality-role-owner", key: "owner", name: "Proprietario" }],
      permissions: ["user.view", "user.manage", "role.view", "role.manage"],
    },
    "/api/roles": [
      {
        id: "quality-role-owner",
        key: "owner",
        name: "Proprietario",
        description: "Gestao completa da operacao auditada",
        isSystem: true,
        protected: true,
        usersCount: 1,
        permissionsCount: 4,
      },
    ],
    "/api/permissions": [
      {
        id: "quality-permission-user-view",
        key: "user.view",
        name: "Ver usuarios",
        description: null,
        module: "users",
      },
      {
        id: "quality-permission-user-manage",
        key: "user.manage",
        name: "Gerir usuarios",
        description: null,
        module: "users",
      },
      {
        id: "quality-permission-role-view",
        key: "role.view",
        name: "Ver cargos",
        description: null,
        module: "roles",
      },
      {
        id: "quality-permission-role-manage",
        key: "role.manage",
        name: "Gerir cargos",
        description: null,
        module: "roles",
      },
    ],
    "/api/v1/storefront/orders": [],
    "/api/v1/storefront/config": {
      enabled: false,
      slug: null,
      retiredSlugs: [],
      logoUrl: null,
      autoAccept: false,
      minOrderCents: 0,
      prepMinutesMin: 20,
      prepMinutesMax: 40,
      notice: null,
    },
    // Minimal branch context is intentionally separate from protected
    // BranchSettings. Every authenticated surface needs this endpoint to
    // configure currency, timezone and locale, including users without
    // `settings.view` such as the waiter fixture.
    "/api/settings/regionalization": {
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      timeZone: "America/Sao_Paulo",
      currency: "BRL",
      locale: "pt-BR",
    },
    "/api/settings/branch": {
      id: "quality-branch-settings",
      branchId: "quality-branch",
      timezone: "America/Sao_Paulo",
      currency: "BRL",
      locale: "pt-BR",
      serviceFeePercent: 10,
      allowDiscounts: true,
      defaultDiscountLimitPercent: 15,
      requireDiscountReason: true,
      allowCourtesy: true,
      requireCourtesyReason: true,
      allowPartialPayments: true,
      allowOverpayment: false,
      requireOpenCashRegisterForPayments: true,
      blockCashCloseWithPendingBills: true,
      requireCloseNoteOnCashDifference: true,
      allowCashRegisterReopen: false,
      allowNegativeStock: false,
      blockSaleWithoutStock: true,
      autoMarkProductUnavailableWithoutStock: true,
      lowStockAlertEnabled: true,
      stockConsumptionTiming: "ORDER_SENT",
      blockBillRequestWithPendingProduction: true,
      allowNewOrdersAfterBillRequested: false,
      allowCancelSentOrderBeforePreparation: true,
      requireCancelReason: true,
      defaultReservationDurationMinutes: 120,
      reservationArrivalToleranceMinutes: 15,
      reservationNoShowAfterMinutes: 20,
      allowReservationWithoutCustomer: true,
      allowReservationWithoutTable: true,
      blockReservationConflict: true,
      lateOrderThresholdMinutes: 20,
      criticalOrderThresholdMinutes: 35,
      allowDirectReadyFromOpen: false,
      showDeliveredTicketsInKds: true,
      // Pronto pelo tempo (15/11/2026): os padroes do banco; o tempo de
      // preparo mora na Loja e chega aqui so para leitura.
      readyAuthority: "KITCHEN_SCREEN",
      readyClockCounter: false,
      readyOverdueAlert: "AT_DEADLINE",
      publicStorePrepMinutesMin: 20,
      publicStorePrepMinutesMax: 40,
      publicDeliveryExtraMinutes: 15,
      dirtyTableAlertMinutes: 8,
      occupiedTableAlertMinutes: 180,
      waitingPaymentAlertMinutes: 12,
      autoSetTableDirtyAfterSessionClose: true,
      requireCleanBeforeNewSession: true,
      printKitchenTickets: true,
      printBarTickets: true,
      printCustomerBill: true,
      autoPrintKitchenOnOrderSent: true,
      autoPrintBarOnOrderSent: true,
      showTableTimers: true,
      showReservationBadgesOnMap: true,
      showCustomerNameOnOccupiedTable: true,
      floorMapGridSize: 10,
      floorMapSnapToGrid: true,
      enableOperationalAlerts: true,
      enableSoundAlerts: false,
      enableBrowserNotifications: false,
      sessionTimeoutMinutes: 30,
      requireStrongPassword: true,
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: now,
    },
    "/api/settings/operational-flags": {
      allowCourtesy: true,
      requireCourtesyReason: true,
      allowDiscounts: true,
      requireDiscountReason: true,
      allowPartialPayments: true,
      allowOverpayment: false,
      requireOpenCashRegisterForPayments: true,
      blockBillRequestWithPendingProduction: true,
      allowNewOrdersAfterBillRequested: false,
      allowNegativeStock: false,
    },
    "/api/delivery/location": {
      name: "Restaurante Qualidade",
      lat: -23.5614,
      lng: -46.6559,
      addressLabel: "Avenida Paulista, Sao Paulo",
    },
    "/api/delivery/config": {
      maxKm: 12,
      zones: [
        { maxKm: 4, feeCents: 600 },
        { maxKm: 8, feeCents: 900 },
        { maxKm: 12, feeCents: 1400 },
      ],
    },
    "/api/auth/mfa": {
      enabled: true,
      enabledAt: "2026-07-01T12:00:00.000Z",
      enrollmentExpiresAt: null,
      recoveryCodesRemaining: 8,
    },
    "/api/categories": [qualityCategory],
    "/api/products": qualityProducts,
    "/api/products/quality-product-1": qualityProducts[0],
    "/api/documents/bills/quality-bill-2/pre-bill": {
      type: "CUSTOMER_PRE_BILL",
      title: "Pre-conta da mesa 02",
      issuedAt: now,
      layout: "thermal-80mm",
      branch: {
        name: "Restaurante Qualidade",
        timezone: "America/Sao_Paulo",
        currency: "BRL",
      },
      data: {
        table: "Mesa 02",
        openedAt: occupiedSession.openedAt,
        items: [],
        subtotalCents: 9780,
        serviceFeeCents: 978,
        discountCents: 0,
        totalCents: 10758,
      },
      footer: ["Documento operacional de qualidade"],
    },
    "/api/table-sessions/quality-session-2": occupiedSession,
    "/api/kitchen-stations": [],
    "/api/ingredients": { data: [], total: 0, page: 1, limit: 50 },
    "/api/stock-movements": { data: [], total: 0, page: 1, limit: 50 },
    "/api/suppliers": [],
    "/api/purchase-orders": [],
    "/api/operational-alerts": [
      {
        id: "quality-alert-table",
        severity: "WARNING",
        status: "OPEN",
        type: "TABLE_WAITING_SERVICE",
        title: "Mesa 04 aguarda atendimento",
        message: "O chamado foi confirmado pelo salão há 8 minutos.",
        entity: "RestaurantTable",
        entityId: "quality-table-4",
        metadata: { elapsedMinutes: 8 },
        module: "TABLES",
        target: {
          section: "floor",
          entity: "RestaurantTable",
          entityId: "quality-table-4",
          label: "Abrir Mesa 04",
        },
        createdAt: "2026-07-14T11:52:00.000Z",
        acknowledgedAt: null,
        resolvedAt: null,
      },
    ],
    "/api/operational-alerts/summary": {
      totalOpen: 1,
      totalCritical: 0,
      totalWarning: 1,
      byModule: {
        KITCHEN: 0,
        BAR: 0,
        TABLES: 1,
        BILLS: 0,
        CASH: 0,
        INVENTORY: 0,
        RESERVATIONS: 0,
        WAITLIST: 0,
        SYSTEM: 0,
      },
      bySeverity: { INFO: 0, WARNING: 1, CRITICAL: 0 },
    },
    "/api/delivery/overview": {
      serverNow: now,
      liveTraffic: false,
      mapboxToken: null,
      deliveryConfig: {
        maxKm: 12,
        zones: [
          { maxKm: 4, feeCents: 600 },
          { maxKm: 8, feeCents: 900 },
          { maxKm: 12, feeCents: 1400 },
        ],
      },
      origin: {
        lat: -23.5614,
        lng: -46.6559,
        name: "Restaurant OS · Paulista",
        addressLabel: "Avenida Paulista, São Paulo",
      },
      couriers: [
        /*
         * O PORTAL DO ENTREGADOR POR LINK (18/09/2026) no fixture.
         *
         * `position` so chega quando o SERVIDOR a considera fresca; com ela o
         * mapa troca o veiculo simulado pelo ponto real e a ficha acende o
         * anel "ao vivo". Sem ela, `lastPositionAt` vira "ultima posicao ha N
         * min" — e e por isso que Sandra tem so o carimbo: o portao precisa
         * auditar os DOIS caminhos, e o segundo e o que evita a tela fingir um
         * ponto vivo em cima de um dado que o servidor recusou como fresco.
         */
        {
          id: "quality-courier-bike",
          name: "Bruno Entregas",
          phone: null,
          vehicle: "BIKE",
          plate: null,
          document: null,
          notes: null,
          isActive: true,
          status: "ON_ROUTE",
          activeCount: 1,
          linkActive: true,
          lastSeenAt: "2026-07-14T11:58:00.000Z",
          lastPositionAt: "2026-07-14T11:59:00.000Z",
          position: { lat: -23.5661, lng: -46.6512 },
        },
        {
          id: "quality-courier-moto",
          name: "Sandra Express",
          phone: null,
          vehicle: "MOTO",
          plate: null,
          document: null,
          notes: null,
          isActive: true,
          status: "ON_ROUTE",
          activeCount: 1,
          linkActive: true,
          lastSeenAt: "2026-07-14T11:30:00.000Z",
          lastPositionAt: "2026-07-14T11:48:00.000Z",
          position: null,
        },
      ],
      deliveries: [
        {
          id: "quality-delivery-1",
          /*
           * A VERSAO OTIMISTA DA LINHA — o `If-Match` da troca de entregador.
           *
           * O servidor sempre mandou este campo; o DTO do cliente e que o
           * descartava, e com isso a troca explicita era inalcancavel pelo
           * navegador. Sem ele aqui, o portao mandaria `If-Match: undefined`.
           */
          version: 3,
          code: "DEL-1042",
          customerName: "Cliente Qualidade",
          phone: null,
          addressLine: "Rua Vergueiro, 1000",
          neighborhood: "Liberdade",
          lat: -23.5746,
          lng: -46.6399,
          items: [{ name: "Pedido completo", qty: 1 }],
          totalCents: 6840,
          status: "DISPATCHED",
          courierId: "quality-courier-bike",
          courierName: "Bruno Entregas",
          routeSeq: 1,
          distanceMeters: 3100,
          etaMinutes: 12,
          placedAt: "2026-07-14T11:30:00.000Z",
          minutesOut: 6,
          routeGeometry: [
            [-46.6559, -23.5614],
            [-46.6512, -23.5661],
            [-46.6455, -23.5701],
            [-46.6399, -23.5746],
          ],
          routeDurationSec: 900,
          routeSource: "quality-fixture",
          routeChoiceIndex: 0,
          routeLabel: "Rota principal",
          routeCongestion: "MODERATE",
          deliveryFeeCents: 900,
          returnDistanceMeters: null,
          totalTravelMeters: null,
          returnRouteDurationSec: null,
          arrivedAt: null,
          settledAt: null,
          returnedAt: null,
          /*
           * O MOTOBOY JA DISSE QUE ENTREGOU, pelo link — e a entrega continua
           * DISPATCHED. E o estado que o cartao passa a nomear: "Entregue pelo
           * motoboy · confirmar". A BAIXA (dinheiro, conta) continua sendo do
           * operador: o rotulo mudou, o botao continua chamando a mesma rota.
           */
          courierReportedDeliveredAt: "2026-07-14T11:58:00.000Z",
          courierReportedReturnAt: null,
          returnDueAt: null,
          returnLate: false,
          paymentStatus: "PREPAID",
          paymentMethod: "PIX_EXTERNAL",
          amountReceivedCents: 6840,
          changeCents: 0,
          dispatchedAt: "2026-07-14T11:55:00.000Z",
          deliveredAt: null,
          deadlineAt: "2026-07-14T12:20:00.000Z",
          /*
           * O ESTADO DE PAGAMENTO DA CONTA, como o servidor manda.
           *
           * Esta entrega e PREPAID: a conta ja foi quitada, entao nao ha o que
           * cobrar na porta. Antes de 17/09/2026 o modal de acerto ignorava
           * isto e exigia o total cheio para deixar dar baixa.
           */
          bill: { totalCents: 6_840, paidCents: 6_840, remainingCents: 0 },
        },
        /*
         * UMA ENTREGA ATRIBUIDA E AINDA NAO DESPACHADA (17/09/2026).
         *
         * Este e o UNICO estado em que "Trocar" e "Tirar" aparecem na linha, e
         * ate aqui o fixture nao tinha nenhuma: os dois controles novos — e o
         * campo de motivo que o servidor exige — nunca eram auditados pelo
         * portao, em nenhum dos 12 recortes.
         *
         * Sem rota e sem relogio de proposito: a linha ATRIBUIDA nao desenha
         * cronometro, entao ela nao envelhece entre a gravacao do tema claro e
         * a do escuro. (A linha DESPACHADA acima tem datas cravadas de julho e
         * por isso grava sempre o estado "chegou"; isso e divida propria, e nao
         * deste conserto.)
         */
        {
          id: "quality-delivery-2",
          version: 2,
          code: "DEL-1043",
          customerName: "Marina Prado",
          phone: null,
          addressLine: "Rua Augusta, 480",
          neighborhood: "Consolação",
          lat: -23.5533,
          lng: -46.6528,
          items: [{ name: "Pedido completo", qty: 1 }],
          totalCents: 4250,
          status: "ASSIGNED",
          courierId: "quality-courier-moto",
          courierName: "Sandra Express",
          routeSeq: null,
          distanceMeters: 1800,
          etaMinutes: 9,
          placedAt: "2026-07-14T11:40:00.000Z",
          minutesOut: null,
          routeGeometry: null,
          routeDurationSec: null,
          routeSource: null,
          routeChoiceIndex: null,
          routeLabel: null,
          routeCongestion: null,
          deliveryFeeCents: 600,
          returnDistanceMeters: null,
          totalTravelMeters: null,
          returnRouteDurationSec: null,
          arrivedAt: null,
          settledAt: null,
          returnedAt: null,
          courierReportedDeliveredAt: null,
          courierReportedReturnAt: null,
          returnDueAt: null,
          returnLate: false,
          paymentStatus: "PENDING",
          paymentMethod: null,
          amountReceivedCents: null,
          changeCents: 0,
          dispatchedAt: null,
          deliveredAt: null,
          deadlineAt: null,
          /*
           * PARCIALMENTE PAGA — o caso que o defeito de 17/09/2026 cobrava
           * errado. Conta de R$ 42,50 com R$ 15,00 ja pagos: o motoboy tem de
           * pedir R$ 27,50, e a tela mandava pedir os R$ 42,50. Fica no fixture
           * para que a proxima sonda que abrir o acerto encontre o caso real.
           */
          bill: { totalCents: 4_250, paidCents: 1_500, remainingCents: 2_750 },
        },
        /*
         * UM RETORNO VENCIDO (18/09/2026): entregue, sem `returnedAt`, e com
         * `returnLate` decidido pelo SERVIDOR — passaram os 10 minutos de
         * tolerancia depois do `returnDueAt`. E o unico caminho que acende
         * "Retorno atrasado, confirmar" e a contagem `awaitingReturnLate` na
         * faixa; ate aqui o fixture nao tinha nenhuma entrega esperando volta,
         * e o tom de perigo desse estado nunca era medido pelo portao.
         *
         * O relogio do fixture esta congelado em 12:00Z: as datas abaixo sao
         * absolutas, entao o estado nao muda entre a gravacao do tema claro e
         * a do escuro. A tela NAO recalcula nada disso — ela le `returnLate`.
         */
        {
          id: "quality-delivery-3",
          version: 5,
          code: "DEL-1039",
          customerName: "Rodrigo Salles",
          phone: null,
          addressLine: "Rua Haddock Lobo, 220",
          neighborhood: "Cerqueira César",
          lat: -23.5571,
          lng: -46.6612,
          items: [{ name: "Pedido completo", qty: 1 }],
          totalCents: 5310,
          status: "DELIVERED",
          courierId: "quality-courier-moto",
          courierName: "Sandra Express",
          routeSeq: 1,
          distanceMeters: 2400,
          etaMinutes: 11,
          placedAt: "2026-07-14T10:50:00.000Z",
          minutesOut: null,
          routeGeometry: null,
          routeDurationSec: 780,
          routeSource: "quality-fixture",
          routeChoiceIndex: 0,
          routeLabel: "Rota principal",
          routeCongestion: "LOW",
          deliveryFeeCents: 600,
          returnDistanceMeters: null,
          totalTravelMeters: null,
          returnRouteDurationSec: 720,
          arrivedAt: "2026-07-14T11:18:00.000Z",
          settledAt: "2026-07-14T11:20:00.000Z",
          returnedAt: null,
          courierReportedDeliveredAt: "2026-07-14T11:19:00.000Z",
          courierReportedReturnAt: null,
          returnDueAt: "2026-07-14T11:32:00.000Z",
          returnLate: true,
          paymentStatus: "PAID_AT_DOOR",
          paymentMethod: "CASH",
          amountReceivedCents: 5310,
          changeCents: 0,
          dispatchedAt: "2026-07-14T11:05:00.000Z",
          deliveredAt: "2026-07-14T11:20:00.000Z",
          deadlineAt: "2026-07-14T11:35:00.000Z",
          bill: { totalCents: 5_310, paidCents: 5_310, remainingCents: 0 },
        },
      ],
      stats: {
        pending: 0,
        assigned: 1,
        dispatched: 1,
        deliveredToday: 4,
        awaitingSettlement: 0,
        awaitingReturn: 1,
        /* O servidor conta; a faixa "Voltando" so repete o numero dele. */
        awaitingReturnLate: 1,
        pendingValueCents: 6840,
        avgTicketCents: 6840,
        feesTodayCents: 3600,
      },
      intel: { batches: [], routes: [], late: [] },
    },
    "/api/kitchen/tickets": [],
    "/api/bar/tickets": [],
    // A sessao do dono (AUTHZ-01) liga tres vigias de shell que antes nao
    // rodavam com o fixture de permissoes parciais. Sem estas respostas o
    // contrato UI-01 bloqueia a tela com "Dados indisponiveis agora" — que e
    // o comportamento certo do produto diante de 503, nao o estado a auditar.
    "/api/modifier-groups": [qualityModifierGroup],
    "/api/channel-orders/awaiting": {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: now,
      summary: {
        total: 0,
        oldestCreatedAt: null,
        overdueCount: 0,
        overdueAfterSeconds: 300,
      },
    },
    "/api/brain/state": operationalBrainState,
    "/api/brain/initiative": {
      config: {
        version: 1,
        enabled: false,
        minPriority: 3,
        maxPerHour: 2,
        quietHours: [],
        mutedCategories: [],
      },
      nudges: [],
    },
    // UI-01 fez o salao agregar as fontes da Sinapse num aviso honesto de
    // estado remoto: com estes endpoints em 503 o aviso terminal roubava
    // ~67px do mapa DEPOIS do primeiro uso, o fit re-ajustava o zoom e o
    // contrato de "translacao minima na selecao" reprovava por consequencia.
    "/api/assistant/briefing": {
      decisionId: "quality-briefing-decision",
      riskLevel: "NORMAL",
      generatedAt: now,
      source: "deterministic",
      engine: {
        configured: false,
        reasonCode: null,
        reasonShort: null,
        reason: null,
        fix: null,
        since: null,
      },
      evidenceCount: 0,
      recommendations: [],
      refused: [],
      refusedAll: false,
    },
    "/api/assistant/learning": {
      windowDays: 14,
      decisions: 0,
      feedbacks: 0,
      memorySize: 0,
      kinds: [],
      recentNotes: [],
      lastAdjustments: [],
      resolution: {
        observed: 0,
        resolved: 0,
        rate: null,
        avgMinutes: null,
        byKind: {},
      },
    },
    "/api/assistant/eval": {
      total: 0,
      accepted: 0,
      rejected: 0,
      ignored: 0,
      acceptanceRate: null,
      resolution: {
        observed: 0,
        resolved: 0,
        rate: null,
        avgMinutes: null,
        byKind: {},
      },
    },
    "/api/assistant/recommendations": [],
    // A Sinapse nova pergunta, antes da primeira pergunta, o que pode oferecer
    // (pesquisa na web, pensar mais a fundo): o inicio desenha os dois botoes.
    "/api/assistant/chat/capabilities": { webSearch: true, deepThinking: true },
    "/api/brain/profile": null,
    "/api/brain/forecast": null,
    "/api/orders": { data: [], total: 0, page: 1, limit: 50 },
    __integrationOrders: integrationOrdersFixture,
    "/api/feature-flags/effective": {
      flags: {
        AI_LLM_ENABLED: false,
        AI_CONVERSATIONS_V2_ENABLED: false,
        AI_CONTEXTUAL_DRAWER_ENABLED: false,
        INTEGRATION_HUB_V2_ENABLED: true,
        HELP_CENTER_ENABLED: true,
      },
      // Producao responde flags + releaseCapabilities (feature-flags.service
      // getEffective). Sem o segundo campo o cliente fecha AI_MODE/DELIVERY/
      // INTEGRATION_WRITES (fail-closed correto do produto) e o gate passa a
      // auditar TRES cartoes de acesso negado no lugar das telas reais.
      releaseCapabilities: {
        PUBLIC_STOREFRONT: false,
        PUBLIC_PICKUP: false,
        PUBLIC_DELIVERY: false,
        PUBLIC_PIX_ONLINE: false,
        PUBLIC_CARD_ONLINE: false,
        PUBLIC_VOUCHER_ON_DELIVERY: false,
        AI_MODE: "read-only",
        IFOOD_ENABLED: false,
        INTEGRATION_WRITES_ENABLED: true,
        IMPERSONATION_ENABLED: false,
        SELF_SERVICE_ONBOARDING: false,
        DELIVERY_ENABLED: true,
        PUBLIC_COUPON: false,
        PUBLIC_ADDRESS_MAP: false,
      },
    },
    "/api/webhook-endpoints": [],
    "/api/partner-applications": [],
    "/api/bills": {
      data: qualityBills,
      total: qualityBills.length,
      page: 1,
      limit: 30,
    },
    "/api/bills/outstanding": qualityBillsOutstanding,
    /*
     * A tela seleciona sozinha a primeira da fila quando nada esta escolhido, e
     * o detalhe e consultado por id. Sem esta chave o painel da direita cairia
     * no estado de falha — e, pior, `billingAuthorityKnown` ficaria falso e
     * desligaria todo botao financeiro na linha de base.
     */
    "/api/bills/quality-bill-a1b2c3": {
      ...qualityBills[0],
      items: [
        {
          id: "quality-bill-item-1",
          billId: "quality-bill-a1b2c3",
          orderItemId: "quality-bill-order-item-1",
          quantity: 2,
          unitPriceCents: 4_500,
          totalCents: 9_000,
          orderItem: {
            id: "quality-bill-order-item-1",
            quantity: 2,
            product: { id: "quality-product-1", name: "Picanha na chapa" },
            modifiers: [],
          },
        },
        {
          id: "quality-bill-item-2",
          billId: "quality-bill-a1b2c3",
          orderItemId: "quality-bill-order-item-2",
          quantity: 1,
          unitPriceCents: 3_000,
          totalCents: 3_000,
          orderItem: {
            id: "quality-bill-order-item-2",
            quantity: 1,
            product: { id: "quality-product-2", name: "Suco de caju" },
            modifiers: [],
          },
        },
      ],
      splits: [],
      paymentCharges: [],
    },
    "/api/cash-registers/current": null,
    "/api/cash-registers": { data: [], total: 0, page: 1, limit: 20 },
    "/api/cash-registers/unlinked-payments": {
      count: 0,
      amountCents: 0,
      records: [],
    },
    // Segregacao de caixa (748c147): o CashCenter soma pendencias e carteira
    // no kernel de estado remoto; um 503 aqui vira "falha honesta" e a tela
    // esconde o gatilho "Abrir caixa" que o gate audita.
    "/api/cash-registers/pending-bills": {
      count: 0,
      remainingCents: 0,
      bills: [],
    },
    "/api/cash-registers/wallet": {
      balanceCents: 0,
      heldCount: 0,
      byMethod: [],
      entries: [],
    },
    // As corridas no caixa (Entregas V3 6.4): com DELIVERY_ENABLED, o caixa
    // pergunta pelas corridas recolhidas que esperam o caixa. Sem pendente o
    // painel nao ocupa espaco — o estado auditado aqui e o do caixa vazio.
    "/api/delivery/finance/runs": {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: now,
      pendingCount: 0,
    },
    // DINHEIRO PRESO NO GATEWAY (`StuckChargesSection`, montado no caixa desde
    // 29/08/2026). Sem esta chave o fixture responde 503, e o `quiet` da secao
    // — que fica MUDO enquanto a consulta corre e FALA quando ela falha —
    // desenhava um bloco de 288px ACIMA da carteira 1,3s depois do primeiro
    // quadro (`retry: 1` com recuo de 1s em providers.tsx). O gate deixava de
    // medir a tela para medir uma CORRIDA: em duas execucoes identicas da
    // matriz, desktop:/app/cash saiu com 880 e com 1447 caracteres, 22 e 28
    // controles, CLS 0,0037 e 0,1491 (teto 0,1). Servida a rota com a leitura
    // VAZIA — que e o estado normal de um caixa sem cobranca travada — a secao
    // se cala de proposito e a rota volta a ser deterministica.
    // A payment panel first recovers existing terminal commands, even when
    // creation is switched off. This fixture has no outstanding commands.
    "/api/payments/terminal-charges/live": { charges: [], truncated: false },
    "/api/payments/terminals/orders/available": {
      branchReleased: false,
      terminals: [],
    },
    "/api/payments/charges": {
      data: [],
      total: 0,
      page: 1,
      limit: 25,
      summary: {
        byKind: {
          SETTLE_BLOCKED: 0,
          AMOUNT_UNVERIFIED: 0,
          REFUND_IN_FLIGHT: 0,
          REFUND_DEAD_LETTER: 0,
        },
      },
    },
    "/api/shifts/current": null,
    "/api/shifts": [],
    "/api/platform/tenants": [qualityTenant],
    "/api/platform/overview": {
      tenants: 1,
      users: 8,
      branches: 2,
      openSessions: 3,
      openRegisters: 1,
    },
    "/api/platform/background-jobs/dead-letter": [],
    // FALTA DE PROPOSITO, E ELA CUSTA COBERTURA — leia antes de "consertar".
    //
    // O posto de comando le `/dead-letter/summary` desde 30/08/2026 (faixa de
    // veredito + bloco de acao). Sem a chave o fixture responde 503, e a tela
    // tem DUAS verdades: durante ~1,3s (`retry: 1` com recuo de 1s em
    // providers.tsx) o veredito e `is-neutral` e o bloco de acao e um esqueleto
    // de 44px; assentada, a MESMA tela e `is-success` com um alerta e um botao
    // "Tentar novamente". A foto estrutural cai dentro dessa janela, entao
    // /platform e a gaveta de plano sao medidas CARREGANDO.
    //
    // Servir a rota (medido em 30/08/2026 com o retrato calmo:
    // `awaitingHumanGroups: 0`, `scanExhausted: true`) conserta isso e ACENDE
    // um defeito que estava escondido atras dela: em tablet-portrait o
    // /platform pula 0,147 de CLS (teto 0,1) quando o esqueleto da carteira
    // colapsa — `#pc-wallet` de 370px para 162px, arrastando `pc-grid`,
    // `pc-kpis` e o bloco de acao para cima. O pulo JA EXISTE hoje (medido
    // 0,189 sem a chave, 0,176 com ela); o que muda e o instante em que a
    // sonda amostra. Reprovar por CLS pula a avaliacao de baseline inteira
    // (ver `main`), o que voltaria a cegar o portao — entao a chave so entra
    // junto do conserto do esqueleto da carteira e do redimensionamento de
    // `pc-grid`, e essa dupla e decisao do dono.
    "/api/platform/tenants/quality-tenant": {
      ...qualityTenant,
      branches: [
        { id: "quality-branch", name: "Matriz" },
        { id: "quality-branch-two", name: "Unidade Centro" },
      ],
      users: [
        {
          id: "quality-manager",
          name: "Gestora Qualidade",
          email: "gestora@example.invalid",
          status: "ACTIVE",
          createdAt: "2026-06-01T12:00:00.000Z",
          roles: ["manager"],
        },
      ],
      stats: {
        users: 8,
        branches: 2,
        openSessions: 3,
        openRegisters: 1,
      },
    },
    "/api/platform/tenants/quality-tenant/commercial/subscription":
      commercialSubscription,
    "/api/platform/tenants/quality-tenant/commercial/usage": commercialUsage,
    "/api/platform/commercial/plans": [
      {
        id: "quality-plan",
        code: "FOUNDATION",
        name: "Foundation",
        description: "Plano controlado para operações em implantação.",
        isActive: true,
        createdAt: "2026-06-01T12:00:00.000Z",
        updatedAt: now,
        versions: [
          {
            id: "quality-plan-v1",
            planId: "quality-plan",
            version: 1,
            currency: "BRL",
            monthlyPriceCents: 49000,
            effectiveAt: "2026-06-01T12:00:00.000Z",
            retiredAt: null,
            createdAt: "2026-06-01T12:00:00.000Z",
            entitlements: [],
          },
        ],
      },
    ],
    "/api/integrations/providers": [
      {
        provider: "ifood",
        displayName: "iFood",
        contractVersion: 1,
        supportedVersions: [1],
        streams: ["channel-orders", "channel-events"],
        baselineStreams: ["channel-orders"],
        mode: "READ_ONLY",
        capabilities: [
          "orders",
          "store",
          "catalog",
          "reviews",
          "activity",
          "health",
          "settings",
        ],
        setupSchema: { version: 1, fields: [] },
      },
    ],
    "/api/integrations/ifood/onboarding": {
      managedCredentialsAvailable: true,
      clientId: "00000000-0000-4000-8000-000000000111",
    },
    "/api/integrations/connections": [
      {
        publicId: "quality-ifood",
        provider: "ifood",
        hasSecret: true,
        adapterVersion: 1,
        executionRevision: 7,
        reconciliationRevision: 3,
        displayName: "iFood Matriz",
        mode: "READ_ONLY",
        status: "ACTIVE",
        externalAccountRef: "merchant-quality",
        lastHealthAt: now,
        lastSuccessfulSyncAt: now,
        lastErrorCode: null,
        config: {
          commissionBps: 1200,
          commissionBpsIfoodDelivery: 2300,
          paymentFeeBps: 320,
          autoAcceptOrders: false,
        },
        createdAt: "2026-07-01T12:00:00.000Z",
        updatedAt: now,
      },
      {
        publicId: "quality-unknown",
        provider: "unknown-safe-provider",
        adapterVersion: 1,
        executionRevision: 1,
        reconciliationRevision: 1,
        displayName: "Adapter desconhecido",
        mode: "READ_ONLY",
        status: "ACTIVE",
        externalAccountRef: null,
        lastHealthAt: now,
        lastSuccessfulSyncAt: now,
        lastErrorCode: null,
        config: {},
        createdAt: "2026-07-01T12:00:00.000Z",
        updatedAt: now,
      },
    ],
    "/api/integrations/data-health": [
      {
        publicId: "quality-ifood",
        provider: "ifood",
        adapterVersion: 1,
        displayName: "iFood Matriz",
        status: "ACTIVE",
        records: 10000,
        openIssues: 2,
        lastSuccessfulSyncAt: now,
        lastErrorCode: null,
        lastRun: {
          id: "quality-run-latest",
          stream: "channel-orders",
          status: "SUCCEEDED",
          received: 50,
          persisted: 50,
          rejected: 0,
          errorCode: null,
          startedAt: "2026-07-14T11:59:40.000Z",
          finishedAt: now,
        },
        reconciliation: {
          status: "PASSED",
          assessmentId: "quality-assessment",
          evaluatedAt: now,
          totalExternalIdentities: 10000,
          reconciled: 9998,
          missing: 2,
          drifted: 0,
          coverage: 0.9998,
          fiscalTotal: 0,
          fiscalReconciled: 0,
          fiscalCoverage: 1,
          sampleSufficient: true,
          baselineRunId: "quality-run-baseline",
          baselineComplete: true,
          fiscalSampleSufficient: true,
          gatePassed: true,
        },
      },
      {
        publicId: "quality-unknown",
        provider: "unknown-safe-provider",
        adapterVersion: 1,
        displayName: "Adapter desconhecido",
        status: "ACTIVE",
        records: 10000,
        openIssues: 0,
        lastSuccessfulSyncAt: now,
        lastErrorCode: null,
        lastRun: null,
        reconciliation: null,
      },
    ],
    "/api/integrations/readiness": {
      items: [
        {
          key: "polling_recent",
          title: "Recebimento recente",
          status: "READY",
          detail: "Evento recebido no intervalo operacional.",
          owner: "SYSTEM",
          evidence: { lastSuccessfulSyncAt: now },
        },
        {
          key: "catalog_published",
          title: "Cardápio publicado",
          status: "ACTION_REQUIRED",
          detail: "Dois itens ainda precisam de mapeamento.",
          owner: "MERCHANT",
          evidence: { productsWithoutMapping: 2 },
        },
      ],
      readyCount: 1,
      totalCount: 2,
    },
    "/api/integrations/connections/quality-ifood/runs": {
      items: integrationRunsFixture,
      nextCursor: "fixture-pagination",
      hasMore: true,
      asOf: now,
    },
    "/api/integrations/connections/quality-ifood/reconciliation/issues": {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: now,
    },
    "/api/integrations/connections/quality-ifood/receipts": {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: now,
    },
    "/api/integrations/connections/quality-ifood/commands": {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: now,
    },
    "/api/orders/summary": {
      asOf: now,
      total: 0,
      byStatus: {},
      byOrigin: {},
      awaitingChannel: 0,
      lateCount: 0,
    },
    __integrationOrdersSummary: {
      asOf: now,
      total: integrationOrdersFixture.length,
      byStatus: { READY: 19, IN_PREPARATION: 38 },
      byOrigin: { IFOOD: integrationOrdersFixture.length },
      awaitingChannel: 3,
      lateCount: 2,
    },
    "/api/impact/cockpit": {
      generatedAt: now,
      tenantId: "quality-tenant",
      branchId: "quality-branch",
      timezone: "America/Sao_Paulo",
      window: {
        from: "2026-07-08",
        to: "2026-07-14",
        days: 7,
        startAt: "2026-07-08T03:00:00.000Z",
        endExclusiveAt: "2026-07-15T03:00:00.000Z",
      },
      baselineWindow: {
        from: "2026-07-01",
        to: "2026-07-07",
        days: 7,
        startAt: "2026-07-01T03:00:00.000Z",
        endExclusiveAt: "2026-07-08T03:00:00.000Z",
      },
      dataCoverage: {
        currentEndExclusiveAt: "2026-07-14T12:00:00.000Z",
        baselineEndExclusiveAt: "2026-07-07T12:00:00.000Z",
        isCurrentPartial: true,
        comparisonBasis: "MATCHED_ELAPSED_TIME",
      },
      semantics: {
        impactLabel: "ESTIMATE_AND_OBSERVATIONAL_ASSOCIATION",
        causalClaim: false,
        note: "Estimativa e associacao observacional para auditoria visual.",
      },
      summary: {
        improved: 1,
        worsened: 0,
        stable: 0,
        insufficient: 0,
        averageQualityScore: 88,
      },
      metrics: [
        {
          key: "production_delay_rate",
          label: "Atraso de producao",
          definition: "Prazos operacionais violados sobre prazos vencidos.",
          value: 8.5,
          unit: "percent",
          lowerIsBetter: true,
          numerator: 17,
          denominator: 200,
          sampleSize: 200,
          coverage: 1,
          quality: { grade: "EXCELLENT", score: 88, issues: [] },
          formulaVersion: "production_delay_rate.v1",
          attributionMethod: "OBSERVATIONAL",
          baseline: { value: 10.2, from: "2026-07-01", to: "2026-07-07" },
          comparison: {
            absoluteDelta: -1.7,
            relativeDeltaPercent: -16.67,
            direction: "IMPROVED",
          },
          evidence: { deadlines: 200 },
          breakdown: [],
        },
      ],
    },
  };
  // A Visão geral ainda usa o overview completo. O mapa e os badges do shell
  // agora têm leituras próprias; todos partem dos mesmos dados visuais para
  // não transformar a troca de endpoint em uma troca de cenário do gate.
  const deliveryOverviewFixture = fixtures["/api/delivery/overview"];
  fixtures["/api/delivery/map-snapshot"] = deliveryOverviewFixture;
  fixtures["/api/delivery/summary"] = {
    stats: deliveryOverviewFixture.stats,
    lateCount: deliveryOverviewFixture.intel.late.length,
  };
  // Sinapse Chegada em OBSERVE (26/09/2026): o servidor calcula e registra, mas
  // nao sugere — a doca nao desenha cartao e a cozinha nao ve dica. E o modo
  // padrao do produto; o gate mede a tela como ela nasce. Sem estas duas
  // respostas as rotas caiam no fixture generico e a doca mostrava um erro.
  const sinapseNow = "2026-09-26T12:00:00.000Z";
  fixtures["/api/delivery/sinapse/departures"] = {
    mode: "OBSERVE",
    basedOnNow: sinapseNow,
    computedAt: sinapseNow,
    expiresAt: "2026-09-26T12:02:00.000Z",
    decisionId: null,
    plan: null,
    suggestion: null,
    stops: [],
    missing: [],
  };
  fixtures["/api/kitchen/departure-hints"] = {
    basedOnNow: sinapseNow,
    expiresAt: "2026-09-26T12:02:00.000Z",
    hints: [],
  };
  // O relogio do pronto (`GET /kitchen/ready-clock`, pronto pelo tempo): a
  // hora do servidor e o modo da filial, lidos do MESMO fixture de
  // `/api/settings/branch`. Sem ele a resposta caia no fixture generico e a
  // Tela de Tudo e a cozinha mediam o modo de antes por erro.
  const branchFixture = fixtures["/api/settings/branch"];
  fixtures["/api/kitchen/ready-clock"] = {
    serverNow: now,
    authority: branchFixture.readyAuthority,
    counterOnClock: branchFixture.readyClockCounter,
    overdueAlert: branchFixture.readyOverdueAlert,
    lateAfterMinutes: branchFixture.lateOrderThresholdMinutes,
    prepMinutes: {
      min: branchFixture.publicStorePrepMinutesMin,
      max: branchFixture.publicStorePrepMinutesMax,
    },
    deliveryExtraMinutes: branchFixture.publicDeliveryExtraMinutes,
    snoozeMinutes: 5,
    snoozeUndoWindowMs: 15_000,
  };
  const serialized = JSON.stringify(fixtures);
  const serializedStorefront = JSON.stringify(storefrontQualityFixtureVariants());
  const serializedWaiter = JSON.stringify(waiterFixtures);
  return `
    (() => {
      // These successful API fixtures model an online restaurant. A runner
      // isolated with Docker --network none otherwise reports onLine=false,
      // correctly making the real app inert and preventing sale confirmation.
      // This changes only the fixture signal, not the runner's network access.
      // Configurable so a dedicated offline scenario can still replace it.
      if (typeof navigator !== "undefined") {
        Object.defineProperty(navigator, "onLine", {
          configurable: true,
          value: true,
        });
      }
      const fixtures = ${serialized};
      // A LOJA PUBLICA DA ABA DE CONFIGURACOES (caso settings-storefront,
      // SPEC §11). Inerte por padrao: so responde quando a passada da aba
      // escolhe uma variante em sessionStorage (pronta, primeira vez, cupons
      // desligados). Assim o caso /app/settings de sempre, o smoke do Firefox
      // e o da jornada continuam vendo exatamente as fixtures de antes.
      const storefrontVariants = ${serializedStorefront};
      const waiterFixtures = ${serializedWaiter};
      const waiterRoute = globalThis.location.pathname.startsWith("/waiter/");
      const activeFixtures = waiterRoute ? waiterFixtures : fixtures;
      fixtures["/api/auth/me"].isSuperAdmin = globalThis.location.pathname.startsWith("/platform");
      // MESAS DE SOBRA (order-table-step, revisao da Mesa 52): em Pedidos
      // abaixo de 1366 px, GET /api/tables traz 40 mesas DESDE O CARREGAMENTO.
      // Nao da para ligar so na aba Mesa: o painel ja le as mesas ao abrir
      // qualquer rota (o selo de cobranca do OperationalDashboard), e o relogio
      // congelado da fixture mantem essa primeira lista fresca para a aba. A
      // regra mora so aqui (a passada da Mesa le este mesmo valor) e vale so
      // nesta pagina: nada vaza para o caso seguinte.
      Object.defineProperty(globalThis, "__restaurantOsQualityManyTables", {
        configurable: true,
        get: () => globalThis.location.pathname === "/app/orders" && globalThis.innerWidth < 1366,
      });
      // NAO semeie \`ros-waiter-table-filter\` aqui. A chave existiu enquanto a
      // sonda de /waiter/tables lia esse nome LITERAL; a tela passou a escopar a
      // chave por tenant/filial/usuario e a sonda passou a varrer o PREFIXO
      // (browserInteractionAudit). A semente virou entao um chamariz: duas
      // chaves casam com o prefixo, a ordem de \`sessionStorage.key(i)\` nao e
      // especificada, e o valor semeado e justamente "all" — o valor que uma das
      // assercoes procura. Ler a semente e afirmar sobre uma escolha que o app
      // nunca fez. Sem ela, a varredura encontra exatamente a chave que a tela
      // mantem.
      if (globalThis.location.pathname === "/waiter/tables/quality-waiter-table-6/checkout") {
        // Exercise a real handoff from OPEN, even for an owner with finance grants.
        waiterFixtures["/api/auth/me"].roles = ["owner", "waiter"];
        waiterFixtures["/api/auth/me"].permissions.push("bill.close", "bill.payment.register");
        for (const [path, value] of Object.entries(waiterFixtures)) {
          if (path === "/api/bills/session/quality-waiter-session-6") value.status = "OPEN";
          if (path === "/api/table-sessions/quality-waiter-session-6" && value.bill) value.bill.status = "OPEN";
        }
        const table = waiterFixtures["/api/tables"].find((row) => row.id === "quality-waiter-table-6");
        table.status = "OCCUPIED";
        for (const session of table.sessions ?? []) if (session.bill) session.bill.status = "OPEN";
      }
      const waiterAudit = {
        scenarioCount: waiterFixtures["/api/tables"].length,
        requests: [],
      };
      const qualityAudit = { requests: [], cursorResponses: [] };
      let qualityOrdersSnapshot = null;
      let qualityOrderInserted = false;
      let qualityFeatureFlagStatus = null;
      globalThis.__waiterQuality = waiterAudit;
      globalThis.__restaurantOsQuality = qualityAudit;
      const nativeFetch = globalThis.fetch.bind(globalThis);
      const jsonResponse = (payload, status = 200) =>
        Promise.resolve(new Response(JSON.stringify(payload), {
          status,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        }));
      const waiterSessions = () =>
        Object.entries(waiterFixtures)
          .filter(([path, candidate]) =>
            path.startsWith("/api/table-sessions/quality-waiter-session-") &&
            candidate &&
            !Array.isArray(candidate),
          )
          .map(([, candidate]) => candidate);
      const findWaiterOrder = (orderId) => {
        for (const session of waiterSessions()) {
          const order = session.orders?.find((candidate) => candidate.id === orderId);
          if (order) return { session, order };
        }
        return null;
      };
      globalThis.fetch = (input, init = {}) => {
        const raw = typeof input === "string" ? input : input.url;
        const url = new URL(raw, globalThis.location.href);
        if (url.origin !== globalThis.location.origin || !url.pathname.startsWith("/api/")) {
          return nativeFetch(input, init);
        }
        const method = String(init.method || "GET").toUpperCase();
        let body = null;
        if (typeof init.body === "string" && init.body.length > 0) {
          try { body = JSON.parse(init.body); } catch { body = init.body; }
        }
        const auditRequest = {
          method,
          path: url.pathname,
          search: url.search,
          body,
          status: null,
          ok: null,
        };
        qualityAudit.requests.push(auditRequest);
        if (waiterRoute) waiterAudit.requests.push(auditRequest);
        const respond = (payload, status = 200) => {
          auditRequest.status = status;
          auditRequest.ok = status >= 200 && status < 300;
          return jsonResponse(payload, status);
        };
        if (
          method === "GET" &&
          url.pathname === "/api/feature-flags/effective" &&
          globalThis.location.hash.startsWith("#quality-legacy-pending-")
        ) {
          const payload = {
            flags: {
              AI_LLM_ENABLED: false,
              AI_CONVERSATIONS_V2_ENABLED: false,
              AI_CONTEXTUAL_DRAWER_ENABLED: false,
              INTEGRATION_HUB_V2_ENABLED: false,
              HELP_CENTER_ENABLED: false,
            },
            // A capability exata permite exercitar a operacao LEGADA quando
            // o Hub v2 esta resolvido como false. Uma resposta de flags com
            // erro nao pode concede-la, embora settings.manage permita setup.
            releaseCapabilities: { INTEGRATION_WRITES_ENABLED: true },
          };
          if (qualityFeatureFlagStatus !== null) {
            return respond(payload, qualityFeatureFlagStatus);
          }
          return new Promise((resolve) => {
            globalThis.__resolveQualityFeatureFlags = (status = 200) => {
              qualityFeatureFlagStatus = status;
              resolve(respond(payload, status));
              globalThis.__resolveQualityFeatureFlags = null;
            };
          });
        }
        const storefrontVariant = (() => {
          try {
            return globalThis.sessionStorage.getItem("ros-quality-storefront");
          } catch {
            return null;
          }
        })();
        const storefrontFixtures = storefrontVariant
          ? storefrontVariants[storefrontVariant]
          : null;
        if (storefrontFixtures && method === "GET") {
          if (storefrontFixtures[url.pathname] !== undefined) {
            return respond(storefrontFixtures[url.pathname]);
          }
          if (
            url.pathname.startsWith("/api/v1/storefront/coupons/") &&
            url.pathname.endsWith("/refusals")
          ) {
            return respond(storefrontFixtures.__refusals);
          }
          if (url.pathname.startsWith("/api/public/v1/s/")) {
            return respond(storefrontFixtures.__published, storefrontFixtures.__published ? 200 : 404);
          }
        }
        if (storefrontFixtures && method !== "GET" && url.pathname.startsWith("/api/v1/storefront/")) {
          // A passada da aba so LE: nenhum clique dela grava. Um PUT aqui e
          // defeito da passada (ou da tela), e responde como recusa visivel.
          return respond({ code: "QUALITY_STOREFRONT_READ_ONLY", message: "A passada da aba nao grava." }, 409);
        }
        // MESAS DE SOBRA (order-table-step, revisao da Mesa 52). So em Pedidos
        // abaixo de 1366 px (a regra fica no comeco deste roteiro) e so em GET
        // /api/tables. A fixture operationalTables compartilhada (salao, telas
        // operacionais e as linhas de base delas) fica como esta; as 32 de
        // sobra sao livres, com ids proprios, so para a grade do Novo pedido
        // passar pelo filtro (mais de 16 mesas) e por varias paginas. (Este
        // trecho vive dentro de um modelo de texto: sem crase nem interpolacao.)
        if (
          method === "GET" &&
          url.pathname === "/api/tables" &&
          !waiterRoute &&
          globalThis.__restaurantOsQualityManyTables === true &&
          Array.isArray(fixtures["/api/tables"])
        ) {
          const base = fixtures["/api/tables"];
          const template = base.find((table) => !table.currentSessionId) || base[0];
          const extra = Array.from({ length: Math.max(0, 40 - base.length) }, (_, index) => {
            const number = base.length + index + 1;
            const code = String(number).padStart(2, "0");
            return Object.assign({}, template, {
              id: "quality-extra-table-" + code,
              code: code,
              name: "Mesa " + code,
              status: "AVAILABLE",
              currentSessionId: null,
              sortOrder: number,
              sessions: [],
            });
          });
          return respond(base.concat(extra));
        }
        const value = activeFixtures[url.pathname];
        if (
          method === "GET" &&
          url.pathname === "/api/delivery/map-snapshot" &&
          value
        ) {
          const includeReturned = url.searchParams.get("includeReturned");
          if (
            includeReturned !== null &&
            includeReturned !== "true" &&
            includeReturned !== "false"
          ) {
            return respond({
              statusCode: 400,
              error: "Bad Request",
              message: ["includeReturned must be one of the following values: true, false"],
            }, 400);
          }
          return respond({
            ...value,
            deliveries: value.deliveries
              .filter((delivery) =>
                includeReturned === "true" ||
                delivery.status !== "DELIVERED" ||
                !delivery.returnedAt,
              )
              .map((delivery) =>
                delivery.status === "DELIVERED" && delivery.returnedAt
                  ? { ...delivery, routeGeometry: null }
                  : delivery,
              ),
          });
        }
        if (
          method === "GET" &&
          url.pathname === "/api/orders/summary" &&
          url.searchParams.has("connectionPublicId") &&
          activeFixtures.__integrationOrdersSummary
        ) {
          return respond(activeFixtures.__integrationOrdersSummary);
        }
        if (
          method === "GET" &&
          url.pathname === "/api/orders" &&
          url.searchParams.get("pagination") === "cursor" &&
          value &&
          Array.isArray(value.data)
        ) {
          const limit = Math.max(
            1,
            Math.min(100, Number(url.searchParams.get("limit") ?? 25)),
          );
          const rawCursor = url.searchParams.get("cursor");
          const offset = rawCursor
            ? Number.parseInt(rawCursor.split(":").at(-1) ?? "0", 10)
            : 0;
          const sourceRows = url.searchParams.has("connectionPublicId")
            ? (activeFixtures.__integrationOrders ?? [])
            : value.data;
          if (!rawCursor || !qualityOrdersSnapshot) {
            qualityOrdersSnapshot = sourceRows.slice();
          }
          const snapshot = qualityOrdersSnapshot;
          const items = snapshot.slice(offset, offset + limit);
          const nextOffset = offset + items.length;
          const nextCursor =
            nextOffset < snapshot.length
              ? "quality-orders:" + nextOffset
              : null;
          qualityAudit.cursorResponses.push({
            path: url.pathname,
            cursor: rawCursor,
            ids: items.map((item) => item.id),
            asOf: "2026-07-14T12:00:00.000Z",
          });
          if (!rawCursor && !qualityOrderInserted) {
            qualityOrderInserted = true;
            sourceRows.unshift({
              ...sourceRows[0],
              id: "quality-integration-order-inserted-after-snapshot",
              code: "QNEW",
              createdAt: "2026-07-14T12:00:30.000Z",
            });
          }
          return respond({
            items,
            nextCursor,
            hasMore: nextCursor !== null,
            asOf: "2026-07-14T12:00:00.000Z",
          });
        }
        if (
          method === "GET" &&
          url.searchParams.get("pagination") === "cursor" &&
          value &&
          Array.isArray(value.items)
        ) {
          const limit = Math.max(
            1,
            Math.min(100, Number(url.searchParams.get("limit") ?? 25)),
          );
          const rawCursor = url.searchParams.get("cursor");
          const offset = rawCursor
            ? Number.parseInt(rawCursor.split(":").at(-1) ?? "0", 10)
            : 0;
          const items = value.items.slice(offset, offset + limit);
          const nextOffset = offset + items.length;
          const nextCursor =
            nextOffset < value.items.length
              ? "quality-page:" + nextOffset
              : null;
          const asOf = value.asOf ?? "2026-07-14T12:00:00.000Z";
          qualityAudit.cursorResponses.push({
            path: url.pathname,
            cursor: rawCursor,
            ids: items.map((item) => item.id),
            asOf,
          });
          return respond({
            ...value,
            items,
            nextCursor,
            hasMore: nextCursor !== null,
            asOf,
          });
        }
        if (method === "GET" && value !== undefined) {
          return respond(value);
        }
        const segments = url.pathname.split("/");
        if (
          waiterRoute &&
          method === "POST" &&
          segments.length === 5 &&
          segments[2] === "orders" &&
          segments[4] === "items"
        ) {
          const match = findWaiterOrder(segments[3]);
          const product = waiterFixtures["/api/products"].find(
            (candidate) => candidate.id === body?.productId,
          );
          if (match && product) {
            const quantity = Math.max(1, Number(body?.quantity ?? 1));
            const item = {
              id: "quality-waiter-item-added-" + (match.order.items.length + 1),
              orderId: match.order.id,
              productId: product.id,
              quantity,
              unitPriceCents: product.priceCents,
              totalCents: product.priceCents * quantity,
              status: "DRAFT",
              notes: body?.notes ?? null,
              createdAt: new Date().toISOString(),
              product,
              modifiers: [],
              kitchenTicketItems: [],
            };
            match.order.items.push(item);
            match.order.updatedAt = item.createdAt;
            return respond(match.order);
          }
        }
        if (
          waiterRoute &&
          method === "PATCH" &&
          segments.length === 5 &&
          segments[2] === "orders" &&
          segments[4] === "send"
        ) {
          const match = findWaiterOrder(segments[3]);
          if (match) {
            match.order.status = "SENT";
            match.order.sentAt = new Date().toISOString();
            match.order.updatedAt = match.order.sentAt;
            for (const item of match.order.items) {
              if (item.status === "DRAFT") item.status = "PENDING";
            }
            return respond(match.order);
          }
        }
        if (
          waiterRoute &&
          method === "PATCH" &&
          segments.length === 7 &&
          segments[2] === "table-sessions" &&
          segments[4] === "tickets" &&
          segments[6] === "deliver"
        ) {
          const session = waiterSessions().find(
            (candidate) => candidate.id === segments[3],
          );
          const order = session?.orders?.find((candidate) =>
            candidate.kitchenTickets?.some(
              (ticket) => ticket.id === segments[5],
            ),
          );
          const ticket = order?.kitchenTickets?.find(
            (candidate) => candidate.id === segments[5],
          );
          if (order && ticket) {
            const deliveredAt = new Date().toISOString();
            ticket.status = "DELIVERED";
            ticket.updatedAt = deliveredAt;
            order.updatedAt = deliveredAt;
            for (const item of order.items ?? []) {
              if (item.status === "READY") item.status = "DELIVERED";
            }
            return respond(ticket);
          }
        }
        if (
          waiterRoute && method === "PATCH" && segments.length === 5 &&
          segments[2] === "bills" && segments[4] === "request-payment"
        ) {
          const billId = segments[3];
          let updatedBill = null;
          const requestBill = (bill) => {
            if (!bill || bill.id !== billId) return;
            bill.status = "PAYMENT_REQUESTED";
            bill.updatedAt = new Date().toISOString();
            updatedBill = bill;
          };
          for (const session of waiterSessions()) requestBill(session.bill);
          for (const table of waiterFixtures["/api/tables"]) {
            for (const session of table.sessions ?? []) {
              if (session.bill?.id === billId) table.status = "WAITING_PAYMENT";
              requestBill(session.bill);
            }
          }
          for (const [path, candidate] of Object.entries(waiterFixtures)) {
            if (path.startsWith("/api/bills/session/")) requestBill(candidate);
          }
          if (updatedBill) {
            const session = waiterSessions().find((row) => row.bill?.id === billId);
            waiterAudit.handoff = {
              billStatus: updatedBill.status,
              totalCents: updatedBill.totalCents,
              paidCents: updatedBill.paidCents,
              sessionStatus: session?.status,
            };
            return respond(updatedBill);
          }
        }
        if (waiterRoute && method !== "GET" && (
          segments[2] === "payments" ||
          (segments[2] === "bills" && ["payments", "close", "split"].includes(segments[4]))
        )) return respond({ message: "Cashier authority required" }, 403);
        return respond({
          code: "QUALITY_FIXTURE_NOT_IMPLEMENTED",
          message: "Endpoint fora do fixture deterministico do gate.",
        }, 503);
      };
    })();
  `;

  function onboardingStep(
    key,
    label,
    sortOrder,
    status,
    required = true,
    blockedReason = null,
  ) {
    const completed = status === "COMPLETED";
    return {
      id: `quality-step-${sortOrder}`,
      key,
      label,
      status,
      required,
      sortOrder,
      evidence: completed
        ? { source: "quality-fixture", reference: key }
        : null,
      blockedReason,
      completedAt: completed ? now : null,
      completedBy: completed ? "quality-user" : null,
      createdAt: "2026-07-08T12:00:00.000Z",
      updatedAt: now,
    };
  }
}

async function auditKeyboardFocus(cdp) {
  await evaluate(cdp, () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    document.body.tabIndex = -1;
    document.body.focus();
  });

  for (let attempt = 0; attempt < 8; attempt += 1) {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    const state = await evaluate(cdp, () => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement) || element === document.body) {
        return { interactive: false, visible: false, selector: null };
      }
      let indicator = element;
      let indicatorVisible = false;
      for (let depth = 0; indicator && depth < 4; depth += 1) {
        const style = getComputedStyle(indicator);
        const outlineVisible =
          style.outlineStyle !== "none" &&
          Number.parseFloat(style.outlineWidth) > 0;
        const shadowVisible = style.boxShadow !== "none";
        if (outlineVisible || shadowVisible) {
          indicatorVisible = true;
          break;
        }
        indicator = indicator.parentElement;
      }
      return {
        interactive: element.matches(
          'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
        ),
        visible: indicatorVisible,
        selector: element.id
          ? `#${element.id}`
          : `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`,
      };
    });
    if (state.interactive) {
      return {
        reachedInteractiveControl: true,
        visibleIndicator: state.visible,
        selector: state.selector,
      };
    }
  }
  return { reachedInteractiveControl: false, visibleIndicator: false };
}

/**
 * Espera a tela PARAR de mudar antes de fotografar a estrutura.
 *
 * `installDeterministicVisualMode` congela animacao, fonte e imagem — mas nao
 * congela o RELOGIO, e as telas do garcom recalculam tempo decorrido e gravidade
 * a cada tique de 30s (`useWaiterClock`). Com uma espera fixa, o tique caia ora
 * antes ora depois da foto: duas execucoes identicas do gate produziam conjuntos
 * de falhas DIFERENTES, com um botao a mais ou a menos deslocando todos os
 * indices dos ancoras. Baseline que reprova aleatoriamente e pior que baseline
 * vermelha — ela ensina quem mexe a rodar de novo ate passar.
 *
 * A impressao digital e barata de proposito (contagem de interativos + volume de
 * texto + retangulo do elemento de prontidao): ela detecta exatamente o tipo de
 * mudanca que desloca a captura, sem custar uma varredura completa por amostra.
 */
async function waitForStableStructure(cdp, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs;
  let previous = null;
  for (;;) {
    const current = await evaluate(cdp, browserStructureFingerprint);
    if (previous !== null && current === previous) return;
    previous = current;
    if (Date.now() >= deadline) return;
    await delay(200);
  }
}

function browserStructureFingerprint() {
  const visible = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.opacity !== "0" &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const interactive = [
    ...document.querySelectorAll(
      "a[href],button,input,select,textarea,summary,[role='button'],[role='link'],[tabindex]:not([tabindex='-1'])",
    ),
  ].filter(
    (element) =>
      visible(element) && !element.matches(":disabled, [aria-disabled='true']"),
  ).length;
  const text = (document.body?.innerText ?? "")
    .replace(/\s+/g, " ")
    .trim().length;
  return `${interactive}:${text}`;
}

async function installDeterministicVisualMode() {
  await document.fonts?.ready;
  await Promise.all(
    [...document.images].map(async (image) => {
      if (!image.complete) {
        await new Promise((resolvePromise) => {
          image.addEventListener("load", resolvePromise, { once: true });
          image.addEventListener("error", resolvePromise, { once: true });
        });
      }
      if (image.naturalWidth > 0 && typeof image.decode === "function") {
        await image.decode().catch(() => {});
      }
    }),
  );
  const style = document.createElement("style");
  style.dataset.restaurantQuality = "deterministic-visual-mode";
  style.textContent = `
    *, *::before, *::after {
      animation-delay: 0s !important;
      animation-duration: 0.001ms !important;
      animation-iteration-count: 1 !important;
      caret-color: transparent !important;
      scroll-behavior: auto !important;
      transition-delay: 0s !important;
      transition-duration: 0s !important;
    }
  `;
  document.head.append(style);
  window.scrollTo(0, 0);
  for (const element of document.querySelectorAll("main, [role='main']")) {
    element.scrollTop = 0;
    element.scrollLeft = 0;
  }
  await new Promise((resolvePromise) =>
    requestAnimationFrame(() => requestAnimationFrame(resolvePromise)),
  );
}

function browserVisualStructureAudit(readySelector) {
  const visible = (element) => {
    if (!(element instanceof Element)) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const ready = document.querySelector(readySelector);
  const main = document.querySelector("main, [role='main']");
  const interactiveSelector = [
    "a[href]",
    "button",
    "input",
    "select",
    "textarea",
    "summary",
    "[role='button']",
    "[role='link']",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");
  // Superficie AO VIVO nao entra na evidencia estrutural. O selo de conexao
  // muda de rotulo ("Sincronizando" -> "Offline") sem ninguem tocar em nada, e
  // com ele muda a largura: 184px viram 152px e TUDO o que vem depois anda 36px.
  // Como os ancoras sao comparados por indice, um selo que respira reprovava
  // rotas inteiras que ninguem alterou — e reprovava DIFERENTE a cada execucao.
  // O volume de texto dessas superficies ja era descontado aqui embaixo
  // (`volatileTextLength`); faltava a lista de ancoras honrar a mesma marcacao.
  const volatileSelector =
    ".ds-realtime, .alerts-bell, [data-visual-volatile='true']";
  const isVolatile = (element) => element.closest(volatileSelector) !== null;
  const interactive = [
    ...document.querySelectorAll(interactiveSelector),
  ].filter(
    (element) =>
      visible(element) &&
      !element.matches(":disabled, [aria-disabled='true']") &&
      !isVolatile(element),
  );
  const mainRect = main?.getBoundingClientRect();
  const visibleSections = [...document.querySelectorAll("section")].filter(
    visible,
  );
  const visibleDialogs = [
    ...document.querySelectorAll(
      "dialog, [role='dialog'], [role='alertdialog']",
    ),
  ].filter(visible);
  const visibleLandmarks = [
    ...document.querySelectorAll(
      "main, nav, aside, header, footer, [role='main'], [role='navigation'], [role='complementary']",
    ),
  ].filter(visible);
  const fatalSelectors = [
    "vite-error-overlay",
    "#webpack-dev-server-client-overlay",
    "[data-error-boundary]",
    ".error-boundary",
  ];
  const fatalSelector = fatalSelectors.find((selector) => {
    const element = document.querySelector(selector);
    return element && visible(element);
  });
  const bodyText = document.body?.innerText?.replace(/\s+/g, " ").trim() ?? "";
  const volatileTextLength = [
    ...document.querySelectorAll(
      ".ds-realtime, .alerts-bell, [data-visual-volatile='true']",
    ),
  ]
    .filter(visible)
    .map((element) => element.innerText?.replace(/\s+/g, " ").trim() ?? "")
    .join(" ").length;
  const fatalText = [
    "Unexpected Application Error!",
    "Application error: a client-side exception",
    "Minified React error #",
  ].find((text) => bodyText.includes(text));
  const h1Text = [...document.querySelectorAll("h1")]
    .filter(visible)
    .map((heading) => heading.textContent?.replace(/\s+/g, " ").trim() ?? "")
    .join(" | ");
  const readyRect = ready?.getBoundingClientRect();
  const runtimeErrors = [
    ...(globalThis.__restaurantQuality?.runtimeErrors ?? []),
  ].filter(
    (error, index, all) =>
      index ===
      all.findIndex(
        (candidate) =>
          candidate.kind === error.kind && candidate.message === error.message,
      ),
  );
  // Um alerta por identificador: o laço da sombra grita uma vez por quadro, e
  // a evidencia util e "aconteceu", nao quantas vezes coube na captura.
  const canvasAlerts = [
    ...(globalThis.__restaurantQuality?.canvasAlerts ?? []),
  ].filter(
    (alert, index, all) =>
      index === all.findIndex((candidate) => candidate.id === alert.id),
  );
  const quantize = (value) => Math.round(value / 4) * 4;
  const visualAnchors = [
    ...new Set([
      ready,
      main,
      ...visibleLandmarks,
      ...visibleSections,
      ...visibleDialogs,
      ...interactive,
    ]),
  ]
    .filter(visible)
    .slice(0, 48)
    .map((element) => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        tag: element.tagName.toLowerCase(),
        id: element.id || null,
        classes: [...element.classList].sort().slice(0, 5),
        rect4: {
          x: quantize(bounds.x),
          y: quantize(bounds.y),
          width: quantize(bounds.width),
          height: quantize(bounds.height),
        },
        backgroundColor: style.backgroundColor,
        color: style.color,
        borderColor: style.borderColor,
        borderRadius: style.borderRadius,
      };
    });

  return {
    readyVisible: Boolean(ready && visible(ready)),
    readyElement: ready
      ? {
          tag: ready.tagName.toLowerCase(),
          id: ready.id || null,
          classes: [...ready.classList].sort(),
          width: Math.round(readyRect?.width ?? 0),
          height: Math.round(readyRect?.height ?? 0),
        }
      : null,
    mainVisible: Boolean(main && visible(main)),
    mainRect: mainRect
      ? {
          width: Math.round(mainRect.width),
          height: Math.round(mainRect.height),
        }
      : null,
    h1Text,
    visibleTextLength: bodyText.length,
    volatileTextLength,
    visibleInteractiveCount: interactive.length,
    visibleSectionCount: visibleSections.length,
    visibleDialogCount: visibleDialogs.length,
    visibleLandmarkCount: visibleLandmarks.length,
    visualAnchors,
    runtimeErrors,
    canvasAlerts,
    fatalErrorSurface: fatalSelector ?? fatalText ?? null,
  };
}

function browserAccessibilityAudit(colorToolsFactory) {
  // Chromium computes color-mix in Oklab as well as sRGB. Let its own color
  // engine convert those colors; an unknown color must never become transparent.
  const convertedColors = new Map();
  let colorContext;
  const { parseColor, composite } = colorToolsFactory((value) => {
    if (convertedColors.has(value)) return convertedColors.get(value);
    if (!CSS.supports("color", value)) return null;
    if (!colorContext) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      colorContext = canvas.getContext("2d", { willReadFrequently: true });
    }
    if (!colorContext) return null;
    colorContext.clearRect(0, 0, 1, 1);
    colorContext.fillStyle = value;
    colorContext.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = colorContext.getImageData(0, 0, 1, 1).data;
    const color = { red, green, blue, alpha: alpha / 255 };
    convertedColors.set(value, color);
    return color;
  });
  const failures = [];
  const visible = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number.parseFloat(style.opacity) > 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const selector = (element) => {
    if (element.id) return `#${element.id}`;
    const classes = [...element.classList].slice(0, 3).join(".");
    const fieldIdentity =
      element.getAttribute("name") ||
      element.getAttribute("placeholder") ||
      element.getAttribute("type");
    const text = (element.textContent ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 28);
    return `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ""}${
      fieldIdentity ? `[field="${fieldIdentity.slice(0, 36)}"]` : ""
    }${text ? `[text="${text}"]` : ""}`;
  };
  const accessibleName = (element) => {
    const labelledBy = element.getAttribute("aria-labelledby");
    const referenced = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
      : "";
    return (
      element.getAttribute("aria-label") ||
      referenced ||
      element.getAttribute("alt") ||
      element.getAttribute("title") ||
      element.textContent ||
      ""
    ).trim();
  };

  if (!document.documentElement.lang.trim()) {
    failures.push("html element has no language");
  }
  if (!document.querySelector('meta[name="viewport"]')) {
    failures.push("viewport metadata is missing");
  }
  if (document.querySelectorAll("main").length !== 1) {
    failures.push("page must expose exactly one main landmark");
  }
  const h1Elements = [...document.querySelectorAll("h1")];
  if (h1Elements.length !== 1) {
    failures.push(
      `page must expose exactly one h1 (found ${h1Elements.length}: ${
        h1Elements.map((element) => selector(element)).join(", ") || "none"
      })`,
    );
  }

  const visualRoot = document.querySelector('[data-ui-version="2"]');
  if (visualRoot) {
    // A unica excecao e o veu da FOTO do Login V5 (`aria-hidden`, dentro da
    // cena decorativa) — a mesma, pelo mesmo motivo e com o mesmo seletor, de
    // scripts/check-web-design-contract.mjs. Superficie nenhuma entra aqui.
    const gradientElements = [...visualRoot.querySelectorAll("*")]
      .filter(
        (element) =>
          visible(element) &&
          !element.closest(".leaflet-container") &&
          !element.matches(".login-human-scene > .login-human-scene-grade") &&
          getComputedStyle(element).backgroundImage.includes("gradient("),
      )
      .slice(0, 8);
    if (gradientElements.length > 0) {
      failures.push(
        `visible gradients are forbidden: ${gradientElements
          .map((element) => selector(element))
          .join(", ")}`,
      );
    }
  }

  const ids = [...document.querySelectorAll("[id]")].map(
    (element) => element.id,
  );
  const duplicateIds = [
    ...new Set(ids.filter((id, index) => ids.indexOf(id) !== index)),
  ];
  if (duplicateIds.length > 0) {
    failures.push(`duplicate ids: ${duplicateIds.join(", ")}`);
  }

  for (const element of document.querySelectorAll(
    'button,a[href],[role="button"],[role="link"]',
  )) {
    if (visible(element) && !accessibleName(element)) {
      failures.push(
        `interactive control has no accessible name: ${selector(element)}`,
      );
    }
  }
  for (const element of document.querySelectorAll(
    'input:not([type="hidden"]),select,textarea',
  )) {
    if (
      visible(element) &&
      element.labels?.length === 0 &&
      !element.hasAttribute("aria-label") &&
      !element.hasAttribute("aria-labelledby") &&
      !element.hasAttribute("title")
    ) {
      failures.push(`form control has no label: ${selector(element)}`);
    }
  }
  for (const image of document.querySelectorAll("img")) {
    if (!image.hasAttribute("alt")) {
      failures.push(`image has no alt attribute: ${selector(image)}`);
    }
  }
  for (const element of document.querySelectorAll('[aria-hidden="true"]')) {
    // `inert` removes the whole subtree from sequential focus and the
    // accessibility tree. It is the correct companion for responsive drawers
    // that remain mounted while visually closed.
    if (element.closest("[inert]")) continue;
    if (
      element.matches(
        'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
      ) ||
      element.querySelector(
        'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
      )
    ) {
      failures.push(
        `aria-hidden subtree contains focusable content: ${selector(element)}`,
      );
    }
  }
  for (const element of document.querySelectorAll("[tabindex]")) {
    if (Number(element.getAttribute("tabindex")) > 0) {
      failures.push(
        `positive tabindex changes natural order: ${selector(element)}`,
      );
    }
  }

  if (navigator.maxTouchPoints > 0) {
    const undersizedTargets = [
      ...document.querySelectorAll(
        'button,input:not([type="hidden"]),select,textarea,[role="button"]',
      ),
    ]
      .filter((element) => {
        if (
          !visible(element) ||
          element.matches(":disabled, [aria-disabled='true']")
        ) {
          return false;
        }
        const targetRect = element.getBoundingClientRect();
        return targetRect.width < 24 || targetRect.height < 24;
      })
      .slice(0, 8);
    if (undersizedTargets.length > 0) {
      failures.push(
        `coarse-pointer targets below WCAG 24px minimum: ${undersizedTargets
          .map((element) => selector(element))
          .join(", ")}`,
      );
    }
  }

  const horizontalOverflow =
    document.documentElement.scrollWidth - window.innerWidth;
  if (horizontalOverflow > 2) {
    failures.push(`horizontal overflow is ${horizontalOverflow}px`);
  }

  const textElements = [...document.querySelectorAll("body *")]
    .filter(
      (element) =>
        visible(element) &&
        [...element.childNodes].some(
          (node) =>
            node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        ),
    )
    .slice(0, 300);
  for (const element of textElements) {
    const contrast = textContrast(element);
    if (contrast && contrast.ratio + 0.01 < contrast.required) {
      failures.push(
        `text contrast ${contrast.ratio.toFixed(2)}:1 below ${contrast.required}:1 at ${selector(element)} (foreground ${colorLabel(contrast.foreground)}, background ${colorLabel(contrast.background)})`,
      );
    }
  }

  return {
    finalUrl: location.href,
    failures: [...new Set(failures)].slice(0, 40),
  };

  function textContrast(element) {
    const style = getComputedStyle(element);
    if (style.backgroundImage !== "none") return null;
    const foreground = parseColor(style.color);
    if (!foreground) {
      failures.push(`unmeasured text color at ${selector(element)}: ${style.color}`);
      return null;
    }

    let current = element;
    let background = { red: 0, green: 0, blue: 0, alpha: 0 };
    while (current) {
      const currentStyle = getComputedStyle(current);
      if (currentStyle.backgroundImage !== "none") return null;
      const candidate = parseColor(currentStyle.backgroundColor);
      if (!candidate) {
        failures.push(`unmeasured background color at ${selector(current)}: ${currentStyle.backgroundColor}`);
        return null;
      }
      background = composite(background, candidate);
      if (background.alpha >= 1) break;
      current = current.parentElement;
    }
    background = composite(background, { red: 255, green: 255, blue: 255, alpha: 1 });

    const effectiveForeground = composite(foreground, background);
    const ratio = contrastRatio(effectiveForeground, background);
    const fontSize = Number.parseFloat(style.fontSize);
    const weight = Number.parseInt(style.fontWeight, 10) || 400;
    const large = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
    return {
      ratio,
      required: large ? 3 : 4.5,
      foreground: effectiveForeground,
      background,
    };
  }

  function colorLabel(color) {
    return `rgb(${Math.round(color.red)}, ${Math.round(color.green)}, ${Math.round(color.blue)})`;
  }

  function contrastRatio(first, second) {
    const firstLuminance = luminance(first);
    const secondLuminance = luminance(second);
    const lighter = Math.max(firstLuminance, secondLuminance);
    const darker = Math.min(firstLuminance, secondLuminance);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function luminance(color) {
    const channels = [color.red, color.green, color.blue].map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }
}

function browserPerformanceAudit() {
  const navigation = performance.getEntriesByType("navigation")[0];
  const resources = performance.getEntriesByType("resource");
  const quality = globalThis.__restaurantQuality ?? { cls: 0, lcp: 0 };
  const bytesFor = (type) =>
    resources
      .filter((entry) => !type || entry.initiatorType === type)
      .reduce(
        (total, entry) =>
          total + (entry.transferSize || entry.encodedBodySize || 0),
        0,
      );

  return {
    cumulativeLayoutShift: Number(quality.cls.toFixed(4)),
    layoutShiftDiagnostics: quality.layoutShiftDiagnostics ?? null,
    largestContentfulPaintMs: Math.round(
      quality.lcp || navigation?.loadEventEnd || 0,
    ),
    loadMs: Math.round(navigation?.loadEventEnd || 0),
    transferBytes: Math.round(bytesFor()),
    scriptTransferBytes: Math.round(bytesFor("script")),
    stylesheetTransferBytes: Math.round(bytesFor("link")),
    resourceCount: resources.length,
  };
}

class CdpClient {
  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolvePromise, reject) => {
      const timer = setTimeout(
        () => reject(new Error("CDP_WEBSOCKET_TIMEOUT")),
        10_000,
      );
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolvePromise();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP_WEBSOCKET_CONNECTION_FAILED"));
      });
    });
    return new CdpClient(socket);
  }

  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    // Rastro de rede para autopsia: pedido sem loadingFinished/loadingFailed
    // e a assinatura de um fetch pendurado que o Resource Timing nao mostra.
    this.networkTrace = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) {
        const { method, params } = message;
        if (method === "Network.requestWillBeSent") {
          this.networkTrace.set(params.requestId, {
            url: params.request.url,
            state: "sent",
          });
        } else if (method === "Network.responseReceived") {
          const entry = this.networkTrace.get(params.requestId);
          if (entry) entry.state = `response:${params.response.status}`;
        } else if (method === "Network.loadingFinished") {
          const entry = this.networkTrace.get(params.requestId);
          if (entry) entry.state = `finished(${entry.state})`;
        } else if (method === "Network.loadingFailed") {
          const entry = this.networkTrace.get(params.requestId);
          if (entry) {
            entry.state = `failed:${params.errorText}${params.blockedReason ? `:${params.blockedReason}` : ""}`;
          }
        }
        return;
      }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) {
        request.reject(
          new Error(`CDP_${request.method}: ${message.error.message}`),
        );
      } else {
        request.resolve(message.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { method, resolve: resolvePromise, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket.close();
  }
}

function launchBrowser({ debuggingPort, userDataDirectory }) {
  const executable = findBrowserExecutable();
  const args = [
    // Edge may relaunch and exit the original process before its CDP endpoint
    // is ready. Keep this isolated headless probe attached to its launcher.
    ...(process.platform === "win32" && /(?:^|[\\/])msedge\.exe$/i.test(executable)
      ? ["--edge-skip-compat-layer-relaunch"]
      : []),
    "--headless=new",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--disable-gpu",
    "--disable-sync",
    "--metrics-recording-only",
    "--no-first-run",
    "--no-sandbox",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${debuggingPort}`,
    `--user-data-dir=${userDataDirectory}`,
    "about:blank",
  ];
  return spawn(executable, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.EDGE_BIN,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  const pathDirectories = (process.env.PATH ?? "").split(delimiter);
  for (const candidate of candidates) {
    if (candidate.includes("/") || candidate.includes("\\")) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    for (const directory of pathDirectories) {
      const resolved = resolve(directory, candidate);
      if (existsSync(resolved)) return resolved;
    }
  }
  throw new Error(
    "HEADLESS_BROWSER_NOT_FOUND: configure CHROME_BIN com Chrome, Chromium ou Edge",
  );
}

async function evaluate(cdp, functionValue) {
  const argument = functionValue === browserAccessibilityAudit
    ? createBrowserColorTools.toString()
    : "";
  const response = await cdp.send("Runtime.evaluate", {
    expression: `(${functionValue.toString()})(${argument})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `BROWSER_EVALUATION_FAILED: ${response.exceptionDetails.text ?? "unknown"}`,
    );
  }
  return response.result.value;
}

async function browserOpenIntermediateVisualState(pathname) {
  if (pathname !== "/app/tables") {
    return { ready: false, reason: "unsupported-route" };
  }

  const settle = () =>
    new Promise((resolvePromise) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setTimeout(resolvePromise, 40)),
      ),
    );
  const isVisible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    return (
      bounds.width > 0 &&
      bounds.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0
    );
  };
  const waitFor = async (resolveValue, timeoutMs = 5_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = resolveValue();
      if (value) return value;
      await settle();
      await new Promise((resolvePromise) =>
        window.setTimeout(resolvePromise, 35),
      );
    }
    return null;
  };
  const rectangle = (element) => {
    if (!(element instanceof Element)) return null;
    const bounds = element.getBoundingClientRect();
    return {
      top: bounds.top,
      right: bounds.right,
      bottom: bounds.bottom,
      left: bounds.left,
      width: bounds.width,
      height: bounds.height,
    };
  };

  /*
   * ESTE RETRATO SE CHAMA "MESA LIVRE" — ENTAO ELE TEM DE ABRIR UMA MESA LIVRE.
   *
   * Ate 17/09/2026 ele pegava `primaryActions[0]`, verdade so enquanto o
   * diretorio listava por ordem de cadastro (a mesa 01 do fixture e AVAILABLE).
   * A fila do salao ordena por URGENCIA, entao a posicao 0 passou a ser a mesa
   * MAIS urgente — ocupada. O retrato continuava saindo, com o nome errado:
   * `<viewport>-tables-free-modal.png` mostrando uma comanda cheia. Uma
   * baseline gravada assim fixaria a mentira.
   *
   * Este bloco so roda em `--update-baseline`, e por isso escapou das duas
   * correcoes anteriores de escolha-por-posicao.
   */
  const primaryActions = await waitFor(() => {
    const candidates = [
      ...document.querySelectorAll(".tbl-row button.is-primary"),
    ].filter(isVisible);
    return candidates.length >= 2 ? candidates : null;
  });
  const opener = await waitFor(() => {
    const linha = document.querySelector('.tbl-row[data-band="free"]');
    const botao = linha?.querySelector("button.is-primary");
    return isVisible(botao) ? botao : null;
  });
  if (!(opener instanceof HTMLElement) || !primaryActions) {
    return { ready: false, reason: "free-table-action-missing" };
  }

  opener.focus({ preventScroll: true });
  /*
   * QUANTO CUSTA ABRIR A OPERACAO DE MESA.
   *
   * O dono relatou a tela como "lenta", e a rota em si nao e: `/app/floor`
   * mede LCP 400ms. O custo, se existe, esta no CLIQUE — e ate agora ninguem
   * media isso. Aqui ficam os dois numeros que separam "lento de verdade" de
   * "parece lento": o tempo ate o dialogo aparecer, e o TAMANHO do que ele
   * monta de uma vez (um modal que cria milhares de nos explica a sensacao de
   * travada mesmo quando o relogio marca pouco).
   */
  const abertura = performance.now();
  opener.click();
  const dialog = await waitFor(() => {
    const candidate = document.querySelector(
      ".table-operation-v2-shell .salon-modal.table-operation-v2",
    );
    return isVisible(candidate) ? candidate : null;
  });
  if (!(dialog instanceof HTMLElement)) {
    return { ready: false, reason: "free-table-modal-missing" };
  }
  const aberturaMs = Math.round(performance.now() - abertura);
  await settle();

  const style = getComputedStyle(dialog);
  return {
    ready: true,
    state: "free",
    openMs: aberturaMs,
    domNodes: dialog.querySelectorAll("*").length,
    scrollContainers: [...dialog.querySelectorAll("*")].filter((node) => {
      const overflow = getComputedStyle(node).overflowY;
      return overflow === "auto" || overflow === "scroll";
    }).length,
    modern: dialog.classList.contains("table-operation-v2"),
    dialogRect: rectangle(dialog),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    backgroundColor: style.backgroundColor,
    backgroundImage: style.backgroundImage,
    activeElementInside: dialog.contains(document.activeElement),
    pageDoesNotScroll:
      document.documentElement.scrollHeight <= window.innerHeight + 1,
  };
}

async function browserOpenOccupiedComandaVisualState(pathname) {
  if (pathname !== "/app/tables") {
    return { ready: false, reason: "unsupported-route" };
  }

  const settle = () =>
    new Promise((resolvePromise) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setTimeout(resolvePromise, 40)),
      ),
    );
  const isVisible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    return (
      bounds.width > 0 &&
      bounds.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0
    );
  };
  const waitFor = async (resolveValue, timeoutMs = 5_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = resolveValue();
      if (value) return value;
      await settle();
      await new Promise((resolvePromise) =>
        window.setTimeout(resolvePromise, 35),
      );
    }
    return null;
  };
  const rectangle = (element) => {
    if (!(element instanceof Element)) return null;
    const bounds = element.getBoundingClientRect();
    return {
      top: bounds.top,
      right: bounds.right,
      bottom: bounds.bottom,
      left: bounds.left,
      width: bounds.width,
      height: bounds.height,
    };
  };

  /*
   * Mesmo motivo do retrato de mesa livre: `primaryActions[1]` era a segunda
   * linha da grade por cadastro. A faixa "Em atendimento" e o que este retrato
   * quer — sessao aberta, pedido em andamento, comanda montada. A mesa de
   * CONTA PEDIDA nao serve: ela abre direto no fechamento, sem comanda.
   */
  const primaryActions = await waitFor(() => {
    const candidates = [
      ...document.querySelectorAll(".tbl-row button.is-primary"),
    ].filter(isVisible);
    return candidates.length >= 2 ? candidates : null;
  });
  const opener = await waitFor(() => {
    const linha = document.querySelector('.tbl-row[data-band="service"]');
    const botao = linha?.querySelector("button.is-primary");
    return isVisible(botao) ? botao : null;
  });
  if (!(opener instanceof HTMLElement) || !primaryActions) {
    return { ready: false, reason: "occupied-table-action-missing" };
  }

  opener.focus({ preventScroll: true });
  opener.click();
  const dialog = await waitFor(() => {
    const candidate = document.querySelector(
      ".table-operation-v2-shell .salon-modal.table-operation-v2",
    );
    return isVisible(candidate) ? candidate : null;
  });
  if (!(dialog instanceof HTMLElement)) {
    return { ready: false, reason: "occupied-table-modal-missing" };
  }

  const workPanel = await waitFor(() => {
    const candidate = dialog.querySelector(
      ".table-operation-v2.is-work .salon-comanda-pad, .salon-comanda-pad, .table-operation-v2.is-work .salon-comanda, .salon-comanda",
    );
    return isVisible(candidate) ? candidate : null;
  });
  await waitFor(() =>
    dialog.querySelectorAll(".pad-tile, .salon-prod").length >= 4 ? true : null,
  );
  await settle();

  if (!(workPanel instanceof HTMLElement)) {
    return {
      ready: false,
      reason: "occupied-table-comanda-missing",
      modalOpened: true,
    };
  }

  const dialogRect = rectangle(dialog);
  const style = getComputedStyle(dialog);
  const comandaTab = dialog.querySelector("#table-operation-tab-comanda");
  const comandaPanel = dialog.querySelector("#table-operation-panel-comanda");
  return {
    ready: true,
    state: "occupied-comanda",
    modern:
      dialog.classList.contains("table-operation-v2") &&
      dialog.classList.contains("is-work"),
    contained: Boolean(
      dialogRect &&
      dialogRect.top >= -1 &&
      dialogRect.left >= -1 &&
      dialogRect.right <= window.innerWidth + 1 &&
      dialogRect.bottom <= window.innerHeight + 1,
    ),
    dialogRect,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    productCount: dialog.querySelectorAll(".pad-tile, .salon-prod").length,
    comandaTabSelected: comandaTab?.getAttribute("aria-selected") === "true",
    comandaPanelVisible: isVisible(comandaPanel),
    backgroundColor: style.backgroundColor,
    backgroundImage: style.backgroundImage,
    activeElementInside: dialog.contains(document.activeElement),
    pageDoesNotScroll:
      document.documentElement.scrollHeight <= window.innerHeight + 1,
  };
}

async function browserCloseIntermediateVisualState({ pathname, state }) {
  if (pathname !== "/app/tables") {
    return { closed: false, reason: "unsupported-route" };
  }

  const settle = () =>
    new Promise((resolvePromise) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setTimeout(resolvePromise, 40)),
      ),
    );
  const waitFor = async (resolveValue, timeoutMs = 2_500) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = resolveValue();
      if (value) return value;
      await settle();
      await new Promise((resolvePromise) =>
        window.setTimeout(resolvePromise, 35),
      );
    }
    return null;
  };
  const dialog = document.querySelector(
    ".table-operation-v2-shell .salon-modal.table-operation-v2",
  );
  const close = dialog?.querySelector(".salon-modal-back, .salon-modal-close");
  if (!(close instanceof HTMLElement)) {
    return { closed: false, reason: `${state}-table-close-missing` };
  }

  close.click();
  const closed = await waitFor(
    () =>
      !document.querySelector(
        ".table-operation-v2-shell .salon-modal.table-operation-v2",
      ) || null,
  );
  await settle();
  return {
    closed: Boolean(closed),
    reason: closed ? null : `${state}-table-modal-remained-open`,
    bodyUnlocked: getComputedStyle(document.body).overflow !== "hidden",
  };
}

async function browserInteractionAudit(pathname) {
  const failures = [];
  const result = { pathname, checks: [], failures };

  // Abaixo do limiar de viewport o shell operacional é substituído pela tela de
  // contenção (apps/web/src/lib/viewport-gate.js). Nenhuma interação de rota
  // existe ali — as checagens estruturais e de contraste seguem valendo, mas
  // procurar o localizador do salão numa tela que não é o salão só produziria
  // falha falsa. A guarda é por PRESENÇA da contenção, não por rota, para que
  // qualquer rota auditada em celular no futuro herde o comportamento.
  if (document.querySelector(".ros-screen-gate")) {
    result.viewportGate = true;
    return result;
  }
  // ESPERA DOIS QUADROS, MAS NAO REFEM DELES.
  //
  // Interacao que mexe em layout so pode ser medida depois do segundo quadro —
  // por isso a espera continua ancorada em `requestAnimationFrame`. O que muda
  // aqui e a escotilha: quando o Chromium PARA de produzir quadros (a aba
  // auditada perde a visibilidade por um instante, a janela e considerada
  // ocluida, uma pausa longa de GC), o rAF simplesmente nao chega e esta
  // promessa nunca resolvia. Sem escotilha isso tem dois efeitos, os dois
  // ruins: a auditoria inteira PENDURA se os quadros nao voltarem, e a janela
  // de um `waitFor` e consumida por UMA unica espera (ver o comentario do
  // `waitFor` logo abaixo, com a medicao).
  //
  // O temporizador so decide quando o quadro nao vem, entao o caminho saudavel
  // segue identico ao de antes: quem resolve e o rAF.
  const settle = () =>
    new Promise((resolvePromise) => {
      let escape = 0;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(escape);
        resolvePromise();
      };
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setTimeout(finish, 40)),
      );
      escape = window.setTimeout(finish, 1_000);
    });

  const rect = (element) => {
    if (!(element instanceof Element)) return null;
    const value = element.getBoundingClientRect();
    return {
      x: value.x,
      y: value.y,
      top: value.top,
      right: value.right,
      bottom: value.bottom,
      left: value.left,
      width: value.width,
      height: value.height,
    };
  };
  const setInputValue = (input, value) => {
    if (!(input instanceof HTMLInputElement)) return false;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  };
  const waitFor = async (resolveValue, timeoutMs = 2_500) => {
    // The fixture deliberately freezes Date for deterministic UI output.
    // performance.now() remains monotonic, so failed interaction probes still
    // honor their timeout instead of looping forever.
    //
    // O VEREDITO E DADO DEPOIS DA ESPERA, NUNCA ANTES DELA.
    //
    // A forma antiga (`while (agora < prazo) { avalia; espera }`) jogava fora a
    // ultima espera que ela mesma pagou: se uma pausa na producao de quadros
    // fizesse UM `settle` durar mais que a janela inteira, a condicao era
    // avaliada uma unica vez — logo depois do `click()`, quando o React ja
    // aplicou o DOM do evento discreto mas o efeito PASSIVO (o que grava o
    // sessionStorage) ainda nao rodou. O gate entao reprovava o app por uma
    // gravacao que aconteceu 3ms depois de ele desistir de olhar.
    //
    // Isto nao e hipotese: com uma pausa de 700ms nos quadros na janela do
    // clique "todas", este arquivo reproduz exatamente o relatorio de campo —
    // `rows: 1`, `allFilterSelected: false`, e no MESMO relatorio
    // `attentionFilterSelected: true` com `filteredRows: 7`, ou seja, a lista
    // que "nao respondia" respondia a todos os outros cliques.
    //
    // O que se exige nao mudou nem um caractere: a condicao e a mesma, o prazo
    // e o mesmo. O que muda e que o prazo passa a decidir quando PARAR de
    // esperar, e nao se a ultima observacao conta.
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      const value = resolveValue();
      if (value) return value;
      if (performance.now() >= deadline) return null;
      await settle();
      await new Promise((resolvePromise) =>
        window.setTimeout(resolvePromise, 35),
      );
    }
  };
  const isVisible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    return (
      bounds.width > 0 &&
      bounds.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0
    );
  };
  if (pathname === "/app/menu") {
    // Identity and actions must survive the space shared with categories and
    // the inspector. A nonempty DOM label is not proof: a zero-width grid
    // track can hide every product name while all data/row counts still pass.
    await waitFor(() => document.querySelector(".mw-row:not(.is-skeleton)"));
    const rows = [...document.querySelectorAll(".mw-row:not(.is-skeleton)")];
    const positions = new Map();
    const measurements = [];
    const intersect = (a, b) => ({
      left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
      top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
    });
    const areaOf = (bounds) => Math.max(0, bounds.right - bounds.left) *
      Math.max(0, bounds.bottom - bounds.top);
    const visibleBox = (element) => {
      if (!isVisible(element) || element.closest("[hidden], [inert]")) return null;
      let visible = intersect(rect(element), { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.visibility === "hidden" || Number(style.opacity) === 0) return null;
        const bounds = parent.getBoundingClientRect();
        if (/hidden|clip|auto|scroll/.test(style.overflowX)) {
          visible.left = Math.max(visible.left, bounds.left + parent.clientLeft);
          visible.right = Math.min(visible.right, bounds.left + parent.clientLeft + parent.clientWidth);
        }
        if (/hidden|clip|auto|scroll/.test(style.overflowY)) {
          visible.top = Math.max(visible.top, bounds.top + parent.clientTop);
          visible.bottom = Math.min(visible.bottom, bounds.top + parent.clientTop + parent.clientHeight);
        }
      }
      return visible;
    };
    const textArea = (element) => {
      const visible = visibleBox(element);
      if (!visible || !element.textContent.trim()) return 0;
      const range = document.createRange();
      range.selectNodeContents(element);
      return [...range.getClientRects()].reduce((sum, box) => sum + areaOf(intersect(box, visible)), 0);
    };
    try {
      for (const row of rows) {
        // Scroll only vertically. A horizontal scrollIntoView could make the
        // action reachable by moving the invisible name farther off the list.
        for (let parent = row.parentElement; parent; parent = parent.parentElement) {
          if (!positions.has(parent)) positions.set(parent, { top: parent.scrollTop, left: parent.scrollLeft });
          if (!/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent !== document.scrollingElement) continue;
          const bounds = parent === document.scrollingElement
            ? { top: 0, bottom: innerHeight }
            : parent.getBoundingClientRect();
          const current = row.getBoundingClientRect();
          if (current.bottom > bounds.bottom) parent.scrollTop += current.bottom - bounds.bottom;
          if (current.top < bounds.top) parent.scrollTop -= bounds.top - current.top;
        }
        await settle();
        const name = row.querySelector(".mw-row__identity strong");
        const action = row.querySelector(".mw-row__actions button");
        const actionRect = rect(action);
        const actionClip = visibleBox(action);
        const wholeAction = Boolean(actionRect && actionClip &&
          actionClip.right - actionClip.left >= actionRect.width - 1 &&
          actionClip.bottom - actionClip.top >= actionRect.height - 1);
        const hit = wholeAction ? document.elementFromPoint(
          (actionRect.left + actionRect.right) / 2,
          (actionRect.top + actionRect.bottom) / 2,
        ) : null;
        const measured = {
          name: name?.textContent?.trim() ?? "",
          nameRect: rect(name), visibleNameArea: textArea(name),
          visiblePriceArea: textArea(row.querySelector(".mw-row__money strong")),
          visibleStatusArea: textArea(row.querySelector(".mw-state")),
          actionRect, actionClip, wholeAction,
          actionReachable: Boolean(hit && action?.contains(hit)),
        };
        measurements.push(measured);
        if (measured.visibleNameArea <= 0) failures.push(`menu product name is not visible: ${measured.name || "unnamed row"}`);
        if (!measured.actionReachable) failures.push(`menu product action is clipped or covered: ${measured.name}`);
        // The operating tablet/desktop list promises price and sale status.
        // The existing compact phone presentation has its own inspector.
        if (innerWidth >= 768 && (measured.visiblePriceArea <= 0 || measured.visibleStatusArea <= 0)) {
          failures.push(`menu price or sale status is not visible: ${measured.name}`);
        }
      }
      if (rows.length === 0) failures.push("menu catalog fixture renders no product rows");
      result.checks.push({ name: "menu-catalog-identity-actions", rows: rows.length, measurements });
    } finally {
      for (const [element, position] of positions) {
        element.scrollTop = position.top;
        element.scrollLeft = position.left;
      }
      await settle();
    }
  }
  const findButtonByText = (label, root = document) =>
    [...root.querySelectorAll("button")].find(
      (button) =>
        isVisible(button) &&
        button.textContent
          ?.replace(/\s+/g, " ")
          .trim()
          .toLocaleLowerCase("pt-BR")
          .includes(label.toLocaleLowerCase("pt-BR")),
    );
  const auditDialogLifecycle = async ({
    name,
    opener,
    dialogSelector = '.ds-modal[role="dialog"][aria-modal="true"]',
    reopen = true,
  }) => {
    if (!(opener instanceof HTMLElement)) {
      failures.push(`${name} exposes no dialog trigger`);
      return null;
    }

    opener.focus({ preventScroll: true });
    opener.click();
    const dialog = await waitFor(() => {
      const candidate = document.querySelector(dialogSelector);
      return isVisible(candidate) ? candidate : null;
    });
    if (!(dialog instanceof HTMLElement)) {
      failures.push(`${name} trigger did not open an accessible dialog`);
      return null;
    }
    await settle();

    const dialogRect = rect(dialog);
    const dialogBody = dialog.querySelector(
      ".ds-modal-body, .pc-drawer-scroll, .waiter-sheet-body, .cash-dialog-body, .inventory-dialog-body, .ndl-body, .np-body, .doc-modal-scroll",
    );
    const bodyStyle =
      dialogBody instanceof HTMLElement ? getComputedStyle(dialogBody) : null;
    const bodyOverflow =
      dialogBody instanceof HTMLElement
        ? dialogBody.scrollHeight - dialogBody.clientHeight
        : 0;
    const boundsContained = Boolean(
      dialogRect &&
      dialogRect.top >= -1 &&
      dialogRect.left >= -1 &&
      dialogRect.right <= window.innerWidth + 1 &&
      dialogRect.bottom <= window.innerHeight + 1,
    );
    const focusInside = dialog.contains(document.activeElement);
    const bodyLocked = getComputedStyle(document.body).overflow === "hidden";
    const focusable = [
      ...dialog.querySelectorAll(
        'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ),
    ].filter(isVisible);
    let focusWraps = true;
    if (focusable.length > 1) {
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      last.focus({ preventScroll: true });
      last.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          code: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
      focusWraps = document.activeElement === first;
    }

    result.checks.push({
      name: `${name}-dialog-lifecycle`,
      dialogRect,
      boundsContained,
      focusInside,
      focusWraps,
      bodyLocked,
      bodyOverflow,
      bodyOverflowY: bodyStyle?.overflowY ?? null,
    });
    if (!boundsContained) failures.push(`${name} dialog escapes the viewport`);
    if (!focusInside) failures.push(`${name} dialog did not receive focus`);
    if (!focusWraps)
      failures.push(`${name} dialog does not trap keyboard focus`);
    if (!bodyLocked)
      failures.push(`${name} dialog leaves background scrolling unlocked`);
    if (
      bodyOverflow > 2 &&
      bodyStyle &&
      !["auto", "scroll"].includes(bodyStyle.overflowY)
    ) {
      failures.push(
        `${name} dialog clips content instead of scrolling internally`,
      );
    }

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    const closed = await waitFor(
      () => !document.querySelector(dialogSelector) || null,
    );
    await settle();
    const focusRestored = document.activeElement === opener;
    result.checks.push({
      name: `${name}-dialog-dismissal`,
      closed: Boolean(closed),
      focusRestored,
    });
    if (!closed) failures.push(`${name} dialog does not close with Escape`);
    if (!focusRestored)
      failures.push(`${name} dialog does not restore trigger focus`);

    if (reopen && closed && opener.isConnected) {
      opener.click();
      await waitFor(() => {
        const candidate = document.querySelector(dialogSelector);
        return isVisible(candidate) ? candidate : null;
      });
      await settle();
    }
    return dialog;
  };

  if (pathname === "/login") {
    const email = document.querySelector("#login-email");
    const password = document.querySelector("#login-password");
    const form = document.querySelector(".login-access-form");
    if (
      !(email instanceof HTMLInputElement) ||
      !(password instanceof HTMLInputElement) ||
      !(form instanceof HTMLFormElement)
    ) {
      failures.push("login fixture cannot reach the primary credentials form");
      return result;
    }

    setInputValue(email, "quality@example.invalid");
    setInputValue(password, "quality-password");
    form.requestSubmit();
    // O V5 nao tem mais `.login-mfa-challenge`: a etapa e o painel de acesso
    // com `data-auth-stage="mfa"`, e o campo do codigo e o grupo dentro dele.
    const challenge = await waitFor(() =>
      document.querySelector(
        '.login-access[data-auth-stage="mfa"] .login-field-group',
      ),
    );
    const challengeVisible =
      challenge instanceof HTMLElement &&
      challenge.getBoundingClientRect().width > 0 &&
      getComputedStyle(challenge).visibility !== "hidden";
    const access = document.querySelector(".login-access");
    const shell = document.querySelector(".login-shell");
    const globalOverflow =
      Math.max(
        document.documentElement.scrollHeight,
        document.body.scrollHeight,
      ) - window.innerHeight;
    const accessOverflow =
      access instanceof HTMLElement
        ? access.scrollHeight - access.clientHeight
        : Number.POSITIVE_INFINITY;
    const shellOverflow =
      shell instanceof HTMLElement
        ? shell.scrollHeight - shell.clientHeight
        : Number.POSITIVE_INFINITY;
    result.checks.push({
      name: "login-mfa-viewport",
      visible: challengeVisible,
      globalOverflow,
      accessOverflow,
      shellOverflow,
      accessRect: rect(access),
    });
    if (!challengeVisible)
      failures.push("login did not render the MFA identity state");
    if (globalOverflow > 2) {
      failures.push(
        `MFA creates global page scroll at ${window.innerWidth}px (${globalOverflow.toFixed(1)}px)`,
      );
    }
    if (window.innerWidth >= 821 && accessOverflow > 2) {
      failures.push(
        `desktop MFA overflows its access panel (${accessOverflow.toFixed(1)}px)`,
      );
    }
  }

  if (pathname === "/app/overview") {
    const bell = document.querySelector(".alr-bell");
    const bellButton = document.querySelector(".alr-bell-btn");
    const badge = document.querySelector(".alr-bell-badge");
    const bellRect = rect(bell);
    const buttonRect = rect(bellButton);
    const badgeRect = rect(badge);
    const motionBeforeOpen = bell?.getAttribute("data-alert-motion") ?? null;
    const acknowledgedBeforeOpen =
      bell?.getAttribute("data-alert-acknowledged") ?? null;
    const badgeContained = Boolean(
      bellRect &&
      badgeRect &&
      badgeRect.top >= bellRect.top - 1 &&
      badgeRect.right <= bellRect.right + 1 &&
      badgeRect.bottom <= bellRect.bottom + 1 &&
      badgeRect.left >= bellRect.left - 1,
    );
    result.checks.push({
      name: "alerts-bell-composition",
      bellRect,
      buttonRect,
      badgeRect,
      badgeContained,
      motionBeforeOpen,
      acknowledgedBeforeOpen,
    });
    if (!buttonRect || buttonRect.width < 44 || buttonRect.height < 44) {
      failures.push("alerts bell touch target is smaller than 44px");
    }
    if (badgeRect && !badgeContained) {
      failures.push("alerts badge is clipped or escapes the bell composition");
    }
    if (bellButton instanceof HTMLElement) {
      bellButton.click();
      const dropdown = await waitFor(() =>
        document.querySelector(".alr-dropdown"),
      );
      const dropdownRect = rect(dropdown);
      const motionAfterOpen = bell?.getAttribute("data-alert-motion") ?? null;
      const acknowledgedAfterOpen =
        bell?.getAttribute("data-alert-acknowledged") ?? null;
      result.checks.push({
        name: "alerts-dropdown-viewport",
        dropdownRect,
        motionAfterOpen,
        acknowledgedAfterOpen,
      });
      if (
        !dropdownRect ||
        dropdownRect.left < -1 ||
        dropdownRect.right > window.innerWidth + 1
      ) {
        failures.push("alerts dropdown escapes the viewport");
      }
      if (badge && motionBeforeOpen === "idle") {
        failures.push(
          "alerts bell ignores active alerts on the first snapshot",
        );
      }
      if (
        badge &&
        (motionAfterOpen !== "idle" || acknowledgedAfterOpen !== "true")
      ) {
        failures.push("opening alerts does not acknowledge the bell reminder");
      }
      bellButton.click();
    }

    if (window.innerWidth > 760) {
      const rail = document.querySelector(".ros-rail");
      const shell = document.querySelector(".ros-operations-shell");
      const main = document.querySelector(".app-main");
      const expand = document.querySelector(
        '.ros-rail [data-nav-flyout="trigger"]',
      );
      const modulesTrigger = document.querySelector(
        '.ros-rail [data-modules="trigger"]',
      );
      const paletteTrigger = document.querySelector(
        '.ros-rail [data-command-palette="trigger"]',
      );
      if (!(rail instanceof HTMLElement)) {
        failures.push("desktop shell exposes no primary navigation rail");
      } else {
        const railRect = rect(rail);
        const mainRectBeforeOverlay = rect(main);
        const railWidthToken =
          shell instanceof HTMLElement
            ? Number.parseFloat(
                getComputedStyle(shell).getPropertyValue("--ros-rail-w"),
              )
            : Number.NaN;
        const iconRects = [
          ...rail.querySelectorAll(".ros-rail-link, .ros-rail-btn"),
        ]
          .map(rect)
          .filter(Boolean);
        const iconsContained = Boolean(
          railRect &&
          iconRects.every(
            (iconRect) =>
              iconRect.left >= railRect.left - 1 &&
              iconRect.right <= railRect.right + 1,
          ),
        );
        result.checks.push({
          name: "primary-navigation-rail",
          railRect,
          railWidthToken,
          iconsContained,
          iconCount: iconRects.length,
          expandRect: rect(expand),
          modulesTriggerRect: rect(modulesTrigger),
        });
        if (
          !railRect ||
          !Number.isFinite(railWidthToken) ||
          Math.abs(railRect.width - railWidthToken) > 2
        ) {
          failures.push(
            `primary navigation rail does not match its responsive width token (${railRect?.width ?? 0}px versus ${railWidthToken}px)`,
          );
        }
        if (!railRect || Math.abs(railRect.height - window.innerHeight) > 2) {
          failures.push("primary navigation rail does not span the viewport");
        }
        if (!iconsContained)
          failures.push("primary navigation rail clips navigation controls");
        if (iconRects.length < 3) {
          failures.push("primary navigation rail exposes too few shortcuts");
        }
        if (
          iconRects.some(
            (controlRect) => controlRect.width < 42 || controlRect.height < 42,
          )
        ) {
          failures.push(
            "primary navigation rail exposes a control below its compact 42px floor",
          );
        }

        if (!(expand instanceof HTMLElement)) {
          failures.push(
            "desktop navigation exposes no contextual flyout control",
          );
        } else {
          expand.click();
          const flyout = await waitFor(() =>
            document.querySelector(
              '.ros-flyout[role="dialog"][aria-modal="true"]',
            ),
          );
          await settle();
          const flyoutRect = rect(flyout);
          const mainRectWithFlyout = rect(main);
          const flyoutFocusInside = Boolean(
            flyout instanceof HTMLElement &&
            flyout.contains(document.activeElement),
          );
          const backgroundInert =
            rail.hasAttribute("inert") &&
            (main instanceof HTMLElement ? main.hasAttribute("inert") : false);
          result.checks.push({
            name: "contextual-navigation-flyout",
            flyoutRect,
            // O `antes` entrou no diagnostico porque a falha "shifts
            // application content" comparava dois retangulos e so imprimia um:
            // dava para saber QUE deslocou e nao QUANTO nem para que lado.
            mainRectBeforeOverlay,
            mainRectWithFlyout,
            flyoutFocusInside,
            backgroundInert,
            bodyLocked: document.body.style.overflow === "hidden",
          });
          if (
            !flyoutRect ||
            flyoutRect.left < -1 ||
            flyoutRect.right > window.innerWidth + 1 ||
            flyoutRect.top < -1 ||
            flyoutRect.bottom > window.innerHeight + 1
          ) {
            failures.push("contextual navigation flyout escapes the viewport");
          }
          if (!flyoutRect || Math.abs(flyoutRect.width - 272) > 2) {
            failures.push(
              `contextual navigation flyout width is outside its 272px contract (${flyoutRect?.width ?? 0}px)`,
            );
          }
          if (
            !mainRectBeforeOverlay ||
            !mainRectWithFlyout ||
            Math.abs(mainRectBeforeOverlay.x - mainRectWithFlyout.x) > 1 ||
            Math.abs(mainRectBeforeOverlay.width - mainRectWithFlyout.width) > 1
          ) {
            failures.push(
              "contextual navigation flyout shifts application content",
            );
          }
          if (!flyoutFocusInside) {
            failures.push(
              "contextual navigation flyout does not receive focus",
            );
          }
          if (!backgroundInert) {
            failures.push(
              "contextual navigation flyout does not make background content inert",
            );
          }
          if (document.body.style.overflow !== "hidden") {
            failures.push(
              "contextual navigation flyout does not lock body scroll",
            );
          }
          const flyoutClose = flyout?.querySelector(".ros-flyout-close");
          if (!(flyoutClose instanceof HTMLElement)) {
            failures.push(
              "contextual navigation flyout exposes no close control",
            );
          } else {
            flyoutClose.click();
            await waitFor(() => !document.querySelector(".ros-flyout") || null);
            await settle();
            if (document.activeElement !== expand) {
              failures.push(
                "contextual navigation flyout does not restore opener focus",
              );
            }
          }
        }

        if (!(modulesTrigger instanceof HTMLElement)) {
          failures.push("desktop navigation exposes no modules center control");
        } else {
          if (!(paletteTrigger instanceof HTMLElement)) {
            failures.push(
              "desktop navigation exposes no command palette control",
            );
          } else {
            // O segundo clique acontece na mesma tarefa, antes da Promise do
            // import lazy poder resolver: a intenção mais recente deve vencer.
            paletteTrigger.focus({ preventScroll: true });
            paletteTrigger.click();
          }
          modulesTrigger.click();
          const modulesPanel = await waitFor(() =>
            document.querySelector(
              '[data-modules="panel"][role="dialog"][aria-modal="true"]',
            ),
          );
          await settle();
          const modulesPanelRect = rect(modulesPanel);
          const modulesFocusInside = Boolean(
            modulesPanel instanceof HTMLElement &&
            modulesPanel.contains(document.activeElement),
          );
          const modulesBackgroundInert =
            rail.hasAttribute("inert") &&
            (main instanceof HTMLElement ? main.hasAttribute("inert") : false);
          const paletteStayedClosed =
            !document.querySelector(".cmdp-dialog") &&
            !document.querySelector(".ros-command-palette-notice");
          result.checks.push({
            name: "modules-center-dialog",
            modulesPanelRect,
            modulesFocusInside,
            modulesBackgroundInert,
            paletteStayedClosed,
            bodyLocked: document.body.style.overflow === "hidden",
          });
          if (
            !modulesPanelRect ||
            modulesPanelRect.left < -1 ||
            modulesPanelRect.right > window.innerWidth + 1 ||
            modulesPanelRect.top < -1 ||
            modulesPanelRect.bottom > window.innerHeight + 1
          ) {
            failures.push("modules center dialog escapes the viewport");
          }
          if (!modulesPanelRect || Math.abs(modulesPanelRect.width - 640) > 2) {
            failures.push(
              `modules center width is outside its 640px desktop contract (${modulesPanelRect?.width ?? 0}px)`,
            );
          }
          if (!modulesFocusInside) {
            failures.push("modules center dialog does not receive focus");
          }
          if (!modulesBackgroundInert) {
            failures.push(
              "modules center does not make background content inert",
            );
          }
          if (!paletteStayedClosed) {
            failures.push(
              "a superseded command palette request opens over the modules center",
            );
          }
          if (document.body.style.overflow !== "hidden") {
            failures.push("modules center dialog does not lock body scroll");
          }
          const modulesClose =
            modulesPanel?.querySelector(".ros-modules-close");
          if (!(modulesClose instanceof HTMLElement)) {
            failures.push("modules center dialog exposes no close control");
          } else {
            modulesClose.click();
            await waitFor(
              () => !document.querySelector('[data-modules="panel"]') || null,
            );
            await settle();
            if (document.activeElement !== modulesTrigger) {
              failures.push("modules center does not restore opener focus");
            }
            if (document.body.style.overflow === "hidden") {
              failures.push("modules center does not release body scroll");
            }
          }
        }

        if (
          expand instanceof HTMLElement &&
          paletteTrigger instanceof HTMLElement
        ) {
          expand.click();
          const flyout = await waitFor(() =>
            document.querySelector(
              '.ros-flyout[role="dialog"][aria-modal="true"]',
            ),
          );
          await settle();
          const flyoutSearch = flyout?.querySelector(".ros-flyout-search");
          if (!(flyoutSearch instanceof HTMLElement)) {
            failures.push(
              "contextual navigation exposes no command palette action",
            );
          } else {
            flyoutSearch.focus({ preventScroll: true });
            flyoutSearch.click();
            const paletteDialog = await waitFor(() => {
              const candidate = document.querySelector(
                '.cmdp-dialog[role="dialog"][aria-modal="true"]',
              );
              return isVisible(candidate) ? candidate : null;
            });
            await settle();
            const paletteFocusInside = Boolean(
              paletteDialog instanceof HTMLElement &&
              paletteDialog.contains(document.activeElement),
            );
            const paletteBackgroundInert =
              rail.hasAttribute("inert") &&
              (main instanceof HTMLElement
                ? main.hasAttribute("inert")
                : false);
            const flyoutReplaced = !document.querySelector(".ros-flyout");
            result.checks.push({
              name: "command-palette-dialog-lifecycle",
              paletteFocusInside,
              paletteBackgroundInert,
              flyoutReplaced,
              bodyLocked: document.body.style.overflow === "hidden",
            });
            if (!(paletteDialog instanceof HTMLElement)) {
              failures.push(
                "command palette lazy chunk does not open a dialog",
              );
            }
            if (!paletteFocusInside) {
              failures.push("command palette does not receive focus");
            }
            if (!paletteBackgroundInert) {
              failures.push(
                "command palette does not make background content inert",
              );
            }
            if (!flyoutReplaced) {
              failures.push("command palette remains stacked over the flyout");
            }
            if (document.body.style.overflow !== "hidden") {
              failures.push("command palette does not lock body scroll");
            }

            const focusedElement =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : paletteDialog;
            focusedElement?.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Escape",
                code: "Escape",
                bubbles: true,
                cancelable: true,
              }),
            );
            const paletteClosed = await waitFor(
              () => !document.querySelector(".cmdp-dialog") || null,
            );
            await settle();
            const paletteFocusRestored = document.activeElement === expand;
            const paletteBodyUnlocked =
              document.body.style.overflow !== "hidden";
            result.checks.push({
              name: "command-palette-dialog-dismissal",
              closed: Boolean(paletteClosed),
              focusRestored: paletteFocusRestored,
              bodyUnlocked: paletteBodyUnlocked,
            });
            if (!paletteClosed) {
              failures.push("command palette does not close with Escape");
            }
            if (!paletteFocusRestored) {
              failures.push(
                "command palette does not restore the persistent flyout opener",
              );
            }
            if (!paletteBodyUnlocked) {
              failures.push("command palette does not release body scroll");
            }
          }
        }
      }
    }
  }

  /*
   * A SINAPSE E O COMANDO DO TURNO (redesenho de 11/10/2026).
   *
   * A rota `/app/ai` abre na SINAPSE: a esfera, a saudacao, o pulso do turno,
   * o campo de pergunta e no maximo tres sugestoes. O Comando do turno inteiro
   * mora na aba "Turno". O que se mede aqui, no navegador, onde so pode ser
   * respondido com pixel:
   *
   *   - a Sinapse e a primeira tela, e o campo de pergunta cabe nela;
   *   - a tela nao rola por fora (cada parte rola dentro de si);
   *   - nenhum alvo de acao abaixo de 44px, nas duas abas;
   *   - no Turno, a decisao continua aparecendo sem rolagem;
   *   - a pergunta feita na barra do Turno volta para a Sinapse;
   *   - gaveta abre e Esc devolve o foco (leitura saiu do modal).
   *
   * Historia: ate 16/08/2026 havia seis abas de painel; ate 11/10/2026 a
   * conversa abria numa coluna ao lado do painel. O contraste do botao coral
   * (a medicao de 2,44:1 que abriu o redesenho do turno) continua coberto pela
   * varredura generica de texto deste arquivo.
   */
  if (pathname === "/app/ai") {
    const smallTargetsIn = (selectorList) =>
      [...document.querySelectorAll(selectorList)]
        .filter((node) => isVisible(node))
        .filter((node) => {
          const bounds = node.getBoundingClientRect();
          return bounds.height < 44 || bounds.width < 44;
        })
        .map((node) => selector(node))
        .slice(0, 5);

    /* ---- a Sinapse e a primeira tela ---- */
    const chat = document.querySelector(".brain-chat");
    const greeting = document.querySelector(".brain-chat .bchat-greeting");
    const composer = document.querySelector(".brain-chat .bchat-composer");
    const composerBounds = composer?.getBoundingClientRect() ?? null;
    const composerAboveFold = Boolean(
      composerBounds &&
        composerBounds.top >= 0 &&
        composerBounds.bottom <= window.innerHeight + 1,
    );
    const nudges = [...document.querySelectorAll(".brain-chat .bchat-nudge")].filter(
      (node) => isVisible(node),
    );
    const workspace = document.querySelector(".cmd-workspace");
    const workspaceFits = workspace
      ? Math.round(workspace.getBoundingClientRect().height) <=
        window.innerHeight + 2
      : false;
    /*
     * ROLAR A PAGINA NAO PODE MEXER NA SINAPSE: o workspace tem a altura da
     * janela e quem rola e o transcript, dentro dela. Mede-se o efeito.
     */
    const headBefore = document
      .querySelector(".brain-chat .bchat-head")
      ?.getBoundingClientRect().top;
    window.scrollBy(0, 600);
    await waitFor(() => true, 120);
    const headAfter = document
      .querySelector(".brain-chat .bchat-head")
      ?.getBoundingClientRect().top;
    window.scrollTo(0, 0);
    const headShift =
      headBefore == null || headAfter == null
        ? null
        : Math.abs(Math.round(headAfter - headBefore));
    const sinapseSmallTargets = smallTargetsIn(
      ".brain-chat button, .cmd-views .cmd-view",
    );
    result.checks.push({
      name: "sinapse-home",
      chatVisible: isVisible(chat),
      greetingVisible: isVisible(greeting),
      composerVisible: isVisible(composer),
      composerTop: composerBounds ? Math.round(composerBounds.top) : null,
      composerAboveFold,
      nudges: nudges.length,
      workspaceFitsViewport: workspaceFits,
      headShiftPx: headShift,
      smallTargets: sinapseSmallTargets,
    });
    if (!isVisible(chat)) {
      failures.push("the Sinapse is not the first view of /app/ai");
    }
    if (!isVisible(greeting)) {
      failures.push("the Sinapse home opens without its greeting");
    }
    if (!isVisible(composer)) {
      failures.push("the Sinapse opens without a reachable composer");
    }
    if (window.innerHeight >= 560 && !composerAboveFold) {
      failures.push(
        "the Sinapse composer is not inside the first screen (top " +
          (composerBounds ? Math.round(composerBounds.top) : "none") +
          "px, viewport " +
          window.innerHeight +
          "px)",
      );
    }
    if (nudges.length > 3) {
      failures.push(
        `the Sinapse home shows ${nudges.length} suggestions instead of at most 3`,
      );
    }
    if (!workspaceFits) {
      failures.push(
        "the Sinapse workspace is taller than the viewport, so the page scrolls instead of the transcript",
      );
    }
    if (headShift != null && headShift > 4) {
      failures.push(
        `scrolling the page moved the Sinapse header by ${headShift}px`,
      );
    }
    if (sinapseSmallTargets.length > 0) {
      failures.push(
        "Sinapse action below 44px: " + sinapseSmallTargets.join(", "),
      );
    }

    /* ---- o turno e uma aba ---- */
    const viewButton = (pressed) =>
      [...document.querySelectorAll(".cmd-views .cmd-view")].find(
        (node) =>
          isVisible(node) && node.getAttribute("aria-pressed") === pressed,
      );
    const toTurno = viewButton("false");
    if (toTurno instanceof HTMLElement) toTurno.click();
    const page = await waitFor(() => {
      const candidate = document.querySelector(".cmd");
      return isVisible(candidate) ? candidate : null;
    }, 5_000);
    const chatHiddenInTurno = !isVisible(
      document.querySelector(".cmd-chat-pane"),
    );
    /*
     * As quatro primeiras secoes existem SEMPRE. As de decisao dependem de
     * haver decisao: num turno calmo, `cmd-focus` e `cmd-queue` dao lugar a
     * uma faixa unica (`cmd-allclear`), porque tres caixas grandes dizendo que
     * nao ha nada era o mesmo desperdicio de espaco que o painel antigo tinha.
     */
    const FIXAS = ["cmd-top", "cmd-ask", "cmd-headline", "cmd-live"];
    const missing = FIXAS.filter((name) => !document.querySelector("." + name));
    const focusNode = document.querySelector(".cmd-focus");
    const allClearNode = document.querySelector(".cmd-allclear");
    if (!focusNode && !allClearNode) {
      missing.push("cmd-focus|cmd-allclear");
    }
    /*
     * A REGUA DA DOBRA: a pergunta "o que eu faco agora?" tem de ser
     * RESPONDIDA dentro da primeira tela do Turno — e num turno calmo a
     * resposta e "nada, e por isto". Mede-se o TOPO do bloco que responde.
     */
    const respostaNode = focusNode ?? allClearNode;
    const focusTop = respostaNode
      ? Math.round(respostaNode.getBoundingClientRect().top)
      : -1;
    const foldHeight = window.innerHeight;
    const decisionAboveFold = focusTop >= 0 && focusTop < foldHeight;
    const turnoSmallTargets = [
      ...document.querySelectorAll(".cmd .ds-btn, .cmd-menu > summary"),
    ]
      .filter((node) => isVisible(node))
      .filter((node) => node.getBoundingClientRect().height < 44)
      .map((node) => selector(node))
      .slice(0, 5);
    result.checks.push({
      name: "shift-command-layout",
      opened: Boolean(page),
      chatHiddenInTurno,
      missingSections: missing,
      focusTop,
      foldHeight,
      decisionAboveFold,
      smallTargets: turnoSmallTargets,
    });
    if (!page) {
      failures.push("the Turno view does not show the shift command");
    }
    if (page && !chatHiddenInTurno) {
      failures.push("the Sinapse stays visible over the Turno view");
    }
    if (missing.length > 0) {
      failures.push("shift command is missing sections: " + missing.join(", "));
    }
    // Abaixo de 720px de altura nada cabe; a regua vale onde ela faz sentido.
    if (foldHeight >= 720 && !decisionAboveFold) {
      failures.push(
        "shift command pushes the decision below the fold (top " +
          focusTop +
          "px, viewport " +
          foldHeight +
          "px)",
      );
    }
    if (turnoSmallTargets.length > 0) {
      failures.push(
        "shift command action below 44px: " + turnoSmallTargets.join(", "),
      );
    }

    /* ---- a pergunta da barra do Turno volta para a Sinapse ---- */
    const askButton = [
      ...document.querySelectorAll(".cmd-ask button[type='submit']"),
    ][0];
    if (askButton instanceof HTMLElement) {
      askButton.click();
    }
    const backToSinapse = await waitFor(() => {
      const candidate = document.querySelector(".cmd-chat-pane .bchat-composer");
      return isVisible(candidate) ? candidate : null;
    }, 5_000);
    const panelHiddenAfterAsk = !isVisible(document.querySelector(".cmd"));
    result.checks.push({
      name: "shift-command-ask-returns-to-sinapse",
      backToSinapse: Boolean(backToSinapse),
      panelHiddenAfterAsk,
    });
    if (!backToSinapse) {
      failures.push("asking from the Turno bar does not bring the Sinapse back");
    }

    /* ---- ler acontece em gaveta, e Esc fecha ---- */
    const toTurnoAgain = viewButton("false");
    if (toTurnoAgain instanceof HTMLElement) toTurnoAgain.click();
    await waitFor(() => {
      const candidate = document.querySelector(".cmd");
      return isVisible(candidate) ? candidate : null;
    }, 5_000);
    const panelsMenu = document.querySelector(".cmd-menu");
    if (panelsMenu instanceof HTMLDetailsElement) {
      panelsMenu.open = true;
    }
    const autonomyEntry = [
      ...document.querySelectorAll(".cmd-menu-list button"),
    ].find((node) =>
      /autonom|ali pode|may do/i.test(node.textContent ?? ""),
    );
    if (autonomyEntry instanceof HTMLElement) {
      autonomyEntry.click();
    }
    const drawer = await waitFor(() => {
      const candidate = document.querySelector(".cmd-drawer");
      return isVisible(candidate) ? candidate : null;
    }, 5_000);
    const drawerIsDialog = drawer?.getAttribute("role") === "dialog";
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    const drawerClosed = Boolean(
      await waitFor(
        () => (!document.querySelector(".cmd-drawer") ? true : null),
        4_000,
      ),
    );
    result.checks.push({
      name: "shift-command-drawer",
      opened: Boolean(drawer),
      drawerIsDialog,
      drawerClosed,
    });
    if (!drawer) {
      failures.push(
        "shift command does not open a drawer from the panels menu",
      );
    }
    if (drawer && !drawerIsDialog) {
      failures.push("the shift command drawer is not exposed as a dialog");
    }
    if (drawer && !drawerClosed) {
      failures.push("Escape does not close the shift command drawer");
    }
    // A rota termina como abriu: na Sinapse.
    const backHome = viewButton("false");
    if (backHome instanceof HTMLElement) backHome.click();
    await waitFor(() => {
      const candidate = document.querySelector(".cmd-chat-pane .bchat-composer");
      return isVisible(candidate) ? candidate : null;
    }, 5_000);
  }

  if (pathname === "/app/floor") {
    const permanentSearch = document.querySelector(
      ".salon-search-float, .salon-search-input",
    );
    if (permanentSearch) {
      failures.push("floor keeps a permanent search field over the canvas");
    }

    const visibleTableList = [
      ...document.querySelectorAll(".salon-table-list"),
    ].find(isVisible);
    if (visibleTableList && window.innerWidth <= 640) {
      const listRows = [
        ...visibleTableList.querySelectorAll(".salon-table-list-row"),
      ].filter(isVisible);
      const rowRects = listRows.map(rect).filter(Boolean);
      const rowsContainContent = listRows.every((row) => {
        const rowRect = rect(row);
        if (!rowRect) return false;
        return [...row.children]
          .filter((child) => {
            const childRect = rect(child);
            if (!childRect) return false;
            const style = getComputedStyle(child);
            return (
              childRect.width > 0 &&
              childRect.height > 0 &&
              style.display !== "none" &&
              style.visibility !== "hidden"
            );
          })
          .every((child) => {
            const childRect = rect(child);
            return (
              childRect &&
              childRect.top >= rowRect.top - 1 &&
              childRect.bottom <= rowRect.bottom + 1
            );
          });
      });
      const rowsDoNotOverlap = rowRects.every(
        (rowRect, index) =>
          index === rowRects.length - 1 ||
          rowRect.bottom <= rowRects[index + 1].top + 1,
      );
      const billsAlignWithIdentity = listRows.every((row) => {
        const identityRect = rect(
          row.querySelector(".salon-table-list-identity"),
        );
        const billRect = rect(row.querySelector(".salon-table-list-bill"));
        if (!identityRect || !billRect) return false;
        const identityCenter = (identityRect.top + identityRect.bottom) / 2;
        const billCenter = (billRect.top + billRect.bottom) / 2;
        return Math.abs(identityCenter - billCenter) <= 4;
      });
      result.checks.push({
        name: "floor-mobile-table-list-geometry",
        rowCount: listRows.length,
        rowsContainContent,
        rowsDoNotOverlap,
        billsAlignWithIdentity,
      });
      if (!rowsContainContent || !rowsDoNotOverlap) {
        failures.push("mobile floor table rows overlap or clip their content");
      }
      if (!billsAlignWithIdentity) {
        failures.push(
          "mobile floor table bills fall onto a compressed second row",
        );
      }
    }

    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "k",
        code: "KeyK",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    let locator = await waitFor(() => {
      const candidate = document.querySelector(
        '.salon-locator[role="dialog"][aria-modal="true"]',
      );
      return isVisible(candidate) ? candidate : null;
    });
    let locatorOpenMethod = "shortcut";
    const shortcutOpenedGlobalPalette = Boolean(
      document.querySelector(".cmdp-dialog"),
    );
    if (shortcutOpenedGlobalPalette) {
      failures.push("floor shortcut also opens the global command palette");
    }
    if (!(locator instanceof HTMLElement)) {
      const globalPalette = document.querySelector(".cmdp-dialog");
      if (globalPalette) {
        globalPalette.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
        let globalPaletteClosed = await waitFor(
          () => !document.querySelector(".cmdp-dialog") || null,
        );
        if (!globalPaletteClosed) {
          document.querySelector(".cmdp-backdrop")?.dispatchEvent(
            new MouseEvent("mousedown", {
              bubbles: true,
              cancelable: true,
            }),
          );
          globalPaletteClosed = await waitFor(
            () => !document.querySelector(".cmdp-dialog") || null,
          );
        }
        await settle();
      }
      const moreTrigger = document.querySelector(".salon-more-anchor > button");
      if (moreTrigger instanceof HTMLElement) {
        moreTrigger.click();
        const moreMenu = await waitFor(() =>
          document.querySelector(".salon-more-menu"),
        );
        const locatorAction = moreMenu
          ? findButtonByText("localizar", moreMenu)
          : null;
        if (locatorAction instanceof HTMLElement) {
          locatorAction.click();
          locatorOpenMethod = "menu";
          locator = await waitFor(() => {
            const candidate = document.querySelector(
              '.salon-locator[role="dialog"][aria-modal="true"]',
            );
            return isVisible(candidate) ? candidate : null;
          });
        }
      }
    }
    await settle();
    const locatorRect = rect(locator);
    const locatorInput = locator?.querySelector('input[type="search"]');
    const locatorContained = Boolean(
      locatorRect &&
      locatorRect.left >= -1 &&
      locatorRect.top >= -1 &&
      locatorRect.right <= window.innerWidth + 1 &&
      locatorRect.bottom <= window.innerHeight + 1,
    );
    const locatorFocusInside = Boolean(
      locator instanceof HTMLElement &&
      locator.contains(document.activeElement),
    );
    let locatorResultMatched = false;
    if (locatorInput instanceof HTMLInputElement) {
      setInputValue(locatorInput, "04");
      locatorResultMatched = Boolean(
        await waitFor(() =>
          [...document.querySelectorAll(".salon-locator-results button")].some(
            (button) => button.textContent?.includes("04"),
          )
            ? true
            : null,
        ),
      );
    }
    result.checks.push({
      name: "floor-local-locator",
      permanentSearchVisible: Boolean(permanentSearch),
      openMethod: locator instanceof HTMLElement ? locatorOpenMethod : null,
      shortcutOpenedGlobalPalette,
      locatorRect,
      locatorContained,
      locatorFocusInside,
      locatorResultMatched,
    });
    if (!(locator instanceof HTMLElement)) {
      failures.push("floor locator does not open by shortcut or local menu");
    }
    if (!locatorContained) {
      failures.push("floor locator escapes the viewport");
    }
    if (!locatorFocusInside) {
      failures.push("floor locator does not receive keyboard focus");
    }
    if (!locatorResultMatched) {
      failures.push("floor locator cannot find a table by code");
    }
    (document.activeElement instanceof HTMLElement
      ? document.activeElement
      : locator
    )?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    const locatorClosed = await waitFor(
      () => !document.querySelector(".salon-locator") || null,
    );
    if (!locatorClosed) {
      failures.push("floor locator does not close with Escape");
    }

    let tables = [...document.querySelectorAll("[data-floor-table-id]")];
    let switchedFromList = false;
    if (tables.length < 8) {
      const moreTrigger = document.querySelector(".salon-more-anchor > button");
      if (moreTrigger instanceof HTMLElement) {
        moreTrigger.click();
        const moreMenu = await waitFor(() =>
          document.querySelector(".salon-more-menu"),
        );
        const planAction =
          (moreMenu ? findButtonByText("planta", moreMenu) : null) ??
          [
            ...(moreMenu?.querySelectorAll('button[aria-pressed="false"]') ??
              []),
          ][0];
        if (planAction instanceof HTMLElement) {
          planAction.click();
          switchedFromList = true;
          tables =
            (await waitFor(() => {
              const candidates = [
                ...document.querySelectorAll("[data-floor-table-id]"),
              ];
              return candidates.length >= 8 ? candidates : null;
            })) ?? [];
        }
      }
    }
    const table = tables[0];
    result.checks.push({
      name: "floor-spatial-surface-availability",
      startedInList: switchedFromList,
      tableTargets: tables.length,
    });
    if (!(table instanceof Element) || tables.length < 8) {
      failures.push(
        "floor cannot expose its spatial table targets after switching to Plan",
      );
      return result;
    }

    const floorSnapshot = () => {
      const viewport = document.querySelector(".salon-map-viewport");
      const stage = document.querySelector(".salon-map-stage");
      const canvas = document.querySelector(".salon-map-canvas");
      const scene = document.querySelector(
        'svg[data-floor-scene="svg-camera"]',
      );
      const cameraHost =
        document.querySelector(
          "[data-camera-x][data-camera-y][data-camera-zoom]",
        ) ??
        scene ??
        viewport;
      return {
        tables: Object.fromEntries(
          [...document.querySelectorAll("[data-floor-table-id]")].map(
            (item) => [item.getAttribute("data-floor-table-id"), rect(item)],
          ),
        ),
        viewportScroll:
          viewport instanceof HTMLElement
            ? { left: viewport.scrollLeft, top: viewport.scrollTop }
            : null,
        stageScale:
          stage instanceof HTMLElement
            ? getComputedStyle(stage)
                .getPropertyValue("--salon-map-scale")
                .trim()
            : null,
        canvasTransform:
          canvas instanceof HTMLElement
            ? getComputedStyle(canvas).transform
            : null,
        sceneTransform:
          scene instanceof Element ? getComputedStyle(scene).transform : null,
        sceneViewBox:
          scene instanceof Element ? scene.getAttribute("viewBox") : null,
        camera:
          cameraHost instanceof Element
            ? {
                x: cameraHost.getAttribute("data-camera-x"),
                y: cameraHost.getAttribute("data-camera-y"),
                zoom: cameraHost.getAttribute("data-camera-zoom"),
              }
            : null,
      };
    };

    const activateWithPointer = async (element) => {
      if (!(element instanceof Element)) return false;
      const tableId = element.getAttribute("data-floor-table-id");
      const currentElement = tableId
        ? document.querySelector(
            `[data-floor-table-id="${CSS.escape(tableId)}"]`,
          )
        : element;
      if (!(currentElement instanceof Element)) return false;
      const bounds = currentElement.getBoundingClientRect();
      const clientX = bounds.left + bounds.width / 2;
      const clientY = bounds.top + bounds.height / 2;
      const hitTarget = document.elementFromPoint(clientX, clientY);
      if (
        !(hitTarget instanceof Element) ||
        (!currentElement.contains(hitTarget) && hitTarget !== currentElement)
      ) {
        return false;
      }
      const pointerInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 41,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX,
        clientY,
      };
      hitTarget.dispatchEvent(new PointerEvent("pointerdown", pointerInit));
      if (typeof currentElement.focus === "function") {
        currentElement.focus({ preventScroll: true });
      }
      hitTarget.dispatchEvent(
        new PointerEvent("pointerup", { ...pointerInit, buttons: 0 }),
      );
      hitTarget.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          composed: true,
          button: 0,
          clientX,
          clientY,
        }),
      );
      await settle();
      await new Promise((resolvePromise) =>
        window.setTimeout(resolvePromise, 240),
      );
      await settle();
      return true;
    };

    const targetSafety = (tableId) => {
      const viewportRect = rect(document.querySelector(".salon-map-viewport"));
      const targetRect = rect(
        tableId
          ? document.querySelector(
              `[data-floor-table-id="${CSS.escape(tableId)}"]`,
            )
          : null,
      );
      const inspectorRect = rect(
        document.querySelector("[data-floor-inspector]"),
      );
      const contained = Boolean(
        viewportRect &&
        targetRect &&
        targetRect.left >= viewportRect.left - 1 &&
        targetRect.top >= viewportRect.top - 1 &&
        targetRect.right <= viewportRect.right + 1 &&
        targetRect.bottom <= viewportRect.bottom + 1,
      );
      const overlapsInspector = Boolean(
        targetRect &&
        inspectorRect &&
        targetRect.left < inspectorRect.right &&
        targetRect.right > inspectorRect.left &&
        targetRect.top < inspectorRect.bottom &&
        targetRect.bottom > inspectorRect.top,
      );
      return {
        tableId,
        viewportRect,
        targetRect,
        inspectorRect,
        contained,
        overlapsInspector,
      };
    };

    const before = floorSnapshot();
    const firstTableId = table.getAttribute("data-floor-table-id");
    const firstActivation = await activateWithPointer(table);
    if (!firstActivation) {
      failures.push(
        "first floor table is occluded or cannot receive a real pointer hit",
      );
    }
    const afterFirstSelection = floorSnapshot();
    const firstSafety =
      (await waitFor(() => {
        const safety = targetSafety(firstTableId);
        return safety.contained && !safety.overlapsInspector ? safety : null;
      })) ?? targetSafety(firstTableId);

    const inspector = document.querySelector("[data-floor-inspector]");
    const inspectorClose = document.querySelector(
      "[data-floor-inspector-close], .salon-context-close",
    );
    if (!(inspector instanceof Element)) {
      failures.push("floor selection exposes no contextual inspector");
    } else if (
      inspector.getAttribute("data-floor-inspector") !== firstTableId
    ) {
      failures.push("floor inspector does not match the selected table");
    }
    if (!firstSafety.contained || firstSafety.overlapsInspector) {
      failures.push(
        "selected floor table is not fully visible outside the contextual drawer",
      );
    }
    if (inspectorClose instanceof Element) {
      const closeActivation = await activateWithPointer(inspectorClose);
      if (!closeActivation) {
        failures.push("floor inspector close control is occluded");
      }
    }
    const afterInspectorClose = floorSnapshot();
    if (document.querySelector("[data-floor-inspector]")) {
      failures.push("floor inspector remains mounted after close");
    }

    const currentTables = [
      ...document.querySelectorAll("[data-floor-table-id]"),
    ];
    const secondTable = currentTables.reduce((lowest, candidate) => {
      if (!(candidate instanceof Element)) return lowest;
      if (!(lowest instanceof Element)) return candidate;
      return candidate.getBoundingClientRect().bottom >
        lowest.getBoundingClientRect().bottom
        ? candidate
        : lowest;
    }, null);
    const secondTableId = secondTable?.getAttribute("data-floor-table-id");
    const secondActivation = await activateWithPointer(secondTable);
    if (!secondActivation) {
      failures.push(
        "second floor table is occluded or cannot receive a real pointer hit",
      );
    }
    const secondInspector = document.querySelector("[data-floor-inspector]");
    if (
      !(secondInspector instanceof Element) ||
      secondInspector.getAttribute("data-floor-inspector") !== secondTableId
    ) {
      failures.push("floor inspector does not follow the second selection");
    }
    const afterSecondSelection = floorSnapshot();
    const secondSafety =
      (await waitFor(() => {
        const safety = targetSafety(secondTableId);
        return safety.contained && !safety.overlapsInspector ? safety : null;
      })) ?? targetSafety(secondTableId);
    const comparedSnapshots = [
      afterFirstSelection,
      afterInspectorClose,
      afterSecondSelection,
    ];
    const tableDeltas = Object.fromEntries(
      Object.entries(before.tables).map(([id, beforeRect]) => {
        const deltas = comparedSnapshots.map((snapshot) => {
          const afterRect = snapshot.tables[id];
          if (!beforeRect || !afterRect) return Number.POSITIVE_INFINITY;
          return Math.max(
            Math.abs(afterRect.x - beforeRect.x),
            Math.abs(afterRect.y - beforeRect.y),
            Math.abs(afterRect.width - beforeRect.width),
            Math.abs(afterRect.height - beforeRect.height),
          );
        });
        return [id, Math.max(...deltas)];
      }),
    );
    const maximumDelta = Math.max(...Object.values(tableDeltas));
    const scrollDelta = Math.max(
      ...comparedSnapshots.map((snapshot) =>
        before.viewportScroll && snapshot.viewportScroll
          ? Math.max(
              Math.abs(
                before.viewportScroll.left - snapshot.viewportScroll.left,
              ),
              Math.abs(before.viewportScroll.top - snapshot.viewportScroll.top),
            )
          : Number.POSITIVE_INFINITY,
      ),
    );
    const cameraStable = comparedSnapshots.every(
      (snapshot) =>
        before.stageScale === snapshot.stageScale &&
        before.canvasTransform === snapshot.canvasTransform &&
        before.sceneTransform === snapshot.sceneTransform &&
        before.sceneViewBox === snapshot.sceneViewBox &&
        JSON.stringify(before.camera) === JSON.stringify(snapshot.camera),
    );
    const zoomStable = comparedSnapshots.every(
      (snapshot) => before.camera?.zoom === snapshot.camera?.zoom,
    );
    result.checks.push({
      name: "floor-selection-safe-insets",
      tableDeltas,
      maximumDelta,
      scrollDelta,
      cameraStable,
      zoomStable,
      firstSafety,
      secondSafety,
      beforeScale: before.stageScale,
      afterScale: afterSecondSelection.stageScale,
      beforeCamera: before.camera,
      afterCamera: afterSecondSelection.camera,
      firstCamera: afterFirstSelection.camera,
      closeCamera: afterInspectorClose.camera,
      inspectorVisible: inspector instanceof Element,
    });
    if (!secondSafety.contained || secondSafety.overlapsInspector) {
      failures.push(
        "second selected floor table is not fully visible outside the contextual drawer",
      );
    }
    if (!zoomStable) {
      failures.push(
        "ordinary floor selection changes zoom instead of using the minimum camera translation",
      );
    }
    const secondInspectorClose = document.querySelector(
      "[data-floor-inspector-close], .salon-context-close",
    );
    if (secondInspectorClose instanceof Element) {
      const closeActivation = await activateWithPointer(secondInspectorClose);
      if (!closeActivation) {
        failures.push("second floor inspector close control is occluded");
      }
    }
    if (document.querySelector("[data-floor-inspector]")) {
      failures.push("second floor inspector remains mounted after close");
    }

    const operationDock = [
      ...document.querySelectorAll("[data-floor-movement-dock]"),
    ].find(isVisible);
    if (operationDock) {
      failures.push("floor movement radar is visible outside Flow mode");
    }
    const flowTrigger = document.querySelector("#salon-view-mode-heatmap");
    if (flowTrigger instanceof HTMLElement) {
      flowTrigger.click();
      await settle();
      await new Promise((resolvePromise) =>
        window.setTimeout(resolvePromise, 120),
      );
    } else {
      failures.push("floor exposes no Flow mode control");
    }
    const flowPanelVisible = Boolean(
      [...document.querySelectorAll(".salon-mode-panel.is-flow")].find(
        isVisible,
      ),
    );
    if (!flowPanelVisible) {
      failures.push("floor Flow mode exposes no movement timeline");
    }

    if (window.innerWidth >= 821) {
      const body = document.querySelector(".salon-body");
      const dock = document.querySelector("[data-floor-movement-dock]");
      const activeInspector = document.querySelector("[data-floor-inspector]");
      const liveScene = document.querySelector(".salon-live-scene");
      const bodyRect = rect(body);
      const dockRect = rect(dock);
      const inspectorRect = rect(activeInspector);
      const liveSceneRect = rect(liveScene);
      const tableRects = [...document.querySelectorAll("[data-floor-table-id]")]
        .map(rect)
        .filter(Boolean);
      const dockOverlapsTables = Boolean(
        dockRect &&
        tableRects.some(
          (tableRect) =>
            tableRect.left < dockRect.right &&
            tableRect.right > dockRect.left &&
            tableRect.top < dockRect.bottom &&
            tableRect.bottom > dockRect.top,
        ),
      );
      const dockOverlapsScene = Boolean(
        dockRect &&
        liveSceneRect &&
        dockRect.top < liveSceneRect.bottom - 1 &&
        dockRect.bottom > liveSceneRect.top + 1,
      );
      const documentOverflowX =
        document.documentElement.scrollWidth - window.innerWidth;
      const documentOverflowY =
        Math.max(
          document.documentElement.scrollHeight,
          document.body.scrollHeight,
        ) - window.innerHeight;
      result.checks.push({
        name: "floor-command-surface-viewport",
        bodyRect,
        dockRect,
        liveSceneRect,
        dockOverlapsScene,
        dockOverlapsTables,
        inspectorRect,
        documentOverflowX,
        documentOverflowY,
      });
      if (
        dockRect &&
        (dockRect.left < -1 ||
          dockRect.right > window.innerWidth + 1 ||
          dockRect.bottom > window.innerHeight + 1)
      ) {
        failures.push("floor movement dock escapes the viewport");
      }
      if (dockOverlapsTables) {
        failures.push("floor movement dock covers a table");
      }
      if (
        inspectorRect &&
        (inspectorRect.top < -1 ||
          inspectorRect.right > window.innerWidth + 1 ||
          inspectorRect.bottom > window.innerHeight + 1)
      ) {
        failures.push("floor contextual inspector escapes the viewport");
      }
      if (documentOverflowX > 2) {
        failures.push(
          `floor creates horizontal page overflow (${documentOverflowX}px)`,
        );
      }
      if (documentOverflowY > 2) {
        failures.push(
          `floor creates vertical page overflow (${documentOverflowY}px)`,
        );
      }
    } else {
      const dockRect = rect(
        document.querySelector("[data-floor-movement-dock]"),
      );
      const liveSceneRect = rect(document.querySelector(".salon-live-scene"));
      const documentOverflowX =
        document.documentElement.scrollWidth - window.innerWidth;
      const documentOverflowY =
        Math.max(
          document.documentElement.scrollHeight,
          document.body.scrollHeight,
        ) - window.innerHeight;
      const dockOverlapsScene = Boolean(
        dockRect &&
        liveSceneRect &&
        dockRect.top < liveSceneRect.bottom - 1 &&
        dockRect.bottom > liveSceneRect.top + 1,
      );
      result.checks.push({
        name: "floor-mobile-command-surface-viewport",
        dockRect,
        liveSceneRect,
        dockOverlapsScene,
        documentOverflowX,
        documentOverflowY,
      });
      if (
        dockRect &&
        (dockRect.left < -1 ||
          dockRect.right > window.innerWidth + 1 ||
          dockRect.bottom > window.innerHeight + 1)
      ) {
        failures.push("mobile floor movement dock escapes the viewport");
      }
      if (dockOverlapsScene && !liveSceneRect) {
        failures.push("mobile floor movement dock has no spatial scene");
      }
      if (documentOverflowX > 2 || documentOverflowY > 2) {
        failures.push(
          `mobile floor creates page overflow (${documentOverflowX}px × ${documentOverflowY}px)`,
        );
      }
    }

    const operationTrigger = document.querySelector(
      "#salon-view-mode-operation",
    );
    if (operationTrigger instanceof HTMLElement) {
      operationTrigger.click();
      await settle();
      const dockAfterFlow = [
        ...document.querySelectorAll("[data-floor-movement-dock]"),
      ].find(isVisible);
      result.checks.push({
        name: "floor-flow-movement-radar",
        hiddenInOperation: !operationDock,
        visibleInFlow: flowPanelVisible,
        hiddenAfterFlow: !dockAfterFlow,
      });
      if (dockAfterFlow) {
        failures.push(
          "floor movement radar remains visible after leaving Flow",
        );
      }
    }

    const sampleEffectiveBackground = (x, y) => {
      const element = document.elementFromPoint(x, y);
      let current = element;
      while (current instanceof Element) {
        const background = getComputedStyle(current).backgroundColor;
        const channels = background.match(
          /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i,
        );
        if (channels) {
          const alpha = channels[4] === undefined ? 1 : Number(channels[4]);
          if (alpha >= 0.92) {
            const red = Number(channels[1]);
            const green = Number(channels[2]);
            const blue = Number(channels[3]);
            return {
              red,
              green,
              blue,
              alpha,
              luminance: (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255,
              source:
                current === document.documentElement
                  ? "html"
                  : current === document.body
                    ? "body"
                    : current.className || current.tagName,
            };
          }
        }
        current = current.parentElement;
      }
      return null;
    };

    const auditRouteTransition = async ({
      href,
      originSelector,
      readySelector,
      label,
    }) => {
      const link = document.querySelector(`a[href="${href}"]`);
      const samples = [];
      let blankFrameCount = 0;
      let sampling = true;
      const captureFrame = () => {
        if (
          !document.querySelector(readySelector) &&
          !document.querySelector(originSelector)
        ) {
          blankFrameCount += 1;
        }
        const points = [
          [window.innerWidth * 0.5, window.innerHeight * 0.5],
          [window.innerWidth * 0.34, window.innerHeight * 0.38],
          [window.innerWidth * 0.66, window.innerHeight * 0.62],
        ];
        samples.push(
          ...points
            .map(([x, y]) => sampleEffectiveBackground(x, y))
            .filter(Boolean),
        );
        if (sampling) requestAnimationFrame(captureFrame);
      };

      captureFrame();
      const navigationTrigger =
        link instanceof HTMLElement ? "link" : "browser-history";
      if (link instanceof HTMLElement) {
        link.click();
      } else {
        window.history.pushState({}, "", href);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
      captureFrame();
      const destination = await waitFor(
        () => document.querySelector(readySelector),
        5_000,
      );
      await settle();
      sampling = false;

      const isDark =
        document.documentElement.dataset.theme === "dark" ||
        getComputedStyle(document.documentElement).colorScheme === "dark";
      const whiteSamples = samples.filter(
        ({ red, green, blue, alpha }) =>
          alpha >= 0.92 && red >= 238 && green >= 238 && blue >= 238,
      );
      const maximumLuminance = samples.reduce(
        (maximum, sample) => Math.max(maximum, sample.luminance),
        0,
      );
      const check = {
        name: label,
        destinationLoaded: destination instanceof Element,
        currentPathname: window.location.pathname,
        navigationTrigger,
        darkTheme: isDark,
        sampleCount: samples.length,
        blankFrameCount,
        whiteSampleCount: whiteSamples.length,
        maximumLuminance,
        whiteSampleSources: [
          ...new Set(whiteSamples.map((sample) => String(sample.source))),
        ].slice(0, 5),
      };
      result.checks.push(check);
      if (!(destination instanceof Element)) {
        failures.push(`${label} destination did not become ready`);
      }
      if (blankFrameCount > 0) {
        failures.push(
          `${label} removed the current screen for ${blankFrameCount} frames before the destination was ready`,
        );
      }
      if (isDark && whiteSamples.length > 0) {
        failures.push(
          `${label} rendered ${whiteSamples.length} near-white transition samples in dark mode`,
        );
      }
      return check;
    };

    await auditRouteTransition({
      href: "/app/ai",
      originSelector: ".salon-page",
      readySelector: ".brain-chat",
      label: "dark-route-transition-floor-to-ai",
    });
    await auditRouteTransition({
      href: "/app/floor",
      originSelector: ".brain-chat",
      readySelector: ".salon-page",
      label: "dark-route-transition-ai-to-floor",
    });
  }

  if (pathname.startsWith("/waiter/")) {
    const bottomTabs = [
      ...document.querySelectorAll(".wt-bottomnav .wt-tab"),
    ].filter(isVisible);
    const compactTargets = bottomTabs.filter((tab) => {
      const bounds = tab.getBoundingClientRect();
      return bounds.width < 44 || bounds.height < 44;
    });
    result.checks.push({
      name: "waiter-mobile-shell",
      bottomTabs: bottomTabs.length,
      compactTargets: compactTargets.length,
      scenarioCount: globalThis.__waiterQuality?.scenarioCount ?? null,
    });
    if (bottomTabs.length !== 2) {
      failures.push(
        `waiter mobile shell exposes ${bottomTabs.length} bottom tabs instead of 2`,
      );
    }
    if (compactTargets.length > 0) {
      failures.push("waiter bottom navigation has targets below 44px");
    }
    if (globalThis.__waiterQuality?.scenarioCount !== 8) {
      failures.push(
        "waiter browser fixture does not expose exactly 8 scenarios",
      );
    }
  }

  if (pathname === "/waiter/tables") {
    const filters = document.querySelector(".wt-filter-chips");
    const visibleFilterButtons = () =>
      [
        ...(filters?.querySelectorAll("button:not(.wt-chip-clear)") ?? []),
      ].filter(isVisible);
    const filterButtons = visibleFilterButtons();
    // A chave de persistencia e ESCOPADA por tenant/filial/usuario, para que
    // dois garcons no mesmo tablet nao herdem o filtro um do outro. O contrato
    // aqui e "a escolha sobrevive", nao o formato da chave — ler o prefixo
    // literal fazia o gate reprovar um comportamento correto.
    const persistedFilterValue = () => {
      try {
        for (let index = 0; index < sessionStorage.length; index += 1) {
          const key = sessionStorage.key(index);
          if (key?.startsWith("ros-waiter-table-filter")) {
            return sessionStorage.getItem(key);
          }
        }
      } catch {}
      return null;
    };
    const selectPersistedFilter = async (expectedFilter) => {
      for (let index = 0; index < filterButtons.length; index += 1) {
        const candidate = visibleFilterButtons()[index];
        if (!(candidate instanceof HTMLButtonElement)) continue;
        candidate.click();
        const selected = await waitFor(
          () =>
            persistedFilterValue() === expectedFilter &&
            candidate.getAttribute("aria-pressed") === "true"
              ? candidate
              : null,
          600,
        );
        if (selected) return selected;
      }
      return null;
    };
    const allFilter = await selectPersistedFilter("all");
    const rows = [...document.querySelectorAll(".wt-table-row")].filter(
      isVisible,
    );
    const rowsWithSingleAction = rows.filter(
      (row) => row.querySelectorAll(".wt-table-row-action").length === 1,
    ).length;
    const attentionFilter = await selectPersistedFilter("attention");
    const persistedFilter = persistedFilterValue();
    const filteredRows = [...document.querySelectorAll(".wt-table-row")].filter(
      isVisible,
    ).length;
    result.checks.push({
      name: "waiter-table-operational-states",
      filters: filterButtons.length,
      rows: rows.length,
      rowsWithSingleAction,
      filteredRows,
      persistedFilter,
      allFilterSelected: allFilter instanceof HTMLElement,
      attentionFilterSelected: attentionFilter instanceof HTMLElement,
    });
    if (filterButtons.length !== 4) {
      failures.push(
        `waiter table list exposes ${filterButtons.length} filters instead of 4`,
      );
    }
    if (rows.length !== 8) {
      failures.push(
        `waiter table fixture renders ${rows.length} rows instead of 8`,
      );
    }
    if (rowsWithSingleAction !== rows.length) {
      failures.push(
        "waiter table row does not expose exactly one derived action",
      );
    }
    if (!(allFilter instanceof HTMLElement)) {
      failures.push("waiter table list could not select the all filter");
    }
    if (!(attentionFilter instanceof HTMLElement)) {
      failures.push("waiter table list exposes no attention filter");
    } else if (persistedFilter !== "attention") {
      failures.push("waiter table filter selection was not persisted");
    }
  }

  if (pathname === "/waiter/orders") {
    const categoryFilters = [
      ...document.querySelectorAll(
        ".wt-priority-categories button:not([disabled])",
      ),
    ].filter(isVisible);
    const priorityRows = [
      ...document.querySelectorAll(".wt-priority-queue .wt-priority-row"),
    ].filter(isVisible);
    const rowsWithSingleAction = priorityRows.filter(
      (row) => row.querySelectorAll(".wt-priority-action").length === 1,
    ).length;
    const enabledActions = [
      ...document.querySelectorAll(
        ".wt-priority-queue .wt-priority-action:not([disabled])",
      ),
    ].filter(isVisible);
    const originalPathname = window.location.pathname;
    const firstAction = enabledActions[0];
    if (firstAction instanceof HTMLButtonElement) firstAction.click();
    const navigatedPathname = await waitFor(() =>
      window.location.pathname !== originalPathname
        ? window.location.pathname
        : null,
    );
    result.checks.push({
      name: "waiter-orders-priority-queue",
      categoryFilters: categoryFilters.length,
      priorityRows: priorityRows.length,
      rowsWithSingleAction,
      enabledActions: enabledActions.length,
      navigatedPathname,
    });
    if (categoryFilters.length !== 7) {
      failures.push(
        `waiter priority queue exposes ${categoryFilters.length} category filters instead of 7`,
      );
    }
    if (priorityRows.length === 0) {
      failures.push("waiter priority queue renders no operational priorities");
    }
    if (rowsWithSingleAction !== priorityRows.length) {
      failures.push(
        "waiter priority row does not expose exactly one derived action",
      );
    }
    if (!(firstAction instanceof HTMLButtonElement)) {
      failures.push("waiter priority queue exposes no enabled action");
    } else if (
      !navigatedPathname ||
      !navigatedPathname.startsWith("/waiter/tables/")
    ) {
      failures.push("waiter priority action did not navigate to its workflow");
    }
  }

  if (pathname === "/waiter/tables/quality-waiter-table-5") {
    const nowSurfaces = [...document.querySelectorAll(".wt-now-action")].filter(
      isVisible,
    );
    const primaryActions = [
      ...document.querySelectorAll(".wt-now-action .wt-primary-cta"),
    ].filter(isVisible);
    const primaryAction = primaryActions[0];
    const primaryActionEnabled =
      primaryAction instanceof HTMLButtonElement && !primaryAction.disabled;
    const primaryActionLabel = primaryAction?.textContent
      ?.replace(/\s+/g, " ")
      .trim();
    const timeline = document.querySelector("details.wt-timeline-panel");
    const timelineInitiallyClosed =
      timeline instanceof HTMLDetailsElement && !timeline.open;
    const timelineSummary = timeline?.querySelector("summary");
    if (timelineSummary instanceof HTMLElement && timelineInitiallyClosed) {
      timelineSummary.click();
      await settle();
    }
    const timelineOpened =
      timeline instanceof HTMLDetailsElement && timeline.open;
    const timelineSteps = [
      ...document.querySelectorAll(".wt-timeline-row"),
    ].filter(isVisible);
    const secondary = document.querySelector("details.wt-secondary-actions");
    const summary = secondary?.querySelector("summary");
    if (summary instanceof HTMLElement) {
      summary.click();
      await settle();
    }
    const secondaryOpened =
      secondary instanceof HTMLDetailsElement && secondary.open;
    if (primaryActionEnabled) primaryAction.click();
    const actionResponse = await waitFor(() => {
      const request = globalThis.__waiterQuality?.requests.find(
        (candidate) =>
          candidate.method === "PATCH" &&
          candidate.path ===
            "/api/table-sessions/quality-waiter-session-5/tickets/quality-waiter-ticket-5/deliver",
      );
      return request?.status != null ? request : null;
    });
    const successNotice = await waitFor(() => {
      const candidate = document.querySelector('.wt-toast-info[role="status"]');
      return isVisible(candidate) ? candidate : null;
    });
    result.checks.push({
      name: "waiter-table-detail-progressive-actions",
      nowSurfaces: nowSurfaces.length,
      primaryActions: primaryActions.length,
      primaryActionEnabled,
      primaryActionLabel: primaryActionLabel || null,
      actionStatus: actionResponse?.status ?? null,
      actionSucceeded: actionResponse?.ok === true,
      successNoticeVisible: successNotice instanceof HTMLElement,
      timelineInitiallyClosed,
      timelineOpened,
      timelineSteps: timelineSteps.length,
      secondaryOpened,
    });
    if (nowSurfaces.length !== 1) {
      failures.push(
        `waiter detail exposes ${nowSurfaces.length} now surfaces instead of 1`,
      );
    }
    if (primaryActions.length !== 1) {
      failures.push(
        `waiter detail exposes ${primaryActions.length} primary CTA buttons instead of 1`,
      );
    } else if (!primaryActionEnabled) {
      failures.push("waiter detail primary CTA is disabled");
    }
    if (!actionResponse || actionResponse.ok !== true) {
      failures.push(
        `waiter detail primary CTA did not complete successfully (status ${actionResponse?.status ?? "missing"})`,
      );
    }
    if (!(successNotice instanceof HTMLElement)) {
      failures.push(
        "waiter detail primary CTA rendered no visual success confirmation",
      );
    }
    if (!timelineInitiallyClosed) {
      failures.push("waiter detail timeline is not initially collapsed");
    }
    if (!timelineOpened) {
      failures.push("waiter detail timeline summary did not open its history");
    }
    if (timelineSteps.length !== 6) {
      failures.push(
        `waiter detail exposes ${timelineSteps.length} progress steps instead of 6`,
      );
    }
    if (!secondaryOpened) {
      failures.push("waiter detail secondary actions disclosure did not open");
    }
  }

  if (pathname === "/waiter/tables/quality-waiter-table-3/order") {
    const cartReview = document.querySelector("details.wt-cart-review");
    const cartInitiallyClosed =
      cartReview instanceof HTMLDetailsElement && !cartReview.open;
    const cartSummary = cartReview?.querySelector("summary");
    if (cartSummary instanceof HTMLElement && cartInitiallyClosed) {
      cartSummary.click();
      await settle();
    }
    const cartOpenedBySummary =
      cartReview instanceof HTMLDetailsElement && cartReview.open;
    const initialCartItems = await waitFor(() => {
      const count = [...document.querySelectorAll(".wt-cart-item")].filter(
        isVisible,
      ).length;
      return count === 1 ? count : null;
    });
    if (cartSummary instanceof HTMLElement && cartOpenedBySummary) {
      cartSummary.click();
      await settle();
    }
    const cartCollapsedBeforeAdd =
      cartReview instanceof HTMLDetailsElement && !cartReview.open;
    const products = [...document.querySelectorAll(".wt-product")].filter(
      isVisible,
    );
    const product = products[1] ?? products[0];
    if (product instanceof HTMLElement) {
      product.click();
    }
    // Casa pelo FORMATO da rota, nao pelo id da fixture: o que se afirma aqui e
    // "a tela lancou o item e enviou o pedido", nao qual pedido o cenario
    // sorteou. Amarrar no id fazia a assercao quebrar por renomeacao.
    const isOrderItemsPost = (request) =>
      request.method === "POST" &&
      /^\/api\/orders\/[^/]+\/items$/.test(request.path);
    const isOrderSendPatch = (request) =>
      request.method === "PATCH" &&
      /^\/api\/orders\/[^/]+\/send$/.test(request.path);
    const addResponse = await waitFor(() => {
      const request =
        globalThis.__waiterQuality?.requests.find(isOrderItemsPost);
      return request?.status != null ? request : null;
    });
    await settle();
    const cartStayedCollapsedAfterAdd =
      cartReview instanceof HTMLDetailsElement && !cartReview.open;
    const reviewButton = document.querySelector(".wt-cartbar-info");
    if (reviewButton instanceof HTMLButtonElement && !reviewButton.disabled) {
      reviewButton.click();
      await settle();
    }
    const cartOpenedByBar =
      cartReview instanceof HTMLDetailsElement && cartReview.open;
    const cartItemsAfterAdd = await waitFor(() => {
      const count = [...document.querySelectorAll(".wt-cart-item")].filter(
        isVisible,
      ).length;
      return count === 2 ? count : null;
    });
    const sendButton = await waitFor(() => {
      const candidate = document.querySelector(".wt-cartbar .wt-btn-primary");
      return candidate instanceof HTMLButtonElement && !candidate.disabled
        ? candidate
        : null;
    });
    if (sendButton instanceof HTMLElement) sendButton.click();
    const sendResponse = await waitFor(() => {
      const request =
        globalThis.__waiterQuality?.requests.find(isOrderSendPatch);
      return request?.status != null ? request : null;
    });
    const sentReceipt = await waitFor(() => {
      const candidate = document.querySelector(".wt-order-receipt.is-sent");
      return isVisible(candidate) ? candidate : null;
    });
    const sendCount =
      globalThis.__waiterQuality?.requests.filter(isOrderSendPatch).length ?? 0;
    result.checks.push({
      name: "waiter-order-add-and-send",
      productCount: products.length,
      cartInitiallyClosed,
      cartOpenedBySummary,
      cartCollapsedBeforeAdd,
      cartStayedCollapsedAfterAdd,
      cartOpenedByBar,
      initialCartItems,
      cartItemsAfterAdd,
      addStatus: addResponse?.status ?? null,
      addSucceeded: addResponse?.ok === true,
      sendStatus: sendResponse?.status ?? null,
      sendSucceeded: sendResponse?.ok === true,
      sentReceiptVisible: sentReceipt instanceof HTMLElement,
      sendCount,
      finalPathname: window.location.pathname,
      // Sem o log das chamadas, "nao recebeu resposta" nao distingue "a tela
      // nao chamou" de "a fixture nao respondeu" — e as duas causas levam a
      // correcoes opostas.
      requestLog: (globalThis.__waiterQuality?.requests ?? [])
        .filter((request) => request.method !== "GET")
        .map(
          (request) =>
            request.method + " " + request.path + " -> " + request.status,
        ),
    });
    if (!(product instanceof HTMLElement) || !addResponse) {
      failures.push(
        "waiter order product interaction did not receive a response",
      );
    } else if (addResponse.ok !== true) {
      failures.push(
        `waiter order add request failed with status ${addResponse.status}`,
      );
    }
    if (
      !cartInitiallyClosed ||
      !cartOpenedBySummary ||
      !cartCollapsedBeforeAdd
    ) {
      failures.push(
        "waiter order review did not open and close through its summary",
      );
    }
    if (!cartStayedCollapsedAfterAdd) {
      failures.push(
        "waiter order review expanded automatically after adding a product",
      );
    }
    if (!cartOpenedByBar) {
      failures.push("waiter order cart bar did not open the draft review");
    }
    if (initialCartItems !== 1 || cartItemsAfterAdd !== 2) {
      failures.push("waiter order cart did not render the added product");
    }
    if (!(sendButton instanceof HTMLElement) || !sendResponse) {
      failures.push("waiter order send interaction did not receive a response");
    } else if (sendResponse.ok !== true) {
      failures.push(
        `waiter order send request failed with status ${sendResponse.status}`,
      );
    }
    if (!(sentReceipt instanceof HTMLElement)) {
      failures.push("waiter order rendered no confirmed-send receipt");
    }
    if (sendCount !== 1) {
      failures.push(`waiter order emitted ${sendCount} send requests`);
    }
    if (
      window.location.pathname !== "/waiter/tables/quality-waiter-table-3/order"
    ) {
      failures.push(
        "waiter order navigated before send receipt acknowledgement",
      );
    }
  }

  if (pathname === "/waiter/tables/quality-waiter-table-6/checkout") {
    const originalPathname = window.location.pathname;
    // Pedir a conta e informar recebimento sao acoes distintas. O segundo
    // botao e um submit legitimo que aparece depois do handoff; a confirmacao
    // deve retirar somente a acao de pedir a conta, preservando esse fluxo.
    const requestPaymentSelector = '.wt-checkout-page button.wt-btn-primary[type="button"]';
    const sendButton = await waitFor(() => {
      const candidate = document.querySelector(requestPaymentSelector);
      return candidate instanceof HTMLButtonElement && !candidate.disabled ? candidate : null;
    });
    const balanceBefore = document.querySelector(".wt-payment-balance strong")?.textContent?.trim();
    if (sendButton instanceof HTMLElement) sendButton.click();
    const handoffResponse = await waitFor(() => {
      const request = globalThis.__waiterQuality?.requests.find((request) =>
        request.method === "PATCH" && request.path === "/api/bills/quality-waiter-bill-6/request-payment");
      return request?.status != null ? request : null;
    });
    const confirmed = await waitFor(() =>
      !document.querySelector(requestPaymentSelector) &&
      globalThis.__waiterQuality?.handoff?.billStatus === "PAYMENT_REQUESTED" &&
      document.querySelector(".wt-cashier-handoff [role=status]"));
    const balanceAfter = document.querySelector(".wt-payment-balance strong")?.textContent?.trim();
    const financialWrites = (globalThis.__waiterQuality?.requests ?? []).filter((request) =>
      request.method !== "GET" && (
        request.path.startsWith("/api/payments/") ||
        /\/api\/bills\/[^/]+\/(payments|close|split)(?:\/|$)/.test(request.path) ||
        /\/api\/table-sessions\/[^/]+\/close$/.test(request.path)));
    const handoff = globalThis.__waiterQuality?.handoff;
    result.checks.push({
      name: "waiter-checkout-confirmation",
      handoffStatus: handoffResponse?.status ?? null,
      confirmed: confirmed instanceof HTMLElement,
      balanceBefore: balanceBefore ?? null,
      balanceAfter: balanceAfter ?? null,
      financialWrites: financialWrites.length,
      handoff: handoff ?? null,
      stayedOnCheckout: window.location.pathname === originalPathname,
    });
    if (!(sendButton instanceof HTMLElement) || handoffResponse?.ok !== true || !(confirmed instanceof HTMLElement)) {
      failures.push("waiter cashier handoff did not confirm the request-payment response");
    }
    if (!balanceBefore?.includes("132") || balanceAfter !== balanceBefore) {
      failures.push("waiter handoff changed or lost the unpaid balance");
    }
    if (handoff?.billStatus !== "PAYMENT_REQUESTED" || handoff?.paidCents !== 0 || handoff?.sessionStatus !== "OPEN") {
      failures.push("waiter handoff must keep the bill unpaid and the table session open");
    }
    if (financialWrites.length || document.querySelector(".wt-money-input,.wt-terminal,.wt-payment-receipt")) {
      failures.push("waiter mode exposed or invoked a cashier payment operation");
    }
    if (window.location.pathname !== originalPathname) failures.push("waiter handoff navigated before confirmation");
  }

  if (pathname === "/app/tables") {
    /*
     * A SONDA ESCOLHE PELA MESA, NAO PELA POSICAO (17/09/2026).
     *
     * Ate aqui ela pegava `actions[0]` como "mesa livre" e `actions[1]` como
     * "mesa ocupada" — verdade so enquanto o diretorio listava por ordem de
     * cadastro. A fila do salao ordena por URGENCIA, e a mesma posicao passou a
     * cair em outra mesa: as duas primeiras assercoes continuaram passando (nao
     * verificam o estado) e a terceira, que precisa de uma conta aberta para
     * achar a pre-conta, quebrou sem dizer por que.
     *
     * Posicao sempre foi um proxy fragil para o que esta sonda quer de fato.
     * Agora ela nomeia: uma mesa LIVRE e uma mesa com CONTA PEDIDA. Nenhuma
     * assercao mudou; mudou o jeito de achar o sujeito delas.
     */
    const actions = [
      ...document.querySelectorAll(".tbl-row button.is-primary"),
    ];
    const acaoDaMesa = (seletor) => {
      const linha = document.querySelector(seletor);
      const botao = linha?.querySelector("button.is-primary");
      return botao instanceof HTMLElement ? botao : null;
    };
    /*
     * SEM DESCARTE POR POSICAO. O `?? actions[0]` que existia aqui parecia
     * prudencia e era o contrario: quando a faixa sumia, ele abria OUTRA mesa
     * e as assercoes seguintes falavam da tela errada. Faltar o sujeito e uma
     * falha do fixture, e e assim que ela precisa aparecer.
     */
    const open = acaoDaMesa('.tbl-row[data-band="free"]');
    if (!(open instanceof HTMLElement) || actions.length < 2) {
      failures.push(
        "table directory exposes no free table in the salon queue (fixture lost the free band)",
      );
      return result;
    }
    open.click();
    let dialog = await waitFor(() =>
      document.querySelector(
        ".table-operation-v2-shell .salon-modal.table-operation-v2",
      ),
    );
    const visible =
      dialog instanceof HTMLElement &&
      dialog.getBoundingClientRect().width > 0 &&
      getComputedStyle(dialog).visibility !== "hidden";
    const freeRect = rect(dialog);
    const modernFreeState =
      dialog?.classList.contains("table-operation-v2") ?? false;
    const freeBackgroundImage =
      dialog instanceof HTMLElement
        ? getComputedStyle(dialog).backgroundImage
        : null;
    result.checks.push({
      name: "table-operation-free-modal",
      visible,
      modernFreeState,
      freeRect,
      freeBackgroundImage,
    });
    if (!visible) failures.push("table primary action did not open its modal");
    if (!modernFreeState)
      failures.push("free table modal still uses the legacy design");
    if (freeBackgroundImage && freeBackgroundImage !== "none") {
      failures.push(
        "free table modal uses a forbidden gradient or image background",
      );
    }
    if (
      freeRect &&
      (freeRect.top < -1 ||
        freeRect.left < -1 ||
        freeRect.right > window.innerWidth + 1 ||
        freeRect.bottom > window.innerHeight + 1)
    ) {
      failures.push("free table modal escapes the viewport");
    }

    const close = dialog?.querySelector(
      ".salon-modal-back, .salon-modal-close",
    );
    if (close instanceof HTMLElement) {
      close.click();
      await settle();
    }
    /*
      RECONSULTA A LISTA, NAO REUSA O NO ANTIGO.

      Ate 17/08/2026 a operacao de mesa era um portal por cima do diretorio, e
      o diretorio continuava montado atras dela — entao um no capturado antes
      de abrir seguia vivo depois de fechar. Agora a operacao E a tela da
      secao: voltar REMONTA a lista, e `actions[1]` vira um no solto do
      documento. Clicar nele nao faz nada, e o gate reportava "nao chegou ao
      estado de trabalho", "0 produtos" e "sem aba de conta" — tres sintomas de
      um clique que nunca aconteceu.
    */
    const acoesAtuais = [
      ...document.querySelectorAll(".tbl-row button.is-primary"),
    ];
    /*
     * A mesa EM ATENDIMENTO e a que esta sonda precisa: sessao aberta, pedido
     * em andamento e conta viva, entao a operacao abre no bloco de pedido (o
     * estado `is-work` que a assercao seguinte exige) e a aba Conta tem a
     * pre-conta.
     *
     * Nao serve a mesa com CONTA PEDIDA: ela abre direto no fechamento, sem
     * bloco de pedido — foi exatamente o que a primeira versao desta correcao
     * escolheu, e as tres assercoes de trabalho cairam juntas.
     */
    const occupiedAction = acaoDaMesa('.tbl-row[data-band="service"]');
    if (!(occupiedAction instanceof HTMLElement)) {
      /*
       * Em 17/09/2026 esta faixa ficou vazia porque a sessao do fixture
       * nascia com data cravada e envelhecia sozinha ate virar "sessao
       * esquecida". O descarte por posicao escondeu a causa por quase uma
       * hora de execucao; agora ela se nomeia.
       */
      failures.push(
        `table directory exposes no table in service (${acoesAtuais.length} rows with a primary action)`,
      );
    }
    if (occupiedAction instanceof HTMLElement) {
      occupiedAction.click();
      dialog = await waitFor(() =>
        document.querySelector(
          ".table-operation-v2-shell .salon-modal.table-operation-v2",
        ),
      );
      const workPanel = await waitFor(() =>
        document.querySelector(
          ".table-operation-v2.is-work .salon-comanda-pad, .table-operation-v2.is-work .salon-comanda",
        ),
      );
      const occupiedRect = rect(dialog);
      const modernOccupiedState =
        dialog?.classList.contains("table-operation-v2") ?? false;
      const productCount =
        dialog?.querySelectorAll(".pad-tile, .salon-prod").length ?? 0;
      const primaryAction = dialog?.querySelector(
        ".table-operation-v2-primary-action, .salon-order-send",
      );
      const primaryStyle =
        primaryAction instanceof HTMLElement
          ? getComputedStyle(primaryAction)
          : null;
      result.checks.push({
        name: "table-operation-occupied-modal",
        visible: dialog instanceof HTMLElement,
        modernOccupiedState,
        workPanelVisible: workPanel instanceof HTMLElement,
        productCount,
        occupiedRect,
        primaryBackground: primaryStyle?.backgroundColor ?? null,
        primaryBackgroundImage: primaryStyle?.backgroundImage ?? null,
      });
      if (!modernOccupiedState || !(workPanel instanceof HTMLElement)) {
        failures.push(
          "occupied table modal did not reach the redesigned work state",
        );
      }
      if (productCount < 3) {
        failures.push(
          `occupied table modal renders only ${productCount} menu products`,
        );
      }
      if (
        primaryStyle?.backgroundImage &&
        primaryStyle.backgroundImage !== "none"
      ) {
        failures.push(
          "occupied table primary action uses a forbidden gradient",
        );
      }
      if (
        occupiedRect &&
        (occupiedRect.top < -1 ||
          occupiedRect.left < -1 ||
          occupiedRect.right > window.innerWidth + 1 ||
          occupiedRect.bottom > window.innerHeight + 1)
      ) {
        failures.push("occupied table modal escapes the viewport");
      }

      const customizerTrigger = dialog?.querySelector(
        ".pad-tile-config, .salon-prod-config",
      );
      if (!(customizerTrigger instanceof HTMLElement)) {
        failures.push("table operation fixture exposes no product customizer");
      } else {
        customizerTrigger.focus({ preventScroll: true });
        customizerTrigger.click();
        const customizer = await waitFor(() => {
          const candidate = dialog?.querySelector(
            '.salon-customizer[role="dialog"][aria-modal="true"]',
          );
          return isVisible(candidate) ? candidate : null;
        });
        await settle();
        /*
          A REGIAO COBERTA PELO PERSONALIZADOR PRECISA FICAR INERTE.

          O que se exige nao mudou; o que mudou foi de quantas partes ela e
          feita. Ate a comanda rapida (10/08/2026) o cardapio eram duas caixas
          irmas — `.salon-menu-controls` e `.salon-menu-scroll` — e as duas
          precisavam do par `inert` + `aria-hidden`. Agora cardapio e rodada
          vivem dentro de um hospedeiro so, `.salon-pad-host`, que carrega o
          par. Conferir as partes antigas pelo nome faria o gate reprovar uma
          tela CORRETA por causa do nome da classe; conferir "toda regiao
          coberta que existir" continua reprovando a tela errada.
        */
        const underlayRegions = [
          ...(dialog?.querySelectorAll(
            ".salon-pad-host, .salon-menu-controls, .salon-menu-scroll",
          ) ?? []),
        ];
        const underlayInert =
          underlayRegions.length > 0 &&
          underlayRegions.every(
            (region) =>
              region.hasAttribute("inert") &&
              region.getAttribute("aria-hidden") === "true",
          );
        const customizerFocused = Boolean(
          customizer instanceof HTMLElement &&
          customizer.contains(document.activeElement),
        );
        document.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
        const customizerClosed = await waitFor(
          () => !dialog?.querySelector(".salon-customizer") || null,
        );
        await settle();
        const parentStillOpen = Boolean(
          document.querySelector(
            ".table-operation-v2-shell .table-operation-v2",
          ),
        );
        const customizerFocusRestored =
          document.activeElement === customizerTrigger;
        result.checks.push({
          name: "table-operation-customizer-lifecycle",
          visible: customizer instanceof HTMLElement,
          underlayInert,
          customizerFocused,
          customizerClosed: Boolean(customizerClosed),
          parentStillOpen,
          customizerFocusRestored,
        });
        if (!(customizer instanceof HTMLElement)) {
          failures.push("product customizer does not open as a nested dialog");
        }
        if (!underlayInert) {
          failures.push(
            "product customizer leaves covered menu controls interactive",
          );
        }
        if (!customizerFocused) {
          failures.push("product customizer did not receive keyboard focus");
        }
        if (!customizerClosed || !parentStillOpen) {
          failures.push(
            "Escape does not close only the topmost product customizer",
          );
        }
        if (!customizerFocusRestored) {
          failures.push(
            "product customizer does not restore its trigger focus",
          );
        }
      }

      const accountTab = dialog?.querySelector("#table-operation-tab-conta");
      if (accountTab instanceof HTMLElement) {
        accountTab.click();
        await waitFor(() =>
          dialog?.querySelector("#table-operation-panel-conta"),
        );
        const preBillTrigger = findButtonByText("pré-conta", dialog);
        await auditDialogLifecycle({
          name: "nested-document-preview",
          opener: preBillTrigger,
          dialogSelector: '.doc-modal[role="dialog"][aria-modal="true"]',
          reopen: false,
        });
        const tableParentSurvived = Boolean(
          document.querySelector(
            ".table-operation-v2-shell .table-operation-v2",
          ),
        );
        result.checks.push({
          name: "nested-document-parent-survival",
          tableParentSurvived,
        });
        if (!tableParentSurvived) {
          failures.push("closing document preview also closes table operation");
        }
      } else {
        failures.push("occupied table modal exposes no account tab");
      }
    }
  }

  if (pathname === "/app/delivery") {
    const vehicleMarkers = document.querySelectorAll(
      ".rd-vehicle-art, .rd-courier-vehicle",
    ).length;
    const hasEmoji = /[\u{1F6B2}\u{1F6F5}\u{1F697}\u{1F3CD}]/u.test(
      document.body.innerText,
    );
    result.checks.push({
      name: "delivery-vector-vehicles",
      vehicleMarkers,
      hasEmoji,
    });
    if (hasEmoji) failures.push("delivery renders emoji vehicle markers");
    if (vehicleMarkers === 0) {
      failures.push("delivery renders no professional vector vehicle marker");
    }

    /*
     * The team is a disclosure with a bounded, scrollable list. Open it through
     * its visible summary, then make each card reachable before measuring it.
     * Requiring all cards to fit simultaneously measures hidden/offscreen DOM,
     * not whether the operator can reach the full card. Clipping and occlusion
     * remain failures after the user-equivalent disclosure/scroll interaction.
     * Avatar ink outside its box remains covered by the existing CSS contract.
     */
    const dock = document.querySelector(".rd-panel");
    const team = dock?.querySelector("details.rd-couriers");
    const teamToggle = team?.querySelector(":scope > summary");
    const courierHitReachable = (element) => {
      if (!(element instanceof HTMLElement) || !isVisible(element)) return false;
      const box = element.getBoundingClientRect();
      const dx = Math.min(6, box.width / 4);
      const dy = Math.min(6, box.height / 4);
      return [
        [box.left + box.width / 2, box.top + box.height / 2],
        [box.left + dx, box.top + dy],
        [box.right - dx, box.top + dy],
        [box.left + dx, box.bottom - dy],
        [box.right - dx, box.bottom - dy],
      ].every(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return hit === element || (hit && element.contains(hit));
      });
    };
    const teamInitiallyOpen = team instanceof HTMLDetailsElement && team.open;
    let teamToggleReachable = false;
    if (!(team instanceof HTMLDetailsElement) || !(teamToggle instanceof HTMLElement)) {
      failures.push("delivery dock exposes no courier disclosure");
    } else {
      teamToggle.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      await settle();
      teamToggleReachable = courierHitReachable(teamToggle);
      if (!teamToggleReachable) {
        failures.push("delivery courier disclosure is clipped or covered");
      } else if (!team.open) {
        teamToggle.click();
        await settle();
      }
      if (!team.open) failures.push("delivery courier disclosure did not open");
    }

    const fiches = [...document.querySelectorAll(".rd-panel .rd-courier")];
    const ficheChecks = [];
    if (team instanceof HTMLDetailsElement && team.open) {
      for (const fiche of fiches) {
        fiche.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        await settle();
        const box = fiche.getBoundingClientRect();
        const clip = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
        for (let ancestor = fiche.parentElement; ancestor; ancestor = ancestor.parentElement) {
          const bounds = ancestor.getBoundingClientRect();
          const style = getComputedStyle(ancestor);
          if (ancestor === dock || /^(auto|scroll|hidden|clip)$/.test(style.overflowX)) {
            clip.left = Math.max(clip.left, bounds.left + ancestor.clientLeft);
            clip.right = Math.min(clip.right, bounds.left + ancestor.clientLeft + ancestor.clientWidth);
          }
          if (ancestor === dock || /^(auto|scroll|hidden|clip)$/.test(style.overflowY)) {
            clip.top = Math.max(clip.top, bounds.top + ancestor.clientTop);
            clip.bottom = Math.min(clip.bottom, bounds.top + ancestor.clientTop + ancestor.clientHeight);
          }
          if (ancestor === dock) break;
        }
        const clipped = !isVisible(fiche) ||
          box.top < clip.top - 0.5 || box.bottom > clip.bottom + 0.5 ||
          box.left < clip.left - 0.5 || box.right > clip.right + 0.5;
        ficheChecks.push({
          label: fiche.textContent.trim().slice(0, 100),
          bounds: rect(fiche), clip, clipped,
          hitReachable: !clipped && courierHitReachable(fiche),
        });
      }
    }
    const dockBox = dock?.getBoundingClientRect();
    const clippedFiches = ficheChecks.filter((fiche) => fiche.clipped);
    const occludedFiches = ficheChecks.filter((fiche) => !fiche.clipped && !fiche.hitReachable);
    result.checks.push({
      name: "delivery-dock-fiches",
      teamInitiallyOpen, teamToggleReachable,
      teamOpen: team instanceof HTMLDetailsElement && team.open,
      fiches: fiches.length, inspected: ficheChecks.length,
      clipped: clippedFiches.length, occluded: occludedFiches.length,
      ficheChecks,
      dockBottom: dockBox ? Math.round(dockBox.bottom) : null,
      viewportHeight: window.innerHeight,
      layout: [".rd-panel", ".rd-couriers", ".rd-fiches"].map((selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return { selector, height: box.height, top: box.top, width: box.width,
          scrollHeight: node.scrollHeight, clientHeight: node.clientHeight,
          scrollTop: node.scrollTop, overflowY: style.overflowY,
          flex: style.flex, display: style.display, flexDirection: style.flexDirection,
          maxHeight: style.maxHeight, gridTemplateRows: style.gridTemplateRows };
      }),
    });
    if (!dockBox) failures.push("delivery renders no dispatch dock");
    if (fiches.length === 0) failures.push("delivery dock renders no courier fiche");
    if (ficheChecks.length !== fiches.length) failures.push("delivery dock could not inspect every courier fiche");
    if (clippedFiches.length > 0) {
      failures.push(`delivery dock clips ${clippedFiches.length} of ${fiches.length} courier fiche(s) after scrolling`);
    }
    if (occludedFiches.length > 0) {
      failures.push(`delivery dock covers ${occludedFiches.length} of ${fiches.length} courier fiche(s) after scrolling`);
    }

    const rootWidth = document.documentElement.getBoundingClientRect().width;
    const pageBox = document.querySelector(".rd-page")?.getBoundingClientRect();
    const rightBand = Math.round(window.innerWidth - rootWidth);
    result.checks.push({
      name: "delivery-map-right-band",
      innerWidth: window.innerWidth,
      rootWidth: Math.round(rootWidth),
      pageRight: pageBox ? Math.round(pageBox.right) : null,
      rightBand,
    });
    if (rightBand > 0) {
      failures.push(
        `delivery page leaves a ${rightBand}px band at the right of the window (scrollbar gutter)`,
      );
    }
    if (pageBox && Math.round(pageBox.right) < window.innerWidth) {
      failures.push(
        `delivery map ends at ${Math.round(pageBox.right)}px in a ${window.innerWidth}px window`,
      );
    }

    // "O mapa e a tela" (17/09/2026): cadastrar mora na secao da equipe, na
    // base do dock. Desde 27/09/2026 e uma acao da barra da equipe
    // (`.rd-couriers .rd-team-register`), nao mais uma ficha tracejada — o
    // texto continua sendo a assinatura, e o toque tem de alcanca-la.
    const registerCourier = [
      ...document.querySelectorAll(".rd-couriers button"),
    ].find((button) => button.textContent?.includes("Cadastrar"));
    if (!(registerCourier instanceof HTMLElement)) {
      failures.push("delivery exposes no courier registration action");
    } else {
      registerCourier.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      await settle();
      if (!courierHitReachable(registerCourier)) {
        failures.push("delivery courier registration action is clipped or covered");
      } else {
        registerCourier.click();
      }
      await settle();
      const courierDialog = document.querySelector(
        '.rd-modal[role="dialog"][aria-modal="true"]',
      );
      const courierDialogVisible =
        courierDialog instanceof HTMLElement &&
        courierDialog.getBoundingClientRect().width > 0 &&
        getComputedStyle(courierDialog).visibility !== "hidden";
      result.checks.push({
        name: "delivery-courier-modal",
        visible: courierDialogVisible,
      });
      if (!courierDialogVisible) {
        failures.push("courier registration action did not open its modal");
      }
    }
  }

  if (pathname === "/app/orders") {
    /*
     * O "Novo pedido" (08/11/2026) e um modal so, que pagina em vez de rolar
     * (`.np-body` sem estouro). A entrega vive dentro dele (W3, 09/11/2026):
     * a aba Entrega troca o passo no MESMO dialogo (cliente e endereco), com o
     * foco dentro, contido na tela e sem rolagem; Esc fecha (pondo em espera)
     * e devolve o foco ao "Novo pedido". A mesa tambem (W4, 09/11/2026): a aba
     * Mesa troca o passo para a grade de mesas no MESMO dialogo, contida, com
     * o foco dentro e sem rolagem (quem nao lanca em mesa nao ve a aba).
     */
    const orderOpener = findButtonByText("novo pedido");
    await auditDialogLifecycle({
      name: "order-intake",
      opener: orderOpener,
      dialogSelector: '.np-modal[role="dialog"][aria-modal="true"]',
    });

    const intake = document.querySelector(
      '.np-modal[role="dialog"][aria-modal="true"]',
    );
    const deliveryTrigger = intake
      ? intake.querySelector('.np-seg [role="radio"][aria-keyshortcuts="Alt+3"]')
      : null;
    if (!(deliveryTrigger instanceof HTMLElement)) {
      failures.push("order intake exposes no delivery channel");
    } else {
      deliveryTrigger.focus({ preventScroll: true });
      deliveryTrigger.click();
      const step = await waitFor(() => {
        const dialog = document.querySelector('.np-modal[role="dialog"][aria-modal="true"]');
        const phone = dialog?.querySelector("#np-phone");
        return phone && isVisible(phone) ? dialog : null;
      });
      await settle();
      const dialogs = document.querySelectorAll('.np-modal[role="dialog"]').length;
      const deliveryRect = rect(step);
      const deliveryFocused = Boolean(
        step instanceof HTMLElement && step.contains(document.activeElement),
      );
      const deliveryContained = Boolean(
        deliveryRect &&
        deliveryRect.top >= -1 &&
        deliveryRect.left >= -1 &&
        deliveryRect.right <= window.innerWidth + 1 &&
        deliveryRect.bottom <= window.innerHeight + 1,
      );
      const body = step?.querySelector(".np-body");
      const bodyOverflow = body ? body.scrollHeight - body.clientHeight : null;
      const transitionBodyLocked =
        getComputedStyle(document.body).overflow === "hidden";
      // O Esc parte da ENTREGA, como antes da Mesa existir: uma camada de Esc
      // presa ao endereco nao passa verde medida a partir de outro passo. A
      // Mesa vem depois, num ciclo proprio, com o Esc e a volta do foco dela.
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      // Comanda viva (>= 1280 px, 13/11/2026): o 1o Esc fecha a folha
      // "Cliente e endereco" (volta aos itens, nada se perde); o 2o fecha.
      await settle();
      if (document.querySelector(".np-modal[data-novo]") && !document.querySelector(".np-modal .np-client")) {
        document.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
        );
      }
      const deliveryClosed = await waitFor(
        () => !document.querySelector(".np-modal") || null,
      );
      await settle();
      const handoffFocusRestored = document.activeElement === orderOpener ||
        Boolean(document.activeElement?.closest(".orders-resume-held"));
      result.checks.push({
        name: "order-delivery-step",
        visible: step instanceof HTMLElement,
        sameDialog: dialogs === 1,
        deliveryRect,
        deliveryContained,
        deliveryFocused,
        bodyOverflow,
        transitionBodyLocked,
        deliveryClosed: Boolean(deliveryClosed),
        handoffFocusRestored,
      });
      if (!(step instanceof HTMLElement) || !deliveryContained || dialogs !== 1) {
        failures.push("delivery channel does not open inside the same contained dialog");
      }
      if (!deliveryFocused) {
        failures.push("delivery step did not keep focus inside the dialog");
      }
      if (bodyOverflow === null || bodyOverflow > 2) {
        failures.push("delivery step scrolls inside the order dialog");
      }
      if (!transitionBodyLocked) {
        failures.push("delivery step briefly unlocks background scroll");
      }
      if (!deliveryClosed || !handoffFocusRestored) {
        failures.push(
          "order dialog on the delivery step does not close and restore its launcher",
        );
      }

      /*
       * A MESA, NUM CICLO PROPRIO (revisao da Mesa, 52 e 59). O "Novo pedido"
       * reabre (rascunho vazio nao fica em espera; se a reabertura retomar um,
       * a aba Mesa troca o canal dele do mesmo jeito) e a aba Mesa abre a grade
       * no MESMO dialogo. Mede o que esta tela pode errar: a grade de verdade
       * (e nao "carregando" nem o erro), o foco no ladrilho, a pagina estavel,
       * o corte (`overflow: hidden` esconde sem rolar), o contraste do
       * subtexto tingido e as paginas que somam o total que a grade declara.
       * Abaixo de 1366 px a lista vem com 40 mesas desde o carregamento (a
       * fixture decide, so em Pedidos): o filtro e as paginas passam pelo
       * portao, e o Esc no filtro so limpa o texto. De 1366 px para cima, as 8
       * mesas da fixture compartilhada, sem filtro.
       */
      const tableCheck = { name: "order-table-step", present: false };
      let tableDialog = null;
      if (deliveryClosed && orderOpener?.isConnected) {
        orderOpener.click();
        tableDialog = await waitFor(() => {
          const dialog = document.querySelector('.np-modal[role="dialog"][aria-modal="true"]');
          return dialog && isVisible(dialog) ? dialog : null;
        });
        await settle();
      }
      const tableTrigger = tableDialog?.querySelector(
        '.np-seg [role="radio"][aria-keyshortcuts="Alt+4"]',
      );
      tableCheck.present = tableTrigger instanceof HTMLElement;
      // O dono da fixture lanca em mesa (mesas, pedido, itens e envio): sem a
      // aba, o passo nao foi medido — e isso e defeito, nao um caso a pular.
      if (!tableCheck.present) {
        failures.push("order intake hides the table channel from the fixture owner");
      }
      if (tableTrigger instanceof HTMLElement) {
        // O mesmo valor que a fixture usa para responder GET /api/tables (a
        // regra fica so la; ligar aqui seria tarde: o painel ja leu as mesas).
        const manyTables = globalThis.__restaurantOsQualityManyTables === true;
        tableCheck.scenario = manyTables ? "many-tables" : "fixture-tables";
        // Como o toque de verdade: o radio recebe o foco antes do clique.
        tableTrigger.focus({ preventScroll: true });
        tableTrigger.click();
        const panel = await waitFor(() => {
          const dialog = document.querySelector('.np-modal[role="dialog"][aria-modal="true"]');
          const mesa = dialog?.querySelector(".np-mesa");
          return mesa && isVisible(mesa) ? mesa : null;
        });
        // A grade de verdade, e nao o "carregando": pelo menos um ladrilho.
        const grid = await waitFor(() => {
          const tables = document.querySelector('.np-modal[role="dialog"][aria-modal="true"] .np-tables');
          return tables && [...tables.querySelectorAll(".np-table")].some(isVisible) ? tables : null;
        });
        await settle();
        const dialog = document.querySelector('.np-modal[role="dialog"][aria-modal="true"]');
        tableCheck.gridVisible = grid instanceof HTMLElement;
        // Nenhum aviso de erro dentro do passo (a leitura das mesas falhou).
        tableCheck.alerts = dialog?.querySelectorAll(".np-mesa [role='alert']").length ?? null;
        // O foco chega ao ladrilho (ou ao "Tentar de novo"), e nao so ao dialogo:
        // a grade cumpre o foco pendente ao chegar, dois quadros depois.
        tableCheck.focusOnGrid = Boolean(
          await waitFor(() => document.activeElement?.matches?.(".np-table, #np-tables-retry") || null, 1_000),
        );
        if (grid instanceof HTMLElement && dialog instanceof HTMLElement) {
          // A grade e relida a cada medida: filtrar ou paginar pode refaze-la.
          const gridOf = () => dialog.querySelector(".np-mesa-grid .np-tables");
          const tilesOf = () => [...(gridOf()?.querySelectorAll(".np-table") ?? [])].filter(isVisible);
          const codesOf = () => tilesOf().map((tile) => tile.querySelector("b")?.textContent ?? "");
          const declared = () => ({
            pageSize: Number(gridOf()?.dataset.pageSize),
            total: Number(gridOf()?.dataset.total),
          });
          const { pageSize, total } = declared();
          const firstPage = codesOf();
          // Medida duas vezes, com um intervalo: a pagina nao muda sozinha.
          await settle();
          await new Promise((resolvePromise) => window.setTimeout(resolvePromise, 250));
          tableCheck.stablePage = JSON.stringify(codesOf()) === JSON.stringify(firstPage);
          tableCheck.pageSize = pageSize;
          tableCheck.total = total;
          tableCheck.tiles = firstPage.length;
          // Corte: `overflow: hidden` esconde sem rolar, entao cada peca e
          // conferida contra quem a contem e contra a janela (folga de 1 px).
          const inside = (inner, outer) =>
            Boolean(
              inner &&
              outer &&
              inner.left >= outer.left - 1 &&
              inner.top >= outer.top - 1 &&
              inner.right <= outer.right + 1 &&
              inner.bottom <= outer.bottom + 1,
            );
          const windowRect = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
          const box = dialog.querySelector(".np-tablesbox");
          const clippedTiles = () => tilesOf().filter((tile) => !inside(rect(tile), rect(box))).length;
          tableCheck.tilesClipped = clippedTiles();
          tableCheck.boxOverflow = box instanceof HTMLElement ? box.scrollHeight - box.clientHeight : null;
          const column = dialog.querySelector(".np-col.np-work") ?? dialog.querySelector(".np-main") ?? dialog;
          const side = dialog.querySelector(".np-mesa-side");
          tableCheck.sideContained = inside(rect(side), rect(column)) && inside(rect(side), windowRect);
          const goOn = [...dialog.querySelectorAll("#np-go-menu, #np-skip, #np-next")].find(isVisible) ?? null;
          tableCheck.actionContained = goOn ? inside(rect(goOn), windowRect) : null;
          // Contraste do subtexto do ladrilho tingido, em cada tom presente: a
          // mesma conta da varredura da pagina (WCAG; a cor convertida pelo
          // proprio Chromium), aqui porque a grade so existe com o passo aberto.
          // Ladrilho travado (`aria-disabled`) e componente inativo: fica fora.
          const paintCanvas = document.createElement("canvas");
          paintCanvas.width = paintCanvas.height = 1;
          const paint = paintCanvas.getContext("2d", { willReadFrequently: true });
          const rgba = (value) => {
            if (!paint || !CSS.supports("color", value)) return null;
            paint.clearRect(0, 0, 1, 1);
            paint.fillStyle = value;
            paint.fillRect(0, 0, 1, 1);
            const [red, green, blue, alpha] = paint.getImageData(0, 0, 1, 1).data;
            return { red, green, blue, alpha: alpha / 255 };
          };
          const over = (top, bottom) => {
            const alpha = top.alpha + bottom.alpha * (1 - top.alpha);
            if (!alpha) return { red: 0, green: 0, blue: 0, alpha: 0 };
            const mix = (a, b) => (a * top.alpha + b * bottom.alpha * (1 - top.alpha)) / alpha;
            return { red: mix(top.red, bottom.red), green: mix(top.green, bottom.green), blue: mix(top.blue, bottom.blue), alpha };
          };
          const luminance = (color) => {
            const [red, green, blue] = [color.red, color.green, color.blue].map((channel) => {
              const value = channel / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
          };
          const contrastOf = (element) => {
            if (!(element instanceof HTMLElement)) return null;
            let background = { red: 0, green: 0, blue: 0, alpha: 0 };
            for (let node = element; node && background.alpha < 1; node = node.parentElement) {
              const layer = rgba(getComputedStyle(node).backgroundColor);
              if (!layer) return null;
              background = over(background, layer);
            }
            background = over(background, { red: 255, green: 255, blue: 255, alpha: 1 });
            const foreground = rgba(getComputedStyle(element).color);
            if (!foreground) return null;
            const text = over(foreground, background);
            const [lighter, darker] = [luminance(text), luminance(background)].sort((a, b) => b - a);
            return (lighter + 0.05) / (darker + 0.05);
          };
          tableCheck.lowContrast = [
            ...new Set(
              tilesOf()
                .filter((tile) => tile.getAttribute("aria-disabled") !== "true")
                .map((tile) => ({ tone: tile.dataset.tone, ratio: contrastOf(tile.querySelector("small")) }))
                .filter((entry) => entry.ratio !== null && entry.ratio + 0.01 < 4.5)
                .map((entry) => `${entry.tone} ${entry.ratio.toFixed(2)}:1`),
            ),
          ];
          // Percorre as paginas: cada uma tem o tamanho que a grade declara, e
          // juntas somam o total, sem mesa repetida nem faltando. Nenhuma pagina
          // corta ladrilho.
          const seen = [...firstPage];
          let pagesOk = Number.isInteger(pageSize) && pageSize > 0 && firstPage.length === Math.min(pageSize, total);
          let pages = 1;
          const next = [...(dialog.querySelector(".np-mesa-grid .np-pager")?.querySelectorAll("button") ?? [])].at(-1);
          for (let guard = 0; next && next.getAttribute("aria-disabled") !== "true" && guard < 20; guard += 1) {
            next.click();
            await settle();
            pages += 1;
            const page = codesOf();
            if (page.length !== Math.min(pageSize, total - seen.length)) pagesOk = false;
            tableCheck.tilesClipped += clippedTiles();
            seen.push(...page);
          }
          tableCheck.pages = pages;
          tableCheck.pagesOk = pagesOk && seen.length === total && new Set(seen).size === seen.length;
          if (manyTables) {
            // O filtro aparece com mais de 16 mesas e filtra pelo numero: "1"
            // deixa as mesas cujo codigo tem 1 (01, 10-19, 21, 31), na ordem, a
            // partir da 1a pagina. O Esc com texto so limpa o filtro: o dialogo
            // fica, com as 40 de volta.
            const filter = dialog.querySelector("#np-tfilter");
            tableCheck.filterVisible = isVisible(filter);
            if (filter instanceof HTMLInputElement && tableCheck.filterVisible) {
              filter.focus({ preventScroll: true });
              setInputValue(filter, "1");
              await settle();
              const expected = seen.filter((code) => code.includes("1") || Number(code) === 1);
              const after = declared();
              const shown = codesOf();
              tableCheck.filterTotal = after.total;
              tableCheck.filterOk =
                expected.length > 0 &&
                after.total === expected.length &&
                JSON.stringify(shown) === JSON.stringify(expected.slice(0, Math.min(after.pageSize, expected.length)));
              filter.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: "Escape",
                  code: "Escape",
                  bubbles: true,
                  cancelable: true,
                }),
              );
              await settle();
              tableCheck.filterEscClears =
                filter.isConnected &&
                filter.value === "" &&
                Boolean(document.querySelector('.np-modal[role="dialog"][aria-modal="true"]')) &&
                declared().total === total;
            }
          }
          // Escolher uma mesa livre nao reorganiza a grade (revisao da Mesa 29
          // e 48): o lado tem a mesma medida com e sem mesa, entao cada
          // ladrilho fica onde estava. O cartao da mesa escolhida cabe inteiro
          // na coluna e na janela, sem nada escondido pelo `overflow: hidden`.
          // O toque so escolhe (nao segue aos itens); o rascunho com a mesa fica
          // em espera no Esc, e o localStorage e limpo a cada caso.
          const rectsOf = () =>
            new Map(tilesOf().map((tile) => [tile.querySelector("b")?.textContent ?? "", rect(tile)]));
          const beforePick = rectsOf();
          const freeTile = tilesOf().find(
            (tile) => tile.dataset.tone === "free" && tile.getAttribute("aria-disabled") !== "true",
          );
          tableCheck.pickedFree = freeTile instanceof HTMLElement;
          if (freeTile instanceof HTMLElement) {
            freeTile.click();
            await waitFor(() => dialog.querySelector(".np-mesa-side .np-tdetail") || null);
            await settle();
            const afterPick = rectsOf();
            tableCheck.gridStableOnPick =
              beforePick.size > 0 &&
              [...beforePick].every(([code, was]) => {
                const now = afterPick.get(code);
                return Boolean(
                  now &&
                  Math.abs(now.left - was.left) <= 1 &&
                  Math.abs(now.top - was.top) <= 1 &&
                  Math.abs(now.width - was.width) <= 1 &&
                  Math.abs(now.height - was.height) <= 1,
                );
              });
            const card = dialog.querySelector(".np-mesa-side .np-tdetail");
            tableCheck.cardContained = inside(rect(card), rect(column)) && inside(rect(card), windowRect);
            tableCheck.cardOverflow = card instanceof HTMLElement ? card.scrollHeight - card.clientHeight : null;
            const goOnPicked = [...dialog.querySelectorAll("#np-go-menu, #np-skip, #np-next")].find(isVisible) ?? null;
            tableCheck.actionContainedOnPick = goOnPicked ? inside(rect(goOnPicked), windowRect) : null;
          }
        }
        const tableRect = rect(dialog);
        const tableBody = dialog?.querySelector(".np-body");
        tableCheck.visible = panel instanceof HTMLElement;
        tableCheck.sameDialog = document.querySelectorAll('.np-modal[role="dialog"]').length === 1;
        tableCheck.contained = Boolean(
          tableRect &&
          tableRect.top >= -1 &&
          tableRect.left >= -1 &&
          tableRect.right <= window.innerWidth + 1 &&
          tableRect.bottom <= window.innerHeight + 1,
        );
        tableCheck.focused = Boolean(dialog?.contains(document.activeElement));
        tableCheck.bodyOverflow = tableBody ? tableBody.scrollHeight - tableBody.clientHeight : null;
        tableCheck.transitionBodyLocked = getComputedStyle(document.body).overflow === "hidden";
        // O Esc a partir da Mesa fecha (pondo em espera) e devolve o foco.
        document.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
        // Comanda viva (>= 1280 px): o 1o Esc fecha a folha "Qual mesa?" (volta
        // aos itens); o 2o poe em espera e devolve o foco.
        await settle();
        if (document.querySelector(".np-modal[data-novo]") && !document.querySelector(".np-modal .np-client")) {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
          );
        }
        tableCheck.closed = Boolean(await waitFor(() => !document.querySelector(".np-modal") || null));
        await settle();
        tableCheck.focusRestored = document.activeElement === orderOpener ||
          Boolean(document.activeElement?.closest(".orders-resume-held"));
        if (!tableCheck.visible || !tableCheck.sameDialog || !tableCheck.contained) {
          failures.push("table channel does not open inside the same contained dialog");
        }
        if (!tableCheck.focused) {
          failures.push("table step did not keep focus inside the dialog");
        }
        if (tableCheck.bodyOverflow === null || tableCheck.bodyOverflow > 2) {
          failures.push("table step scrolls inside the order dialog");
        }
        if (!tableCheck.transitionBodyLocked) {
          failures.push("table step briefly unlocks background scroll");
        }
        if (!tableCheck.closed || !tableCheck.focusRestored) {
          failures.push("order dialog on the table step does not close and restore its launcher");
        }
        if (!tableCheck.gridVisible) {
          failures.push("table step shows no table grid");
        } else {
          if (tableCheck.alerts !== 0) {
            failures.push("table step shows an error inside the grid");
          }
          if (!tableCheck.focusOnGrid) {
            failures.push("table step did not put focus on a table tile");
          }
          if (!tableCheck.stablePage) {
            failures.push("table grid page changed by itself");
          }
          if (!tableCheck.pagesOk) {
            failures.push("table grid pages do not add up to the tables it declares");
          }
          if (tableCheck.tilesClipped) {
            failures.push(`${tableCheck.tilesClipped} table tile(s) clipped by the grid box`);
          }
          if (tableCheck.boxOverflow === null || tableCheck.boxOverflow > 2) {
            failures.push("table grid box hides overflowing tiles");
          }
          if (!tableCheck.sideContained) {
            failures.push("table side panel leaves its column or the window");
          }
          if (tableCheck.actionContained === false) {
            failures.push("table step action leaves the window");
          }
          if (tableCheck.lowContrast?.length) {
            failures.push(`table tile subtext contrast below 4.5:1 (${tableCheck.lowContrast.join(", ")})`);
          }
          if (tableCheck.pickedFree) {
            if (!tableCheck.gridStableOnPick) {
              failures.push("choosing a table reorganizes the table grid");
            }
            if (!tableCheck.cardContained) {
              failures.push("chosen table card leaves its column or the window");
            }
            if (tableCheck.cardOverflow === null || tableCheck.cardOverflow > 2) {
              failures.push("chosen table card hides overflowing content");
            }
            if (tableCheck.actionContainedOnPick === false) {
              failures.push("table step action leaves the window after choosing a table");
            }
          }
          if (manyTables) {
            if (tableCheck.total !== 40) {
              failures.push(`table grid declares ${tableCheck.total} tables instead of the 40 of the many-tables scenario`);
            }
            if (!tableCheck.filterVisible) {
              failures.push("table filter missing with more than 16 tables");
            } else {
              if (!tableCheck.filterOk) {
                failures.push("table filter does not show the matching tables from the first page");
              }
              if (!tableCheck.filterEscClears) {
                failures.push("Esc in the table filter does not just clear the filter");
              }
            }
          }
        }
      }
      result.checks.push(tableCheck);
      // A escolha da mesa livre deixou um rascunho em espera (o Esc da Mesa o
      // guarda). Ele sai aqui, antes da foto: sem isto ele vazava para o caso
      // seguinte de Pedidos, que nascia com "Retomar" (um interativo e uma
      // ancora a mais) so em alguns tamanhos, conforme o tempo do fechamento.
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith("mawall:novo-pedido:v1:")) localStorage.removeItem(key);
        }
      } catch {
        // Sem armazenamento, nao ha rascunho a tirar.
      }
      /*
       * A foto de interacao de Pedidos e a prova visual do Novo pedido: o Esc
       * acima fechou o dialogo, entao o "Novo pedido" reabre e a foto sai com
       * ele aberto (como `auditDialogLifecycle` deixa os das outras rotas).
       */
      if (!document.querySelector(".np-modal") && orderOpener?.isConnected) {
        orderOpener.click();
        await waitFor(() => {
          const dialog = document.querySelector('.np-modal[role="dialog"][aria-modal="true"]');
          return dialog && isVisible(dialog) ? dialog : null;
        });
        await settle();
      }
    }
  }

  if (pathname === "/app/sell") {
    /*
     * A SACOLA VAZIA E O ESTADO DE REPOUSO, NAO O ESTADO DE TRABALHO.
     *
     * A auditoria de contraste, foco e estouro roda com a tela parada, e a
     * Vender parada e um catalogo com a sacola vazia — o que e honesto, porque
     * e assim que o operador a abre. O que so existe DEPOIS de um toque, e por
     * isso so esta checagem alcanca, e a sacola com linha dentro: os controles
     * de quantidade, a lixeira, o total que deixa de ser zero e o botao que
     * destrava. Sem isto, a metade da tela onde o dinheiro e contado nunca e
     * tocada por prova nenhuma.
     *
     * OS DOIS CAMINHOS DO BALCAO, porque a fixture tem os dois de proposito:
     * `quality-product-1` carrega um grupo OBRIGATORIO (o "Ponto do preparo"),
     * os outros tres nao. Tocar no primeiro ladrilho da grade abre o seletor e
     * NAO enche a sacola — comportamento certo, e o motivo pelo qual esta
     * checagem escolhe o ladrilho pelo que ele anuncia, e nao pela posicao.
     */
    const tiles = [...document.querySelectorAll(".sell-product")];
    const direct = tiles.find(
      (tile) => !tile.querySelector(".sell-product-choice"),
    );
    const withChoice = tiles.find((tile) =>
      tile.querySelector(".sell-product-choice"),
    );
    const totalBefore =
      document.querySelector(".sell-bar-total b")?.textContent?.trim() ?? null;
    const confirm = document.querySelector(".sell-confirm");
    const confirmDisabledBefore =
      confirm instanceof HTMLButtonElement ? confirm.disabled : null;
    if (!(direct instanceof HTMLElement)) {
      failures.push("sell counter renders no product that sells in one touch");
    } else {
      direct.click();
      const firstLine = await waitFor(() =>
        document.querySelector(".sell-cart li"),
      );
      await settle();
      const lines = document.querySelectorAll(".sell-cart li").length;
      const totalAfter =
        document.querySelector(".sell-bar-total b")?.textContent?.trim() ?? null;
      const badge = direct.querySelector(".sell-product-qty");
      const confirmDisabledAfter =
        confirm instanceof HTMLButtonElement ? confirm.disabled : null;

      /*
       * PISO DE TOQUE DE 44px (WCAG 2.5.8) — o mesmo que a casa ja escreve em
       * sell.css, mesas-fila-do-salao.contract e floor-control-accessibility.
       * Aqui ele e medido no PIXEL RENDERIZADO, e nao no texto da folha: um
       * `min-block-size` correto vencido por um `gap` ou por um flex apertado
       * continuaria passando na leitura de CSS e reprovaria o dedo.
       */
      const small = [...document.querySelectorAll(".sell-cart-controls button")]
        .map((button) => ({ button, box: rect(button) }))
        .filter(({ box }) => box && (box.width < 43.5 || box.height < 43.5))
        .map(
          ({ button, box }) =>
            `${button.getAttribute("aria-label") ?? "controle"} ${Math.round(box.width)}x${Math.round(box.height)}`,
        );

      result.checks.push({
        name: "sell-counter-bag-is-operable",
        tiles: tiles.length,
        lines,
        totalBefore,
        totalAfter,
        badge: Boolean(badge),
        confirmDisabledBefore,
        confirmDisabledAfter,
        smallTargets: small,
      });

      if (!firstLine || lines === 0) {
        failures.push("touching a product tile does not fill the sell bag");
      }
      if (totalAfter === totalBefore) {
        failures.push("sell total does not follow the bag");
      }
      if (!badge) {
        failures.push("sell tile shows no quantity badge for what is in the bag");
      }
      if (confirmDisabledBefore !== true || confirmDisabledAfter !== false) {
        failures.push(
          "sell confirm button does not unlock exactly when the bag has items",
        );
      }
      if (small.length > 0) {
        failures.push(
          "sell bag control below the 44px touch floor: " + small.join(", "),
        );
      }
    }

    /*
     * O HAMBURGUER DA CASA TEM QUE CABER NO BALCAO.
     *
     * Produto com grupo obrigatorio entrava na sacola sem lugar para escolher e
     * o registro devolvia 400 em toda tentativa — o balcao simplesmente nao
     * vendia esses itens. O seletor existe desde entao; o que faltava era
     * alguem provando, num navegador, que ele abre, cabe na tela e devolve uma
     * LINHA com a escolha escrita nela.
     */
    if (withChoice instanceof HTMLElement) {
      const linesBefore = document.querySelectorAll(".sell-cart li").length;
      withChoice.click();
      const dialog = await waitFor(() =>
        document.querySelector('.choice-dialog-v2[role="dialog"]'),
      );
      await settle();
      const dialogRect = rect(dialog);
      const contained = Boolean(
        dialogRect &&
          dialogRect.top >= -1 &&
          dialogRect.left >= -1 &&
          dialogRect.right <= window.innerWidth + 1 &&
          dialogRect.bottom <= window.innerHeight + 1,
      );
      const option = dialog?.querySelector(
        '.modifier-selector input[type="radio"], .modifier-selector input[type="checkbox"]',
      );
      if (option instanceof HTMLInputElement) option.click();
      await settle();
      const add = dialog?.querySelector(".choice-dialog-foot .is-primary");
      const addEnabled =
        add instanceof HTMLButtonElement ? !add.disabled : false;
      if (add instanceof HTMLElement) add.click();
      await waitFor(
        () =>
          document.querySelectorAll(".sell-cart li").length > linesBefore ||
          null,
      );
      await settle();
      const linesAfter = document.querySelectorAll(".sell-cart li").length;
      const summary = document.querySelector(".sell-cart-choice");

      result.checks.push({
        name: "sell-counter-sells-a-product-with-choices",
        contained,
        optionFound: option instanceof HTMLInputElement,
        addEnabled,
        linesBefore,
        linesAfter,
        summary: summary?.textContent?.trim() ?? null,
      });

      if (!dialog || !contained) {
        failures.push("sell choice dialog does not open contained on screen");
      }
      if (!(option instanceof HTMLInputElement)) {
        failures.push("sell choice dialog offers no option to choose");
      }
      if (!addEnabled || linesAfter <= linesBefore) {
        failures.push(
          "sell counter cannot finish a product that requires a choice",
        );
      }
      if (!summary) {
        failures.push(
          "sell bag line does not say which choice it carries, so two lines of the same product are indistinguishable",
        );
      }
    }
  }

  if (pathname === "/app/integrations") {
    const requestLog = globalThis.__restaurantOsQuality?.requests ?? [];
    const catalogRequests = requestLog.filter((request) =>
      request.path.startsWith("/api/integrations/"),
    );
    const ifoodCard = Array.from(document.querySelectorAll(".integration-service-card"))
      .find((card) => card.querySelector("h3")?.textContent?.trim() === "iFood");
    const configureButton = ifoodCard?.querySelector("button");
    if (!(configureButton instanceof HTMLButtonElement)) {
      failures.push("integration catalog exposes no iFood setup action");
    } else {
      configureButton.click();
      await waitFor(() => document.querySelector(".integration-setup-list > li"));
      await waitFor(() => document.querySelector(".integration-setup .integration-readiness-next"));
      await settle();
    }
    const integrationRequestsBefore = requestLog.filter((request) =>
      request.path.startsWith("/api/integrations/"),
    );
    const setupRequests = integrationRequestsBefore.slice(catalogRequests.length);
    result.checks.push({
      name: "integration-catalog-setup-request-budget",
      catalogRequests: catalogRequests.map(({ method, path }) => ({ method, path })),
      setupRequests: setupRequests.map(({ method, path }) => ({ method, path })),
    });
    if (catalogRequests.length !== 1 || catalogRequests[0]?.path !== "/api/integrations/providers") {
      failures.push("integration catalog must only discover providers before selection");
    }
    const expectedSetupPaths = [
      "/api/integrations/connections",
      "/api/integrations/ifood/onboarding",
      "/api/integrations/readiness",
    ].sort();
    if (JSON.stringify(setupRequests.map(({ path }) => path).sort()) !== JSON.stringify(expectedSetupPaths)) {
      failures.push("integration setup emitted an unexpected request set");
    }
    if (integrationRequestsBefore.some(({ method }) => method !== "GET")) {
      failures.push("integration discovery/setup sent a mutation without an explicit action");
    }
    const connectionButton = Array.from(document.querySelectorAll(".integration-setup-list > li:first-child .integration-setup-actions button"))
      .find((button) => button.textContent?.trim() === "Abrir operação");
    if (!(connectionButton instanceof HTMLButtonElement)) {
      failures.push("integration setup fixture exposes no explicit operation action");
    } else {
      connectionButton.click();
      const workspace = await waitFor(() =>
        document.querySelector(".integration-detail .integration-tab-nav"),
      );
      await waitFor(() =>
        requestLog.find(
          (request) => request.path === "/api/integrations/readiness",
        ),
      );
      await settle();

      const integrationRequestsAfter = requestLog.filter((request) =>
        request.path.startsWith("/api/integrations/"),
      );
      const newlyRequested = integrationRequestsAfter.slice(
        integrationRequestsBefore.length,
      );
      const inactiveRequestPrefixes = [
        "/api/integrations/connections/quality-ifood/runs",
        "/api/integrations/connections/quality-ifood/reconciliation/issues",
        "/api/integrations/connections/quality-ifood/merchant/",
      ];
      const inactiveRequests = requestLog.filter(
        (request) =>
          inactiveRequestPrefixes.some((prefix) =>
            request.path.startsWith(prefix),
          ) ||
          request.path.startsWith("/api/webhook-endpoints") ||
          request.path.startsWith("/api/channel-reviews") ||
          request.path.startsWith("/api/catalog-publication"),
      );
      const tabCount = document.querySelectorAll(
        ".integration-tab-nav a",
      ).length;
      const integrationDomNodes = document.querySelectorAll(
        ".integration-page *",
      ).length;
      const detailPath = globalThis.location.pathname;

      result.checks.push({
        name: "integration-hub-request-dom-budget",
        catalogSpecificRequests: catalogRequests.length,
        setupSpecificRequests: setupRequests.length,
        detailAdditionalRequests: newlyRequested.map(
          ({ method, path, search }) => ({ method, path, search }),
        ),
        inactiveRequests: inactiveRequests.map(({ path }) => path),
        tabCount,
        integrationDomNodes,
        detailPath,
        connectedFixtureRecords: 10000,
        workspaceVisible: workspace instanceof HTMLElement,
      });

      // Health hooks mount only after the explicit operation action. The
      // setup's readiness and connection reads remain fresh for 30 seconds.
      if (
        JSON.stringify(newlyRequested.map(({ path }) => path).sort()) !==
        JSON.stringify(["/api/integrations/data-health"])
      ) {
        failures.push(
          `integration overview emitted an unexpected request set (${newlyRequested.map((item) => item.path).join(", ")})`,
        );
      }
      if (inactiveRequests.length > 0) {
        failures.push(
          `inactive integration tabs emitted ${inactiveRequests.length} request(s)`,
        );
      }
      if (tabCount !== 8) {
        failures.push(`iFood manifest exposes ${tabCount} tabs instead of 8`);
      }
      if (integrationDomNodes > 800) {
        failures.push(
          `integration overview renders ${integrationDomNodes} DOM nodes for a 10k-record fixture`,
        );
      }
      if (detailPath !== "/app/integrations/quality-ifood/overview") {
        failures.push(`integration detail is not deep-linked (${detailPath})`);
      }

      const ordersTab = document.querySelector(
        '[data-integration-tab="orders"]',
      );
      if (!(ordersTab instanceof HTMLAnchorElement)) {
        failures.push("integration orders tab is not addressable");
      } else {
        const beforeOrders = requestLog.length;
        ordersTab.click();
        await waitFor(() =>
          requestLog.find(
            (request, index) =>
              index >= beforeOrders && request.path === "/api/orders/summary",
          ),
        );
        await waitFor(() =>
          requestLog.find(
            (request, index) =>
              index >= beforeOrders &&
              request.path === "/api/orders" &&
              request.search.includes("pagination=cursor"),
          ),
        );
        await settle();
        const orderRequests = requestLog
          .slice(beforeOrders)
          .filter((request) => request.path.startsWith("/api/orders"));
        const orderDomNodes = document.querySelectorAll(
          ".integration-orders-panel *",
        ).length;
        result.checks.push({
          name: "integration-orders-cursor-summary-budget",
          requests: orderRequests.map(({ path, search }) => ({ path, search })),
          domNodes: orderDomNodes,
          pathname: globalThis.location.pathname,
        });
        if (orderRequests.length !== 2) {
          failures.push(
            `integration orders emitted ${orderRequests.length} initial request(s), expected 2`,
          );
        }
        if (
          globalThis.location.pathname !==
          "/app/integrations/quality-ifood/orders"
        ) {
          failures.push("integration orders tab did not update the deep link");
        }
        if (orderDomNodes > 500) {
          failures.push(
            `integration orders renders ${orderDomNodes} DOM nodes`,
          );
        }

        const firstOrderResponse = (
          globalThis.__restaurantOsQuality?.cursorResponses ?? []
        ).find(
          (response) =>
            response.path === "/api/orders" && response.cursor === null,
        );
        const nextOrdersButton = document.querySelector(
          ".integration-orders-panel .integration-cursor-pager button:last-child",
        );
        if (
          !(nextOrdersButton instanceof HTMLButtonElement) ||
          nextOrdersButton.disabled
        ) {
          failures.push(
            "integration orders fixture does not expose a next cursor page",
          );
        } else {
          const beforeNextOrders = requestLog.length;
          nextOrdersButton.click();
          await waitFor(() =>
            requestLog.find(
              (request, index) =>
                index >= beforeNextOrders &&
                request.path === "/api/orders" &&
                request.search.includes("cursor="),
            ),
          );
          await settle();
          const orderResponses = (
            globalThis.__restaurantOsQuality?.cursorResponses ?? []
          ).filter((response) => response.path === "/api/orders");
          const secondOrderResponse = orderResponses.at(-1);
          const overlap = (firstOrderResponse?.ids ?? []).filter((id) =>
            (secondOrderResponse?.ids ?? []).includes(id),
          );
          const insertedVisible = orderResponses.some((response) =>
            response.ids.includes(
              "quality-integration-order-inserted-after-snapshot",
            ),
          );
          result.checks.push({
            name: "integration-orders-cursor-pagination",
            pageSizes: orderResponses
              .slice(0, 2)
              .map((response) => response.ids.length),
            overlap,
            asOf: orderResponses.slice(0, 2).map((response) => response.asOf),
            insertedVisible,
            domNodes: document.querySelectorAll(".integration-orders-panel *")
              .length,
          });
          if (!firstOrderResponse || !secondOrderResponse) {
            failures.push("integration orders cursor did not return two pages");
          }
          if (
            (firstOrderResponse?.ids.length ?? 0) > 25 ||
            (secondOrderResponse?.ids.length ?? 0) > 25
          ) {
            failures.push(
              "integration orders cursor exceeded the 25-row UI page budget",
            );
          }
          if (overlap.length > 0 || insertedVisible) {
            failures.push(
              "integration orders cursor duplicated rows or admitted an insert after asOf",
            );
          }
          if (firstOrderResponse?.asOf !== secondOrderResponse?.asOf) {
            failures.push(
              "integration orders cursor changed asOf between pages",
            );
          }
        }
      }

      const activityTab = document.querySelector(
        '[data-integration-tab="activity"]',
      );
      if (!(activityTab instanceof HTMLAnchorElement)) {
        failures.push("integration activity tab is not addressable");
      } else {
        const beforeActivity = requestLog.length;
        activityTab.click();
        await waitFor(() =>
          requestLog.find(
            (request, index) =>
              index >= beforeActivity &&
              request.path.endsWith("/runs") &&
              request.search.includes("pagination=cursor"),
          ),
        );
        await waitFor(() =>
          requestLog.find(
            (request, index) =>
              index >= beforeActivity &&
              request.path.endsWith("/reconciliation/issues") &&
              request.search.includes("pagination=cursor"),
          ),
        );
        await settle();
        const activityRequests = requestLog
          .slice(beforeActivity)
          .filter((request) =>
            request.path.startsWith(
              "/api/integrations/connections/quality-ifood/",
            ),
          );
        const hiddenJournalRequests = activityRequests.filter(
          (request) =>
            request.path.endsWith("/receipts") ||
            request.path.endsWith("/commands") ||
            request.path.startsWith("/api/webhook-endpoints"),
        );
        result.checks.push({
          name: "integration-activity-cursor-budget",
          requests: activityRequests.map(({ path, search }) => ({
            path,
            search,
          })),
          hiddenJournalRequests: hiddenJournalRequests.map(({ path }) => path),
          pathname: globalThis.location.pathname,
        });
        if (activityRequests.length !== 2) {
          failures.push(
            `integration activity summary emitted ${activityRequests.length} request(s), expected 2`,
          );
        }
        if (hiddenJournalRequests.length > 0) {
          failures.push("inactive activity journals emitted requests");
        }
        if (
          globalThis.location.pathname !==
          "/app/integrations/quality-ifood/activity"
        ) {
          failures.push(
            "integration activity tab did not update the deep link",
          );
        }

        const nextRunsButton = document.querySelector(
          ".integration-columns .integration-subpanel:first-child .integration-cursor-pager button:last-child",
        );
        if (
          !(nextRunsButton instanceof HTMLButtonElement) ||
          nextRunsButton.disabled
        ) {
          failures.push(
            "integration runs fixture does not expose a next cursor page",
          );
        } else {
          const beforeNextRuns = requestLog.length;
          nextRunsButton.click();
          await waitFor(() =>
            requestLog.find(
              (request, index) =>
                index >= beforeNextRuns &&
                request.path.endsWith("/runs") &&
                request.search.includes("cursor="),
            ),
          );
          await settle();
          const runResponses = (
            globalThis.__restaurantOsQuality?.cursorResponses ?? []
          ).filter((response) => response.path.endsWith("/runs"));
          const firstRun = runResponses[0];
          const secondRun = runResponses[1];
          const overlap = (firstRun?.ids ?? []).filter((id) =>
            (secondRun?.ids ?? []).includes(id),
          );
          result.checks.push({
            name: "integration-runs-cursor-pagination",
            pageSizes: runResponses
              .slice(0, 2)
              .map((response) => response.ids.length),
            overlap,
            asOf: runResponses.slice(0, 2).map((response) => response.asOf),
          });
          if (!firstRun || !secondRun || overlap.length > 0) {
            failures.push(
              "integration runs cursor did not produce two disjoint pages",
            );
          }
          if (firstRun?.asOf !== secondRun?.asOf) {
            failures.push("integration runs cursor changed asOf between pages");
          }
        }
      }

      const overviewTab = document.querySelector(
        '[data-integration-tab="overview"]',
      );
      if (overviewTab instanceof HTMLAnchorElement) {
        overviewTab.click();
        await settle();
      }

      const hubBackButton = document.querySelector(".integration-back-link");
      if (hubBackButton instanceof HTMLButtonElement) {
        hubBackButton.click();
        await waitFor(
          () => globalThis.location.pathname === "/app/integrations",
        );
        await settle();
      }

      // Unknown providers are not promoted as services in the catalog. Their
      // existing deep links still need the same fail-closed capability proof.
      globalThis.history.pushState(
        { restaurantOsDashboard: true },
        "",
        "/app/integrations/quality-unknown/overview",
      );
      globalThis.dispatchEvent(new PopStateEvent("popstate", {
        state: { restaurantOsDashboard: true },
      }));
      const unknownWorkspace = await waitFor(() =>
        document.querySelector(".integration-detail .integration-tab-nav"),
      );
      if (!(unknownWorkspace instanceof HTMLElement)) {
        failures.push("integration deep link exposes no unknown provider workspace");
      } else {
        await waitFor(
          () =>
            globalThis.location.pathname ===
            "/app/integrations/quality-unknown/overview",
        );
        await settle();
        const unknownTabs = Array.from(
          document.querySelectorAll(".integration-tab-nav a"),
        ).map((item) => item.getAttribute("data-integration-tab"));
        const unsafeUnknownControls = document.querySelectorAll(
          '[data-integration-tab="orders"], [data-integration-tab="catalog"], [data-integration-tab="store"], [data-integration-tab="reviews"]',
        ).length;
        result.checks.push({
          name: "integration-unknown-provider-safe-fallback",
          tabs: unknownTabs,
          unsafeControls: unsafeUnknownControls,
          pathname: globalThis.location.pathname,
        });
        if (unknownTabs.length !== 4 || unsafeUnknownControls !== 0) {
          failures.push(
            "unknown provider received unsafe provider-specific tabs",
          );
        }

        const beforeInvalidDeepLink = requestLog.length;
        globalThis.history.pushState(
          { restaurantOsDashboard: true },
          "",
          "/app/integrations/quality-unknown/orders",
        );
        globalThis.dispatchEvent(
          new PopStateEvent("popstate", {
            state: { restaurantOsDashboard: true },
          }),
        );
        await waitFor(
          () =>
            globalThis.location.pathname ===
            "/app/integrations/quality-unknown/overview",
        );
        await settle();
        const invalidDeepLinkRequests = requestLog
          .slice(beforeInvalidDeepLink)
          .filter((request) => request.path.startsWith("/api/orders"));
        result.checks.push({
          name: "integration-incompatible-deep-link-canonicalization",
          pathname: globalThis.location.pathname,
          unexpectedOrderRequests: invalidDeepLinkRequests.map(
            ({ path, search }) => ({ path, search }),
          ),
        });
        if (invalidDeepLinkRequests.length > 0) {
          failures.push(
            "incompatible integration deep link emitted order requests",
          );
        }
      }

      const beforeMissingConnection = requestLog.length;
      globalThis.history.pushState(
        { restaurantOsDashboard: true },
        "",
        "/app/integrations/quality-missing/orders",
      );
      globalThis.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { restaurantOsDashboard: true },
        }),
      );
      await waitFor(() => globalThis.location.pathname === "/app/integrations");
      await settle();
      const missingConnectionRequests = requestLog
        .slice(beforeMissingConnection)
        .filter(
          (request) =>
            request.path.includes("quality-missing") ||
            request.path === "/api/orders/summary",
        );
      const missingActiveConnection = Boolean(
        document.querySelector(
          ".integration-workspace.has-selected-connection .integration-detail #integration-detail-title",
        ),
      );
      result.checks.push({
        name: "integration-missing-connection-canonicalization",
        pathname: globalThis.location.pathname,
        activeConnection: missingActiveConnection,
        unexpectedRequests: missingConnectionRequests.map(
          ({ path, search }) => ({
            path,
            search,
          }),
        ),
      });
      if (missingActiveConnection || missingConnectionRequests.length > 0) {
        failures.push(
          "missing integration deep link selected a connection or emitted scoped requests",
        );
      }

      // Two same-origin app instances prove both false and error fallbacks.
      // The response stays pending first: while the server decision is
      // unresolved, no Integration tree or request fan-out may mount.
      const legacyCases = [];
      for (const flagCase of [
        { label: "false", status: 200 },
        { label: "error", status: 500 },
      ]) {
        const legacyFrame = document.createElement("iframe");
        legacyFrame.title = `Integration legacy feature-flag ${flagCase.label}`;
        legacyFrame.src = `/app/integrations/quality-ifood/orders#quality-legacy-pending-${flagCase.label}`;
        legacyFrame.style.cssText =
          "position:fixed;left:-20000px;top:0;width:1280px;height:800px;opacity:0;pointer-events:none";
        document.body.appendChild(legacyFrame);
        const pendingWindow = await waitFor(() => {
          const candidate = legacyFrame.contentWindow;
          const requests = candidate?.__restaurantOsQuality?.requests ?? [];
          return typeof candidate?.__resolveQualityFeatureFlags ===
            "function" &&
            requests.some(
              (request) => request.path === "/api/feature-flags/effective",
            )
            ? candidate
            : null;
        }, 8_000);
        if (!pendingWindow) {
          failures.push(
            `integration ${flagCase.label} flag fixture never entered pending`,
          );
          legacyFrame.remove();
          continue;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
        const pendingRequests =
          pendingWindow.__restaurantOsQuality?.requests ?? [];
        const prematureIntegrationRequests = pendingRequests.filter(
          (request) =>
            request.path.startsWith("/api/integrations") ||
            request.path.startsWith("/api/webhook") ||
            request.path.startsWith("/api/orders"),
        );
        const prematureShell =
          pendingWindow.document.querySelector(".integration-shell");
        if (prematureIntegrationRequests.length > 0 || prematureShell) {
          failures.push(
            `integration ${flagCase.label} fallback mounted or fetched while flag was pending`,
          );
        }
        pendingWindow.__resolveQualityFeatureFlags(flagCase.status);

        if (flagCase.label === "error") {
          // retry: 1 usa backoff inicial de 1000ms no TanStack Query. O
          // catalogo autorizado pode renderizar antes da repeticao; espere
          // as duas respostas para provar erro final, nao so o intervalo.
          const flagRetrySettled = await waitFor(() => {
            const requests = (
              legacyFrame.contentWindow?.__restaurantOsQuality?.requests ?? []
            ).filter((request) => request.path === "/api/feature-flags/effective");
            return requests.length >= 2 && requests.every((request) => request.status !== null);
          }, 8_000);
          if (!flagRetrySettled) {
            failures.push("integration error flag retry did not complete before configuration assertions");
            legacyFrame.remove();
            continue;
          }
          // Configuracao tem autoridade settings.manage independente das
          // capabilities. Erro nas flags deve fechar SOMENTE a operacao:
          // nem workspace, atalhos operacionais ou consultas de operacao.
          const configurationWindow = await waitFor(() => {
            const candidate = legacyFrame.contentWindow;
            return candidate?.document.querySelector(
              "#integration-catalog-title",
            )
              ? candidate
              : null;
          }, 8_000);
          if (!configurationWindow) {
            failures.push(
              `integration error flag decision did not preserve authorized configuration: ${JSON.stringify(
                {
                  pathname: legacyFrame.contentWindow?.location.pathname,
                  body:
                    legacyFrame.contentWindow?.document.body?.innerText?.slice(
                      0,
                      300,
                    ) ?? "",
                },
              )}`,
            );
            legacyFrame.remove();
            continue;
          }
          const isIntegrationRequest = (request) =>
            request.path.startsWith("/api/integrations") ||
            request.path.startsWith("/api/webhook") ||
            request.path.startsWith("/api/orders");
          const catalogRequests = (
            configurationWindow.__restaurantOsQuality?.requests ?? []
          ).filter(isIntegrationRequest);
          if (
            catalogRequests.length !== 1 ||
            catalogRequests[0]?.method !== "GET" ||
            catalogRequests[0]?.path !== "/api/integrations/providers" ||
            catalogRequests[0]?.search !== ""
          ) {
            failures.push(
              "integration error flag catalog mounted hooks beyond service discovery",
            );
          }
          const configurationIfoodCard = Array.from(
            configurationWindow.document.querySelectorAll(
              ".integration-service-card",
            ),
          ).find((card) => card.querySelector("h3")?.textContent?.trim() === "iFood");
          const configurationAction = configurationIfoodCard?.querySelector("button");
          if (!configurationAction) {
            failures.push("integration error flag catalog exposes no authorized setup action");
            legacyFrame.remove();
            continue;
          }
          configurationAction.click();
          const configurationReady = await waitFor(() =>
            configurationWindow.document.querySelector(".integration-setup-list > li") &&
            configurationWindow.document.querySelector(".integration-setup .integration-readiness-next"),
          8_000);
          if (!configurationReady) {
            failures.push("integration error flag setup did not render its saved connection and readiness");
            legacyFrame.remove();
            continue;
          }
          await new Promise((resolve) => setTimeout(resolve, 150));
          const configurationRequests =
            configurationWindow.__restaurantOsQuality?.requests ?? [];
          const allowedConfigurationPaths = [
            "/api/integrations/providers",
            "/api/integrations/connections",
            "/api/integrations/ifood/onboarding",
            "/api/integrations/readiness",
          ].sort();
          const integrationRequests = configurationRequests.filter(isIntegrationRequest);
          const operationalRequests = integrationRequests.filter(
            (request) =>
              request.method !== "GET" ||
              request.search !== "" ||
              !allowedConfigurationPaths.includes(request.path),
          );
          const mutations = integrationRequests.filter((request) => request.method !== "GET");
          const flagRequests = configurationRequests.filter(
            (request) => request.path === "/api/feature-flags/effective",
          );
          const setup = configurationWindow.document.querySelector(".integration-setup");
          const operationalControls = Array.from(setup?.querySelectorAll("button") ?? [])
            .filter((button) => button.textContent?.trim() === "Abrir operação").length +
            (setup?.querySelectorAll('a[href="/app/orders"]').length ?? 0);
          const configurationState = {
            flagCase: flagCase.label,
            pendingIntegrationRequestCount: prematureIntegrationRequests.length,
            configurationOnly: true,
            configurationRequests: integrationRequests.map(({ method, path, search }) => ({ method, path, search })),
            operationalRequests,
            mutations,
            operationalControls,
            operationalWorkspaceMounted: Boolean(
              configurationWindow.document.querySelector(
                ".integration-shell, .integration-detail, .integration-tab-nav, .integration-actions",
              ),
            ),
            flagStatuses: flagRequests.map((request) => request.status),
          };
          legacyCases.push(configurationState);
          if (
            JSON.stringify(integrationRequests.map((request) => request.path).sort()) !==
              JSON.stringify(allowedConfigurationPaths) ||
            operationalRequests.length > 0 ||
            mutations.length > 0 ||
            operationalControls > 0 ||
            configurationState.operationalWorkspaceMounted ||
            // retry: 1 do provider — pedido original + uma repeticao.
            flagRequests.length !== 2 ||
            flagRequests.some((request) => request.status !== 500)
          ) {
            failures.push(
              "integration error flag configuration exceeded its read budget or exposed operation",
            );
          }
          legacyFrame.remove();
          continue;
        }

        const legacyCatalogWindow = await waitFor(() => {
          const candidate = legacyFrame.contentWindow;
          return candidate?.document.querySelector("#integration-catalog-title") ? candidate : null;
        }, 8_000);
        if (!legacyCatalogWindow) {
          failures.push("integration false flag fallback did not expose service discovery");
          legacyFrame.remove();
          continue;
        }
        const catalogOnlyRequests = (legacyCatalogWindow.__restaurantOsQuality?.requests ?? [])
          .filter((request) => request.path.startsWith("/api/integrations/"));
        if (catalogOnlyRequests.length !== 1 || catalogOnlyRequests[0]?.path !== "/api/integrations/providers") {
          failures.push("legacy catalog mounted operational hooks before explicit selection");
        }
        const legacyIfoodCard = Array.from(legacyCatalogWindow.document.querySelectorAll(".integration-service-card"))
          .find((card) => card.querySelector("h3")?.textContent?.trim() === "iFood");
        const legacySetupAction = legacyIfoodCard?.querySelector("button");
        if (!legacySetupAction) {
          failures.push("legacy catalog exposes no iFood setup action");
          legacyFrame.remove();
          continue;
        }
        legacySetupAction.click();
        const legacyOperationAction = await waitFor(() => Array.from(
          legacyCatalogWindow.document.querySelectorAll(".integration-setup-list > li:first-child .integration-setup-actions button"),
        ).find((button) => button.textContent?.trim() === "Abrir operação"), 8_000);
        if (!legacyOperationAction) {
          failures.push("legacy setup exposes no explicit operation action");
          legacyFrame.remove();
          continue;
        }
        legacyOperationAction.click();
        const legacyWindow = await waitFor(() => {
          const candidate = legacyFrame.contentWindow;
          return candidate?.document.querySelector(
            ".integration-shell.is-legacy .integration-detail",
          )
            ? candidate
            : null;
        }, 8_000);
        if (!legacyWindow) {
          const diagnostics = {
            pathname: legacyFrame.contentWindow?.location.pathname,
            body:
              legacyFrame.contentWindow?.document.body?.innerText?.slice(
                0,
                300,
              ) ?? "",
            requests:
              legacyFrame.contentWindow?.__restaurantOsQuality?.requests ?? [],
            runtimeErrors:
              legacyFrame.contentWindow?.__restaurantQuality?.runtimeErrors ??
              [],
          };
          failures.push(
            `integration ${flagCase.label} flag fallback did not mount: ${JSON.stringify(diagnostics)}`,
          );
          legacyFrame.remove();
          continue;
        }
        const legacyRequests =
          legacyWindow.__restaurantOsQuality?.requests ?? [];
        await waitFor(
          () =>
            legacyRequests.some((request) => request.path.endsWith("/runs")) &&
            legacyRequests.some((request) =>
              request.path.endsWith("/reconciliation/issues"),
            ),
          5_000,
        );
        const legacyDocument = legacyWindow.document;
        // Cursor SO condena quando e superficie do Hub v2 (/api/orders,
        // /api/integrations). O vigia de aceite do canal (StorefrontAlert)
        // mora na SHELL, pagina por cursor em /api/channel-orders/awaiting em
        // QUALQUER rota de quem tem a permissao, e nao e fan-out do legado.
        const legacyCursorRequests = legacyRequests.filter(
          (request) =>
            ((request.path.startsWith("/api/orders") ||
              request.path.startsWith("/api/integrations")) &&
              request.search.includes("pagination=cursor")) ||
            request.path.endsWith("/receipts") ||
            request.path.endsWith("/commands") ||
            request.path === "/api/orders/summary",
        );
        const legacyRunRequests = legacyRequests.filter(
          (request) =>
            (request.path.endsWith("/runs") ||
              request.path.endsWith("/reconciliation/issues")) &&
            !request.search.includes("pagination=cursor"),
        );
        const legacyFlagRequests = legacyRequests.filter(
          (request) => request.path === "/api/feature-flags/effective",
        );
        const legacyState = {
          flagCase: flagCase.label,
          pathname: legacyWindow.location.pathname,
          pendingIntegrationRequestCount: prematureIntegrationRequests.length,
          activeConnection: Boolean(
            legacyDocument.querySelector(
              ".integration-workspace.has-selected-connection .integration-detail #integration-detail-title",
            ),
          ),
          continuousActions: Boolean(
            legacyDocument.querySelector(".integration-actions"),
          ),
          tabCount: legacyDocument.querySelectorAll(".integration-tab-nav a")
            .length,
          legacyRunRequestCount: legacyRunRequests.length,
          cursorRequests: legacyCursorRequests.map(({ path, search }) => ({
            path,
            search,
          })),
          flagRequestCount: legacyFlagRequests.length,
        };
        legacyCases.push(legacyState);
        if (legacyState.pathname !== "/app/integrations") {
          failures.push(
            `integration ${flagCase.label} fallback did not canonicalize the V2 deep link (${legacyState.pathname})`,
          );
        }
        if (
          !legacyState.activeConnection ||
          !legacyState.continuousActions ||
          legacyState.tabCount !== 0
        ) {
          failures.push(
            `integration ${flagCase.label} fallback did not preserve the continuous legacy workspace`,
          );
        }
        const expectedFlagRequests = flagCase.status === 200 ? 1 : 2;
        if (
          legacyState.legacyRunRequestCount !== 2 ||
          legacyState.cursorRequests.length > 0 ||
          legacyState.flagRequestCount !== expectedFlagRequests
        ) {
          failures.push(
            `integration ${flagCase.label} fallback emitted cursor/V2 requests or an invalid flag request count`,
          );
        }
        legacyFrame.remove();
      }
      result.checks.push({
        name: "integration-legacy-flag-fallback",
        cases: legacyCases,
      });
    }
  }

  if (pathname === "/app/cash") {
    await auditDialogLifecycle({
      name: "cash-open",
      opener: findButtonByText("abrir caixa"),
      dialogSelector: '.cash-dialog[role="dialog"][aria-modal="true"]',
    });
  }

  if (pathname === "/app/inventory") {
    await auditDialogLifecycle({
      name: "inventory-ingredient",
      opener: findButtonByText("novo ingrediente"),
      dialogSelector: '.inventory-dialog[role="dialog"][aria-modal="true"]',
    });
  }

  if (pathname === "/app/customers") {
    await auditDialogLifecycle({
      name: "customer",
      opener: findButtonByText("novo cliente"),
    });
  }

  if (pathname === "/app/reservations") {
    await auditDialogLifecycle({
      name: "reservation",
      opener: findButtonByText("nova reserva"),
    });
  }

  if (pathname === "/app/settings") {
    // A completed exit must stay hidden. An exit animation selector must not
    // override [hidden] and leave the closed mobile preview over the editors.
    const hiddenPreviews = [...document.querySelectorAll(".skit-preview[hidden]")];
    const hiddenPreviewVisible = hiddenPreviews.some(isVisible);
    result.checks.push({
      name: "settings-hidden-preview",
      hiddenPreviews: hiddenPreviews.length,
      hiddenPreviewVisible,
    });
    if (hiddenPreviewVisible)
      failures.push("settings closed preview remains visibly over the page");
    // Settings and Storefront now share a section menu in their breadcrumb.
    // Open the visible control and use its aria-controls target, just as an
    // operator does; the removed .set-nav sidebar proves nothing about access.
    const sectionTrigger = [...document.querySelectorAll(
      ".skit-crumb__button, .sfx-crumb__button",
    )].find(isVisible);
    let settingsNavigation = null;
    if (sectionTrigger instanceof HTMLElement) {
      sectionTrigger.focus();
      if (sectionTrigger.getAttribute("aria-expanded") !== "true") {
        sectionTrigger.click();
      }
      const menuId = sectionTrigger.getAttribute("aria-controls");
      settingsNavigation = await waitFor(() => {
        const menu = menuId ? document.getElementById(menuId) : null;
        return isVisible(menu) ? menu : null;
      });
    }
    const usersNavigation = settingsNavigation
      ? findButtonByText("usu", settingsNavigation)
      : null;
    if (usersNavigation instanceof HTMLElement) {
      usersNavigation.click();
      const usersPage = await waitFor(() => document.querySelector(".adm-page"));
      if (!usersPage) {
        failures.push("settings users navigation does not open the users panel");
      }
      const usersPanel = document.querySelector(".adm-list-head");
      await auditDialogLifecycle({
        name: "access-user",
        opener: usersPanel ? findButtonByText("novo", usersPanel) : null,
      });
    } else {
      failures.push("settings exposes no users and roles navigation");
    }
  }

  if (pathname === "/platform") {
    const platformClient = await waitFor(() =>
      document.querySelector(".pc-client"),
    );
    await auditDialogLifecycle({
      name: "platform-tenant",
      opener: platformClient,
      dialogSelector: '.pc-drawer[role="dialog"][aria-modal="true"]',
    });
  }

  if (pathname === "/platform/tenants/quality-tenant/plan") {
    const drawer = document.querySelector(
      '.pc-drawer[role="dialog"][aria-modal="true"]',
    );
    const drawerRect = rect(drawer);
    const scrollRegion = drawer?.querySelector(".pc-drawer-scroll");
    const drawerContained = Boolean(
      drawerRect &&
      drawerRect.top >= -1 &&
      drawerRect.left >= -1 &&
      drawerRect.right <= window.innerWidth + 1 &&
      drawerRect.bottom <= window.innerHeight + 1,
    );
    const drawerScrollable =
      scrollRegion instanceof HTMLElement &&
      ["auto", "scroll"].includes(getComputedStyle(scrollRegion).overflowY);
    result.checks.push({
      name: "platform-tenant-route-drawer",
      drawerRect,
      drawerContained,
      drawerScrollable,
      focusInside:
        drawer instanceof HTMLElement &&
        drawer.contains(document.activeElement),
    });
    if (!drawerContained)
      failures.push("platform tenant route drawer escapes the viewport");
    if (!drawerScrollable)
      failures.push(
        "platform tenant route drawer has no internal scroll region",
      );
  }

  return result;
}

async function evaluateWithArgument(cdp, functionValue, argument) {
  const response = await cdp.send("Runtime.evaluate", {
    expression: `(${functionValue.toString()})(${JSON.stringify(argument)})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `BROWSER_EVALUATION_FAILED: ${response.exceptionDetails.text ?? "unknown"}`,
    );
  }
  return response.result.value;
}

function routeArtifactName(pathname) {
  if (pathname === "/") return "root";
  return pathname
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .toLowerCase();
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function sourceRevision() {
  const configured =
    process.env.BROWSER_QUALITY_SOURCE_SHA ?? process.env.GITHUB_SHA;
  const revision = configured
    ? String(configured).trim()
    : execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
  return revision.toLowerCase();
}

function emitProgress(enabled, event) {
  const line = progressLine(enabled, event);
  if (line) process.stderr.write(`${line}\n`);
}

function isPng(value) {
  return (
    value.byteLength >= 8 &&
    value[0] === 0x89 &&
    value[1] === 0x50 &&
    value[2] === 0x4e &&
    value[3] === 0x47 &&
    value[4] === 0x0d &&
    value[5] === 0x0a &&
    value[6] === 0x1a &&
    value[7] === 0x0a
  );
}

async function auditStructuralBaseline(
  results,
  { baselinePath, update, merge = false, theme = requestedTheme },
) {
  const baselineLabel = relative(root, baselinePath).replaceAll("\\", "/");
  const entries = Object.fromEntries(
    results
      .map((result) => {
        const contract = structuralContract(result);
        return [
          `${result.viewport}:${result.path}`,
          {
            signatureSha256: sha256(
              Buffer.from(JSON.stringify(contract), "utf8"),
            ),
            contract,
          },
        ];
      })
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  let manifestEntries = entries;
  if (update && merge) {
    if (!existsSync(baselinePath)) {
      return {
        failures: [
          `cannot merge scoped structural baseline because ${baselineLabel} is missing`,
        ],
        summary: {
          mode: "missing",
          path: baselineLabel,
          entries: 0,
        },
      };
    }
    try {
      const existing = JSON.parse(await readFile(baselinePath, "utf8"));
      manifestEntries = mergeStructuralBaselineEntries(existing, entries);
    } catch (error) {
      return {
        failures: [
          `cannot merge scoped structural baseline at ${baselineLabel}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        ],
        summary: { mode: "invalid", path: baselineLabel, entries: 0 },
      };
    }
  }

  const manifest = {
    version: 2,
    purpose:
      "Cross-machine Chromium structural and visual-geometry baseline for the full multi-viewport browser quality matrix.",
    screenshotPolicy:
      "PNG SHA-256 values are diagnostic evidence only; pixel hashes do not block cross-OS builds.",
    updateCommand:
      theme === "dark"
        ? "pnpm check:web:browser:dark:update"
        : "pnpm check:web:browser:update",
    entries: manifestEntries,
  };

  if (update) {
    await mkdir(resolve(baselinePath, ".."), { recursive: true });
    await writeFile(
      baselinePath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    return {
      failures: [],
      summary: {
        mode: merge ? "merged" : "updated",
        path: baselineLabel,
        entries: Object.keys(manifestEntries).length,
        updatedEntries: Object.keys(entries).length,
        updateCommand: manifest.updateCommand,
        screenshotPolicy: manifest.screenshotPolicy,
      },
    };
  }

  if (!existsSync(baselinePath)) {
    return {
      failures: [
        `structural baseline is missing at ${baselineLabel}; review the full screenshot matrix and run ${manifest.updateCommand}`,
      ],
      summary: {
        mode: "missing",
        path: baselineLabel,
        entries: 0,
        updateCommand: manifest.updateCommand,
        screenshotPolicy: manifest.screenshotPolicy,
      },
    };
  }

  let expected;
  try {
    expected = JSON.parse(await readFile(baselinePath, "utf8"));
  } catch (error) {
    return {
      failures: [
        `structural baseline cannot be read at ${baselineLabel}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ],
      summary: { mode: "invalid", path: baselineLabel, entries: 0 },
    };
  }

  const failures = [];
  if (expected.version !== 2 || !expected.entries) {
    failures.push(
      `structural baseline schema is unsupported at ${baselineLabel}`,
    );
  } else {
    const expectedKeys = Object.keys(expected.entries).sort();
    const actualKeys = Object.keys(entries).sort();
    for (const key of actualKeys.filter((entry) => !expected.entries[entry])) {
      failures.push(`structural baseline has no entry for ${key}`);
    }
    for (const key of expectedKeys.filter((entry) => !entries[entry])) {
      failures.push(`structural baseline contains obsolete entry ${key}`);
    }
    for (const key of actualKeys.filter((entry) => expected.entries[entry])) {
      const actualEntry = entries[key];
      const expectedEntry = expected.entries[key];
      if (actualEntry.signatureSha256 === expectedEntry.signatureSha256)
        continue;
      const differences = structuralContractDifferences(
        expectedEntry.contract ?? {},
        actualEntry.contract,
      );
      if (differences.length === 0) continue;
      failures.push(
        `structural regression at ${key}: ${differences.join("; ") || "signature changed"}. Review screenshots before running ${manifest.updateCommand}`,
      );
    }
  }

  return {
    failures,
    summary: {
      mode: "verified",
      path: baselineLabel,
      entries: Object.keys(entries).length,
      updateCommand: manifest.updateCommand,
      screenshotPolicy: manifest.screenshotPolicy,
    },
  };
}

function structuralContract(result) {
  const structure = result.visual.structure;
  return {
    path: result.path,
    viewport: result.viewport,
    readySelector: result.readySelector,
    readyVisible: structure.readyVisible,
    readyElement: structure.readyElement
      ? {
          tag: structure.readyElement.tag,
          id: structure.readyElement.id,
          classes: structure.readyElement.classes,
        }
      : null,
    mainVisible: structure.mainVisible,
    h1Text: structure.h1Text,
    stableVisibleTextLengthBand:
      Math.floor(
        Math.max(
          0,
          structure.visibleTextLength - (structure.volatileTextLength ?? 0),
        ) / 32,
      ) * 32,
    visibleInteractiveCount: structure.visibleInteractiveCount,
    visibleSectionCount: structure.visibleSectionCount,
    visibleDialogCount: structure.visibleDialogCount,
    visibleLandmarkCount: structure.visibleLandmarkCount,
    visualAnchors: structure.visualAnchors,
  };
}

/** Mediana de uma lista impar de amostras (3 na escalada de tempo). */
function median(values) {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Espera o valor de LCP PARAR de crescer antes de amostrar. O observer guarda
 * a maior pintura ja vista; duas leituras consecutivas iguais (250ms) com
 * valor positivo significam que a pagina nao esta mais promovendo elemento
 * maior. O teto de espera existe para rota sem entrada de LCP (o audit cai no
 * fallback de loadEventEnd, como sempre caiu).
 */
async function waitForSettledLcp(cdp, timeoutMs = 2_500) {
  const deadline = Date.now() + timeoutMs;
  let previous = -1;
  for (;;) {
    const current = await evaluate(
      cdp,
      () => globalThis.__restaurantQuality?.lcp ?? 0,
    );
    if (current === previous && current > 0) return;
    previous = current;
    if (Date.now() >= deadline) return;
    await delay(250);
  }
}

async function waitForDocument(cdp, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await evaluate(cdp, () => document.readyState);
    if (state === "complete") return;
    await delay(100);
  }
  const diagnostics = await evaluate(cdp, () => ({
    readyState: document.readyState,
    url: globalThis.location.href,
    title: document.title,
    bodyBytes: document.body?.innerHTML.length ?? 0,
    resourceCount: performance.getEntriesByType("resource").length,
    runtimeErrors: globalThis.__restaurantQuality?.runtimeErrors ?? [],
  })).catch((error) => ({
    diagnosticError: error instanceof Error ? error.message : String(error),
  }));
  throw new Error(`WEB_DOCUMENT_LOAD_TIMEOUT:${JSON.stringify(diagnostics)}`);
}

/**
 * A ESPERA PRECISA COBRIR O QUE A AUDITORIA DEPOIS AFIRMA.
 *
 * Ate 09/08/2026 esta funcao esperava apenas o `readySelector` EXISTIR — nem
 * visivel — e a auditoria seguinte cobrava area visivel, texto minimo e um
 * numero minimo de controles interativos (2 em `/login`). Sao coisas
 * diferentes, e a distancia entre elas e uma corrida: o React pinta o `h1`
 * antes de hidratar o formulario, entao ha uma janela real em que o seletor ja
 * existe e nao ha um unico controle.
 *
 * O gate gemeo de Firefox reprovou por isso em `311a7e8f`, com o bundle de
 * frontend BYTE A BYTE IDENTICO ao do commit anterior, que passara minutos
 * antes — porque aquele commit so tocou arquivos da API. Aqui a corrida NAO
 * tinha disparado ainda, so porque o Chromium hidrata mais rapido; o defeito
 * era o mesmo e estava esperando um runner mais lento.
 *
 * A correcao nao afrouxa nada: a espera passou a exigir as MESMAS condicoes que
 * a auditoria cobra, com a MESMA definicao de interativo (o seletor e o filtro
 * abaixo sao copia literal do bloco da auditoria). Pagina que de fato nao
 * renderiza controle continua reprovando — pelo estouro do prazo, com o
 * diagnostico completo que ja existia embaixo.
 */
async function waitForSelector(
  cdp,
  selector,
  timeoutMs,
  minimumInteractive = 0,
) {
  const deadline = Date.now() + timeoutMs;
  const expression = `(() => {
    const alvo = document.querySelector(${JSON.stringify(selector)});
    if (!alvo) return false;
    const caixa = alvo.getBoundingClientRect();
    if (!(caixa.width > 0 && caixa.height > 0)) return false;
    const minimo = ${Number(minimumInteractive) || 0};
    if (minimo <= 0) return true;
    const visivel = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      const estilo = getComputedStyle(element);
      const limites = element.getBoundingClientRect();
      return (
        limites.width > 0 &&
        limites.height > 0 &&
        estilo.display !== "none" &&
        estilo.visibility !== "hidden"
      );
    };
    const interativos = [
      ...document.querySelectorAll(
        "a[href],button,input,select,textarea,summary,[role='button'],[role='link'],[tabindex]:not([tabindex='-1'])",
      ),
    ].filter(
      (element) =>
        visivel(element) &&
        !element.matches(":disabled, [aria-disabled='true']"),
    ).length;
    return interativos >= minimo;
  })()`;
  while (Date.now() < deadline) {
    const response = await cdp.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      throw new Error(
        `WEB_READY_SELECTOR_EVALUATION_FAILED:${selector}:${
          response.exceptionDetails.text ?? "unknown"
        }`,
      );
    }
    if (response.result.value === true) return;
    await delay(100);
  }
  const diagnostics = await evaluate(cdp, () => ({
    finalUrl: globalThis.location.href,
    title: document.title,
    h1: [...document.querySelectorAll("h1")].map((heading) =>
      heading.textContent?.replace(/\s+/g, " ").trim(),
    ),
    body: document.body?.innerText?.replace(/\s+/g, " ").trim().slice(0, 500),
    runtimeErrors: globalThis.__restaurantQuality?.runtimeErrors ?? [],
    // Sem isto, "preso no fallback" e indistinguivel de "fixture nao serviu":
    // o pedido que ficou sem resposta (status null) ou fora do fixture (503)
    // aponta o endpoint exato que a tela espera.
    apiRequests: (globalThis.__restaurantOsQuality?.requests ?? [])
      .slice(-40)
      .map((request) => `${request.method} ${request.path} ${request.status}`),
  })).catch((error) => ({
    diagnosticError: error instanceof Error ? error.message : String(error),
  }));
  const unfinishedRequests = [...(cdp.networkTrace?.values() ?? [])]
    .filter((entry) => !entry.state.startsWith("finished"))
    .map(
      (entry) =>
        `${entry.state} ${entry.url.split("/").slice(-1)[0].slice(0, 90)}`,
    )
    .slice(0, 30);
  throw new Error(
    `WEB_READY_SELECTOR_TIMEOUT:${selector}:${JSON.stringify({ ...diagnostics, unfinishedRequests })}`,
  );
}

async function waitForDeliveryMapReady(cdp, timeoutMs = 12_000) {
  // The delivery fixture has no Mapbox token and includes a dispatched route.
  // The page shell can settle while its lazy Leaflet chunk is still loading.
  // Require the actual engine, controls and vehicle before measuring it; a
  // missing/broken map still fails the existing readiness timeout contract.
  const deadline = Date.now() + timeoutMs;
  await waitForSelector(
    cdp,
    ".rd-page .rd-map.leaflet-container:has(.leaflet-control-zoom-in):has(.leaflet-control-zoom-out):has(.rd-vehicle-marker)",
    timeoutMs,
  );
  let previous = null;
  let stableSamples = 0;
  while (Date.now() < deadline) {
    const current = await evaluate(cdp, browserDeliveryMapFingerprint);
    stableSamples =
      current !== null && current === previous ? stableSamples + 1 : 0;
    if (stableSamples >= 2) return;
    previous = current;
    await delay(100);
  }
  throw new Error(
    `WEB_READY_SELECTOR_TIMEOUT:delivery-map-geometry:${previous}`,
  );
}

function browserDeliveryMapFingerprint() {
  const map = document.querySelector(".rd-page .rd-map.leaflet-container");
  if (!map || map.classList.contains("leaflet-zoom-anim")) return null;
  const elements = [
    map,
    ...map.querySelectorAll(
      ".leaflet-marker-icon.leaflet-interactive, .leaflet-control-zoom-in, .leaflet-control-zoom-out, .leaflet-control-attribution",
    ),
  ];
  const rectangles = elements.map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height];
  });
  if (rectangles.some(([, , width, height]) => width <= 0 || height <= 0))
    return null;
  return JSON.stringify(rectangles);
}

async function waitForHttp(url, timeoutMs, code) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await delay(150);
  }
  throw new Error(code);
}

async function waitForBrowserJson({
  url,
  timeoutMs,
  code,
  browser,
  browserOutput,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastProbeError = "not-started";
  while (Date.now() < deadline) {
    if (browser.exitCode !== null || browser.signalCode !== null) {
      throw browserStartupError({
        code,
        browser,
        browserOutput,
        lastProbeError,
      });
    }
    try {
      return await requestJson(url);
    } catch (error) {
      lastProbeError =
        error instanceof Error ? error.message.slice(0, 256) : "unknown";
    }
    await delay(250);
  }
  throw browserStartupError({
    code,
    browser,
    browserOutput,
    lastProbeError,
  });
}

function browserStartupError({ code, browser, browserOutput, lastProbeError }) {
  const diagnostic = browserOutput()
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(-2_000);
  const state =
    browser.exitCode !== null
      ? `exit-${browser.exitCode}`
      : browser.signalCode !== null
        ? `signal-${browser.signalCode}`
        : "timeout";
  return new Error(
    [
      `${code}:${state}`,
      `lastProbe=${lastProbeError}`,
      ...(diagnostic ? [`browserOutput=${diagnostic}`] : []),
    ].join("\n"),
  );
}

async function expectHttpStatus(url, expectedStatus, code) {
  const response = await fetch(url, { redirect: "manual" });
  if (response.status !== expectedStatus) {
    throw new Error(`${code}:${response.status}`);
  }
}

async function requestJson(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`HTTP_${response.status}:${url}`);
  }
  return response.json();
}

async function availablePort() {
  const server = createNetServer();
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolvePromise) => server.close(resolvePromise));
  assert(port > 0, "HEADLESS_BROWSER_PORT_UNAVAILABLE");
  return port;
}

async function startCompressedPreview(port, distribution = resolve(root, "apps/web/dist")) {
  // A origem vem da PORTA, nao do `previewUrl` de modulo: quem importa este
  // arquivo (o smoke de Firefox) chama a funcao sem passar pelo `main()` que
  // atribuia aquela variavel, e `new URL(path, undefined)` lancaria dentro do
  // handler — 500 em toda requisicao, com o servidor "no ar".
  const origin = `http://127.0.0.1:${port}`;
  // Memoizacao da compressao por arquivo. O cache HTTP do navegador fica
  // desligado de proposito (cada rota paga rede fria), entao SEM isto o
  // servidor recomprimia os MESMOS assets imutaveis do dist a cada request de
  // cada navegacao — brotli q9 sincrono de ~1MB+ por rota, serializado no
  // event loop, DENTRO da janela de LCP. Isso mede o zlib do harness, nao o
  // app: producao serve resposta comprimida cacheada/pre-comprimida. Os bytes
  // na rede continuam identicos; so o jitter de recompressao sai da amostra.
  const brotliByPath = new Map();
  const brotliFor = (file, raw) => {
    const cached = brotliByPath.get(file);
    if (cached && cached.rawByteLength === raw.byteLength) {
      return cached.encoded;
    }
    const encoded = brotliCompressSync(raw, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 },
    });
    brotliByPath.set(file, { rawByteLength: raw.byteLength, encoded });
    return encoded;
  };
  const contentTypes = new Map([
    [".css", "text/css; charset=utf-8"],
    [".html", "text/html; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".png", "image/png"],
    [".svg", "image/svg+xml"],
    [".webp", "image/webp"],
    [".woff2", "font/woff2"],
  ]);
  const compressible = new Set([".css", ".html", ".js", ".json", ".svg"]);

  // Brotli q9 is intentionally close to the production transfer shape, but it
  // is CPU-heavy and synchronous. Compressing the first entry bundle inside
  // the first browser request blocks this preview's event loop while Chrome's
  // document-load clock is already running. That made the first route time out
  // with zero mocked API calls while the immediately following route passed.
  // Prime every immutable artifact before the server advertises readiness so
  // navigation measures the built application, not the harness compressor.
  async function primeBrotli(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) {
        await primeBrotli(file);
      } else if (
        entry.isFile() &&
        compressible.has(extname(file).toLowerCase())
      ) {
        brotliFor(file, await readFile(file));
      }
    }
  }
  await primeBrotli(distribution);

  const server = createHttpServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(
        new URL(request.url ?? "/", origin).pathname,
      );
      const requestPath = pathname === "/" ? "index.html" : pathname.slice(1);
      let file = resolve(distribution, requestPath);
      const pathFromDistribution = relative(distribution, file);
      if (
        pathFromDistribution === ".." ||
        pathFromDistribution.startsWith(`..${sep}`) ||
        isAbsolute(pathFromDistribution)
      ) {
        response.writeHead(400).end();
        return;
      }
      const metadata = await stat(file).catch(() => null);
      if (!metadata?.isFile()) file = resolve(distribution, "index.html");
      const extension = extname(file).toLowerCase();
      const raw = await readFile(file);
      const acceptsBrotli = /(?:^|,)\s*br\s*(?:,|$)/i.test(
        request.headers["accept-encoding"] ?? "",
      );
      const encoded =
        acceptsBrotli && compressible.has(extension)
          ? brotliFor(file, raw)
          : raw;
      response.writeHead(200, {
        "Cache-Control":
          extension === ".html"
            ? "no-store"
            : "public, max-age=31536000, immutable",
        "Content-Type":
          contentTypes.get(extension) ?? "application/octet-stream",
        "Content-Length": encoded.byteLength,
        ...(encoded === raw ? {} : { "Content-Encoding": "br" }),
      });
      response.end(encoded);
    } catch (error) {
      response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(
        `quality preview failure: ${
          error instanceof Error ? error.message : "unknown"
        } (${request.url ?? "/"})`,
      );
    }
  });
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolvePromise);
  });
  return server;
}

async function stopPreview(server) {
  if (!server?.listening) return;
  await new Promise((resolvePromise) => server.close(resolvePromise));
}

function captureOutput(child) {
  const lines = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => {
      lines.push(String(chunk));
      if (lines.length > 200) lines.shift();
    });
  }
  child.once("error", (error) => lines.push(error.message));
  return () => lines.join("").trim();
}

function enforceBudget(failures, actual, maximum, label) {
  if (!Number.isFinite(actual) || actual < 0) {
    failures.push(`${label} is unavailable`);
  } else if (actual > maximum) {
    failures.push(`${label} ${actual} exceeds budget ${maximum}`);
  }
}

function stop(child) {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * O gate so RODA quando e o processo principal. Importado, ele apenas oferece
 * as pecas reutilizaveis (preview comprimido, portas livres, fixtures
 * deterministicos, transporte CDP) — e assim que `check-web-firefox-smoke.mjs`
 * audita o MESMO artefato, com o MESMO servidor e as MESMAS fixtures, e que
 * `check-web-journey-smoke.mjs` dirige o MESMO navegador headless, sem duplicar
 * mil linhas de dublê de API nem arriscar que as copias divirjam.
 *
 * O que sai daqui e INFRAESTRUTURA (servidor, porta, processo, socket), nunca
 * politica: teto de performance, matriz de rotas e baseline visual continuam
 * sendo decisao exclusiva deste arquivo.
 */
const isEntrypoint =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await main();
}

export {
  auditStructuralBaseline,
  authenticatedQualityFixtureScript,
  availablePort,
  browserQualityPolicyDescriptor,
  captureOutput,
  CdpClient,
  fullBrowserQualityCaseMatrix,
  launchBrowser,
  loginQualityFixtureScript,
  requestJson,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForDeliveryMapReady,
  waitForHttp,
  visualBaselinePaths,
};
