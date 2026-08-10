#!/usr/bin/env node
/**
 * GATE DE NAVEGADOR DA LOJA PUBLICA (`apps/menu`) — a regua da frente UX0.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * POR QUE ESTE ARQUIVO EXISTE
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * O storefront nao tinha gate de navegador. `check-web-browser-quality.mjs` mira
 * `apps/web` — sobe `apps/web/dist` e navega rotas `/app/...`; o unico teste de
 * `apps/menu` era `node --test ./src/state/*.test.ts`, tres modulos puros
 * (`menu-view`, `modifiers`, `quote-session`). Ou seja: a tela que o CLIENTE ve
 * — a unica superficie do produto que fala com quem paga — nao tinha nenhum
 * instrumento. Sem instrumento, toda afirmacao sobre ela e argumento, e neste
 * repositorio argumento plausivel com verde local ja produziu vermelho no CI
 * tres vezes na mesma sessao.
 *
 * O que este gate mede, por percurso (§5.0 do `docs/plano-loja-publica-confiavel.md`):
 *
 *   1. PASSOS ATE CONCLUIR — interacoes do primeiro toque ao pedido enviado.
 *   2. CAMPOS DIGITADOS — quantos campos o cliente precisa preencher.
 *   3. PONTOS DE ABANDONO — controle com aparencia de acao que nao responde ao
 *      toque, CTA fora da dobra, alvo abaixo de 44px em controle destrutivo, e
 *      texto abaixo de 4,5:1 (formula WCAG calculada aqui, nunca julgada a olho).
 *
 * A REGRA DE CONTAGEM, escrita antes de qualquer numero para nao ser ajustada
 * depois dele: UM PASSO = UMA INTERACAO. Um toque e um passo. Preencher um campo
 * e um passo (o cliente toca no campo e digita — e um gesto so, contado uma vez),
 * e o mesmo campo tambem soma em "campos digitados". Rolagem NAO e passo: e a
 * consequencia de um CTA fora da dobra, e esta contada como ponto de abandono.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * CATRACA, NAO TETO ARBITRARIO
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * A baseline congela o numero MEDIDO HOJE, incluindo a divida que hoje existe
 * (contraste reprovado, alvo pequeno, pilula inerte). O gate reprova quando um
 * numero PIORA e apenas AVISA quando melhora. O motivo de nao reprovar na
 * melhoria: um gate que nasce vermelho por causa da divida que ele acabou de
 * descobrir e um gate que todo mundo aprende a ignorar — e um gate ignorado e
 * pior que gate nenhum, porque produz a sensacao de cobertura. Cada frente da
 * §5.1 (UX1..UX7) derruba um destes numeros; a catraca impede que ele volte.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * DETERMINISMO E REQUISITO, NAO DESEJO
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * O gate irmao de `apps/web` ja reprovou POR SORTEIO uma vez: sem servidor de
 * tempo real, o socket.io reconectava a cada 300ms para sempre, e cada tentativa
 * mexia no rotulo da conexao — duas rodadas identicas devolviam listas de falhas
 * DIFERENTES. A loja publica nao tem socket, mas tem tres fontes do mesmo
 * problema, e as tres estao presas aqui:
 *
 *   • RELOGIO. `Date` e controlado pelo harness (`__menuGate.advanceClock`), nao
 *     congelado. Congelar seria pior do que parece: o cliente manda
 *     `elapsedMs = Date.now() - openedAt` (`App.tsx:237`) e o servidor trata
 *     `elapsedMs < 3000` como robo (`public-order.service.ts:40,717`), devolvendo
 *     202 opaco com `totalCents: 0`. Com relogio congelado TODO pedido do gate
 *     viraria aceite-sombra e a tela de confirmacao mediria "R$ 0,00" — o gate
 *     estaria medindo o proprio congelamento e chamando isso de produto. Aqui o
 *     harness AVANCA o relogio de proposito antes de enviar, e diz no relatorio
 *     que avancou.
 *
 *   • TEMPORIZADORES LONGOS. `setInterval` de 60s do status da loja
 *     (`App.tsx:176`) e de 15s do acompanhamento (`DoneScreen.tsx:84`), mais o
 *     "desfazer" de 6s (`App.tsx:203`) e o aviso de envio lento de 6s
 *     (`CheckoutScreen.tsx:131`). Todos com prazo >= 1000ms sao REGISTRADOS e
 *     nunca agendados: eles trocariam o texto da tela no meio de uma medicao, e
 *     uma medicao que depende de quando o disco respondeu nao e medicao. Os
 *     curtos (o debounce de 420ms da cotacao, o foco de 220ms) continuam
 *     correndo — eles fazem parte do que esta sendo medido.
 *
 *   • REDE. `fetch` e dublado por inteiro para `/public/v1/*`. Nenhuma chamada
 *     sai da maquina, e a maquina de estado do dublê e a mesma em toda rodada.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * O QUE E REAL E O QUE E DUBLÊ
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * REAL: o artefato (`apps/menu/dist` construido), o servidor (`serve.mjs` da
 * PROPRIA loja — o mesmo binario que roda em producao, com os cabecalhos de
 * seguranca e o fallback de SPA de verdade), o navegador (Chromium headless via
 * CDP cru) e o TOQUE — cada passo e `Input.dispatchMouseEvent` nas coordenadas
 * do elemento, com `elementFromPoint` ANTES e sentinela de clique DEPOIS. Nenhum
 * passo chama handler de React na mao: se um overlay cobre o botao, o passo
 * falha aqui em vez de falhar no celular do cliente.
 *
 * DUBLÊ, declarado: o backend (`/public/v1/*` e uma maquina de estado no proprio
 * documento, com as regras copiadas do servico real e a referencia ao lado), o
 * relogio e a sacola semeada do percurso de oito itens. Quem prova o SERVIDOR e
 * `services/api/src/public-store/public-store.integration.spec.ts`.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * DUAS RESTRICOES DE MAQUINA (nao sao preferencia)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * 1. Rodar por POWERSHELL, nunca por Git Bash. O gate irmao ja tem essa
 *    restricao documentada: no Windows o Git Bash converte LF→CRLF em
 *    `stash`/`checkout` e infla o substrato legado sem uma linha nova — o
 *    `git status` mostra limpo e so o contador de bytes denuncia.
 * 2. SEM SCREENSHOT. A captura do preview trava nesta maquina. Toda evidencia
 *    aqui e medicao de DOM/CSS avaliada dentro da pagina (geometria por
 *    `getBoundingClientRect`, cor por `getComputedStyle`, alcance por
 *    `elementFromPoint`). Nao ha um unico `Page.captureScreenshot` neste arquivo,
 *    e isso e proposital: o gate irmao usa PNG como evidencia diagnostica, este
 *    nao pode e nao precisa.
 *
 * A INFRAESTRUTURA (porta livre, processo do navegador, transporte CDP) vem
 * importada do gate irmao, que a exporta exatamente para isso — "o que sai dali
 * e INFRAESTRUTURA, nunca politica". A politica deste gate (percursos, catraca,
 * invariantes) mora inteira aqui.
 */
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} from "./check-web-browser-quality.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const distribution = resolve(root, "apps/menu/dist");
const baselinePath = resolve(
  root,
  "scripts/baselines/menu-browser-quality.json",
);
const updateBaseline = process.argv.includes("--update-baseline");

/**
 * O slug da loja no dublê. Entra na URL (`/pedir/:slug`, `App.tsx:52`) e na
 * chave da sacola em `localStorage` (`cart.ts:32`) — e por isso que a semeadura
 * do percurso de oito itens precisa dele.
 */
const SLUG = "quality-storefront";

/**
 * Epoca do relogio controlado. Fixa e as :00 de um minuto cheio: a tela de
 * confirmacao imprime HH:MM (`DoneScreen.tsx:191`), e uma epoca no meio do
 * minuto faria o texto virar de minuto quando o harness avanca o relogio.
 */
const CLOCK_EPOCH = "2026-08-10T15:00:00.000Z";

/**
 * Quanto o harness avanca o relogio antes de enviar o pedido. Tem de passar de
 * `MIN_FILL_MS` (3000, `public-order.service.ts:40`) — abaixo disso o servidor
 * real classifica como robo e devolve aceite-sombra com total zero. 4s deixa
 * folga sem inventar um cliente lento.
 */
const FILL_TIME_MS = 4_000;

/**
 * DOIS VIEWPORTS, e a razao de cada um.
 *
 * `mobile` (390) e a autoridade: a loja publica chega por link de WhatsApp e
 * Instagram, e a tabela de baseline da §5.0 foi escrita para o celular. Abaixo
 * de 62rem (992px, `shop-v2.css:254,258`) o painel lateral do pedido some, e o
 * caminho ate o checkout passa OBRIGATORIAMENTE pela barra do mobile e pela
 * camada — dois toques que o desktop nao cobra.
 *
 * `desktop` (1280) existe porque a diferenca ENTRE os dois e informacao: ela
 * mostra quanto o layout de celular custa a mais, e pega regressao que so
 * aparece de um lado (painel lateral, camada, barra fixa).
 *
 * `mobile: false` no CDP de proposito, seguindo a decisao ja registrada em
 * `check-web-journey-smoke.mjs:382-391`: a emulacao de DISPOSITIVO converte
 * ponteiro em gesto e o que este gate precisa do clique e determinismo. O que
 * decide o layout aqui e a LARGURA, e ela e exata. Tamanho de alvo continua
 * sendo medido em pixel de CSS, que nao depende daquela flag.
 */
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844, deviceScaleFactor: 1 },
  { name: "desktop", width: 1280, height: 800, deviceScaleFactor: 1 },
];

/** Alvo minimo de toque em controle destrutivo (§5.0). */
const DESTRUCTIVE_TARGET_PX = 44;

const requestedJourneys = process.argv
  .filter((argument) => argument.startsWith("--journey="))
  .map((argument) => argument.slice("--journey=".length));
const requestedViewports = process.argv
  .filter((argument) => argument.startsWith("--viewport="))
  .map((argument) => argument.slice("--viewport=".length));
const scopedAudit =
  requestedJourneys.length > 0 || requestedViewports.length > 0;

