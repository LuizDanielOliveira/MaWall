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
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
/**
 * `--dist=<pasta>` (onda R3, 03/10/2026): mede um artefato FORA do `dist`
 * provado. Existe para experimento — um build de rascunho no scratchpad, uma
 * copia do `dist` com uma regra de CSS a menos para isolar a causa de um INP —
 * sem apagar o `dist` que outro agente ou o integrador esta medindo no mesmo
 * checkout. Sem o flag nada muda: o gate mede `apps/menu/dist`, como sempre.
 */
const distArgument = process.argv.find((argument) =>
  argument.startsWith("--dist="),
);
const distribution = distArgument
  ? resolve(root, distArgument.slice("--dist=".length))
  : resolve(root, "apps/menu/dist");
const baselinePath = resolve(
  root,
  "scripts/baselines/menu-browser-quality.json",
);
const updateBaseline = process.argv.includes("--update-baseline");

/**
 * RELATORIO EM ARQUIVO — para o CI subir como artifact preso ao SHA (02/09/2026).
 *
 * Ate aqui o unico produto deste gate era o JSON no stdout, ou seja, o log do
 * job: some com a retencao do run, nao tem nome com SHA e ninguem o baixa para
 * conferir um numero. `--report=<caminho>` escreve o MESMO documento num
 * arquivo (caminho relativo a `restaurant-os/`; o diretorio e criado). Na
 * reprovacao o arquivo carrega a lista de falhas e a evidencia; num erro de
 * infraestrutura (navegador que nao subiu, percurso que nao terminou), a
 * mensagem — e justamente nesses dois casos que alguem precisa ler o que
 * aconteceu. Sem o flag nada muda.
 */
const reportArgument = process.argv.find((argument) =>
  argument.startsWith("--report="),
);
const reportPath = reportArgument
  ? resolve(root, reportArgument.slice("--report=".length))
  : null;
let reportWritten = false;

/**
 * COBERTURA DE JS POR PERCURSO — `--js-coverage-out=<pasta>` (onda R3, B0).
 *
 * O render antigo do `DoneScreen` (1,7 KB Brotli que viajavam para todo
 * cliente e nunca pintavam) foi achado LENDO codigo. Para achar o proximo sem
 * adivinhar, o gate grava, por percurso e por cenario do PUB-03, a cobertura
 * precisa do V8 (`Profiler.startPreciseCoverage`, por bloco, sem contagem):
 * quais intervalos de cada pedaco servido rodaram. Quem une as rodadas e mapeia
 * para o fonte e o script da auditoria (`r3-harness/js-coverage.mjs`), fora do
 * produto.
 *
 * NAO MUDA VEREDITO NEM BASELINE: a cobertura comeca antes da navegacao (para
 * o codigo da carga nao parecer morto) e e colhida no `finally`, depois da
 * medicao; uma falha ao colher vira aviso no stderr, nunca reprovacao. O custo
 * de CPU da instrumentacao existe, e por isso o flag e de investigacao: o INP
 * de uma rodada com cobertura nao vale como prova.
 */
const jsCoverageArgument = process.argv.find((argument) =>
  argument.startsWith("--js-coverage-out="),
);
const jsCoverageDirectory = jsCoverageArgument
  ? resolve(root, jsCoverageArgument.slice("--js-coverage-out=".length))
  : null;
let jsCoverageSequence = 0;

/**
 * OS ESTADOS DA REGRA DAS DUAS LINHAS (03/10/2026) — `MESSAGE_STATES`.
 *
 * `--only-message-states` roda SO esses estados (aviso de fechada em cada
 * variante, mesa nao achada, pop-up de boas-vindas, sacola do topo, aviso do
 * cartao fechado), sem percursos nem PUB-03: e o laco curto de quem mexe num
 * aviso. Nao substitui o gate — a rodada completa mede tambem cada tela que os
 * percursos visitam. `--message-shots=<pasta>` grava uma captura de cada
 * estado (para a bancada de antes/depois); sem o flag nenhuma captura e feita.
 */
const onlyMessageStates = process.argv.includes("--only-message-states");
const messageShotsArgument = process.argv.find((argument) =>
  argument.startsWith("--message-shots="),
);
const messageShotsDirectory = messageShotsArgument
  ? resolve(root, messageShotsArgument.slice("--message-shots=".length))
  : null;

async function startJsCoverage(cdp) {
  if (!jsCoverageDirectory) return;
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.startPreciseCoverage", {
    detailed: true,
    callCount: false,
  });
}

