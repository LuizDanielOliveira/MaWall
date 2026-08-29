import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CHANNEL_PRICE_ERROR_CODES,
  canClearChannelPrice,
  canDecideChannelPrice,
  channelPriceErrorKey,
  channelPriceNeedsAttention,
  channelPriceRows,
  countUsingHousePrice,
  isChannelPriceDirty,
  isChannelPriceRowSellable,
} from "./channel-price-ui.js";

/**
 * Gate da tela de preco por canal.
 *
 * A regressao aqui NAO tem sintoma visual: a tela continua bonita e grava o
 * numero errado. Cada assercao deste arquivo e um real que sai da margem da
 * casa sem ninguem perceber ate o extrato do mes.
 */

function row(overrides = {}) {
  return {
    productId: "p-1",
    name: "Xis Salada",
    categoryId: "cat-1",
    categoryName: "Lanches",
    isActive: true,
    isAvailable: true,
    housePriceCents: 3200,
    channelPriceCents: null,
    publishedPriceCents: 3200,
    priceSource: "HOUSE_PRICE",
    decidedBy: null,
    decidedAt: null,
    ...overrides,
  };
}

// ── A REGRA CENTRAL: apagar nao e gravar zero ────────────────────────────────

test("o painel usa o parser CANONICO de dinheiro, e nao um proprio", () => {
  /*
   * Campo vazio NAO pode virar zero: se virasse, o operador que limpa o campo
   * sem querer transforma um produto de R$ 32 em brinde na vitrine do parceiro.
   *
   * A defesa e nao ter um segundo parser. `parseMoneyInput` (sobre `parseMoney`
   * de money-core) ja devolve `{ ok: false, code: "EMPTY" }` para vazio e ja
   * aplica o mesmo teto do DTO do servidor. Este teste falha no dia em que
   * alguem escrever um parser proprio nesta tela — que e o dia em que a regra
   * ganha um segundo lugar de onde divergir.
   */
  const source = readFileSync(
    new URL("../components/integrations/ChannelPricePanel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /parseMoneyInput\(/, "o painel deve usar o parser canonico");
  assert.doesNotMatch(
    source,
    /function\s+parse[A-Za-z]*Price/,
    "parser de dinheiro proprio nesta tela e um segundo lugar onde 'vazio = zero' pode nascer",
  );
});

test("zero decidido e diferente de nao ter decisao — as duas pontas", () => {
  const brinde = row({ channelPriceCents: 0, publishedPriceCents: 0, priceSource: "CHANNEL_PRICE" });
  const semDecisao = row();

  // O brinde TEM decisao: da para apagar (volta ao preco da casa).
  assert.equal(canClearChannelPrice(brinde), true);
  // Quem nunca decidiu nao tem o que apagar — o DELETE responderia 404.
  assert.equal(canClearChannelPrice(semDecisao), false);

  // E o brinde nao e "preco da casa": a tela nao pode marca-lo como pendente.
  assert.equal(channelPriceNeedsAttention(brinde), false);
  assert.equal(channelPriceNeedsAttention(semDecisao), true);
});

test("digitar o preco da casa num produto sem decisao E uma mudanca", () => {
  // Congelar o numero para o canal e diferente de nao ter decidido: o preco do
  // salao pode subir amanha sem levar o do canal junto. Se o botao ficasse
  // apagado aqui, essa decisao seria impossivel de registrar pela tela.
  const semDecisao = row({ housePriceCents: 3200, publishedPriceCents: 3200 });
  assert.equal(isChannelPriceDirty(semDecisao, 3200), true);

  // Redigitar a decisao que ja esta gravada nao e mudanca.
  const decidido = row({ channelPriceCents: 3600, priceSource: "CHANNEL_PRICE" });
  assert.equal(isChannelPriceDirty(decidido, 3600), false);
  assert.equal(isChannelPriceDirty(decidido, 3200), true);
  // Zero gravado, zero digitado: nao e mudanca (e o `??` nao pode virar `||`).
  assert.equal(isChannelPriceDirty(row({ channelPriceCents: 0 }), 0), false);
});

// ── Permissao por estado da conexao ──────────────────────────────────────────

test("so DISCONNECTED recusa decisao nova — e apagar continua liberado", () => {
  // Espelha `assertConnectionAcceptsDecisions` no servidor, nem mais nem menos.
  // Usar o helper generico de operacoes (ACTIVE/DEGRADED) travaria o operador
  // em PENDING/ERROR, que e justamente quando ele prepara os precos.
  for (const status of ["ACTIVE", "DEGRADED", "PENDING", "ERROR"]) {
    assert.equal(canDecideChannelPrice(status), true, status);
  }
  assert.equal(canDecideChannelPrice("DISCONNECTED"), false);

  // Apagar nao olha o status: conexao morta e onde sobra preco orfao.
  assert.equal(
    canClearChannelPrice(row({ channelPriceCents: 3600 })),
    true,
  );
});

// ── Erros que a tela precisa saber dizer ─────────────────────────────────────

test("os tres codigos do servidor viram chave propria; o resto cai em unknown", () => {
  for (const code of CHANNEL_PRICE_ERROR_CODES) {
    assert.equal(channelPriceErrorKey({ payload: { code } }), code);
    assert.equal(channelPriceErrorKey(code), code);
  }
  assert.equal(channelPriceErrorKey({ payload: { code: "NOPE" } }), "unknown");
  assert.equal(channelPriceErrorKey(new Error("boom")), "unknown");
  assert.equal(channelPriceErrorKey(null), "unknown");
});

test("as duas corridas tem mensagem PROPRIA, e nao a generica", () => {
  // 409 ALREADY_CLEARED e 404 NOT_SET dizem "outro operador mexeu nesta linha".
  // Cair em "unknown" faria a tela pedir para tentar de novo o que ja aconteceu.
  assert.notEqual(
    channelPriceErrorKey({ payload: { code: "CHANNEL_PRICE_ALREADY_CLEARED" } }),
    "unknown",
  );
  assert.notEqual(
    channelPriceErrorKey({ payload: { code: "CHANNEL_PRICE_NOT_SET" } }),
    "unknown",
  );
});

// ── Aritmetica do dinheiro ───────────────────────────────────────────────────

test("o modulo nao tem formatador de dinheiro proprio", () => {
  // `.toFixed(2).replace(".", ",")` crava a virgula no codigo: sob en-US o
  // campo mostraria "32,00" para um valor que aquele locale escreve "32.00",
  // e o operador corrigiria a mao um numero que estava certo.
  const source = readFileSync(
    new URL("./channel-price-ui.js", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /toFixed\(/);
  assert.doesNotMatch(source, /new Intl\.NumberFormat\(/);
});

test("o painel formata dinheiro E data pelos formatadores centrais", () => {
  // Fuso e locale vem da regionalizacao da FILIAL. `toLocaleDateString()` usa o
  // do NAVEGADOR: uma decisao tomada as 21h de Manaus apareceria com a data do
  // dia seguinte para quem abrisse a tela em Lisboa.
  const source = readFileSync(
    new URL("../components/integrations/ChannelPricePanel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /formatDate\(/);
  assert.match(source, /formatCurrency\(/);
  assert.doesNotMatch(source, /\.toLocale(?:String|DateString|TimeString)\(/);
  assert.doesNotMatch(source, /new Intl\./);
});

// ── Lista ────────────────────────────────────────────────────────────────────

test("o filtro 'house' isola exatamente o trabalho desta tela", () => {
  const products = [
    row({ productId: "a", name: "Agua", categoryName: "Bebidas" }),
    row({
      productId: "b",
      name: "Burger",
      categoryName: "Lanches",
      channelPriceCents: 3600,
      priceSource: "CHANNEL_PRICE",
    }),
  ];
  assert.deepEqual(
    channelPriceRows(products, { filter: "house" }).map((r) => r.productId),
    ["a"],
  );
  assert.deepEqual(
    channelPriceRows(products, { filter: "channel" }).map((r) => r.productId),
    ["b"],
  );
  assert.equal(countUsingHousePrice(products), 1);
});

test("ordena por categoria e nome; sem categoria vai para o FIM", () => {
  const products = [
    row({ productId: "z", name: "Zzz", categoryName: null }),
    row({ productId: "b", name: "Burger", categoryName: "Lanches" }),
    row({ productId: "a", name: "Agua", categoryName: "Bebidas" }),
  ];
  assert.deepEqual(
    channelPriceRows(products).map((r) => r.productId),
    ["a", "b", "z"],
  );
});

test("a busca cobre nome E categoria, sem diferenciar caixa", () => {
  const products = [
    row({ productId: "a", name: "Agua", categoryName: "Bebidas" }),
    row({ productId: "b", name: "Burger", categoryName: "Lanches" }),
  ];
  assert.deepEqual(
    channelPriceRows(products, { search: "BEBID" }).map((r) => r.productId),
    ["a"],
  );
  assert.deepEqual(
    channelPriceRows(products, { search: "burg" }).map((r) => r.productId),
    ["b"],
  );
});

test("lista indefinida nao quebra a tela", () => {
  assert.deepEqual(channelPriceRows(undefined), []);
  assert.equal(countUsingHousePrice(undefined), 0);
});

test("disponibilidade cruza os dois campos", () => {
  assert.equal(isChannelPriceRowSellable(row()), true);
  assert.equal(isChannelPriceRowSellable(row({ isActive: false })), false);
  assert.equal(isChannelPriceRowSellable(row({ isAvailable: false })), false);
});

// ── O painel de verdade usa este modulo ──────────────────────────────────────

test("ChannelPricePanel oferece apagar e gravar como acoes SEPARADAS", () => {
  // O contrato que nenhuma assercao de funcao pura alcanca: as duas operacoes
  // precisam existir como dois caminhos distintos no componente. Um formulario
  // so, com "vazio = volta ao normal", passaria em todos os testes acima e
  // ainda assim apagaria o brinde de alguem.
  const source = readFileSync(
    new URL("../components/integrations/ChannelPricePanel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /api\.setChannelPrice\(/, "falta a chamada do PUT");
  assert.match(source, /api\.clearChannelPrice\(/, "falta a chamada do DELETE");
  assert.match(
    source,
    /canClearChannelPrice/,
    "o botao de apagar precisa do guarda que sabe distinguir zero de ausencia",
  );
  assert.match(
    source,
    /canDecideChannelPrice/,
    "o botao de gravar precisa do guarda de conexao terminal",
  );
});
