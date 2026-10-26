import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

/**
 * O DEGRAU DE CIMA DO MAPA NAO TAPA QUEM OCUPA A BANDA DE CIMA.
 *
 * FOTO DO DONO, 18/09/2026: no instante do despacho, os quatro contadores
 * ("pendentes / em rota / entregues hoje / aguardando atribuicao") sumiam;
 * so "AGUARDANDO ATRIBUICAO" espiava pela beirada. A faixa "mande o link"
 * nascia em `inset-block-start: 1rem` — o MESMO topo e a MESMA esquerda de
 * `.rd-stats` — com z-index 4 contra o 3 dos contadores.
 *
 * OS CONTADORES SAIRAM EM 20/09/2026 e a ILHA herdou a banda, com o mesmo
 * topo, a mesma esquerda e o mesmo z-index menor. O alvo do contrato mudou
 * junto; a regra, nao. Ela sempre foi "o aviso desce abaixo de quem ja esta
 * ali", e o que estava ali virou a busca — o controle mais usado da tela.
 *
 * O CONSERTO NAO E UM `calc` A MAIS. Os tres avisos que flutuam sobre o mapa
 * (motor degradado, camada de alcance ausente, "mande o link") viraram uma
 * PILHA de verdade: no largo o involucro `.rd-map-top` nao gera caixa
 * (`display: contents`) e cada um segue no seu canto; no estreito — onde a
 * doca e folha inferior e nao ha cantos livres — o involucro e quem se
 * posiciona, os tres voltam ao fluxo e o `gap` empilha. Sem numero magico de
 * altura: um selo de tres linhas empurra a faixa sozinho.
 *
 * ESTE CONTRATO GUARDA TRES COISAS QUE UM OLHO DISTRAIDO DESFAZ:
 *  1. a faixa nunca volta a nascer no topo dos contadores;
 *  2. nada dentro do bloco estreito usa `--rd-dock-w`, que la e mentira (a
 *     doca virou folha inferior e a variavel ainda vale 21.25rem: um recuo
 *     de 340px num telefone de 375px);
 *  3. TODO filho direto de `.rd-map-top` no TSX volta ao fluxo no bloco
 *     estreito — quem acrescentar um quarto aviso entra na pilha ou reprova.
 */

const css = (await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
)).replace(/\r\n/g, "\n");
const tsx = (await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
)).replace(/\r\n/g, "\n");

/** Corpo da primeira regra cujo seletor casa exatamente com `seletor`. */
function regra(texto, seletor) {
  const alvo = `${seletor} {`;
  const de = texto.indexOf(alvo);
  assert.notEqual(de, -1, `regra ${seletor} nao existe`);
  return texto.slice(de + alvo.length, texto.indexOf("\n}", de));
}

/** O corpo inteiro de `@media (max-width: <px>px)`. */
function estreito(texto, px) {
  const alvo = `@media (max-width: ${px}px) {`;
  const de = texto.indexOf(alvo);
  assert.notEqual(de, -1, `o bloco de ${px}px sumiu`);
  return texto.slice(de + alvo.length, texto.indexOf("\n}\n", de));
}