async function main() {
  let preview;
  let browser;
  let browserProfile;
  let servedDirectory;

  try {
    assert(
      existsSync(join(distribution, "index.html")),
      "MENU_BROWSER_BUILD_MISSING: construa a loja antes do gate — pnpm --filter @restaurant-os/menu build",
    );

    // A MATRIZ INTEIRA MEDE UM ARTEFATO SO.
    //
    // O gate copia `dist` para um diretorio temporario e serve a COPIA. Nao e
    // zelo: um `vite build` disparado no meio da rodada apaga e reescreve os
    // arquivos, e as consequencias sao duas, uma barulhenta e uma silenciosa. A
    // barulhenta ja aconteceu — uma requisicao caiu na janela em que o arquivo
    // nao existia, `serve.mjs` respondeu 500 com "internal error", e o percurso
    // morreu esperando um seletor numa pagina que nunca carregou. A silenciosa e
    // pior: sem o instantaneo, os seis primeiros percursos mediriam o artefato
    // antigo e os seis ultimos o novo, e a baseline congelaria uma media de dois
    // produtos que nunca existiram juntos.
    servedDirectory = await mkdtemp(join(tmpdir(), "restaurant-os-menu-dist-"));
    await cp(distribution, servedDirectory, { recursive: true });

    // O preview e o servidor de PRODUCAO da loja, importado do proprio app.
    // Reimplementa-lo aqui criaria uma segunda verdade sobre como o artefato e
    // servido, e o gate passaria a provar um servidor que nao existe.
    const { createSpaServer } = await import(
      pathToFileURL(resolve(root, "apps/menu/serve.mjs")).href
    );
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = createSpaServer(servedDirectory);
    await new Promise((resolvePromise, reject) => {
      preview.once("error", reject);
      preview.listen(previewPort, "127.0.0.1", resolvePromise);
    });
    await waitForHttp(
      `${previewUrl}/pedir/${SLUG}`,
      20_000,
      "MENU_PREVIEW_NOT_READY",
    );

    const debuggingPort = await availablePort();
    browserProfile = await mkdtemp(join(tmpdir(), "restaurant-os-menu-gate-"));
    browser = launchBrowser({
      debuggingPort,
      userDataDirectory: browserProfile,
    });
    const browserOutput = captureOutput(browser);
    const browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${debuggingPort}/json/version`,
      timeoutMs: 60_000,
      code: "MENU_HEADLESS_BROWSER_NOT_READY",
      browser,
      browserOutput,
    });

    const auditedJourneys = requestedJourneys.length
      ? JOURNEYS.filter((journey) => requestedJourneys.includes(journey.id))
      : JOURNEYS;
    const auditedViewports = requestedViewports.length
      ? VIEWPORTS.filter((viewport) =>
          requestedViewports.includes(viewport.name),
        )
      : VIEWPORTS;
    assert(auditedJourneys.length > 0, "MENU_BROWSER_UNKNOWN_JOURNEY_FILTER");
    assert(auditedViewports.length > 0, "MENU_BROWSER_UNKNOWN_VIEWPORT_FILTER");

    const results = [];
    for (const viewport of auditedViewports) {
      for (const journey of auditedJourneys) {
        results.push(
          await auditJourney({
            browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
            previewUrl,
            journey,
            viewport,
          }),
        );
      }
    }
    assert(results.length > 0, "MENU_BROWSER_EMPTY_MATRIX");

    // Falha DURA e diferente de catraca: aqui entra o que impede a medicao de
    // existir (o percurso nao chegou ao fim, o dublê nao foi chamado). Um
    // percurso que nao termina nao tem numero para congelar, e congelar zero
    // seria fabricar uma baseline que aprova tudo.
    const hardFailures = results.flatMap((result) =>
      result.hardFailures.map(
        (failure) => `${result.viewport}/${result.journey}: ${failure}`,
      ),
    );

    const baseline =
      hardFailures.length === 0
        ? await auditRatchet(results, {
            update: updateBaseline,
            scoped: scopedAudit,
          })
        : {
            failures: [],
            improvements: [],
            summary: {
              mode: "skipped",
              reason:
                "percursos precisam concluir antes de a catraca decidir qualquer coisa",
            },
          };

    const failures = [...hardFailures, ...baseline.failures];
    if (failures.length > 0) {
      throw new Error(
        [
          "MENU_BROWSER_QUALITY_FAILED",
          ...failures.map((failure) => `- ${failure}`),
          `EVIDENCE:${JSON.stringify(
            results.map(({ journey, viewport, measurement }) => ({
              journey,
              viewport,
              measurement,
            })),
          )}`,
        ].join("\n"),
      );
    }

    console.log(
      JSON.stringify(
        {
          gate: "menu-browser-quality",
          browser: browserVersion.Browser,
          artifact: relative(root, distribution).replaceAll("\\", "/"),
          artifactFreshness: await artifactFreshness(),
          server: "apps/menu/serve.mjs (createSpaServer) — o mesmo de producao",
          baseline: baseline.summary,
          improvements: baseline.improvements,
          determinism: {
            clock: `controlado pelo harness a partir de ${CLOCK_EPOCH}; avancado ${FILL_TIME_MS}ms antes do envio para passar a barreira antirrobo de 3s (public-order.service.ts:40)`,
            longTimers:
              "todo setTimeout/setInterval com prazo >= 1000ms e registrado e NUNCA agendado (status 60s, acompanhamento 15s, desfazer 6s, aviso de lentidao 6s)",
            network:
              "fetch de /public/v1/* dublado no documento; nada sai da maquina",
            screenshots:
              "nenhum — a captura trava nesta maquina; toda evidencia e medicao de DOM/CSS",
          },
          countingRule:
            "um passo = uma interacao; preencher um campo conta UM passo e tambem soma em campos digitados; rolagem nao e passo (vira ponto de abandono)",
          journeys: results.map(
            ({ journey, viewport, measurement, notes }) => ({
              journey,
              viewport,
              notes,
              ...measurement,
            }),
          ),
        },
        null,
        2,
      ),
    );

    void browserOutput;
  } finally {
    stop(browser);
    await stopPreview(preview);
    if (browserProfile) {
      await rm(browserProfile, { recursive: true, force: true }).catch(
        () => {},
      );
    }
    if (servedDirectory) {
      await rm(servedDirectory, { recursive: true, force: true }).catch(
        () => {},
      );
    }
  }
}

/**
 * O ARTEFATO MEDIDO E O CODIGO ATUAL?
 *
 * Este gate roda sobre `dist`, nunca sobre `src`. Um `dist` mais velho que o
 * codigo-fonte significa que o gate esta medindo o produto de ontem e chamando
 * isso de verde — a forma mais educada de mentir que um gate tem. Nao reprova
 * (durante o desenvolvimento o normal e editar sem reconstruir a cada salvar),
 * mas aparece no relatorio em cima, com a diferenca em minutos, para que
 * ninguem congele uma baseline sem saber DE QUE artefato ela e.
 */
async function artifactFreshness() {
  const newestIn = async (directory) => {
    let newest = 0;
    const entries = await readdir(directory, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        newest = Math.max(newest, await newestIn(path));
      } else {
        const info = await stat(path).catch(() => null);
        if (info) newest = Math.max(newest, info.mtimeMs);
      }
    }
    return newest;
  };
  const built = await stat(join(distribution, "index.html")).catch(() => null);
  const source = await newestIn(resolve(root, "apps/menu/src"));
  const builtAt = built?.mtimeMs ?? 0;
  return {
    builtAt: new Date(builtAt).toISOString(),
    newestSourceAt: source ? new Date(source).toISOString() : null,
    stale: source > builtAt,
    staleByMinutes:
      source > builtAt ? Math.round((source - builtAt) / 60_000) : 0,
    note:
      source > builtAt
        ? "o codigo-fonte mudou DEPOIS deste build: os numeros abaixo sao do artefato, nao do fonte. Reconstrua (pnpm --filter @restaurant-os/menu build) antes de congelar baseline."
        : "artefato construido depois da ultima mudanca de fonte",
  };
}

/* ── A matriz: um percurso, num viewport, numa aba limpa ─────────────────── */

async function auditJourney({ browserHttpUrl, previewUrl, journey, viewport }) {
  const target = await requestJson(
    `${browserHttpUrl}/json/new?${encodeURIComponent("about:blank")}`,
    { method: "PUT" },
  );
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);

  try {
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Network.enable"),
    ]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    // O ANTIVIRUS INJETA SCRIPT NA PAGINA MEDIDA.
    //
    // Flagrante desta maquina: o Kaspersky intercepta o HTTP do preview e enfia
    // `gc.kis.v2.scr.kaspersky-labs.com/.../main.js` no documento — com CSP
    // `script-src 'self'` no `<meta>`, o que so e possivel porque ele reescreve
    // a resposta a caminho do navegador. O script dele agenda os proprios
    // temporizadores (um `setInterval` de 30s e tres `setTimeout` de 60s
    // apareceram na lista de neutralizados) e pode acrescentar nos ao DOM. Uma
    // baseline medida com ele dentro so vale em maquinas com o mesmo antivirus,
    // na mesma versao — que e outro nome para "reprova por sorteio".
    await cdp.send("Network.setBlockedURLs", {
      urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
    });
    // A loja tem transicao em quase tudo (camada, barra, cards). Sem isto, a
    // geometria medida depende de QUANDO o harness perguntou.
    //
    // O TEMA VEM PINADO, e este e o achado que mais perto chegou de inutilizar
    // a baseline: o storefront nao tem seletor de tema — ele obedece
    // `prefers-color-scheme` (`shop.css:28` claro, `:64` escuro) — e o headless
    // HERDA o tema do sistema operacional. A primeira medicao saiu com fundo
    // rgb(23,23,25), o canvas ESCURO, porque esta maquina esta em modo escuro.
    // A mesma linha de codigo, na maquina do lado, daria outros numeros de
    // contraste e a catraca acusaria regressao que ninguem causou. Claro e o
    // pinado porque e o que o cliente ve na rua, de dia, com o telefone na mao.
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-color-scheme", value: "light" },
      ],
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor,
      mobile: false,
      screenWidth: viewport.width,
      screenHeight: viewport.height,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: false,
      maxTouchPoints: 1,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(${deterministicEnvironment.toString()})(${JSON.stringify({
        epoch: CLOCK_EPOCH,
        slug: SLUG,
        seededCart: journey.seededCart ?? null,
        menu: MENU_FIXTURE,
        store: STORE_FIXTURE,
        quote: QUOTE_FIXTURE,
      })});`,
    });

    await cdp.send("Page.navigate", { url: `${previewUrl}/pedir/${SLUG}` });
    await waitForCondition(
      cdp,
      () => document.readyState === "complete",
      undefined,
      20_000,
      "document.readyState",
    );

    const session = createSession({ cdp, viewport, journey });
    let driveError = null;
    try {
      await journey.drive(session);
    } catch (error) {
      // Um percurso que quebra no meio NAO derruba os outros: o gate irmao
      // aprendeu isso da pior forma (um seletor podre apagou a matriz inteira
      // tres vezes, e a ultima virou bloqueio de deploy). Aqui a falha e DESTE
      // percurso, com o passo em que parou, e o resto continua sendo medido.
      driveError = error instanceof Error ? error.message : String(error);
    }

    const measurement = await session.finish(driveError);
    return {
      journey: journey.id,
      viewport: viewport.name,
      notes: journey.notes ?? null,
      measurement,
      hardFailures: measurement.hardFailures,
    };
  } finally {
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }
}

/* ── Os percursos ───────────────────────────────────────────────────────── */

/**
 * Abrir a sacola custa UM toque no celular e ZERO no desktop.
 *
 * Abaixo de 62rem o painel lateral e `display: none` (`shop-v2.css:254`) e o
 * unico caminho ate "Continuar" e barra fixa → camada. Acima, o painel ja esta
 * na tela com o mesmo botao. A funcao pergunta ao DOM em vez de assumir pelo
 * nome do viewport: se um dia o breakpoint mudar, o gate segue contando o
 * caminho REAL e o numero muda — que e o que a catraca existe para notar.
 *
 * Devolve o ESCOPO, e nao um apelido: o `OrderPanel` e renderizado nos DOIS
 * lugares ao mesmo tempo (`MenuScreen.tsx:193` e `App.tsx:490`), entao
 * `.shop-order__cta` e `.shop-stepper button` casam com nos duplicados — um
 * deles dentro do painel oculto. Sem escopo, o primeiro indice do seletor e o
 * elemento invisivel e o toque falha por "sem area visivel", que e um sintoma
 * tres passos a frente da causa.
 */
async function openOrderSurface(session) {
  const barVisible = await session.visible(".shop-orderbar__btn");
  if (barVisible) {
    await session.tap(".shop-orderbar__btn", {
      label: "Ver pedido (barra do celular)",
    });
    await session.waitFor(".shop-sheet .shop-order__cta");
    await session.probe("sacola (camada)");
    return ".shop-sheet";
  }
  await session.waitFor(".shop-layout__aside .shop-order__cta");
  await session.probe("sacola (painel lateral)");
  return ".shop-layout__aside";
}

