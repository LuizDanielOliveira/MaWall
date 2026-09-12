import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * NADA DO DETALHE FICA INALCANCAVEL — e a BARRA DE ACAO, menos ainda.
 *
 * O painel herdava do `styles.css` uma altura de viewport: `max-height:
 * calc(100vh - 276px)`, com 276 escritos a mao como se acima dele houvesse
 * sempre o mesmo cabecalho e nada mais. E o mesmo defeito que esta onda ja
 * tirou do shell: basta uma faixa abrir (impressao automatica, dado velho,
 * banner) para o espaco real mudar sem que a conta saiba, e entao a section —
 * que CLIPA (`overflow: clip`) — corta o que passar, sem barra de rolagem
 * nenhuma onde o corte acontece.
 *
 * E a barra de acao e a pior coisa para se cortar: e ela que prova a regra do
 * passe e do despacho.
 *
 * Duas garantias, as duas parseadas da folha (nunca grepadas, e nunca lendo o
 * nome de uma variavel):
 *
 *  1. O painel e limitado pela COLUNA e rola por dentro.
 *  2. A barra de acao fica presa no fundo do painel, opaca — em qualquer
 *     posicao da rolagem o botao esta ali.
 */
const css = readFileSync(
  new URL("../components/orders/orders-v3.css", import.meta.url),
  "utf8",
);
const base = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

/** Regras de um texto CSS, do nivel de TOPO (fora de qualquer at-rule). */
function topLevelRules(source) {
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  let i = 0;
  while (i < clean.length) {
    const open = clean.indexOf("{", i);
    if (open === -1) break;
    const prelude = clean.slice(i, open).trim().replace(/\s+/g, " ");
    let depth = 0;
    let j = open;
    for (; j < clean.length; j += 1) {
      if (clean[j] === "{") depth += 1;
      else if (clean[j] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (!prelude.startsWith("@")) {
      const declarations = new Map();
      for (const decl of clean.slice(open + 1, j).split(";")) {
        const at = decl.indexOf(":");
        if (at === -1) continue;
        declarations.set(decl.slice(0, at).trim(), decl.slice(at + 1).trim());
      }
      for (const selector of prelude.split(",")) {
        rules.push([selector.trim().replace(/\s+/g, " "), declarations]);
      }
    }
    i = j + 1;
  }
  return rules;
}

/** Ultima declaracao da propriedade entre as regras cujo seletor casa. */
function declared(rules, selector, property) {
  let value;
  for (const [candidate, declarations] of rules) {
    if (candidate !== selector) continue;
    // Logica e fisica cascateiam juntas: a ultima declarada e a que vale.
    for (const name of [property, LOGICAL[property] ?? property]) {
      if (declarations.has(name)) value = declarations.get(name);
    }
  }
  return value;
}

const LOGICAL = {
  "max-height": "max-block-size",
  "min-height": "min-block-size",
  height: "block-size",
};

const folha = topLevelRules(css);
const herdado = topLevelRules(base);

test("a folha base ainda prende o painel a uma conta de VIEWPORT", () => {
  /*
   * O fato que torna o resto obrigatorio. Se um dia o styles.css deixar de
   * impor a altura de viewport, este contrato precisa ser reescrito de
   * proposito — nao apagado.
   */
  const max = declared(herdado, ".order-detail-panel", "max-height");
  assert.ok(
    max && /\d+vh|\d+dvh/.test(max),
    `o painel deixou de herdar altura de viewport (${max}); reveja este contrato`,
  );
});

test("a Central limita o painel pela COLUNA, e ele rola por dentro", () => {
  const max = declared(folha, ".orders-center .order-detail-panel", "max-height");
  assert.ok(max, "a Central nao sobrescreve a altura de viewport herdada");
  assert.doesNotMatch(
    max,
    /vh|dvh|vmin|vmax/,
    "a Central repetiu a conta de viewport em vez de medir a coluna",
  );
  assert.match(
    max,
    /100%/,
    "a coluna e a medida: o painel nao pode passar do espaco que ela deu",
  );

  const overflow = declared(
    folha,
    ".orders-center .order-detail-panel",
    "overflow-y",
  );
  assert.match(
    overflow ?? "",
    /auto|scroll/,
    "sem rolagem propria o que passar da coluna e cortado pelo clip da section",
  );
});

test("a barra de acao fica PRESA no fundo do painel, e opaca", () => {
  const barra = ".orders-center .order-detail-actions";
  assert.equal(
    declared(folha, barra, "position"),
    "sticky",
    "a barra que prova o passe e o despacho pode sair da tela na rolagem",
  );
  const fundo =
    declared(folha, barra, "inset-block-end") ?? declared(folha, barra, "bottom");
  assert.equal(fundo, "0", "a barra nao esta presa ao FUNDO");

  const fundoOpaco = declared(folha, barra, "background");
  assert.ok(
    fundoOpaco && fundoOpaco !== "transparent" && fundoOpaco !== "none",
    "barra presa sem fundo proprio deixa o texto do painel passar por tras",
  );
  // Fundo sem z-index perde para qualquer coisa que se pinte depois.
  assert.ok(
    Number(declared(folha, barra, "z-index")) > 0,
    "a barra presa precisa ficar por cima do que rola atras dela",
  );
});

test("o painel VAZIO e a coluna inteira — nunca uma faixa de 100px", () => {
  /*
   * A corrente de altura exige `min-block-size: 0` no painel, e isso anula o
   * piso de 28rem que a folha de commerce da ao estado vazio. Sem repor nada,
   * o "Selecione um pedido" virava uma faixa de ~100px: nem a coluna cheia que
   * o mockup desenha, nem ausencia — so um retangulo vazio comendo metade da
   * largura da tela.
   *
   * A regra tem duas pontas e nada no meio: na coluna larga ele e a coluna
   * INTEIRA; na largura da folha ele nao existe (o degrau de 939px o apaga, e
   * quem cobra isso e `orders-detail-sheet-contract`).
   */
  const zerado = declared(
    folha,
    ".orders-center .order-detail-panel",
    "min-height",
  );
  assert.equal(zerado, "0", "a corrente de altura mudou; reveja este contrato");

  const vazio = declared(
    folha,
    ".orders-center .order-detail-panel.is-empty",
    "min-height",
  );
  assert.equal(
    vazio,
    "100%",
    "o estado vazio ficou com a altura do proprio texto: uma faixa no meio da tela",
  );
});

test("o respiro de baixo e da BARRA, nao do painel", () => {
  /*
   * Detalhe que decide se a barra presa funciona: parada na borda do padding
   * do painel, ela deixaria uma faixa por onde o conteudo escorre visivel
   * embaixo dela. O respiro tem de andar junto com a barra.
   */
  assert.equal(
    declared(folha, ".orders-center .order-detail-panel", "padding-block-end"),
    "0",
  );
  const padding = declared(
    folha,
    ".orders-center .order-detail-actions",
    "padding-block",
  );
  assert.ok(padding, "a barra presa ficou sem respiro proprio");
  assert.match(
    padding,
    /\s\S+$/,
    "o respiro de baixo da barra tem de ser declarado, nao herdado do painel",
  );
});