test("a faixa do link nao nasce no topo de quem ocupa a banda", () => {
  const faixa = regra(css, '[data-ui-version="2"] .rd-link-prompt');
  const topo = /inset-block-start:\s*([^;]+);/.exec(faixa);
  assert.ok(topo, "a faixa perdeu o proprio topo e herda o do mapa");
  /*
   * O ALVO MUDOU EM 20/09/2026, A REGRA NAO. A faixa de contadores saiu (era
   * o mesmo filtro das abas, duas vezes) e a ILHA herdou aquela banda: mesmo
   * `1rem`, mesma esquerda, z-index 3 contra o 4 da faixa. Subir para `1rem`
   * cru teria trocado o encobrimento dos contadores pelo da BUSCA — mesmo
   * defeito, vitima nova, e foi tentado nesta mesma sessao.
   *
   * Por isso a conta continua DESCONTANDO um degrau; o que ela desconta hoje
   * e `--rd-island-h`.
   */
  assert.match(
    topo[1],
    /--rd-island-h/,
    `topo da faixa (${topo[1].trim()}) nao desce abaixo da Ilha`,
  );
  const ilha = regra(css, '[data-ui-version="2"] .rd-island');
  const topoDaIlha = /inset-block-start:\s*([^;]+);/.exec(ilha);
  assert.ok(topoDaIlha, "a Ilha perdeu o proprio topo");
  assert.notEqual(
    topo[1].trim(),
    topoDaIlha[1].trim(),
    "faixa e Ilha nascendo no mesmo topo: e a foto do dono de novo, com a busca no lugar dos contadores",
  );
  /* E a esquerda das duas e a MESMA, entao o degrau e a unica coisa que as
     separa: sem esta linha, um `inset-inline-start` futuro que afastasse a
     faixa faria o teste acima passar por acidente. */
  const esqFaixa = /inset-inline-start:\s*([^;]+);/.exec(faixa);
  const esqIlha = /inset-inline-start:\s*([^;]+);/.exec(ilha);
  assert.ok(esqFaixa && esqIlha);
  assert.match(esqFaixa[1], /--rd-dock-w/);
  assert.match(esqIlha[1], /--rd-dock-w/);
});

test("o involucro some no largo e vira pilha no estreito", () => {
  assert.match(
    regra(css, ".rd-map-top"),
    /display:\s*contents/,
    "sem `display: contents` o involucro muda o layout do largo",
  );
  const bloco = estreito(css, 760);
  const pilha = /\.rd-map-top \{([^}]*)\}/.exec(bloco);
  assert.ok(pilha, "no estreito o involucro tem de se posicionar");
  assert.match(pilha[1], /position:\s*absolute/);
  assert.match(pilha[1], /flex-direction:\s*column/);
  assert.match(pilha[1], /gap:/, "sem `gap` os avisos se encostam");
  assert.match(
    bloco,
    /\.rd-map-top:empty \{\s*display:\s*none;/,
    "involucro vazio reservaria lugar e interceptaria toque sobre o mapa",
  );
});

test("--rd-dock-w e mentira no estreito e ninguem la pode usar", () => {
  const bloco = estreito(css, 760);
  const usos = [...bloco.matchAll(/^.*var\(--rd-dock-w[^\n]*$/gm)].map((m) =>
    m[0].trim(),
  );
  assert.deepEqual(
    usos,
    [],
    `no bloco de 760px a doca ja e folha inferior; --rd-dock-w aqui vira recuo fantasma:\n${usos.join("\n")}`,
  );
});

test("todo filho direto de .rd-map-top volta ao fluxo no estreito", () => {
  const source = ts.createSourceFile(
    "RoutesDeliveries.tsx",
    tsx,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const className = (element) => {
    const opening = ts.isJsxElement(element) ? element.openingElement : element;
    const attribute = opening.attributes.properties.find(
      (value) =>
        ts.isJsxAttribute(value) && value.name.getText(source) === "className",
    );
    return attribute?.initializer && ts.isStringLiteral(attribute.initializer)
      ? attribute.initializer.text
      : "";
  };
  let wrapper;
  const find = (node) => {
    if (ts.isJsxElement(node) && className(node) === "rd-map-top")
      wrapper = node;
    ts.forEachChild(node, find);
  };
  find(source);
  assert.ok(wrapper, "o involucro sumiu do TSX");
  // Conditional expressions do not create DOM parents; a JSX element does.
  // Inspect the first JSX roots in each branch, independently of formatting.
  const directElements = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node))
      return [node];
    const result = [];
    ts.forEachChild(node, (child) => {
      result.push(...directElements(child));
    });
    return result;
  };
  const filhos = wrapper.children
    .flatMap(directElements)
    .map(className)
    .map((value) => value.split(/\s+/)[0])
    .filter((value) => value.startsWith("rd-"));
  assert.ok(
    filhos.length >= 3,
    `esperava ao menos 3 avisos na pilha, achei ${filhos.length}: ${filhos.join(", ")}`,
  );
  const bloco = estreito(css, 760);
  for (const filho of new Set(filhos)) {
    const reposto = new RegExp(
      `\\.rd-map-top > \\.${filho}[^{]*\\{[^}]*position:\\s*static`,
      "s",
    );
    assert.ok(
      reposto.test(bloco) ||
        new RegExp(`\\.${filho}(,|\\s*\\{)`).test(
          // O bloco de reposicao lista varios seletores antes da chave.
          bloco.slice(
            bloco.indexOf(".rd-map-top > "),
            bloco.indexOf("position: static"),
          ),
        ),
      `.${filho} continua absoluto no estreito e vai cair em cima dos irmaos`,
    );
  }
});