async function fillIdentityAndSend(session) {
  await session.fill(".shop-co__block input[type='tel']", "11987654321", {
    label: "Telefone com DDD",
  });
  await session.fill(
    ".shop-co__block input[type='text']",
    "Cliente Qualidade",
    {
      label: "Nome",
    },
  );
  // O relogio anda AQUI, e nao no fim: o cliente leva tempo preenchendo, e e
  // esse tempo que a barreira antirrobo mede. Avancar depois do toque de envio
  // chegaria tarde — `elapsedMs` e calculado no momento do envio (`App.tsx:237`).
  await session.advanceClock(FILL_TIME_MS);
  await session.tap(".shop-bar button[type='submit']", {
    label: "Enviar pedido",
  });
  await session.waitFor(".shop-done2");
  await session.probe("confirmacao");
}

const JOURNEYS = [
  {
    id: "pickup-simple",
    title: "Retirada, item sem complemento",
    notes:
      "O caminho mais curto que existe na loja. E a linha de referencia: qualquer outro percurso e medido pela distancia ate ele.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      await session.probe("cardapio");
      await session.tap(".shop-card__add", {
        label: "Adicionar item ao pedido (+ do card)",
      });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await session.probe("checkout");
      await fillIdentityAndSend(session);
    },
  },
  {
    id: "delivery-simple",
    title: "Entrega, item sem complemento",
    notes:
      "Sem ajustar o pino. O passo do pino so EXISTE quando o artefato foi construido com VITE_MAPBOX_PUBLIC_TOKEN — sem token o mapa nao renderiza e o botao 'Ajustar ponto' nao e emitido (AddressStep.tsx:544-546,661). `pinAdjust` no relatorio diz qual dos dois artefatos foi medido, para ninguem ler 'zero passos de pino' como 'ajustar o pino e de graca'.",
    adjustPin: false,
    async drive(session) {
      await session.waitFor(".shop-card__add");
      await session.probe("cardapio");
      await session.tap(".shop-card__add", {
        label: "Adicionar item ao pedido (+ do card)",
      });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await session.tapByText(".shop-choice", "Entrega", {
        label: "Entrega no endereco",
      });
      await session.waitFor(".shop-field input[autocomplete='postal-code']");
      await session.probe("endereco");
      await session.fill(
        ".shop-field input[autocomplete='postal-code']",
        "01001000",
        { label: "CEP" },
      );
      // A cotacao dispara sozinha 420ms depois da ultima tecla
      // (`AddressStep.tsx:192-201`). Esperar a PRIMEIRA resolver antes de
      // digitar o numero e o que separa "duas consultas" de "uma": sem a espera
      // as duas pausas se fundem e o gate mediria MENOS chamadas do que o
      // cliente real gasta — um numero otimista que ninguem consegue reproduzir
      // no celular.
      await session.waitForQuote(1);
      await session.waitFor(".shop-resolved");
      await session.fill(
        ".shop-field input[inputmode='numeric']:not([autocomplete])",
        "1024",
        { label: "Numero" },
      );
      // Esperar a SEGUNDA cotacao e o botao sair de "Calculando…": ele e
      // `disabled={loading}` (`AddressStep.tsx:450`) e um toque no meio da
      // janela de 420ms cairia num controle desabilitado. Esperar pelo estado, e
      // nao por um tempo fixo, e o que impede o gate de reprovar por sorteio
      // numa maquina mais lenta.
      await session.waitForQuote(2, { requireCta: true });
      await session.waitFor(".shop-quote");
      const pin = await session.recordPinAvailability();
      if (this.adjustPin) {
        assert(
          pin.adjustable,
          "MENU_PIN_UNAVAILABLE: este percurso mede o custo de ajustar o pino, e o artefato foi construido sem VITE_MAPBOX_PUBLIC_TOKEN — nao ha pino para ajustar. Meça apenas `delivery-simple` neste artefato.",
        );
        session.mark("pino");
        await session.tapByText(".shop-pin button", "Ajustar ponto", {
          label: "Ajustar ponto",
        });
        // O arrasto em si NAO e contado nem executado: mover o mapa e um gesto
        // continuo, e a quantidade de pixels arrastados nao e um passo — e a
        // precisao que o cliente quiser. O que custa passo e ENTRAR e SAIR do
        // modo de ajuste, e e isso que esta medido.
        await session.tapByText(".shop-pin button", "Confirmar ponto", {
          label: "Confirmar ponto",
        });
        session.measureFrom("pino", "stepsToAdjustPin");
        // Confirmar o pino muda `autoKey` (`AddressStep.tsx:185-190,368`) e
        // dispara MAIS uma cotacao. O custo do pino nao e so de dedo: e uma
        // consulta paga a mais no teto da loja, e o gate conta as duas coisas.
        await session.waitForQuote(3, { requireCta: true });
      }
      await session.tap(".shop-bar button[type='submit']", {
        label: "Usar este endereco",
      });
      await session.waitFor(".shop-co");
      await session.probe("checkout (entrega)");
      await fillIdentityAndSend(session);
    },
  },
  {
    id: "modifier-item",
    title: "Item com complemento",
    notes:
      "Mesmo destino do percurso de retirada, com um produto que tem UM grupo obrigatorio e UM opcional. A diferenca de passos para `pickup-simple` E o custo do complemento — e por isso os dois percursos precisam terminar no mesmo lugar.",
    async drive(session) {
      await session.waitFor(".shop-card__hit");
      await session.tapByText(".shop-card__hit", "Burger da Casa", {
        label: "Abrir o produto com complemento",
      });
      await session.waitFor(".shop-conf__cta");
      await session.probe("configurador");
      // O `<input>` do complemento e `opacity: 0; pointer-events: none`
      // (`shop-checkout.css:561`): quem recebe o toque e o `<label>`. Tocar no
      // input "funcionaria" via chamada direta e provaria o contrario do que
      // este gate existe para provar.
      await session.tap(
        ".shop-mod:first-of-type .shop-mod__option:first-of-type",
        { label: "Escolher a opcao do grupo obrigatorio" },
      );
      await session.tap(".shop-conf__cta", { label: "Adicionar ao pedido" });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await session.probe("checkout");
      await fillIdentityAndSend(session);
    },
  },
  {
    id: "cart-eight-items",
    // A sacola vem SEMEADA, e nao montada a toque: oito adicoes seriam oito
    // passos de ruido dentro de uma medicao que nao e sobre adicionar. O que se
    // mede aqui e um ponto de abandono — o CTA "Continuar" nasce abaixo da dobra
    // com o pedido de familia, que e justamente o de maior ticket
    // (`App.tsx:489` nao passa a prop `footer`, que o `Sheet` suporta em
    // `Sheet.tsx:122` e o configurador ja usa).
    seededCart: 8,
    title: "Sacola com oito itens (dobra do CTA)",
    notes:
      "Sacola semeada em localStorage — a semeadura e fixture declarada, nao passo do cliente. Mede a dobra do CTA e o alvo dos controles de correcao.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      const scope = await openOrderSurface(session);
      await session.recordFold(`${scope} .shop-order__cta`, "CTA da sacola");
      // UX2, o defeito nomeado: o "Desfazer" (`z-index: 50`,
      // `shop-v2.css:1417`) nasce ATRAS da camada (`z-index: 60`, `:964`). No
      // celular, onde Remover so existe dentro da camada, isso torna a remocao
      // IRREVERSIVEL. A sonda generica de cobertura nao pega este caso — ela se
      // limita ao topo da pilha quando ha modal aberto, que e a semantica certa
      // para conteudo de fundo. Aqui a pergunta e outra e especifica: o unico
      // caminho de volta de uma remocao esta ao alcance do dedo?
      await session.tapByText(
        `${scope} .shop-order__link.is-danger`,
        "Remover",
        {
          label: "Remover item (para testar o Desfazer)",
        },
      );
      await session.recordReach(
        ".shop-undo button",
        "Desfazer depois de remover na camada",
      );
    },
  },
  {
    id: "fix-quantity-from-checkout",
    seededCart: 2,
    title: "Corrigir uma quantidade a partir do checkout",
    notes:
      "A metrica da UX2: hoje o resumo do checkout e somente leitura (CheckoutScreen.tsx:208-223), entao corrigir uma quantidade custa voltar. O numero e a distancia entre o checkout e o checkout, passando pela sacola.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      const entry = await openOrderSurface(session);
      await session.tap(`${entry} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      // A contagem comeca AQUI: o cliente ja esta no checkout e quer mudar a
      // quantidade de um item.
      session.mark("correcao");
      await session.tap(".shop-co__back", { label: "Voltar ao cardapio" });
      await session.waitFor(".shop-layout");
      const scope = await openOrderSurface(session);
      await session.tapByLabel(`${scope} .shop-stepper button`, "Aumentar", {
        label: "Aumentar quantidade",
      });
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      session.measureFrom("correcao", "stepsToFixQuantity");
    },
  },
];

/* ── A sessao: quem conta os passos e roda as sondas ─────────────────────── */

function createSession({ cdp, viewport, journey }) {
  const interactions = [];
  const probes = [];
  const marks = new Map();
  const derived = {};
  const foldChecks = [];
  const reachChecks = [];
  let pinAdjust = null;

  const record = (kind, label, detail) => {
    interactions.push({
      order: interactions.length + 1,
      kind,
      label,
      ...detail,
    });
  };

  const session = {
    viewport,

    visible(selector) {
      return evaluate(
        cdp,
        (candidate) => {
          const element = document.querySelector(candidate);
          if (!element) return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            rect.width > 0 &&
            rect.height > 0
          );
        },
        selector,
      );
    },

    waitFor(selector, timeoutMs = 8_000) {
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
        `seletor ${selector}`,
      );
    },

    async tap(selector, { label, index = 0 } = {}) {
      const outcome = await tapElement(cdp, selector, index);
      record("tap", label ?? selector, { selector, target: outcome.target });
      await settleFrames(cdp);
    },

    async tapByText(selector, needle, { label } = {}) {
      const index = await evaluate(
        cdp,
        ({ candidate, text }) =>
          [...document.querySelectorAll(candidate)].findIndex((element) =>
            (element.textContent ?? "").replace(/\s+/g, " ").includes(text),
          ),
        { candidate: selector, text: needle },
      );
      if (index < 0) {
        const seen = await evaluate(
          cdp,
          (candidate) =>
            [...document.querySelectorAll(candidate)].map((element) =>
              (element.textContent ?? "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 40),
            ),
          selector,
        );
        throw new Error(
          `TAP_TEXT_NOT_FOUND:${selector}: nenhum elemento contem "${needle}" (vistos: ${JSON.stringify(seen)})`,
        );
      }
      await session.tap(selector, { label: label ?? needle, index });
    },

    async tapByLabel(selector, needle, { label } = {}) {
      const index = await evaluate(
        cdp,
        ({ candidate, text }) =>
          [...document.querySelectorAll(candidate)].findIndex((element) =>
            (element.getAttribute("aria-label") ?? "").includes(text),
          ),
        { candidate: selector, text: needle },
      );
      if (index < 0) {
        throw new Error(
          `TAP_LABEL_NOT_FOUND:${selector}: nenhum elemento com aria-label contendo "${needle}"`,
        );
      }
      await session.tap(selector, { label: label ?? needle, index });
    },

    /**
     * Preencher um campo e UM passo — e tambem um campo digitado. O toque que
     * poe o cursor no campo nao e contado separado: para o cliente, "preencher o
     * telefone" e um gesto so, e contar dois inflaria todo percurso em +1 por
     * campo sem que nada tenha piorado na tela.
     */
    async fill(selector, value, { label } = {}) {
      const outcome = await tapElement(cdp, selector, 0);
      await cdp.send("Input.insertText", { text: value });
      await delay(80);
      // O DEDO SAI DO CAMPO — e isso nao e um passo, e a consequencia fisica do
      // proximo. Quando o cliente vai para o controle seguinte, o navegador tira
      // o foco daqui antes de entregar o toque la; contar esse desfoque como
      // interacao inflaria todo percurso em +1 por campo.
      //
      // Sem ele o gate mediria a tela errada: o numero da casa passou a cotar no
      // BLUR (`AddressStep.tsx:375`, a mudanca da UX3 contra a queima do teto de
      // consultas), entao um harness que so digita e espera fica esperando para
      // sempre uma cotacao que a tela nunca vai pedir. Com o desfoque, o gate
      // funciona igual na tela que cota por pausa e na que cota por blur — o que
      // ele mede e o custo para o cliente, nao a implementacao do gatilho.
      await evaluate(
        cdp,
        (candidate) => {
          const element = document.querySelector(candidate);
          if (element instanceof HTMLElement) element.blur();
          return null;
        },
        selector,
      );
      record("type", label ?? selector, {
        selector,
        target: outcome.target,
        characters: value.length,
      });
      await settleFrames(cdp);
    },

    /** Marca o inicio de uma contagem parcial (usada pela metrica da UX2). */
    mark(name) {
      marks.set(name, interactions.length);
    },

    measureFrom(name, key) {
      const from = marks.get(name);
      derived[key] = from === undefined ? null : interactions.length - from;
    },

    advanceClock(milliseconds) {
      return evaluate(
        cdp,
        (amount) => {
          globalThis.__menuGate.advanceClock(amount);
          return globalThis.__menuGate.clockOffsetMs;
        },
        milliseconds,
      );
    },

    /**
     * Espera a N-esima cotacao ter sido servida — e, quando pedido, o CTA sair
     * de "Calculando…".
     *
     * Esperar por TEMPO seria a receita do gate que reprova por sorteio: 420ms
     * de debounce numa maquina ociosa e 420ms numa maquina com o CI rodando
     * junto sao a mesma constante e dois instantes diferentes. Esperar pelo
     * ESTADO nao depende de quanto a maquina estava ocupada.
     *
     * `requireCta` e opcional porque, com CEP e SEM numero, NAO EXISTE botao de
     * envio: o slot vira a pilula inerte "Informe o CEP e o numero para
     * continuar" (`AddressStep.tsx:438-441`) — um `<p>`, e nao um `<button>`
     * desabilitado. Exigir o botao ali seria esperar para sempre por um
     * elemento que a tela nao renderiza de proposito. A primeira versao deste
     * gate fez exatamente isso, e o percurso de entrega estourou o prazo com o
     * endereco JA resolvido na tela.
     */
    waitForQuote(expected, { requireCta = false } = {}) {
      return waitForCondition(
        cdp,
        ({ count, cta }) => {
          const served = globalThis.__menuGate?.calls?.quote ?? 0;
          if (served < count) return false;
          if (!cta) return true;
          const submit = document.querySelector(
            ".shop-bar button[type='submit']",
          );
          return Boolean(submit) && !submit.disabled;
        },
        { count: expected, cta: requireCta },
        10_000,
        `cotacao numero ${expected} servida${requireCta ? " e CTA habilitado" : ""}`,
      );
    },

    async probe(surface) {
      await resetScroll(cdp);
      await waitForStableStructure(cdp);
      const result = await evaluateWithArgument(cdp, surfaceProbe, {
        surface,
        destructiveTargetPx: DESTRUCTIVE_TARGET_PX,
      });
      probes.push(result);
    },

    /**
     * O controle esta ao alcance do dedo AGORA? Pergunta sem clicar: e a mesma
     * checagem de `elementFromPoint` do toque, feita sobre um controle que o
     * percurso NAO vai acionar. Serve para o caso em que acionar destruiria a
     * evidencia — o "Desfazer" e o exemplo: toca-lo restauraria o item e a
     * pergunta "da para toca-lo?" nunca teria resposta.
     */
    async recordReach(selector, label) {
      const result = await evaluate(
        cdp,
        ({ candidate, name }) => {
          const element = document.querySelector(candidate);
          if (!element)
            return { label: name, present: false, reachable: false };
          // Mesmo recorte da sonda de cobertura, e pelo mesmo motivo: perguntar
          // por um ponto onde o elemento nao esta pintado devolve o vizinho e
          // inventa um defeito. O "Desfazer" e `position: fixed`, entao na
          // pratica o recorte para na janela — mas a regra fica escrita para a
          // proxima afordancia que nascer dentro de um contêiner rolavel.
          const rect = element.getBoundingClientRect();
          let left = Math.max(rect.left, 0);
          let top = Math.max(rect.top, 0);
          let right = Math.min(rect.right, globalThis.innerWidth);
          let bottom = Math.min(rect.bottom, globalThis.innerHeight);
          if (getComputedStyle(element).position !== "fixed") {
            for (
              let node = element.parentElement;
              node;
              node = node.parentElement
            ) {
              const style = getComputedStyle(node);
              if (style.position === "fixed") break;
              if (
                style.overflow === "visible" &&
                style.overflowX === "visible" &&
                style.overflowY === "visible"
              ) {
                continue;
              }
              const box = node.getBoundingClientRect();
              left = Math.max(left, box.left);
              top = Math.max(top, box.top);
              right = Math.min(right, box.right);
              bottom = Math.min(bottom, box.bottom);
            }
          }
          if (right <= left || bottom <= top) {
            return {
              label: name,
              present: true,
              painted: false,
              reachable: false,
              coveredBy: null,
            };
          }
          const x = Math.round((left + right) / 2);
          const y = Math.round((top + bottom) / 2);
          const hit = document.elementFromPoint(x, y);
          return {
            label: name,
            present: true,
            painted: true,
            reachable: Boolean(
              hit && (element === hit || element.contains(hit)),
            ),
            coveredBy: hit
              ? `<${hit.tagName.toLowerCase()}.${[...hit.classList]
                  .slice(0, 3)
                  .join(".")}>`
              : null,
          };
        },
        { candidate: selector, name: label },
      );
      reachChecks.push(result);
      return result;
    },

    /**
     * A dobra: o CTA precisa estar dentro da janela no instante em que a
     * superficie abre. Rolar para achar o botao principal e o ponto de abandono
     * mais caro que existe, porque acontece com a sacola JA montada.
     */
    async recordFold(selector, label) {
      await resetScroll(cdp);
      await waitForStableStructure(cdp);
      const result = await evaluate(
        cdp,
        ({ candidate, name }) => {
          const element = document.querySelector(candidate);
          if (!element) return { label: name, present: false };
          const rect = element.getBoundingClientRect();
          return {
            label: name,
            present: true,
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            viewportHeight: globalThis.innerHeight,
            withinFold: rect.top >= 0 && rect.bottom <= globalThis.innerHeight,
          };
        },
        { candidate: selector, name: label },
      );
      foldChecks.push(result);
      return result;
    },

    /**
     * O passo do pino existe neste artefato? Sem `VITE_MAPBOX_PUBLIC_TOKEN` no
     * build, `PinConfirm` cai no texto e o botao "Ajustar ponto" nao e
     * renderizado (`AddressStep.tsx:544-546,661`). Registrar isso e o que
     * impede a leitura errada "o gate mediu 0 passos de pino, entao ajustar o
     * pino e de graca".
     */
    async recordPinAvailability() {
      pinAdjust = await evaluate(cdp, () => {
        const pin = document.querySelector(".shop-pin");
        if (!pin)
          return {
            rendered: false,
            adjustable: false,
            reason: "sem bloco de pino",
          };
        const map = pin.querySelector(".shop-map__img");
        const adjust = [...pin.querySelectorAll("button")].find((button) =>
          (button.textContent ?? "").includes("Ajustar ponto"),
        );
        return {
          rendered: true,
          adjustable: Boolean(adjust),
          hasStaticMap: Boolean(map),
          reason: map
            ? null
            : "artefato construido sem VITE_MAPBOX_PUBLIC_TOKEN: o mapa estatico nao existe e nao ha o que ajustar",
        };
      });
      return pinAdjust;
    },

    async finish(driveError) {
      const runtime = await evaluate(cdp, () => ({
        errors: globalThis.__menuGate?.runtimeErrors ?? [],
        network: globalThis.__menuGate?.calls ?? {},
        longTimers: globalThis.__menuGate?.longTimers ?? [],
        clockOffsetMs: globalThis.__menuGate?.clockOffsetMs ?? 0,
        shadowAccepted: Boolean(globalThis.__menuGate?.shadowAccepted),
        confirmation: (() => {
          const done = document.querySelector(".shop-done2");
          if (!done) return null;
          const total = [...done.querySelectorAll("dd")]
            .map((node) => (node.textContent ?? "").trim())
            .find((text) => text.startsWith("R$"));
          return {
            visible: true,
            title: (
              done.querySelector(".shop-done2__title")?.textContent ?? ""
            ).trim(),
            total: total ?? null,
          };
        })(),
      }));

      const steps = interactions.length;
      const typedFields = interactions.filter(
        (interaction) => interaction.kind === "type",
      ).length;

      const abandonment = mergeProbes(probes);
      for (const fold of foldChecks) {
        if (fold.present && !fold.withinFold) {
          abandonment.ctaBelowFold.push(
            `${fold.label}: bottom ${fold.bottom}px contra janela de ${fold.viewportHeight}px`,
          );
        }
      }
      for (const reach of reachChecks) {
        // Tres desfechos, tres frases. "Nao renderizado", "fora da area
        // pintada" e "coberto" tem causas diferentes e conserto diferente —
        // escreve-los com a mesma palavra faria a evidencia apontar para o lugar
        // errado, que e como um achado vira meio dia de investigacao.
        if (!reach.present) {
          abandonment.coveredControls.push(`${reach.label}: nao renderizado`);
        } else if (reach.painted === false) {
          abandonment.coveredControls.push(
            `${reach.label}: fora da area pintada (recortado ou rolado para fora)`,
          );
        } else if (!reach.reachable) {
          abandonment.coveredControls.push(
            `${reach.label}: coberto por ${reach.coveredBy}`,
          );
        }
      }

      const hardFailures = [];
      if (driveError) hardFailures.push(`percurso interrompido: ${driveError}`);
      if (journey.expectsOrder) {
        if (!runtime.confirmation?.visible) {
          hardFailures.push(
            "o percurso nao chegou a tela de confirmacao — nao ha numero para congelar",
          );
        }
        // UX1: confirmacao com total zerado e o aceite-sombra do antirrobo
        // chegando a tela como se fosse sucesso. Isto NAO e catraca: e um
        // desfecho em que o cliente espera comida que ninguem pediu.
        if (
          runtime.confirmation?.visible &&
          /R\$\s*0,00/.test(runtime.confirmation.total ?? "")
        ) {
          hardFailures.push(
            "tela de confirmacao com total R$ 0,00 (aceite-sombra do antirrobo exibido como sucesso)",
          );
        }
      }

      return {
        steps,
        typedFields,
        interactions,
        derived,
        network: runtime.network,
        quoteCalls: runtime.network.quote ?? 0,
        confirmation: runtime.confirmation,
        shadowAccepted: runtime.shadowAccepted,
        pinAdjust,
        foldChecks,
        reachChecks,
        neutralizedLongTimers: runtime.longTimers,
        clockOffsetMs: runtime.clockOffsetMs,
        runtimeErrors: runtime.errors,
        abandonment,
        hardFailures,
      };
    },
  };

  return session;
}

/**
 * Junta as sondas de todas as superficies contando DEFEITOS, nao aparicoes.
 *
 * O mesmo `<article.shop-card>` com afordancia falsa aparece no cardapio e
 * atras da camada da sacola: sao duas aparicoes do MESMO defeito, e uma unica
 * linha de CSS as apaga juntas. Contar as duas faria o numero medir quantas
 * telas o percurso visitou. A superficie da primeira aparicao fica no achado —
 * e por ela que se comeca a procurar.
 *
 * `unmeasurableContrast` SOMA de proposito: ali o que interessa e o tamanho do
 * ponto cego, e cada superficie tem o seu.
 */
function mergeProbes(probes) {
  const merged = {
    deadControls: [],
    coveredControls: [],
    undersizedDestructive: [],
    ctaBelowFold: [],
    lowContrastText: [],
    unmeasurableContrast: 0,
  };
  const seen = new Set();
  for (const probe of probes) {
    for (const key of [
      "deadControls",
      "coveredControls",
      "undersizedDestructive",
      "lowContrastText",
    ]) {
      for (const finding of probe[key]) {
        const identity = `${key}|${finding}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        merged[key].push(`${probe.surface}: ${finding}`);
      }
    }
    merged.unmeasurableContrast += probe.unmeasurableContrast;
  }
  return merged;
}