async function saveJsCoverage(cdp, label) {
  if (!jsCoverageDirectory) return null;
  try {
    const { result } = await cdp.send("Profiler.takePreciseCoverage");
    await cdp.send("Profiler.stopPreciseCoverage").catch(() => {});
    jsCoverageSequence += 1;
    await mkdir(jsCoverageDirectory, { recursive: true });
    const file = join(
      jsCoverageDirectory,
      `${String(jsCoverageSequence).padStart(3, "0")}-${label.replace(/[^a-z0-9-]+/gi, "_")}.json`,
    );
    // So os scripts servidos por URL: o ambiente deterministico injetado e os
    // `evaluate` do harness nao sao produto e so poluiriam a uniao.
    const scripts = result.filter((entry) => /^https?:\/\//.test(entry.url));
    await writeFile(
      file,
      `${JSON.stringify({ label, profile: PROFILE_LABEL, scripts })}\n`,
      "utf8",
    );
    return file;
  } catch (error) {
    console.error(
      `JS_COVERAGE_NOT_SAVED ${label}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

async function writeReport(document) {
  if (!reportPath) return null;
  await mkdir(resolve(reportPath, ".."), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  reportWritten = true;
  return relative(root, reportPath).replaceAll("\\", "/");
}

/**
 * O COMMIT QUE ESTE RELATORIO DESCREVE — a mesma regra do gate irmao
 * (`check-web-browser-quality.mjs`, `sourceRevision`): `BROWSER_QUALITY_SOURCE_SHA`
 * primeiro, porque em `pull_request` o `GITHUB_SHA` e o commit de MERGE, que
 * nunca existiu em lugar nenhum; depois `GITHUB_SHA`; fora do CI, o HEAD.
 */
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

/**
 * O slug da loja no dublê. Entra na URL (`/pedir/:slug`, `App.tsx:52`) e na
 * chave da sacola em `localStorage` (`cart.ts:32`) — e por isso que a semeadura
 * do percurso de oito itens precisa dele.
 */
const SLUG = "quality-storefront";

/**
 * O PORTAL DO MOTOBOY — `/pedir/e/<token>` (18/09/2026).
 *
 * Outro documento no mesmo artefato (`courier.html`, construido por
 * `apps/menu/vite.courier.config.ts` e servido pelo MESMO `serve.mjs`). O
 * percurso `courier-portal` mede a pagina que o entregador abre na rua: as
 * tres abas, "Cheguei", a porta em passos e "Entreguei" na parada ativa, o
 * CODIGO DA PORTA da parada que o exige (errado e depois certo), a volta e o
 * ganho de "Corridas". Roda so no celular (o portal e mobile-first e nao tem
 * layout de mesa) e com o aparelho nos DOIS temas — o Portal v2 (30/09/2026)
 * e escuro por desenho, e os dois percursos provam que o tema do aparelho nao
 * o desmonta.
 *
 * O GET e dublado com a fixture do desenho (`apps/menu/src/courier/fixtures/
 * run.json`, a mesma dos testes de contrato); as POSTs mudam a copia em
 * memoria e devolvem a view inteira, como o servidor real faz. O token e
 * inventado e so existe aqui: o dublê nao o confere, e o formato e o da rota.
 */
const COURIER_TOKEN = "quality-courier-3fV9kQzR8wL2aB7cD9eF1gH3jK5mN7pQ";
/**
 * O CODIGO DA PORTA DA TERCEIRA PARADA — e ele mora AQUI, nunca na fixture.
 *
 * A fixture e a VISTA que desce para o celular do entregador, e nela o codigo
 * nao existe por contrato: so o booleano `requiresCode`. Mandar o numero junto
 * seria entrega-lo a quem ele deveria provar. Quem guarda o segredo e o
 * servidor — e neste percurso, o dublê que faz o papel dele.
 */
const COURIER_DOOR_CODE = "482915";
/** O mesmo teto do servico (`MAX_TENTATIVAS`, `delivery-door-code.ts`). */
const COURIER_DOOR_MAX_TRIES = 5;
const COURIER_RUN_FIXTURE = JSON.parse(
  readFileSync(
    resolve(root, "apps/menu/src/courier/fixtures/run.json"),
    "utf8",
  ),
);

/**
 * O percurso do portal (Portal v2, desenho de 30/09/2026): o botao preso
 * embaixo leva cada parada pela mesma sequencia — "Cheguei", a porta em passos
 * (codigo quando ha, pagamento quando ha, "Entreguei") e, no fim da rota,
 * "Voltei para a loja". Depois Corridas em 7 dias e Ajustes. O interruptor de
 * posicao NAO e tocado: ligado, ele pede geolocalizacao ao navegador, e o
 * headless sem permissao responderia "negado" — a sonda mede o interruptor
 * como controle de qualquer jeito, e o envio a cada 30 s e provado em
 * `position.test.ts`.
 */
async function driveCourierPortal(session) {
  const cta = (action) => `.crun-dock .crun-cta[data-action="${action}"]`;
  await session.waitFor('.crun[data-phase="ready"]');
  await session.probe("portal: agora");
  await session.tap(cta("arrive"), { label: "Cheguei (parada ativa)" });
  await session.waitFor(
    '.crun-stop[data-stop="del-1042"][data-state="arrived"]',
  );
  await session.tap(cta("door"), { label: "Abrir a porta (parada ativa)" });
  // Dinheiro com troco: o passo do pagamento e local (nada sai do aparelho);
  // so o "Entreguei" do ultimo passo envia.
  await session.waitFor('.crun-door[data-stop="del-1042"]');
  await session.probe("portal: porta (pagamento)");
  await session.tap(cta("pay-ok"), { label: "Recebi e dei o troco" });
  await session.waitFor(cta("deliver"));
  await session.tap(cta("deliver"), { label: "Entreguei (parada ativa)" });
  // A parada seguinte vira a ativa quando a view devolvida chega, e a porta
  // fecha de volta para a rota.
  await session.waitFor(
    '.crun-stop[data-stop="del-1045"][data-state="active"]',
  );
  await session.probe("portal: agora (parada relatada)");
  /*
   * FECHAR A ROTA E RELATAR O RETORNO — os dois passos que provam a TERCEIRA
   * chave de idempotencia, a do "Voltei", que nasce da ULTIMA parada da rota
   * (`idempotencyKeyFor`, `apps/menu/src/courier/api.ts`).
   *
   * Sem eles o percurso media so duas das tres escritas, e foi assim que um
   * 400 do kernel por `Idempotency-Key` ausente atravessou este portao: o
   * dublê aceitava qualquer POST. Agora ele EXIGE a chave, e o retorno so
   * chega ao cartao relatado se a pagina mandou a dela.
   */
  /*
   * O CODIGO DA PORTA — os DOIS caminhos, e nesta ordem.
   *
   * A terceira parada da fixture desce com `requiresCode` (o que o cliente
   * paga na porta passa de R$ 100,00), e por isso a porta dela comeca pelo
   * passo do codigo, sem "Entreguei" nenhum. O percurso prova o caminho
   * INFELIZ primeiro — seis digitos errados, o 400 do servidor e a frase com
   * o que sobrou — porque e nele que a tela travava: ate 19/09/2026 o botao
   * estava la, o toque voltava `DELIVERY_CODE_REQUIRED` e nao havia onde
   * digitar.
   *
   * O dublê so derruba `requiresCode` com o codigo CERTO. No Portal v2 o
   * codigo e um passo proprio: o acerto leva ao pagamento, e a entrega e o
   * gesto do ultimo passo — nunca um efeito colateral do codigo.
   */
  await session.tap(cta("arrive"), { label: "Cheguei (parada com codigo)" });
  await session.waitFor(
    '.crun-stop[data-stop="del-1045"][data-state="arrived"]',
  );
  await session.tap(cta("door"), {
    label: "Abrir a porta (parada com codigo)",
  });
  await session.waitFor('.crun-door[data-stop="del-1045"] .crun-code__field');
  await session.probe("portal: codigo da porta");
  await session.fill(".crun-door .crun-code__field", "111111", {
    label: "Codigo errado",
  });
  await session.tap(cta("code-go"), { label: "Conferir codigo (errado)" });
  // A faixa de recusa so ocupa espaco quando tem texto (`:empty` a esconde):
  // achar ela visivel e a prova de que o 400 chegou e virou frase.
  await session.waitFor(".crun-door .crun-code__err:not(:empty)");
  /*
   * A FRASE TEM DE SER A DO SERVIDOR, e nao "uma frase qualquer".
   *
   * "Faixa nao-vazia" era assercao fraca demais e ela MENTIU: com o dublê
   * estourando ReferenceError dentro do `fetch`, a pagina classificava a
   * recusa como queda de rede e enchia a MESMA faixa com "Nao foi registrado.
   * Confira a internet e toque de novo.". Verde aqui, e o caminho do codigo
   * nunca exercitado — o travamento so aparecia tres passos adiante, no
   * "Entreguei" que nao nascia.
   *
   * Agora o passo cobra a frase do contrato COM A CONTAGEM (`ct.code.wrongLeft`,
   * `apps/menu/src/courier/strings.ts`): ela so pode existir se o 400 veio do
   * dublê com `DELIVERY_CODE_WRONG` e o `restantes` que ele cobrou. Uma queda
   * de rede nao sabe quantas tentativas sobraram.
   */
  const recusaDoCodigo = await session.textOf(".crun-door .crun-code__err");
  assert(
    recusaDoCodigo ===
      `Código errado. Restam ${COURIER_DOOR_MAX_TRIES - 1} tentativas.`,
    `MENU_COURIER_CODE_REFUSAL_UNEXPECTED: a faixa do codigo nao trouxe a recusa do servidor (${JSON.stringify(recusaDoCodigo)})`,
  );
  await session.probe("portal: codigo errado");
  await session.fill(".crun-door .crun-code__field", COURIER_DOOR_CODE, {
    label: "Codigo certo",
  });
  assert(
    await session.visible(".crun-door .crun-code__field"),
    "MENU_COURIER_CODE_AUTO_SUBMIT: preencher os seis digitos conferiu sem gesto",
  );
  await session.tap(cta("code-go"), {
    label: "Conferir codigo (certo, um envio humano)",
  });
  // O acerto leva ao pagamento — e a parada continua ATIVA: o codigo nao
  // entrega nada sozinho.
  await session.waitFor(cta("pay-ok"));
  assert(
    !(await session.visible(".crun-door .crun-code__field")),
    "MENU_COURIER_CODE_STEP_STUCK: o codigo aceito nao saiu da porta",
  );
  session.attest(
    "codeCompletion",
    "Uma tentativa errada; a correta verifica e leva ao pagamento — a entrega e o gesto do ultimo passo.",
  );
  await session.probe("portal: porta (cartao)");
  await session.tap(cta("pay-ok"), { label: "Pagamento aprovado" });
  await session.waitFor(cta("deliver"));
  await session.tap(cta("deliver"), { label: "Entreguei (ultima parada)" });
  await session.waitFor(".crun-ret");
  await session.probe("portal: rota fechada (volta prevista)");
  await session.tap(cta("return"), { label: "Voltei para a loja" });
  // `data-state="reported"` so aparece com `courierReportedReturnAt` na view
  // devolvida: e a prova de que o POST do retorno foi aceito.
  await session.waitFor('.crun-ret[data-state="reported"]');
  await session.probe("portal: retorno relatado");
  await session.tap('.crun-tabs [data-tab="hoje"]', { label: "Aba Corridas" });
  await session.waitFor(".crun-earncard");
  await session.tap('[data-period="days7"]', { label: "Periodo: 7 dias" });
  await session.waitFor('[data-period="days7"][aria-pressed="true"]');
  await session.probe("portal: corridas (7 dias)");
  await session.tap('.crun-tabs [data-tab="posicao"]', { label: "Aba Ajustes" });
  await session.waitFor('.crun-switch[data-action="toggle-position"]');
  await session.probe("portal: ajustes");
}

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
 * VIEWPORTS DA CATRACA HISTORICA.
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
const RATCHET_VIEWPORTS = [
  { name: "mobile", width: 390, height: 844, deviceScaleFactor: 1 },
  { name: "desktop", width: 1280, height: 800, deviceScaleFactor: 1 },
];

/**
 * Matriz absoluta do PUB-03. Ela nao depende da baseline historica: cada caso
 * precisa satisfazer os limites do plano agora. Separar as duas coisas evita
 * fabricar entradas novas numa baseline que ainda registra divida antiga.
 */
const PUB03_VIEWPORTS = [
  { name: "mobile-320", width: 320, height: 568, deviceScaleFactor: 1 },
  { name: "mobile-360", width: 360, height: 800, deviceScaleFactor: 1 },
  { name: "mobile-390", width: 390, height: 844, deviceScaleFactor: 1 },
  { name: "desktop", width: 1280, height: 800, deviceScaleFactor: 1 },
];

const PUB03_SCENARIOS = [
  ...PUB03_VIEWPORTS.map((viewport) => ({
    id: `${viewport.name}-light`,
    viewport,
    colorScheme: "light",
    fullJourney: true,
    keyboard: true,
  })),
  ...PUB03_VIEWPORTS.filter((viewport) =>
    ["mobile-390", "desktop"].includes(viewport.name),
  ).map((viewport) => ({
    id: `${viewport.name}-dark`,
    viewport,
    colorScheme: "dark",
    keyboard: true,
  })),
  ...PUB03_VIEWPORTS.filter((viewport) =>
    ["mobile-390", "desktop"].includes(viewport.name),
  ).map((viewport) => ({
    id: `${viewport.name}-forced-colors`,
    viewport,
    colorScheme: "light",
    forcedColors: true,
    keyboard: true,
  })),
  {
    id: "mobile-390-text-200",
    viewport: PUB03_VIEWPORTS.find(
      (viewport) => viewport.name === "mobile-390",
    ),
    colorScheme: "light",
    textScale: 2,
    keyboard: true,
  },
  {
    id: "mobile-360-android-slow",
    viewport: PUB03_VIEWPORTS.find(
      (viewport) => viewport.name === "mobile-360",
    ),
    colorScheme: "light",
    android: true,
    slowNetwork: true,
    keyboard: true,
  },
  /*
   * CPU LENTA (cluster D). Ate 03/09/2026 nenhum cenario emulava processador
   * fraco: a rede era estrangulada, a CPU nunca — e a loja roda em telefone
   * de entrada. `Emulation.setCPUThrottlingRate` 4x e o que o Lighthouse usa
   * para "mobile". Os tetos deste cenario sao a fronteira do "ruim" do Web
   * Vitals (LCP 4 s, INP 500 ms): num telefone barato a loja pode nao ser
   * "boa", mas nao pode cair no vermelho. Os outros cenarios continuam no
   * teto "bom" (2,5 s / 200 ms).
   */
  {
    id: "mobile-360-android-slow-cpu",
    viewport: PUB03_VIEWPORTS.find(
      (viewport) => viewport.name === "mobile-360",
    ),
    colorScheme: "light",
    android: true,
    slowNetwork: true,
    cpuThrottling: 4,
    keyboard: true,
    budgets: {
      largestContentfulPaintMs: 4_000,
      interactionToNextPaintMs: 500,
      cumulativeLayoutShift: 0.1,
    },
  },
  /*
   * COM ANIMACAO (cluster B). Todos os outros cenarios emulam
   * `prefers-reduced-motion: reduce` — e por isso uma correcao de -344 ms na
   * transicao da sacola foi invisivel para o gate em 02/09/2026: ele nunca
   * mediu a loja animando. Este cenario mede com a animacao LIGADA, como a
   * maioria dos telefones vem de fabrica; INP e CLS aqui sao os que o cliente
   * comum sente.
   */
  {
    id: "mobile-390-motion",
    viewport: PUB03_VIEWPORTS.find(
      (viewport) => viewport.name === "mobile-390",
    ),
    colorScheme: "light",
    reducedMotion: false,
    keyboard: true,
  },
  ...PUB03_VIEWPORTS.filter((viewport) =>
    ["mobile-320", "desktop"].includes(viewport.name),
  ).map((viewport) => ({
    id: `${viewport.name}-extreme-100-items-cart-8`,
    viewport,
    colorScheme: "light",
    extremeContent: true,
    seededCart: 8,
    keyboard: true,
  })),
];

const CONDITIONAL_JOURNEY_IDS = new Set([
  "delivery-simple",
  "delivery-pin-adjust",
]);
const includeConditionalDelivery = process.argv.includes(
  "--include-conditional-delivery",
);

/**
 * OS PERCURSOS QUE TERMINAM EM PAGAMENTO ONLINE — e por que eles precisam de um
 * interruptor proprio.
 *
 * Os doze percursos historicos terminam TODOS em dinheiro ou troco. Isso nao e
 * descuido: o perfil hermetico do gate e o da loja beta, que so recebe na
 * porta. Mas significa que a classe de defeito mais cara deste produto — "a CSP
 * barra o script do provedor e a tela nao reclama de nada" — nunca teve
 * instrumento. Ela derrubou producao DUAS vezes em agosto: primeiro faltavam
 * `secure-fields`/`api-static` em `connect-src` e `frame-src` (os tres campos
 * ficavam na tela sem aceitar uma tecla), depois faltava o host do antifraude
 * (`card-tokenization.ts:98-162`). Nos dois casos o sintoma para o cliente e o
 * mesmo: nada. Nenhum erro, nenhum log, nenhuma requisicao.
 *
 * CONDICIONAIS PELO MESMO MOTIVO DA ENTREGA, e nao por comodidade: o perfil
 * beta do fixture desliga pagamento online (`STORE_FIXTURE.onlinePayment`
 * ausente = `disabled`, `state/online-payment.ts:45`), exatamente como desliga
 * `delivery`. Liga-los por padrao faria o PASS beta afirmar uma capability que
 * a loja beta nao tem. O flag e a declaracao explicita de que se esta medindo
 * OUTRO perfil de filial.
 */
const ONLINE_PAYMENT_JOURNEY_IDS = new Set([
  "pix-online",
  "card-online",
  "card-online-refused",
  "card-online-declined",
  "card-online-refused-data",
]);

/**
 * OS PERCURSOS DE DESFECHO, FORA DA CATRACA (onda R3, 03/10/2026).
 *
 * A catraca congela passos, campos e pontos de abandono de um caminho que
 * TERMINA EM PEDIDO, e reprova quando o numero sobe. Um percurso cuja pergunta
 * e "a tela disse o desfecho certo?" (a recusa do cartao com o motivo e a
 * saida) nao tem numero a congelar: o que ele prova sao asserts DUROS dentro do
 * proprio roteiro, e uma quebra dele vira falha dura. Entrar na catraca
 * exigiria regravar a baseline para cada percurso novo, que e exatamente o
 * gesto que a prova da onda proibe.
 */
const RATCHET_EXEMPT_JOURNEY_IDS = new Set([
  "card-online-refused",
  "card-online-declined",
  "card-online-refused-data",
]);

/**
 * A RECUSA NA CRIACAO DO TESTE REAL DO DONO (02/10/2026 17:49 UTC): cartao de
 * R$ 0,10, e o provedor respondeu 400 com a causa `4037` (valor invalido). A
 * frase e copia LITERAL de `MENSAGEM_DE_RECUSA_NA_CRIACAO.AMOUNT`
 * (`services/api/src/payments/payment-charges.service.ts`); divergir dela nao
 * quebra nada no servidor, so faz este percurso afirmar uma frase que o
 * cliente nao le — e por isso o percurso confere a frase inteira. A copia e
 * PRESA a do servidor por contrato (`pub03-contract.test.mjs`, revisao de
 * pagamento da R3, m3): mudar uma sem a outra reprova.
 */
const CARD_CREATION_REFUSAL_4037 = Object.freeze({
  providerStatus: 400,
  // O motivo fechado do 402 (onda R4, contrato k1): a 4037 e da familia
  // `AMOUNT`, em que outro cartao nao resolve — a loja esconde "Usar outro
  // cartao" e o percurso exige que ele NAO apareca.
  reason: "AMOUNT",
  causes: Object.freeze(["4037"]),
  messageByCause: Object.freeze({
    4037: "Nada foi cobrado: valor não aceito no cartão.",
  }),
});

/**
 * A RECUSA DO EMISSOR MAIS LONGA (revisao de UX da R3, B1 e M3). E a recusa
 * mais comum com cartao real (sem limite, ligar para o banco, antifraude), e
 * nenhum percurso passava por ela: as frases de `CARD_DECLINE_MESSAGES`
 * (`services/api/src/payments/mercadopago-card.client.ts`) tinham 90 a 160
 * caracteres e davam 3 a 4 linhas a 360 px no mesmo bloco da recusa. A tabela
 * caiu para no maximo 46; este percurso mede a MAIS LONGA dela (o contrato da
 * loja confere que e a mais longa e que e copia literal). No fio real o
 * provedor cria o pagamento com status `rejected` e o servidor responde o
 * mesmo 402 `PUBLIC_ORDER_CARD_DECLINED` com a frase — e e so isso que o dublê
 * reproduz (`issuerDecline`).
 */
const CARD_ISSUER_DECLINE_LONGEST = Object.freeze({
  issuerDecline: true,
  // A recusa do EMISSOR chega com `ISSUER_DECLINED` (R4): a saida "Usar
  // outro cartao" continua, porque outro cartao pode passar.
  reason: "ISSUER_DECLINED",
  causes: Object.freeze(["CARD_DATA"]),
  messageByCause: Object.freeze({
    CARD_DATA: "Nada foi cobrado: confira os dados do cartão.",
  }),
});
/**
 * A RECUSA POR UM DADO DO TITULAR (correcoes da R4; revisao de UX da R4, M1 e
 * m1). O CPF recusado na criacao (400, causa 2067, familia `PAYER_DOCUMENT`):
 * "Corrigir dados" e o rodape fazem o mesmo, o formulario volta com o que a
 * pessoa digitou e o foco vai ao CPF. Nenhum percurso passava por esta saida
 * (o integrador da R4 a deixou so no teste de comportamento). A frase e copia
 * literal de `MENSAGEM_DE_RECUSA_NA_CRIACAO.PAYER_DOCUMENT`, presa a da API
 * por contrato (`pub03-contract.test.mjs`).
 */
const CARD_CREATION_REFUSAL_PAYER_DOCUMENT = Object.freeze({
  providerStatus: 400,
  reason: "PAYER_DOCUMENT",
  causes: Object.freeze(["2067"]),
  messageByCause: Object.freeze({
    2067: "Nada foi cobrado: o CPF não foi aceito.",
  }),
});
const includeConditionalOnlinePayment = process.argv.includes(
  "--include-conditional-online-payment",
);

/**
 * OS PERCURSOS DO LINK PUBLICO — a parte de codigo da prova que a parede
 * `BLK-PUBLIC-LINK-001` pede.
 *
 * `PUBLIC_COUPON` e `PUBLIC_VOUCHER_ON_DELIVERY` admitem opt-in desde a entrega
 * de 14/09/2026 e continuam com default false. `docs/program/blockers.md`
 * registra a autorizacao do usuario e a prova pendente do SHA final: este
 * gate cobre cupom aplicado, cupom recusado e vale na entrega. Os percursos
 * usam HTTP controlado; nao ativam flags nem comprovam pagamento externo.
 *
 * CONDICIONAIS PELO MESMO MOTIVO DOS OUTROS DOIS PERFIS: o fixture beta tem
 * `capabilities.coupon: false` e nenhuma forma de vale na porta. Liga-los por
 * padrao faria o PASS beta afirmar capacidades que a loja beta nao tem. E por
 * isso a checagem "checkout beta expos capacidade hard-off" do PUB-03 NAO se
 * aplica a eles: ela mede o perfil beta (`STORE_FIXTURE`), e estes percursos
 * medem OUTRO perfil de filial, com cupom ligado de proposito
 * (`storeFixtureForJourney`).
 */
const PUBLIC_LINK_JOURNEY_IDS = new Set([
  "coupon-applied",
  "coupon-refused",
  "voucher-on-delivery",
]);
const includeConditionalPublicLink = process.argv.includes(
  "--include-conditional-public-link",
);

/**
 * O UNICO CUPOM QUE O DUBLÊ CONHECE, e a regra dele copiada do servidor.
 *
 * `QUALIDADE10` tira 10% do subtotal, arredondado PARA BAIXO, sem piso —
 * `coupons/coupon-rules.ts`, espelhado em `apps/menu/src/state/coupon.ts`
 * (`discountFor`). Qualquer outro codigo e recusado com a resposta UNICA do
 * contrato (`applied: false`, `code: null`, `rule: null`): o servidor real
 * nao diz por que recusou, e o dublê tambem nao — diferenciar ajudaria so
 * quem enumera promocoes. O codigo digitado e normalizado (espacos e caixa)
 * como o servidor faz ("cru — o servidor normaliza", `api.ts`).
 */
const PUBLIC_LINK_COUPON = Object.freeze({
  code: "QUALIDADE10",
  percentOff: 10,
});

/**
 * A REGIAO VIVA DA CASCA (`App.tsx`): o unico `span.shop-sr` com
 * `role="status"` e `aria-live="polite"`. E por ela que a loja fala o que
 * aconteceu fora da vista — item removido da sacola (o "Desfazer" saiu em
 * 01/10/2026, a pedido do dono), cupom recusado — sem cartao flutuante. O
 * `<output>` do total do checkout tambem e `polite`, por isso o seletor exige
 * a tag e o papel.
 */
const SHELL_LIVE_REGION = "span.shop-sr[role='status'][aria-live='polite']";

/**
 * AS REGRAS PURAS DO LINK PUBLICO — e por que sao uma FABRICA.
 *
 * `deterministicEnvironment` viaja para dentro da pagina por `toString()` e
 * roda antes do primeiro script da loja: nada de fora do corpo dele existe la.
 * Esta fabrica viaja do mesmo jeito (`deterministicEnvironmentSource`), entao
 * a regra que `scripts/tests/menu-browser-quality-public-link.test.mjs` prova
 * e LITERALMENTE a que o navegador executa, e nao uma copia que diverge na
 * primeira edicao. Por isso ela nao fecha sobre nada alem do proprio
 * argumento, e as funcoes que devolve so se conhecem por dentro.
 *
 * O CUPOM VIAJA DENTRO DO `quoteToken`, NUNCA NO CORPO DO PEDIDO — e a
 * primeira medicao provou isso: o chip apareceu, a cotacao aplicou 10%, e o
 * pedido saiu sem desconto porque o dublê procurava `body.couponCode`, um
 * campo que `PlaceOrderPayload` nao tem. O contrato real (`api.ts`, `Quote`):
 * "o pedido manda so ele [o token]: taxa, distancia e CUPOM gravados no
 * ticket saem daqui, nunca do corpo da requisicao"; e o servidor le
 * `couponId` de dentro do token assinado (`public-order.service.ts`). O dublê
 * faz o mesmo com um token legivel: `quality-quote-token-<modalidade>` mais
 * `+coupon:<codigo>` quando o cupom pegou. Um pedido que mandasse
 * `couponCode` solto continuaria sem desconto — como no servidor.
 *
 *   quoteCoupon(couponCode, subtotalCents) — o `coupon` da cotacao;
 *   quoteToken(fulfillment, coupon) — o token que congela essa cotacao;
 *   couponFromToken(quoteToken) — o codigo gravado no token, ou null;
 *   orderOutcome(body, subtotalCents, feeCents) — o livro do pedido: forma
 *     de pagamento pedida, token recebido, cupom que valeu, desconto e
 *     total. E a evidencia de `voucher-on-delivery` (`paymentIntent`) e de
 *     `coupon-*` (total).
 */
function publicLinkRules(coupon) {
  const TOKEN_PREFIX = "quality-quote-token-";
  const TOKEN_COUPON = "+coupon:";
  const quoteCoupon = (couponCode, subtotalCents) => {
    const refused = {
      applied: false,
      code: null,
      discountCents: 0,
      rule: null,
    };
    const subtotal = Number(subtotalCents);
    if (!Number.isInteger(subtotal) || subtotal <= 0) return refused;
    const code =
      typeof couponCode === "string" ? couponCode.trim().toUpperCase() : "";
    if (!code || code !== coupon.code) return refused;
    return {
      applied: true,
      code: coupon.code,
      discountCents: Math.floor((subtotal * coupon.percentOff) / 100),
      rule: {
        type: "PERCENT",
        percentOff: coupon.percentOff,
        minSubtotalCents: 0,
        amountOffCents: null,
      },
    };
  };
  const quoteToken = (fulfillment, quoted) =>
    `${TOKEN_PREFIX}${fulfillment}${quoted.applied ? `${TOKEN_COUPON}${quoted.code}` : ""}`;
  const couponFromToken = (token) => {
    if (typeof token !== "string" || !token.startsWith(TOKEN_PREFIX)) {
      return null;
    }
    const at = token.indexOf(TOKEN_COUPON);
    return at === -1 ? null : token.slice(at + TOKEN_COUPON.length) || null;
  };
  const orderOutcome = (body, subtotalCents, feeCents) => {
    const applied = quoteCoupon(
      couponFromToken(body.quoteToken),
      subtotalCents,
    );
    return {
      paymentIntent:
        typeof body.paymentIntent === "string" && body.paymentIntent
          ? body.paymentIntent
          : null,
      quoteToken: typeof body.quoteToken === "string" ? body.quoteToken : null,
      couponCode: applied.applied ? applied.code : null,
      subtotalCents,
      feeCents,
      discountCents: applied.discountCents,
      totalCents: subtotalCents + feeCents - applied.discountCents,
    };
  };
  return { quoteCoupon, quoteToken, couponFromToken, orderOutcome };
}

/**
 * O NOME DO PERFIL MEDIDO, no relatorio e no artifact. Dois passos do CI rodam
 * este gate (beta e pagamento online); um vermelho precisa dizer QUAL dos dois
 * caiu sem ninguem abrir o JSON inteiro.
 */
const PROFILE_LABEL = [
  "beta",
  ...(includeConditionalDelivery ? ["delivery"] : []),
  ...(includeConditionalOnlinePayment ? ["online-payment"] : []),
  ...(includeConditionalPublicLink ? ["public-link"] : []),
].join("+");

/**
 * Um percurso condicional so entra na matriz quando o flag DELE foi pedido.
 * Mapa em vez de dois `if`: o dia em que nascer o terceiro perfil condicional,
 * o filtro da matriz e a checagem de entrada obsoleta continuam concordando
 * sozinhos — foi a divergencia entre esses dois lugares que deixou as entradas
 * de entrega congeladas sem o toque de troco por duas semanas.
 */
const CONDITIONAL_JOURNEYS = new Map([
  ...[...CONDITIONAL_JOURNEY_IDS].map((id) => [id, includeConditionalDelivery]),
  ...[...ONLINE_PAYMENT_JOURNEY_IDS].map((id) => [
    id,
    includeConditionalOnlinePayment,
  ]),
  ...[...PUBLIC_LINK_JOURNEY_IDS].map((id) => [
    id,
    includeConditionalPublicLink,
  ]),
]);

function journeyIsRequested(journeyId) {
  return CONDITIONAL_JOURNEYS.get(journeyId) ?? true;
}

/**
 * A CHAVE PUBLICA DO DUBLÊ — e por que ela NAO comeca com `TEST-`.
 *
 * `holderFieldError` afrouxa a regra do titular quando a chave e de teste
 * (`state/card-form.ts:213-224`): em teste o nome so nao pode estar vazio,
 * porque o provedor usa aquele campo como comando (`APRO`, `FUND`). Medir com
 * uma chave `TEST-` mediria o caminho relaxado — e o formulario que o cliente
 * de verdade preenche e o outro, o que exige nome com sobrenome. O prefixo
 * `APP_USR-` e o de producao, que e o que se quer sob catraca.
 */
const CARD_PUBLIC_KEY = "APP_USR-quality-storefront-public-key";

/**
 * AS DUAS FILIAIS QUE NAO EXISTEM NO PERFIL BETA.
 *
 * Cada percurso online liga UM trilho e desliga o resto da porta. Nao e
 * economia de fixture: `tapByText(".shop-pay__card", "Pix")` casaria tanto com
 * "Pix" (online) quanto com "Pix na retirada" se as duas estivessem na lista, e
 * o gate mediria o cartao errado sem reclamar. Uma forma online + dinheiro na
 * porta deixa a escolha do percurso sem ambiguidade e ainda mantem na tela a
 * comparacao que o cliente faz de verdade ("pago agora ou na entrega?").
 */
const PIX_ONLINE_POLICY = Object.freeze({
  pix: "offered",
  requiredAboveCents: 0,
  card: null,
});

const CARD_ONLINE_POLICY = Object.freeze({
  pix: "disabled",
  requiredAboveCents: 0,
  card: {
    mode: "offered",
    provider: "mercadopago",
    publicKey: CARD_PUBLIC_KEY,
    maxInstallments: 6,
    minInstallmentCents: 500,
    environment: "production",
  },
});

const ONLY_CASH_AT_THE_DOOR = Object.freeze({
  cash: true,
  card: false,
  pix: false,
  voucher: false,
});

/**
 * OS RETANGULOS EMPRESTADOS, por NOME.
 *
 * Copia declarada de `SECURE_FIELD_IDS` (`state/card-tokenization.ts:175`), e a
 * copia e proposital: o gate mede o ARTEFATO em `dist`, e importar a constante
 * do fonte faria o percurso procurar o id que o codigo de hoje declara dentro
 * de um bundle que pode ser de ontem. Um id renomeado sem rebuild deve aparecer
 * como campo que nao monta — que e exatamente o defeito que o cliente sofre.
 */
const SECURE_FIELD_IDS = Object.freeze({
  cardNumber: "card-secure-number",
  expirationDate: "card-secure-expiry",
  securityCode: "card-secure-cvc",
});

/** Perfil de dispositivo com a FORMA medida em producao: `armor.<64>.<32>`. */
const DEVICE_PROFILE = `armor.${"a1b2c3d4".repeat(8)}.${"f0e1d2c3".repeat(4)}`;

/** Alvo minimo de toque em controle destrutivo (§5.0). */
const DESTRUCTIVE_TARGET_PX = 44;

const requestedJourneys = process.argv
  .filter((argument) => argument.startsWith("--journey="))
  .map((argument) => argument.slice("--journey=".length));
const requestedViewports = process.argv
  .filter((argument) => argument.startsWith("--viewport="))
  .map((argument) => argument.slice("--viewport=".length));
const requestedPub03Scenarios = process.argv
  .filter((argument) => argument.startsWith("--pub03-scenario="))
  .map((argument) => argument.slice("--pub03-scenario=".length));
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

    // O LACO CURTO DOS AVISOS (`--only-message-states`): so os estados da
    // regra das duas linhas, sem percursos, PUB-03 nem catraca.
    if (onlyMessageStates) {
      const messageStates = await auditMessageStates({
        browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
        previewUrl,
      });
      const failures = messageStates.flatMap((result) =>
        result.violations.map((violation) => `duas linhas: ${violation}`),
      );
      const report = {
        status: failures.length ? "failed" : "passed",
        gate: "menu-browser-quality (--only-message-states)",
        sourceSha: sourceRevision(),
        browser: browserVersion.Browser,
        artifact: relative(root, distribution).replaceAll("\\", "/"),
        artifactFreshness: await artifactFreshness(),
        failures,
        messageStates,
      };
      await writeReport(report);
      if (failures.length) {
        throw new Error(
          ["MENU_MESSAGE_LINES_FAILED", ...failures.map((failure) => `- ${failure}`)].join("\n"),
        );
      }
      console.log(
        JSON.stringify(
          {
            status: "passed",
            states: messageStates.map(({ state, viewport, colorScheme, facts }) => ({
              state,
              viewport,
              colorScheme,
              facts,
            })),
          },
          null,
          2,
        ),
      );
      return;
    }

    const auditedJourneys = requestedJourneys.length
      ? JOURNEYS.filter((journey) => requestedJourneys.includes(journey.id))
      : JOURNEYS.filter((journey) => journeyIsRequested(journey.id));
    const auditedViewports = requestedViewports.length
      ? RATCHET_VIEWPORTS.filter((viewport) =>
          requestedViewports.includes(viewport.name),
        )
      : RATCHET_VIEWPORTS;
    assert(auditedJourneys.length > 0, "MENU_BROWSER_UNKNOWN_JOURNEY_FILTER");
    assert(auditedViewports.length > 0, "MENU_BROWSER_UNKNOWN_VIEWPORT_FILTER");

    const results = [];
    for (const viewport of auditedViewports) {
      for (const journey of auditedJourneys) {
        // Um percurso pode declarar em que viewports existe (o portal do
        // motoboy e so celular); os da loja continuam medindo nos dois.
        if (journey.viewports && !journey.viewports.includes(viewport.name)) {
          continue;
        }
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

    const pub03 = await auditPub03Matrix({
      browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
      previewUrl,
    });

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
        ? await auditRatchet(
            results.filter(
              (result) => !RATCHET_EXEMPT_JOURNEY_IDS.has(result.journey),
            ),
            {
              update: updateBaseline,
              scoped: scopedAudit,
            },
          )
        : {
            failures: [],
            improvements: [],
            summary: {
              mode: "skipped",
              reason:
                "percursos precisam concluir antes de a catraca decidir qualquer coisa",
            },
          };

    // A BASELINE DOS VITAIS (cluster C). Cada cenario grava LCP, INP e CLS.
    // CLS e catraca (piora reprova); LCP e INP sao informacao ao lado do teto
    // absoluto do cenario — ver `pub03PerformanceVerdict` para o porque,
    // medido no primeiro CI em que isto rodou.
    const vitals = await auditPub03PerformanceRatchet(pub03.scenarios, {
      update: updateBaseline,
      scoped: requestedPub03Scenarios.length > 0,
    });
    // Geometry regression, after the measured journeys: no steps or baseline entries.
    const closedCardLayouts = [];
    const closedViewports = auditedViewports.flatMap((viewport) =>
      viewport.name === "mobile"
        ? [{ ...viewport, name: "mobile-320", width: 320 }, viewport]
        : [viewport],
    );
    for (const viewport of closedViewports) {
      for (const colorScheme of ["light", "dark"]) {
        closedCardLayouts.push(
          await auditJourney({
            browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
            previewUrl,
            journey: { id: "closed-card-layout" },
            viewport,
            colorScheme,
            closedCardLayout: true,
          }),
        );
      }
    }
    // A REGRA DAS DUAS LINHAS nos estados que nenhum percurso visita (as
    // capturas do dono). So na rodada completa: a rodada recortada por
    // `--journey`/`--viewport`/`--pub03-scenario` e de investigacao, e quem
    // quer so os avisos usa `--only-message-states`.
    const messageStates =
      scopedAudit || requestedPub03Scenarios.length > 0
        ? []
        : await auditMessageStates({
            browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
            previewUrl,
          });
    const failures = [
      ...hardFailures,
      ...baseline.failures,
      ...pub03.failures.map((failure) => `PUB-03: ${failure}`),
      ...vitals.failures.map((failure) => `PUB-03 catraca: ${failure}`),
      ...closedCardLayouts.flatMap((result) =>
        result.failures.map(
          (failure) => `${result.viewport}/${result.colorScheme}: ${failure}`,
        ),
      ),
      ...results.flatMap((result) =>
        (result.measurement.messageLines?.violations ?? []).map(
          (violation) => `${result.viewport}/${result.journey}: duas linhas: ${violation}`,
        ),
      ),
      ...messageStates.flatMap((result) =>
        result.violations.map((violation) => `duas linhas: ${violation}`),
      ),
    ];
    if (failures.length > 0) {
      const evidence = {
        journeys: results.map(({ journey, viewport, measurement }) => ({
          journey,
          viewport,
          measurement,
        })),
        pub03,
        closedCardLayouts,
        messageStates,
      };
      const freshness = await artifactFreshness();
      await writeReport({
        status: "failed",
        gate: "menu-browser-quality",
        sourceSha: sourceRevision(),
        profile: PROFILE_LABEL,
        browser: browserVersion.Browser,
        artifact: relative(root, distribution).replaceAll("\\", "/"),
        artifactFreshness: freshness,
        baseline: baseline.summary,
        performanceRatchet: vitals.summary,
        failures,
        evidence,
      });
      /*
       * O AVISO DE ARTEFATO VELHO SOBE JUNTO COM A FALHA — e nao so no
       * relatorio em disco.
       *
       * Ele ja era calculado e gravado, mas quem le uma reprovacao le o
       * TERMINAL, e ali a unica pista que importava ficava de fora. Em
       * 19/09/2026 isto custou uma investigacao inteira: o percurso do codigo
       * da porta reprovou por nao achar o campo, e a causa era um `dist` tres
       * horas mais velho que o fonte. Caca-se o defeito no lugar errado
       * enquanto a resposta estava calculada e calada.
       *
       * Continua sem REPROVAR por estar velho (editar sem reconstruir a cada
       * salvar e o normal), mas agora ele fala na hora em que doi.
       */
      throw new Error(
        [
          "MENU_BROWSER_QUALITY_FAILED",
          ...(freshness.stale
            ? [
                `AVISO: o artefato medido e ${freshness.staleByMinutes} min MAIS VELHO que o fonte.`,
                "       Reconstrua antes de acreditar nesta falha: pnpm --filter @restaurant-os/menu build",
              ]
            : []),
          ...failures.map((failure) => `- ${failure}`),
          `EVIDENCE:${JSON.stringify(evidence)}`,
        ].join("\n"),
      );
    }

    const report = {
      status: "passed",
      gate: "menu-browser-quality",
      sourceSha: sourceRevision(),
      profile: PROFILE_LABEL,
      browser: browserVersion.Browser,
      artifact: relative(root, distribution).replaceAll("\\", "/"),
      artifactFreshness: await artifactFreshness(),
      server: "apps/menu/serve.mjs (createSpaServer) — o mesmo de producao",
      baseline: baseline.summary,
      improvements: baseline.improvements,
      performanceRatchet: vitals.summary,
      performanceImprovements: vitals.improvements,
      performanceDrift: vitals.drift,
      betaCertification: pub03,
      closedCardLayouts,
      messageStates,
      capabilityProfiles: {
        beta: {
          pickup: true,
          delivery: false,
          coupon: false,
          addressMap: false,
          evidence:
            "fixture efetivo do navegador; a UI precisa esconder entrega, cupom e mapa",
        },
        conditionalDelivery: {
          status: includeConditionalDelivery ? "requested" : "not-run",
          command:
            "node scripts/check-menu-browser-quality.mjs --include-conditional-delivery",
          pin: "exige artefato construido com VITE_MAPBOX_PUBLIC_TOKEN e habilitacao externa explicita; nao participa do PASS beta",
        },
        conditionalOnlinePayment: {
          status: includeConditionalOnlinePayment ? "requested" : "not-run",
          command:
            "node scripts/check-menu-browser-quality.mjs --include-conditional-online-payment",
          journeys: [...ONLINE_PAYMENT_JOURNEY_IDS],
          profile:
            "filial com pre-pagamento ligado (onlinePayment) e so dinheiro na porta; o perfil beta nao tem nenhuma das duas coisas e por isso estes percursos nao entram no PASS beta",
          measures:
            "o script do provedor CARREGOU ou a CSP o barrou (securitypolicyviolation com host), os tres campos seguros subiram e ACEITAM tecla (eco por postMessage do documento do provedor), a bandeira e o token sairam pela API, o perfil antifraude viajou na cobranca, e o desfecho chegou a tela (copia-e-cola do Pix / selo de pago do cartao); e a recusa DEFINITIVA do cartao na criacao (400 com causa 4037, `card-online-refused`, fora da catraca) fica no checkout com o motivo e as saidas, sem acompanhamento nem verificando, e a saida pelo Pix cria um pedido so",
        },
        publicLink: {
          status: includeConditionalPublicLink ? "requested" : "not-run",
          blocker: "BLK-PUBLIC-LINK-001 (docs/program/blockers.md)",
          command:
            "node scripts/check-menu-browser-quality.mjs --include-conditional-public-link --report=artifacts/menu-browser-quality/public-link-<sha>.json",
          journeys: [...PUBLIC_LINK_JOURNEY_IDS],
          profile:
            "filial com cupom ligado (capabilities.coupon) e, no percurso do vale, entrega ligada com vale-refeicao na porta; o perfil beta nao tem nenhuma das duas coisas, por isso estes percursos nao entram no PASS beta e a checagem 'checkout beta expos capacidade hard-off' do PUB-03 nao se aplica a eles",
          measures:
            "cupom valido: chip com codigo e valor na tela, pedido enviado com o cupom, total da confirmacao igual ao total com desconto fechado pelo servidor (dublado); cupom recusado: a frase unica de recusa, nenhum chip, pedido sem cupom e total cheio; vale na entrega: paymentIntent VOUCHER_ON_DELIVERY no corpo do pedido e 'Vale-refeição' na confirmacao",
          closes:
            "a parte de navegador da evidencia de BLK-PUBLIC-LINK-001, presa ao sourceSha deste relatorio; integracao persistida, CI final e publicacao continuam sendo provas separadas. Este gate nao ativa flags e nao comprova liquidacao de pagamento externo",
          evidence: results
            .filter((result) => PUBLIC_LINK_JOURNEY_IDS.has(result.journey))
            .map((result) => ({
              journey: result.journey,
              viewport: result.viewport,
              steps: result.measurement.steps,
              typedFields: result.measurement.typedFields,
              quoteCalls: result.measurement.quoteCalls,
              ...result.measurement.publicLink,
            })),
        },
      },
      determinism: {
        clock: `controlado pelo harness a partir de ${CLOCK_EPOCH}; avancado ${FILL_TIME_MS}ms antes do envio para passar a barreira antirrobo de 3s (public-order.service.ts:40)`,
        longTimers:
          "todo setTimeout/setInterval com prazo >= 1000ms e registrado e NUNCA agendado (status 60s, acompanhamento 15s, desfazer 6s, aviso de lentidao 6s)",
        network:
          "fetch de /public/v1/* dublado no documento. Em TODOS os percursos E em todos os cenarios do PUB-03 o `security.js` (desde 02/10/2026 criado pelo app no fechamento e na sacola, `apps/menu/src/state/device-session.ts`, com o nonce que `serve.mjs` costura na politica de cada resposta) e respondido localmente por um dublê ESTREITO, que so conhece a origem www.mercadopago.com — ate 03/09/2026 ele era buscado na internet de verdade nos doze percursos historicos e nos cenarios do PUB-03 (cada um registra o que o dublê serviu em `hermeticity`). Nos percursos de pagamento online, as seis origens do provedor (sdk/api/secure-fields/api-static/www.mercadopago/www.mercadolibre) sao interceptadas por CDP e respondidas localmente. Nos dois casos uma URL nao mapeada e falha DURA — o dublê e chamado DEPOIS da CSP, entao a politica continua sendo medida de verdade",
        screenshots:
          "nenhum — a captura trava nesta maquina; toda evidencia e medicao de DOM/CSS",
      },
      countingRule:
        "um passo = uma interacao; preencher um campo conta UM passo e tambem soma em campos digitados; rolagem nao e passo (vira ponto de abandono)",
      journeys: results.map(({ journey, viewport, measurement, notes }) => ({
        journey,
        viewport,
        notes,
        ...measurement,
      })),
    };
    const reportFile = await writeReport(report);
    console.log(JSON.stringify({ ...report, reportFile }, null, 2));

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

async function auditJourney({
  browserHttpUrl,
  previewUrl,
  journey,
  viewport,
  colorScheme = journey.colorScheme ?? "light",
  closedCardLayout = false,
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
      cdp.send("Network.enable"),
    ]);
    await startJsCoverage(cdp);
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
        { name: "prefers-color-scheme", value: colorScheme },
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
      source: deterministicEnvironmentSource({
        epoch: CLOCK_EPOCH,
        slug: SLUG,
        seededCart: journey.seededCart ?? null,
        menu: closedCardLayout
          ? {
              categories: MENU_FIXTURE.categories.map((category, index) => ({
                ...category,
                featured: index === 0,
              })),
            }
          : MENU_FIXTURE,
        store: storeFixtureForJourney(journey),
        storeClosed: closedCardLayout,
        quote: QUOTE_FIXTURE,
        tracking: journey.tracking ?? null,
        // So os percursos do link publico recebem cotacao com cupom e conta
        // fechada; nos outros o dublê devolve `config.quote` como sempre, e o
        // transporte das entradas ja congeladas nao muda.
        publicLink: PUBLIC_LINK_JOURNEY_IDS.has(journey.id),
        // So o percurso do portal do motoboy recebe a rota; nos outros a rota
        // do portal responde 404 uniforme, como o servidor real sem token.
        courierRun: journey.courierRun ? COURIER_RUN_FIXTURE : null,
        // So o percurso do cartao recusado de vez (P0 de 02/10/2026).
        cardCreationRefusal: journey.cardCreationRefusal ?? null,
      }),
    });

    // O DUBLÊ DO PROVEDOR, EM DUAS LARGURAS.
    //
    // Nos percursos de pagamento online ele cobre as seis origens do provedor.
    // Nos doze percursos historicos (e nos cenarios do PUB-03, em
    // `auditPub03Scenario`) ele cobre UMA: `www.mercadopago.com`, de
    // onde o `security.js` e carregado (desde 02/10/2026 pelo proprio app, na
    // sacola e no fechamento — `apps/menu/src/state/device-session.ts` —, com o
    // nonce que `apps/menu/serve.mjs` costura na politica). Ate 03/09/2026 aquele script era buscado na internet de
    // verdade dentro de uma rodada que se dizia hermetica — 13 s de espera e
    // reprovacao intermitente quando a rede engasgava (cluster A). O argumento
    // para nao dublar era o transporte das doze entradas congeladas; mas a
    // baseline delas guarda passos, campos e pontos de abandono, e nenhum
    // desses numeros depende de um script externo carregar. O que dependia era
    // o LCP, que so agora entra na baseline (`pub03Performance`) — e entra ja
    // com o transporte hermetico.
    const providerDouble = await installProviderDouble(cdp, {
      fullDevice: Boolean(journey.onlinePayment?.card),
      onlyDeviceProfile: !journey.onlinePayment,
    });

    // O portal do motoboy tem caminho proprio; a loja continua em `/pedir/:slug`.
    await cdp.send("Page.navigate", {
      url: `${previewUrl}${journey.path ?? `/pedir/${SLUG}`}`,
    });
    await waitForCondition(
      cdp,
      () => document.readyState === "complete",
      undefined,
      20_000,
      "document.readyState",
    );

    const session = createSession({ cdp, viewport, journey });
    if (closedCardLayout) {
      return await auditClosedCardLayout(cdp, viewport, colorScheme);
    }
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

    const measurement = await session.finish(driveError, providerDouble);
    return {
      journey: journey.id,
      viewport: viewport.name,
      notes: journey.notes ?? null,
      measurement,
      hardFailures: measurement.hardFailures,
    };
  } finally {
    await saveJsCoverage(
      cdp,
      `${journey.id}-${viewport.name}-${colorScheme}`,
    );
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }
}

async function auditClosedCardLayout(cdp, viewport, colorScheme) {
  const cards = [];
  const failures = [];
  for (const [kind, selector] of [
    ["story", ".shop-card--story.is-closed"],
    ["list", ".shop-card.is-closed:not(.shop-card--story)"],
  ]) {
    try {
      await waitForCondition(
        cdp,
        (candidate) => Boolean(document.querySelector(candidate)),
        selector,
        8_000,
        `closed ${kind} card`,
      );
      const measure = (candidate) => {
        const card = document.querySelector(candidate);
        const rect = (element) => {
          if (!element) return null;
          const { width, height, top, bottom, left, right } =
            element.getBoundingClientRect();
          return { width, height, top, bottom, left, right };
        };
        const style = getComputedStyle(card);
        const notice = card.querySelector(".shop-card__blocked");
        const noticeTextRects = [];
        if (notice) {
          const walker = document.createTreeWalker(
            notice,
            NodeFilter.SHOW_TEXT,
          );
          while (walker.nextNode()) {
            if (!walker.currentNode.textContent.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(walker.currentNode);
            noticeTextRects.push(
              ...[...range.getClientRects()].map((box) => ({
                top: box.top,
                bottom: box.bottom,
                left: box.left,
                right: box.right,
              })),
            );
          }
        }
        return {
          card: rect(card),
          contentWidth:
            card.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight),
          hit: rect(card.querySelector(".shop-card__hit")),
          name: rect(card.querySelector(".shop-card__name")),
          price: rect(card.querySelector(".shop-card__price")),
          notice: rect(card.querySelector(".shop-card__blocked")),
          favorite: rect(card.querySelector(".shop-card__save")),
          noticeTextRects,
          noticeText:
            card.querySelector(".shop-card__blocked")?.textContent ?? null,
          describedBy: card
            .querySelector(".shop-card__hit")
            ?.getAttribute("aria-describedby"),
          noticeId: card.querySelector(".shop-card__blocked")?.id ?? null,
          orders: globalThis.__menuGate?.calls?.orders ?? 0,
        };
      };
      const before = await evaluate(cdp, measure, selector);
      await tapElement(cdp, `${selector} .shop-card__hit`, 0);
      await waitForCondition(
        cdp,
        (candidate) =>
          Boolean(document.querySelector(`${candidate} .shop-card__blocked`)),
        selector,
        8_000,
        `closed ${kind} notice`,
      );
      const after = await evaluate(cdp, measure, selector);
      cards.push({ kind, before, after });
      assert(
        after.hit.width >= after.contentWidth - 1 &&
          after.hit.width >= before.hit.width - 1,
        `MENU_CLOSED_CARD_SHRUNK: ${kind} hit ${after.hit.width}px, content ${after.contentWidth}px`,
      );
      assert(
        after.notice.top >= after.hit.bottom - 1 &&
          after.notice.bottom <= after.card.bottom + 1,
        `MENU_CLOSED_CARD_NOTICE_POSITION: ${kind} notice must remain below the product and inside its card`,
      );
      assert(
        after.name.width >= before.name.width - 1 &&
          after.price.width >= before.price.width - 1,
        `MENU_CLOSED_CARD_TEXT_SHRUNK: ${kind} product name or price narrowed after the notice`,
      );
      assert(
        after.favorite &&
          after.noticeTextRects.length > 0 &&
          !after.noticeTextRects.some(
            (box) =>
              box.left < after.favorite.right &&
              box.right > after.favorite.left &&
              box.top < after.favorite.bottom &&
              box.bottom > after.favorite.top,
          ),
        `MENU_CLOSED_CARD_FAVORITE_OVERLAP: ${kind} favorite covers the closed-store notice`,
      );
      assert(
        after.noticeText?.includes("fechada") &&
          after.describedBy === after.noticeId &&
          after.orders === 0,
        `MENU_CLOSED_CARD_NOTICE_CONTRACT: ${kind} must explain closure without ordering`,
      );
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  return {
    viewport: viewport.name,
    colorScheme,
    fixtureStatus: "NO_SHIFT",
    cards,
    failures,
  };
}

/* ── A regra das duas linhas (pedido do dono, 03/10/2026) ───────────────── */

/** 360 e 390 px, texto em 100%: onde o dono mediu e onde a regra vale. */
function messageRuleApplies(viewport, textScale = 1) {
  return [360, 390].includes(viewport.width) && (textScale ?? 1) === 1;
}

const MESSAGE_VIEWPORTS = [
  { name: "mobile-360", width: 360, height: 800, deviceScaleFactor: 1 },
  { name: "mobile-390", width: 390, height: 844, deviceScaleFactor: 1 },
];

/** Um token no formato do QR da mesa (`table-context.ts`, 32+ caracteres). */
const MESSAGE_TABLE_TOKEN = "qualityTableToken0123456789abcdefABCDEF";

/**
 * OS ESTADOS QUE NENHUM PERCURSO VISITA, e que o dono fotografou.
 *
 * O relogio do gate e segunda-feira, 10/08/2026, 12:00 em Sao Paulo
 * (`CLOCK_EPOCH`). As proximas aberturas abaixo sao, nessa ordem: hoje as
 * 18:00, amanha as 06:00 e domingo as 18:00 — "domingo" e o dia mais longo da
 * manchete. `owner: true` marca os quatro estados das capturas do dono:
 * esses rodam nos dois temas e nas duas larguras; as outras variantes do aviso
 * de fechada rodam a 360 claro e 390 escuro (o texto e o mesmo nos temas — a
 * largura e o que decide a linha).
 */
/**
 * O PEDIDO RECUSADO PELO CARTAO, como a API o devolve a quem manda
 * `paymentView=v2` (o dublê decide pelo parametro): total e codigo de um
 * pedido de verdade, e os itens no historico deste aparelho (a memoria do
 * aparelho ligada), que e o que acende "Pedir de novo".
 */
const REFUSED_TRACKING = Object.freeze({
  journeyStep: "RECUSADO",
  rejectReason: "Pagamento com cartão recusado. Nada foi cobrado.",
  cardRefused: true,
  totalCents: 3_200,
  displayCode: "A12",
});
const REFUSED_ORDER_HISTORY = `try { localStorage.setItem("shop:orders:v1", ${JSON.stringify(
  JSON.stringify([
    {
      slug: SLUG,
      token: "quality-tracking-token",
      placedAt: Date.parse(CLOCK_EPOCH) - 60_000,
      totalCents: 3_200,
      lines: [{ productId: "prod-simples", name: "X-Salada", quantity: 1, note: null, modifiers: [] }],
    },
  ]),
)}); } catch {}`;

/**
 * O AVISO DO TOPO EM CADA ETAPA DO PEDIDO (onda R5, achado A1). O aviso
 * (`NotificationBanner`) e titulo + uma linha, e so nasce quando uma leitura
 * traz uma etapa nova com a tela de acompanhamento ja montada: o dublê responde
 * o primeiro quadro de `sequence` e o harness avanca o pedido
 * (`advanceTracking`). Cada estado reabre o link do pedido e espera o aviso;
 * a sonda mede o
 * `.shop-notification` inteiro (titulo + linha) contra as 2 linhas, a 360 e
 * a 390 px. "Saiu para entrega" e o da foto do dono (1p): roda nos dois temas
 * e nas duas larguras.
 */
const TRACKING_NOTICE_STATES = [
  ["aceito", [{ journeyStep: "PENDING_REVIEW" }, { journeyStep: "ACEITO" }], /^Pedido aceito ?A loja confirmou\./],
  ["em-preparo", [{ journeyStep: "PENDING_REVIEW" }, { journeyStep: "EM_PREPARO" }], /^Em preparo ?A cozinha já começou\./],
  ["pronto", [{ journeyStep: "EM_PREPARO" }, { journeyStep: "PRONTO" }], /^Pedido pronto ?Já saiu da cozinha\./, { fulfillment: "DELIVERY" }],
  ["pronto-retirar", [{ journeyStep: "EM_PREPARO" }, { journeyStep: "PRONTO_PARA_RETIRAR" }], /^Pronto para retirar ?Pode buscar no balcão\./],
  ["saiu-para-entrega", [{ journeyStep: "PRONTO" }, { journeyStep: "SAIU_PARA_ENTREGA" }], /^Saiu para entrega ?A caminho do seu endereço\./, { fulfillment: "DELIVERY" }, true],
  ["entregue", [{ journeyStep: "SAIU_PARA_ENTREGA" }, { journeyStep: "ENTREGUE" }], /^Pedido entregue ?Bom apetite!/, { fulfillment: "DELIVERY" }],
  ["recusado", [{ journeyStep: "PENDING_REVIEW" }, { journeyStep: "RECUSADO" }], /^A loja não pôde aceitar ?Veja abaixo o que fazer\./],
  ["cancelado", [{ journeyStep: "ACEITO" }, { journeyStep: "CANCELADO" }], /^O pedido foi cancelado ?Veja abaixo o que fazer\./],
  // Titulo NEUTRO (revisao de pagamento da R5, N1): o ticket com Pix nao pago
  // tambem expira, e a loja nunca o recebeu — "Sem resposta da loja" a culpava.
  ["expirado", [{ journeyStep: "PENDING_REVIEW" }, { journeyStep: "EXPIRADO" }], /^O pedido expirou ?Veja abaixo o que fazer\./],
  ["cartao-recusado", [{ journeyStep: "PENDING_REVIEW" }, { journeyStep: "RECUSADO", cardRefused: true }], /^Cartão recusado ?Veja abaixo o que fazer\./],
  // A MESA: o titulo vem de `orderServiceTitle` ("Pronto para servir") e a
  // linha e a mesma da cozinha — nenhuma fala de entrega na mesa.
  ["mesa-pronto", [{ journeyStep: "EM_PREPARO" }, { journeyStep: "PRONTO" }], /^Pronto para servir ?Já saiu da cozinha\./, { serviceMode: "TABLE", tableLabel: "12" }],
].map(([id, sequence, expect, extra = {}, owner = false]) => ({
  id: `aviso-${id}`,
  owner,
  route: "/p/quality-tracking-token",
  ...(id === "cartao-recusado"
    ? { store: { onlinePayment: Object.freeze({ ...CARD_ONLINE_POLICY, pix: "offered" }) } }
    : {}),
  // `paymentStatus` e chave OBRIGATORIA do contrato do acompanhamento
  // (`trackedOrderResponseV1`): sem ela a tela recusa a resposta e fica em
  // "Carregando seu pedido".
  tracking: { totalCents: 3_200, displayCode: "A12", paymentStatus: null, ...extra, sequence },
  ready: "[data-screen='tracking'] .shop-order__header",
  advanceTracking: true,
  after: ".shop-notification",
  expectIn: ".shop-notification",
  expect,
  forbid: /a caminho do endereço que você informou|O pedido expirou sem resposta|Sem resposta da loja|Se algo não chegou como você pediu/,
  expectMeasured: [".shop-notification"],
}));

/**
 * OS AVISOS DE ATUALIZACAO DO ACOMPANHAMENTO (R5, varredura do A1): sem
 * conexao, leitura que falha tres vezes seguidas e link que deixou de existir.
 * Mesma regra das 2 linhas, sobre a linha de status (`OrderFreshness`).
 */
const TRACKING_FRESHNESS_STATES = [
  { id: "sem-conexao", goOffline: true, expect: /^Você está sem conexão/ },
  { id: "desatualizado", sequence: [{ journeyStep: "EM_PREPARO" }, { status: 503 }], advanceTracking: 3, expect: /^Não conseguimos atualizar agora/ },
  { id: "link-indisponivel", sequence: [{ journeyStep: "EM_PREPARO" }, { status: 404 }], advanceTracking: 1, expect: /^Este link de pedido não está disponível/ },
].map(({ id, sequence, advanceTracking, goOffline, expect }) => ({
  id: `acompanhamento-${id}`,
  route: "/p/quality-tracking-token",
  tracking: {
    totalCents: 3_200,
    displayCode: "A12",
    paymentStatus: null,
    journeyStep: "EM_PREPARO",
    ...(sequence ? { sequence } : {}),
  },
  ready: "[data-screen='tracking'] .shop-order__header",
  ...(advanceTracking ? { advanceTracking } : {}),
  ...(goOffline ? { goOffline } : {}),
  after: ".shop-order__freshness [role='status']",
  expectIn: ".shop-order__freshness [role='status']",
  expect,
  expectMeasured: [".shop-order__freshness [role='status']"],
}));

/** A filial dos estados de conta e de cupons (R5): conta, Clube e lista. */
const ACCOUNT_MESSAGE_STORE = Object.freeze({
  fulfillment: { pickup: true, delivery: false },
  capabilities: {
    coupon: true,
    addressMap: false,
    couponsList: true,
    customerLogin: true,
    customerPasswordLogin: true,
    customerOtpLogin: false,
    loyalty: true,
  },
  loyalty: { name: "Clube da Casa", pointsPerReal: 1, levels: [] },
});

/**
 * O CHECKOUT DE PAGINA UNICA COM O CARTAO NOVO PREENCHIDO E CONFIRMADO, base
 * dos estados `checkout-*-cartao` (R5): o mesmo caminho da foto da galeria
 * (1j), a 100% (a linha "Cartao pronto", M2 da revisao de UX) e a 200% (a
 * rolagem lateral do A2 e os valores partidos do m4).
 */
const CARD_CONFIRMED_CHECKOUT = Object.freeze({
  seededCart: 1,
  cardDouble: true,
  store: {
    variants: { checkout: "SINGLE" },
    capabilities: { coupon: false, addressMap: false },
    onlinePayment: CARD_ONLINE_POLICY,
    onDeliveryPayment: ONLY_CASH_AT_THE_DOOR,
  },
  ready: ".shop-orderbar__btn",
  async drive(session) {
    const scope = await openOrderSurface(session);
    await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
    await session.waitFor(".shop-co");
    await session.tapByText(".shop-pay__card", "Cartão de crédito", {
      label: "Pagar com cartao agora",
    });
    await session.waitFor(".shop-cardpay");
    await session.waitForCardForm();
    await session.typeIntoSecureField(SECURE_FIELD_IDS.cardNumber, "5031433215406351", { label: "Numero do cartao" });
    await session.typeIntoSecureField(SECURE_FIELD_IDS.expirationDate, "1130", { label: "Validade" });
    await session.typeIntoSecureField(SECURE_FIELD_IDS.securityCode, "123", { label: "CVV" });
    await session.fill(".shop-cardpay input[autocomplete='cc-name']", "CLIENTE QUALIDADE", { label: "Nome impresso no cartao" });
    await session.fill(".shop-cardpay input[inputmode='numeric']", "11144477735", { label: "CPF do titular" });
    await session.fill(".shop-cardpay input[type='email']", "cliente@exemplo.com", { label: "E-mail do pagador" });
    await session.tap(".shop-cardpay__confirm", { label: "Confirmar dados do cartao" });
  },
  after: ".shop-cardpay__confirmed",
});

const MESSAGE_STATES = [
  {
    id: "fechada-hoje",
    owner: true,
    storeClosed: true,
    status: { reason: "CLOSED_BY_SCHEDULE", nextOpenAt: "2026-08-10T21:00:00.000Z" },
    ready: ".shop-home-aviso.is-closed",
    expect: /^Fechado · abre hoje às 18:00/,
  },
  {
    id: "fechada-amanha",
    storeClosed: true,
    status: { reason: "CLOSED_BY_SCHEDULE", nextOpenAt: "2026-08-11T09:00:00.000Z" },
    ready: ".shop-home-aviso.is-closed",
    expect: /^Fechado · abre amanhã às 06:00/,
  },
  {
    id: "fechada-outro-dia",
    storeClosed: true,
    status: { reason: "CLOSED_BY_SCHEDULE", nextOpenAt: "2026-08-16T21:00:00.000Z" },
    ready: ".shop-home-aviso.is-closed",
    expect: /^Fechado · abre domingo às 18:00/,
  },
  {
    id: "pausada",
    storeClosed: true,
    status: { reason: "CLOSED_BY_PAUSE", nextOpenAt: null },
    ready: ".shop-home-aviso.is-closed",
    expect: /^Pedidos pausados agora/,
  },
  {
    id: "fechada-sem-horario",
    storeClosed: true,
    ready: ".shop-home-aviso.is-closed",
    expect: /^Fechado agora/,
  },
  {
    id: "status-velho",
    status: { staleAfter: "2026-08-10T15:00:00.000Z" },
    ready: ".shop-home-aviso.is-closed",
    expect: /^Conferindo o horário da loja/,
  },
  {
    id: "sem-pedidos",
    store: { fulfillment: { pickup: false, delivery: false } },
    ready: ".shop-home-aviso.is-closed",
    expect: /^Sem pedidos pelo site agora/,
  },
  {
    id: "mesa-nao-achada",
    owner: true,
    store: {
      fulfillment: { pickup: true, delivery: false, table: true },
      capabilities: { coupon: false, addressMap: false, table: true },
    },
    hash: `#mesa=${MESSAGE_TABLE_TOKEN}`,
    ready: ".shop-home-aviso",
    waitWhile: "Identificando",
    expect: /^Não achamos esta mesa/,
    // A nota "Leia o QR code da mesa" do seletor sai quando a mesa nao foi
    // achada: o aviso ja diz a saida (revisao de UX da R3, m4).
    forbid: /Leia o QR code da mesa/,
  },
  {
    id: "mesa-desligada",
    hash: `#mesa=${MESSAGE_TABLE_TOKEN}`,
    ready: ".shop-home-aviso",
    waitWhile: "Identificando",
    expect: /^Esta filial não aceita pedido na mesa/,
  },
  {
    id: "boas-vindas",
    owner: true,
    store: {
      capabilities: { coupon: true, addressMap: false },
      welcomeCoupon: {
        code: "BEMVINDO10",
        headline: "30% OFF no primeiro pedido",
        percentOff: 30,
        amountOffCents: null,
        minSubtotalCents: 2_000,
        endsAt: "2026-10-31T23:00:00.000Z",
        firstOrderOnly: true,
      },
    },
    // Loja 2.0 (17/11/2026): o pop-up virou a faixa "Presente da casa" no
    // inicio. A regra das duas linhas mede o texto da faixa (`.shop-gift__text`
    // na lista de mensagens); o teto de altura do painel deixou de existir.
    ready: ".shop-gift",
  },
  {
    id: "sacola-no-topo",
    owner: true,
    seededCart: 15,
    extremeMenu: true,
    ready: ".shop-card__hit",
    scrollTo: 1_600,
    after: ".shop-sticky.is-visible .shop-sticky__action.is-order",
  },
  {
    id: "cartao-fechado",
    storeClosed: true,
    ready: ".shop-card__hit",
    tap: ".shop-card:not(.shop-card--story) .shop-card__hit",
    after: ".shop-card__blocked",
    // O cartao fechado sem o vao de 56 px da v4 abaixo da explicacao
    // (revisao de UX da R3, m2): no maximo o respiro do proprio cartao.
    blockedMaxDeadPx: 16,
  },
  /*
   * OS ESTADOS QUE A REVISAO DE UX DA R3 ACHOU SEM GUARDA (M3, 03/10/2026).
   * Cada um e uma tela que nenhum percurso visita e que ja deixou passar uma
   * violacao da regra do dono.
   */
  {
    // O cupom que saiu da sacola por prazo (UX m10): o aviso nasceu de ponta
    // a ponta da tela (M1). A escolha e semeada vencida ha 6 h + 1 min, como
    // a aba que volta no dia seguinte.
    id: "cupom-vencido",
    owner: true,
    seededCart: 2,
    store: { capabilities: { coupon: true, addressMap: false } },
    init: `try { sessionStorage.setItem(${JSON.stringify(
      `shop:coupon-choice:v1:${encodeURIComponent(SLUG)}`,
    )}, ${JSON.stringify(
      JSON.stringify({
        v: 1,
        code: "QUALIDADE10",
        at: Date.parse(CLOCK_EPOCH) - 6 * 3_600_000 - 60_000,
      }),
    )}); } catch {}`,
    ready: ".shop-orderbar__btn",
    tap: ".shop-orderbar__btn",
    after: "[data-coupon-state='expired']",
  },
  {
    // Boas-vindas com TRES condicoes (titulo livre que nao fala do 1o
    // pedido): a quebra caia dentro de "vale até / 31/10" e o painel media
    // 469 px a 390 (m5). Agora a linha so vira ENTRE condicoes (a regra das
    // duas linhas vale nas duas larguras) e, a 390, cabe numa linha so e o
    // painel segue <= 460 — o aceite do m30 e "a 390x844". A 360 as tres
    // condicoes ocupam as duas linhas permitidas (medido: 465 px), e o teto
    // de altura nao se aplica ali: o que reprova a 360 e a terceira linha.
    id: "boas-vindas-tres-condicoes",
    store: {
      capabilities: { coupon: true, addressMap: false },
      welcomeCoupon: {
        code: "BEMVINDO10",
        headline: "Ganhe 10% de desconto",
        percentOff: 10,
        amountOffCents: null,
        minSubtotalCents: 4_000,
        endsAt: "2026-10-31T23:00:00.000Z",
        firstOrderOnly: true,
      },
    },
    ready: ".shop-gift",
  },
  {
    // A pagina unica com a conta exigida e o cartao escolhido (m36): a linha
    // "Entre na sua conta para pagar com cartao" com o botao "Entrar".
    id: "conta-exigida-unica",
    seededCart: 1,
    cardDouble: true,
    store: {
      variants: { checkout: "SINGLE" },
      requireCustomerAccountBeforePayment: true,
      capabilities: {
        coupon: false,
        addressMap: false,
        customerLogin: true,
        customerPasswordLogin: true,
      },
      captcha: { provider: "turnstile", siteKey: "quality-turnstile-site-key" },
      onlinePayment: CARD_ONLINE_POLICY,
      onDeliveryPayment: ONLY_CASH_AT_THE_DOOR,
    },
    ready: ".shop-orderbar__btn",
    async drive(session) {
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await session.tapByText(".shop-pay__card", "Cartão de crédito", {
        label: "Pagar com cartao agora",
      });
    },
    after: ".shop-co__signin-card",
  },
  {
    // O BANNER DA LOJA DESIGN (correcoes da R4; revisao de UX da R4, m5): a
    // chamada, o titulo e o subtitulo que a aba usa no portao do painel (1, 2
    // e 2 linhas no celular), medidos campo a campo pela regra das duas
    // linhas. O banner leva a um produto, entao e um `<button>` — composto
    // por desenho para as regras dos botoes, nunca para a das mensagens.
    id: "vitrine-banner",
    owner: true,
    store: {
      banners: [
        {
          id: "quality-banner",
          eyebrow: "CUPOM BEMVINDO10",
          title: "30% OFF no primeiro pedido",
          subtitle: "Use BEMVINDO10 em pedidos a partir de R$ 20",
          imageUrl: null,
          gradientKey: "ember",
          emoji: null,
          targetKind: "PRODUCT",
          targetRef: "prod-simples",
        },
      ],
    },
    ready: ".shop-banner__copy > strong",
    expectIn: ".shop-banner__copy",
    expect: /^CUPOM BEMVINDO10 ?30% OFF no primeiro pedido ?Use BEMVINDO10/,
    expectMeasured: [
      ".shop-banner__eyebrow",
      ".shop-banner__copy > strong",
      ".shop-banner__copy > span:not(.shop-banner__eyebrow):not(.shop-banner__offer)",
    ],
  },
  {
    // O CLUBE COM O TEXTO PADRAO (correcoes da R4; revisao de UX da R4, M3):
    // o padrao antigo dava 3 linhas a 360 px e a aba mandava o dono encurtar
    // um texto que ele nunca escreveu. O teaser mora depois da terceira
    // secao do cardapio, por isso o estado monta quatro categorias.
    id: "clube-padrao",
    owner: true,
    menu: () => ({
      categories: [0, 1].flatMap((round) =>
        MENU_FIXTURE.categories.map((category) => ({
          ...category,
          id: `${category.id}-${round}`,
          name: `${category.name} ${round + 1}`,
          items: category.items.map((item) => ({ ...item, id: `${item.id}-${round}` })),
        })),
      ),
    }),
    store: {
      capabilities: { coupon: false, addressMap: false, loyalty: true },
      loyalty: { name: "Clube da Casa", pointsPerReal: 1, levels: [{ name: "Bronze", minPoints: 0 }] },
    },
    ready: ".shop-club-teaser__description",
    scrollToSelector: ".shop-club-teaser",
    expectIn: ".shop-club-teaser__description",
    expect: /^Peça e troque seus pontos por recompensas\.$/,
    expectMeasured: [".shop-club-teaser__description"],
  },
  {
    // Produto SEM FOTO no cartao de lista (M2, os "bugs nas imagens" do
    // dono): o coracao cobria o disco das iniciais e a letra-fantasma vazava
    // da foto. A sonda `thumbs` mede os dois em todo cartao de lista visivel.
    id: "fotos-reserva",
    owner: true,
    ready: ".shop-card__hit",
    scrollToSelector: ".shop-card:not(.shop-card--story)",
    thumbs: true,
  },
  {
    // O ACOMPANHAMENTO DO CARTAO RECUSADO (onda R4, contrato k2; revisao de
    // pagamento da R3, N4): o pedido cuja resposta 402 se perdeu abria o
    // acompanhamento com "A loja nao pode aceitar", o motivo do ticket e "O
    // prazo de pagamento terminou" — tres frases, e duas falsas. Agora: o
    // titulo "Cartao recusado", uma frase de corpo e a saida "Pedir de novo"
    // (os itens estao no historico deste aparelho, semeado abaixo; a filial
    // recebe Pix, entao a frase o oferece). O dublê so diz `CARD_REFUSED` a
    // quem manda `paymentView=v2`: sem o parametro a tela cairia no texto
    // velho, e o `expect`/`forbid` reprovam.
    //
    // CORRECOES DA R4 (revisao de UX da R4): o total e o codigo sao os de um
    // pedido de verdade (m3: a captura que o dono olha mostrava "R$ 0,00" e
    // "Pedido enviado"); o pedido morto nao oferece copiar, compartilhar,
    // guardar o link nem cancelar (m4); e a saida e "Pedir de novo", que
    // existe com e sem Pix (M2).
    id: "acompanhamento-cartao-recusado",
    owner: true,
    route: "/p/quality-tracking-token",
    store: {
      onlinePayment: Object.freeze({ ...CARD_ONLINE_POLICY, pix: "offered" }),
    },
    tracking: REFUSED_TRACKING,
    init: REFUSED_ORDER_HISTORY,
    ready: "[data-screen='tracking'] .shop-order__ending",
    after: "[data-screen='tracking'] .shop-order__footer .shop-order__cta",
    expectIn: "[data-screen='tracking'] .shop-order__ending",
    expect: /^Cartão recusado ?Nada foi cobrado\. Peça de novo com Pix ou outro cartão\.$/,
    expectCta: /^Pedir de novo$/,
    expectHeader: /Pedido #A12/,
    forbid: /prazo de pagamento terminou|A loja não pôde aceitar|R\$ 0,00|Copiar link do pedido|Compartilhar pedido|Guarde este link|Cancelar pedido/,
  },
  {
    // A FILIAL SEM PIX ONLINE (revisao de UX da R4, M2): a frase prometia Pix
    // a quem nao o recebe e a unica saida era o link pequeno "Fazer outro
    // pedido". Agora a frase so fala do cartao e a saida grande e "Pedir de
    // novo" — nada na tela diz Pix.
    id: "acompanhamento-recusado-sem-pix",
    owner: true,
    route: "/p/quality-tracking-token",
    store: { onlinePayment: CARD_ONLINE_POLICY },
    tracking: REFUSED_TRACKING,
    init: REFUSED_ORDER_HISTORY,
    ready: "[data-screen='tracking'] .shop-order__ending",
    after: "[data-screen='tracking'] .shop-order__footer .shop-order__cta",
    expectIn: "[data-screen='tracking'] .shop-order__ending",
    expect: /^Cartão recusado ?Nada foi cobrado\. Peça de novo com outro cartão\.$/,
    expectCta: /^Pedir de novo$/,
    forbid: /Pix|prazo de pagamento terminou|A loja não pôde aceitar|R\$ 0,00|Copiar link do pedido|Compartilhar pedido|Guarde este link|Cancelar pedido/,
  },
  {
    // "NADA FOI COBRADO" SO QUANDO E VERDADE (N1 da revisao de pagamento da
    // R5): o ticket PAGO que expira ganha a devolucao, e o corpo do desfecho
    // dizia "Nada foi cobrado" com o bloco de pagamento, logo abaixo, falando
    // em devolucao. Agora o corpo aponta para o bloco, em ate 2 linhas.
    id: "acompanhamento-expirado-pago",
    owner: true,
    route: "/p/quality-tracking-token",
    tracking: { journeyStep: "EXPIRADO", paymentStatus: "REFUND_PENDING", totalCents: 3_200, displayCode: "A12" },
    ready: "[data-screen='tracking'] .shop-order__ending",
    expectIn: "[data-screen='tracking'] .shop-order__ending",
    expect: /^O pedido expirou ?O valor pago volta pela mesma forma\. Veja abaixo\.$/,
    forbid: /Nada foi cobrado|sem cobrança/i,
  },
  {
    // O mesmo desfecho quando a tela NAO sabe (`PENDING`: o Pix pode ter saido
    // do banco agora): a frase nao afirma cobranca nenhuma, nem a nega.
    id: "acompanhamento-recusado-cobranca-incerta",
    route: "/p/quality-tracking-token",
    tracking: { journeyStep: "RECUSADO", paymentStatus: "PENDING", totalCents: 3_200, displayCode: "A12" },
    ready: "[data-screen='tracking'] .shop-order__ending",
    expectIn: "[data-screen='tracking'] .shop-order__ending",
    expect: /^A loja não pôde aceitar ?Se houve cobrança, o valor volta\. Veja abaixo\.$/,
    forbid: /Nada foi cobrado|sem cobrança/i,
  },
  {
    // O BLOCO DE PAGAMENTO DO PEDIDO PAGO QUE NAO SEGUE (09/10/2026): dizia
    // "Pagamento confirmado. A loja ja foi avisada." num pedido recusado. A
    // recusa abre a devolucao na mesma transacao; o bloco diz isso.
    id: "acompanhamento-recusado-pago",
    route: "/p/quality-tracking-token",
    tracking: { journeyStep: "RECUSADO", paymentStatus: "PAID", totalCents: 3_200, displayCode: "A12" },
    ready: "[data-screen='tracking'] .shop-order__ending",
    expectIn: "[data-screen='tracking'] .shop-pix[role='note']",
    expect: /^Pagamento do pedido ?Há uma devolução pendente deste pagamento\. Acompanhe por aqui\.$/,
    forbid: /Pagamento confirmado|A loja já foi avisada|Nada foi cobrado/,
  },
  {
    // O mesmo no cancelado: sem devolucao aberta pelo cancelamento, ela passa
    // pela loja, e o bloco manda falar com ela.
    id: "acompanhamento-cancelado-pago",
    route: "/p/quality-tracking-token",
    tracking: { journeyStep: "CANCELADO", paymentStatus: "PAID", totalCents: 3_200, displayCode: "A12" },
    ready: "[data-screen='tracking'] .shop-order__ending",
    expectIn: "[data-screen='tracking'] .shop-pix[role='note']",
    expect: /^Pagamento do pedido ?Pagamento recebido\. Fale com o restaurante para a devolução\.$/,
    forbid: /Pagamento confirmado|A loja já foi avisada/,
  },
  /*
   * AS TELAS QUE A GALERIA FINAL ACHOU SEM GUARDA (onda R5, achados A1-A5 de
   * 03/10/2026). Nenhum percurso do gate passava por elas, e por isso o gate
   * seguia verde com um aviso de 3 linhas no ar.
   */
  ...TRACKING_NOTICE_STATES,
  ...TRACKING_FRESHNESS_STATES,
  {
    // A CONTA COM O CLUBE FORA DO AR (A3 e A5): o "Tentar novamente" era um
    // `<button>` sem classe (caixa clara do navegador no tema escuro) e as
    // linhas da conta mediam 0 px — elas sao linhas de lista, medidas contra
    // o cartao que as veste (regra 3 da sonda).
    id: "conta-clube-fora",
    owner: true,
    route: "/conta",
    store: ACCOUNT_MESSAGE_STORE,
    init: `(${messageAccountDouble.toString()})(${JSON.stringify({ signedIn: true, loyalty: "fail" })});`,
    ready: ".shop-club [role='alert']",
    after: ".shop-club__retry",
    expectIn: ".shop-club [role='alert']",
    expect: /^Não foi possível consultar seu Clube/,
    expectMeasured: [".shop-club [role='alert']"],
    // A ultima linha nao tem divisor (nem caixa nenhuma): a regra 3 so mede
    // as que tem.
    expectButtons: [".shop-club__retry", ".shop-account__row:not(:last-child)"],
  },
  {
    // O CODIGO DO CUPOM NA TELA CUPONS (A4): o "PUBLIC15" com a seta ficava a
    // 4 px da borda do botao; a regra pede 8.
    id: "cupons-codigo",
    owner: true,
    route: "/cupons",
    store: ACCOUNT_MESSAGE_STORE,
    init: `(${messageAccountDouble.toString()})(${JSON.stringify({ signedIn: false, loyalty: "fail" })});`,
    ready: ".shop-coupons__details-toggle",
    expectIn: ".shop-coupons__details-toggle",
    expect: /^PUBLIC15$/,
    expectButtons: [".shop-coupons__details-toggle"],
  },
  {
    // O MESMO CUPOM COM O TEXTO A 200% (revisao de UX da R5, M1): a 360 px a
    // pagina rolava para o lado (370 px em 345) por causa do "Aplicar"; a 390
    // o cartao cortava o "Aplicar" (so o "A" aparecia); e o "PUBLIC15" saia
    // uma letra por linha. Tres provas: nada rola para o lado, nenhum botao do
    // cupom fica cortado (`wholeControls`) e o codigo fica numa linha so
    // (`unbrokenText`). Roda a 360 claro e 390 escuro: as duas falhas.
    id: "cupons-codigo-200",
    textScale: 2,
    route: "/cupons",
    store: ACCOUNT_MESSAGE_STORE,
    init: `(${messageAccountDouble.toString()})(${JSON.stringify({ signedIn: false, loyalty: "fail" })});`,
    ready: ".shop-coupons__details-toggle",
    expectIn: ".shop-coupons__details-toggle",
    expect: /^PUBLIC15$/,
    noHorizontalScroll: true,
    wholeControls: [".shop-coupons__actions button"],
    unbrokenText: [".shop-coupons__details-toggle code"],
  },
  {
    // O CARTAO NOVO CONFIRMADO A 100% (revisao de UX da R5, M2): a linha de
    // status "Cartao pronto para confirmar" tinha 3 linhas a 360 px (titulo em
    // 2 + o titular) — e estava no ar. Ninguem via: os percursos de cartao
    // rodam a 390 e o estado abaixo roda a 200%, onde a regra nao vale.
    id: "checkout-100-cartao",
    ...CARD_CONFIRMED_CHECKOUT,
    expectIn: ".shop-cardpay__confirmed",
    expect: /Cartão pronto(?! para)/,
    expectMeasured: [".shop-cardpay__confirmed"],
  },
  {
    // O CHECKOUT DE PAGINA UNICA A 200% COM O CARTAO ONLINE (A2): a linha do
    // item no resumo (preco sem quebra) empurrava a pagina para 409 px numa
    // tela de 390 — rolagem para o lado. O "bloco do topo" do diagnostico da
    // galeria e o campo-isca (`.shop-honeypot`): o pai o corta, ele aparece na
    // lista de quem passa da borda, mas nunca rolou nada. A regra das
    // duas linhas nao vale a 200% (quebrar mais e o certo), mas a pagina nao
    // pode rolar para o lado nunca: `noHorizontalScroll`. O cartao e
    // preenchido e confirmado, como na foto da galeria (1j, texto 200%).
    // Desde a revisao de UX da R5 (m4) tambem os valores: "R$ 32,0/0",
    // "R$ 0/,00" e "Tot/al" partiam no meio. Dinheiro numa linha so
    // (`unbrokenText`, o total inclusive: digitos do ticker) e rotulo sem
    // palavra partida (`wholeWords`).
    id: "checkout-200-cartao",
    textScale: 2,
    ...CARD_CONFIRMED_CHECKOUT,
    expectIn: ".shop-checkout-receipt",
    expect: /Sanduiche Simples/,
    noHorizontalScroll: true,
    unbrokenText: [".shop-co__row > strong", ".shop-co__row.is-total output", ".shop-checkout-receipt__line strong"],
    wholeWords: [".shop-co__row > span"],
  },
  {
    // O SELO "PAGAMENTO APROVADO" A 200% (revisao de UX da R5, m3): na linha
    // de baixo ele herdava o recuo do titulo e "Pagamento" partia no meio
    // ("Pagame/nto aprovad/o"). Pode quebrar entre as palavras, nunca dentro.
    id: "selo-pago-200",
    textScale: 2,
    route: "/p/quality-tracking-token",
    tracking: { totalCents: 3_200, displayCode: "A12", paymentStatus: "PAID", journeyStep: "PENDING_REVIEW" },
    ready: "[data-screen='tracking'] .shop-order__paid",
    expectIn: "[data-screen='tracking'] .shop-order__paid",
    expect: /^Pagamento aprovado/,
    noHorizontalScroll: true,
    wholeWords: [".shop-order__paid"],
  },
];


/**
 * A CONTA DUBLADA DOS ESTADOS (R5), injetada DEPOIS do ambiente deterministico
 * embrulhando o `fetch` que ele ja dublou — o mesmo desenho do servidor de
 * contas de `check-menu-coupon-journey.mjs`, reduzido ao que a Conta e a tela
 * Cupons leem: `GET /me`, `/me/orders`, `/me/loyalty` (fora do ar quando
 * `loyalty: "fail"`) e a lista de cupons. Viaja por `toString()`: tudo vem de
 * `spec`.
 */
function messageAccountDouble(spec) {
  const inner = globalThis.fetch;
  const token = "quality-account-session-token-000000000001";
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  if (spec.signedIn) {
    try {
      sessionStorage.setItem("shop:account-session:v1:quality-storefront", token);
    } catch {
      /* sem armazenamento a sessao nao restaura, e o estado reprova pelo `ready` */
    }
  }
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (!url.pathname.includes("/public/v1/")) return inner(input, init);
    const method = String(init.method || "GET").toUpperCase();
    const path = url.pathname.slice(url.pathname.indexOf("/public/v1/"));
    if (method === "GET" && /\/me$/.test(path)) {
      return json({
        customerContextRef: "account:v1:00000000-0000-4000-8000-0000000c0ffe",
        name: "Luiz Teste",
        phoneMasked: "(11) 9****-4321",
        since: "2026-10-01T18:24:14.000Z",
        preferredBranchSlug: null,
        loyalty: null,
        addresses: [],
        phone: "+5511987654321",
        hasPassword: true,
        recoveryEmailVerified: true,
        recoveryEmailMasked: "l***@exemplo.com",
        marketingOptIn: false,
      });
    }
    if (method === "GET" && /\/me\/orders$/.test(path)) return json({ orders: [] });
    if (method === "GET" && /\/me\/loyalty$/.test(path)) {
      return json({ code: "QUALITY_CLUB_DOWN", message: "Clube fora do ar (estado declarado)." }, 503);
    }
    if (method === "GET" && /\/coupons$/.test(path)) {
      return json({
        coupons: [
          {
            code: "PUBLIC15",
            headline: "15% na loja",
            description: "Vale em qualquer pedido pelo site.",
            type: "PERCENT",
            percentOff: 15,
            amountOffCents: null,
            minSubtotalCents: 0,
            appliesToPickup: true,
            appliesToDelivery: true,
            endsAt: null,
            isWelcome: false,
            firstOrderOnly: false,
          },
        ],
      });
    }
    return inner(input, init);
  };
}

/**
 * Cada estado numa aba propria, com o mesmo ambiente determinista dos
 * percursos. Mede com `messageLinesProbe` (as tres regras) e, por estado, o
 * que so ali faz sentido: a manchete esperada (prova de que o estado e o que
 * diz ser), a altura do pop-up e a sacola do topo longe da borda da tela.
 */
async function auditMessageStates({ browserHttpUrl, previewUrl }) {
  const results = [];
  for (const state of MESSAGE_STATES) {
    for (const viewport of MESSAGE_VIEWPORTS) {
      for (const colorScheme of ["light", "dark"]) {
        if (
          !state.owner &&
          !(
            (viewport.width === 360 && colorScheme === "light") ||
            (viewport.width === 390 && colorScheme === "dark")
          )
        ) {
          continue;
        }
        results.push(
          await auditMessageState({
            browserHttpUrl,
            previewUrl,
            state,
            viewport,
            colorScheme,
          }),
        );
      }
    }
  }
  return results;
}

async function auditMessageState({
  browserHttpUrl,
  previewUrl,
  state,
  viewport,
  colorScheme,
}) {
  const label = `${state.id}@${viewport.width}-${colorScheme}`;
  const violations = [];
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
    await cdp.send("Network.setBlockedURLs", {
      urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-color-scheme", value: colorScheme },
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
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: deterministicEnvironmentSource({
        epoch: CLOCK_EPOCH,
        slug: SLUG,
        seededCart: state.seededCart ?? null,
        // `menu`: o estado que precisa de outro cardapio (o Clube mora depois
        // da terceira secao) monta o dele; funcao porque o fixture nasce
        // depois desta lista no arquivo.
        menu: state.menu ? state.menu() : state.extremeMenu ? EXTREME_MENU_FIXTURE : MENU_FIXTURE,
        store: { ...STORE_FIXTURE, ...(state.store ?? {}) },
        storeClosed: Boolean(state.storeClosed),
        status: state.status ?? null,
        quote: QUOTE_FIXTURE,
        publicLink: false,
        // O texto a 200% (R5, A2): o mesmo interruptor do PUB-03 `text-200`.
        textScale: state.textScale ?? 1,
        ...(state.tracking ? { tracking: state.tracking } : {}),
      }),
    });
    // Semente de armazenamento do estado (o cupom escolhido ha 6 h + 1 min),
    // DEPOIS do ambiente deterministico: ele limpa o localStorage, nao a aba.
    if (state.init) {
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: state.init,
      });
    }
    // O cartao online escolhido no fechamento carrega o SDK do provedor: o
    // dublê inteiro responde por ele (o estado da conta exigida, m36).
    await installProviderDouble(cdp, {
      fullDevice: Boolean(state.cardDouble),
      onlyDeviceProfile: !state.cardDouble,
    });
    await cdp.send("Page.navigate", {
      url: `${previewUrl}/pedir/${SLUG}${state.route ?? ""}${state.hash ?? ""}`,
    });
    await waitForCondition(
      cdp,
      (selector) => {
        const element = document.querySelector(selector);
        return Boolean(element) && element.getBoundingClientRect().height > 0;
      },
      state.ready,
      15_000,
      `estado ${label}`,
    );
    await waitForStableStructure(cdp, 5_000);
    // A mesa nasce "Identificando…" e so depois diz o desfecho. Sem desfecho
    // em 6 s o aviso fica como esta — e o `expect` abaixo reprova (foi assim
    // que a filial sem mesa apareceu presa em "Identificando a mesa…").
    if (state.waitWhile) {
      await waitForCondition(
        cdp,
        (needle) => !(document.querySelector(".shop-home-aviso")?.textContent ?? "").includes(needle),
        state.waitWhile,
        6_000,
        `estado ${label} (desfecho)`,
      ).catch(() => null);
    }
    if (state.scrollTo) {
      await evaluate(cdp, (top) => {
        globalThis.scrollTo({ top, left: 0, behavior: "instant" });
        return true;
      }, state.scrollTo);
    }
    if (state.scrollToSelector) {
      await evaluate(cdp, (selector) => {
        document
          .querySelector(selector)
          ?.scrollIntoView({ block: "center", behavior: "instant" });
        return true;
      }, state.scrollToSelector);
    }
    // O PEDIDO ANDA COM A TELA ABERTA (R5, A1): o dublê passa a responder a
    // etapa seguinte e a tela le de novo — pelo mesmo caminho de quem volta a
    // aba (`visibilitychange`), sem o ciclo de 25 s que o ambiente
    // deterministico nao agenda. Escondida e mostrada em dois quadros, para o
    // React assentar cada uma.
    // `advanceTracking` e quantas vezes a aba volta (3 = tres leituras: o
    // limite de falhas seguidas que vira "nao conseguimos atualizar agora").
    for (let round = 0; round < Number(state.advanceTracking ?? 0); round += 1) {
      await evaluate(cdp, () => {
        globalThis.__menuGate.trackingAdvanced = true;
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        return true;
      });
      await settleFrames(cdp);
      await evaluate(cdp, () => {
        delete document.visibilityState;
        document.dispatchEvent(new Event("visibilitychange"));
        return document.visibilityState;
      });
      await waitForStableStructure(cdp, 2_000);
    }
    // A CONEXAO CAI COM A TELA ABERTA (R5): o mesmo evento do navegador.
    if (state.goOffline) {
      await evaluate(cdp, () => globalThis.dispatchEvent(new Event("offline")));
    }
    if (state.tap) await tapElement(cdp, state.tap, 0);
    // Estado que so existe depois de um caminho curto (a sacola, o fechamento,
    // o cartao escolhido): o mesmo harness dos percursos, com teste de ponto.
    if (state.drive) {
      await state.drive(
        createSession({ cdp, viewport, journey: { id: `estado-${state.id}` } }),
      );
    }
    if (state.after) {
      await waitForCondition(
        cdp,
        (selector) => {
          const element = document.querySelector(selector);
          return Boolean(element) && element.getBoundingClientRect().height > 0;
        },
        state.after,
        8_000,
        `estado ${label} (depois)`,
      );
    }
    await waitForStableStructure(cdp, 3_000);
    await settleFrames(cdp);
    // A regra das duas linhas vale com o texto em 100% (`messageRuleApplies`);
    // a 200% quebrar mais e o certo, e o estado mede outra coisa (a rolagem
    // lateral, abaixo).
    const probe = messageRuleApplies(viewport, state.textScale)
      ? await evaluateWithArgument(cdp, messageLinesProbe, { surface: label })
      : { violations: [], measured: [] };
    violations.push(...probe.violations);
    const facts = await evaluate(cdp, () => {
      const notice = document.querySelector(".shop-home-aviso");
      const panel = document.querySelector(
        ".shop-sheet:has(.shop-welcome) .shop-sheet__panel",
      );
      const bag = document.querySelector(
        ".shop-sticky.is-visible .shop-sticky__action.is-order",
      );
      const bagRect = bag?.getBoundingClientRect();
      const count = bag?.querySelector("b");
      const countRect = count?.getBoundingClientRect();
      // O vao abaixo da explicacao do cartao fechado (UX R3, m2): do fim do
      // texto (sem o padding de baixo) ao fim do cartao.
      const blocked = document.querySelector(".shop-card__blocked");
      const blockedRect = blocked?.getBoundingClientRect();
      const blockedCard = blocked?.closest(".shop-card")?.getBoundingClientRect();
      // O produto sem foto nos cartoes de lista visiveis (UX R3, M2): o
      // coracao nao cobre o disco das iniciais, e o fantasma fica dentro da foto.
      const overlap = (a, b) =>
        Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
        Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      const thumbs = [
        ...document.querySelectorAll(
          ".shop-grid:not(.shop-grid--rail) .shop-card:not(.shop-card--story)",
        ),
      ]
        .filter((card) => {
          const rect = card.getBoundingClientRect();
          return rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
        })
        .map((card) => {
          const thumb = card.querySelector(".shop-card__thumb.is-fallback")?.getBoundingClientRect();
          const disc = card.querySelector(".shop-card__disc")?.getBoundingClientRect();
          const ghost = card.querySelector(".shop-card__ghost");
          const save = card.querySelector(".shop-card__save")?.getBoundingClientRect();
          if (!thumb || !disc) return null;
          // O que o fantasma PINTA: o retangulo dele cortado pelo `overflow`
          // da foto (quando a foto e o bloco de contencao, ela o corta).
          const ghostRect = ghost?.getBoundingClientRect();
          const clipped = ghostRect
            ? getComputedStyle(ghost.closest(".shop-card__thumb")).position !== "static"
            : true;
          return {
            name: card.querySelector(".shop-card__name")?.textContent?.slice(0, 24) ?? "",
            heartOverDiscPx2: save ? Math.round(overlap(save, disc)) : 0,
            ghostOutsidePx: ghostRect && !clipped
              ? Math.round(
                  Math.max(0, ghostRect.right - thumb.right) +
                    Math.max(0, ghostRect.bottom - thumb.bottom),
                )
              : 0,
          };
        })
        .filter(Boolean);
      return {
        notice: notice?.textContent?.replace(/\s+/g, " ").trim() ?? null,
        page: document.body.textContent?.replace(/\s+/g, " ") ?? "",
        blockedDeadPx:
          blocked && blockedRect && blockedCard
            ? Math.round(
                blockedCard.bottom -
                  (blockedRect.bottom -
                    Number.parseFloat(getComputedStyle(blocked).paddingBottom)),
              )
            : null,
        thumbs,
        panelHeight: panel ? Math.round(panel.getBoundingClientRect().height) : null,
        bag: bagRect
          ? {
              left: Math.round(bagRect.left),
              right: Math.round(innerWidth - bagRect.right),
              top: Math.round(bagRect.top),
              width: Math.round(bagRect.width),
              height: Math.round(bagRect.height),
              countInside: Boolean(
                countRect &&
                  countRect.left >= bagRect.left + 4 &&
                  countRect.right <= bagRect.right - 4,
              ),
              countRightInset: countRect
                ? Math.round(bagRect.right - countRect.right)
                : null,
            }
          : null,
      };
    });
    // O texto que prova o estado: o aviso da home, ou o bloco que o estado
    // nomeia em `expectIn` (o desfecho do acompanhamento, R4).
    const stateText = state.expectIn
      ? await evaluateWithArgument(
          cdp,
          ({ selector }) =>
            document.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? null,
          { selector: state.expectIn },
        )
      : facts.notice;
    if (state.expect && !state.expect.test(stateText ?? "")) {
      violations.push(
        `${label}: o aviso nao e o do estado (${JSON.stringify(stateText)})`,
      );
    }
    // O QUE O ESTADO EXISTE PARA MEDIR FOI MEDIDO (correcoes da R4): uma
    // sonda que nao achou o campo passaria com zero violacoes — foi assim que
    // a regra do banner ficou anos sem medir nada.
    for (const selector of state.expectMeasured ?? []) {
      const head = await evaluate(
        cdp,
        (candidate) =>
          document.querySelector(candidate)?.textContent?.replace(/\s+/g, " ").trim().slice(0, 24) ?? null,
        selector,
      );
      const entry = head
        ? probe.measured.find((item) => item.kind === "message" && item.element.includes(`"${head}`))
        : null;
      if (!entry) {
        violations.push(`${label}: a regra das duas linhas nao mediu ${selector} (${JSON.stringify(head)})`);
      }
    }
    // OS BOTOES QUE O ESTADO EXISTE PARA MEDIR FORAM MEDIDOS (R5): a regra 3
    // (texto a >= 8 px da borda, alvo de 44 px) so vale para botao com caixa.
    // Sem esta prova, um botao que perdesse a caixa (o "Tentar novamente" sem
    // classe, A3) sairia da medicao e o estado seguiria verde.
    for (const selector of state.expectButtons ?? []) {
      const heads = await evaluate(
        cdp,
        (candidate) =>
          [...document.querySelectorAll(candidate)]
            .filter((element) => element.getBoundingClientRect().height > 0)
            .map((element) => element.textContent?.replace(/\s+/g, " ").trim().slice(0, 24) ?? ""),
        selector,
      );
      if (heads.length === 0) {
        violations.push(`${label}: nenhum ${selector} na tela para a regra dos botoes`);
      }
      for (const head of heads) {
        if (!probe.measured.some((item) => item.kind === "button" && item.element.includes(`"${head}`))) {
          violations.push(`${label}: a regra dos botoes nao mediu ${selector} (${JSON.stringify(head)})`);
        }
      }
    }
    // SEM ROLAGEM PARA O LADO (R5, A2): a pagina inteira cabe na largura da
    // tela, com os culpados nomeados quando nao cabe.
    if (state.noHorizontalScroll) {
      const reflow = await evaluate(cdp, () => {
        const root = document.documentElement;
        const offenders = [...document.querySelectorAll("body *")]
          .map((element) => ({ element, rect: element.getBoundingClientRect() }))
          .filter(({ rect }) => rect.width > 0 && rect.height > 0 && (rect.right > innerWidth + 1 || rect.left < -1))
          .slice(0, 6)
          // Diagnostico, nao veredito: quem passa da borda (com tipo, nome,
          // pai e opacidade) — um controle invisivel cortado pelo pai nao rola
          // a pagina, e o veredito acima e so a rolagem.
          .map(({ element, rect }) => {
            const style = getComputedStyle(element);
            const name = element.getAttribute("type") ? ` type=${element.getAttribute("type")}` : "";
            const parent = element.parentElement ? [...element.parentElement.classList].slice(0, 1).join(".") : "";
            return `<${element.tagName.toLowerCase()}${name}.${[...element.classList].slice(0, 2).join(".")}> pai .${parent} opacidade ${style.opacity} [${Math.round(rect.left)}, ${Math.round(rect.right)}]`;
          });
        return { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth, offenders };
      });
      facts.reflow = reflow;
      if (reflow.scrollWidth - reflow.clientWidth > 1) {
        violations.push(
          `${label}: a pagina rola para o lado (${reflow.scrollWidth} px em ${reflow.clientWidth}): ${reflow.offenders.join("; ")}`,
        );
      }
    }
    // O TEXTO INTEIRO E O CONTROLE INTEIRO (revisao de UX da R5, M1, m3, m4):
    // `wholeControls` (nenhum botao cortado pela caixa que o veste nem pela
    // tela), `unbrokenText` (o codigo e o dinheiro numa linha so) e
    // `wholeWords` (pode quebrar entre palavras, nunca dentro de uma). Valem a
    // 200%, onde a regra das duas linhas nao vale e e exatamente ali que o
    // texto se espremia.
    if (state.wholeControls || state.unbrokenText || state.wholeWords) {
      const integrity = await evaluateWithArgument(cdp, textIntegrityProbe, {
        whole: state.wholeControls ?? [],
        unbroken: state.unbrokenText ?? [],
        words: state.wholeWords ?? [],
      });
      facts.integrity = integrity.measured;
      for (const problem of integrity.problems) violations.push(`${label}: ${problem}`);
    }
    // A SAIDA E O CABECALHO DO ESTADO (correcoes da R4): o botao grande do
    // rodape diz o que faz ("Pedir de novo", com e sem Pix) e o cabecalho e o
    // do pedido semeado — sem isso a captura do dono podia mostrar outra saida
    // ou "Pedido enviado" e o estado seguir verde.
    if (state.expectCta || state.expectHeader) {
      const shown = await evaluate(cdp, () => ({
        cta:
          document
            .querySelector("[data-screen='tracking'] .shop-order__footer .shop-order__cta")
            ?.textContent?.replace(/\s+/g, " ")
            .trim() ?? null,
        header:
          document
            .querySelector("[data-screen='tracking'] .shop-order__heading")
            ?.textContent?.replace(/\s+/g, " ")
            .trim() ?? null,
      }));
      if (state.expectCta && !state.expectCta.test(shown.cta ?? "")) {
        violations.push(`${label}: a saida do rodape e ${JSON.stringify(shown.cta)}`);
      }
      if (state.expectHeader && !state.expectHeader.test(shown.header ?? "")) {
        violations.push(`${label}: o cabecalho e ${JSON.stringify(shown.header)}`);
      }
    }
    if (
      state.panelMaxPx &&
      (!state.panelMaxAtWidth || viewport.width === state.panelMaxAtWidth) &&
      facts.panelHeight > state.panelMaxPx
    ) {
      violations.push(
        `${label}: pop-up com ${facts.panelHeight} px (maximo ${state.panelMaxPx})`,
      );
    }
    if (state.forbid && state.forbid.test(facts.page)) {
      violations.push(`${label}: a tela ainda diz ${state.forbid}`);
    }
    // O texto inteiro da pagina so serve a checagem acima: fora do recibo.
    delete facts.page;
    if (
      state.blockedMaxDeadPx !== undefined &&
      (facts.blockedDeadPx === null || facts.blockedDeadPx > state.blockedMaxDeadPx)
    ) {
      violations.push(
        `${label}: cartao fechado com ${facts.blockedDeadPx} px vazios abaixo da explicacao (maximo ${state.blockedMaxDeadPx})`,
      );
    }
    if (state.thumbs) {
      if (facts.thumbs.length === 0) {
        violations.push(`${label}: nenhum cartao de lista sem foto visivel para medir`);
      }
      for (const thumb of facts.thumbs) {
        if (thumb.heartOverDiscPx2 > 0) {
          violations.push(
            `${label}: o coracao cobre ${thumb.heartOverDiscPx2} px2 do disco das iniciais (${thumb.name})`,
          );
        }
        if (thumb.ghostOutsidePx > 0) {
          violations.push(
            `${label}: a letra-fantasma vaza ${thumb.ghostOutsidePx} px da foto (${thumb.name})`,
          );
        }
      }
    }
    if (state.id === "sacola-no-topo") {
      if (!facts.bag) {
        violations.push(`${label}: a sacola do topo nao apareceu`);
      } else {
        if (facts.bag.right < 12) {
          violations.push(
            `${label}: sacola do topo a ${facts.bag.right} px da borda da tela (minimo 12)`,
          );
        }
        if (!facts.bag.countInside || facts.bag.countRightInset < 8) {
          violations.push(
            `${label}: o numero da sacola encosta na borda da pilula (${facts.bag.countRightInset} px)`,
          );
        }
      }
    }
    let shot = null;
    if (messageShotsDirectory) {
      await mkdir(messageShotsDirectory, { recursive: true });
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      shot = `${state.id}-${viewport.width}-${colorScheme === "light" ? "claro" : "escuro"}.png`;
      await writeFile(join(messageShotsDirectory, shot), Buffer.from(data, "base64"));
    }
    return {
      state: state.id,
      viewport: viewport.name,
      colorScheme,
      facts,
      measured: probe.measured,
      shot,
      violations,
    };
  } catch (error) {
    violations.push(
      `${label}: estado interrompido: ${error instanceof Error ? error.message.slice(0, 400) : String(error)}`,
    );
    return { state: state.id, viewport: viewport.name, colorScheme, violations };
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
const PUB03_BUDGET = Object.freeze({
  largestContentfulPaintMs: 2_500,
  interactionToNextPaintMs: 200,
  cumulativeLayoutShift: 0.1,
});

/**
 * INP POR MEDIANA DE RODADAS — escrito depois de o gate REPROVAR POR SORTEIO
 * duas vezes seguidas, em 02/09/2026, sem uma linha do produto ter mudado.
 *
 * O flagrante: duas execucoes completas na mesma maquina, mesmo artefato,
 * mesmo Chromium. Na primeira, `mobile-390-light` mediu INP 304 ms (e os
 * outros onze cenarios entre 56 e 192); na segunda, `mobile-390-light` mediu
 * 72 e quem deu 304 foi `mobile-320-extreme-100-items-cart-8` (144 na
 * rodada anterior). O mesmo numero, 304, migrando de cenario, e um retrato da
 * MAQUINA — um processo vizinho roubando a CPU no instante do toque — e nao
 * do produto. Com o gate entrando no CI de todo PR, um vermelho que troca de
 * lugar a cada rodada e o pior desfecho possivel: ensina a ignorar vermelho.
 *
 * A REGRA, e o que ela NAO afrouxa. O INP de uma rodada continua sendo o pior
 * toque da rodada (`max` sobre `interactionId`, com `durationThreshold` de
 * 16 ms) — a definicao do Event Timing para menos de 50 interacoes. O que
 * muda e a decisao: quando um cenario reprova SOMENTE por INP, ele e medido
 * de novo ate somar `PUB03_INP_RUNS` rodadas e o veredito sai da MEDIANA das
 * rodadas, contra o MESMO orcamento de 200 ms. Uma regressao real (o produto
 * ficou lento) reprova em duas de tres rodadas e continua reprovando; um
 * espirro da maquina reprova em uma e e vencido pelas outras duas. Toda
 * outra falha de qualquer rodada (LCP, CLS, foco, semantica) entra na lista
 * — rodar de novo so pode ACHAR mais, nunca esconder. As rodadas extras so
 * existem no caminho vermelho: a rodada verde custa exatamente o que custava.
 *
 * Lighthouse CI faz o mesmo (`numberOfRuns` + mediana) pelo mesmo motivo. O
 * relatorio grava todas as rodadas (`interactionToNextPaintRunsMs`) e o pior
 * toque de cada uma (`interactionToNextPaintWorst`): quem for baixar o numero
 * precisa saber qual toque foi, nao so quanto.
 */
const PUB03_INP_RUNS = 3;
const INP_FAILURE_PREFIX = "INP ";

/**
 * O veredito de INP sobre varias rodadas do mesmo cenario. Pura, exportada e
 * testada em `scripts/tests/menu-browser-quality-inp.test.mjs`.
 *
 * Recebe os resultados de `auditPub03Scenario` (cada um com `failures` e
 * `performance`) e devolve o resultado REPRESENTATIVO: o da rodada mediana,
 * com as falhas nao-INP de TODAS as rodadas somadas e a falha de INP
 * recalculada sobre a mediana.
 */
function pub03InpVerdict(
  runs,
  budgetMs = PUB03_BUDGET.interactionToNextPaintMs,
) {
  assert(runs.length > 0, "MENU_PUB03_INP_VERDICT_EMPTY");
  const inpOf = (run) =>
    Number(run.performance?.interactionToNextPaintUpperBoundMs ?? Infinity);
  const sorted = [...runs].sort(
    (first, second) => inpOf(first) - inpOf(second),
  );
  const representative = sorted[Math.floor((sorted.length - 1) / 2)];
  const medianMs = inpOf(representative);
  const otherFailures = [];
  for (const run of runs) {
    for (const failure of run.failures) {
      if (
        !failure.startsWith(INP_FAILURE_PREFIX) &&
        !otherFailures.includes(failure)
      ) {
        otherFailures.push(failure);
      }
    }
  }
  const runsMs = runs.map(inpOf);
  const failures = [...otherFailures];
  if (!Number.isFinite(medianMs) || medianMs > budgetMs) {
    failures.push(
      `${INP_FAILURE_PREFIX}${medianMs}ms (mediana de ${runs.length} rodadas: ${runsMs.join(", ")}) excede ${budgetMs}ms`,
    );
  }
  return {
    ...representative,
    performance: representative.performance
      ? {
          ...representative.performance,
          interactionToNextPaintRunsMs: runsMs,
          interactionToNextPaintMedianMs: medianMs,
        }
      : representative.performance,
    failures,
  };
}

function failedOnlyByInp(result) {
  return (
    result.failures.length > 0 &&
    result.failures.every((failure) => failure.startsWith(INP_FAILURE_PREFIX))
  );
}

async function auditPub03Matrix({ browserHttpUrl, previewUrl }) {
  const scenarios = requestedPub03Scenarios.length
    ? PUB03_SCENARIOS.filter((scenario) =>
        requestedPub03Scenarios.includes(scenario.id),
      )
    : PUB03_SCENARIOS;
  assert(scenarios.length > 0, "MENU_PUB03_UNKNOWN_SCENARIO_FILTER");

  const results = [];
  for (const scenario of scenarios) {
    const runs = [
      await auditPub03Scenario({ browserHttpUrl, previewUrl, scenario }),
    ];
    if (failedOnlyByInp(runs[0])) {
      while (runs.length < PUB03_INP_RUNS) {
        runs.push(
          await auditPub03Scenario({ browserHttpUrl, previewUrl, scenario }),
        );
      }
      results.push(
        pub03InpVerdict(
          runs,
          (scenario.budgets ?? PUB03_BUDGET).interactionToNextPaintMs,
        ),
      );
    } else {
      results.push(runs[0]);
    }
  }
  const failures = results.flatMap((result) =>
    result.failures.map((failure) => `${result.id}: ${failure}`),
  );

  return {
    status: failures.length === 0 ? "pass" : "fail",
    profile: "beta-hermetic",
    budgets: PUB03_BUDGET,
    scenarios: results,
    accessibility: {
      automatedEngine:
        "DOM semantics + Chromium Accessibility.getFullAXTree (artefato real)",
      axe: {
        status: "not-run",
        reason:
          "axe-core nao esta instalado no workspace; o gate nao injeta uma biblioteca ausente nem chama uma sonda nativa de axe",
      },
      assistiveTechnology: {
        status: "external-manual-wall",
        required: ["NVDA no Windows", "VoiceOver no Safari/iOS"],
      },
    },
    mediaPipeline: {
      status: "external-contract-wall",
      reason:
        "a API publica fornece somente uma imageUrl arbitraria; sem variantes autoritativas nao e seguro fabricar AVIF/WebP/srcset trocando extensoes",
      alreadyEnforced:
        "dimensoes, lazy/eager adequados, decoding async e referrerPolicy no componente",
    },
    conditionalPin: {
      participatesInBetaPass: false,
      reason:
        "PUBLIC_DELIVERY e PUBLIC_ADDRESS_MAP ficam hard-off no beta hermetico; o percurso exige habilitacao externa e VITE_MAPBOX_PUBLIC_TOKEN",
    },
    failures,
  };
}

async function auditPub03Scenario({ browserHttpUrl, previewUrl, scenario }) {
  const target = await requestJson(
    `${browserHttpUrl}/json/new?${encodeURIComponent("about:blank")}`,
    { method: "PUT" },
  );
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const surfaceAudits = [];
  const sheetAudits = [];
  const messageAudits = [];
  const failures = [];
  let skipLinkAudit = null;
  let providerDouble = null;

  try {
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Network.enable"),
      cdp.send("Accessibility.enable"),
    ]);
    await startJsCoverage(cdp);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.setBlockedURLs", {
      urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
    });
    if (scenario.slowNetwork) {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 150,
        downloadThroughput: 200_000,
        uploadThroughput: 75_000,
        connectionType: "cellular4g",
      });
    }
    if (scenario.cpuThrottling) {
      await cdp.send("Emulation.setCPUThrottlingRate", {
        rate: scenario.cpuThrottling,
      });
    }
    if (scenario.android) {
      await cdp.send("Network.setUserAgentOverride", {
        userAgent:
          "Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36",
        platform: "Android",
      });
    }

    const mediaFeatures = [
      {
        name: "prefers-reduced-motion",
        value: scenario.reducedMotion === false ? "no-preference" : "reduce",
      },
      { name: "prefers-color-scheme", value: scenario.colorScheme },
    ];
    if (scenario.forcedColors) {
      mediaFeatures.push(
        { name: "forced-colors", value: "active" },
        { name: "prefers-contrast", value: "more" },
      );
    }
    await cdp.send("Emulation.setEmulatedMedia", { features: mediaFeatures });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: scenario.viewport.width,
      height: scenario.viewport.height,
      deviceScaleFactor: scenario.viewport.deviceScaleFactor,
      mobile: Boolean(scenario.android),
      screenWidth: scenario.viewport.width,
      screenHeight: scenario.viewport.height,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: Boolean(scenario.android),
      maxTouchPoints: scenario.android ? 5 : 1,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: deterministicEnvironmentSource({
        epoch: CLOCK_EPOCH,
        slug: SLUG,
        seededCart: scenario.seededCart ?? null,
        menu: scenario.extremeContent ? EXTREME_MENU_FIXTURE : MENU_FIXTURE,
        store: STORE_FIXTURE,
        quote: QUOTE_FIXTURE,
        textScale: scenario.textScale ?? 1,
        publicLink: false,
      }),
    });
    // O MESMO DUBLÊ ESTREITO DOS PERCURSOS (cluster A). Cada cenario abre a
    // loja pelo mesmo `serve.mjs` (o `security.js` de www.mercadopago.com
    // nasce no app, so na sacola e no fechamento, desde 02/10/2026). Ate 03/09/2026 os cenarios do PUB-03 nao
    // instalavam dublê nenhum, e e justamente deles que sai o LCP que a
    // catraca dos vitais congela (cluster C): um numero que dependia de um CDN
    // de terceiro responder nao pode ser comparado entre duas rodadas. Uma URL
    // dessa origem que o dublê nao reconheca reprova o cenario, como reprova o
    // percurso.
    providerDouble = await installProviderDouble(cdp, {
      fullDevice: false,
      onlyDeviceProfile: true,
    });
    await cdp.send("Page.navigate", { url: `${previewUrl}/pedir/${SLUG}` });
    await waitForCondition(
      cdp,
      () => document.readyState === "complete",
      undefined,
      20_000,
      `document.readyState (${scenario.id})`,
    );
    await waitForCondition(
      cdp,
      () => {
        const card = document.querySelector(".shop-card__hit");
        return Boolean(card) && card.getBoundingClientRect().height > 0;
      },
      undefined,
      12_000,
      `cardapio pronto (${scenario.id})`,
    );
    await waitForStableStructure(cdp, 5_000);

    const journey = {
      id: `pub03-${scenario.id}`,
      seededCart: scenario.seededCart,
      expectsOrder: false,
    };
    const session = createSession({
      cdp,
      viewport: scenario.viewport,
      journey,
    });
    const capture = async (label) => {
      await waitForStableStructure(cdp, 5_000);
      const audit = await evaluateWithArgument(cdp, pub03RuntimeAudit, {
        label,
        expected: {
          colorScheme: scenario.colorScheme,
          forcedColors: Boolean(scenario.forcedColors),
          textScale: scenario.textScale ?? 1,
          android: Boolean(scenario.android),
          reducedMotion: scenario.reducedMotion !== false,
        },
      });
      surfaceAudits.push(audit);
      failures.push(...audit.failures.map((failure) => `${label}: ${failure}`));
      // DUAS LINHAS NO MAXIMO (pedido do dono, 03/10/2026), a 360 e 390 px
      // com o texto em 100% — a escala de 200% quebra mais por definicao.
      if (messageRuleApplies(scenario.viewport, scenario.textScale)) {
        const lines = await evaluateWithArgument(cdp, messageLinesProbe, {
          surface: label,
        });
        messageAudits.push(lines);
        failures.push(...lines.violations.map((violation) => `duas linhas: ${violation}`));
      }
      return audit;
    };

    await pauseBannersLikeAPerson(cdp);
    await capture("catalogo");
    if (scenario.keyboard) {
      skipLinkAudit = await auditSkipLink(cdp);
      failures.push(
        ...skipLinkAudit.failures.map((failure) => `skip link: ${failure}`),
      );
      const opener = await keyboardReach(cdp, ".shop-card__hit", 240);
      await dispatchKey(cdp, "Space");
      await waitForCondition(
        cdp,
        () => Boolean(document.querySelector(".shop-sheet [role='dialog']")),
        undefined,
        8_000,
        `sheet de produto (${scenario.id})`,
      );
      const sheet = await auditOpenSheet(cdp, {
        label: "configurador",
        openerSelector: ".shop-card__hit",
        openerFingerprint: opener.fingerprint,
      });
      sheetAudits.push(sheet);
      failures.push(
        ...sheet.failures.map((failure) => `configurador: ${failure}`),
      );
      await capture("configurador");
      await dispatchKey(cdp, "Escape");
      await waitForCondition(
        cdp,
        () => !document.querySelector(".shop-sheet [role='dialog']"),
        undefined,
        8_000,
        `fechar sheet por Escape (${scenario.id})`,
      );
      const restored = await evaluate(cdp, () =>
        Boolean(document.activeElement?.matches?.(".shop-card__hit")),
      );
      if (!restored) {
        failures.push(
          `configurador: Escape nao restaurou foco em ${opener.fingerprint}`,
        );
      }
    }

    if (scenario.fullJourney) {
      await session.tap(".shop-card__add", {
        label: "Adicionar item no perfil beta",
      });
      const scope = await openOrderSurface(session);
      if (scope === ".shop-sheet") {
        const sheet = await auditOpenSheet(cdp, {
          label: "sacola",
          openerSelector: ".shop-orderbar__btn",
        });
        sheetAudits.push(sheet);
        failures.push(...sheet.failures.map((failure) => `sacola: ${failure}`));
      }
      await capture("sacola");
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      const betaState = await evaluate(cdp, () => ({
        deliveryChoice: [...document.querySelectorAll(".shop-choice")].some(
          (element) => (element.textContent ?? "").includes("Entrega"),
        ),
        coupon: Boolean(document.querySelector(".shop-co__coupon")),
        map: Boolean(document.querySelector(".shop-map, .shop-pin")),
        pickupHint: (document.body.textContent ?? "")
          .toLocaleLowerCase()
          .includes("retir"),
      }));
      // ESTA CHECAGEM E DO PERFIL BETA, e so dele: o cenario carrega
      // `STORE_FIXTURE`, onde cupom, entrega e mapa estao desligados, e um
      // checkout que os mostre esta expondo o que a filial nao tem. Os
      // percursos do link publico (`PUBLIC_LINK_JOURNEY_IDS`) ligam cupom e
      // vale de proposito, em outro fixture, e por isso nao passam por aqui.
      if (betaState.deliveryChoice || betaState.coupon || betaState.map) {
        failures.push(
          `checkout beta expos capacidade hard-off: ${JSON.stringify(betaState)}`,
        );
      }
      if (!betaState.pickupHint) {
        failures.push("checkout beta nao explicou a modalidade de retirada");
      }
      const checkout = await capture("checkout");
      if (checkout.visibleTextareas !== 0) {
        failures.push(
          "checkout: a observacao fechada entrou na medicao de controles",
        );
      }
      await session.tap(".shop-co__optional > summary", {
        label: "Adicionar observacao ao pedido",
      });
      await session.waitFor(".shop-co__optional[open] textarea");
      const expandedCheckout = await capture("checkout-observacao-aberta");
      if (expandedCheckout.visibleTextareas !== 1) {
        failures.push("checkout: o textarea aberto nao foi medido");
      }
      await session.fill(
        ".shop-co__optional textarea",
        "Sem talheres, por favor.",
        {
          label: "Observacao do pedido",
        },
      );
      await session.tap(".shop-co__optional > summary", {
        label: "Recolher observacao do pedido",
      });
      const collapsedCheckout = await capture("checkout-observacao-fechada");
      if (collapsedCheckout.visibleTextareas !== 0) {
        failures.push(
          "checkout: a observacao recolhida entrou na medicao de controles",
        );
      }
      await fillIdentityAndSend(session);
      await capture("tracking");
    } else if (scenario.seededCart) {
      const scope = await openOrderSurface(session);
      if (scope === ".shop-sheet") {
        const sheet = await auditOpenSheet(cdp, {
          label: "sacola-oito-itens",
          openerSelector: ".shop-orderbar__btn",
        });
        sheetAudits.push(sheet);
        failures.push(
          ...sheet.failures.map((failure) => `sacola-oito-itens: ${failure}`),
        );
      }
      await capture("sacola-oito-itens");
    }

    await delay(650);
    const budget = scenario.budgets ?? PUB03_BUDGET;
    const performance = await evaluate(cdp, pub03PerformanceAudit);
    if (
      !performance.lcpSupported ||
      performance.largestContentfulPaintMs <= 0
    ) {
      failures.push("LCP nao foi mensurado pelo PerformanceObserver");
    } else if (
      performance.largestContentfulPaintMs > budget.largestContentfulPaintMs
    ) {
      failures.push(
        `LCP ${performance.largestContentfulPaintMs}ms excede ${budget.largestContentfulPaintMs}ms`,
      );
    }
    if (!performance.eventTimingSupported) {
      failures.push(
        "Event Timing API indisponivel; INP nao pode ser certificado",
      );
    } else if (
      performance.interactionToNextPaintUpperBoundMs >
      budget.interactionToNextPaintMs
    ) {
      failures.push(
        `INP ${performance.interactionToNextPaintUpperBoundMs}ms excede ${budget.interactionToNextPaintMs}ms`,
      );
    }
    if (performance.cumulativeLayoutShift > budget.cumulativeLayoutShift) {
      failures.push(
        `CLS ${performance.cumulativeLayoutShift} excede ${budget.cumulativeLayoutShift}`,
      );
    }
    if (providerDouble.unmapped.length > 0) {
      failures.push(
        `o dublê do provedor nao reconheceu ${providerDouble.unmapped.length} requisicao(oes): ${JSON.stringify(
          providerDouble.unmapped.slice(0, 4),
        )}`,
      );
    }
    const runtimeErrors = await evaluate(
      cdp,
      () => globalThis.__menuGate?.runtimeErrors ?? [],
    );
    if (runtimeErrors.length > 0) {
      failures.push(
        `erros de runtime: ${JSON.stringify(runtimeErrors.slice(0, 4))}`,
      );
    }

    return {
      id: scenario.id,
      viewport: {
        name: scenario.viewport.name,
        width: scenario.viewport.width,
        height: scenario.viewport.height,
      },
      profile: {
        colorScheme: scenario.colorScheme,
        forcedColors: Boolean(scenario.forcedColors),
        textScale: scenario.textScale ?? 1,
        android: Boolean(scenario.android),
        network: scenario.slowNetwork
          ? "150ms RTT, 1.6Mbps down, 600Kbps up"
          : "local sem throttling",
        cpuThrottling: scenario.cpuThrottling ?? 1,
        reducedMotion: scenario.reducedMotion !== false,
        budgets: scenario.budgets ?? PUB03_BUDGET,
        content: scenario.extremeContent
          ? "100 itens sem foto, nomes longos, sacola com oito itens"
          : "fixture representativo",
      },
      hermeticity: {
        securityScript:
          "www.mercadopago.com/v2/security.js respondido localmente pelo dublê estreito; nada desta origem sai da maquina",
        servedByDouble: providerDouble.served,
        unmapped: providerDouble.unmapped,
      },
      performance,
      surfaceAudits,
      sheetAudits,
      messageAudits,
      skipLinkAudit,
      failures,
    };
  } catch (error) {
    failures.push(
      `cenario interrompido: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      id: scenario.id,
      viewport: scenario.viewport,
      profile: scenario,
      performance: null,
      surfaceAudits,
      sheetAudits,
      messageAudits,
      skipLinkAudit,
      failures,
    };
  } finally {
    await saveJsCoverage(cdp, `pub03-${scenario.id}`);
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }
}

/**
 * O CARROSSEL PARA COMO PARA PARA UMA PESSOA (onda R3, m22). Ate a R3 o
 * `BannerCarousel` lia `window.__menuGate` e desligava sozinho quando medido —
 * o produto sabendo que era medido. Agora a home e capturada com o ponteiro
 * sobre o trilho, que e o que pausa o avanco (`onMouseEnter`) para qualquer
 * pessoa. Sem banners na filial (o perfil beta), nao faz nada.
 */
async function pauseBannersLikeAPerson(cdp) {
  const rail = await evaluate(cdp, () => {
    const element = document.querySelector(".shop-banners__rail");
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.top >= innerHeight) return null;
    return {
      x: rect.left + rect.width / 2,
      y: Math.max(0, rect.top) + Math.min(rect.height, innerHeight - Math.max(0, rect.top)) / 2,
    };
  });
  if (!rail) return false;
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: rail.x,
    y: rail.y,
  });
  await settleFrames(cdp);
  return true;
}

async function auditSkipLink(cdp) {
  const reached = await keyboardReach(cdp, ".shop-skip", 2);
  const geometry = await evaluate(cdp, () => {
    const element = document.activeElement;
    if (!(element instanceof HTMLAnchorElement)) return { present: false };
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      Math.max(0, Math.min(innerWidth - 1, rect.left + rect.width / 2)),
      Math.max(0, Math.min(innerHeight - 1, rect.top + rect.height / 2)),
    );
    return {
      present: element.matches(".shop-skip"),
      name: (element.textContent ?? "").trim(),
      href: element.getAttribute("href"),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      fullyVisible:
        rect.left >= 0 &&
        rect.top >= 0 &&
        rect.right <= innerWidth &&
        rect.bottom <= innerHeight,
      reachable: Boolean(hit && (hit === element || element.contains(hit))),
      targetPresent: Boolean(
        element.hash && document.getElementById(element.hash.slice(1)),
      ),
    };
  });
  const failures = [];
  if (!geometry.present || !geometry.name) {
    failures.push("nao recebeu foco real nem nome acessivel");
  }
  if (!geometry.fullyVisible || !geometry.reachable) {
    failures.push("nao ficou visivel e alcancavel quando focado por Tab");
  }
  if (geometry.width < 44 || geometry.height < 44) {
    failures.push(`alvo focado mede ${geometry.width}x${geometry.height}px`);
  }
  if (geometry.href !== "#conteudo-principal" || !geometry.targetPresent) {
    failures.push("destino #conteudo-principal ausente ou divergente");
  }
  await dispatchKey(cdp, "Enter");
  const activated = await evaluate(
    cdp,
    () => globalThis.location.hash === "#conteudo-principal",
  );
  if (!activated) failures.push("Enter nao navegou ao conteudo principal");
  return { ...reached, geometry, activated, failures };
}

async function keyboardReach(cdp, selector, maximumTabs) {
  for (let index = 0; index <= maximumTabs; index += 1) {
    const active = await evaluate(
      cdp,
      (candidate) => {
        const element = document.activeElement;
        if (!(element instanceof HTMLElement) || !element.matches(candidate)) {
          return null;
        }
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return {
          fingerprint: `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}:${(element.textContent ?? "").trim().slice(0, 80)}`,
        };
      },
      selector,
    );
    if (active) return { ...active, tabs: index };
    await dispatchKey(cdp, "Tab");
  }
  throw new Error(
    `MENU_KEYBOARD_TARGET_UNREACHABLE:${selector}:mais de ${maximumTabs} Tabs`,
  );
}

async function dispatchKey(cdp, key, { shift = false } = {}) {
  const codes = {
    Tab: { code: "Tab", windowsVirtualKeyCode: 9 },
    Enter: { code: "Enter", windowsVirtualKeyCode: 13 },
    Space: { code: "Space", windowsVirtualKeyCode: 32 },
    Escape: { code: "Escape", windowsVirtualKeyCode: 27 },
  };
  const detail = codes[key];
  assert(detail, `MENU_UNKNOWN_KEY:${key}`);
  const emittedKey = key === "Space" ? " " : key;
  const modifiers = shift ? 8 : 0;
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: emittedKey,
    code: detail.code,
    windowsVirtualKeyCode: detail.windowsVirtualKeyCode,
    modifiers,
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: emittedKey,
    code: detail.code,
    windowsVirtualKeyCode: detail.windowsVirtualKeyCode,
    modifiers,
  });
  await settleFrames(cdp);
}

async function auditOpenSheet(
  cdp,
  { label, openerSelector, openerFingerprint = null },
) {
  const dom = await evaluate(
    cdp,
    ({ expectedOpener, expectedFingerprint }) => {
      const dialog = document.querySelector(".shop-sheet [role='dialog']");
      const layer = dialog?.closest(".shop-sheet");
      const active = document.activeElement;
      const labelledBy = dialog?.getAttribute("aria-labelledby");
      const heading = labelledBy ? document.getElementById(labelledBy) : null;
      const inertOutside = [...document.querySelectorAll("[inert]")].filter(
        (element) => !layer?.contains(element),
      ).length;
      return {
        present: Boolean(dialog),
        ariaModal: dialog?.getAttribute("aria-modal") === "true",
        hasAccessibleTitle: Boolean(
          heading && (heading.textContent ?? "").trim().length > 0,
        ),
        focusInside: Boolean(dialog && active && dialog.contains(active)),
        focusOnHeading: active === heading,
        inertOutside,
        openerSelector: expectedOpener,
        openerFingerprint: expectedFingerprint,
      };
    },
    { expectedOpener: openerSelector, expectedFingerprint: openerFingerprint },
  );

  const failures = [];
  if (!dom.present) failures.push("dialog semantico nao esta presente");
  if (!dom.ariaModal) failures.push("dialog sem aria-modal=true");
  if (!dom.hasAccessibleTitle) failures.push("dialog sem nome acessivel");
  if (!dom.focusInside || !dom.focusOnHeading) {
    failures.push("foco inicial nao esta no titulo dentro do dialog");
  }
  if (dom.inertOutside < 1) failures.push("fundo nao foi isolado com inert");

  for (let index = 0; index < 12; index += 1) {
    await dispatchKey(cdp, "Tab");
    const escaped = await evaluate(cdp, () => {
      const dialog = document.querySelector(".shop-sheet [role='dialog']");
      return !dialog || !dialog.contains(document.activeElement);
    });
    if (escaped) {
      failures.push(`Tab escapou do dialog na iteracao ${index + 1}`);
      break;
    }
  }
  await dispatchKey(cdp, "Tab", { shift: true });
  const reverseEscaped = await evaluate(cdp, () => {
    const dialog = document.querySelector(".shop-sheet [role='dialog']");
    return !dialog || !dialog.contains(document.activeElement);
  });
  if (reverseEscaped) failures.push("Shift+Tab escapou do dialog");

  const tree = await cdp.send("Accessibility.getFullAXTree");
  const relevantRoles = new Set([
    "button",
    "link",
    "textbox",
    "radio",
    "checkbox",
    "dialog",
  ]);
  const visibleNodes = (tree.nodes ?? []).filter((node) => !node.ignored);
  const dialogs = visibleNodes.filter((node) => node.role?.value === "dialog");
  const unnamed = visibleNodes
    .filter((node) => relevantRoles.has(node.role?.value))
    .filter((node) => !String(node.name?.value ?? "").trim())
    .map((node) => node.role?.value);
  if (dialogs.length !== 1) {
    failures.push(`arvore AX expoe ${dialogs.length} dialogs, esperado 1`);
  }
  if (unnamed.length > 0) {
    failures.push(`arvore AX contem controles sem nome: ${unnamed.join(", ")}`);
  }

  /*
   * A ALCA ARRASTA (onda R3, m25) — a prova do gesto que a sonda de controles
   * mortos deixou de contar como afordancia falsa. Arrasto REAL pelo CDP
   * (pressionar, descer 40 px em quatro passos, que e menos que os 88 px que
   * fecham, voltar e soltar na origem): a camada tem de descer junto e ficar
   * aberta. O foco volta para onde estava — pressionar um `div` nao focavel
   * leva o foco para o `body`, e o Escape seguinte do cenario mediria isso.
   */
  const grab = await evaluate(cdp, () => {
    const handle = document.querySelector(".shop-sheet [role='dialog'] .shop-sheet__grab");
    if (!handle) return null;
    const rect = handle.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    // Pressionar FORA da alca (no fundo) fecharia a folha: so arrasta se o
    // ponto e dela.
    const hit = document.elementFromPoint(x, y);
    document.activeElement?.setAttribute?.("data-gate-drag-focus", "");
    return { x, y, reachable: hit === handle || handle.contains(hit) };
  });
  let dragHandle = { present: false, pulledPx: null, stayedOpen: null };
  if (grab && !grab.reachable) {
    dragHandle = { present: true, reachable: false, pulledPx: null, stayedOpen: null };
    failures.push("alca da folha coberta: o ponto dela nao e dela");
    await evaluate(cdp, () => {
      document.querySelector("[data-gate-drag-focus]")?.removeAttribute("data-gate-drag-focus");
      return null;
    });
  } else if (grab) {
    const mouse = (type, y, extra = {}) =>
      cdp.send("Input.dispatchMouseEvent", { type, x: grab.x, y, ...extra });
    await mouse("mouseMoved", grab.y);
    await mouse("mousePressed", grab.y, { button: "left", buttons: 1, clickCount: 1 });
    for (const step of [10, 20, 30, 40]) {
      await mouse("mouseMoved", grab.y + step, { button: "left", buttons: 1 });
    }
    await settleFrames(cdp);
    const pulledPx = await evaluate(cdp, () => {
      const panel = document.querySelector(".shop-sheet [role='dialog']");
      if (!panel) return null;
      const transform = getComputedStyle(panel).transform;
      return transform && transform !== "none"
        ? Math.round(new DOMMatrixReadOnly(transform).m42)
        : 0;
    });
    await mouse("mouseMoved", grab.y, { button: "left", buttons: 1 });
    await mouse("mouseReleased", grab.y, { button: "left", buttons: 0, clickCount: 1 });
    await settleFrames(cdp);
    const stayedOpen = await evaluate(cdp, () => {
      const open = Boolean(document.querySelector(".shop-sheet [role='dialog']"));
      const previous = document.querySelector("[data-gate-drag-focus]");
      previous?.removeAttribute("data-gate-drag-focus");
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
      return open;
    });
    dragHandle = { present: true, pulledPx, stayedOpen };
    if (!(pulledPx > 0)) {
      failures.push(
        `alca da folha nao respondeu ao arrasto (desceu ${pulledPx} px com o ponteiro 40 px abaixo)`,
      );
    }
    if (!stayedOpen) {
      failures.push("a folha fechou com um arrasto abaixo do limiar de 88 px");
    }
  } else {
    await evaluate(cdp, () => {
      document.querySelector("[data-gate-drag-focus]")?.removeAttribute("data-gate-drag-focus");
      return null;
    });
  }

  return {
    label,
    dom,
    dragHandle,
    focusTrapIterations: 12,
    chromiumAccessibilityTree: {
      dialogCount: dialogs.length,
      unnamedControls: unnamed,
    },
    axe: {
      status: "not-run",
      reason: "axe-core ausente do workspace",
    },
    failures,
  };
}

function pub03PerformanceAudit() {
  const navigation = performance.getEntriesByType("navigation")[0];
  const gate = globalThis.__menuGate;
  const vitals = gate?.vitals ?? {};
  const observedInp = Number(vitals.inp ?? 0);
  const samples = Number(vitals.inpSamples ?? 0);
  return {
    largestContentfulPaintMs: Math.round(Number(vitals.lcp ?? 0)),
    lcpSupported:
      typeof PerformanceObserver !== "undefined" &&
      PerformanceObserver.supportedEntryTypes?.includes(
        "largest-contentful-paint",
      ),
    cumulativeLayoutShift: Number(Number(vitals.cls ?? 0).toFixed(4)),
    // So diagnostico (02/10/2026): o que se deslocou, quando o CLS nao e zero.
    layoutShiftSources: Number(vitals.cls ?? 0) > 0 ? (vitals.clsSources ?? []) : [],
    interactionToNextPaintMs: Math.round(observedInp),
    interactionToNextPaintUpperBoundMs:
      samples > 0 ? Math.round(observedInp) : 16,
    interactionSamples: samples,
    interactionToNextPaintWorst: vitals.inpWorst ?? null,
    // So diagnostico (onda R3, X16): as fases de cada toque >= 16 ms e os
    // quadros longos que cruzam o pior deles. Nao entram em veredito nenhum.
    interactionPhases: vitals.inpPhases ?? [],
    longAnimationFramesAtWorst: (() => {
      const worst = vitals.inpWorst;
      if (!worst) return [];
      const end = worst.atMs + worst.durationMs;
      return (vitals.longFrames ?? []).filter(
        (frame) =>
          frame.atMs <= end && frame.atMs + frame.durationMs >= worst.atMs,
      );
    })(),
    eventTimingSupported: Boolean(vitals.eventTimingSupported),
    eventTimingCensoring:
      samples > 0
        ? null
        : "nenhum evento >=16ms; o limite superior mensuravel e 16ms",
    loadMs: Math.round(navigation?.loadEventEnd ?? 0),
  };
}

function pub03RuntimeAudit({ label, expected }) {
  const failures = [];
  const rendered = (element) => {
    if (element.closest("[aria-hidden='true'], [hidden]")) return false;
    // Chromium can return a nonzero rect and visible computed styles for a
    // child of closed <details>. Its UA ::details-content still hides it.
    // Native visibility accounts for that ancestor; reach and hit testing
    // below remain mandatory after the user opens the disclosure.
    if (!element.checkVisibility()) return false;
    if (element.matches(".shop-skip") && element !== document.activeElement) {
      return false;
    }
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.contentVisibility !== "hidden" &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const describe = (element) =>
    `<${element.tagName.toLowerCase()}.${[...element.classList]
      .slice(0, 3)
      .join(
        ".",
      )}> "${(element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 70)}"`;
  const accessibleName = (element) => {
    const aria = element.getAttribute("aria-label");
    if (aria?.trim()) return aria.trim();
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const value = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
        .trim();
      if (value) return value;
    }
    const controlLabel = element.labels?.[0]?.textContent?.trim();
    if (controlLabel) return controlLabel;
    if (element instanceof HTMLInputElement) {
      if (element.placeholder?.trim()) return element.placeholder.trim();
    }
    return (element.textContent ?? "").replace(/\s+/g, " ").trim();
  };

  const mainCount = document.querySelectorAll("main, [role='main']").length;
  if (mainCount !== 1) {
    failures.push(`ha ${mainCount} landmarks main no documento`);
  }
  const duplicateIds = [...document.querySelectorAll("[id]")]
    .map((element) => element.id)
    .filter((id, index, all) => id && all.indexOf(id) !== index);
  if (duplicateIds.length > 0) {
    failures.push(
      `ids duplicados: ${[...new Set(duplicateIds)].slice(0, 8).join(", ")}`,
    );
  }

  const horizontalOverflow =
    document.documentElement.scrollWidth - document.documentElement.clientWidth;
  const overflowSources = [...document.querySelectorAll("body *")]
    .filter(rendered)
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) => rect.left < -1 || rect.right > innerWidth + 1)
    .slice(0, 8)
    .map(
      ({ element, rect }) =>
        `${describe(element)} [${Math.round(rect.left)}, ${Math.round(rect.right)}]`,
    );
  const overflowContext = Object.fromEntries(
    [
      "html",
      "body",
      "#root",
      ".shop",
      ".shop-layout",
      ".shop-layout__rail",
      ".shop-cats",
      ".shop-cats__list",
    ]
      .map((selector) => [selector, document.querySelector(selector)])
      .filter(([, element]) => element)
      .map(([selector, element]) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return [
          selector,
          {
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
            overflowX: style.overflowX,
            paddingInline: `${style.paddingLeft} ${style.paddingRight}`,
          },
        ];
      }),
  );
  if (horizontalOverflow > 1) {
    failures.push(
      `overflow horizontal global de ${horizontalOverflow}px${
        overflowSources.length > 0 ? `: ${overflowSources.join("; ")}` : ""
      }`,
    );
  }

  const modal = document.querySelector(".shop-sheet [role='dialog']");
  const activeSurface = modal ?? document;
  const controls = [
    ...activeSurface.querySelectorAll(
      "a[href], button, input:not([type='hidden']), textarea, select, [role='button'], [role='link'], [role='radio'], [role='checkbox']",
    ),
  ].filter((element) => rendered(element) && !element.disabled);
  const unnamed = controls.filter((element) => !accessibleName(element));
  if (unnamed.length > 0) {
    failures.push(
      `controles sem nome: ${unnamed.slice(0, 6).map(describe).join("; ")}`,
    );
  }

  const undersized = [];
  const covered = [];
  for (const control of controls) {
    const target =
      control instanceof HTMLInputElement &&
      ["radio", "checkbox"].includes(control.type)
        ? (control.labels?.[0] ?? control)
        : control;
    const rect = target.getBoundingClientRect();
    if (rect.width + 0.1 < 44 || rect.height + 0.1 < 44) {
      undersized.push(
        `${describe(control)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
      );
    }
    /* Alcance real, nao uma fotografia da primeira dobra. Cada controle e
     * rolado ao centro como um usuario faria antes do hit-test; a posicao de
     * todos os containers e restaurada logo depois para a sonda ser aditiva. */
    const scrolling = [document.scrollingElement];
    for (
      let ancestor = target.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    ) {
      if (
        ancestor.scrollHeight > ancestor.clientHeight + 1 ||
        ancestor.scrollWidth > ancestor.clientWidth + 1
      ) {
        scrolling.push(ancestor);
      }
    }
    const positions = [...new Set(scrolling.filter(Boolean))].map(
      (element) => ({
        element,
        left: element.scrollLeft,
        top: element.scrollTop,
      }),
    );
    target.scrollIntoView({
      block: "center",
      inline: "center",
      behavior: "instant",
    });
    const reached = target.getBoundingClientRect();
    const left = Math.max(0, reached.left);
    const right = Math.min(innerWidth, reached.right);
    const top = Math.max(0, reached.top);
    const bottom = Math.min(innerHeight, reached.bottom);
    if (right <= left || bottom <= top) {
      covered.push(
        `${describe(control)} nao alcancou a janela depois de scrollIntoView`,
      );
      for (const position of positions.reverse()) {
        position.element.scrollLeft = position.left;
        position.element.scrollTop = position.top;
      }
      continue;
    }
    const hit = document.elementFromPoint(
      (left + right) / 2,
      (top + bottom) / 2,
    );
    if (!hit) {
      covered.push(
        `${describe(control)} sem hit target depois de scrollIntoView`,
      );
    } else if (target !== hit && !target.contains(hit)) {
      covered.push(`${describe(control)} coberto por ${describe(hit)}`);
    }
    for (const position of positions.reverse()) {
      position.element.scrollLeft = position.left;
      position.element.scrollTop = position.top;
    }
  }
  if (undersized.length > 0) {
    failures.push(
      `alvos abaixo de 44x44: ${undersized.slice(0, 6).join("; ")}`,
    );
  }
  if (covered.length > 0) {
    failures.push(`controles obstruidos: ${covered.slice(0, 6).join("; ")}`);
  }

  const smallForms = controls.filter((element) => {
    if (!element.matches("input, textarea, select")) return false;
    return Number.parseFloat(getComputedStyle(element).fontSize) + 0.01 < 16;
  });
  if (smallForms.length > 0) {
    failures.push(
      `campos abaixo de 16px: ${smallForms.slice(0, 6).map(describe).join("; ")}`,
    );
  }
  const smallText = [
    ...activeSurface.querySelectorAll("p, li, dt, dd, label, span, em, small"),
  ]
    .filter(rendered)
    .filter((element) => (element.textContent ?? "").trim())
    .filter(
      (element) =>
        Number.parseFloat(getComputedStyle(element).fontSize) + 0.01 < 14,
    );
  if (smallText.length > 0) {
    failures.push(
      `texto de apoio abaixo de 14px: ${smallText.slice(0, 6).map(describe).join("; ")}`,
    );
  }

  const theme = {
    dark: matchMedia("(prefers-color-scheme: dark)").matches,
    appliedTheme: document.documentElement.dataset.theme ?? null,
    bodyBackground: getComputedStyle(document.body).backgroundColor,
    forcedColors: matchMedia("(forced-colors: active)").matches,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    rootFontPx: Number.parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    ),
    android: /Android/.test(navigator.userAgent),
  };
  if (theme.dark !== (expected.colorScheme === "dark")) {
    failures.push(`tema ${expected.colorScheme} nao foi aplicado`);
  }
  const appliedDark = theme.appliedTheme === "dark" || (theme.appliedTheme === "auto" && theme.dark);
  if (appliedDark !== (expected.colorScheme === "dark")) {
    failures.push(`tema efetivo ${theme.appliedTheme} diverge do perfil ${expected.colorScheme}`);
  }
  const backgroundRgb = theme.bodyBackground.match(/^rgba?\(\s*(\d+(?:\.\d+)?)[, ]+\s*(\d+(?:\.\d+)?)[, ]+\s*(\d+(?:\.\d+)?)/);
  const backgroundBrightness = backgroundRgb ? (0.2126 * Number(backgroundRgb[1]) + 0.7152 * Number(backgroundRgb[2]) + 0.0722 * Number(backgroundRgb[3])) / 255 : null;
  theme.backgroundBrightness = backgroundBrightness;
  if (!expected.forcedColors && (backgroundBrightness === null || (backgroundBrightness < 0.5) !== appliedDark)) {
    failures.push(`fundo CSS efetivo ${theme.bodyBackground} diverge do tema ${expected.colorScheme}`);
  }
  if (theme.forcedColors !== expected.forcedColors) {
    failures.push("emulacao de alto contraste nao corresponde ao perfil");
  }
  if (expected.reducedMotion && !theme.reducedMotion)
    failures.push("prefers-reduced-motion nao esta ativo");
  if (!expected.reducedMotion && theme.reducedMotion)
    failures.push(
      "prefers-reduced-motion esta ativo num cenario que mede a loja animando",
    );
  if (expected.textScale === 2 && theme.rootFontPx < 31.9) {
    failures.push(`texto 200% nao foi aplicado (raiz ${theme.rootFontPx}px)`);
  }
  if (theme.android !== expected.android) {
    failures.push("user agent Android nao corresponde ao perfil");
  }

  return {
    label,
    mainCount,
    activeSurface: modal ? "dialog" : "document",
    horizontalOverflow,
    overflowSources,
    overflowContext,
    controls: controls.length,
    visibleTextareas: controls.filter((element) => element.matches("textarea"))
      .length,
    unnamedControls: unnamed.length,
    undersizedTargets: undersized,
    coveredControls: covered,
    smallFormControls: smallForms.length,
    smallSupportText: smallText.length,
    theme,
    failures,
  };
}

