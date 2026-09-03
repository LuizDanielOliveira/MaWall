import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL(
  "../components/table-action/TableOperationModal.tsx",
  import.meta.url,
);
const stylesheetUrl = new URL(
  "../components/table-action/table-operation-v2.css",
  import.meta.url,
);

const orderPadUrl = new URL(
  "../components/table-action/OrderPad.tsx",
  import.meta.url,
);
const padStylesheetUrl = new URL(
  "../components/table-action/order-pad.css",
  import.meta.url,
);

const [component, stylesheet, orderPad, padStylesheet] = await Promise.all([
  readFile(componentUrl, "utf8"),
  readFile(stylesheetUrl, "utf8"),
  readFile(orderPadUrl, "utf8"),
  readFile(padStylesheetUrl, "utf8"),
]);

/*
 * A OPERACAO DE MESA E UMA TELA DA ROTA, NAO UM DIALOGO.
 *
 * Ate 17/08/2026 ela era um portal no `<body>` com backdrop borrado,
 * `role="dialog"` e `aria-modal="true"`. O dono descreveu o efeito como
 * "perda de contexto" e "sensacao de aprisionamento": abrir uma mesa apagava
 * o menu lateral, o estado da rede e os avisos atras de um scrim, e a unica
 * saida era achar um X.
 *
 * A rota `/dashboard/{floor|tables}/table/:id` ja existia, ja era parseada e
 * ja sobrevivia ao botao voltar do navegador — mas so decidia se o portal
 * aparecia. Agora ela tem conteudo proprio.
 *
 * O que este teste protege e a DIFERENCA entre as duas coisas: uma tela nao
 * portala, nao pinta backdrop, nao declara `aria-modal` (nao ha nada atras
 * dela para tornar inerte) e nao prende o teclado. O que ela PRECISA manter e
 * o que ja era bom no dialogo: estado legivel de fora, nome acessivel, e
 * `aria-busy` enquanto ha dinheiro ou sessao em voo.
 */