/* ── As sondas, avaliadas DENTRO da pagina ──────────────────────────────── */

/**
 * OS PONTOS DE ABANDONO, medidos e nunca julgados.
 *
 * Cada bloco aqui prende um defeito nomeado no plano, e o comentario diz qual —
 * porque uma regra sem historia vira regra que alguem afrouxa numa terca-feira.
 */
function surfaceProbe({ surface, destructiveTargetPx }) {
  const deadControls = [];
  const coveredControls = [];
  const undersizedDestructive = [];
  const lowContrastText = [];
  let unmeasurableContrast = 0;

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

  /**
   * A ASSINATURA de um elemento: tag + classes, SEM o texto.
   *
   * E o que a catraca conta. Contar instancias faria o numero depender de
   * quantos produtos o cardapio tem — quatro cards com a mesma regra de CSS
   * errada virariam quatro achados, e consertar a regra derrubaria o numero de
   * 4 para 0 numa loja e de 40 para 0 em outra. Contando ASSINATURAS, o numero
   * responde a pergunta certa: quantos TIPOS de defeito existem nesta tela.
   */
  const signature = (element) => {
    const classes = [...element.classList].slice(0, 3).join(".");
    return `<${element.tagName.toLowerCase()}${classes ? `.${classes}` : ""}>`;
  };
  const describe = (element) => {
    const text = (element.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 42);
    return `${signature(element)}${text ? ` "${text}"` : ""}`;
  };
  /** Acrescenta so quando a assinatura ainda nao apareceu naquela lista. */
  const pushUnique = (list, seen, key, value) => {
    if (seen.has(key)) return;
    seen.add(key);
    list.push(value);
  };
  const seenDead = new Set();
  const seenCovered = new Set();
  const seenUndersized = new Set();
  const seenContrast = new Set();

  /**
   * A intersecao do elemento com TUDO que o recorta: cada ancestral que corta
   * (`overflow` diferente de `visible`) e, por fim, a janela.
   *
   * Devolve `null` quando nao sobra area — o elemento existe no DOM e nao esta
   * pintado em lugar nenhum da tela. Ver o comentario extenso no bloco 2: e
   * dessa distincao que depende a sonda de cobertura nao inventar defeito.
   *
   * O laco PARA em `position: fixed` porque elemento fixo escapa do recorte dos
   * ancestrais — e o caso da barra do pedido, da barra de envio e do proprio
   * "Desfazer". Continuar subindo ali recortaria o "Desfazer" pelo `overflow:
   * hidden` que a camada poe no `body`, e o defeito real da UX2 sumiria do
   * relatorio, que e o erro oposto e igualmente caro.
   */
  const paintedRectOf = (element, rect) => {
    let left = rect.left;
    let top = rect.top;
    let right = rect.right;
    let bottom = rect.bottom;
    if (getComputedStyle(element).position !== "fixed") {
      for (let node = element.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.position === "fixed") break;
        const clips =
          style.overflow !== "visible" ||
          style.overflowX !== "visible" ||
          style.overflowY !== "visible";
        if (!clips) continue;
        const box = node.getBoundingClientRect();
        left = Math.max(left, box.left);
        top = Math.max(top, box.top);
        right = Math.min(right, box.right);
        bottom = Math.min(bottom, box.bottom);
        if (right <= left || bottom <= top) return null;
      }
    }
    left = Math.max(left, 0);
    top = Math.max(top, 0);
    right = Math.min(right, globalThis.innerWidth);
    bottom = Math.min(bottom, globalThis.innerHeight);
    if (right <= left || bottom <= top) return null;
    return {
      left,
      top,
      width: right - left,
      height: bottom - top,
      area: (right - left) * (bottom - top),
    };
  };

  const INTERACTIVE =
    'a[href],button,input,select,textarea,summary,label,[role="button"],[role="link"],[role="radio"],[role="checkbox"],[role="application"],[tabindex]:not([tabindex="-1"])';

  // ── 1. Aparencia de acao que nao responde ao toque ──────────────────────
  //
  // O defeito nomeado: a pilha de bloqueio e um `<p>` INERTE com cara exata de
  // botao desabilitado (`CheckoutScreen.tsx:471-474`, `AddressStep.tsx:438-445`).
  // Numa loja que so entrega, o cliente le "Informe o endereco para enviar",
  // toca, NADA acontece, e o unico caminho e um botao no meio da pagina ate onde
  // ele nao rolou.
  //
  // A deteccao e pela CLASSE, e nao pelo cursor, de proposito: aquela pilha
  // declara `cursor: default` (`shop.css:429`) justamente porque quem a escreveu
  // sabia que ela nao clica. Uma heuristica de cursor passaria batido. O que
  // denuncia e vestir `.shop-btn` — a mesma classe do botao de verdade, com a
  // mesma altura, a mesma borda e o mesmo raio — sem ser um controle.
  const ACTION_LOOKING = [
    ".shop-btn",
    ".shop-choice",
    ".shop-card__add",
    ".shop-orderbar__btn",
    ".shop-order__link",
    ".shop-co__toggle",
  ].join(",");
  for (const element of document.querySelectorAll(ACTION_LOOKING)) {
    if (!visible(element)) continue;
    if (element.matches(INTERACTIVE)) continue;
    if (element.closest(INTERACTIVE)) continue;
    pushUnique(deadControls, seenDead, signature(element), describe(element));
  }
  // O mesmo, pela outra ponta: qualquer elemento que declare cursor de acao sem
  // ser (nem estar dentro de) um controle. Pega o afordance improvisado que
  // ainda nao existe hoje e que passaria despercebido pela lista de classes.
  //
  // `cursor` E HERDADO. Sem o teste do pai, um unico `cursor: pointer` num card
  // (`shop.css:284`) contaminaria cada `<span>` de dentro dele e o numero
  // mediria a profundidade da arvore em vez da quantidade de afordancia falsa.
  // So o elemento MAIS EXTERNO da mancha e denunciado: e nele que a regra de
  // CSS esta, e e nele que o conserto acontece.
  for (const element of document.querySelectorAll("body *")) {
    if (!visible(element)) continue;
    if (element.matches(INTERACTIVE) || element.closest(INTERACTIVE)) continue;
    const cursor = getComputedStyle(element).cursor;
    if (cursor !== "pointer" && cursor !== "grab") continue;
    const parent = element.parentElement;
    if (parent && getComputedStyle(parent).cursor === cursor) continue;
    pushUnique(deadControls, seenDead, signature(element), describe(element));
  }

  // ── 2. Controle coberto: existe, parece vivo, e o dedo nao alcanca ──────
  //
  // `elementFromPoint` no centro do controle e a unica pergunta honesta aqui:
  // ela responde o que o navegador ENTREGARIA ao toque, e nao o que o CSS
  // pretendia. Um ancestral na resposta nao e tolerancia inofensiva — e a
  // assinatura de `pointer-events: none` ou de um irmao transparente por cima:
  // o toque "passa" sem nunca chamar o handler.
  //
  // ESCOPO: com camada aberta, so o topo da pilha e auditado. Conteudo de fundo
  // coberto por um modal e o comportamento CORRETO, e contar isso como defeito
  // encheria o numero de falso-positivo — o pior destino possivel para uma
  // catraca, porque ensina a ignorar o vermelho. O caso oposto (afordancia que
  // nasce ATRAS da camada, como o "Desfazer" da UX2) e medido pontualmente pelo
  // percurso que o provoca, com `recordReach`.
  const layer = document.querySelector(".shop-sheet");
  const layerScope = layer ?? document;
  for (const element of layerScope.querySelectorAll(INTERACTIVE)) {
    if (!visible(element)) continue;
    if (element.matches(":disabled, [aria-disabled='true']")) continue;
    // Controle que delega o toque ao proprio `<label>` (radio e checkbox
    // visualmente escondidos, `shop-checkout.css:561`) e padrao deliberado, nao
    // defeito: quem recebe o evento e o rotulo que o envolve.
    if (
      getComputedStyle(element).pointerEvents === "none" &&
      element.closest("label")
    ) {
      continue;
    }
    // CINCO PONTOS, e nao so o centro.
    //
    // Um so ponto produz falso-positivo caro: a barra fixa de envio
    // (`position: fixed`, rodape do checkout) cobre o CENTRO do ultimo cartao de
    // pagamento numa tela de 390x844, e o cliente resolve isso rolando meio
    // centimetro. Chamar aquilo de "controle inalcancavel" encheria a catraca de
    // ruido e ensinaria a ignora-la. O que e defeito de verdade e o controle que
    // nao tem NENHUM ponto alcancavel — o "Desfazer" inteiro atras da camada.
    const rect = element.getBoundingClientRect();
    // O RETANGULO PINTADO, e nao o retangulo geometrico.
    //
    // Este bloco existe porque a versao anterior dele produziu FALSO-POSITIVO, e
    // falso-positivo em catraca e pior que catraca nenhuma: ele ensina a ignorar
    // vermelho. O flagrante, com os numeros da revisao da UX2: na camada com
    // oito itens, o corpo rolavel vai de `y 84` a `bottom 666` (`clientHeight`
    // 582, `scrollHeight` 856), e os centros das linhas 7 e 8 caem em `cy 734` e
    // `cy 832` — fora do clip, e o segundo fora ate da janela de 812. Como
    // `getBoundingClientRect()` devolve a posicao NAO RECORTADA de um filho
    // dentro de `overflow-y: auto`, o "centro" daquelas linhas aponta para um
    // ponto de tela onde a camada simplesmente nao esta pintada, e
    // `elementFromPoint` devolve o que estiver la — na minha rodada calhou de ser
    // a barra do pedido (faixa 739–812); na dele, o cardapio atras.
    //
    // A prova de que era artefato, e nao defeito: rolando o corpo para
    // `scrollTop 274`, os dez controles visiveis acertam a si mesmos — linha 8
    // inclusive — e passam a falhar as linhas 1 e 2, agora em `cy -131` e
    // `cy -32`. Mesmos botoes, resultado oposto, so pela rolagem. O z-index nunca
    // esteve invertido: 60 contra 45.
    //
    // A regra que sai disso: UM CONTROLE QUE NAO ESTA PINTADO NAO PODE PERDER O
    // TOQUE — ele nao esta la para receber toque nenhum. Quem responde por ele e
    // a sonda de dobra e a de rolagem, nao a de cobertura.
    const painted = paintedRectOf(element, rect);
    if (!painted) continue;
    // MAIORIA PINTADA, senao a pergunta e outra. Um controle 80% fora tem a
    // sobra visivel justamente onde a barra fixa mora; julga-lo "coberto"
    // confunde duas causas, e o cliente resolve rolando meio centimetro.
    if (painted.area < rect.width * rect.height * 0.5) continue;
    // CINCO PONTOS DENTRO DA AREA PINTADA. Um so ponto ja produziu outro
    // falso-positivo (a barra fixa de envio cobrindo o CENTRO do ultimo cartao
    // de pagamento numa tela de 390x844). O que e defeito de verdade e o
    // controle sem NENHUM ponto alcancavel — o "Desfazer" inteiro atras da
    // camada.
    const points = [
      [painted.left + painted.width / 2, painted.top + painted.height / 2],
      [
        painted.left + painted.width * 0.25,
        painted.top + painted.height * 0.25,
      ],
      [
        painted.left + painted.width * 0.75,
        painted.top + painted.height * 0.25,
      ],
      [
        painted.left + painted.width * 0.25,
        painted.top + painted.height * 0.75,
      ],
      [
        painted.left + painted.width * 0.75,
        painted.top + painted.height * 0.75,
      ],
    ];
    let reachable = false;
    let blocker = null;
    for (const [rawX, rawY] of points) {
      const x = Math.round(rawX);
      const y = Math.round(rawY);
      const hit = document.elementFromPoint(x, y);
      if (hit && (element === hit || element.contains(hit))) {
        reachable = true;
        break;
      }
      blocker ??= hit;
    }
    if (reachable) continue;
    pushUnique(
      coveredControls,
      seenCovered,
      signature(element),
      `${describe(element)} coberto por ${blocker ? describe(blocker) : "nada identificavel"}`,
    );
  }

  // ── 3. Alvo pequeno em controle DESTRUTIVO ─────────────────────────────
  //
  // O defeito nomeado: Editar e Remover sao texto de 0.75rem com `padding: 0` e
  // 0.4rem de distancia (`shop-v2.css:768-780`) — alvo real de ~16px, um deles
  // destrutivo e colado no outro. O stepper tem 36px (`:857-861`), contra 44px
  // dos alvos principais; e no valor 1, o "-" REMOVE a linha (`cart.ts:145`).
  //
  // A regra e so para o DESTRUTIVO. Errar num botao que adiciona custa um toque
  // a mais; errar num que apaga custa o pedido.
  const isDestructive = (element) => {
    if (element.classList.contains("is-danger")) return true;
    const name = `${element.getAttribute("aria-label") ?? ""} ${
      element.textContent ?? ""
    }`.toLowerCase();
    return /remover|excluir|apagar|diminuir quantidade/.test(name);
  };
  for (const element of document.querySelectorAll(INTERACTIVE)) {
    if (!visible(element) || !isDestructive(element)) continue;
    const rect = element.getBoundingClientRect();
    if (
      rect.width >= destructiveTargetPx &&
      rect.height >= destructiveTargetPx
    ) {
      continue;
    }
    pushUnique(
      undersizedDestructive,
      seenUndersized,
      signature(element),
      `${describe(element)} mede ${Math.round(rect.width)}x${Math.round(
        rect.height,
      )}px`,
    );
  }

  // ── 4. Contraste WCAG, com o alfa COMPOSTO ─────────────────────────────
  //
  // A diferenca para o gate irmao esta aqui, e ela e a razao de esta sonda
  // existir: o de `apps/web` DESISTE quando a cor do texto tem alfa < 0.99
  // (`check-web-browser-quality.mjs:3415`). E exatamente esse o caso da loja:
  // `--ros-ink-faint` e `rgba(32,28,24,0.45)` (`shop.css:28`) e veste a
  // instrucao mais importante da tela de confirmacao ("Guarde este link para
  // acompanhar", `shop-checkout.css:475`) e os contadores por categoria. O
  // cabecalho do CSS afirma contraste "medido, nao estimado" para o par de
  // marca; ninguem mediu o faint. Pular o alfa seria herdar a mesma cegueira.
  //
  // Entao: a cor do texto e COMPOSTA sobre o fundo efetivo (que por sua vez e a
  // pilha de fundos com alfa, resolvida da raiz para baixo), e so entao entra na
  // formula. Gradiente e imagem de fundo nao tem cor unica e sao contados a
  // parte, em vez de virarem aprovacao silenciosa.
  const parseColor = (value) => {
    const match = value.match(
      /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d+(?:\.\d+)?))?\s*\)/,
    );
    if (!match) return null;
    return {
      red: Number(match[1]),
      green: Number(match[2]),
      blue: Number(match[3]),
      alpha: match[4] === undefined ? 1 : Number(match[4]),
    };
  };
  const blend = (front, back) => ({
    red: front.red * front.alpha + back.red * (1 - front.alpha),
    green: front.green * front.alpha + back.green * (1 - front.alpha),
    blue: front.blue * front.alpha + back.blue * (1 - front.alpha),
    alpha: 1,
  });
  const luminance = (color) => {
    const channels = [color.red, color.green, color.blue].map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const ratioOf = (first, second) => {
    const brighter = Math.max(luminance(first), luminance(second));
    const darker = Math.min(luminance(first), luminance(second));
    return (brighter + 0.05) / (darker + 0.05);
  };
  const backgroundOf = (element) => {
    const stack = [];
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none") return null;
      const color = parseColor(style.backgroundColor);
      if (!color || color.alpha === 0) continue;
      stack.push(color);
      if (color.alpha >= 0.999) break;
    }
    // O canvas do documento e o ultimo fundo. Branco e o padrao do navegador
    // quando ninguem pintou.
    let background = { red: 255, green: 255, blue: 255, alpha: 1 };
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      background = blend(stack[index], background);
    }
    return background;
  };

  const textElements = [...document.querySelectorAll("body *")]
    .filter(
      (element) =>
        visible(element) &&
        [...element.childNodes].some(
          (node) =>
            node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        ),
    )
    .slice(0, 400);
  for (const element of textElements) {
    const style = getComputedStyle(element);
    const foreground = parseColor(style.color);
    if (!foreground) continue;
    const background = backgroundOf(element);
    if (!background) {
      unmeasurableContrast += 1;
      continue;
    }
    const composed =
      foreground.alpha >= 0.999 ? foreground : blend(foreground, background);
    const size = Number.parseFloat(style.fontSize);
    const weight = Number.parseInt(style.fontWeight, 10) || 400;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const required = large ? 3 : 4.5;
    const ratio = ratioOf(composed, background);
    // A tolerancia de 0.01 e a mesma do gate irmao: o arredondamento do
    // navegador nao pode reprovar uma cor que passa por um milesimo.
    if (ratio + 0.01 >= required) continue;
    // A razao entra na assinatura porque o MESMO tipo de elemento com razoes
    // diferentes sao dois problemas (dois tokens, ou o mesmo token sobre dois
    // fundos). As cores compostas vao no achado para quem for recalibrar o token
    // nao ter de refazer a conta.
    const rgb = (color) =>
      `rgb(${Math.round(color.red)},${Math.round(color.green)},${Math.round(color.blue)})`;
    pushUnique(
      lowContrastText,
      seenContrast,
      `${signature(element)}@${ratio.toFixed(2)}`,
      `${describe(element)} tem ${ratio.toFixed(2)}:1 (minimo ${required}:1, fonte ${size}px, texto ${rgb(composed)} sobre ${rgb(background)})`,
    );
  }

  return {
    surface,
    deadControls,
    coveredControls,
    undersizedDestructive,
    lowContrastText,
    unmeasurableContrast,
  };
}