async function openOrderSurface(session) {
  const barVisible = await session.visible(".shop-orderbar__btn");
  if (barVisible) {
    await session.tap(".shop-orderbar__btn", {
      label: "Ver pedido (barra do celular)",
    });
    await session.waitFor(".shop-cart .shop-order__cta, .shop-sheet .shop-order__cta");
    const scope = await session.visible(".shop-cart .shop-order__cta") ? ".shop-cart" : ".shop-sheet";
    await session.probe(scope === ".shop-cart" ? "sacola (pagina)" : "sacola (camada)");
    return scope;
  }
  await session.waitFor(".shop-layout__aside .shop-order__cta");
  await session.probe("sacola (painel lateral)");
  return ".shop-layout__aside";
}

/**
 * `nameSelector` existe por causa de UM percurso: em `coupon-refused` o campo
 * do cupom continua aberto (nao ha chip para substitui-lo) e ele tambem e um
 * `input[type='text']` dentro de um `.shop-co__block`, ANTES do nome. O
 * seletor historico continua sendo o padrao para que os doze percursos
 * congelados nao mudem de transporte; o percurso que precisa aponta para o
 * campo pelo `autocomplete` que so o nome tem.
 */
async function fillIdentityAndSend(
  session,
  {
    nameSelector = ".shop-co__block input[type='text']",
    /*
     * CUPOM RECUSADO NA TELA (02/10/2026): "Fazer pedido" com a recusa a vista
     * NAO envia — a loja mostra, ao lado do cupom, "Remover cupom e fazer o
     * pedido · <total sem desconto>", com o foco nela. Nenhum pedido pode ter
     * saido antes desse segundo toque: e a pessoa dizendo que quer pedir sem
     * o desconto, e nao o cupom sumindo calado.
     */
    couponRemediation = false,
    /*
     * O CARTAO RECUSADO DE VEZ (P0 de 02/10/2026): o envio termina NO
     * CHECKOUT, com a recusa e as saidas, e nunca na confirmacao. Quem chama
     * confere a frase e escolhe a saida.
     */
    cardRefusal = false,
  } = {},
) {
  await session.fill(".shop-co__block input[type='tel']", "11987654321", {
    label: "Telefone com DDD",
  });
  await session.fill(nameSelector, "Cliente Qualidade", {
    label: "Nome",
  });
  // Dinheiro exige uma decisão explícita sobre troco. O fixture da jornada
  // representa cliente com valor exato; deixá-lo em `null` mede apenas a
  // validação incompleta do próprio roteiro e não chega ao POST.
  if (await session.visible(".shop-change__choice label:first-child")) {
    await session.tap(".shop-change__choice label:first-child", {
      label: "Levo o valor exato (decisao explicita de troco)",
    });
  }
  /*
   * O ACEITE DO AVISO DE PRIVACIDADE — passo novo do percurso (02/09/2026).
   *
   * A loja passou a exigir um ato afirmativo antes de enviar (achado LGPD-05):
   * a caixa nasce desmarcada e `submitBlock` recusa o envio sem ela, por Enter
   * inclusive. Marcar aqui NAO e contornar a trava: e o cliente fazendo o que
   * a tela pede, e o percurso mede a partir dai o mesmo que sempre mediu.
   *
   * `visible` e nao `tap` direto para que este roteiro continue rodando contra
   * um bundle anterior a esta frente — um gate que so passa na arvore de hoje
   * nao serve para comparar com a baseline de ontem.
   */
  if (await session.visible(".shop-co__consent")) {
    // O ALVO E O `<label>`, e nao o `<input>`: a caixa desta loja e desenhada
    // com `appearance: none` e o teste de ponto do proprio harness devolve o
    // `<span>` que a envolve. Tocar o rotulo e o que o cliente faz — e o que
    // alterna a caixa, porque o input mora dentro do label.
    await session.tap(".shop-co__consent", {
      label: "Aceitar o aviso de privacidade",
    });
  }
  // O relogio anda AQUI, e nao no fim: o cliente leva tempo preenchendo, e e
  // esse tempo que a barreira antirrobo mede. Avancar depois do toque de envio
  // chegaria tarde — `elapsedMs` e calculado no momento do envio (`App.tsx:237`).
  await session.advanceClock(FILL_TIME_MS);
  await session.tap(".shop-bar button[type='submit']", {
    label: "Enviar pedido",
  });
  if (couponRemediation) {
    await session.waitFor(".shop-coupon-refusal__fix");
    const before = await session.attestOrderOutcome();
    assert(
      before.order === null,
      `MENU_COUPON_REFUSAL_SENT_EARLY: o pedido saiu antes de a pessoa tirar o cupom recusado (${JSON.stringify(before.order)})`,
    );
    session.attest("couponRemediation", await session.textOf(".shop-coupon-refusal__fix"));
    await session.tap(".shop-coupon-refusal__fix", {
      label: "Remover cupom e fazer o pedido",
    });
  }
  if (cardRefusal) {
    await session.waitFor(".shop-co__cardrefusal");
    return;
  }
  await session.waitFor("[data-screen='tracking'], [data-screen='pix'], .shop-done2");
  await session.probe("confirmacao");
}

