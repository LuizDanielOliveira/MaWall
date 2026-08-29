import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const scriptsDirectory = new URL("../../../../scripts/", import.meta.url);

const [firefoxSource, chromiumSource, aggregatorSource] = await Promise.all([
  readFile(new URL("check-web-firefox-smoke.mjs", scriptsDirectory), "utf8"),
  readFile(new URL("check-web-browser-quality.mjs", scriptsDirectory), "utf8"),
  readFile(new URL("check-web-quality.mjs", scriptsDirectory), "utf8"),
]);

/** `{ path: "…", readySelector: "…" }`, inline ou quebrado em linhas. */
function routeSelectors(source) {
  const pairs = new Map();
  for (const match of source.matchAll(
    /path:\s*"([^"]+)",\s*readySelector:\s*"([^"]+)"/g,
  )) {
    const existing = pairs.get(match[1]) ?? new Set();
    existing.add(match[2]);
    pairs.set(match[1], existing);
  }
  return pairs;
}

const firefoxRoutes = routeSelectors(firefoxSource);
const chromiumRoutes = routeSelectors(chromiumSource);

test("as duas matrizes foram lidas de verdade", () => {
  assert.ok(firefoxRoutes.size >= 5, `firefox: ${firefoxRoutes.size} rotas`);
  assert.ok(
    chromiumRoutes.size >= 20,
    `chromium: ${chromiumRoutes.size} rotas`,
  );
});

/**
 * O modo de falha que este teste existe para impedir ja aconteceu TRES vezes no
 * gate de Chromium — `.production-page-stack .production-board`, `.alr-page` e
 * `.menu-center` viraram classes mortas num refactor e o gate passou a esperar
 * para sempre um elemento que nenhum componente aplica. No ultimo caso virou
 * bloqueio de DEPLOY. Com DOIS gates apontando para os mesmos seletores, a
 * chance de um ser atualizado e o outro nao e alta — e o do Firefox, sendo
 * menor, seria o esquecido.
 */
test("todo seletor do smoke de Firefox tambem existe no gate de Chromium", () => {
  const divergences = [];
  for (const [path, selectors] of firefoxRoutes) {
    const chromium = chromiumRoutes.get(path);
    if (!chromium) {
      divergences.push(`${path}: ausente na matriz do Chromium`);
      continue;
    }
    for (const selector of selectors) {
      if (!chromium.has(selector)) {
        divergences.push(
          `${path}: seletor "${selector}" nao existe no Chromium (la: ${[...chromium].map((value) => `"${value}"`).join(", ")})`,
        );
      }
    }
  }

  assert.deepEqual(divergences, []);
});

/**
 * O subconjunto e uma ESCOLHA documentada, nao um resto. Se alguem apagar uma
 * rota, o motivo declarado no cabecalho deixa de valer em silencio: cada uma
 * cobre um subsistema que nenhuma outra cobre.
 */
test("o subconjunto cobre os sete subsistemas declarados no cabecalho", () => {
  for (const path of [
    "/login",
    "/app/overview",
    "/app/floor",
    "/app/orders",
    "/app/integrations",
    "/app/help",
    "/waiter/tables",
  ]) {
    assert.ok(
      firefoxRoutes.has(path),
      `${path} saiu do subconjunto sem o cabecalho ser reescrito`,
    );
  }
});

test("o subconjunto continua sendo subconjunto — nao uma segunda matriz", () => {
  assert.ok(
    firefoxRoutes.size <= chromiumRoutes.size / 2,
    `firefox audita ${firefoxRoutes.size} de ${chromiumRoutes.size} rotas; ` +
      "se ele crescer ate perto da matriz inteira, a escolha de custo do cabecalho precisa ser reescrita",
  );
});

test("as duas larguras atravessam a trava de viewport", () => {
  const viewports = firefoxSource.match(
    /const VIEWPORTS = \{[\s\S]*?\n\};/,
  )?.[0];
  assert.ok(viewports, "bloco VIEWPORTS nao encontrado");
  // ADMIN_MIN_WIDTH e 768 (apps/web/src/lib/viewport-gate.js): abaixo dele o
  // shell operacional nao monta. Provar so acima ou so abaixo deixaria metade
  // dos caminhos de codigo sem nenhum motor alternativo.
  const widths = [...viewports.matchAll(/width:\s*(\d+)/g)].map((match) =>
    Number(match[1]),
  );
  assert.ok(
    widths.some((width) => width >= 768),
    `nenhuma largura de shell operacional: ${widths.join(", ")}`,
  );
  assert.ok(
    widths.some((width) => width < 768),
    `nenhuma largura abaixo da trava de viewport: ${widths.join(", ")}`,
  );
});

