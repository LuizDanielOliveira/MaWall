import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O CARTAO DE PEDIDO TEM UMA COLUNA DE ESTADO, E ELA E A FAIXA.
 *
 * Primeira etapa de "Pedidos na lingua da Conta", pedido do dono em
 * 18/09/2026: "gostei muito do design da tela de conta! (...) gostaria que
 * voce pegasse a tela de pedidos, todos os seus componentes funcoes e
 * aplicasse o mesmo design".
 *
 * A lei da Conta esta escrita na folha dela (billing-v2.css): "COR QUE
 * SIGNIFICA. BORDA ESQUERDA E ESTADO." E o cartao de Pedidos desobedecia
 * duas vezes na mesma beira:
 *
 *  - `orders-v3.css` desenha `.order-row-edge`, uma TRILHA DA GRADE de 4px
 *    (`grid-template-columns: 4px ...`) pintada por `data-state`. Esta e a
 *    coluna de estado certa.
 *  - o cartao legado reservava MAIS 4px de borda esquerda em `transparent`
 *    e pintava ali `is-selected` (no vermelho da marca), `is-late`,
 *    `is-critical` e `is-acceptance-overdue`.
 *
 * Oito pixels de beirada para dizer duas vezes a mesma coisa — e, no caso da
 * selecao, para dizer uma coisa que ESTADO NAO E. O pedido escolhido passava
 * a parecer um pedido em outro estado.
 *
 * A PROVA DE QUEM ERA A INTRUSA esta no proprio desenho novo:
 * `.order-row-edge` tem `border-start-start-radius: 11px`, que so fecha com
 * o raio de 12px do cartao quando a borda mede 1px. Com 4px, a curva nunca
 * encaixou — o desenho v3 sempre esperou uma borda de 1px.
 *
 * O QUE NAO FOI APAGADO, de proposito: `is-late`, `is-critical` e
 * `is-acceptance-overdue` continuam tingindo o CONTORNO. Nao sao redundantes
 * com `data-state` ("critico" nao e "atrasado", e o aceite vencido e do
 * iFood); apagar a cor deles teria trocado um defeito por uma perda de
 * informacao.
 */

const styles = await readFile(
  new URL("../styles.css", import.meta.url),
  "utf8",
);
const commerce = await readFile(
  new URL("../features/commerce/commerce-v2.css", import.meta.url),
  "utf8",
);
const v3 = await readFile(
  new URL("../components/orders/orders-v3.css", import.meta.url),
  "utf8",
);

/** Regras (seletor + corpo) que mencionam `.order-card`. */
function regrasDoCartao(texto) {
  const achadas = [];
  for (const [, seletor, corpo] of texto.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/\.order-card(?![\w-])/.test(seletor)) continue;
    achadas.push({ seletor: seletor.trim().replace(/\s+/g, " "), corpo });
  }
  return achadas;
}

test("as duas folhas ainda vestem o cartao (senao o contrato olha o vazio)", () => {
  assert.ok(
    regrasDoCartao(styles).length >= 4,
    `styles.css: achei ${regrasDoCartao(styles).length} regras de .order-card`,
  );
  assert.ok(
    regrasDoCartao(commerce).length >= 4,
    `commerce-v2.css: achei ${regrasDoCartao(commerce).length}`,
  );
});

test("nenhuma regra do cartao pinta a beira esquerda", () => {
  const culpadas = [];
  for (const [nome, folha] of [
    ["styles.css", styles],
    ["commerce-v2.css", commerce],
  ]) {
    for (const { seletor, corpo } of regrasDoCartao(folha)) {
      if (/border-(?:left|inline-start)-color\s*:/.test(corpo)) {
        culpadas.push(`${nome} — ${seletor}`);
      }
    }
  }
  assert.deepEqual(
    culpadas,
    [],
    `a coluna de estado e a faixa; cor na beira do cartao e a segunda coluna de volta:\n${culpadas.join("\n")}`,
  );
});

test("o cartao nao reserva uma beira grossa para cor nenhuma", () => {
  const culpadas = [];
  for (const [nome, folha] of [
    ["styles.css", styles],
    ["commerce-v2.css", commerce],
  ]) {
    for (const { seletor, corpo } of regrasDoCartao(folha)) {
      const beira = /border-(?:left|inline-start)\s*:\s*([^;]+);/.exec(corpo);
      if (!beira) continue;
      // `0.25rem`/`4px` de reserva era o lugar da cor que saiu. Uma beira de
      // 1px e contorno, nao coluna.
      const px = /([\d.]+)(px|rem)/.exec(beira[1]);
      if (!px) continue;
      const medida = px[2] === "rem" ? Number(px[1]) * 16 : Number(px[1]);
      if (medida > 1) culpadas.push(`${nome} — ${seletor}: ${beira[1].trim()}`);
    }
  }
  assert.deepEqual(
    culpadas,
    [],
    `beira grossa no cartao e a reserva da segunda coluna:\n${culpadas.join("\n")}`,
  );
});

test("a faixa de estado continua de pe, e e a unica", () => {
  // A trilha da grade existe...
  assert.match(v3, /grid-template-columns:\s*4px /);
  assert.match(v3, /\.order-row-edge \{/);
  // ...e o raio interno dela so fecha com borda de 1px, que e o argumento
  // inteiro desta etapa. Se alguem mudar um dos dois, o par tem de mudar
  // junto.
  assert.match(v3, /border-start-start-radius:\s*11px;/);
  assert.match(v3, /border-radius:\s*12px;/);
  // E ela e pintada por data-state, nunca por classe de selecao.
  for (const estado of ["new", "prep", "ready", "late", "done"]) {
    assert.ok(
      v3.includes(`.order-row[data-state="${estado}"] .order-row-edge`),
      `a faixa perdeu o estado ${estado}`,
    );
  }
});

test("atrasado, critico e aceite vencido NAO foram apagados", () => {
  // Eles saem da coluna de estado e ficam no contorno. Um contrato que so
  // proibisse cor esconderia a diferenca entre consertar e apagar.
  const contorno = (folha, classe) =>
    regrasDoCartao(folha)
      .filter(({ seletor }) => seletor.includes(classe))
      .some(({ corpo }) => /border-color\s*:/.test(corpo));
  assert.ok(contorno(commerce, ".is-late"), "atrasado perdeu o contorno");
  assert.ok(contorno(commerce, ".is-critical"), "critico perdeu o contorno");
  assert.ok(
    contorno(styles, ".is-acceptance-overdue"),
    "aceite vencido perdeu o contorno",
  );
});