/**
 * O CAMINHO ATE O CHECKOUT DE ENTREGA, compartilhado.
 *
 * `delivery-simple`, `delivery-pin-adjust` e `voucher-on-delivery` percorrem
 * o MESMO endereco com os MESMOS toques ate o checkout; o que muda e o que
 * cada um faz la. Duplicar o roteiro faria a diferenca entre eles medir a
 * divergencia dos roteiros em vez do custo do pino ou do vale.
 */
async function driveDeliveryToCheckout(session, { adjustPin }) {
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
  const quotesBeforeAddress = await session.quoteCount();
  await session.fill(
    ".shop-field input[autocomplete='postal-code']",
    "01001000",
    { label: "CEP" },
  );
  // A cotacao exige CEP E numero. `fill` digita e desfoca o campo, como o
  // cliente que termina o numero e segue; esperar rua/cidade antes disso
  // bloqueia o proprio roteiro sem que exista uma consulta de entrega.
  await session.fill(
    ".shop-field input[inputmode='numeric']:not([autocomplete])",
    "1024",
    { label: "Numero" },
  );
  // O vale pode ter uma cotacao de retirada anterior (cupom habilitado).
  // Exigir uma NOVA resposta evita confundi-la com a entrega. O contador
  // total continua sendo medido integralmente pela catraca, sem descontos.
  await session.waitForQuote(quotesBeforeAddress + 1, { requireCta: true });
  await session.waitFor(".shop-resolved");
  await session.waitFor(".shop-quote");
  const pin = await session.recordPinAvailability();
  if (adjustPin) {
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
    const quotesBeforePin = await session.quoteCount();
    await session.tapByText(".shop-pin button", "Confirmar ponto", {
      label: "Confirmar ponto",
    });
    session.measureFrom("pino", "stepsToAdjustPin");
    // Confirmar o pino muda `autoKey` (`AddressStep.tsx:185-190,368`) e
    // dispara MAIS uma cotacao. O custo do pino nao e so de dedo: e uma
    // consulta paga a mais no teto da loja, e o gate conta as duas coisas.
    await session.waitForQuote(quotesBeforePin + 1, { requireCta: true });
  }
  // POSICAO APROXIMADA pede o aceite do cliente (`AddressStep.tsx`, bloco
  // `reviewRef`, desde `ff60d025` de 22/09): sem marcar "Conferi a rua e o
  // numero", o envio so rola a tela ate a caixa e o percurso para no endereco.
  // E um passo de verdade para o cliente, entao e contado; quando o mapa
  // confirma a porta a caixa nao existe e nada e tocado.
  const approximateReview = ".shop-check:not(.shop-address__without-number)";
  if (await session.visible(approximateReview)) {
    await session.tap(approximateReview, {
      label: "Conferi a rua e o numero (posicao aproximada)",
    });
  }
  await session.tap(".shop-bar button[type='submit']", {
    label: "Usar este endereco",
  });
  await session.waitFor(".shop-co");
  await session.probe("checkout (entrega)");
}

