import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { catalogValue, loadCatalogCore } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A FOLHA NUNCA COBRE A LISTA EM SILENCIO.
 *
 * Abaixo de 940px o detalhe deixa de ser coluna e vira FOLHA por cima da
 * lista. O painel, porem, e montado SEMPRE: sem pedido selecionado ele devolve
 * `.order-detail-panel.is-empty` ("Selecione um pedido"). Nessa largura esse
 * estado vazio cobria a lista inteira — nada anunciava a cobertura, e nao
 * havia porta de volta (o X mora no cabecalho, que o estado vazio nem tem).
 *
 * O mockup aprovado resolve com duas linhas: `.odetailEmpty {display:none}` e
 * `.odBack {display:inline-flex}` dentro do degrau de 939px. Este contrato
 * prende as duas — mas CONDICIONADAS ao fato que as torna necessarias: se o
 * painel deixar de ser posicionado por cima, elas deixam de ser exigidas.
 *
 * O CSS e PARSEADO (bloco do container, regra a regra), nao grepado: renomear
 * uma variavel nao quebra, tirar a regra quebra.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const css = readFileSync(
  new URL("../components/orders/orders-v3.css", import.meta.url),
  "utf8",
);
const panel = readFileSync(
  new URL("../components/orders/OrderDetailPanel.tsx", import.meta.url),
  "utf8",
);
const center = readFileSync(
  new URL("../components/orders/OrdersCenter.tsx", import.meta.url),
  "utf8",
);

/** Corpo de uma at-rule, por contagem de chaves (aninhamento incluido). */
function atRuleBody(source, prelude) {
  const start = source.indexOf(prelude);
  assert.notEqual(start, -1, `at-rule ausente: ${prelude}`);
  let i = source.indexOf("{", start);
  let depth = 0;
  const open = i;
  for (; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`at-rule sem fechamento: ${prelude}`);
}

/** As regras de um bloco, como pares seletor -> declaracoes. */
function rules(body) {
  const found = new Map();
  const semComentario = body.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of semComentario.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim().replace(/\s+/g, " ");
    const declarations = new Map();
    for (const decl of match[2].split(";")) {
      const at = decl.indexOf(":");
      if (at === -1) continue;
      declarations.set(decl.slice(0, at).trim(), decl.slice(at + 1).trim());
    }
    found.set(selector, declarations);
  }
  return found;
}

/** Valor da propriedade na regra cujo seletor termina com a classe dada. */
function declaredFor(rulesMap, classSuffix, property) {
  for (const [selector, declarations] of rulesMap) {
    if (!selector.endsWith(classSuffix)) continue;
    if (declarations.has(property)) return declarations.get(property);
  }
  return undefined;
}

const SHEET = "@container orders (max-width: 939px)";

test("na largura da folha, o painel VAZIO nao cobre a lista", () => {
  const sheet = rules(atRuleBody(css, SHEET));

  // O fato que torna tudo o resto obrigatorio: aqui o painel sai do fluxo e
  // fica POR CIMA da lista.
  const position = declaredFor(sheet, ".order-detail-panel", "position");
  const zIndex = declaredFor(sheet, ".order-detail-panel", "z-index");
  if (position !== "absolute" && position !== "fixed") {
    // O painel deixou de cobrir: o desenho mudou e este contrato nao se
    // aplica mais. Quem mudar precisa reescreve-lo de proposito.
    assert.fail(
      `o detalhe deixou de ser folha em ${SHEET} (position: ${position}); ` +
        "reveja este contrato em vez de apaga-lo",
    );
  }
  assert.ok(Number(zIndex) > 0, "folha por cima da lista precisa de z-index");

  // ENTAO: o estado vazio nao pode existir nessa largura.
  assert.equal(
    declaredFor(sheet, ".order-detail-panel.is-empty", "display"),
    "none",
    "o 'Selecione um pedido' cobre a lista inteira e nada anuncia",
  );
});

test("na largura da folha, o caminho de volta e VISIVEL", () => {
  const sheet = rules(atRuleBody(css, SHEET));
  const naFolha = declaredFor(sheet, ".order-detail-back", "display");
  assert.ok(naFolha, "a folha cobre a lista e nao acende o caminho de volta");
  assert.notEqual(naFolha, "none");

  // E some na coluna larga, onde a lista esta ao lado e nao ha nada a
  // desfazer: fora do bloco, o padrao e `display: none`.
  const fora = rules(css.replace(atRuleBody(css, SHEET), ""));
  assert.equal(
    declaredFor(fora, ".order-detail-back", "display"),
    "none",
    "o botao de voltar aparece na coluna larga, onde nao ha nada coberto",
  );
});

test("o botao de volta existe nos DOIS estados que cobrem a lista, e fecha de verdade", () => {
  // Carregando e carregado cobrem; o vazio nao chega a ser desenhado la.
  const loading = panel.slice(
    panel.indexOf("if (loading) {"),
    panel.indexOf("if (!order) {"),
  );
  assert.ok(loading.length > 0);
  assert.match(
    loading,
    /\{backToList\}/,
    "o estado CARREGANDO cobre a lista sem porta de volta",
  );
  assert.match(
    panel,
    /<aside className="order-detail-panel">\s*\{backToList\}/,
    "o pedido aberto cobre a lista sem o caminho de volta com palavra",
  );

  // O botao chama o MESMO fechamento do X — e a Central limpa a selecao, que
  // e o que realmente descobre a lista.
  assert.match(
    panel,
    /className="order-detail-back"[\s\S]{0,120}onClick=\{onClose\}/,
    "o botao de voltar nao esta ligado ao fechamento",
  );
  assert.match(
    center,
    /onClose=\{\(\) => \{\s*setSelectedOrderId\(null\);/,
    "fechar o detalhe nao limpa a selecao na Central",
  );
});

test("o caminho de volta tem PALAVRA, nos dois catalogos", async () => {
  // Um X sem texto obriga o operador a adivinhar o icone justamente quando a
  // tela que ele conhece esta coberta.
  assert.match(panel, /t\("orders\.detail\.backToList"\)/);
  for (const locale of ["pt-BR", "en-US"]) {
    const catalogo = await loadCatalogCore(locale);
    const texto = catalogValue(catalogo, "orders.detail.backToList");
    assert.equal(typeof texto, "string", `${locale} sem orders.detail.backToList`);
    assert.ok(texto.trim().length >= 4, `${locale}: rotulo curto demais`);
  }
});