/* ── O ambiente determinista, instalado antes do primeiro script do app ──── */

/**
 * RELOGIO, TEMPORIZADORES E REDE — as tres fontes de sorteio desta pagina.
 *
 * Instalado por `Page.addScriptToEvaluateOnNewDocument`, ou seja, antes de
 * qualquer linha do bundle: `App.tsx` le `Date.now()` no primeiro render
 * (`openedAt`, linha 122) e a sacola le `localStorage` na inicializacao do
 * estado (`cart.ts:81`). Instalar depois seria instalar tarde.
 */
function deterministicEnvironment(config) {
  const epoch = Date.parse(config.epoch);
  const gate = {
    clockOffsetMs: 0,
    runtimeErrors: [],
    longTimers: [],
    calls: {},
    advanceClock(amount) {
      gate.clockOffsetMs += amount;
    },
  };
  globalThis.__menuGate = gate;

  const record = (kind, value) => {
    const message =
      value instanceof Error
        ? value.stack || value.message
        : typeof value === "string"
          ? value
          : (() => {
              try {
                return JSON.stringify(value);
              } catch {
                return String(value);
              }
            })();
    gate.runtimeErrors.push({ kind, message: String(message).slice(0, 400) });
  };
  globalThis.addEventListener("error", (event) =>
    record("error", event.error || event.message),
  );
  globalThis.addEventListener("unhandledrejection", (event) =>
    record("unhandledrejection", event.reason),
  );

  // Relogio CONTROLADO, nao congelado — ver o cabecalho do arquivo. `now` anda
  // apenas quando o harness manda, entao duas rodadas veem exatamente a mesma
  // sequencia de tempos, e a barreira antirrobo de 3s continua sendo uma
  // barreira de verdade em vez de um acidente do gate.
  const NativeDate = Date;
  class GateDate extends NativeDate {
    constructor(...args) {
      super(...(args.length === 0 ? [epoch + gate.clockOffsetMs] : args));
    }
    static now() {
      return epoch + gate.clockOffsetMs;
    }
  }
  Object.setPrototypeOf(GateDate, NativeDate);
  globalThis.Date = GateDate;

  // Temporizador longo NAO e agendado. O de 60s (status da loja) e o de 15s
  // (acompanhamento) trocam texto da tela no meio de uma medicao; o de 6s
  // (desfazer) some com o unico caminho de volta de uma remocao, e o outro de 6s
  // (aviso de lentidao) acrescenta um paragrafo. Registrar em vez de silenciar:
  // o relatorio mostra QUAIS foram neutralizados, e um temporizador novo aparece
  // na lista em vez de desaparecer.
  const LONG_MS = 1_000;
  const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
  const nativeSetInterval = globalThis.setInterval.bind(globalThis);
  let neutralizedId = 900_000;
  // A ORIGEM de cada temporizador neutralizado, extraida da pilha. Sem ela, a
  // lista do relatorio seria "algum lugar agendou 60s" — e um temporizador novo,
  // de uma dependencia nova, ficaria indistinguivel do polling de status que o
  // gate pretendia parar. Com ela, da para conferir que o que foi silenciado e o
  // que se quis silenciar.
  const originOf = () => {
    const stack = String(new Error("origem").stack ?? "").split("\n");
    return (stack[3] ?? stack[2] ?? "").trim().slice(0, 140) || null;
  };
  globalThis.setTimeout = (handler, timeout, ...args) => {
    if (Number(timeout) >= LONG_MS) {
      gate.longTimers.push({
        kind: "timeout",
        delayMs: Number(timeout),
        origin: originOf(),
      });
      return (neutralizedId += 1);
    }
    return nativeSetTimeout(handler, timeout, ...args);
  };
  globalThis.setInterval = (handler, timeout, ...args) => {
    if (Number(timeout) >= LONG_MS) {
      gate.longTimers.push({
        kind: "interval",
        delayMs: Number(timeout),
        origin: originOf(),
      });
      return (neutralizedId += 1);
    }
    return nativeSetInterval(handler, timeout, ...args);
  };

  // Sacola: sempre do zero, ou semeada de proposito. Sem isto o percurso
  // seguinte herdaria a sacola do anterior — o perfil do navegador e o mesmo — e
  // o numero de passos dependeria da ORDEM da matriz.
  try {
    localStorage.clear();
    if (config.seededCart) {
      // O produto e o REAL do cardapio, com o preco REAL. Semear um id
      // inventado faria a reconciliacao (`App.tsx:182-197`, `cart.ts:211-241`)
      // esvaziar a sacola no primeiro render e abrir o aviso "Seu pedido
      // precisa de uma atualizacao" — o gate mediria a tela de erro achando que
      // mediu a sacola cheia. As linhas se distinguem pela OBSERVACAO, que e o
      // que a assinatura de configuracao usa (`cart.ts:43-54`).
      const product = config.menu.categories[0].items[0];
      localStorage.setItem(
        `shop:cart:v1:${config.slug}`,
        JSON.stringify(
          Array.from({ length: config.seededCart }, (_, index) => ({
            productId: product.id,
            name: product.name,
            priceCents: product.priceCents,
            quantity: 1,
            note: `Observacao ${index + 1}`,
          })),
        ),
      );
    }
  } catch {
    /* aba sem armazenamento: a sacola vive so em memoria, como em producao */
  }

  // ── O dublê do backend publico ────────────────────────────────────────
  //
  // Regras copiadas do servico real, com a referencia ao lado. Se o servico
  // mudar e o dublê nao, este gate fica verde medindo um contrato velho — quem
  // prova o SERVIDOR e `public-store.integration.spec.ts`.
  const count = (name) => {
    gate.calls[name] = (gate.calls[name] ?? 0) + 1;
  };
  const json = (body, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }),
    );

  const priceOf = (productId) => {
    for (const category of config.menu.categories) {
      for (const item of category.items) {
        if (item.id === productId) return item;
      }
    }
    return null;
  };

  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init = {}) => {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw, globalThis.location.href);
    if (!url.pathname.includes("/public/v1/")) return nativeFetch(input, init);

    const method = String(init.method || "GET").toUpperCase();
    const path = url.pathname.slice(url.pathname.indexOf("/public/v1/"));

    if (method === "GET" && /\/s\/[^/]+$/.test(path)) {
      count("store");
      return json(config.store);
    }
    if (method === "GET" && path.endsWith("/menu")) {
      count("menu");
      return json({
        etag: "quality-menu-etag",
        categories: config.menu.categories,
      });
    }
    if (method === "GET" && path.endsWith("/status")) {
      count("status");
      return json({ open: true });
    }
    if (method === "POST" && path.endsWith("/quote")) {
      count("quote");
      return json(config.quote);
    }
    if (method === "GET" && path.includes("/t/")) {
      count("track");
      return json({
        status: "PENDING_REVIEW",
        totalCents: gate.lastTotalCents ?? 0,
        placedAt: new Date().toISOString(),
      });
    }
    if (method === "POST" && path.endsWith("/orders")) {
      count("orders");
      const body = JSON.parse(String(init.body ?? "{}"));
      // ISCA E BARREIRA DE TEMPO — `public-order.service.ts:715-718`. A resposta
      // e OPACA de proposito no servidor real (202 com token que nao resolve e
      // total zero): responder "voce foi barrado" ensinaria o autor do robo qual
      // campo forjar. O dublê reproduz isso porque e exatamente o desfecho que a
      // UX1 chama de sucesso falso — e o gate precisa ser capaz de ve-lo.
      const automated =
        (typeof body.website === "string" && body.website.length > 0) ||
        typeof body.elapsedMs !== "number" ||
        body.elapsedMs < 3_000;
      if (automated) {
        gate.shadowAccepted = true;
        return json(
          {
            trackingToken: "quality-shadow-token",
            status: "PENDING_REVIEW",
            totalCents: 0,
          },
          202,
        );
      }
      // O TOTAL e do servidor, sempre: e ele que a tela de confirmacao mostra
      // (`App.tsx:253`). Calcular aqui a partir do cardapio e do token de
      // cotacao e o que faz o numero medido significar alguma coisa.
      let totalCents = 0;
      for (const item of body.items ?? []) {
        const product = priceOf(item.productId);
        if (!product) continue;
        let unit = product.priceCents;
        for (const choice of item.modifiers ?? []) {
          for (const group of product.modifierGroups) {
            const option = group.options.find(
              (candidate) => candidate.id === choice.modifierId,
            );
            if (option) unit += option.priceCents * (choice.quantity || 1);
          }
        }
        totalCents += unit * item.quantity;
      }
      if (body.fulfillment === "DELIVERY" && body.quoteToken) {
        totalCents += config.quote.delivery.feeCents;
      }
      gate.lastTotalCents = totalCents;
      return json({
        trackingToken: "quality-tracking-token",
        status: "PENDING_REVIEW",
        totalCents,
      });
    }

    return json({ code: "QUALITY_UNMAPPED", message: path }, 404);
  };
}