/**
 * ABRIR O CUPOM E APLICAR UM CODIGO — o gesto dos dois percursos de cupom.
 *
 * O bloco do cupom so nasce depois que a cotacao inicial de retirada devolve
 * o ECO do subtotal (`App.tsx`, o `useEffect` de cotacao no checkout;
 * `serverUnderstandsCoupons`): esperar por `.shop-co__couponopen` e esperar
 * por essa cotacao. Tres passos: abrir ("Tenho um cupom"), digitar, aplicar.
 */
async function openCouponAndApply(session, code) {
  await session.waitFor(".shop-co__couponopen");
  await session.tap(".shop-co__couponopen", { label: "Tenho um cupom" });
  await session.fill(".shop-co__coupon input[type='text']", code, {
    label: "Codigo do cupom",
  });
  await session.tapByText(".shop-co__coupon button", "Aplicar", {
    label: "Aplicar cupom",
  });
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
      await driveDeliveryToCheckout(session, { adjustPin: this.adjustPin });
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
      // Loja 2.0 (17/11/2026): o configurador e por etapas e abre na primeira
      // etapa que falta, que e o grupo obrigatorio. A opcao continua sendo um
      // `<label>` (o input segue escondido), so mudou a casca.
      await session.tap(
        ":is(.shop-pv6__chips, .shop-pv6__cards) > label:first-of-type",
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
      // UX2 perguntava se o "Desfazer" ficava ao alcance do dedo depois de uma
      // remocao. Em 01/10/2026 o dono pediu para tira-lo (o mockup aprovado
      // nao o tem e a tela de operacao nao empilha cartao flutuante): a
      // remocao grava na hora e e ANUNCIADA na regiao viva da casca. A
      // pergunta passa a ser a que sobrou — a remocao foi percebida? — e a
      // prova e a linha sumir com o anuncio "<item> removido do pedido.".
      const lines = scope === ".shop-cart" ? `${scope} .shop-cart__line` : `${scope} .shop-order__line`;
      const before = await session.count(lines);
      if (scope === ".shop-cart") {
        // Quantity-one lines expose their real removal action in the stepper.
        await session.tap(`${scope} .shop-cart__line .shop-stepper button[aria-label^="Remover "]`, {
          label: "Remover item (remocao anunciada)",
        });
      } else {
        await session.tapByText(`${scope} .shop-order__link.is-danger`, "Remover", {
          label: "Remover item (remocao anunciada)",
        });
      }
      await session.recordRemovalAnnounced(lines, before, "remocao anunciada na regiao viva");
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
  {
    id: "pix-online",
    title: "Pix agora (pagamento dentro do site)",
    onlinePayment: PIX_ONLINE_POLICY,
    // O acompanhamento COMPLETO: e dele que `paymentStatus` chega a tela, e sem
    // ele o bloco de pagamento nao sabe dizer se o dinheiro entrou.
    tracking: {
      paymentStatus: "PENDING",
      awaitingPayment: true,
    },
    notes:
      "O primeiro percurso do gate que NAO termina em dinheiro. Mede o trilho curto do pre-pagamento: escolher Pix, enviar, e receber o copia-e-cola na confirmacao. O desfecho aqui e um texto que o cliente precisa conseguir copiar — sem ele a tela diz 'o codigo nao saiu', que e o desfecho de provedor fora do ar.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      await session.probe("cardapio");
      await session.tap(".shop-card__add", {
        label: "Adicionar item ao pedido (+ do card)",
      });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await session.tapByText(".shop-pay__card", "Pix", {
        label: "Pagar com Pix agora",
      });
      // A explicacao nasce SOB o card escolhido (`CheckoutScreen.tsx:1615`).
      // Esperar por ela e o que separa "o radio marcou" de "a tela respondeu".
      await session.waitFor(".shop-pay__expand .shop-pay__note");
      await session.probe("checkout (Pix agora)");
      await fillIdentityAndSend(session);

      // O DESFECHO CHEGOU A TELA? Para o Pix a pergunta e literal: existe um
      // codigo copiavel, e ele tem tamanho de codigo.
      await session.waitFor(".shop-pix__code");
      await session.probe("confirmacao (Pix agora)");
      const codigo = await session.textOf(".shop-pix__code");
      assert(
        typeof codigo === "string" && codigo.length >= 40,
        `MENU_PIX_CODE_MISSING: a confirmacao do Pix nao trouxe copia-e-cola utilizavel (${JSON.stringify(codigo)})`,
      );
      // O botao de copiar precisa estar ao alcance do dedo: um codigo de 100
      // caracteres sem copia-e-cola no celular e um pedido que ninguem paga.
      await session.recordReach(
        ".shop-pix button",
        "Copiar codigo Pix na confirmacao",
      );
      await session.recordCspEvidence();
    },
  },
  {
    id: "card-online",
    title: "Cartao agora (campos seguros do provedor)",
    onlinePayment: CARD_ONLINE_POLICY,
    tracking: {
      // PAGO — e o unico jeito de a tela mostrar o selo. O defeito de 27/08 foi
      // exatamente um pedido PAGO que a tela nao sabia dizer que estava pago.
      paymentStatus: "PAID",
    },
    notes:
      "O percurso que existe por causa da classe de defeito que derrubou producao duas vezes em agosto: a CSP barra um recurso do provedor e a tela nao reclama de nada. Ele carrega a biblioteca do CDN (script-src), faz o preflight dos campos (connect-src), monta os tres iframes (frame-src), DIGITA dentro deles, resolve bandeira e emite token (connect-src) e conta o que a politica recusou.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      await session.probe("cardapio");
      await session.tap(".shop-card__add", {
        label: "Adicionar item ao pedido (+ do card)",
      });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await session.tapByText(".shop-pay__card", "Cartão de crédito", {
        label: "Pagar com cartao agora",
      });
      await session.waitFor(".shop-cardpay");
      // AQUI E ONDE A CSP QUEBRADA VIRA UM NOME. Sem esta espera o percurso
      // seguiria digitando em retangulos vazios e morreria tres passos adiante,
      // com "o campo nao tem area visivel" — o sintoma, e nao a causa.
      await session.waitForCardForm();
      await session.probe("checkout (cartao agora)");

      await session.typeIntoSecureField(
        SECURE_FIELD_IDS.cardNumber,
        "5031433215406351",
        { label: "Numero do cartao (campo do provedor)" },
      );
      await session.typeIntoSecureField(
        SECURE_FIELD_IDS.expirationDate,
        "1130",
        { label: "Validade (campo do provedor)" },
      );
      await session.typeIntoSecureField(SECURE_FIELD_IDS.securityCode, "123", {
        label: "Codigo de seguranca (campo do provedor)",
      });

      // Os campos do TITULAR sao nossos: eles ficam deste lado da fronteira
      // porque nome e CPF nao sao dado de cartao.
      await session.fill(
        ".shop-cardpay input[autocomplete='cc-name']",
        "CLIENTE QUALIDADE",
        { label: "Nome impresso no cartao" },
      );
      await session.fill(
        ".shop-cardpay input[inputmode='numeric']",
        "11144477735",
        { label: "CPF do titular" },
      );
      await session.fill(
        ".shop-cardpay input[type='email']",
        "cliente@exemplo.com",
        { label: "E-mail do pagador" },
      );

      // A PAGINA DO CARTAO (#402/#405): os campos vivem numa pagina propria e
      // o checkout so volta depois de "Confirmar dados do cartao", que acende
      // quando o provedor declara os tres campos validos (`validityChange`).
      // Antes deste toque o percurso tentava digitar o telefone numa tela
      // escondida e morria em "elemento sem area visivel", com tokenRequests 0
      // — o gate ficou um dia inteiro sem provar o cartao (achado X4).
      await session.tap(".shop-cardpay__confirm", {
        label: "Confirmar dados do cartao",
      });
      await session.waitFor(".shop-co__block input[type='tel']");

      // O nome pelo `autocomplete` que so ele tem: o formulario do cartao
      // (titular, `input[type='text']`) continua montado, escondido, dentro de
      // um `.shop-co__block` ANTES dele — o seletor historico tocava o campo
      // invisivel e morria em "elemento sem area visivel".
      await fillIdentityAndSend(session, {
        nameSelector: ".shop-co__block input[autocomplete='name']",
      });
      // O SELO DE PAGO. `.shop-done2` ja foi esperado dentro do envio; o que
      // falta e o desfecho do DINHEIRO chegando a tela.
      await session.waitFor(".shop-order__paid, .shop-paid");
      await session.probe("confirmacao (cartao pago)");
      const evidence = await session.recordCspEvidence();
      // Explicito, alem do veredito de CSP: sem token emitido nao houve
      // cartao nenhum, so formulario.
      assert(
        evidence.tokenRequests >= 1 && evidence.chargedCard?.token,
        `MENU_CARD_TOKEN_NOT_ISSUED: tokenRequests=${evidence.tokenRequests}; o percurso do cartao terminou sem token emitido pelo provedor.`,
      );
      session.attest("cardTokenRequests", evidence.tokenRequests);
    },
  },
  {
    id: "card-online-refused",
    title:
      "Cartao recusado DE VEZ pelo provedor (400, causa 4037) e a saida pelo Pix",
    // Cartao E Pix online: a saida "Pagar com Pix" so existe onde a filial
    // recebe Pix — e ela que este percurso toca depois da recusa.
    onlinePayment: Object.freeze({ ...CARD_ONLINE_POLICY, pix: "offered" }),
    cardCreationRefusal: CARD_CREATION_REFUSAL_4037,
    tracking: {
      paymentStatus: "PENDING",
      awaitingPayment: true,
    },
    notes:
      "O P0 de 02/10/2026: cartao de R$ 0,10, o provedor recusou a CRIACAO (400, causa 4037) e a loja ficou em 'verificando pagamento' sem saida ate o cliente cancelar a mao. Mede o desfecho, nao o esforco (fora da catraca): a recusa aparece NO CHECKOUT com o motivo do servidor e as saidas, nenhuma confirmacao nasce, e 'Pagar com Pix' leva ao copia-e-cola com UM pedido criado.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      await session.tap(".shop-card__add", {
        label: "Adicionar item ao pedido (+ do card)",
      });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await session.tapByText(".shop-pay__card", "Cartão de crédito", {
        label: "Pagar com cartao agora",
      });
      await session.waitFor(".shop-cardpay");
      await session.waitForCardForm();
      await session.typeIntoSecureField(
        SECURE_FIELD_IDS.cardNumber,
        "5031433215406351",
        { label: "Numero do cartao (campo do provedor)" },
      );
      await session.typeIntoSecureField(
        SECURE_FIELD_IDS.expirationDate,
        "1130",
        { label: "Validade (campo do provedor)" },
      );
      await session.typeIntoSecureField(SECURE_FIELD_IDS.securityCode, "123", {
        label: "Codigo de seguranca (campo do provedor)",
      });
      await session.fill(
        ".shop-cardpay input[autocomplete='cc-name']",
        "CLIENTE QUALIDADE",
        { label: "Nome impresso no cartao" },
      );
      await session.fill(
        ".shop-cardpay input[inputmode='numeric']",
        "11144477735",
        { label: "CPF do titular" },
      );
      await session.fill(
        ".shop-cardpay input[type='email']",
        "cliente@exemplo.com",
        { label: "E-mail do pagador" },
      );
      await session.tap(".shop-cardpay__confirm", {
        label: "Confirmar dados do cartao",
      });
      await session.waitFor(".shop-co__block input[type='tel']");
      await fillIdentityAndSend(session, {
        nameSelector: ".shop-co__block input[autocomplete='name']",
        cardRefusal: true,
      });

      // O DESFECHO NA TELA: a recusa com o motivo do servidor, no checkout.
      // A frase e a do PERCURSO (`this`): a 4037 da criacao aqui, a mais longa
      // do emissor em `card-online-declined`, que reusa este roteiro.
      const copy = this.cardCreationRefusal;
      const expected = copy.messageByCause[copy.causes[0]];
      const refusal = await session.textOf(".shop-co__cardrefusal");
      // AS SAIDAS PELO MOTIVO (onda R4, contrato k1): na recusa por VALOR
      // outro cartao recebe a mesma recusa, entao a segunda saida NAO pode
      // aparecer; na do emissor ela e "Digitar de novo" (revisao de UX
      // da R4, m2: serve as seis frases do emissor); num DADO recusado ela e
      // "Corrigir dados" (o formulario volta com o que foi digitado). As
      // pontas sao exigidas.
      const second =
        copy.reason === "AMOUNT"
          ? null
          : copy.reason === "ISSUER_DECLINED"
            ? "Digitar de novo"
            : "Corrigir dados";
      assert(
        typeof refusal === "string" &&
          refusal.includes("Não foi possível pagar com cartão.") &&
          refusal.includes(expected) &&
          refusal.includes("Trocar para Pix") &&
          refusal.includes("Digitar de novo") === (second === "Digitar de novo") &&
          refusal.includes("Corrigir dados") === (second === "Corrigir dados") &&
          !refusal.includes("Usar outro cartão"),
        `MENU_CARD_REFUSAL_COPY: a recusa nao trouxe o titulo, o motivo e as saidas do motivo ${copy.reason} (${JSON.stringify(refusal)})`,
      );
      session.attest("cardRefusal", refusal);
      // O RODAPE NAO REPETE A RECUSA (revisao de UX da R4, M1): depois de uma
      // recusa por VALOR ou por DADO o rodape fazia "Pagar com cartao" com o
      // MESMO corpo e voltava com a MESMA recusa (tokens, criacoes e recusas
      // 1 -> 2). Agora nenhum controle visivel diz "Pagar com cartao" e o
      // rodape faz o mesmo que a saida do bloco; na recusa do EMISSOR tentar
      // de novo pelo rodape continua legitimo ("libere a compra no banco").
      const controls = await session.read(() =>
        [...document.querySelectorAll("button, a[href]")]
          .filter((node) => {
            const rect = node.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && getComputedStyle(node).visibility !== "hidden";
          })
          .map((node) => node.textContent?.replace(/\s+/g, " ").trim() ?? ""),
      );
      const footerVerb = await session.textOf(".shop-bar button");
      if (copy.reason !== "ISSUER_DECLINED") {
        const footerExpected = copy.reason === "AMOUNT" ? "Trocar para Pix" : second;
        assert(
          !controls.some((text) => text.includes("Pagar com cartão")) &&
            typeof footerVerb === "string" &&
            footerVerb.includes(footerExpected),
          `MENU_CARD_REFUSAL_FOOTER_LOOP: depois da recusa ${copy.reason} o rodape diz ${JSON.stringify(footerVerb)} e os controles visiveis sao ${JSON.stringify(controls.filter((text) => /cart/i.test(text)))}`,
        );
      }
      session.attest("cardRefusalFooter", footerVerb);
      // NUNCA "verificando": nenhuma confirmacao nasceu, e o texto da loja
      // inteira nao promete conferir um pagamento que o provedor recusou.
      const shell = await session.textOf(".shop");
      assert(
        !(await session.visible("[data-screen='tracking'], [data-screen='pix'], .shop-done2")) &&
          !/verificando/i.test(shell ?? ""),
        "MENU_CARD_REFUSAL_PENDING: a recusa definitiva virou acompanhamento/'verificando' em vez de ficar no checkout com as saidas",
      );
      const afterRefusal = await session.providerEvidence();
      assert(
        afterRefusal.creationRefusals === 1 &&
          afterRefusal.creationAttempts === 1 &&
          afterRefusal.tokenRequests >= 1,
        `MENU_CARD_REFUSAL_DOUBLE: o dublê nao recusou exatamente uma criacao com token (${JSON.stringify({ attempts: afterRefusal.creationAttempts, refusals: afterRefusal.creationRefusals, tokens: afterRefusal.tokenRequests })})`,
      );
      await session.probe("checkout (cartao recusado)");
      // As duas linhas tambem a 360 px (revisao de UX da R3, M3): o percurso
      // roda a 390, e o bloco da recusa e mais estreito a 360.
      await session.probeMessagesAtWidth(360, "checkout (cartao recusado)");

      if (second === "Corrigir dados") {
        // CORRIGIR DADOS NAO APAGA O FORMULARIO (revisao de UX da R4, m1, e
        // nota P3 do pagamento): a pagina do cartao volta com nome, CPF e
        // e-mail como a pessoa digitou, e o foco no campo do motivo (o CPF,
        // nesta recusa). So depois de "Confirmar" o rodape volta a "Pagar com
        // cartao" — e a saida pelo Pix continua a um toque, sem nova criacao.
        await session.tapByText(".shop-co__cardrefusal button", "Corrigir dados", {
          label: "Corrigir dados depois da recusa",
        });
        await session.waitFor("[data-card-page] .shop-cardpay__confirm");
        const kept = await session.read(() => {
          const value = (selector) => document.querySelector(selector)?.value ?? null;
          return {
            holder: value(".shop-cardpay input[autocomplete='cc-name']"),
            taxId: value(".shop-cardpay input[inputmode='numeric']"),
            email: value(".shop-cardpay input[type='email']"),
            focused: document.activeElement?.matches?.(".shop-cardpay input[inputmode='numeric']") ?? false,
          };
        });
        assert(
          kept.holder === "CLIENTE QUALIDADE" &&
            (kept.taxId ?? "").replace(/\D/g, "") === "11144477735" &&
            kept.email === "cliente@exemplo.com" &&
            kept.focused,
          `MENU_CARD_FIX_LOST_DATA: "Corrigir dados" nao trouxe o que foi digitado ou nao levou o foco ao CPF (${JSON.stringify(kept)})`,
        );
        session.attest("cardFixKept", kept);
        await session.tap(".shop-cardpay__confirm", {
          label: "Confirmar dados do cartao corrigidos",
        });
        await session.waitFor(".shop-co__block input[type='tel']");
        const again = await session.textOf(".shop-bar button");
        assert(
          typeof again === "string" && again.includes("Pagar com cartão"),
          `MENU_CARD_FIX_FOOTER: depois de conferir o cartao o rodape diz ${JSON.stringify(again)}`,
        );
        await session.tapByText(".shop-pay__card", "Pix", {
          label: "Pagar com Pix depois de corrigir",
        });
      } else {
      // A SAIDA: Pix. O toque passa pelo teste de ponto do harness (a saida
      // esta alcancavel), o verbo do rodape vira "Pagar com Pix" e o pedido
      // refeito chega ao copia-e-cola — sem nova tentativa de cartao. A saida
      // diz o que FAZ ("Trocar para Pix"); quem paga e o rodape (UX R3, m6).
      await session.tapByText(".shop-co__cardrefusal button", "Trocar para Pix", {
        label: "Trocar para Pix depois da recusa",
      });
      }
      await session.waitFor(".shop-pay__expand .shop-pay__note");
      const verb = await session.textOf(".shop-bar button[type='submit']");
      assert(
        typeof verb === "string" && verb.includes("Pagar com Pix"),
        `MENU_CARD_REFUSAL_PIX_VERB: depois de "Trocar para Pix" o rodape diz ${JSON.stringify(verb)}`,
      );
      await session.tap(".shop-bar button[type='submit']", {
        label: "Enviar pedido com Pix",
      });
      await session.waitFor(".shop-pix__code");
      await session.probe("confirmacao (Pix depois da recusa)");
      const final = await session.recordCspEvidence();
      assert(
        final.creationAttempts === 1,
        `MENU_CARD_REFUSAL_RETRIED_CARD: a saida pelo Pix tentou o cartao de novo (${final.creationAttempts} criacoes)`,
      );
    },
  },
  {
    id: "coupon-applied",
    title: "Retirada com cupom aplicado (link publico)",
    notes:
      "Prova da parede BLK-PUBLIC-LINK-001, 1 de 3. Mesmo destino de `pickup-simple`: a diferenca de passos E o custo do cupom (abrir, digitar, aplicar). A evidencia e o chip com o codigo e o valor, o corpo do pedido levando o cupom, e o total da confirmacao igual ao total com desconto que o servidor (dublado) fechou.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      await session.probe("cardapio");
      await session.tap(".shop-card__add", {
        label: "Adicionar item ao pedido (+ do card)",
      });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await openCouponAndApply(session, PUBLIC_LINK_COUPON.code);
      // O CHIP E A PROVA VISUAL de que o codigo pegou (CheckoutScreen, D1):
      // a UI so o mostra quando a cotacao voltou com `coupon.applied`.
      await session.waitFor(".shop-coupon-chip");
      session.attest("couponChip", await session.textOf(".shop-coupon-chip"));
      await session.probe("checkout (cupom aplicado)");
      await fillIdentityAndSend(session);
      const outcome = await session.attestOrderOutcome();
      // O que prova que o cupom VIAJOU e o token da cotacao no corpo do
      // pedido, com o codigo dentro — e nao um campo solto que o contrato
      // nao tem.
      assert(
        outcome.order?.couponCode === PUBLIC_LINK_COUPON.code &&
          outcome.order.discountCents > 0,
        `MENU_PUBLIC_LINK_COUPON_NOT_SENT: o pedido saiu sem o token da cotacao com cupom (${JSON.stringify(outcome.order)})`,
      );
      assert(
        outcome.confirmationTotalDigits === String(outcome.order.totalCents),
        `MENU_PUBLIC_LINK_TOTAL_MISMATCH: a confirmacao mostra ${JSON.stringify(outcome.confirmationTotal)} e o servidor fechou ${outcome.order.totalCents} centavos`,
      );
    },
  },
  {
    id: "coupon-refused",
    title: "Retirada com cupom recusado (link publico)",
    notes:
      "Prova da parede BLK-PUBLIC-LINK-001, 2 de 3. O mesmo caminho com um codigo que o servidor recusa (EXPIRADO): o cartao Nao aplicado com a frase generica aparece (e e anunciado), nenhum chip nasce, Fazer pedido NAO envia enquanto o cupom recusado estiver escolhido (02/10/2026) — a saida Remover cupom e fazer o pedido e o toque que envia —, o pedido sai SEM cupom e o total da confirmacao e o subtotal cheio. O nome e preenchido pelo seletor de autocomplete, que so o nome tem.",
    async drive(session) {
      await session.waitFor(".shop-card__add");
      await session.probe("cardapio");
      await session.tap(".shop-card__add", {
        label: "Adicionar item ao pedido (+ do card)",
      });
      const scope = await openOrderSurface(session);
      await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
      await session.waitFor(".shop-co");
      await openCouponAndApply(session, "EXPIRADO");
      // A recusa e o cartao "Nao aplicado" no bloco do cupom (02/10/2026): o
      // codigo continua a vista, a etiqueta nunca diz "aplicado" e, para o
      // VISITANTE, a linha de baixo e a frase generica de sempre — nenhum
      // motivo, nenhum oraculo. A mesma frase e anunciada pela regiao viva da
      // casca, que e o que o leitor de tela ouve.
      await session.waitFor(".shop-co__block .shop-coupon-refusal");
      const refusal = await session.textOf(".shop-co__block .shop-coupon-refusal");
      assert(
        typeof refusal === "string" &&
          refusal.includes("EXPIRADO") &&
          refusal.includes("Não aplicado") &&
          refusal.includes("Confira o código com a loja"),
        `MENU_PUBLIC_LINK_REFUSAL_MISSING: a recusa nao trouxe o codigo, a etiqueta e a frase generica (${JSON.stringify(refusal)})`,
      );
      const spoken = await session.textOf(SHELL_LIVE_REGION);
      assert(
        typeof spoken === "string" && spoken.includes("Cupom EXPIRADO não aplicado."),
        `MENU_PUBLIC_LINK_REFUSAL_SILENT: a regiao viva nao anunciou a recusa (${JSON.stringify(spoken)})`,
      );
      session.attest("refusal", refusal);
      assert(
        !(await session.visible(".shop-coupon-chip")),
        "MENU_PUBLIC_LINK_CHIP_ON_REFUSAL: a UI marcou um cupom que o servidor recusou",
      );
      await session.probe("checkout (cupom recusado)");
      await fillIdentityAndSend(session, {
        nameSelector: ".shop-co__block input[autocomplete='name']",
        couponRemediation: true,
      });
      const outcome = await session.attestOrderOutcome();
      assert(
        outcome.order &&
          outcome.order.couponCode === null &&
          outcome.order.discountCents === 0,
        `MENU_PUBLIC_LINK_REFUSED_COUPON_SENT: o pedido levou um cupom recusado (${JSON.stringify(outcome.order)})`,
      );
      assert(
        outcome.confirmationTotalDigits === String(outcome.order.totalCents),
        `MENU_PUBLIC_LINK_TOTAL_MISMATCH: a confirmacao mostra ${JSON.stringify(outcome.confirmationTotal)} e o servidor fechou ${outcome.order.totalCents} centavos`,
      );
    },
  },
  {
    id: "voucher-on-delivery",
    title: "Entrega paga com vale-refeicao na porta (link publico)",
    adjustPin: false,
    notes:
      "Prova da parede BLK-PUBLIC-LINK-001, 3 de 3. O mesmo endereco de `delivery-simple`; no checkout o cliente escolhe o vale. A evidencia e o corpo do pedido com `paymentIntent: VOUCHER_ON_DELIVERY` e a confirmacao dizendo 'Vale-refeição' (`t.payment.voucherPlaced`).",
    async drive(session) {
      await driveDeliveryToCheckout(session, { adjustPin: this.adjustPin });
      await session.tapByText(".shop-pay__card", "Vale-refeição", {
        label: "Pagar com vale-refeicao na entrega",
      });
      await session.probe("checkout (vale na entrega)");
      await fillIdentityAndSend(session);
      const outcome = await session.attestOrderOutcome();
      assert(
        outcome.order?.paymentIntent === "VOUCHER_ON_DELIVERY",
        `MENU_PUBLIC_LINK_VOUCHER_NOT_SENT: o pedido saiu com paymentIntent ${JSON.stringify(outcome.order?.paymentIntent)}`,
      );
      assert(
        outcome.confirmationFacts.includes("Vale-refeição"),
        `MENU_PUBLIC_LINK_VOUCHER_NOT_CONFIRMED: a confirmacao nao diz a forma de pagamento (${JSON.stringify(outcome.confirmationFacts)})`,
      );
    },
  },
  {
    id: "courier-portal",
    title:
      "Portal do motoboy v2: chegada, porta em passos, volta, Corridas e Ajustes (aparelho claro)",
    notes:
      "A pagina `/pedir/e/<token>` que o entregador abre pelo WhatsApp (outro documento do mesmo artefato, `courier.html`). GET dublado com a fixture do desenho; as POSTs devolvem a view mudada, e a tela so muda quando ela chega. A ultima parada exige o codigo da porta, e o percurso digita o errado antes do certo. So celular. O Portal v2 e escuro por desenho, em qualquer aparelho; o mesmo percurso roda com o aparelho no escuro em `courier-portal-dark`.",
    path: `/pedir/e/${COURIER_TOKEN}`,
    courierRun: true,
    viewports: ["mobile"],
    colorScheme: "light",
    async drive(session) {
      await driveCourierPortal(session);
    },
  },
  {
    id: "courier-portal-dark",
    title:
      "Portal do motoboy v2: chegada, porta em passos, volta, Corridas e Ajustes (aparelho escuro)",
    notes:
      'O mesmo percurso de `courier-portal` com `prefers-color-scheme: dark`: o Portal v2 e escuro por desenho e nao muda com o aparelho; este percurso prova que a preferencia do aparelho nao desmonta nada. O contraste e medido aqui, e nao estimado.',
    path: `/pedir/e/${COURIER_TOKEN}`,
    courierRun: true,
    viewports: ["mobile"],
    colorScheme: "dark",
    async drive(session) {
      await driveCourierPortal(session);
    },
  },
];

/* ── A sessao: quem conta os passos e roda as sondas ─────────────────────── */