test("table operation is a routed screen, not a modal over the map", () => {
  assert.match(component, /import "\.\/table-operation-v2\.css";/);

  // Nao portala e nao pinta scrim.
  assert.doesNotMatch(component, /createPortal/);
  assert.doesNotMatch(component, /table-operation-v2-backdrop/);
  assert.doesNotMatch(
    component,
    /aria-modal="true"[\s\S]{0,400}?salon-modal-head/,
  );

  // Nao aprisiona: o ciclo de dialogo do painel principal saiu.
  assert.doesNotMatch(component, /useDialogLifecycle\(dialogRef, onClose\)/);

  // O que sobreviveu, e tem de sobreviver.
  assert.match(component, /className="table-operation-v2-shell"/);
  assert.match(component, /data-table-operation-state=\{view\}/);
  assert.match(component, /data-ui-version="2"/);
  assert.match(component, /aria-labelledby="table-operation-title"/);
  assert.match(
    component,
    /aria-busy=\{submitting \|\| sessionQuery\.isFetching\}/,
  );
  assert.match(component, /role="region"/);

  /*
   * O personalizador de produto CONTINUA sendo dialogo de verdade: ele se
   * sobrepoe a esta tela, entao mantem o ciclo completo (Esc, trava de foco,
   * restauracao). Perder isto devolveria o defeito de foco que o
   * `operational-dialogs-contract` documenta.
   */
  assert.match(component, /useDialogLifecycle\([\s\S]*?customizerRef/);

  /*
   * E o que o ciclo de dialogo dava e a rota tem de repor por conta propria:
   * Esc volta ao mapa, e o foco entra na tela — quem clicou na mesa perdeu o
   * botao de origem, entao sem isso o leitor de tela fica sem ponto de
   * entrada. O Esc so vale quando o personalizador NAO esta por cima: quem
   * esta em cima ganha a tecla.
   */
  assert.match(component, /evento\.key !== "Escape"/);
  assert.match(component, /if \(customizingProductId\) return;/);
  assert.match(component, /tela\.focus\(\{ preventScroll: true \}\)/);
});

test("product personalization does not nest a synthetic button inside a button", () => {
  // O lancamento migrou para `OrderPad` (comanda rapida): o botao de opcoes e
  // um IRMAO do botao principal, nunca um filho — botao dentro de botao nao
  // existe em HTML e o navegador desmonta a arvore de um jeito imprevisivel.
  assert.doesNotMatch(orderPad, /className="pad-tile-config"\s+role="button"/);
  assert.match(orderPad, /className="pad-tile-main"/);
  assert.match(orderPad, /className="pad-tile-config"/);
  assert.match(
    orderPad,
    /aria-label=\{t\("pad\.customizeAria", \{\s*name: produto\.name,?\s*\}\)\}/,
  );
  assert.match(component, /inert=\{customizingProductId \? true : undefined\}/);
  assert.match(component, /aria-labelledby="table-operation-customizer-title"/);
});

test("the order pad fits the viewport instead of scrolling the catalogue", () => {
  // O DEFEITO QUE ESTE TESTE PRENDE: o cardapio rolava, e o que ficava abaixo
  // da borda so aparecia com zoom out do navegador. A grade agora MEDE o
  // espaco e pagina; se alguem trocar a medicao por rolagem, isto quebra.
  assert.match(orderPad, /new ResizeObserver\(/);
  /*
   * O QUE ESTA GUARDA PROTEGE E A DIVISAO, NAO O NOME DA CONSTANTE.
   *
   * Ate 18/08/2026 ela exigia literalmente ALVO_LARGURA e ALVO_ALTURA no
   * divisor. Alvo fixo, porem, faz uma caixa maior render MAIS CELULAS em vez
   * de cartoes maiores: medido num monitor de 1920, 36 celulas para um
   * cardapio de 10 produtos, com azulejos do mesmo tamanho que teriam num
   * tablet. O alvo passou a ter degraus (alvoDoCartao), e o teste passou a
   * cobrar o que importa — que colunas e linhas saiam de uma DIVISAO da caixa
   * medida, e nunca de um numero fixo de colunas.
   */
  assert.match(orderPad, /function alvoDoCartao\(/);
  assert.match(orderPad, /Math\.floor\(caixa\.largura \/ larguraAlvo\)/);
  assert.match(orderPad, /Math\.floor\(caixa\.altura \/ alturaAlvo\)/);
  // E o piso continua sendo o alvo original: em tablet nada muda.
  assert.match(orderPad, /const ALVO_LARGURA = 178;/);
  assert.match(orderPad, /const ALVO_ALTURA = 104;/);
  assert.match(orderPad, /const porPagina = colunas \* linhas;/);
  assert.match(padStylesheet, /\.pad-grid\s*\{[\s\S]*?overflow: hidden;/);
  assert.match(padStylesheet, /\.pad\s*\{[\s\S]*?overflow: hidden;/);

  /*
   * DUAS REGIOES PODEM ROLAR, E SO ESTAS DUAS.
   *
   * A lista da rodada, porque ela cresce com o que o cliente pede e nenhum
   * layout adivinha o tamanho. E o trilho de categorias, que em 17/08/2026
   * deixou de ser faixa horizontal dentro da barra de busca e virou a primeira
   * das tres colunas — uma filial com trinta categorias precisa alcancar a
   * trigesima.
   *
   * O que continua PROIBIDO e o CONTEUDO rolar: a grade de produtos PAGINA,
   * nao rola, e era ela que produzia o defeito original de "tem produto
   * embaixo e so aparece com zoom out". Trilho e navegacao; grade e conteudo.
   */
  const areasComRolagem = [...padStylesheet.matchAll(/overflow-y: auto;/g)];
  assert.equal(
    areasComRolagem.length,
    2,
    "so a lista da rodada e o trilho de categorias podem rolar",
  );
  assert.match(padStylesheet, /\.pad-round-list\s*\{[\s\S]*?overflow-y: auto;/);
  assert.match(padStylesheet, /\.pad-rail\s*\{[\s\S]*?overflow-y: auto;/);
  assert.match(padStylesheet, /\.pad-grid\s*\{[\s\S]*?overflow: hidden;/);
});

/*
 * MEDIR E NAO USAR E PIOR DO QUE NAO MEDIR.
 *
 * O `OrderPad` calcula colunas E linhas e injeta as duas como propriedades
 * customizadas. Ate 17/08/2026 a folha lia so `--pad-cols`: as linhas vinham
 * de `grid-auto-rows`, e grade automatica so cria linha que TEM conteudo.
 * Numa filial com dois produtos no cardapio nascia UMA linha valendo `1fr` da
 * altura toda — dois cartoes de ~640px, nome colado em cima e preco colado
 * embaixo pelo `space-between`. Sete vezes a altura de alvo (`ALVO_ALTURA`
 * e 86).
 *
 * O comentario acima da regra ate dizia "exatamente `--pad-cols` x
 * `--pad-rows`, sem sobra". A folha nao fazia isso. Nada no repo comparava a
 * promessa com o que estava escrito, e o unico jeito de ver era abrir uma
 * mesa num cardapio pequeno — foi assim que o dono viu.
 *
 * A guarda nao e sobre estas duas variaveis: e sobre a familia. Toda
 * propriedade customizada que o componente INJETA tem que ser lida pela folha.
 */
test("every custom property the order pad injects is read by its stylesheet", () => {
  const injetadas = [...orderPad.matchAll(/"(--pad-[a-z0-9-]+)":/g)].map(
    (achado) => achado[1],
  );

  assert.ok(
    injetadas.length > 0,
    "o OrderPad deixou de injetar propriedades de layout",
  );

  const semLeitor = injetadas.filter(
    (propriedade) => !padStylesheet.includes(`var(${propriedade}`),
  );
  assert.deepEqual(
    semLeitor,
    [],
    `o OrderPad calcula e joga fora: ${semLeitor.join(", ")}`,
  );

  // E as duas dimensoes da grade vem de `grid-template-*`, nunca de `auto`:
  // so o template cria as celulas vazias que dao ao cartao a altura de alvo.
  assert.match(
    padStylesheet,
    /\.pad-grid\s*\{[\s\S]*?grid-template-columns: repeat\(var\(--pad-cols/,
  );
  assert.match(
    padStylesheet,
    /\.pad-grid\s*\{[\s\S]*?grid-template-rows: repeat\(var\(--pad-rows/,
  );
});

test("the order pad answers the finger, not the network", () => {
  // A LENTIDAO ORIGINAL: cada toque esperava `addOrderItem` + refetch com o
  // cardapio inteiro desabilitado por `submitting`. Estas asserts prendem as
  // tres partes do conserto — fila serializada, rascunho por ref e acumulo.
  assert.match(component, /const filaRef = useRef<Promise<void>>/);
  assert.match(
    component,
    /const rascunhoIdRef = useRef<string \| null>\(null\)/,
  );
  assert.match(component, /function descarregarBuffer\(\)/);
  assert.match(component, /function lancarRapido\(product: Product\)/);

  // O botao de produto NAO pode voltar a depender de `submitting`: era isso
  // que travava o cardapio inteiro entre um item e o proximo.
  assert.doesNotMatch(orderPad, /disabled=\{props\.sending\}/);
  assert.match(orderPad, /disabled=\{esgotado\}/);

  // Enviar e limpar esperam a fila drenar — item em voo depois do envio
  // ficaria orfao num pedido ja fechado.
  assert.match(component, /async function aguardarFila\(\)/);
  // CONTRATO ATUALIZADO EM 02/09/2026: entre a guarda de autoridade e a espera
  // da fila entrou a trava de envio em voo (dois toques nao fecham duas
  // rodadas) e o `try`, porque a releitura do rascunho pode falhar e o antigo
  // `return` mudo era o defeito. O que este assert protege continua igual: o
  // envio NAO acontece antes de a fila de itens drenar.
  assert.match(
    component,
    /async function sendDraft\(\) \{\s*if \(!hasCurrentAuthority\("order\.send_to_kitchen"\)\) return;\s*if \(enviandoRef\.current\) return;[\s\S]{0,400}?await aguardarFila\(\);/,
  );
  assert.match(
    component,
    /async function clearDraft\(\) \{\s*if \(!hasCurrentAuthority\("order\.item\.cancel"\)\) return;\s*await aguardarFila\(\);/,
  );
});

test("every order pad control keeps the 44px touch floor", () => {
  for (const seletor of [
    "\\.pad-search",
    "\\.pad-rail button",
    "\\.pad-pager button",
    "\\.pad-tile-config",
    "\\.pad-qty button",
    "\\.pad-round-clear",
  ]) {
    assert.match(
      padStylesheet,
      new RegExp(`${seletor}\\s*\\{[\\s\\S]*?min-block-size: 44px;`),
      `${seletor} precisa manter o piso de toque de 44px`,
    );
  }
});

test("nested product customizer makes every covered parent region unavailable", () => {
  const protectedRegions = [
    "salon-modal-head",
    "table-operation-v2-query-state",
    "table-operation-v2-query-state is-error",
    "salon-work-tabs",
    "salon-ready-strip",
    // O cardapio e a comanda deixaram de ser duas regioes irmas: viraram uma
    // so (`OrderPad`) dentro de `salon-pad-host`. Proteger o hospedeiro
    // protege as duas de uma vez, e nao ha caminho pelo qual uma fique
    // alcancavel atras do personalizador enquanto a outra nao.
    "salon-pad-host",
    "salon-conta",
  ];
  // O feedback transitório migrou para o ToastProvider global (portal no
  // <body>, fora do dialog) — não existe mais região de toast a proteger.
  assert.doesNotMatch(component, /className="salon-toast"/);

  for (const className of protectedRegions) {
    const regionPattern = new RegExp(
      `className="${className}"[\\s\\S]{0,260}?inert=\\{customizingProductId \\? true : undefined\\}[\\s\\S]{0,160}?aria-hidden=\\{customizingProductId \\? true : undefined\\}`,
    );
    assert.match(
      component,
      regionPattern,
      `${className} must be inert and hidden from AT behind the customizer`,
    );
  }

  assert.match(
    component,
    /className="salon-comanda-pad"[\s\S]{0,220}?tabIndex=\{customizingProductId \? -1 : 0\}/,
  );
  assert.match(
    component,
    /ref=\{customizerRef\}[\s\S]{0,180}?role="dialog"[\s\S]{0,100}?aria-modal="true"/,
  );
});

test("table operation tabs implement the complete keyboard pattern", () => {
  assert.match(component, /aria-orientation="horizontal"/);
  assert.match(component, /tabIndex=\{activeTab === "comanda" \? 0 : -1\}/);
  assert.match(component, /tabIndex=\{activeTab === "conta" \? 0 : -1\}/);
  assert.match(component, /event\.key === "ArrowRight"/);
  assert.match(component, /event\.key === "Home"/);
  assert.match(component, /event\.key === "End"/);
  assert.match(component, /role="tabpanel"/);
  assert.match(component, /aria-labelledby="table-operation-tab-comanda"/);
  assert.match(component, /aria-labelledby="table-operation-tab-conta"/);
});

test("table operation visual contract is flat, touch-safe and viewport-contained", () => {
  assert.doesNotMatch(stylesheet, /(?:linear|radial|conic)-gradient\s*\(/i);
  /*
   * A ALTURA VEM DO SHELL POR HERANCA, NAO DE UM PALPITE SOBRE A JANELA.
   *
   * A primeira versao desta tela subtraia de `100dvh` uma barra superior
   * chumbada em 78px. Funcionava no desktop e errava em tablet-portrait, onde
   * a barra quebra em duas linhas: o gate de navegador mediu a tela passando
   * da borda inferior. Cravar um segundo numero por breakpoint seria o mesmo
   * erro com mais casas decimais.
   *
   * `flex: 1 1 auto` mais `min-block-size: 0` sao o par que faz a altura
   * descer do `.app-section-swap`: sem o segundo, um filho de flex se recusa
   * a encolher abaixo do proprio conteudo e empurra o pai.
   */
  assert.match(
    stylesheet,
    /\.table-operation-v2-shell\s*\{[\s\S]*?flex: 1 1 auto;[\s\S]*?min-block-size: 0;/,
  );
  assert.doesNotMatch(stylesheet, /--to-shell-topbar/);
  assert.doesNotMatch(stylesheet, /backdrop-filter/);
  assert.doesNotMatch(stylesheet, /table-operation-v2-backdrop/);
  /*
   * Nada em posicao fixa: a tela mede a partir do shell. Um `position: fixed`
   * aqui seria o backdrop voltando por outro nome — e um elemento fixo ignora
   * o rail e a barra superior, que e justamente o que a tela veio preservar.
   */
  assert.doesNotMatch(stylesheet, /position: fixed/);

  // A tela ocupa a largura da secao: nada de teto de cartao centralizado.
  assert.match(
    stylesheet,
    /\.table-operation-v2-shell > \.table-operation-v2\.salon-modal[\s\S]*?inline-size: 100%;[\s\S]*?max-inline-size: none;/,
  );

  // Voltar ao mapa e alvo de dedo como qualquer outro comando.
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-modal-back\s*\{[\s\S]*?min-block-size: 44px;/,
  );
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-modal-close[\s\S]*?inline-size: 44px;[\s\S]*?block-size: 44px;/,
  );
  assert.match(stylesheet, /@media \(max-width: 780px\)/);
  assert.match(stylesheet, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(stylesheet, /@media \(forced-colors: active\)/);
  /*
   * O piso de toque do catalogo mudou de endereco. Ele morava em `.salon-cat`
   * e `.salon-prod-config`, do painel de comanda ANTIGO — classes que o
   * `OrderPad` nao renderiza desde que substituiu aquele painel. As duas
   * asseguravam 44px numa tela que nao existe mais; o piso real esta em
   * `.pad-rail button` e `.pad-tile-config`, cobertos pelo teste "every order
   * pad control keeps the 44px touch floor" logo acima.
   *
   * A guarda contra isso voltar a acontecer nao e outra assercao nominal — e
   * a varredura de vivacidade no teste seguinte.
   */
  assert.match(
    padStylesheet,
    /\.pad-rail button\s*\{[\s\S]*?min-block-size: 44px;/,
  );
});

/*
 * A FOLHA NAO DESCREVE TELA QUE NAO EXISTE.
 *
 * Em 17/08/2026, 37 das 91 classes `salon-` desta folha nao apareciam em
 * nenhum `.tsx` do app: eram o painel de comanda antigo (cardapio de um lado,
 * carrinho do outro) que o `OrderPad` substituiu. Eram 12,4 KB de CSS que todo
 * operador baixava no primeiro clique numa mesa e que nunca casavam com um
 * elemento — a folha caiu de 56.757 para 44.384 bytes.
 *
 * Pior que o peso: DUAS delas — `.salon-cat` e `.salon-prod-config` — eram
 * afirmadas por este mesmo arquivo como prova do piso de 44px. Verde sobre
 * codigo morto, a mesma familia do `waiter.css` que originou o
 * `dead-stylesheet-contract`. E o laco se fechava: a classe parecia viva
 * porque o teste a citava, e o teste passava porque a classe existia na folha.
 *
 * Por isso a varredura le SO o runtime — nada de `*.test.*`, nada de
 * `scripts/`. Uma classe so conta como viva se algum codigo que vai ao
 * navegador a escreve.
 */
test("the table operation stylesheet only describes classes the app renders", async () => {
  const { readdir } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { join } = await import("node:path");

  const runtimeRoot = fileURLToPath(new URL("..", import.meta.url));

  async function runtimeSource(dir) {
    let text = "";
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const target = join(dir, entry.name);
      if (entry.isDirectory()) {
        text += await runtimeSource(target);
        continue;
      }
      if (!/\.(tsx|ts)$/.test(entry.name)) continue;
      if (/\.(test|spec)\./.test(entry.name)) continue;
      text += await readFile(target, "utf8");
    }
    return text;
  }

  const source = await runtimeSource(runtimeRoot);

  /*
   * Token INTEIRO dos dois lados, nunca `includes`. O regex casa a sequencia
   * maxima, entao `salon-comanda-pad` no JSX produz exatamente esse nome e
   * nunca serve de alibi para `.salon-comanda`, que e outra classe e estava
   * morta. Foi assim que seis regras escaparam da primeira varredura.
   */
  const rendered = new Set(
    [...source.matchAll(/salon-[a-z0-9-]+/g)].map((match) => match[0]),
  );
  const declared = new Set(
    [
      ...stylesheet
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .matchAll(/\.(salon-[a-z0-9-]+)/g),
    ].map((match) => match[1]),
  );

  const orphans = [...declared].filter((name) => !rendered.has(name)).sort();
  assert.deepEqual(
    orphans,
    [],
    `table-operation-v2.css descreve classes que nenhum componente renderiza: ${orphans.join(", ")}`,
  );
});

/*
 * A COLUNA DA CONTA TEM QUE TERMINAR DENTRO DA TELA.
 *
 * Em 17/08/2026 nao havia como encerrar um atendimento em 1366x768 a 125%
 * sem diminuir o zoom do navegador. `.salon-conta-side` empilha tres blocos
 * numa coluna flex — resumo, painel de pagamento e o rodape com "Ir para
 * pagamento" / "Encerrar atendimento" — e so o primeiro rolava. O painel de
 * pagamento nao declarava `min-block-size: 0`, e um item flex se recusa a
 * encolher abaixo do proprio conteudo; a coluna passava da caixa e o excesso
 * era cortado por `.salon-conta { overflow: hidden }`, EM SILENCIO: sem barra
 * de rolagem, sem sombra, sem nada que dissesse que havia mais coisa embaixo.
 *
 * O rodape sticky ate existia — dentro de `@media (max-width: 780px)`. No
 * desktop, onde a coluna e estreita e o conteudo mais alto, nunca existiu.
 * Por isso o teste avalia a CASCATA BASE: um sticky que so vale abaixo de
 * 780px nao conta como resposta.
 */

/** Remove comentarios — senao o proprio texto explicativo vira evidencia. */
function semComentariosCss(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * So o que vale FORA de qualquer regra condicional: a cascata que TODO tamanho
 * ve.
 *
 * `@container` entrou na lista em 18/08/2026, junto com a mudanca que fez os
 * cortes de layout medirem a tela em vez da janela. Enquanto o filtro so
 * conhecia `@media`, regra escrita dentro de `@container` era lida como base
 * — e as asseguracoes abaixo, que existem para dizer "isto vale em qualquer
 * largura", passariam a aceitar algo que so vale numa faixa.
 */
function cascataBase(css) {
  const fonte = semComentariosCss(css);
  let saida = "";
  let i = 0;
  while (i < fonte.length) {
    const candidatos = ["@media", "@container"]
      .map((regra) => fonte.indexOf(regra, i))
      .filter((posicao) => posicao !== -1);
    if (candidatos.length === 0) {
      saida += fonte.slice(i);
      break;
    }
    const inicio = Math.min(...candidatos);
    saida += fonte.slice(i, inicio);
    let j = fonte.indexOf("{", inicio);
    if (j === -1) break;
    let nivel = 1;
    j += 1;
    while (j < fonte.length && nivel > 0) {
      if (fonte[j] === "{") nivel += 1;
      else if (fonte[j] === "}") nivel -= 1;
      j += 1;
    }
    i = j;
  }
  return saida;
}

/** So o interior dos blocos `@media`/`@container` que casam com `condicao`. */
function dentroDaConsulta(css, regra, condicao) {
  const fonte = semComentariosCss(css);
  let saida = "";
  const busca = new RegExp(`${regra}[^{]*${condicao}[^{]*\\{`, "g");
  let achado;
  while ((achado = busca.exec(fonte)) !== null) {
    let j = achado.index + achado[0].length;
    let nivel = 1;
    const inicio = j;
    while (j < fonte.length && nivel > 0) {
      if (fonte[j] === "{") nivel += 1;
      else if (fonte[j] === "}") nivel -= 1;
      j += 1;
    }
    saida += fonte.slice(inicio, j - 1);
  }
  return saida;
}

/**
 * Ultimo valor declarado para `propriedade` no seletor exato, na ordem do
 * arquivo. Todas as regras aqui tem a mesma especificidade (uma classe de
 * escopo mais uma alvo), entao quem vem depois vence — e essa e a resposta
 * que o navegador aplica.
 */
function valorFinal(css, seletor, propriedade) {
  const blocos = semComentariosCss(css).matchAll(/([^{}]+)\{([^{}]*)\}/g);
  let atual = null;
  for (const [, listaSeletores, corpo] of blocos) {
    const alvos = listaSeletores.split(",").map((parte) => parte.trim());
    if (!alvos.includes(seletor)) continue;
    const declarada = new RegExp(
      `(?:^|;)\\s*${propriedade}\\s*:\\s*([^;]+)`,
      "g",
    );
    let achado;
    while ((achado = declarada.exec(corpo)) !== null) atual = achado[1].trim();
  }
  return atual;
}

/*
 * O RODAPE FICA ALCANCAVEL SEM COBRIR NADA.
 *
 * A promessa deste teste nunca mudou: e possivel encerrar um atendimento sem
 * diminuir o zoom do navegador. O MECANISMO mudou duas vezes, e vale registrar
 * as duas porque cada uma consertou o defeito da anterior.
 *
 * 1º) coluna inteira rolavel + rodape `position: sticky`. Resolveu o corte
 *     silencioso original (o botao nascia 249px abaixo da borda). Mas sticky
 *     FLUTUA: com a conta cheia, o cartao de pagamentos registrados aparecia
 *     fatiado ao meio debaixo do botao. E com a conta vazia o rodape parava
 *     colado no fim do resumo, deixando 130px de nada abaixo dele.
 *
 * 2º) `margin-block-start: auto` somado ao sticky. Fechou o buraco de baixo e
 *     abriu um no MEIO da coluna — o rodape ia para a base e o conteudo ficava
 *     no topo, com o vazio entre os dois.
 *
 * 3º) o que vale agora: a rolagem virou uma REGIAO propria
 *     (`.salon-conta-scroll`) e o rodape saiu de dentro dela. Como irmao de um
 *     item `flex: 1 1 auto`, ele ocupa a base porque nao sobra espaco em outro
 *     lugar — sem sticky, sem margem automatica, sem caso especial. Nada cobre
 *     nada e nao ha vazio possivel.
 *
 * O que o teste cobra e o DESENHO, nao o mecanismo: uma regiao rolavel, um
 * rodape fora dela, e ninguem rolando dentro de ninguem.
 */
test("the bill column scrolls as one region and keeps its footer on screen", () => {
  const base = cascataBase(stylesheet);

  // A coluna hospeda; quem rola e a regiao de dentro.
  assert.equal(
    valorFinal(base, ".table-operation-v2 .salon-conta-side", "overflow"),
    "hidden",
    "se a coluna rolar tambem, o rodape volta a flutuar sobre o conteudo",
  );
  assert.equal(
    valorFinal(base, ".table-operation-v2 .salon-conta-side", "min-block-size"),
    "0",
    "sem `min-block-size: 0` a coluna se recusa a encolher e transborda",
  );

  assert.equal(
    valorFinal(base, ".table-operation-v2 .salon-conta-scroll", "overflow-y"),
    "auto",
    "a regiao de rolagem e quem rola",
  );
  assert.equal(
    valorFinal(
      base,
      ".table-operation-v2 .salon-conta-scroll",
      "min-block-size",
    ),
    "0",
  );
  assert.match(
    valorFinal(base, ".table-operation-v2 .salon-conta-scroll", "flex") ?? "",
    /^1 1 auto$/,
    "a regiao precisa absorver a folga, senao o rodape nao encosta na base",
  );

  // O painel de pagamento tem que poder encolher: era ele que empurrava.
  assert.equal(
    valorFinal(
      base,
      ".table-operation-v2 .salon-conta-scroll > .paypanel",
      "min-block-size",
    ),
    "0",
  );

  // E o resumo para de rolar sozinho — dois scrollers encaixados prendem a
  // roda do mouse no de dentro.
  assert.equal(
    valorFinal(
      base,
      ".table-operation-v2 .salon-conta-scroll > .salon-resumo",
      "overflow",
    ),
    "visible",
  );

  /*
   * E o rodape NAO pode voltar a ser sticky na cascata base: era assim que ele
   * cobria cartao. No degrau empilhado ele volta a ser — ali o scroller e a
   * conta inteira e o que ele cobre e conteudo ja lido.
   */
  assert.equal(
    valorFinal(base, ".table-operation-v2 .salon-conta-foot", "position"),
    null,
    "sticky na base faz o rodape flutuar sobre o cartao de pagamentos",
  );
  assert.equal(
    valorFinal(
      base,
      ".table-operation-v2 .salon-conta-foot",
      "margin-block-start",
    ),
    null,
    "margem automatica aqui abre buraco no meio da coluna",
  );

  /*
   * Onde a conta EMPILHA, quem rola e `.salon-conta` inteira: manter a coluna
   * rolavel ali recriaria a rolagem aninhada em outro lugar.
   *
   * O corte era `@media (max-width: 780px)` e passou a ser
   * `@container tableop (max-width: 939px)`. Nao e ajuste de numero: 780px de
   * JANELA sao 700px de TELA, porque o rail do shell come 80px fixos. Entre
   * 700 e 940 ficavam justamente os aparelhos mais comuns do salao — tablet em
   * retrato e o 1024 — recebendo duas colunas espremidas. Medido em 1024x768
   * antes da mudanca: 355px de coluna para 1653px de conteudo de pagamento,
   * 3,4 telas de rolagem, ao lado de um painel de itens de 532px que nao
   * rolava nada.
   */
  const empilhado = dentroDaConsulta(
    stylesheet,
    "@container",
    "max-width: 939px",
  );
  assert.equal(
    valorFinal(empilhado, ".table-operation-v2 .salon-conta", "display"),
    "block",
    "abaixo de 940px uteis a conta tem de empilhar numa coluna so",
  );
  assert.equal(
    valorFinal(empilhado, ".table-operation-v2 .salon-conta-side", "overflow"),
    "visible",
  );
  assert.equal(
    valorFinal(
      empilhado,
      ".table-operation-v2 .salon-conta-scroll",
      "overflow",
    ),
    "visible",
    "empilhado quem rola e a conta inteira: a regiao nao pode rolar tambem",
  );
  assert.equal(
    valorFinal(empilhado, ".table-operation-v2 .salon-conta-foot", "position"),
    "sticky",
    "empilhado o rodape gruda na base da tela, e o que ele cobre ja foi lido",
  );
});

test("the payment panel keeps one scroll surface and the 44px touch floor", async () => {
  /*
   * Lido AQUI DENTRO, e nao no topo do arquivo: uma leitura de topo faria
   * este `.css` derrubar tambem os testes do OrderPad, que nao tem nada a ver
   * com ele.
   */
  const paymentPanel = await readFile(
    new URL("../components/table-action/payment-panel.css", import.meta.url),
    "utf8",
  );
  const base = cascataBase(paymentPanel);

  // A lista de itens da divisao nao pode ser um segundo scroller com teto.
  assert.equal(
    valorFinal(base, ".paypanel-byitem-items", "max-block-size"),
    null,
    "teto + overflow nesta lista cria rolagem aninhada dentro da coluna da conta",
  );
  assert.equal(valorFinal(base, ".paypanel-byitem-items", "overflow"), null);

  // O stepper decide em quantas partes a conta e dividida: e alvo de dedo.
  assert.equal(
    valorFinal(base, ".paypanel-stepper button", "block-size"),
    "44px",
  );

  // Nenhum contexto pode rebaixar o piso do botao fantasma: os dois que
  // faziam isso ("usar o novo valor" e a troca de quinhao) sao acao de
  // dinheiro, nao enfeite de aviso.
  for (const seletor of [
    ".paypanel-ghost",
    ".paypanel-hint .paypanel-ghost",
    ".paypanel-target-hint .paypanel-ghost",
  ]) {
    const piso = valorFinal(base, seletor, "min-block-size");
    if (piso === null) continue;
    assert.equal(piso, "44px", `${seletor} ficou abaixo do piso de toque`);
  }
});

test("the order pad round list measures the viewport that actually exists", () => {
  /*
   * `vh` congela na altura COM a barra de endereco recolhida. O teto da lista
   * da rodada ficava maior que a tela real do celular e o total voltava a
   * sumir por baixo — o mesmo defeito que o teto existe para evitar.
   */
  const semComentarios = semComentariosCss(padStylesheet);
  assert.doesNotMatch(
    semComentarios,
    /:\s*[^;]*\b\d+(?:\.\d+)?vh\b/,
    "a folha do teclado de pedidos usa `dvh`; `vh` mede uma tela que nao existe",
  );
  assert.match(semComentarios, /max-block-size:\s*28dvh;/);
});

/*
 * O AQUECIMENTO NAO PODE PAGAR PELA ABERTURA DO SALAO.
 *
 * O chunk da operacao de mesa e lazy, e sem aquecimento o primeiro clique
 * numa mesa baixa 61 KB de JS mais 52 KB de CSS antes de renderizar. A
 * primeira tentativa de conserto aquecia na MONTAGEM da secao, e o gate de
 * navegador reprovou na hora: as folhas de `/app/floor` saltaram de 116 KB
 * para 168 KB, acima do orcamento de 160 KB, nos seis tamanhos de desktop.
 *
 * Estava certo em reprovar. Trocar "lento no clique" por "pesado ao abrir o
 * salao" e mudar o problema de lugar, e a abertura do salao e o que o
 * operador ve toda vez que troca de tela.
 *
 * O gate mede isso de verdade — mas leva 20 minutos e precisa de Docker.
 * Este teste guarda o RACIOCINIO em 3 segundos, para o desenho nao ser
 * desfeito sem querer entre duas rodadas do gate.
 */
test("the table workspace warms on intent, never on section mount", async () => {
  const dashboard = await readFile(
    new URL("../pages/OperationalDashboard.tsx", import.meta.url),
    "utf8",
  );

  const efeito =
    /useEffect\(\(\) => \{[\s\S]{0,900}?loadTableOperation\(\)[\s\S]{0,400}?\}, \[activeSection, tableServiceAuthorized\]\);/.exec(
      dashboard,
    );
  assert.ok(efeito, "o aquecimento da operacao de mesa sumiu do painel");
  const corpo = efeito[0];

  // Gesto de ponteiro e o gatilho — e o unico.
  assert.match(corpo, /"pointermove"/);
  assert.match(corpo, /"pointerdown"/);
  assert.match(corpo, /addEventListener\(/);

  /*
   * `keydown` NAO entra: a auditoria de foco do gate percorre a tela com Tab
   * ANTES de medir o desempenho, entao inclui-lo devolveria o custo para
   * dentro do orcamento da rota.
   */
  assert.doesNotMatch(corpo, /"keydown"/);

  // E o `import()` nunca pode voltar a ser chamado direto no corpo do efeito,
  // que e exatamente o desenho que estourou o orcamento.
  assert.doesNotMatch(
    corpo,
    /\{\s*if \([^)]*\) return;\s*if \([^)]*\) return;\s*void loadTableOperation\(\)/,
    "aquecer na montagem da secao empurra 52 KB de CSS para a abertura do salao",
  );

  // Quem nao pode abrir mesa nao baixa o chunk.
  assert.match(corpo, /if \(!tableServiceAuthorized\) return;/);
});

/*
 * OS CORTES DE LARGURA MEDEM A TELA, NAO A JANELA.
 *
 * Esta tela nunca recebe a janela inteira: o rail do shell come 80px fixos.
 * Todo `@media (max-width: N)` de layout errava por esses 80px, sempre no
 * mesmo sentido — o desenho de "quase mil pixels" chegava a uma superficie de
 * setecentos. O arquivo ja tinha essa conclusao escrita para a ALTURA ("a tela
 * nunca mede contra a janela — sempre contra o shell"); faltava aplica-la ao
 * eixo horizontal.
 *
 * O que PODE continuar em `@media` e o que de fato depende da janela ou do
 * sistema: `dvh`, `env(safe-area-inset-*)`, altura disponivel, movimento
 * reduzido, alto contraste, impressao. Largura, nao.
 */
test("width breakpoints measure the screen, not the window", async () => {
  // A tela abre o container, e a comanda rapida ja consulta ele.
  assert.match(stylesheet, /container: tableop \/ inline-size;/);
  assert.match(padStylesheet, /@container tableop \(/);

  /*
   * A UNICA excecao aceita e a contencao final da folha: ela existe para
   * impedir que a camada legada de operacoes, que sai noutro chunk do Vite e
   * pode ser anexada depois desta, estoure a viewport VISIVEL. Aquela regra
   * fala da janela de proposito.
   */
  const excecao = "max-width: 780px";

  for (const [nome, folha] of [
    ["table-operation-v2.css", stylesheet],
    ["order-pad.css", padStylesheet],
    [
      "payment-panel.css",
      await readFile(
        new URL(
          "../components/table-action/payment-panel.css",
          import.meta.url,
        ),
        "utf8",
      ),
    ],
  ]) {
    const larguraEmMedia = [
      ...semComentariosCss(folha).matchAll(/@media([^{]*)\{/g),
    ]
      .map((achado) => achado[1].trim())
      .filter((condicao) => /\b(min|max)-width\b/.test(condicao))
      .filter((condicao) => !condicao.includes(excecao));

    assert.deepEqual(
      larguraEmMedia,
      [],
      `${nome}: corte de LARGURA em @media (deveria ser @container): ${larguraEmMedia.join(" | ")}`,
    );
  }
});