test("o gate esta registrado no agregador de qualidade do frontend", () => {
  assert.match(aggregatorSource, /script:\s*"check-web-firefox-smoke\.mjs"/);
});

/**
 * A GARANTIA DE AMBIENTE PRECISA SER UM PASSO, NAO UMA FRASE.
 *
 * A primeira versao deste gate afirmava, dentro da propria mensagem de erro,
 * que "o runner ubuntu-latest publica Firefox na imagem" — e nada no `ci.yml`
 * instalava, verificava ou sequer mencionava o navegador. Se a suposicao
 * falhasse, a causa apareceria enterrada dentro de um gate de qualidade de
 * frontend, no meio de ~4.000 linhas de log, e no MERGE.
 */
test("o CI procura o Firefox de proposito, antes do agregador", async () => {
  const workflow = await readFile(
    new URL("../../../../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );

  const provisionIndex = workflow.indexOf(
    "Provision Firefox for the second-engine smoke",
  );
  assert.ok(
    provisionIndex > 0,
    "o passo que procura o Firefox e publica FIREFOX_BIN sumiu do ci.yml; " +
      "sem ele, 'runner sem Firefox' volta a falhar dentro do gate de qualidade",
  );

  const qualityIndex = workflow.indexOf(
    "Enforce non-sharded frontend quality gates",
  );
  assert.ok(
    qualityIndex > 0,
    "passo dos gates frontend nao fragmentados nao encontrado",
  );
  assert.ok(
    provisionIndex < qualityIndex,
    "o passo de provisionamento precisa vir ANTES do agregador — depois, ele nao provisiona nada",
  );
  assert.match(workflow.slice(provisionIndex, qualityIndex), /FIREFOX_BIN=/);
  assert.match(
    workflow.slice(qualityIndex, qualityIndex + 500),
    /node \.\/scripts\/check-web-quality\.mjs[\s\S]*--only=[^\n]*firefox/,
  );
});

/**
 * ESTE TESTE JA COBROU A PROMOCAO — e ela aconteceu em 09/08/2026.
 *
 * A versao anterior exigia `soft:` na entrada do agregador, com a nota "quando
 * este teste comecar a incomodar, e porque chegou a hora de promover". Ele
 * incomodou exatamente assim: o Firefox passou em duas execucoes seguidas no
 * runner (`49f6d7b6` 26,5s e `8dcc130b` 9,5s), o campo `soft` foi apagado — e
 * ESTE arquivo continuou exigindo o campo, deixando o CI vermelho no HEAD.
 *
 * A licao que fica escrita aqui: um contrato que congela "ainda nao promovido"
 * precisa ser invertido no MESMO commit da promocao, senao ele vira o unico
 * obstaculo ao proprio sucesso que anunciava. A afirmacao agora e a oposta, e
 * `web-quality-aggregator.test.mjs` guarda a mesma invariante do outro lado —
 * duas leituras do mesmo fato, que agora concordam.
 */
test("o gate ja NAO e soft: ele reprova, e voltar atras precisa de motivo escrito", () => {
  const entry = aggregatorSource.match(
    /\{[^{}]*check-web-firefox-smoke\.mjs[\s\S]*?\n  \},/,
  )?.[0];
  assert.ok(entry, "entrada do gate firefox nao encontrada no agregador");
  assert.doesNotMatch(
    entry,
    /soft:/,
    "o firefox voltou a ser soft. Se foi de proposito, o motivo escrito e obrigatorio " +
      "(web-quality-aggregator.test.mjs cobra) e ESTE teste precisa mudar junto — nao depois",
  );
});

/**
 * Fixtures e preview vem do gate de Chromium por IMPORTACAO. Duas copias de um
 * dublê de API de 130 KB divergiriam na primeira semana, e um smoke rodando
 * contra dados diferentes dos do gate principal mediria outra aplicacao.
 */
test("o smoke reusa preview e fixtures do gate principal, sem copiar", () => {
  assert.match(
    firefoxSource,
    /import \{[\s\S]*?authenticatedQualityFixtureScript[\s\S]*?loginQualityFixtureScript[\s\S]*?startCompressedPreview[\s\S]*?\} from "\.\/check-web-browser-quality\.mjs"/,
  );
  assert.match(
    chromiumSource,
    /export \{[\s\S]*?authenticatedQualityFixtureScript[\s\S]*?\}/,
  );
});

/**
 * O gate de Chromium so pode ser importado se `main()` estiver atras da guarda
 * de entrypoint — senao importar o modulo DISPARA a matriz inteira, e o smoke
 * de Firefox passaria ~10 minutos rodando Chromium antes de abrir o Firefox.
 */
test("importar o gate de Chromium nao dispara a matriz", () => {
  assert.match(chromiumSource, /const isEntrypoint =/);
  assert.match(chromiumSource, /if \(isEntrypoint\) \{\s*await main\(\);\s*\}/);
});

/**
 * Ausencia de ambiente pode dispensar a EXECUCAO; nunca uma falha de auditoria.
 * Se a variavel de escape passar a curto-circuitar o gate inteiro, ela vira o
 * padrao "verde por nao ter executado" que a auditoria de 07/08/2026 apontou
 * nos checks de seguranca.
 */
/**
 * UMA SO DEFINICAO DE "VISIVEL" — e este teste existe porque a segunda ja
 * divergiu DUAS vezes.
 *
 * 09/08/2026: a espera olhava so o seletor de prontidao e a auditoria tambem
 * cobrava controle interativo; o gate reprovou `desktop/login` com o bundle
 * byte a byte identico ao de um commit verde. A cura duplicou o filtro de
 * interativo na espera, com um comentario avisando que divergir traria o bug de
 * volta.
 *
 * 29/08/2026: divergiu. A copia da espera media so geometria (caixa com area);
 * o `smokeAudit` media geometria E estilo computado (visibility, display,
 * opacity). Como `.wt-page` entra com `animation: wt-fade`, cujo primeiro
 * quadro e `opacity: 0`, existia uma janela de 7ms a 41ms — medida — em que a
 * espera aprovava e a auditoria reprovava. O gate reprovou `e43fb6dd`, um
 * commit que nao toca nenhum arquivo de frontend.
 *
 * O comentario nao segurou a invariante nas duas vezes. Este teste segura: toda
 * medicao de visibilidade tem de morar DENTRO do `smokeAudit`, e a espera tem
 * de chamar essa mesma funcao em vez de reimplementa-la.
 */
test("a espera e o veredito compartilham UMA sonda de visibilidade", () => {
  const interactiveSelector =
    'a[href], button, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
  assert.equal(
    firefoxSource.split(interactiveSelector).length - 1,
    1,
    "o seletor de controle interativo voltou a ter mais de uma copia; " +
      "duas copias ja divergiram duas vezes e as duas viraram vermelho por sorteio",
  );

  const probeStart = firefoxSource.indexOf("function smokeAudit(");
  const probeEnd = firefoxSource.indexOf("function renderConvergenceFailures(");
  assert.ok(
    probeStart > 0 && probeEnd > probeStart,
    "smokeAudit/renderConvergenceFailures nao encontrados — este contrato precisa ser reescrito junto",
  );

  const forasteiros = [
    ...firefoxSource.matchAll(/getComputedStyle|getBoundingClientRect/g),
  ]
    .filter((match) => match.index < probeStart || match.index > probeEnd)
    .map(
      (match) =>
        `${match[0]} fora do smokeAudit, em "${firefoxSource
          .slice(Math.max(0, match.index - 60), match.index + 40)
          .split("\n")
          .pop()}"`,
    );
  assert.deepEqual(
    forasteiros,
    [],
    "alguem voltou a medir visibilidade fora da sonda unica",
  );

  assert.match(
    firefoxSource,
    /async function waitForRenderedRoute\([\s\S]*?evaluateJson\(\s*client,\s*context,\s*smokeAudit,/,
    "a espera parou de chamar o proprio smokeAudit — ela precisa esperar exatamente o que o veredito depois cobra",
  );
});

/**
 * A espera nao pode virar relogio de parede. O que ela aguarda e um ESTADO — a
 * lista de afirmacoes de renderizacao ficar vazia —, nunca um prazo fixo; o
 * unico `delay` legitimo aqui e o intervalo entre duas leituras desse estado.
 */
test("a espera e por estado, nao por tempo", () => {
  const wait = firefoxSource.match(
    /async function waitForRenderedRoute\([\s\S]*?\n\}/,
  )?.[0];
  assert.ok(wait, "waitForRenderedRoute nao encontrada");
  assert.match(wait, /unmet\.length === 0/);
  const delays = [...wait.matchAll(/delay\(([^)]*)\)/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    delays,
    ["RENDER_POLL_INTERVAL_MS"],
    "surgiu uma espera de tempo fixo dentro do laco; a convergencia tem de ser provada por leitura de estado",
  );
});

test("o escape de ambiente so cobre a ausencia do navegador", () => {
  const escapeUses = [...firefoxSource.matchAll(/skipWhenUnavailable/g)];
  assert.equal(
    escapeUses.length,
    2,
    "skipWhenUnavailable deve aparecer so na declaracao e na checagem de ausencia de Firefox",
  );
  const guardBlock = firefoxSource.match(
    /if \(!executable\) \{[\s\S]*?\n  \}/,
  )?.[0];
  assert.ok(guardBlock, "bloco de ausencia de Firefox nao encontrado");
  assert.match(guardBlock, /skipWhenUnavailable/);
});