/*
 * A FAIXA DO LINK SOME SOZINHA — E O QUE ELA NAO LEVA JUNTO (19/09/2026).
 *
 * O dono pediu avisos "temporarios e curtos, no maximo 30 segundos". Dos tres
 * que flutuam sobre o mapa, so ESTE e um evento; os outros dois sao estado, e
 * o contrato da folha guarda que eles nao ganhem temporizador.
 *
 * Aqui ficam as quatro guardas que um olho distraido desfaz, e as duas do fim
 * sao as que custam dinheiro se cairem.
 */
test("a faixa do link some em 30s, pausa na leitura e nunca leva a unica acao embora", async () => {
  const tela = (await readFile(
    new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
    "utf8",
  )).replace(/\r\n/g, "\n");
  /* 1. Trinta segundos, escritos uma vez e com nome. */
  assert.match(tela, /const LINK_PROMPT_MS = 30_000;/);

  /* 2. O relogio PARA debaixo do ponteiro e sob foco de teclado — e retoma de
        onde ficou. Sem o desconto do que ja correu, passar o mouse para ler
        daria 30 segundos inteiros de novo a cada saida do ponteiro. */
  assert.match(tela, /onPointerEnter=\{\(\) => setLinkPromptPaused\(true\)\}/);
  assert.match(tela, /onPointerLeave=\{\(\) => setLinkPromptPaused\(false\)\}/);
  assert.match(tela, /onFocus=\{\(\) => setLinkPromptPaused\(true\)\}/);
  assert.match(tela, /onBlur=\{\(\) => setLinkPromptPaused\(false\)\}/);
  assert.match(
    tela,
    /linkPromptLeftMs\.current - \(Date\.now\(\) - comecou\)/,
    "o relogio tem de retomar de onde parou, nao recomecar",
  );

  /*
   * 3. O TEMPORIZADOR SO CORRE PARA QUEM TEM O BOTAO NOUTRO LUGAR.
   *
   * "Mandar pelo WhatsApp" tem UM unico outro endereco na tela inteira — o
   * cartao do entregador dentro do painel de Entregadores, que exige
   * `delivery.courier.manage`. Para quem nao tem essa permissao, esta faixa e
   * o unico caminho ate o link do entregador, e um aviso que leva embora a
   * unica forma de fazer uma coisa nao e um aviso: e uma perda.
   */
  assert.match(
    tela,
    /if \(!dispatchedCourierId \|\| !canManageCouriers \|\| linkPromptPaused\)\s*return;/,
    "o relogio nao pode correr para quem so tem este caminho ate o link",
  );

  /*
   * 4. FECHAR AO MANDAR, MENOS COM A JANELA BLOQUEADA.
   *
   * Quando o navegador bloqueia a aba do WhatsApp, o link foi EMITIDO mas nao
   * foi entregue, e o que resta na tela e o `<a>` de resgate dentro da propria
   * faixa. Fechar ali deixaria o link emitido, o entregador sem ele, e ninguem
   * sabendo.
   */
  assert.match(
    tela,
    /if \(courierLink\.blockedId === dispatchedCourierId\) return;/,
  );
  assert.match(
    tela,
    /if \(courierLink\.issued\[dispatchedCourierId\]\) setDispatchedCourierId\(null\);/,
  );
});