/* ── Os dados do dublê ──────────────────────────────────────────────────── */

/**
 * `accentColor: null` de proposito: a cor da filial vira o acento da pagina
 * (`App.tsx:158`), e um acento no fixture faria o contraste medido ser o de UMA
 * loja em vez do da pele padrao do produto. A personalizacao e outra frente e
 * precisa da propria prova — ver a lista do que este gate NAO cobre.
 *
 * `minOrderCents` abaixo do preco de um item: o pedido minimo RENDERIZA (barra e
 * frase, `OrderPanel.tsx:115`) e entra nas sondas de contraste, sem cobrar um
 * segundo item do percurso.
 */
const STORE_FIXTURE = {
  name: "Cantina da Esquina",
  slug: SLUG,
  logoUrl: null,
  currency: "BRL",
  accentColor: null,
  prepMinutes: { min: 25, max: 40 },
  notice: null,
  minOrderCents: 2_000,
  maxChangeCents: 10_000,
  fulfillment: { pickup: true, delivery: true },
};

const MENU_FIXTURE = {
  categories: [
    {
      id: "cat-lanches",
      name: "Lanches",
      items: [
        {
          id: "prod-simples",
          name: "Sanduiche Simples",
          description: "Pao, queijo e presunto.",
          priceCents: 3_200,
          imageUrl: null,
          available: true,
          // Sem grupo nenhum: e o que habilita a adicao rapida pelo "+"
          // (`menu-view.ts:94`), o percurso mais curto que a loja oferece.
          modifierGroups: [],
        },
        {
          id: "prod-complemento",
          name: "Burger da Casa",
          description: "Blend 180g, queijo e molho da casa.",
          priceCents: 3_800,
          imageUrl: null,
          available: true,
          modifierGroups: [
            {
              id: "grp-ponto",
              name: "Ponto da carne",
              description: null,
              minSelected: 1,
              maxSelected: 1,
              required: true,
              rule: "Escolha 1",
              options: [
                {
                  id: "opt-mal",
                  name: "Mal passado",
                  priceCents: 0,
                  available: true,
                },
                {
                  id: "opt-ponto",
                  name: "Ao ponto",
                  priceCents: 0,
                  available: true,
                },
              ],
            },
            {
              id: "grp-extras",
              name: "Extras",
              description: null,
              minSelected: 0,
              maxSelected: 2,
              required: false,
              rule: "Ate 2",
              options: [
                {
                  id: "opt-bacon",
                  name: "Bacon",
                  priceCents: 600,
                  available: true,
                },
                {
                  id: "opt-ovo",
                  name: "Ovo",
                  priceCents: 300,
                  available: true,
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "cat-bebidas",
      name: "Bebidas",
      items: [
        {
          id: "prod-refri",
          name: "Refrigerante Lata",
          description: null,
          priceCents: 800,
          imageUrl: null,
          available: true,
          modifierGroups: [],
        },
        {
          // Esgotado no cardapio: e o card com estado bloqueado, e ele precisa
          // entrar nas sondas de contraste e de alvo — a loja fechada e o item
          // que acabou sao os dois estados em que a UX3 diz que o toque nao
          // explica nada.
          id: "prod-esgotado",
          name: "Suco do Dia",
          description: "Acabou por hoje.",
          priceCents: 900,
          imageUrl: null,
          available: false,
          modifierGroups: [],
        },
      ],
    },
  ],
};

const QUOTE_FIXTURE = {
  address: {
    street: "Praca da Se",
    district: "Se",
    city: "Sao Paulo",
    state: "SP",
    postalCode: "01001000",
  },
  coordinate: { latitude: -23.5505, longitude: -46.6333 },
  precision: { source: "postal-code", meters: 120, preciseEnough: false },
  delivery: {
    withinRange: true,
    feeCents: 790,
    distanceMeters: 2_400,
    etaMinutes: 35,
  },
  quoteToken: "quality-quote-token",
};

/**
 * A linha "+2 se ajustar o pino" da tabela do plano, medida em vez de estimada.
 *
 * E o MESMO percurso de entrega com o modo de ajuste ligado — mesma funcao,
 * mesma ordem, so a bandeira muda. Duplicar o roteiro faria as duas linhas da
 * tabela divergirem no primeiro refactor, e a diferenca entre elas — que e o
 * numero que interessa — passaria a medir a divergencia dos roteiros em vez do
 * custo do pino.
 */
JOURNEYS.push({
  ...JOURNEYS.find((journey) => journey.id === "delivery-simple"),
  id: "delivery-pin-adjust",
  title: "Entrega, ajustando o ponto no mapa",
  adjustPin: true,
  notes:
    "Diferenca para `delivery-simple` = o custo real do pino, em passos E em consultas de cotacao. O arrasto nao e contado: gesto continuo nao e passo.",
});

for (const journey of JOURNEYS) {
  // Percurso que termina em pedido tem invariante de confirmacao; os dois de
  // medicao parcial (dobra e correcao) nao enviam nada e nao podem ser cobrados
  // por uma tela que eles nunca deveriam alcancar.
  journey.expectsOrder = !journey.seededCart;
}

/* ── A catraca ──────────────────────────────────────────────────────────── */

/**
 * Os numeros que a baseline congela. Tudo aqui e "quanto menor, melhor": um
 * numero que sobe e uma piora, ponto. Nao ha metrica neutra nesta lista de
 * proposito — metrica neutra em catraca vira ruido que ninguem sabe interpretar.
 */
function ratchetOf(measurement) {
  return {
    steps: measurement.steps,
    typedFields: measurement.typedFields,
    quoteCalls: measurement.quoteCalls,
    deadControls: measurement.abandonment.deadControls.length,
    coveredControls: measurement.abandonment.coveredControls.length,
    undersizedDestructive: measurement.abandonment.undersizedDestructive.length,
    ctaBelowFold: measurement.abandonment.ctaBelowFold.length,
    lowContrastText: measurement.abandonment.lowContrastText.length,
    // Entra na catraca para fechar um buraco real: um `background-image` novo
    // num contêiner torna INMENSURAVEL todo texto abaixo dele, `lowContrastText`
    // cai para zero e o gate leria isso como conquista. Aqui, deixar de medir
    // tambem e uma piora.
    unmeasurableContrast: measurement.abandonment.unmeasurableContrast,
    runtimeErrors: measurement.runtimeErrors.length,
    // Contagens parciais (custo de corrigir uma quantidade, custo do pino).
    // Entram so nos percursos que as medem — daí o espalhamento, e nao um campo
    // fixo com zero: zero e um numero, e um numero falso vira teto falso.
    ...measurement.derived,
  };
}

async function auditRatchet(results, { update, scoped }) {
  const label = relative(root, baselinePath).replaceAll("\\", "/");
  const measured = new Map(
    results.map((result) => [
      `${result.viewport}:${result.journey}`,
      {
        numbers: ratchetOf(result.measurement),
        // A evidencia NAO e comparada: ela existe para a pessoa que for baixar o
        // numero saber ONDE mexer. Comparar texto de seletor faria a catraca
        // reprovar por renomeacao de classe, que nao e piora nenhuma.
        evidence: {
          deadControls: result.measurement.abandonment.deadControls,
          coveredControls: result.measurement.abandonment.coveredControls,
          undersizedDestructive:
            result.measurement.abandonment.undersizedDestructive,
          ctaBelowFold: result.measurement.abandonment.ctaBelowFold,
          lowContrastText: result.measurement.abandonment.lowContrastText,
          runtimeErrors: result.measurement.runtimeErrors,
          interactions: result.measurement.interactions.map(
            (interaction) => `${interaction.kind}: ${interaction.label}`,
          ),
        },
      },
    ]),
  );

  if (update) {
    const existing = existsSync(baselinePath)
      ? (JSON.parse(await readFile(baselinePath, "utf8")).entries ?? {})
      : {};
    const entries = scoped ? { ...existing } : {};
    for (const [key, value] of measured) entries[key] = value;
    await mkdir(resolve(baselinePath, ".."), { recursive: true });
    await writeFile(
      baselinePath,
      `${JSON.stringify(
        {
          version: 1,
          purpose:
            "Catraca de esforco e pontos de abandono da loja publica (apps/menu), medida em Chromium headless. Cada numero e 'quanto menor, melhor': o gate reprova quando sobe e apenas avisa quando desce.",
          countingRule:
            "um passo = uma interacao; preencher um campo conta um passo e um campo digitado; rolagem nao e passo",
          updateCommand: "pnpm check:menu:browser:update",
          entries: sortedEntries(entries),
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    return {
      failures: [],
      improvements: [],
      summary: {
        mode: "updated",
        path: label,
        entries: Object.keys(entries).length,
      },
    };
  }

  if (!existsSync(baselinePath)) {
    return {
      failures: [
        `baseline ausente em ${label}; revise os numeros medidos e rode pnpm check:menu:browser:update`,
      ],
      improvements: [],
      summary: { mode: "missing", path: label, entries: 0 },
    };
  }

  let expected;
  try {
    expected = JSON.parse(await readFile(baselinePath, "utf8"));
  } catch (error) {
    return {
      failures: [
        `baseline ilegivel em ${label}: ${
          error instanceof Error ? error.message : "desconhecido"
        }`,
      ],
      improvements: [],
      summary: { mode: "invalid", path: label, entries: 0 },
    };
  }

  const failures = [];
  const improvements = [];
  const baselineEntries = expected.entries ?? {};

  for (const [key, value] of measured) {
    const reference = baselineEntries[key];
    if (!reference) {
      failures.push(
        `baseline nao tem entrada para ${key}; rode pnpm check:menu:browser:update depois de revisar`,
      );
      continue;
    }
    for (const [metric, actual] of Object.entries(value.numbers)) {
      const previous = reference.numbers?.[metric];
      if (typeof previous !== "number") {
        failures.push(`baseline de ${key} nao tem a metrica ${metric}`);
        continue;
      }
      if (actual > previous) {
        failures.push(
          `${key}: ${metric} piorou de ${previous} para ${actual}${
            value.evidence[metric]?.length
              ? ` — ${JSON.stringify(value.evidence[metric].slice(0, 4))}`
              : ""
          }`,
        );
      } else if (actual < previous) {
        improvements.push(
          `${key}: ${metric} caiu de ${previous} para ${actual} — congele com pnpm check:menu:browser:update`,
        );
      }
    }
  }

  // Entrada obsoleta so e cobrada na rodada COMPLETA: numa rodada com filtro, o
  // que falta e o filtro, e nao a tela.
  if (!scoped) {
    for (const key of Object.keys(baselineEntries)) {
      if (!measured.has(key)) {
        failures.push(
          `baseline contem entrada obsoleta ${key}; rode pnpm check:menu:browser:update`,
        );
      }
    }
  }

  return {
    failures,
    improvements,
    summary: {
      mode: scoped ? "compared-scoped" : "compared",
      path: label,
      entries: measured.size,
    },
  };
}

function sortedEntries(entries) {
  return Object.fromEntries(
    Object.entries(entries).sort(([first], [second]) =>
      first.localeCompare(second),
    ),
  );
}

/* ── Transporte, toque e espera ─────────────────────────────────────────── */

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
      `MENU_EVALUATION_FAILED:${response.exceptionDetails.text ?? "desconhecido"}:${
        response.exceptionDetails.exception?.description?.slice(0, 300) ?? ""
      }`,
    );
  }
  return response.result.value;
}

function evaluateWithArgument(cdp, callback, argument) {
  return evaluate(cdp, callback, argument);
}

/**
 * TOQUE COM HIT-TEST E SENTINELA.
 *
 * Duas afirmacoes diferentes, e as duas precisam ser verdade: o ponteiro caiu no
 * alvo (`elementFromPoint` antes) e o controle RECEBEU o clique (sentinela no
 * documento, depois). Chamar o handler do React na mao seria mais simples e
 * provaria menos: um botao coberto por overlay passaria.
 *
 * A conversao de coordenada nao e detalhe. `getBoundingClientRect` fala na
 * janela de LAYOUT e `Input.dispatchMouseEvent` na janela VISUAL; sob
 * `setDeviceMetricsOverride` as duas nao coincidem, e a diferenca ja fez um
 * clique despachado em y=489 chegar como clientY=578 no gate de jornada. Botao
 * grande absorve; botao de 36px — que e o tamanho do stepper desta loja — nao.
 */
async function tapElement(cdp, selector, index) {
  let lastReason = "nunca tentado";
  // Cinco tentativas com pausa curta. NAO e tolerancia a instabilidade: entre
  // MEDIR o alvo e DESPACHAR o ponteiro existe uma janela de milissegundos em
  // que um render pode mover o layout, e a repeticao so acontece quando o toque
  // comprovadamente NAO chegou ao controle (a sentinela nao disparou). Um efeito
  // que ja ocorreu nunca e repetido, porque a sentinela teria confirmado.
  for (let attempt = 0; attempt < 5; attempt += 1) {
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
          return { ok: false, reason: "elemento sem area visivel" };
        }
        if (element.disabled) {
          return { ok: false, reason: "controle desabilitado" };
        }
        const x = Math.round(rect.left + rect.width / 2);
        const y = Math.round(rect.top + rect.height / 2);
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(element === hit || element.contains(hit))) {
          return {
            ok: false,
            reason: `o ponto (${x},${y}) pertence a <${
              hit?.tagName?.toLowerCase() ?? "nada"
            } class="${hit?.getAttribute?.("class") ?? ""}">, nao ao alvo`,
          };
        }
        globalThis.__menuGateLastClick = null;
        const sentinel = (event) => {
          const current = document.querySelectorAll(candidate)[position];
          globalThis.__menuGateLastClick = {
            onTarget: Boolean(
              current &&
              (current === event.target || current.contains(event.target)),
            ),
            tag: event.target?.tagName?.toLowerCase() ?? null,
            class: event.target?.getAttribute?.("class") ?? null,
          };
          document.removeEventListener("click", sentinel, true);
        };
        document.addEventListener("click", sentinel, true);
        return {
          ok: true,
          x,
          y,
          inputX: Math.round(x - (globalThis.visualViewport?.offsetLeft ?? 0)),
          inputY: Math.round(y - (globalThis.visualViewport?.offsetTop ?? 0)),
          target: {
            tag: element.tagName.toLowerCase(),
            class: element.getAttribute("class"),
            text: (element.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 40),
          },
        };
      },
      { candidate: selector, position: index },
    );
    if (!spot.ok) {
      lastReason = spot.reason;
      await delay(200);
      continue;
    }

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
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...base,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      ...base,
      buttons: 0,
    });
    await delay(60);
    const received = await evaluate(cdp, () => globalThis.__menuGateLastClick);
    if (received?.onTarget) return { target: spot.target };
    lastReason = `o ponteiro caiu em (${spot.x},${spot.y}) e o clique nao chegou ao controle (sentinela: ${JSON.stringify(received)})`;
    await delay(200);
  }
  throw new Error(`MENU_TAP_FAILED:${selector}[${index}]: ${lastReason}`);
}

/**
 * Rolagem no topo antes de medir.
 *
 * Nao e capricho: o cabecalho fixo aparece acima de 148px e some abaixo de 96px
 * de rolagem, com histerese, e nesse estado ele TROCA o `tabIndex` dos proprios
 * botoes e o `aria-hidden` do contêiner (`StoreIdentity.tsx:107,126,135,181-199`).
 * Ou seja: a arvore de acessibilidade e a lista de controles visiveis sao funcao
 * da posicao de rolagem. Medir de onde o ultimo `scrollIntoView` parou faria
 * duas rodadas identicas produzirem listas diferentes — exatamente o modo de
 * falha que derrubou o gate irmao por sorteio.
 *
 * O corpo da camada tambem volta ao topo: e de la que a pergunta da dobra faz
 * sentido ("o CTA aparece quando a sacola abre", nao "depois de rolar").
 */
function resetScroll(cdp) {
  return evaluate(
    cdp,
    () =>
      new Promise((resolvePromise) => {
        globalThis.scrollTo({ top: 0, left: 0, behavior: "instant" });
        for (const body of document.querySelectorAll(".shop-sheet__body")) {
          body.scrollTop = 0;
        }
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolvePromise(true)),
        );
      }),
  );
}

/**
 * ESPERA A ESTRUTURA PARAR DE MUDAR — e este bloco foi escrito depois de o gate
 * REPROVAR POR SORTEIO, com a baseline recem-gravada e sem uma linha de codigo
 * do produto ter mudado entre as duas rodadas.
 *
 * O flagrante: o chip da categoria ativa saiu `rgb(198,56,23)` (ativo) numa
 * rodada e `rgb(114,104,98)` (inativo) na seguinte, e como a razao de contraste
 * entra na assinatura do achado, isso virou UM ACHADO A MAIS e a catraca acusou
 * piora de 8 para 9. A causa: qual chip esta ativo e decidido por uma medicao de
 * rolagem em `requestAnimationFrame` (`MenuScreen.tsx:88-114`) que roda DEPOIS
 * do primeiro render — havia uma janela real em que a sonda chegava antes da
 * pintura da classe `is-active`.
 *
 * A cura nao afrouxa nada: a sonda passa a esperar a IDENTIDADE ESTRUTURAL da
 * pagina (quantidade de nos + todas as classes) repetir em duas amostras
 * consecutivas separadas por quadros. Classe de estado — `is-active`, `is-on`,
 * `is-invalid` — entra na impressao digital de proposito: e justamente ela que
 * muda a cor, o tamanho e o alcance daquilo que a sonda mede a seguir.
 *
 * Baseline que reprova aleatoriamente e pior que baseline nenhuma: a primeira
 * ensina a ignorar vermelho, a segunda so nao ensina nada.
 */
async function waitForStableStructure(cdp, timeoutMs = 3_000) {
  const fingerprint = () =>
    evaluate(
      cdp,
      () =>
        new Promise((resolvePromise) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const nodes = document.querySelectorAll("*");
              let digest = `${nodes.length}`;
              for (const node of nodes) {
                const value = node.getAttribute("class");
                if (value) digest += `|${value}`;
              }
              resolvePromise(digest);
            }),
          ),
        ),
    );
  const deadline = Date.now() + timeoutMs;
  let previous = await fingerprint();
  while (Date.now() < deadline) {
    await delay(90);
    const current = await fingerprint();
    if (current === previous) return true;
    previous = current;
  }
  return false;
}

function settleFrames(cdp) {
  return evaluate(
    cdp,
    () =>
      new Promise((resolvePromise) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolvePromise(true)),
        ),
      ),
  );
}

async function waitForCondition(cdp, callback, argument, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await evaluate(cdp, callback, argument);
    if (last) return last;
    await delay(80);
  }
  const diagnostics = await evaluate(cdp, () => ({
    url: globalThis.location.href,
    title: document.title,
    body: document.body?.innerText?.replace(/\s+/g, " ").trim().slice(0, 400),
    errors: globalThis.__menuGate?.runtimeErrors ?? [],
  })).catch(() => ({}));
  throw new Error(
    `MENU_TIMEOUT_WAITING:${label}: ${JSON.stringify(diagnostics).slice(0, 600)}`,
  );
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}

function stop(child) {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await main();
}

export { JOURNEYS, MENU_FIXTURE, STORE_FIXTURE, surfaceProbe };