function createSession({ cdp, viewport, journey }) {
  const interactions = [];
  const probes = [];
  const messageProbes = [];
  const marks = new Map();
  const derived = {};
  const foldChecks = [];
  const reachChecks = [];
  // O que um percurso do link publico ATESTA (texto do chip, frase da recusa,
  // livro do pedido). Nao e comparado pela catraca: e a evidencia que a parede
  // BLK-PUBLIC-LINK-001 pede para alguem ler.
  const attested = {};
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

    /**
     * DIGITAR DENTRO DO CAMPO DO PROVEDOR — a unica prova de que ele e operavel.
     *
     * `session.tap` NAO serve aqui, e a razao e estrutural: um clique num
     * iframe de outra origem nao produz evento `click` no documento da loja, e
     * a sentinela de `tapElement` esperaria para sempre por um efeito que nunca
     * chega. Pior — `elementFromPoint` devolve o proprio `<iframe>` e nunca o
     * que ha dentro dele, porque a politica de mesma-origem do navegador para
     * exatamente ali.
     *
     * Entao a prova muda de lado: o ponteiro e o teclado sao despachados no
     * ponto do campo, o navegador roteia para o widget do frame filho, e quem
     * confirma o recebimento e o PROPRIO documento do provedor, por
     * `postMessage`. Se a CSP tiver barrado o `frame-src`, nao ha iframe para
     * receber nada e este passo falha com o nome do campo — que e a frase que
     * faltava nos dois incidentes de agosto.
     *
     * Conta como UM passo digitado, igual a `fill`: para o cliente, preencher o
     * numero do cartao e um gesto so.
     */
    async typeIntoSecureField(containerId, value, { label } = {}) {
      const spot = await evaluate(
        cdp,
        (id) => {
          const host = document.getElementById(id);
          if (!host) {
            return { ok: false, reason: `contêiner ${id} nao existe na tela` };
          }
          const frame = host.querySelector("iframe");
          if (!frame) {
            return {
              ok: false,
              reason: `o provedor nao montou o campo em ${id} (nenhum iframe dentro do retangulo emprestado)`,
            };
          }
          frame.scrollIntoView({ block: "center", behavior: "instant" });
          const rect = frame.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) {
            return { ok: false, reason: `o campo ${id} nao tem area visivel` };
          }
          const x = Math.round(rect.left + rect.width / 2);
          const y = Math.round(rect.top + rect.height / 2);
          const hit = document.elementFromPoint(x, y);
          if (!hit || (hit !== frame && !frame.contains(hit))) {
            return {
              ok: false,
              reason: `o ponto (${x},${y}) do campo ${id} pertence a <${
                hit?.tagName?.toLowerCase() ?? "nada"
              }>, e nao ao campo do provedor`,
            };
          }
          return { ok: true, x, y, width: Math.round(rect.width) };
        },
        containerId,
      );
      assert(spot.ok, `MENU_SECURE_FIELD_UNREACHABLE: ${spot.reason}`);

      const base = { x: spot.x, y: spot.y, button: "left", clickCount: 1 };
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        ...base,
        buttons: 0,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        ...base,
        buttons: 1,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        ...base,
        buttons: 0,
      });
      await delay(60);
      /*
       * O CURSOR ENTRA NO CAMPO POR PEDIDO, e nao pelo ponteiro — e isto foi
       * MEDIDO antes de ser escrito.
       *
       * O toque acima chega: `document.activeElement` da loja passa a ser o
       * `<iframe>`. Mas o Chromium headless nao roteia o evento sintetico ate o
       * processo do provedor (o campo e um OOPIF), e o `<input>` la dentro
       * nunca recebe foco — nem `focus`, nem `keydown`, nem `input`.
       *
       * A saida NAO e simular a digitacao por dentro: isso mediria o nosso
       * dublê e nao a fronteira. O que se faz e pedir o foco ao unico lado que
       * pode dar (o documento do provedor, por `postMessage`) e continuar
       * digitando com eventos de teclado DE VERDADE, que o navegador roteia
       * para o widget focado — que agora e o do provedor.
       *
       * O que se perde: a prova de que o ponteiro sintetico atravessa a
       * fronteira do processo. O que se mantem, e e o que importa: o campo esta
       * na tela, alcancavel pelo mesmo teste de `elementFromPoint` do resto do
       * gate, e ACEITA TECLA. Se a CSP derrubar o `frame-src`, nao ha frame
       * para focar e o passo falha com o nome do campo.
       */
      await evaluate(
        cdp,
        (id) => {
          const frame = document.getElementById(id)?.querySelector("iframe");
          frame?.contentWindow?.postMessage(
            { __menuGateSecureFieldCommand: "focus" },
            "*",
          );
          return null;
        },
        containerId,
      );
      await waitForCondition(
        cdp,
        (kind) =>
          (globalThis.__menuGate?.provider?.fieldsFocused ?? []).includes(kind),
        secureFieldKindOf(containerId),
        4_000,
        `o campo ${containerId} do provedor aceitar o cursor`,
      );
      // TECLA POR TECLA, e nao `Input.insertText` — a diferenca foi medida
      // aqui. `insertText` e uma confirmacao de IME entregue ao widget RAIZ da
      // aba; o campo do provedor vive num processo proprio (site isolation
      // torna um iframe de outra origem um OOPIF), entao o texto era aceito
      // pela pagina e nunca chegava ao documento do provedor — os tres campos
      // ficavam vazios com a medicao dizendo que tudo subiu. `dispatchKeyEvent`
      // e roteado pelo navegador ate o widget FOCADO, que depois do toque acima
      // e o do provedor. E tambem o que o cliente faz.
      for (const character of value) {
        await typeCharacter(cdp, character);
      }

      // A CONFIRMACAO VEM DE DENTRO DO FRAME. Esperar por tempo aqui seria
      // reprovar por sorteio numa maquina lenta; esperar pelo eco do provedor e
      // esperar pelo unico fato que interessa.
      await waitForCondition(
        cdp,
        ({ kind, length }) =>
          (globalThis.__menuGate?.provider?.typed?.[kind] ?? 0) >= length,
        { kind: secureFieldKindOf(containerId), length: value.length },
        6_000,
        `o campo ${containerId} do provedor confirmar ${value.length} caracteres`,
      );
      record("type", label ?? containerId, {
        selector: `#${containerId}`,
        characters: value.length,
        provider: true,
      });
      await settleFrames(cdp);
    },

    /** O livro-caixa do provedor e a lista de recusas da propria politica. */
    providerEvidence() {
      return evaluate(cdp, () => ({
        ...(globalThis.__menuGate?.provider ?? {}),
        onBin: undefined,
        cspViolations: globalThis.__menuGate?.cspViolations ?? [],
      }));
    },

    /**
     * Espera o formulario do provedor estar DE PE: biblioteca carregada,
     * preflight respondido e os tres campos anunciados de dentro dos iframes.
     * E aqui que a CSP quebrada vira estouro de prazo com nome — em vez de um
     * formulario bonito que nao aceita tecla.
     */
    async waitForCardForm(timeoutMs = 12_000) {
      try {
        await waitForCondition(
          cdp,
          () => {
            const livro = globalThis.__menuGate?.provider;
            return Boolean(
              livro &&
              livro.sdkLoaded &&
              livro.preflight !== null &&
              livro.fieldsReady.length === 3,
            );
          },
          undefined,
          timeoutMs,
          "a biblioteca do provedor carregar e os tres campos seguros anunciarem que subiram",
        );
      } catch (error) {
        /*
         * A CAUSA, E NAO O SINTOMA.
         *
         * Sem este bloco a mensagem seria "os campos nao subiram" — que e o que
         * o cliente ve, e e tres passos a frente de onde se conserta. A politica
         * ja disse exatamente qual host recusou e em qual diretiva; jogar essa
         * lista dentro do erro e a diferenca entre meia hora de investigacao e
         * uma linha de `vite.config.ts`.
         */
        const evidence = await session.providerEvidence().catch(() => null);
        const blocked = (evidence?.cspViolations ?? []).filter((violation) =>
          /^https?:/i.test(violation.blockedURI ?? ""),
        );
        const diagnosis = blocked.length
          ? `A CSP DESTA PAGINA BARROU ${blocked.length} recurso(s) do provedor: ${JSON.stringify(
              blocked,
            )}. Nenhuma requisicao chegou a sair — o navegador recusou antes. Conserto: as origens em apps/menu/vite.config.ts (script-src/connect-src/frame-src) e o script-src que apps/menu/serve.mjs reescreve.`
          : `Nenhuma violacao de CSP registrada. Estado do provedor: sdk=${evidence?.sdkLoaded}, preflight=${evidence?.preflight}, montados=${JSON.stringify(evidence?.fieldsMounted)}, vivos=${JSON.stringify(evidence?.fieldsReady)}.`;
        throw new Error(`${error.message}\n  ${diagnosis}`);
      }
    },

    /** O texto de um elemento — usado onde o DESFECHO e uma string. */
    textOf(selector) {
      return evaluate(
        cdp,
        (candidate) => {
          const element = document.querySelector(candidate);
          return element ? (element.textContent ?? "").trim() : null;
        },
        selector,
      );
    },

    /**
     * Uma pergunta ao documento que nao cabe em `textOf`/`visible` (correcoes
     * da R4: os controles visiveis depois da recusa, os campos que "Corrigir
     * dados" tem de manter). So le: nenhum toque passa por aqui.
     */
    read(fn, argument) {
      return evaluate(cdp, fn, argument);
    },

    /**
     * O VEREDITO SOBRE A POLITICA E SOBRE O TRILHO — num lugar so.
     *
     * Duas naturezas de conclusao convivem aqui de proposito:
     *
     *   CATRACA (`session.tally`): quantos recursos a politica recusou e
     *   quantos campos do provedor faltaram. Sao contadores que so podem
     *   melhorar, e e neles que uma diretiva apagada aparece como numero;
     *
     *   FALHA DURA (`assert`): a medicao nao pode existir. Uma politica que
     *   barra o provedor nao produz um percurso pior — produz um percurso que
     *   nao acontece, e congelar zero ali seria fabricar baseline que aprova
     *   tudo.
     *
     * O CONTADOR CONTA HOSTS, e nao violacoes: com `advancedFraudPrevention`
     * ligado o SDK pendura um `<script>` inline que a politica bloqueia de
     * proposito, todo carregamento (`card-tokenization.ts:379-420`). Um
     * contador que ja nasce em 1 por ruido conhecido nao serve para notar o dia
     * em que virar 2.
     */
    async recordCspEvidence() {
      const evidence = await session.providerEvidence();
      const blocked = (evidence.cspViolations ?? []).filter((violation) =>
        /^https?:/i.test(violation.blockedURI ?? ""),
      );
      const wantsCard = Boolean(journey.onlinePayment?.card);
      session.tally("cspBlockedResources", blocked.length);
      session.tally(
        "secureFieldsMissing",
        wantsCard ? 3 - (evidence.fieldsReady?.length ?? 0) : 0,
      );

      assert(
        blocked.length === 0,
        `MENU_CSP_BLOCKED_PROVIDER: a politica desta pagina recusou ${blocked.length} recurso(s) do provedor de pagamento — ${JSON.stringify(
          blocked,
        )}. O cliente NAO ve erro nenhum quando isto acontece: os campos ficam na tela e nao aceitam tecla. Confira as origens em apps/menu/vite.config.ts e o script-src que apps/menu/serve.mjs reescreve.`,
      );
      if (!wantsCard) return evidence;

      assert(
        evidence.sdkLoaded === true,
        "MENU_CARD_SDK_NOT_LOADED: a biblioteca do provedor nao chegou a executar. Sem violacao de CSP na lista, o suspeito e o script-src ou o proprio endereco (CARD_SDK_URL).",
      );
      assert(
        evidence.preflight === "cache" || evidence.preflight === "source",
        `MENU_CARD_PREFLIGHT_BLOCKED: o preflight dos campos seguros nao respondeu (${evidence.preflight}). E o defeito de 27/08: sem secure-fields/api-static em connect-src os tres retangulos nunca viram campo.`,
      );
      assert(
        (evidence.fieldsReady ?? []).length === 3,
        `MENU_CARD_FIELDS_MISSING: so ${(evidence.fieldsReady ?? []).length} de 3 campos do provedor subiram (${JSON.stringify(evidence.fieldsReady)}). Formulario com um campo a menos parece incompleto por CSS, e nao por erro.`,
      );
      assert(
        (evidence.bins ?? []).length > 0,
        "MENU_CARD_BIN_SILENT: o campo do numero aceitou digitos e nao emitiu binChange — a bandeira nunca acende e paymentMethodId nao existe.",
      );
      assert(
        evidence.paymentMethodQueries > 0 && evidence.tokenRequests > 0,
        `MENU_CARD_API_NOT_CALLED: bandeira=${evidence.paymentMethodQueries}, token=${evidence.tokenRequests}. Sem api.mercadopago.com em connect-src o toque em Pagar morre no navegador, sem um byte na rede.`,
      );
      const charged = evidence.chargedCard;
      assert(
        charged && charged.token,
        "MENU_CARD_NOT_CHARGED: o pedido saiu sem token de cartao no corpo.",
      );
      assert(
        charged.deviceId === DEVICE_PROFILE,
        `MENU_CARD_DEVICE_PROFILE_MISSING: a cobranca saiu com deviceId ${JSON.stringify(charged.deviceId)}. E o defeito MUDO de 27/08: a cobranca sai identica a de quem usa bloqueador e o provedor recusa por risco.`,
      );
      // A FRONTEIRA DO ESCOPO PCI, conferida por conjunto exato: uma chave a
      // mais aqui e dado de portador atravessando o nosso servidor.
      assert(
        JSON.stringify(charged.keys) ===
          JSON.stringify(
            [
              "deviceId",
              "installments",
              "issuerId",
              "paymentMethodId",
              "payerDocument",
              "payerEmail",
              "token",
            ].sort(),
          ),
        `MENU_CARD_PCI_SURFACE_CHANGED: o corpo do cartao mudou de forma — ${JSON.stringify(charged.keys)}. Cada chave nova aqui e um dado do portador a mais atravessando o nosso servidor.`,
      );
      return evidence;
    },

    /** Um numero medido que entra na catraca sem ser contagem de passos. */
    tally(key, value) {
      derived[key] = value;
    },

    /** Evidencia em texto, para o relatorio — nunca para a catraca. */
    attest(key, value) {
      attested[key] = value;
    },

    /**
     * O LIVRO DO PEDIDO CONTRA A TELA DE CONFIRMACAO.
     *
     * `gate.order` e o que o dublê do backend anotou ao receber o POST
     * (forma de pagamento, cupom que valeu, desconto, total); a confirmacao
     * e o que o cliente le. Comparar os dois por DIGITOS (e nao por texto
     * formatado) evita amarrar a prova ao separador de milhar ou ao espaco
     * fino entre "R$" e o numero.
     */
    async attestOrderOutcome() {
      const outcome = await evaluate(cdp, () => {
        const done = document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2");
        const facts = done
          ? [...done.querySelectorAll("dd")].map((node) =>
              (node.textContent ?? "").replace(/\s+/g, " ").trim(),
            )
          : [];
        const total = done?.querySelector(".shop-order__items h2 > span, .shop-order__amount")?.textContent?.trim() ?? facts.find((text) => text.startsWith("R$")) ?? null;
        return {
          order: globalThis.__menuGate?.order ?? null,
          quotes: globalThis.__menuGate?.publicLinkQuotes ?? [],
          confirmationFacts: facts,
          confirmationTotal: total,
          confirmationTotalDigits: total ? total.replace(/\D/g, "") : null,
        };
      });
      Object.assign(attested, outcome);
      return outcome;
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

    quoteCount() {
      return evaluate(cdp, () => globalThis.__menuGate?.calls?.quote ?? 0);
    },

    /**
     * Espera a N-esima cotacao ter sido servida — e, quando pedido, o CTA sair
     * de "Calculando…".
     *
     * Esperar por TEMPO seria a receita do gate que reprova por sorteio: 420ms
     * de debounce numa maquina ociosa e 420ms numa maquina com o CI rodando
     * junto sao a mesma constante e dois instantes diferentes. Esperar pelo
     * ESTADO nao depende de quanto a maquina estava ocupada.
     * As jornadas de entrega so esperam depois de completar o endereco e
     * exigem tambem o CTA habilitado, antes de tentar usar a cotacao.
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
      // A regra das duas linhas em cada tela que o percurso visita no celular
      // (03/10/2026). Fica FORA da catraca: mensagem de tres linhas nao e
      // divida que se congela, e falha a rodada (ver `main`). So na LOJA: o
      // portal do motoboy (`journey.path`) tem publico, desenho e gate proprios.
      if (messageRuleApplies(viewport) && !journey.path) {
        messageProbes.push(
          await evaluateWithArgument(cdp, messageLinesProbe, { surface }),
        );
      }
    },

    /**
     * A REGRA DAS DUAS LINHAS NUMA SEGUNDA LARGURA, na mesma tela (revisao de
     * UX da R3, M3). Os percursos rodam a 390; um bloco que so aparece no fim
     * de um roteiro longo (a recusa do cartao) precisa da medida a 360 sem
     * refazer o roteiro. Troca a largura, mede, e devolve a de antes — sem
     * passo, sem toque. Fora do celular nao faz nada (a regra e do celular).
     */
    async probeMessagesAtWidth(width, surface) {
      if (!messageRuleApplies(viewport) || journey.path) return;
      const metrics = (w) => ({
        width: w,
        height: viewport.height,
        deviceScaleFactor: viewport.deviceScaleFactor,
        mobile: false,
        screenWidth: w,
        screenHeight: viewport.height,
      });
      await cdp.send("Emulation.setDeviceMetricsOverride", metrics(width));
      try {
        await settleFrames(cdp);
        await waitForStableStructure(cdp, 2_000);
        messageProbes.push(
          await evaluateWithArgument(cdp, messageLinesProbe, {
            surface: `${surface} @${width}`,
          }),
        );
      } finally {
        await cdp.send(
          "Emulation.setDeviceMetricsOverride",
          metrics(viewport.width),
        );
        await settleFrames(cdp);
      }
    },

    /** Quantos elementos casam com `selector` agora (sem tocar em nada). */
    count(selector) {
      return evaluate(cdp, (candidate) => document.querySelectorAll(candidate).length, selector);
    },

    /**
     * A REMOCAO FOI PERCEBIDA? (01/10/2026, no lugar da sonda do "Desfazer".)
     *
     * O dono pediu para tirar o "Desfazer" e o mockup aprovado nao o tem; a
     * pergunta que a sonda antiga fazia continua valendo — o cliente que tirou
     * um item sem querer FICA SABENDO? — e a resposta agora sao duas provas
     * juntas: a linha some da sacola e a regiao viva da casca anuncia
     * "<item> removido do pedido.". Sem as duas no prazo o percurso para com
     * `MENU_TIMEOUT_WAITING`, que e falha dura, e nao uma catraca que se
     * acostuma.
     */
    async recordRemovalAnnounced(lineSelector, before, label) {
      const result = await waitForCondition(
        cdp,
        ({ lines, previous, region }) => {
          const spoken = document.querySelector(region)?.textContent?.trim() ?? "";
          const remaining = document.querySelectorAll(lines).length;
          return remaining < previous && /removido do pedido\.$/.test(spoken)
            ? { remaining, spoken }
            : false;
        },
        { lines: lineSelector, previous: before, region: SHELL_LIVE_REGION },
        5_000,
        label,
      );
      attested.removalAnnounced = result.spoken;
      return result;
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

    async finish(driveError, providerDouble = null) {
      const runtime = await evaluate(cdp, () => ({
        errors: globalThis.__menuGate?.runtimeErrors ?? [],
        network: globalThis.__menuGate?.calls ?? {},
        longTimers: globalThis.__menuGate?.longTimers ?? [],
        clockOffsetMs: globalThis.__menuGate?.clockOffsetMs ?? 0,
        courierKeys: globalThis.__menuGate?.courierKeys ?? [],
        shadowAccepted: Boolean(globalThis.__menuGate?.shadowAccepted),
        cspViolations: globalThis.__menuGate?.cspViolations ?? [],
        provider: {
          ...(globalThis.__menuGate?.provider ?? {}),
          onBin: undefined,
        },
        confirmation: (() => {
          const done = document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2");
          if (!done) return null;
          const total = done.querySelector(".shop-order__items h2 > span, .shop-order__amount")?.textContent?.trim() ?? [...done.querySelectorAll("dd")]
            .map((node) => (node.textContent ?? "").trim())
            .find((text) => text.startsWith("R$"));
          return {
            visible: true,
            title: (
              done.querySelector(".shop-order__heading h1, .shop-done2__title")?.textContent ?? ""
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

      /*
       * HERMETISMO NAO E PROMESSA, E MEDICAO.
       *
       * O relatorio deste gate afirma que nada sai da maquina. Nos percursos
       * com dublê de provedor a afirmacao passa a ser conferida: uma URL das
       * origens do provedor que o dublê nao reconheca vira falha DURA, e nao um
       * 404 discreto. Sem isto, uma dependencia nova da biblioteca viraria uma
       * chamada real para a internet dentro de uma rodada que se declara
       * hermetica — e o gate passaria a depender do CDN do provedor estar no ar.
       */
      if (providerDouble?.unmapped.length) {
        hardFailures.push(
          `o dublê do provedor nao reconheceu ${providerDouble.unmapped.length} requisicao(oes): ${JSON.stringify(
            providerDouble.unmapped.slice(0, 4),
          )}`,
        );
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
        // So o portal do motoboy escreve aqui; nos percursos da loja a lista
        // fica vazia e nao entra no relatorio.
        ...(runtime.courierKeys?.length
          ? { courierIdempotencyKeys: runtime.courierKeys }
          : {}),
        runtimeErrors: runtime.errors,
        cspViolations: runtime.cspViolations,
        provider: providerDouble
          ? { ...runtime.provider, servedByDouble: providerDouble.served }
          : null,
        ...(PUBLIC_LINK_JOURNEY_IDS.has(journey.id)
          ? { publicLink: attested }
          : {}),
        abandonment,
        // As violacoes da regra das duas linhas, sem repetir a mesma frase
        // vista em duas telas do percurso. Fora de `abandonment` de proposito:
        // a catraca nao conta isto, a rodada reprova (`main`).
        messageLines: {
          surfaces: messageProbes.length,
          violations: [
            ...new Set(messageProbes.flatMap((probe) => probe.violations)),
          ],
        },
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
    unmeasurableContrastEvidence: [],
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
    for (const element of probe.unmeasurableContrastEvidence ?? []) {
      merged.unmeasurableContrastEvidence.push(`${probe.surface}: ${element}`);
    }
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
  // QUAL texto ficou sem medida (02/10/2026): o numero sozinho dizia "piorou
  // de 0 para 1" e mandava a pessoa adivinhar onde. So diagnostico — a
  // catraca continua contando `unmeasurableContrast`.
  const unmeasurableContrastEvidence = [];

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
    // A barra de abas delimita a janela de conteúdo rolável. Um controle do
    // fluxo inteiramente abaixo dela não está disponível nesta dobra; ele é
    // medido depois de rolar. Só recortar se há rolagem suficiente para trazer
    // o controle inteiro acima da barra. Um controle fixo (p.ex. Desfazer), um
    // ancestral fixo/sticky ou o último controle sem espaço continuam cobertos.
    const navigation = document.querySelector(".shop-tabbar");
    if (navigation && !navigation.contains(element) && visible(navigation)) {
      const navStyle = getComputedStyle(navigation);
      const navRect = navigation.getBoundingClientRect();
      let inFlow = true;
      for (let node = element; node; node = node.parentElement) {
        const position = getComputedStyle(node).position;
        if (position === "fixed" || position === "sticky") { inFlow = false; break; }
      }
      const scroller = document.scrollingElement;
      const remainingScroll = scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : 0;
      const scrollBlocked = [document.documentElement, document.body].some((node) =>
        /^(hidden|clip)$/.test(getComputedStyle(node).overflowY));
      if (inFlow && !scrollBlocked && navStyle.position === "fixed" &&
          navRect.left <= 0 && navRect.right >= document.documentElement.clientWidth &&
          navRect.bottom >= globalThis.innerHeight && navRect.top > 0 &&
          remainingScroll >= Math.max(0, rect.bottom - navRect.top)) {
        bottom = Math.min(bottom, navRect.top);
      }
    }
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
    // `.shop-co__toggle` saiu (revisao de engenharia da R3, E11): a classe
    // nao existe mais no produto, e um seletor sem alvo so parece cobrir.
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
    /*
     * A ALCA DA FOLHA NAO E CONTROLE MORTO (onda R3, m25). Ela ARRASTA e fecha
     * a partir de 88 px (`Sheet.tsx`, desde 68ca0914) e e `aria-hidden` de
     * proposito: e um gesto redundante (Escape, o X e o fundo ja fecham). Esta
     * sonda so sabe TOCAR, e um toque numa alca nao faz nada — por isso ela a
     * contava como afordancia falsa. A exclusao e estreita (classe, cursor de
     * arrasto E `aria-hidden`), e a prova de que o gesto existe e o arrasto
     * real de `auditOpenSheet` no PUB-03: alca que nao responde reprova la.
     */
    if (
      cursor === "grab" &&
      element.getAttribute("aria-hidden") === "true" &&
      element.matches(".shop-sheet__grab")
    ) {
      continue;
    }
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
  // `.shop-sheet` ou qualquer dialogo modal declarado (o selo "Pagamento
  // aprovado" e um `<section role="dialog" aria-modal="true">` em tela cheia,
  // fora do Sheet): o fundo atras de um modal nao e alvo de toque, por
  // construcao — e a mesma semantica escrita logo acima.
  const layer =
    document.querySelector(".shop-sheet") ??
    document.querySelector("[role='dialog'][aria-modal='true']");
  const layerScope = layer ?? document;
  for (const element of layerScope.querySelectorAll(INTERACTIVE)) {
    if (!visible(element)) continue;
    // CONTEUDO QUE O NAVEGADOR NAO DESENHA nao pode perder o toque. O campo de
    // observacao mora num `<details>` fechado; no Chromium 141 o conteudo
    // fechado continua com caixa de layout (`content-visibility: hidden`), e
    // `elementFromPoint` devolve o aviso de privacidade logo abaixo. Medido em
    // 24/09 no percurso do vale: os dois "cobertos" tinham
    // `closest("details:not([open])")` e `checkVisibility()` falso.
    if (element.checkVisibility?.({ contentVisibilityAuto: true }) === false) {
      continue;
    }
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
      if (unmeasurableContrastEvidence.length < 12) {
        unmeasurableContrastEvidence.push(describe(element));
      }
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
    unmeasurableContrastEvidence,
  };
}

/**
 * NO MAXIMO DUAS LINHAS POR MENSAGEM, E BOTAO SEM APERTO (pedido do dono,
 * 03/10/2026, com quatro capturas da loja no ar a ~390 px: o aviso da mesa em
 * tres linhas com o "Tentar novamente" espremido numa pilula de duas, a sacola
 * do topo com o numero vazando pela borda, o aviso de fechada em quatro linhas
 * e as condicoes do cupom de boas-vindas em cinco). "Nao gosto que tenha mais
 * de 2 linhas a mensagem" vira regra MEDIDA, nao gosto revisado no olho:
 *
 *   1. MENSAGEM <= 2 LINHAS. Mensagem e aviso, alerta, erro, nota de status,
 *      condicao de cupom e o texto dos banners: `[role=alert]`,
 *      `[role=status]` e as classes de aviso da loja (lista abaixo). Conta as
 *      CAIXAS DE LINHA do texto (Range.getClientRects agrupado por linha), sem
 *      o texto dos controles de dentro — o botao do aviso e medido pela regra
 *      2. Mede so a mensagem mais externa: o aviso inteiro e que precisa caber,
 *      nao cada pedaco dele.
 *   2. ROTULO DE BOTAO NUMA LINHA SO. Cada trecho de texto de um botao ocupa
 *      uma linha; "Tentar novamente" quebrado em "Tentar / novamente" reprova.
 *      Controles COMPOSTOS, que tem varias linhas por desenho (o cartao do
 *      produto com nome e descricao, a opcao com titulo e explicacao), ficam de
 *      fora pela lista `COMPOSITE` — cada um com o motivo.
 *   3. BOTAO COM CAIXA (borda, fundo proprio ou sombra) tem >= 8 px entre o
 *      texto e a borda dos dois lados e >= 44 px de alvo; dentro de um aviso,
 *      fica a >= 12 px das bordas do aviso. E o "apertado, encostado na borda"
 *      das capturas, em numero.
 *      LINHA DE LISTA (regra esclarecida na onda R5, achado A5): a regra 3
 *      protege BOTAO e CHIP. Uma linha de lista de largura inteira dentro de um
 *      cartao com margem ("Meus enderecos", "Formas de pagamento" na Conta) nao
 *      tem caixa propria — so o divisor de cima/baixo —, e o respiro dela e o
 *      do CARTAO. Por isso a linha e medida contra o cartao: o texto tem de
 *      ficar a >= 8 px da borda do cartao que a veste. Linha de lista aqui e o
 *      botao cuja unica caixa e o divisor (sem fundo proprio, sem sombra, sem
 *      borda dos lados) e que ocupa a largura inteira do conteudo do pai; o
 *      alvo de 44 px continua medido na propria linha.
 *
 * O que NAO e mensagem: regiao `.shop-sr` (so leitor de tela, 1 px), texto
 * escondido, e o que mora dentro de um controle composto (ja coberto pela
 * regra 2). A regra vale a 360 e 390 px com texto em 100% — com o texto em
 * 200% (PUB-03 `text-200`) quebrar mais e o comportamento certo.
 */
/**
 * A INTEGRIDADE DO TEXTO E DOS CONTROLES (revisao de UX da R5). Roda na
 * pagina. Para cada seletor:
 *   - `whole`: o retangulo do controle cabe no retangulo PINTADO (a tela
 *     cortada por todo ancestral com overflow hidden/clip) — o "Aplicar" que o
 *     cartao do cupom cortava a 390 px reprova aqui;
 *   - `unbroken`: o texto visivel ocupa UMA linha (o codigo do cupom, o
 *     dinheiro; o total e um ticker de colunas `overflow: hidden`: os
 *     digitos escondidos acima e abaixo da coluna nao contam, como na regra
 *     das duas linhas);
 *   - `words`: nenhuma palavra ocupa duas linhas.
 * Um seletor sem nenhum elemento visivel tambem reprova: prova que nao achou o
 * que medir nao e prova.
 */
function textIntegrityProbe({ whole, unbroken, words }) {
  const problems = [];
  const measured = [];
  const visible = (element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1 && getComputedStyle(element).visibility !== "hidden";
  };
  // O retangulo em que o elemento ainda e PINTADO: a tela (na horizontal)
  // cortada por todo ancestral com overflow hidden/clip, eixo a eixo.
  const clipOf = (element) => {
    let clip = { left: 0, top: -1e9, right: innerWidth, bottom: 1e9 };
    for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      const clipsX = /^(hidden|clip)$/.test(style.overflowX);
      const clipsY = /^(hidden|clip)$/.test(style.overflowY);
      if (!clipsX && !clipsY) continue;
      const box = node.getBoundingClientRect();
      if (clipsX) clip = { ...clip, left: Math.max(clip.left, box.left), right: Math.min(clip.right, box.right) };
      if (clipsY) clip = { ...clip, top: Math.max(clip.top, box.top), bottom: Math.min(clip.bottom, box.bottom) };
    }
    return clip;
  };
  const describe = (element) =>
    `<${element.tagName.toLowerCase()}${element.classList.length ? "." + [...element.classList].slice(0, 2).join(".") : ""}> "${(element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
  // As caixas PINTADAS (cada uma com o recorte do proprio texto), agrupadas
  // em linhas pelo centro vertical. Caixa com menos da metade da altura
  // visivel e o digito escondido do ticker, nao uma linha.
  const linesOf = (pieces) => {
    const boxes = [];
    for (const { box, clip } of pieces) {
      if (box.width < 1 || box.height < 1) continue;
      const top = Math.max(box.top, clip.top);
      const bottom = Math.min(box.bottom, clip.bottom);
      const left = Math.max(box.left, clip.left);
      const right = Math.min(box.right, clip.right);
      if (right - left < 1 || bottom - top < (box.bottom - box.top) / 2) continue;
      boxes.push({ top, bottom });
    }
    boxes.sort((a, b) => a.top + a.bottom - (b.top + b.bottom));
    const lines = [];
    for (const box of boxes) {
      const center = (box.top + box.bottom) / 2;
      const line = lines.find((candidate) => center > candidate.top && center < candidate.bottom);
      if (line) {
        line.top = Math.min(line.top, box.top);
        line.bottom = Math.max(line.bottom, box.bottom);
      } else {
        lines.push({ ...box });
      }
    }
    return lines.length;
  };
  // Os textos visiveis do elemento, fora a copia para leitor de tela.
  const textNodes = (root) => {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.trim() || !node.parentElement || node.parentElement.closest(".shop-sr")) continue;
      nodes.push(node);
    }
    return nodes;
  };
  const each = (selector, kind, check) => {
    const found = [...document.querySelectorAll(selector)].filter(visible);
    if (found.length === 0) problems.push(`${kind}: nenhum ${selector} visivel para medir`);
    for (const element of found) check(element);
  };
  const piecesOf = (node, start, end) => {
    const range = document.createRange();
    if (start === undefined) range.selectNodeContents(node);
    else {
      range.setStart(node, start);
      range.setEnd(node, end);
    }
    // A partir do PAI do texto, inclusive (a coluna do ticker corta o digito).
    const clip = clipOf(node);
    return [...range.getClientRects()].map((box) => ({ box, clip }));
  };
  for (const selector of whole) {
    each(selector, "controle inteiro", (element) => {
      const rect = element.getBoundingClientRect();
      const clip = clipOf(element);
      const cut = Math.round(Math.max(0, clip.left - rect.left) + Math.max(0, rect.right - clip.right));
      measured.push({ kind: "whole", element: describe(element), left: Math.round(rect.left), right: Math.round(rect.right), clipLeft: Math.round(clip.left), clipRight: Math.round(clip.right), cut });
      if (cut > 1) problems.push(`o controle esta cortado em ${cut} px: ${describe(element)}`);
    });
  }
  for (const selector of unbroken) {
    each(selector, "texto numa linha", (element) => {
      const lines = linesOf(textNodes(element).flatMap((node) => piecesOf(node)));
      measured.push({ kind: "unbroken", element: describe(element), lines });
      if (lines > 1) problems.push(`o texto partiu no meio (${lines} linhas): ${describe(element)}`);
    });
  }
  for (const selector of words) {
    each(selector, "palavras inteiras", (element) => {
      let worst = 0;
      let broken = null;
      for (const node of textNodes(element)) {
        for (const match of node.textContent.matchAll(/\S+/g)) {
          const lines = linesOf(piecesOf(node, match.index, match.index + match[0].length));
          if (lines > worst) worst = lines;
          if (lines > 1 && !broken) broken = match[0];
        }
      }
      measured.push({ kind: "words", element: describe(element), maxLinesPerWord: worst });
      if (broken) problems.push(`a palavra "${broken}" partiu no meio: ${describe(element)}`);
    });
  }
  return { problems, measured };
}

function messageLinesProbe({
  surface,
  maxLines = 2,
  minTextInsetPx = 8,
  minTargetPx = 44,
  minEdgeGapPx = 12,
}) {
  const MESSAGE = [
    "[role='alert']",
    "[role='status']",
    ".shop-home-aviso",
    ".shop-notice",
    ".shop-note",
    ".shop-error",
    ".shop-field__error",
    ".shop-card__blocked",
    ".shop-coupons__notice",
    ".shop-orders__notice",
    // No cartao do cupom a MENSAGEM e a frase do motivo; a linha de cima e o
    // codigo com a etiqueta (como o codigo do cupom de boas-vindas).
    ".shop-coupon-refusal__why",
    ".shop-welcome__terms",
    ".shop-gift__text",
    ".shop-orderbar__hint",
    ".shop-offline",
    ".shop-notification",
    // O BANNER CAMPO A CAMPO (revisao de UX da R4, m5): a chamada, o titulo e
    // o subtitulo, cada um com no maximo 2 linhas — a mesma unidade da linha
    // "No celular" da aba (`PLACES` de `measure-storefront-phone-lines.mjs`).
    // Antes o `.shop-banner__copy` inteiro contava como UMA mensagem: um
    // banner com os tres campos (1+1+1) ja reprovava, e a regra nunca tinha
    // medido nada porque nenhum fixture do gate tinha banner.
    ".shop-banner__eyebrow",
    ".shop-banner__copy > strong",
    ".shop-banner__copy > span:not(.shop-banner__eyebrow):not(.shop-banner__offer)",
    // A frase do Clube (o padrao e NOSSO; revisao de UX da R4, M3): o teaser
    // diz o que o Clube faz em ate 2 linhas, como a aba avisa ao dono.
    ".shop-club-teaser__description",
    // O corpo do desfecho do acompanhamento (onda R4: o cartao recusado) e
    // frase NOSSA, logo abaixo do titulo; o motivo do ticket, quando aparece,
    // e o paragrafo seguinte e e texto livre da loja — fica de fora, como o
    // aviso que o dono escreve (E12 da R3).
    ".shop-order__ending > h2 + p",
  ].join(",");
  // Controles com varias linhas POR DESENHO. Cada entrada tem dono e motivo:
  //   .shop-card__hit   o cartao do produto (nome, descricao, preco);
  const COMPOSITE = [".shop-card__hit"].join(",");
  // So para as regras dos BOTOES (2 e 3): o banner que leva a um produto ou
  // categoria e um `<button>` com chamada, titulo e subtitulo POR DESENHO —
  // varias linhas, como o cartao do produto. Os campos dele continuam medidos
  // pela regra 1, cada um com no maximo 2 linhas (por isso ele nao entra em
  // `COMPOSITE`, que tira a mensagem de dentro do controle da regra 1).
  const COMPOSITE_BUTTON = [COMPOSITE, ".shop-banner"].join(",");
  // SEM EXCECAO PARA TEXTO DO SERVIDOR (integracao da R3, 03/10/2026). A recusa
  // do cartao (`.shop-co__cardrefusal`, P0 de 02/10/2026) era a unica: o motivo
  // vinha da tabela de causas da API com ~100 caracteres. A tabela
  // (`MENSAGEM_DE_RECUSA_NA_CRIACAO` em `payment-charges.service.ts`) caiu para
  // no maximo 50 caracteres, e a regra das duas linhas voltou a valer no bloco.
  const CONTROL =
    "button,a[href],[role='button'],[role='link'],input,select,textarea,summary,label";
  const violations = [];
  const measured = [];

  const shown = (element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 2 || rect.height <= 2) return false;
    if (
      element.checkVisibility &&
      !element.checkVisibility({
        contentVisibilityAuto: true,
        opacityProperty: true,
        visibilityProperty: true,
      })
    ) {
      return false;
    }
    return getComputedStyle(element).display !== "none";
  };
  const describe = (element) => {
    const classes = [...element.classList].slice(0, 3).join(".");
    const text = (element.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    return `<${element.tagName.toLowerCase()}${classes ? `.${classes}` : ""}> "${text}"`;
  };
  /**
   * O retangulo em que um elemento ainda e PINTADO: a janela cortada por todo
   * ancestral com `overflow` diferente de `visible`. Texto fora dele nao
   * existe para quem olha — os digitos que o contador de preco guarda acima e
   * abaixo do visivel (`PriceTicker`) contavam como texto vazando do botao.
   */
  const clipCache = new Map();
  const clipOf = (element) => {
    if (clipCache.has(element)) return clipCache.get(element);
    let clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight * 50 };
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      // So o que CORTA (hidden/clip). Um rolador (auto/scroll) guarda texto
      // que a pessoa alcanca rolando — esse continua sendo medido.
      if (!/^(hidden|clip)$/.test(style.overflowX) && !/^(hidden|clip)$/.test(style.overflowY)) continue;
      const box = node.getBoundingClientRect();
      clip = {
        left: Math.max(clip.left, box.left),
        top: Math.max(clip.top, box.top),
        right: Math.min(clip.right, box.right),
        bottom: Math.min(clip.bottom, box.bottom),
      };
    }
    clipCache.set(element, clip);
    return clip;
  };
  /** As caixas de linha do texto de `root` que `accept` deixa contar. */
  const linesOf = (root, accept) => {
    const boxes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.trim()) continue;
      const parent = node.parentElement;
      if (!parent || !accept(parent)) continue;
      if (
        parent.checkVisibility &&
        !parent.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      ) {
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      const clip = clipOf(parent);
      for (const box of range.getClientRects()) {
        if (box.width < 1 || box.height < 1) continue;
        const left = Math.max(box.left, clip.left);
        const right = Math.min(box.right, clip.right);
        const top = Math.max(box.top, clip.top);
        const bottom = Math.min(box.bottom, clip.bottom);
        // Menos da metade da altura pintada: e o digito escondido do contador,
        // nao uma linha de texto.
        if (right - left < 1 || bottom - top < (box.bottom - box.top) / 2) continue;
        boxes.push({ top, bottom, left, right });
      }
    }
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
        line.left = Math.min(line.left, box.left);
        line.right = Math.max(line.right, box.right);
      } else {
        lines.push({ ...box });
      }
    }
    return lines;
  };
  /** Fundo efetivo (primeira cor nao transparente subindo a arvore). */
  const backgroundOf = (element) => {
    for (let node = element; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (color && !/rgba\([^)]*,\s*0\)$/.test(color) && color !== "transparent") {
        return color;
      }
    }
    return "rgb(255, 255, 255)";
  };
  const hasBox = (element) => {
    const style = getComputedStyle(element);
    const border = ["Top", "Right", "Bottom", "Left"].some(
      (side) =>
        Number.parseFloat(style[`border${side}Width`]) > 0 &&
        !/rgba\([^)]*,\s*0\)$/.test(style[`border${side}Color`]),
    );
    const own = style.backgroundColor;
    const fill =
      own &&
      own !== "transparent" &&
      !/rgba\([^)]*,\s*0\)$/.test(own) &&
      own !== backgroundOf(element.parentElement ?? document.body);
    return border || fill || style.boxShadow !== "none";
  };
  /** O cartao que veste a mensagem (ver a regra da borda da tela, abaixo). */
  const cardOf = (message) => {
    let node = message;
    for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
      if (getComputedStyle(node).display === "contents") continue;
      if (!hasBox(node)) continue;
      const style = getComputedStyle(node);
      const rounded = ["TopLeft", "TopRight", "BottomLeft", "BottomRight"].every(
        (corner) => Number.parseFloat(style[`border${corner}Radius`]) > 0,
      );
      return rounded ? node : null;
    }
    return null;
  };

  /**
   * O CARTAO DE UMA LINHA DE LISTA (regra 3, onda R5 — achado A5), ou `null`
   * quando o botao nao e linha de lista. Linha de lista: a unica caixa dela e
   * o DIVISOR (borda de cima/baixo) — sem fundo proprio, sem sombra, sem borda
   * dos lados — e ela ocupa a largura inteira do conteudo do pai. O cartao e o
   * primeiro ancestral com caixa (fundo, borda ou sombra).
   */
  const listRowCard = (button, rect) => {
    const style = getComputedStyle(button);
    const sideBorder = ["Left", "Right"].some(
      (side) =>
        Number.parseFloat(style[`border${side}Width`]) > 0 &&
        !/rgba\([^)]*,\s*0\)$/.test(style[`border${side}Color`]),
    );
    const own = style.backgroundColor;
    const fill =
      own &&
      own !== "transparent" &&
      !/rgba\([^)]*,\s*0\)$/.test(own) &&
      own !== backgroundOf(button.parentElement ?? document.body);
    if (sideBorder || fill || style.boxShadow !== "none") return null;
    const parent = button.parentElement;
    if (!parent) return null;
    const box = parent.getBoundingClientRect();
    const outer = getComputedStyle(parent);
    const contentLeft = box.left + Number.parseFloat(outer.borderLeftWidth) + Number.parseFloat(outer.paddingLeft);
    const contentRight = box.right - Number.parseFloat(outer.borderRightWidth) - Number.parseFloat(outer.paddingRight);
    if (Math.abs(rect.left - contentLeft) > 1 || Math.abs(rect.right - contentRight) > 1) return null;
    for (let node = parent; node && node !== document.body; node = node.parentElement) {
      if (getComputedStyle(node).display !== "contents" && hasBox(node)) return node.getBoundingClientRect();
    }
    return null;
  };

  // ── 1. Mensagens ──────────────────────────────────────────────────────
  const candidates = [...document.querySelectorAll(MESSAGE)].filter(
    (element) =>
      shown(element) &&
      !element.closest(COMPOSITE) &&
      !element.classList.contains("shop-sr"),
  );
  const outermost = candidates.filter(
    (element) =>
      !candidates.some((other) => other !== element && other.contains(element)),
  );
  for (const message of outermost) {
    // O TITULO DE UMA TELA DE ESTADO nao e linha da mensagem: na tela de
    // falha (`<div role=alert>` com `<h2>` e paragrafo) a mensagem e o
    // paragrafo — o titulo e a manchete da tela.
    const lines = linesOf(message, (parent) => {
      const control = parent.closest(CONTROL);
      if (control && message.contains(control)) return false;
      const heading = parent.closest("h1, h2, h3");
      return !heading || !message.contains(heading);
    });
    if (lines.length === 0) continue;
    measured.push({ kind: "message", element: describe(message), lines: lines.length });
    if (lines.length > maxLines) {
      violations.push(
        `${surface}: mensagem com ${lines.length} linhas (maximo ${maxLines}): ${describe(message)}`,
      );
    }
    // Botao dentro do aviso: longe das bordas do aviso (regra 3).
    const box = message.getBoundingClientRect();
    for (const control of message.querySelectorAll("button, a[href]")) {
      if (!shown(control) || !(control.textContent ?? "").trim()) continue;
      const rect = control.getBoundingClientRect();
      const gap = Math.min(
        rect.left - box.left,
        box.right - rect.right,
        box.bottom - rect.bottom,
      );
      if (gap + 0.5 < minEdgeGapPx) {
        violations.push(
          `${surface}: botao a ${Math.round(gap)} px da borda do aviso (minimo ${minEdgeGapPx}): ${describe(control)}`,
        );
      }
    }
    // O AVISO LONGE DA BORDA DA TELA (revisao de UX da R3, M3). A regra de
    // cima mede o botao contra o aviso, nunca o aviso contra a janela — e o
    // cupom vencido da sacola nasceu de ponta a ponta sem nenhum vermelho. A
    // caixa e a do CARTAO que veste a mensagem: o proprio elemento ou o
    // primeiro ancestral (ate quatro niveis) com fundo, borda ou sombra; e so
    // conta se os quatro cantos forem arredondados — faixa de largura total
    // sem canto (a barra de "sem conexao", uma folha) e desenho, nao cartao
    // encostado. So o cartao inteiro dentro da janela: o banner do carrossel
    // que espia pela direita e medido quando entra.
    const card = cardOf(message);
    if (card) {
      const rect = card.getBoundingClientRect();
      if (rect.left >= 0 && rect.right <= innerWidth) {
        const edge = Math.min(
          rect.left,
          document.documentElement.clientWidth - rect.right,
        );
        if (edge + 0.5 < minEdgeGapPx) {
          violations.push(
            `${surface}: aviso a ${Math.round(edge)} px da borda da tela (minimo ${minEdgeGapPx}): ${describe(card)}`,
          );
        }
      }
    }
  }

  // ── 2 e 3. Botoes ─────────────────────────────────────────────────────
  for (const button of document.querySelectorAll(
    "button, a.shop-btn, a.shop-action, [role='button']",
  )) {
    if (!shown(button) || button.matches(COMPOSITE_BUTTON) || button.closest(COMPOSITE_BUTTON)) {
      continue;
    }
    if (!(button.textContent ?? "").trim()) continue;
    // So o que esta pintado na janela conta: um botao de um trilho rolado
    // para o lado ou abaixo da tela nao e "apertado", e o percurso o mede
    // quando chega nele.
    const rect = button.getBoundingClientRect();
    if (rect.right <= 0 || rect.left >= innerWidth) continue;
    // Cada TRECHO de texto medido sozinho: um trecho que ocupa duas caixas de
    // linha e um rotulo quebrado. Num controle COMPOSTO (trechos em linhas
    // diferentes: titulo e, embaixo, a explicacao — o interruptor "Avisos do
    // pedido"), o titulo e o rotulo e tem UMA linha, e a explicacao e
    // mensagem: ate `maxLines`.
    const perNode = [];
    const allBands = [];
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const clip = node.parentElement ? clipOf(node.parentElement) : null;
      const fragments = [...range.getClientRects()].filter(
        (box) =>
          box.width >= 1 &&
          box.height >= 1 &&
          (!clip ||
            (Math.min(box.right, clip.right) - Math.max(box.left, clip.left) >= 1 &&
              Math.min(box.bottom, clip.bottom) - Math.max(box.top, clip.top) >= (box.bottom - box.top) / 2)),
      );
      const bands = [];
      for (const box of fragments) {
        const center = (box.top + box.bottom) / 2;
        if (!bands.some(([top, bottom]) => center > top && center < bottom)) {
          bands.push([box.top, box.bottom]);
        }
        if (!allBands.some(([top, bottom]) => center > top && center < bottom)) {
          allBands.push([box.top, box.bottom]);
        }
      }
      if (bands.length) perNode.push(bands.length);
    }
    const composite = allBands.length > Math.max(0, ...perNode);
    const label = perNode[0] ?? 0;
    const description = Math.max(0, ...perNode.slice(1));
    if (label > 1 || (!composite && Math.max(0, ...perNode) > 1)) {
      violations.push(
        `${surface}: rotulo do botao quebra em ${Math.max(label, ...perNode)} linhas: ${describe(button)}`,
      );
    } else if (composite && description > maxLines) {
      violations.push(
        `${surface}: explicacao do botao com ${description} linhas (maximo ${maxLines}): ${describe(button)}`,
      );
    }
    if (!hasBox(button)) continue;
    const text = linesOf(button, () => true);
    if (text.length === 0) continue;
    // A LINHA DE LISTA e medida contra o cartao que a veste (regra 3, R5/A5).
    const card = listRowCard(button, rect);
    const frame = card ?? rect;
    const left = Math.min(...text.map((line) => line.left)) - frame.left;
    const right = frame.right - Math.max(...text.map((line) => line.right));
    const inset = Math.min(left, right);
    measured.push({ kind: "button", element: describe(button), inset: Math.round(inset), height: Math.round(rect.height), against: card ? "card" : "button" });
    if (inset + 0.5 < minTextInsetPx) {
      violations.push(
        `${surface}: texto a ${Math.round(inset)} px da borda do ${card ? "cartao da linha de lista" : "botao"} (minimo ${minTextInsetPx}): ${describe(button)}`,
      );
    }
    if (rect.height + 0.5 < minTargetPx) {
      violations.push(
        `${surface}: botao com ${Math.round(rect.height)} px de altura (minimo ${minTargetPx}): ${describe(button)}`,
      );
    }
  }

  return { surface, viewport: innerWidth, violations, measured };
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
/**
 * A FONTE INJETADA NA PAGINA: o ambiente e as regras do link publico juntos.
 * Uma funcao so para os dois lugares que injetam (`auditJourney` e
 * `auditPub03Scenario`), para que nenhum deles esqueca as regras.
 */
function deterministicEnvironmentSource(config) {
  return `(${deterministicEnvironment.toString()})(${JSON.stringify({
    ...config,
    /*
     * AS CONSTANTES DO MODULO DESCEM PELO CONFIG — e o motivo e que `toString()`
     * leva o CORPO da funcao, nunca o escopo dela.
     *
     * `deterministicEnvironment` e injetada como TEXTO por
     * `Page.addScriptToEvaluateOnNewDocument`: o que chega na aba e a funcao
     * sozinha, com `config` e `rules` nos parametros e MAIS NADA. Toda
     * constante deste arquivo que o corpo dela mencione vira identificador
     * livre la dentro — e um identificador livre nao e erro de sintaxe, entao
     * nada avisa: a linha so estoura, em ReferenceError, no dia em que o
     * percurso passa por ela.
     *
     * Foi o que aconteceu com o CODIGO DA PORTA. `COURIER_DOOR_CODE` e
     * `COURIER_DOOR_MAX_TRIES` moravam so aqui no node, e a rota `/code` do
     * dublê os citava; na aba, o primeiro "Conferir" lancava ReferenceError
     * DENTRO do `fetch` dublado. Para a pagina isso e indistinguivel da rede
     * caindo — vira `kind: "network"` e a faixa da parada enche com "Nao foi
     * registrado. Confira a internet e toque de novo.". O passo do codigo
     * ERRADO passava assim mesmo (ele so exigia faixa nao-vazia), e o do
     * codigo CERTO travava esperando um "Entreguei" que nunca nasceria. O
     * defeito estava no dublê, nao na tela.
     *
     * Entao: constante que o corpo injetado usa desce POR AQUI, e os dois
     * lugares que injetam a recebem sem precisar lembrar dela.
     */
    constantesDoModulo: {
      courierDoorCode: COURIER_DOOR_CODE,
      courierDoorMaxTries: COURIER_DOOR_MAX_TRIES,
      cartSession: CART_SESSION_FIXTURE,
    },
  })}, (${publicLinkRules.toString()})(${JSON.stringify(PUBLIC_LINK_COUPON)}));`;
}

function deterministicEnvironment(config, rules) {
  // O escopo do modulo NAO atravessa o `toString()` (ver
  // `deterministicEnvironmentSource`): estas tres chegam pelo config e voltam a
  // ter o nome que o corpo do dublê ja usava.
  const {
    courierDoorCode: COURIER_DOOR_CODE,
    courierDoorMaxTries: COURIER_DOOR_MAX_TRIES,
    cartSession: CART_SESSION_FIXTURE,
  } = config.constantesDoModulo;
  const epoch = Date.parse(config.epoch);
  const gate = {
    clockOffsetMs: 0,
    runtimeErrors: [],
    longTimers: [],
    calls: {},
    /**
     * O LIVRO DO PEDIDO: o que o dublê do backend anotou ao receber o POST —
     * forma de pagamento pedida, cupom que valeu, desconto e total. E a
     * evidencia dos percursos do link publico (`attestOrderOutcome`), e fica
     * anotado em todo percurso porque anotar nao muda numero nenhum.
     */
    order: null,
    /** As cotacoes do link publico, com o cupom pedido e a decisao. */
    publicLinkQuotes: [],
    /** A copia viva da rota do motoboy que as POSTs do portal mudam. */
    courierRun: null,
    /** As posicoes que o portal mandou (so lat/lng, como o contrato pede). */
    courierPositions: [],
    /**
     * As chaves de idempotencia que cada relato trouxe, na ordem. E a
     * evidencia de que a pagina manda a chave que o kernel exige — e de que
     * ela e DETERMINISTICA, porque repete entre tentativas do mesmo alvo.
     */
    courierKeys: [],
    /**
     * Quantas vezes o codigo da porta foi digitado ERRADO nesta rodada. Mora
     * aqui, e nao na copia da rota, porque a copia da rota E o corpo da
     * resposta: um contador dentro dela seria um campo que o servidor real
     * nunca manda para o celular do entregador.
     */
    courierCodeAttempts: 0,
    /**
     * A CSP RECUSOU ALGUMA COISA? Esta lista e o instrumento que faltava.
     *
     * `securitypolicyviolation` e o UNICO sinal que o navegador emite quando
     * ele mesmo barra um recurso: nao ha requisicao na rede para inspecionar,
     * nao ha `error` no console do app, e o codigo do provedor engole a
     * rejeicao. Por duas vezes em agosto o desfecho foi tres retangulos na tela
     * que nao aceitavam uma tecla — e nada mais.
     */
    cspViolations: [],
    /**
     * O LIVRO-CAIXA DO PROVEDOR DUBLADO.
     *
     * Existe AQUI, no ambiente que roda antes do primeiro script, e nao dentro
     * do double: um SDK que a CSP barrou nunca executa, e um livro que nascesse
     * junto dele nao existiria justamente no caso que se quer medir.
     */
    provider: {
      sdkLoaded: false,
      constructed: null,
      preflight: null,
      fieldsMounted: [],
      fieldsReady: [],
      fieldsFocused: [],
      keys: {},
      typed: {},
      bins: [],
      lastBin: null,
      paymentMethodQueries: 0,
      tokenRequests: 0,
      deviceProfile: null,
      chargedCard: null,
      onBin: null,
    },
    vitals: {
      cls: 0,
      // QUEM se mexeu (02/10/2026, so diagnostico): a catraca de CLS reprovou
      // por sorteio "de 0 para 0.0248" e o numero sozinho nao diz o que andou.
      clsSources: [],
      lcp: 0,
      inp: 0,
      inpWorst: null,
      inpSamples: 0,
      // So diagnostico (onda R3, X16): fases de cada toque e quadros longos.
      inpPhases: [],
      longFrames: [],
      eventTimingSupported:
        typeof PerformanceObserver !== "undefined" &&
        PerformanceObserver.supportedEntryTypes?.includes("event"),
    },
    advanceClock(amount) {
      gate.clockOffsetMs += amount;
    },
  };
  globalThis.__menuGate = gate;

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) {
          gate.vitals.cls += entry.value;
          // Ate 8 deslocamentos, com o elemento e os retangulos de antes e
          // depois — evidencia para quem for consertar; o veredito continua
          // sendo so a soma acima.
          if (gate.vitals.clsSources.length < 8) {
            const rect = (r) =>
              r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null;
            gate.vitals.clsSources.push({
              value: Number(entry.value.toFixed(4)),
              atMs: Math.round(entry.startTime),
              sources: (entry.sources ?? []).slice(0, 3).map((source) => {
                const node = source.node;
                const element = node?.nodeType === 1 ? node : node?.parentElement;
                return {
                  node: element
                    ? `${element.tagName.toLowerCase()}${element.id ? "#" + element.id : ""}${typeof element.className === "string" && element.className ? "." + element.className.trim().split(/\s+/).slice(0, 3).join(".") : ""}`
                    : null,
                  previous: rect(source.previousRect),
                  current: rect(source.currentRect),
                };
              }),
            });
          }
        }
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch {
    /* Chromium sem Layout Instability API: a certificacao falha fechada. */
  }
  try {
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) gate.vitals.lcp = Math.max(gate.vitals.lcp, last.startTime);
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
    /* Chromium sem LCP: a certificacao falha fechada. */
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.interactionId) continue;
        const target = entry.target;
        /*
         * AS TRES FASES DO TOQUE (onda R3, X16 — so diagnostico, o veredito
         * continua sendo `duration`): espera ate o manipulador rodar
         * (`processingStart - startTime`), o manipulador
         * (`processingEnd - processingStart`) e o atraso de APRESENTACAO do
         * quadro (o resto). O INP de 248-264 ms do checkout no celular passou
         * uma onda inteira sendo procurado em re-render de React, e a fase que
         * pesava nem era medida.
         */
        const phases = {
          name: entry.name,
          interactionId: entry.interactionId,
          atMs: Math.round(entry.startTime),
          durationMs: Math.round(entry.duration),
          inputDelayMs: Math.round(entry.processingStart - entry.startTime),
          processingMs: Math.round(entry.processingEnd - entry.processingStart),
          presentationDelayMs: Math.round(
            entry.startTime + entry.duration - entry.processingEnd,
          ),
          target: target
            ? `${target.tagName?.toLowerCase() ?? "?"}${
                typeof target.className === "string" && target.className
                  ? `.${target.className.trim().split(/\s+/).join(".")}`
                  : ""
              }`
            : null,
        };
        // Os 12 toques MAIS LENTOS, e nao os 12 primeiros: o cenario de
        // teclado gasta dezenas de teclas de 16 ms antes do toque que importa.
        gate.vitals.inpPhases.push(phases);
        gate.vitals.inpPhases.sort((a, b) => b.durationMs - a.durationMs);
        if (gate.vitals.inpPhases.length > 12) gate.vitals.inpPhases.pop();
        if (entry.duration > gate.vitals.inp) {
          gate.vitals.inpWorst = phases;
        }
        gate.vitals.inp = Math.max(gate.vitals.inp, entry.duration);
        gate.vitals.inpSamples += 1;
      }
    }).observe({ type: "event", buffered: true, durationThreshold: 16 });
  } catch {
    gate.vitals.eventTimingSupported = false;
  }
  /*
   * OS QUADROS LONGOS (Long Animation Frames, Chromium >= 123) que cruzam um
   * toque — so diagnostico. Junto das fases acima, dizem se o pior toque foi
   * SCRIPT (scripts com duracao) ou APRESENTACAO (quadro longo sem script, com
   * `renderStart`/`styleAndLayoutStart` tarde). Ate 40, os mais recentes.
   */
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        gate.vitals.longFrames.push({
          atMs: Math.round(entry.startTime),
          durationMs: Math.round(entry.duration),
          blockingMs: Math.round(entry.blockingDuration ?? 0),
          renderStartMs: Math.round((entry.renderStart ?? 0) - entry.startTime),
          styleAndLayoutStartMs: Math.round(
            (entry.styleAndLayoutStart ?? 0) - entry.startTime,
          ),
          scripts: (entry.scripts ?? []).slice(0, 3).map((script) => ({
            invoker: String(script.invoker ?? "").slice(0, 80),
            durationMs: Math.round(script.duration),
            forcedStyleAndLayoutMs: Math.round(
              script.forcedStyleAndLayoutDuration ?? 0,
            ),
          })),
        });
        if (gate.vitals.longFrames.length > 40) gate.vitals.longFrames.shift();
      }
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {
    /* Chromium sem LoAF: o diagnostico fica sem quadros, o veredito nao muda. */
  }

  if (config.textScale === 2) {
    document.addEventListener(
      "DOMContentLoaded",
      () => document.documentElement.style.setProperty("font-size", "200%"),
      { once: true },
    );
  }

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

  // A RECUSA DA PROPRIA POLITICA, anotada com o host e a diretiva.
  //
  // NAO entra em `runtimeErrors` de proposito: aquela lista e da catraca
  // historica dos doze percursos, e o `advancedFraudPrevention` do provedor
  // produz UMA violacao esperada por carregamento (o script inline que a CSP
  // bloqueia de proposito — `card-tokenization.ts:416`). Misturar as duas
  // faria o ruido conhecido subir o numero de todo mundo.
  document.addEventListener("securitypolicyviolation", (event) => {
    gate.cspViolations.push({
      blockedURI: String(event.blockedURI ?? "").slice(0, 160),
      directive: String(event.effectiveDirective || event.violatedDirective),
      disposition: String(event.disposition ?? "enforce"),
    });
  });

  /*
   * O QUE OS CAMPOS DO PROVEDOR CONTAM DE DENTRO DELES.
   *
   * `postMessage` e o unico canal que existe: os campos sao iframes de OUTRA
   * origem, e a politica de mesma-origem do navegador impede ler o que ha la
   * dentro — que e exatamente a propriedade que os torna melhores que inputs
   * nossos. O ouvinte mora aqui e nao no double para que "o campo carregou"
   * continue sendo mensuravel mesmo se o SDK nunca subir.
   */
  globalThis.addEventListener("message", (event) => {
    const payload = event.data;
    if (!payload || payload.__menuGateSecureField !== true) return;
    const provider = gate.provider;
    if (payload.type === "ready") {
      if (!provider.fieldsReady.includes(payload.kind)) {
        provider.fieldsReady.push(payload.kind);
      }
      return;
    }
    if (payload.type === "focus" || payload.type === "focus-ack") {
      if (!provider.fieldsFocused.includes(payload.kind)) {
        provider.fieldsFocused.push(payload.kind);
      }
      return;
    }
    if (payload.type === "key") {
      provider.keys[payload.kind] = (provider.keys[payload.kind] ?? 0) + 1;
      return;
    }
    if (payload.type === "input") {
      provider.typed[payload.kind] = payload.length;
      // validityChange COMO O SDK DOCUMENTA (01/10/2026): a cada edicao o
      // campo do provedor avisa { field, errorMessages }, vazio quando o valor
      // esta completo. O botao "Confirmar dados do cartao" so acende com os
      // tres validos (CardPaymentForm), e um duble que nunca emitia o evento
      // deixava o percurso preso num botao cinza com tokenRequests 0.
      try {
        const minimum = { cardNumber: 16, expirationDate: 4, securityCode: 3 }[payload.kind] ?? 1;
        provider.onValidity?.[payload.kind]?.({
          field: payload.kind,
          errorMessages: payload.length >= minimum ? [] : [{ code: "incomplete" }],
        });
      } catch {
        /* handler da loja com erro: quem mede e a tela, nao o duble. */
      }
      if (payload.kind === "cardNumber") {
        // `binChange` DISPARA NA MUDANCA, e nao a cada tecla — o nome do evento
        // ja diz. A primeira versao deste dublê avisava a cada caractere, e o
        // efeito foi visivel na medicao: doze consultas de bandeira para um
        // cartao so, quando o real faz uma. Um dublê mais barulhento que o
        // original nao e conservador — ele mede um app que nao existe.
        const bin = payload.bin ?? null;
        if (bin === provider.lastBin) return;
        provider.lastBin = bin;
        if (bin && !provider.bins.includes(bin)) provider.bins.push(bin);
        try {
          provider.onBin?.(bin);
        } catch {
          /* a tela que falhar ao pintar a bandeira nao derruba o campo */
        }
      }
    }
  });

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

  // O checkout mede a barreira antirrobo por `performance.now()`, que e
  // monotônico e não acompanha o construtor Date acima. Sem espelhar o mesmo
  // avanço controlado, os percursos do próprio gate chegam ao POST com
  // `elapsedMs: 0` e passam pelo aceite-sombra do fixture, em vez de exercer
  // o caminho normal que pretendem auditar.
  const nativePerformanceNow = globalThis.performance.now.bind(
    globalThis.performance,
  );
  const performanceEpoch = nativePerformanceNow();
  Object.defineProperty(globalThis.performance, "now", {
    configurable: true,
    value: () => performanceEpoch + gate.clockOffsetMs,
  });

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
    // O exercicio de recovery opta por preservar o comando entre reloads do
    // mesmo caso; ele proprio limpa o storage antes de iniciar cada caso.
    if (!config.preserveStorage) localStorage.clear();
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

    if (path.startsWith("/public/v1/run/")) {
      /*
       * O PORTAL DO MOTOBOY: `GET run/:token` e as CINCO POSTs (chegada,
       * entrega relatada, codigo da porta, retorno e posicao), todas
       * devolvendo a view inteira — a tela renderiza o que volta, sem estado
       * otimista, e e isso que o dublê precisa reproduzir. Regras copiadas do
       * contrato (`apps/menu/src/courier/api.ts`): "Cheguei" grava
       * `arrivedAt` uma vez; "Entreguei" grava o RELATO
       * (`courierReportedDeliveredAt`), libera a parada seguinte e, na
       * ultima, abre o retorno; "Voltei" grava o relato do retorno; a posicao
       * so e anotada. Sem fixture (percurso da loja), 404 uniforme.
       */
      count("courierRun");
      if (!config.courierRun) return json({ message: "not found" }, 404);
      const run =
        gate.courierRun ??
        (gate.courierRun = JSON.parse(JSON.stringify(config.courierRun)));
      const action = path
        .slice(path.indexOf("/run/") + "/run/".length)
        .split("/")
        .slice(1);
      if (method === "POST") {
        const now = new Date(Date.now()).toISOString();
        /*
         * A CHAVE DE IDEMPOTENCIA E OBRIGATORIA EM TODA ESCRITA — e este
         * dublê recusa sem ela, exatamente como o kernel da API.
         *
         * Ate 18/09/2026 ele aceitava qualquer POST, e foi essa
         * permissividade que deixou passar uma pagina que nao mandava chave
         * nenhuma: verde aqui, 400 em producao nos tres botoes que o motoboy
         * usa. Um dublê mais permissivo que o servidor nao e conservador — ele
         * mede um backend que nao existe.
         *
         * A posicao NAO entra: o kernel a trata como leitura.
         */
        const headers = init.headers ?? {};
        const idempotencyKey =
          typeof headers.get === "function"
            ? headers.get("idempotency-key")
            : (Object.entries(headers).find(
                ([name]) => name.toLowerCase() === "idempotency-key",
              )?.[1] ?? null);
        /*
         * O CODIGO DA PORTA EXIGE CHAVE COMO AS IRMAS — e a historia deste
         * bloco e a razao de ele estar escrito assim.
         *
         * Entre 19/09/2026 e o conserto, a regra daqui ISENTAVA `/code` da
         * chave e ainda RECUSAVA com 400 a pagina que mandasse uma. O
         * argumento parecia bom (chave deterministica prenderia a entrega no
         * primeiro digito errado), mas ele descrevia o CLIENTE, nao o
         * servidor: o controlador nao declarava politica nenhuma, e como o
         * interceptor do kernel e global, aquela rota respondia 500
         * IDEMPOTENCY_POLICY_MISSING a QUALQUER chamada, com ou sem chave.
         *
         * O dublê ficou entao mais permissivo que o kernel num lado e mais
         * severo no outro, e carimbou verde um contrato invertido: o portao
         * aprovava exatamente a pagina que 500 em producao. UM DUBLE NUNCA
         * PODE APROVAR O QUE O KERNEL RECUSA — quando ele e o unico portao
         * automatizado de uma frente, o que ele mede vira a verdade da frente,
         * e uma verdade inventada aqui so aparece na calcada, com a comida na
         * mao do motoboy.
         *
         * Agora `/code` tem `@RequireIdempotency` como `arrived`, `delivered`
         * e `return`, com a chave SORTEADA a cada envio (a pagina a sorteia em
         * `freshIdempotencyKey`), e a regra volta a ser a simples: toda
         * escrita do portal exige chave. A posicao continua fora — o kernel a
         * le como leitura.
         */
        const escritaComChave = action[0] === "stops" || action[0] === "return";
        if (escritaComChave) {
          if (!/^[A-Za-z0-9._:-]{8,200}$/.test(String(idempotencyKey ?? ""))) {
            return json(
              {
                code: "IDEMPOTENCY_KEY_REQUIRED",
                message:
                  "as escritas do portal exigem Idempotency-Key (8-200 de [A-Za-z0-9._:-])",
              },
              400,
            );
          }
          gate.courierKeys.push({
            action: action[0] === "return" ? "return" : action[2],
            key: String(idempotencyKey),
          });
        }
        if (action[0] === "stops") {
          const stop = run.run.stops.find(
            (candidate) => candidate.deliveryId === action[1],
          );
          if (!stop) return json({ message: "not found" }, 404);
          /*
           * O CODIGO DA PORTA, com as MESMAS recusas do servico real
           * (`verifyDeliveryCode`, `courier-link.service.ts`): travado antes de
           * conferir, errado com a contagem do que sobrou, e o acerto que
           * derruba `requiresCode` daquela parada e devolve a vista inteira —
           * e e a vista que troca o campo pelo botao "Entreguei".
           *
           * O contador e POR RODADA e vive em `gate`, nunca na vista: o codigo
           * e o que resta dele nao descem para o celular do entregador.
           */
          if (action[2] === "code") {
            if (!stop.requiresCode) return json(run);
            if (gate.courierCodeAttempts >= COURIER_DOOR_MAX_TRIES) {
              return json(
                {
                  code: "DELIVERY_CODE_LOCKED",
                  message:
                    "As tentativas acabaram. Peça para a loja liberar esta entrega.",
                },
                409,
              );
            }
            const digitado = String(
              JSON.parse(String(init.body ?? "{}")).code ?? "",
            ).replace(/[^0-9]/g, "");
            if (digitado !== COURIER_DOOR_CODE) {
              gate.courierCodeAttempts += 1;
              const restantes = Math.max(
                0,
                COURIER_DOOR_MAX_TRIES - gate.courierCodeAttempts,
              );
              return json(
                {
                  code: "DELIVERY_CODE_WRONG",
                  message:
                    restantes > 0
                      ? "Código errado. Confira com o cliente."
                      : "As tentativas acabaram. Peça para a loja liberar esta entrega.",
                  restantes,
                },
                400,
              );
            }
            stop.requiresCode = false;
            return json(run);
          }
          /*
           * A GUARDA DO "ENTREGUEI", copiada do servidor (`reportDelivered`):
           * relato sem codigo conferido e 409, e nao um relato aceito em
           * silencio. Sem ela o portao aprovaria uma tela que oferece o botao
           * cedo demais — que e exatamente a entrega travada na rua.
           */
          if (action[2] === "delivered" && stop.requiresCode) {
            return json(
              {
                code: "DELIVERY_CODE_REQUIRED",
                message: "Confirme o código de entrega com o cliente antes.",
              },
              409,
            );
          }
          if (action[2] === "arrived" && stop.arrivedAt === null) {
            stop.arrivedAt = now;
            stop.canArrive = false;
          }
          if (
            action[2] === "delivered" &&
            stop.courierReportedDeliveredAt === null
          ) {
            stop.courierReportedDeliveredAt = now;
            stop.canArrive = false;
            stop.canDeliver = false;
            const next = run.run.stops.find(
              (candidate) =>
                candidate.courierReportedDeliveredAt === null &&
                candidate.status === "DISPATCHED",
            );
            if (next) {
              next.canArrive = next.arrivedAt === null;
              next.canDeliver = true;
            } else {
              run.run.canReturn = true;
              run.run.returnDueAt = new Date(
                Date.now() + 9 * 60_000,
              ).toISOString();
            }
          }
        } else if (action[0] === "return") {
          run.run.courierReportedReturnAt = now;
          run.run.canReturn = false;
        } else if (action[0] === "position") {
          gate.courierPositions.push(JSON.parse(String(init.body ?? "{}")));
        }
      }
      return json(run);
    }

    if (method === "GET" && /\/s\/[^/]+$/.test(path)) {
      count("store");
      return json(config.store);
    }
    if (method === "GET" && path.endsWith("/session")) {
      count("session");
      /*
       * A SESSAO DE CARRINHO, em rota propria desde 02/09/2026 (PUB-02).
       *
       * Ela saiu do cabecalho da loja porque um token assinado novo por
       * chamada torna aquele corpo incacheavel por construcao. A loja so a
       * pede quando o cliente entra no endereco ou vai cotar — nos percursos
       * de retirada este ramo nunca e alcancado.
       */
      return json({ cartSession: CART_SESSION_FIXTURE });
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
      // O parser publico e deliberadamente estrito: disponibilidade aberta
      // sem relogio autoritativo nao libera checkout. O dublê precisa emitir
      // o contrato integral, como faria a API, ou o gate estaria medindo a
      // falha do proprio fixture em vez dos percursos da loja.
      const serverNow = "2026-08-10T15:00:00.000Z";
      // `config.status` (03/10/2026): os estados dos avisos de duas linhas —
      // abre hoje/amanha/outro dia, pausa, status velho — pedem o MESMO
      // contrato com outro motivo e outra proxima abertura. Sem ele, so
      // existiam "aberta" e "fechada sem horario".
      return json({
        open: !config.storeClosed,
        reason: config.storeClosed ? "NO_SHIFT" : null,
        nextOpenAt: null,
        serverNow,
        staleAfter: "2026-08-10T15:05:00.000Z",
        ...(config.status ?? {}),
      });
    }
    if (method === "POST" && path.endsWith("/quote")) {
      count("quote");
      if (!config.publicLink) return json(config.quote);
      /*
       * A COTACAO DO LINK PUBLICO — com a conta fechada e o cupom decidido.
       *
       * O contrato (`public-response-schemas.ts`, `quoteResponseV1`) e o do
       * servidor real (`delivery-quote.service.ts`): na retirada o endereco
       * vem com strings VAZIAS e coordenada nula, e nos dois casos `totals`
       * ecoa o `subtotalCents` que a tela mandou — e esse eco que acende o
       * campo de cupom (`serverUnderstandsCoupons` exige > 0). O desconto e
       * decidido por `rules.quoteCoupon`, a mesma regra pura que o teste
       * unitario prova.
       */
      const body = JSON.parse(String(init.body ?? "{}"));
      const pickup = body.fulfillment === "PICKUP";
      const subtotalCents = Number(body.subtotalCents) || 0;
      const feeCents = pickup ? 0 : config.quote.delivery.feeCents;
      const coupon = rules.quoteCoupon(body.couponCode, subtotalCents);
      gate.publicLinkQuotes.push({
        fulfillment: pickup ? "PICKUP" : "DELIVERY",
        couponCode: body.couponCode ?? null,
        applied: coupon.applied,
        discountCents: coupon.discountCents,
      });
      const base = pickup
        ? {
            address: {
              street: "",
              district: "",
              city: "",
              state: "",
              postalCode: "",
            },
            coordinate: null,
            precision: {
              source: "CEP_CENTROID",
              meters: 0,
              preciseEnough: false,
            },
            delivery: {
              withinRange: true,
              feeCents: 0,
              distanceMeters: 0,
              etaMinutes: null,
              estimated: false,
            },
          }
        : config.quote;
      return json({
        ...base,
        coupon,
        quoteToken: rules.quoteToken(pickup ? "PICKUP" : "DELIVERY", coupon),
        totals: {
          subtotalCents,
          feeCents,
          discountCents: coupon.discountCents,
          totalCents: subtotalCents + feeCents - coupon.discountCents,
        },
      });
    }
    if (method === "GET" && path.includes("/t/")) {
      count("track");
      /*
       * O ACOMPANHAMENTO COMPLETO SO EXISTE NOS PERCURSOS ONLINE, e a limitacao
       * e deliberada.
       *
       * A resposta curta abaixo NAO satisfaz `trackedOrderResponseV1`
       * (`public-response-schemas.ts:584-598` exige nove campos): o schema
       * recusa, a tela trata como leitura remota falha e segue mostrando o que
       * o envio ja devolveu. E assim que os doze percursos historicos foram
       * medidos, e trocar isso aqui mudaria a tela de confirmacao de todos eles
       * — uma baseline inteira reescrita para atender um percurso novo.
       *
       * Nos percursos de pagamento online o acompanhamento e o unico lugar de
       * onde `paymentStatus` chega (`DoneScreen`), e sem ele o selo de PAGO nao
       * existe. Por isso o fixture completo e por percurso.
       */
      if (config.tracking) {
        const { cardRefused: refusedAlways, sequence, ...tracking } = config.tracking;
        /*
         * O PEDIDO QUE ANDA (onda R5, achado A1). O aviso do topo
         * (`NotificationBanner`) so nasce quando uma leitura traz uma etapa
         * NOVA para a tela de acompanhamento JA MONTADA — a primeira leitura e
         * a pagina, nunca um evento. `sequence` e [antes, depois]: o dublê
         * responde o primeiro quadro ate o harness avancar o pedido
         * (`advanceTracking` do estado liga `gate.trackingAdvanced` e faz a
         * tela ler de novo), e o ultimo dai em diante. Contar leituras nao
         * serve: a tela le duas vezes antes de o pedaco do acompanhamento
         * terminar de carregar, e o aviso nunca nasceria.
         */
        const { cardRefused: refusedNow, ...frame } = Array.isArray(sequence)
          ? sequence[gate.trackingAdvanced ? sequence.length - 1 : 0]
          : {};
        const cardRefused = refusedNow ?? refusedAlways;
        // A LEITURA QUE FALHA (R5): `status` no quadro responde erro em vez do
        // pedido — 404 e o link que deixou de existir, 503 a API fora do ar
        // (tres seguidas viram "nao conseguimos atualizar agora").
        if (frame.status) {
          return json({ code: "QUALITY_TRACKING_DOWN", message: "Acompanhamento indisponivel (estado declarado)." }, frame.status);
        }
        return json({
          journeyStep: "PENDING_REVIEW",
          fulfillment: "PICKUP",
          promisedWindow: null,
          totalCents: gate.lastTotalCents ?? 0,
          placedAt: new Date().toISOString(),
          serverNow: new Date().toISOString(),
          rejectReason: null,
          ...tracking,
          ...frame,
          // O CARTAO RECUSADO (onda R4, contrato k2), como a API decide: so
          // quem declara `paymentView=v2` le `CARD_REFUSED`; o pedido sem o
          // parametro (loja antiga) segue lendo o `EXPIRED` de sempre. O
          // estado da guarda reprova se a tela nao mandar o parametro.
          ...(cardRefused
            ? {
                paymentStatus:
                  url.searchParams.get("paymentView") === "v2"
                    ? "CARD_REFUSED"
                    : "EXPIRED",
              }
            : {}),
        });
      }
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
      let subtotalCents = 0;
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
        subtotalCents += unit * item.quantity;
      }
      const feeCents =
        body.fulfillment === "DELIVERY" && body.quoteToken
          ? config.quote.delivery.feeCents
          : 0;
      // O CUPOM E DESCONTADO AQUI, como no servidor real: contra o cardapio,
      // item a item, nunca pelo numero que a tela mandou, e lido de DENTRO do
      // `quoteToken` (`rules.couponFromToken`) — o corpo do pedido nao leva
      // codigo de cupom (`PlaceOrderPayload`). O livro registra o token que
      // chegou, o cupom que valeu e o total.
      gate.order = rules.orderOutcome(body, subtotalCents, feeCents);
      const totalCents = gate.order.totalCents;
      gate.lastTotalCents = totalCents;

      /*
       * O DESFECHO DO PAGAMENTO ONLINE — as duas formas, e o que cada uma
       * devolve.
       *
       * PIX: o servidor real abre a cobranca na mesma transacao e devolve o
       * copia-e-cola. Sem ele a tela de confirmacao mostra "o codigo nao saiu",
       * que e o desfecho de PROVEDOR FORA DO AR — medir aquilo achando que se
       * mediu o caminho bom e o tipo de engano que este gate existe para
       * impedir.
       *
       * CARTAO: nao ha QR. O que prova que a cobranca saiu e o corpo que o
       * cliente mandou — token de uso unico, bandeira resolvida pelo provedor e
       * o perfil de dispositivo do antifraude. Ele fica anotado no livro-caixa
       * porque um `deviceId` nulo aqui e exatamente o defeito mudo de 27/08: a
       * cobranca sai igualzinha, e o provedor recusa por risco.
       */
      const intent = String(body.paymentIntent ?? "");
      if (intent === "PIX_ONLINE") {
        return json({
          trackingToken: "quality-tracking-token",
          status: "PENDING_REVIEW",
          totalCents,
          payment: {
            chargeId: "quality-charge",
            qrCodeText:
              "00020126580014BR.GOV.BCB.PIX0136quality-storefront-copia-e-cola5204000053039865802BR6009SAO PAULO62070503***6304QUAL",
            qrCodeImageUrl: null,
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
          },
        });
      }
      if (intent === "CARD_ONLINE") {
        const card = body.card ?? null;
        gate.provider.chargedCard = card
          ? {
              token: String(card.token ?? ""),
              paymentMethodId: card.paymentMethodId ?? null,
              issuerId: card.issuerId ?? null,
              installments: card.installments ?? null,
              deviceId: card.deviceId ?? null,
              payerDocumentDigits:
                typeof card.payerDocument === "string"
                  ? card.payerDocument.length
                  : 0,
              // O PAN NUNCA PODE ESTAR AQUI. A lista de chaves e a fronteira do
              // escopo PCI (`card-tokenization.ts:576-596`), e uma chave nova
              // no corpo e um dado de portador atravessando o nosso servidor.
              keys: Object.keys(card).sort(),
            }
          : null;
        /*
         * A CRIACAO RECUSADA PELO PROVEDOR (P0 de 02/10/2026) — so no percurso
         * `card-online-refused`. O dublê faz os DOIS papeis que o servidor real
         * separa: o provedor responde 400 com as causas do percurso (a 4037 do
         * teste real do dono: valor invalido), e o servidor decide como
         * `recusaComprovadaNaCriacao` decide (`payment-charges.service.ts`):
         * o 400 de validacao (e SO o 400: 404, 408 e 409 nao provam nada,
         * revisao de pagamento da R3, m2) com TODAS as causas na tabela
         * fechada vira recusa tipada — 402 `PUBLIC_ORDER_CARD_DECLINED` com a
         * frase da familia; qualquer outra coisa (5xx, outro 4xx, causa fora
         * da tabela) continua desfecho desconhecido, 202 como sempre. A frase
         * vem do config, presa a tabela do servidor por contrato.
         *
         * `issuerDecline` (percurso `card-online-declined`): a recusa do
         * EMISSOR, que no fio real e um pagamento criado com status
         * `rejected` — o servidor responde o mesmo 402, com a frase de
         * `CARD_DECLINE_MESSAGES`.
         */
        const refusal = config.cardCreationRefusal;
        if (refusal) {
          const proven =
            refusal.issuerDecline === true ||
            (refusal.providerStatus === 400 &&
              refusal.causes.length > 0 &&
              refusal.causes.every((cause) =>
                Object.prototype.hasOwnProperty.call(refusal.messageByCause, cause),
              ));
          gate.provider.creationAttempts =
            (gate.provider.creationAttempts ?? 0) + 1;
          if (proven) {
            gate.provider.creationRefusals =
              (gate.provider.creationRefusals ?? 0) + 1;
            return json(
              {
                code: "PUBLIC_ORDER_CARD_DECLINED",
                message: refusal.messageByCause[refusal.causes[0]],
                // O enum fechado que a API manda ao lado da frase (R4, k1).
                cardRefusalReason: refusal.reason,
              },
              402,
            );
          }
        }
        return json({
          trackingToken: "quality-tracking-token",
          status: "PENDING_REVIEW",
          totalCents,
        });
      }

      return json({
        trackingToken: "quality-tracking-token",
        status: "PENDING_REVIEW",
        totalCents,
      });
    }

    return json({ code: "QUALITY_UNMAPPED", message: path }, 404);
  };
}

/* ── O provedor de pagamento, dublado SEM desligar a CSP ────────────────── */

/**
 * AS SEIS ORIGENS DO TRILHO DO CARTAO — e por que o dublê fala com todas elas.
 *
 * O caminho preguicoso seria trocar `window.MercadoPago` por um objeto pronto
 * antes do primeiro script e nunca pedir nada a rede. Isso mediria o nosso
 * codigo e NADA da politica: a CSP so opina sobre requisicao, e um dublê que
 * nao requisita nao e barrado por diretiva nenhuma. O gate ficaria verde com a
 * mesma politica que derrubou producao duas vezes.
 *
 * O desenho aqui e o oposto: o dublê pede exatamente o que a biblioteca do
 * provedor pede, para as mesmas origens, nas mesmas diretivas —
 *
 *   `script-src`   `sdk.mercadopago.com` (a biblioteca) e
 *                  `www.mercadopago.com` (o `security.js`, que o app cria na
 *                  sacola e no fechamento com o nonce que `serve.mjs` costura
 *                  por requisicao — `apps/menu/src/state/device-session.ts`);
 *   `connect-src`  o preflight dos campos, a API que resolve bandeira e emite
 *                  token, e o XHR do antifraude;
 *   `frame-src`    os tres iframes dos campos e o iframe do antifraude.
 *
 * O NAVEGADOR DECIDE ANTES DA REDE. Quando a politica barra, a requisicao nao
 * chega nem a este interceptador — dispara `securitypolicyviolation` e morre
 * ali. E por isso que este desenho consegue distinguir "a CSP barrou" de "a
 * rede caiu", que sao a mesma tela para o cliente e conserto oposto para nos.
 *
 * E NADA SAI DA MAQUINA: toda resposta e fabricada aqui, por
 * `Fetch.fulfillRequest`. Uma URL destas origens que o dublê nao reconheca
 * volta 404 anotado, em vez de ir para a internet — assim uma dependencia nova
 * do provedor aparece no relatorio, em vez de virar uma chamada real silenciosa
 * dentro de um gate que se declara hermetico.
 */
const PROVIDER_ORIGINS = Object.freeze({
  sdk: "https://sdk.mercadopago.com",
  api: "https://api.mercadopago.com",
  fields: "https://secure-fields.mercadopago.com",
  assets: "https://api-static.mercadopago.com",
  device: "https://www.mercadopago.com",
  antifraud: "https://www.mercadolibre.com",
});

const PROVIDER_FETCH_PATTERNS = Object.values(PROVIDER_ORIGINS).map(
  (origin) => ({ urlPattern: `${origin}/*`, requestStage: "Request" }),
);

function secureFieldKindOf(containerId) {
  const found = Object.entries(SECURE_FIELD_IDS).find(
    ([, id]) => id === containerId,
  );
  assert(found, `MENU_SECURE_FIELD_UNKNOWN:${containerId}`);
  return found[0];
}

/**
 * O DOCUMENTO DE UM CAMPO SEGURO — outra origem, outro documento, de verdade.
 *
 * Ele nao herda a CSP da loja (heranca so existe para `srcdoc`, `data:` e
 * `about:blank`), entao o script inline daqui roda sem nonce — igual ao
 * documento real do provedor, que tem politica propria.
 *
 * O `<input>` ocupa o retangulo inteiro porque e ELE que precisa receber o
 * toque do harness: o clique no iframe nao produz evento nenhum no documento da
 * loja, e a unica prova de que o campo e operavel e o caractere chegando do
 * outro lado da fronteira e voltando por `postMessage`.
 */
function secureFieldDocument() {
  return [
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">',
    "<style>html,body{margin:0;height:100%}",
    "input{width:100%;height:100%;box-sizing:border-box;border:0;padding:0 .875rem;",
    "font:400 1rem system-ui,sans-serif;background:transparent;color:#171719}</style>",
    '</head><body><input id="campo" inputmode="numeric" autocomplete="off">',
    "<script>",
    "var kind = new URLSearchParams(location.search).get('kind');",
    "var campo = document.getElementById('campo');",
    "var post = function (payload) {",
    "  payload.__menuGateSecureField = true;",
    "  payload.kind = kind;",
    "  parent.postMessage(payload, '*');",
    "};",
    // FOCO E TECLA, anunciados separadamente do texto. Sao tres diagnosticos
    // diferentes com conserto diferente: 'nem foco chegou' (o toque nao entrou
    // no frame), 'foco sim, tecla nao' (o evento nao foi roteado ate o processo
    // do provedor) e 'tecla sim, texto nao' (o campo recusou o caractere).
    "campo.addEventListener('focus', function () { post({ type: 'focus' }); });",
    // O PEDIDO DE FOCO, vindo da loja. Ver `typeIntoSecureField`: o ponteiro
    // sintetico chega ao <iframe> e o navegador headless nao o roteia ate o
    // processo do provedor. Quem poe o cursor no campo e o proprio documento
    // do provedor, que e quem tem permissao para isso.
    "addEventListener('message', function (evento) {",
    "  if (!evento.data || evento.data.__menuGateSecureFieldCommand !== 'focus') return;",
    "  campo.focus();",
    "  post({ type: 'focus-ack', focused: document.activeElement === campo });",
    "});",
    "campo.addEventListener('keydown', function () { post({ type: 'key' }); });",
    "campo.addEventListener('input', function () {",
    "  var digitos = campo.value.replace(/\\D+/g, '');",
    "  post({",
    "    type: 'input',",
    "    length: campo.value.length,",
    "    bin: digitos.length >= 6 ? digitos.slice(0, 6) : null,",
    "  });",
    "});",
    "post({ type: 'ready' });",
    "</script></body></html>",
  ].join("");
}

/**
 * A BIBLIOTECA DO PROVEDOR, com a superficie que esta loja usa e o
 * COMPORTAMENTO DE REDE que a politica precisa autorizar.
 *
 * O que ele reproduz do bundle real, e por que cada peca importa:
 *
 *   - PREFLIGHT antes do iframe. O SDK real pergunta `fetchPage(cacheUrl)` e,
 *     na falha, `fetchPage(sourceUrl)`; so entao aponta o `src`. Sem as duas
 *     origens em `connect-src` o preflight morre e os campos nunca sobem — foi
 *     literalmente este o defeito de 27/08;
 *   - o `src` do iframe sai da origem que RESPONDEU, inclusive a de reserva.
 *     Por isso as duas precisam estar tambem em `frame-src`;
 *   - `getPaymentMethods` e `createCardToken` sao IDA A REDE. No trilho antigo
 *     (PagBank) a cifra era local e uma origem bastava; aqui o token nasce na
 *     API do provedor;
 *   - com `advancedFraudPrevention` ligado o SDK pendura um `<script>` INLINE
 *     que a nossa politica bloqueia DE PROPOSITO. E ruido conhecido e esperado
 *     (`card-tokenization.ts:379-420`), e ele fica aqui para que o contador da
 *     catraca conte HOSTS barrados e nao violacoes em geral — um contador que
 *     ja nasce em 1 nao serve para notar o dia em que virar 2.
 *
 * O TOKEN SO NASCE SE O CAMPO RECEBEU DIGITO. E a diferenca entre "o formulario
 * existe" e "o formulario funciona": um retangulo que nao aceita tecla e
 * exatamente o sintoma que o cliente relata, e um dublê generoso o aprovaria.
 */
function cardSdkDouble() {
  const origins = JSON.stringify(PROVIDER_ORIGINS);
  return `(function () {
  var origens = ${origins};
  var livro = globalThis.__menuGate && globalThis.__menuGate.provider;
  if (!livro) return;
  livro.sdkLoaded = true;

  function preflight(estado) {
    if (estado.pendente) return estado.pendente;
    estado.pendente = fetch(origens.fields + "/", { method: "GET" })
      .then(function () {
        livro.preflight = "cache";
        return origens.fields + "/secure-fields";
      })
      .catch(function () {
        return fetch(origens.assets + "/secure-fields", { method: "GET" })
          .then(function () {
            livro.preflight = "source";
            return origens.assets + "/secure-fields";
          })
          .catch(function () {
            livro.preflight = "blocked";
            return null;
          });
      });
    return estado.pendente;
  }

  function perfilDeDispositivo() {
    var bruto = globalThis.MP_DEVICE_SESSION_ID;
    return typeof bruto === "string" && bruto ? bruto : null;
  }

  function MercadoPago(publicKey, options) {
    var opcoes = options || {};
    var estado = { pendente: null };
    livro.constructed = {
      publicKey: String(publicKey || ""),
      locale: opcoes.locale || null,
      advancedFraudPrevention: opcoes.advancedFraudPrevention === true,
      trackingDisabled: opcoes.trackingDisabled === true,
    };

    if (opcoes.advancedFraudPrevention === true) {
      // O caminho do widget: script INLINE, que a politica bloqueia. Nao lanca
      // excecao — o navegador so nao executa —, e e assim no real.
      try {
        var inline = document.createElement("script");
        inline.appendChild(
          document.createTextNode("window.__menuGateInlineWidget = true;"),
        );
        document.head.appendChild(inline);
      } catch (erro) {
        void erro;
      }
    }

    this.fields = {
      create: function (kind) {
        var node = null;
        return {
          mount: function (containerId) {
            var host = document.getElementById(containerId);
            if (!host) throw new Error("gate_container_missing:" + containerId);
            if (livro.fieldsMounted.indexOf(kind) === -1) {
              livro.fieldsMounted.push(kind);
            }
            preflight(estado).then(function (base) {
              if (!base) return;
              var frame = document.createElement("iframe");
              frame.src = base + "?kind=" + encodeURIComponent(kind);
              frame.setAttribute("title", "campo do provedor");
              host.appendChild(frame);
              node = frame;
            });
            return node;
          },
          unmount: function () {
            if (node && node.parentNode) node.parentNode.removeChild(node);
            node = null;
          },
          on: function (evento, handler) {
            if (evento === "validityChange") {
              livro.onValidity = livro.onValidity || {};
              livro.onValidity[kind] = handler;
            }
            if (evento === "binChange" && kind === "cardNumber") {
              livro.onBin = function (bin) {
                handler({ bin: bin });
              };
            }
          },
        };
      },
      createCardToken: function (input) {
        livro.tokenRequests += 1;
        var digitos = livro.typed.cardNumber || 0;
        if (digitos < 13) {
          // O campo nao recebeu numero. E o desfecho honesto: sem PAN nao ha
          // token, e o cliente leva a recusa que a tela sabe explicar.
          return Promise.reject(new Error("gate_card_field_empty"));
        }
        return fetch(
          origens.api + "/v1/card_tokens?public_key=" +
            encodeURIComponent(publicKey),
          {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=UTF-8" },
            body: JSON.stringify(input || {}),
          },
        ).then(function (resposta) {
          return resposta.json();
        });
      },
    };

    this.getPaymentMethods = function (input) {
      livro.paymentMethodQueries += 1;
      return fetch(
        origens.api + "/v1/payment_methods/search?public_key=" +
          encodeURIComponent(publicKey) +
          "&bins=" + encodeURIComponent((input && input.bin) || ""),
      ).then(function (resposta) {
        return resposta.json();
      });
    };

    livro.deviceProfile = perfilDeDispositivo();
  }

  globalThis.MercadoPago = MercadoPago;
})();`;
}

/**
 * O `security.js`, que NAO e do build: quem o poe na pagina e o app
 * (`apps/menu/src/state/device-session.ts`, desde 02/10/2026), com o nonce que
 * `apps/menu/serve.mjs` costura por requisicao. O dublê publica o mesmo global e — nos percursos de
 * cartao — dispara as duas coisas que custaram um deploy: o XHR do etid
 * (`connect-src`) e o iframe do armor (`frame-src`), os dois no host
 * `www.mercadolibre.com`, que nao tem "mercadopago" no nome e por isso ficou de
 * fora da politica ate 27/08.
 */
function deviceProfileDouble(full) {
  return `(function () {
  globalThis.MP_DEVICE_SESSION_ID = ${JSON.stringify(DEVICE_PROFILE)};
  var livro = globalThis.__menuGate && globalThis.__menuGate.provider;
  if (livro) livro.deviceProfile = globalThis.MP_DEVICE_SESSION_ID;
  ${
    full
      ? `try {
    fetch(${JSON.stringify(`${PROVIDER_ORIGINS.antifraud}/jms/lgz/background/etid`)}).catch(function () {});
    var frame = document.createElement("iframe");
    frame.src = ${JSON.stringify(`${PROVIDER_ORIGINS.antifraud}/jms/lgz/background?dps=armor`)};
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.style.cssText =
      "position:absolute;left:-9999px;top:0;width:0;height:0;border:0";
    (document.body || document.documentElement).appendChild(frame);
  } catch (erro) {
    void erro;
  }`
      : "/* percurso sem cartao: so o global, para nada sair da maquina */"
  }
})();`;
}

/** A resposta que o dublê fabrica para cada URL do provedor. */
function providerReplyFor(request, { fullDevice }) {
  const url = new URL(request.url);
  const key = `${url.origin}${url.pathname}`;
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Cache-Control": "no-store",
  };
  if (request.method === "OPTIONS") {
    return { status: 204, headers: cors, body: "" };
  }

  const script = (body) => ({
    status: 200,
    headers: { ...cors, "Content-Type": "text/javascript; charset=utf-8" },
    body,
  });
  const html = (body) => ({
    status: 200,
    headers: { ...cors, "Content-Type": "text/html; charset=utf-8" },
    body,
  });
  const data = (payload) => ({
    status: 200,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });

  switch (key) {
    case `${PROVIDER_ORIGINS.sdk}/js/v2`:
      return script(cardSdkDouble());
    case `${PROVIDER_ORIGINS.device}/v2/security.js`:
      return script(deviceProfileDouble(fullDevice));
    case `${PROVIDER_ORIGINS.fields}/`:
      return data({ ok: true });
    case `${PROVIDER_ORIGINS.fields}/secure-fields`:
    case `${PROVIDER_ORIGINS.assets}/secure-fields`:
      return html(secureFieldDocument());
    case `${PROVIDER_ORIGINS.api}/v1/payment_methods/search`:
      // A BANDEIRA VEM DO PROVEDOR, no vocabulario dele (`master`, e nao
      // `mastercard`) — ver `resolvePaymentMethod`.
      return data({
        results: [{ id: "master", issuer: { id: 24 } }],
      });
    case `${PROVIDER_ORIGINS.api}/v1/card_tokens`:
      return data({ id: "quality-card-token" });
    case `${PROVIDER_ORIGINS.antifraud}/jms/lgz/background/etid`:
      return data({ etid: "quality-etid" });
    case `${PROVIDER_ORIGINS.antifraud}/jms/lgz/background`:
      return html("<!doctype html><title>armor</title>");
    default:
      return {
        status: 404,
        headers: { ...cors, "Content-Type": "application/json" },
        body: JSON.stringify({ code: "GATE_PROVIDER_UNMAPPED" }),
        unmapped: true,
      };
  }
}

/**
 * Pendura o dublê no transporte CDP desta aba.
 *
 * O ouvinte e do SOCKET e nao do `CdpClient`: aquela classe vem do gate irmao,
 * que a exporta como INFRAESTRUTURA, e acrescentar politica de pagamento la
 * dentro seria mover a regra deste gate para um arquivo que nao e dele. Um
 * segundo `addEventListener("message")` no mesmo socket nao atrapalha o
 * primeiro — o dele so olha `Network.*` e respostas com `id`.
 */
/**
 * O MAPA ESTATICO DO MAPBOX, DUBLADO (onda R5, re-medida de
 * `delivery-pin-adjust`). Num artefato construido com
 * `VITE_MAPBOX_PUBLIC_TOKEN`, o `AddressStep` pede a imagem a
 * `api.mapbox.com/styles/...` e so oferece "Ajustar ponto" depois que ela
 * CARREGA (`mapLoaded`). Vinda de 127.0.0.1, a imagem real nao carrega (o token
 * e restrito ao dominio da loja) e o percurso morria em MENU_PIN_UNAVAILABLE com
 * o mapa na tela. O gate nao contorna a restricao: responde a imagem aqui, como
 * responde o provedor de pagamento, e nada sai da maquina. O passo do pino mede
 * gesto e cotacao, nunca o desenho do mapa. O recibo guarda so origem e
 * caminho — a query leva o token, e o token nao entra em arquivo nenhum.
 */
const MAPBOX_STATIC_PATTERN = { urlPattern: "https://api.mapbox.com/styles/*", requestStage: "Request" };
const MAPBOX_STATIC_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";

async function installProviderDouble(
  cdp,
  { fullDevice, onlyDeviceProfile = false },
) {
  const served = [];
  const unmapped = [];

  cdp.socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message.method !== "Fetch.requestPaused") return;
    const { requestId, request } = message.params;
    if (request.url.startsWith("https://api.mapbox.com/styles/")) {
      const { origin, pathname } = new URL(request.url);
      served.push(`${request.method} ${origin}${pathname}`);
      cdp
        .send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 200,
          responseHeaders: [
            { name: "Content-Type", value: "image/png" },
            { name: "Cache-Control", value: "no-store" },
          ],
          body: MAPBOX_STATIC_PNG,
        })
        .catch(() => {});
      return;
    }
    const reply = providerReplyFor(request, { fullDevice });
    const registry = reply.unmapped ? unmapped : served;
    registry.push(`${request.method} ${request.url}`);
    cdp
      .send("Fetch.fulfillRequest", {
        requestId,
        responseCode: reply.status,
        responseHeaders: Object.entries(reply.headers).map(([name, value]) => ({
          name,
          value,
        })),
        body: Buffer.from(reply.body, "utf8").toString("base64"),
      })
      .catch(() => {
        // A aba pode ter fechado no meio da rodada; a falha aqui nao e do
        // percurso e nao pode derrubar a matriz.
      });
  });

  // `onlyDeviceProfile`: so a origem do `security.js`. Qualquer outra URL
  // dessa origem continua sendo falha DURA (`unmapped`), e as demais origens
  // do provedor nem sao interceptadas — nos percursos sem pagamento online
  // elas nao deveriam ser chamadas, e se forem, a CSP e quem responde.
  await cdp.send("Fetch.enable", {
    patterns: [
      ...(onlyDeviceProfile
        ? PROVIDER_FETCH_PATTERNS.filter((pattern) =>
            pattern.urlPattern.startsWith(PROVIDER_ORIGINS.device),
          )
        : PROVIDER_FETCH_PATTERNS),
      // So acontece num artefato com o token do Mapbox (o beta nao tem mapa).
      MAPBOX_STATIC_PATTERN,
    ],
  });
  return { served, unmapped, onlyDeviceProfile };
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
  theme: "auto",
  name: "Cantina da Esquina",
  slug: SLUG,
  logoUrl: null,
  currency: "BRL",
  locale: "pt-BR",
  timezone: "America/Sao_Paulo",
  accentColor: null,
  coverUrl: null,
  description: null,
  addressLabel: null,
  contactPhone: null,
  prepMinutes: { min: 25, max: 40 },
  notice: null,
  minOrderCents: 2_000,
  maxChangeCents: 10_000,
  fulfillment: { pickup: true, delivery: false },
  capabilities: { coupon: false, addressMap: false },
  // SEM `cartSession`: desde 02/09/2026 (PUB-02) ela nao viaja mais neste
  // corpo — e por causa dela que ele nao podia ser cacheado — e sim em
  // `GET /s/:slug/session`, buscada quando o cliente entra no endereco. O
  // fixture segue o servidor, senao o gate mediria um caminho que nao existe.
};

/** O que `GET /s/:slug/session` devolve para o dublê. */
const CART_SESSION_FIXTURE = "browser-quality-session";

function storeFixtureForJourney(journey) {
  if (journey.onlinePayment) {
    return {
      ...STORE_FIXTURE,
      onlinePayment: journey.onlinePayment,
      onDeliveryPayment: ONLY_CASH_AT_THE_DOOR,
    };
  }
  if (PUBLIC_LINK_JOURNEY_IDS.has(journey.id)) {
    // A FILIAL DO LINK PUBLICO: cupom ligado nos tres percursos; entrega e
    // vale na porta so no percurso do vale, porque o vale e "na entrega" por
    // definicao. Mapa continua desligado — o pino e outra parede.
    const voucher = journey.id === "voucher-on-delivery";
    return {
      ...STORE_FIXTURE,
      fulfillment: { pickup: true, delivery: voucher },
      capabilities: { coupon: true, addressMap: false },
      ...(voucher
        ? {
            onDeliveryPayment: {
              cash: true,
              card: false,
              pix: false,
              voucher: true,
            },
          }
        : {}),
    };
  }
  if (!CONDITIONAL_JOURNEY_IDS.has(journey.id)) return STORE_FIXTURE;
  return {
    ...STORE_FIXTURE,
    fulfillment: { pickup: true, delivery: true },
    capabilities: {
      coupon: false,
      addressMap: journey.id === "delivery-pin-adjust",
    },
  };
}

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

const EXTREME_MENU_FIXTURE = {
  categories: [
    {
      id: "cat-extreme",
      name: "Pratos artesanais com nomes extensos para validar quebra de linha sem cortar informacao",
      items: Array.from({ length: 100 }, (_, index) => ({
        id: `prod-extreme-${index + 1}`,
        name: `Prato artesanal numero ${index + 1} com ingredientes selecionados e um nome deliberadamente muito longo`,
        description:
          "Descricao extensa sem fotografia: ingredientes da estacao, preparo sob demanda e observacoes importantes que precisam refluir sem criar rolagem lateral.",
        priceCents: 2_500 + index,
        imageUrl: null,
        available: true,
        modifierGroups: [],
      })),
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

/**
 * A RECUSA DO EMISSOR, com a frase MAIS LONGA da tabela (revisao de UX da R3,
 * B1/M3). E o MESMO roteiro de `card-online-refused` — mesma funcao, mesmas
 * saidas e o mesmo pedido pelo Pix no fim; so a frase do 402 muda. Duplicar o
 * roteiro faria os dois divergirem no primeiro ajuste, e a pergunta deste
 * (a frase do emissor cabe nas duas linhas, a 360 e 390?) passaria a medir a
 * divergencia.
 */
JOURNEYS.push({
  ...JOURNEYS.find((journey) => journey.id === "card-online-refused"),
  id: "card-online-declined",
  title:
    "Cartao recusado pelo BANCO (a frase mais longa do emissor) e a saida pelo Pix",
  cardCreationRefusal: CARD_ISSUER_DECLINE_LONGEST,
  notes:
    "A recusa mais comum com cartao real (sem limite, dados, banco) cai no mesmo bloco da recusa na criacao. As frases antigas do emissor davam 3 a 4 linhas a 360 px; este percurso mede a mais longa da tabela nova nas duas larguras, com a guarda das duas linhas, e sai pelo Pix com UM pedido.",
});

/**
 * A RECUSA POR DADO (correcoes da R4): o MESMO roteiro de
 * `card-online-refused`, com o CPF recusado. O ramo "Corrigir dados" do
 * roteiro prova que o rodape nao repete a recusa, que o formulario volta com o
 * que foi digitado e com o foco no CPF, e que a saida pelo Pix continua a um
 * toque com UM pedido e nenhuma criacao de cartao a mais.
 */
JOURNEYS.push({
  ...JOURNEYS.find((journey) => journey.id === "card-online-refused"),
  id: "card-online-refused-data",
  title:
    "Cartao recusado por um DADO (o CPF): corrigir no proprio formulario e sair pelo Pix",
  cardCreationRefusal: CARD_CREATION_REFUSAL_PAYER_DOCUMENT,
  notes:
    "Correcoes da R4 (revisao de UX, M1/m1; pagamento, P3). Depois da recusa por CPF o rodape dizia 'Pagar com cartao' e o toque repetia a mesma recusa; 'Corrigir dados' apagava o formulario inteiro. Mede: nenhum controle 'Pagar com cartao' depois da recusa, o rodape com 'Corrigir dados', o formulario com nome, CPF e e-mail mantidos e o foco no CPF, e a saida pelo Pix com UM pedido e UMA criacao de cartao.",
});

for (const journey of JOURNEYS) {
  // Percurso que termina em pedido tem invariante de confirmacao; os dois de
  // medicao parcial (dobra e correcao) nao enviam nada e nao podem ser cobrados
  // por uma tela que eles nunca deveriam alcancar. O portal do motoboy tambem
  // nao: ele relata entregas, nunca faz pedido.
  journey.expectsOrder = !journey.seededCart && !journey.courierRun;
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
          unmeasurableContrast:
            result.measurement.abandonment.unmeasurableContrastEvidence ?? [],
          runtimeErrors: result.measurement.runtimeErrors,
          interactions: result.measurement.interactions.map(
            (interaction) => `${interaction.kind}: ${interaction.label}`,
          ),
        },
      },
    ]),
  );

  if (update) {
    const existingDocument = existsSync(baselinePath)
      ? JSON.parse(await readFile(baselinePath, "utf8"))
      : {};
    const entries = mergeBaselineEntries(
      existingDocument.entries ?? {},
      measured,
      { scoped, isRequested: journeyIsRequested },
    );
    await mkdir(resolve(baselinePath, ".."), { recursive: true });
    await writeFile(
      baselinePath,
      `${JSON.stringify(
        {
          version: existingDocument.version ?? 1,
          purpose:
            "Catraca de esforco e pontos de abandono da loja publica (apps/menu), medida em Chromium headless. Cada numero e 'quanto menor, melhor': o gate reprova quando sobe e apenas avisa quando desce.",
          countingRule:
            "um passo = uma interacao; preencher um campo conta um passo e um campo digitado; rolagem nao e passo",
          updateCommand: "pnpm check:menu:browser:update",
          safetyDecisions: existingDocument.safetyDecisions ?? [],
          entries: sortedEntries(entries),
          // Escrita por `auditPub03PerformanceRatchet`, logo depois; preservada
          // aqui para uma reescrita das entradas nao apagar os vitais.
          pub03Performance: existingDocument.pub03Performance ?? {},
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
      const journeyId = key.slice(key.indexOf(":") + 1);
      const intentionallyExternal = !journeyIsRequested(journeyId);
      if (!measured.has(key) && !intentionallyExternal) {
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

/**
 * O QUE A BASELINE DOS VITAIS REPROVA — e o que ela so INFORMA.
 *
 * A primeira versao desta catraca (03/09/2026, mesma manha) tratava LCP e
 * INP como catraca com tolerancia (25% E 100 ms) e reprovou o CI no primeiro
 * PR em que rodou: a baseline foi gravada num container em que os cenarios
 * sem throttling medem LCP de 136 a 232 ms, e o runner do GitHub mediu os
 * MESMOS cenarios, no MESMO commit, entre 272 e 488 ms — o dobro, em todos
 * os doze, nas duas rodadas do job. Os dois cenarios com rede/CPU emuladas
 * (1316 e 1664 ms) passaram com diferenca de 2%, porque neles a latencia
 * emulada domina e a maquina nao. Ou seja: o valor absoluto de LCP/INP num
 * cenario sem throttling e uma propriedade da MAQUINA, e uma tolerancia
 * pensada para o ruido de uma maquina so nao atravessa duas. O portao local
 * nao pega isso porque a baseline nasce na mesma maquina que a compara.
 *
 * A regra, decidida pelo dono no PR #195:
 *
 *   - CLS e catraca: piora acima de 0,02 (um quinto do teto "bom") reprova;
 *     ele mede geometria de layout, e nao velocidade da maquina;
 *   - LCP e INP NAO reprovam contra a baseline. Quem reprova e o TETO
 *     ABSOLUTO do cenario (`budgets`: a fronteira "bom" do Web Vitals, ou a
 *     do "ruim" no cenario de CPU 4x), conferido em `auditPub03Scenario`. O
 *     valor gravado na baseline e INFORMACAO: quando o medido se afasta dele
 *     mais de 25% E mais de 100 ms, para qualquer lado, o relatorio diz
 *     (`performanceDrift`), e ninguem le "dobrou" sem saber em que maquina;
 *   - melhora NUNCA reprova, em nenhuma metrica;
 *   - cenario sem vitais na baseline, ou baseline com cenario que nao existe
 *     mais, continua pedindo `pnpm check:menu:browser:update` — isso e
 *     contabilidade, e contabilidade e deterministica.
 *
 * O que se perde, dito com todas as letras: uma tela que dobrasse de 900
 * para 1800 ms dentro do teto de 2500 ms so aparece no relatorio, nao no
 * vermelho. O que se ganha: um vermelho que significa produto, e nao runner.
 *
 * Pura e exportada: `scripts/tests/menu-browser-quality-performance.test.mjs`.
 */
const VITALS_TOLERANCE = Object.freeze({
  ratio: 0.25,
  absoluteMs: 100,
  cls: 0.02,
});

function pub03PerformanceVerdict(scenarioId, measured, previous) {
  const failures = [];
  const improvements = [];
  const drift = [];
  if (!previous) {
    return {
      failures: [
        `baseline nao tem vitais para ${scenarioId}; rode pnpm check:menu:browser:update depois de revisar`,
      ],
      improvements,
      drift,
    };
  }
  for (const metric of ["lcpMs", "inpMs"]) {
    const actual = measured[metric];
    const before = previous[metric];
    if (typeof before !== "number" || typeof actual !== "number") {
      failures.push(`baseline de ${scenarioId} nao tem ${metric}`);
      continue;
    }
    const delta = actual - before;
    if (
      Math.abs(delta) > before * VITALS_TOLERANCE.ratio &&
      Math.abs(delta) > VITALS_TOLERANCE.absoluteMs
    ) {
      const percent = Math.round((delta / before) * 100);
      drift.push(
        `${scenarioId}: ${metric} ${before} na baseline, ${actual} medido (${
          delta > 0 ? "+" : ""
        }${percent}%) — informativo: LCP/INP dependem da maquina; quem reprova e o teto absoluto do cenario`,
      );
    }
  }
  if (typeof previous.cls === "number" && typeof measured.cls === "number") {
    if (measured.cls > previous.cls + VITALS_TOLERANCE.cls) {
      failures.push(
        `${scenarioId}: cls piorou de ${previous.cls} para ${measured.cls}`,
      );
    } else if (measured.cls < previous.cls - VITALS_TOLERANCE.cls) {
      improvements.push(
        `${scenarioId}: cls caiu de ${previous.cls} para ${measured.cls} — congele com pnpm check:menu:browser:update`,
      );
    }
  } else {
    failures.push(`baseline de ${scenarioId} nao tem cls`);
  }
  return { failures, improvements, drift };
}

function vitalsOf(scenario) {
  const performance = scenario.performance;
  if (!performance) return null;
  return {
    lcpMs: performance.largestContentfulPaintMs,
    inpMs: performance.interactionToNextPaintUpperBoundMs,
    cls: performance.cumulativeLayoutShift,
  };
}

async function auditPub03PerformanceRatchet(scenarios, { update, scoped }) {
  const label = relative(root, baselinePath).replaceAll("\\", "/");
  const measured = new Map(
    scenarios
      .filter((scenario) => vitalsOf(scenario))
      .map((scenario) => [scenario.id, vitalsOf(scenario)]),
  );

  if (update) {
    const document = existsSync(baselinePath)
      ? JSON.parse(await readFile(baselinePath, "utf8"))
      : {};
    const existing = document.pub03Performance ?? {};
    const next = scoped ? { ...existing } : {};
    for (const [id, value] of measured) next[id] = value;
    document.pub03Performance = sortedEntries(next);
    await writeFile(
      baselinePath,
      `${JSON.stringify(document, null, 2)}\n`,
      "utf8",
    );
    return {
      failures: [],
      improvements: [],
      drift: [],
      summary: { mode: "updated", path: label, scenarios: measured.size },
    };
  }

  if (!existsSync(baselinePath)) {
    return {
      failures: [`baseline ausente em ${label}`],
      improvements: [],
      drift: [],
      summary: { mode: "missing", path: label, scenarios: 0 },
    };
  }
  const document = JSON.parse(await readFile(baselinePath, "utf8"));
  const previous = document.pub03Performance ?? {};
  const failures = [];
  const improvements = [];
  const drift = [];
  for (const [id, value] of measured) {
    const verdict = pub03PerformanceVerdict(id, value, previous[id]);
    failures.push(...verdict.failures);
    improvements.push(...verdict.improvements);
    drift.push(...verdict.drift);
  }
  if (!scoped) {
    for (const id of Object.keys(previous)) {
      if (!measured.has(id)) {
        failures.push(
          `baseline contem vitais de cenario obsoleto ${id}; rode pnpm check:menu:browser:update`,
        );
      }
    }
  }
  return {
    failures,
    improvements,
    drift,
    summary: {
      mode: scoped ? "compared-scoped" : "compared",
      path: label,
      scenarios: measured.size,
      // O medido desta rodada, ao lado do gravado: e o que o CI vai mostrar
      // quando o runner for outra maquina.
      measured: Object.fromEntries(measured),
    },
  };
}

/**
 * O QUE UMA REGRAVACAO PRESERVA — a mesma regra da comparacao.
 *
 * Achado de 03/09/2026, ao regravar a baseline para os vitais: uma rodada
 * `--update-baseline` sem escopo reescrevia `entries` SO com o que ela mediu,
 * e a rodada do perfil beta apagou as oito entradas condicionais (entrega,
 * Pix e cartao no link) que ela nunca mede — o passo do CI do perfil de
 * pagamento online cairia no PR seguinte com "baseline nao tem entrada". A
 * comparacao ja sabia que um percurso condicional nao pedido e
 * "intencionalmente externo" (`journeyIsRequested`); a regravacao nao. As
 * duas passam a concordar:
 *
 *   - percurso PEDIDO nesta rodada: a entrada e substituida pelo medido, e
 *     uma entrada obsoleta dele (viewport que saiu) e apagada;
 *   - percurso condicional NAO pedido: a entrada fica exatamente como esta;
 *   - rodada com filtro (`--journey`/`--viewport`): tudo o que nao foi medido
 *     fica, porque o que falta e o filtro e nao a tela.
 *
 * Pura e exportada: `scripts/tests/menu-browser-quality-baseline.test.mjs`.
 */
function mergeBaselineEntries(existing, measured, { scoped, isRequested }) {
  const entries = {};
  for (const [key, value] of Object.entries(existing)) {
    const journeyId = key.slice(key.indexOf(":") + 1);
    if (scoped || !isRequested(journeyId)) entries[key] = value;
  }
  for (const [key, value] of measured) entries[key] = value;
  return entries;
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
/**
 * Um caractere, do jeito que o teclado o produz.
 *
 * `keyDown` com `text` e o par `keyUp`: e a sequencia que o navegador roteia
 * ate o widget focado, inclusive quando ele mora em outro processo. So digito
 * e usado hoje (numero, validade e CVV), e o codigo de tecla e derivado do
 * proprio caractere — inventar uma tabela maior seria codigo sem chamador.
 */
async function typeCharacter(cdp, character) {
  const isDigit = character >= "0" && character <= "9";
  const virtualKeyCode = isDigit ? character.charCodeAt(0) : 0;
  const base = {
    key: character,
    text: character,
    unmodifiedText: character,
    code: isDigit ? `Digit${character}` : "",
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: character,
    code: base.code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  });
}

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
    alerts: [...document.querySelectorAll('[role="alert"]')]
      .map((node) => node.textContent?.replace(/\s+/g, " ").trim())
      .filter(Boolean),
    network: globalThis.__menuGate?.calls ?? {},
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
  try {
    await main();
  } catch (error) {
    // O relatorio de reprovacao (com evidencia) ja foi escrito pelo proprio
    // `main`; aqui so entra o que morreu ANTES de haver medicao — navegador
    // que nao subiu, percurso interrompido, artefato ausente.
    if (!reportWritten) {
      await writeReport({
        status: "error",
        gate: "menu-browser-quality",
        sourceSha: sourceRevision(),
        profile: PROFILE_LABEL,
        error: String(error instanceof Error ? error.message : error).slice(
          0,
          20_000,
        ),
      }).catch(() => {});
    }
    throw error;
  }
}

export {
  auditJourney,
  auditRatchet,
  CLOCK_EPOCH,
  JOURNEYS,
  MENU_FIXTURE,
  MESSAGE_STATES,
  PUB03_BUDGET,
  PUB03_INP_RUNS,
  PUBLIC_LINK_COUPON,
  PUBLIC_LINK_JOURNEY_IDS,
  QUOTE_FIXTURE,
  STORE_FIXTURE,
  cardSdkDouble,
  createSession,
  deterministicEnvironmentSource,
  deviceProfileDouble,
  driveDeliveryToCheckout,
  evaluate,
  installProviderDouble,
  mergeBaselineEntries,
  openOrderSurface,
  pub03InpVerdict,
  pub03RuntimeAudit,
  publicLinkRules,
  providerReplyFor,
  pub03PerformanceVerdict,
  storeFixtureForJourney,
  messageLinesProbe,
  textIntegrityProbe,
  messageRuleApplies,
  surfaceProbe,
  waitForCondition,
};
